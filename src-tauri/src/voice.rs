//! Sesli asistan:
//! - Dinleme: varsayilan mikrofondan (WASAPI, 16 kHz mono) kayit; sessizlik algilaninca durur.
//! - Yaziya cevirme: OpenRouter `audio/transcriptions` (gpt-4o-mini-transcribe, Turkce).
//! - Seslendirme: yerel TTS Studyo sunucusu (`~/projects/tts-studyo`, Antalia/EMA), 48 kHz int16 PCM
//!   akisi parca parca arayuze gonderilir (Web Audio ile calinir). Port 8790.
//! - Kisayol: Ctrl+Alt+Bosluk (RegisterHotKey; klavye hook'u degil).

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use base64::Engine;
use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};

const RATE: u32 = 16_000;
const FRAME: usize = 320; // 20 ms
/// TTS Studyo'nun kendi 8765'i PhoneShare ile cakisiyor; Halo onu ayri bir portta acar.
const TTS_PORT: u16 = 8790;
const STT_MODEL: &str = "openai/gpt-4o-mini-transcribe";

static LISTENING: AtomicBool = AtomicBool::new(false);
static STOP_LISTEN: AtomicBool = AtomicBool::new(false);
/// Bas-konus: tus basiliyken sessizlikte durma; tus birakilinca biter.
static PTT: AtomicBool = AtomicBool::new(false);
/// Seslendirme nesli: `tts_stop` artirir, suren akislar kendini keser.
static TTS_GEN: AtomicU64 = AtomicU64::new(0);
static TTS_CHILD: Mutex<Option<std::process::Child>> = Mutex::new(None);

#[derive(Serialize, Clone)]
struct Level {
    v: f32,
}

// ---------------- sessizlik algilama ----------------

/// Basit enerji tabanli konusma algilayici (20 ms kareler).
pub struct Vad {
    noise: f32,
    frames: u32,
    speech_frames: u32,
    started: bool,
    quiet: u32,
}

pub enum VadState {
    Waiting,
    Speaking,
    /// Konusma bitti (yeterli sessizlik).
    Done,
    /// Hic konusma olmadi.
    Nothing,
}

impl Vad {
    pub fn new() -> Self {
        Vad { noise: 0.004, frames: 0, speech_frames: 0, started: false, quiet: 0 }
    }

    pub fn push(&mut self, rms: f32) -> VadState {
        self.frames += 1;
        // Ilk 300 ms ortam gurultusunu ogren; sonra yalniz sessiz karelerle yavasca guncelle.
        if self.frames <= 15 {
            self.noise = self.noise.max(rms * 0.9).min(0.05);
        }
        let thresh = (self.noise * 3.0).max(0.012);
        let loud = rms > thresh;
        if !loud && self.frames > 15 {
            self.noise = self.noise * 0.98 + rms * 0.02;
        }
        if !self.started {
            self.speech_frames = if loud { self.speech_frames + 1 } else { 0 };
            if self.speech_frames >= 4 {
                self.started = true;
            } else if self.frames > 6 * 50 {
                return VadState::Nothing; // 6 sn icinde konusma yok
            }
            return if self.started { VadState::Speaking } else { VadState::Waiting };
        }
        self.quiet = if loud { 0 } else { self.quiet + 1 };
        if self.quiet >= 55 || self.frames > 30 * 50 {
            return VadState::Done; // ~1.1 sn sessizlik ya da 30 sn sinir
        }
        VadState::Speaking
    }
}

pub fn rms(frame: &[i16]) -> f32 {
    if frame.is_empty() {
        return 0.0;
    }
    let s: f64 = frame.iter().map(|&x| (x as f64 / 32768.0).powi(2)).sum();
    (s / frame.len() as f64).sqrt() as f32
}

pub fn wav(samples: &[i16], rate: u32) -> Vec<u8> {
    let data_len = (samples.len() * 2) as u32;
    let mut out = Vec::with_capacity(44 + data_len as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_len).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes()); // PCM
    out.extend_from_slice(&1u16.to_le_bytes()); // mono
    out.extend_from_slice(&rate.to_le_bytes());
    out.extend_from_slice(&(rate * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    for s in samples {
        out.extend_from_slice(&s.to_le_bytes());
    }
    out
}

/// Kaydi yaziya cevirir (OpenRouter).
async fn transcribe(samples: &[i16], language: &str) -> Result<String, String> {
    let (key, _) = crate::openrouter::current_key().ok_or("OpenRouter anahtari yok.")?;
    let body = json!({
        "model": STT_MODEL,
        "input_audio": { "data": base64::engine::general_purpose::STANDARD.encode(wav(samples, RATE)), "format": "wav" },
        "language": language,
    });
    let resp = reqwest::Client::builder()
        .timeout(Duration::from_secs(60))
        .build()
        .map_err(|_| "Ag istemcisi olusturulamadi.".to_string())?
        .post("https://openrouter.ai/api/v1/audio/transcriptions")
        .bearer_auth(key)
        .header("X-Title", "Halo")
        .json(&body)
        .send()
        .await
        .map_err(|_| "Ses tanima servisine ulasilamadi.".to_string())?;
    let status = resp.status();
    let v: Value = resp.json().await.unwrap_or_default();
    if !status.is_success() {
        let msg = v.pointer("/error/message").and_then(|m| m.as_str()).unwrap_or("Ses tanima hata verdi.");
        return Err(msg.to_string());
    }
    Ok(v.get("text").and_then(|t| t.as_str()).unwrap_or("").trim().to_string())
}

/// Mikrofonu dinler; konusma bitince yaziya cevirip metni dondurur ("" = konusma yok).
/// `ptt`: bas-konus (sessizlikte durmaz, `voice_stop_listen` ile biter).
/// Dinlerken `halo://voice-level` ile seviye, cevirmeye gecerken `halo://voice-phase` gonderir.
#[tauri::command]
pub async fn voice_listen(app: AppHandle, language: String, ptt: bool) -> Result<String, String> {
    // Sessize alinmis mikrofon sessizlik verir; "duyamadim" yerine nedeni soyle.
    if capture::muted() {
        return Err("MIC_MUTED".into());
    }
    if LISTENING.swap(true, Ordering::SeqCst) {
        return Err("Zaten dinleniyor.".into());
    }
    STOP_LISTEN.store(false, Ordering::SeqCst);
    PTT.store(ptt, Ordering::SeqCst);
    let app2 = app.clone();
    let rec = tauri::async_runtime::spawn_blocking(move || capture::record(&app2));
    let result = rec.await.map_err(|_| "Kayit kesildi.".to_string()).and_then(|r| r);
    LISTENING.store(false, Ordering::SeqCst);
    let samples = result?;
    if samples.is_empty() {
        return Ok(String::new());
    }
    let _ = app.emit("halo://voice-phase", "transcribing");
    let lang = if language.starts_with("en") { "en" } else { "tr" };
    transcribe(&samples, lang).await
}

/// Dinlemeyi erken bitirir (kayit yine de yaziya cevrilir).
#[tauri::command]
pub fn voice_stop_listen() {
    STOP_LISTEN.store(true, Ordering::SeqCst);
}

/// Kisa basista bas-konustan eller-serbest moda gecer (sessizlik algilayinca biter).
#[tauri::command]
pub fn voice_handsfree() {
    PTT.store(false, Ordering::SeqCst);
}

#[cfg(windows)]
mod capture {
    use super::*;
    use windows::Win32::Media::Audio::{
        eCapture, eConsole, IAudioCaptureClient, IAudioClient, IMMDeviceEnumerator, MMDeviceEnumerator,
        AUDCLNT_BUFFERFLAGS_SILENT, AUDCLNT_SHAREMODE_SHARED, AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM,
        AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY, WAVEFORMATEX, WAVE_FORMAT_PCM,
    };
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED};

    fn mic_error(e: windows::core::Error) -> String {
        // E_ACCESSDENIED: Windows gizlilik ayari (masaustu uygulamalarinin mikrofon erisimi kapali).
        if e.code().0 as u32 == 0x8007_0005 {
            "Mikrofon erisimi kapali: Ayarlar > Gizlilik > Mikrofon > Masaustu uygulamalari.".into()
        } else {
            "Mikrofon acilamadi.".into()
        }
    }

    fn capture_volume() -> Option<windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume> {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let en: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
            let dev = en.GetDefaultAudioEndpoint(eCapture, eConsole).ok()?;
            dev.Activate(CLSCTX_ALL, None).ok()
        }
    }

    /// Varsayilan mikrofon Windows'ta sessize alinmis mi (alinmissa kayit hep sessizdir).
    pub fn muted() -> bool {
        capture_volume().and_then(|v| unsafe { v.GetMute().ok() }).is_some_and(|m| m.as_bool())
    }

    pub fn unmute() -> bool {
        capture_volume().is_some_and(|v| unsafe { v.SetMute(false, std::ptr::null()).is_ok() })
    }

    pub fn record(app: &AppHandle) -> Result<Vec<i16>, String> {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
            let en: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).map_err(mic_error)?;
            let dev = en.GetDefaultAudioEndpoint(eCapture, eConsole).map_err(|_| "Mikrofon bulunamadi.".to_string())?;
            let client: IAudioClient = dev.Activate(CLSCTX_ALL, None).map_err(mic_error)?;
            // 16 kHz mono int16 iste; Windows aygit bicimine kendisi donusturur.
            let fmt = WAVEFORMATEX {
                wFormatTag: WAVE_FORMAT_PCM as u16,
                nChannels: 1,
                nSamplesPerSec: RATE,
                nAvgBytesPerSec: RATE * 2,
                nBlockAlign: 2,
                wBitsPerSample: 16,
                cbSize: 0,
            };
            client
                .Initialize(
                    AUDCLNT_SHAREMODE_SHARED,
                    AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY,
                    2_000_000,
                    0,
                    &fmt,
                    None,
                )
                .map_err(mic_error)?;
            let cap: IAudioCaptureClient = client.GetService().map_err(mic_error)?;
            client.Start().map_err(mic_error)?;
            let mut all: Vec<i16> = Vec::with_capacity(RATE as usize * 10);
            let mut pending: Vec<i16> = Vec::new();
            let mut vad = Vad::new();
            let mut spoke = false;
            let mut n = 0u32;
            let t0 = Instant::now();
            let outcome = 'rec: loop {
                std::thread::sleep(Duration::from_millis(15));
                loop {
                    let size = cap.GetNextPacketSize().unwrap_or(0);
                    if size == 0 {
                        break;
                    }
                    let mut data = std::ptr::null_mut();
                    let mut frames = 0u32;
                    let mut flags = 0u32;
                    if cap.GetBuffer(&mut data, &mut frames, &mut flags, None, None).is_err() {
                        break 'rec Err("Mikrofon okunamadi.".to_string());
                    }
                    if flags & (AUDCLNT_BUFFERFLAGS_SILENT.0 as u32) != 0 || data.is_null() {
                        pending.extend(std::iter::repeat(0i16).take(frames as usize));
                    } else {
                        pending.extend_from_slice(std::slice::from_raw_parts(data as *const i16, frames as usize));
                    }
                    let _ = cap.ReleaseBuffer(frames);
                }
                while pending.len() >= FRAME {
                    let frame: Vec<i16> = pending.drain(..FRAME).collect();
                    let r = rms(&frame);
                    all.extend_from_slice(&frame);
                    n += 1;
                    if n % 2 == 0 {
                        let _ = app.emit("halo://voice-level", Level { v: (r * 9.0).min(1.0) });
                    }
                    let ptt = PTT.load(Ordering::SeqCst);
                    // Bas-konusta alcak sesli konusma da sayilir; sessizlik kaydi bitirmez.
                    spoke |= ptt && r > 0.02;
                    match vad.push(r) {
                        VadState::Speaking => spoke = true,
                        VadState::Done | VadState::Nothing if !ptt => break 'rec Ok(()),
                        _ => {}
                    }
                }
                let limit = if PTT.load(Ordering::SeqCst) { 90 } else { 32 };
                if STOP_LISTEN.load(Ordering::SeqCst) || t0.elapsed() > Duration::from_secs(limit) {
                    break Ok(());
                }
            };
            let _ = client.Stop();
            outcome?;
            Ok(if spoke { all } else { Vec::new() })
        }
    }
}

#[cfg(not(windows))]
mod capture {
    use super::*;
    pub fn muted() -> bool {
        false
    }
    pub fn unmute() -> bool {
        false
    }
    pub fn record(_app: &AppHandle) -> Result<Vec<i16>, String> {
        Err("Desteklenmiyor.".into())
    }
}

/// Mikrofonu acar (yalniz kullanici "Ac" dugmesine basinca cagrilir).
#[tauri::command]
pub fn mic_unmute() -> Result<(), String> {
    capture::unmute().then_some(()).ok_or_else(|| "Mikrofon acilamadi.".to_string())
}

// ---------------- TTS Studyo ----------------

fn tts_dir() -> Option<PathBuf> {
    let d = PathBuf::from(std::env::var_os("USERPROFILE")?).join(r"projects\tts-studyo");
    (d.join(r".venv\Scripts\python.exe").exists() && d.join(r"app\main.py").exists()).then_some(d)
}

fn http(secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(secs))
        .build()
        .map_err(|_| "Ag istemcisi olusturulamadi.".to_string())
}

async fn tts_models() -> Option<Value> {
    let r = http(2).ok()?.get(format!("http://127.0.0.1:{TTS_PORT}/api/models")).send().await.ok()?;
    r.status().is_success().then_some(())?;
    // Portta baska bir uygulama olabilir: TTS Studyo model listesi (dizi) dondurur.
    let v: Value = r.json().await.ok()?;
    v.as_array()?.iter().any(|m| m.get("key").is_some()).then_some(v)
}

#[derive(Serialize)]
pub struct TtsStatus {
    installed: bool,
    running: bool,
    /// hazir (isinmis) modeller: "antalia", "ema"
    ready: Vec<String>,
}

#[tauri::command]
pub async fn tts_status() -> TtsStatus {
    let models = tts_models().await;
    let ready = models
        .as_ref()
        .and_then(|v| v.as_array())
        .map(|a| {
            a.iter()
                .filter(|m| m.get("ready").and_then(|r| r.as_bool()).unwrap_or(false))
                .filter_map(|m| m.get("key")?.as_str().map(str::to_string))
                .collect()
        })
        .unwrap_or_default();
    TtsStatus { installed: tts_dir().is_some(), running: models.is_some(), ready }
}

/// TTS Studyo sunucusunu (calismiyorsa) gorunmez baslatir; Halo kapaninca o da kapanir.
#[tauri::command]
pub async fn tts_start() -> Result<(), String> {
    if tts_models().await.is_some() {
        return Ok(());
    }
    let dir = tts_dir().ok_or("TTS Studyo bulunamadi (~/projects/tts-studyo).")?;
    {
        let mut guard = TTS_CHILD.lock().unwrap_or_else(|e| e.into_inner());
        let alive = guard.as_mut().is_some_and(|c| c.try_wait().ok().flatten().is_none());
        if !alive {
            let log = std::fs::File::create(crate::store::data_dir().ok_or("Veri klasoru yok.")?.join("tts.log")).ok();
            let mut cmd = std::process::Command::new(dir.join(r".venv\Scripts\python.exe"));
            cmd.args(["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", &TTS_PORT.to_string()])
                .current_dir(&dir)
                .env("HF_HUB_OFFLINE", "1")
                .env("PYTHONIOENCODING", "utf-8")
                .stdin(std::process::Stdio::null());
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
            let child = cmd.spawn().map_err(|_| "TTS Studyo baslatilamadi.".to_string())?;
            crate::assistant::job::adopt(&child);
            *guard = Some(child);
        }
    }
    // torch yuklemesi birkac sn surer.
    for _ in 0..90 {
        if tts_models().await.is_some() {
            return Ok(());
        }
        tokio::time::sleep(Duration::from_millis(500)).await;
    }
    Err("TTS Studyo acilmadi (tts.log).".into())
}

#[derive(Serialize, Clone)]
struct Chunk {
    id: u64,
    /// base64 int16 48 kHz mono
    pcm: String,
}

/// Metni seslendirir: PCM parcalari `halo://tts` ile akar; akis bitince doner.
#[tauri::command]
pub async fn tts_say(app: AppHandle, id: u64, text: String, model: String, speed: f32) -> Result<(), String> {
    let gen = TTS_GEN.load(Ordering::SeqCst);
    if !["antalia", "ema"].contains(&model.as_str()) {
        return Err("Gecersiz ses modeli.".into());
    }
    let text: String = text.trim().chars().take(1500).collect();
    if text.is_empty() {
        return Ok(());
    }
    tts_start().await?;
    let mut resp = http(120)?
        .post(format!("http://127.0.0.1:{TTS_PORT}/api/tts/stream"))
        .json(&json!({ "model": model, "text": text, "speed": speed.clamp(0.5, 2.0) }))
        .send()
        .await
        .map_err(|_| "TTS Studyo'ya ulasilamadi.".to_string())?;
    if !resp.status().is_success() {
        let v: Value = resp.json().await.unwrap_or_default();
        return Err(v.get("detail").and_then(|d| d.as_str()).unwrap_or("Seslendirme hata verdi.").to_string());
    }
    let b64 = base64::engine::general_purpose::STANDARD;
    let mut buf: Vec<u8> = Vec::new();
    while let Some(chunk) = resp.chunk().await.map_err(|_| "Seslendirme akisi koptu.".to_string())? {
        if TTS_GEN.load(Ordering::SeqCst) != gen {
            return Ok(()); // durduruldu
        }
        buf.extend_from_slice(&chunk);
        // ~85 ms'lik (8 KB) parcalar; tek bayt kalirsa sonraki parcaya birak (int16 hizasi).
        if buf.len() >= 8192 {
            let take = buf.len() & !1;
            let _ = app.emit("halo://tts", Chunk { id, pcm: b64.encode(&buf[..take]) });
            buf.drain(..take);
        }
    }
    if buf.len() >= 2 && TTS_GEN.load(Ordering::SeqCst) == gen {
        let take = buf.len() & !1;
        let _ = app.emit("halo://tts", Chunk { id, pcm: b64.encode(&buf[..take]) });
    }
    Ok(())
}

#[tauri::command]
pub fn tts_stop() {
    TTS_GEN.fetch_add(1, Ordering::SeqCst);
}

// ---------------- kisayol ----------------

/// Secilebilir konusma tuslari: (ad, ctrl, alt, sanal tus kodu).
pub const KEYS: &[(&str, bool, bool, u32)] = &[
    ("ctrl+alt+space", true, true, 0x20),
    ("ctrl+space", true, false, 0x20),
    ("f8", false, false, 0x77),
    ("f9", false, false, 0x78),
    ("f10", false, false, 0x79),
    ("insert", false, false, 0x2D),
];

static HOTKEY_THREAD: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);

#[derive(Serialize, Clone)]
struct KeyEv {
    phase: &'static str,
    ms: u64,
}

/// Konusma tusunu degistirir (kisayol is parcacigina mesajla bildirilir).
#[tauri::command]
pub fn voice_set_key(key: String) -> Result<(), String> {
    let i = KEYS.iter().position(|k| k.0 == key).ok_or("Gecersiz tus.")?;
    let tid = HOTKEY_THREAD.load(Ordering::SeqCst);
    if tid == 0 {
        return Err("Kisayol hazir degil.".into());
    }
    #[cfg(windows)]
    unsafe {
        use windows::Win32::Foundation::{LPARAM, WPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{PostThreadMessageW, WM_APP};
        PostThreadMessageW(tid, WM_APP + 1, WPARAM(i), LPARAM(0)).map_err(|_| "Tus degistirilemedi.".to_string())?;
    }
    Ok(())
}

/// Konusma tusu: basinca `halo://voice-key` {phase:"down"}, birakinca {phase:"up", ms}.
/// Birakma, tus tetiklendikten sonra yalniz o tusun durumu yoklanarak bulunur (klavye hook'u yok).
pub fn start_hotkey(app: AppHandle) {
    #[cfg(windows)]
    std::thread::spawn(move || unsafe {
        use windows::Win32::System::Threading::GetCurrentThreadId;
        use windows::Win32::UI::Input::KeyboardAndMouse::{
            GetAsyncKeyState, RegisterHotKey, UnregisterHotKey, HOT_KEY_MODIFIERS, MOD_ALT, MOD_CONTROL, MOD_NOREPEAT,
        };
        use windows::Win32::UI::WindowsAndMessaging::{GetMessageW, PeekMessageW, MSG, PM_NOREMOVE, WM_APP, WM_HOTKEY};
        const ID: i32 = 0x4841;
        let mut msg = MSG::default();
        // Mesaj kuyrugunu olustur (PostThreadMessage icin), sonra kimligi yayinla.
        let _ = PeekMessageW(&mut msg, None, 0, 0, PM_NOREMOVE);
        HOTKEY_THREAD.store(GetCurrentThreadId(), Ordering::SeqCst);
        let register = |i: usize| -> bool {
            let (_, ctrl, alt, vk) = KEYS[i];
            let mut m = MOD_NOREPEAT;
            if ctrl {
                m |= MOD_CONTROL;
            }
            if alt {
                m |= MOD_ALT;
            }
            let _ = UnregisterHotKey(None, ID);
            RegisterHotKey(None, ID, HOT_KEY_MODIFIERS(m.0), vk).is_ok()
        };
        let mut current = 0usize;
        if !register(current) {
            let _ = app.emit("halo://voice-key-error", KEYS[current].0);
        }
        while GetMessageW(&mut msg, None, 0, 0).as_bool() {
            if msg.message == WM_APP + 1 {
                let i = msg.wParam.0.min(KEYS.len() - 1);
                if register(i) {
                    current = i;
                } else {
                    let _ = app.emit("halo://voice-key-error", KEYS[i].0);
                    register(current);
                }
            } else if msg.message == WM_HOTKEY {
                let vk = KEYS[current].3 as i32;
                let t0 = std::time::Instant::now();
                let _ = app.emit("halo://voice-key", KeyEv { phase: "down", ms: 0 });
                while GetAsyncKeyState(vk) as u16 & 0x8000 != 0 && t0.elapsed() < Duration::from_secs(120) {
                    std::thread::sleep(Duration::from_millis(20));
                }
                let _ = app.emit("halo://voice-key", KeyEv { phase: "up", ms: t0.elapsed().as_millis() as u64 });
            }
        }
    });
    #[cfg(not(windows))]
    let _ = app;
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wav_header_is_valid() {
        let w = wav(&[0, 1, -1, 32767], 16000);
        assert_eq!(&w[0..4], b"RIFF");
        assert_eq!(&w[8..16], b"WAVEfmt ");
        assert_eq!(u32::from_le_bytes(w[24..28].try_into().unwrap()), 16000);
        assert_eq!(u32::from_le_bytes(w[40..44].try_into().unwrap()), 8);
        assert_eq!(w.len(), 44 + 8);
    }

    #[test]
    fn vad_detects_speech_then_silence() {
        let mut v = Vad::new();
        for _ in 0..20 {
            assert!(matches!(v.push(0.003), VadState::Waiting));
        }
        let mut spoke = false;
        for _ in 0..30 {
            spoke |= matches!(v.push(0.1), VadState::Speaking);
        }
        assert!(spoke);
        let mut done = false;
        for _ in 0..60 {
            done |= matches!(v.push(0.003), VadState::Done);
        }
        assert!(done);
    }

    #[test]
    fn vad_gives_up_without_speech() {
        let mut v = Vad::new();
        let nothing = (0..400).any(|_| matches!(v.push(0.002), VadState::Nothing));
        assert!(nothing);
    }

    #[test]
    fn rms_of_full_scale_square_is_one() {
        assert!((rms(&[32767, -32767]) - 1.0).abs() < 0.001);
        assert_eq!(rms(&[]), 0.0);
    }
}
