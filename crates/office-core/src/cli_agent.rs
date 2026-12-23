use std::collections::{HashMap, HashSet};
#[cfg(not(target_os = "android"))]
use std::path::{Path, PathBuf};
#[cfg(not(target_os = "android"))]
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use serde_json::{json, Value as JsonValue};
use tokio_util::sync::CancellationToken;

use crate::error::{AppError, AppResult};
use crate::llm_proxy::{
    AiProviderConfig, FetchModelsResult, FetchedModelInfo, StreamEvent, TestConnectionResult,
};

#[cfg(target_os = "android")]
const ANDROID_UNSUPPORTED_MSG: &str = "移动端不支持本机 CLI 订阅模式，请使用 API 密钥模式";

/// Safe allowlisted environment variables that may be passed from `provider.headers`
/// into CLI subprocesses to support multi-account config directory isolation (Kettu / Orca style).
pub const CLI_ENV_WHITELIST: [&str; 3] = ["CLAUDE_CONFIG_DIR", "CODEX_HOME", "GEMINI_CLI_HOME"];

pub fn is_cli_env_whitelist_key(key: &str) -> bool {
    CLI_ENV_WHITELIST
        .iter()
        .any(|allowed| allowed.eq_ignore_ascii_case(key.trim()))
}

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[cfg(target_os = "windows")]
const CREATE_NEW_CONSOLE: u32 = 0x00000010;

#[cfg(not(target_os = "android"))]
const MAX_STDERR_BYTES: usize = 8 * 1024;
#[cfg(not(target_os = "android"))]
const PROBE_TIMEOUT_SECS: u64 = 4;
#[cfg(not(target_os = "android"))]
const VERSION_TIMEOUT_SECS: u64 = 3;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliProviderStatus {
    pub kind: String,
    pub protocol: String,
    pub name: String,
    pub installed: bool,
    pub binary_path: Option<String>,
    pub version: Option<String>,
    pub logged_in: bool,
    pub auth_method: Option<String>,
    pub account_hint: Option<String>,
    pub default_models: Vec<String>,
    pub install_command: String,
    pub login_command: String,
    pub note: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CliLoginLaunchResult {
    pub ok: bool,
    pub launched: bool,
    pub command: String,
    pub message: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CliKind {
    Claude,
    Codex,
    Gemini,
}

impl CliKind {
    pub fn all() -> [CliKind; 3] {
        [CliKind::Claude, CliKind::Codex, CliKind::Gemini]
    }

    pub fn from_kind(raw: &str) -> AppResult<Self> {
        match raw.trim().to_ascii_lowercase().as_str() {
            "claude" => Ok(CliKind::Claude),
            "codex" => Ok(CliKind::Codex),
            "gemini" => Ok(CliKind::Gemini),
            other => Err(AppError::Validation(format!(
                "不支持的 CLI 类型：'{other}'（仅允许 claude / codex / gemini）"
            ))),
        }
    }

    pub fn from_protocol(protocol: &str) -> AppResult<Self> {
        match protocol.trim() {
            "cli_claude" => Ok(CliKind::Claude),
            "cli_codex" => Ok(CliKind::Codex),
            "cli_gemini" => Ok(CliKind::Gemini),
            other => Err(AppError::Validation(format!(
                "不支持的 CLI 协议：'{other}'"
            ))),
        }
    }

    pub fn as_str(&self) -> &'static str {
        match self {
            CliKind::Claude => "claude",
            CliKind::Codex => "codex",
            CliKind::Gemini => "gemini",
        }
    }

    pub fn protocol(&self) -> &'static str {
        match self {
            CliKind::Claude => "cli_claude",
            CliKind::Codex => "cli_codex",
            CliKind::Gemini => "cli_gemini",
        }
    }

    pub fn display_name(&self) -> &'static str {
        match self {
            CliKind::Claude => "Claude Code",
            CliKind::Codex => "OpenAI Codex",
            CliKind::Gemini => "Gemini CLI",
        }
    }

    pub fn default_models(&self) -> Vec<String> {
        match self {
            CliKind::Claude => vec!["sonnet".into(), "opus".into(), "haiku".into()],
            CliKind::Codex => vec![
                "gpt-5.3-codex".into(),
                "gpt-5.2-codex".into(),
                "o4-mini".into(),
            ],
            CliKind::Gemini => vec!["gemini-2.5-pro".into(), "gemini-2.5-flash".into()],
        }
    }

    pub fn install_command(&self) -> &'static str {
        match self {
            CliKind::Claude => "npm install -g @anthropic-ai/claude-code",
            CliKind::Codex => "npm install -g @openai/codex",
            CliKind::Gemini => "npm install -g @google/gemini-cli",
        }
    }

    pub fn login_command(&self) -> &'static str {
        match self {
            CliKind::Claude => "claude auth login",
            CliKind::Codex => "codex login",
            CliKind::Gemini => "gemini",
        }
    }

    #[cfg(not(target_os = "android"))]
    fn login_args(&self) -> &'static [&'static str] {
        match self {
            CliKind::Claude => &["auth", "login"],
            CliKind::Codex => &["login"],
            CliKind::Gemini => &[],
        }
    }
}

pub fn is_cli_protocol(protocol: &str) -> bool {
    matches!(protocol, "cli_claude" | "cli_codex" | "cli_gemini")
}

/// Validates a `base_url` field for a `cli_*` provider.
/// Allows empty string, `cli://claude` / `cli://codex` / `cli://gemini`,
/// or a custom local executable path. Rejects control characters (`\r`, `\n`, `\0`, etc.).
pub fn validate_cli_base_url(base_url: &str) -> AppResult<()> {
    if base_url.chars().any(|c| c.is_control()) {
        return Err(AppError::Validation(
            "CLI 路径或地址不能包含控制字符".into(),
        ));
    }
    let trimmed = base_url.trim();
    if trimmed.is_empty() {
        return Ok(());
    }
    if let Some(rest) = trimmed.strip_prefix("cli://") {
        let target = rest.trim().trim_end_matches('/');
        if CliKind::from_kind(target).is_err() {
            return Err(AppError::Validation(format!(
                "无效的 CLI 协议地址：'{trimmed}'（期望 cli://claude、cli://codex 或 cli://gemini）"
            )));
        }
    }
    Ok(())
}

/// Extracts an optional custom executable path from a CLI provider's `base_url`.
pub fn custom_binary_from_base_url(base_url: &str) -> Option<&str> {
    let trimmed = base_url.trim();
    if trimmed.is_empty() || trimmed.starts_with("cli://") {
        None
    } else {
        Some(trimmed)
    }
}

/// Validates and normalizes an optional model ID before passing it as a CLI flag.
pub fn sanitize_cli_model(raw: Option<&str>) -> AppResult<Option<String>> {
    let Some(m) = raw.map(str::trim).filter(|s| !s.is_empty()) else {
        return Ok(None);
    };
    if m.len() > 128
        || m.starts_with('-')
        || !m
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.' | ':' | '/'))
    {
        return Err(AppError::Validation(format!(
            "CLI 模型名称包含非法字符：'{m}'"
        )));
    }
    Ok(Some(m.to_string()))
}

/// Extracts safe, whitelisted CLI environment overrides (`HTTP_PROXY`/`HTTPS_PROXY`/`ALL_PROXY`
/// from `proxy_url`, plus allowlisted config-dir variables from `headers`).
pub fn collect_cli_env_overrides(
    proxy_url: Option<&str>,
    headers: Option<&HashMap<String, String>>,
) -> Vec<(String, String)> {
    let mut envs: Vec<(String, String)> = Vec::new();
    if let Some(proxy) = proxy_url.map(str::trim).filter(|s| !s.is_empty()) {
        if !proxy.chars().any(|c| c.is_control()) {
            envs.push(("HTTP_PROXY".to_string(), proxy.to_string()));
            envs.push(("HTTPS_PROXY".to_string(), proxy.to_string()));
            if proxy.to_ascii_lowercase().starts_with("socks") {
                envs.push(("ALL_PROXY".to_string(), proxy.to_string()));
            }
        }
    }
    if let Some(hdrs) = headers {
        for (raw_k, raw_v) in hdrs {
            let k = raw_k.trim();
            let v = raw_v.trim();
            if v.is_empty() || v.chars().any(|c| c.is_control()) {
                continue;
            }
            if let Some(&canonical) = CLI_ENV_WHITELIST
                .iter()
                .find(|allowed| allowed.eq_ignore_ascii_case(k))
            {
                envs.push((canonical.to_string(), v.to_string()));
            }
        }
    }
    envs
}

/// Detects installation and login state for all supported local subscription CLIs.
pub async fn detect_cli_providers() -> AppResult<Vec<CliProviderStatus>> {
    detect_cli_providers_with_providers(&[]).await
}

/// Detects installation and login state for all supported local subscription CLIs,
/// honoring custom binary path, proxy_url, and whitelisted config-dir env vars
/// from matching saved `cli_*` providers if present.
pub async fn detect_cli_providers_with_providers(
    saved_providers: &[AiProviderConfig],
) -> AppResult<Vec<CliProviderStatus>> {
    #[cfg(target_os = "android")]
    {
        let _ = saved_providers;
        return Ok(CliKind::all()
            .into_iter()
            .map(android_stub_status)
            .collect());
    }

    #[cfg(not(target_os = "android"))]
    {
        let find_cfg = |kind: CliKind| -> (Option<String>, Vec<(String, String)>) {
            let Some(p) = saved_providers
                .iter()
                .find(|p| p.protocol == kind.protocol())
            else {
                return (None, Vec::new());
            };
            let custom = custom_binary_from_base_url(&p.base_url).map(str::to_string);
            let envs = collect_cli_env_overrides(p.proxy_url.as_deref(), Some(&p.headers));
            (custom, envs)
        };

        let (claude_bin, claude_envs) = find_cfg(CliKind::Claude);
        let (codex_bin, codex_envs) = find_cfg(CliKind::Codex);
        let (gemini_bin, gemini_envs) = find_cfg(CliKind::Gemini);

        let (claude, codex, gemini) = tokio::join!(
            detect_single_cli(CliKind::Claude, claude_bin.as_deref(), &claude_envs),
            detect_single_cli(CliKind::Codex, codex_bin.as_deref(), &codex_envs),
            detect_single_cli(CliKind::Gemini, gemini_bin.as_deref(), &gemini_envs),
        );
        Ok(vec![claude, codex, gemini])
    }
}

/// Launches the official login flow for a whitelisted CLI in an interactive terminal window.
pub async fn launch_cli_login(
    cli_kind: &str,
    custom_binary: Option<&str>,
) -> AppResult<CliLoginLaunchResult> {
    launch_cli_login_with_env(cli_kind, custom_binary, &[]).await
}

/// Launches the official login flow for a whitelisted CLI with optional proxy and
/// allowlisted multi-account config directory environment variables injected.
pub async fn launch_cli_login_with_env(
    cli_kind: &str,
    custom_binary: Option<&str>,
    env_overrides: &[(String, String)],
) -> AppResult<CliLoginLaunchResult> {
    let kind = CliKind::from_kind(cli_kind)?;

    #[cfg(target_os = "android")]
    {
        let _ = (custom_binary, env_overrides);
        return Ok(CliLoginLaunchResult {
            ok: false,
            launched: false,
            command: kind.login_command().to_string(),
            message: ANDROID_UNSUPPORTED_MSG.to_string(),
        });
    }

    #[cfg(not(target_os = "android"))]
    {
        let binary = match resolve_cli_binary(kind, custom_binary)? {
            Some(path) => path,
            None => {
                return Ok(CliLoginLaunchResult {
                    ok: false,
                    launched: false,
                    command: kind.install_command().to_string(),
                    message: format!(
                        "未检测到 {}，请先在终端安装：{}",
                        kind.display_name(),
                        kind.install_command()
                    ),
                });
            }
        };

        launch_terminal_login(kind, &binary, env_overrides)
    }
}

/// Returns available models for a CLI provider.
pub async fn fetch_cli_models(protocol: &str, base_url: &str) -> AppResult<FetchModelsResult> {
    let kind = CliKind::from_protocol(protocol)?;
    validate_cli_base_url(base_url)?;

    #[cfg(target_os = "android")]
    {
        return Err(AppError::PermissionDenied(
            ANDROID_UNSUPPORTED_MSG.to_string(),
        ));
    }

    #[cfg(not(target_os = "android"))]
    {
        let custom_bin = custom_binary_from_base_url(base_url);
        let status = detect_single_cli(kind, custom_bin, &[]).await;
        let models = status
            .default_models
            .into_iter()
            .map(|id| FetchedModelInfo {
                name: Some(id.clone()),
                id,
                owned_by: Some(kind.display_name().to_string()),
                context_window: None,
                size_label: None,
            })
            .collect();
        Ok(FetchModelsResult {
            models,
            source: format!("cli_{}", kind.as_str()),
        })
    }
}

/// Tests connectivity of a CLI provider by verifying installation, login status,
/// and running a lightweight headless `"Reply with OK"` probe.
pub async fn test_cli_connection(
    protocol: &str,
    base_url: &str,
    model_id: &str,
    timeout_secs: Option<u64>,
    proxy_url: Option<&str>,
    headers: Option<&HashMap<String, String>>,
) -> AppResult<TestConnectionResult> {
    let kind = CliKind::from_protocol(protocol)?;
    validate_cli_base_url(base_url)?;

    #[cfg(target_os = "android")]
    {
        let _ = (model_id, timeout_secs, proxy_url, headers);
        return Ok(TestConnectionResult {
            ok: false,
            latency_ms: 0,
            status_code: None,
            message: ANDROID_UNSUPPORTED_MSG.to_string(),
            reply_preview: None,
            supports_tools: None,
        });
    }

    #[cfg(not(target_os = "android"))]
    {
        let started = Instant::now();
        let custom_bin = custom_binary_from_base_url(base_url);
        let env_overrides = collect_cli_env_overrides(proxy_url, headers);
        let status = detect_single_cli(kind, custom_bin, &env_overrides).await;

        if !status.installed {
            return Ok(TestConnectionResult {
                ok: false,
                latency_ms: started.elapsed().as_millis() as u64,
                status_code: None,
                message: format!(
                    "未检测到 {}，请先安装：{}",
                    kind.display_name(),
                    kind.install_command()
                ),
                reply_preview: None,
                supports_tools: None,
            });
        }

        if !status.logged_in {
            return Ok(TestConnectionResult {
                ok: false,
                latency_ms: started.elapsed().as_millis() as u64,
                status_code: Some(401),
                message: format!(
                    "{} 尚未登录或授权已失效，请点击「在终端中登录」（{}）完成授权后，再点击「我已登录，重新检测」",
                    kind.display_name(),
                    kind.login_command()
                ),
                reply_preview: None,
                supports_tools: None,
            });
        }

        let clean_model = sanitize_cli_model(Some(model_id))?;
        let provider_stub = AiProviderConfig {
            id: format!("test-{}", kind.as_str()),
            name: kind.display_name().to_string(),
            protocol: kind.protocol().to_string(),
            base_url: base_url.to_string(),
            models: kind.default_models(),
            default_model: clean_model.clone().unwrap_or_default(),
            enabled: true,
            mode: "cli".to_string(),
            headers: headers.cloned().unwrap_or_default(),
            timeout_secs,
            proxy_url: proxy_url.map(str::to_string),
        };

        let mut body = json!({
            "prompt": "Reply with OK",
            "systemPrompt": "Reply concisely with OK."
        });
        if let Some(m) = clean_model {
            body["model"] = JsonValue::String(m);
        }

        let token = CancellationToken::new();
        let mut collected_reply = String::new();
        let mut stream_err: Option<(String, String)> = None;
        let probe_timeout = Duration::from_secs(timeout_secs.unwrap_or(30).clamp(10, 90));

        let run_result = tokio::time::timeout(
            probe_timeout,
            stream_cli_request(
                format!("test-cli-{}", kind.as_str()),
                &provider_stub,
                body,
                token.clone(),
                |ev| match ev {
                    StreamEvent::Chunk { data, .. } => {
                        extract_text_from_sse_chunk(&data, &mut collected_reply);
                    }
                    StreamEvent::Error { code, message, .. } => {
                        stream_err = Some((code, message));
                    }
                    StreamEvent::Done { .. } => {}
                },
            ),
        )
        .await;

        let latency_ms = started.elapsed().as_millis() as u64;
        match run_result {
            Ok(Ok(())) => {
                let preview = truncate_chars(collected_reply.trim(), 120);
                Ok(TestConnectionResult {
                    ok: true,
                    latency_ms,
                    status_code: Some(200),
                    message: format!("{} 连通性测试成功（{latency_ms} ms）", kind.display_name()),
                    reply_preview: if preview.is_empty() {
                        None
                    } else {
                        Some(preview)
                    },
                    supports_tools: Some(false),
                })
            }
            Ok(Err(err)) => {
                let (err_code, err_msg) = stream_err
                    .unwrap_or_else(|| (err.code().to_string(), err.to_string()));
                Ok(TestConnectionResult {
                    ok: false,
                    latency_ms,
                    status_code: if err_code == "CLI_AUTH_REQUIRED" {
                        Some(401)
                    } else {
                        None
                    },
                    message: err_msg,
                    reply_preview: None,
                    supports_tools: None,
                })
            }
            Err(_) => {
                token.cancel();
                Ok(TestConnectionResult {
                    ok: false,
                    latency_ms,
                    status_code: None,
                    message: format!(
                        "{} 探活超时（>{}s），请检查网络或订阅配额状态",
                        kind.display_name(),
                        probe_timeout.as_secs()
                    ),
                    reply_preview: None,
                    supports_tools: None,
                })
            }
        }
    }
}

/// Streams a headless inference request via the local subscription CLI,
/// translating native NDJSON events into OpenAI SSE chunks (`StreamEvent::Chunk`).
pub async fn stream_cli_request<F>(
    request_id: String,
    provider: &AiProviderConfig,
    body: JsonValue,
    token: CancellationToken,
    mut on_event: F,
) -> AppResult<()>
where
    F: FnMut(StreamEvent) + Send,
{
    let kind = CliKind::from_protocol(&provider.protocol)?;
    validate_cli_base_url(&provider.base_url)?;

    #[cfg(target_os = "android")]
    {
        let _ = (body, token);
        let msg = ANDROID_UNSUPPORTED_MSG.to_string();
        on_event(StreamEvent::Error {
            request_id,
            code: "PERMISSION_DENIED".into(),
            message: msg.clone(),
        });
        return Err(AppError::PermissionDenied(msg));
    }

    #[cfg(not(target_os = "android"))]
    {
        use std::process::Stdio;
        use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};

        let (prompt, system_prompt) = extract_prompt_and_system(&body)?;
        let requested_model = body
            .get("model")
            .and_then(JsonValue::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .or_else(|| {
                let dm = provider.default_model.trim();
                if dm.is_empty() {
                    None
                } else {
                    Some(dm)
                }
            });
        let model = sanitize_cli_model(requested_model)?;

        let custom_bin = custom_binary_from_base_url(&provider.base_url);
        let binary_path = match resolve_cli_binary(kind, custom_bin) {
            Ok(Some(p)) => p,
            Ok(None) => {
                let msg = format!(
                    "未检测到 {}，请先安装（{}）或检查路径配置",
                    kind.display_name(),
                    kind.install_command()
                );
                on_event(StreamEvent::Error {
                    request_id,
                    code: "CLI_NOT_FOUND".into(),
                    message: msg.clone(),
                });
                return Err(AppError::NotFound(msg));
            }
            Err(err) => {
                let msg = err.to_string();
                on_event(StreamEvent::Error {
                    request_id,
                    code: err.code().into(),
                    message: msg,
                });
                return Err(err);
            }
        };

        let (mut cmd, is_cmd_wrapper) = build_silent_tokio_command(&binary_path);
        for (env_k, env_v) in
            collect_cli_env_overrides(provider.proxy_url.as_deref(), Some(&provider.headers))
        {
            cmd.env(env_k, env_v);
        }
        let stdin_payload: String;

        match kind {
            CliKind::Claude => {
                cmd.args([
                    "-p",
                    "--output-format",
                    "stream-json",
                    "--verbose",
                    "--include-partial-messages",
                    "--tools",
                    "",
                ]);
                if let Some(m) = model.as_deref() {
                    cmd.args(["--model", m]);
                }
                if let Some(sys) = system_prompt.as_deref().filter(|s| !s.trim().is_empty()) {
                    // Avoid Windows .cmd argument escaping/length limits by folding complex system prompts into stdin
                    let safe_for_arg = !is_cmd_wrapper && sys.len() <= 16_000;
                    if safe_for_arg {
                        cmd.args(["--system-prompt", sys]);
                        stdin_payload = prompt;
                    } else {
                        stdin_payload = combine_system_and_prompt(Some(sys), &prompt);
                    }
                } else {
                    stdin_payload = prompt;
                }
            }
            CliKind::Codex => {
                cmd.args([
                    "exec",
                    "--json",
                    "--sandbox",
                    "read-only",
                    "--skip-git-repo-check",
                ]);
                if let Some(m) = model.as_deref() {
                    cmd.args(["--model", m]);
                }
                cmd.arg("-");
                stdin_payload = combine_system_and_prompt(system_prompt.as_deref(), &prompt);
            }
            CliKind::Gemini => {
                cmd.args(["-p", "", "--output-format", "stream-json"]);
                if let Some(m) = model.as_deref() {
                    cmd.args(["--model", m]);
                }
                stdin_payload = combine_system_and_prompt(system_prompt.as_deref(), &prompt);
            }
        }

        cmd.stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .kill_on_drop(true);

        let mut child = match cmd.spawn() {
            Ok(c) => c,
            Err(err) => {
                let msg = format!(
                    "启动 {} 失败：{err}（请确认已正确安装：{}）",
                    kind.display_name(),
                    kind.install_command()
                );
                on_event(StreamEvent::Error {
                    request_id,
                    code: "CLI_SPAWN_ERROR".into(),
                    message: msg.clone(),
                });
                return Err(AppError::Io(msg));
            }
        };

        // Spawn stderr consumer and stdin writer concurrently BEFORE reading stdout to prevent
        // pipe buffer deadlocks when prompt > 4KB or child writes aggressively to stdout/stderr.
        let stderr_handle = child.stderr.take().map(|mut stderr| {
            tokio::spawn(async move {
                let mut buf = Vec::new();
                let mut chunk = [0u8; 1024];
                while let Ok(n) = stderr.read(&mut chunk).await {
                    if n == 0 {
                        break;
                    }
                    if buf.len() < MAX_STDERR_BYTES {
                        let remain = MAX_STDERR_BYTES - buf.len();
                        buf.extend_from_slice(&chunk[..n.min(remain)]);
                    }
                }
                String::from_utf8_lossy(&buf).into_owned()
            })
        });

        let stdin_handle = child.stdin.take().map(|mut stdin| {
            let payload_bytes = stdin_payload.into_bytes();
            tokio::spawn(async move {
                if let Err(err) = stdin.write_all(&payload_bytes).await {
                    if err.kind() != std::io::ErrorKind::BrokenPipe {
                        tracing::warn!(error = %err, "Failed writing prompt to CLI stdin");
                    }
                }
                let _ = stdin.shutdown().await;
                drop(stdin);
            })
        });

        let Some(stdout) = child.stdout.take() else {
            if let Some(handle) = stdin_handle {
                handle.abort();
            }
            let _ = child.kill().await;
            let msg = format!("无法捕获 {} 标准输出流", kind.display_name());
            on_event(StreamEvent::Error {
                request_id,
                code: "CLI_IO_ERROR".into(),
                message: msg.clone(),
            });
            return Err(AppError::Io(msg));
        };

        let mut lines = BufReader::new(stdout).lines();
        let mut parser = CliStreamParser::new(kind);

        loop {
            let next_line = tokio::select! {
                _ = token.cancelled() => {
                    if let Some(ref handle) = stdin_handle {
                        handle.abort();
                    }
                    let _ = child.kill().await;
                    on_event(StreamEvent::Error {
                        request_id,
                        code: "CANCELLED".into(),
                        message: "Request aborted by user".into(),
                    });
                    return Err(AppError::Cancelled);
                }
                line = lines.next_line() => line,
            };

            match next_line {
                Ok(Some(line)) => {
                    if let Some(delta) = parser.parse_line(&line) {
                        if let Some(sse) = format_openai_sse_delta(
                            delta.content.as_deref(),
                            delta.reasoning.as_deref(),
                        ) {
                            on_event(StreamEvent::Chunk {
                                request_id: request_id.clone(),
                                data: sse,
                            });
                        }
                    }
                }
                Ok(None) => break,
                Err(err) => {
                    if let Some(ref handle) = stdin_handle {
                        handle.abort();
                    }
                    let _ = child.kill().await;
                    let msg = format!("读取 {} 输出流失败：{err}", kind.display_name());
                    on_event(StreamEvent::Error {
                        request_id,
                        code: "CLI_IO_ERROR".into(),
                        message: msg.clone(),
                    });
                    return Err(AppError::Io(msg));
                }
            }
        }

        let exit_status = tokio::select! {
            _ = token.cancelled() => {
                if let Some(ref handle) = stdin_handle {
                    handle.abort();
                }
                let _ = child.kill().await;
                on_event(StreamEvent::Error {
                    request_id,
                    code: "CANCELLED".into(),
                    message: "Request aborted by user".into(),
                });
                return Err(AppError::Cancelled);
            }
            st = child.wait() => st?,
        };

        if let Some(handle) = stdin_handle {
            let _ = handle.await;
        }

        let stderr_text = match stderr_handle {
            Some(handle) => handle.await.unwrap_or_default(),
            None => String::new(),
        };

        if !exit_status.success() || (parser.last_error().is_some() && !parser.has_emitted_any()) {
            let (err_code, msg) = diagnose_cli_error_with_code(
                kind,
                exit_status.code(),
                &stderr_text,
                parser.last_error(),
            );
            on_event(StreamEvent::Error {
                request_id,
                code: err_code.to_string(),
                message: msg.clone(),
            });
            return if err_code == "CLI_AUTH_REQUIRED" {
                Err(AppError::Auth(msg))
            } else {
                Err(AppError::Network(msg))
            };
        }

        on_event(StreamEvent::Chunk {
            request_id: request_id.clone(),
            data: "data: [DONE]\n\n".into(),
        });
        on_event(StreamEvent::Done { request_id });
        Ok(())
    }
}

// =============================================================================
// Android Stub
// =============================================================================

#[cfg(target_os = "android")]
fn android_stub_status(kind: CliKind) -> CliProviderStatus {
    CliProviderStatus {
        kind: kind.as_str().to_string(),
        protocol: kind.protocol().to_string(),
        name: kind.display_name().to_string(),
        installed: false,
        binary_path: None,
        version: None,
        logged_in: false,
        auth_method: None,
        account_hint: None,
        default_models: kind.default_models(),
        install_command: kind.install_command().to_string(),
        login_command: kind.login_command().to_string(),
        note: Some(ANDROID_UNSUPPORTED_MSG.to_string()),
    }
}

// =============================================================================
// Desktop Binary Resolution, Detection & Login Launch
// =============================================================================

#[cfg(not(target_os = "android"))]
pub fn resolve_cli_binary(
    kind: CliKind,
    custom_binary: Option<&str>,
) -> AppResult<Option<PathBuf>> {
    if let Some(raw) = custom_binary.map(str::trim).filter(|s| !s.is_empty()) {
        if raw.chars().any(|c| c.is_control()) {
            return Err(AppError::Validation(
                "自定义 CLI 路径不能包含控制字符".into(),
            ));
        }
        let path = PathBuf::from(raw);
        if !path.is_file() {
            return Err(AppError::Validation(format!(
                "指定的 CLI 可执行文件不存在：{raw}"
            )));
        }
        return Ok(Some(path));
    }

    let name = kind.as_str();

    #[cfg(target_os = "windows")]
    {
        let exts = ["cmd", "exe", "bat"];
        if let Some(path_os) = std::env::var_os("PATH") {
            for dir in std::env::split_paths(&path_os) {
                for ext in exts {
                    let candidate = dir.join(format!("{name}.{ext}"));
                    if candidate.is_file() {
                        return Ok(Some(candidate));
                    }
                }
                let bare = dir.join(name);
                if bare.is_file() {
                    return Ok(Some(bare));
                }
            }
        }

        let mut extra_dirs: Vec<PathBuf> = Vec::new();
        if let Some(appdata) = std::env::var_os("APPDATA") {
            extra_dirs.push(PathBuf::from(&appdata).join("npm"));
        }
        if let Some(home) = dirs::home_dir() {
            extra_dirs.push(home.join(".local").join("bin"));
            extra_dirs.push(home.join(".bun").join("bin"));
            extra_dirs.push(home.join("scoop").join("shims"));
            if kind == CliKind::Claude {
                extra_dirs.push(home.join(".claude").join("local"));
            }
        }
        if let Some(local_appdata) = std::env::var_os("LOCALAPPDATA") {
            let base = PathBuf::from(&local_appdata);
            extra_dirs.push(base.join("Programs").join(name));
            extra_dirs.push(base.join("Programs").join("claude-code"));
            extra_dirs.push(base.join("Volta").join("bin"));
        }
        if let Some(nvm) = std::env::var_os("NVM_SYMLINK") {
            extra_dirs.push(PathBuf::from(nvm));
        }

        for dir in extra_dirs {
            for ext in exts {
                let candidate = dir.join(format!("{name}.{ext}"));
                if candidate.is_file() {
                    return Ok(Some(candidate));
                }
            }
        }
        Ok(None)
    }

    #[cfg(not(target_os = "windows"))]
    {
        if let Some(path_os) = std::env::var_os("PATH") {
            for dir in std::env::split_paths(&path_os) {
                let candidate = dir.join(name);
                if candidate.is_file() {
                    return Ok(Some(candidate));
                }
            }
        }

        let mut extra_dirs: Vec<PathBuf> = vec![
            PathBuf::from("/opt/homebrew/bin"),
            PathBuf::from("/usr/local/bin"),
        ];
        if let Some(home) = dirs::home_dir() {
            extra_dirs.push(home.join(".local").join("bin"));
            extra_dirs.push(home.join(".npm-global").join("bin"));
            extra_dirs.push(home.join(".volta").join("bin"));
            extra_dirs.push(home.join(".bun").join("bin"));
            if kind == CliKind::Claude {
                extra_dirs.push(home.join(".claude").join("local"));
            }
        }

        for dir in extra_dirs {
            let candidate = dir.join(name);
            if candidate.is_file() {
                return Ok(Some(candidate));
            }
        }
        Ok(None)
    }
}

/// Builds a `tokio::process::Command` that runs silently without flashing a console window on Windows.
/// Returns `(command, is_cmd_wrapper)`.
#[cfg(not(target_os = "android"))]
fn build_silent_tokio_command(binary_path: &Path) -> (tokio::process::Command, bool) {
    #[cfg(target_os = "windows")]
    {
        let ext = binary_path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase());
        if matches!(ext.as_deref(), Some("cmd") | Some("bat")) {
            if let Some((node_exe, script_path)) = try_resolve_npm_cmd_to_node(binary_path) {
                let mut cmd = tokio::process::Command::new(node_exe);
                cmd.arg(script_path);
                cmd.creation_flags(CREATE_NO_WINDOW);
                return (cmd, false);
            }
            let mut cmd = tokio::process::Command::new(binary_path);
            cmd.creation_flags(CREATE_NO_WINDOW);
            return (cmd, true);
        }
        let mut cmd = tokio::process::Command::new(binary_path);
        cmd.creation_flags(CREATE_NO_WINDOW);
        (cmd, false)
    }

    #[cfg(not(target_os = "windows"))]
    {
        (tokio::process::Command::new(binary_path), false)
    }
}

/// Resolves an npm-generated Windows `.cmd` shim directly to `(node.exe, script.js)` so that
/// UTF-8 / multiline arguments and stdin never hit `cmd.exe` quoting or length limits.
#[cfg(any(target_os = "windows", test))]
fn extract_npm_cmd_script_relpath(cmd_contents: &str) -> Option<String> {
    // Real npm shims start with `IF EXIST "%dp0%\node.exe"`, followed by the JS entrypoint:
    // `"%_prog%"  "%dp0%\node_modules\@anthropic-ai\claude-code\cli.js" %*`
    // Scan ALL marker occurrences so `node.exe` does not shadow the actual `.js/.mjs/.cjs` script.
    for marker in ["%dp0%\\", "%~dp0\\"] {
        for (idx, _) in cmd_contents.match_indices(marker) {
            let after = &cmd_contents[idx + marker.len()..];
            let is_quoted = idx > 0 && cmd_contents.as_bytes()[idx - 1] == b'"';
            let end = if is_quoted {
                after.find('"').unwrap_or(after.len())
            } else {
                after
                    .find(|c: char| c.is_whitespace() || c == '"')
                    .unwrap_or(after.len())
            };
            let rel = after[..end].trim();
            if rel.is_empty() || rel.contains("..") {
                continue;
            }
            let lower = rel.to_ascii_lowercase();
            if lower.ends_with(".js") || lower.ends_with(".mjs") || lower.ends_with(".cjs") {
                return Some(rel.to_string());
            }
        }
    }
    None
}

#[cfg(target_os = "windows")]
fn try_resolve_npm_cmd_to_node(cmd_path: &Path) -> Option<(PathBuf, PathBuf)> {
    let meta = std::fs::metadata(cmd_path).ok()?;
    if meta.len() > 16 * 1024 {
        return None;
    }
    let contents = std::fs::read_to_string(cmd_path).ok()?;
    let rel = extract_npm_cmd_script_relpath(&contents)?;
    let cmd_dir = cmd_path.parent()?;
    let script_path = cmd_dir.join(rel);
    if !script_path.is_file() {
        return None;
    }

    let local_node = cmd_dir.join("node.exe");
    if local_node.is_file() {
        return Some((local_node, script_path));
    }

    if let Some(path_os) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path_os) {
            let node_candidate = dir.join("node.exe");
            if node_candidate.is_file() {
                return Some((node_candidate, script_path));
            }
        }
    }
    None
}

#[cfg(not(target_os = "android"))]
async fn run_silent_probe(
    binary_path: &Path,
    args: &[&str],
    timeout_secs: u64,
    env_overrides: &[(String, String)],
) -> Option<(bool, String, String)> {
    use std::process::Stdio;

    let (mut cmd, _) = build_silent_tokio_command(binary_path);
    for (k, v) in env_overrides {
        cmd.env(k, v);
    }
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);

    let child = cmd.spawn().ok()?;
    let output = tokio::time::timeout(
        Duration::from_secs(timeout_secs),
        child.wait_with_output(),
    )
    .await
    .ok()?
    .ok()?;

    let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&output.stderr).into_owned();
    Some((output.status.success(), stdout, stderr))
}

#[cfg(not(target_os = "android"))]
fn lookup_env_override(env_overrides: &[(String, String)], key: &str) -> Option<PathBuf> {
    env_overrides
        .iter()
        .rev()
        .find(|(k, _)| k.eq_ignore_ascii_case(key))
        .map(|(_, v)| v.trim().to_string())
        .or_else(|| std::env::var(key).ok().map(|v| v.trim().to_string()))
        .filter(|v| !v.is_empty())
        .map(PathBuf::from)
}

#[cfg(not(target_os = "android"))]
async fn detect_single_cli(
    kind: CliKind,
    custom_binary: Option<&str>,
    env_overrides: &[(String, String)],
) -> CliProviderStatus {
    let binary = resolve_cli_binary(kind, custom_binary).ok().flatten();
    let installed = binary.is_some();
    let binary_path = binary.as_ref().map(|p| p.to_string_lossy().into_owned());

    let version = if let Some(ref path) = binary {
        detect_cli_version(path, env_overrides).await
    } else {
        None
    };

    let (logged_in, auth_method, account_hint) =
        detect_cli_auth(kind, binary.as_deref(), env_overrides).await;

    let note = if !installed {
        Some("尚未检测到安装，请先执行安装命令后点击「我已登录，重新检测」".to_string())
    } else if !logged_in {
        Some("已检测到 CLI，尚未完成登录授权，请点击「在终端中登录」完成后点击「我已登录，重新检测」".to_string())
    } else {
        None
    };

    CliProviderStatus {
        kind: kind.as_str().to_string(),
        protocol: kind.protocol().to_string(),
        name: kind.display_name().to_string(),
        installed,
        binary_path,
        version,
        logged_in,
        auth_method,
        account_hint,
        default_models: kind.default_models(),
        install_command: kind.install_command().to_string(),
        login_command: kind.login_command().to_string(),
        note,
    }
}

#[cfg(not(target_os = "android"))]
async fn detect_cli_version(
    binary_path: &Path,
    env_overrides: &[(String, String)],
) -> Option<String> {
    let (_, stdout, stderr) =
        run_silent_probe(binary_path, &["--version"], VERSION_TIMEOUT_SECS, env_overrides).await?;
    let source = if !stdout.trim().is_empty() {
        stdout
    } else {
        stderr
    };
    source
        .lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .map(|line| truncate_chars(line, 80))
}

#[cfg(not(target_os = "android"))]
async fn detect_cli_auth(
    kind: CliKind,
    binary_path: Option<&Path>,
    env_overrides: &[(String, String)],
) -> (bool, Option<String>, Option<String>) {
    match kind {
        CliKind::Claude => detect_claude_auth(binary_path, env_overrides).await,
        CliKind::Codex => detect_codex_auth(binary_path, env_overrides).await,
        CliKind::Gemini => detect_gemini_auth(env_overrides).await,
    }
}

#[cfg(not(target_os = "android"))]
async fn detect_claude_auth(
    binary_path: Option<&Path>,
    env_overrides: &[(String, String)],
) -> (bool, Option<String>, Option<String>) {
    let mut logged_in = false;
    let mut auth_method: Option<String> = None;
    let mut account_hint: Option<String> = None;

    let claude_dir = lookup_env_override(env_overrides, "CLAUDE_CONFIG_DIR")
        .or_else(|| dirs::home_dir().map(|h| h.join(".claude")));

    if let Some(ref cdir) = claude_dir {
        // Check <CLAUDE_CONFIG_DIR>/.credentials.json (default ~/.claude/.credentials.json)
        let creds_path = cdir.join(".credentials.json");
        if let Ok(raw) = std::fs::read_to_string(&creds_path) {
            if let Ok(val) = serde_json::from_str::<JsonValue>(&raw) {
                let oauth = val.get("claudeAiOauth");
                let has_token = oauth
                    .and_then(|o| o.get("accessToken").or_else(|| o.get("refreshToken")))
                    .and_then(JsonValue::as_str)
                    .is_some_and(|s| !s.trim().is_empty());
                if has_token {
                    logged_in = true;
                    auth_method = Some("oauth".to_string());
                    if let Some(sub) = oauth
                        .and_then(|o| o.get("subscriptionType"))
                        .and_then(JsonValue::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                    {
                        account_hint = Some(sub.to_string());
                    }
                }
            }
        }
    }

    // Optional email hint in <CLAUDE_CONFIG_DIR>/.claude.json or ~/.claude.json
    let claude_json_candidates: Vec<PathBuf> = [
        claude_dir.as_ref().map(|d| d.join(".claude.json")),
        dirs::home_dir().map(|h| h.join(".claude.json")),
    ]
    .into_iter()
    .flatten()
    .collect();
    for claude_json in claude_json_candidates {
        if let Ok(raw) = std::fs::read_to_string(&claude_json) {
            if let Ok(val) = serde_json::from_str::<JsonValue>(&raw) {
                if let Some(email) = val
                    .get("oauthAccount")
                    .and_then(|o| o.get("emailAddress"))
                    .and_then(JsonValue::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    account_hint = Some(email.to_string());
                    break;
                }
            }
        }
    }

    if !logged_in
        && std::env::var("ANTHROPIC_API_KEY")
            .ok()
            .is_some_and(|v| !v.trim().is_empty())
    {
        logged_in = true;
        auth_method = Some("api_key".to_string());
    }

    if !logged_in {
        if let Some(bin) = binary_path {
            if let Some((ok, stdout, stderr)) =
                run_silent_probe(bin, &["auth", "status"], PROBE_TIMEOUT_SECS, env_overrides).await
            {
                let combined = if !stdout.trim().is_empty() {
                    stdout
                } else {
                    stderr
                };
                if let Ok(val) = serde_json::from_str::<JsonValue>(combined.trim()) {
                    let is_logged = val
                        .get("loggedIn")
                        .or_else(|| val.get("authenticated"))
                        .and_then(JsonValue::as_bool)
                        .unwrap_or(false);
                    if is_logged {
                        logged_in = true;
                        let method = val
                            .get("authMethod")
                            .and_then(JsonValue::as_str)
                            .map(|m| m.to_ascii_lowercase());
                        auth_method = Some(match method.as_deref() {
                            Some(m) if m.contains("oauth") || m.contains("claude") => {
                                "oauth".to_string()
                            }
                            Some(m) if m.contains("api") => "api_key".to_string(),
                            _ => "cli_session".to_string(),
                        });
                        account_hint = val
                            .get("email")
                            .or_else(|| val.get("orgName"))
                            .or_else(|| val.get("subscriptionType"))
                            .and_then(JsonValue::as_str)
                            .map(str::trim)
                            .filter(|s| !s.is_empty())
                            .map(str::to_string);
                    }
                } else if ok {
                    let lower = combined.to_ascii_lowercase();
                    if (lower.contains("logged in") || lower.contains("authenticated"))
                        && !lower.contains("not logged in")
                        && !lower.contains("logged out")
                    {
                        logged_in = true;
                        auth_method = Some("cli_session".to_string());
                    }
                }
            }
        }
    }

    (logged_in, auth_method, account_hint)
}

#[cfg(not(target_os = "android"))]
async fn detect_codex_auth(
    binary_path: Option<&Path>,
    env_overrides: &[(String, String)],
) -> (bool, Option<String>, Option<String>) {
    let mut logged_in = false;
    let mut auth_method: Option<String> = None;
    let mut account_hint: Option<String> = None;

    let codex_home = lookup_env_override(env_overrides, "CODEX_HOME")
        .or_else(|| dirs::home_dir().map(|h| h.join(".codex")));

    if let Some(cdir) = codex_home {
        let auth_path = cdir.join("auth.json");
        if let Ok(raw) = std::fs::read_to_string(&auth_path) {
            if let Ok(val) = serde_json::from_str::<JsonValue>(&raw) {
                let tokens = val.get("tokens");
                let has_tokens = tokens
                    .and_then(|t| {
                        t.get("access_token")
                            .or_else(|| t.get("id_token"))
                            .or_else(|| t.get("refresh_token"))
                    })
                    .and_then(JsonValue::as_str)
                    .is_some_and(|s| !s.trim().is_empty());
                let has_file_api_key = val
                    .get("OPENAI_API_KEY")
                    .and_then(JsonValue::as_str)
                    .is_some_and(|s| !s.trim().is_empty());

                if has_tokens {
                    logged_in = true;
                    let mode = val
                        .get("auth_mode")
                        .and_then(JsonValue::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty());
                    auth_method = Some(match mode {
                        Some(m) if m.to_ascii_lowercase().contains("api") => "api_key".to_string(),
                        _ => "oauth".to_string(),
                    });
                    account_hint = tokens
                        .and_then(|t| t.get("account_id"))
                        .and_then(JsonValue::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                        .map(|s| format!("account:{}", truncate_chars(s, 18)))
                        .or_else(|| mode.map(str::to_string));
                } else if has_file_api_key {
                    logged_in = true;
                    auth_method = Some("api_key".to_string());
                }
            }
        }
    }

    if !logged_in
        && std::env::var("OPENAI_API_KEY")
            .ok()
            .is_some_and(|v| !v.trim().is_empty())
    {
        logged_in = true;
        auth_method = Some("api_key".to_string());
    }

    if !logged_in {
        if let Some(bin) = binary_path {
            if let Some((ok, stdout, stderr)) =
                run_silent_probe(bin, &["login", "status"], PROBE_TIMEOUT_SECS, env_overrides).await
            {
                let combined = format!("{stdout}\n{stderr}");
                let lower = combined.to_ascii_lowercase();
                if ok
                    && (lower.contains("logged in") || lower.contains("authenticated"))
                    && !lower.contains("not logged in")
                {
                    logged_in = true;
                    auth_method = Some("cli_session".to_string());
                    account_hint = combined
                        .lines()
                        .map(str::trim)
                        .find(|l| !l.is_empty())
                        .map(|l| truncate_chars(l, 60));
                }
            }
        }
    }

    (logged_in, auth_method, account_hint)
}

#[cfg(not(target_os = "android"))]
async fn detect_gemini_auth(
    env_overrides: &[(String, String)],
) -> (bool, Option<String>, Option<String>) {
    let mut logged_in = false;
    let mut auth_method: Option<String> = None;
    let mut account_hint: Option<String> = None;

    let gemini_dir = lookup_env_override(env_overrides, "GEMINI_CLI_HOME")
        .map(|base| {
            if base.join(".gemini").is_dir() {
                base.join(".gemini")
            } else {
                base
            }
        })
        .or_else(|| dirs::home_dir().map(|h| h.join(".gemini")));

    if let Some(gemini_dir) = gemini_dir {
        let oauth_path = gemini_dir.join("oauth_creds.json");
        if let Ok(raw) = std::fs::read_to_string(&oauth_path) {
            if let Ok(val) = serde_json::from_str::<JsonValue>(&raw) {
                let has_token = val
                    .get("access_token")
                    .or_else(|| val.get("refresh_token"))
                    .and_then(JsonValue::as_str)
                    .is_some_and(|s| !s.trim().is_empty());
                if has_token {
                    logged_in = true;
                    auth_method = Some("oauth".to_string());
                }
            }
        }

        let accounts_path = gemini_dir.join("google_accounts.json");
        if let Ok(raw) = std::fs::read_to_string(&accounts_path) {
            if let Ok(val) = serde_json::from_str::<JsonValue>(&raw) {
                if let Some(active) = val
                    .get("active")
                    .and_then(JsonValue::as_str)
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                {
                    account_hint = Some(active.to_string());
                    if !logged_in {
                        logged_in = true;
                        auth_method = Some("oauth".to_string());
                    }
                }
            }
        }
    }

    if !logged_in {
        let has_env = std::env::var("GEMINI_API_KEY")
            .ok()
            .is_some_and(|v| !v.trim().is_empty())
            || std::env::var("GOOGLE_API_KEY")
                .ok()
                .is_some_and(|v| !v.trim().is_empty());
        if has_env {
            logged_in = true;
            auth_method = Some("api_key".to_string());
        }
    }

    (logged_in, auth_method, account_hint)
}

#[cfg(not(target_os = "android"))]
fn launch_terminal_login(
    kind: CliKind,
    binary_path: &Path,
    env_overrides: &[(String, String)],
) -> AppResult<CliLoginLaunchResult> {
    let display_cmd = kind.login_command().to_string();
    let bin_str = binary_path.to_string_lossy().into_owned();

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;

        // Guard against cmd.exe shell metacharacters in executable path
        if bin_str
            .chars()
            .any(|c| c.is_control() || matches!(c, '"' | '&' | '|' | '<' | '>' | '^' | '%' | '!'))
        {
            return Err(AppError::Validation(
                "CLI 可执行文件路径包含不安全字符，请手动在终端执行登录命令".into(),
            ));
        }

        let args_suffix = if kind.login_args().is_empty() {
            String::new()
        } else {
            format!(" {}", kind.login_args().join(" "))
        };
        let raw_cmd = format!(
            "call \"{bin_str}\"{args_suffix} & echo. & echo [Universal Office] 登录完成后请关闭此窗口，并返回应用点击「我已登录，重新检测」。"
        );

        let mut cmd = std::process::Command::new("cmd.exe");
        for (k, v) in env_overrides {
            cmd.env(k, v);
        }
        cmd.creation_flags(CREATE_NEW_CONSOLE);
        cmd.arg("/D").arg("/K").raw_arg(&raw_cmd);

        match cmd.spawn() {
            Ok(_) => Ok(CliLoginLaunchResult {
                ok: true,
                launched: true,
                command: display_cmd,
                message: format!(
                    "已在系统终端启动 {} 官方登录，请在弹出的窗口与浏览器中完成授权后返回点击「我已登录，重新检测」",
                    kind.display_name()
                ),
            }),
            Err(err) => Ok(CliLoginLaunchResult {
                ok: false,
                launched: false,
                command: display_cmd,
                message: format!(
                    "唤起终端失败（{err}），请手动打开终端执行 `{}` 完成登录",
                    kind.login_command()
                ),
            }),
        }
    }

    #[cfg(target_os = "macos")]
    {
        if bin_str
            .chars()
            .any(|c| c.is_control() || matches!(c, '\'' | '"' | '`' | '$' | ';' | '&' | '|'))
        {
            return Err(AppError::Validation(
                "CLI 可执行文件路径包含不安全字符，请手动在终端执行登录命令".into(),
            ));
        }
        let args_part = if kind.login_args().is_empty() {
            String::new()
        } else {
            format!(" {}", kind.login_args().join(" "))
        };
        let mut env_prefix = String::new();
        for (k, v) in env_overrides {
            if !v
                .chars()
                .any(|c| c.is_control() || matches!(c, '\'' | '"' | '`' | '$' | ';' | '&' | '|'))
            {
                env_prefix.push_str(&format!("{k}='{v}' "));
            }
        }
        let shell_cmd = format!("{env_prefix}'{bin_str}'{args_part}");
        let escaped = shell_cmd.replace('\\', "\\\\").replace('"', "\\\"");
        let script = format!(
            "tell application \"Terminal\"\nactivate\ndo script \"{escaped}\"\nend tell"
        );

        match std::process::Command::new("osascript")
            .args(["-e", &script])
            .spawn()
        {
            Ok(_) => Ok(CliLoginLaunchResult {
                ok: true,
                launched: true,
                command: display_cmd,
                message: format!(
                    "已通过系统终端启动 {} 官方登录，完成授权后请返回点击「我已登录，重新检测」",
                    kind.display_name()
                ),
            }),
            Err(err) => Ok(CliLoginLaunchResult {
                ok: false,
                launched: false,
                command: display_cmd,
                message: format!(
                    "唤起终端失败（{err}），请手动执行 `{}` 完成登录",
                    kind.login_command()
                ),
            }),
        }
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        let candidates: [(&str, &[&str]); 5] = [
            ("x-terminal-emulator", &["-e"]),
            ("gnome-terminal", &["--"]),
            ("konsole", &["-e"]),
            ("xfce4-terminal", &["-x"]),
            ("xterm", &["-e"]),
        ];
        for (term, prefix) in candidates {
            let mut cmd = std::process::Command::new(term);
            for (k, v) in env_overrides {
                cmd.env(k, v);
            }
            cmd.args(prefix).arg(&bin_str).args(kind.login_args());
            if cmd.spawn().is_ok() {
                return Ok(CliLoginLaunchResult {
                    ok: true,
                    launched: true,
                    command: display_cmd,
                    message: format!(
                        "已通过 {term} 启动 {} 官方登录，完成授权后请返回点击「我已登录，重新检测」",
                        kind.display_name()
                    ),
                });
            }
        }
        Ok(CliLoginLaunchResult {
            ok: true,
            launched: false,
            command: display_cmd,
            message: format!(
                "未找到可用的图形终端模拟器，请手动在终端执行 `{}` 后返回点击「我已登录，重新检测」",
                kind.login_command()
            ),
        })
    }
}

// =============================================================================
// Prompt Extraction, NDJSON Streaming Parser & OpenAI SSE Formatter
// =============================================================================

#[cfg(not(target_os = "android"))]
fn extract_prompt_and_system(body: &JsonValue) -> AppResult<(String, Option<String>)> {
    let mut system_prompt = body
        .get("systemPrompt")
        .or_else(|| body.get("system_prompt"))
        .or_else(|| body.get("system"))
        .and_then(JsonValue::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    if let Some(prompt) = body
        .get("prompt")
        .and_then(JsonValue::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        return Ok((prompt.to_string(), system_prompt));
    }

    // Fallback: synthesize from OpenAI-style `messages` array if `prompt` is absent
    if let Some(messages) = body.get("messages").and_then(JsonValue::as_array) {
        let mut sys_parts: Vec<String> = Vec::new();
        let mut conv_parts: Vec<String> = Vec::new();
        for msg in messages {
            let role = msg
                .get("role")
                .and_then(JsonValue::as_str)
                .unwrap_or("user");
            let text = extract_message_content_text(msg.get("content"));
            let trimmed = text.trim();
            if trimmed.is_empty() {
                continue;
            }
            if role == "system" {
                sys_parts.push(trimmed.to_string());
            } else {
                conv_parts.push(format!("[{role}]\n{trimmed}"));
            }
        }
        if system_prompt.is_none() && !sys_parts.is_empty() {
            system_prompt = Some(sys_parts.join("\n\n"));
        }
        if !conv_parts.is_empty() {
            return Ok((conv_parts.join("\n\n"), system_prompt));
        }
    }

    Err(AppError::Validation(
        "CLI 请求缺少有效的 prompt 内容".into(),
    ))
}

#[cfg(not(target_os = "android"))]
fn extract_message_content_text(content: Option<&JsonValue>) -> String {
    match content {
        Some(JsonValue::String(s)) => s.clone(),
        Some(JsonValue::Array(parts)) => parts
            .iter()
            .filter_map(|p| {
                p.get("text")
                    .and_then(JsonValue::as_str)
                    .or_else(|| p.as_str())
            })
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

#[cfg(not(target_os = "android"))]
fn combine_system_and_prompt(system_prompt: Option<&str>, prompt: &str) -> String {
    match system_prompt.map(str::trim).filter(|s| !s.is_empty()) {
        Some(sys) => format!("[System Instructions]\n{sys}\n\n[User Request]\n{prompt}"),
        None => prompt.to_string(),
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ParsedCliDelta {
    pub content: Option<String>,
    pub reasoning: Option<String>,
}

/// Stateful NDJSON line parser translating Claude Code / OpenAI Codex / Gemini CLI
/// streaming events into unified content/reasoning deltas while preventing duplicate output.
#[derive(Debug)]
pub struct CliStreamParser {
    kind: CliKind,
    emitted_content_delta: bool,
    emitted_reasoning_delta: bool,
    emitted_any: bool,
    streamed_item_ids: HashSet<String>,
    last_error: Option<String>,
}

impl CliStreamParser {
    pub fn new(kind: CliKind) -> Self {
        Self {
            kind,
            emitted_content_delta: false,
            emitted_reasoning_delta: false,
            emitted_any: false,
            streamed_item_ids: HashSet::new(),
            last_error: None,
        }
    }

    pub fn has_emitted_any(&self) -> bool {
        self.emitted_any
    }

    pub fn last_error(&self) -> Option<&str> {
        self.last_error.as_deref()
    }

    pub fn parse_line(&mut self, line: &str) -> Option<ParsedCliDelta> {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            return None;
        }

        let Ok(val) = serde_json::from_str::<JsonValue>(trimmed) else {
            // Plain-text fallback (e.g. non-JSON CLI text output)
            self.emitted_content_delta = true;
            self.emitted_any = true;
            return Some(ParsedCliDelta {
                content: Some(format!("{line}\n")),
                reasoning: None,
            });
        };

        let delta = match self.kind {
            CliKind::Claude => self.parse_claude_event(&val),
            CliKind::Codex => self.parse_codex_event(&val),
            CliKind::Gemini => self.parse_gemini_event(&val),
        };

        if let Some(ref d) = delta {
            if d.content.as_deref().is_some_and(|s| !s.is_empty())
                || d.reasoning.as_deref().is_some_and(|s| !s.is_empty())
            {
                self.emitted_any = true;
                return delta;
            }
        }
        None
    }

    fn parse_claude_event(&mut self, val: &JsonValue) -> Option<ParsedCliDelta> {
        let ev_type = val.get("type").and_then(JsonValue::as_str).unwrap_or("");
        match ev_type {
            "stream_event" => {
                let inner = val.get("event")?;
                let inner_type = inner.get("type").and_then(JsonValue::as_str).unwrap_or("");
                match inner_type {
                    "message_start" => {
                        self.emitted_content_delta = false;
                        self.emitted_reasoning_delta = false;
                        None
                    }
                    "content_block_delta" => self.parse_claude_block_delta(inner.get("delta")?),
                    "error" => {
                        if let Some(msg) = extract_json_error_message(inner) {
                            self.last_error = Some(msg);
                        }
                        None
                    }
                    _ => None,
                }
            }
            "content_block_delta" => self.parse_claude_block_delta(val.get("delta")?),
            "assistant" => {
                let blocks = val
                    .get("message")
                    .and_then(|m| m.get("content"))
                    .or_else(|| val.get("content"))
                    .and_then(JsonValue::as_array)?;

                let mut text_out = String::new();
                let mut thinking_out = String::new();

                for block in blocks {
                    let btype = block.get("type").and_then(JsonValue::as_str).unwrap_or("");
                    match btype {
                        "text" if !self.emitted_content_delta => {
                            if let Some(t) = block.get("text").and_then(JsonValue::as_str) {
                                text_out.push_str(t);
                            }
                        }
                        "thinking" if !self.emitted_reasoning_delta => {
                            if let Some(t) = block.get("thinking").and_then(JsonValue::as_str) {
                                thinking_out.push_str(t);
                            }
                        }
                        _ => {}
                    }
                }

                if !text_out.is_empty() {
                    self.emitted_content_delta = true;
                }
                if !thinking_out.is_empty() {
                    self.emitted_reasoning_delta = true;
                }
                if text_out.is_empty() && thinking_out.is_empty() {
                    None
                } else {
                    Some(ParsedCliDelta {
                        content: (!text_out.is_empty()).then_some(text_out),
                        reasoning: (!thinking_out.is_empty()).then_some(thinking_out),
                    })
                }
            }
            "result" => {
                if val.get("is_error").and_then(JsonValue::as_bool) == Some(true) {
                    if let Some(err_str) = val
                        .get("result")
                        .or_else(|| val.get("error"))
                        .and_then(JsonValue::as_str)
                        .map(str::trim)
                        .filter(|s| !s.is_empty())
                    {
                        self.last_error = Some(err_str.to_string());
                    }
                    return None;
                }
                if !self.emitted_content_delta {
                    if let Some(res) = val
                        .get("result")
                        .and_then(JsonValue::as_str)
                        .filter(|s| !s.is_empty())
                    {
                        self.emitted_content_delta = true;
                        return Some(ParsedCliDelta {
                            content: Some(res.to_string()),
                            reasoning: None,
                        });
                    }
                }
                None
            }
            "error" => {
                if let Some(msg) = extract_json_error_message(val) {
                    self.last_error = Some(msg);
                }
                None
            }
            _ => None,
        }
    }

    fn parse_claude_block_delta(&mut self, delta: &JsonValue) -> Option<ParsedCliDelta> {
        let dtype = delta.get("type").and_then(JsonValue::as_str).unwrap_or("");
        match dtype {
            "text_delta" => {
                let text = delta.get("text").and_then(JsonValue::as_str)?;
                if text.is_empty() {
                    return None;
                }
                self.emitted_content_delta = true;
                Some(ParsedCliDelta {
                    content: Some(text.to_string()),
                    reasoning: None,
                })
            }
            "thinking_delta" => {
                let thinking = delta.get("thinking").and_then(JsonValue::as_str)?;
                if thinking.is_empty() {
                    return None;
                }
                self.emitted_reasoning_delta = true;
                Some(ParsedCliDelta {
                    content: None,
                    reasoning: Some(thinking.to_string()),
                })
            }
            _ => None,
        }
    }

    fn parse_codex_event(&mut self, val: &JsonValue) -> Option<ParsedCliDelta> {
        let ev_type = val.get("type").and_then(JsonValue::as_str).unwrap_or("");
        match ev_type {
            "item.delta" | "agent_message_delta" | "response.output_text.delta" => {
                let text = val
                    .get("delta")
                    .and_then(|d| {
                        d.as_str()
                            .or_else(|| d.get("text").and_then(JsonValue::as_str))
                    })
                    .or_else(|| val.get("text").and_then(JsonValue::as_str))?;
                if text.is_empty() {
                    return None;
                }
                if let Some(id) = val
                    .get("item_id")
                    .or_else(|| val.get("id"))
                    .or_else(|| val.get("item").and_then(|i| i.get("id")))
                    .and_then(JsonValue::as_str)
                {
                    self.streamed_item_ids.insert(id.to_string());
                }
                self.emitted_content_delta = true;
                Some(ParsedCliDelta {
                    content: Some(text.to_string()),
                    reasoning: None,
                })
            }
            "item.completed" => {
                let item = val.get("item")?;
                let item_id = item.get("id").and_then(JsonValue::as_str);
                if let Some(id) = item_id {
                    if self.streamed_item_ids.contains(id) {
                        return None;
                    }
                }
                let item_type = item.get("type").and_then(JsonValue::as_str).unwrap_or("");
                match item_type {
                    "agent_message" | "message" => {
                        if item_id.is_none() && self.emitted_content_delta {
                            return None;
                        }
                        let text = extract_codex_item_text(item)?;
                        if text.is_empty() {
                            return None;
                        }
                        self.emitted_content_delta = true;
                        Some(ParsedCliDelta {
                            content: Some(text),
                            reasoning: None,
                        })
                    }
                    "reasoning" => {
                        let text = extract_codex_item_text(item)?;
                        if text.is_empty() {
                            return None;
                        }
                        self.emitted_reasoning_delta = true;
                        Some(ParsedCliDelta {
                            content: None,
                            reasoning: Some(text),
                        })
                    }
                    _ => None,
                }
            }
            "error" | "turn.failed" => {
                if let Some(msg) = extract_json_error_message(val) {
                    self.last_error = Some(msg);
                }
                None
            }
            _ => None,
        }
    }

    fn parse_gemini_event(&mut self, val: &JsonValue) -> Option<ParsedCliDelta> {
        let ev_type = val.get("type").and_then(JsonValue::as_str).unwrap_or("");
        match ev_type {
            "message" => {
                let role = val
                    .get("role")
                    .and_then(JsonValue::as_str)
                    .unwrap_or("assistant");
                if role.eq_ignore_ascii_case("user") || role.eq_ignore_ascii_case("system") {
                    return None;
                }
                let is_delta = val.get("delta").and_then(JsonValue::as_bool).unwrap_or(false);
                if !is_delta && self.emitted_content_delta {
                    return None;
                }
                let text = extract_gemini_content_text(val.get("content"))?;
                if text.is_empty() {
                    return None;
                }
                self.emitted_content_delta = true;
                Some(ParsedCliDelta {
                    content: Some(text),
                    reasoning: None,
                })
            }
            "delta" | "content" => {
                let text = val
                    .get("delta")
                    .and_then(JsonValue::as_str)
                    .or_else(|| val.get("text").and_then(JsonValue::as_str))
                    .or_else(|| val.get("content").and_then(JsonValue::as_str))?;
                if text.is_empty() {
                    return None;
                }
                self.emitted_content_delta = true;
                Some(ParsedCliDelta {
                    content: Some(text.to_string()),
                    reasoning: None,
                })
            }
            "thought" | "thinking" => {
                let text = val
                    .get("content")
                    .and_then(JsonValue::as_str)
                    .or_else(|| val.get("text").and_then(JsonValue::as_str))?;
                if text.is_empty() {
                    return None;
                }
                self.emitted_reasoning_delta = true;
                Some(ParsedCliDelta {
                    content: None,
                    reasoning: Some(text.to_string()),
                })
            }
            "result" | "response" => {
                let status_err = val
                    .get("status")
                    .and_then(JsonValue::as_str)
                    .is_some_and(|s| s.eq_ignore_ascii_case("error"));
                if status_err || val.get("error").is_some() {
                    if let Some(msg) = extract_json_error_message(val) {
                        self.last_error = Some(msg);
                    }
                    return None;
                }
                if !self.emitted_content_delta {
                    let text = val
                        .get("response")
                        .and_then(JsonValue::as_str)
                        .or_else(|| val.get("text").and_then(JsonValue::as_str))
                        .or_else(|| val.get("content").and_then(JsonValue::as_str))
                        .filter(|s| !s.is_empty())?;
                    self.emitted_content_delta = true;
                    return Some(ParsedCliDelta {
                        content: Some(text.to_string()),
                        reasoning: None,
                    });
                }
                None
            }
            "error" => {
                if let Some(msg) = extract_json_error_message(val) {
                    self.last_error = Some(msg);
                }
                None
            }
            _ => {
                // Direct JSON object with `response` field (e.g. single-object `--output-format json`)
                if !self.emitted_content_delta {
                    if let Some(resp) = val
                        .get("response")
                        .and_then(JsonValue::as_str)
                        .filter(|s| !s.is_empty())
                    {
                        self.emitted_content_delta = true;
                        return Some(ParsedCliDelta {
                            content: Some(resp.to_string()),
                            reasoning: None,
                        });
                    }
                }
                None
            }
        }
    }
}

fn extract_codex_item_text(item: &JsonValue) -> Option<String> {
    if let Some(text) = item.get("text").and_then(JsonValue::as_str) {
        return Some(text.to_string());
    }
    if let Some(summary) = item.get("summary").and_then(JsonValue::as_array) {
        let joined = summary
            .iter()
            .filter_map(|s| s.get("text").and_then(JsonValue::as_str).or_else(|| s.as_str()))
            .collect::<Vec<_>>()
            .join("\n");
        if !joined.is_empty() {
            return Some(joined);
        }
    }
    if let Some(content) = item.get("content").and_then(JsonValue::as_array) {
        let joined = content
            .iter()
            .filter_map(|c| c.get("text").and_then(JsonValue::as_str).or_else(|| c.as_str()))
            .collect::<Vec<_>>()
            .join("");
        if !joined.is_empty() {
            return Some(joined);
        }
    }
    None
}

fn extract_gemini_content_text(content: Option<&JsonValue>) -> Option<String> {
    match content? {
        JsonValue::String(s) => Some(s.clone()),
        JsonValue::Array(parts) => {
            let joined = parts
                .iter()
                .filter_map(|p| p.get("text").and_then(JsonValue::as_str).or_else(|| p.as_str()))
                .collect::<Vec<_>>()
                .join("");
            if joined.is_empty() {
                None
            } else {
                Some(joined)
            }
        }
        _ => None,
    }
}

fn extract_json_error_message(val: &JsonValue) -> Option<String> {
    val.get("error")
        .and_then(|e| {
            e.get("message")
                .and_then(JsonValue::as_str)
                .or_else(|| e.as_str())
        })
        .or_else(|| val.get("message").and_then(JsonValue::as_str))
        .or_else(|| val.get("detail").and_then(JsonValue::as_str))
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string)
}

/// Formats content and/or reasoning text into an OpenAI-compatible SSE chunk.
pub fn format_openai_sse_delta(content: Option<&str>, reasoning: Option<&str>) -> Option<String> {
    let mut delta = serde_json::Map::new();
    if let Some(c) = content.filter(|s| !s.is_empty()) {
        delta.insert("content".into(), JsonValue::String(c.to_string()));
    }
    if let Some(r) = reasoning.filter(|s| !s.is_empty()) {
        delta.insert("reasoning_content".into(), JsonValue::String(r.to_string()));
    }
    if delta.is_empty() {
        return None;
    }
    let payload = json!({
        "choices": [{
            "index": 0,
            "delta": delta
        }]
    });
    Some(format!("data: {payload}\n\n"))
}

#[cfg(not(target_os = "android"))]
fn extract_text_from_sse_chunk(sse_chunk: &str, out: &mut String) {
    for line in sse_chunk.lines() {
        let Some(payload) = line.strip_prefix("data:") else {
            continue;
        };
        let payload = payload.trim();
        if payload.is_empty() || payload == "[DONE]" {
            continue;
        }
        if let Ok(val) = serde_json::from_str::<JsonValue>(payload) {
            if let Some(content) = val
                .get("choices")
                .and_then(JsonValue::as_array)
                .and_then(|arr| arr.first())
                .and_then(|c| c.get("delta"))
                .and_then(|d| d.get("content"))
                .and_then(JsonValue::as_str)
            {
                out.push_str(content);
            }
        }
    }
}

pub fn diagnose_cli_error_with_code(
    kind: CliKind,
    exit_code: Option<i32>,
    stderr: &str,
    parsed_error: Option<&str>,
) -> (&'static str, String) {
    let detail_raw = parsed_error
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .or_else(|| {
            let t = stderr.trim();
            if t.is_empty() {
                None
            } else {
                Some(t)
            }
        });
    let detail = detail_raw.map(|d| truncate_chars(d, 220));
    let lower = detail_raw.unwrap_or("").to_ascii_lowercase();

    if lower.contains("not logged in")
        || lower.contains("please login")
        || lower.contains("please log in")
        || lower.contains("authenticate")
        || lower.contains("unauthorized")
        || lower.contains("invalid api key")
        || lower.contains("401")
        || (lower.contains("auth") && (lower.contains("expired") || lower.contains("required")))
    {
        let msg = match detail {
            Some(d) => format!(
                "{} 尚未登录或授权已失效，请点击「在终端中登录」（{}）完成授权后，再点击「我已登录，重新检测」（详情：{d}）",
                kind.display_name(),
                kind.login_command()
            ),
            None => format!(
                "{} 尚未登录或授权已失效，请点击「在终端中登录」（{}）完成授权后，再点击「我已登录，重新检测」",
                kind.display_name(),
                kind.login_command()
            ),
        };
        return ("CLI_AUTH_REQUIRED", msg);
    }

    if lower.contains("not found")
        || lower.contains("enoent")
        || lower.contains("is not recognized")
    {
        return (
            "CLI_NOT_FOUND",
            format!(
                "未找到 {} 可执行文件，请先安装：{}",
                kind.display_name(),
                kind.install_command()
            ),
        );
    }

    if lower.contains("rate limit")
        || lower.contains("429")
        || lower.contains("quota")
        || lower.contains("too many requests")
    {
        let msg = match detail {
            Some(d) => format!(
                "{} 触发订阅配额或速率限制，请稍后重试（详情：{d}）",
                kind.display_name()
            ),
            None => format!("{} 触发订阅配额或速率限制，请稍后重试", kind.display_name()),
        };
        return ("CLI_RATE_LIMIT", msg);
    }

    let code_label = exit_code
        .map(|c| format!("退出码 {c}"))
        .unwrap_or_else(|| "进程异常终止".to_string());
    let msg = match detail {
        Some(d) => format!("{} 执行失败（{code_label}）：{d}", kind.display_name()),
        None => format!("{} 执行失败（{code_label}）", kind.display_name()),
    };
    ("CLI_ERROR", msg)
}

pub fn diagnose_cli_error(
    kind: CliKind,
    exit_code: Option<i32>,
    stderr: &str,
    parsed_error: Option<&str>,
) -> String {
    diagnose_cli_error_with_code(kind, exit_code, stderr, parsed_error).1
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

// =============================================================================
// Unit Tests
// =============================================================================

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cli_kind_whitelist_and_protocol_mapping() {
        assert_eq!(CliKind::from_kind("claude").unwrap(), CliKind::Claude);
        assert_eq!(CliKind::from_kind(" CODEX ").unwrap(), CliKind::Codex);
        assert_eq!(CliKind::from_kind("Gemini").unwrap(), CliKind::Gemini);
        assert!(CliKind::from_kind("bash").is_err());
        assert!(CliKind::from_kind("claude && calc").is_err());

        assert_eq!(
            CliKind::from_protocol("cli_claude").unwrap(),
            CliKind::Claude
        );
        assert_eq!(CliKind::from_protocol("cli_codex").unwrap(), CliKind::Codex);
        assert_eq!(
            CliKind::from_protocol("cli_gemini").unwrap(),
            CliKind::Gemini
        );
        assert!(CliKind::from_protocol("openai_compatible").is_err());
        assert!(CliKind::from_protocol("cli_unknown").is_err());
    }

    #[test]
    fn cli_base_url_and_model_validation() {
        assert!(validate_cli_base_url("").is_ok());
        assert!(validate_cli_base_url("cli://claude").is_ok());
        assert!(validate_cli_base_url("cli://codex").is_ok());
        assert!(validate_cli_base_url("cli://gemini").is_ok());
        assert!(validate_cli_base_url(r"C:\Users\me\AppData\Roaming\npm\claude.cmd").is_ok());

        assert!(validate_cli_base_url("cli://evil").is_err());
        assert!(validate_cli_base_url("C:\\bad\npath").is_err());
        assert!(validate_cli_base_url("C:\\bad\rpath").is_err());
        assert!(validate_cli_base_url("C:\\bad\0path").is_err());

        assert_eq!(custom_binary_from_base_url(""), None);
        assert_eq!(custom_binary_from_base_url("cli://claude"), None);
        assert_eq!(
            custom_binary_from_base_url("/usr/local/bin/claude"),
            Some("/usr/local/bin/claude")
        );

        assert_eq!(
            sanitize_cli_model(Some("gpt-5.3-codex")).unwrap(),
            Some("gpt-5.3-codex".into())
        );
        assert_eq!(sanitize_cli_model(Some("  ")).unwrap(), None);
        assert!(sanitize_cli_model(Some("--evil-flag")).is_err());
        assert!(sanitize_cli_model(Some("sonnet; rm -rf /")).is_err());
    }

    #[test]
    fn claude_stream_parser_deduplicates_partial_deltas_and_final_assistant() {
        let mut parser = CliStreamParser::new(CliKind::Claude);

        let lines = [
            r#"{"type":"system","subtype":"init"}"#,
            r#"{"type":"stream_event","event":{"type":"message_start","message":{"id":"m1"}}}"#,
            r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"Step 1. "}}}"#,
            r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"Hello "}}}"#,
            r#"{"type":"stream_event","event":{"type":"content_block_delta","delta":{"type":"text_delta","text":"world!"}}}"#,
            // Full assistant message repeated at end of turn must NOT duplicate text or thinking
            r#"{"type":"assistant","message":{"content":[{"type":"thinking","thinking":"Step 1. "},{"type":"text","text":"Hello world!"}]}}"#,
            r#"{"type":"result","subtype":"success","is_error":false,"result":"Hello world!"}"#,
        ];

        let mut content = String::new();
        let mut reasoning = String::new();
        for line in lines {
            if let Some(delta) = parser.parse_line(line) {
                if let Some(c) = delta.content {
                    content.push_str(&c);
                }
                if let Some(r) = delta.reasoning {
                    reasoning.push_str(&r);
                }
            }
        }

        assert_eq!(content, "Hello world!");
        assert_eq!(reasoning, "Step 1. ");
        assert!(parser.has_emitted_any());
        assert_eq!(parser.last_error(), None);
    }

    #[test]
    fn claude_stream_parser_emits_assistant_when_no_partial_deltas() {
        let mut parser = CliStreamParser::new(CliKind::Claude);
        let d = parser
            .parse_line(
                r#"{"type":"assistant","message":{"content":[{"type":"text","text":"Only final"}]}}"#,
            )
            .expect("should emit final assistant text");
        assert_eq!(d.content.as_deref(), Some("Only final"));
        // Subsequent result line must not duplicate it
        assert!(parser
            .parse_line(r#"{"type":"result","is_error":false,"result":"Only final"}"#)
            .is_none());
    }

    #[test]
    fn codex_stream_parser_handles_reasoning_agent_message_and_errors() {
        let mut parser = CliStreamParser::new(CliKind::Codex);

        assert!(parser
            .parse_line(r#"{"type":"thread.started","thread_id":"t1"}"#)
            .is_none());

        let r = parser
            .parse_line(
                r#"{"type":"item.completed","item":{"id":"i1","type":"reasoning","text":"Checking docs"}}"#,
            )
            .expect("reasoning delta");
        assert_eq!(r.reasoning.as_deref(), Some("Checking docs"));
        assert_eq!(r.content, None);

        let m = parser
            .parse_line(
                r#"{"type":"item.completed","item":{"id":"i2","type":"agent_message","text":"Done!"}}"#,
            )
            .expect("agent message delta");
        assert_eq!(m.content.as_deref(), Some("Done!"));
        assert_eq!(m.reasoning, None);

        // Error capture + stream_event error capture + delta dedup without item_id
        let mut err_parser = CliStreamParser::new(CliKind::Codex);
        assert!(err_parser
            .parse_line(r#"{"type":"turn.failed","error":{"message":"401 Unauthorized"}}"#)
            .is_none());
        assert_eq!(err_parser.last_error(), Some("401 Unauthorized"));

        let mut dedup_parser = CliStreamParser::new(CliKind::Codex);
        assert_eq!(
            dedup_parser
                .parse_line(r#"{"type":"item.delta","item":{"id":"m9"},"delta":"Hi"}"#)
                .and_then(|d| d.content)
                .as_deref(),
            Some("Hi")
        );
        assert!(dedup_parser
            .parse_line(r#"{"type":"item.completed","item":{"id":"m9","type":"agent_message","text":"Hi"}}"#)
            .is_none());
        assert!(dedup_parser
            .parse_line(r#"{"type":"item.completed","item":{"type":"agent_message","text":"Hi"}}"#)
            .is_none());

        let mut claude_stream_err = CliStreamParser::new(CliKind::Claude);
        assert!(claude_stream_err
            .parse_line(r#"{"type":"stream_event","event":{"type":"error","error":{"message":"overloaded_error"}}}"#)
            .is_none());
        assert_eq!(claude_stream_err.last_error(), Some("overloaded_error"));
    }

    #[test]
    fn gemini_stream_parser_skips_user_echo_dedupes_and_falls_back_to_plaintext() {
        let mut parser = CliStreamParser::new(CliKind::Gemini);

        // Must ignore user echo
        assert!(parser
            .parse_line(r#"{"type":"message","role":"user","content":"Hi"}"#)
            .is_none());

        let d1 = parser
            .parse_line(r#"{"type":"message","role":"assistant","content":"Hel","delta":true}"#)
            .expect("first delta");
        assert_eq!(d1.content.as_deref(), Some("Hel"));

        let d2 = parser
            .parse_line(r#"{"type":"message","role":"assistant","content":"lo","delta":true}"#)
            .expect("second delta");
        assert_eq!(d2.content.as_deref(), Some("lo"));

        // Final full message must not duplicate deltas
        assert!(parser
            .parse_line(r#"{"type":"message","role":"assistant","content":"Hello"}"#)
            .is_none());
        assert!(parser
            .parse_line(r#"{"type":"result","status":"success","response":"Hello"}"#)
            .is_none());

        // Plain-text fallback parser
        let mut plain_parser = CliStreamParser::new(CliKind::Gemini);
        let p = plain_parser
            .parse_line("Plain answer from Gemini")
            .expect("plain fallback");
        assert_eq!(p.content.as_deref(), Some("Plain answer from Gemini\n"));
    }

    #[test]
    fn openai_sse_formatter_and_error_diagnostics() {
        let sse = format_openai_sse_delta(Some("Hi"), Some("Think")).unwrap();
        assert!(sse.starts_with("data: "));
        assert!(sse.ends_with("\n\n"));
        let json_part = sse.trim_start_matches("data: ").trim();
        let val: JsonValue = serde_json::from_str(json_part).unwrap();
        assert_eq!(val["choices"][0]["delta"]["content"], "Hi");
        assert_eq!(val["choices"][0]["delta"]["reasoning_content"], "Think");

        assert!(format_openai_sse_delta(None, None).is_none());
        assert!(format_openai_sse_delta(Some(""), Some("")).is_none());

        let (auth_code, auth_err) =
            diagnose_cli_error_with_code(CliKind::Claude, Some(1), "Error: Not logged in", None);
        assert_eq!(auth_code, "CLI_AUTH_REQUIRED");
        assert!(auth_err.contains("在终端中登录"));
        assert!(auth_err.contains("我已登录，重新检测"));
        assert!(auth_err.contains("claude auth login"));

        let quota_err = diagnose_cli_error(CliKind::Codex, Some(1), "", Some("429 rate limit"));
        assert!(quota_err.contains("配额或速率限制"));

        let mut hdrs = HashMap::new();
        hdrs.insert("CLAUDE_CONFIG_DIR".into(), "/tmp/claude-work".into());
        hdrs.insert("LD_PRELOAD".into(), "/tmp/evil.so".into());
        let envs = collect_cli_env_overrides(Some("http://127.0.0.1:7890"), Some(&hdrs));
        assert!(envs.contains(&("HTTP_PROXY".into(), "http://127.0.0.1:7890".into())));
        assert!(envs.contains(&("HTTPS_PROXY".into(), "http://127.0.0.1:7890".into())));
        assert!(envs.contains(&("CLAUDE_CONFIG_DIR".into(), "/tmp/claude-work".into())));
        assert!(!envs.iter().any(|(k, _)| k == "LD_PRELOAD"));
    }

    #[test]
    fn npm_cmd_shim_script_extractor_handles_standard_shims() {
        let real_npm_shim = "\
@ECHO off\r\n\
GOTO start\r\n\
:find_dp0\r\n\
SET dp0=%~dp0\r\n\
EXIT /b\r\n\
:start\r\n\
SETLOCAL\r\n\
CALL :find_dp0\r\n\
IF EXIST \"%dp0%\\node.exe\" (\r\n\
  SET \"_prog=%dp0%\\node.exe\"\r\n\
) ELSE (\r\n\
  SET \"_prog=node\"\r\n\
  SET PATHEXT=%PATHEXT:;.JS;=;%\r\n\
)\r\n\
endLocal & goto #_undefined_# 2>NUL || title %COMSPEC% & \"%_prog%\"  \"%dp0%\\node_modules\\@anthropic-ai\\claude-code\\cli.js\" %*\r\n";
        assert_eq!(
            extract_npm_cmd_script_relpath(real_npm_shim).as_deref(),
            Some("node_modules\\@anthropic-ai\\claude-code\\cli.js")
        );
        let tilde_shim = "IF EXIST \"%~dp0\\node.exe\" SET P=1\r\n\"%P%\" \"%~dp0\\node_modules\\@openai\\codex\\bin\\codex.mjs\" %*\r\n";
        assert_eq!(
            extract_npm_cmd_script_relpath(tilde_shim).as_deref(),
            Some("node_modules\\@openai\\codex\\bin\\codex.mjs")
        );
        assert_eq!(
            extract_npm_cmd_script_relpath("\"%dp0%\\..\\evil.js\""),
            None
        );
    }
}
