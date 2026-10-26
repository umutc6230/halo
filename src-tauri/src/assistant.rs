//! Asistan: arka planda calisan nanobot (OpenAI uyumlu API, 127.0.0.1:8900) ile konusma.
//!
//! - nanobot `%LOCALAPPDATA%\halo\nanobot-venv` altinda kurulu, ayarlari `%APPDATA%\halo\nanobot`.
//! - OpenRouter anahtari ve yerel API anahtari yalnizca nanobot surecine ortam degiskeni olarak
//!   verilir; arayuze (WebView) hicbir anahtar gitmez.
//! - Yerel API anahtari bir kez uretilir ve saklanir; boylece bilgisayardaki baska programlar
//!   asistana komut gonderemez.

use std::fs;
use std::io::Read;
use std::path::PathBuf;
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};

const PORT: u16 = 8900;

#[derive(Default)]
pub struct Assistant {
    child: Mutex<Option<Child>>,
}

#[derive(Serialize, Clone)]
pub struct Status {
    pub installed: bool,
    pub ready: bool,
}

#[derive(Serialize, Clone)]
struct Delta {
    session: String,
    delta: String,
}

fn exe() -> Option<PathBuf> {
    let p = PathBuf::from(std::env::var_os("LOCALAPPDATA")?).join(r"halo\nanobot-venv\Scripts\nanobot.exe");
    p.exists().then_some(p)
}

fn home() -> Option<PathBuf> {
    Some(PathBuf::from(std::env::var_os("APPDATA")?).join(r"halo\nanobot"))
}

/// Saklanan yerel API anahtari; yoksa uretir.
fn api_key() -> Option<String> {
    let path = home()?.join("api.key");
    if let Ok(k) = fs::read_to_string(&path) {
        let k = k.trim().to_string();
        if k.len() >= 32 {
            return Some(k);
        }
    }
    let mut bytes = [0u8; 24];
    getrandom::getrandom(&mut bytes).ok()?;
    let key: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    crate::store::write_atomic(&path, key.as_bytes()).ok()?;
    Some(key)
}

/// Kullanici ortamindaki anahtar tirnakla kaydedilmis olabilir ("sk-or..."); temizlenir.
fn openrouter_key() -> Option<String> {
    let raw = std::env::var("OPENROUTER_API_KEY").ok()?;
    let k = raw.trim().trim_matches('"').trim_matches('\'').trim().to_string();
    (!k.is_empty()).then_some(k)
}

fn base() -> String {
    format!("http://127.0.0.1:{PORT}")
}

fn client(timeout: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(timeout))
        .build()
        .map_err(|_| "Ag istemcisi olusturulamadi.".to_string())
}

async fn healthy() -> bool {
    match client(2) {
        Ok(c) => c.get(format!("{}/health", base())).send().await.map(|r| r.status().is_success()).unwrap_or(false),
        Err(_) => false,
    }
}

/// Uygulama acilisinda nanobot'u (kuruluysa) gorunmez sekilde baslatir.
pub fn start(app: &AppHandle) {
    let (Some(exe), Some(home), Some(key)) = (exe(), home(), api_key()) else { return };
    let Some(or_key) = openrouter_key() else { return };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        if healthy().await {
            return; // Onceki oturumdan kalan sunucu ayni anahtarla calisiyor.
        }
        let log = fs::File::create(home.join("serve.log")).ok();
        let mut cmd = Command::new(exe);
        cmd.args(["serve", "--host", "127.0.0.1", "--port", &PORT.to_string()])
            .arg("--config")
            .arg(home.join("config.json"))
            .arg("--workspace")
            .arg(home.join("workspace"))
            .current_dir(&home)
            .env("HALO_OPENROUTER_KEY", or_key)
            .env("HALO_NANOBOT_KEY", key)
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
        match cmd.spawn() {
            Ok(child) => {
                *app.state::<Assistant>().child.lock().unwrap_or_else(|e| e.into_inner()) = Some(child);
            }
            Err(e) => eprintln!("nanobot baslatilamadi: {e}"),
        }
    });
}

/// Halo kapanirken nanobot'u kapatir.
pub fn stop(app: &AppHandle) {
    if let Some(mut c) = app.state::<Assistant>().child.lock().unwrap_or_else(|e| e.into_inner()).take() {
        let _ = c.kill();
        let _ = c.wait();
    }
}

#[tauri::command]
pub async fn assistant_status() -> Status {
    Status { installed: exe().is_some(), ready: healthy().await }
}

/// Mesaj (+ istege bagli raf dosyalari) gonderir. Cevap parca parca `halo://assistant`
/// olayiyla akar; tamamlaninca tam metin doner.
#[tauri::command]
pub async fn assistant_send(app: AppHandle, session: String, text: String, files: Vec<String>) -> Result<String, String> {
    let key = api_key().ok_or("Asistan anahtari okunamadi.")?;
    if !healthy().await {
        return Err("Asistan hazir degil. Biraz sonra tekrar dene.".into());
    }
    let c = client(300)?;
    let url = format!("{}/v1/chat/completions", base());
    if !files.is_empty() {
        // Dosyalar: multipart (PDF/Word/Excel metni nanobot'ta cikarilir, resimler gorsel modele gider).
        let mut form = reqwest::multipart::Form::new().text("message", text).text("session_id", session.clone());
        for name in &files {
            let path = crate::shelf::path_of(name)?;
            let mut buf = Vec::new();
            fs::File::open(&path).and_then(|mut f| f.read_to_end(&mut buf)).map_err(|_| format!("Dosya okunamadi: {name}"))?;
            // Taranmis PDF (metin katmani yok): nanobot OCR yapamaz; sayfalari resme cevirip gonder.
            if name.to_lowercase().ends_with(".pdf") && !pdf_has_text(&buf) {
                let pages = pdf::render_pages(&path, 10).map_err(|_| format!("PDF sayfalari okunamadi: {name}"))?;
                for (i, png) in pages.into_iter().enumerate() {
                    form = form.part("files", reqwest::multipart::Part::bytes(png).file_name(format!("{name}-sayfa{}.png", i + 1)));
                }
                continue;
            }
            if buf.len() > 10 * 1024 * 1024 {
                return Err(format!("{name} 10 MB sinirini asiyor."));
            }
            form = form.part("files", reqwest::multipart::Part::bytes(buf).file_name(name.clone()));
        }
        let resp = c.post(&url).bearer_auth(&key).multipart(form).send().await.map_err(|_| "Asistana ulasilamadi.".to_string())?;
        let status = resp.status();
        let body: serde_json::Value = resp.json().await.map_err(|_| "Asistan cevabi okunamadi.".to_string())?;
        if !status.is_success() {
            return Err(body.pointer("/error/message").and_then(|v| v.as_str()).unwrap_or("Asistan hata verdi.").to_string());
        }
        let out = body.pointer("/choices/0/message/content").and_then(|v| v.as_str()).unwrap_or("").to_string();
        let _ = app.emit("halo://assistant", Delta { session, delta: out.clone() });
        return Ok(out);
    }
    let body = serde_json::json!({
        "messages": [{ "role": "user", "content": text }],
        "session_id": session,
        "stream": true,
    });
    let mut resp = c.post(&url).bearer_auth(&key).json(&body).send().await.map_err(|_| "Asistana ulasilamadi.".to_string())?;
    if !resp.status().is_success() {
        let msg: serde_json::Value = resp.json().await.unwrap_or_default();
        return Err(msg.pointer("/error/message").and_then(|v| v.as_str()).unwrap_or("Asistan hata verdi.").to_string());
    }
    let (mut out, mut pending) = (String::new(), String::new());
    while let Some(chunk) = resp.chunk().await.map_err(|_| "Asistan baglantisi koptu.".to_string())? {
        pending.push_str(&String::from_utf8_lossy(&chunk));
        while let Some(i) = pending.find('\n') {
            let line: String = pending.drain(..=i).collect();
            if let Some(d) = sse_delta(line.trim()) {
                out.push_str(&d);
                let _ = app.emit("halo://assistant", Delta { session: session.clone(), delta: d });
            }
        }
    }
    Ok(out)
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

/// `data: {...}` SSE satirindan icerik parcasini cikarir.
pub fn sse_delta(line: &str) -> Option<String> {
    let data = line.strip_prefix("data:")?.trim();
    if data == "[DONE]" {
        return None;
    }
    let v: serde_json::Value = serde_json::from_str(data).ok()?;
    v.pointer("/choices/0/delta/content").and_then(|c| c.as_str()).filter(|s| !s.is_empty()).map(str::to_string)
}

#[cfg(test)]
mod tests {
    use super::{pdf_has_text, sse_delta};

    #[test]
    fn detects_pdf_text_layer() {
        assert!(pdf_has_text(b"%PDF-1.4 ... /Font << /F1 5 0 R >>"));
        assert!(!pdf_has_text(b"%PDF-1.4 ... /XObject << /Im0 3 0 R >> /Image"));
    }

    #[test]
    fn parses_sse_content_chunks() {
        assert_eq!(sse_delta(r#"data: {"choices":[{"delta":{"content":"Mer"}}]}"#), Some("Mer".into()));
        assert_eq!(sse_delta("data: [DONE]"), None);
        assert_eq!(sse_delta(r#"data: {"choices":[{"delta":{}}]}"#), None);
        assert_eq!(sse_delta(": keepalive"), None);
    }
}
