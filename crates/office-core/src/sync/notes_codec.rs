use std::collections::{HashMap, HashSet};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{json, Map as JsonMap, Value as JsonValue};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use crate::error::{AppError, AppResult};
use crate::storage::{SearchDocInput, Storage};

pub const NOTES_PLUGIN_ID: &str = "com.uoffice.notes";
pub const NOTES_KV_KEY: &str = "notes.state.v2";

const PRIVATE_LOCK_NOTICE: &str =
    "> 🔒 此笔记为隐私加密笔记，正文已加密保存在上方 frontmatter 的 encryptedPayload 字段中，请勿手动修改。";

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct EncryptedPayload {
    pub v: u32,
    pub alg: String,
    pub iv: String,
    pub ciphertext: String,
    #[serde(flatten)]
    pub extra: JsonMap<String, JsonValue>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SyncFolderRecord {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub parent_id: Option<String>,
    #[serde(default = "default_true")]
    pub expanded: bool,
    #[serde(default)]
    pub created_at: i64,
    #[serde(flatten)]
    pub extra: JsonMap<String, JsonValue>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct SyncNoteRecord {
    pub id: String,
    pub folder_id: String,
    pub title: String,
    #[serde(default)]
    pub content: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub starred: bool,
    #[serde(default)]
    pub pinned: bool,
    #[serde(default)]
    pub trashed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub is_private: Option<bool>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub encrypted_content: Option<EncryptedPayload>,
    #[serde(default)]
    pub created_at: i64,
    #[serde(default)]
    pub updated_at: i64,
    #[serde(flatten)]
    pub extra: JsonMap<String, JsonValue>,
}

impl SyncNoteRecord {
    pub fn is_private_note(&self) -> bool {
        self.is_private.unwrap_or(false)
    }

    pub fn enforce_private_invariant(&mut self) {
        if self.is_private_note() && self.encrypted_content.is_some() {
            self.content.clear();
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct NotesPersistedState {
    #[serde(default)]
    pub folders: Vec<SyncFolderRecord>,
    #[serde(default)]
    pub notes: Vec<SyncNoteRecord>,
    #[serde(default)]
    pub active_note_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub editor_mode: Option<JsonValue>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sidebar_collapsed: Option<JsonValue>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sidebar_view_mode: Option<JsonValue>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub show_outline: Option<JsonValue>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sort_by: Option<JsonValue>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub page_width: Option<JsonValue>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub vault_lock: Option<JsonValue>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub snapshots_by_note_id: Option<JsonValue>,
    #[serde(flatten)]
    pub extra: JsonMap<String, JsonValue>,
}

pub fn load_notes_state(storage: &Storage) -> AppResult<NotesPersistedState> {
    let Some(val) = storage.kv_get(NOTES_PLUGIN_ID, NOTES_KV_KEY)? else {
        return Ok(NotesPersistedState::default());
    };
    let mut state: NotesPersistedState = serde_json::from_value(val)?;
    for note in &mut state.notes {
        note.enforce_private_invariant();
    }
    Ok(state)
}

pub fn save_notes_state(storage: &Storage, state: &mut NotesPersistedState) -> AppResult<()> {
    for note in &mut state.notes {
        note.enforce_private_invariant();
    }
    let value = serde_json::to_value(state)?;
    storage.kv_set(NOTES_PLUGIN_ID, NOTES_KV_KEY, &value)
}

pub fn sync_note_search_index(storage: &Storage, note: &SyncNoteRecord) -> AppResult<()> {
    if note.trashed || note.is_private_note() || note.encrypted_content.is_some() {
        storage.search_remove_doc(NOTES_PLUGIN_ID, &note.id)?;
    } else {
        storage.search_upsert_doc(&SearchDocInput {
            plugin_id: NOTES_PLUGIN_ID.to_string(),
            doc_id: note.id.clone(),
            title: note.title.clone(),
            content: note.content.clone(),
            tags: note.tags.clone(),
            updated_at: Some(note.updated_at),
        })?;
    }
    Ok(())
}

pub fn remove_note_search_index(storage: &Storage, note_id: &str) -> AppResult<()> {
    storage.search_remove_doc(NOTES_PLUGIN_ID, note_id)
}

pub fn sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

pub fn note_content_sha256(note: &SyncNoteRecord) -> String {
    let is_private = note.is_private_note();
    let effective_content = if is_private && note.encrypted_content.is_some() {
        ""
    } else {
        note.content.as_str()
    };
    let canonical = json!({
        "id": note.id,
        "folderId": note.folder_id,
        "title": note.title,
        "content": effective_content,
        "tags": note.tags,
        "starred": note.starred,
        "pinned": note.pinned,
        "trashed": note.trashed,
        "isPrivate": is_private,
        "encryptedContent": note.encrypted_content.as_ref().map(|e| json!({
            "v": e.v,
            "alg": e.alg,
            "iv": e.iv,
            "ciphertext": e.ciphertext,
        })),
        "createdAt": note.created_at,
        "updatedAt": note.updated_at,
    });
    let serialized = serde_json::to_vec(&canonical).unwrap_or_default();
    sha256_hex(&serialized)
}

pub fn folders_sha256(folders: &[SyncFolderRecord]) -> String {
    let mut sorted: Vec<&SyncFolderRecord> = folders.iter().collect();
    sorted.sort_by(|a, b| a.id.cmp(&b.id));
    let canonical: Vec<JsonValue> = sorted
        .into_iter()
        .map(|f| {
            json!({
                "id": f.id,
                "name": f.name,
                "parentId": f.parent_id,
                "createdAt": f.created_at,
            })
        })
        .collect();
    let serialized = serde_json::to_vec(&canonical).unwrap_or_default();
    sha256_hex(&serialized)
}

pub fn vault_lock_sha256(vault_lock: &Option<JsonValue>) -> Option<String> {
    let val = vault_lock.as_ref()?;
    if val.is_null() {
        return None;
    }
    let serialized = serde_json::to_vec(val).ok()?;
    Some(sha256_hex(&serialized))
}

pub fn sanitize_filename(name: &str) -> String {
    let mut cleaned = String::with_capacity(name.len());
    for ch in name.chars() {
        if matches!(
            ch,
            '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*' | '\r' | '\n' | '\t'
        ) || (ch as u32) < 0x20
        {
            cleaned.push('_');
        } else {
            cleaned.push(ch);
        }
    }

    let trimmed = cleaned.trim().trim_matches('.').trim();
    let mut truncated: String = trimmed.chars().take(80).collect();
    truncated = truncated.trim().trim_matches('.').trim().to_string();

    if truncated.is_empty() {
        return "untitled".to_string();
    }

    let upper = truncated.to_ascii_uppercase();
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
        format!("_{truncated}")
    } else {
        truncated
    }
}

pub fn build_folder_path_map(folders: &[SyncFolderRecord]) -> HashMap<String, String> {
    let by_id: HashMap<&str, &SyncFolderRecord> =
        folders.iter().map(|f| (f.id.as_str(), f)).collect();
    let mut out = HashMap::with_capacity(folders.len());

    for folder in folders {
        let mut segments = Vec::new();
        let mut visited = HashSet::new();
        let mut cursor = Some(folder);
        while let Some(cur) = cursor {
            if !visited.insert(cur.id.as_str()) {
                break;
            }
            segments.push(sanitize_filename(&cur.name));
            cursor = cur
                .parent_id
                .as_deref()
                .and_then(|pid| by_id.get(pid).copied());
        }
        segments.reverse();
        out.insert(folder.id.clone(), segments.join("/"));
    }

    out
}

pub fn ensure_folder_for_rel_dir(
    folders: &mut Vec<SyncFolderRecord>,
    rel_dir: &str,
    default_folder_id: &str,
) -> String {
    let clean = rel_dir.trim().trim_matches('/');
    if clean.is_empty() || clean == "." || clean == "_trash" {
        return default_folder_id.to_string();
    }

    let mut parent_id: Option<String> = None;
    for raw_seg in clean.split('/') {
        let seg = raw_seg.trim();
        if seg.is_empty() || seg == "." || seg == ".." {
            continue;
        }
        if let Some(existing) = folders
            .iter()
            .find(|f| f.parent_id == parent_id && sanitize_filename(&f.name) == sanitize_filename(seg))
        {
            parent_id = Some(existing.id.clone());
        } else {
            let new_id = format!("folder-{}", Uuid::new_v4());
            folders.push(SyncFolderRecord {
                id: new_id.clone(),
                name: seg.to_string(),
                parent_id: parent_id.clone(),
                expanded: true,
                created_at: Utc::now().timestamp_millis(),
                extra: JsonMap::new(),
            });
            parent_id = Some(new_id);
        }
    }

    parent_id.unwrap_or_else(|| default_folder_id.to_string())
}

/// Encodes a `SyncNoteRecord` into human-readable Markdown with YAML frontmatter.
/// Enforces the private note invariant: encrypted notes never leak plaintext.
pub fn encode_note_markdown(note: &SyncNoteRecord, folder_path: &str) -> String {
    let is_private = note.is_private_note();
    let has_encrypted = is_private && note.encrypted_content.is_some();

    let mut out = String::new();
    out.push_str("---\n");
    out.push_str(&format!("id: {}\n", yaml_quote(&note.id)));
    out.push_str(&format!("title: {}\n", yaml_quote(&note.title)));
    out.push_str(&format!("folderId: {}\n", yaml_quote(&note.folder_id)));
    out.push_str(&format!("folderPath: {}\n", yaml_quote(folder_path)));
    let tags_json = serde_json::to_string(&note.tags).unwrap_or_else(|_| "[]".to_string());
    out.push_str(&format!("tags: {tags_json}\n"));
    out.push_str(&format!("starred: {}\n", note.starred));
    out.push_str(&format!("pinned: {}\n", note.pinned));
    out.push_str(&format!("trashed: {}\n", note.trashed));
    out.push_str(&format!("isPrivate: {}\n", is_private));
    out.push_str(&format!("createdAt: {}\n", note.created_at));
    out.push_str(&format!("updatedAt: {}\n", note.updated_at));

    if has_encrypted {
        if let Some(enc) = &note.encrypted_content {
            if let Ok(enc_json) = serde_json::to_string(enc) {
                out.push_str(&format!("encryptedPayload: {}\n", yaml_quote(&enc_json)));
            }
        }
    }

    out.push_str("---\n\n");
    if has_encrypted {
        out.push_str(PRIVATE_LOCK_NOTICE);
        out.push('\n');
    } else {
        out.push_str(&note.content);
        if !note.content.is_empty() && !note.content.ends_with('\n') {
            out.push('\n');
        }
    }
    out
}

/// Decodes a Markdown document (with optional YAML frontmatter) into a `SyncNoteRecord`.
pub fn decode_note_markdown(raw: &str, fallback_folder_id: &str) -> AppResult<SyncNoteRecord> {
    decode_note_markdown_with_hints(raw, fallback_folder_id, None, None)
}

/// Decodes a Markdown document with optional relative path & mtime hints for externally created `.md` files.
pub fn decode_note_markdown_with_hints(
    raw: &str,
    fallback_folder_id: &str,
    rel_path: Option<&str>,
    fallback_mtime_ms: Option<i64>,
) -> AppResult<SyncNoteRecord> {
    let normalized = raw.replace("\r\n", "\n");
    let now = fallback_mtime_ms.unwrap_or_else(|| Utc::now().timestamp_millis());

    if let Some((fm_raw, body)) = split_frontmatter(&normalized) {
        let map = parse_frontmatter_map(fm_raw);
        let id = map
            .get("id")
            .and_then(|v| parse_yaml_string(v))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| deterministic_external_id(rel_path));
        let title = map
            .get("title")
            .and_then(|v| parse_yaml_string(v))
            .unwrap_or_else(|| infer_title_from_body_or_path(body, rel_path));
        let folder_id = map
            .get("folderId")
            .and_then(|v| parse_yaml_string(v))
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| fallback_folder_id.to_string());
        let tags = map
            .get("tags")
            .map(|v| parse_yaml_string_list(v))
            .unwrap_or_default();
        let starred = map
            .get("starred")
            .and_then(|v| parse_yaml_bool(v))
            .unwrap_or(false);
        let pinned = map
            .get("pinned")
            .and_then(|v| parse_yaml_bool(v))
            .unwrap_or(false);
        let trashed = map
            .get("trashed")
            .and_then(|v| parse_yaml_bool(v))
            .unwrap_or(false);
        let mut is_private = map.get("isPrivate").and_then(|v| parse_yaml_bool(v));
        let created_at = map
            .get("createdAt")
            .and_then(|v| v.trim().parse::<i64>().ok())
            .unwrap_or(now);
        let updated_at = map
            .get("updatedAt")
            .and_then(|v| v.trim().parse::<i64>().ok())
            .unwrap_or(now);

        let encrypted_content = if let Some(raw_enc) = map.get("encryptedPayload") {
            let unquoted = parse_yaml_string(raw_enc).unwrap_or_else(|| raw_enc.trim().to_string());
            if unquoted.is_empty() || unquoted == "null" {
                None
            } else {
                let parsed: EncryptedPayload = serde_json::from_str(&unquoted).map_err(|e| {
                    AppError::Validation(format!("解析隐私笔记 encryptedPayload 失败: {e}"))
                })?;
                is_private = Some(true);
                Some(parsed)
            }
        } else {
            None
        };

        let content = if is_private == Some(true) && encrypted_content.is_some() {
            String::new()
        } else {
            // Strip a single trailing newline added by encoder only if exact match? Keep body clean.
            let stripped = body.strip_prefix('\n').unwrap_or(body);
            stripped.strip_suffix('\n').unwrap_or(stripped).to_string()
        };

        let mut note = SyncNoteRecord {
            id,
            folder_id,
            title,
            content,
            tags,
            starred,
            pinned,
            trashed,
            is_private,
            encrypted_content,
            created_at,
            updated_at,
            extra: JsonMap::new(),
        };
        note.enforce_private_invariant();
        return Ok(note);
    }

    // Plain external markdown file without YAML frontmatter.
    let id = deterministic_external_id(rel_path);
    let title = infer_title_from_body_or_path(&normalized, rel_path);
    Ok(SyncNoteRecord {
        id,
        folder_id: fallback_folder_id.to_string(),
        title,
        content: normalized.trim_end_matches('\n').to_string(),
        tags: Vec::new(),
        starred: false,
        pinned: false,
        trashed: false,
        is_private: None,
        encrypted_content: None,
        created_at: now,
        updated_at: now,
        extra: JsonMap::new(),
    })
}

fn deterministic_external_id(rel_path: Option<&str>) -> String {
    if let Some(p) = rel_path {
        let digest = sha256_hex(p.as_bytes());
        format!("ext-{}", &digest[..16])
    } else {
        format!("note-{}", Uuid::new_v4())
    }
}

fn infer_title_from_body_or_path(body: &str, rel_path: Option<&str>) -> String {
    if let Some(path) = rel_path {
        if let Some(file_name) = path.rsplit('/').next() {
            let stem = file_name
                .strip_suffix(".md")
                .or_else(|| file_name.strip_suffix(".markdown"))
                .unwrap_or(file_name)
                .trim();
            if !stem.is_empty() {
                return stem.to_string();
            }
        }
    }
    for line in body.lines() {
        let trimmed = line.trim();
        if let Some(heading) = trimmed.strip_prefix("# ") {
            let h = heading.trim();
            if !h.is_empty() {
                return h.to_string();
            }
        }
    }
    "未命名笔记".to_string()
}

fn yaml_quote(s: &str) -> String {
    serde_json::to_string(s).unwrap_or_else(|_| "\"\"".to_string())
}

fn split_frontmatter(input: &str) -> Option<(&str, &str)> {
    let rest = input.strip_prefix("---\n")?;
    if let Some(pos) = rest.find("\n---\n") {
        let fm = &rest[..pos];
        let body = &rest[pos + 5..];
        return Some((fm, body));
    }
    if let Some(fm) = rest.strip_suffix("\n---") {
        return Some((fm, ""));
    }
    None
}

fn parse_frontmatter_map(fm: &str) -> HashMap<String, String> {
    let mut map: HashMap<String, String> = HashMap::new();
    let mut current_list_key: Option<String> = None;
    let mut current_list_items: Vec<String> = Vec::new();

    for line in fm.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with('#') {
            continue;
        }
        if let Some(item) = trimmed.strip_prefix("- ") {
            if current_list_key.is_some() {
                let parsed = parse_yaml_string(item).unwrap_or_else(|| item.trim().to_string());
                current_list_items.push(parsed);
                continue;
            }
        } else if let Some(key) = current_list_key.take() {
            if let Ok(json_arr) = serde_json::to_string(&current_list_items) {
                map.insert(key, json_arr);
            }
            current_list_items.clear();
        }

        if let Some(colon_idx) = line.find(':') {
            let key = line[..colon_idx].trim();
            let val = line[colon_idx + 1..].trim();
            if key.is_empty() {
                continue;
            }
            if val.is_empty() {
                current_list_key = Some(key.to_string());
            } else {
                map.insert(key.to_string(), val.to_string());
            }
        }
    }

    if let Some(key) = current_list_key.take() {
        if let Ok(json_arr) = serde_json::to_string(&current_list_items) {
            map.insert(key, json_arr);
        }
    }

    map
}

fn parse_yaml_string(raw: &str) -> Option<String> {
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

fn parse_yaml_bool(raw: &str) -> Option<bool> {
    match raw.trim().to_ascii_lowercase().as_str() {
        "true" | "yes" | "1" => Some(true),
        "false" | "no" | "0" => Some(false),
        _ => None,
    }
}

fn parse_yaml_string_list(raw: &str) -> Vec<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == "[]" {
        return Vec::new();
    }
    if let Ok(list) = serde_json::from_str::<Vec<String>>(trimmed) {
        return list;
    }
    if trimmed.starts_with('[') && trimmed.ends_with(']') {
        return trimmed[1..trimmed.len() - 1]
            .split(',')
            .filter_map(parse_yaml_string)
            .collect();
    }
    vec![trimmed.to_string()]
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn markdown_frontmatter_roundtrip_normal_note() {
        let note = SyncNoteRecord {
            id: "note-abc-123".into(),
            folder_id: "folder-work".into(),
            title: "周报: Q3 \"重点\" 复盘".into(),
            content: "# 本周进展\n\n- 完成同步引擎设计\n- 完成单元测试".into(),
            tags: vec!["工作".into(), "Q3".into()],
            starred: true,
            pinned: false,
            trashed: false,
            is_private: Some(false),
            encrypted_content: None,
            created_at: 1_700_000_000_000,
            updated_at: 1_700_000_123_456,
            extra: JsonMap::new(),
        };

        let encoded = encode_note_markdown(&note, "工作/周报");
        assert!(encoded.starts_with("---\n"));
        assert!(encoded.contains("folderPath: \"工作/周报\""));

        let decoded = decode_note_markdown(&encoded, "fallback").unwrap();
        assert_eq!(decoded.id, note.id);
        assert_eq!(decoded.folder_id, note.folder_id);
        assert_eq!(decoded.title, note.title);
        assert_eq!(decoded.content, note.content);
        assert_eq!(decoded.tags, note.tags);
        assert_eq!(decoded.starred, true);
        assert_eq!(decoded.pinned, false);
        assert_eq!(decoded.trashed, false);
        assert_eq!(decoded.is_private, Some(false));
        assert_eq!(decoded.created_at, note.created_at);
        assert_eq!(decoded.updated_at, note.updated_at);
        assert_eq!(note_content_sha256(&note), note_content_sha256(&decoded));
    }

    #[test]
    fn markdown_frontmatter_roundtrip_private_encrypted_note() {
        let enc = EncryptedPayload {
            v: 1,
            alg: "AES-GCM".into(),
            iv: "00112233445566778899aabb".into(),
            ciphertext: "SGVsbG8gRW5jcnlwdGVkIFdvcmxkIQ==".into(),
            extra: JsonMap::new(),
        };
        let mut note = SyncNoteRecord {
            id: "note-priv-1".into(),
            folder_id: "folder-vault".into(),
            title: "隐私日记".into(),
            content: "SHOULD_NEVER_BE_EXPOSED_IN_PLAINTEXT".into(),
            tags: vec!["隐私".into()],
            starred: false,
            pinned: true,
            trashed: false,
            is_private: Some(true),
            encrypted_content: Some(enc.clone()),
            created_at: 1_700_000_000_000,
            updated_at: 1_700_000_999_000,
            extra: JsonMap::new(),
        };
        note.enforce_private_invariant();
        assert!(note.content.is_empty());

        let encoded = encode_note_markdown(&note, "隐私箱");
        assert!(!encoded.contains("SHOULD_NEVER_BE_EXPOSED_IN_PLAINTEXT"));
        assert!(encoded.contains("encryptedPayload:"));
        assert!(encoded.contains("🔒"));

        let decoded = decode_note_markdown(&encoded, "fallback").unwrap();
        assert_eq!(decoded.id, "note-priv-1");
        assert_eq!(decoded.is_private, Some(true));
        assert!(decoded.content.is_empty());
        assert_eq!(decoded.encrypted_content, Some(enc));
    }

    #[test]
    fn external_plain_markdown_decodes_cleanly() {
        let raw = "# 外部编辑文档\n\n这是在 Syncthing 目录里新建的 Markdown。";
        let decoded =
            decode_note_markdown_with_hints(raw, "folder-inbox", Some("项目/计划.md"), Some(12345))
                .unwrap();
        assert!(decoded.id.starts_with("ext-"));
        assert_eq!(decoded.title, "计划");
        assert_eq!(decoded.folder_id, "folder-inbox");
        assert!(decoded.content.contains("外部编辑文档"));
    }

    #[test]
    fn sanitize_filename_handles_invalid_and_reserved_names() {
        assert_eq!(sanitize_filename("a/b:c*d?e\"f<g>h|i"), "a_b_c_d_e_f_g_h_i");
        assert_eq!(sanitize_filename("CON"), "_CON");
        assert_eq!(sanitize_filename("...  "), "untitled");
    }
}
