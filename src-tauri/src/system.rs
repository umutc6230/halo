//! Pil/sarj, ses seviyesi ve Caps Lock durumu.
//!
//! Nusa bunlar icin dusuk seviyeli klavye hook'u kurar; Halo hook kurmaz, degerleri
//! kisa araliklarla yoklar. Boylece tus disi ses degisiklikleri (ses karisticisi,
//! kulaklik dugmesi) de HUD'u tetikler ve hicbir tus basisi okunmaz.

use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
pub struct Battery {
    pub percent: u8,
    pub charging: bool,
    pub has_battery: bool,
}

#[derive(Serialize, Clone, Copy, PartialEq, Debug)]
pub struct Volume {
    pub level: f32,
    pub muted: bool,
}

/// Muzik calarken kapali kapsuldeki canli ses dalgasi icin tepe seviyesi yayini.
static PEAK_ON: AtomicBool = AtomicBool::new(false);

#[tauri::command]
pub fn set_peak(on: bool) {
    PEAK_ON.store(on, Ordering::Relaxed);
}

/// Cikis sesinin anlik tepe seviyesi (IAudioMeterInformation), 30 Hz; yalnizca istenince.
/// Anlik pil durumu (PC durumu raporu icin).
pub fn battery_now() -> Battery {
    platform::battery()
}

pub fn start_peak(app: AppHandle) {
    thread::spawn(move || {
        let mut meter = None;
        let mut tick: u32 = 0;
        loop {
            thread::sleep(Duration::from_millis(33));
            if !PEAK_ON.load(Ordering::Relaxed) {
                meter = None;
                continue;
            }
            if meter.is_none() || tick % 150 == 0 {
                meter = platform::Meter::new();
            }
            tick = tick.wrapping_add(1);
            if let Some(p) = meter.as_ref().and_then(|m| m.peak()) {
                let _ = app.emit("halo://peak", (p * 1000.0).round() / 1000.0);
            }
        }
    });
}

pub fn start(app: AppHandle) {
    thread::spawn(move || {
        let mut audio = platform::Audio::new();
        let (mut caps, mut vol, mut bat) = (None, None, None);
        let mut last_input = platform::last_input();
        let mut tick: u32 = 0;
        loop {
            if crate::take_resync(2) {
                caps = None;
                vol = None;
                bat = None;
                tick = 0;
            }
            // Kullanici etkinligi (maskot 15 sn hareketsizlikte belirir, dokununca uyanir).
            let li = platform::last_input();
            if li != last_input {
                let _ = app.emit("halo://input", ());
                last_input = li;
            }
            let c = platform::caps_lock();
            if caps != Some(c) {
                let _ = app.emit("halo://caps", c);
                caps = Some(c);
            }
            if tick % 50 == 0 {
                // Varsayilan ses cihazi degismis olabilir (kulaklik takildi vb.).
                audio = platform::Audio::new();
            }
            if let Some(v) = audio.as_ref().and_then(|a| a.read()) {
                // Kucuk float titresimleri HUD acmasin.
                let changed = vol.map_or(true, |p: Volume| (p.level - v.level).abs() > 0.004 || p.muted != v.muted);
                if changed {
                    let _ = app.emit("halo://volume", v);
                    vol = Some(v);
                }
            }
            if tick % 20 == 0 {
                let b = platform::battery();
                if bat != Some(b) {
                    let _ = app.emit("halo://battery", b);
                    bat = Some(b);
                }
            }
            tick = tick.wrapping_add(1);
            thread::sleep(Duration::from_millis(100));
        }
    });
}

#[cfg(windows)]
mod platform {
    use super::{Battery, Volume};
    use windows::Win32::Media::Audio::Endpoints::{IAudioEndpointVolume, IAudioMeterInformation};
    use windows::Win32::Media::Audio::{eConsole, eRender, IMMDeviceEnumerator, MMDeviceEnumerator};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CLSCTX_ALL, COINIT_MULTITHREADED};
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, GetLastInputInfo, LASTINPUTINFO, VK_CAPITAL};

    /// Son klavye/fare girdisinin tick zamani (yalnizca degisimi onemli).
    pub fn last_input() -> u32 {
        let mut li = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
        unsafe {
            let _ = GetLastInputInfo(&mut li);
        }
        li.dwTime
    }

    pub fn caps_lock() -> bool {
        unsafe { GetKeyState(VK_CAPITAL.0 as i32) & 1 == 1 }
    }

    pub fn battery() -> Battery {
        let mut s = SYSTEM_POWER_STATUS::default();
        unsafe {
            if GetSystemPowerStatus(&mut s).is_err() {
                return Battery { percent: 100, charging: false, has_battery: false };
            }
        }
        // BatteryFlag 128: pil yok; BatteryLifePercent 255: bilinmiyor.
        let has_battery = s.BatteryFlag != 128 && s.BatteryLifePercent != 255;
        Battery {
            percent: if s.BatteryLifePercent == 255 { 100 } else { s.BatteryLifePercent.min(100) },
            charging: s.ACLineStatus == 1,
            has_battery,
        }
    }

    pub struct Meter(IAudioMeterInformation);

    impl Meter {
        pub fn new() -> Option<Self> {
            unsafe {
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                let en: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
                let dev = en.GetDefaultAudioEndpoint(eRender, eConsole).ok()?;
                Some(Meter(dev.Activate(CLSCTX_ALL, None).ok()?))
            }
        }

        pub fn peak(&self) -> Option<f32> {
            unsafe { self.0.GetPeakValue().ok() }
        }
    }

    pub struct Audio(IAudioEndpointVolume);

    impl Audio {
        pub fn new() -> Option<Self> {
            unsafe {
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                let en: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL).ok()?;
                let dev = en.GetDefaultAudioEndpoint(eRender, eConsole).ok()?;
                let vol: IAudioEndpointVolume = dev.Activate(CLSCTX_ALL, None).ok()?;
                Some(Audio(vol))
            }
        }

        pub fn read(&self) -> Option<Volume> {
            unsafe {
                let level = self.0.GetMasterVolumeLevelScalar().ok()?;
                let muted = self.0.GetMute().ok()?.as_bool();
                Some(Volume { level, muted })
            }
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use super::{Battery, Volume};
    pub fn caps_lock() -> bool {
        false
    }
    pub fn last_input() -> u32 {
        0
    }
    pub fn battery() -> Battery {
        Battery { percent: 100, charging: false, has_battery: false }
    }
    pub struct Meter;
    impl Meter {
        pub fn new() -> Option<Self> {
            None
        }
        pub fn peak(&self) -> Option<f32> {
            None
        }
    }
    pub struct Audio;
    impl Audio {
        pub fn new() -> Option<Self> {
            None
        }
        pub fn read(&self) -> Option<Volume> {
            None
        }
    }
}
