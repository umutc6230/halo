//! E-posta hesabi: adres ve sunucular `%APPDATA%\halo\mail.json`, sifre DPAPI ile `mail.key`.
//! Hesap varsa nanobot'a Halo'nun kendi MCP araci (`halo_mail.py`) eklenir; gondermek onay ister.

use std::path::PathBuf;
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tauri::AppHandle;

pub const SCRIPT: &str = include_str!("../resources/mcp/halo_mail.py");

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
pub struct MailCfg {
    pub addr: String,
    /// host:port
    pub imap: String,
    pub smtp: String,
}

#[derive(Serialize)]
pub struct MailStatus {
    #[serde(flatten)]
    cfg: MailCfg,
    has_pass: bool,
}

fn cfg_path() -> Option<PathBuf> {
    Some(crate::store::data_dir()?.join("mail.json"))
}

/// Kayitli ve sifresi olan hesap.
pub fn configured() -> Option<(MailCfg, String)> {
    let c: MailCfg = serde_json::from_slice(&std::fs::read(cfg_path()?).ok()?).ok()?;
    let pass = crate::secret::load_named("mail.key")?;
    (!c.addr.is_empty() && !c.imap.is_empty() && !c.smtp.is_empty()).then_some((c, pass))
}

/// Bilinen saglayicilar icin sunucu onerisi (adres alan adina gore).
pub fn guess(addr: &str) -> Option<(&'static str, &'static str)> {
    let domain = addr.rsplit('@').next()?.to_ascii_lowercase();
    Some(match domain.as_str() {
        "gmail.com" | "googlemail.com" => ("imap.gmail.com:993", "smtp.gmail.com:587"),
        "yandex.com" | "yandex.com.tr" | "yandex.ru" => ("imap.yandex.com:993", "smtp.yandex.com:465"),
        "icloud.com" | "me.com" => ("imap.mail.me.com:993", "smtp.mail.me.com:587"),
        "yahoo.com" => ("imap.mail.yahoo.com:993", "smtp.mail.yahoo.com:465"),
        "outlook.com" | "hotmail.com" | "live.com" | "msn.com" => ("outlook.office365.com:993", "smtp-mail.outlook.com:587"),
        _ => return None,
    })
}

fn valid_hostport(v: &str) -> bool {
    let (h, p) = v.split_once(':').unwrap_or((v, "0"));
    !h.is_empty()
        && h.len() <= 253
        && h.chars().all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-')
        && p.parse::<u16>().is_ok()
}

#[tauri::command]
pub fn mail_get() -> MailStatus {
    let cfg: MailCfg = cfg_path()
        .and_then(|p| std::fs::read(p).ok())
        .and_then(|b| serde_json::from_slice(&b).ok())
        .unwrap_or_default();
    MailStatus { cfg, has_pass: crate::secret::load_named("mail.key").is_some() }
}

#[tauri::command]
pub fn mail_guess(addr: String) -> Option<(String, String)> {
    guess(&addr).map(|(i, s)| (i.to_string(), s.to_string()))
}

/// Girisi dener (IMAP + SMTP); Python betigini `--check` ile calistirir.
async fn check(cfg: &MailCfg, pass: &str) -> Result<(), String> {
    let python = crate::assistant::venv_python().ok_or("Asistan kurulu degil.")?;
    let dir = crate::store::data_dir().ok_or("Veri klasoru yok.")?.join("mcp");
    let script = dir.join("halo_mail.py");
    crate::store::write_atomic(&script, SCRIPT.as_bytes()).map_err(|_| "Mail araci yazilamadi.".to_string())?;
    let mut cmd = tokio::process::Command::new(python);
    cmd.arg("-I").arg(&script).arg("--check")
        .env("HALO_MAIL_ADDR", &cfg.addr)
        .env("HALO_MAIL_PASS", pass)
        .env("HALO_MAIL_IMAP", &cfg.imap)
        .env("HALO_MAIL_SMTP", &cfg.smtp)
        .env("PYTHONIOENCODING", "utf-8")
        .kill_on_drop(true);
    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    let out = tokio::time::timeout(Duration::from_secs(45), cmd.output())
        .await
        .map_err(|_| "Mail sunucusu yanit vermedi.".to_string())?
        .map_err(|_| "Mail denetimi baslatilamadi.".to_string())?;
    let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
    if out.status.success() && text.ends_with("OK") {
        Ok(())
    } else {
        Err(if text.is_empty() { "Giris denetimi basarisiz.".into() } else { text })
    }
}

/// Hesabi dogrular, kaydeder ve asistani mail araciyla yeniden baslatir. `pass` bos ise eskisi kalir.
#[tauri::command]
pub async fn mail_set(app: AppHandle, addr: String, pass: String, imap: String, smtp: String) -> Result<(), String> {
    let addr = addr.trim().to_string();
    if !(addr.contains('@') && addr.len() <= 254 && !addr.chars().any(char::is_whitespace)) {
        return Err("Gecersiz e-posta adresi.".into());
    }
    let cfg = MailCfg { addr, imap: imap.trim().to_string(), smtp: smtp.trim().to_string() };
    if !valid_hostport(&cfg.imap) || !valid_hostport(&cfg.smtp) {
        return Err("Sunucu bicimi host:port olmali.".into());
    }
    let pass = if pass.trim().is_empty() {
        crate::secret::load_named("mail.key").ok_or("Sifre gerekli.")?
    } else {
        pass.trim().to_string()
    };
    check(&cfg, &pass).await?;
    crate::secret::save_named("mail.key", &pass)?;
    let p = cfg_path().ok_or("Veri klasoru yok.")?;
    let bytes = serde_json::to_vec_pretty(&cfg).map_err(|_| "Kaydedilemedi.".to_string())?;
    crate::store::write_atomic(&p, &bytes).map_err(|_| "Kaydedilemedi.".to_string())?;
    crate::assistant::restart(&app);
    Ok(())
}

#[tauri::command]
pub fn mail_clear(app: AppHandle) -> Result<(), String> {
    crate::secret::clear_named("mail.key")?;
    if let Some(p) = cfg_path() {
        let _ = std::fs::remove_file(p);
    }
    crate::assistant::restart(&app);
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn guesses_known_providers() {
        assert_eq!(guess("umut@gmail.com"), Some(("imap.gmail.com:993", "smtp.gmail.com:587")));
        assert_eq!(guess("a@Yandex.com").map(|g| g.1), Some("smtp.yandex.com:465"));
        assert_eq!(guess("a@firma.com.tr"), None);
    }

    #[test]
    fn validates_host_port() {
        assert!(valid_hostport("imap.gmail.com:993"));
        assert!(!valid_hostport("imap.gmail.com:99999"));
        assert!(!valid_hostport("imap gmail.com:993"));
        assert!(!valid_hostport(":993"));
    }
}
