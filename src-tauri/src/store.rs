//! Kucuk JSON kayitlari (`%APPDATA%\halo\<ad>.json`), atomik yazim.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

const NAMES: &[&str] = &["settings", "todo", "water", "pomodoro"];

pub fn data_dir() -> Option<PathBuf> {
    std::env::var_os("APPDATA").map(|p| PathBuf::from(p).join("halo"))
}

/// Gecici dosyaya yazip yerine tasir; yarim kalan yazim eski dosyayi bozmaz.
pub fn write_atomic(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("tmp");
    {
        let mut f = fs::File::create(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    fs::rename(&tmp, path)
}

fn path_for(name: &str) -> Result<PathBuf, String> {
    if !NAMES.contains(&name) {
        return Err("Gecersiz kayit adi.".into());
    }
    data_dir().map(|d| d.join(format!("{name}.json"))).ok_or_else(|| "Veri klasoru bulunamadi.".into())
}

#[tauri::command]
pub fn store_load(name: String) -> Result<Option<serde_json::Value>, String> {
    let p = path_for(&name)?;
    match fs::read_to_string(&p) {
        Ok(txt) => Ok(serde_json::from_str(&txt).ok()),
        Err(_) => Ok(None),
    }
}

#[tauri::command]
pub fn store_save(name: String, value: serde_json::Value) -> Result<(), String> {
    let p = path_for(&name)?;
    let bytes = serde_json::to_vec_pretty(&value).map_err(|_| "Kayit hazirlanamadi.".to_string())?;
    write_atomic(&p, &bytes).map_err(|_| "Kayit diske yazilamadi.".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_unknown_names() {
        assert!(path_for("../evil").is_err());
        assert!(path_for("todo").is_ok());
    }

    #[test]
    fn atomic_write_replaces_file() {
        let dir = std::env::temp_dir().join(format!("halo-test-{}", std::process::id()));
        let p = dir.join("x.json");
        write_atomic(&p, b"1").unwrap();
        write_atomic(&p, b"22").unwrap();
        assert_eq!(fs::read_to_string(&p).unwrap(), "22");
        assert!(!p.with_extension("tmp").exists());
        let _ = fs::remove_dir_all(dir);
    }
}
