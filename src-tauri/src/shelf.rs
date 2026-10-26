//! Raf: notch'a birakilan dosyalarin kopyasi (`%LOCALAPPDATA%\halo\Shelf`).

use std::fs;
use std::path::{Path, PathBuf};

use serde::Serialize;
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

#[derive(Serialize, Clone, Debug)]
pub struct Item {
    pub name: String,
    pub size: u64,
    pub dir: bool,
}

fn shelf_dir() -> Result<PathBuf, String> {
    let base = std::env::var_os("LOCALAPPDATA").ok_or("Raf klasoru bulunamadi.")?;
    let d = PathBuf::from(base).join("halo").join("Shelf");
    fs::create_dir_all(&d).map_err(|_| "Raf klasoru olusturulamadi.".to_string())?;
    Ok(d)
}

/// Raf icindeki bir adi guvenli yola cevirir; klasor disina cikilamaz.
pub fn safe_name(name: &str) -> Result<&str, String> {
    let bad = name.is_empty() || name == "." || name == ".." || name.contains(['/', '\\', ':']) || name.contains('\0');
    if bad {
        Err("Gecersiz dosya adi.".into())
    } else {
        Ok(name)
    }
}

fn copy_recursive(src: &Path, dst: &Path) -> std::io::Result<()> {
    if src.is_dir() {
        fs::create_dir_all(dst)?;
        for e in fs::read_dir(src)? {
            let e = e?;
            copy_recursive(&e.path(), &dst.join(e.file_name()))?;
        }
        Ok(())
    } else {
        fs::copy(src, dst).map(|_| ())
    }
}

fn dir_size(p: &Path) -> u64 {
    if p.is_dir() {
        fs::read_dir(p).map(|it| it.flatten().map(|e| dir_size(&e.path())).sum()).unwrap_or(0)
    } else {
        fs::metadata(p).map(|m| m.len()).unwrap_or(0)
    }
}

/// Ayni ad varsa "ad (2).uzanti" bicimine gecer.
fn unique(dir: &Path, name: &str) -> PathBuf {
    let p = dir.join(name);
    if !p.exists() {
        return p;
    }
    let (stem, ext) = match name.rsplit_once('.') {
        Some((s, e)) if !s.is_empty() => (s.to_string(), format!(".{e}")),
        _ => (name.to_string(), String::new()),
    };
    (2..).map(|i| dir.join(format!("{stem} ({i}){ext}"))).find(|p| !p.exists()).unwrap_or(p)
}

/// Raftaki bir dosyanin tam yolu (asistana gondermek icin).
pub fn path_of(name: &str) -> Result<PathBuf, String> {
    let p = shelf_dir()?.join(safe_name(name)?);
    if p.is_file() {
        Ok(p)
    } else {
        Err(format!("Dosya bulunamadi: {name}"))
    }
}

#[tauri::command]
pub fn shelf_list() -> Result<Vec<Item>, String> {
    let d = shelf_dir()?;
    let mut items: Vec<(std::time::SystemTime, Item)> = fs::read_dir(&d)
        .map_err(|_| "Raf okunamadi.".to_string())?
        .flatten()
        .map(|e| {
            let p = e.path();
            let t = e.metadata().and_then(|m| m.modified()).unwrap_or(std::time::UNIX_EPOCH);
            (t, Item { name: e.file_name().to_string_lossy().into(), size: dir_size(&p), dir: p.is_dir() })
        })
        .collect();
    items.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(items.into_iter().map(|(_, i)| i).collect())
}

#[tauri::command]
pub fn shelf_add(paths: Vec<String>) -> Result<Vec<Item>, String> {
    let d = shelf_dir()?;
    for p in paths {
        let src = PathBuf::from(&p);
        let Some(name) = src.file_name().map(|n| n.to_string_lossy().to_string()) else { continue };
        if src.starts_with(&d) {
            continue;
        }
        copy_recursive(&src, &unique(&d, &name)).map_err(|_| format!("Kopyalanamadi: {name}"))?;
    }
    shelf_list()
}

#[tauri::command]
pub fn shelf_open(app: AppHandle, name: String) -> Result<(), String> {
    let p = shelf_dir()?.join(safe_name(&name)?);
    app.opener().open_path(p.to_string_lossy(), None::<&str>).map_err(|_| "Dosya acilamadi.".to_string())
}

/// Raftaki dosyayi disari surukler (Gezgin, masaustu, e-posta...). Kopyalama olarak birakilir.
#[tauri::command]
pub fn shelf_drag(app: AppHandle, name: String) -> Result<(), String> {
    let p = shelf_dir()?.join(safe_name(&name)?);
    if !p.exists() {
        return Err("Dosya bulunamadi.".into());
    }
    let path = p.to_string_lossy().to_string();
    app.run_on_main_thread(move || {
        if let Err(e) = crate::drag::drag_file(&path) {
            eprintln!("[drag] {path}: {e:?}");
        }
    })
    .map_err(|_| "Surukleme baslatilamadi.".to_string())
}

#[tauri::command]
pub fn shelf_remove(name: String) -> Result<Vec<Item>, String> {
    let p = shelf_dir()?.join(safe_name(&name)?);
    let r = if p.is_dir() { fs::remove_dir_all(&p) } else { fs::remove_file(&p) };
    r.map_err(|_| "Dosya silinemedi.".to_string())?;
    shelf_list()
}

#[tauri::command]
pub fn shelf_clear() -> Result<Vec<Item>, String> {
    let d = shelf_dir()?;
    for e in fs::read_dir(&d).map_err(|_| "Raf okunamadi.".to_string())?.flatten() {
        let p = e.path();
        let _ = if p.is_dir() { fs::remove_dir_all(&p) } else { fs::remove_file(&p) };
    }
    Ok(Vec::new())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn safe_name_blocks_traversal() {
        assert!(safe_name("..").is_err());
        assert!(safe_name("a/b").is_err());
        assert!(safe_name("a\\b").is_err());
        assert!(safe_name("C:x").is_err());
        assert!(safe_name("rapor.pdf").is_ok());
    }

    #[test]
    fn unique_adds_counter() {
        let dir = std::env::temp_dir().join(format!("halo-shelf-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("a.txt"), "x").unwrap();
        assert_eq!(unique(&dir, "a.txt"), dir.join("a (2).txt"));
        assert_eq!(unique(&dir, "b.txt"), dir.join("b.txt"));
        let _ = fs::remove_dir_all(dir);
    }
}
