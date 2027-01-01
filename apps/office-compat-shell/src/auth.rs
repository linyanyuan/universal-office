use std::sync::Mutex;
use std::time::{Duration, Instant};

use axum::http::{header, HeaderMap, StatusCode};
use axum::Json;
use rand::RngCore;
use serde_json::{json, Value};

pub const SESSION_COOKIE_NAME: &str = "uoffice_compat_session";
pub const CLIENT_HEADER_NAME: &str = "x-uoffice-client";
pub const CLIENT_HEADER_VALUE: &str = "compat-shell";
pub const FOCUS_TOKEN_HEADER: &str = "x-uoffice-focus-token";

const BOOT_TOKEN_TTL: Duration = Duration::from_secs(60);
const MAX_PENDING_BOOT_TOKENS: usize = 32;

#[derive(Debug)]
pub struct AuthState {
    port: u16,
    boot_tokens: Mutex<Vec<(String, Instant)>>,
    session_token: String,
    focus_token: String,
}

impl AuthState {
    pub fn new(port: u16) -> Self {
        Self {
            port,
            boot_tokens: Mutex::new(Vec::new()),
            session_token: generate_random_hex_token(),
            focus_token: generate_random_hex_token(),
        }
    }

    pub fn port(&self) -> u16 {
        self.port
    }

    pub fn focus_token(&self) -> &str {
        &self.focus_token
    }

    pub fn session_cookie_header_value(&self) -> String {
        format!(
            "{}={}; HttpOnly; SameSite=Strict; Path=/",
            SESSION_COOKIE_NAME, self.session_token
        )
    }

    /// Issue a one-time boot token valid for 60 seconds.
    pub fn issue_boot_token(&self) -> String {
        let token = generate_random_hex_token();
        let now = Instant::now();
        if let Ok(mut guard) = self.boot_tokens.lock() {
            guard.retain(|(_, created)| now.duration_since(*created) <= BOOT_TOKEN_TTL);
            if guard.len() >= MAX_PENDING_BOOT_TOKENS {
                let overflow = guard.len() - (MAX_PENDING_BOOT_TOKENS - 1);
                guard.drain(0..overflow);
            }
            guard.push((token.clone(), now));
        }
        token
    }

    /// Verify and atomically consume a one-time boot token (constant-time match + 60s TTL).
    pub fn consume_boot_token(&self, candidate: &str) -> bool {
        let trimmed = candidate.trim();
        if trimmed.is_empty() {
            return false;
        }
        let now = Instant::now();
        let Ok(mut guard) = self.boot_tokens.lock() else {
            return false;
        };
        guard.retain(|(_, created)| now.duration_since(*created) <= BOOT_TOKEN_TTL);

        let mut matched_idx: Option<usize> = None;
        for (idx, (stored, _)) in guard.iter().enumerate() {
            if constant_time_eq(trimmed.as_bytes(), stored.as_bytes()) && matched_idx.is_none() {
                matched_idx = Some(idx);
            }
        }
        if let Some(idx) = matched_idx {
            guard.swap_remove(idx);
            true
        } else {
            false
        }
    }

    pub fn verify_focus_token(&self, headers: &HeaderMap) -> bool {
        let Some(val) = headers
            .get(FOCUS_TOKEN_HEADER)
            .and_then(|v| v.to_str().ok())
        else {
            return false;
        };
        constant_time_eq(val.trim().as_bytes(), self.focus_token.as_bytes())
    }

    /// Strict Host validation to block DNS Rebinding attacks.
    pub fn validate_host(&self, headers: &HeaderMap) -> bool {
        let Some(raw_host) = headers.get(header::HOST).and_then(|v| v.to_str().ok()) else {
            return false;
        };
        let host = raw_host.trim();
        let expected_ip = format!("127.0.0.1:{}", self.port);
        let expected_localhost = format!("localhost:{}", self.port);
        host == expected_ip || host.eq_ignore_ascii_case(&expected_localhost)
    }

    /// Strict Origin validation (if Origin header is present).
    pub fn validate_origin_if_present(&self, headers: &HeaderMap) -> bool {
        let Some(raw_origin) = headers.get(header::ORIGIN).and_then(|v| v.to_str().ok()) else {
            return true;
        };
        let origin = raw_origin.trim();
        let expected_ip = format!("http://127.0.0.1:{}", self.port);
        let expected_localhost = format!("http://localhost:{}", self.port);
        origin.eq_ignore_ascii_case(&expected_ip) || origin.eq_ignore_ascii_case(&expected_localhost)
    }

    /// Reject explicit cross-site fetches when browser sends Sec-Fetch-Site.
    pub fn validate_sec_fetch_site_if_present(&self, headers: &HeaderMap) -> bool {
        let Some(val) = headers
            .get("sec-fetch-site")
            .and_then(|v| v.to_str().ok())
        else {
            return true;
        };
        let lower = val.trim().to_ascii_lowercase();
        matches!(lower.as_str(), "same-origin" | "none" | "")
    }

    pub fn has_valid_session_cookie(&self, headers: &HeaderMap) -> bool {
        for cookie_header in headers.get_all(header::COOKIE) {
            let Ok(raw) = cookie_header.to_str() else {
                continue;
            };
            for pair in raw.split(';') {
                let Some((k, v)) = pair.trim().split_once('=') else {
                    continue;
                };
                if k.trim() == SESSION_COOKIE_NAME
                    && constant_time_eq(v.trim().as_bytes(), self.session_token.as_bytes())
                {
                    return true;
                }
            }
        }
        false
    }

    pub fn has_compat_client_header(headers: &HeaderMap) -> bool {
        headers
            .get(CLIENT_HEADER_NAME)
            .and_then(|v| v.to_str().ok())
            .map(|v| v.trim().eq_ignore_ascii_case(CLIENT_HEADER_VALUE))
            .unwrap_or(false)
    }

    pub fn require_host(&self, headers: &HeaderMap) -> Result<(), (StatusCode, Json<Value>)> {
        if !self.validate_host(headers) {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({
                    "code": "AUTH_ERROR",
                    "message": "Invalid Host header",
                    "detail": "Invalid Host header"
                })),
            ));
        }
        Ok(())
    }

    pub fn require_session_only(
        &self,
        headers: &HeaderMap,
    ) -> Result<(), (StatusCode, Json<Value>)> {
        self.require_host(headers)?;
        if !self.validate_origin_if_present(headers)
            || !self.validate_sec_fetch_site_if_present(headers)
        {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({
                    "code": "AUTH_ERROR",
                    "message": "Cross-origin request blocked",
                    "detail": "Cross-origin request blocked"
                })),
            ));
        }
        if !self.has_valid_session_cookie(headers) {
            return Err((
                StatusCode::UNAUTHORIZED,
                Json(json!({
                    "code": "AUTH_ERROR",
                    "message": "Missing or invalid compat session cookie",
                    "detail": "Missing or invalid compat session cookie"
                })),
            ));
        }
        Ok(())
    }

    pub fn require_api_auth(&self, headers: &HeaderMap) -> Result<(), (StatusCode, Json<Value>)> {
        self.require_session_only(headers)?;
        if !Self::has_compat_client_header(headers) {
            return Err((
                StatusCode::FORBIDDEN,
                Json(json!({
                    "code": "AUTH_ERROR",
                    "message": "Missing required X-UOffice-Client header",
                    "detail": "Missing required X-UOffice-Client header"
                })),
            ));
        }
        Ok(())
    }
}

fn generate_random_hex_token() -> String {
    let mut bytes = [0u8; 32];
    rand::rngs::OsRng.fill_bytes(&mut bytes);
    hex::encode(bytes)
}

pub fn constant_time_eq(a: &[u8], b: &[u8]) -> bool {
    if a.len() != b.len() {
        return false;
    }
    let mut diff = 0u8;
    for (&x, &y) in a.iter().zip(b.iter()) {
        diff |= x ^ y;
    }
    diff == 0
}
