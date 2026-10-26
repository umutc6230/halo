//! Sistem tepsisi: Windows ile baslat, Minimal notch, Dil, Hakkinda, Cikis.
//! Minimal/dil/hakkinda arayuze `halo://tray` olayi olarak gider; ayar arayuzun kaydinda yasar.

use std::sync::Mutex;

use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, Wry};

use crate::autostart;

pub struct TrayItems {
    minimal: CheckMenuItem<Wry>,
    pet: CheckMenuItem<Wry>,
    lang: MenuItem<Wry>,
    autostart: CheckMenuItem<Wry>,
}

pub struct TrayState(pub Mutex<Option<TrayItems>>);

pub fn setup(app: &AppHandle) -> tauri::Result<()> {
    let autostart = CheckMenuItem::with_id(app, "autostart", "Windows ile başlat", true, autostart::is_enabled(), None::<&str>)?;
    let minimal = CheckMenuItem::with_id(app, "minimal", "Minimal notch", true, false, None::<&str>)?;
    let pet = CheckMenuItem::with_id(app, "pet", "Maskot", true, true, None::<&str>)?;
    let lang = MenuItem::with_id(app, "lang", "Dil: Türkçe", true, None::<&str>)?;
    let about = MenuItem::with_id(app, "about", "Halo hakkında", true, None::<&str>)?;
    let quit = MenuItem::with_id(app, "quit", "Çıkış", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[&autostart, &pet, &minimal, &lang, &PredefinedMenuItem::separator(app)?, &about, &quit],
    )?;
    // Yalnizca gelistirme surumu: bildirim balonunu elle tetiklemek icin.
    #[cfg(debug_assertions)]
    menu.append(&MenuItem::with_id(app, "test-notice", "Test: bildirim", true, None::<&str>)?)?;
    #[cfg(debug_assertions)]
    menu.append(&MenuItem::with_id(app, "test-pet", "Test: maskot", true, None::<&str>)?)?;
    TrayIconBuilder::with_id("halo-tray")
        .icon(Image::from_bytes(include_bytes!("../icons/tray.png"))?)
        .tooltip("Halo")
        .menu(&menu)
        .show_menu_on_left_click(true)
        .on_menu_event(|app, ev| match ev.id().as_ref() {
            "quit" => app.exit(0),
            "autostart" => {
                let on = !autostart::is_enabled();
                let _ = autostart::set_enabled(on);
                if let Some(items) = app.state::<TrayState>().0.lock().ok().as_ref().and_then(|g| g.as_ref()) {
                    let _ = items.autostart.set_checked(autostart::is_enabled());
                }
            }
            id @ ("minimal" | "pet" | "lang" | "about" | "test-notice" | "test-pet") => {
                let _ = app.emit("halo://tray", id.to_string());
            }
            _ => {}
        })
        .build(app)?;
    *app.state::<TrayState>().0.lock().unwrap_or_else(|e| e.into_inner()) = Some(TrayItems { minimal, pet, lang, autostart });
    Ok(())
}

/// Arayuz ayarlari degisince tepsi isaretlerini esitler.
#[tauri::command]
pub fn tray_sync(state: tauri::State<'_, TrayState>, minimal: bool, pet: bool, lang: String) {
    if let Some(items) = state.0.lock().ok().as_ref().and_then(|g| g.as_ref()) {
        let _ = items.minimal.set_checked(minimal);
        let _ = items.pet.set_checked(pet);
        let _ = items.lang.set_text(if lang == "en" { "Language: English" } else { "Dil: Türkçe" });
    }
}
