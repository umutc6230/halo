//! Harici bilesenleri kullaniciya ozel gelistirme dizinlerine mahkum etmeden bulur.
//! runtime.json yalniz yerel yollar icerir; indirme veya kurulum yapmaz.
use std::path::{Path, PathBuf};
use serde::{Deserialize, Serialize};

#[derive(Default, Deserialize)]
#[serde(default)]
struct Config {
    nanobot_python: Option<PathBuf>,
    windows_mcp: Option<PathBuf>,
    tts_dir: Option<PathBuf>,
}

fn config() -> Result<Config, String> {
    let path = crate::store::data_dir().ok_or("Veri klasoru bulunamadi.")?.join("runtime.json");
    match std::fs::read(path) {
        Ok(bytes) => serde_json::from_slice(&bytes).map_err(|_| "runtime.json gecersiz.".into()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Config::default()),
        Err(_) => Err("runtime.json okunamadi.".into()),
    }
}

fn valid(path: &Path, directory: bool) -> bool {
    path.is_absolute() && if directory {
        path.join(r".venv\Scripts\python.exe").is_file() && path.join(r"app\main.py").is_file()
    } else { path.is_file() }
}

fn choose(explicit: Option<PathBuf>, candidates: Vec<PathBuf>, directory: bool) -> Option<PathBuf> {
    // Hatali acik tercih sessizce baska bir calistirilabilir dosyaya dusmez.
    match explicit {
        Some(p) => valid(&p, directory).then_some(p),
        None => candidates.into_iter().find(|p| valid(p, directory)),
    }
}

fn resolve(key: &str) -> Option<PathBuf> {
    let cfg = config().ok()?;
    let (env, explicit, relative, directory) = match key {
        "nanobot" => ("HALO_NANOBOT_PYTHON", cfg.nanobot_python, r"nanobot-venv\Scripts\python.exe", false),
        "pc" => ("HALO_WINDOWS_MCP", cfg.windows_mcp, r"winmcp-venv\Scripts\windows-mcp.exe", false),
        "tts" => ("HALO_TTS_DIR", cfg.tts_dir, "tts-studyo", true),
        _ => return None,
    };
    let explicit = std::env::var_os(env).map(PathBuf::from).or(explicit);
    let mut candidates = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(dir) = exe.parent() { candidates.push(dir.join("runtime").join(relative)); }
    }
    if let Some(local) = std::env::var_os("LOCALAPPDATA") {
        candidates.push(PathBuf::from(local).join("halo").join(relative));
    }
    if directory {
        if let Some(home) = std::env::var_os("USERPROFILE") {
            candidates.push(PathBuf::from(home).join(r"projects\tts-studyo"));
        }
    }
    choose(explicit, candidates, directory)
}

pub fn nanobot() -> Option<PathBuf> { resolve("nanobot") }
pub fn pc() -> Option<PathBuf> { resolve("pc") }
pub fn tts() -> Option<PathBuf> { resolve("tts") }

#[derive(Serialize)]
pub struct Component { name: String, found: bool, path: Option<String> }

#[derive(Serialize)]
pub struct Report { components: Vec<Component>, error: Option<String> }

#[tauri::command]
pub fn runtime_status() -> Report {
    let components = [("Asistan (nanobot)", nanobot()), ("PC (Windows-MCP)", pc()), ("Ses (TTS Studyo)", tts())]
        .into_iter().map(|(name, p)| Component {
            name: name.into(), found: p.is_some(), path: p.map(|p| p.to_string_lossy().into_owned()),
        }).collect();
    Report { components, error: config().err() }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn explicit_invalid_path_never_falls_back() {
        let exe = std::env::current_exe().unwrap();
        assert!(choose(Some(PathBuf::from("missing.exe")), vec![exe.clone()], false).is_none());
        assert_eq!(choose(None, vec![exe.clone()], false), Some(exe));
    }
    #[test]
    fn tts_requires_both_entrypoint_and_interpreter() {
        assert!(!valid(&std::env::temp_dir(), true));
        assert!(!valid(Path::new("relative.exe"), false));
    }
}
