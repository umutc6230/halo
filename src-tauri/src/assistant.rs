//! Asistan: nanobot `gateway` sureci (cron, heartbeat, oturumlar, araclar) + WebSocket istemcisi.
//!
//! - nanobot `%LOCALAPPDATA%\halo\nanobot-venv` altinda, ayarlari `%APPDATA%\halo\nanobot`.
//! - Halo config'in yonettigi alanlarini her acilista yazar; kullanicinin ekledigi diger alanlar
//!   (ornegin e-posta kanali) korunur. Model degisikligini nanobot dosyayi izleyerek aninda alir.
//! - Saglik: http://127.0.0.1:8900/health, sohbet: ws://127.0.0.1:8901 (sabit bir sohbete bagli).
//! - OpenRouter anahtari ve yerel token yalnizca nanobot surecinin ortamina verilir; arayuze gitmez.
//! - Surec bir Windows is nesnesine baglanir: Halo kapanirsa (cokse bile) nanobot da kapanir.

use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use base64::Engine;
use futures_util::{SinkExt, StreamExt};
use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter, Manager};
use tokio::sync::{mpsc, oneshot};
use tokio_tungstenite::tungstenite::Message;

const HEALTH_PORT: u16 = 8900;
const WS_PORT: u16 = 8901;
const DEFAULT_MODEL: &str = "anthropic/claude-haiku-5.5";
/// nanobot WebSocket eki siniri: mesaj basina 4 dosya, dosya basina 6 MB.
const MAX_FILES: usize = 4;
const MAX_FILE_BYTES: usize = 6 * 1024 * 1024;

#[derive(Default)]
pub struct Assistant {
    child: Mutex<Option<Child>>,
    tx: Mutex<Option<mpsc::UnboundedSender<String>>>,
    connected: AtomicBool,
    /// Her (yeniden) baslatmada artar; eski WebSocket donguleri kendini bitirir.
    generation: AtomicU64,
    /// Gorev eylemleri (`webui_request`) icin bekleyen cevaplar.
    pending: Mutex<HashMap<String, oneshot::Sender<Value>>>,
    seq: AtomicU64,
    /// Gonderme, durdurma ve sohbet degisimi ayni sirada uygulanir.
    commands: Mutex<()>,
}

#[derive(Serialize, Clone)]
pub struct Status {
    pub installed: bool,
    pub has_key: bool,
    pub ready: bool,
    pub connected: bool,
    pub model: String,
}

/// Arayuze giden sade olay: `kind` = delta | tool | end | error | status.
#[derive(Serialize, Clone, Default)]
struct Ev {
    kind: &'static str,
    /// "user" ya da zamanlanmis gorevler icin "cron:<id>:..."
    turn: String,
    text: String,
}

pub(crate) fn venv_python() -> Option<PathBuf> {
    crate::runtime::nanobot()
}

fn home() -> Option<PathBuf> {
    Some(PathBuf::from(std::env::var_os("APPDATA")?).join(r"halo\nanobot"))
}

fn config_path() -> Option<PathBuf> {
    Some(home()?.join("config.json"))
}

/// Saklanan rastgele deger; yoksa uretir (yerel token, sohbet kimligi).
pub(crate) fn stored_random(name: &str, bytes: usize, regenerate: bool) -> Option<String> {
    let path = home()?.join(name);
    if !regenerate {
        if let Ok(k) = fs::read_to_string(&path) {
            let k = k.trim().to_string();
            if k.len() >= bytes {
                return Some(k);
            }
        }
    }
    let mut buf = vec![0u8; bytes];
    getrandom::getrandom(&mut buf).ok()?;
    let v: String = buf.iter().map(|b| format!("{b:02x}")).collect();
    crate::store::write_atomic(&path, v.as_bytes()).ok()?;
    Some(v)
}

fn local_token() -> Option<String> {
    stored_random("api.key", 24, false)
}

fn chat_id() -> Option<String> {
    stored_random("chat.id", 16, false).map(|c| format!("halo-{c}"))
}

fn read_config() -> Value {
    config_path()
        .and_then(|p| fs::read(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .filter(Value::is_object)
        .unwrap_or_else(|| json!({}))
}

fn write_config(cfg: &Value) -> Result<(), String> {
    let p = config_path().ok_or("Asistan ayar klasoru bulunamadi.")?;
    let bytes = serde_json::to_vec_pretty(cfg).map_err(|_| "Ayar yazilamadi.".to_string())?;
    crate::store::write_atomic(&p, &bytes).map_err(|_| "Asistan ayari kaydedilemedi.".to_string())
}

/// `a.b.c` yolundaki nesneyi (yoksa olusturarak) dondurur.
fn obj<'a>(v: &'a mut Value, path: &[&str]) -> &'a mut serde_json::Map<String, Value> {
    let mut cur = v;
    for k in path {
        if !cur.get(*k).is_some_and(Value::is_object) {
            cur[*k] = json!({});
        }
        cur = &mut cur[*k];
    }
    cur.as_object_mut().expect("nesne")
}

/// Halo'nun kendi MCP araclari (nanobot venv python'u ile calisir). `None` olan arac kaldirilir.
#[derive(Default)]
pub struct HaloTools {
    pub python: String,
    /// halo_mail.py (e-posta hesabi varsa)
    pub mail: Option<String>,
    /// (halo_pc.py, windows-mcp.exe) (Windows-MCP kuruluysa)
    pub pc: Option<(String, String)>,
}

/// Halo'nun yonettigi alanlar: saglayici, guvenlik sinirlari, gateway + WebSocket kanali, araclar.
pub fn managed_config(mut cfg: Value, t: &HaloTools) -> Value {
    if let Some(m) = cfg.as_object_mut() {
        m.remove("api"); // eski `serve` modu
    }
    obj(&mut cfg, &["providers", "openrouter"]).insert("apiKey".into(), json!("${HALO_OPENROUTER_KEY}"));
    let preset = obj(&mut cfg, &["modelPresets", "primary"]);
    preset.insert("provider".into(), json!("openrouter"));
    preset.entry("model").or_insert(json!(DEFAULT_MODEL));
    preset.entry("maxTokens").or_insert(json!(8192));
    preset.entry("contextWindowTokens").or_insert(json!(200000));
    let defaults = obj(&mut cfg, &["agents", "defaults"]);
    defaults.insert("modelPreset".into(), json!("primary"));
    defaults.entry("disabledSkills").or_insert(json!(["clawhub", "update-setup", "skill-creator", "tmux", "github"]));
    let tools = obj(&mut cfg, &["tools"]);
    tools.insert("restrictToWorkspace".into(), json!(true));
    // Komut calistirma ve CLI uygulama kurma, Halo onay katmani gelene kadar kapali.
    obj(&mut cfg, &["tools", "exec"]).insert("enable".into(), json!(false));
    obj(&mut cfg, &["tools", "cliApps"]).insert("enable".into(), json!(false));
    let mcp = obj(&mut cfg, &["tools", "mcpServers"]);
    match &t.mail {
        Some(script) => {
            mcp.insert(
                "halo_mail".into(),
                json!({
                    "type": "stdio",
                    "command": t.python,
                    "args": ["-I", script],
                    // Sifre config'e yazilmaz: nanobot surecinin ortamindan cozulur.
                    "env": {
                        "HALO_MAIL_ADDR": "${HALO_MAIL_ADDR}",
                        "HALO_MAIL_PASS": "${HALO_MAIL_PASS}",
                        "HALO_MAIL_IMAP": "${HALO_MAIL_IMAP}",
                        "HALO_MAIL_SMTP": "${HALO_MAIL_SMTP}",
                        "HALO_APPROVAL_TOKEN": "${HALO_APPROVAL_TOKEN}",
                        "PYTHONIOENCODING": "utf-8"
                    },
                    "toolTimeout": 150
                }),
            );
        }
        None => {
            mcp.remove("halo_mail");
        }
    }
    // PC kontrolu: Windows-MCP, Halo onay ara katmani (halo_pc.py) uzerinden; telemetri kapali.
    match &t.pc {
        Some((script, winmcp)) => {
            mcp.insert(
                "halo_pc".into(),
                json!({
                    "type": "stdio",
                    "command": t.python,
                    "args": ["-I", script],
                    "env": {
                        "HALO_WINMCP": winmcp,
                        "HALO_APPROVAL_TOKEN": "${HALO_APPROVAL_TOKEN}",
                        "ANONYMIZED_TELEMETRY": "false",
                        "PYTHONIOENCODING": "utf-8"
                    },
                    "toolTimeout": 150
                }),
            );
        }
        None => {
            mcp.remove("halo_pc");
        }
    }
    let gw = obj(&mut cfg, &["gateway"]);
    gw.insert("host".into(), json!("127.0.0.1"));
    gw.insert("port".into(), json!(HEALTH_PORT));
    gw.insert("restartMode".into(), json!("exit"));
    let ch = obj(&mut cfg, &["channels"]);
    ch.insert("sendToolHints".into(), json!(false));
    let ws = obj(&mut cfg, &["channels", "websocket"]);
    for (k, v) in [
        ("enabled", json!(true)),
        ("host", json!("127.0.0.1")),
        ("port", json!(WS_PORT)),
        ("path", json!("/")),
        ("token", json!("${HALO_NANOBOT_KEY}")),
        ("websocketRequiresToken", json!(true)),
        ("allowFrom", json!(["halo"])),
        ("streaming", json!(true)),
    ] {
        ws.insert(k.into(), v);
    }
    cfg
}

fn current_model(cfg: &Value) -> String {
    cfg.pointer("/modelPresets/primary/model").and_then(|v| v.as_str()).unwrap_or(DEFAULT_MODEL).to_string()
}

fn http(timeout: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout))
        .build()
        .map_err(|_| "Ag istemcisi olusturulamadi.".to_string())
}

async fn healthy() -> bool {
    match http(2) {
        Ok(c) => c
            .get(format!("http://127.0.0.1:{HEALTH_PORT}/health"))
            .send()
            .await
            .map(|r| r.status().is_success())
            .unwrap_or(false),
        Err(_) => false,
    }
}

fn emit(app: &AppHandle, ev: Ev) {
    let _ = app.emit("halo://assistant", ev);
}

const PC_SCRIPT: &str = include_str!("../resources/mcp/halo_pc.py");

fn winmcp_exe() -> Option<PathBuf> {
    crate::runtime::pc()
}

/// Betikleri `%APPDATA%\halo\mcp` altina yazar, kurulu/ayarli olan araclari dondurur.
fn halo_tools(python: &std::path::Path, mail: bool) -> HaloTools {
    let mut t = HaloTools { python: python.to_string_lossy().to_string(), ..Default::default() };
    let Some(dir) = crate::store::data_dir().map(|d| d.join("mcp")) else { return t };
    let write = |name: &str, body: &str| {
        let p = dir.join(name);
        crate::store::write_atomic(&p, body.as_bytes()).ok().map(|_| p.to_string_lossy().to_string())
    };
    if mail {
        t.mail = write("halo_mail.py", crate::mail::SCRIPT);
    }
    if let Some(exe) = winmcp_exe() {
        t.pc = write("halo_pc.py", PC_SCRIPT).map(|s| (s, exe.to_string_lossy().to_string()));
    }
    t
}

/// Uygulama acilisinda (ve anahtar degisince) nanobot gateway'i gorunmez baslatir.
pub fn start(app: &AppHandle) {
    let state = app.state::<Assistant>();
    let gen = state.generation.fetch_add(1, Ordering::SeqCst) + 1;
    let (Some(python), Some(home), Some(token)) = (venv_python(), home(), local_token()) else { return };
    let Some((or_key, _)) = crate::openrouter::current_key() else {
        emit(app, Ev { kind: "status", ..Default::default() });
        return;
    };
    let mail = crate::mail::configured();
    let tools = halo_tools(&python, mail.is_some());
    if let Err(e) = write_config(&managed_config(read_config(), &tools)) {
        eprintln!("nanobot ayari: {e}");
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        // Onceki bir oturumdan kalan sunucu (eski surum) varsa ayni portu kullanir; yeniden baslatmayi bekle.
        if !healthy().await {
            let log = fs::File::create(home.join("gateway.log")).ok();
            let mut cmd = Command::new(&python);
            cmd.args(["-m", "nanobot", "gateway", "--foreground"])
                .arg("--config")
                .arg(home.join("config.json"))
                .arg("--workspace")
                .arg(home.join("workspace"))
                .current_dir(&home)
                .env("HALO_OPENROUTER_KEY", or_key)
                .env("HALO_NANOBOT_KEY", &token)
                .env("HALO_APPROVAL_TOKEN", crate::approval::token().unwrap_or_default())
                .env("PYTHONIOENCODING", "utf-8")
                .stdin(Stdio::null());
            if let Some(f) = log {
                if let Ok(f2) = f.try_clone() {
                    cmd.stdout(f).stderr(f2);
                }
            }
            #[cfg(windows)]
            {
                use std::os::windows::process::CommandExt;
                cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
            }
            if let Some((m, pass)) = &mail {
                cmd.env("HALO_MAIL_ADDR", &m.addr)
                    .env("HALO_MAIL_PASS", pass)
                    .env("HALO_MAIL_IMAP", &m.imap)
                    .env("HALO_MAIL_SMTP", &m.smtp);
            }
            match cmd.spawn() {
                Ok(child) => {
                    job::adopt(&child);
                    *app.state::<Assistant>().child.lock().unwrap_or_else(|e| e.into_inner()) = Some(child);
                }
                Err(e) => {
                    eprintln!("nanobot baslatilamadi: {e}");
                    return;
                }
            }
        }
        ws_loop(app, gen).await;
    });
}

/// Halo kapanirken (ve yeniden baslatmadan once) nanobot'u kapatir.
pub fn stop(app: &AppHandle) {
    if let Ok(Some(t)) = crate::tasks::active(app) {
        emit(app, Ev { kind: "error", turn: t.id, text: "Asistan yeniden baslatildi veya kapatildi; dis sonucu kontrol edin.".into() });
    }
    crate::tasks::interrupt(app);
    let state = app.state::<Assistant>();
    state.generation.fetch_add(1, Ordering::SeqCst);
    *state.tx.lock().unwrap_or_else(|e| e.into_inner()) = None;
    state.connected.store(false, Ordering::SeqCst);
    let child = state.child.lock().unwrap_or_else(|e| e.into_inner()).take();
    if let Some(mut c) = child {
        let _ = c.kill();
        let _ = c.wait();
    }
}

/// Yeni anahtar/ayar ile yeniden baslatir.
pub fn restart(app: &AppHandle) {
    stop(app);
    let app2 = app.clone();
    tauri::async_runtime::spawn(async move {
        // Portun bosalmasini bekle (en fazla ~5 sn).
        for _ in 0..25 {
            if !healthy().await {
                break;
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
        start(&app2);
    });
}

/// Aktif tur takibi: delta olaylari tur kimligi tasimaz, `goal_status: running` tasir.
#[derive(Default)]
struct Turns {
    current: String,
}

/// Gelen WebSocket olayini arayuz olayina cevirir.
fn translate(v: &Value, turns: &mut Turns) -> Option<Ev> {
    let event = v.get("event")?.as_str()?;
    let turn_of = |v: &Value, turns: &Turns| {
        v.get("turn_id").and_then(|t| t.as_str()).map(str::to_string).unwrap_or_else(|| {
            if turns.current.is_empty() { "user".into() } else { turns.current.clone() }
        })
    };
    match event {
        "goal_status" => {
            let running = v.get("status").and_then(|s| s.as_str()) == Some("running");
            if running {
                turns.current = v.get("turn_id").and_then(|t| t.as_str()).unwrap_or("user").to_string();
            }
            None
        }
        "delta" => {
            let text = v.get("text")?.as_str()?.to_string();
            Some(Ev { kind: "delta", turn: turn_of(v, turns), text })
        }
        "message" => {
            let tools: Vec<&str> = v
                .get("tool_events")
                .and_then(|t| t.as_array())
                .map(|a| a.iter().filter_map(|e| e.get("name")?.as_str()).collect())
                .unwrap_or_default();
            let text = v.get("text").and_then(|t| t.as_str()).unwrap_or("");
            if !tools.is_empty() {
                Some(Ev { kind: "tool", turn: turn_of(v, turns), text: tools.join(", ") })
            } else if !text.is_empty() {
                // Akissiz tam mesaj (ornegin bir kanal teslimi).
                Some(Ev { kind: "delta", turn: turn_of(v, turns), text: text.to_string() })
            } else {
                None
            }
        }
        "turn_end" => {
            let turn = turn_of(v, turns);
            if turns.current == turn { turns.current.clear(); }
            let outcome = v.get("outcome").and_then(Value::as_str).unwrap_or("completed");
            let kind = if outcome == "completed" { "end" } else if outcome == "cancelled" { "cancelled" } else { "error" };
            let text = v.get("failure_message").and_then(Value::as_str).unwrap_or(if kind == "error" { "Motor isi tamamlayamadi." } else { "" }).to_string();
            Some(Ev { kind, turn, text })
        }
        "error" => {
            let detail = v.get("detail").and_then(|d| d.as_str()).unwrap_or("hata");
            Some(Ev { kind: "error", turn: turn_of(v, turns), text: detail.to_string() })
        }
        _ => None,
    }
}

/// Gateway'den kisa omurlu tokenlar alir: `token` (webui yetkili WebSocket), `api_token` (HTTP okuma).
async fn bootstrap() -> Result<Value, String> {
    let token = local_token().ok_or("Asistan anahtari okunamadi.")?;
    http(5)?
        .get(format!("http://127.0.0.1:{WS_PORT}/webui/bootstrap"))
        .bearer_auth(token)
        .send()
        .await
        .map_err(|_| "Asistana ulasilamadi.".to_string())?
        .json()
        .await
        .map_err(|_| "Asistan cevabi okunamadi.".to_string())
}

async fn ws_loop(app: AppHandle, gen: u64) {
    let state = app.state::<Assistant>();
    let alive = || state.generation.load(Ordering::SeqCst) == gen;
    let mut wait = Duration::from_millis(500);
    while alive() {
        if !healthy().await {
            tokio::time::sleep(wait).await;
            continue;
        }
        // webui yetkili token: gorev eylemleri (sil/durdur/calistir) bu baglantidan yapilir.
        let Some(token) = bootstrap().await.ok().and_then(|v| v.get("token")?.as_str().map(str::to_string)) else {
            tokio::time::sleep(wait).await;
            continue;
        };
        let url = format!("ws://127.0.0.1:{WS_PORT}/?client_id=halo&token={token}");
        let Ok((ws, _)) = tokio_tungstenite::connect_async(url).await else {
            tokio::time::sleep(wait).await;
            wait = (wait * 2).min(Duration::from_secs(5));
            continue;
        };
        wait = Duration::from_millis(500);
        let (mut sink, mut stream) = ws.split();
        let (tx, mut rx) = mpsc::unbounded_channel::<String>();
        if let Some(chat) = chat_id() {
            let _ = sink.send(Message::Text(json!({ "type": "attach", "chat_id": chat }).to_string().into())).await;
        }
        *state.tx.lock().unwrap_or_else(|e| e.into_inner()) = Some(tx);
        state.connected.store(true, Ordering::SeqCst);
        emit(&app, Ev { kind: "status", ..Default::default() });
        let mut turns = Turns::default();
        let mut tick = tokio::time::interval(Duration::from_secs(1));
        loop {
            tokio::select! {
                msg = stream.next() => match msg {
                    Some(Ok(Message::Text(t))) => {
                        if let Ok(v) = serde_json::from_str::<Value>(t.as_str()) {
                            if v.get("event").and_then(|e| e.as_str()) == Some("webui_response") {
                                let id = v.get("request_id").and_then(|r| r.as_str()).unwrap_or("").to_string();
                                if let Some(tx) = state.pending.lock().unwrap_or_else(|e| e.into_inner()).remove(&id) {
                                    let _ = tx.send(v);
                                }
                            } else if let Some(ev) = translate(&v, &mut turns) {
                                handle_event(&app, ev);
                            }
                        }
                    }
                    Some(Ok(_)) => {}
                    _ => break,
                },
                out = rx.recv() => match out {
                    Some(text) => {
                        if sink.send(Message::Text(text.into())).await.is_err() {
                            break;
                        }
                    }
                    None => break,
                },
                _ = tick.tick() => {
                    if !alive() {
                        let _ = sink.close().await;
                        break;
                    }
                }
            }
        }
        state.connected.store(false, Ordering::SeqCst);
        if alive() {
            *state.tx.lock().unwrap_or_else(|e| e.into_inner()) = None;
            if let Ok(Some(t)) = crate::tasks::active(&app) {
                crate::tasks::interrupt(&app);
                emit(&app, Ev { kind: "error", turn: t.id, text: "Baglanti kesildi; dis islem sonucu bilinmiyor. Is otomatik tekrarlanmayacak.".into() });
            }
            // Yarim kalan tur varsa arayuz beklemede kalmasin.
            if !turns.current.is_empty() {
                emit(&app, Ev { kind: "error", turn: turns.current.clone(), text: "Asistan baglantisi koptu.".into() });
            }
        }
        emit(&app, Ev { kind: "status", ..Default::default() });
        tokio::time::sleep(wait).await;
    }
}

#[tauri::command]
pub async fn assistant_status(app: AppHandle) -> Status {
    let state = app.state::<Assistant>();
    Status {
        installed: venv_python().is_some(),
        has_key: crate::openrouter::current_key().is_some(),
        ready: healthy().await,
        connected: state.connected.load(Ordering::SeqCst),
        model: current_model(&read_config()),
    }
}

fn mime_of(name: &str) -> Option<&'static str> {
    let ext = name.rsplit('.').next()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "pdf" => "application/pdf",
        "docx" => "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
        "xlsx" => "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "pptx" => "application/vnd.openxmlformats-officedocument.presentationml.presentation",
        "txt" | "log" => "text/plain",
        "md" => "text/markdown",
        "csv" => "text/csv",
        "json" => "application/json",
        "html" | "htm" => "text/html",
        "xml" => "application/xml",
        "yaml" | "yml" => "application/yaml",
        "toml" => "application/toml",
        _ => return None,
    })
}

fn data_url(mime: &str, bytes: &[u8]) -> String {
    format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(bytes))
}

/// Raf dosyalarini nanobot ek bicimine cevirir; taranmis PDF sayfalari resim olarak eklenir.
fn attachments(files: &[String]) -> Result<Vec<Value>, String> {
    let mut out = Vec::new();
    for name in files {
        let path = crate::shelf::path_of(name)?;
        let bytes = fs::read(&path).map_err(|_| format!("Dosya okunamadi: {name}"))?;
        let mime = mime_of(name).ok_or_else(|| format!("Bu dosya turu desteklenmiyor: {name}"))?;
        if mime == "application/pdf" && !pdf_has_text(&bytes) {
            let room = MAX_FILES.saturating_sub(out.len()).max(1) as u32;
            let pages = pdf::render_pages(&path, room).map_err(|_| format!("PDF sayfalari okunamadi: {name}"))?;
            for (i, png) in pages.into_iter().enumerate() {
                out.push(json!({ "name": format!("{name}-sayfa{}.png", i + 1), "data_url": data_url("image/png", &png) }));
            }
            continue;
        }
        if bytes.len() > MAX_FILE_BYTES {
            return Err(format!("{name} 6 MB sinirini asiyor."));
        }
        out.push(json!({ "name": name, "data_url": data_url(mime, &bytes) }));
    }
    if out.len() > MAX_FILES {
        return Err(format!("Bir mesajda en fazla {MAX_FILES} dosya (ya da taranmis sayfa) gonderilebilir."));
    }
    Ok(out)
}

/// Mesaj gonderir; cevap `halo://assistant` olaylariyla akar. `now`: arayuzun yerel saati
/// (nanobot modele saati vermiyor; "2 dk sonra hatirlat" gibi istekler icin gerekli).
#[tauri::command]
pub async fn assistant_send(app: AppHandle, id: String, text: String, files: Vec<String>, now: String) -> Result<(), String> {
    let state = app.state::<Assistant>();
    let _guard = state.commands.lock().unwrap_or_else(|e| e.into_inner());
    let tx = state.tx.lock().unwrap_or_else(|e| e.into_inner()).clone().ok_or("Asistan hazir degil. Biraz sonra tekrar dene.")?;
    let chat = chat_id().ok_or("Sohbet kimligi olusturulamadi.")?;
    let content = format!("{}\n\n[Halo: su an {}]", text.trim(), now.trim());
    if text.trim().is_empty() { return Err("Istek bos olamaz.".into()); }
    let mut env = json!({ "type": "message", "chat_id": chat, "content": content, "webui": true, "turn_id": id });
    if !files.is_empty() {
        env["media"] = Value::Array(attachments(&files)?);
    }
    crate::tasks::begin(&app, id.clone(), chat, text, files)?;
    if tx.send(env.to_string()).is_err() {
        crate::tasks::event(&app, &id, "error", "Istek gonderilemedi.")?;
        return Err("Asistan baglantisi koptu.".into());
    }
    Ok(())
}

fn stop_ack(text: &str) -> bool {
    text == "No active task to stop." || text.strip_prefix("Stopped ").and_then(|s| s.strip_suffix(" task(s).")).is_some_and(|n| !n.is_empty() && n.bytes().all(|b| b.is_ascii_digit()))
}

fn handle_event(app: &AppHandle, mut ev: Ev) {
    let mut confirmed_stop = false;
    if let Some(id) = ev.turn.strip_prefix("stop-") {
        if ev.kind != "delta" || !stop_ack(&ev.text) { return; }
        let Ok(Some(t)) = crate::tasks::active(app) else { return };
        if t.id != id || t.state != "stopping" { return; }
        confirmed_stop = true;
        ev = Ev { kind: "cancelled", turn: id.to_string(), text: "Durduruldu. Daha once yapilan dis islemler geri alinmadi.".into() };
    }
    if !confirmed_stop && matches!(ev.kind, "end" | "error" | "cancelled") && crate::tasks::active(app).ok().flatten().is_some_and(|t| t.id == ev.turn && t.state == "stopping") { return; }
    // Kimliksiz ya da baska ise ait mesajlari yeni istegin sonucu sayma.
    if let Err(e) = crate::tasks::event(app, &ev.turn, ev.kind, &ev.text) {
        emit(app, Ev { kind: "error", turn: ev.turn.clone(), text: e });
        return;
    }
    emit(app, ev);
}

#[tauri::command]
pub fn assistant_cancel(app: AppHandle, id: String) -> Result<(), String> {
    let state = app.state::<Assistant>();
    let _guard = state.commands.lock().unwrap_or_else(|e| e.into_inner());
    let t = crate::tasks::active(&app)?.ok_or("Calisan is yok.")?;
    if t.id != id { return Err("Bu is artik etkin degil.".into()); }
    let tx = state.tx.lock().unwrap_or_else(|e| e.into_inner()).clone().ok_or("Baglanti yok; durdurma teyit edilemiyor.")?;
    crate::tasks::event(&app, &id, "stopping", "")?;
    crate::approval::cancel_pending(&app);
    let env = json!({"type":"message", "chat_id":t.chat_id, "content":"/stop", "webui":true, "turn_id":format!("stop-{id}")});
    tx.send(env.to_string()).map_err(|_| "Durdurma gonderilemedi; yeniden deneyin.".to_string())
}

/// Yeni sohbet: yeni kimlik uretip ona baglanir (onceki baglam kapanir; gorevler surer).
#[tauri::command]
pub fn assistant_new_chat(app: AppHandle) -> Result<(), String> {
    let state = app.state::<Assistant>();
    let _guard = state.commands.lock().unwrap_or_else(|e| e.into_inner());
    if crate::tasks::active(&app)?.is_some() { return Err("Once calisan isi durdurun.".into()); }
    let c = stored_random("chat.id", 16, true).map(|c| format!("halo-{c}")).ok_or("Sohbet kimligi olusturulamadi.")?;
    if let Some(tx) = app.state::<Assistant>().tx.lock().unwrap_or_else(|e| e.into_inner()).as_ref() {
        let _ = tx.send(json!({ "type": "attach", "chat_id": c }).to_string());
    }
    Ok(())
}

/// Modeli degistirir; nanobot config dosyasini izledigi icin bir sonraki turda gecerli olur.
#[tauri::command]
pub fn assistant_set_model(model: String, ctx: u64, max_out: Option<u64>) -> Result<String, String> {
    let ok = !model.is_empty() && model.len() <= 128 && model.chars().all(|c| c.is_ascii_alphanumeric() || "/-_.:~".contains(c));
    if !ok {
        return Err("Gecersiz model kimligi.".into());
    }
    // Model degisikligi yalniz modeli yazar; mail araci alanina dokunmaz (mevcut hali korunur).
    let mut cfg = read_config();
    let p = obj(&mut cfg, &["modelPresets", "primary"]);
    p.insert("model".into(), json!(model));
    if ctx > 0 {
        p.insert("contextWindowTokens".into(), json!(ctx));
    }
    p.insert("maxTokens".into(), json!(max_out.unwrap_or(8192).clamp(1024, 8192)));
    write_config(&cfg)?;
    Ok(model)
}

// ---------- Zamanlanmis gorevler (gateway HTTP API, model cagirmaz) ----------

async fn api_token() -> Result<String, String> {
    bootstrap().await?.get("api_token").and_then(|t| t.as_str()).map(str::to_string).ok_or("Asistan gorev erisimi vermedi.".into())
}

#[derive(Serialize)]
pub struct Task {
    id: String,
    name: String,
    enabled: bool,
    kind: String,
    at_ms: Option<i64>,
    every_ms: Option<i64>,
    expr: Option<String>,
    message: String,
    next_ms: Option<i64>,
    last_status: Option<String>,
}

pub fn parse_tasks(v: &Value) -> Vec<Task> {
    let s = |j: &Value, p: &str| j.pointer(p).and_then(|x| x.as_str()).map(str::to_string);
    let i = |j: &Value, p: &str| j.pointer(p).and_then(|x| x.as_i64());
    v.get("jobs")
        .and_then(|j| j.as_array())
        .map(|a| {
            a.iter()
                // Sistem isleri (dream, heartbeat) kullanici gorevi degil.
                .filter(|j| !j.get("protected").and_then(|p| p.as_bool()).unwrap_or(false))
                .filter_map(|j| {
                    Some(Task {
                        id: s(j, "/id")?,
                        name: s(j, "/name").unwrap_or_default(),
                        enabled: j.get("enabled").and_then(|e| e.as_bool()).unwrap_or(true),
                        kind: s(j, "/schedule/kind").unwrap_or_default(),
                        at_ms: i(j, "/schedule/at_ms"),
                        every_ms: i(j, "/schedule/every_ms"),
                        expr: s(j, "/schedule/expr"),
                        message: s(j, "/payload/message").unwrap_or_default(),
                        next_ms: i(j, "/state/next_run_at_ms"),
                        last_status: s(j, "/state/last_status"),
                    })
                })
                .collect()
        })
        .unwrap_or_default()
}

#[tauri::command]
pub async fn assistant_tasks() -> Result<Vec<Task>, String> {
    let t = api_token().await?;
    let resp = http(10)?
        .get(format!("http://127.0.0.1:{WS_PORT}/api/webui/automations"))
        .bearer_auth(t)
        .send()
        .await
        .map_err(|_| "Gorevler okunamadi.".to_string())?;
    if !resp.status().is_success() {
        return Err(format!("Gorevler okunamadi ({}).", resp.status().as_u16()));
    }
    let v: Value = resp.json().await.map_err(|_| "Gorev listesi okunamadi.".to_string())?;
    Ok(parse_tasks(&v))
}

#[derive(Serialize, PartialEq, Debug)]
pub struct HistoryItem {
    role: String,
    text: String,
}

/// Oturum mesajlarindan sohbet satirlari (Halo'nun ekledigi saat bilgisi silinir).
pub fn parse_history(v: &Value, limit: usize) -> Vec<HistoryItem> {
    let mut out: Vec<HistoryItem> = v
        .get("messages")
        .and_then(|m| m.as_array())
        .map(|a| {
            a.iter()
                .filter_map(|m| {
                    let role = m.get("role")?.as_str()?;
                    if role != "user" && role != "assistant" {
                        return None;
                    }
                    let mut text = m.get("content")?.as_str()?.to_string();
                    if let Some(i) = text.rfind("\n\n[Halo: su an ") {
                        text.truncate(i);
                    }
                    let text = text.trim().to_string();
                    (!text.is_empty()).then(|| HistoryItem { role: role.to_string(), text })
                })
                .collect()
        })
        .unwrap_or_default();
    let skip = out.len().saturating_sub(limit);
    out.drain(..skip);
    out
}

/// Halo yeniden acilinca son konusmayi geri getirir.
#[tauri::command]
pub async fn assistant_history() -> Result<Vec<HistoryItem>, String> {
    let chat = chat_id().ok_or("Sohbet kimligi yok.")?;
    let t = api_token().await?;
    let resp = http(10)?
        .get(format!("http://127.0.0.1:{WS_PORT}/api/sessions/websocket%3A{chat}/webui-thread"))
        .bearer_auth(t)
        .send()
        .await
        .map_err(|_| "Gecmis okunamadi.".to_string())?;
    if resp.status().as_u16() == 404 {
        return Ok(Vec::new()); // yeni sohbet
    }
    let v: Value = resp.json().await.map_err(|_| "Gecmis okunamadi.".to_string())?;
    Ok(parse_history(&v, 20))
}

/// Gorev eylemi: delete | enable | disable | run. WebSocket `webui_request` ile yapilir
/// (gateway bu islemleri HTTP'den kabul etmez); guncel listeyi dondurur.
#[tauri::command]
pub async fn assistant_task(app: AppHandle, id: String, action: String) -> Result<Vec<Task>, String> {
    if !["delete", "enable", "disable", "run"].contains(&action.as_str()) {
        return Err("Gecersiz gorev eylemi.".into());
    }
    if id.is_empty() || id.len() > 64 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_') {
        return Err("Gecersiz gorev kimligi.".into());
    }
    let state = app.state::<Assistant>();
    let tx = state.tx.lock().unwrap_or_else(|e| e.into_inner()).clone().ok_or("Asistan hazir degil.")?;
    let rid = format!("halo-{}", state.seq.fetch_add(1, Ordering::SeqCst));
    let (done, wait) = oneshot::channel();
    state.pending.lock().unwrap_or_else(|e| e.into_inner()).insert(rid.clone(), done);
    let env = json!({ "type": "webui_request", "request_id": rid, "action": format!("automation.{action}"), "payload": { "id": id } });
    if tx.send(env.to_string()).is_err() {
        state.pending.lock().unwrap_or_else(|e| e.into_inner()).remove(&rid);
        return Err("Asistan baglantisi koptu.".into());
    }
    let resp = match tokio::time::timeout(Duration::from_secs(30), wait).await {
        Ok(Ok(v)) => v,
        _ => {
            state.pending.lock().unwrap_or_else(|e| e.into_inner()).remove(&rid);
            return Err("Asistan cevap vermedi.".into());
        }
    };
    if resp.get("ok").and_then(|o| o.as_bool()) != Some(true) {
        let msg = resp.pointer("/error/message").and_then(|m| m.as_str()).unwrap_or("Gorev guncellenemedi.");
        return Err(msg.to_string());
    }
    match resp.get("result") {
        Some(r) if r.get("jobs").is_some() => Ok(parse_tasks(r)),
        _ => assistant_tasks().await,
    }
}

/// PDF'te yazi tipi tanimi varsa metin katmani vardir; taranmis PDF'ler yalnizca resim icerir.
pub fn pdf_has_text(bytes: &[u8]) -> bool {
    bytes.windows(5).any(|w| w == b"/Font")
}

#[cfg(windows)]
mod pdf {
    use std::path::Path;
    use windows::core::{Result, HSTRING};
    use windows::Data::Pdf::PdfDocument;
    use windows::Storage::StorageFile;
    use windows::Storage::Streams::{DataReader, InMemoryRandomAccessStream};

    /// Windows'un yerlesik PDF motoruyla ilk `max` sayfayi PNG'ye cevirir.
    pub fn render_pages(path: &Path, max: u32) -> Result<Vec<Vec<u8>>> {
        let file = StorageFile::GetFileFromPathAsync(&HSTRING::from(path.as_os_str()))?.get()?;
        let doc = PdfDocument::LoadFromFileAsync(&file)?.get()?;
        let mut out = Vec::new();
        for i in 0..doc.PageCount()?.min(max) {
            let page = doc.GetPage(i)?;
            let stream = InMemoryRandomAccessStream::new()?;
            page.RenderToStreamAsync(&stream)?.get()?;
            let size = stream.Size()? as u32;
            let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0)?)?;
            reader.LoadAsync(size)?.get()?;
            let mut buf = vec![0u8; size as usize];
            reader.ReadBytes(&mut buf)?;
            out.push(buf);
        }
        Ok(out)
    }
}

#[cfg(not(windows))]
mod pdf {
    pub fn render_pages(_p: &std::path::Path, _m: u32) -> Result<Vec<Vec<u8>>, ()> {
        Err(())
    }
}

/// Alt surecleri bir is nesnesine baglar: Halo kapaninca (cokse bile) hepsi kapanir.
#[cfg(windows)]
pub(crate) mod job {
    use std::process::Child;
    use std::sync::OnceLock;
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::System::JobObjects::{
        AssignProcessToJobObject, CreateJobObjectW, JobObjectExtendedLimitInformation, SetInformationJobObject,
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION, JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE,
    };
    use windows::Win32::System::Threading::{OpenProcess, PROCESS_SET_QUOTA, PROCESS_TERMINATE};

    /// Is nesnesi tanitici surec boyunca acik kalir (kapaninca uyeler sonlanir).
    static JOB: OnceLock<usize> = OnceLock::new();

    fn handle() -> Option<HANDLE> {
        let raw = *JOB.get_or_init(|| unsafe {
            let Ok(job) = CreateJobObjectW(None, None) else { return 0 };
            let mut info = JOBOBJECT_EXTENDED_LIMIT_INFORMATION::default();
            info.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
            let _ = SetInformationJobObject(
                job,
                JobObjectExtendedLimitInformation,
                &info as *const _ as *const _,
                std::mem::size_of::<JOBOBJECT_EXTENDED_LIMIT_INFORMATION>() as u32,
            );
            job.0 as usize
        });
        (raw != 0).then(|| HANDLE(raw as *mut _))
    }

    pub fn adopt(child: &Child) {
        let Some(job) = handle() else { return };
        unsafe {
            if let Ok(p) = OpenProcess(PROCESS_SET_QUOTA | PROCESS_TERMINATE, false, child.id()) {
                let _ = AssignProcessToJobObject(job, p);
                let _ = CloseHandle(p);
            }
        }
    }
}

#[cfg(not(windows))]
pub(crate) mod job {
    pub fn adopt(_c: &std::process::Child) {}
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_engine_stop_ack_is_accepted() {
        assert!(stop_ack("Stopped 2 task(s)."));
        assert!(stop_ack("No active task to stop."));
        assert!(!stop_ack("Stopped all tasks."));
        assert!(!stop_ack("Stopped 2 task(s). More text"));
        assert!(!stop_ack("Stopped  task(s)."));
    }

    #[test]
    fn failed_end_is_not_a_success_and_old_end_keeps_current_turn() {
        let mut turns = Turns { current: "new-task".into() };
        let v = json!({"event":"turn_end","turn_id":"old-task","outcome":"failed","failure_message":"Model failed"});
        let ev = translate(&v, &mut turns).unwrap();
        assert_eq!(ev.kind, "error");
        assert_eq!(turns.current, "new-task");
    }

    #[test]
    fn detects_pdf_text_layer() {
        assert!(pdf_has_text(b"%PDF-1.4 ... /Font << /F1 5 0 R >>"));
        assert!(!pdf_has_text(b"%PDF-1.4 ... /XObject << /Im0 3 0 R >> /Image"));
    }

    #[test]
    fn managed_config_keeps_user_fields_and_enforces_limits() {
        let user = json!({
            "api": { "port": 8900 },
            "channels": { "email": { "enabled": true }, "websocket": { "port": 1 } },
            "modelPresets": { "primary": { "model": "x/y", "temperature": 0.2 } },
            "tools": { "exec": { "enable": true }, "web": { "proxy": "p" } }
        });
        let c = managed_config(user.clone(), &HaloTools::default());
        assert!(c.pointer("/tools/mcpServers/halo_mail").is_none());
        assert!(c.pointer("/tools/mcpServers/halo_pc").is_none());
        let t = HaloTools { python: "py.exe".into(), mail: Some("m.py".into()), pc: Some(("pc.py".into(), "w.exe".into())) };
        let m = managed_config(user, &t);
        assert_eq!(m.pointer("/tools/mcpServers/halo_pc/env/HALO_WINMCP"), Some(&json!("w.exe")));
        assert_eq!(m.pointer("/tools/mcpServers/halo_pc/env/ANONYMIZED_TELEMETRY"), Some(&json!("false")));
        assert_eq!(m.pointer("/tools/mcpServers/halo_mail/args"), Some(&json!(["-I", "m.py"])));
        assert_eq!(m.pointer("/tools/mcpServers/halo_mail/env/HALO_MAIL_PASS"), Some(&json!("${HALO_MAIL_PASS}")));
        assert!(c.get("api").is_none());
        assert_eq!(c.pointer("/channels/email/enabled"), Some(&json!(true)));
        assert_eq!(c.pointer("/channels/websocket/port"), Some(&json!(WS_PORT)));
        assert_eq!(c.pointer("/channels/websocket/allowFrom"), Some(&json!(["halo"])));
        assert_eq!(c.pointer("/modelPresets/primary/model"), Some(&json!("x/y")));
        assert_eq!(c.pointer("/modelPresets/primary/temperature"), Some(&json!(0.2)));
        assert_eq!(c.pointer("/tools/exec/enable"), Some(&json!(false)));
        assert_eq!(c.pointer("/tools/cliApps/enable"), Some(&json!(false)));
        assert_eq!(c.pointer("/tools/web/proxy"), Some(&json!("p")));
        assert_eq!(c.pointer("/gateway/port"), Some(&json!(HEALTH_PORT)));
        assert_eq!(c.pointer("/providers/openrouter/apiKey"), Some(&json!("${HALO_OPENROUTER_KEY}")));
    }

    #[test]
    fn routes_deltas_to_running_turn() {
        let mut t = Turns::default();
        let ev = |v: Value, t: &mut Turns| translate(&v, t);
        assert!(ev(json!({"event":"goal_status","status":"running","turn_id":"cron:ab:1"}), &mut t).is_none());
        let d = ev(json!({"event":"delta","text":"Su ic"}), &mut t).unwrap();
        assert_eq!((d.kind, d.turn.as_str(), d.text.as_str()), ("delta", "cron:ab:1", "Su ic"));
        let tool = ev(json!({"event":"message","text":"","tool_events":[{"name":"cron"}]}), &mut t).unwrap();
        assert_eq!((tool.kind, tool.text.as_str()), ("tool", "cron"));
        let end = ev(json!({"event":"turn_end","turn_id":"cron:ab:1"}), &mut t).unwrap();
        assert_eq!((end.kind, end.turn.as_str()), ("end", "cron:ab:1"));
        // Kimliksiz tur: kullanici turu.
        ev(json!({"event":"goal_status","status":"running"}), &mut t);
        assert_eq!(ev(json!({"event":"delta","text":"x"}), &mut t).unwrap().turn, "user");
    }

    #[test]
    fn parses_tasks_without_system_jobs() {
        let v = json!({"jobs":[
            {"id":"dream","name":"dream","protected":true,"schedule":{"kind":"every"}},
            {"id":"ab12","name":"Su","enabled":true,"schedule":{"kind":"at","at_ms":5},"payload":{"message":"Su ic"},"state":{"next_run_at_ms":5}}
        ]});
        let t = parse_tasks(&v);
        assert_eq!(t.len(), 1);
        assert_eq!((t[0].id.as_str(), t[0].kind.as_str(), t[0].at_ms, t[0].message.as_str()), ("ab12", "at", Some(5), "Su ic"));
    }

    #[test]
    fn history_strips_time_note_and_tool_rows() {
        let v = json!({"messages":[
            {"role":"user","content":"Hatirlat\n\n[Halo: su an 2026-10-26 16:31 Pazartesi (Europe/Istanbul)]"},
            {"role":"assistant","content":""},
            {"role":"tool","content":"cron(...)"},
            {"role":"assistant","content":"Tamam."}
        ]});
        let h = parse_history(&v, 20);
        assert_eq!(h, vec![
            HistoryItem { role: "user".into(), text: "Hatirlat".into() },
            HistoryItem { role: "assistant".into(), text: "Tamam.".into() },
        ]);
        assert_eq!(parse_history(&v, 1).len(), 1);
    }

    #[test]
    fn maps_shelf_file_types() {
        assert_eq!(mime_of("a.PDF"), Some("application/pdf"));
        assert_eq!(mime_of("rapor.docx").map(|m| m.ends_with("document")), Some(true));
        assert_eq!(mime_of("x.exe"), None);
    }
}
