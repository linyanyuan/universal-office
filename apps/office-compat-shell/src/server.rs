use std::convert::Infallible;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use axum::body::Bytes;
use axum::extract::{DefaultBodyLimit, Path as AxumPath, Query, State};
use axum::http::{header, HeaderMap, HeaderValue, StatusCode};
use axum::response::sse::{Event, KeepAlive, Sse};
use axum::response::{IntoResponse, Response};
use axum::routing::{get, post};
use axum::{Json, Router};
use futures_util::stream::Stream;
use office_core::{AppError, OfficeCore, StreamEvent};
use rust_embed::RustEmbed;
use serde::Deserialize;
use serde_json::{json, Value as JsonValue};
use tokio::sync::{mpsc, watch};
use tokio_stream::wrappers::{ReceiverStream, UnboundedReceiverStream};
use tokio_stream::StreamExt;

use crate::auth::AuthState;
use crate::commands::{self, EVENT_COMPAT_FOCUS};
use crate::dev_watcher::DevWatcher;
use crate::events::EventBus;
use crate::launcher;

const MAX_INVOKE_BODY_BYTES: usize = 128 * 1024 * 1024; // 128 MB for binary/plugin/feedback payloads

#[derive(RustEmbed)]
#[folder = "$UOFFICE_DIST_DIR"]
struct DistAssets;

#[derive(Clone)]
pub struct AppState {
    pub core: OfficeCore,
    pub auth: Arc<AuthState>,
    pub events: EventBus,
    pub dev_watcher: DevWatcher,
    shutdown_tx: watch::Sender<bool>,
    shutdown_rx: watch::Receiver<bool>,
    restart_on_exit: Arc<AtomicBool>,
    browser_pid: Arc<Mutex<Option<u32>>>,
    port: u16,
    data_dir: PathBuf,
}

impl AppState {
    #[allow(clippy::too_many_arguments)]
    pub fn new(
        core: OfficeCore,
        auth: Arc<AuthState>,
        events: EventBus,
        dev_watcher: DevWatcher,
        shutdown_tx: watch::Sender<bool>,
        shutdown_rx: watch::Receiver<bool>,
        restart_on_exit: Arc<AtomicBool>,
        port: u16,
        data_dir: PathBuf,
    ) -> Self {
        Self {
            core,
            auth,
            events,
            dev_watcher,
            shutdown_tx,
            shutdown_rx,
            restart_on_exit,
            browser_pid: Arc::new(Mutex::new(None)),
            port,
            data_dir,
        }
    }

    pub fn set_browser_pid(&self, pid: Option<u32>) {
        if let Ok(mut guard) = self.browser_pid.lock() {
            *guard = pid;
        }
    }

    pub fn browser_pid(&self) -> Option<u32> {
        self.browser_pid.lock().ok().and_then(|g| *g)
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    pub fn data_dir(&self) -> &Path {
        &self.data_dir
    }

    pub fn schedule_shutdown(&self, delay_ms: u64) {
        let tx = self.shutdown_tx.clone();
        tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(delay_ms)).await;
            let _ = tx.send(true);
        });
    }

    pub fn schedule_restart(&self, delay_ms: u64) {
        self.restart_on_exit.store(true, Ordering::SeqCst);
        self.schedule_shutdown(delay_ms);
    }
}

pub fn build_router(state: AppState) -> Router {
    Router::new()
        .route("/", get(serve_index))
        .route("/index.html", get(serve_index))
        .route("/__compat_boot.js", get(serve_compat_boot_js))
        .route("/api/health", get(api_health))
        .route("/api/auth/exchange", post(api_auth_exchange))
        .route("/api/internal/focus", post(api_internal_focus))
        .route("/api/invoke/:cmd", post(api_invoke))
        .route("/api/ai/stream", post(api_ai_stream))
        .route("/api/events", get(api_events))
        .route("/uplugin/*rest", get(serve_uplugin_asset))
        .fallback(get(serve_static_fallback))
        .layer(DefaultBodyLimit::max(MAX_INVOKE_BODY_BYTES))
        .with_state(state)
}

fn current_compat_platform() -> &'static str {
    if cfg!(target_os = "windows") {
        "windows"
    } else if cfg!(target_os = "macos") {
        "macos"
    } else {
        "linux"
    }
}

fn inject_compat_boot_script(html: &str) -> String {
    let script_tag = r#"<script src="/__compat_boot.js"></script>"#;
    if html.contains("/__compat_boot.js") {
        return html.to_string();
    }

    let lower = html.to_ascii_lowercase();
    if let Some(head_idx) = lower.find("<head") {
        if let Some(close_rel) = html[head_idx..].find('>') {
            let insert_pos = head_idx + close_rel + 1;
            let mut out = String::with_capacity(html.len() + script_tag.len() + 1);
            out.push_str(&html[..insert_pos]);
            out.push_str(script_tag);
            out.push_str(&html[insert_pos..]);
            return out;
        }
    }

    format!("{script_tag}{html}")
}

fn render_index_html() -> String {
    let raw = DistAssets::get("index.html")
        .and_then(|f| String::from_utf8(f.data.into_owned()).ok())
        .unwrap_or_else(|| {
            "<!doctype html><html><head><meta charset=\"utf-8\"><title>Universal Office</title></head><body><div id=\"root\">Universal Office Compat Shell (frontend dist not embedded)</div></body></html>".to_string()
        });
    inject_compat_boot_script(&raw)
}

async fn serve_index(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(err) = state.auth.require_host(&headers) {
        return err.into_response();
    }
    let html = render_index_html();
    (
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, "text/html; charset=utf-8"),
            (header::CACHE_CONTROL, "no-store"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        html,
    )
        .into_response()
}

async fn serve_compat_boot_js(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(err) = state.auth.require_host(&headers) {
        return err.into_response();
    }
    let platform = current_compat_platform();
    let js = format!(
        "window.__UOFFICE_COMPAT_SHELL__ = true;\nwindow.__UOFFICE_COMPAT_PLATFORM__ = \"{platform}\";\n"
    );
    (
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, "application/javascript; charset=utf-8"),
            (header::CACHE_CONTROL, "no-store"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        js,
    )
        .into_response()
}

async fn serve_static_fallback(
    State(state): State<AppState>,
    headers: HeaderMap,
    uri: axum::http::Uri,
) -> Response {
    if let Err(err) = state.auth.require_host(&headers) {
        return err.into_response();
    }

    let raw_path = uri.path();
    if raw_path.starts_with("/api/") || raw_path.starts_with("/uplugin/") {
        return (
            StatusCode::NOT_FOUND,
            Json(json!({
                "code": "NOT_FOUND",
                "message": format!("Route not found: {raw_path}"),
                "detail": format!("Route not found: {raw_path}")
            })),
        )
            .into_response();
    }

    let rel = raw_path.trim_start_matches('/');
    if rel.is_empty() || rel == "index.html" {
        return serve_index(State(state), headers).await;
    }

    if let Some(asset) = DistAssets::get(rel) {
        let mime = mime_guess::from_path(rel).first_or_octet_stream();
        let cache = if rel.starts_with("assets/") {
            "public, max-age=31536000, immutable"
        } else {
            "no-cache"
        };
        return (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, mime.as_ref().to_string()),
                (header::CACHE_CONTROL, cache.to_string()),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff".to_string()),
            ],
            asset.data.into_owned(),
        )
            .into_response();
    }

    // SPA fallback for paths without file extensions
    let last_segment = rel.rsplit('/').next().unwrap_or(rel);
    if !last_segment.contains('.') {
        return serve_index(State(state), headers).await;
    }

    (StatusCode::NOT_FOUND, "Not Found").into_response()
}

async fn api_health(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(err) = state.auth.require_host(&headers) {
        return err.into_response();
    }
    (
        StatusCode::OK,
        Json(json!({
            "ok": true,
            "shell": "compat",
            "version": env!("CARGO_PKG_VERSION"),
            "platform": current_compat_platform(),
            "port": state.auth.port(),
            "activeSseClients": state.events.active_clients(),
            "commandCounts": {
                "core": commands::CORE_COMMANDS.len(),
                "shim": commands::COMPAT_SHIM_COMMANDS.len(),
            },
        })),
    )
        .into_response()
}

#[derive(Debug, Deserialize, Default)]
struct AuthExchangeQuery {
    #[serde(default)]
    boot_token: Option<String>,
}

#[derive(Debug, Deserialize, Default)]
struct AuthExchangeBody {
    #[serde(default, alias = "bootToken", alias = "boot_token")]
    token: Option<String>,
}

async fn api_auth_exchange(
    State(state): State<AppState>,
    headers: HeaderMap,
    Query(query): Query<AuthExchangeQuery>,
    body: Bytes,
) -> Response {
    if let Err(err) = state.auth.require_host(&headers) {
        return err.into_response();
    }
    if !state.auth.validate_origin_if_present(&headers)
        || !state.auth.validate_sec_fetch_site_if_present(&headers)
    {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({
                "code": "AUTH_ERROR",
                "message": "Cross-origin auth exchange blocked",
                "detail": "Cross-origin auth exchange blocked"
            })),
        )
            .into_response();
    }

    if !AuthState::has_compat_client_header(&headers) {
        return (
            StatusCode::FORBIDDEN,
            Json(json!({
                "code": "AUTH_ERROR",
                "message": "Missing required X-UOffice-Client header",
                "detail": "Missing required X-UOffice-Client header"
            })),
        )
            .into_response();
    }

    let parsed_body: AuthExchangeBody = if body.is_empty() {
        AuthExchangeBody::default()
    } else {
        serde_json::from_slice(&body).unwrap_or_default()
    };

    let candidate = parsed_body.token.or(query.boot_token).unwrap_or_default();
    if candidate.is_empty() || !state.auth.consume_boot_token(&candidate) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({
                "code": "AUTH_ERROR",
                "message": "Invalid or expired boot token",
                "detail": "Invalid or expired boot token"
            })),
        )
            .into_response();
    }

    let cookie_val = state.auth.session_cookie_header_value();
    let mut resp = (StatusCode::OK, Json(json!({ "ok": true }))).into_response();
    if let Ok(hv) = HeaderValue::from_str(&cookie_val) {
        resp.headers_mut().insert(header::SET_COOKIE, hv);
    }
    resp
}

async fn api_internal_focus(State(state): State<AppState>, headers: HeaderMap) -> Response {
    if let Err(err) = state.auth.require_host(&headers) {
        return err.into_response();
    }
    if !state.auth.verify_focus_token(&headers) {
        return (
            StatusCode::UNAUTHORIZED,
            Json(json!({
                "code": "AUTH_ERROR",
                "message": "Invalid focus token",
                "detail": "Invalid focus token"
            })),
        )
            .into_response();
    }
    if state.events.active_clients() == 0 {
        let token = state.auth.issue_boot_token();
        let url = format!("http://127.0.0.1:{}/?boot_token={token}", state.port());
        let data_dir = state.data_dir().to_path_buf();
        let state_clone = state.clone();
        let relaunch_res = tokio::task::spawn_blocking(move || {
            launcher::launch_browser(&url, &data_dir, false)
        })
        .await;

        return match relaunch_res {
            Ok(Ok(launched)) => {
                let pid = launched.child.as_ref().map(|c| c.id());
                state_clone.set_browser_pid(pid);
                if let Some(mut child) = launched.child {
                    let _ = std::thread::Builder::new()
                        .name("uoffice-compat-relaunch-reaper".to_string())
                        .spawn(move || {
                            let _ = child.wait();
                        });
                }
                tracing::info!(
                    "Relaunched compat browser window on single-instance focus (pid={:?})",
                    pid
                );
                (StatusCode::OK, Json(json!({ "ok": true, "relaunched": true }))).into_response()
            }
            Ok(Err(err)) => {
                tracing::warn!("Failed to relaunch compat browser on focus: {err}");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({
                        "ok": false,
                        "code": "INTERNAL_ERROR",
                        "message": err
                    })),
                )
                    .into_response()
            }
            Err(err) => {
                tracing::warn!("Browser relaunch task failed on focus: {err}");
                (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(json!({
                        "ok": false,
                        "code": "INTERNAL_ERROR",
                        "message": format!("Relaunch task failed: {err}")
                    })),
                )
                    .into_response()
            }
        };
    }

    state
        .events
        .emit(EVENT_COMPAT_FOCUS, json!({ "source": "single_instance" }));
    let focused = launcher::focus_browser_window(state.browser_pid());
    (StatusCode::OK, Json(json!({ "ok": true, "focused": focused }))).into_response()
}

fn app_error_status(err: &AppError) -> StatusCode {
    match err {
        AppError::Validation(_) => StatusCode::BAD_REQUEST,
        AppError::Auth(_) => StatusCode::UNAUTHORIZED,
        AppError::PermissionDenied(_) | AppError::PathTraversal(_) => StatusCode::FORBIDDEN,
        AppError::NotFound(_) => StatusCode::NOT_FOUND,
        AppError::Cancelled => StatusCode::BAD_REQUEST,
        _ => StatusCode::INTERNAL_SERVER_ERROR,
    }
}

async fn api_invoke(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(cmd): AxumPath<String>,
    body: Bytes,
) -> Response {
    if let Err(err) = state.auth.require_api_auth(&headers) {
        return err.into_response();
    }

    let payload: JsonValue = if body.is_empty() {
        json!({})
    } else {
        match serde_json::from_slice::<JsonValue>(&body) {
            Ok(v) => v,
            Err(err) => {
                let app_err = AppError::Validation(format!("Invalid JSON payload: {err}"));
                return (StatusCode::BAD_REQUEST, Json(app_err)).into_response();
            }
        }
    };

    match commands::dispatch_command(&state, &cmd, payload).await {
        Ok(value) => (StatusCode::OK, Json(value)).into_response(),
        Err(err) => (app_error_status(&err), Json(err)).into_response(),
    }
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AiStreamRequestBody {
    request_id: String,
    provider_id: String,
    endpoint_path: String,
    body: JsonValue,
}

async fn api_ai_stream(
    State(state): State<AppState>,
    headers: HeaderMap,
    body: Bytes,
) -> Response {
    if let Err(err) = state.auth.require_api_auth(&headers) {
        return err.into_response();
    }

    let req: AiStreamRequestBody = match serde_json::from_slice(&body) {
        Ok(v) => v,
        Err(err) => {
            let app_err = AppError::Validation(format!("Invalid AI stream request: {err}"));
            return (StatusCode::BAD_REQUEST, Json(app_err)).into_response();
        }
    };

    let (tx, rx) = mpsc::unbounded_channel::<StreamEvent>();
    let core_owned = state.core.clone();
    let request_id_for_err = req.request_id.clone();

    tokio::spawn(async move {
        let tx_chunk = tx.clone();
        let emitted_error = Arc::new(AtomicBool::new(false));
        let emitted_error_cb = Arc::clone(&emitted_error);
        let res = core_owned
            .ai_stream_request(
                req.request_id,
                &req.provider_id,
                &req.endpoint_path,
                req.body,
                move |event| {
                    if matches!(event, StreamEvent::Error { .. }) {
                        emitted_error_cb.store(true, Ordering::SeqCst);
                    }
                    let _ = tx_chunk.send(event);
                },
            )
            .await;

        if let Err(err) = res {
            if !emitted_error.load(Ordering::SeqCst) {
                let _ = tx.send(StreamEvent::Error {
                    request_id: request_id_for_err,
                    code: err.code().to_string(),
                    message: err.to_string(),
                });
            }
        }
    });

    let stream = UnboundedReceiverStream::new(rx).map(|evt| {
        let data = serde_json::to_string(&evt).unwrap_or_else(|_| {
            r#"{"type":"error","requestId":"","code":"INTERNAL_ERROR","message":"Serialize error"}"#
                .to_string()
        });
        Ok::<Event, Infallible>(Event::default().data(data))
    });

    let sse = Sse::new(stream).keep_alive(
        KeepAlive::new()
            .interval(Duration::from_secs(15))
            .text("keep-alive"),
    );

    let mut resp = sse.into_response();
    resp.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    resp.headers_mut()
        .insert("x-accel-buffering", HeaderValue::from_static("no"));
    resp
}

async fn api_events(State(state): State<AppState>, headers: HeaderMap) -> Response {
    // EventSource cannot attach custom headers like X-UOffice-Client, so validate Host + Origin + Cookie.
    if let Err(err) = state.auth.require_session_only(&headers) {
        return err.into_response();
    }

    let (rx, guard) = state.events.subscribe();
    let stream = make_events_stream(rx, guard, state.shutdown_rx.clone());

    let sse = Sse::new(stream).keep_alive(
        KeepAlive::new()
            .interval(Duration::from_secs(15))
            .text("keep-alive"),
    );
    let mut resp = sse.into_response();
    resp.headers_mut()
        .insert(header::CACHE_CONTROL, HeaderValue::from_static("no-cache"));
    resp.headers_mut()
        .insert("x-accel-buffering", HeaderValue::from_static("no"));
    resp
}

fn make_events_stream(
    mut rx: tokio::sync::broadcast::Receiver<crate::events::CompatEvent>,
    guard: crate::events::SseClientGuard,
    mut shutdown_rx: watch::Receiver<bool>,
) -> impl Stream<Item = Result<Event, Infallible>> {
    let (tx, mpsc_rx) = mpsc::channel::<Event>(64);

    tokio::spawn(async move {
        // Keep guard alive for the exact lifetime of this SSE stream.
        let _guard = guard;

        if *shutdown_rx.borrow() {
            let _ = tokio::time::timeout(
                Duration::from_millis(150),
                tx.send(Event::default().data(
                    r#"{"event":"uoffice:compat-shutdown","payload":{"reason":"shutdown"}}"#,
                )),
            )
            .await;
            return;
        }

        if tx
            .send(Event::default().data(
                r#"{"event":"uoffice:compat-ready","payload":{"ok":true}}"#,
            ))
            .await
            .is_err()
        {
            return;
        }

        loop {
            tokio::select! {
                biased;
                changed = shutdown_rx.changed() => {
                    if changed.is_err() || *shutdown_rx.borrow() {
                        let _ = tokio::time::timeout(
                            Duration::from_millis(150),
                            tx.send(Event::default().data(
                                r#"{"event":"uoffice:compat-shutdown","payload":{"reason":"shutdown"}}"#,
                            )),
                        )
                        .await;
                        break;
                    }
                }
                _ = tx.closed() => {
                    break;
                }
                recv = rx.recv() => {
                    match recv {
                        Ok(evt) => {
                            if let Ok(data) = serde_json::to_string(&evt) {
                                if tx.send(Event::default().data(data)).await.is_err() {
                                    break;
                                }
                            }
                        }
                        Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
                        Err(tokio::sync::broadcast::error::RecvError::Closed) => break,
                    }
                }
            }
        }
    });

    ReceiverStream::new(mpsc_rx).map(Ok::<Event, Infallible>)
}

async fn serve_uplugin_asset(
    State(state): State<AppState>,
    headers: HeaderMap,
    AxumPath(rest): AxumPath<String>,
) -> Response {
    // Same-origin <script src="/uplugin/..."> / <img> / CSS automatically sends HttpOnly cookie.
    if let Err(err) = state.auth.require_session_only(&headers) {
        return err.into_response();
    }

    // Axum's Path<String> extractor has already percent-decoded the URI segment once.
    let trimmed = rest.trim_start_matches('/');
    let Some((plugin_id, rel_path)) = trimmed.split_once('/') else {
        return plain_text(StatusCode::BAD_REQUEST, "Malformed /uplugin/<plugin_id>/<asset> path");
    };
    if plugin_id.is_empty() || rel_path.is_empty() {
        return plain_text(StatusCode::BAD_REQUEST, "Missing plugin_id or asset path");
    }

    match state.core.resolve_plugin_asset(plugin_id, rel_path) {
        Ok(asset) => (
            StatusCode::OK,
            [
                (header::CONTENT_TYPE, asset.mime_type),
                (header::CACHE_CONTROL, "no-cache"),
                (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
            ],
            asset.bytes,
        )
            .into_response(),
        Err(err) => {
            let status = match err {
                AppError::NotFound(_) => StatusCode::NOT_FOUND,
                AppError::PathTraversal(_) | AppError::PermissionDenied(_) => StatusCode::FORBIDDEN,
                AppError::Validation(_) => StatusCode::BAD_REQUEST,
                _ => StatusCode::INTERNAL_SERVER_ERROR,
            };
            plain_text(status, &err.to_string())
        }
    }
}

fn plain_text(status: StatusCode, msg: &str) -> Response {
    (
        status,
        [
            (header::CONTENT_TYPE, "text/plain; charset=utf-8"),
            (header::X_CONTENT_TYPE_OPTIONS, "nosniff"),
        ],
        msg.to_string(),
    )
        .into_response()
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Instant;
    use tokio::net::TcpListener;

    struct TestServer {
        port: u16,
        core: OfficeCore,
        auth: Arc<AuthState>,
        shutdown_tx: watch::Sender<bool>,
        server_handle: tokio::task::JoinHandle<std::io::Result<()>>,
        _tmp: tempfile::TempDir,
    }

    async fn spawn_test_server() -> TestServer {
        let tmp = tempfile::tempdir().expect("create tempdir");
        let core = OfficeCore::with_options(tmp.path(), false).expect("init OfficeCore");
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind loopback");
        let port = listener.local_addr().unwrap().port();
        let auth = Arc::new(AuthState::new(port));
        let events = EventBus::new();
        let dev_watcher = DevWatcher::spawn(core.clone(), events.clone());
        let (shutdown_tx, mut shutdown_rx) = watch::channel(false);
        let restart_flag = Arc::new(AtomicBool::new(false));

        let state = AppState::new(
            core.clone(),
            Arc::clone(&auth),
            events,
            dev_watcher,
            shutdown_tx.clone(),
            shutdown_rx.clone(),
            restart_flag,
            port,
            tmp.path().to_path_buf(),
        );
        let app = build_router(state);

        let server_handle = tokio::spawn(async move {
            axum::serve(listener, app)
                .with_graceful_shutdown(async move {
                    let _ = shutdown_rx.wait_for(|v| *v).await;
                })
                .await
        });

        TestServer {
            port,
            core,
            auth,
            shutdown_tx,
            server_handle,
            _tmp: tmp,
        }
    }

    async fn exchange_session_cookie(
        client: &reqwest::Client,
        base: &str,
        auth: &AuthState,
    ) -> String {
        let boot_token = auth.issue_boot_token();
        let exchange = client
            .post(format!("{base}/api/auth/exchange"))
            .header("x-uoffice-client", "compat-shell")
            .json(&json!({ "bootToken": boot_token }))
            .send()
            .await
            .unwrap();
        assert_eq!(exchange.status(), StatusCode::OK);
        exchange
            .headers()
            .get(header::SET_COOKIE)
            .expect("Set-Cookie header present")
            .to_str()
            .unwrap()
            .split(';')
            .next()
            .unwrap()
            .to_string()
    }

    #[tokio::test]
    async fn host_validation_blocks_dns_rebinding() {
        let srv = spawn_test_server().await;
        let port = srv.port;
        let client = reqwest::Client::new();

        let resp = client
            .get(format!("http://127.0.0.1:{port}/api/health"))
            .header(header::HOST, "evil.attacker.com")
            .send()
            .await
            .expect("send request");
        assert_eq!(resp.status(), StatusCode::FORBIDDEN);

        let ok_resp = client
            .get(format!("http://127.0.0.1:{port}/api/health"))
            .send()
            .await
            .expect("send valid health request");
        assert_eq!(ok_resp.status(), StatusCode::OK);
        let json: JsonValue = ok_resp.json().await.expect("parse health json");
        assert_eq!(json["ok"], true);
        assert_eq!(json["shell"], "compat");

        let _ = srv.shutdown_tx.send(true);
    }

    #[tokio::test]
    async fn auth_exchange_and_invoke_security_flow() {
        let srv = spawn_test_server().await;
        let port = srv.port;
        let auth = Arc::clone(&srv.auth);
        let shutdown_tx = srv.shutdown_tx.clone();
        let client = reqwest::Client::new();
        let base = format!("http://127.0.0.1:{port}");

        // 1. Index HTML synchronously injects /__compat_boot.js
        let index_resp = client.get(format!("{base}/")).send().await.unwrap();
        assert_eq!(index_resp.status(), StatusCode::OK);
        assert_eq!(
            index_resp
                .headers()
                .get(header::X_CONTENT_TYPE_OPTIONS)
                .and_then(|v| v.to_str().ok()),
            Some("nosniff")
        );
        let html = index_resp.text().await.unwrap();
        assert!(
            html.contains(r#"<script src="/__compat_boot.js"></script>"#),
            "Expected __compat_boot.js script tag injected into index.html"
        );

        let boot_js = client
            .get(format!("{base}/__compat_boot.js"))
            .send()
            .await
            .unwrap()
            .text()
            .await
            .unwrap();
        assert!(boot_js.contains("window.__UOFFICE_COMPAT_SHELL__ = true;"));
        assert!(boot_js.contains("window.__UOFFICE_COMPAT_PLATFORM__"));

        // 2. Unauthenticated /api/invoke/* is rejected with 401
        let unauth = client
            .post(format!("{base}/api/invoke/system_get_info"))
            .header("x-uoffice-client", "compat-shell")
            .json(&json!({}))
            .send()
            .await
            .unwrap();
        assert_eq!(unauth.status(), StatusCode::UNAUTHORIZED);

        // 3. Wrong boot token is rejected with 401
        let bad_exchange = client
            .post(format!("{base}/api/auth/exchange"))
            .header("x-uoffice-client", "compat-shell")
            .json(&json!({ "bootToken": "wrong-token" }))
            .send()
            .await
            .unwrap();
        assert_eq!(bad_exchange.status(), StatusCode::UNAUTHORIZED);

        // 4. Valid boot token exchanges for HttpOnly SameSite=Strict session cookie
        let boot_token = auth.issue_boot_token();
        let exchange = client
            .post(format!("{base}/api/auth/exchange"))
            .header("x-uoffice-client", "compat-shell")
            .json(&json!({ "bootToken": boot_token }))
            .send()
            .await
            .unwrap();
        assert_eq!(exchange.status(), StatusCode::OK);
        let set_cookie = exchange
            .headers()
            .get(header::SET_COOKIE)
            .expect("Set-Cookie header present")
            .to_str()
            .unwrap()
            .to_string();
        assert!(set_cookie.contains("uoffice_compat_session="));
        assert!(set_cookie.contains("HttpOnly"));
        assert!(set_cookie.contains("SameSite=Strict"));
        let cookie_pair = set_cookie.split(';').next().unwrap().to_string();

        // 5. Cookie WITHOUT X-UOffice-Client header is rejected with 403
        let missing_hdr = client
            .post(format!("{base}/api/invoke/system_get_info"))
            .header(header::COOKIE, &cookie_pair)
            .json(&json!({}))
            .send()
            .await
            .unwrap();
        assert_eq!(missing_hdr.status(), StatusCode::FORBIDDEN);

        // 6. Evil Origin is rejected with 403
        let evil_origin = client
            .post(format!("{base}/api/invoke/system_get_info"))
            .header(header::COOKIE, &cookie_pair)
            .header("x-uoffice-client", "compat-shell")
            .header(header::ORIGIN, "https://evil.example")
            .json(&json!({}))
            .send()
            .await
            .unwrap();
        assert_eq!(evil_origin.status(), StatusCode::FORBIDDEN);

        // 7. Valid Cookie + X-UOffice-Client invokes system_get_info and plugin_list cleanly
        let sys_resp = client
            .post(format!("{base}/api/invoke/system_get_info"))
            .header(header::COOKIE, &cookie_pair)
            .header("x-uoffice-client", "compat-shell")
            .header(header::ORIGIN, &base)
            .json(&json!({}))
            .send()
            .await
            .unwrap();
        assert_eq!(sys_resp.status(), StatusCode::OK);
        let sys_json: JsonValue = sys_resp.json().await.unwrap();
        assert!(sys_json["appVersion"].is_string());
        assert!(sys_json["dataDir"].is_string());

        let plugins_resp = client
            .post(format!("{base}/api/invoke/plugin_list"))
            .header(header::COOKIE, &cookie_pair)
            .header("x-uoffice-client", "compat-shell")
            .json(&json!({}))
            .send()
            .await
            .unwrap();
        assert_eq!(plugins_resp.status(), StatusCode::OK);
        let plugins_json: JsonValue = plugins_resp.json().await.unwrap();
        assert!(plugins_json.is_array());

        // 8. Shimmed overlay_open returns structured AppError JSON
        let overlay_resp = client
            .post(format!("{base}/api/invoke/overlay_open"))
            .header(header::COOKIE, &cookie_pair)
            .header("x-uoffice-client", "compat-shell")
            .json(&json!({}))
            .send()
            .await
            .unwrap();
        assert_eq!(overlay_resp.status(), StatusCode::BAD_REQUEST);
        let err_json: JsonValue = overlay_resp.json().await.unwrap();
        assert_eq!(err_json["code"], "VALIDATION_ERROR");
        assert!(err_json["message"].is_string());

        // 9. KV storage roundtrip via /api/invoke/*
        let kv_set = client
            .post(format!("{base}/api/invoke/storage_kv_set"))
            .header(header::COOKIE, &cookie_pair)
            .header("x-uoffice-client", "compat-shell")
            .json(&json!({
                "pluginId": "com.uoffice.host",
                "key": "compat.test.key",
                "value": { "hello": "win7-uos" }
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(kv_set.status(), StatusCode::OK);

        let kv_get = client
            .post(format!("{base}/api/invoke/storage_kv_get"))
            .header(header::COOKIE, &cookie_pair)
            .header("x-uoffice-client", "compat-shell")
            .json(&json!({
                "pluginId": "com.uoffice.host",
                "key": "compat.test.key"
            }))
            .send()
            .await
            .unwrap();
        assert_eq!(kv_get.status(), StatusCode::OK);
        let kv_val: JsonValue = kv_get.json().await.unwrap();
        assert_eq!(kv_val["hello"], "win7-uos");

        // 10. /uplugin/* requires session cookie (401 without cookie, 404/400 with cookie for missing plugin)
        let uplugin_unauth = client
            .get(format!("{base}/uplugin/com.test.plugin/index.js"))
            .send()
            .await
            .unwrap();
        assert_eq!(uplugin_unauth.status(), StatusCode::UNAUTHORIZED);

        let uplugin_auth = client
            .get(format!("{base}/uplugin/com.test.nonexistent/index.js"))
            .header(header::COOKIE, &cookie_pair)
            .send()
            .await
            .unwrap();
        assert_eq!(uplugin_auth.status(), StatusCode::NOT_FOUND);

        // 11. /api/events SSE requires cookie and streams ready + focus events
        let sse_unauth = client.get(format!("{base}/api/events")).send().await.unwrap();
        assert_eq!(sse_unauth.status(), StatusCode::UNAUTHORIZED);

        let mut sse_resp = client
            .get(format!("{base}/api/events"))
            .header(header::COOKIE, &cookie_pair)
            .send()
            .await
            .unwrap();
        assert_eq!(sse_resp.status(), StatusCode::OK);

        let first_chunk = tokio::time::timeout(Duration::from_secs(3), sse_resp.chunk())
            .await
            .expect("sse chunk timeout")
            .expect("sse chunk ok")
            .expect("sse chunk bytes");
        let chunk_str = String::from_utf8_lossy(&first_chunk);
        assert!(chunk_str.contains("uoffice:compat-ready"));

        // Verify internal focus endpoint emits uoffice:compat-focus over SSE
        let focus_resp = client
            .post(format!("{base}/api/internal/focus"))
            .header(crate::auth::FOCUS_TOKEN_HEADER, auth.focus_token())
            .send()
            .await
            .unwrap();
        assert_eq!(focus_resp.status(), StatusCode::OK);

        let second_chunk = tokio::time::timeout(Duration::from_secs(3), sse_resp.chunk())
            .await
            .expect("sse focus chunk timeout")
            .expect("sse focus chunk ok")
            .expect("sse focus chunk bytes");
        let focus_str = String::from_utf8_lossy(&second_chunk);
        assert!(focus_str.contains("uoffice:compat-focus"));

        let _ = shutdown_tx.send(true);
    }

    #[tokio::test]
    async fn sse_graceful_shutdown_completes_under_one_second() {
        let srv = spawn_test_server().await;
        let client = reqwest::Client::new();
        let base = format!("http://127.0.0.1:{}", srv.port);
        let cookie_pair = exchange_session_cookie(&client, &base, &srv.auth).await;

        let mut sse_resp = client
            .get(format!("{base}/api/events"))
            .header(header::COOKIE, &cookie_pair)
            .send()
            .await
            .unwrap();
        assert_eq!(sse_resp.status(), StatusCode::OK);

        let ready_chunk = tokio::time::timeout(Duration::from_secs(2), sse_resp.chunk())
            .await
            .expect("sse ready timeout")
            .expect("sse ready ok")
            .expect("sse ready bytes");
        assert!(String::from_utf8_lossy(&ready_chunk).contains("uoffice:compat-ready"));

        let started = Instant::now();
        let _ = srv.shutdown_tx.send(true);

        // Client must receive compat-shutdown event and then stream EOF
        let mut received_shutdown = false;
        let mut saw_eof = false;
        for _ in 0..8 {
            match tokio::time::timeout(Duration::from_millis(800), sse_resp.chunk()).await {
                Ok(Ok(Some(bytes))) => {
                    if String::from_utf8_lossy(&bytes).contains("uoffice:compat-shutdown") {
                        received_shutdown = true;
                    }
                }
                Ok(Ok(None)) => {
                    saw_eof = true;
                    break;
                }
                Ok(Err(_)) => {
                    saw_eof = true;
                    break;
                }
                Err(_) => break,
            }
        }
        assert!(
            received_shutdown,
            "Expected active SSE client to receive uoffice:compat-shutdown event"
        );
        assert!(saw_eof, "Expected SSE stream to close promptly on shutdown");

        // Drop client response so keep-alive connection closes cleanly if pooled
        drop(sse_resp);
        drop(client);

        let serve_res = tokio::time::timeout(Duration::from_secs(1), srv.server_handle)
            .await
            .expect("axum::serve must exit within <1s when SSE clients are active")
            .expect("server task should not panic");
        assert!(serve_res.is_ok(), "server exited cleanly: {serve_res:?}");
        assert!(
            started.elapsed() < Duration::from_secs(1),
            "Graceful shutdown took {:?}, expected < 1s",
            started.elapsed()
        );
    }

    #[tokio::test]
    async fn boot_token_is_one_time_use() {
        let srv = spawn_test_server().await;
        let client = reqwest::Client::new();
        let base = format!("http://127.0.0.1:{}", srv.port);
        let token = srv.auth.issue_boot_token();

        // Missing X-UOffice-Client header is rejected with 403 and must not consume token
        let missing_hdr = client
            .post(format!("{base}/api/auth/exchange"))
            .json(&json!({ "bootToken": &token }))
            .send()
            .await
            .unwrap();
        assert_eq!(missing_hdr.status(), StatusCode::FORBIDDEN);

        // First exchange with valid header succeeds
        let first = client
            .post(format!("{base}/api/auth/exchange"))
            .header("x-uoffice-client", "compat-shell")
            .json(&json!({ "bootToken": &token }))
            .send()
            .await
            .unwrap();
        assert_eq!(first.status(), StatusCode::OK);
        assert!(first.headers().contains_key(header::SET_COOKIE));

        // Second exchange with the same boot_token is rejected with 401
        let second = client
            .post(format!("{base}/api/auth/exchange"))
            .header("x-uoffice-client", "compat-shell")
            .json(&json!({ "bootToken": &token }))
            .send()
            .await
            .unwrap();
        assert_eq!(second.status(), StatusCode::UNAUTHORIZED);

        let _ = srv.shutdown_tx.send(true);
    }

    #[tokio::test]
    async fn uplugin_literal_percent_filename_not_double_decoded() {
        let srv = spawn_test_server().await;
        let client = reqwest::Client::new();
        let base = format!("http://127.0.0.1:{}", srv.port);
        let cookie_pair = exchange_session_cookie(&client, &base, &srv.auth).await;

        // Create a temporary dev-mounted plugin with an asset containing a literal '%'
        let plugin_dir = tempfile::tempdir().expect("create plugin dir");
        std::fs::write(
            plugin_dir.path().join("manifest.json"),
            r#"{
                "schemaVersion": 1,
                "id": "com.test.percent",
                "name": "Percent Test",
                "version": "1.0.0",
                "minHostVersion": "0.1.0",
                "author": { "name": "Test" },
                "entry": { "module": "index.js" },
                "permissions": []
            }"#,
        )
        .expect("write manifest");
        std::fs::write(plugin_dir.path().join("index.js"), "export default {};")
            .expect("write entry");
        std::fs::write(
            plugin_dir.path().join("100%_report.txt"),
            "literal percent asset body",
        )
        .expect("write percent asset");
        srv.core
            .plugin_dev_mount_dir(plugin_dir.path())
            .expect("mount dev plugin");

        // Request %25 once-encoded in URL: Axum decodes once to `100%_report.txt`.
        // Double-decoding would see `%_r` and falsely fail with 400 Bad Request.
        let ok_resp = client
            .get(format!("{base}/uplugin/com.test.percent/100%25_report.txt"))
            .header(header::COOKIE, &cookie_pair)
            .send()
            .await
            .unwrap();
        assert_eq!(ok_resp.status(), StatusCode::OK);
        assert_eq!(
            ok_resp
                .headers()
                .get(header::X_CONTENT_TYPE_OPTIONS)
                .and_then(|v| v.to_str().ok()),
            Some("nosniff")
        );
        let body = ok_resp.text().await.unwrap();
        assert_eq!(body, "literal percent asset body");

        // Non-existent plugin with literal '%' in path returns 404 (not 400)
        let missing_resp = client
            .get(format!("{base}/uplugin/com.test.missing/100%25_report.txt"))
            .header(header::COOKIE, &cookie_pair)
            .send()
            .await
            .unwrap();
        assert_eq!(missing_resp.status(), StatusCode::NOT_FOUND);

        let _ = srv.shutdown_tx.send(true);
    }
}
