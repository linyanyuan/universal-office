use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;

use crate::error::{AppError, AppResult};
use crate::sync::local_folder::{atomic_write, SYNC_META_DIR};
use crate::sync::notes_codec::{sanitize_filename, sha256_hex};
use crate::sync::{SyncConfigView, SyncProviderKind};
use crate::{canonical_display_path, is_subpath, normalize_for_compare, strip_windows_verbatim};

const EXTERNAL_EDIT_DIR: &str = "external-edit";
const MAX_NOTE_ID_LEN: usize = 128;
const MAX_EXTERNAL_NOTE_BYTES: u64 = 20 * 1024 * 1024;

const ALLOWED_OPEN_EXTENSIONS: &[&str] = &[
    "md", "markdown", "txt", "pdf", "png", "jpg", "jpeg", "webp", "gif", "csv", "xlsx", "docx",
    "json",
];

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x0800_0000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExternalNoteFileInfo {
    pub path: String,
    pub is_synced_file: bool,
    pub mtime_ms: i64,
    pub sha256: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExternalNoteCheckResult {
    pub exists: bool,
    pub changed: bool,
    pub content: Option<String>,
    pub mtime_ms: Option<i64>,
    pub sha256: Option<String>,
}

#[derive(Debug, Clone)]
struct FrontmatterInfo {
    id: String,
    is_encrypted_private: bool,
    body: String,
}

fn validate_note_id(note_id: &str) -> AppResult<String> {
    let trimmed = note_id.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation("笔记 ID 不能为空".into()));
    }
    if trimmed.len() > MAX_NOTE_ID_LEN {
        return Err(AppError::Validation("笔记 ID 长度超出限制".into()));
    }
    if trimmed.contains("..") || trimmed.starts_with('.') || trimmed.ends_with('.') {
        return Err(AppError::PathTraversal(format!(
            "笔记 ID 包含非法路径片段: {note_id}"
        )));
    }
    if !trimmed
        .chars()
        .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
    {
        return Err(AppError::PathTraversal(format!(
            "笔记 ID 包含非法字符: {note_id}"
        )));
    }

    let upper = trimmed.to_ascii_uppercase();
    let stem = upper.split('.').next().unwrap_or("");
    let is_windows_reserved = matches!(
        stem,
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    );
    if is_windows_reserved {
        Ok(format!("_{trimmed}"))
    } else {
        Ok(trimmed.to_string())
    }
}

fn active_local_sync_root(sync_cfg: &SyncConfigView) -> Option<PathBuf> {
    if !sync_cfg.enabled || sync_cfg.provider != SyncProviderKind::LocalFolder {
        return None;
    }
    let raw = sync_cfg.local_folder.path.trim();
    if raw.is_empty() || raw.contains('\0') {
        return None;
    }
    Some(PathBuf::from(raw))
}

fn active_readable_sync_root(sync_cfg: &SyncConfigView) -> Option<PathBuf> {
    if !sync_cfg.local_folder.export_readable_markdown || sync_cfg.e2ee_enabled {
        return None;
    }
    active_local_sync_root(sync_cfg)
}

fn external_edit_root(data_dir: &Path) -> PathBuf {
    data_dir.join(EXTERNAL_EDIT_DIR)
}

fn file_mtime_ms(path: &Path) -> i64 {
    fs::metadata(path)
        .ok()
        .and_then(|m| m.modified().ok())
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

fn is_path_within_dir(candidate: &Path, root: &Path, allow_equal: bool) -> bool {
    let norm_candidate = normalize_for_compare(candidate);
    let norm_root = normalize_for_compare(root);
    if allow_equal && norm_candidate == norm_root {
        return true;
    }
    norm_candidate != norm_root && norm_candidate.starts_with(&norm_root)
}

fn parse_raw_input_path(raw: &str) -> AppResult<PathBuf> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation("文件路径不能为空".into()));
    }
    if trimmed.contains('\0') {
        return Err(AppError::PathTraversal("文件路径包含非法空字符".into()));
    }
    let path = PathBuf::from(trimmed);
    if !path.is_absolute() {
        return Err(AppError::PathTraversal(format!(
            "仅允许访问绝对路径: {raw}"
        )));
    }
    Ok(path)
}

fn parse_yaml_scalar_string(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "null" || trimmed == "~" {
        return None;
    }
    if trimmed.starts_with('"') && trimmed.ends_with('"') && trimmed.len() >= 2 {
        if let Ok(parsed) = serde_json::from_str::<String>(trimmed) {
            return Some(parsed);
        }
    }
    if trimmed.starts_with('\'') && trimmed.ends_with('\'') && trimmed.len() >= 2 {
        return Some(trimmed[1..trimmed.len() - 1].replace("''", "'"));
    }
    Some(trimmed.to_string())
}

fn parse_yaml_bool_scalar(raw: &str) -> Option<bool> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "true" | "yes" | "1" => Some(true),
        "false" | "no" | "0" => Some(false),
        _ => None,
    }
}

fn normalize_newlines(raw: &str) -> String {
    raw.replace("\r\n", "\n").replace('\r', "\n")
}

fn sanitize_external_note_filename(title: &str) -> String {
    let base = sanitize_filename(if title.trim().is_empty() {
        "untitled"
    } else {
        title.trim()
    });
    let no_comma = base.replace(',', "_");
    let trimmed = no_comma.trim().trim_matches('.').trim();
    if trimmed.is_empty() {
        "untitled".to_string()
    } else {
        trimmed.to_string()
    }
}

fn is_allowed_note_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|ext| ext.eq_ignore_ascii_case("md") || ext.eq_ignore_ascii_case("markdown"))
        .unwrap_or(false)
}

fn has_sync_meta_segment_under(candidate: &Path, root: &Path) -> bool {
    let norm_candidate = normalize_for_compare(candidate);
    let norm_root = normalize_for_compare(root);
    let Ok(rel) = norm_candidate.strip_prefix(&norm_root) else {
        return false;
    };
    rel.components().any(|comp| {
        comp.as_os_str()
            .to_str()
            .map(|s| s.eq_ignore_ascii_case(SYNC_META_DIR))
            .unwrap_or(false)
    })
}

fn synced_body_matches_content(synced_body: &str, expected_content: &str) -> bool {
    let norm_synced = normalize_newlines(synced_body);
    let norm_expected = normalize_newlines(expected_content);
    if norm_synced == norm_expected {
        return true;
    }
    // `encode_note_markdown` appends one trailing '\n' for non-empty notes lacking one.
    !norm_expected.is_empty()
        && !norm_expected.ends_with('\n')
        && norm_synced.strip_suffix('\n') == Some(norm_expected.as_str())
}

#[cfg(any(target_os = "windows", test))]
fn format_explorer_select_arg(clean_str: &str) -> AppResult<String> {
    if clean_str.contains('"') || clean_str.contains('\r') || clean_str.contains('\n') {
        return Err(AppError::Validation("文件路径包含非法控制字符".into()));
    }
    Ok(format!("/select,\"{clean_str}\""))
}

fn extract_uoffice_frontmatter(raw: &str) -> Option<FrontmatterInfo> {
    let no_bom = raw.strip_prefix('\u{feff}').unwrap_or(raw);
    let normalized = normalize_newlines(no_bom);
    let first_nl = normalized.find('\n')?;
    if normalized[..first_nl].trim_end() != "---" {
        return None;
    }
    let rest = &normalized[first_nl + 1..];

    let mut offset = 0usize;
    let mut closing: Option<(usize, usize)> = None;
    for chunk in rest.split_inclusive('\n') {
        let line = chunk.strip_suffix('\n').unwrap_or(chunk);
        if line.trim_end() == "---" {
            closing = Some((offset, offset + chunk.len()));
            break;
        }
        offset += chunk.len();
    }
    let (fm_end, body_start) = closing?;
    let fm_raw = &rest[..fm_end];
    let body_raw = &rest[body_start..];

    let mut id: Option<String> = None;
    let mut is_private = false;
    let mut has_encrypted_payload = false;

    for line in fm_raw.lines() {
        if line.starts_with(' ') || line.starts_with('\t') {
            continue;
        }
        let Some(colon_idx) = line.find(':') else {
            continue;
        };
        let key = line[..colon_idx].trim();
        let val = line[colon_idx + 1..].trim();
        match key {
            "id" => {
                id = parse_yaml_scalar_string(val).filter(|s| !s.is_empty());
            }
            "isPrivate" => {
                if let Some(b) = parse_yaml_bool_scalar(val) {
                    is_private = b;
                }
            }
            "encryptedPayload" => {
                let lower_val = val.to_ascii_lowercase();
                if val.is_empty()
                    || !matches!(lower_val.as_str(), "null" | "~" | "\"\"" | "''")
                {
                    has_encrypted_payload = true;
                }
            }
            _ => {}
        }
    }

    let note_id = id?;
    let body = body_raw.strip_prefix('\n').unwrap_or(body_raw).to_string();

    Some(FrontmatterInfo {
        id: note_id,
        is_encrypted_private: is_private && has_encrypted_payload,
        body,
    })
}

fn resolve_safe_rel_path(root: &Path, rel_path: &str) -> Option<PathBuf> {
    let normalized = rel_path.trim().replace('\\', "/");
    let rel = Path::new(&normalized);
    if rel.is_absolute() {
        return None;
    }
    let mut out = root.to_path_buf();
    for comp in rel.components() {
        match comp {
            Component::Normal(seg) => out.push(seg),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return None,
        }
    }
    Some(out)
}

fn verify_synced_candidate_for_note(sync_root: &Path, candidate: &Path, target_note_id: &str) -> Option<PathBuf> {
    if !candidate.is_file() {
        return None;
    }
    let meta = fs::symlink_metadata(candidate).ok()?;
    if meta.file_type().is_symlink() {
        return None;
    }
    if !is_subpath(candidate, sync_root) {
        return None;
    }
    let text = fs::read_to_string(candidate).ok()?;
    let fm = extract_uoffice_frontmatter(&text)?;
    if fm.id != target_note_id || fm.is_encrypted_private {
        return None;
    }
    Some(canonical_display_path(candidate))
}

fn walk_find_synced_note(sync_root: &Path, current: &Path, target_note_id: &str) -> Option<PathBuf> {
    let entries = fs::read_dir(current).ok()?;
    let mut files = Vec::new();
    let mut dirs = Vec::new();

    for entry in entries.flatten() {
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if name_str == SYNC_META_DIR || name_str.starts_with('.') {
            continue;
        }
        let Ok(ft) = entry.file_type() else {
            continue;
        };
        if ft.is_symlink() {
            continue;
        }
        let path = entry.path();
        if ft.is_dir() {
            dirs.push(path);
        } else if ft.is_file() {
            let is_md = path
                .extension()
                .and_then(|e| e.to_str())
                .map(|e| e.eq_ignore_ascii_case("md"))
                .unwrap_or(false);
            if is_md {
                files.push(path);
            }
        }
    }

    files.sort();
    for file_path in files {
        if let Some(matched) = verify_synced_candidate_for_note(sync_root, &file_path, target_note_id) {
            return Some(matched);
        }
    }

    dirs.sort();
    for dir_path in dirs {
        if let Some(matched) = walk_find_synced_note(sync_root, &dir_path, target_note_id) {
            return Some(matched);
        }
    }
    None
}

fn locate_synced_note_file(sync_root: &Path, note_id: &str) -> Option<PathBuf> {
    if !sync_root.is_dir() {
        return None;
    }

    // Fast path: check .uoffice-sync/manifest.json for recorded relPath.
    let manifest_path = sync_root.join(SYNC_META_DIR).join("manifest.json");
    if manifest_path.is_file() {
        if let Ok(raw) = fs::read_to_string(&manifest_path) {
            if let Ok(parsed) = serde_json::from_str::<JsonValue>(&raw) {
                if let Some(entry) = parsed
                    .get("notes")
                    .and_then(|n| n.as_object())
                    .and_then(|m| m.get(note_id))
                {
                    let is_deleted = entry
                        .get("deletedAt")
                        .map(|v| !v.is_null())
                        .unwrap_or(false);
                    if !is_deleted {
                        if let Some(rel) = entry.get("relPath").and_then(|v| v.as_str()) {
                            if let Some(candidate) = resolve_safe_rel_path(sync_root, rel) {
                                if let Some(matched) =
                                    verify_synced_candidate_for_note(sync_root, &candidate, note_id)
                                {
                                    return Some(matched);
                                }
                            }
                        }
                    }
                }
            }
        }
    }

    // Fallback: scan readable markdown files for matching frontmatter id.
    walk_find_synced_note(sync_root, sync_root, note_id)
}

pub fn prepare_external_note_file(
    data_dir: &Path,
    sync_cfg: &SyncConfigView,
    note_id: &str,
    title: &str,
    content: &str,
    is_private: bool,
) -> AppResult<ExternalNoteFileInfo> {
    if is_private {
        return Err(AppError::PermissionDenied(
            "私密笔记已加密保护，不支持在外部应用打开".into(),
        ));
    }

    let trimmed_id = note_id.trim();
    let safe_note_id = validate_note_id(trimmed_id)?;

    if let Some(sync_root) = active_readable_sync_root(sync_cfg) {
        if let Some(synced_path) = locate_synced_note_file(&sync_root, trimmed_id) {
            let meta = fs::metadata(&synced_path)?;
            if meta.len() <= MAX_EXTERNAL_NOTE_BYTES {
                let bytes = fs::read(&synced_path)?;
                if let Ok(raw_text) = String::from_utf8(bytes.clone()) {
                    if let Some(fm) = extract_uoffice_frontmatter(&raw_text) {
                        if !fm.is_encrypted_private
                            && synced_body_matches_content(&fm.body, content)
                        {
                            let sha256 = sha256_hex(&bytes);
                            let mtime_ms = file_mtime_ms(&synced_path);
                            return Ok(ExternalNoteFileInfo {
                                path: synced_path.to_string_lossy().into_owned(),
                                is_synced_file: true,
                                mtime_ms,
                                sha256,
                            });
                        }
                    }
                }
            }
        }
    }

    let note_dir = external_edit_root(data_dir).join(safe_note_id);
    fs::create_dir_all(&note_dir)?;
    let safe_title = sanitize_external_note_filename(title);
    let target_path = note_dir.join(format!("{safe_title}.md"));
    let bytes = content.as_bytes();
    atomic_write(&target_path, bytes)?;

    let display_path = canonical_display_path(&target_path);
    let sha256 = sha256_hex(bytes);
    let mtime_ms = file_mtime_ms(&display_path);

    Ok(ExternalNoteFileInfo {
        path: display_path.to_string_lossy().into_owned(),
        is_synced_file: false,
        mtime_ms,
        sha256,
    })
}

pub fn check_external_note_file(
    data_dir: &Path,
    sync_cfg: &SyncConfigView,
    raw_path: &str,
    expected_sha256: &str,
) -> AppResult<ExternalNoteCheckResult> {
    let candidate = parse_raw_input_path(raw_path)?;
    let ext_root = external_edit_root(data_dir);
    let sync_root = active_readable_sync_root(sync_cfg);

    let in_ext_dir = is_path_within_dir(&candidate, &ext_root, false);
    let in_sync_dir = sync_root
        .as_deref()
        .map(|root| is_path_within_dir(&candidate, root, false))
        .unwrap_or(false);

    if !in_ext_dir && !in_sync_dir {
        return Err(AppError::PathTraversal(
            "目标文件路径越界，仅允许检测外部编辑缓存或本地同步目录中的文件".into(),
        ));
    }

    if (in_sync_dir
        && sync_root
            .as_deref()
            .map(|root| has_sync_meta_segment_under(&candidate, root))
            .unwrap_or(false))
        || (in_ext_dir && has_sync_meta_segment_under(&candidate, &ext_root))
    {
        return Err(AppError::PathTraversal(
            "禁止读取同步元数据目录 .uoffice-sync 内的文件".into(),
        ));
    }

    if !is_allowed_note_extension(&candidate) {
        return Err(AppError::PermissionDenied(
            "仅允许读取 .md 或 .markdown 笔记文件".into(),
        ));
    }

    if !candidate.exists() {
        return Ok(ExternalNoteCheckResult {
            exists: false,
            changed: false,
            content: None,
            mtime_ms: None,
            sha256: None,
        });
    }

    let meta = fs::metadata(&candidate)?;
    if !meta.is_file() {
        return Ok(ExternalNoteCheckResult {
            exists: false,
            changed: false,
            content: None,
            mtime_ms: None,
            sha256: None,
        });
    }

    if meta.len() > MAX_EXTERNAL_NOTE_BYTES {
        return Err(AppError::Validation(
            "外部笔记文件体积超过 20 MB 上限".into(),
        ));
    }

    let bytes = fs::read(&candidate)?;
    let sha256 = sha256_hex(&bytes);
    if sha256.eq_ignore_ascii_case(expected_sha256.trim()) {
        return Ok(ExternalNoteCheckResult {
            exists: true,
            changed: false,
            content: None,
            mtime_ms: None,
            sha256: None,
        });
    }

    let mtime_ms = file_mtime_ms(&candidate);
    let raw_text = String::from_utf8(bytes)
        .map_err(|e| AppError::Validation(format!("外部文件不是有效的 UTF-8 文本: {e}")))?;

    let content = if in_sync_dir {
        match extract_uoffice_frontmatter(&raw_text) {
            Some(fm) if fm.is_encrypted_private => {
                return Err(AppError::PermissionDenied(
                    "私密笔记已加密保护，禁止读取外部文件明文".into(),
                ));
            }
            Some(fm) => normalize_newlines(&fm.body),
            None => normalize_newlines(&raw_text),
        }
    } else {
        normalize_newlines(&raw_text)
    };

    Ok(ExternalNoteCheckResult {
        exists: true,
        changed: true,
        content: Some(content),
        mtime_ms: Some(mtime_ms),
        sha256: Some(sha256),
    })
}

fn validate_desktop_fence(
    data_dir: &Path,
    sync_cfg: &SyncConfigView,
    raw_path: &str,
    allow_equal: bool,
) -> AppResult<PathBuf> {
    let candidate = parse_raw_input_path(raw_path)?;
    let sync_root = active_local_sync_root(sync_cfg);

    let allowed = is_path_within_dir(&candidate, data_dir, allow_equal)
        || sync_root
            .as_deref()
            .map(|root| is_path_within_dir(&candidate, root, allow_equal))
            .unwrap_or(false);

    if !allowed {
        return Err(AppError::PathTraversal(
            "目标路径越界，仅允许访问应用数据目录或本地同步目录内的文件".into(),
        ));
    }

    if !candidate.exists() {
        return Err(AppError::NotFound(format!("未找到目标文件: {raw_path}")));
    }

    Ok(strip_windows_verbatim(fs::canonicalize(&candidate)?))
}

fn is_allowed_open_extension(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|ext| {
            let lower = ext.to_ascii_lowercase();
            ALLOWED_OPEN_EXTENSIONS.contains(&lower.as_str())
        })
        .unwrap_or(false)
}

pub fn reveal_file_in_explorer(
    data_dir: &Path,
    sync_cfg: &SyncConfigView,
    raw_path: &str,
) -> AppResult<()> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (data_dir, sync_cfg, raw_path);
        Err(AppError::Validation("当前平台不支持在资源管理器中显示".into()))
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        if raw_path.contains('"') || raw_path.contains('\r') || raw_path.contains('\n') {
            return Err(AppError::Validation("文件路径包含非法控制字符".into()));
        }
        let clean_path = validate_desktop_fence(data_dir, sync_cfg, raw_path, true)?;
        let clean_str = clean_path.to_string_lossy();
        if clean_str.contains('"') || clean_str.contains('\r') || clean_str.contains('\n') {
            return Err(AppError::Validation("文件路径包含非法控制字符".into()));
        }

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            let select_arg = format_explorer_select_arg(&clean_str)?;
            std::process::Command::new("explorer")
                .raw_arg(select_arg)
                .spawn()?;
            Ok(())
        }

        #[cfg(target_os = "macos")]
        {
            let _ = clean_str;
            std::process::Command::new("open")
                .arg("-R")
                .arg(&clean_path)
                .spawn()?;
            Ok(())
        }

        #[cfg(all(unix, not(target_os = "macos")))]
        {
            let _ = clean_str;
            let parent = clean_path.parent().unwrap_or(&clean_path);
            std::process::Command::new("xdg-open").arg(parent).spawn()?;
            Ok(())
        }
    }
}

pub fn open_file_default(
    data_dir: &Path,
    sync_cfg: &SyncConfigView,
    raw_path: &str,
) -> AppResult<()> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (data_dir, sync_cfg, raw_path);
        Err(AppError::Validation(
            "当前平台不支持使用外部默认应用打开文件".into(),
        ))
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let clean_path = validate_desktop_fence(data_dir, sync_cfg, raw_path, false)?;
        if !clean_path.is_file() {
            return Err(AppError::Validation("仅支持使用默认应用打开文件".into()));
        }
        if !is_allowed_open_extension(&clean_path) {
            return Err(AppError::PermissionDenied(
                "出于安全考虑，禁止通过外部默认应用打开该类型文件".into(),
            ));
        }

        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            let clean_str = clean_path.to_string_lossy();
            if clean_str.contains('\r') || clean_str.contains('\n') || clean_str.contains('"') {
                return Err(AppError::Validation("文件路径包含非法控制字符".into()));
            }
            if clean_str.contains('%') {
                std::process::Command::new("explorer")
                    .arg(&clean_path)
                    .spawn()?;
            } else {
                std::process::Command::new("cmd")
                    .creation_flags(CREATE_NO_WINDOW)
                    .raw_arg(format!("/D /V:OFF /C start \"\" \"{clean_str}\""))
                    .spawn()?;
            }
            Ok(())
        }

        #[cfg(target_os = "macos")]
        {
            std::process::Command::new("open").arg(&clean_path).spawn()?;
            Ok(())
        }

        #[cfg(all(unix, not(target_os = "macos")))]
        {
            std::process::Command::new("xdg-open")
                .arg(&clean_path)
                .spawn()?;
            Ok(())
        }
    }
}

pub(crate) fn validate_external_http_url(raw_url: &str) -> AppResult<String> {
    let trimmed = raw_url.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation("链接地址不能为空".into()));
    }
    if trimmed.len() > 2048 {
        return Err(AppError::Validation("链接地址过长".into()));
    }
    if trimmed.chars().any(|c| c.is_control()) {
        return Err(AppError::Validation("链接地址包含非法控制字符".into()));
    }
    let parsed = url::Url::parse(trimmed)
        .map_err(|e| AppError::Validation(format!("链接地址格式无效: {e}")))?;
    match parsed.scheme() {
        "http" | "https" => {}
        other => {
            return Err(AppError::PermissionDenied(format!(
                "仅允许使用浏览器打开 http:// 或 https:// 链接，已拦截协议: {other}"
            )));
        }
    }
    if parsed.host_str().map(str::trim).unwrap_or("").is_empty() {
        return Err(AppError::Validation("链接地址缺少有效主机名".into()));
    }
    Ok(parsed.as_str().to_string())
}

pub fn open_external_url(raw_url: &str) -> AppResult<()> {
    let safe_url = validate_external_http_url(raw_url)?;

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = safe_url;
        Err(AppError::Validation(
            "当前平台暂不支持通过 Rust 命令打开外部浏览器".into(),
        ))
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        #[cfg(target_os = "windows")]
        {
            use std::os::windows::process::CommandExt;
            // Use rundll32 url.dll,FileProtocolHandler directly (no cmd.exe shell parsing, safe with '&' / '%' query params).
            std::process::Command::new("rundll32.exe")
                .creation_flags(CREATE_NO_WINDOW)
                .arg("url.dll,FileProtocolHandler")
                .arg(&safe_url)
                .spawn()?;
            Ok(())
        }

        #[cfg(target_os = "macos")]
        {
            std::process::Command::new("open").arg(&safe_url).spawn()?;
            Ok(())
        }

        #[cfg(all(unix, not(target_os = "macos")))]
        {
            std::process::Command::new("xdg-open")
                .arg(&safe_url)
                .spawn()?;
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::sync::{LocalFolderSyncConfig, S3SyncConfig, WebDavSyncConfig};
    use uuid::Uuid;

    struct TempDirGuard(PathBuf);

    impl TempDirGuard {
        fn new(label: &str) -> Self {
            let p = std::env::temp_dir()
                .join("uoffice-ext-files-tests")
                .join(format!("{label}-{}", Uuid::new_v4()));
            fs::create_dir_all(&p).unwrap();
            Self(p)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    fn disabled_sync_cfg() -> SyncConfigView {
        SyncConfigView {
            enabled: false,
            provider: SyncProviderKind::None,
            auto_sync: false,
            sync_on_change: false,
            interval_mins: 15,
            e2ee_enabled: false,
            has_webdav_password: false,
            has_s3_secret: false,
            has_e2ee_passphrase: false,
            device_id: "dev-1".into(),
            device_name: "test".into(),
            webdav: WebDavSyncConfig::default(),
            s3: S3SyncConfig::default(),
            local_folder: LocalFolderSyncConfig::default(),
            scope: crate::sync::SyncScopeConfig::default(),
        }
    }

    fn local_sync_cfg(dir: &Path, export_md: bool, e2ee: bool) -> SyncConfigView {
        SyncConfigView {
            enabled: true,
            provider: SyncProviderKind::LocalFolder,
            auto_sync: false,
            sync_on_change: false,
            interval_mins: 15,
            e2ee_enabled: e2ee,
            has_webdav_password: false,
            has_s3_secret: false,
            has_e2ee_passphrase: false,
            device_id: "dev-1".into(),
            device_name: "test".into(),
            webdav: WebDavSyncConfig::default(),
            s3: S3SyncConfig::default(),
            local_folder: LocalFolderSyncConfig {
                path: dir.to_string_lossy().into_owned(),
                export_readable_markdown: export_md,
            },
            scope: crate::sync::SyncScopeConfig::default(),
        }
    }

    #[test]
    fn private_note_is_blocked_and_bad_note_id_rejected() {
        let tmp = TempDirGuard::new("private-block");
        let sync_cfg = disabled_sync_cfg();

        let err = prepare_external_note_file(
            tmp.path(),
            &sync_cfg,
            "note-1",
            "秘密",
            "secret body",
            true,
        )
        .unwrap_err();
        assert!(matches!(err, AppError::PermissionDenied(_)));

        for bad_id in ["../evil", "a/b", "a\\b", "..", ".hidden", "id with space"] {
            let e = prepare_external_note_file(tmp.path(), &sync_cfg, bad_id, "t", "c", false)
                .unwrap_err();
            assert!(
                matches!(e, AppError::PathTraversal(_)),
                "expected PathTraversal for {bad_id}, got {e:?}"
            );
        }
    }

    #[test]
    fn fallback_writes_external_file_and_detects_edits_and_deletion() {
        let tmp = TempDirGuard::new("fallback");
        let sync_cfg = disabled_sync_cfg();

        let info = prepare_external_note_file(
            tmp.path(),
            &sync_cfg,
            "note-abc-1",
            "Q4: 计划/复盘",
            "# Hello\n\nInitial",
            false,
        )
        .unwrap();
        assert!(!info.is_synced_file);
        assert!(Path::new(&info.path).is_file());
        assert_eq!(info.sha256, sha256_hex(b"# Hello\n\nInitial"));

        // Unchanged check
        let unchanged = check_external_note_file(tmp.path(), &sync_cfg, &info.path, &info.sha256)
            .unwrap();
        assert!(unchanged.exists);
        assert!(!unchanged.changed);
        assert!(unchanged.content.is_none());

        // Modify externally with frontmatter-like header in external-edit -> returned raw!
        let updated_raw = "---\ntitle: demo\n---\n\n# Updated";
        fs::write(&info.path, updated_raw).unwrap();
        let changed = check_external_note_file(tmp.path(), &sync_cfg, &info.path, &info.sha256)
            .unwrap();
        assert!(changed.exists);
        assert!(changed.changed);
        assert_eq!(changed.content.as_deref(), Some(updated_raw));
        assert_eq!(changed.sha256.as_deref(), Some(sha256_hex(updated_raw.as_bytes()).as_str()));

        // Delete file -> exists: false, changed: false
        fs::remove_file(&info.path).unwrap();
        let missing = check_external_note_file(tmp.path(), &sync_cfg, &info.path, &info.sha256)
            .unwrap();
        assert!(!missing.exists);
        assert!(!missing.changed);
    }

    #[test]
    fn synced_note_is_preferred_and_frontmatter_is_stripped_on_change() {
        let tmp = TempDirGuard::new("synced");
        let data_dir = tmp.path().join("data");
        let sync_dir = tmp.path().join("sync");
        fs::create_dir_all(sync_dir.join("工作")).unwrap();
        fs::create_dir_all(&data_dir).unwrap();

        let md_path = sync_dir.join("工作").join("周报.md");
        let initial_md = "---\nid: \"note-sync-99\"\ntitle: \"周报\"\nfolderId: \"f1\"\nisPrivate: false\n---\n\n# 原始内容\n";
        fs::write(&md_path, initial_md).unwrap();

        let sync_cfg = local_sync_cfg(&sync_dir, true, false);
        let info = prepare_external_note_file(
            &data_dir,
            &sync_cfg,
            "note-sync-99",
            "周报",
            "# 原始内容",
            false,
        )
        .unwrap();
        assert!(info.is_synced_file);
        assert_eq!(
            normalize_for_compare(Path::new(&info.path)),
            normalize_for_compare(&md_path)
        );
        assert_eq!(info.sha256, sha256_hex(initial_md.as_bytes()));

        // Modify synced file externally (CRLF + trailing newline preserved)
        let edited_md = "---\r\nid: \"note-sync-99\"\r\ntitle: \"周报\"\r\nisPrivate: false\r\n---\r\n\r\n# 修改后内容\r\n\r\n新增一行\r\n";
        fs::write(&md_path, edited_md).unwrap();
        let checked = check_external_note_file(&data_dir, &sync_cfg, &info.path, &info.sha256)
            .unwrap();
        assert!(checked.exists);
        assert!(checked.changed);
        assert_eq!(checked.content.as_deref(), Some("# 修改后内容\n\n新增一行\n"));
        assert_eq!(checked.sha256.as_deref(), Some(sha256_hex(edited_md.as_bytes()).as_str()));

        // Stale synced file (in-app content differs from disk) falls back to external-edit
        let stale_fb = prepare_external_note_file(
            &data_dir,
            &sync_cfg,
            "note-sync-99",
            "周报",
            "# 笔记本内新改动",
            false,
        )
        .unwrap();
        assert!(!stale_fb.is_synced_file);
        assert_eq!(fs::read_to_string(&stale_fb.path).unwrap(), "# 笔记本内新改动");
        assert_eq!(fs::read_to_string(&md_path).unwrap(), edited_md);

        // If E2EE enabled, fallback to external-edit and check rejects sync dir
        let e2ee_cfg = local_sync_cfg(&sync_dir, true, true);
        let fb = prepare_external_note_file(&data_dir, &e2ee_cfg, "note-sync-99", "周报", "plain", false)
            .unwrap();
        assert!(!fb.is_synced_file);
        assert!(matches!(
            check_external_note_file(&data_dir, &e2ee_cfg, &md_path.to_string_lossy(), "abc"),
            Err(AppError::PathTraversal(_))
        ));

        // If export_readable_markdown disabled, check rejects sync dir
        let unreadable_cfg = local_sync_cfg(&sync_dir, false, false);
        assert!(matches!(
            check_external_note_file(&data_dir, &unreadable_cfg, &md_path.to_string_lossy(), "abc"),
            Err(AppError::PathTraversal(_))
        ));
    }

    #[test]
    fn check_external_note_blocks_meta_dir_bad_ext_oversize_and_normalizes_newlines() {
        let tmp = TempDirGuard::new("strict-check");
        let data_dir = tmp.path().join("data");
        let sync_dir = tmp.path().join("sync");
        let meta_dir = sync_dir.join(SYNC_META_DIR);
        fs::create_dir_all(&meta_dir).unwrap();
        fs::create_dir_all(&data_dir).unwrap();
        let sync_cfg = local_sync_cfg(&sync_dir, true, false);

        // Reject .uoffice-sync even for .md files
        let meta_md = meta_dir.join("internal.md");
        fs::write(&meta_md, "secret").unwrap();
        assert!(matches!(
            check_external_note_file(&data_dir, &sync_cfg, &meta_md.to_string_lossy(), "abc"),
            Err(AppError::PathTraversal(_))
        ));

        // Reject non-.md/.markdown extensions
        let txt_path = sync_dir.join("note.txt");
        fs::write(&txt_path, "plain").unwrap();
        assert!(matches!(
            check_external_note_file(&data_dir, &sync_cfg, &txt_path.to_string_lossy(), "abc"),
            Err(AppError::PermissionDenied(_))
        ));

        // Allow .markdown and normalize CRLF + bare CR
        let markdown_path = sync_dir.join("crlf.markdown");
        fs::write(&markdown_path, "line1\r\nline2\rline3").unwrap();
        let checked_md = check_external_note_file(
            &data_dir,
            &sync_cfg,
            &markdown_path.to_string_lossy(),
            "old",
        )
        .unwrap();
        assert_eq!(checked_md.content.as_deref(), Some("line1\nline2\nline3"));

        // Normalize CRLF + bare CR in external-edit as well
        let info = prepare_external_note_file(
            &data_dir,
            &sync_cfg,
            "note-crlf-1",
            "title, with comma",
            "initial",
            false,
        )
        .unwrap();
        assert!(!info.path.contains("title,"));
        assert!(info.path.contains("title_ with comma"));
        fs::write(&info.path, "a\r\nb\rc\r\n").unwrap();
        let checked_ext = check_external_note_file(&data_dir, &sync_cfg, &info.path, &info.sha256)
            .unwrap();
        assert_eq!(checked_ext.content.as_deref(), Some("a\nb\nc\n"));

        // Reject oversized (>20 MB) file before reading
        let big_md = sync_dir.join("big.md");
        let f = fs::File::create(&big_md).unwrap();
        f.set_len(MAX_EXTERNAL_NOTE_BYTES + 1).unwrap();
        drop(f);
        assert!(matches!(
            check_external_note_file(&data_dir, &sync_cfg, &big_md.to_string_lossy(), "abc"),
            Err(AppError::Validation(_))
        ));

        // Reveal rejects quotes and CR/LF; select arg quotes spaces properly
        for bad in [
            r#"C:\dir\a"b.md"#,
            "C:\\dir\\a\rb.md",
            "C:\\dir\\a\nb.md",
        ] {
            assert!(matches!(
                reveal_file_in_explorer(&data_dir, &sync_cfg, bad),
                Err(AppError::Validation(_))
            ));
            assert!(matches!(
                format_explorer_select_arg(bad),
                Err(AppError::Validation(_))
            ));
        }
        assert_eq!(
            format_explorer_select_arg(r"C:\my docs\中文 笔记.md").unwrap(),
            r#"/select,"C:\my docs\中文 笔记.md""#
        );
    }

    #[test]
    fn check_and_open_enforce_path_fence_and_extension_whitelist() {
        let tmp = TempDirGuard::new("fence");
        let data_dir = tmp.path().join("data");
        let outside_dir = tmp.path().join("outside");
        fs::create_dir_all(&data_dir).unwrap();
        fs::create_dir_all(&outside_dir).unwrap();

        let outside_md = outside_dir.join("leak.md");
        fs::write(&outside_md, "outside").unwrap();
        let sync_cfg = disabled_sync_cfg();

        let err_check = check_external_note_file(
            &data_dir,
            &sync_cfg,
            &outside_md.to_string_lossy(),
            "abc",
        )
        .unwrap_err();
        assert!(matches!(err_check, AppError::PathTraversal(_)));

        let err_reveal =
            reveal_file_in_explorer(&data_dir, &sync_cfg, &outside_md.to_string_lossy())
                .unwrap_err();
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        assert!(matches!(err_reveal, AppError::PathTraversal(_)));

        let bad_exe = data_dir.join("evil.exe");
        fs::write(&bad_exe, b"MZ").unwrap();
        let err_open_exe =
            open_file_default(&data_dir, &sync_cfg, &bad_exe.to_string_lossy()).unwrap_err();
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        assert!(matches!(err_open_exe, AppError::PermissionDenied(_)));

        let bad_ps1 = data_dir.join("script.ps1");
        fs::write(&bad_ps1, "Write-Host hi").unwrap();
        let err_open_ps1 =
            open_file_default(&data_dir, &sync_cfg, &bad_ps1.to_string_lossy()).unwrap_err();
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        assert!(matches!(err_open_ps1, AppError::PermissionDenied(_)));

        let bad_js = data_dir.join("run.js");
        fs::write(&bad_js, "console.log(1)").unwrap();
        let err_open_js =
            open_file_default(&data_dir, &sync_cfg, &bad_js.to_string_lossy()).unwrap_err();
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        assert!(matches!(err_open_js, AppError::PermissionDenied(_)));

        // Whitelist unit check
        assert!(is_allowed_open_extension(Path::new("a.MD")));
        assert!(is_allowed_open_extension(Path::new("report.docx")));
        assert!(is_allowed_open_extension(Path::new("sheet.xlsx")));
        assert!(is_allowed_open_extension(Path::new("data.json")));
        for ext in [
            "exe", "bat", "cmd", "ps1", "vbs", "js", "msi", "sh", "html", "htm", "svg",
        ] {
            assert!(
                !is_allowed_open_extension(Path::new(&format!("x.{ext}"))),
                "extension {ext} must be rejected"
            );
        }
    }

    #[test]
    fn strip_frontmatter_requires_uoffice_id_and_blocks_encrypted_private() {
        let with_id = "---\nid: \"n1\"\ntitle: \"T\"\n---\n\nBody text\n";
        let fm = extract_uoffice_frontmatter(with_id).unwrap();
        assert_eq!(fm.id, "n1");
        assert!(!fm.is_encrypted_private);
        assert_eq!(fm.body, "Body text\n");

        let trailing_spaces_fence = "---\nid: \"n2\"\ntitle: \"T\"\n---   \n\nLine 1\n\n";
        let fm2 = extract_uoffice_frontmatter(trailing_spaces_fence).unwrap();
        assert_eq!(fm2.id, "n2");
        assert_eq!(fm2.body, "Line 1\n\n");

        let bare_cr = "---\rid: \"n3\"\r--- \r\rBody\rLine2";
        let fm3 = extract_uoffice_frontmatter(bare_cr).unwrap();
        assert_eq!(fm3.id, "n3");
        assert_eq!(fm3.body, "Body\nLine2");

        let no_id = "---\ntitle: \"Jekyll\"\n---\n\nBody";
        assert!(extract_uoffice_frontmatter(no_id).is_none());

        let enc = "---\nid: \"p1\"\nisPrivate: true\nencryptedPayload: \"{\\\"v\\\":1}\"\n---\n\nnotice";
        let fm_enc = extract_uoffice_frontmatter(enc).unwrap();
        assert!(fm_enc.is_encrypted_private);

        let enc_folded = "---\nid: \"p2\"\nisPrivate: true\nencryptedPayload:\n  id: \"fake\"\n  \"{\\\"v\\\":1}\"\n---\n\nnotice";
        let fm_folded = extract_uoffice_frontmatter(enc_folded).unwrap();
        assert_eq!(fm_folded.id, "p2");
        assert!(fm_folded.is_encrypted_private);

        let enc_null = "---\nid: \"p3\"\nisPrivate: true\nencryptedPayload: null\n---\n\nplain";
        let fm_null = extract_uoffice_frontmatter(enc_null).unwrap();
        assert!(!fm_null.is_encrypted_private);
    }

    #[test]
    fn validate_external_http_url_allows_only_http_and_https() {
        let ok = validate_external_http_url(
            "https://github.com/linyanyuan/universal-office-registry/pull/12?tab=files&w=1",
        )
        .unwrap();
        assert!(ok.starts_with("https://github.com/"));

        assert!(validate_external_http_url("http://localhost:1420/docs").is_ok());
        assert!(validate_external_http_url("javascript:alert(1)").is_err());
        assert!(validate_external_http_url("file:///C:/Windows/System32/calc.exe").is_err());
        assert!(validate_external_http_url("ms-msdt:/id").is_err());
        assert!(validate_external_http_url("https://example.com/a\nb").is_err());
        assert!(validate_external_http_url("   ").is_err());
    }
}
