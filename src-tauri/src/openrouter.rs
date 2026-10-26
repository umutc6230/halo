//! OpenRouter: anahtar dogrulama, model listesi (diskte 24 saat taze cache) ve model testi.
//! Anahtar yalnizca bu modulde ve nanobot surecinin ortaminda kullanilir; arayuze gitmez.

use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use tauri::AppHandle;

const API: &str = "https://openrouter.ai/api/v1";
const FRESH_SECS: u64 = 24 * 3600;

/// Halo'da kayitli anahtar, yoksa kullanici ortamindaki OPENROUTER_API_KEY (tirnaklari temizlenmis).
pub fn current_key() -> Option<(String, &'static str)> {
    if let Some(k) = crate::secret::load() {
        return Some((k, "halo"));
    }
    let raw = std::env::var("OPENROUTER_API_KEY").ok()?;
    let k = raw.trim().trim_matches('"').trim_matches('\'').trim().to_string();
    (!k.is_empty()).then_some((k, "env"))
}

fn client(secs: u64) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .timeout(Duration::from_secs(secs))
        .build()
        .map_err(|_| "Ag istemcisi olusturulamadi.".to_string())
}

fn now_secs() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// OpenRouter hata govdesinden kullaniciya gosterilecek kisa mesaj.
fn api_error(status: reqwest::StatusCode, body: &Value) -> String {
    let msg = body.pointer("/error/message").and_then(|v| v.as_str()).unwrap_or("");
    match status.as_u16() {
        401 => "Anahtar gecersiz (OpenRouter 401).".into(),
        402 => "Bakiye yetersiz (OpenRouter 402).".into(),
        429 => "Istek siniri asildi, biraz sonra dene.".into(),
        _ if !msg.is_empty() => format!("OpenRouter: {msg}"),
        s => format!("OpenRouter hata verdi ({s})."),
    }
}

#[derive(Serialize, Clone, Default)]
pub struct KeyInfo {
    pub set: bool,
    /// "halo" (uygulamada kayitli), "env" (ortam degiskeni), "none"
    pub source: String,
    pub masked: String,
    pub label: Option<String>,
    pub usage: Option<f64>,
    pub limit: Option<f64>,
    pub error: Option<String>,
}

async fn fetch_key_info(key: &str) -> Result<Value, String> {
    let resp = client(15)?
        .get(format!("{API}/key"))
        .bearer_auth(key)
        .send()
        .await
        .map_err(|_| "OpenRouter'a ulasilamadi.".to_string())?;
    let status = resp.status();
    let body: Value = resp.json().await.unwrap_or_default();
    if !status.is_success() {
        return Err(api_error(status, &body));
    }
    Ok(body)
}

/// Anahtar durumu; `check` true ise OpenRouter'dan dogrulanir (etiket, harcama, limit).
#[tauri::command]
pub async fn or_key_status(check: bool) -> KeyInfo {
    let Some((key, source)) = current_key() else {
        return KeyInfo { source: "none".into(), ..Default::default() };
    };
    let mut info = KeyInfo { set: true, source: source.into(), masked: crate::secret::mask(&key), ..Default::default() };
    if check {
        match fetch_key_info(&key).await {
            Ok(v) => {
                info.label = v.pointer("/data/label").and_then(|x| x.as_str()).map(str::to_string);
                info.usage = v.pointer("/data/usage").and_then(|x| x.as_f64());
                info.limit = v.pointer("/data/limit").and_then(|x| x.as_f64());
            }
            Err(e) => info.error = Some(e),
        }
    }
    info
}

/// Yeni anahtari dogrular, sifreli kaydeder ve asistani yeni anahtarla yeniden baslatir.
#[tauri::command]
pub async fn or_key_set(app: AppHandle, key: String) -> Result<KeyInfo, String> {
    let key = key.trim().trim_matches('"').trim().to_string();
    if key.len() < 20 || key.chars().any(char::is_whitespace) {
        return Err("Anahtar bicimi gecersiz.".into());
    }
    fetch_key_info(&key).await?;
    crate::secret::save(&key)?;
    crate::assistant::restart(&app);
    Ok(or_key_status(true).await)
}

#[tauri::command]
pub async fn or_key_clear(app: AppHandle) -> Result<KeyInfo, String> {
    crate::secret::clear()?;
    crate::assistant::restart(&app);
    Ok(or_key_status(false).await)
}

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Model {
    pub id: String,
    pub name: String,
    pub ctx: u64,
    /// USD / 1M token
    pub price_in: f64,
    pub price_out: f64,
    pub tools: bool,
    pub vision: bool,
    pub structured: bool,
    pub max_out: Option<u64>,
}

#[derive(Serialize, Deserialize, Clone, Default)]
pub struct ModelList {
    pub models: Vec<Model>,
    pub fetched_at: u64,
    pub stale: bool,
    pub warning: Option<String>,
}

fn per_million(v: Option<&Value>) -> f64 {
    let x = match v {
        Some(Value::String(s)) => s.parse::<f64>().unwrap_or(0.0),
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        _ => 0.0,
    };
    // OpenRouter -1 (degisken fiyat) dondurebilir; gosterimde 0 sayilir.
    (x.max(0.0) * 1_000_000.0 * 1000.0).round() / 1000.0
}

/// `/api/v1/models` cevabini sade listeye cevirir.
pub fn parse_models(body: &Value) -> Vec<Model> {
    let has = |m: &Value, ptr: &str, want: &str| {
        m.pointer(ptr).and_then(|a| a.as_array()).is_some_and(|a| a.iter().any(|x| x.as_str() == Some(want)))
    };
    let mut out: Vec<Model> = body
        .get("data")
        .and_then(|d| d.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|m| {
                    let id = m.get("id")?.as_str()?.to_string();
                    Some(Model {
                        name: m.get("name").and_then(|x| x.as_str()).unwrap_or(&id).to_string(),
                        ctx: m.get("context_length").and_then(|x| x.as_u64()).unwrap_or(0),
                        price_in: per_million(m.pointer("/pricing/prompt")),
                        price_out: per_million(m.pointer("/pricing/completion")),
                        tools: has(m, "/supported_parameters", "tools"),
                        vision: has(m, "/architecture/input_modalities", "image"),
                        structured: has(m, "/supported_parameters", "structured_outputs"),
                        max_out: m.pointer("/top_provider/max_completion_tokens").and_then(|x| x.as_u64()),
                        id,
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    out.sort_by(|a, b| a.id.cmp(&b.id));
    out
}

fn cache_path() -> Option<std::path::PathBuf> {
    Some(crate::store::data_dir()?.join("models.json"))
}

fn read_cache() -> Option<ModelList> {
    serde_json::from_slice(&std::fs::read(cache_path()?).ok()?).ok()
}

/// Model listesi: cache 24 saatten tazeyse oradan; degilse (ya da `refresh`) OpenRouter'dan.
/// Ag hatasinda eski cache + uyari doner.
#[tauri::command]
pub async fn or_models(refresh: bool) -> Result<ModelList, String> {
    let cached = read_cache();
    if let Some(c) = &cached {
        if !refresh && now_secs().saturating_sub(c.fetched_at) < FRESH_SECS && !c.models.is_empty() {
            return Ok(ModelList { stale: false, warning: None, ..c.clone() });
        }
    }
    let fetched = async {
        let resp = client(30)?.get(format!("{API}/models")).send().await.map_err(|_| "OpenRouter'a ulasilamadi.".to_string())?;
        let status = resp.status();
        let body: Value = resp.json().await.map_err(|_| "Model listesi okunamadi.".to_string())?;
        if !status.is_success() {
            return Err(api_error(status, &body));
        }
        let models = parse_models(&body);
        if models.is_empty() {
            return Err("Model listesi bos geldi.".to_string());
        }
        Ok(models)
    }
    .await;
    match fetched {
        Ok(models) => {
            let list = ModelList { models, fetched_at: now_secs(), stale: false, warning: None };
            if let (Some(p), Ok(bytes)) = (cache_path(), serde_json::to_vec(&list)) {
                let _ = crate::store::write_atomic(&p, &bytes);
            }
            Ok(list)
        }
        Err(e) => match cached {
            Some(c) if !c.models.is_empty() => Ok(ModelList { stale: true, warning: Some(format!("{e} Eski liste gosteriliyor.")), ..c }),
            _ => Err(e),
        },
    }
}

#[derive(Serialize, Default)]
pub struct TestResult {
    pub ok: bool,
    pub ms: u64,
    pub cost: Option<f64>,
    pub reply: String,
    pub error: Option<String>,
}

/// Secili modeli nanobot'un kullandigi bicimde (arac tanimli sohbet istegi) kisa bir istekle dener.
#[tauri::command]
pub async fn or_test(model: String) -> Result<TestResult, String> {
    let (key, _) = current_key().ok_or("OpenRouter anahtari yok.")?;
    let body = json!({
        "model": model,
        "max_tokens": 24,
        "messages": [{ "role": "user", "content": "Yalnizca 'tamam' yaz." }],
        "tools": [{ "type": "function", "function": {
            "name": "ping", "description": "Baglanti testi", "parameters": { "type": "object", "properties": {} }
        }}],
        "usage": { "include": true },
    });
    let t0 = Instant::now();
    let resp = client(60)?
        .post(format!("{API}/chat/completions"))
        .bearer_auth(&key)
        .header("X-Title", "Halo")
        .json(&body)
        .send()
        .await
        .map_err(|_| "OpenRouter'a ulasilamadi.".to_string())?;
    let status = resp.status();
    let v: Value = resp.json().await.unwrap_or_default();
    let ms = t0.elapsed().as_millis() as u64;
    if !status.is_success() {
        return Ok(TestResult { ms, error: Some(api_error(status, &v)), ..Default::default() });
    }
    let reply = v.pointer("/choices/0/message/content").and_then(|x| x.as_str()).unwrap_or("").trim().to_string();
    let used_tool = v.pointer("/choices/0/message/tool_calls").is_some_and(|x| x.as_array().is_some_and(|a| !a.is_empty()));
    Ok(TestResult {
        ok: true,
        ms,
        cost: v.pointer("/usage/cost").and_then(|x| x.as_f64()),
        reply: if reply.is_empty() && used_tool { "(arac cagrisi)".into() } else { reply },
        error: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_openrouter_models() {
        let body = json!({ "data": [
            { "id": "z/b", "name": "B", "context_length": 8000,
              "pricing": { "prompt": "0.000001", "completion": "0.000005" },
              "supported_parameters": ["tools", "structured_outputs"],
              "architecture": { "input_modalities": ["text", "image"] },
              "top_provider": { "max_completion_tokens": 4096 } },
            { "id": "a/free", "pricing": { "prompt": "0", "completion": "-1" } },
            { "name": "kimliksiz" }
        ]});
        let m = parse_models(&body);
        assert_eq!(m.len(), 2);
        assert_eq!(m[0].id, "a/free");
        assert_eq!(m[0].name, "a/free");
        assert_eq!((m[0].price_in, m[0].price_out), (0.0, 0.0));
        assert!(!m[0].tools && !m[0].vision);
        assert_eq!(m[1].price_in, 1.0);
        assert_eq!(m[1].price_out, 5.0);
        assert!(m[1].tools && m[1].vision && m[1].structured);
        assert_eq!(m[1].max_out, Some(4096));
    }
}
