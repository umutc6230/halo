//! Calan medya (Windows GlobalSystemMediaTransportControls): Spotify, tarayici, Medya Oynatici fark etmez.

use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

#[derive(Serialize, Clone, PartialEq, Debug, Default)]
pub struct Media {
    pub active: bool,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub playing: bool,
    /// Saniye; yayinlandigi andaki tahmini konum.
    pub position: f64,
    pub duration: f64,
    /// Kapak degistiginde dolu gelir (data URL); degismediyse None.
    pub art: Option<String>,
}

pub fn start(app: AppHandle) {
    thread::spawn(move || {
        platform::init_thread();
        let mut last: Option<Media> = None;
        let mut last_art_key = String::new();
        loop {
            if crate::take_resync(4) {
                last = None;
                last_art_key.clear();
            }
            let mut m = platform::read().unwrap_or_default();
            let key = format!("{}|{}|{}", m.title, m.artist, m.album);
            if key != last_art_key {
                m.art = platform::read_art();
                last_art_key = key;
            }
            let changed = match &last {
                None => true,
                Some(p) => {
                    p.title != m.title
                        || p.artist != m.artist
                        || p.playing != m.playing
                        || p.active != m.active
                        || (p.duration - m.duration).abs() > 0.5
                        || m.art.is_some()
                        // Konum sicramasi (seek) ya da periyodik senkron.
                        || (m.position - p.position).abs() > 0.2
                }
            };
            if changed {
                let _ = app.emit("halo://media", m.clone());
                m.art = None;
                last = Some(m);
            }
            thread::sleep(Duration::from_millis(500));
        }
    });
}

#[tauri::command]
pub fn media_control(action: String) -> Result<(), String> {
    platform::init_thread();
    platform::control(&action).map_err(|_| "Medya komutu gonderilemedi.".to_string())
}

/// Windows DateTime (1601'den beri 100 ns) cinsinden simdiki zaman.
fn now_filetime() -> i64 {
    let unix = SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_nanos() / 100).unwrap_or(0) as i64;
    unix + 116_444_736_000_000_000
}

#[cfg(windows)]
mod platform {
    use super::{now_filetime, Media};
    use base64::Engine;
    use windows::core::Result;
    use windows::Media::Control::{
        GlobalSystemMediaTransportControlsSession as Session,
        GlobalSystemMediaTransportControlsSessionManager as Manager,
        GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status,
    };
    use windows::Storage::Streams::DataReader;
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};

    pub fn init_thread() {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
    }

    fn session() -> Result<Session> {
        Manager::RequestAsync()?.get()?.GetCurrentSession()
    }

    pub fn read() -> Option<Media> {
        let s = session().ok()?;
        let props = s.TryGetMediaPropertiesAsync().ok()?.get().ok()?;
        let playing = s.GetPlaybackInfo().ok()?.PlaybackStatus().ok()? == Status::Playing;
        let tl = s.GetTimelineProperties().ok()?;
        let start = tl.StartTime().map(|t| t.Duration).unwrap_or(0);
        let end = tl.EndTime().map(|t| t.Duration).unwrap_or(0);
        let mut pos = tl.Position().map(|t| t.Duration).unwrap_or(0) - start;
        if playing {
            if let Ok(updated) = tl.LastUpdatedTime() {
                let drift = now_filetime() - updated.UniversalTime;
                if drift > 0 && drift < 36_000_000_000 {
                    pos += drift;
                }
            }
        }
        let duration = (end - start).max(0) as f64 / 1e7;
        let position = (pos.max(0) as f64 / 1e7).min(if duration > 0.0 { duration } else { f64::MAX });
        Some(Media {
            active: true,
            title: props.Title().map(|h| h.to_string()).unwrap_or_default(),
            artist: props.Artist().map(|h| h.to_string()).unwrap_or_default(),
            album: props.AlbumTitle().map(|h| h.to_string()).unwrap_or_default(),
            playing,
            position,
            duration,
            art: None,
        })
    }

    pub fn read_art() -> Option<String> {
        let s = session().ok()?;
        let props = s.TryGetMediaPropertiesAsync().ok()?.get().ok()?;
        let stream = props.Thumbnail().ok()?.OpenReadAsync().ok()?.get().ok()?;
        let size = stream.Size().ok()? as u32;
        if size == 0 || size > 8 * 1024 * 1024 {
            return None;
        }
        let mime = stream.ContentType().map(|h| h.to_string()).unwrap_or_else(|_| "image/png".into());
        let reader = DataReader::CreateDataReader(&stream.GetInputStreamAt(0).ok()?).ok()?;
        reader.LoadAsync(size).ok()?.get().ok()?;
        let mut buf = vec![0u8; size as usize];
        reader.ReadBytes(&mut buf).ok()?;
        let b64 = base64::engine::general_purpose::STANDARD.encode(&buf);
        Some(format!("data:{};base64,{}", if mime.is_empty() { "image/png" } else { &mime }, b64))
    }

    pub fn control(action: &str) -> Result<()> {
        let s = session()?;
        match action {
            "toggle" => s.TryTogglePlayPauseAsync()?.get().map(|_| ()),
            "next" => s.TrySkipNextAsync()?.get().map(|_| ()),
            "prev" => s.TrySkipPreviousAsync()?.get().map(|_| ()),
            _ => Ok(()),
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::Media;
    pub fn init_thread() {}
    pub fn read() -> Option<Media> {
        None
    }
    pub fn read_art() -> Option<String> {
        None
    }
    pub fn control(_a: &str) -> Result<(), ()> {
        Ok(())
    }
}
