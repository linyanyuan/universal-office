use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine as _;
use chrono::Utc;
use futures_util::StreamExt;
use reqwest::header::{
    HeaderMap, HeaderName, HeaderValue, ACCEPT, AUTHORIZATION, CONTENT_TYPE, USER_AGENT,
};
use reqwest::Method;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as JsonValue};
use tokio_util::sync::CancellationToken;
use tracing::warn;
use url::Url;

use crate::error::{AppError, AppResult};
use crate::secret_vault::SecretVault;
use crate::storage::Storage;

#[cfg(not(target_os = "android"))]
const KEYRING_SERVICE: &str = "com.uoffice.desktop";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProviderConfig {
    pub id: String,
    pub name: String,
    pub protocol: String,
    pub base_url: String,
    #[serde(default)]
    pub models: Vec<String>,
    #[serde(default)]
    pub default_model: String,
    #[serde(default = "default_enabled")]
    pub enabled: bool,
    #[serde(default = "default_mode")]
    pub mode: String,
    #[serde(default)]
    pub headers: HashMap<String, String>,
    #[serde(default = "default_timeout_secs")]
    pub timeout_secs: Option<u64>,
    #[serde(default)]
    pub proxy_url: Option<String>,
}

fn default_enabled() -> bool {
    true
}

fn default_mode() -> String {
    "cloud".to_string()
}

fn default_timeout_secs() -> Option<u64> {
    Some(60)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProviderView {
    pub id: String,
    pub name: String,
    pub protocol: String,
    pub base_url: String,
    pub models: Vec<String>,
    pub default_model: String,
    pub enabled: bool,
    pub mode: String,
    pub headers: HashMap<String, String>,
    pub timeout_secs: Option<u64>,
    pub proxy_url: Option<String>,
    pub has_api_key: bool,
    pub key_storage: String,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchModelsRequest {
    pub provider_id: Option<String>,
    pub protocol: String,
    pub base_url: String,
    pub api_key: Option<String>,
    pub headers: Option<HashMap<String, String>>,
    pub proxy_url: Option<String>,
    pub timeout_secs: Option<u64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchedModelInfo {
    pub id: String,
    pub name: Option<String>,
    pub owned_by: Option<String>,
    pub context_window: Option<u64>,
    pub size_label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FetchModelsResult {
    pub models: Vec<FetchedModelInfo>,
    pub source: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestConnectionRequest {
    pub provider_id: Option<String>,
    pub protocol: String,
    pub base_url: String,
    pub model_id: String,
    pub api_key: Option<String>,
    pub headers: Option<HashMap<String, String>>,
    pub proxy_url: Option<String>,
    pub timeout_secs: Option<u64>,
    pub check_tools: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TestConnectionResult {
    pub ok: bool,
    pub latency_ms: u64,
    pub status_code: Option<u16>,
    pub message: String,
    pub reply_preview: Option<String>,
    pub supports_tools: Option<bool>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum StreamEvent {
    #[serde(rename_all = "camelCase")]
    Chunk { request_id: String, data: String },
    #[serde(rename_all = "camelCase")]
    Done { request_id: String },
    #[serde(rename_all = "camelCase")]
    Error {
        request_id: String,
        code: String,
        message: String,
    },
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalProviderDiscovery {
    pub kind: String, // "ollama" | "lmstudio"
    pub name: String,
    pub base_url: String,
    pub online: bool,
    pub version: Option<String>,
    pub models: Vec<FetchedModelInfo>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HttpProxyResponse {
    pub status: u16,
    pub headers: HashMap<String, String>,
    pub body: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub final_url: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub body_base64: Option<String>,
}

#[derive(Debug, Clone, Default)]
pub struct HttpProxyOptions {
    pub body_base64: Option<String>,
    pub follow_redirects: bool,
    pub timeout_ms: Option<u64>,
    pub return_bytes: bool,
}

const DEFAULT_PROXY_USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MAX_PROXY_RESPONSE_BYTES: usize = 16 * 1024 * 1024;

#[derive(Debug)]
pub struct LlmProxy {
    storage: Arc<Storage>,
    client: reqwest::Client,
    active_requests: Arc<Mutex<HashMap<String, CancellationToken>>>,
    fallback_keys: Mutex<HashMap<String, String>>,
    #[allow(dead_code)]
    secret_vault: Arc<SecretVault>,
    use_os_keyring: bool,
}

struct ActiveRequestGuard {
    active_requests: Arc<Mutex<HashMap<String, CancellationToken>>>,
    request_id: String,
}

impl Drop for ActiveRequestGuard {
    fn drop(&mut self) {
        if let Ok(mut map) = self.active_requests.lock() {
            map.remove(&self.request_id);
        }
    }
}

impl LlmProxy {
    pub fn new(storage: Arc<Storage>) -> AppResult<Self> {
        Self::with_keyring_enabled(storage, true)
    }

    pub fn with_keyring_enabled(storage: Arc<Storage>, use_os_keyring: bool) -> AppResult<Self> {
        let secret_vault = Arc::new(SecretVault::new(storage.app_data_dir().to_path_buf()));
        Self::with_secret_vault(storage, secret_vault, use_os_keyring)
    }

    pub fn with_secret_vault(
        storage: Arc<Storage>,
        secret_vault: Arc<SecretVault>,
        use_os_keyring: bool,
    ) -> AppResult<Self> {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(20))
            .build()?;

        Ok(Self {
            storage,
            client,
            active_requests: Arc::new(Mutex::new(HashMap::new())),
            fallback_keys: Mutex::new(HashMap::new()),
            secret_vault,
            use_os_keyring,
        })
    }

    pub fn save_provider(
        &self,
        provider: &AiProviderConfig,
        api_key: Option<&str>,
        clear_api_key: bool,
    ) -> AppResult<()> {
        validate_provider_config(provider)?;

        let models_json = serde_json::to_string(&provider.models)?;
        let headers_json = serde_json::to_string(&provider.headers)?;
        let mode = normalize_mode_for_protocol(&provider.mode, &provider.protocol);
        let timeout_secs = provider.timeout_secs.unwrap_or(60) as i64;
        let proxy_url = normalize_optional_str(provider.proxy_url.as_deref());
        let now = Utc::now().timestamp_millis();

        self.storage.with_main_db(|conn| {
            conn.execute(
                "INSERT INTO ai_providers (
                    id, name, protocol, base_url, models_json, default_model,
                    enabled, mode, headers_json, timeout_secs, proxy_url, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)
                 ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name,
                    protocol = excluded.protocol,
                    base_url = excluded.base_url,
                    models_json = excluded.models_json,
                    default_model = excluded.default_model,
                    enabled = excluded.enabled,
                    mode = excluded.mode,
                    headers_json = excluded.headers_json,
                    timeout_secs = excluded.timeout_secs,
                    proxy_url = excluded.proxy_url,
                    updated_at = excluded.updated_at",
                params![
                    provider.id.trim(),
                    provider.name.trim(),
                    &provider.protocol,
                    provider.base_url.trim(),
                    &models_json,
                    provider.default_model.trim(),
                    if provider.enabled { 1 } else { 0 },
                    mode,
                    &headers_json,
                    timeout_secs,
                    &proxy_url,
                    now
                ],
            )?;
            Ok(())
        })?;

        if clear_api_key {
            self.delete_api_key(provider.id.trim())?;
        } else if let Some(key) = api_key {
            let trimmed = key.trim();
            if !trimmed.is_empty() {
                self.store_api_key(provider.id.trim(), trimmed)?;
            }
        }

        Ok(())
    }

    pub fn delete_provider(&self, provider_id: &str) -> AppResult<()> {
        let id = provider_id.trim();
        if id.is_empty() {
            return Err(AppError::Validation("Provider id cannot be empty".into()));
        }

        self.storage.with_main_db(|conn| {
            conn.execute("DELETE FROM ai_providers WHERE id = ?1", params![id])?;
            Ok(())
        })?;

        self.delete_api_key(id)?;
        Ok(())
    }

    pub fn list_providers(&self) -> AppResult<Vec<AiProviderView>> {
        let rows = self.storage.with_main_db(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, name, protocol, base_url, models_json, default_model,
                        enabled, mode, headers_json, timeout_secs, proxy_url, updated_at
                 FROM ai_providers
                 ORDER BY updated_at DESC, id ASC",
            )?;
            let mut rows = stmt.query([])?;
            let mut out = Vec::new();
            while let Some(row) = rows.next()? {
                let id: String = row.get(0)?;
                let models_json: String = row.get(4)?;
                let models: Vec<String> = serde_json::from_str(&models_json).unwrap_or_default();
                let headers_json: String = row.get(8)?;
                let headers: HashMap<String, String> =
                    serde_json::from_str(&headers_json).unwrap_or_default();
                let timeout_raw: Option<i64> = row.get(9)?;
                let timeout_secs = timeout_raw.and_then(|v| u64::try_from(v).ok());
                out.push((
                    id,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                    models,
                    row.get::<_, String>(5)?,
                    row.get::<_, i64>(6)? != 0,
                    row.get::<_, String>(7)?,
                    headers,
                    timeout_secs,
                    row.get::<_, Option<String>>(10)?,
                    row.get::<_, i64>(11)?,
                ));
            }
            Ok(out)
        })?;

        let mut views = Vec::with_capacity(rows.len());
        for (
            id,
            name,
            protocol,
            base_url,
            models,
            default_model,
            enabled,
            mode,
            headers,
            timeout_secs,
            proxy_url,
            updated_at,
        ) in rows
        {
            let (has_api_key, key_storage) = if crate::cli_agent::is_cli_protocol(&protocol) {
                (false, "none".to_string())
            } else {
                self.inspect_api_key(&id)
            };
            views.push(AiProviderView {
                id,
                name,
                protocol,
                base_url,
                models,
                default_model,
                enabled,
                mode,
                headers,
                timeout_secs,
                proxy_url,
                has_api_key,
                key_storage,
                updated_at,
            });
        }
        Ok(views)
    }

    pub async fn discover_local_providers(&self) -> AppResult<Vec<LocalProviderDiscovery>> {
        let client = build_direct_http_client(Some(3))?;
        let (ollama, lmstudio) = tokio::join!(
            probe_ollama_local(&client),
            probe_lmstudio_local(&client),
        );
        Ok(vec![ollama, lmstudio])
    }

    pub async fn fetch_models(&self, req: FetchModelsRequest) -> AppResult<FetchModelsResult> {
        validate_protocol(&req.protocol)?;
        if crate::cli_agent::is_cli_protocol(&req.protocol) {
            return crate::cli_agent::fetch_cli_models(&req.protocol, &req.base_url).await;
        }
        if req.base_url.trim().is_empty() {
            return Err(AppError::Validation("base_url cannot be empty".into()));
        }

        let stored = match req.provider_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(pid) => self.get_provider(pid)?,
            None => None,
        };

        let api_key = self.resolve_effective_api_key(req.api_key.as_deref(), req.provider_id.as_deref())?;
        let effective_headers = req
            .headers
            .as_ref()
            .or_else(|| stored.as_ref().map(|p| &p.headers));
        let effective_proxy = req
            .proxy_url
            .as_deref()
            .or_else(|| stored.as_ref().and_then(|p| p.proxy_url.as_deref()));
        let effective_timeout = req
            .timeout_secs
            .or_else(|| stored.as_ref().and_then(|p| p.timeout_secs))
            .or(Some(30));

        let client = build_http_client(effective_timeout, effective_proxy)?;

        match req.protocol.as_str() {
            "openai_compatible" => {
                if is_ollama_base_url(&req.base_url) {
                    if let Ok(ollama_models) =
                        fetch_ollama_tags(&client, &req.base_url, effective_headers).await
                    {
                        if !ollama_models.is_empty() {
                            return Ok(FetchModelsResult {
                                models: dedupe_and_sort_models(ollama_models),
                                source: "ollama_tags".into(),
                            });
                        }
                    }
                }

                let target_url = resolve_endpoint_url(&req.base_url, "/models")?;
                let mut headers = HeaderMap::new();
                headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
                apply_protocol_headers(
                    &mut headers,
                    "openai_compatible",
                    api_key.as_deref(),
                    effective_headers,
                )?;

                let resp = client
                    .get(target_url)
                    .headers(headers)
                    .send()
                    .await
                    .map_err(|e| AppError::Network(diagnose_network_error(&e)))?;
                let status = resp.status();
                let body = resp.text().await.unwrap_or_default();
                if !status.is_success() {
                    return Err(AppError::Network(diagnose_http_error(
                        status.as_u16(),
                        &body,
                    )));
                }

                let json_val: JsonValue = serde_json::from_str(&body).map_err(|e| {
                    AppError::Network(format!("模型列表响应 JSON 解析失败：{e}"))
                })?;
                let models = parse_openai_models(&json_val);
                Ok(FetchModelsResult {
                    models: dedupe_and_sort_models(models),
                    source: "openai_models".into(),
                })
            }
            "google" => {
                let mut target_url = resolve_endpoint_url(&req.base_url, "/models")?;
                let has_page_size = target_url.query_pairs().any(|(k, _)| k == "pageSize");
                if !has_page_size {
                    target_url.query_pairs_mut().append_pair("pageSize", "200");
                }

                let mut headers = HeaderMap::new();
                headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
                apply_protocol_headers(
                    &mut headers,
                    "google",
                    api_key.as_deref(),
                    effective_headers,
                )?;

                let resp = client
                    .get(target_url)
                    .headers(headers)
                    .send()
                    .await
                    .map_err(|e| AppError::Network(diagnose_network_error(&e)))?;
                let status = resp.status();
                let body = resp.text().await.unwrap_or_default();
                if !status.is_success() {
                    return Err(AppError::Network(diagnose_http_error(
                        status.as_u16(),
                        &body,
                    )));
                }

                let json_val: JsonValue = serde_json::from_str(&body).map_err(|e| {
                    AppError::Network(format!("Google 模型列表响应 JSON 解析失败：{e}"))
                })?;
                let models = parse_google_models(&json_val);
                Ok(FetchModelsResult {
                    models: dedupe_and_sort_models(models),
                    source: "google_models".into(),
                })
            }
            "anthropic" => {
                let target_url = resolve_endpoint_url(&req.base_url, "/models")?;
                let mut headers = HeaderMap::new();
                headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
                apply_protocol_headers(
                    &mut headers,
                    "anthropic",
                    api_key.as_deref(),
                    effective_headers,
                )?;

                let resp = client
                    .get(target_url)
                    .headers(headers)
                    .send()
                    .await
                    .map_err(|e| AppError::Network(diagnose_network_error(&e)))?;
                let status = resp.status();
                let body = resp.text().await.unwrap_or_default();
                if !status.is_success() {
                    return Err(AppError::Network(diagnose_http_error(
                        status.as_u16(),
                        &body,
                    )));
                }

                let json_val: JsonValue = serde_json::from_str(&body).map_err(|e| {
                    AppError::Network(format!("Anthropic 模型列表响应 JSON 解析失败：{e}"))
                })?;
                let models = parse_anthropic_models(&json_val);
                Ok(FetchModelsResult {
                    models: dedupe_and_sort_models(models),
                    source: "anthropic_models".into(),
                })
            }
            _ => Err(AppError::Validation(format!(
                "Unsupported AI provider protocol: '{}'",
                req.protocol
            ))),
        }
    }

    pub async fn test_connection(
        &self,
        req: TestConnectionRequest,
    ) -> AppResult<TestConnectionResult> {
        validate_protocol(&req.protocol)?;
        if crate::cli_agent::is_cli_protocol(&req.protocol) {
            let stored = match req
                .provider_id
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
            {
                Some(pid) => self.get_provider(pid)?,
                None => None,
            };
            let effective_headers = req
                .headers
                .as_ref()
                .or_else(|| stored.as_ref().map(|p| &p.headers));
            let effective_proxy = req
                .proxy_url
                .as_deref()
                .or_else(|| stored.as_ref().and_then(|p| p.proxy_url.as_deref()));
            let effective_timeout = req
                .timeout_secs
                .or_else(|| stored.as_ref().and_then(|p| p.timeout_secs))
                .or(Some(30));
            return crate::cli_agent::test_cli_connection(
                &req.protocol,
                &req.base_url,
                req.model_id.trim(),
                effective_timeout,
                effective_proxy,
                effective_headers,
            )
            .await;
        }
        if req.base_url.trim().is_empty() {
            return Err(AppError::Validation("base_url cannot be empty".into()));
        }
        let model_id = req.model_id.trim();
        if model_id.is_empty() {
            return Err(AppError::Validation("model_id cannot be empty".into()));
        }

        let stored = match req.provider_id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            Some(pid) => self.get_provider(pid)?,
            None => None,
        };

        let api_key =
            self.resolve_effective_api_key(req.api_key.as_deref(), req.provider_id.as_deref())?;
        let effective_headers = req
            .headers
            .as_ref()
            .or_else(|| stored.as_ref().map(|p| &p.headers));
        let effective_proxy = req
            .proxy_url
            .as_deref()
            .or_else(|| stored.as_ref().and_then(|p| p.proxy_url.as_deref()));
        let effective_timeout = req
            .timeout_secs
            .or_else(|| stored.as_ref().and_then(|p| p.timeout_secs))
            .or(Some(30));

        let client = build_http_client(effective_timeout, effective_proxy)?;

        let mut headers = HeaderMap::new();
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
        headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
        apply_protocol_headers(
            &mut headers,
            &req.protocol,
            api_key.as_deref(),
            effective_headers,
        )?;

        let (target_url, primary_body) = match req.protocol.as_str() {
            "openai_compatible" => (
                resolve_endpoint_url(&req.base_url, "/chat/completions")?,
                json!({
                    "model": model_id,
                    "messages": [{ "role": "user", "content": "Reply with OK" }],
                    "max_tokens": 8,
                    "stream": false
                }),
            ),
            "anthropic" => (
                resolve_endpoint_url(&req.base_url, "/messages")?,
                json!({
                    "model": model_id,
                    "max_tokens": 8,
                    "messages": [{ "role": "user", "content": "Reply with OK" }]
                }),
            ),
            "google" => {
                let clean_model = model_id.trim_start_matches("models/");
                (
                    resolve_endpoint_url(
                        &req.base_url,
                        &format!("/models/{clean_model}:generateContent"),
                    )?,
                    json!({
                        "contents": [{ "role": "user", "parts": [{ "text": "Reply with OK" }] }],
                        "generationConfig": { "maxOutputTokens": 8 }
                    }),
                )
            }
            _ => {
                return Err(AppError::Validation(format!(
                    "Unsupported AI provider protocol: '{}'",
                    req.protocol
                )));
            }
        };

        let started = Instant::now();
        let mut used_max_completion_tokens = false;

        let first_resp = match client
            .post(target_url.clone())
            .headers(headers.clone())
            .json(&primary_body)
            .send()
            .await
        {
            Ok(resp) => resp,
            Err(err) => {
                return Ok(TestConnectionResult {
                    ok: false,
                    latency_ms: started.elapsed().as_millis() as u64,
                    status_code: None,
                    message: diagnose_network_error(&err),
                    reply_preview: None,
                    supports_tools: None,
                });
            }
        };

        let mut status = first_resp.status();
        let mut resp_text = first_resp.text().await.unwrap_or_default();

        // Retry with max_completion_tokens for newer OpenAI reasoning models (o1/o3/gpt-5 etc.)
        if req.protocol == "openai_compatible"
            && status.as_u16() == 400
            && resp_text.contains("max_completion_tokens")
        {
            used_max_completion_tokens = true;
            let retry_body = json!({
                "model": model_id,
                "messages": [{ "role": "user", "content": "Reply with OK" }],
                "max_completion_tokens": 16,
                "stream": false
            });
            match client
                .post(target_url.clone())
                .headers(headers.clone())
                .json(&retry_body)
                .send()
                .await
            {
                Ok(resp) => {
                    status = resp.status();
                    resp_text = resp.text().await.unwrap_or_default();
                }
                Err(err) => {
                    return Ok(TestConnectionResult {
                        ok: false,
                        latency_ms: started.elapsed().as_millis() as u64,
                        status_code: None,
                        message: diagnose_network_error(&err),
                        reply_preview: None,
                        supports_tools: None,
                    });
                }
            }
        }

        let latency_ms = started.elapsed().as_millis() as u64;
        if !status.is_success() {
            return Ok(TestConnectionResult {
                ok: false,
                latency_ms,
                status_code: Some(status.as_u16()),
                message: diagnose_http_error(status.as_u16(), &resp_text),
                reply_preview: None,
                supports_tools: None,
            });
        }

        let reply_preview = extract_reply_preview(&req.protocol, &resp_text);

        let supports_tools = if req.check_tools == Some(true) {
            let probe_body = build_tool_probe_body(
                &req.protocol,
                model_id,
                used_max_completion_tokens,
            );
            let probe_ok = match client
                .post(target_url)
                .headers(headers)
                .json(&probe_body)
                .send()
                .await
            {
                Ok(resp) => resp.status().is_success(),
                Err(_) => false,
            };
            Some(probe_ok)
        } else {
            None
        };

        Ok(TestConnectionResult {
            ok: true,
            latency_ms,
            status_code: Some(status.as_u16()),
            message: format!("连接成功（{latency_ms} ms）"),
            reply_preview,
            supports_tools,
        })
    }

    pub async fn stream_request<F>(
        &self,
        request_id: String,
        provider_id: &str,
        endpoint_path: &str,
        body: JsonValue,
        mut on_event: F,
    ) -> AppResult<()>
    where
        F: FnMut(StreamEvent) + Send,
    {
        if request_id.trim().is_empty() {
            return Err(AppError::Validation("request_id cannot be empty".into()));
        }

        let provider = self.get_provider(provider_id)?.ok_or_else(|| {
            AppError::NotFound(format!("AI provider not found: {provider_id}"))
        })?;
        if !provider.enabled {
            return Err(AppError::PermissionDenied(format!(
                "AI provider '{provider_id}' is disabled"
            )));
        }

        let token = CancellationToken::new();
        {
            let mut map = self
                .active_requests
                .lock()
                .map_err(|_| AppError::Internal("Active requests lock poisoned".into()))?;
            map.insert(request_id.clone(), token.clone());
        }
        let _guard = ActiveRequestGuard {
            active_requests: Arc::clone(&self.active_requests),
            request_id: request_id.clone(),
        };

        if crate::cli_agent::is_cli_protocol(&provider.protocol) {
            return crate::cli_agent::stream_cli_request(
                request_id, &provider, body, token, on_event,
            )
            .await;
        }

        let target_url = resolve_endpoint_url(&provider.base_url, endpoint_path)?;
        let api_key = self.load_api_key(provider_id)?;

        let http_client = if provider
            .proxy_url
            .as_deref()
            .is_some_and(|p| !p.trim().is_empty())
            || provider.timeout_secs.is_some_and(|t| t != 60)
        {
            build_streaming_http_client(provider.timeout_secs, provider.proxy_url.as_deref())?
        } else {
            self.client.clone()
        };

        let mut headers = HeaderMap::new();
        headers.insert(CONTENT_TYPE, HeaderValue::from_static("application/json"));
        headers.insert(ACCEPT, HeaderValue::from_static("text/event-stream"));
        apply_protocol_headers(
            &mut headers,
            &provider.protocol,
            api_key.as_deref(),
            Some(&provider.headers),
        )?;

        let mut current_body = body;
        let mut response_opt = None;
        for attempt in 0..3u8 {
            let req_fut = http_client
                .post(target_url.clone())
                .headers(headers.clone())
                .json(&current_body)
                .send();

            let resp = tokio::select! {
                _ = token.cancelled() => {
                    on_event(StreamEvent::Error {
                        request_id,
                        code: "CANCELLED".into(),
                        message: "Request aborted by user".into(),
                    });
                    return Err(AppError::Cancelled);
                }
                res = req_fut => res.map_err(|e| {
                    let err = AppError::Network(diagnose_network_error(&e));
                    on_event(StreamEvent::Error {
                        request_id: request_id.clone(),
                        code: err.code().into(),
                        message: err.to_string(),
                    });
                    err
                })?,
            };

            let status = resp.status();
            if status.is_success() {
                response_opt = Some(resp);
                break;
            }

            let err_body = resp.text().await.unwrap_or_default();
            // Auto-downgrade incompatible OpenAI-compatible request fields on HTTP 400
            if attempt < 2
                && provider.protocol == "openai_compatible"
                && status.as_u16() == 400
                && adjust_openai_body_for_400(&mut current_body, &err_body)
            {
                warn!(
                    provider_id,
                    attempt,
                    "Adjusted OpenAI-compatible stream payload after HTTP 400; retrying"
                );
                continue;
            }

            let msg = diagnose_http_error(status.as_u16(), &err_body);
            on_event(StreamEvent::Error {
                request_id,
                code: "NETWORK_ERROR".into(),
                message: msg.clone(),
            });
            return Err(AppError::Network(msg));
        }

        let Some(response) = response_opt else {
            let msg = "请求上游模型失败".to_string();
            on_event(StreamEvent::Error {
                request_id,
                code: "NETWORK_ERROR".into(),
                message: msg.clone(),
            });
            return Err(AppError::Network(msg));
        };

        let mut stream = response.bytes_stream();
        let mut pending_utf8: Vec<u8> = Vec::new();

        loop {
            let next_chunk = tokio::select! {
                _ = token.cancelled() => {
                    on_event(StreamEvent::Error {
                        request_id,
                        code: "CANCELLED".into(),
                        message: "Request aborted by user".into(),
                    });
                    return Err(AppError::Cancelled);
                }
                item = stream.next() => item,
            };

            match next_chunk {
                Some(Ok(bytes)) => {
                    pending_utf8.extend_from_slice(&bytes);
                    let valid_text = drain_valid_utf8(&mut pending_utf8);
                    if !valid_text.is_empty() {
                        on_event(StreamEvent::Chunk {
                            request_id: request_id.clone(),
                            data: valid_text,
                        });
                    }
                }
                Some(Err(err)) => {
                    let msg = format!("Stream read error: {err}");
                    on_event(StreamEvent::Error {
                        request_id,
                        code: "NETWORK_ERROR".into(),
                        message: msg.clone(),
                    });
                    return Err(AppError::Network(msg));
                }
                None => {
                    if !pending_utf8.is_empty() {
                        let tail = String::from_utf8_lossy(&pending_utf8).into_owned();
                        pending_utf8.clear();
                        if !tail.is_empty() {
                            on_event(StreamEvent::Chunk {
                                request_id: request_id.clone(),
                                data: tail,
                            });
                        }
                    }
                    on_event(StreamEvent::Done { request_id });
                    return Ok(());
                }
            }
        }
    }

    pub fn abort_request(&self, request_id: &str) -> AppResult<()> {
        let map = self
            .active_requests
            .lock()
            .map_err(|_| AppError::Internal("Active requests lock poisoned".into()))?;
        if let Some(token) = map.get(request_id) {
            token.cancel();
        }
        Ok(())
    }

    pub async fn proxy_fetch(
        &self,
        url: &str,
        method: &str,
        headers: Option<HashMap<String, String>>,
        body: Option<String>,
    ) -> AppResult<HttpProxyResponse> {
        self.proxy_fetch_once(url, method, headers, body, &HttpProxyOptions::default())
            .await
    }

    pub async fn proxy_fetch_once(
        &self,
        url: &str,
        method: &str,
        headers: Option<HashMap<String, String>>,
        body: Option<String>,
        options: &HttpProxyOptions,
    ) -> AppResult<HttpProxyResponse> {
        let parsed = Url::parse(url)?;
        if !matches!(parsed.scheme(), "http" | "https") {
            return Err(AppError::Validation(format!(
                "Unsupported URL scheme: {}",
                parsed.scheme()
            )));
        }

        let http_method = Method::from_bytes(method.trim().to_ascii_uppercase().as_bytes())
            .map_err(|_| AppError::Validation(format!("Invalid HTTP method: {method}")))?;

        // Single-hop execution: redirects are explicitly disabled here so callers
        // (e.g. `OfficeCore::net_proxy_fetch_with_options`) can validate per-hop
        // `has_net_permission` allowlists and strip cross-origin credentials.
        // Loopback requests always bypass any system proxy.
        let is_loopback = parsed
            .host_str()
            .map(|h| {
                let lower = h.to_ascii_lowercase();
                matches!(lower.as_str(), "127.0.0.1" | "localhost" | "::1" | "[::1]")
            })
            .unwrap_or(false);
        let timeout_ms = options.timeout_ms.unwrap_or(15_000).clamp(1_000, 30_000);
        let client = build_http_client_no_redirect(30, is_loopback)?;
        let mut req_builder = client
            .request(http_method, parsed.clone())
            .timeout(Duration::from_millis(timeout_ms));

        let mut hmap = HeaderMap::new();
        let mut has_user_agent = false;
        if let Some(hdrs) = headers {
            for (k, v) in hdrs {
                let name = HeaderName::from_bytes(k.as_bytes()).map_err(|_| {
                    AppError::Validation(format!("Invalid HTTP header name: {k}"))
                })?;
                let val = HeaderValue::from_str(&v).map_err(|_| {
                    AppError::Validation(format!("Invalid HTTP header value for {k}"))
                })?;
                if name == USER_AGENT {
                    has_user_agent = true;
                }
                hmap.insert(name, val);
            }
        }
        if !has_user_agent {
            hmap.insert(USER_AGENT, HeaderValue::from_static(DEFAULT_PROXY_USER_AGENT));
        }
        req_builder = req_builder.headers(hmap);

        if let Some(ref b64) = options.body_base64 {
            let decoded = BASE64_STANDARD
                .decode(b64.trim())
                .map_err(|e| AppError::Validation(format!("Invalid bodyBase64 payload: {e}")))?;
            req_builder = req_builder.body(decoded);
        } else if let Some(b) = body {
            req_builder = req_builder.body(b);
        }

        let resp = req_builder.send().await?;
        let status = resp.status().as_u16();
        let mut out_headers: HashMap<String, String> = HashMap::new();
        for (k, v) in resp.headers() {
            if let Ok(val_str) = v.to_str() {
                let key = k.as_str().to_ascii_lowercase();
                if key == "set-cookie" {
                    out_headers
                        .entry(key)
                        .and_modify(|existing| {
                            existing.push('\n');
                            existing.push_str(val_str);
                        })
                        .or_insert_with(|| val_str.to_string());
                } else {
                    out_headers.insert(key, val_str.to_string());
                }
            }
        }

        if let Some(len) = resp.content_length() {
            if len > MAX_PROXY_RESPONSE_BYTES as u64 {
                return Err(AppError::Network(format!(
                    "HTTP proxy response exceeds maximum size ({MAX_PROXY_RESPONSE_BYTES} bytes)"
                )));
            }
        }
        let mut raw_bytes = Vec::new();
        let mut stream = resp.bytes_stream();
        while let Some(chunk) = stream.next().await {
            let chunk = chunk?;
            if raw_bytes.len().saturating_add(chunk.len()) > MAX_PROXY_RESPONSE_BYTES {
                return Err(AppError::Network(format!(
                    "HTTP proxy response exceeds maximum size ({MAX_PROXY_RESPONSE_BYTES} bytes)"
                )));
            }
            raw_bytes.extend_from_slice(&chunk);
        }

        let (resp_body, body_base64) = match std::str::from_utf8(&raw_bytes) {
            Ok(valid_utf8) => (
                valid_utf8.to_owned(),
                if options.return_bytes {
                    Some(BASE64_STANDARD.encode(&raw_bytes))
                } else {
                    None
                },
            ),
            Err(_) => (
                String::from_utf8_lossy(&raw_bytes).into_owned(),
                Some(BASE64_STANDARD.encode(&raw_bytes)),
            ),
        };

        Ok(HttpProxyResponse {
            status,
            headers: out_headers,
            body: resp_body,
            final_url: Some(parsed.to_string()),
            body_base64,
        })
    }

    fn get_provider(&self, provider_id: &str) -> AppResult<Option<AiProviderConfig>> {
        self.storage.with_main_db(|conn| {
            let row = conn
                .query_row(
                    "SELECT id, name, protocol, base_url, models_json, default_model,
                            enabled, mode, headers_json, timeout_secs, proxy_url
                     FROM ai_providers WHERE id = ?1",
                    params![provider_id],
                    |row| {
                        let models_json: String = row.get(4)?;
                        let headers_json: String = row.get(8)?;
                        let timeout_raw: Option<i64> = row.get(9)?;
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, String>(2)?,
                            row.get::<_, String>(3)?,
                            models_json,
                            row.get::<_, String>(5)?,
                            row.get::<_, i64>(6)? != 0,
                            row.get::<_, String>(7)?,
                            headers_json,
                            timeout_raw.and_then(|v| u64::try_from(v).ok()),
                            row.get::<_, Option<String>>(10)?,
                        ))
                    },
                )
                .optional()?;

            match row {
                Some((
                    id,
                    name,
                    protocol,
                    base_url,
                    models_json,
                    default_model,
                    enabled,
                    mode,
                    headers_json,
                    timeout_secs,
                    proxy_url,
                )) => {
                    let models = serde_json::from_str(&models_json).unwrap_or_default();
                    let headers = serde_json::from_str(&headers_json).unwrap_or_default();
                    Ok(Some(AiProviderConfig {
                        id,
                        name,
                        protocol,
                        base_url,
                        models,
                        default_model,
                        enabled,
                        mode,
                        headers,
                        timeout_secs,
                        proxy_url,
                    }))
                }
                None => Ok(None),
            }
        })
    }

    fn resolve_effective_api_key(
        &self,
        inline_key: Option<&str>,
        provider_id: Option<&str>,
    ) -> AppResult<Option<String>> {
        if let Some(k) = inline_key.map(str::trim).filter(|s| !s.is_empty()) {
            return Ok(Some(k.to_string()));
        }
        if let Some(pid) = provider_id.map(str::trim).filter(|s| !s.is_empty()) {
            return self.load_api_key(pid);
        }
        Ok(None)
    }

    #[cfg(not(target_os = "android"))]
    fn keyring_account(provider_id: &str) -> String {
        format!("ai_provider:{provider_id}")
    }

    #[cfg(target_os = "android")]
    fn vault_key(provider_id: &str) -> String {
        format!("llm:ai_provider:{provider_id}")
    }

    fn store_api_key(&self, provider_id: &str, api_key: &str) -> AppResult<()> {
        if self.use_os_keyring {
            #[cfg(not(target_os = "android"))]
            {
                match keyring::Entry::new(KEYRING_SERVICE, &Self::keyring_account(provider_id)) {
                    Ok(entry) => match entry.set_password(api_key) {
                        Ok(()) => {
                            if let Ok(mut fallback) = self.fallback_keys.lock() {
                                fallback.remove(provider_id);
                            }
                            return Ok(());
                        }
                        Err(err) => {
                            warn!(
                                provider_id,
                                error = %err,
                                "OS keyring unavailable; falling back to in-memory secret store"
                            );
                        }
                    },
                    Err(err) => {
                        warn!(
                            provider_id,
                            error = %err,
                            "OS keyring entry init failed; falling back to in-memory secret store"
                        );
                    }
                }
            }

            #[cfg(target_os = "android")]
            {
                match self
                    .secret_vault
                    .set(&Self::vault_key(provider_id), api_key)
                {
                    Ok(()) => {
                        if let Ok(mut fallback) = self.fallback_keys.lock() {
                            fallback.remove(provider_id);
                        }
                        return Ok(());
                    }
                    Err(err) => {
                        warn!(
                            provider_id,
                            error = %err,
                            "Android secret vault unavailable; falling back to in-memory secret store"
                        );
                    }
                }
            }
        }

        let mut fallback = self
            .fallback_keys
            .lock()
            .map_err(|_| AppError::Internal("Fallback key store lock poisoned".into()))?;
        fallback.insert(provider_id.to_string(), api_key.to_string());
        Ok(())
    }

    fn delete_api_key(&self, provider_id: &str) -> AppResult<()> {
        if self.use_os_keyring {
            #[cfg(not(target_os = "android"))]
            {
                if let Ok(entry) =
                    keyring::Entry::new(KEYRING_SERVICE, &Self::keyring_account(provider_id))
                {
                    let _ = entry.delete_credential();
                }
            }

            #[cfg(target_os = "android")]
            {
                if let Err(err) = self.secret_vault.delete(&Self::vault_key(provider_id)) {
                    warn!(
                        provider_id,
                        error = %err,
                        "Failed deleting API key from Android secret vault"
                    );
                }
            }
        }
        let mut fallback = self
            .fallback_keys
            .lock()
            .map_err(|_| AppError::Internal("Fallback key store lock poisoned".into()))?;
        fallback.remove(provider_id);
        Ok(())
    }

    fn load_api_key(&self, provider_id: &str) -> AppResult<Option<String>> {
        if let Ok(fallback) = self.fallback_keys.lock() {
            if let Some(val) = fallback.get(provider_id) {
                return Ok(Some(val.clone()));
            }
        }

        if self.use_os_keyring {
            #[cfg(not(target_os = "android"))]
            {
                match keyring::Entry::new(KEYRING_SERVICE, &Self::keyring_account(provider_id)) {
                    Ok(entry) => match entry.get_password() {
                        Ok(secret) if !secret.is_empty() => return Ok(Some(secret)),
                        Ok(_) => return Ok(None),
                        Err(keyring::Error::NoEntry) => return Ok(None),
                        Err(err) => {
                            warn!(
                                provider_id,
                                error = %err,
                                "Failed reading OS keyring; checking fallback only"
                            );
                        }
                    },
                    Err(err) => {
                        warn!(provider_id, error = %err, "Failed opening OS keyring entry");
                    }
                }
            }

            #[cfg(target_os = "android")]
            {
                match self.secret_vault.get(&Self::vault_key(provider_id)) {
                    Ok(Some(secret)) if !secret.is_empty() => return Ok(Some(secret)),
                    Ok(_) => return Ok(None),
                    Err(err) => {
                        warn!(
                            provider_id,
                            error = %err,
                            "Failed reading Android secret vault; checking fallback only"
                        );
                    }
                }
            }
        }

        Ok(None)
    }

    pub(crate) fn export_provider_secrets(
        &self,
        provider_ids: &[String],
    ) -> AppResult<HashMap<String, String>> {
        let mut out = HashMap::new();
        for pid in provider_ids {
            let trimmed = pid.trim();
            if trimmed.is_empty() {
                continue;
            }
            if let Some(secret) = self.load_api_key(trimmed)? {
                if !secret.is_empty() {
                    out.insert(trimmed.to_string(), secret);
                }
            }
        }
        Ok(out)
    }

    pub(crate) fn import_provider_secret(&self, provider_id: &str, api_key: &str) -> AppResult<()> {
        let pid = provider_id.trim();
        let key = api_key.trim();
        if pid.is_empty() || key.is_empty() {
            return Ok(());
        }
        self.store_api_key(pid, key)
    }

    pub(crate) fn delete_provider_secret(&self, provider_id: &str) -> AppResult<()> {
        let pid = provider_id.trim();
        if pid.is_empty() {
            return Ok(());
        }
        self.delete_api_key(pid)
    }

    fn inspect_api_key(&self, provider_id: &str) -> (bool, String) {
        if let Ok(fallback) = self.fallback_keys.lock() {
            if let Some(val) = fallback.get(provider_id) {
                if !val.is_empty() {
                    return (true, "memory".to_string());
                }
            }
        }

        if self.use_os_keyring {
            #[cfg(not(target_os = "android"))]
            {
                if let Ok(entry) =
                    keyring::Entry::new(KEYRING_SERVICE, &Self::keyring_account(provider_id))
                {
                    if let Ok(secret) = entry.get_password() {
                        if !secret.is_empty() {
                            return (true, "keyring".to_string());
                        }
                    }
                }
            }

            #[cfg(target_os = "android")]
            {
                if let Ok(Some(secret)) = self.secret_vault.get(&Self::vault_key(provider_id)) {
                    if !secret.is_empty() {
                        return (true, "android-vault".to_string());
                    }
                }
            }
        }

        (false, "none".to_string())
    }
}

/// Resolves a provider base URL and endpoint path cleanly.
///
/// - If `base_url` ends with `#`, strips `#` and treats it as a verbatim endpoint URL.
///   When `endpoint_path` is `/models` and the verbatim URL ends with `/chat/completions`,
///   replaces the suffix with `/models`.
/// - Otherwise trims trailing `/`, avoids duplicating `/chat/completions` or identical suffixes,
///   and joins cleanly.
pub fn resolve_endpoint_url(base_url: &str, endpoint_path: &str) -> AppResult<Url> {
    let base_trimmed = base_url.trim();
    if base_trimmed.is_empty() {
        return Err(AppError::Validation("base_url cannot be empty".into()));
    }

    let endpoint_trimmed = endpoint_path.trim();
    let endpoint_norm = endpoint_trimmed.trim_start_matches('/');

    let full = if let Some(verbatim_raw) = base_trimmed.strip_suffix('#') {
        let verbatim = verbatim_raw.trim();
        if endpoint_norm == "models" {
            if let Some(prefix) = verbatim.strip_suffix("/chat/completions") {
                format!("{prefix}/models")
            } else {
                verbatim.to_string()
            }
        } else {
            verbatim.to_string()
        }
    } else {
        let base = base_trimmed.trim_end_matches('/');
        if endpoint_norm.is_empty() {
            base.to_string()
        } else if endpoint_norm == "chat/completions" && base.ends_with("/chat/completions") {
            base.to_string()
        } else if endpoint_norm == "models" && base.ends_with("/chat/completions") {
            let prefix = base.trim_end_matches("/chat/completions");
            format!("{prefix}/models")
        } else if endpoint_norm == "models" && base.ends_with("/models") {
            base.to_string()
        } else if base.ends_with(&format!("/{endpoint_norm}")) {
            base.to_string()
        } else {
            format!("{base}/{endpoint_norm}")
        }
    };

    let parsed = Url::parse(&full)?;
    if !matches!(parsed.scheme(), "http" | "https") {
        return Err(AppError::Validation(format!(
            "Resolved URL must use http or https: {full}"
        )));
    }
    Ok(parsed)
}

/// Builds a `reqwest::Client` with optional timeout and HTTP/HTTPS/SOCKS5 proxy validation.
/// When no explicit `proxy_url` or env proxy is set on Windows, automatically respects
/// the active Windows system proxy (while always bypassing localhost/loopback).
pub fn build_http_client(
    timeout_secs: Option<u64>,
    proxy_url: Option<&str>,
) -> AppResult<reqwest::Client> {
    let total_secs = timeout_secs.unwrap_or(60).max(1);
    let connect_secs = total_secs.min(20).max(5);

    let mut builder = reqwest::Client::builder()
        .user_agent("UniversalOffice/1.0")
        .connect_timeout(Duration::from_secs(connect_secs))
        .timeout(Duration::from_secs(total_secs));

    if let Some(proxy) = build_validated_proxy(proxy_url)? {
        builder = builder.proxy(proxy);
    } else if let Some(sys_proxy) = detect_system_proxy() {
        builder = builder.proxy(sys_proxy);
    }

    builder.build().map_err(AppError::from)
}

/// Builds a direct `reqwest::Client` that bypasses all environment and OS system proxies.
pub fn build_direct_http_client(timeout_secs: Option<u64>) -> AppResult<reqwest::Client> {
    let total_secs = timeout_secs.unwrap_or(60).max(1);
    let connect_secs = total_secs.clamp(1, 20);
    reqwest::Client::builder()
        .user_agent("UniversalOffice/1.0")
        .connect_timeout(Duration::from_secs(connect_secs))
        .timeout(Duration::from_secs(total_secs))
        .no_proxy()
        .build()
        .map_err(AppError::from)
}

/// Builds a `reqwest::Client` with redirects disabled so callers can validate every hop.
/// When `direct_no_proxy` is true, bypasses all environment and OS system proxies;
/// otherwise respects env proxy or the active Windows system proxy (with localhost bypass).
pub fn build_http_client_no_redirect(
    timeout_secs: u64,
    direct_no_proxy: bool,
) -> AppResult<reqwest::Client> {
    let total_secs = timeout_secs.max(1);
    let connect_secs = total_secs.clamp(1, 20);

    let mut builder = reqwest::Client::builder()
        .user_agent("UniversalOffice/1.0")
        .connect_timeout(Duration::from_secs(connect_secs))
        .timeout(Duration::from_secs(total_secs))
        .redirect(reqwest::redirect::Policy::none());

    if direct_no_proxy {
        builder = builder.no_proxy();
    } else if let Some(sys_proxy) = detect_system_proxy() {
        builder = builder.proxy(sys_proxy);
    }

    builder.build().map_err(AppError::from)
}

/// Returns `true` when either an environment proxy or an OS system proxy is active.
pub fn has_active_proxy() -> bool {
    has_env_proxy() || detect_system_proxy().is_some()
}

/// Sends an HTTP request via the proxy-aware client; if an active proxy fails at transport level
/// or returns a proxy gateway error (502/503/504), transparently retries once via a direct
/// `no_proxy()` client so broken proxy rules cannot block directly reachable endpoints.
pub async fn send_with_direct_fallback<F>(
    timeout_secs: Option<u64>,
    mut build_req: F,
) -> AppResult<reqwest::Response>
where
    F: FnMut(&reqwest::Client) -> reqwest::RequestBuilder,
{
    let client = build_http_client(timeout_secs, None)?;
    let first = build_req(&client).send().await;
    let should_retry_direct = match &first {
        Err(_) => true,
        Ok(resp) => matches!(resp.status().as_u16(), 502 | 503 | 504),
    };
    if should_retry_direct && has_active_proxy() {
        if let Ok(direct_client) = build_direct_http_client(timeout_secs) {
            if let Ok(direct_resp) = build_req(&direct_client).send().await {
                return Ok(direct_resp);
            }
        }
    }
    first.map_err(|e| AppError::Network(e.to_string()))
}

fn build_streaming_http_client(
    timeout_secs: Option<u64>,
    proxy_url: Option<&str>,
) -> AppResult<reqwest::Client> {
    // Only enforce connect_timeout for streaming requests so long-running generations
    // are not prematurely killed mid-stream.
    let connect_secs = timeout_secs.unwrap_or(20).clamp(5, 60);
    let mut builder = reqwest::Client::builder()
        .user_agent("UniversalOffice/1.0")
        .connect_timeout(Duration::from_secs(connect_secs));

    if let Some(proxy) = build_validated_proxy(proxy_url)? {
        builder = builder.proxy(proxy);
    } else if let Some(sys_proxy) = detect_system_proxy() {
        builder = builder.proxy(sys_proxy);
    }

    builder.build().map_err(AppError::from)
}

fn has_env_proxy() -> bool {
    [
        "HTTPS_PROXY",
        "https_proxy",
        "HTTP_PROXY",
        "http_proxy",
        "ALL_PROXY",
        "all_proxy",
    ]
    .iter()
    .any(|k| {
        std::env::var(k)
            .ok()
            .map(|v| !v.trim().is_empty())
            .unwrap_or(false)
    })
}

#[cfg(target_os = "windows")]
fn detect_system_proxy() -> Option<reqwest::Proxy> {
    if has_env_proxy() {
        return None;
    }
    use winreg::enums::HKEY_CURRENT_USER;
    use winreg::RegKey;

    let hkcu = RegKey::predef(HKEY_CURRENT_USER);
    let key = hkcu
        .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Internet Settings")
        .ok()?;
    let enabled: u32 = key.get_value("ProxyEnable").unwrap_or(0);
    if enabled == 0 {
        return None;
    }
    let raw_server: String = key.get_value("ProxyServer").ok()?;
    let proxy_url = parse_windows_proxy_server(&raw_server)?;
    let raw_override: String = key.get_value("ProxyOverride").unwrap_or_default();
    let no_proxy_str = build_windows_no_proxy_list(&raw_override);

    let mut proxy = reqwest::Proxy::all(&proxy_url).ok()?;
    if let Some(no_proxy) = reqwest::NoProxy::from_string(&no_proxy_str) {
        proxy = proxy.no_proxy(Some(no_proxy));
    }
    Some(proxy)
}

#[cfg(not(target_os = "windows"))]
fn detect_system_proxy() -> Option<reqwest::Proxy> {
    let _ = has_env_proxy();
    None
}

pub(crate) fn parse_windows_proxy_server(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    if !trimmed.contains('=') {
        if trimmed.contains("://") {
            return Some(trimmed.to_string());
        }
        return Some(format!("http://{trimmed}"));
    }

    let mut https_val: Option<String> = None;
    let mut http_val: Option<String> = None;
    let mut socks_val: Option<String> = None;
    for part in trimmed.split(';') {
        if let Some((proto, addr)) = part.split_once('=') {
            let p = proto.trim().to_ascii_lowercase();
            let a = addr.trim();
            if a.is_empty() {
                continue;
            }
            match p.as_str() {
                "https" => {
                    https_val = Some(if a.contains("://") {
                        a.to_string()
                    } else {
                        format!("http://{a}")
                    });
                }
                "http" => {
                    http_val = Some(if a.contains("://") {
                        a.to_string()
                    } else {
                        format!("http://{a}")
                    });
                }
                "socks" | "socks5" => {
                    socks_val = Some(if a.contains("://") {
                        a.to_string()
                    } else {
                        format!("socks5://{a}")
                    });
                }
                _ => {}
            }
        }
    }
    https_val.or(http_val).or(socks_val)
}

pub(crate) fn build_windows_no_proxy_list(raw_override: &str) -> String {
    let mut items: Vec<String> = vec![
        "localhost".to_string(),
        "127.0.0.1".to_string(),
        "::1".to_string(),
    ];
    for entry in raw_override.split([';', ',']) {
        let e = entry.trim();
        if e.is_empty() || e.eq_ignore_ascii_case("<local>") {
            continue;
        }
        let cleaned = e.trim_start_matches('*');
        if !cleaned.is_empty() && !items.iter().any(|x| x.eq_ignore_ascii_case(cleaned)) {
            items.push(cleaned.to_string());
        }
    }
    items.join(",")
}

fn build_validated_proxy(proxy_url: Option<&str>) -> AppResult<Option<reqwest::Proxy>> {
    let Some(raw) = normalize_optional_str(proxy_url) else {
        return Ok(None);
    };
    let parsed = Url::parse(&raw)
        .map_err(|e| AppError::Validation(format!("Invalid proxy_url '{raw}': {e}")))?;
    if !matches!(parsed.scheme(), "http" | "https" | "socks5" | "socks5h") {
        return Err(AppError::Validation(format!(
            "Unsupported proxy_url scheme '{}' (expected http, https, or socks5)",
            parsed.scheme()
        )));
    }
    let proxy = reqwest::Proxy::all(&raw)
        .map_err(|e| AppError::Validation(format!("Failed to configure proxy '{raw}': {e}")))?;
    Ok(Some(proxy))
}

fn validate_protocol(protocol: &str) -> AppResult<()> {
    if !matches!(
        protocol,
        "openai_compatible"
            | "anthropic"
            | "google"
            | "cli_claude"
            | "cli_codex"
            | "cli_gemini"
    ) {
        return Err(AppError::Validation(format!(
            "Unsupported AI provider protocol: '{protocol}'"
        )));
    }
    Ok(())
}

fn normalize_mode(mode: &str) -> &'static str {
    match mode.trim() {
        "local" => "local",
        "cli" => "cli",
        _ => "cloud",
    }
}

fn normalize_mode_for_protocol(mode: &str, protocol: &str) -> &'static str {
    let trimmed = mode.trim();
    if trimmed.is_empty() && crate::cli_agent::is_cli_protocol(protocol) {
        return "cli";
    }
    normalize_mode(trimmed)
}

fn normalize_optional_str(value: Option<&str>) -> Option<String> {
    value
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

fn validate_provider_config(provider: &AiProviderConfig) -> AppResult<()> {
    if provider.id.trim().is_empty() {
        return Err(AppError::Validation(
            "Provider id cannot be empty".into(),
        ));
    }
    if provider.name.trim().is_empty() {
        return Err(AppError::Validation(
            "Provider name cannot be empty".into(),
        ));
    }
    validate_protocol(&provider.protocol)?;

    let mode = provider.mode.trim();
    if !mode.is_empty() && !matches!(mode, "cloud" | "local" | "cli") {
        return Err(AppError::Validation(format!(
            "Unsupported provider mode '{mode}' (expected 'cloud', 'local', or 'cli')"
        )));
    }

    if let Some(t) = provider.timeout_secs {
        if t == 0 {
            return Err(AppError::Validation(
                "Provider timeout_secs must be greater than 0".into(),
            ));
        }
    }

    let is_cli = crate::cli_agent::is_cli_protocol(&provider.protocol);
    if is_cli {
        crate::cli_agent::validate_cli_base_url(&provider.base_url)?;
    } else {
        // Validate base_url (allowing trailing '#' verbatim marker)
        let _ = resolve_endpoint_url(&provider.base_url, "")?;
    }

    // Validate proxy_url if present
    let _ = build_validated_proxy(provider.proxy_url.as_deref())?;

    // Validate custom headers (or allowlisted CLI environment paths)
    for (k, v) in &provider.headers {
        let key = k.trim();
        if key.is_empty() {
            continue;
        }
        if is_cli && crate::cli_agent::is_cli_env_whitelist_key(key) {
            if v.chars().any(|c| c.is_control()) {
                return Err(AppError::Validation(format!(
                    "Invalid CLI environment value for {key}"
                )));
            }
            continue;
        }
        HeaderName::from_bytes(key.as_bytes())
            .map_err(|_| AppError::Validation(format!("Invalid HTTP header name: {key}")))?;
        HeaderValue::from_str(v)
            .map_err(|_| AppError::Validation(format!("Invalid HTTP header value for {key}")))?;
    }

    Ok(())
}

fn apply_protocol_headers(
    headers: &mut HeaderMap,
    protocol: &str,
    api_key: Option<&str>,
    custom_headers: Option<&HashMap<String, String>>,
) -> AppResult<()> {
    if protocol == "anthropic" {
        headers.insert(
            HeaderName::from_static("anthropic-version"),
            HeaderValue::from_static("2023-06-01"),
        );
    }

    if let Some(key) = api_key.map(str::trim).filter(|k| !k.is_empty()) {
        match protocol {
            "anthropic" => {
                headers.insert(
                    HeaderName::from_static("x-api-key"),
                    HeaderValue::from_str(key).map_err(|_| {
                        AppError::Validation("API key contains invalid header characters".into())
                    })?,
                );
            }
            "google" => {
                headers.insert(
                    HeaderName::from_static("x-goog-api-key"),
                    HeaderValue::from_str(key).map_err(|_| {
                        AppError::Validation("API key contains invalid header characters".into())
                    })?,
                );
            }
            _ => {
                headers.insert(
                    AUTHORIZATION,
                    HeaderValue::from_str(&format!("Bearer {key}")).map_err(|_| {
                        AppError::Validation("API key contains invalid header characters".into())
                    })?,
                );
            }
        }
    }

    if let Some(custom) = custom_headers {
        for (k, v) in custom {
            let key = k.trim();
            if key.is_empty() {
                continue;
            }
            let name = HeaderName::from_bytes(key.as_bytes())
                .map_err(|_| AppError::Validation(format!("Invalid HTTP header name: {key}")))?;
            let val = HeaderValue::from_str(v).map_err(|_| {
                AppError::Validation(format!("Invalid HTTP header value for {key}"))
            })?;
            headers.insert(name, val);
        }
    }

    Ok(())
}

fn is_ollama_base_url(base_url: &str) -> bool {
    let cleaned = base_url.trim().trim_end_matches('#');
    if cleaned.to_ascii_lowercase().contains("ollama") {
        return true;
    }
    Url::parse(cleaned)
        .ok()
        .is_some_and(|u| u.port() == Some(11434))
}

async fn probe_ollama_local(client: &reqwest::Client) -> LocalProviderDiscovery {
    const BASE_URL: &str = "http://127.0.0.1:11434/v1";
    let tags_fut = client
        .get("http://127.0.0.1:11434/api/tags")
        .header(ACCEPT, "application/json")
        .send();
    let version_fut = client
        .get("http://127.0.0.1:11434/api/version")
        .header(ACCEPT, "application/json")
        .send();

    let (tags_res, version_res) = tokio::join!(tags_fut, version_fut);

    let version = match version_res {
        Ok(resp) if resp.status().is_success() => resp
            .json::<JsonValue>()
            .await
            .ok()
            .and_then(|v| v.get("version").and_then(JsonValue::as_str).map(str::to_string)),
        _ => None,
    };

    match tags_res {
        Ok(resp) if resp.status().is_success() => match resp.json::<JsonValue>().await {
            Ok(json_val) => LocalProviderDiscovery {
                kind: "ollama".to_string(),
                name: "Ollama 本地模型".to_string(),
                base_url: BASE_URL.to_string(),
                online: true,
                version,
                models: dedupe_and_sort_models(parse_ollama_tags_models(&json_val)),
                error: None,
            },
            Err(err) => LocalProviderDiscovery {
                kind: "ollama".to_string(),
                name: "Ollama 本地模型".to_string(),
                base_url: BASE_URL.to_string(),
                online: true,
                version,
                models: Vec::new(),
                error: Some(format!("Ollama 响应解析失败：{err}")),
            },
        },
        Ok(resp) => LocalProviderDiscovery {
            kind: "ollama".to_string(),
            name: "Ollama 本地模型".to_string(),
            base_url: BASE_URL.to_string(),
            online: false,
            version,
            models: Vec::new(),
            error: Some(format!("Ollama 返回状态 HTTP {}", resp.status().as_u16())),
        },
        Err(err) => LocalProviderDiscovery {
            kind: "ollama".to_string(),
            name: "Ollama 本地模型".to_string(),
            base_url: BASE_URL.to_string(),
            online: false,
            version: None,
            models: Vec::new(),
            error: Some(if err.is_timeout() {
                "连接本机 Ollama 超时（127.0.0.1:11434）".to_string()
            } else {
                "未检测到运行中的 Ollama 服务（默认端口 11434）".to_string()
            }),
        },
    }
}

async fn probe_lmstudio_local(client: &reqwest::Client) -> LocalProviderDiscovery {
    const BASE_URL: &str = "http://127.0.0.1:1234/v1";
    match client
        .get("http://127.0.0.1:1234/v1/models")
        .header(ACCEPT, "application/json")
        .send()
        .await
    {
        Ok(resp) if resp.status().is_success() => match resp.json::<JsonValue>().await {
            Ok(json_val) => LocalProviderDiscovery {
                kind: "lmstudio".to_string(),
                name: "LM Studio 本地模型".to_string(),
                base_url: BASE_URL.to_string(),
                online: true,
                version: None,
                models: dedupe_and_sort_models(parse_openai_models(&json_val)),
                error: None,
            },
            Err(err) => LocalProviderDiscovery {
                kind: "lmstudio".to_string(),
                name: "LM Studio 本地模型".to_string(),
                base_url: BASE_URL.to_string(),
                online: true,
                version: None,
                models: Vec::new(),
                error: Some(format!("LM Studio 响应解析失败：{err}")),
            },
        },
        Ok(resp) => LocalProviderDiscovery {
            kind: "lmstudio".to_string(),
            name: "LM Studio 本地模型".to_string(),
            base_url: BASE_URL.to_string(),
            online: false,
            version: None,
            models: Vec::new(),
            error: Some(format!(
                "LM Studio 返回状态 HTTP {}",
                resp.status().as_u16()
            )),
        },
        Err(err) => LocalProviderDiscovery {
            kind: "lmstudio".to_string(),
            name: "LM Studio 本地模型".to_string(),
            base_url: BASE_URL.to_string(),
            online: false,
            version: None,
            models: Vec::new(),
            error: Some(if err.is_timeout() {
                "连接本机 LM Studio 超时（127.0.0.1:1234）".to_string()
            } else {
                "未检测到运行中的 LM Studio 本地服务器（默认端口 1234）".to_string()
            }),
        },
    }
}

fn parse_ollama_tags_models(json_val: &JsonValue) -> Vec<FetchedModelInfo> {
    let mut out = Vec::new();
    if let Some(arr) = json_val.get("models").and_then(JsonValue::as_array) {
        for item in arr {
            let id = item
                .get("name")
                .or_else(|| item.get("model"))
                .and_then(JsonValue::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let Some(id) = id else { continue };
            let owned_by = item
                .get("details")
                .and_then(|d| d.get("family"))
                .and_then(JsonValue::as_str)
                .map(str::to_string);
            let size_label = item
                .get("size")
                .and_then(JsonValue::as_u64)
                .map(format_byte_size);
            out.push(FetchedModelInfo {
                id: id.to_string(),
                name: Some(id.to_string()),
                owned_by,
                context_window: None,
                size_label,
            });
        }
    }
    out
}

async fn fetch_ollama_tags(
    client: &reqwest::Client,
    base_url: &str,
    custom_headers: Option<&HashMap<String, String>>,
) -> AppResult<Vec<FetchedModelInfo>> {
    let cleaned = base_url.trim().trim_end_matches('#');
    let parsed = Url::parse(cleaned)?;
    let origin = parsed.origin().ascii_serialization();
    let tags_url = Url::parse(&format!("{origin}/api/tags"))?;

    let mut headers = HeaderMap::new();
    headers.insert(ACCEPT, HeaderValue::from_static("application/json"));
    apply_protocol_headers(&mut headers, "openai_compatible", None, custom_headers)?;

    let resp = client.get(tags_url).headers(headers).send().await?;
    if !resp.status().is_success() {
        return Ok(Vec::new());
    }
    let json_val: JsonValue = resp.json().await?;
    Ok(parse_ollama_tags_models(&json_val))
}

fn parse_openai_models(json_val: &JsonValue) -> Vec<FetchedModelInfo> {
    let list = json_val
        .get("data")
        .and_then(JsonValue::as_array)
        .or_else(|| json_val.as_array())
        .or_else(|| json_val.get("models").and_then(JsonValue::as_array));

    let Some(arr) = list else {
        return Vec::new();
    };

    let mut out = Vec::new();
    for item in arr {
        if let Some(id_str) = item.as_str() {
            let trimmed = id_str.trim();
            if !trimmed.is_empty() {
                out.push(FetchedModelInfo {
                    id: trimmed.to_string(),
                    name: None,
                    owned_by: None,
                    context_window: None,
                    size_label: None,
                });
            }
            continue;
        }
        let id = item
            .get("id")
            .or_else(|| item.get("model"))
            .or_else(|| item.get("name"))
            .and_then(JsonValue::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let Some(id) = id else { continue };

        let name = item
            .get("display_name")
            .or_else(|| item.get("name"))
            .and_then(JsonValue::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let owned_by = item
            .get("owned_by")
            .and_then(JsonValue::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let context_window = item
            .get("context_window")
            .or_else(|| item.get("context_length"))
            .or_else(|| item.get("max_context_length"))
            .and_then(JsonValue::as_u64);
        let size_label = item.get("size").and_then(JsonValue::as_u64).map(format_byte_size);

        out.push(FetchedModelInfo {
            id: id.to_string(),
            name,
            owned_by,
            context_window,
            size_label,
        });
    }
    out
}

fn parse_google_models(json_val: &JsonValue) -> Vec<FetchedModelInfo> {
    let Some(arr) = json_val.get("models").and_then(JsonValue::as_array) else {
        return Vec::new();
    };

    let mut out = Vec::new();
    for item in arr {
        if let Some(methods) = item
            .get("supportedGenerationMethods")
            .and_then(JsonValue::as_array)
        {
            let supports_generate = methods
                .iter()
                .filter_map(JsonValue::as_str)
                .any(|m| m == "generateContent");
            if !supports_generate {
                continue;
            }
        }

        let Some(raw_name) = item.get("name").and_then(JsonValue::as_str) else {
            continue;
        };
        let id = raw_name.trim().trim_start_matches("models/");
        if id.is_empty() {
            continue;
        }
        let name = item
            .get("displayName")
            .and_then(JsonValue::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);
        let context_window = item.get("inputTokenLimit").and_then(JsonValue::as_u64);

        out.push(FetchedModelInfo {
            id: id.to_string(),
            name,
            owned_by: Some("google".to_string()),
            context_window,
            size_label: None,
        });
    }
    out
}

fn parse_anthropic_models(json_val: &JsonValue) -> Vec<FetchedModelInfo> {
    let Some(arr) = json_val.get("data").and_then(JsonValue::as_array) else {
        return Vec::new();
    };

    let mut out = Vec::new();
    for item in arr {
        let Some(id) = item
            .get("id")
            .and_then(JsonValue::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
        else {
            continue;
        };
        let name = item
            .get("display_name")
            .and_then(JsonValue::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        out.push(FetchedModelInfo {
            id: id.to_string(),
            name,
            owned_by: Some("anthropic".to_string()),
            context_window: None,
            size_label: None,
        });
    }
    out
}

fn dedupe_and_sort_models(models: Vec<FetchedModelInfo>) -> Vec<FetchedModelInfo> {
    let mut seen = HashSet::new();
    let mut unique = Vec::with_capacity(models.len());
    for m in models {
        if seen.insert(m.id.clone()) {
            unique.push(m);
        }
    }
    unique.sort_by(|a, b| a.id.to_ascii_lowercase().cmp(&b.id.to_ascii_lowercase()));
    unique
}

fn format_byte_size(bytes: u64) -> String {
    const KB: f64 = 1024.0;
    const MB: f64 = KB * 1024.0;
    const GB: f64 = MB * 1024.0;
    let b = bytes as f64;
    if b >= GB {
        format!("{:.1} GB", b / GB)
    } else if b >= MB {
        format!("{:.0} MB", b / MB)
    } else if b >= KB {
        format!("{:.0} KB", b / KB)
    } else {
        format!("{bytes} B")
    }
}

fn build_tool_probe_body(
    protocol: &str,
    model_id: &str,
    use_max_completion_tokens: bool,
) -> JsonValue {
    match protocol {
        "anthropic" => json!({
            "model": model_id,
            "max_tokens": 8,
            "messages": [{ "role": "user", "content": "Reply with OK" }],
            "tools": [{
                "name": "ping",
                "description": "Health check tool",
                "input_schema": { "type": "object", "properties": {} }
            }]
        }),
        "google" => json!({
            "contents": [{ "role": "user", "parts": [{ "text": "Reply with OK" }] }],
            "generationConfig": { "maxOutputTokens": 8 },
            "tools": [{
                "functionDeclarations": [{
                    "name": "ping",
                    "description": "Health check tool",
                    "parameters": { "type": "OBJECT", "properties": {} }
                }]
            }]
        }),
        _ => {
            if use_max_completion_tokens {
                json!({
                    "model": model_id,
                    "messages": [{ "role": "user", "content": "Reply with OK" }],
                    "max_completion_tokens": 16,
                    "stream": false,
                    "tools": [{
                        "type": "function",
                        "function": {
                            "name": "ping",
                            "description": "Health check tool",
                            "parameters": { "type": "object", "properties": {} }
                        }
                    }]
                })
            } else {
                json!({
                    "model": model_id,
                    "messages": [{ "role": "user", "content": "Reply with OK" }],
                    "max_tokens": 8,
                    "stream": false,
                    "tools": [{
                        "type": "function",
                        "function": {
                            "name": "ping",
                            "description": "Health check tool",
                            "parameters": { "type": "object", "properties": {} }
                        }
                    }]
                })
            }
        }
    }
}

fn extract_reply_preview(protocol: &str, body: &str) -> Option<String> {
    let val: JsonValue = serde_json::from_str(body).ok()?;
    let text = match protocol {
        "anthropic" => val
            .get("content")
            .and_then(JsonValue::as_array)
            .and_then(|arr| arr.iter().find_map(|c| c.get("text").and_then(JsonValue::as_str))),
        "google" => val
            .get("candidates")
            .and_then(JsonValue::as_array)
            .and_then(|arr| arr.first())
            .and_then(|c| c.get("content"))
            .and_then(|c| c.get("parts"))
            .and_then(JsonValue::as_array)
            .and_then(|parts| {
                parts
                    .iter()
                    .find_map(|p| p.get("text").and_then(JsonValue::as_str))
            }),
        _ => val
            .get("choices")
            .and_then(JsonValue::as_array)
            .and_then(|arr| arr.first())
            .and_then(|c| c.get("message"))
            .and_then(|m| {
                m.get("content")
                    .and_then(JsonValue::as_str)
                    .filter(|s| !s.trim().is_empty())
                    .or_else(|| m.get("reasoning_content").and_then(JsonValue::as_str))
            }),
    };
    text.map(|s| truncate_chars(s.trim(), 120))
        .filter(|s| !s.is_empty())
}

fn extract_upstream_error_detail(body: &str) -> Option<String> {
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(val) = serde_json::from_str::<JsonValue>(trimmed) {
        let msg = val
            .get("error")
            .and_then(|e| e.get("message").and_then(JsonValue::as_str).or_else(|| e.as_str()))
            .or_else(|| val.get("message").and_then(JsonValue::as_str))
            .or_else(|| val.get("detail").and_then(JsonValue::as_str));
        if let Some(m) = msg.map(str::trim).filter(|s| !s.is_empty()) {
            return Some(truncate_chars(m, 180));
        }
    }
    Some(truncate_chars(trimmed, 180))
}

fn diagnose_http_error(status: u16, body: &str) -> String {
    let detail = extract_upstream_error_detail(body);
    let suffix = detail
        .as_deref()
        .map(|d| format!("（详情：{d}）"))
        .unwrap_or_default();

    match status {
        401 | 403 => {
            format!("API Key 无效或无权限（HTTP {status}），请检查密钥是否正确或模型权限是否开通{suffix}")
        }
        404 => {
            format!("接口路径或模型不存在（HTTP 404），请检查 Base URL 与模型 ID 是否正确{suffix}")
        }
        429 => {
            format!("请求触发限流或配额不足（HTTP 429），请检查账户余额或稍后重试{suffix}")
        }
        400 => {
            format!("请求参数被上游拒绝（HTTP 400）{suffix}")
        }
        500..=599 => {
            format!("上游服务暂时不可用（HTTP {status}），请稍后重试{suffix}")
        }
        _ => {
            format!("上游返回异常状态（HTTP {status}）{suffix}")
        }
    }
}

fn adjust_openai_body_for_400(body: &mut JsonValue, err_body: &str) -> bool {
    let Some(obj) = body.as_object_mut() else {
        return false;
    };
    let lower = err_body.to_ascii_lowercase();
    let mut changed = false;

    if lower.contains("stream_options") && obj.remove("stream_options").is_some() {
        changed = true;
    }
    if lower.contains("max_completion_tokens") {
        if let Some(max_tok) = obj.remove("max_tokens") {
            obj.insert("max_completion_tokens".to_string(), max_tok);
            changed = true;
        }
    }
    if lower.contains("temperature") && obj.remove("temperature").is_some() {
        changed = true;
    }
    if (lower.contains("tools") || lower.contains("function"))
        && (lower.contains("not support")
            || lower.contains("unsupported")
            || lower.contains("not allowed")
            || lower.contains("invalid"))
        && obj.remove("tools").is_some()
    {
        changed = true;
    }

    changed
}

fn diagnose_network_error(err: &reqwest::Error) -> String {
    if err.is_timeout() {
        return "请求超时，请检查网络连接、代理设置或适当增大超时时间".to_string();
    }
    if err.is_connect() {
        return format!(
            "连接失败（DNS 解析失败、目标服务未启动或代理不可达）：{}",
            truncate_chars(&err.to_string(), 160)
        );
    }
    format!("网络请求失败：{}", truncate_chars(&err.to_string(), 180))
}

fn truncate_chars(input: &str, max_chars: usize) -> String {
    let mut iter = input.chars();
    let collected: String = iter.by_ref().take(max_chars).collect();
    if iter.next().is_some() {
        format!("{collected}...")
    } else {
        collected
    }
}

/// Drains the maximal valid UTF-8 prefix from `buf`, leaving any incomplete trailing
/// multi-byte UTF-8 sequence in `buf` for the next TCP frame.
fn drain_valid_utf8(buf: &mut Vec<u8>) -> String {
    match std::str::from_utf8(buf) {
        Ok(s) => {
            let out = s.to_string();
            buf.clear();
            out
        }
        Err(err) => {
            let valid_up_to = err.valid_up_to();
            if valid_up_to > 0 {
                let out = String::from_utf8_lossy(&buf[..valid_up_to]).into_owned();
                buf.drain(..valid_up_to);
                out
            } else if let Some(invalid_len) = err.error_len() {
                // Truly invalid UTF-8 byte sequence: replace and advance past it
                buf.drain(..invalid_len);
                "\u{FFFD}".to_string()
            } else {
                // Incomplete multi-byte sequence at frame boundary; wait for more bytes
                String::new()
            }
        }
    }
}

#[cfg(test)]
mod proxy_fetch_tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::TcpListener;

    #[tokio::test]
    async fn proxy_fetch_does_not_follow_redirects_and_uses_loopback_direct() {
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
        let port = listener.local_addr().unwrap().port();
        let server = std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 1024];
                let _ = stream.read(&mut buf);
                let resp = "HTTP/1.1 302 Found\r\nLocation: https://evil.example.invalid/steal\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                let _ = stream.write_all(resp.as_bytes());
            }
        });

        let dir = std::env::temp_dir().join(format!(
            "uoffice-proxy-fetch-test-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        let storage = Arc::new(Storage::new(&dir).expect("storage"));
        let proxy = LlmProxy::new(storage).expect("llm proxy");

        let mut headers = HashMap::new();
        headers.insert("Authorization".to_string(), "Bearer test-secret-token".to_string());

        let res = proxy
            .proxy_fetch(
                &format!("http://127.0.0.1:{port}/v1"),
                "POST",
                Some(headers),
                Some("{\"op\":\"status\"}".to_string()),
            )
            .await
            .expect("proxy_fetch should return 302 without following");

        assert_eq!(res.status, 302);
        assert_eq!(
            res.headers.get("location").map(String::as_str),
            Some("https://evil.example.invalid/steal")
        );
        let _ = server.join();
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[tokio::test]
    async fn proxy_fetch_once_handles_non_utf8_bytes_multi_set_cookie_and_default_ua() {
        let gbk_hello: &[u8] = &[0xc4, 0xe3, 0xba, 0xc3]; // "你好" in GBK (invalid UTF-8)
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind loopback");
        let port = listener.local_addr().unwrap().port();
        let expected_req_bytes = b"\x01\x02\xfe\xff".to_vec();
        let expected_req_clone = expected_req_bytes.clone();

        let server = std::thread::spawn(move || {
            if let Ok((mut stream, _)) = listener.accept() {
                let mut buf = [0u8; 4096];
                let n = stream.read(&mut buf).unwrap_or(0);
                let req_data = &buf[..n];
                let req_text = String::from_utf8_lossy(req_data).to_ascii_lowercase();
                assert!(
                    req_text.contains("user-agent: mozilla/5.0"),
                    "default desktop User-Agent should be injected, got: {req_text}"
                );
                assert!(
                    req_data.ends_with(&expected_req_clone),
                    "decoded bodyBase64 bytes should be sent verbatim"
                );
                let header = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=gbk\r\nSet-Cookie: sid=111; Path=/\r\nSet-Cookie: token=222; HttpOnly\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                    gbk_hello.len()
                );
                let _ = stream.write_all(header.as_bytes());
                let _ = stream.write_all(gbk_hello);
            }
        });

        let dir = std::env::temp_dir().join(format!(
            "uoffice-proxy-gbk-test-{}",
            uuid::Uuid::new_v4()
        ));
        std::fs::create_dir_all(&dir).expect("create temp dir");
        let storage = Arc::new(Storage::new(&dir).expect("storage"));
        let proxy = LlmProxy::new(storage).expect("llm proxy");

        let url = format!("http://127.0.0.1:{port}/gbk");
        let res = proxy
            .proxy_fetch_once(
                &url,
                "POST",
                None,
                None,
                &HttpProxyOptions {
                    body_base64: Some(BASE64_STANDARD.encode(&expected_req_bytes)),
                    follow_redirects: false,
                    timeout_ms: Some(5_000),
                    return_bytes: false,
                },
            )
            .await
            .expect("proxy_fetch_once should succeed on non-UTF8 body");

        assert_eq!(res.status, 200);
        assert_eq!(res.final_url.as_deref(), Some(url.as_str()));
        assert_eq!(
            res.headers.get("set-cookie").map(String::as_str),
            Some("sid=111; Path=/\ntoken=222; HttpOnly")
        );
        let b64 = res
            .body_base64
            .as_deref()
            .expect("non-UTF8 response must always include bodyBase64");
        let decoded = BASE64_STANDARD.decode(b64).expect("valid base64");
        assert_eq!(decoded, gbk_hello);

        let _ = server.join();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
