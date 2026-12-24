use std::collections::VecDeque;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use chrono::{Duration as ChronoDuration, NaiveDate, Utc};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use url::Url;

use crate::error::{AppError, AppResult};

pub const DEFAULT_FEEDBACK_GATEWAY_URL: &str = "https://market.universaloffice.cc";

const RING_CAPACITY: usize = 500;
const MAX_LOG_FILE_BYTES: u64 = 1024 * 1024; // 1 MiB
const TRUNCATE_KEEP_BYTES: usize = 512 * 1024; // 512 KiB tail kept on rotation/cap
const MAX_LOG_FILES: usize = 3;
const LOG_RETENTION_DAYS: i64 = 3;
const MAX_SINGLE_LINE_CHARS: usize = 4096;
const LOG_FILE_PREFIX: &str = "uoffice-";
const LOG_FILE_SUFFIX: &str = ".log";
const REDACTED: &str = "<REDACTED>";

const VALID_FEEDBACK_CATEGORIES: &[&str] = &["bug", "feature", "plugin", "ai_sync", "developer"];

const SECRET_PREFIXES: &[&str] = &[
    "github_pat_",
    "sk-",
    "ghp_",
    "gho_",
    "AIza",
    "xoxb-",
    "xoxp-",
];

/// Ordered longest-first so compound keys (e.g. `proxy-authorization`, `access_token`)
/// match before shorter suffixes (`authorization`, `token`).
const SECRET_KV_KEYS: &[&str] = &[
    "proxy-authorization",
    "refresh_token",
    "authorization",
    "access_token",
    "x-api-key",
    "password",
    "api_key",
    "api-key",
    "apikey",
    "passwd",
    "secret",
    "token",
];

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DiagnosticLogsBundle {
    pub lines: Vec<String>,
    pub text: String,
    pub line_count: usize,
    pub byte_size: usize,
    pub redaction_count: usize,
    pub log_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedbackScreenshotInput {
    pub name: String,
    pub mime_type: String,
    pub data_url: String,
    pub size_bytes: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedbackEnvironmentInput {
    pub app_version: String,
    pub os: String,
    pub arch: String,
    pub install_kind: String,
    pub layout_mode: String,
    pub locale: String,
    pub theme: String,
    pub enabled_plugins: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmitFeedbackRequest {
    #[serde(default)]
    pub gateway_url: Option<String>,
    pub category: String,
    pub title: String,
    pub description: String,
    #[serde(default)]
    pub plugin_id: Option<String>,
    #[serde(default)]
    pub sdk_ref: Option<String>,
    #[serde(default)]
    pub contact: Option<String>,
    pub device_hash: String,
    #[serde(default)]
    pub environment: Option<FeedbackEnvironmentInput>,
    #[serde(default)]
    pub diagnostic_logs: Option<String>,
    #[serde(default)]
    pub screenshots: Option<Vec<FeedbackScreenshotInput>>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SubmitFeedbackResult {
    pub ok: bool,
    pub ticket_id: String,
    #[serde(default)]
    pub issue_number: Option<u64>,
    #[serde(default)]
    pub issue_url: Option<String>,
    #[serde(default)]
    pub github_synced: bool,
    #[serde(default)]
    pub created_at: i64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct FeedbackGatewayPayload<'a> {
    category: &'a str,
    title: &'a str,
    description: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    plugin_id: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    sdk_ref: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    contact: Option<&'a str>,
    device_hash: &'a str,
    #[serde(skip_serializing_if = "Option::is_none")]
    environment: Option<&'a FeedbackEnvironmentInput>,
    #[serde(skip_serializing_if = "Option::is_none")]
    diagnostic_logs: Option<&'a str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    screenshots: Option<&'a [FeedbackScreenshotInput]>,
}

struct LogStore {
    ring: VecDeque<String>,
    log_dir: Option<PathBuf>,
    last_written_day: Option<String>,
}

static LOG_STORE: OnceLock<Mutex<LogStore>> = OnceLock::new();
static PANIC_HOOK_INSTALLED: OnceLock<()> = OnceLock::new();

fn log_store() -> &'static Mutex<LogStore> {
    LOG_STORE.get_or_init(|| {
        Mutex::new(LogStore {
            ring: VecDeque::with_capacity(RING_CAPACITY),
            log_dir: None,
            last_written_day: None,
        })
    })
}

fn today_utc_str() -> String {
    Utc::now().format("%Y-%m-%d").to_string()
}

fn log_file_path_for_day(dir: &Path, day: &str) -> PathBuf {
    dir.join(format!("{LOG_FILE_PREFIX}{day}{LOG_FILE_SUFFIX}"))
}

fn collapse_single_line(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len().min(MAX_SINGLE_LINE_CHARS));
    let mut prev_space = false;
    let mut count = 0usize;
    for ch in raw.chars() {
        if count >= MAX_SINGLE_LINE_CHARS {
            out.push_str("...[truncated]");
            break;
        }
        if matches!(ch, '\r' | '\n' | '\t') {
            if !prev_space {
                out.push(' ');
                prev_space = true;
                count += 1;
            }
        } else {
            out.push(ch);
            prev_space = false;
            count += 1;
        }
    }
    out.trim().to_string()
}

/// Records a formatted tracing or panic event into the global in-memory ring buffer
/// and, when attached, appends it to today's rolling log file.
/// Always sanitizes sensitive tokens and local user paths before touching disk.
pub fn record_event(level: &str, target: &str, message: &str) {
    let ts = Utc::now().format("%Y-%m-%dT%H:%M:%SZ");
    let clean_msg = collapse_single_line(message);
    let raw_line = if clean_msg.is_empty() {
        format!("{ts} {level} {target}")
    } else {
        format!("{ts} {level} {target}: {clean_msg}")
    };
    let (sanitized_line, _) = sanitize_log_text(&raw_line);
    record_formatted_line(sanitized_line);
}

fn record_formatted_line(line: String) {
    let mut store = log_store().lock().unwrap_or_else(|e| e.into_inner());
    if store.ring.len() >= RING_CAPACITY {
        store.ring.pop_front();
    }
    store.ring.push_back(line.clone());

    if let Some(dir) = store.log_dir.clone() {
        let today = today_utc_str();
        if store.last_written_day.as_deref() != Some(today.as_str()) {
            prune_old_logs(&dir);
            store.last_written_day = Some(today.clone());
        }
        let path = log_file_path_for_day(&dir, &today);
        append_lines_to_file(&dir, &path, &[line]);
    }
}

/// Attaches a persistent log directory to the global `LogStore`, creates the directory,
/// prunes stale log files, and flushes any early startup lines from the ring buffer.
pub fn attach_log_dir(dir: &Path) {
    let _ = fs::create_dir_all(dir);
    prune_old_logs(dir);

    let mut store = log_store().lock().unwrap_or_else(|e| e.into_inner());
    let already_attached = store.log_dir.as_deref() == Some(dir);
    let today = today_utc_str();
    store.log_dir = Some(dir.to_path_buf());
    store.last_written_day = Some(today.clone());

    if !already_attached && !store.ring.is_empty() {
        let early_lines: Vec<String> = store.ring.iter().cloned().collect();
        let path = log_file_path_for_day(dir, &today);
        append_lines_to_file(dir, &path, &early_lines);
    }
}

/// Installs a panic hook chained with the previous hook so unexpected panics
/// leave a diagnostic trace inside `LogStore` and the rolling log file.
pub fn install_panic_hook() {
    PANIC_HOOK_INSTALLED.get_or_init(|| {
        let prev_hook = std::panic::take_hook();
        std::panic::set_hook(Box::new(move |info| {
            let payload = if let Some(s) = info.payload().downcast_ref::<&str>() {
                (*s).to_string()
            } else if let Some(s) = info.payload().downcast_ref::<String>() {
                s.clone()
            } else {
                "non-string panic payload".to_string()
            };
            let location = info
                .location()
                .map(|loc| format!("{}:{}:{}", loc.file(), loc.line(), loc.column()))
                .unwrap_or_else(|| "<unknown>".to_string());
            let thread_name = std::thread::current()
                .name()
                .unwrap_or("unnamed")
                .to_string();
            let msg = format!("PANIC on thread '{thread_name}' at {location}: {payload}");
            record_event("ERROR", "panic", &msg);
            prev_hook(info);
        }));
    });
}

fn append_lines_to_file(dir: &Path, path: &Path, lines: &[String]) {
    if lines.is_empty() {
        return;
    }
    if fs::create_dir_all(dir).is_err() {
        return;
    }

    let mut chunk = String::new();
    for line in lines {
        chunk.push_str(line);
        chunk.push('\n');
    }

    let existing_len = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    if existing_len.saturating_add(chunk.len() as u64) > MAX_LOG_FILE_BYTES {
        truncate_log_file_tail(path, &chunk);
        return;
    }

    if let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) {
        let _ = file.write_all(chunk.as_bytes());
    }
}

fn truncate_log_file_tail(path: &Path, new_chunk: &str) {
    let existing = fs::read(path).unwrap_or_default();
    let keep_budget = TRUNCATE_KEEP_BYTES.saturating_sub(new_chunk.len());
    let mut out = Vec::with_capacity(keep_budget + new_chunk.len());

    if keep_budget > 0 && !existing.is_empty() {
        let start = existing.len().saturating_sub(keep_budget);
        let slice = &existing[start..];
        let aligned = if start > 0 {
            slice
                .iter()
                .position(|&b| b == b'\n')
                .map(|pos| &slice[pos + 1..])
                .unwrap_or(slice)
        } else {
            slice
        };
        out.extend_from_slice(aligned);
    }

    out.extend_from_slice(new_chunk.as_bytes());
    let _ = fs::write(path, out);
}

fn parse_log_file_date(file_name: &str) -> Option<NaiveDate> {
    let rest = file_name.strip_prefix(LOG_FILE_PREFIX)?;
    let date_part = rest.strip_suffix(LOG_FILE_SUFFIX)?;
    NaiveDate::parse_from_str(date_part, "%Y-%m-%d").ok()
}

fn list_dated_log_files(dir: &Path) -> Vec<(NaiveDate, PathBuf)> {
    let Ok(entries) = fs::read_dir(dir) else {
        return Vec::new();
    };
    let mut files = Vec::new();
    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_file() {
            continue;
        }
        if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
            if let Some(date) = parse_log_file_date(name) {
                files.push((date, path));
            }
        }
    }
    files.sort_by_key(|(date, _)| *date);
    files
}

fn prune_old_logs(dir: &Path) {
    let files = list_dated_log_files(dir);
    if files.is_empty() {
        return;
    }

    let cutoff = Utc::now().date_naive() - ChronoDuration::days(LOG_RETENTION_DAYS);
    let mut kept = Vec::new();

    for (date, path) in files {
        if date < cutoff {
            let _ = fs::remove_file(&path);
        } else {
            kept.push((date, path));
        }
    }

    if kept.len() > MAX_LOG_FILES {
        let remove_count = kept.len() - MAX_LOG_FILES;
        for (_, path) in kept.into_iter().take(remove_count) {
            let _ = fs::remove_file(&path);
        }
    }
}

/// Collects the most recent diagnostic logs from `log_dir` (today and, if needed, yesterday)
/// merged/falling back to the in-memory ring buffer, capped to `max_lines.clamp(20, 500)` lines,
/// and applies deterministic privacy redaction before returning the bundle.
pub fn collect_diagnostic_logs(log_dir: &Path, max_lines: usize) -> DiagnosticLogsBundle {
    let limit = max_lines.clamp(20, 500);
    let mut raw_lines: Vec<String> = Vec::new();

    // Read up to the 2 most recent dated log files (e.g. yesterday + today) in chronological order.
    let dated_files = list_dated_log_files(log_dir);
    let start_idx = dated_files.len().saturating_sub(2);
    for (_, path) in dated_files.into_iter().skip(start_idx) {
        if let Ok(content) = fs::read_to_string(&path) {
            for line in content.lines() {
                let trimmed = line.trim_end_matches('\r');
                if !trimmed.is_empty() {
                    raw_lines.push(trimmed.to_string());
                }
            }
        }
    }

    // Merge or fallback with the in-memory ring buffer.
    let (ring_snapshot, ring_matches_dir) = {
        let store = log_store().lock().unwrap_or_else(|e| e.into_inner());
        let matches = store.log_dir.as_deref() == Some(log_dir) || store.log_dir.is_none();
        (store.ring.iter().cloned().collect::<Vec<_>>(), matches)
    };

    if raw_lines.is_empty() {
        raw_lines = ring_snapshot;
    } else if ring_matches_dir && !ring_snapshot.is_empty() {
        // Append any tail lines from the in-memory ring that are not yet on disk.
        if let Some(last_disk_line) = raw_lines.last() {
            if let Some(pos) = ring_snapshot.iter().rposition(|l| l == last_disk_line) {
                raw_lines.extend(ring_snapshot.into_iter().skip(pos + 1));
            }
        }
    }

    let tail_start = raw_lines.len().saturating_sub(limit);
    let selected = &raw_lines[tail_start..];

    let mut sanitized_lines = Vec::with_capacity(selected.len());
    let mut total_redactions = 0usize;
    for line in selected {
        let (clean, fresh_count) = sanitize_log_text(line);
        let marker_count = clean.matches(REDACTED).count() + clean.matches("<HOME>").count();
        total_redactions += fresh_count.max(marker_count);
        sanitized_lines.push(clean);
    }

    let text = sanitized_lines.join("\n");
    let line_count = sanitized_lines.len();
    let byte_size = text.len();

    DiagnosticLogsBundle {
        lines: sanitized_lines,
        text,
        line_count,
        byte_size,
        redaction_count: total_redactions,
        log_dir: log_dir.to_string_lossy().into_owned(),
    }
}

// -----------------------------------------------------------------------------
// Deterministic Privacy Sanitizer (Pure Rust, Zero Regex)
// -----------------------------------------------------------------------------

/// Redacts sensitive credentials, tokens, secret key-value fields, URL credentials,
/// and local OS user home directory segments from diagnostic text.
/// Returns `(sanitized_text, redaction_count)`.
pub fn sanitize_log_text(raw: &str) -> (String, usize) {
    let mut total = 0usize;

    let (step1, c1) = redact_url_credentials(raw);
    total += c1;

    let (step2, c2) = redact_bearer_tokens(&step1);
    total += c2;

    let (step3, c3) = redact_secret_kv_fields(&step2);
    total += c3;

    let (step4, c4) = redact_secret_prefixes(&step3);
    total += c4;

    let (step5, c5) = redact_user_home_paths(&step4);
    total += c5;

    (step5, total)
}

fn is_ascii_word_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn is_token_delimiter(b: u8) -> bool {
    b.is_ascii_whitespace()
        || matches!(
            b,
            b'"' | b'\'' | b',' | b';' | b'&' | b')' | b']' | b'}' | b'>' | b'<'
        )
}

fn is_secret_token_char(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.')
}

fn is_url_authority_stop(b: u8) -> bool {
    b.is_ascii_whitespace()
        || matches!(
            b,
            b'/' | b'?' | b'#' | b'"' | b'\'' | b')' | b']' | b'}' | b'>' | b'<'
        )
}

fn redact_url_credentials(input: &str) -> (String, usize) {
    let bytes = input.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut count = 0usize;
    let mut i = 0usize;

    while i < len {
        let scheme_len =
            if i + 8 <= len && bytes[i..i + 8].eq_ignore_ascii_case(b"https://") {
                Some(8)
            } else if i + 7 <= len && bytes[i..i + 7].eq_ignore_ascii_case(b"http://") {
                Some(7)
            } else {
                None
            };

        if let Some(slen) = scheme_len {
            let auth_start = i + slen;
            let mut auth_end = auth_start;
            while auth_end < len && !is_url_authority_stop(bytes[auth_end]) {
                auth_end += 1;
            }
            let authority = &input[auth_start..auth_end];
            if let Some(at_rel) = authority.rfind('@') {
                let userinfo = &authority[..at_rel];
                if userinfo.contains(':') && userinfo != REDACTED {
                    out.push_str(&input[i..auth_start]);
                    out.push_str(REDACTED);
                    out.push_str(&authority[at_rel..]);
                    count += 1;
                    i = auth_end;
                    continue;
                }
            }
            out.push_str(&input[i..auth_start]);
            i = auth_start;
            continue;
        }

        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }

    (out, count)
}

fn redact_bearer_tokens(input: &str) -> (String, usize) {
    let bytes = input.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut count = 0usize;
    let mut i = 0usize;

    while i < len {
        if i + 6 <= len
            && bytes[i..i + 6].eq_ignore_ascii_case(b"bearer")
            && (i == 0 || !is_ascii_word_char(bytes[i - 1]))
        {
            let mut j = i + 6;
            while j < len && matches!(bytes[j], b' ' | b'\t') {
                j += 1;
            }
            if j > i + 6 && j < len {
                if input[j..].starts_with(REDACTED) {
                    out.push_str("Bearer ");
                    out.push_str(REDACTED);
                    i = j + REDACTED.len();
                    continue;
                }
                let mut end = j;
                while end < len && !is_token_delimiter(bytes[end]) {
                    end += 1;
                }
                if end > j {
                    out.push_str("Bearer ");
                    out.push_str(REDACTED);
                    count += 1;
                    i = end;
                    continue;
                }
            }
        }

        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }

    (out, count)
}

fn redact_secret_kv_fields(input: &str) -> (String, usize) {
    let bytes = input.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut count = 0usize;
    let mut i = 0usize;

    while i < len {
        let prev_ok = i == 0 || (!bytes[i - 1].is_ascii_alphanumeric() && bytes[i - 1] != b'-');
        let mut matched_key: Option<&str> = None;

        if prev_ok {
            for &key in SECRET_KV_KEYS {
                let klen = key.len();
                if i + klen <= len && bytes[i..i + klen].eq_ignore_ascii_case(key.as_bytes()) {
                    matched_key = Some(key);
                    break;
                }
            }
        }

        if let Some(key) = matched_key {
            let mut j = i + key.len();
            // Optional closing quote right after key name (e.g. JSON `"api_key": "..."`)
            if j < len && matches!(bytes[j], b'"' | b'\'') {
                j += 1;
            }
            while j < len && matches!(bytes[j], b' ' | b'\t') {
                j += 1;
            }

            if j < len && matches!(bytes[j], b'=' | b':') {
                j += 1; // include separator
                while j < len && matches!(bytes[j], b' ' | b'\t') {
                    j += 1;
                }

                // Prefix includes key + optional quote + separator + spaces
                let prefix_end = j;

                if j < len && matches!(bytes[j], b'"' | b'\'') {
                    let quote = bytes[j];
                    let val_start = j + 1;
                    let mut val_end = val_start;
                    while val_end < len {
                        if bytes[val_end] == b'\\' && val_end + 1 < len {
                            let next_len = input[val_end + 1..]
                                .chars()
                                .next()
                                .map_or(1, char::len_utf8);
                            val_end += 1 + next_len;
                            continue;
                        }
                        if bytes[val_end] == quote || matches!(bytes[val_end], b'\r' | b'\n') {
                            break;
                        }
                        val_end += 1;
                    }
                    let inner = &input[val_start..val_end];
                    if !inner.is_empty()
                        && inner != REDACTED
                        && !inner.eq_ignore_ascii_case(&format!("Bearer {REDACTED}"))
                    {
                        out.push_str(&input[i..val_start]);
                        out.push_str(REDACTED);
                        count += 1;
                        if val_end < len && bytes[val_end] == quote {
                            out.push(quote as char);
                            i = val_end + 1;
                        } else {
                            i = val_end;
                        }
                        continue;
                    }
                } else if j < len {
                    // Already redacted? Skip without double-counting.
                    if input[j..].starts_with(REDACTED) {
                        out.push_str(&input[i..j + REDACTED.len()]);
                        i = j + REDACTED.len();
                        continue;
                    }
                    let bearer_redacted = format!("Bearer {REDACTED}");
                    if j + bearer_redacted.len() <= len
                        && bytes[j..j + bearer_redacted.len()]
                            .eq_ignore_ascii_case(bearer_redacted.as_bytes())
                    {
                        out.push_str(&input[i..j + bearer_redacted.len()]);
                        i = j + bearer_redacted.len();
                        continue;
                    }

                    // Handle auth schemes like `Authorization: Basic <token>`
                    let mut end = j;
                    if key.eq_ignore_ascii_case("authorization")
                        || key.eq_ignore_ascii_case("proxy-authorization")
                    {
                        let mut first_end = j;
                        while first_end < len && !is_token_delimiter(bytes[first_end]) {
                            first_end += 1;
                        }
                        let first_word = &input[j..first_end];
                        if first_word.eq_ignore_ascii_case("basic")
                            || first_word.eq_ignore_ascii_case("digest")
                            || first_word.eq_ignore_ascii_case("token")
                        {
                            let mut next = first_end;
                            while next < len && matches!(bytes[next], b' ' | b'\t') {
                                next += 1;
                            }
                            if next > first_end && next < len && !is_token_delimiter(bytes[next]) {
                                let mut second_end = next;
                                while second_end < len && !is_token_delimiter(bytes[second_end]) {
                                    second_end += 1;
                                }
                                end = second_end;
                            } else {
                                end = first_end;
                            }
                        } else {
                            end = first_end;
                        }
                    } else {
                        while end < len && !is_token_delimiter(bytes[end]) {
                            end += 1;
                        }
                    }

                    if end > j {
                        out.push_str(&input[i..prefix_end]);
                        out.push_str(REDACTED);
                        count += 1;
                        i = end;
                        continue;
                    }
                }
            }
        }

        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }

    (out, count)
}

fn redact_secret_prefixes(input: &str) -> (String, usize) {
    let bytes = input.as_bytes();
    let len = bytes.len();
    let mut out = String::with_capacity(len);
    let mut count = 0usize;
    let mut i = 0usize;

    while i < len {
        let prev_ok = i == 0 || !is_ascii_word_char(bytes[i - 1]);
        let mut matched_len: Option<usize> = None;

        if prev_ok {
            for &prefix in SECRET_PREFIXES {
                if input[i..].starts_with(prefix) {
                    matched_len = Some(prefix.len());
                    break;
                }
            }
        }

        if let Some(plen) = matched_len {
            let body_start = i + plen;
            let mut body_end = body_start;
            while body_end < len && is_secret_token_char(bytes[body_end]) {
                body_end += 1;
            }
            if body_end - body_start >= 12 {
                out.push_str(REDACTED);
                count += 1;
                i = body_end;
                continue;
            }
        }

        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }

    (out, count)
}

fn is_path_segment_stop(ch: char) -> bool {
    ch.is_whitespace()
        || matches!(
            ch,
            '\\' | '/' | '"' | '\'' | ':' | '?' | '*' | '<' | '>' | '|' | ')' | ']' | '}' | ','
        )
}

fn match_windows_home_path(input: &str, start: usize) -> Option<(usize, &'static str)> {
    let bytes = input.as_bytes();
    let len = bytes.len();
    if start + 10 > len {
        return None;
    }
    if start > 0 && bytes[start - 1].is_ascii_alphanumeric() {
        return None;
    }
    if !bytes[start].is_ascii_alphabetic() || bytes[start + 1] != b':' {
        return None;
    }

    let rest_bytes = &bytes[start + 2..];
    let (sep, after_users_offset): (&'static str, usize) =
        if rest_bytes.len() >= 9 && rest_bytes[..9].eq_ignore_ascii_case(br"\\Users\\") {
            (r"\\", start + 2 + 9)
        } else if rest_bytes.len() >= 7 && rest_bytes[..7].eq_ignore_ascii_case(br"\Users\") {
            (r"\", start + 2 + 7)
        } else if rest_bytes.len() >= 7 && rest_bytes[..7].eq_ignore_ascii_case(b"/Users/") {
            ("/", start + 2 + 7)
        } else {
            return None;
        };

    let mut seg_end = after_users_offset;
    while seg_end < len {
        let ch = input[seg_end..].chars().next()?;
        if is_path_segment_stop(ch) {
            break;
        }
        seg_end += ch.len_utf8();
    }

    if seg_end == after_users_offset {
        return None;
    }

    let seg = &input[after_users_offset..seg_end];
    if seg == "<HOME>" || seg == REDACTED {
        return None;
    }

    // Consume trailing separator if present so `<HOME>\` or `<HOME>/` is emitted cleanly.
    if input[seg_end..].starts_with(sep) {
        Some((seg_end + sep.len(), sep))
    } else {
        Some((seg_end, ""))
    }
}

fn match_unix_home_path(input: &str, start: usize) -> Option<(usize, &'static str)> {
    let bytes = input.as_bytes();
    let len = bytes.len();
    // Avoid matching URL paths like `https://example.com/Users/bob/`.
    if start > 0 {
        let prev = bytes[start - 1];
        if prev.is_ascii_alphanumeric() || matches!(prev, b'.' | b'-' | b'_' | b'/') {
            return None;
        }
    }

    let rest = &input[start..];
    let prefix_len = if rest.starts_with("/Users/") {
        7
    } else if rest.starts_with("/home/") {
        6
    } else {
        return None;
    };

    let seg_start = start + prefix_len;
    let mut seg_end = seg_start;
    while seg_end < len {
        let ch = input[seg_end..].chars().next()?;
        if is_path_segment_stop(ch) {
            break;
        }
        seg_end += ch.len_utf8();
    }

    if seg_end == seg_start {
        return None;
    }

    let seg = &input[seg_start..seg_end];
    if seg == "<HOME>" || seg == REDACTED {
        return None;
    }

    if seg_end < len && bytes[seg_end] == b'/' {
        Some((seg_end + 1, "/"))
    } else {
        Some((seg_end, ""))
    }
}

fn redact_user_home_paths(input: &str) -> (String, usize) {
    let len = input.len();
    let mut out = String::with_capacity(len);
    let mut count = 0usize;
    let mut i = 0usize;

    while i < len {
        if let Some((end, trailing_sep)) = match_windows_home_path(input, i) {
            out.push_str("<HOME>");
            out.push_str(trailing_sep);
            count += 1;
            i = end;
            continue;
        }

        if let Some((end, trailing_sep)) = match_unix_home_path(input, i) {
            out.push_str("<HOME>");
            out.push_str(trailing_sep);
            count += 1;
            i = end;
            continue;
        }

        let ch = input[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }

    (out, count)
}

// -----------------------------------------------------------------------------
// Feedback Gateway Submission
// -----------------------------------------------------------------------------

fn extract_gateway_error_detail(body: &str) -> Option<String> {
    let trimmed = body.trim();
    if trimmed.is_empty() {
        return None;
    }
    if let Ok(val) = serde_json::from_str::<JsonValue>(trimmed) {
        let msg = val
            .get("error")
            .and_then(|e| {
                e.as_str()
                    .or_else(|| e.get("message").and_then(JsonValue::as_str))
            })
            .or_else(|| val.get("detail").and_then(JsonValue::as_str))
            .or_else(|| val.get("message").and_then(JsonValue::as_str));
        if let Some(m) = msg.map(str::trim).filter(|s| !s.is_empty()) {
            let truncated: String = m.chars().take(240).collect();
            return Some(truncated);
        }
    }
    let truncated: String = trimmed.chars().take(240).collect();
    Some(truncated)
}

fn parse_created_at(val: &JsonValue) -> i64 {
    let field = val.get("createdAt").or_else(|| val.get("created_at"));
    if let Some(num) = field.and_then(JsonValue::as_i64) {
        return num;
    }
    if let Some(s) = field.and_then(JsonValue::as_str) {
        if let Ok(dt) = chrono::DateTime::parse_from_rfc3339(s) {
            return dt.timestamp_millis();
        }
    }
    Utc::now().timestamp_millis()
}

fn is_trusted_feedback_gateway(url: &Url) -> bool {
    let host = match url.host_str() {
        Some(h) => h.to_ascii_lowercase(),
        None => return false,
    };
    if url.scheme() == "https"
        && (host == "market.universaloffice.cc" || host.ends_with(".universaloffice.cc"))
    {
        return true;
    }
    #[cfg(test)]
    if url.scheme() == "http" && matches!(host.as_str(), "127.0.0.1" | "localhost") {
        return true;
    }
    false
}

/// Validates, re-sanitizes diagnostic logs, and submits user feedback to the configured
/// feedback gateway (`${base}/v1/feedback`) using a single non-idempotent POST request.
pub async fn submit_feedback(req: SubmitFeedbackRequest) -> AppResult<SubmitFeedbackResult> {
    let category = req.category.trim();
    if !VALID_FEEDBACK_CATEGORIES.contains(&category) {
        return Err(AppError::Validation(format!(
            "Invalid feedback category '{category}' (expected bug, feature, plugin, ai_sync, or developer)"
        )));
    }

    let title = req.title.trim();
    if title.is_empty() {
        return Err(AppError::Validation("反馈标题不能为空".into()));
    }
    if title.chars().count() > 140 {
        return Err(AppError::Validation("反馈标题不能超过 140 个字符".into()));
    }

    let description = req.description.trim();
    if description.is_empty() {
        return Err(AppError::Validation("反馈描述不能为空".into()));
    }
    if description.chars().count() > 4000 {
        return Err(AppError::Validation("反馈描述不能超过 4000 个字符".into()));
    }

    let base_url = req
        .gateway_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(DEFAULT_FEEDBACK_GATEWAY_URL);
    let parsed_base = Url::parse(base_url).map_err(|e| {
        AppError::Validation(format!("Invalid feedback gateway URL '{base_url}': {e}"))
    })?;
    if !is_trusted_feedback_gateway(&parsed_base) {
        return Err(AppError::Validation(format!(
            "Untrusted feedback gateway URL: {base_url}"
        )));
    }
    let target_url = Url::parse(&format!("{}/v1/feedback", base_url.trim_end_matches('/')))?;

    // Defense in depth: always re-sanitize diagnostic logs before leaving the device.
    let sanitized_logs = req
        .diagnostic_logs
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|raw| sanitize_log_text(raw).0);

    let plugin_id = req.plugin_id.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let sdk_ref = req.sdk_ref.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let contact = req.contact.as_deref().map(str::trim).filter(|s| !s.is_empty());
    let screenshots = req
        .screenshots
        .as_deref()
        .filter(|list| !list.is_empty());

    let payload = FeedbackGatewayPayload {
        category,
        title,
        description,
        plugin_id,
        sdk_ref,
        contact,
        device_hash: req.device_hash.trim(),
        environment: req.environment.as_ref(),
        diagnostic_logs: sanitized_logs.as_deref(),
        screenshots,
    };

    // Respects Windows registry system proxy and env proxy automatically.
    // Single non-idempotent POST: intentionally never retries on timeout or 5xx.
    let client = crate::llm_proxy::build_http_client(Some(25), None)?;
    let resp = client
        .post(target_url)
        .header(reqwest::header::ACCEPT, "application/json")
        .json(&payload)
        .send()
        .await
        .map_err(|err| {
            if err.is_timeout() {
                AppError::Network("提交反馈超时，请检查网络连接或代理设置".into())
            } else {
                AppError::Network(format!("提交反馈请求失败: {err}"))
            }
        })?;

    let status = resp.status();
    let body_text = resp.text().await.unwrap_or_default();

    if !status.is_success() {
        let code = status.as_u16();
        let detail = extract_gateway_error_detail(&body_text);
        let suffix = detail
            .as_deref()
            .map(|d| format!(": {d}"))
            .unwrap_or_default();
        return match code {
            400 | 422 => Err(AppError::Validation(format!(
                "反馈参数校验未通过 (HTTP {code}){suffix}"
            ))),
            429 => Err(AppError::Network(format!(
                "提交过于频繁，请稍后再试 (HTTP 429){suffix}"
            ))),
            _ => Err(AppError::Network(format!(
                "反馈服务返回异常状态 HTTP {code}{suffix}"
            ))),
        };
    }

    let val: JsonValue = serde_json::from_str(&body_text).map_err(|err| {
        AppError::Network(format!("解析反馈服务响应失败: {err}"))
    })?;

    let ok = val.get("ok").and_then(JsonValue::as_bool).unwrap_or(true);
    if !ok {
        let detail = extract_gateway_error_detail(&body_text)
            .unwrap_or_else(|| "反馈提交未成功".to_string());
        return Err(AppError::Network(detail));
    }

    let ticket_id = val
        .get("ticketId")
        .or_else(|| val.get("ticket_id"))
        .and_then(JsonValue::as_str)
        .unwrap_or_default()
        .to_string();
    let issue_number = val
        .get("issueNumber")
        .or_else(|| val.get("issue_number"))
        .and_then(JsonValue::as_u64);
    let issue_url = val
        .get("issueUrl")
        .or_else(|| val.get("issue_url"))
        .and_then(JsonValue::as_str)
        .map(str::to_string);
    let github_synced = val
        .get("githubSynced")
        .or_else(|| val.get("github_synced"))
        .and_then(JsonValue::as_bool)
        .unwrap_or(false);
    let created_at = parse_created_at(&val);

    Ok(SubmitFeedbackResult {
        ok,
        ticket_id,
        issue_number,
        issue_url,
        github_synced,
        created_at,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitize_redacts_bearer_tokens() {
        let (clean, count) =
            sanitize_log_text("Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig");
        assert_eq!(clean, "Authorization: Bearer <REDACTED>");
        assert_eq!(count, 1);

        let (clean2, count2) = sanitize_log_text("header bearer my_secret_token_999, done");
        assert_eq!(clean2, "header Bearer <REDACTED>, done");
        assert_eq!(count2, 1);

        // Must not corrupt ordinary words containing "bearer"
        let (clean3, count3) = sanitize_log_text("ringbearer arrived");
        assert_eq!(clean3, "ringbearer arrived");
        assert_eq!(count3, 0);
    }

    #[test]
    fn sanitize_redacts_known_secret_prefixes() {
        let raw = "keys: sk-proj-1234567890abcdef ghp_1234567890abcdefghij gho_abcdef1234567890 github_pat_11ABCDEF1234567890 AIzaSyA1234567890abcd xoxb-12345678901234 xoxp-abcdef12345678";
        let (clean, count) = sanitize_log_text(raw);
        assert_eq!(
            clean,
            "keys: <REDACTED> <REDACTED> <REDACTED> <REDACTED> <REDACTED> <REDACTED> <REDACTED>"
        );
        assert_eq!(count, 7);

        // Short suffix (< 12 chars) or word-embedded prefix must not trigger false positives
        let (clean_safe, count_safe) =
            sanitize_log_text("disk-1234567890123456 sk-short");
        assert_eq!(clean_safe, "disk-1234567890123456 sk-short");
        assert_eq!(count_safe, 0);
    }

    #[test]
    fn sanitize_redacts_secret_kv_fields() {
        let raw = r#"password=hunter2&api_key=abc12345 {"access_token": "tok_xyz", "x-api-key": "k_999", "max_tokens": 1024} proxy-authorization: Basic dXNlcjpwYXNz"#;
        let (clean, count) = sanitize_log_text(raw);
        assert_eq!(
            clean,
            r#"password=<REDACTED>&api_key=<REDACTED> {"access_token": "<REDACTED>", "x-api-key": "<REDACTED>", "max_tokens": 1024} proxy-authorization: <REDACTED>"#
        );
        assert_eq!(count, 5);
    }

    #[test]
    fn sanitize_redacts_url_credentials() {
        let raw = "proxy https://alice:s3cr3t@proxy.internal:8080/api and http://bob:p@ss@127.0.0.1:7890/v1 ok https://example.com/public";
        let (clean, count) = sanitize_log_text(raw);
        assert_eq!(
            clean,
            "proxy https://<REDACTED>@proxy.internal:8080/api and http://<REDACTED>@127.0.0.1:7890/v1 ok https://example.com/public"
        );
        assert_eq!(count, 2);
    }

    #[test]
    fn sanitize_redacts_local_home_paths_across_os() {
        let raw = r#"win=C:\Users\Alice\AppData\Roaming\uoffice cjk=D:\Users\张三\文档\a.md mac=/Users/bob/Library/Logs/uoffice linux=/home/carol/.config/uoffice url=https://example.com/Users/bob/profile"#;
        let (clean, count) = sanitize_log_text(raw);
        assert_eq!(
            clean,
            r#"win=<HOME>\AppData\Roaming\uoffice cjk=<HOME>\文档\a.md mac=<HOME>/Library/Logs/uoffice linux=<HOME>/.config/uoffice url=https://example.com/Users/bob/profile"#
        );
        assert_eq!(count, 4);
    }

    #[test]
    fn collect_logs_reads_rolling_files_caps_lines_and_sanitizes() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "uoffice-diag-test-{}",
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&tmp_dir).unwrap();

        let yesterday = (Utc::now().date_naive() - ChronoDuration::days(1))
            .format("%Y-%m-%d")
            .to_string();
        let today = today_utc_str();

        let mut y_lines = Vec::new();
        for idx in 0..15 {
            y_lines.push(format!(
                "2026-01-01T00:00:{idx:02}Z INFO test: yesterday line {idx} C:\\Users\\Alice\\file.txt"
            ));
        }
        fs::write(
            log_file_path_for_day(&tmp_dir, &yesterday),
            y_lines.join("\n") + "\n",
        )
        .unwrap();

        let mut t_lines = Vec::new();
        for idx in 0..25 {
            t_lines.push(format!(
                "2026-01-02T00:00:{idx:02}Z WARN test: today line {idx} Bearer secret_tok_{idx}"
            ));
        }
        fs::write(
            log_file_path_for_day(&tmp_dir, &today),
            t_lines.join("\n") + "\n",
        )
        .unwrap();

        // Request 20 lines (minimum clamp) -> should return the last 20 lines from today's log
        let bundle = collect_diagnostic_logs(&tmp_dir, 10);
        assert_eq!(bundle.line_count, 20);
        assert_eq!(bundle.lines.len(), 20);
        assert_eq!(bundle.redaction_count, 20);
        assert!(bundle.lines[0].contains("today line 5"));
        assert!(bundle.lines[19].contains("today line 24"));
        assert!(!bundle.text.contains("secret_tok_"));
        assert!(bundle.text.contains("Bearer <REDACTED>"));

        // Request 100 lines -> should merge yesterday (15) + today (25) = 40 lines
        let full_bundle = collect_diagnostic_logs(&tmp_dir, 100);
        assert_eq!(full_bundle.line_count, 40);
        assert!(full_bundle.lines[0].contains("yesterday line 0"));
        assert!(full_bundle.lines[0].contains(r"<HOME>\file.txt"));
        assert!(!full_bundle.text.contains("Alice"));
        assert_eq!(full_bundle.redaction_count, 40);

        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[test]
    fn attach_and_record_event_persists_and_prunes_stale_logs() {
        let tmp_dir = std::env::temp_dir().join(format!(
            "uoffice-diag-prune-{}",
            uuid::Uuid::new_v4()
        ));
        fs::create_dir_all(&tmp_dir).unwrap();

        // Create a stale log file from 10 days ago
        let stale_day = (Utc::now().date_naive() - ChronoDuration::days(10))
            .format("%Y-%m-%d")
            .to_string();
        let stale_path = log_file_path_for_day(&tmp_dir, &stale_day);
        fs::write(&stale_path, "old log line\n").unwrap();
        assert!(stale_path.exists());

        attach_log_dir(&tmp_dir);
        assert!(!stale_path.exists());

        record_event("INFO", "office_core::test", "hello password=topsecret");
        let bundle = collect_diagnostic_logs(&tmp_dir, 50);
        assert!(bundle
            .lines
            .iter()
            .any(|l| l.contains("office_core::test: hello password=<REDACTED>")));
        assert!(!bundle.text.contains("topsecret"));

        let _ = fs::remove_dir_all(&tmp_dir);
    }

    #[tokio::test]
    async fn submit_feedback_validates_inputs_before_network() {
        let base_req = || SubmitFeedbackRequest {
            gateway_url: Some("https://market.universaloffice.cc".to_string()),
            category: "bug".to_string(),
            title: "Crash on export".to_string(),
            description: "Steps to reproduce...".to_string(),
            plugin_id: None,
            sdk_ref: None,
            contact: None,
            device_hash: "dev-hash-1".to_string(),
            environment: None,
            diagnostic_logs: None,
            screenshots: None,
        };

        // Invalid category
        let mut req = base_req();
        req.category = "unknown".to_string();
        assert!(matches!(submit_feedback(req).await, Err(AppError::Validation(_))));

        // Empty title
        let mut req = base_req();
        req.title = "   ".to_string();
        assert!(matches!(submit_feedback(req).await, Err(AppError::Validation(_))));

        // Overlong title (> 140 chars)
        let mut req = base_req();
        req.title = "测".repeat(141);
        assert!(matches!(submit_feedback(req).await, Err(AppError::Validation(_))));

        // Overlong description (> 4000 chars)
        let mut req = base_req();
        req.description = "a".repeat(4001);
        assert!(matches!(submit_feedback(req).await, Err(AppError::Validation(_))));

        // Disallowed gateway scheme & untrusted host (SSRF protection)
        let mut req = base_req();
        req.gateway_url = Some("ftp://example.com".to_string());
        assert!(matches!(submit_feedback(req).await, Err(AppError::Validation(_))));

        let mut req = base_req();
        req.gateway_url = Some("https://evil.example.com".to_string());
        assert!(matches!(submit_feedback(req).await, Err(AppError::Validation(_))));

        let mut req = base_req();
        req.gateway_url = Some("http://169.254.169.254".to_string());
        assert!(matches!(submit_feedback(req).await, Err(AppError::Validation(_))));
    }
}
