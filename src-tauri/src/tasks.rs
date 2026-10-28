//! Halo'nun yerel is gunlugu. Model cevabi dis islem basarisi olarak sunulmaz.
use std::{fs, path::PathBuf, sync::Mutex, time::{SystemTime, UNIX_EPOCH}};
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

const LIMIT: usize = 100;
const TEXT_LIMIT: usize = 64_000;

#[derive(Clone, Serialize, Deserialize, Debug)]
pub struct Task {
    pub id: String,
    pub chat_id: String,
    pub prompt: String,
    pub files: Vec<String>,
    pub state: String,
    pub created_at: u64,
    pub updated_at: u64,
    pub response: String,
    pub tools: Vec<String>,
    pub note: String,
}

impl Task {
    fn active(&self) -> bool { matches!(self.state.as_str(), "running" | "stopping") }
}

fn now() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default().as_millis() as u64 }
fn clipped(s: &str) -> String { s.chars().take(TEXT_LIMIT).collect() }

pub struct Journal {
    path: PathBuf,
    tasks: Vec<Task>,
    error: Option<String>,
}

impl Journal {
    fn load(path: PathBuf) -> Self {
        let read = match fs::read(&path) {
            Ok(data) => serde_json::from_slice::<Vec<Task>>(&data).map_err(|_| "Is gunlugu bozuk; dosya korunuyor.".to_string()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
            Err(_) => Err("Is gunlugu okunamadi; dosya korunuyor.".into()),
        };
        match read {
            Ok(mut tasks) => {
                let mut changed = false;
                for task in &mut tasks {
                    if task.active() {
                        task.state = "interrupted".into();
                        task.note = "Uygulama veya baglanti kesildi. Islem otomatik tekrarlanmadi; dis sonucu kontrol edin.".into();
                        task.updated_at = now();
                        changed = true;
                    }
                }
                let mut j = Self { path, tasks, error: None };
                if changed { if let Err(e) = j.save() { j.error = Some(e); } }
                j
            }
            Err(e) => Self { path, tasks: Vec::new(), error: Some(e) },
        }
    }

    fn save(&self) -> Result<(), String> {
        let bytes = serde_json::to_vec_pretty(&self.tasks).map_err(|_| "Is gunlugu hazirlanamadi.")?;
        crate::store::write_atomic(&self.path, &bytes).map_err(|_| "Is gunlugu kaydedilemedi.".into())
    }

    fn check(&self) -> Result<(), String> { self.error.clone().map_or(Ok(()), Err) }

    fn begin(&mut self, id: String, chat_id: String, prompt: String, files: Vec<String>) -> Result<(), String> {
        self.check()?;
        if id.len() < 8 || id.len() > 80 || !id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-') {
            return Err("Gecersiz is kimligi.".into());
        }
        if self.tasks.iter().any(|t| t.id == id) { return Err("Bu is zaten kayitli; yeniden gonderilmedi.".into()); }
        if self.tasks.iter().any(Task::active) { return Err("Once calisan isi durdurun veya bitmesini bekleyin.".into()); }
        let old = self.tasks.clone();
        self.tasks.push(Task { id, chat_id, prompt: clipped(&prompt), files, state: "running".into(),
            created_at: now(), updated_at: now(), response: String::new(), tools: Vec::new(), note: String::new() });
        if self.tasks.len() > LIMIT { self.tasks.drain(..self.tasks.len() - LIMIT); }
        if let Err(e) = self.save() { self.tasks = old; return Err(e); }
        Ok(())
    }

    fn event(&mut self, id: &str, kind: &str, text: &str) -> Result<bool, String> {
        self.check()?;
        let Some(i) = self.tasks.iter().position(|t| t.id == id && t.active()) else { return Ok(false) };
        let before = self.tasks[i].clone();
        let t = &mut self.tasks[i];
        match kind {
            "delta" => { t.response = clipped(&format!("{}{text}", t.response)); return Ok(false); }
            "tool" => { if t.tools.len() < 100 { t.tools.push(text.to_string()); } }
            "stopping" => { t.state = "stopping".into(); t.note = "Durdurma istendi; motorun onayi bekleniyor.".into(); }
            "cancelled" => { t.state = "cancelled".into(); t.note = "Motor durduruldu. Daha once yapilan dis islemler geri alinmadi.".into(); }
            "end" if t.state == "stopping" => return Ok(false),
            "end" => { t.state = "answered".into(); t.note = "Yanit alindi. Dis islemlerin sonucu bagimsiz dogrulanmadi.".into(); }
            "error" => { t.state = "failed".into(); t.note = clipped(text); }
            "interrupted" => { t.state = "interrupted".into(); t.note = clipped(text); }
            _ => return Ok(false),
        }
        t.updated_at = now();
        if let Err(e) = self.save() { self.tasks[i] = before; return Err(e); }
        Ok(true)
    }
}

pub struct Tasks(pub Mutex<Journal>);
impl Default for Tasks {
    fn default() -> Self {
        match crate::store::data_dir() {
            Some(dir) => Self(Mutex::new(Journal::load(dir.join("tasks.json")))),
            None => Self(Mutex::new(Journal { path: PathBuf::new(), tasks: Vec::new(), error: Some("Veri klasoru bulunamadi.".into()) })),
        }
    }
}

pub fn begin(app: &AppHandle, id: String, chat: String, prompt: String, files: Vec<String>) -> Result<(), String> {
    app.state::<Tasks>().0.lock().unwrap_or_else(|e| e.into_inner()).begin(id, chat, prompt, files)?;
    let _ = app.emit("halo://tasks", ());
    Ok(())
}

pub fn event(app: &AppHandle, id: &str, kind: &str, text: &str) -> Result<(), String> {
    let changed = app.state::<Tasks>().0.lock().unwrap_or_else(|e| e.into_inner()).event(id, kind, text)?;
    if changed { let _ = app.emit("halo://tasks", ()); }
    Ok(())
}

pub fn active(app: &AppHandle) -> Result<Option<Task>, String> {
    let state = app.state::<Tasks>();
    let j = state.0.lock().unwrap_or_else(|e| e.into_inner());
    j.check()?;
    Ok(j.tasks.iter().find(|t| t.active()).cloned())
}

pub fn interrupt(app: &AppHandle) {
    if let Ok(Some(t)) = active(app) { let _ = event(app, &t.id, "interrupted", "Baglanti kesildi. Islem otomatik tekrarlanmadi; dis sonucu kontrol edin."); }
}

#[tauri::command]
pub fn task_history(app: AppHandle) -> Result<Vec<Task>, String> {
    let state = app.state::<Tasks>();
    let j = state.0.lock().unwrap_or_else(|e| e.into_inner());
    j.check()?;
    Ok(j.tasks.iter().rev().cloned().collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn journal(name: &str) -> Journal {
        let dir = std::env::temp_dir().join(format!("halo-journal-{}-{name}", std::process::id()));
        // Her test farkli dizin ve dosyada calisir.
        Journal::load(dir.join(format!("{}.json", now())))
    }
    fn begin(j: &mut Journal, id: &str) { j.begin(id.into(), "chat".into(), "Istek".into(), vec![]).unwrap(); }
    #[test]
    fn persists_answer_and_keeps_verification_honest() {
        let mut j = journal("answer"); begin(&mut j, "test-0001");
        j.event("test-0001", "delta", "Yanit").unwrap();
        j.event("test-0001", "tool", "read_file").unwrap();
        j.event("test-0001", "end", "").unwrap();
        let loaded = Journal::load(j.path.clone());
        assert_eq!(loaded.tasks[0].response, "Yanit");
        assert_eq!(loaded.tasks[0].state, "answered");
        assert!(loaded.tasks[0].note.contains("dogrulanmadi"));
        let _ = fs::remove_file(j.path);
    }
    #[test]
    fn restart_marks_active_as_interrupted_without_replay() {
        let mut j = journal("restart"); begin(&mut j, "test-0002");
        let loaded = Journal::load(j.path.clone());
        assert_eq!(loaded.tasks[0].state, "interrupted");
        let _ = fs::remove_file(j.path);
    }
    #[test]
    fn refuses_duplicates_and_parallel_runs() {
        let mut j = journal("duplicate"); begin(&mut j, "test-0003");
        assert!(j.begin("test-0003".into(), "chat".into(), "x".into(), vec![]).is_err());
        assert!(j.begin("test-0004".into(), "chat".into(), "x".into(), vec![]).is_err());
        let _ = fs::remove_file(j.path);
    }
    #[test]
    fn stop_needs_ack_and_terminal_state_cannot_be_overwritten() {
        let mut j = journal("stop"); begin(&mut j, "test-0005");
        j.event("test-0005", "stopping", "").unwrap();
        j.event("test-0005", "end", "").unwrap();
        assert_eq!(j.tasks[0].state, "stopping");
        j.event("test-0005", "cancelled", "").unwrap();
        j.event("test-0005", "end", "").unwrap();
        j.event("test-0005", "delta", "gec cevap").unwrap();
        assert_eq!(j.tasks[0].state, "cancelled");
        assert!(j.tasks[0].response.is_empty());
        let _ = fs::remove_file(j.path);
    }
    #[test]
    fn corrupted_journal_is_preserved_and_blocks_new_work() {
        let mut j = journal("corrupt"); begin(&mut j, "test-0006");
        fs::write(&j.path, b"broken").unwrap();
        let mut broken = Journal::load(j.path.clone());
        assert!(broken.begin("test-0007".into(), "chat".into(), "x".into(), vec![]).is_err());
        assert_eq!(fs::read(&j.path).unwrap(), b"broken");
        let _ = fs::remove_file(j.path);
    }
}
