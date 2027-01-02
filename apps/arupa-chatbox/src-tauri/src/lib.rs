use futures_util::future::{join, select, Either};
use futures_util::StreamExt;
use rand::RngCore;
use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::task::{Poll, Waker};
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};

const FACTORY_RESET_TTL_MS: u64 = 120_000;
const MAX_SSE_BUF_BYTES: usize = 2 * 1024 * 1024;
const MAX_LLM_JSON_BYTES: usize = 2 * 1024 * 1024;
const MAX_PROVIDER_PROFILES: usize = 16;
const MAX_CACHED_MODELS: usize = 200;
static ATOMIC_SEQ: AtomicU64 = AtomicU64::new(0);

struct StreamCancel {
    cancelled: AtomicBool,
    waker: Mutex<Option<Waker>>,
}

impl StreamCancel {
    fn new() -> Self {
        Self {
            cancelled: AtomicBool::new(false),
            waker: Mutex::new(None),
        }
    }

    fn cancel(&self) {
        self.cancelled.store(true, Ordering::SeqCst);
        if let Ok(mut g) = self.waker.lock() {
            if let Some(w) = g.take() {
                w.wake();
            }
        }
    }

    fn is_cancelled(&self) -> bool {
        self.cancelled.load(Ordering::SeqCst)
    }

    async fn wait_cancelled(&self) {
        futures_util::future::poll_fn(|cx| {
            if self.cancelled.load(Ordering::SeqCst) {
                return Poll::Ready(());
            }
            if let Ok(mut g) = self.waker.lock() {
                *g = Some(cx.waker().clone());
            }
            if self.cancelled.load(Ordering::SeqCst) {
                Poll::Ready(())
            } else {
                Poll::Pending
            }
        })
        .await
    }
}

#[derive(Default)]
struct DbState {
    conn: Mutex<Option<Connection>>,
    data_root: Mutex<Option<PathBuf>>,
    challenge_lock: Mutex<()>,
    config_lock: Mutex<()>,
    active_streams: Mutex<HashMap<String, Arc<StreamCancel>>>,
}

fn default_true() -> bool {
    true
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
struct ProviderProfile {
    id: String,
    name: String,
    base_url: String,
    api_key: String,
    model: String,
    cached_models: Vec<String>,
    reasoning_effort: String,
    unsupported_reasoning_models: Vec<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ProviderProfileView {
    id: String,
    name: String,
    base_url: String,
    model: String,
    cached_models: Vec<String>,
    reasoning_effort: String,
    unsupported_reasoning_models: Vec<String>,
    has_api_key: bool,
    api_key_masked: String,
}

#[derive(Serialize, Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
struct ByokConfig {
    base_url: String,
    api_key: String,
    model: String,
    assistant_name: String,
    user_name: String,
    #[serde(default = "default_true")]
    sterile_mode: bool,
    auto_memory_mode: String,
    temperature: f32,
    reasoning_effort: String,
    active_provider_id: String,
    providers: Vec<ProviderProfile>,
}

#[derive(Deserialize, Clone, Default)]
#[serde(rename_all = "camelCase", default)]
struct ByokConfigUpdate {
    base_url: String,
    api_key: Option<String>,
    clear_api_key: Option<bool>,
    model: String,
    assistant_name: String,
    user_name: String,
    #[serde(default = "default_true")]
    sterile_mode: bool,
    auto_memory_mode: Option<String>,
    temperature: f32,
    reasoning_effort: Option<String>,
    profile_id: Option<String>,
    provider_name: Option<String>,
    preserve_active: Option<bool>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ByokConfigView {
    base_url: String,
    model: String,
    assistant_name: String,
    user_name: String,
    sterile_mode: bool,
    auto_memory_mode: String,
    temperature: f32,
    reasoning_effort: String,
    active_provider_id: String,
    providers: Vec<ProviderProfileView>,
    has_api_key: bool,
    api_key_masked: String,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct FactRow {
    id: i64,
    subject: String,
    predicate: String,
    object: String,
    fact_type: String,
    importance: f64,
    stability: f64,
    recall_count: i64,
    pinned: i64,
    status: String,
    quote: String,
    source_ref: String,
    created_at: String,
    sem_vec_b64: Option<String>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
struct ChatStreamPayload {
    request_id: String,
    delta: String,
    reasoning_delta: String,
    done: bool,
    aborted: bool,
    reasoning_downgraded: bool,
    usage: Option<serde_json::Value>,
    error: Option<String>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn now_iso() -> String {
    format!("epoch-ms-{}", now_ms())
}

fn ensure_root(app: &AppHandle, state: &DbState) -> Result<PathBuf, String> {
    let mut guard = state.data_root.lock().map_err(|e| e.to_string())?;
    if let Some(ref p) = *guard {
        return Ok(p.clone());
    }
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("app_data_dir error: {e}"))?
        .join("arupa-v4-instance");
    fs::create_dir_all(dir.join("IDENTITY")).map_err(|e| e.to_string())?;
    fs::create_dir_all(dir.join("WIKI/01-SELF")).map_err(|e| e.to_string())?;
    fs::create_dir_all(dir.join("WIKI/02-BOND")).map_err(|e| e.to_string())?;
    fs::create_dir_all(dir.join("WIKI/03-INSIGHTS")).map_err(|e| e.to_string())?;
    fs::create_dir_all(dir.join("RUNTIME/state")).map_err(|e| e.to_string())?;
    fs::create_dir_all(dir.join("RUNTIME/memory")).map_err(|e| e.to_string())?;
    *guard = Some(dir.clone());
    Ok(dir)
}

fn open_or_init_db(root: &Path, state: &DbState) -> Result<(), String> {
    let mut conn_guard = state.conn.lock().map_err(|e| e.to_string())?;
    if conn_guard.is_some() {
        return Ok(());
    }
    let db_path = root.join("RUNTIME/memory/memory.db");
    let conn = Connection::open(db_path).map_err(|e| format!("sqlite open failed: {e}"))?;
    conn.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA foreign_keys = ON;
        CREATE TABLE IF NOT EXISTS memory_gist (
            id INTEGER PRIMARY KEY,
            subject TEXT NOT NULL,
            predicate TEXT NOT NULL,
            object TEXT NOT NULL,
            type TEXT NOT NULL,
            importance REAL DEFAULT 0.5,
            stability REAL NOT NULL,
            recall_count INTEGER DEFAULT 0,
            last_recalled TEXT,
            pinned INTEGER DEFAULT 0,
            status TEXT DEFAULT 'active',
            forget_stage INTEGER DEFAULT 0,
            forget_since TEXT,
            valid_to TEXT,
            due_at TEXT,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS memory_detail (
            id INTEGER PRIMARY KEY REFERENCES memory_gist(id) ON DELETE CASCADE,
            quote TEXT NOT NULL,
            source_ref TEXT NOT NULL,
            confidence REAL DEFAULT 0.8,
            valid_from TEXT NOT NULL,
            superseded_by INTEGER
        );
        CREATE TABLE IF NOT EXISTS memory_context (
            id INTEGER PRIMARY KEY REFERENCES memory_gist(id) ON DELETE CASCADE,
            ctx_sig BLOB NOT NULL CHECK(typeof(ctx_sig) = 'blob' AND length(ctx_sig) = 128)
        );
        CREATE TABLE IF NOT EXISTS memory_semantic (
            id INTEGER PRIMARY KEY REFERENCES memory_gist(id) ON DELETE CASCADE,
            sem_vec BLOB NOT NULL CHECK(typeof(sem_vec) = 'blob' AND length(sem_vec) = 768)
        );
        PRAGMA user_version = 5;
        ",
    )
    .map_err(|e| format!("sqlite schema v5 init failed: {e}"))?;
    *conn_guard = Some(conn);
    Ok(())
}

fn atomic_write(path: &Path, content: &str) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    }
    let seq = ATOMIC_SEQ.fetch_add(1, Ordering::Relaxed);
    let tmp = path.with_extension(format!("tmp-{}-{}-{seq}", std::process::id(), now_ms()));
    {
        let mut opts = OpenOptions::new();
        opts.write(true).create_new(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut fh = opts.open(&tmp).map_err(|e| e.to_string())?;
        fh.write_all(content.as_bytes()).map_err(|e| e.to_string())?;
        fh.sync_all().map_err(|e| e.to_string())?;
    }
    fs::rename(&tmp, path).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        e.to_string()
    })
}

fn mask_api_key(key: &str) -> String {
    let trimmed = key.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    let chars: Vec<char> = trimmed.chars().collect();
    if chars.len() >= 8 {
        let tail: String = chars[chars.len() - 4..].iter().collect();
        format!("****{tail}")
    } else {
        "****".to_string()
    }
}

fn normalize_reasoning_effort(raw: &str) -> String {
    match raw.trim().to_ascii_lowercase().as_str() {
        "low" | "minimal" => "low".to_string(),
        "medium" | "mid" => "medium".to_string(),
        "high" | "max" => "high".to_string(),
        _ => "off".to_string(),
    }
}

fn infer_provider_name(base_url: &str) -> String {
    let lower = base_url.to_ascii_lowercase();
    if lower.contains("deepseek.com") {
        return "DeepSeek".to_string();
    }
    if lower.contains("generativelanguage.googleapis.com") {
        return "Gemini".to_string();
    }
    if lower.contains("api.openai.com") {
        return "OpenAI".to_string();
    }
    if lower.contains("openrouter.ai") {
        return "OpenRouter".to_string();
    }
    if lower.contains("siliconflow") {
        return "SiliconFlow".to_string();
    }
    if lower.contains("volces.com") {
        return "火山方舟".to_string();
    }
    if lower.contains("dashscope") {
        return "通义千问".to_string();
    }
    url::Url::parse(base_url.trim())
        .ok()
        .and_then(|u| u.host_str().map(|h| h.to_string()))
        .unwrap_or_else(|| "自定义".to_string())
}

fn sanitize_profile_id(raw: &str) -> String {
    let slug: String = raw
        .trim()
        .to_ascii_lowercase()
        .chars()
        .map(|c| if c.is_ascii_alphanumeric() || c == '-' || c == '_' { c } else { '-' })
        .collect();
    let trimmed = slug.trim_matches('-').to_string();
    if trimmed.is_empty() {
        format!("p-{}", now_ms())
    } else {
        trimmed.chars().take(48).collect()
    }
}

fn url_origin(raw_url: &str) -> Option<String> {
    let parsed = url::Url::parse(raw_url.trim()).ok()?;
    let host = parsed.host_str()?.to_ascii_lowercase();
    let port = parsed.port_or_known_default().unwrap_or(0);
    Some(format!("{}://{}:{port}", parsed.scheme().to_ascii_lowercase(), host))
}

fn normalize_byok_config(mut cfg: ByokConfig) -> ByokConfig {
    if cfg.base_url.trim().is_empty() {
        cfg.base_url = "https://api.deepseek.com/v1".to_string();
    } else {
        cfg.base_url = cfg.base_url.trim().trim_end_matches('/').to_string();
    }
    if cfg.model.trim().is_empty() {
        cfg.model = "deepseek-chat".to_string();
    } else {
        cfg.model = cfg.model.trim().to_string();
    }
    if cfg.assistant_name.trim().is_empty() {
        cfg.assistant_name = "无相".to_string();
    }
    if cfg.user_name.trim().is_empty() {
        cfg.user_name = "你".to_string();
    }
    if !cfg.temperature.is_finite() {
        cfg.temperature = 0.7;
    } else {
        cfg.temperature = cfg.temperature.clamp(0.0, 2.0);
    }
    cfg.reasoning_effort = normalize_reasoning_effort(&cfg.reasoning_effort);
    let raw_mem_mode = cfg.auto_memory_mode.trim().to_ascii_lowercase();
    cfg.auto_memory_mode = match raw_mem_mode.as_str() {
        "smart" | "local" | "off" => raw_mem_mode,
        _ => {
            if cfg.sterile_mode {
                "off".to_string()
            } else {
                "smart".to_string()
            }
        }
    };
    cfg.sterile_mode = cfg.auto_memory_mode == "off";

    if cfg.providers.is_empty() {
        let pname = infer_provider_name(&cfg.base_url);
        let pid = sanitize_profile_id(&pname);
        cfg.providers.push(ProviderProfile {
            id: pid.clone(),
            name: pname,
            base_url: cfg.base_url.clone(),
            api_key: cfg.api_key.clone(),
            model: cfg.model.clone(),
            cached_models: Vec::new(),
            reasoning_effort: cfg.reasoning_effort.clone(),
            unsupported_reasoning_models: Vec::new(),
        });
        cfg.active_provider_id = pid;
    }

    for p in &mut cfg.providers {
        if p.id.trim().is_empty() {
            p.id = sanitize_profile_id(&infer_provider_name(&p.base_url));
        }
        p.base_url = p.base_url.trim().trim_end_matches('/').to_string();
        if p.name.trim().is_empty() {
            p.name = infer_provider_name(&p.base_url);
        }
        p.model = p.model.trim().to_string();
        p.reasoning_effort = normalize_reasoning_effort(&p.reasoning_effort);
        if p.cached_models.len() > MAX_CACHED_MODELS {
            p.cached_models.truncate(MAX_CACHED_MODELS);
        }
    }
    if cfg.providers.len() > MAX_PROVIDER_PROFILES {
        cfg.providers.truncate(MAX_PROVIDER_PROFILES);
    }

    let active_idx = cfg
        .providers
        .iter()
        .position(|p| p.id == cfg.active_provider_id)
        .unwrap_or(0);
    if let Some(active) = cfg.providers.get(active_idx).cloned() {
        cfg.active_provider_id = active.id;
        cfg.base_url = active.base_url;
        cfg.api_key = active.api_key;
        if !active.model.is_empty() {
            cfg.model = active.model;
        }
        cfg.reasoning_effort = active.reasoning_effort;
    }
    cfg
}

fn provider_to_view(p: &ProviderProfile) -> ProviderProfileView {
    let masked = mask_api_key(&p.api_key);
    ProviderProfileView {
        id: p.id.clone(),
        name: p.name.clone(),
        base_url: p.base_url.clone(),
        model: p.model.clone(),
        cached_models: p.cached_models.clone(),
        reasoning_effort: p.reasoning_effort.clone(),
        unsupported_reasoning_models: p.unsupported_reasoning_models.clone(),
        has_api_key: !masked.is_empty(),
        api_key_masked: masked,
    }
}

fn byok_to_view(cfg: &ByokConfig) -> ByokConfigView {
    let norm = normalize_byok_config(cfg.clone());
    let masked = mask_api_key(&norm.api_key);
    ByokConfigView {
        base_url: norm.base_url,
        model: norm.model,
        assistant_name: norm.assistant_name,
        user_name: norm.user_name,
        sterile_mode: norm.sterile_mode,
        auto_memory_mode: norm.auto_memory_mode,
        temperature: norm.temperature,
        reasoning_effort: norm.reasoning_effort,
        active_provider_id: norm.active_provider_id,
        providers: norm.providers.iter().map(provider_to_view).collect(),
        has_api_key: !masked.is_empty(),
        api_key_masked: masked,
    }
}

fn load_byok_config(root: &Path) -> ByokConfig {
    let raw = read_text_opt(&root.join("RUNTIME/state/byok-config.json"));
    let parsed = serde_json::from_str::<ByokConfig>(&raw).unwrap_or_else(|_| ByokConfig {
        base_url: "https://api.deepseek.com/v1".to_string(),
        api_key: String::new(),
        model: "deepseek-chat".to_string(),
        assistant_name: "无相".to_string(),
        user_name: "你".to_string(),
        sterile_mode: true,
        auto_memory_mode: "off".to_string(),
        temperature: 0.7,
        reasoning_effort: "off".to_string(),
        active_provider_id: String::new(),
        providers: Vec::new(),
    });
    normalize_byok_config(parsed)
}

fn save_byok_to_disk(root: &Path, cfg: &ByokConfig) -> Result<(), String> {
    let txt = serde_json::to_string_pretty(cfg).map_err(|e| e.to_string())?;
    atomic_write(&root.join("RUNTIME/state/byok-config.json"), &txt)
}

fn validate_llm_base_url(base_url: &str) -> Result<String, String> {
    let clean_base = base_url.trim().trim_end_matches('/');
    let parsed = url::Url::parse(clean_base).map_err(|_| "无效的 Base URL".to_string())?;
    if parsed.cannot_be_a_base()
        || !parsed.username().is_empty()
        || parsed.password().is_some()
        || parsed.query().is_some()
        || parsed.fragment().is_some()
    {
        return Err("Base URL 不允许包含凭据、查询参数或片段".to_string());
    }
    let host = parsed.host_str().ok_or_else(|| "Base URL 缺少主机名".to_string())?;
    let is_loopback = matches!(host.to_ascii_lowercase().as_str(), "localhost" | "127.0.0.1" | "::1" | "[::1]");
    match parsed.scheme() {
        "https" => {}
        "http" if is_loopback => {}
        _ => return Err("安全限制：仅允许 HTTPS（本机回环地址除外）".to_string()),
    }
    Ok(clean_base.to_string())
}

fn validate_llm_endpoint(base_url: &str) -> Result<String, String> {
    let clean_base = validate_llm_base_url(base_url)?;
    let endpoint = format!("{clean_base}/chat/completions");
    let final_url = url::Url::parse(&endpoint).map_err(|_| "无效的补全接口 URL".to_string())?;
    Ok(final_url.to_string())
}

fn read_text_opt(path: &Path) -> String {
    fs::read_to_string(path).unwrap_or_default()
}

fn safe_state_rel(rel: &str) -> Result<&str, String> {
    let clean = rel.trim();
    if clean.is_empty()
        || clean.contains("..")
        || clean.contains('\0')
        || clean.contains(':')
        || clean.contains('\\')
        || clean.starts_with('/')
    {
        return Err("invalid relative path".to_string());
    }
    let allow = [
        "IDENTITY/CORE.md",
        "IDENTITY/.arupa-origin.json",
        "RUNTIME/state/latent-state.json",
        "RUNTIME/state/latent-self-utterances.json",
        "RUNTIME/state/latent-v4-disposition.json",
        "RUNTIME/state/persona-roll-lock.json",
        "RUNTIME/state/chat-history.json",
    ];
    if allow.contains(&clean) {
        return Ok(clean);
    }
    if (clean.starts_with("WIKI/") || clean.starts_with("VAULT/")) && clean.ends_with(".md") {
        return Ok(clean);
    }
    Err(format!("disallowed workspace file: {clean}"))
}

fn sha256_hex(raw: &str) -> String {
    let mut h = Sha256::new();
    h.update(raw.as_bytes());
    let res = h.finalize();
    res.iter().map(|b| format!("{b:02x}")).collect()
}

fn constant_time_eq_hex(a: &str, b: &str) -> bool {
    let ab = a.as_bytes();
    let bb = b.as_bytes();
    if ab.len() != bb.len() {
        return false;
    }
    let mut diff: u8 = 0;
    for (&x, &y) in ab.iter().zip(bb.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}

fn b64_encode(bytes: &[u8]) -> String {
    const TBL: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let b0 = chunk[0] as u32;
        let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
        let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
        let n = (b0 << 16) | (b1 << 8) | b2;
        out.push(TBL[((n >> 18) & 63) as usize] as char);
        out.push(TBL[((n >> 12) & 63) as usize] as char);
        out.push(if chunk.len() > 1 { TBL[((n >> 6) & 63) as usize] as char } else { '=' });
        out.push(if chunk.len() > 2 { TBL[(n & 63) as usize] as char } else { '=' });
    }
    out
}

fn b64_decode(s: &str) -> Option<Vec<u8>> {
    let clean: String = s.chars().filter(|c| !c.is_whitespace()).collect();
    if clean.len() % 4 != 0 {
        return None;
    }
    let val = |c: u8| -> Option<u32> {
        match c {
            b'A'..=b'Z' => Some((c - b'A') as u32),
            b'a'..=b'z' => Some((c - b'a' + 26) as u32),
            b'0'..=b'9' => Some((c - b'0' + 52) as u32),
            b'+' => Some(62),
            b'/' => Some(63),
            _ => None,
        }
    };
    let bytes = clean.as_bytes();
    let mut out = Vec::with_capacity((bytes.len() / 4) * 3);
    for chunk in bytes.chunks(4) {
        let a = val(chunk[0])?;
        let b = val(chunk[1])?;
        let c = if chunk[2] == b'=' { None } else { Some(val(chunk[2])?) };
        let d = if chunk[3] == b'=' { None } else { Some(val(chunk[3])?) };
        let n = (a << 18) | (b << 12) | (c.unwrap_or(0) << 6) | d.unwrap_or(0);
        out.push(((n >> 16) & 0xff) as u8);
        if c.is_some() {
            out.push(((n >> 8) & 0xff) as u8);
        }
        if d.is_some() {
            out.push((n & 0xff) as u8);
        }
    }
    Some(out)
}

#[tauri::command]
fn read_bootstrap_state(app: AppHandle, state: tauri::State<'_, DbState>) -> Result<serde_json::Value, String> {
    let root = ensure_root(&app, &state)?;
    open_or_init_db(&root, &state)?;
    let core_md = read_text_opt(&root.join("IDENTITY/CORE.md"));
    let roll_lock = read_text_opt(&root.join("RUNTIME/state/persona-roll-lock.json"));
    let disp_v4 = read_text_opt(&root.join("RUNTIME/state/latent-v4-disposition.json"));
    let utterances = read_text_opt(&root.join("RUNTIME/state/latent-self-utterances.json"));
    let latent_state = read_text_opt(&root.join("RUNTIME/state/latent-state.json"));
    let chat_history = read_text_opt(&root.join("RUNTIME/state/chat-history.json"));
    let byok = load_byok_config(&root);
    let byok_view = byok_to_view(&byok);

    Ok(serde_json::json!({
        "dataRoot": root.to_string_lossy(),
        "coreMd": core_md,
        "rollLock": serde_json::from_str::<serde_json::Value>(&roll_lock).unwrap_or(serde_json::Value::Null),
        "dispositionV4": serde_json::from_str::<serde_json::Value>(&disp_v4).unwrap_or(serde_json::Value::Null),
        "selfUtterances": serde_json::from_str::<serde_json::Value>(&utterances).unwrap_or(serde_json::Value::Null),
        "latentState": serde_json::from_str::<serde_json::Value>(&latent_state).unwrap_or(serde_json::Value::Null),
        "chatHistory": serde_json::from_str::<serde_json::Value>(&chat_history).unwrap_or(serde_json::json!([])),
        "byok": byok_view,
    }))
}

#[tauri::command]
fn write_workspace_file(
    app: AppHandle,
    state: tauri::State<'_, DbState>,
    rel_path: String,
    content: String,
) -> Result<bool, String> {
    let root = ensure_root(&app, &state)?;
    let safe_rel = safe_state_rel(&rel_path)?;
    if content.len() > 2 * 1024 * 1024 {
        return Err("payload exceeds 2MB limit".to_string());
    }
    atomic_write(&root.join(safe_rel), &content)?;
    Ok(true)
}

#[tauri::command]
fn save_byok_config(
    app: AppHandle,
    state: tauri::State<'_, DbState>,
    config: ByokConfigUpdate,
) -> Result<ByokConfigView, String> {
    let root = ensure_root(&app, &state)?;
    let _cfg_guard = state.config_lock.lock().map_err(|e| e.to_string())?;
    let mut existing = load_byok_config(&root);
    let prev_active_id = existing.active_provider_id.clone();
    let clean_base = validate_llm_base_url(&config.base_url)?;
    let target_id = config
        .profile_id
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty() && *s != "__new__")
        .map(sanitize_profile_id)
        .unwrap_or_else(|| {
            existing
                .providers
                .iter()
                .find(|p| url_origin(&p.base_url) == url_origin(&clean_base))
                .map(|p| p.id.clone())
                .unwrap_or_else(|| sanitize_profile_id(&infer_provider_name(&clean_base)))
        });

    let prev_idx = existing.providers.iter().position(|p| p.id == target_id);
    let prev_profile = prev_idx.and_then(|i| existing.providers.get(i)).cloned();
    let prev_key = prev_profile.as_ref().map(|p| p.api_key.as_str()).unwrap_or("");
    let same_origin = prev_profile
        .as_ref()
        .map(|p| url_origin(&p.base_url) == url_origin(&clean_base))
        .unwrap_or(false);

    let next_key = if config.clear_api_key.unwrap_or(false) {
        String::new()
    } else if let Some(ref incoming) = config.api_key {
        let t = incoming.trim();
        if t.is_empty() {
            if same_origin { prev_key.to_string() } else { String::new() }
        } else {
            t.to_string()
        }
    } else if same_origin {
        prev_key.to_string()
    } else {
        String::new()
    };

    let clean_model = config.model.trim().to_string();
    let eff_effort = config
        .reasoning_effort
        .as_deref()
        .map(normalize_reasoning_effort)
        .unwrap_or_else(|| {
            prev_profile
                .as_ref()
                .map(|p| p.reasoning_effort.clone())
                .unwrap_or_else(|| existing.reasoning_effort.clone())
        });
    let pname = config
        .provider_name
        .as_deref()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            prev_profile
                .as_ref()
                .filter(|_| same_origin)
                .map(|p| p.name.clone())
                .unwrap_or_else(|| infer_provider_name(&clean_base))
        });

    let new_profile = ProviderProfile {
        id: target_id.clone(),
        name: pname,
        base_url: clean_base.clone(),
        api_key: next_key.clone(),
        model: clean_model.clone(),
        cached_models: prev_profile
            .as_ref()
            .filter(|_| same_origin)
            .map(|p| p.cached_models.clone())
            .unwrap_or_default(),
        reasoning_effort: eff_effort.clone(),
        unsupported_reasoning_models: {
            let mut list = prev_profile
                .as_ref()
                .filter(|_| same_origin)
                .map(|p| p.unsupported_reasoning_models.clone())
                .unwrap_or_default();
            if eff_effort != "off" && !clean_model.is_empty() {
                list.retain(|m| m != &clean_model);
            }
            list
        },
    };

    if let Some(i) = prev_idx {
        existing.providers[i] = new_profile;
    } else {
        if existing.providers.len() >= MAX_PROVIDER_PROFILES {
            return Err(format!("最多保存 {MAX_PROVIDER_PROFILES} 个供应商配置，请先删除闲置配置"));
        }
        existing.providers.push(new_profile);
    }

    if config.preserve_active.unwrap_or(false) && existing.providers.iter().any(|p| p.id == prev_active_id) {
        existing.active_provider_id = prev_active_id;
    } else {
        existing.active_provider_id = target_id;
    }
    if !config.assistant_name.trim().is_empty() {
        existing.assistant_name = config.assistant_name.trim().to_string();
    }
    if !config.user_name.trim().is_empty() {
        existing.user_name = config.user_name.trim().to_string();
    }
    if let Some(ref mode_raw) = config.auto_memory_mode {
        let m = mode_raw.trim().to_ascii_lowercase();
        existing.auto_memory_mode = match m.as_str() {
            "smart" | "local" | "off" => m,
            _ => {
                if config.sterile_mode {
                    "off".to_string()
                } else {
                    "smart".to_string()
                }
            }
        };
        existing.sterile_mode = existing.auto_memory_mode == "off";
    } else {
        existing.sterile_mode = config.sterile_mode;
        existing.auto_memory_mode = if config.sterile_mode {
            "off".to_string()
        } else {
            "smart".to_string()
        };
    }
    existing.temperature = config.temperature.clamp(0.0, 2.0);

    let saved = normalize_byok_config(existing);
    save_byok_to_disk(&root, &saved)?;
    Ok(byok_to_view(&saved))
}

#[tauri::command]
fn upsert_provider_profile(
    app: AppHandle,
    state: tauri::State<'_, DbState>,
    profile_id: Option<String>,
    name: String,
    base_url: String,
    api_key: Option<String>,
    clear_api_key: Option<bool>,
    model: String,
    reasoning_effort: Option<String>,
) -> Result<ByokConfigView, String> {
    let root = ensure_root(&app, &state)?;
    let stored = {
        let _cfg_guard = state.config_lock.lock().map_err(|e| e.to_string())?;
        load_byok_config(&root)
    };
    save_byok_config(
        app,
        state,
        ByokConfigUpdate {
            base_url,
            api_key,
            clear_api_key,
            model,
            assistant_name: stored.assistant_name,
            user_name: stored.user_name,
            sterile_mode: stored.sterile_mode,
            auto_memory_mode: Some(stored.auto_memory_mode),
            temperature: stored.temperature,
            reasoning_effort,
            profile_id,
            provider_name: Some(name),
            preserve_active: None,
        },
    )
}

#[tauri::command]
fn select_provider_profile(
    app: AppHandle,
    state: tauri::State<'_, DbState>,
    profile_id: String,
    model: Option<String>,
    reasoning_effort: Option<String>,
) -> Result<ByokConfigView, String> {
    let root = ensure_root(&app, &state)?;
    let _cfg_guard = state.config_lock.lock().map_err(|e| e.to_string())?;
    let mut cfg = load_byok_config(&root);
    let target = profile_id.trim();
    let idx = cfg
        .providers
        .iter()
        .position(|p| p.id == target)
        .ok_or_else(|| "未找到指定的供应商配置".to_string())?;
    if let Some(m) = model {
        let cm = m.trim().to_string();
        if !cm.is_empty() {
            cfg.providers[idx].model = cm;
        }
    }
    if let Some(eff) = reasoning_effort {
        let norm_eff = normalize_reasoning_effort(&eff);
        cfg.providers[idx].reasoning_effort = norm_eff.clone();
        if norm_eff != "off" {
            let active_model = cfg.providers[idx].model.clone();
            cfg.providers[idx]
                .unsupported_reasoning_models
                .retain(|m| m != &active_model);
        }
    }
    cfg.active_provider_id = cfg.providers[idx].id.clone();
    let saved = normalize_byok_config(cfg);
    save_byok_to_disk(&root, &saved)?;
    Ok(byok_to_view(&saved))
}

#[tauri::command]
fn delete_provider_profile(
    app: AppHandle,
    state: tauri::State<'_, DbState>,
    profile_id: String,
) -> Result<ByokConfigView, String> {
    let root = ensure_root(&app, &state)?;
    let _cfg_guard = state.config_lock.lock().map_err(|e| e.to_string())?;
    let mut cfg = load_byok_config(&root);
    if cfg.providers.len() <= 1 {
        return Err("至少需保留 1 个默认供应商配置".to_string());
    }
    let target = profile_id.trim();
    let before = cfg.providers.len();
    cfg.providers.retain(|p| p.id != target);
    if cfg.providers.len() == before {
        return Err("未找到要删除的供应商配置".to_string());
    }
    if cfg.active_provider_id == target {
        cfg.active_provider_id = cfg.providers[0].id.clone();
    }
    let saved = normalize_byok_config(cfg);
    save_byok_to_disk(&root, &saved)?;
    Ok(byok_to_view(&saved))
}

fn parse_models_list_json(val: &serde_json::Value) -> Vec<String> {
    let mut seen: HashSet<String> = HashSet::new();
    let mut raw_ids: Vec<String> = Vec::new();
    let mut push_id = |raw: &str| {
        let clean = raw.trim().strip_prefix("models/").unwrap_or(raw.trim()).to_string();
        if !clean.is_empty() && seen.insert(clean.clone()) {
            raw_ids.push(clean);
        }
    };
    if let Some(arr) = val.get("data").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
                push_id(id);
            } else if let Some(name) = item.get("name").and_then(|v| v.as_str()) {
                push_id(name);
            }
        }
    }
    if let Some(arr) = val.get("models").and_then(|v| v.as_array()) {
        for item in arr {
            if let Some(id) = item.get("id").and_then(|v| v.as_str()) {
                push_id(id);
            } else if let Some(name) = item.get("name").and_then(|v| v.as_str()) {
                push_id(name);
            }
        }
    }
    let non_chat_rank = |id: &str| -> u8 {
        let l = id.to_ascii_lowercase();
        if l.contains("embedding")
            || l.contains("whisper")
            || l.contains("tts")
            || l.contains("dall-e")
            || l.contains("imagen")
            || l.contains("moderation")
        {
            1
        } else {
            0
        }
    };
    raw_ids.sort_by(|a, b| non_chat_rank(a).cmp(&non_chat_rank(b)).then_with(|| a.cmp(b)));
    raw_ids.truncate(MAX_CACHED_MODELS);
    raw_ids
}

fn resolve_fetch_key(
    stored: &ByokConfig,
    clean_base: &str,
    explicit_key: Option<&str>,
    profile_id: Option<&str>,
) -> Result<String, String> {
    if let Some(k) = explicit_key {
        let t = k.trim();
        if !t.is_empty() {
            return Ok(t.to_string());
        }
    }
    let target_profile = profile_id
        .and_then(|pid| stored.providers.iter().find(|p| p.id == pid.trim()))
        .or_else(|| stored.providers.iter().find(|p| p.id == stored.active_provider_id));
    if let Some(prof) = target_profile {
        if !prof.api_key.trim().is_empty() {
            if url_origin(&prof.base_url) == url_origin(clean_base) {
                return Ok(prof.api_key.trim().to_string());
            }
            return Err("当前地址与已保存供应商域名不同，请填写新域名对应的 API Key 后再拉取列表".to_string());
        }
    }
    if url_origin(&stored.base_url) == url_origin(clean_base) && !stored.api_key.trim().is_empty() {
        return Ok(stored.api_key.trim().to_string());
    }
    Err("请先填写当前供应商的 API Key 再拉取模型列表".to_string())
}

async fn read_bounded_error_text_cancellable(
    resp: reqwest::Response,
    max_bytes: usize,
    cancel_sig: Option<&StreamCancel>,
) -> Option<String> {
    let mut raw: Vec<u8> = Vec::new();
    let mut stream = resp.bytes_stream();
    loop {
        let next_chunk = if let Some(sig) = cancel_sig {
            if sig.is_cancelled() {
                return None;
            }
            let chunk_fut = Box::pin(stream.next());
            let cancel_fut = Box::pin(sig.wait_cancelled());
            match select(chunk_fut, cancel_fut).await {
                Either::Left((opt, _)) => opt,
                Either::Right((_, _)) => return None,
            }
        } else {
            stream.next().await
        };
        let Some(chunk_res) = next_chunk else { break };
        let Ok(bytes) = chunk_res else { break };
        let remain = max_bytes.saturating_sub(raw.len());
        if remain == 0 {
            break;
        }
        let take = bytes.len().min(remain);
        raw.extend_from_slice(&bytes[..take]);
        if raw.len() >= max_bytes {
            break;
        }
    }
    Some(String::from_utf8_lossy(&raw).into_owned())
}

async fn read_bounded_error_text(resp: reqwest::Response, max_bytes: usize) -> String {
    read_bounded_error_text_cancellable(resp, max_bytes, None)
        .await
        .unwrap_or_default()
}

#[tauri::command]
async fn fetch_llm_models(
    app: AppHandle,
    state: tauri::State<'_, DbState>,
    base_url: Option<String>,
    api_key: Option<String>,
    profile_id: Option<String>,
) -> Result<serde_json::Value, String> {
    let root = ensure_root(&app, &state)?;
    let (eff_base, eff_key) = {
        let _cfg_guard = state.config_lock.lock().map_err(|e| e.to_string())?;
        let stored = load_byok_config(&root);
        let fallback_base = profile_id
            .as_deref()
            .and_then(|pid| stored.providers.iter().find(|p| p.id == pid.trim()))
            .map(|p| p.base_url.clone())
            .unwrap_or_else(|| stored.base_url.clone());
        let eff_base = validate_llm_base_url(
            base_url
                .as_deref()
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or(&fallback_base),
        )?;
        let eff_key = resolve_fetch_key(&stored, &eff_base, api_key.as_deref(), profile_id.as_deref())?;
        (eff_base, eff_key)
    };
    let models_url = url::Url::parse(&format!("{eff_base}/models"))
        .map_err(|_| "无效的 /models 接口地址".to_string())?
        .to_string();

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(20))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    let resp = client
        .get(&models_url)
        .header("Authorization", format!("Bearer {eff_key}"))
        .send()
        .await
        .map_err(|e| format!("拉取模型列表失败: {e}"))?;
    if !resp.status().is_success() {
        let status = resp.status();
        let err_txt = read_bounded_error_text(resp, 8192).await;
        let preview: String = err_txt.chars().take(180).collect();
        return Err(format!("模型列表接口返回 {status}: {preview}"));
    }

    let mut raw_body: Vec<u8> = Vec::new();
    let mut byte_stream = resp.bytes_stream();
    while let Some(chunk) = byte_stream.next().await {
        let bytes = chunk.map_err(|e| e.to_string())?;
        if raw_body.len() + bytes.len() > MAX_LLM_JSON_BYTES {
            return Err("模型列表响应超出 2MB 安全上限".to_string());
        }
        raw_body.extend_from_slice(&bytes);
    }
    let val: serde_json::Value = serde_json::from_slice(&raw_body).map_err(|e| format!("解析模型列表失败: {e}"))?;
    let models = parse_models_list_json(&val);
    if models.is_empty() {
        return Err("接口未返回可用模型 ID，请手动输入 Model".to_string());
    }

    let fresh_view = {
        let _cfg_guard = state.config_lock.lock().map_err(|e| e.to_string())?;
        let mut fresh = load_byok_config(&root);
        let target_pid = profile_id
            .as_deref()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty() && *s != "__new__")
            .unwrap_or(fresh.active_provider_id.as_str())
            .to_string();
        if let Some(p) = fresh.providers.iter_mut().find(|p| p.id == target_pid) {
            if url_origin(&p.base_url) == url_origin(&eff_base) {
                p.cached_models = models.clone();
                let _ = save_byok_to_disk(&root, &fresh);
            }
        }
        byok_to_view(&fresh)
    };

    Ok(serde_json::json!({
        "ok": true,
        "models": models,
        "byok": fresh_view,
    }))
}

#[tauri::command]
fn cancel_llm_stream(state: tauri::State<'_, DbState>, request_id: String) -> Result<bool, String> {
    let map = state.active_streams.lock().map_err(|e| e.to_string())?;
    if let Some(sig) = map.get(request_id.trim()) {
        sig.cancel();
        return Ok(true);
    }
    Ok(false)
}

#[tauri::command]
fn reset_factory_persona_native(
    app: AppHandle,
    state: tauri::State<'_, DbState>,
    confirm_token: Option<String>,
) -> Result<serde_json::Value, String> {
    let root = ensure_root(&app, &state)?;
    let _ch_guard = state.challenge_lock.lock().map_err(|e| e.to_string())?;
    let challenge_path = root.join("RUNTIME/state/factory-reset-challenge.json");
    let ts = now_ms();
    let tok = confirm_token.unwrap_or_default().trim().to_string();
    if tok.is_empty() {
        let mut bytes = [0u8; 16];
        rand::thread_rng().fill_bytes(&mut bytes);
        let raw_tok: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
        let digest = sha256_hex(&raw_tok);
        let expires_at = ts + FACTORY_RESET_TTL_MS;
        let ch = serde_json::json!({ "tokenSha256": digest, "issuedAt": ts, "expiresAt": expires_at });
        atomic_write(&challenge_path, &ch.to_string())?;
        return Ok(serde_json::json!({
            "ok": false,
            "code": "CONFIRMATION_REQUIRED",
            "confirmToken": raw_tok,
            "expiresAt": expires_at,
            "warning": "将备份并清空当前人设与潜态养成轨迹，解锁先天底色 ROLL；SQLite 事实记忆库 memory.db 完整保留。"
        }));
    }

    let raw_ch = fs::read_to_string(&challenge_path).map_err(|_| "未找到有效的二次确认挑战".to_string());
    let _ = fs::remove_file(&challenge_path);
    let parsed: serde_json::Value = raw_ch
        .and_then(|s| serde_json::from_str(&s).map_err(|e| e.to_string()))
        .unwrap_or(serde_json::Value::Null);
    let expected_hash = parsed["tokenSha256"].as_str().unwrap_or("");
    let exp = parsed["expiresAt"].as_u64().unwrap_or(0);
    if expected_hash.is_empty() || ts > exp {
        return Ok(serde_json::json!({
            "ok": false,
            "code": if expected_hash.is_empty() { "CONFIRMATION_INVALID" } else { "CONFIRMATION_EXPIRED" },
            "error": "确认令牌无效或已超时（120秒），请重新发起。"
        }));
    }
    let got_hash = sha256_hex(&tok);
    if !constant_time_eq_hex(&got_hash, expected_hash) {
        return Ok(serde_json::json!({
            "ok": false,
            "code": "CONFIRMATION_INVALID",
            "error": "确认令牌不匹配。"
        }));
    }

    let snap_dir = root.join("IDENTITY/SNAPSHOTS").join(format!("factory-reset-{ts}"));
    let targets = [
        "IDENTITY/CORE.md",
        "IDENTITY/.arupa-origin.json",
        "RUNTIME/state/latent-state.json",
        "RUNTIME/state/latent-self-utterances.json",
        "RUNTIME/state/latent-v4-disposition.json",
        "RUNTIME/state/persona-roll-lock.json",
        "RUNTIME/state/chat-history.json",
    ];
    let mut cleared = 0usize;
    for rel in targets {
        let src = root.join(rel);
        if src.is_file() {
            let dst = snap_dir.join(rel);
            if let Some(p) = dst.parent() {
                fs::create_dir_all(p).map_err(|e| format!("创建备份目录失败: {e}"))?;
            }
            fs::copy(&src, &dst).map_err(|e| format!("备份 {rel} 失败: {e}"))?;
            fs::remove_file(&src).map_err(|e| format!("清理 {rel} 失败: {e}"))?;
            cleared += 1;
        }
    }
    // Note: SQLite RUNTIME/memory/memory.db and byok-config.json are strictly preserved!
    Ok(serde_json::json!({
        "ok": true,
        "reset": true,
        "clearedCount": cleared,
        "backupDir": snap_dir.to_string_lossy(),
    }))
}

#[tauri::command]
fn sqlite_upsert_fact(
    app: AppHandle,
    state: tauri::State<'_, DbState>,
    subject: String,
    predicate: String,
    object: String,
    fact_type: String,
    quote: String,
    source_ref: String,
    importance: f64,
    pinned: bool,
    sem_vec_b64: Option<String>,
) -> Result<i64, String> {
    let root = ensure_root(&app, &state)?;
    open_or_init_db(&root, &state)?;
    let conn_guard = state.conn.lock().map_err(|e| e.to_string())?;
    let conn = conn_guard.as_ref().ok_or("db not opened")?;
    let subj = subject.trim();
    let pred = predicate.trim();
    let obj = object.trim();
    let qt = quote.trim();
    let src = source_ref.trim();
    if subj.is_empty() || pred.is_empty() || obj.is_empty() || qt.is_empty() || src.is_empty() {
        return Err("missing provenance or triple field".to_string());
    }
    let ts = now_iso();
    let tx = conn.unchecked_transaction().map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO memory_gist (subject, predicate, object, type, importance, stability, pinned, status, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'active', ?8)",
        params![
            subj,
            pred,
            obj,
            fact_type,
            importance.clamp(0.1, 1.0),
            if pinned { 365.0 } else { 30.0 },
            if pinned { 1 } else { 0 },
            ts
        ],
    )
    .map_err(|e| e.to_string())?;
    let row_id = tx.last_insert_rowid();
    tx.execute(
        "INSERT INTO memory_detail (id, quote, source_ref, confidence, valid_from) VALUES (?1, ?2, ?3, ?4, ?5)",
        params![row_id, qt, src, 0.9, ts],
    )
    .map_err(|e| e.to_string())?;
    if let Some(b64) = sem_vec_b64 {
        let blob = b64_decode(&b64).ok_or_else(|| "invalid sem_vec_b64".to_string())?;
        if blob.len() != 768 {
            return Err(format!("sem_vec must be 768 bytes, got {}", blob.len()));
        }
        tx.execute(
            "INSERT OR REPLACE INTO memory_semantic (id, sem_vec) VALUES (?1, ?2)",
            params![row_id, blob],
        )
        .map_err(|e| e.to_string())?;
    }
    tx.commit().map_err(|e| e.to_string())?;
    Ok(row_id)
}

#[tauri::command]
fn sqlite_set_semantic_vec(
    app: AppHandle,
    state: tauri::State<'_, DbState>,
    id: i64,
    sem_vec_b64: String,
) -> Result<bool, String> {
    let blob = b64_decode(&sem_vec_b64).ok_or("invalid base64")?;
    if blob.len() != 768 {
        return Err(format!("sem_vec must be exactly 768 bytes, got {}", blob.len()));
    }
    let root = ensure_root(&app, &state)?;
    open_or_init_db(&root, &state)?;
    let conn_guard = state.conn.lock().map_err(|e| e.to_string())?;
    let conn = conn_guard.as_ref().ok_or("db not opened")?;
    conn.execute(
        "INSERT OR REPLACE INTO memory_semantic (id, sem_vec) VALUES (?1, ?2)",
        params![id, blob],
    )
    .map_err(|e| e.to_string())?;
    Ok(true)
}

#[tauri::command]
fn sqlite_list_facts(
    app: AppHandle,
    state: tauri::State<'_, DbState>,
    include_archived: Option<bool>,
) -> Result<Vec<FactRow>, String> {
    let root = ensure_root(&app, &state)?;
    open_or_init_db(&root, &state)?;
    let conn_guard = state.conn.lock().map_err(|e| e.to_string())?;
    let conn = conn_guard.as_ref().ok_or("db not opened")?;
    let sql = if include_archived.unwrap_or(false) {
        "SELECT g.id, g.subject, g.predicate, g.object, g.type, g.importance, g.stability, g.recall_count, g.pinned, g.status, d.quote, d.source_ref, g.created_at, s.sem_vec
         FROM memory_gist g
         JOIN memory_detail d ON d.id = g.id
         LEFT JOIN memory_semantic s ON s.id = g.id
         WHERE g.valid_to IS NULL
         ORDER BY g.pinned DESC, g.importance DESC, g.id DESC LIMIT 200"
    } else {
        "SELECT g.id, g.subject, g.predicate, g.object, g.type, g.importance, g.stability, g.recall_count, g.pinned, g.status, d.quote, d.source_ref, g.created_at, s.sem_vec
         FROM memory_gist g
         JOIN memory_detail d ON d.id = g.id
         LEFT JOIN memory_semantic s ON s.id = g.id
         WHERE g.valid_to IS NULL AND g.status != 'archived'
         ORDER BY g.pinned DESC, g.importance DESC, g.id DESC LIMIT 200"
    };
    let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |row| {
            let blob_opt: Option<Vec<u8>> = row.get(13)?;
            Ok(FactRow {
                id: row.get(0)?,
                subject: row.get(1)?,
                predicate: row.get(2)?,
                object: row.get(3)?,
                fact_type: row.get(4)?,
                importance: row.get(5)?,
                stability: row.get(6)?,
                recall_count: row.get(7)?,
                pinned: row.get(8)?,
                status: row.get(9)?,
                quote: row.get(10)?,
                source_ref: row.get(11)?,
                created_at: row.get(12)?,
                sem_vec_b64: blob_opt.map(|b| b64_encode(&b)),
            })
        })
        .map_err(|e| e.to_string())?;
    let mut out = Vec::new();
    for r in rows {
        if let Ok(item) = r {
            out.push(item);
        }
    }
    Ok(out)
}

#[tauri::command]
fn sqlite_reinforce_facts(
    app: AppHandle,
    state: tauri::State<'_, DbState>,
    ids: Vec<i64>,
) -> Result<usize, String> {
    let root = ensure_root(&app, &state)?;
    open_or_init_db(&root, &state)?;
    let conn_guard = state.conn.lock().map_err(|e| e.to_string())?;
    let conn = conn_guard.as_ref().ok_or("db not opened")?;
    let ts = now_iso();
    let mut updated = 0usize;
    let unique: HashSet<i64> = ids.into_iter().take(24).collect();
    for id in unique {
        if let Ok(n) = conn.execute(
            "UPDATE memory_gist SET recall_count = recall_count + 1, last_recalled = ?1 WHERE id = ?2",
            params![ts, id],
        ) {
            updated += n;
        }
    }
    Ok(updated)
}

#[tauri::command]
fn sqlite_toggle_pin_or_archive(
    app: AppHandle,
    state: tauri::State<'_, DbState>,
    id: i64,
    mode: String,
) -> Result<bool, String> {
    let root = ensure_root(&app, &state)?;
    open_or_init_db(&root, &state)?;
    let conn_guard = state.conn.lock().map_err(|e| e.to_string())?;
    let conn = conn_guard.as_ref().ok_or("db not opened")?;
    match mode.as_str() {
        "pin" => {
            conn.execute("UPDATE memory_gist SET pinned = 1 WHERE id = ?1", params![id])
                .map_err(|e| e.to_string())?;
        }
        "unpin" => {
            conn.execute("UPDATE memory_gist SET pinned = 0 WHERE id = ?1", params![id])
                .map_err(|e| e.to_string())?;
        }
        "archive" => {
            conn.execute("UPDATE memory_gist SET status = 'archived', pinned = 0 WHERE id = ?1", params![id])
                .map_err(|e| e.to_string())?;
        }
        _ => return Err("unsupported mode".to_string()),
    }
    Ok(true)
}

fn coalesce_mid_system_messages(messages: &[serde_json::Value]) -> Option<Vec<serde_json::Value>> {
    let has_mid_system = messages
        .iter()
        .enumerate()
        .any(|(i, m)| i > 0 && m.get("role").and_then(|v| v.as_str()) == Some("system"));
    if !has_mid_system {
        return None;
    }

    let mut sys_parts: Vec<String> = Vec::new();
    let mut non_sys: Vec<serde_json::Value> = Vec::new();

    for m in messages {
        let role = m.get("role").and_then(|v| v.as_str()).unwrap_or("");
        if role == "system" {
            if let Some(txt) = m.get("content").and_then(|v| v.as_str()) {
                let clean = txt.trim();
                if !clean.is_empty() {
                    sys_parts.push(clean.to_string());
                }
            }
            continue;
        }
        let next_txt = m.get("content").and_then(|v| v.as_str());
        let same_prev_role = non_sys
            .last()
            .and_then(|prev| prev.get("role").and_then(|v| v.as_str()))
            == Some(role);
        if same_prev_role {
            if let (Some(prev_mut), Some(nt)) = (non_sys.last_mut(), next_txt) {
                if let Some(prev_txt) = prev_mut.get("content").and_then(|v| v.as_str()) {
                    let merged = format!("{prev_txt}\n{nt}");
                    prev_mut["content"] = serde_json::Value::String(merged);
                    continue;
                }
            }
        }
        non_sys.push(m.clone());
    }

    let mut out: Vec<serde_json::Value> = Vec::with_capacity(non_sys.len() + 1);
    if !sys_parts.is_empty() {
        out.push(serde_json::json!({
            "role": "system",
            "content": sys_parts.join("\n\n---\n\n"),
        }));
    }
    out.extend(non_sys);
    Some(out)
}

struct StreamCleanupGuard<'a> {
    streams: &'a Mutex<HashMap<String, Arc<StreamCancel>>>,
    request_id: String,
    cancel_sig: Arc<StreamCancel>,
}

impl<'a> Drop for StreamCleanupGuard<'a> {
    fn drop(&mut self) {
        if let Ok(mut map) = self.streams.lock() {
            if let Some(cur) = map.get(&self.request_id) {
                if Arc::ptr_eq(cur, &self.cancel_sig) {
                    map.remove(&self.request_id);
                }
            }
        }
    }
}

#[derive(Debug, PartialEq)]
enum Retry400Action {
    StripStreamOptions,
    StripThinkingObj,
    StripReasoning,
    CoalesceMessages(Vec<serde_json::Value>),
}

fn is_reasoning_rejection_error(err_lower: &str) -> bool {
    if err_lower.contains("reasoning_effort") {
        return true;
    }
    err_lower.contains("reasoning")
        && (err_lower.contains("unsupported")
            || err_lower.contains("unknown")
            || err_lower.contains("invalid")
            || err_lower.contains("unrecognized")
            || err_lower.contains("extra_forbidden")
            || err_lower.contains("unexpected"))
}

fn classify_400_retry(
    err_lower: &str,
    used_thinking_obj: bool,
    used_reasoning: bool,
    used_usage_opt: bool,
    cur_messages: &[serde_json::Value],
) -> Option<Retry400Action> {
    if used_usage_opt && err_lower.contains("stream_options") {
        return Some(Retry400Action::StripStreamOptions);
    }
    if used_thinking_obj && err_lower.contains("thinking") {
        return Some(Retry400Action::StripThinkingObj);
    }
    if used_reasoning && is_reasoning_rejection_error(err_lower) {
        return Some(Retry400Action::StripReasoning);
    }
    if let Some(coalesced) = coalesce_mid_system_messages(cur_messages) {
        return Some(Retry400Action::CoalesceMessages(coalesced));
    }
    if used_thinking_obj
        && (err_lower.contains("extra_forbidden")
            || err_lower.contains("additional properties")
            || err_lower.contains("unknown")
            || err_lower.contains("unrecognized"))
    {
        return Some(Retry400Action::StripThinkingObj);
    }
    if used_reasoning
        && (err_lower.contains("extra_forbidden") || err_lower.contains("additional properties"))
    {
        return Some(Retry400Action::StripReasoning);
    }
    None
}

fn model_has_native_builtin_reasoning(model_id: &str) -> bool {
    let l = model_id.trim().to_ascii_lowercase();
    l.contains("deepseek-reasoner") || l.ends_with("-r1") || l.contains("/deepseek-r1")
}

fn is_deepseek_family(base_url: &str, model_id: &str) -> bool {
    let b = base_url.trim().to_ascii_lowercase();
    let m = model_id.trim().to_ascii_lowercase();
    b.contains("deepseek.com") || m.starts_with("deepseek-") || m.contains("/deepseek-")
}

fn is_hybrid_flash_default_thinking_model(model_id: &str) -> bool {
    let m = model_id.trim().to_ascii_lowercase();
    (m.contains("gemini-2.5-flash") || (m.contains("gemini-3") && m.contains("flash")))
        && !m.contains("thinking")
}

fn build_thinking_wire_fields(
    base_url: &str,
    model_id: &str,
    eff_effort: &str,
    known_unsupported: bool,
) -> (Option<serde_json::Value>, Option<String>) {
    if model_has_native_builtin_reasoning(model_id) {
        return (None, None);
    }
    if is_deepseek_family(base_url, model_id) {
        if eff_effort == "off" {
            // Explicitly disable DeepSeek V4/V3.2 default-on high thinking
            return (Some(serde_json::json!({ "type": "disabled" })), None);
        }
        if known_unsupported {
            return (None, None);
        }
        // DeepSeek V4 advertises low / high / max (map medium -> low to avoid unexpected thunderous max thinking)
        let ds_eff = match eff_effort {
            "low" | "medium" => "low",
            _ => "high",
        };
        return (
            Some(serde_json::json!({ "type": "enabled" })),
            Some(ds_eff.to_string()),
        );
    }
    if eff_effort == "off" {
        if !known_unsupported && is_hybrid_flash_default_thinking_model(model_id) {
            return (None, Some("none".to_string()));
        }
        return (None, None);
    }
    if known_unsupported {
        return (None, None);
    }
    (None, Some(eff_effort.to_string()))
}

fn extract_usage_summary(val: &serde_json::Value) -> Option<serde_json::Value> {
    let u = val.get("usage")?;
    if u.is_null() || !u.is_object() {
        return None;
    }
    let prompt_tokens = u.get("prompt_tokens").and_then(|v| v.as_u64()).unwrap_or(0);
    let completion_tokens = u.get("completion_tokens").and_then(|v| v.as_u64()).unwrap_or(0);
    let total_tokens = u
        .get("total_tokens")
        .and_then(|v| v.as_u64())
        .unwrap_or_else(|| prompt_tokens.saturating_add(completion_tokens));
    let cached_tokens = u
        .get("prompt_cache_hit_tokens")
        .and_then(|v| v.as_u64())
        .or_else(|| {
            u.get("prompt_tokens_details")
                .and_then(|d| d.get("cached_tokens"))
                .and_then(|v| v.as_u64())
        })
        .unwrap_or(0);
    if total_tokens == 0 && prompt_tokens == 0 && completion_tokens == 0 {
        return None;
    }
    Some(serde_json::json!({
        "promptTokens": prompt_tokens,
        "completionTokens": completion_tokens,
        "totalTokens": total_tokens,
        "cachedTokens": cached_tokens,
    }))
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum WebSearchWireMode {
    Disabled,
    DeepSeekNative,
    OpenRouterPlugin,
    EnableSearchField,
    OneHopFunctionTool,
}

fn resolve_web_search_wire_mode(base_url: &str, _model_id: &str, enabled: bool) -> WebSearchWireMode {
    if !enabled {
        return WebSearchWireMode::Disabled;
    }
    let host = url::Url::parse(base_url.trim())
        .ok()
        .and_then(|u| u.host_str().map(|s| s.to_ascii_lowercase()))
        .unwrap_or_default();
    if host == "api.deepseek.com" || host.ends_with(".deepseek.com") {
        return WebSearchWireMode::DeepSeekNative;
    }
    if host == "openrouter.ai" || host.ends_with(".openrouter.ai") {
        return WebSearchWireMode::OpenRouterPlugin;
    }
    if host == "dashscope.aliyuncs.com"
        || host.ends_with(".dashscope.aliyuncs.com")
        || host == "volces.com"
        || host.ends_with(".volces.com")
        || host == "volcengine.com"
        || host.ends_with(".volcengine.com")
    {
        return WebSearchWireMode::EnableSearchField;
    }
    WebSearchWireMode::OneHopFunctionTool
}

fn extract_search_query_from_tool_args(raw_args: &str) -> String {
    if let Ok(v) = serde_json::from_str::<serde_json::Value>(raw_args.trim()) {
        if let Some(q) = v.get("query").and_then(|x| x.as_str()) {
            return q.trim().chars().take(120).collect();
        }
        if let Some(q) = v.get("q").and_then(|x| x.as_str()) {
            return q.trim().chars().take(120).collect();
        }
    }
    raw_args
        .trim()
        .trim_matches(|c: char| c == '{' || c == '}' || c == '"')
        .chars()
        .take(120)
        .collect()
}

fn strip_html_tags(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut in_tag = false;
    for ch in raw.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.replace("&quot;", "\"")
        .replace("&amp;", "&")
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&#039;", "'")
        .replace("&apos;", "'")
        .replace("&nbsp;", " ")
        .trim()
        .to_string()
}

fn is_trusted_update_url(raw_url: &str) -> bool {
    let Ok(parsed) = url::Url::parse(raw_url.trim()) else {
        return false;
    };
    if parsed.scheme() != "https" || !parsed.username().is_empty() || parsed.password().is_some() {
        return false;
    }
    match parsed.port() {
        None | Some(443) => {}
        Some(_) => return false,
    }
    let Some(host) = parsed.host_str().map(|s| s.trim().to_ascii_lowercase()) else {
        return false;
    };
    if host.is_empty()
        || host.contains("..")
        || host.starts_with('[')
        || host.chars().all(|c| c.is_ascii_digit() || c == '.')
    {
        return false;
    }
    host == "gitee.com"
        || host == "foruda.gitee.com"
        || host == "github.com"
        || host == "release-assets.githubusercontent.com"
        || host == "objects.githubusercontent.com"
}

async fn read_bounded_bytes(resp: reqwest::Response, max_bytes: usize) -> Result<Vec<u8>, String> {
    if let Some(clen) = resp.content_length() {
        if clen > max_bytes as u64 {
            return Err("响应体积超出安全上限".to_string());
        }
    }
    let mut buf = Vec::new();
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| e.to_string())?;
        if buf.len().saturating_add(bytes.len()) > max_bytes {
            return Err("响应体积超出安全上限".to_string());
        }
        buf.extend_from_slice(&bytes);
    }
    Ok(buf)
}

async fn execute_ephemeral_web_search(
    query: &str,
    deepseek_key: Option<&str>,
) -> String {
    let clean_q: String = query.trim().chars().take(120).collect();
    if clean_q.is_empty() {
        return "[]".to_string();
    }
    let Ok(search_client) = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(10))
        .timeout(std::time::Duration::from_secs(12))
        .redirect(reqwest::redirect::Policy::none())
        .build()
    else {
        return "（未能初始化安全联网客户端）".to_string();
    };
    if let Some(ds_key) = deepseek_key.filter(|k| !k.trim().is_empty()) {
        let body = serde_json::json!({ "query": clean_q, "count": 5 });
        if let Ok(resp) = search_client
            .post("https://api.deepseek.com/v1/tools/search")
            .header("Authorization", format!("Bearer {}", ds_key.trim()))
            .header("Content-Type", "application/json")
            .json(&body)
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(bytes) = read_bounded_bytes(resp, 256 * 1024).await {
                    if let Ok(val) = serde_json::from_slice::<serde_json::Value>(&bytes) {
                        let arr = val
                            .get("results")
                            .or_else(|| val.get("data"))
                            .and_then(|v| v.as_array());
                        if let Some(items) = arr {
                            let lines: Vec<String> = items
                                .iter()
                                .take(5)
                                .enumerate()
                                .map(|(idx, it)| {
                                    let title = it["title"].as_str().unwrap_or("");
                                    let snip = it["snippet"]
                                        .as_str()
                                        .or_else(|| it["content"].as_str())
                                        .unwrap_or("");
                                    let u = it["url"].as_str().unwrap_or("");
                                    format!("[{}] {} ({}) {}", idx + 1, title, u, snip)
                                })
                                .collect();
                            let joined = lines.join("\n").chars().take(2400).collect::<String>();
                            if !joined.trim().is_empty() {
                                return joined;
                            }
                        }
                    }
                }
            }
        }
    }

    if let Ok(wiki_url) = url::Url::parse_with_params(
        "https://zh.wikipedia.org/w/api.php",
        &[
            ("action", "query"),
            ("list", "search"),
            ("srsearch", clean_q.as_str()),
            ("utf8", "1"),
            ("format", "json"),
            ("srlimit", "5"),
        ],
    ) {
        if let Ok(resp) = search_client
            .get(wiki_url)
            .header("User-Agent", "Arupa-Chatbox/4.0.0-alpha.6")
            .send()
            .await
        {
            if resp.status().is_success() {
                if let Ok(bytes) = read_bounded_bytes(resp, 256 * 1024).await {
                    if let Ok(val) = serde_json::from_slice::<serde_json::Value>(&bytes) {
                        if let Some(items) = val["query"]["search"].as_array() {
                            let lines: Vec<String> = items
                                .iter()
                                .take(5)
                                .enumerate()
                                .map(|(idx, it)| {
                                    let title = it["title"].as_str().unwrap_or("");
                                    let snip = strip_html_tags(it["snippet"].as_str().unwrap_or(""));
                                    format!("[{}] 《{}》 {}", idx + 1, title, snip)
                                })
                                .collect();
                            let joined = lines.join("\n").chars().take(2400).collect::<String>();
                            if !joined.trim().is_empty() {
                                return joined;
                            }
                        }
                    }
                }
            }
        }
    }
    "（未能获取到可用网页检索摘要，请按已知信息诚实作答）".to_string()
}

#[tauri::command]
async fn stream_llm_chat(
    app: AppHandle,
    state: tauri::State<'_, DbState>,
    request_id: String,
    base_url: Option<String>,
    api_key: Option<String>,
    model: Option<String>,
    profile_id: Option<String>,
    reasoning_effort: Option<String>,
    web_search: Option<bool>,
    messages: Vec<serde_json::Value>,
    temperature: Option<f32>,
    max_tokens: Option<u32>,
) -> Result<serde_json::Value, String> {
    let root = ensure_root(&app, &state)?;
    let (eff_base, endpoint, eff_key, eff_model, eff_effort, known_unsupported, target_pid, ds_search_key) = {
        let _cfg_guard = state.config_lock.lock().map_err(|e| e.to_string())?;
        let stored = load_byok_config(&root);
        let target_profile = profile_id
            .as_deref()
            .and_then(|pid| stored.providers.iter().find(|p| p.id == pid.trim()))
            .or_else(|| stored.providers.iter().find(|p| p.id == stored.active_provider_id))
            .cloned();

        let raw_base = base_url
            .as_deref()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string())
            .unwrap_or_else(|| {
                target_profile
                    .as_ref()
                    .map(|p| p.base_url.clone())
                    .unwrap_or_else(|| stored.base_url.clone())
            });
        let eff_base = validate_llm_base_url(&raw_base)?;
        let endpoint = validate_llm_endpoint(&eff_base)?;

        let eff_key = resolve_fetch_key(
            &stored,
            &eff_base,
            api_key.as_deref(),
            profile_id.as_deref(),
        )?;
        let ds_origin = url_origin("https://api.deepseek.com/v1");
        let ds_search_key = if url_origin(&eff_base) == ds_origin {
            Some(eff_key.clone())
        } else {
            None
        };
        let eff_model = model
            .as_deref()
            .map(|m| m.trim())
            .filter(|m| !m.is_empty())
            .map(|m| m.to_string())
            .unwrap_or_else(|| {
                target_profile
                    .as_ref()
                    .map(|p| p.model.clone())
                    .filter(|m| !m.is_empty())
                    .unwrap_or_else(|| stored.model.trim().to_string())
            });

        let eff_effort = normalize_reasoning_effort(
            reasoning_effort
                .as_deref()
                .unwrap_or_else(|| {
                    target_profile
                        .as_ref()
                        .map(|p| p.reasoning_effort.as_str())
                        .unwrap_or(&stored.reasoning_effort)
                }),
        );

        let known_unsupported = target_profile
            .as_ref()
            .map(|p| p.unsupported_reasoning_models.iter().any(|m| m == &eff_model))
            .unwrap_or(false);
        let target_pid = target_profile
            .as_ref()
            .map(|p| p.id.clone())
            .unwrap_or_else(|| stored.active_provider_id.clone());
        (
            eff_base,
            endpoint,
            eff_key,
            eff_model,
            eff_effort,
            known_unsupported,
            target_pid,
            ds_search_key,
        )
    };

    let cancel_sig = Arc::new(StreamCancel::new());
    {
        let mut map = state.active_streams.lock().map_err(|e| e.to_string())?;
        if map.len() >= 32 {
            map.retain(|_, v| !v.is_cancelled());
            if map.len() >= 32 {
                if let Some(first_k) = map.keys().next().cloned() {
                    if let Some(evicted) = map.remove(&first_k) {
                        evicted.cancel();
                    }
                }
            }
        }
        map.insert(request_id.clone(), Arc::clone(&cancel_sig));
    }
    let _cleanup = StreamCleanupGuard {
        streams: &state.active_streams,
        request_id: request_id.clone(),
        cancel_sig: Arc::clone(&cancel_sig),
    };

    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(20))
        .timeout(std::time::Duration::from_secs(300))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;

    let eff_temp = temperature.unwrap_or(0.7);
    let default_max = if eff_effort != "off" || model_has_native_builtin_reasoning(&eff_model) {
        8192
    } else {
        4096
    };
    let eff_max_tokens = max_tokens.unwrap_or(default_max);
    let (init_thinking_obj, init_reasoning_eff) =
        build_thinking_wire_fields(&eff_base, &eff_model, &eff_effort, known_unsupported);

    let build_body = |msgs: &[serde_json::Value],
                      thinking_obj: Option<&serde_json::Value>,
                      reasoning_eff: Option<&str>,
                      with_usage: bool,
                      web_mode: WebSearchWireMode| {
        let mut obj = serde_json::json!({
            "model": &eff_model,
            "messages": msgs,
            "temperature": eff_temp,
            "max_tokens": eff_max_tokens,
            "stream": true,
        });
        if with_usage {
            obj["stream_options"] = serde_json::json!({ "include_usage": true });
        }
        if let Some(t) = thinking_obj {
            obj["thinking"] = t.clone();
        }
        if let Some(r) = reasoning_eff {
            obj["reasoning_effort"] = serde_json::Value::String(r.to_string());
        }
        match web_mode {
            WebSearchWireMode::Disabled => {}
            WebSearchWireMode::DeepSeekNative => {
                obj["tools"] = serde_json::json!([{ "type": "deepseek_web_search" }]);
            }
            WebSearchWireMode::OpenRouterPlugin => {
                obj["plugins"] = serde_json::json!([{ "id": "web", "max_results": 5 }]);
            }
            WebSearchWireMode::EnableSearchField => {
                obj["enable_search"] = serde_json::Value::Bool(true);
            }
            WebSearchWireMode::OneHopFunctionTool => {
                obj["tools"] = serde_json::json!([{
                    "type": "function",
                    "function": {
                        "name": "web_search",
                        "description": "Search recent public web facts and current events when needed",
                        "parameters": {
                            "type": "object",
                            "properties": {
                                "query": { "type": "string", "description": "Concise web search query" }
                            },
                            "required": ["query"]
                        }
                    }
                }]);
                obj["tool_choice"] = serde_json::json!("auto");
            }
        }
        obj
    };

    let send_cancellable = |body_val: serde_json::Value| {
        let client = &client;
        let endpoint = &endpoint;
        let eff_key = &eff_key;
        let cancel_sig = &cancel_sig;
        async move {
            let fut = Box::pin(
                client
                    .post(endpoint)
                    .header("Authorization", format!("Bearer {eff_key}"))
                    .header("Content-Type", "application/json")
                    .json(&body_val)
                    .send(),
            );
            let cancel_fut = Box::pin(cancel_sig.wait_cancelled());
            match select(fut, cancel_fut).await {
                Either::Left((res, _)) => Ok::<_, String>(Some(res.map_err(|e| format!("网络请求失败: {e}"))?)),
                Either::Right((_, _)) => Ok::<_, String>(None),
            }
        }
    };

    let mut cur_thinking_obj = init_thinking_obj;
    let mut cur_reasoning_eff = init_reasoning_eff;
    let mut used_usage_opt = true;
    let mut cur_messages = messages.clone();
    let mut cur_web_mode = resolve_web_search_wire_mode(&eff_base, &eff_model, web_search.unwrap_or(false));
    let mut reasoning_downgraded = false;

    let mut resp = match send_cancellable(build_body(
        &cur_messages,
        cur_thinking_obj.as_ref(),
        cur_reasoning_eff.as_deref(),
        used_usage_opt,
        cur_web_mode,
    ))
    .await?
    {
        Some(r) => r,
        None => {
            let _ = app.emit(
                "arupa://llm-delta",
                ChatStreamPayload {
                    request_id: request_id.clone(),
                    delta: String::new(),
                    reasoning_delta: String::new(),
                    done: true,
                    aborted: true,
                    reasoning_downgraded: false,
                    usage: None,
                    error: None,
                },
            );
            return Ok(serde_json::json!({
                "content": "",
                "reasoning": "",
                "usage": serde_json::Value::Null,
                "aborted": true,
                "reasoningDowngraded": false,
                "webSearchUsed": false,
            }));
        }
    };

    // Automatic 400/422 compatibility handshake: strip unsupported params or coalesce mid-system
    for _retry in 0..5 {
        let status = resp.status();
        if status.is_success() {
            break;
        }
        if status != reqwest::StatusCode::BAD_REQUEST && status != reqwest::StatusCode::UNPROCESSABLE_ENTITY {
            break;
        }
        let err_txt = match read_bounded_error_text_cancellable(resp, 8192, Some(&cancel_sig)).await {
            Some(s) => s,
            None => {
                let _ = app.emit(
                    "arupa://llm-delta",
                    ChatStreamPayload {
                        request_id: request_id.clone(),
                        delta: String::new(),
                        reasoning_delta: String::new(),
                        done: true,
                        aborted: true,
                        reasoning_downgraded,
                        usage: None,
                        error: None,
                    },
                );
                return Ok(serde_json::json!({
                    "content": "",
                    "reasoning": "",
                    "usage": serde_json::Value::Null,
                    "aborted": true,
                    "reasoningDowngraded": reasoning_downgraded,
                    "webSearchUsed": false,
                }));
            }
        };
        let err_lower = err_txt.to_ascii_lowercase();
        let retried = if let Some(act) = classify_400_retry(
            &err_lower,
            cur_thinking_obj.is_some(),
            cur_reasoning_eff.is_some(),
            used_usage_opt,
            &cur_messages,
        ) {
            match act {
                Retry400Action::StripStreamOptions => {
                    used_usage_opt = false;
                    true
                }
                Retry400Action::StripThinkingObj => {
                    cur_thinking_obj = None;
                    true
                }
                Retry400Action::StripReasoning => {
                    cur_reasoning_eff = None;
                    if eff_effort != "off" {
                        reasoning_downgraded = true;
                    }
                    true
                }
                Retry400Action::CoalesceMessages(coalesced) => {
                    cur_messages = coalesced;
                    true
                }
            }
        } else if cur_web_mode != WebSearchWireMode::Disabled
            && (err_lower.contains("tool")
                || err_lower.contains("plugin")
                || err_lower.contains("enable_search")
                || err_lower.contains("deepseek_web_search")
                || err_lower.contains("search"))
        {
            cur_web_mode = match cur_web_mode {
                WebSearchWireMode::DeepSeekNative
                | WebSearchWireMode::OpenRouterPlugin
                | WebSearchWireMode::EnableSearchField => WebSearchWireMode::OneHopFunctionTool,
                WebSearchWireMode::OneHopFunctionTool | WebSearchWireMode::Disabled => WebSearchWireMode::Disabled,
            };
            true
        } else {
            false
        };

        if !retried {
            let preview: String = err_txt.chars().take(240).collect();
            let msg = format!("上游模型返回 {status}: {preview}");
            let _ = app.emit(
                "arupa://llm-delta",
                ChatStreamPayload {
                    request_id: request_id.clone(),
                    delta: String::new(),
                    reasoning_delta: String::new(),
                    done: true,
                    aborted: false,
                    reasoning_downgraded,
                    usage: None,
                    error: Some(msg.clone()),
                },
            );
            return Err(msg);
        }

        resp = match send_cancellable(build_body(
            &cur_messages,
            cur_thinking_obj.as_ref(),
            cur_reasoning_eff.as_deref(),
            used_usage_opt,
            cur_web_mode,
        ))
        .await?
        {
            Some(r) => r,
            None => {
                let _ = app.emit(
                    "arupa://llm-delta",
                    ChatStreamPayload {
                        request_id: request_id.clone(),
                        delta: String::new(),
                        reasoning_delta: String::new(),
                        done: true,
                        aborted: true,
                        reasoning_downgraded,
                        usage: None,
                        error: None,
                    },
                );
                return Ok(serde_json::json!({
                    "content": "",
                    "reasoning": "",
                    "usage": serde_json::Value::Null,
                    "aborted": true,
                    "reasoningDowngraded": reasoning_downgraded,
                    "webSearchUsed": false,
                }));
            }
        };
    }

    if !resp.status().is_success() {
        let status = resp.status();
        let err_txt = match read_bounded_error_text_cancellable(resp, 8192, Some(&cancel_sig)).await {
            Some(s) => s,
            None => {
                let _ = app.emit(
                    "arupa://llm-delta",
                    ChatStreamPayload {
                        request_id: request_id.clone(),
                        delta: String::new(),
                        reasoning_delta: String::new(),
                        done: true,
                        aborted: true,
                        reasoning_downgraded,
                        usage: None,
                        error: None,
                    },
                );
                return Ok(serde_json::json!({
                    "content": "",
                    "reasoning": "",
                    "usage": serde_json::Value::Null,
                    "aborted": true,
                    "reasoningDowngraded": reasoning_downgraded,
                }));
            }
        };
        let preview: String = err_txt.chars().take(240).collect();
        let msg = format!("上游模型返回 {status}: {preview}");
        let _ = app.emit(
            "arupa://llm-delta",
            ChatStreamPayload {
                request_id: request_id.clone(),
                delta: String::new(),
                reasoning_delta: String::new(),
                done: true,
                aborted: false,
                reasoning_downgraded,
                usage: None,
                error: Some(msg.clone()),
            },
        );
        return Err(msg);
    }

    if reasoning_downgraded {
        let _cfg_guard = state.config_lock.lock().map_err(|e| e.to_string())?;
        let mut fresh = load_byok_config(&root);
        let eff_origin = url_origin(&eff_base);
        if let Some(p) = fresh.providers.iter_mut().find(|p| p.id == target_pid) {
            if url_origin(&p.base_url) == eff_origin {
                if !p.unsupported_reasoning_models.iter().any(|m| m == &eff_model)
                    && p.unsupported_reasoning_models.len() < 64
                {
                    p.unsupported_reasoning_models.push(eff_model.clone());
                }
                if p.model.trim() == eff_model {
                    p.reasoning_effort = "off".to_string();
                }
                let saved = normalize_byok_config(fresh);
                let _ = save_byok_to_disk(&root, &saved);
            }
        }
    }

    let mut full = String::new();
    let mut full_reasoning = String::new();
    let mut captured_usage: Option<serde_json::Value> = None;
    let mut was_aborted = false;
    let mut finish_length = false;
    let mut web_search_used = matches!(
        cur_web_mode,
        WebSearchWireMode::DeepSeekNative
            | WebSearchWireMode::OpenRouterPlugin
            | WebSearchWireMode::EnableSearchField
    );

    let mut hop_resp_opt = Some(resp);
    for hop_idx in 0..2 {
        let Some(hop_resp) = hop_resp_opt.take() else { break };
        let mut stream = hop_resp.bytes_stream();
        let mut raw_buf: Vec<u8> = Vec::new();
        let mut tool_calls_acc: Vec<(String, String, String)> = Vec::new();
        let mut finish_tool_calls = false;

        loop {
            if cancel_sig.is_cancelled() {
                was_aborted = true;
                break;
            }
            let next_res = {
                let chunk_fut = Box::pin(stream.next());
                let cancel_fut = Box::pin(cancel_sig.wait_cancelled());
                match select(chunk_fut, cancel_fut).await {
                    Either::Left((opt, _)) => opt,
                    Either::Right((_, _)) => {
                        was_aborted = true;
                        break;
                    }
                }
            };
            let Some(chunk_res) = next_res else { break };
            let bytes = match chunk_res {
                Ok(b) => b,
                Err(e) => {
                    let err_msg = format!("流式读取中断: {e}");
                    let _ = app.emit(
                        "arupa://llm-delta",
                        ChatStreamPayload {
                            request_id: request_id.clone(),
                            delta: String::new(),
                            reasoning_delta: String::new(),
                            done: true,
                            aborted: false,
                            reasoning_downgraded,
                            usage: captured_usage.clone(),
                            error: Some(err_msg.clone()),
                        },
                    );
                    return Err(err_msg);
                }
            };
            if raw_buf.len() + bytes.len() > MAX_SSE_BUF_BYTES {
                return Err("流式响应单行缓冲区超出 2MB 安全上限".to_string());
            }
            raw_buf.extend_from_slice(&bytes);
            let mut scan_from = 0usize;
            let mut saw_done_marker = false;
            while let Some(rel_pos) = raw_buf[scan_from..].iter().position(|&b| b == b'\n') {
                let nl_pos = scan_from + rel_pos;
                let line_owned = String::from_utf8_lossy(&raw_buf[scan_from..nl_pos]).trim().to_string();
                scan_from = nl_pos + 1;
                if !line_owned.starts_with("data:") {
                    continue;
                }
                let payload = line_owned[5..].trim();
                if payload == "[DONE]" {
                    saw_done_marker = true;
                    break;
                }
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(payload) {
                    if let Some(u) = extract_usage_summary(&val) {
                        captured_usage = Some(u);
                    }
                    let fin = val["choices"][0]["finish_reason"].as_str().unwrap_or("");
                    if fin == "length" {
                        finish_length = true;
                    } else if fin == "tool_calls" {
                        finish_tool_calls = true;
                    }
                    if hop_idx == 0 && cur_web_mode == WebSearchWireMode::OneHopFunctionTool {
                        if let Some(tc_arr) = val["choices"][0]["delta"]["tool_calls"].as_array() {
                            for tc in tc_arr {
                                let idx = tc["index"].as_u64().unwrap_or(0).min(2) as usize;
                                while tool_calls_acc.len() <= idx {
                                    tool_calls_acc.push((String::new(), String::new(), String::new()));
                                }
                                if let Some(id_s) = tc["id"].as_str() {
                                    tool_calls_acc[idx].0.push_str(id_s);
                                }
                                if let Some(fn_name) = tc["function"]["name"].as_str() {
                                    tool_calls_acc[idx].1.push_str(fn_name);
                                }
                                if let Some(fn_args) = tc["function"]["arguments"].as_str() {
                                    if tool_calls_acc[idx].2.len() < 4096 {
                                        let rem = 4096 - tool_calls_acc[idx].2.len();
                                        tool_calls_acc[idx].2.extend(fn_args.chars().take(rem));
                                    }
                                }
                            }
                        }
                    }
                    let r_delta = val["choices"][0]["delta"]["reasoning_content"]
                        .as_str()
                        .or_else(|| val["choices"][0]["delta"]["reasoning"].as_str())
                        .or_else(|| val["choices"][0]["delta"]["thought"].as_str())
                        .unwrap_or("");
                    let c_delta = val["choices"][0]["delta"]["content"].as_str().unwrap_or("");
                    if !r_delta.is_empty() || !c_delta.is_empty() {
                        if !r_delta.is_empty() {
                            full_reasoning.push_str(r_delta);
                        }
                        if !c_delta.is_empty() {
                            full.push_str(c_delta);
                        }
                        let _ = app.emit(
                            "arupa://llm-delta",
                            ChatStreamPayload {
                                request_id: request_id.clone(),
                                delta: c_delta.to_string(),
                                reasoning_delta: r_delta.to_string(),
                                done: false,
                                aborted: false,
                                reasoning_downgraded,
                                usage: None,
                                error: None,
                            },
                        );
                    }
                }
            }
            if scan_from > 0 {
                raw_buf.drain(..scan_from);
            }
            if saw_done_marker {
                break;
            }
        }

        if hop_idx == 0
            && cur_web_mode == WebSearchWireMode::OneHopFunctionTool
            && !was_aborted
            && (finish_tool_calls || (!tool_calls_acc.is_empty() && full.trim().is_empty()))
        {
            if let Some((tc_id_raw, tc_name_raw, tc_args_raw)) = tool_calls_acc.first() {
                let tc_id = if tc_id_raw.is_empty() { "call_web_1".to_string() } else { tc_id_raw.clone() };
                let tc_name = if tc_name_raw.is_empty() { "web_search".to_string() } else { tc_name_raw.clone() };
                let snippet = if tc_name == "web_search" {
                    let q = extract_search_query_from_tool_args(tc_args_raw);
                    let res = {
                        let search_fut = Box::pin(execute_ephemeral_web_search(&q, ds_search_key.as_deref()));
                        let cancel_fut = Box::pin(cancel_sig.wait_cancelled());
                        match select(search_fut, cancel_fut).await {
                            Either::Left((s, _)) => s,
                            Either::Right((_, _)) => {
                                was_aborted = true;
                                break;
                            }
                        }
                    };
                    res
                } else {
                    "仅允许调用 web_search 工具进行公开网页检索".to_string()
                };
                if tc_name == "web_search" && !snippet.starts_with("（未能获取") {
                    web_search_used = true;
                }
                let mut hop2_msgs = cur_messages.clone();
                hop2_msgs.push(serde_json::json!({
                    "role": "assistant",
                    "content": serde_json::Value::Null,
                    "tool_calls": [{
                        "id": tc_id,
                        "type": "function",
                        "function": { "name": tc_name, "arguments": tc_args_raw }
                    }]
                }));
                hop2_msgs.push(serde_json::json!({
                    "role": "tool",
                    "tool_call_id": tc_id,
                    "content": format!("[临时联网检索结果（仅作本轮参考，勿当长期事实记忆）]\n{snippet}")
                }));
                match send_cancellable(build_body(
                    &hop2_msgs,
                    cur_thinking_obj.as_ref(),
                    cur_reasoning_eff.as_deref(),
                    used_usage_opt,
                    WebSearchWireMode::Disabled,
                ))
                .await?
                {
                    Some(next_r) => {
                        let st2 = next_r.status();
                        if !st2.is_success() {
                            let err2 = match read_bounded_error_text_cancellable(next_r, 8192, Some(&cancel_sig)).await {
                                Some(s) => s,
                                None => {
                                    was_aborted = true;
                                    break;
                                }
                            };
                            let preview: String = err2.chars().take(240).collect();
                            let msg = format!("联网二跳请求返回 {st2}: {preview}");
                            let _ = app.emit(
                                "arupa://llm-delta",
                                ChatStreamPayload {
                                    request_id: request_id.clone(),
                                    delta: String::new(),
                                    reasoning_delta: String::new(),
                                    done: true,
                                    aborted: false,
                                    reasoning_downgraded,
                                    usage: captured_usage.clone(),
                                    error: Some(msg.clone()),
                                },
                            );
                            return Err(msg);
                        }
                        hop_resp_opt = Some(next_r);
                        continue;
                    }
                    None => {
                        was_aborted = true;
                        break;
                    }
                }
            }
        }
        break;
    }

    if !was_aborted && full.trim().is_empty() && !full_reasoning.trim().is_empty() {
        full = if finish_length {
            "（思考过程耗尽了单轮输出预算，未生成正文；建议点左下角将「思考」设为「关」或「低」后点重写）"
                .to_string()
        } else {
            "（模型仅返回了思考草稿，未输出正文；建议将「思考」设为「关」后点重写）".to_string()
        };
        let _ = app.emit(
            "arupa://llm-delta",
            ChatStreamPayload {
                request_id: request_id.clone(),
                delta: full.clone(),
                reasoning_delta: String::new(),
                done: false,
                aborted: false,
                reasoning_downgraded,
                usage: None,
                error: None,
            },
        );
    }

    let _ = app.emit(
        "arupa://llm-delta",
        ChatStreamPayload {
            request_id,
            delta: String::new(),
            reasoning_delta: String::new(),
            done: true,
            aborted: was_aborted,
            reasoning_downgraded,
            usage: captured_usage.clone(),
            error: None,
        },
    );
    Ok(serde_json::json!({
        "content": full,
        "reasoning": full_reasoning,
        "usage": captured_usage,
        "aborted": was_aborted,
        "reasoningDowngraded": reasoning_downgraded,
        "webSearchUsed": web_search_used,
    }))
}

#[tauri::command]
async fn call_llm_once(
    app: AppHandle,
    state: tauri::State<'_, DbState>,
    base_url: Option<String>,
    api_key: Option<String>,
    model: Option<String>,
    prompt: String,
    max_tokens: Option<u32>,
    temperature: Option<f32>,
) -> Result<serde_json::Value, String> {
    let root = ensure_root(&app, &state)?;
    let (eff_base, endpoint, eff_key, eff_model) = {
        let _cfg_guard = state.config_lock.lock().map_err(|e| e.to_string())?;
        let stored = load_byok_config(&root);
        let eff_base = validate_llm_base_url(
            base_url
                .as_deref()
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or(&stored.base_url),
        )?;
        let endpoint = validate_llm_endpoint(&eff_base)?;
        let eff_key = resolve_fetch_key(&stored, &eff_base, api_key.as_deref(), None)?;
        let eff_model = model
            .map(|m| m.trim().to_string())
            .filter(|m| !m.is_empty())
            .unwrap_or_else(|| stored.model.trim().to_string());
        (eff_base, endpoint, eff_key, eff_model)
    };
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(45))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    let mut body = serde_json::json!({
        "model": eff_model,
        "messages": [{ "role": "user", "content": prompt }],
        "temperature": temperature.unwrap_or(0.2),
        "max_tokens": max_tokens.unwrap_or(128),
        "stream": false
    });
    let (once_thinking_obj, once_reasoning_eff) =
        build_thinking_wire_fields(&eff_base, &eff_model, "off", false);
    if let Some(t) = once_thinking_obj {
        body["thinking"] = t;
    }
    if let Some(r) = once_reasoning_eff {
        body["reasoning_effort"] = serde_json::Value::String(r);
    }
    let mut resp = client
        .post(&endpoint)
        .header("Authorization", format!("Bearer {eff_key}"))
        .header("Content-Type", "application/json")
        .json(&body)
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if (resp.status() == reqwest::StatusCode::BAD_REQUEST
        || resp.status() == reqwest::StatusCode::UNPROCESSABLE_ENTITY)
        && (body.get("thinking").is_some() || body.get("reasoning_effort").is_some())
    {
        if let Some(map) = body.as_object_mut() {
            map.remove("thinking");
            map.remove("reasoning_effort");
        }
        resp = client
            .post(&endpoint)
            .header("Authorization", format!("Bearer {eff_key}"))
            .header("Content-Type", "application/json")
            .json(&body)
            .send()
            .await
            .map_err(|e| e.to_string())?;
    }
    if !resp.status().is_success() {
        return Err(format!("HTTP {}", resp.status()));
    }
    let mut raw_body: Vec<u8> = Vec::new();
    let mut byte_stream = resp.bytes_stream();
    while let Some(chunk) = byte_stream.next().await {
        let bytes = chunk.map_err(|e| e.to_string())?;
        if raw_body.len() + bytes.len() > MAX_LLM_JSON_BYTES {
            return Err("上游响应超出 2MB 安全上限".to_string());
        }
        raw_body.extend_from_slice(&bytes);
    }
    let val: serde_json::Value = serde_json::from_slice(&raw_body).map_err(|e| e.to_string())?;
    let txt = val["choices"][0]["message"]["content"]
        .as_str()
        .unwrap_or("")
        .trim()
        .to_string();
    let total_tokens = extract_usage_summary(&val)
        .and_then(|u| u.get("totalTokens").and_then(|x| x.as_u64()))
        .unwrap_or(0);
    Ok(serde_json::json!({
        "content": txt,
        "totalTokens": total_tokens,
    }))
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct ValidatedUpdateManifest {
    latest_code: u64,
    latest_name: String,
    lite_url: String,
    lite_sha: String,
    lite_bytes: u64,
    notes: String,
    has_update: bool,
    source: String,
}

fn append_initial_cache_buster(raw_url: &str, ts_ms: u128) -> Result<String, String> {
    let trimmed = raw_url.trim();
    if !is_trusted_update_url(trimmed) {
        return Err("拒绝访问非信任更新域名".to_string());
    }
    let mut parsed = url::Url::parse(trimmed).map_err(|e| e.to_string())?;
    parsed.query_pairs_mut().append_pair("_ts", &ts_ms.to_string());
    let busted = parsed.to_string();
    if !is_trusted_update_url(&busted) {
        return Err("拒绝访问非信任更新域名".to_string());
    }
    Ok(busted)
}

fn validate_update_manifest_value(
    v: &serde_json::Value,
    src: &str,
    current_version_code: u64,
) -> Result<ValidatedUpdateManifest, String> {
    let latest_code = v["latestVersionCode"].as_u64().unwrap_or(0);
    let latest_name = v["latestVersionName"].as_str().unwrap_or("").to_string();
    let lite_url = if src == "gitee" {
        v["giteeLiteUrl"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| v["liteUrl"].as_str())
    } else {
        v["liteUrl"]
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .or_else(|| v["giteeLiteUrl"].as_str())
    }
    .unwrap_or("")
    .trim()
    .to_string();
    let lite_sha = v["liteSha256"].as_str().unwrap_or("").trim().to_ascii_lowercase();
    let lite_bytes = v["liteBytes"].as_u64().unwrap_or(0);
    let notes = v["notes"].as_str().unwrap_or("").to_string();
    let sha_valid = lite_sha.len() == 64 && lite_sha.bytes().all(|b| b.is_ascii_hexdigit());
    let url_valid = !lite_url.is_empty() && is_trusted_update_url(&lite_url);
    if latest_code > current_version_code && (!url_valid || !sha_valid) {
        return Err("更新清单签名或下载地址未通过信任校验".to_string());
    }
    let has_update = latest_code > current_version_code && url_valid && sha_valid;
    Ok(ValidatedUpdateManifest {
        latest_code,
        latest_name,
        lite_url,
        lite_sha,
        lite_bytes,
        notes,
        has_update,
        source: src.to_string(),
    })
}

async fn fetch_trusted_manifest_json_with_timeouts(
    start_url: &str,
    connect_secs: u64,
    total_secs: u64,
) -> Result<serde_json::Value, String> {
    let client = reqwest::Client::builder()
        .connect_timeout(std::time::Duration::from_secs(connect_secs))
        .timeout(std::time::Duration::from_secs(total_secs))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|e| e.to_string())?;
    let ts_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis())
        .unwrap_or(0);
    let mut cur = append_initial_cache_buster(start_url, ts_ms)?;
    for hop in 0..5 {
        if !is_trusted_update_url(&cur) {
            return Err("拒绝访问非信任更新域名".to_string());
        }
        let mut req = client
            .get(&cur)
            .header("User-Agent", "Arupa-Chatbox-Android/4.0.0");
        if hop == 0 {
            req = req
                .header("Cache-Control", "no-cache, no-store, max-age=0")
                .header("Pragma", "no-cache");
        }
        let resp = req.send().await.map_err(|e| e.to_string())?;
        let status = resp.status();
        if status.is_redirection() {
            let loc = resp
                .headers()
                .get(reqwest::header::LOCATION)
                .and_then(|v| v.to_str().ok())
                .ok_or_else(|| "重定向缺少 Location".to_string())?;
            let base = url::Url::parse(&cur).map_err(|e| e.to_string())?;
            cur = base.join(loc).map_err(|e| e.to_string())?.to_string();
            continue;
        }
        if !status.is_success() {
            return Err(format!("HTTP {status}"));
        }
        let bytes = read_bounded_bytes(resp, 64 * 1024).await?;
        return serde_json::from_slice::<serde_json::Value>(&bytes).map_err(|e| e.to_string());
    }
    Err("更新清单重定向次数过多".to_string())
}

#[allow(dead_code)]
async fn fetch_trusted_manifest_json(start_url: &str) -> Result<serde_json::Value, String> {
    fetch_trusted_manifest_json_with_timeouts(start_url, 12, 20).await
}

fn manifest_to_json(m: ValidatedUpdateManifest, current_version_code: u64) -> serde_json::Value {
    serde_json::json!({
        "ok": true,
        "hasUpdate": m.has_update,
        "currentVersionCode": current_version_code,
        "latestVersionCode": m.latest_code,
        "latestVersionName": m.latest_name,
        "liteUrl": m.lite_url,
        "liteSha256": m.lite_sha,
        "liteBytes": m.lite_bytes,
        "notes": m.notes,
        "manifestSource": m.source,
    })
}

fn pick_best_manifest(
    results: [Result<ValidatedUpdateManifest, (bool, String)>; 2],
) -> (Option<ValidatedUpdateManifest>, Option<String>, Option<String>) {
    let mut best: Option<ValidatedUpdateManifest> = None;
    let mut trust_err: Option<String> = None;
    let mut last_err: Option<String> = None;
    for r in results {
        match r {
            Ok(m) => {
                if best.as_ref().map(|b| m.latest_code > b.latest_code).unwrap_or(true) {
                    best = Some(m);
                }
            }
            Err((is_trust, msg)) => {
                if is_trust {
                    trust_err = Some(msg);
                } else {
                    last_err = Some(msg);
                }
            }
        }
    }
    (best, trust_err, last_err)
}

async fn fetch_and_validate_manifest(
    src: &str,
    url: &str,
    current_version_code: u64,
    connect_secs: u64,
    total_secs: u64,
) -> Result<ValidatedUpdateManifest, (bool, String)> {
    let v = fetch_trusted_manifest_json_with_timeouts(url, connect_secs, total_secs)
        .await
        .map_err(|e| (false, e))?;
    validate_update_manifest_value(&v, src, current_version_code).map_err(|e| (true, e))
}

#[tauri::command]
async fn check_app_update(current_version_code: u64) -> Result<serde_json::Value, String> {
    const GITEE_LATEST: &str = "https://gitee.com/hamapiface/dsh-arupa/releases/latest/download/update-manifest.json";
    const GITEE_ALPHA1: &str = "https://gitee.com/hamapiface/dsh-arupa/releases/download/v4.0.0-android-alpha.1/update-manifest.json";
    const GITHUB_LATEST: &str = "https://github.com/ddt2501/dsh-arupa/releases/latest/download/update-manifest.json";
    const GITHUB_ALPHA1: &str = "https://github.com/ddt2501/dsh-arupa/releases/download/v4.0.0-android-alpha.1/update-manifest.json";

    let (g1, g2) = join(
        fetch_and_validate_manifest("gitee", GITEE_LATEST, current_version_code, 8, 15),
        fetch_and_validate_manifest("gitee", GITEE_ALPHA1, current_version_code, 8, 15),
    )
    .await;
    let (mut best, mut trust_err, mut last_err) = pick_best_manifest([g1, g2]);

    let (gh_connect, gh_total) = if best.is_some() { (3, 5) } else { (12, 20) };
    let (h1, h2) = join(
        fetch_and_validate_manifest("github", GITHUB_LATEST, current_version_code, gh_connect, gh_total),
        fetch_and_validate_manifest("github", GITHUB_ALPHA1, current_version_code, gh_connect, gh_total),
    )
    .await;
    let (gh_best, gh_trust_err, gh_last_err) = pick_best_manifest([h1, h2]);

    if let Some(cand) = gh_best {
        if best.as_ref().map(|b| cand.latest_code > b.latest_code).unwrap_or(true) {
            best = Some(cand);
        }
    }
    if trust_err.is_none() {
        trust_err = gh_trust_err;
    }
    if last_err.is_none() {
        last_err = gh_last_err;
    }

    if let Some(m) = best {
        return Ok(manifest_to_json(m, current_version_code));
    }
    Err(trust_err
        .or(last_err)
        .unwrap_or_else(|| "检查更新失败".to_string()))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(DbState::default())
        .invoke_handler(tauri::generate_handler![
            read_bootstrap_state,
            write_workspace_file,
            save_byok_config,
            upsert_provider_profile,
            select_provider_profile,
            delete_provider_profile,
            fetch_llm_models,
            cancel_llm_stream,
            reset_factory_persona_native,
            sqlite_upsert_fact,
            sqlite_set_semantic_vec,
            sqlite_list_facts,
            sqlite_reinforce_facts,
            sqlite_toggle_pin_or_archive,
            stream_llm_chat,
            call_llm_once,
            check_app_update,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Arupa V4 Chatbox");
}

#[cfg(test)]
mod tests {
    use super::{
        append_initial_cache_buster, build_thinking_wire_fields, byok_to_view, classify_400_retry,
        coalesce_mid_system_messages, extract_search_query_from_tool_args, is_trusted_update_url,
        normalize_byok_config, parse_models_list_json, pick_best_manifest, resolve_fetch_key,
        resolve_web_search_wire_mode, strip_html_tags, validate_update_manifest_value, ByokConfig,
        Retry400Action, WebSearchWireMode,
    };

    #[test]
    fn coalesce_returns_none_when_only_head_system() {
        let msgs = vec![
            serde_json::json!({ "role": "system", "content": "CORE" }),
            serde_json::json!({ "role": "user", "content": "hi" }),
            serde_json::json!({ "role": "assistant", "content": "hello" }),
        ];
        assert!(coalesce_mid_system_messages(&msgs).is_none());
    }

    #[test]
    fn coalesce_merges_trailing_system_and_keeps_user_pure() {
        let msgs = vec![
            serde_json::json!({ "role": "system", "content": "CORE" }),
            serde_json::json!({ "role": "user", "content": "hi" }),
            serde_json::json!({ "role": "assistant", "content": "hello" }),
            serde_json::json!({ "role": "system", "content": "[记忆参考]" }),
            serde_json::json!({ "role": "user", "content": "raw query" }),
        ];
        let out = coalesce_mid_system_messages(&msgs).expect("should coalesce mid-array system");
        assert_eq!(out.len(), 4);
        assert_eq!(out[0]["role"], "system");
        assert_eq!(out[0]["content"], "CORE\n\n---\n\n[记忆参考]");
        assert_eq!(out[1]["role"], "user");
        assert_eq!(out[1]["content"], "hi");
        assert_eq!(out[2]["role"], "assistant");
        assert_eq!(out[2]["content"], "hello");
        assert_eq!(out[3]["role"], "user");
        assert_eq!(out[3]["content"], "raw query");

        let consecutive_users = vec![
            serde_json::json!({ "role": "system", "content": "CORE" }),
            serde_json::json!({ "role": "user", "content": "first" }),
            serde_json::json!({ "role": "user", "content": "second" }),
            serde_json::json!({ "role": "system", "content": "[记忆参考]" }),
            serde_json::json!({ "role": "user", "content": "raw query" }),
        ];
        let out2 = coalesce_mid_system_messages(&consecutive_users).expect("should coalesce consecutive users");
        assert_eq!(out2.len(), 2);
        assert_eq!(out2[0]["role"], "system");
        assert_eq!(out2[0]["content"], "CORE\n\n---\n\n[记忆参考]");
        assert_eq!(out2[1]["role"], "user");
        assert_eq!(out2[1]["content"], "first\nsecond\nraw query");
    }

    #[test]
    fn parse_models_handles_openai_and_gemini_and_filters_dups() {
        let payload = serde_json::json!({
            "data": [
                { "id": "text-embedding-3-small" },
                { "id": "models/gemini-2.5-flash" },
                { "id": "deepseek-chat" },
                { "id": "deepseek-chat" },
                { "id": "deepseek-reasoner" }
            ]
        });
        let list = parse_models_list_json(&payload);
        assert_eq!(
            list,
            vec![
                "deepseek-chat",
                "deepseek-reasoner",
                "gemini-2.5-flash",
                "text-embedding-3-small"
            ]
        );
    }

    #[test]
    fn legacy_byok_migrates_to_providers_with_masked_keys_and_origin_guard() {
        let legacy: ByokConfig = serde_json::from_str(
            r#"{
                "baseUrl": "https://api.deepseek.com/v1",
                "apiKey": "sk-secret12345678abcd",
                "model": "deepseek-chat",
                "assistantName": "好妹妹",
                "userName": "你",
                "sterileMode": true,
                "temperature": 0.7
            }"#,
        )
        .unwrap();
        let norm = normalize_byok_config(legacy);
        assert_eq!(norm.providers.len(), 1);
        assert_eq!(norm.active_provider_id, "deepseek");
        let view = byok_to_view(&norm);
        let json_str = serde_json::to_string(&view).unwrap();
        assert!(!json_str.contains("sk-secret12345678abcd"), "raw key must never serialize");
        assert!(view.has_api_key);
        assert_eq!(view.api_key_masked, "****abcd");

        // Same origin succeeds with stored key
        let ok_key = resolve_fetch_key(&norm, "https://api.deepseek.com/v1", None, Some("deepseek")).unwrap();
        assert_eq!(ok_key, "sk-secret12345678abcd");

        // Different origin must refuse to leak stored DeepSeek key
        let err = resolve_fetch_key(&norm, "https://evil.example.com/v1", None, Some("deepseek")).unwrap_err();
        assert!(err.contains("域名不同"));
    }

    #[test]
    fn classify_400_retry_distinguishes_stream_options_reasoning_and_unrelated_errors() {
        let msgs = vec![
            serde_json::json!({ "role": "system", "content": "CORE" }),
            serde_json::json!({ "role": "user", "content": "hi" }),
        ];
        // stream_options error strips stream_options FIRST without downgrading thinking/reasoning
        assert_eq!(
            classify_400_retry("unsupported parameter: stream_options", true, true, true, &msgs),
            Some(Retry400Action::StripStreamOptions)
        );
        // thinking field error strips thinking object cleanly before reasoning_effort
        assert_eq!(
            classify_400_retry("unknown parameter: thinking", true, false, true, &msgs),
            Some(Retry400Action::StripThinkingObj)
        );
        // unknown/unsupported reasoning_effort strips reasoning
        assert_eq!(
            classify_400_retry("unknown parameter: reasoning_effort", false, true, true, &msgs),
            Some(Retry400Action::StripReasoning)
        );
        // unrelated parameter error (e.g. invalid temperature) must NOT strip reasoning
        assert_eq!(
            classify_400_retry("invalid value for temperature: must be <= 2.0", false, true, true, &msgs),
            None
        );
        // mid-system message error coalesces before extra_forbidden fallback
        let mid_msgs = vec![
            serde_json::json!({ "role": "system", "content": "CORE" }),
            serde_json::json!({ "role": "user", "content": "hi" }),
            serde_json::json!({ "role": "system", "content": "TAIL" }),
        ];
        assert!(matches!(
            classify_400_retry("extra_forbidden on mid system role", false, true, false, &mid_msgs),
            Some(Retry400Action::CoalesceMessages(_))
        ));
        // opaque extra_forbidden without stream_options or mid-system strips reasoning as last resort
        assert_eq!(
            classify_400_retry("extra_forbidden", false, true, false, &msgs),
            Some(Retry400Action::StripReasoning)
        );
    }

    #[test]
    fn deepseek_and_flash_wire_thinking_fields_disable_default_high_thinking() {
        assert_eq!(
            build_thinking_wire_fields("https://api.deepseek.com/v1", "deepseek-chat", "off", false),
            (Some(serde_json::json!({ "type": "disabled" })), None)
        );
        assert_eq!(
            build_thinking_wire_fields("https://api.deepseek.com/v1", "deepseek-flash", "off", false),
            (Some(serde_json::json!({ "type": "disabled" })), None)
        );
        assert_eq!(
            build_thinking_wire_fields("https://api.deepseek.com/v1", "deepseek-flash", "low", false),
            (Some(serde_json::json!({ "type": "enabled" })), Some("low".to_string()))
        );
        assert_eq!(
            build_thinking_wire_fields("https://api.deepseek.com/v1", "deepseek-reasoner", "off", false),
            (None, None)
        );
        assert_eq!(
            build_thinking_wire_fields(
                "https://generativelanguage.googleapis.com/v1beta/openai",
                "gemini-2.5-flash",
                "off",
                false
            ),
            (None, Some("none".to_string()))
        );
    }

    #[test]
    fn auto_memory_mode_migrates_legacy_sterile_mode_bidirectionally() {
        let legacy_true: ByokConfig = serde_json::from_str(r#"{"sterileMode":true}"#).unwrap();
        let n1 = normalize_byok_config(legacy_true);
        assert_eq!(n1.auto_memory_mode, "off");
        assert!(n1.sterile_mode);

        let legacy_false: ByokConfig = serde_json::from_str(r#"{"sterileMode":false}"#).unwrap();
        let n2 = normalize_byok_config(legacy_false);
        assert_eq!(n2.auto_memory_mode, "smart");
        assert!(!n2.sterile_mode);

        let smart_cfg: ByokConfig = serde_json::from_str(r#"{"autoMemoryMode":"local","sterileMode":true}"#).unwrap();
        let n3 = normalize_byok_config(smart_cfg);
        assert_eq!(n3.auto_memory_mode, "local");
        assert!(!n3.sterile_mode);
    }

    #[test]
    fn web_search_wire_mode_and_trusted_update_url_guards() {
        assert_eq!(resolve_web_search_wire_mode("https://api.deepseek.com/v1", "deepseek-chat", false), WebSearchWireMode::Disabled);
        assert_eq!(resolve_web_search_wire_mode("https://api.deepseek.com/v1", "deepseek-chat", true), WebSearchWireMode::DeepSeekNative);
        assert_eq!(resolve_web_search_wire_mode("https://openrouter.ai/api/v1", "anthropic/claude", true), WebSearchWireMode::OpenRouterPlugin);
        assert_eq!(resolve_web_search_wire_mode("https://dashscope.aliyuncs.com/compatible-mode/v1", "qwen-max", true), WebSearchWireMode::EnableSearchField);
        assert_eq!(resolve_web_search_wire_mode("https://api.openai.com/v1", "gpt-4o", true), WebSearchWireMode::OneHopFunctionTool);
        assert_eq!(extract_search_query_from_tool_args(r#"{"query":"南京天气"}"#), "南京天气");
        assert_eq!(strip_html_tags("<span class=\"searchmatch\">DeepSeek</span> &amp; V4"), "DeepSeek & V4");

        assert!(is_trusted_update_url("https://gitee.com/hamapiface/dsh-arupa/releases/download/v4.0.0-android-alpha.1/update-manifest.json"));
        assert!(is_trusted_update_url("https://objects.githubusercontent.com/github-production-release-asset/foo.apk"));
        assert!(!is_trusted_update_url("https://raw.githubusercontent.com/attacker/repo/main/evil.apk"));
        assert!(!is_trusted_update_url("https://gitee.com:8443/evil.apk"));
        assert!(!is_trusted_update_url("https://user@gitee.com/evil.apk"));
        assert!(!is_trusted_update_url("http://gitee.com/evil.apk"));
        assert!(!is_trusted_update_url("https://127.0.0.1/evil.apk"));
        assert!(!is_trusted_update_url("https://evil.example.com/update.apk"));
    }

    #[test]
    fn manifest_cache_buster_and_validation_guards() {
        let busted = append_initial_cache_buster(
            "https://gitee.com/hamapiface/dsh-arupa/releases/latest/download/update-manifest.json",
            1700000000123,
        )
        .unwrap();
        assert!(busted.contains("_ts=1700000000123"));
        assert!(is_trusted_update_url(&busted));

        let busted_q = append_initial_cache_buster(
            "https://github.com/ddt2501/dsh-arupa/releases/download/v4.0.0-android-alpha.1/update-manifest.json?foo=1",
            42,
        )
        .unwrap();
        assert!(busted_q.contains("foo=1") && busted_q.contains("_ts=42"));
        assert!(is_trusted_update_url(&busted_q));

        assert!(append_initial_cache_buster("https://evil.example.com/update-manifest.json", 1).is_err());

        let valid_sha = "a".repeat(64);
        let m_higher = serde_json::json!({
            "latestVersionCode": 4000002,
            "latestVersionName": "4.0.1",
            "liteUrl": "https://github.com/ddt2501/dsh-arupa/releases/download/v4.0.1/app.apk",
            "giteeLiteUrl": "https://gitee.com/hamapiface/dsh-arupa/releases/download/v4.0.1/app.apk",
            "liteSha256": valid_sha,
            "liteBytes": 16000000,
            "notes": "fix update refresh",
        });
        let g = validate_update_manifest_value(&m_higher, "gitee", 4000001).unwrap();
        assert!(g.has_update);
        assert_eq!(g.latest_code, 4000002);
        assert!(g.lite_url.starts_with("https://gitee.com/"));

        let h = validate_update_manifest_value(&m_higher, "github", 4000001).unwrap();
        assert!(h.has_update);
        assert!(h.lite_url.starts_with("https://github.com/"));

        let m_same = serde_json::json!({
            "latestVersionCode": 4000001,
            "latestVersionName": "4.0.0-alpha.6",
            "liteUrl": "https://gitee.com/hamapiface/dsh-arupa/releases/download/v4.0.0-android-alpha.1/app.apk",
            "liteSha256": valid_sha,
        });
        let s = validate_update_manifest_value(&m_same, "gitee", 4000001).unwrap();
        assert!(!s.has_update);

        let m_bad_url = serde_json::json!({
            "latestVersionCode": 4000009,
            "latestVersionName": "4.9.9",
            "liteUrl": "https://evil.example.com/evil.apk",
            "liteSha256": valid_sha,
        });
        assert!(validate_update_manifest_value(&m_bad_url, "github", 4000001).is_err());

        let m_bad_sha = serde_json::json!({
            "latestVersionCode": 4000009,
            "latestVersionName": "4.9.9",
            "liteUrl": "https://github.com/ddt2501/dsh-arupa/releases/download/v4.9.9/app.apk",
            "liteSha256": "deadbeef",
        });
        assert!(validate_update_manifest_value(&m_bad_sha, "github", 4000001).is_err());

        let (picked, trust_err, _) = pick_best_manifest([Ok(s), Ok(h)]);
        assert!(trust_err.is_none());
        assert_eq!(picked.unwrap().latest_code, 4000002);
    }
}
