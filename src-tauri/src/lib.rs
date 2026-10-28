//! Halo (Tauri v2): ekranin ust ortasinda yasayan notch.

mod approval;
mod assistant;
mod autostart;
mod drag;
mod lyrics;
mod mail;
mod media;
mod openrouter;
mod pcstat;
mod runtime;
mod peripherals;
mod secret;
mod shelf;
mod store;
mod tasks;
mod system;
mod tray;
mod voice;
mod window;

use std::sync::atomic::{AtomicU8, Ordering};
use std::sync::Mutex;

use tauri::{AppHandle, Manager};
use tauri_plugin_opener::OpenerExt;

/// Hakkinda ekranindaki baglantilar; yalnizca bu adresler acilir.
const LINKS: &[&str] = &["https://x.com/palamut62", "https://github.com/palamut62"];

#[tauri::command]
fn open_link(app: AppHandle, url: String) -> Result<(), String> {
    if !LINKS.contains(&url.as_str()) {
        return Err("Izin verilmeyen baglanti.".into());
    }
    app.opener().open_url(url, None::<&str>).map_err(|_| "Baglanti acilamadi.".to_string())
}

/// Arayuz hazir olunca yoklayicilarin son degerleri yeniden gondermesi icin bit bayraklari
/// (1: pencere, 2: sistem, 4: medya). Ilk olaylar dinleyici baglanmadan once kaybolabilir.
pub static RESYNC: AtomicU8 = AtomicU8::new(0);

pub fn take_resync(bit: u8) -> bool {
    RESYNC.fetch_and(!bit, Ordering::AcqRel) & bit != 0
}

#[tauri::command]
fn resync() {
    RESYNC.store(0b111, Ordering::Release);
}

/// Gelistirme: arayuz olcumlerini (kare hizi vb.) terminale yazar.
#[tauri::command]
fn debug_log(msg: String) {
    #[cfg(debug_assertions)]
    println!("[ui] {msg}");
    let _ = msg;
}

#[tauri::command]
fn app_version(app: AppHandle) -> String {
    app.package_info().version.to_string()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|_app, _args, _cwd| {}))
        .plugin(tauri_plugin_opener::init())
        .manage(window::WinState::default())
        .manage(assistant::Assistant::default())
        .manage(tasks::Tasks::default())
        .manage(tray::TrayState(Mutex::new(None)))
        .invoke_handler(tauri::generate_handler![
            window::set_hit_rect,
            window::set_force_interactive,
            media::media_control,
            lyrics::get_lyrics,
            store::store_load,
            store::store_save,
            shelf::shelf_list,
            shelf::shelf_add,
            shelf::shelf_open,
            shelf::shelf_drag,
            system::set_peak,
            shelf::shelf_remove,
            shelf::shelf_clear,
            tray::tray_sync,
            open_link,
            assistant::assistant_status,
            assistant::assistant_send,
            assistant::assistant_cancel,
            tasks::task_history,
            assistant::assistant_new_chat,
            assistant::assistant_history,
            approval::approval_answer,
            pcstat::pc_status,
            runtime::runtime_status,
            mail::mail_get,
            mail::mail_guess,
            mail::mail_set,
            mail::mail_clear,
            assistant::assistant_set_model,
            assistant::assistant_tasks,
            assistant::assistant_task,
            openrouter::or_key_status,
            openrouter::or_key_set,
            openrouter::or_key_clear,
            openrouter::or_models,
            openrouter::or_test,
            voice::voice_listen,
            voice::voice_stop_listen,
            voice::voice_handsfree,
            voice::mic_unmute,
            voice::voice_set_key,
            voice::tts_status,
            voice::tts_start,
            voice::tts_say,
            voice::tts_stop,
            resync,
            debug_log,
            app_version,
        ])
        .setup(|app| {
            let handle = app.handle().clone();
            if let Some(win) = app.get_webview_window("main") {
                window::place(&win)?;
                win.set_ignore_cursor_events(true)?;
                win.show()?;
            }
            tray::setup(&handle)?;
            window::start(handle.clone());
            system::start(handle.clone());
            system::start_peak(handle.clone());
            peripherals::start(handle.clone());
            assistant::start(&handle);
            voice::start_hotkey(handle.clone());
            approval::start(handle.clone());
            media::start(handle);
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Halo baslatilamadi")
        .run(|app, ev| {
            if let tauri::RunEvent::Exit = ev {
                assistant::stop(app);
            }
        });
}
