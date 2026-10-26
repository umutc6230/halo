//! OpenRouter anahtari: Windows DPAPI ile (yalnizca bu kullanici hesabi cozebilir) sifrelenip
//! `%APPDATA%\halo\openrouter.key` dosyasinda saklanir. Duz metin diske ve arayuze gitmez.

use std::fs;
use std::path::PathBuf;

fn path() -> Option<PathBuf> {
    Some(crate::store::data_dir()?.join("openrouter.key"))
}

pub fn load() -> Option<String> {
    let bytes = fs::read(path()?).ok()?;
    let plain = platform::unprotect(&bytes)?;
    let key = String::from_utf8(plain).ok()?;
    (!key.trim().is_empty()).then(|| key.trim().to_string())
}

pub fn save(key: &str) -> Result<(), String> {
    let p = path().ok_or("Ayar klasoru bulunamadi.")?;
    let enc = platform::protect(key.trim().as_bytes()).ok_or("Anahtar sifrelenemedi.")?;
    crate::store::write_atomic(&p, &enc).map_err(|_| "Anahtar kaydedilemedi.".to_string())
}

pub fn clear() -> Result<(), String> {
    match path().map(fs::remove_file) {
        Some(Err(e)) if e.kind() != std::io::ErrorKind::NotFound => Err("Anahtar silinemedi.".into()),
        _ => Ok(()),
    }
}

/// Arayuzde gosterilecek maskeli bicim: `sk-or-v1-…a1b2`.
pub fn mask(key: &str) -> String {
    let k = key.trim();
    let tail: String = k.chars().rev().take(4).collect::<Vec<_>>().into_iter().rev().collect();
    let head: String = k.chars().take(9).collect();
    if k.chars().count() <= 13 {
        return "…".to_string() + &tail;
    }
    format!("{head}…{tail}")
}

#[cfg(windows)]
mod platform {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{
        CryptProtectData, CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB,
    };

    fn run(input: &[u8], protect: bool) -> Option<Vec<u8>> {
        let blob_in = CRYPT_INTEGER_BLOB { cbData: input.len() as u32, pbData: input.as_ptr() as *mut u8 };
        let mut out = CRYPT_INTEGER_BLOB::default();
        unsafe {
            let ok = if protect {
                CryptProtectData(&blob_in, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out)
            } else {
                CryptUnprotectData(&blob_in, None, None, None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut out)
            };
            ok.ok()?;
            let bytes = std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec();
            let _ = LocalFree(Some(HLOCAL(out.pbData as _)));
            Some(bytes)
        }
    }

    pub fn protect(b: &[u8]) -> Option<Vec<u8>> {
        run(b, true)
    }

    pub fn unprotect(b: &[u8]) -> Option<Vec<u8>> {
        run(b, false)
    }
}

#[cfg(not(windows))]
mod platform {
    pub fn protect(_b: &[u8]) -> Option<Vec<u8>> {
        None
    }
    pub fn unprotect(_b: &[u8]) -> Option<Vec<u8>> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::mask;

    #[test]
    fn masks_key_keeping_prefix_and_tail() {
        assert_eq!(mask("sk-or-v1-0123456789abcdef"), "sk-or-v1-…cdef");
        assert_eq!(mask("short"), "…hort");
    }

    #[cfg(windows)]
    #[test]
    fn dpapi_round_trip() {
        let enc = super::platform::protect(b"sk-or-test").unwrap();
        assert_ne!(enc, b"sk-or-test");
        assert_eq!(super::platform::unprotect(&enc).unwrap(), b"sk-or-test");
    }
}
