//! Bluetooth kulaklik, internet baglantisi ve klavye dili (Nusa: bt/charge balonlari, dil HUD'u).
//!
//! Hepsi yoklanir; yalnizca degisiklikler arayuze gider. Ilk tur kaydedilir ama yayinlanmaz,
//! boylece uygulama acilirken "baglandi" bildirimleri yagmaz.

use std::collections::HashMap;
use std::thread;
use std::time::Duration;

use serde::Serialize;
use tauri::{AppHandle, Emitter};

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Bt {
    pub name: String,
    pub connected: bool,
    pub battery: Option<u8>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Net {
    /// "online" | "limited" | "offline"
    pub state: String,
    pub name: String,
    pub wifi: bool,
}

pub fn start(app: AppHandle) {
    thread::spawn(move || {
        platform::init_thread();
        let mut bt: Option<HashMap<String, Option<u8>>> = None;
        let mut net: Option<Net> = None;
        let mut kbd: Option<String> = None;
        let mut tick: u32 = 0;
        loop {
            // Klavye dili: 100 ms (Win+Bosluk aninda gorunsun).
            if let Some(k) = platform::keyboard_locale() {
                if kbd.as_deref() != Some(k.as_str()) {
                    if kbd.is_some() {
                        let _ = app.emit("halo://kbd", k.clone());
                    }
                    kbd = Some(k);
                }
            }
            // Ag: 2 sn.
            if tick % 20 == 0 {
                let n = platform::network();
                if net.as_ref() != Some(&n) {
                    if net.is_some() {
                        let _ = app.emit("halo://net", n.clone());
                    }
                    net = Some(n);
                }
            }
            // Bluetooth: 3 sn.
            if tick % 30 == 5 {
                if let Some(now) = platform::bluetooth() {
                    if let Some(prev) = &bt {
                        for (name, bat) in &now {
                            if !prev.contains_key(name) {
                                let _ = app.emit("halo://bt", Bt { name: name.clone(), connected: true, battery: *bat });
                            }
                        }
                        for name in prev.keys() {
                            if !now.contains_key(name) {
                                let _ = app.emit("halo://bt", Bt { name: name.clone(), connected: false, battery: None });
                            }
                        }
                    }
                    bt = Some(now);
                }
            }
            tick = tick.wrapping_add(1);
            thread::sleep(Duration::from_millis(100));
        }
    });
}

#[cfg(windows)]
mod platform {
    use super::Net;
    use std::collections::HashMap;
    use windows::core::{Interface, HSTRING};
    use windows::Devices::Bluetooth::{BluetoothConnectionStatus, BluetoothDevice, BluetoothLEDevice};
    use windows::Devices::Enumeration::{DeviceInformation, DeviceInformationKind};
    use windows_collections::IIterable;
    use windows::Foundation::IPropertyValue;
    use windows::Networking::Connectivity::{NetworkConnectivityLevel, NetworkInformation};
    use windows::Win32::Globalization::LCIDToLocaleName;
    use windows::Win32::System::Com::{CoInitializeEx, COINIT_MULTITHREADED};
    use windows::Win32::UI::Input::KeyboardAndMouse::GetKeyboardLayout;
    use windows::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};

    /// DEVPKEY_Bluetooth_Battery (kulakligin bildirdigi pil yuzdesi).
    const BATTERY_KEY: &str = "{104EA319-6EE2-4701-BD47-8DDBF425BBE5} 2";
    const BT_CLASS: &str = "System.Devices.ClassGuid:=\"{e0cbf06c-cd8b-4647-bb8a-263b43f0f974}\"";

    pub fn init_thread() {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
        }
    }

    pub fn keyboard_locale() -> Option<String> {
        unsafe {
            let fg = GetForegroundWindow();
            let tid = GetWindowThreadProcessId(fg, None);
            let hkl = GetKeyboardLayout(tid);
            let langid = (hkl.0 as usize & 0xffff) as u32;
            if langid == 0 {
                return None;
            }
            let mut buf = [0u16; 85];
            let n = LCIDToLocaleName(langid, Some(&mut buf), 0);
            if n <= 1 {
                return None;
            }
            Some(String::from_utf16_lossy(&buf[..(n as usize - 1)]))
        }
    }

    pub fn network() -> Net {
        let offline = Net { state: "offline".into(), name: String::new(), wifi: false };
        let Ok(p) = NetworkInformation::GetInternetConnectionProfile() else { return offline };
        let level = p.GetNetworkConnectivityLevel().unwrap_or(NetworkConnectivityLevel::None);
        let state = match level {
            NetworkConnectivityLevel::InternetAccess => "online",
            NetworkConnectivityLevel::None => "offline",
            _ => "limited",
        };
        Net {
            state: state.into(),
            name: p.ProfileName().map(|h| h.to_string()).unwrap_or_default(),
            wifi: p.IsWlanConnectionProfile().unwrap_or(false),
        }
    }

    fn names(aqs: windows::core::Result<HSTRING>) -> Vec<String> {
        let Ok(aqs) = aqs else { return Vec::new() };
        let Ok(op) = DeviceInformation::FindAllAsyncAqsFilter(&aqs) else { return Vec::new() };
        let Ok(list) = op.get() else { return Vec::new() };
        (0..list.Size().unwrap_or(0))
            .filter_map(|i| list.GetAt(i).ok())
            .filter_map(|d| d.Name().ok().map(|n| n.to_string()))
            .filter(|n| !n.is_empty())
            .collect()
    }

    /// PnP Bluetooth cihazlarindan ad -> pil yuzdesi.
    fn batteries() -> HashMap<String, u8> {
        let mut out = HashMap::new();
        let props: IIterable<HSTRING> = match vec![HSTRING::from(BATTERY_KEY)].try_into() {
            Ok(p) => p,
            Err(_) => return out,
        };
        let Ok(op) = DeviceInformation::FindAllAsyncWithKindAqsFilterAndAdditionalProperties(
            &HSTRING::from(BT_CLASS),
            &props,
            DeviceInformationKind::Device,
        ) else {
            return out;
        };
        let Ok(list) = op.get() else { return out };
        for i in 0..list.Size().unwrap_or(0) {
            let Ok(d) = list.GetAt(i) else { continue };
            let Ok(map) = d.Properties() else { continue };
            let Ok(v) = map.Lookup(&HSTRING::from(BATTERY_KEY)) else { continue };
            let Ok(pv) = v.cast::<IPropertyValue>() else { continue };
            if let (Ok(b), Ok(name)) = (pv.GetUInt8(), d.Name()) {
                out.insert(name.to_string(), b.min(100));
            }
        }
        out
    }

    /// Bagli Bluetooth cihazlari (klasik + LE) ve varsa pil yuzdeleri.
    pub fn bluetooth() -> Option<HashMap<String, Option<u8>>> {
        let mut connected = names(BluetoothDevice::GetDeviceSelectorFromConnectionStatus(BluetoothConnectionStatus::Connected));
        connected.extend(names(BluetoothLEDevice::GetDeviceSelectorFromConnectionStatus(BluetoothConnectionStatus::Connected)));
        let bats = if connected.is_empty() { HashMap::new() } else { batteries() };
        Some(
            connected
                .into_iter()
                .map(|n| {
                    let b = bats.iter().find(|(k, _)| k.contains(n.as_str()) || n.contains(k.as_str())).map(|(_, v)| *v);
                    (n, b)
                })
                .collect(),
        )
    }
}

#[cfg(not(windows))]
mod platform {
    use super::Net;
    use std::collections::HashMap;
    pub fn init_thread() {}
    pub fn keyboard_locale() -> Option<String> {
        None
    }
    pub fn network() -> Net {
        Net { state: "online".into(), name: String::new(), wifi: false }
    }
    pub fn bluetooth() -> Option<HashMap<String, Option<u8>>> {
        None
    }
}
