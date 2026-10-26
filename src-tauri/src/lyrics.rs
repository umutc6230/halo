//! Senkron sarki sozleri: lrclib.net + disk cache (`%APPDATA%\halo\lyrics`).

use std::path::PathBuf;

use serde::{Deserialize, Serialize};

use crate::store;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Line {
    pub t: f64,
    pub text: String,
}

#[derive(Deserialize)]
struct Record {
    #[serde(rename = "syncedLyrics")]
    synced: Option<String>,
}

const UA: &str = "Halo/0.1 (Windows; https://github.com/palamut62)";

/// LRC metnini zaman sirali satirlara cevirir. Bos satirlar enstrumantal isareti olur.
pub fn parse_lrc(src: &str) -> Vec<Line> {
    let mut out = Vec::new();
    for raw in src.lines() {
        let mut rest = raw.trim();
        let mut stamps = Vec::new();
        while let Some(stripped) = rest.strip_prefix('[') {
            let Some(end) = stripped.find(']') else { break };
            if let Some(t) = parse_stamp(&stripped[..end]) {
                stamps.push(t);
            }
            rest = stripped[end + 1..].trim_start();
        }
        let text = if rest.trim().is_empty() { "\u{266A}".to_string() } else { rest.trim().to_string() };
        for t in stamps {
            out.push(Line { t, text: text.clone() });
        }
    }
    out.sort_by(|a, b| a.t.partial_cmp(&b.t).unwrap_or(std::cmp::Ordering::Equal));
    out
}

fn parse_stamp(s: &str) -> Option<f64> {
    let (m, rest) = s.split_once(':')?;
    let m: f64 = m.trim().parse().ok()?;
    let sec: f64 = rest.trim().replace(',', ".").parse().ok()?;
    Some(m * 60.0 + sec)
}

fn cache_path(artist: &str, title: &str) -> Option<PathBuf> {
    // FNV-1a: dosya adi icin kararli, kisa anahtar.
    let mut h: u64 = 0xcbf29ce484222325;
    for b in format!("{}|{}", artist.to_lowercase(), title.to_lowercase()).bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    Some(store::data_dir()?.join("lyrics").join(format!("{h:016x}.json")))
}

async fn fetch(client: &reqwest::Client, url: &str, query: &[(&str, String)]) -> Option<String> {
    let resp = client.get(url).query(query).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let body = resp.text().await.ok()?;
    if let Ok(rec) = serde_json::from_str::<Record>(&body) {
        return rec.synced.filter(|s| !s.trim().is_empty());
    }
    let list: Vec<Record> = serde_json::from_str(&body).ok()?;
    list.into_iter().find_map(|r| r.synced.filter(|s| !s.trim().is_empty()))
}

#[tauri::command]
pub async fn get_lyrics(title: String, artist: String, album: String, duration: f64) -> Result<Vec<Line>, String> {
    if title.trim().is_empty() {
        return Ok(Vec::new());
    }
    let path = cache_path(&artist, &title);
    if let Some(p) = &path {
        if let Ok(txt) = std::fs::read_to_string(p) {
            if let Ok(lines) = serde_json::from_str::<Vec<Line>>(&txt) {
                return Ok(lines);
            }
        }
    }
    let client = reqwest::Client::builder()
        .user_agent(UA)
        .timeout(std::time::Duration::from_secs(8))
        .build()
        .map_err(|_| "Ag istemcisi olusturulamadi.".to_string())?;
    let mut q = vec![("track_name", title.clone()), ("artist_name", artist.clone())];
    if !album.is_empty() {
        q.push(("album_name", album.clone()));
    }
    if duration > 0.0 {
        q.push(("duration", format!("{}", duration.round() as i64)));
    }
    let synced = match fetch(&client, "https://lrclib.net/api/get", &q).await {
        Some(s) => Some(s),
        None => {
            let q2 = vec![("track_name", title.clone()), ("artist_name", artist.clone())];
            fetch(&client, "https://lrclib.net/api/search", &q2).await
        }
    };
    let lines = synced.map(|s| parse_lrc(&s)).unwrap_or_default();
    if let (Some(p), false) = (&path, lines.is_empty()) {
        let _ = store::write_atomic(p, &serde_json::to_vec(&lines).unwrap_or_default());
    }
    Ok(lines)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_lines_and_sorts() {
        let l = parse_lrc("[00:12.50] ikinci\n[00:01.00]birinci\n[00:20.00]\n");
        assert_eq!(l.len(), 3);
        assert_eq!(l[0], Line { t: 1.0, text: "birinci".into() });
        assert_eq!(l[1].t, 12.5);
        assert_eq!(l[2].text, "\u{266A}");
    }

    #[test]
    fn multiple_stamps_and_metadata() {
        let l = parse_lrc("[ar:Biri]\n[00:05.00][01:05.00] nakarat\n");
        assert_eq!(l.len(), 2);
        assert_eq!(l[1].t, 65.0);
        assert_eq!(l[1].text, "nakarat");
    }

    #[test]
    fn bad_stamp_is_skipped() {
        assert!(parse_lrc("[xx:yy] bozuk").is_empty());
    }
}
