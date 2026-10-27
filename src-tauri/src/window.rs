//! Notch penceresi: konumlandirma, imlec takibi ve tiklama gecirme.
//!
//! Pencere saydam ve sabit boyutludur; notch'un disinda kalan alan tiklamalari alttaki
//! pencereye gecirir. Arayuz o anki notch dikdortgenini `set_hit_rect` ile bildirir,
//! bu dongu imlec o dikdortgenin icindeyken pencereyi tiklanabilir yapar.

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::thread;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager, PhysicalPosition, WebviewWindow};

pub const WIN_W: f64 = 640.0;

#[derive(Default, Clone, Copy, Deserialize, Debug, PartialEq)]
pub struct HitRect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

impl HitRect {
    pub fn contains(&self, px: f64, py: f64) -> bool {
        px >= self.x && px <= self.x + self.w && py >= self.y && py <= self.y + self.h
    }
}

#[derive(Default)]
pub struct WinState {
    pub hit: Mutex<HitRect>,
    /// Metin girisi gibi durumlarda arayuz pencereyi gecici olarak hep tiklanabilir tutar.
    pub force_interactive: AtomicBool,
}

#[derive(Serialize, Clone, PartialEq)]
struct Cursor {
    x: f64,
    y: f64,
}

/// Pencereyi birincil monitorun ust ortasina yerlestirir.
pub fn place(window: &WebviewWindow) -> tauri::Result<()> {
    let monitor = match window.primary_monitor()? {
        Some(m) => m,
        None => match window.current_monitor()? {
            Some(m) => m,
            None => return Ok(()),
        },
    };
    let scale = monitor.scale_factor();
    let w = (WIN_W * scale).round() as i32;
    let x = monitor.position().x + (monitor.size().width as i32 - w) / 2;
    window.set_position(PhysicalPosition::new(x, monitor.position().y))
}

pub fn start(app: AppHandle) {
    thread::spawn(move || {
        let mut last_cursor: Option<Cursor> = None;
        let mut interactive = true;
        let mut tick: u32 = 0;
        let mut last_full: Option<bool> = None;
        loop {
            thread::sleep(Duration::from_millis(16));
            tick = tick.wrapping_add(1);
            let Some(window) = app.get_webview_window("main") else { continue };
            let (Ok(cur), Ok(pos), Ok(scale)) =
                (window.cursor_position(), window.outer_position(), window.scale_factor())
            else {
                continue;
            };
            let rel = Cursor {
                x: ((cur.x - pos.x as f64) / scale * 10.0).round() / 10.0,
                y: ((cur.y - pos.y as f64) / scale * 10.0).round() / 10.0,
            };
            if last_cursor.as_ref() != Some(&rel) {
                let _ = app.emit("halo://cursor", rel.clone());
                last_cursor = Some(rel.clone());
            }
            let state = app.state::<WinState>();
            let hit = *state.hit.lock().unwrap_or_else(|e| e.into_inner());
            let inside = state.force_interactive.load(Ordering::Relaxed) || hit.contains(rel.x, rel.y);
            if inside != interactive {
                let r = window.set_ignore_cursor_events(!inside);
                #[cfg(debug_assertions)]
                println!("[win] interactive={inside} cur=({},{}) hit={:?} sonuc={:?}", rel.x, rel.y, hit, r.is_ok());
                let _ = r;
                interactive = inside;
            }
            if crate::take_resync(1) {
                last_cursor = None;
                last_full = None;
            }
            if tick % 15 == 0 || last_full.is_none() {
                let full = platform::foreground_covers_screen(&window);
                if last_full != Some(full) {
                    let _ = app.emit("halo://fullscreen", full);
                    last_full = Some(full);
                }
            }
        }
    });
}

#[tauri::command]
pub fn set_hit_rect(state: tauri::State<'_, WinState>, rect: HitRect) {
    *state.hit.lock().unwrap_or_else(|e| e.into_inner()) = rect;
}

/// Metin girisi odaklaninca: pencere tiklamaya acik kalir ve klavye odagi alir.
/// (Pencere `focus: false` ile acilir; aksi halde tuslar ondeki uygulamaya gider.)
#[tauri::command]
pub fn set_force_interactive(window: tauri::WebviewWindow, state: tauri::State<'_, WinState>, on: bool) {
    state.force_interactive.store(on, Ordering::Relaxed);
    if on {
        let _ = window.set_ignore_cursor_events(false);
        let _ = window.set_focus();
    }
}

#[cfg(windows)]
mod platform {
    use tauri::WebviewWindow;
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::Graphics::Gdi::{GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST};
    use windows::Win32::UI::WindowsAndMessaging::{GetClassNameW, GetForegroundWindow, GetWindowRect, IsZoomed};

    /// On plandaki pencere buyutulmus ya da tam ekransa true (masaustu ve gorev cubugu haric).
    pub fn foreground_covers_screen(own: &WebviewWindow) -> bool {
        unsafe {
            let fg = GetForegroundWindow();
            if fg.0.is_null() {
                return false;
            }
            if let Ok(h) = own.hwnd() {
                if h.0 == fg.0 {
                    return false;
                }
            }
            let mut buf = [0u16; 64];
            let n = GetClassNameW(fg, &mut buf) as usize;
            let class = String::from_utf16_lossy(&buf[..n]);
            if matches!(class.as_str(), "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd") {
                return false;
            }
            if IsZoomed(fg).as_bool() {
                return true;
            }
            covers_monitor(fg)
        }
    }

    unsafe fn covers_monitor(hwnd: HWND) -> bool {
        let mut r = RECT::default();
        if GetWindowRect(hwnd, &mut r).is_err() {
            return false;
        }
        let mon = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        let mut mi = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..Default::default() };
        if !GetMonitorInfoW(mon, &mut mi).as_bool() {
            return false;
        }
        let m = mi.rcMonitor;
        // Tam ekran ya da notch'un altini kaplayan buyuk pencere (kendi cercevesini cizen
        // uygulamalar buyutuldugunde IsZoomed false donebilir; ust kenara dayanmalari yeterli).
        let cx = (m.left + m.right) / 2;
        let full = r.left <= m.left && r.top <= m.top && r.right >= m.right && r.bottom >= m.bottom;
        let under_notch = r.top <= m.top + 2 && r.left <= cx && r.right >= cx && (r.right - r.left) * 2 >= m.right - m.left;
        full || under_notch
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn foreground_covers_screen(_own: &tauri::WebviewWindow) -> bool {
        false
    }
}

#[cfg(test)]
mod tests {
    use super::HitRect;

    #[test]
    fn hit_rect_contains_edges() {
        let r = HitRect { x: 10.0, y: 0.0, w: 100.0, h: 30.0 };
        assert!(r.contains(10.0, 0.0));
        assert!(r.contains(110.0, 30.0));
        assert!(!r.contains(9.9, 5.0));
        assert!(!r.contains(50.0, 30.1));
    }
}
