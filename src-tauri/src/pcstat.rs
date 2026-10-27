//! Anlik PC durumu: sabit diskler, bellek, islemci yuku, pil, acik kalma suresi.
//! Halo'nun kendiliginden durum bildirimleri ve asistanin `PCDurumu` araci kullanir.

use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;

#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct Disk {
    pub name: String,
    pub total_gb: f64,
    pub free_gb: f64,
}

#[derive(Serialize, Clone, Debug)]
pub struct PcStatus {
    pub disks: Vec<Disk>,
    pub mem_total_gb: f64,
    pub mem_used_pct: u32,
    pub cpu_pct: u32,
    pub battery_pct: u8,
    pub charging: bool,
    pub has_battery: bool,
    pub uptime_h: f64,
}

/// Onceki GetSystemTimes ornegi (idle, kernel, user); islemci yuku iki ornek arasindan hesaplanir.
static LAST_CPU: Mutex<Option<(u64, u64, u64)>> = Mutex::new(None);

/// Iki ornek arasindaki islemci yuku (kernel zamani idle'i icerir).
pub fn cpu_load(prev: (u64, u64, u64), now: (u64, u64, u64)) -> u32 {
    let idle = now.0.saturating_sub(prev.0);
    let total = now.1.saturating_sub(prev.1) + now.2.saturating_sub(prev.2);
    if total == 0 {
        return 0;
    }
    ((total.saturating_sub(idle)) * 100 / total).min(100) as u32
}

pub fn gb(bytes: u64) -> f64 {
    (bytes as f64 / 1_073_741_824.0 * 10.0).round() / 10.0
}

pub fn read() -> PcStatus {
    let b = crate::system::battery_now();
    let mut cpu = 0;
    if let Some(now) = platform::cpu_times() {
        let prev = LAST_CPU.lock().unwrap_or_else(|e| e.into_inner()).replace(now);
        let (a, b) = match prev {
            Some(p) => (p, now),
            None => {
                // Ilk cagri: kisa bir ornekle yuku olc.
                std::thread::sleep(Duration::from_millis(250));
                let n2 = platform::cpu_times().unwrap_or(now);
                *LAST_CPU.lock().unwrap_or_else(|e| e.into_inner()) = Some(n2);
                (now, n2)
            }
        };
        cpu = cpu_load(a, b);
    }
    let (mem_total, mem_load) = platform::memory();
    PcStatus {
        disks: platform::disks(),
        mem_total_gb: gb(mem_total),
        mem_used_pct: mem_load,
        cpu_pct: cpu,
        battery_pct: b.percent,
        charging: b.charging,
        has_battery: b.has_battery,
        uptime_h: (platform::uptime_ms() as f64 / 3_600_000.0 * 10.0).round() / 10.0,
    }
}

#[tauri::command]
pub async fn pc_status() -> PcStatus {
    tauri::async_runtime::spawn_blocking(read).await.unwrap_or_else(|_| read())
}

#[cfg(windows)]
mod platform {
    use super::{gb, Disk};
    use windows::core::PCWSTR;
    use windows::Win32::Foundation::FILETIME;
    use windows::Win32::Storage::FileSystem::{GetDiskFreeSpaceExW, GetDriveTypeW, GetLogicalDriveStringsW};
    use windows::Win32::System::SystemInformation::{GetTickCount64, GlobalMemoryStatusEx, MEMORYSTATUSEX};
    use windows::Win32::System::Threading::GetSystemTimes;

    const DRIVE_FIXED: u32 = 3;

    fn ft(f: FILETIME) -> u64 {
        ((f.dwHighDateTime as u64) << 32) | f.dwLowDateTime as u64
    }

    pub fn cpu_times() -> Option<(u64, u64, u64)> {
        let (mut i, mut k, mut u) = (FILETIME::default(), FILETIME::default(), FILETIME::default());
        unsafe { GetSystemTimes(Some(&mut i), Some(&mut k), Some(&mut u)).ok()? };
        Some((ft(i), ft(k), ft(u)))
    }

    pub fn memory() -> (u64, u32) {
        let mut m = MEMORYSTATUSEX { dwLength: std::mem::size_of::<MEMORYSTATUSEX>() as u32, ..Default::default() };
        unsafe {
            if GlobalMemoryStatusEx(&mut m).is_err() {
                return (0, 0);
            }
        }
        (m.ullTotalPhys, m.dwMemoryLoad)
    }

    pub fn uptime_ms() -> u64 {
        unsafe { GetTickCount64() }
    }

    pub fn disks() -> Vec<Disk> {
        let mut buf = [0u16; 256];
        let n = unsafe { GetLogicalDriveStringsW(Some(&mut buf)) } as usize;
        buf[..n.min(buf.len())]
            .split(|&c| c == 0)
            .filter(|s| !s.is_empty())
            .filter_map(|root| {
                let mut z: Vec<u16> = root.to_vec();
                z.push(0);
                let p = PCWSTR(z.as_ptr());
                if unsafe { GetDriveTypeW(p) } != DRIVE_FIXED {
                    return None;
                }
                let (mut free, mut total) = (0u64, 0u64);
                unsafe { GetDiskFreeSpaceExW(p, Some(&mut free), Some(&mut total), None).ok()? };
                let name = String::from_utf16_lossy(root).trim_end_matches('\\').to_string();
                Some(Disk { name, total_gb: gb(total), free_gb: gb(free) })
            })
            .collect()
    }
}

#[cfg(not(windows))]
mod platform {
    use super::Disk;
    pub fn cpu_times() -> Option<(u64, u64, u64)> {
        None
    }
    pub fn memory() -> (u64, u32) {
        (0, 0)
    }
    pub fn uptime_ms() -> u64 {
        0
    }
    pub fn disks() -> Vec<Disk> {
        Vec::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cpu_load_from_deltas() {
        // kernel zamani idle'i icerir: 100 toplam, 25 idle -> %75
        assert_eq!(cpu_load((0, 0, 0), (25, 60, 40)), 75);
        assert_eq!(cpu_load((5, 5, 5), (5, 5, 5)), 0);
    }

    #[test]
    fn reads_real_machine() {
        let s = read();
        assert!(s.disks.iter().any(|d| d.name == "C:" && d.total_gb > 1.0));
        assert!(s.mem_total_gb > 1.0 && s.mem_used_pct <= 100 && s.cpu_pct <= 100);
    }
}
