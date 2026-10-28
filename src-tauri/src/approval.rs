//! Onay katmani: asistanin riskli araclari (mail gonderme, ileride PC kontrolu) islem yapmadan once
//! Halo'ya sorar; notch'ta "Onayla / Reddet" cikar, kullanici karar verene kadar arac bekler.
//!
//! - Yalniz 127.0.0.1:8902, `Authorization: Bearer <approval.key>` (nanobot surecine ortamdan verilir).
//! - `POST /status`: anlik PC durumu (salt okuma).
//! - `POST /approve` govdesi `{"title": "...", "detail": "..."}` -> `{"approved": true|false}`.
//! - 120 sn icinde cevap gelmezse reddedilmis sayilir.

use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;

use serde::Serialize;
use serde_json::{json, Value};
use tauri::{AppHandle, Emitter};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::oneshot;

pub const PORT: u16 = 8902;
const MAX_BODY: usize = 16 * 1024;
const WAIT: Duration = Duration::from_secs(120);

static SEQ: AtomicU64 = AtomicU64::new(1);
static CANCEL_EPOCH: AtomicU64 = AtomicU64::new(0);
static PENDING: Mutex<Option<HashMap<u64, oneshot::Sender<bool>>>> = Mutex::new(None);

#[derive(Serialize, Clone)]
struct Ask {
    id: u64,
    title: String,
    detail: String,
}

pub fn token() -> Option<String> {
    crate::assistant::stored_random("approval.key", 24, false)
}

/// Basit HTTP istegi: (yol, basliklar kucuk harf, govde).
pub fn parse_request(raw: &[u8]) -> Option<(String, HashMap<String, String>, usize)> {
    let head_end = raw.windows(4).position(|w| w == b"\r\n\r\n")?;
    let text = std::str::from_utf8(&raw[..head_end]).ok()?;
    let mut lines = text.split("\r\n");
    let mut first = lines.next()?.split_whitespace();
    let (method, path) = (first.next()?, first.next()?);
    if method != "POST" {
        return None;
    }
    let headers = lines
        .filter_map(|l| l.split_once(':'))
        .map(|(k, v)| (k.trim().to_ascii_lowercase(), v.trim().to_string()))
        .collect();
    Some((path.to_string(), headers, head_end + 4))
}

/// Sabit zamanli karsilastirma (token tahmini icin zamanlama sizintisi olmasin).
fn same(a: &str, b: &str) -> bool {
    a.len() == b.len() && a.bytes().zip(b.bytes()).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

async fn respond(mut s: TcpStream, status: &str, body: Value) {
    let b = body.to_string();
    let msg = format!(
        "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{b}",
        b.len()
    );
    let _ = s.write_all(msg.as_bytes()).await;
}

async fn handle(app: AppHandle, mut s: TcpStream, token: String) {
    let mut buf = Vec::with_capacity(2048);
    let mut tmp = [0u8; 2048];
    // Basliklar + govde (Content-Length kadar), toplam sinirli.
    let parsed = loop {
        let n = match tokio::time::timeout(Duration::from_secs(5), s.read(&mut tmp)).await {
            Ok(Ok(n)) if n > 0 => n,
            _ => return,
        };
        buf.extend_from_slice(&tmp[..n]);
        if buf.len() > MAX_BODY + 4096 {
            return respond(s, "413 Payload Too Large", json!({"error": "too large"})).await;
        }
        if let Some((path, headers, body_at)) = parse_request(&buf) {
            let len: usize = headers.get("content-length").and_then(|v| v.parse().ok()).unwrap_or(0);
            if len > MAX_BODY {
                return respond(s, "413 Payload Too Large", json!({"error": "too large"})).await;
            }
            if buf.len() >= body_at + len {
                break (path, headers, buf[body_at..body_at + len].to_vec());
            }
        } else if buf.windows(4).any(|w| w == b"\r\n\r\n") {
            return respond(s, "400 Bad Request", json!({"error": "bad request"})).await;
        }
    };
    let (path, headers, body) = parsed;
    let auth = headers.get("authorization").and_then(|v| v.strip_prefix("Bearer ")).unwrap_or("");
    if !same(auth, &token) {
        return respond(s, "401 Unauthorized", json!({"error": "unauthorized"})).await;
    }
    if path == "/status" {
        // Asistanin PCDurumu araci: anlik disk/bellek/islemci/pil (onay gerektirmez, salt okuma).
        let st = crate::pcstat::pc_status().await;
        return respond(s, "200 OK", serde_json::to_value(st).unwrap_or_default()).await;
    }
    if path != "/approve" {
        return respond(s, "404 Not Found", json!({"error": "not found"})).await;
    }
    let Some((title, detail)) = approval_text(&body) else {
        return respond(s, "400 Bad Request", json!({"error": "title and detail required"})).await;
    };
    let ask = Ask { id: SEQ.fetch_add(1, Ordering::SeqCst), title, detail };
    let epoch = CANCEL_EPOCH.load(Ordering::SeqCst);
    if crate::tasks::active(&app).ok().flatten().is_some_and(|t| t.state == "stopping") {
        return respond(s, "200 OK", json!({"approved":false})).await;
    }
    let (tx, rx) = oneshot::channel();
    let queued = {
        let mut pending = PENDING.lock().unwrap_or_else(|e| e.into_inner());
        if epoch != CANCEL_EPOCH.load(Ordering::SeqCst) { false }
        else {
            pending.get_or_insert_with(HashMap::new).insert(ask.id, tx);
            let _ = app.emit("halo://approval", ask.clone());
            true
        }
    };
    if !queued { return respond(s, "200 OK", json!({"approved":false})).await; }
    let approved = matches!(tokio::time::timeout(WAIT, rx).await, Ok(Ok(true)));
    if let Some(m) = PENDING.lock().unwrap_or_else(|e| e.into_inner()).as_mut() {
        m.remove(&ask.id);
    }
    let _ = app.emit("halo://approval-done", ask.id);
    respond(s, "200 OK", json!({ "approved": approved })).await;
}

// Sinir asilirsa istek reddedilir; kullanicinin onayladigi metin asla kesilmez.
fn approval_text(body: &[u8]) -> Option<(String, String)> {
    if body.len() > MAX_BODY { return None; }
    let v: Value = serde_json::from_slice(body).ok()?;
    let title = v.get("title")?.as_str()?;
    let detail = v.get("detail")?.as_str()?;
    if title.trim().is_empty() || detail.trim().is_empty() { return None; }
    Some((title.to_string(), detail.to_string()))
}

pub fn start(app: AppHandle) {
    let Some(token) = token() else { return };
    tauri::async_runtime::spawn(async move {
        let listener = match TcpListener::bind(("127.0.0.1", PORT)).await {
            Ok(l) => l,
            Err(e) => return eprintln!("onay ucu acilamadi: {e}"),
        };
        loop {
            let Ok((s, peer)) = listener.accept().await else { continue };
            if !peer.ip().is_loopback() {
                continue;
            }
            tauri::async_runtime::spawn(handle(app.clone(), s, token.clone()));
        }
    });
}

/// Kullanicinin karari (notch'taki Onayla / Reddet).
pub fn cancel_pending(app: &AppHandle) {
    CANCEL_EPOCH.fetch_add(1, Ordering::SeqCst);
    let pending = PENDING.lock().unwrap_or_else(|e| e.into_inner()).take().unwrap_or_default();
    for (id, tx) in pending {
        let _ = tx.send(false);
        let _ = app.emit("halo://approval-done", id);
    }
}

#[tauri::command]
pub fn approval_answer(app: AppHandle, id: u64, ok: bool) {
    let ok = ok && !crate::tasks::active(&app).ok().flatten().is_some_and(|t| t.state == "stopping");
    if let Some(tx) = PENDING.lock().unwrap_or_else(|e| e.into_inner()).as_mut().and_then(|m| m.remove(&id)) {
        let _ = tx.send(ok);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_post_with_headers() {
        let raw = b"POST /approve HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer abc\r\nContent-Length: 2\r\n\r\n{}";
        let (path, h, at) = parse_request(raw).unwrap();
        assert_eq!(path, "/approve");
        assert_eq!(h.get("authorization").unwrap(), "Bearer abc");
        assert_eq!(&raw[at..], b"{}");
        assert!(parse_request(b"GET / HTTP/1.1\r\n\r\n").is_none());
        assert!(parse_request(b"POST /approve HTTP/1.1\r\n").is_none());
    }

    #[test]
    fn compares_tokens() {
        assert!(same("abc", "abc"));
        assert!(!same("abc", "abd"));
        assert!(!same("abc", "ab"));
    }

    #[test]
    fn approval_preserves_full_text_and_rejects_invalid_body() {
        let detail = format!("{}\nSON KOMUT", "uzun metin ".repeat(100));
        let body = json!({"title": "Onay", "detail": detail}).to_string();
        assert_eq!(approval_text(body.as_bytes()).unwrap().1, detail);
        assert!(approval_text(br#"{"title":"x"}"#).is_none());
        assert!(approval_text(&vec![b'x'; MAX_BODY + 1]).is_none());
    }

    #[test]
    fn parses_headers_with_split_utf8_body() {
        let mut raw = b"POST /approve HTTP/1.1\r\nContent-Length: 2\r\n\r\n".to_vec();
        raw.push(0xc3); // TCP parcasi Turkce karakterin ortasinda bitebilir.
        assert!(parse_request(&raw).is_some());
    }
}
