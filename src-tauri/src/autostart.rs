//! Windows acilisinda baslatma: `HKCU\Software\Microsoft\Windows\CurrentVersion\Run` (yonetici gerekmez).
//! PhoneShare'deki uygulamanin uyarlamasi.

pub const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
pub const VALUE_NAME: &str = "Halo";

pub fn autostart_command(exe_path: &str) -> String {
    format!("\"{}\"", exe_path.trim().trim_matches('"'))
}

fn current_exe() -> Result<String, String> {
    std::env::current_exe().map(|p| p.to_string_lossy().to_string()).map_err(|_| "Uygulama yolu belirlenemedi.".into())
}

#[cfg(windows)]
mod platform {
    use super::{RUN_KEY, VALUE_NAME};
    use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WRITE};
    use winreg::RegKey;

    fn open(write: bool) -> Result<RegKey, String> {
        let hkcu = RegKey::predef(HKEY_CURRENT_USER);
        let access = if write { KEY_READ | KEY_WRITE } else { KEY_READ };
        hkcu.open_subkey_with_flags(RUN_KEY, access).map_err(|_| "Otomatik baslatma ayari acilamadi.".to_string())
    }

    pub fn read() -> Option<String> {
        open(false).ok().and_then(|k| k.get_value(VALUE_NAME).ok())
    }

    pub fn write(cmd: &str) -> Result<(), String> {
        open(true)?.set_value(VALUE_NAME, &cmd.to_string()).map_err(|_| "Otomatik baslatma acilamadi.".to_string())
    }

    pub fn delete() -> Result<(), String> {
        match open(true)?.delete_value(VALUE_NAME) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(_) => Err("Otomatik baslatma kapatilamadi.".into()),
        }
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn read() -> Option<String> {
        None
    }
    pub fn write(_c: &str) -> Result<(), String> {
        Err("Yalnizca Windows.".into())
    }
    pub fn delete() -> Result<(), String> {
        Ok(())
    }
}

pub fn is_enabled() -> bool {
    match (platform::read(), current_exe()) {
        (Some(v), Ok(exe)) => v.trim().eq_ignore_ascii_case(&autostart_command(&exe)),
        _ => false,
    }
}

pub fn set_enabled(on: bool) -> Result<(), String> {
    if on {
        platform::write(&autostart_command(&current_exe()?))
    } else {
        platform::delete()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn command_is_quoted_once() {
        assert_eq!(autostart_command(r"C:\A B\halo.exe"), "\"C:\\A B\\halo.exe\"");
        assert_eq!(autostart_command("\"C:\\halo.exe\""), "\"C:\\halo.exe\"");
    }
}
