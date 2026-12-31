use std::collections::{BTreeMap, HashMap, HashSet};

use chrono::Utc;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use serde_json::{Map as JsonMap, Value as JsonValue};
use url::Url;

use crate::error::AppResult;
use crate::llm_proxy::LlmProxy;
use crate::storage::Storage;
use crate::sync::crypto;
use crate::sync::notes_codec::sha256_hex;
use crate::sync::{
    decode_payload, encode_payload, BaseEntityRow, StoredSyncConfig, SyncRemote,
    SyncWorkspaceExtensionEntry,
};

pub(crate) const ENTITY_TYPE_PROFILE_SECTION: &str = "profile_section";

const SECTION_EXTENSIONS_KV: &str = "extensions_kv";
const SECTION_EXTENSIONS_INSTALLED: &str = "extensions_installed";
const SECTION_APPEARANCE: &str = "appearance";
const SECTION_SHORTCUTS: &str = "shortcuts";
const SECTION_AI_PROVIDERS: &str = "ai_providers";
const SECTION_AI_SECRETS: &str = "ai_secrets";

const HOST_NAMESPACE: &str = "com.uoffice.host";
const KV_PREFERENCES: &str = "preferences.v1";
const KV_SOURCES: &str = "marketplace.sources.v1";
const KV_DISABLED_SKILLS: &str = "marketplace.disabled_skills.v1";
const KV_RAIL_ORDER: &str = "rail.order.v1";

/// Only safe cross-device appearance keys are synced.
/// Device-local fields (`bootThemeVars`, `bootThemeArtwork`, fonts, zoom, startup/tray, etc.)
/// are NEVER included.
const APPEARANCE_ALLOWED_KEYS: &[&str] = &[
    "locale",
    "themePreference",
    "theme",
    "lightPalette",
    "accentColor",
    "accent",
    "activeThemeRef",
    "keepCustomAccent",
    "showThemeArtwork",
];

const SHORTCUTS_ALLOWED_KEYS: &[&str] = &[
    "keybindings",
    "actionRingSlotsByPlugin",
    "actionRingSlots",
    "actionRingEnabled",
    "actionRingTrigger",
    "actionRingMiddleClick",
    "aiSendShortcut",
];

fn default_profile_version() -> u32 {
    1
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ExtensionsSection {
    pub updated_at: i64,
    #[serde(default)]
    pub installed: Vec<SyncWorkspaceExtensionEntry>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub sources: Option<JsonValue>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub disabled_skills: Option<JsonValue>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rail_order: Option<JsonValue>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppearanceSection {
    pub updated_at: i64,
    #[serde(default)]
    pub fields: BTreeMap<String, JsonValue>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ShortcutsSection {
    pub updated_at: i64,
    #[serde(default)]
    pub fields: BTreeMap<String, JsonValue>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncedAiProviderRecord {
    pub id: String,
    pub name: String,
    pub protocol: String,
    pub base_url: String,
    #[serde(default)]
    pub models: Vec<String>,
    #[serde(default)]
    pub default_model: String,
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub mode: String,
    #[serde(default)]
    pub headers: BTreeMap<String, String>,
    #[serde(default = "default_timeout_i64")]
    pub timeout_secs: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proxy_url: Option<String>,
    #[serde(default)]
    pub updated_at: i64,
}

fn default_timeout_i64() -> i64 {
    60
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiProvidersSection {
    pub updated_at: i64,
    #[serde(default)]
    pub providers: Vec<SyncedAiProviderRecord>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceProfile {
    #[serde(default = "default_profile_version")]
    pub version: u32,
    #[serde(default)]
    pub device_id: String,
    #[serde(default)]
    pub device_name: String,
    #[serde(default)]
    pub updated_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub extensions: Option<ExtensionsSection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub appearance: Option<AppearanceSection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub shortcuts: Option<ShortcutsSection>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ai_providers: Option<AiProvidersSection>,
}

impl WorkspaceProfile {
    fn new(device_id: &str, device_name: &str) -> Self {
        Self {
            version: 1,
            device_id: device_id.to_string(),
            device_name: device_name.to_string(),
            updated_at: Utc::now().timestamp_millis(),
            extensions: None,
            appearance: None,
            shortcuts: None,
            ai_providers: None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoteAiSecretsPayload {
    #[serde(default = "default_profile_version")]
    version: u32,
    #[serde(default)]
    updated_at: i64,
    #[serde(default)]
    secrets: BTreeMap<String, String>,
}

#[derive(Debug, Default)]
pub(crate) struct ProfileSyncOutcome {
    pub uploaded: usize,
    pub downloaded: usize,
    pub profile_changed: bool,
    pub ai_providers_changed: bool,
    pub remote_device_name: Option<String>,
    pub remote_updated_at: Option<i64>,
    pub missing_extensions: Vec<SyncWorkspaceExtensionEntry>,
}

const SENSITIVE_AI_HEADER_NAMES: &[&str] = &[
    "authorization",
    "x-api-key",
    "api-key",
    "proxy-authorization",
];

fn is_sensitive_ai_header(name: &str) -> bool {
    let lower = name.trim().to_ascii_lowercase();
    SENSITIVE_AI_HEADER_NAMES.contains(&lower.as_str())
}

fn sanitize_proxy_url_credentials(proxy_url: &str) -> String {
    let trimmed = proxy_url.trim();
    if trimmed.is_empty() {
        return String::new();
    }
    if let Ok(mut parsed) = Url::parse(trimmed) {
        if !parsed.username().is_empty() || parsed.password().is_some() {
            let _ = parsed.set_username("");
            let _ = parsed.set_password(None);
            return parsed.to_string();
        }
        return trimmed.to_string();
    }
    if let Some(at_pos) = trimmed.rfind('@') {
        return trimmed[at_pos + 1..].to_string();
    }
    trimmed.to_string()
}

fn sanitize_provider_for_plaintext(record: &SyncedAiProviderRecord) -> SyncedAiProviderRecord {
    let mut sanitized = record.clone();
    sanitized
        .headers
        .retain(|k, _| !is_sensitive_ai_header(k));
    sanitized.proxy_url = sanitized
        .proxy_url
        .as_deref()
        .map(sanitize_proxy_url_credentials)
        .filter(|s| !s.is_empty());
    sanitized
}

fn is_local_host(host: &url::Host<&str>) -> bool {
    match host {
        url::Host::Domain(domain) => {
            let h = domain.trim_end_matches('.').to_ascii_lowercase();
            h == "localhost"
                || h.ends_with(".localhost")
                || h == "local"
                || h.ends_with(".local")
        }
        url::Host::Ipv4(ipv4) => ipv4.is_loopback() || ipv4.is_unspecified(),
        url::Host::Ipv6(ipv6) => {
            ipv6.is_loopback()
                || ipv6.is_unspecified()
                || ipv6
                    .to_ipv4_mapped()
                    .map(|v4| v4.is_loopback() || v4.is_unspecified())
                    .unwrap_or(false)
        }
    }
}

/// Returns `true` for CLI-backed providers (`cli_*`), local/CLI modes, or loopback/local-host URLs
/// (`localhost`, `*.localhost`, `*.local`, `127.0.0.0/8`, `::1`, `0.0.0.0`, `::`) which must NEVER
/// be synced across devices.
pub fn is_local_ai_provider(protocol: &str, base_url: &str, mode: &str) -> bool {
    let proto = protocol.trim().to_ascii_lowercase();
    if proto.starts_with("cli_") {
        return true;
    }
    let m = mode.trim().to_ascii_lowercase();
    if m == "local" || m == "cli" {
        return true;
    }
    let trimmed = base_url.trim();
    if trimmed.is_empty() {
        return false;
    }
    let cleaned = trimmed.strip_suffix('#').unwrap_or(trimmed).trim();
    if let Ok(url) = Url::parse(cleaned) {
        if let Some(host) = url.host() {
            return is_local_host(&host);
        }
    }
    if !cleaned.contains("://") {
        if let Ok(url) = Url::parse(&format!("http://{cleaned}")) {
            if let Some(host) = url.host() {
                return is_local_host(&host);
            }
        }
    }
    let lower = cleaned.to_ascii_lowercase();
    lower.contains("localhost")
        || lower.contains("127.")
        || lower.contains("::1")
        || lower.contains("0.0.0.0")
        || lower.contains(".local")
}

pub(crate) fn canonical_json_value(value: &JsonValue) -> JsonValue {
    match value {
        JsonValue::Object(map) => {
            let mut sorted: BTreeMap<&String, JsonValue> = BTreeMap::new();
            for (k, v) in map {
                sorted.insert(k, canonical_json_value(v));
            }
            let mut out = JsonMap::with_capacity(sorted.len());
            for (k, v) in sorted {
                out.insert(k.clone(), v);
            }
            JsonValue::Object(out)
        }
        JsonValue::Array(arr) => {
            JsonValue::Array(arr.iter().map(canonical_json_value).collect())
        }
        _ => value.clone(),
    }
}

pub(crate) fn canonical_json_sha256(value: &JsonValue) -> String {
    let canonical = canonical_json_value(value);
    let bytes = serde_json::to_vec(&canonical).unwrap_or_default();
    sha256_hex(&bytes)
}

fn preserve_base_section(
    base_entities: &HashMap<(String, String), BaseEntityRow>,
    next_base_entities: &mut HashMap<(String, String), BaseEntityRow>,
    section_key: &str,
) {
    let k = (
        ENTITY_TYPE_PROFILE_SECTION.to_string(),
        section_key.to_string(),
    );
    if let Some(row) = base_entities.get(&k) {
        next_base_entities.insert(k, row.clone());
    }
}

fn record_base_section(
    next_base_entities: &mut HashMap<(String, String), BaseEntityRow>,
    section_key: &str,
    sha256: String,
    updated_at: i64,
) {
    next_base_entities.insert(
        (
            ENTITY_TYPE_PROFILE_SECTION.to_string(),
            section_key.to_string(),
        ),
        BaseEntityRow {
            rev: 1,
            sha256,
            updated_at,
            deleted_at: None,
            remote_etag: None,
        },
    );
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn sync_workspace_profile(
    storage: &Storage,
    llm: Option<&LlmProxy>,
    remote: &SyncRemote,
    cfg: &StoredSyncConfig,
    e2ee_key: Option<&[u8; 32]>,
    base_entities: &HashMap<(String, String), BaseEntityRow>,
    next_base_entities: &mut HashMap<(String, String), BaseEntityRow>,
) -> AppResult<ProfileSyncOutcome> {
    let mut outcome = ProfileSyncOutcome::default();

    let any_profile_enabled = cfg.scope.workspace_extensions
        || cfg.scope.workspace_appearance
        || cfg.scope.workspace_shortcuts
        || cfg.scope.ai_providers;

    if !any_profile_enabled {
        for key in [
            SECTION_EXTENSIONS_KV,
            SECTION_EXTENSIONS_INSTALLED,
            SECTION_APPEARANCE,
            SECTION_SHORTCUTS,
            SECTION_AI_PROVIDERS,
            SECTION_AI_SECRETS,
        ] {
            preserve_base_section(base_entities, next_base_entities, key);
        }
        return Ok(outcome);
    }

    let profile_path = remote.workspace_profile_path(cfg.e2ee_enabled);
    let now_ms = Utc::now().timestamp_millis();

    let (mut remote_profile, remote_existed) = match remote.get_bytes(&profile_path).await? {
        Some(raw) => {
            let plain = decode_payload(&raw, e2ee_key)?;
            let parsed: WorkspaceProfile = serde_json::from_slice(&plain)?;
            (parsed, true)
        }
        None => (
            WorkspaceProfile::new(&cfg.device_id, &cfg.device_name),
            false,
        ),
    };

    if remote_existed {
        if !remote_profile.device_name.trim().is_empty() {
            outcome.remote_device_name = Some(remote_profile.device_name.clone());
        }
        if remote_profile.updated_at > 0 {
            outcome.remote_updated_at = Some(remote_profile.updated_at);
        }
    }

    let mut remote_profile_dirty = false;

    // -------------------------------------------------------------------------
    // Section 1: Workspace Extensions + Host Marketplace / Rail KV
    // -------------------------------------------------------------------------
    if cfg.scope.workspace_extensions {
        let local_ext = load_local_extensions_section(storage)?;
        let local_installed_ids: HashSet<String> = local_ext
            .installed
            .iter()
            .map(|e| e.id.clone())
            .collect();

        if let Some(ref remote_ext) = remote_profile.extensions {
            outcome.missing_extensions = remote_ext
                .installed
                .iter()
                .filter(|entry| !local_installed_ids.contains(&entry.id))
                .cloned()
                .collect();
        }

        let local_kv_sha = extensions_kv_sha256(&local_ext);
        let local_inst_sha = extensions_installed_sha256(&local_ext.installed);
        let base_kv = base_entities.get(&(
            ENTITY_TYPE_PROFILE_SECTION.to_string(),
            SECTION_EXTENSIONS_KV.to_string(),
        ));
        let base_inst = base_entities.get(&(
            ENTITY_TYPE_PROFILE_SECTION.to_string(),
            SECTION_EXTENSIONS_INSTALLED.to_string(),
        ));

        match remote_profile.extensions.clone() {
            None => {
                let mut uploaded_ext = local_ext.clone();
                if uploaded_ext.updated_at == 0 {
                    uploaded_ext.updated_at = now_ms;
                }
                remote_profile.extensions = Some(uploaded_ext);
                remote_profile_dirty = true;
                outcome.uploaded += 1;
                record_base_section(next_base_entities, SECTION_EXTENSIONS_KV, local_kv_sha, now_ms);
                record_base_section(
                    next_base_entities,
                    SECTION_EXTENSIONS_INSTALLED,
                    local_inst_sha,
                    now_ms,
                );
            }
            Some(mut remote_ext) => {
                // 1a. Reconcile extensions KV (`sources`, `disabled_skills`, `rail_order`).
                let remote_kv_sha = extensions_kv_sha256(&remote_ext);
                let final_kv_sha = if local_kv_sha == remote_kv_sha {
                    local_kv_sha
                } else {
                    let local_has_kv = local_ext.sources.is_some()
                        || local_ext.disabled_skills.is_some()
                        || local_ext.rail_order.is_some();
                    let remote_has_kv = remote_ext.sources.is_some()
                        || remote_ext.disabled_skills.is_some()
                        || remote_ext.rail_order.is_some();

                    let local_changed = base_kv
                        .map(|b| b.sha256 != local_kv_sha)
                        .unwrap_or(local_has_kv);
                    let remote_changed = base_kv
                        .map(|b| b.sha256 != remote_kv_sha)
                        .unwrap_or(remote_has_kv);

                    if base_kv.is_none() {
                        // First sync on a fresh device: adopt remote's `Some(...)` fields so local
                        // `None` or freshly seeded local defaults never erase remote config.
                        let merged_ext = ExtensionsSection {
                            updated_at: remote_ext.updated_at.max(local_ext.updated_at).max(now_ms),
                            installed: remote_ext.installed.clone(),
                            sources: remote_ext.sources.clone().or_else(|| local_ext.sources.clone()),
                            disabled_skills: remote_ext
                                .disabled_skills
                                .clone()
                                .or_else(|| local_ext.disabled_skills.clone()),
                            rail_order: remote_ext
                                .rail_order
                                .clone()
                                .or_else(|| local_ext.rail_order.clone()),
                        };
                        let merged_kv_sha = extensions_kv_sha256(&merged_ext);
                        if merged_kv_sha != local_kv_sha {
                            apply_extensions_kv_locally(storage, &merged_ext)?;
                            outcome.profile_changed = true;
                            outcome.downloaded += 1;
                        }
                        if merged_kv_sha != remote_kv_sha {
                            remote_ext.sources = merged_ext.sources;
                            remote_ext.disabled_skills = merged_ext.disabled_skills;
                            remote_ext.rail_order = merged_ext.rail_order;
                            remote_ext.updated_at = merged_ext.updated_at;
                            remote_profile_dirty = true;
                            outcome.uploaded += 1;
                        }
                        merged_kv_sha
                    } else if !local_changed && remote_changed {
                        apply_extensions_kv_locally(storage, &remote_ext)?;
                        outcome.profile_changed = true;
                        outcome.downloaded += 1;
                        remote_kv_sha
                    } else if local_changed && !remote_changed {
                        remote_ext.sources = local_ext.sources.clone();
                        remote_ext.disabled_skills = local_ext.disabled_skills.clone();
                        remote_ext.rail_order = local_ext.rail_order.clone();
                        remote_ext.updated_at = local_ext.updated_at.max(now_ms);
                        remote_profile_dirty = true;
                        outcome.uploaded += 1;
                        local_kv_sha
                    } else if remote_ext.updated_at >= local_ext.updated_at && remote_has_kv {
                        apply_extensions_kv_locally(storage, &remote_ext)?;
                        outcome.profile_changed = true;
                        outcome.downloaded += 1;
                        remote_kv_sha
                    } else {
                        remote_ext.sources = local_ext.sources.clone();
                        remote_ext.disabled_skills = local_ext.disabled_skills.clone();
                        remote_ext.rail_order = local_ext.rail_order.clone();
                        remote_ext.updated_at = local_ext.updated_at.max(now_ms);
                        remote_profile_dirty = true;
                        outcome.uploaded += 1;
                        local_kv_sha
                    }
                };
                let kv_base_ts = base_kv
                    .filter(|b| b.sha256 == final_kv_sha)
                    .map(|b| b.updated_at)
                    .unwrap_or(now_ms);
                record_base_section(
                    next_base_entities,
                    SECTION_EXTENSIONS_KV,
                    final_kv_sha,
                    kv_base_ts,
                );

                // 1b. Reconcile `installed` list without clobbering remote entries on a fresh device.
                let remote_inst_sha = extensions_installed_sha256(&remote_ext.installed);
                if local_inst_sha != remote_inst_sha {
                    let local_changed = base_inst
                        .map(|b| b.sha256 != local_inst_sha)
                        .unwrap_or(false);
                    let remote_changed = base_inst
                        .map(|b| b.sha256 != remote_inst_sha)
                        .unwrap_or(true);

                    if base_inst.is_none() {
                        // First sync on this device: union local installed entries into remote
                        // so we never wipe out extensions installed on other devices.
                        let mut merged_map: BTreeMap<String, SyncWorkspaceExtensionEntry> =
                            remote_ext
                                .installed
                                .iter()
                                .cloned()
                                .map(|e| (e.id.clone(), e))
                                .collect();
                        let mut added_any = false;
                        for entry in &local_ext.installed {
                            if !merged_map.contains_key(&entry.id) {
                                merged_map.insert(entry.id.clone(), entry.clone());
                                added_any = true;
                            }
                        }
                        if added_any {
                            remote_ext.installed = merged_map.into_values().collect();
                            remote_ext.updated_at = now_ms;
                            remote_profile_dirty = true;
                            outcome.uploaded += 1;
                        }
                    } else if local_changed && !remote_changed {
                        remote_ext.installed = local_ext.installed.clone();
                        remote_ext.updated_at = now_ms;
                        remote_profile_dirty = true;
                        outcome.uploaded += 1;
                    } else if local_changed && remote_changed {
                        let mut merged_map: BTreeMap<String, SyncWorkspaceExtensionEntry> =
                            remote_ext
                                .installed
                                .iter()
                                .cloned()
                                .map(|e| (e.id.clone(), e))
                                .collect();
                        for entry in &local_ext.installed {
                            merged_map.insert(entry.id.clone(), entry.clone());
                        }
                        let merged: Vec<SyncWorkspaceExtensionEntry> =
                            merged_map.into_values().collect();
                        if extensions_installed_sha256(&merged) != remote_inst_sha {
                            remote_ext.installed = merged;
                            remote_ext.updated_at = now_ms;
                            remote_profile_dirty = true;
                            outcome.uploaded += 1;
                        }
                    }
                }

                // Recompute missing_extensions after reconciliation.
                outcome.missing_extensions = remote_ext
                    .installed
                    .iter()
                    .filter(|entry| !local_installed_ids.contains(&entry.id))
                    .cloned()
                    .collect();

                remote_profile.extensions = Some(remote_ext);
                let inst_base_ts = base_inst
                    .filter(|b| b.sha256 == local_inst_sha)
                    .map(|b| b.updated_at)
                    .unwrap_or(now_ms);
                record_base_section(
                    next_base_entities,
                    SECTION_EXTENSIONS_INSTALLED,
                    local_inst_sha,
                    inst_base_ts,
                );
            }
        }
    } else {
        preserve_base_section(base_entities, next_base_entities, SECTION_EXTENSIONS_KV);
        preserve_base_section(
            base_entities,
            next_base_entities,
            SECTION_EXTENSIONS_INSTALLED,
        );
    }

    // -------------------------------------------------------------------------
    // Section 2: Appearance (safe subset of preferences.v1)
    // -------------------------------------------------------------------------
    if cfg.scope.workspace_appearance {
        let local_opt = load_local_pref_section(storage, APPEARANCE_ALLOWED_KEYS)?;
        let base_row = base_entities.get(&(
            ENTITY_TYPE_PROFILE_SECTION.to_string(),
            SECTION_APPEARANCE.to_string(),
        ));

        let local_sha = local_opt
            .as_ref()
            .map(|(fields, _)| fields_sha256(fields))
            .unwrap_or_default();
        let remote_opt = remote_profile.appearance.clone();

        match (local_opt, remote_opt) {
            (Some((local_fields, local_ts)), None) => {
                remote_profile.appearance = Some(AppearanceSection {
                    updated_at: local_ts.max(1),
                    fields: local_fields,
                });
                remote_profile_dirty = true;
                outcome.uploaded += 1;
                record_base_section(next_base_entities, SECTION_APPEARANCE, local_sha, now_ms);
            }
            (None, Some(remote_sec)) => {
                apply_appearance_fields_locally(storage, &remote_sec.fields)?;
                let rsha = fields_sha256(&remote_sec.fields);
                outcome.profile_changed = true;
                outcome.downloaded += 1;
                record_base_section(next_base_entities, SECTION_APPEARANCE, rsha, now_ms);
            }
            (Some((local_fields, local_ts)), Some(remote_sec)) => {
                let remote_sha = fields_sha256(&remote_sec.fields);
                if local_sha == remote_sha {
                    let preserved_ts = base_row
                        .filter(|b| b.sha256 == local_sha)
                        .map(|b| b.updated_at)
                        .unwrap_or(now_ms);
                    record_base_section(
                        next_base_entities,
                        SECTION_APPEARANCE,
                        local_sha,
                        preserved_ts,
                    );
                } else {
                    let local_changed = base_row
                        .map(|b| b.sha256 != local_sha)
                        .unwrap_or(!local_fields.is_empty());
                    let remote_changed = base_row
                        .map(|b| b.sha256 != remote_sha)
                        .unwrap_or(!remote_sec.fields.is_empty());

                    if (!local_changed && remote_changed)
                        || (base_row.is_none() && !remote_sec.fields.is_empty())
                    {
                        apply_appearance_fields_locally(storage, &remote_sec.fields)?;
                        outcome.profile_changed = true;
                        outcome.downloaded += 1;
                        record_base_section(
                            next_base_entities,
                            SECTION_APPEARANCE,
                            remote_sha,
                            now_ms,
                        );
                    } else if local_changed && !remote_changed {
                        remote_profile.appearance = Some(AppearanceSection {
                            updated_at: local_ts.max(now_ms),
                            fields: local_fields,
                        });
                        remote_profile_dirty = true;
                        outcome.uploaded += 1;
                        record_base_section(
                            next_base_entities,
                            SECTION_APPEARANCE,
                            local_sha,
                            now_ms,
                        );
                    } else if remote_sec.updated_at >= local_ts {
                        apply_appearance_fields_locally(storage, &remote_sec.fields)?;
                        outcome.profile_changed = true;
                        outcome.downloaded += 1;
                        record_base_section(
                            next_base_entities,
                            SECTION_APPEARANCE,
                            remote_sha,
                            now_ms,
                        );
                    } else {
                        remote_profile.appearance = Some(AppearanceSection {
                            updated_at: local_ts.max(now_ms),
                            fields: local_fields,
                        });
                        remote_profile_dirty = true;
                        outcome.uploaded += 1;
                        record_base_section(
                            next_base_entities,
                            SECTION_APPEARANCE,
                            local_sha,
                            now_ms,
                        );
                    }
                }
            }
            (None, None) => {}
        }
    } else {
        preserve_base_section(base_entities, next_base_entities, SECTION_APPEARANCE);
    }

    // -------------------------------------------------------------------------
    // Section 3: Shortcuts & Action Ring (subset of preferences.v1)
    // -------------------------------------------------------------------------
    if cfg.scope.workspace_shortcuts {
        let local_opt = load_local_pref_section(storage, SHORTCUTS_ALLOWED_KEYS)?;
        let base_row = base_entities.get(&(
            ENTITY_TYPE_PROFILE_SECTION.to_string(),
            SECTION_SHORTCUTS.to_string(),
        ));

        let local_sha = local_opt
            .as_ref()
            .map(|(fields, _)| fields_sha256(fields))
            .unwrap_or_default();
        let remote_opt = remote_profile.shortcuts.clone();

        match (local_opt, remote_opt) {
            (Some((local_fields, local_ts)), None) => {
                remote_profile.shortcuts = Some(ShortcutsSection {
                    updated_at: local_ts.max(1),
                    fields: local_fields,
                });
                remote_profile_dirty = true;
                outcome.uploaded += 1;
                record_base_section(next_base_entities, SECTION_SHORTCUTS, local_sha, now_ms);
            }
            (None, Some(remote_sec)) => {
                apply_shortcuts_fields_locally(storage, &remote_sec.fields)?;
                let rsha = fields_sha256(&remote_sec.fields);
                outcome.profile_changed = true;
                outcome.downloaded += 1;
                record_base_section(next_base_entities, SECTION_SHORTCUTS, rsha, now_ms);
            }
            (Some((local_fields, local_ts)), Some(remote_sec)) => {
                let remote_sha = fields_sha256(&remote_sec.fields);
                if local_sha == remote_sha {
                    let preserved_ts = base_row
                        .filter(|b| b.sha256 == local_sha)
                        .map(|b| b.updated_at)
                        .unwrap_or(now_ms);
                    record_base_section(
                        next_base_entities,
                        SECTION_SHORTCUTS,
                        local_sha,
                        preserved_ts,
                    );
                } else {
                    let local_changed = base_row
                        .map(|b| b.sha256 != local_sha)
                        .unwrap_or(!local_fields.is_empty());
                    let remote_changed = base_row
                        .map(|b| b.sha256 != remote_sha)
                        .unwrap_or(!remote_sec.fields.is_empty());

                    if (!local_changed && remote_changed)
                        || (base_row.is_none() && !remote_sec.fields.is_empty())
                    {
                        apply_shortcuts_fields_locally(storage, &remote_sec.fields)?;
                        outcome.profile_changed = true;
                        outcome.downloaded += 1;
                        record_base_section(
                            next_base_entities,
                            SECTION_SHORTCUTS,
                            remote_sha,
                            now_ms,
                        );
                    } else if local_changed && !remote_changed {
                        remote_profile.shortcuts = Some(ShortcutsSection {
                            updated_at: local_ts.max(now_ms),
                            fields: local_fields,
                        });
                        remote_profile_dirty = true;
                        outcome.uploaded += 1;
                        record_base_section(
                            next_base_entities,
                            SECTION_SHORTCUTS,
                            local_sha,
                            now_ms,
                        );
                    } else if remote_sec.updated_at >= local_ts {
                        apply_shortcuts_fields_locally(storage, &remote_sec.fields)?;
                        outcome.profile_changed = true;
                        outcome.downloaded += 1;
                        record_base_section(
                            next_base_entities,
                            SECTION_SHORTCUTS,
                            remote_sha,
                            now_ms,
                        );
                    } else {
                        remote_profile.shortcuts = Some(ShortcutsSection {
                            updated_at: local_ts.max(now_ms),
                            fields: local_fields,
                        });
                        remote_profile_dirty = true;
                        outcome.uploaded += 1;
                        record_base_section(
                            next_base_entities,
                            SECTION_SHORTCUTS,
                            local_sha,
                            now_ms,
                        );
                    }
                }
            }
            (None, None) => {}
        }
    } else {
        preserve_base_section(base_entities, next_base_entities, SECTION_SHORTCUTS);
    }

    // -------------------------------------------------------------------------
    // Section 4: Cloud AI Providers (strictly excluding CLI & localhost providers)
    // -------------------------------------------------------------------------
    if cfg.scope.ai_providers {
        let raw_local_providers = load_local_cloud_ai_providers(storage)?;
        let local_providers: Vec<SyncedAiProviderRecord> = if cfg.e2ee_enabled {
            raw_local_providers
        } else {
            raw_local_providers
                .iter()
                .map(sanitize_provider_for_plaintext)
                .collect()
        };
        let local_sha = ai_providers_sha256(&local_providers);
        let base_row = base_entities.get(&(
            ENTITY_TYPE_PROFILE_SECTION.to_string(),
            SECTION_AI_PROVIDERS.to_string(),
        ));

        match remote_profile.ai_providers.clone() {
            None => {
                let max_ts = local_providers
                    .iter()
                    .map(|p| p.updated_at)
                    .max()
                    .unwrap_or(now_ms);
                remote_profile.ai_providers = Some(AiProvidersSection {
                    updated_at: max_ts,
                    providers: local_providers,
                });
                remote_profile_dirty = true;
                outcome.uploaded += 1;
                record_base_section(next_base_entities, SECTION_AI_PROVIDERS, local_sha, now_ms);
            }
            Some(remote_sec) => {
                // Defense-in-depth: filter out any local/CLI provider even if remote payload contained one.
                let mut remote_clean: Vec<SyncedAiProviderRecord> = remote_sec
                    .providers
                    .into_iter()
                    .filter(|p| !is_local_ai_provider(&p.protocol, &p.base_url, &p.mode))
                    .map(|p| {
                        if cfg.e2ee_enabled {
                            p
                        } else {
                            sanitize_provider_for_plaintext(&p)
                        }
                    })
                    .collect();
                remote_clean.sort_by(|a, b| a.id.cmp(&b.id));
                let remote_sha = ai_providers_sha256(&remote_clean);

                if local_sha == remote_sha {
                    let preserved_ts = base_row
                        .filter(|b| b.sha256 == local_sha)
                        .map(|b| b.updated_at)
                        .unwrap_or(now_ms);
                    record_base_section(
                        next_base_entities,
                        SECTION_AI_PROVIDERS,
                        local_sha,
                        preserved_ts,
                    );
                } else {
                    let local_changed = base_row.map(|b| b.sha256 != local_sha).unwrap_or(true);
                    let remote_changed = base_row.map(|b| b.sha256 != remote_sha).unwrap_or(true);

                    if !local_changed && remote_changed {
                        let remote_ids: HashSet<&str> =
                            remote_clean.iter().map(|p| p.id.as_str()).collect();
                        let ids_to_delete: Vec<String> = local_providers
                            .iter()
                            .filter(|lp| !remote_ids.contains(lp.id.as_str()))
                            .map(|lp| lp.id.clone())
                            .collect();
                        if !ids_to_delete.is_empty() {
                            delete_cloud_ai_providers(storage, &ids_to_delete)?;
                            if let Some(llm_proxy) = llm {
                                for pid in &ids_to_delete {
                                    let _ = llm_proxy.delete_provider_secret(pid);
                                }
                            }
                        }
                        upsert_cloud_ai_providers(storage, &remote_clean, !cfg.e2ee_enabled)?;
                        outcome.ai_providers_changed = true;
                        outcome.downloaded += 1;
                        record_base_section(
                            next_base_entities,
                            SECTION_AI_PROVIDERS,
                            remote_sha,
                            now_ms,
                        );
                    } else if local_changed && !remote_changed {
                        let max_ts = local_providers
                            .iter()
                            .map(|p| p.updated_at)
                            .max()
                            .unwrap_or(now_ms);
                        remote_profile.ai_providers = Some(AiProvidersSection {
                            updated_at: max_ts,
                            providers: local_providers,
                        });
                        remote_profile_dirty = true;
                        outcome.uploaded += 1;
                        record_base_section(
                            next_base_entities,
                            SECTION_AI_PROVIDERS,
                            local_sha,
                            now_ms,
                        );
                    } else {
                        // First sync on a fresh device (`base_row.is_none()`) or concurrent edits:
                        // merge per provider ID without deleting local-only providers.
                        // On first sync (`base_row.is_none()`), always prefer remote over freshly
                        // seeded local defaults.
                        let mut merged_map: BTreeMap<String, SyncedAiProviderRecord> =
                            local_providers
                                .iter()
                                .cloned()
                                .map(|p| (p.id.clone(), p))
                                .collect();
                        let mut to_upsert: Vec<SyncedAiProviderRecord> = Vec::new();
                        let is_first_sync = base_row.is_none();

                        for rp in &remote_clean {
                            match merged_map.get(&rp.id) {
                                None => {
                                    merged_map.insert(rp.id.clone(), rp.clone());
                                    to_upsert.push(rp.clone());
                                }
                                Some(lp) => {
                                    let prefer_remote =
                                        is_first_sync || rp.updated_at > lp.updated_at;
                                    if prefer_remote && !providers_content_eq(lp, rp) {
                                        merged_map.insert(rp.id.clone(), rp.clone());
                                        to_upsert.push(rp.clone());
                                    }
                                }
                            }
                        }

                        if !to_upsert.is_empty() {
                            upsert_cloud_ai_providers(storage, &to_upsert, !cfg.e2ee_enabled)?;
                            outcome.ai_providers_changed = true;
                            outcome.downloaded += 1;
                        }

                        let merged: Vec<SyncedAiProviderRecord> =
                            merged_map.into_values().collect();
                        let merged_sha = ai_providers_sha256(&merged);
                        if merged_sha != remote_sha {
                            remote_profile.ai_providers = Some(AiProvidersSection {
                                updated_at: now_ms,
                                providers: merged,
                            });
                            remote_profile_dirty = true;
                            outcome.uploaded += 1;
                        }
                        record_base_section(
                            next_base_entities,
                            SECTION_AI_PROVIDERS,
                            merged_sha,
                            now_ms,
                        );
                    }
                }
            }
        }
    } else {
        preserve_base_section(base_entities, next_base_entities, SECTION_AI_PROVIDERS);
    }

    if remote_profile_dirty {
        if !cfg.e2ee_enabled {
            if let Some(ref mut ai_sec) = remote_profile.ai_providers {
                ai_sec.providers = ai_sec
                    .providers
                    .iter()
                    .filter(|p| !is_local_ai_provider(&p.protocol, &p.base_url, &p.mode))
                    .map(sanitize_provider_for_plaintext)
                    .collect();
            }
        }
        remote_profile.device_id = cfg.device_id.clone();
        remote_profile.device_name = cfg.device_name.clone();
        remote_profile.updated_at = now_ms;
        let plain = serde_json::to_vec_pretty(&remote_profile)?;
        let encoded = encode_payload(&plain, e2ee_key)?;
        remote.put_bytes(&profile_path, &encoded).await?;
    }

    // -------------------------------------------------------------------------
    // Section 5: E2EE-Only AI Provider Secrets (`meta/ai-secrets.uoe1`)
    // HARD INVARIANT: ONLY executes when e2ee_enabled && scope.ai_providers && scope.ai_secrets_e2ee && e2ee_key.is_some()!
    // NEVER written in plaintext under any condition!
    // -------------------------------------------------------------------------
    if cfg.e2ee_enabled && cfg.scope.ai_providers && cfg.scope.ai_secrets_e2ee {
        if let (Some(key), Some(llm_proxy)) = (e2ee_key, llm) {
            sync_ai_secrets_e2ee(
                storage,
                llm_proxy,
                remote,
                cfg,
                key,
                base_entities,
                next_base_entities,
                &mut outcome,
            )
            .await?;
        } else {
            preserve_base_section(base_entities, next_base_entities, SECTION_AI_SECRETS);
        }
    } else {
        preserve_base_section(base_entities, next_base_entities, SECTION_AI_SECRETS);
    }

    Ok(outcome)
}

#[allow(clippy::too_many_arguments)]
async fn sync_ai_secrets_e2ee(
    storage: &Storage,
    llm: &LlmProxy,
    remote: &SyncRemote,
    cfg: &StoredSyncConfig,
    e2ee_key: &[u8; 32],
    base_entities: &HashMap<(String, String), BaseEntityRow>,
    next_base_entities: &mut HashMap<(String, String), BaseEntityRow>,
    outcome: &mut ProfileSyncOutcome,
) -> AppResult<()> {
    // Double-check hard invariant defensively.
    if !cfg.e2ee_enabled || !cfg.scope.ai_providers || !cfg.scope.ai_secrets_e2ee {
        preserve_base_section(base_entities, next_base_entities, SECTION_AI_SECRETS);
        return Ok(());
    }

    let cloud_providers = load_local_cloud_ai_providers(storage)?;
    let cloud_ids: Vec<String> = cloud_providers.iter().map(|p| p.id.clone()).collect();
    let cloud_id_set: HashSet<String> = cloud_ids.iter().cloned().collect();

    let local_raw = llm.export_provider_secrets(&cloud_ids)?;
    let local_secrets: BTreeMap<String, String> = local_raw.into_iter().collect();
    let local_sha = secrets_sha256(&local_secrets);

    let secrets_path = remote.ai_secrets_path(cfg.e2ee_enabled);
    let now_ms = Utc::now().timestamp_millis();

    let remote_opt: Option<RemoteAiSecretsPayload> = match remote.get_bytes(&secrets_path).await? {
        Some(raw) => {
            // ALWAYS decrypt via AES-256-GCM UOE1 — never accept plaintext!
            let plain = crypto::decrypt_bytes(e2ee_key, &raw)?;
            let parsed: RemoteAiSecretsPayload = serde_json::from_slice(&plain)?;
            Some(parsed)
        }
        None => None,
    };

    let base_row = base_entities.get(&(
        ENTITY_TYPE_PROFILE_SECTION.to_string(),
        SECTION_AI_SECRETS.to_string(),
    ));

    match remote_opt {
        None => {
            if !local_secrets.is_empty() {
                let payload = RemoteAiSecretsPayload {
                    version: 1,
                    updated_at: now_ms,
                    secrets: local_secrets,
                };
                let plain = serde_json::to_vec(&payload)?;
                let encrypted = crypto::encrypt_bytes(e2ee_key, &plain)?;
                remote.put_bytes(&secrets_path, &encrypted).await?;
                outcome.uploaded += 1;
                record_base_section(next_base_entities, SECTION_AI_SECRETS, local_sha, now_ms);
            }
        }
        Some(remote_payload) => {
            let remote_secrets = remote_payload.secrets;
            let remote_sha = secrets_sha256(&remote_secrets);

            if local_sha == remote_sha {
                let preserved_ts = base_row
                    .filter(|b| b.sha256 == local_sha)
                    .map(|b| b.updated_at)
                    .unwrap_or(now_ms);
                record_base_section(
                    next_base_entities,
                    SECTION_AI_SECRETS,
                    local_sha,
                    preserved_ts,
                );
                return Ok(());
            }

            let local_changed = base_row
                .map(|b| b.sha256 != local_sha)
                .unwrap_or(!local_secrets.is_empty());
            let remote_changed = base_row
                .map(|b| b.sha256 != remote_sha)
                .unwrap_or(!remote_secrets.is_empty());

            if (!local_changed && remote_changed)
                || (base_row.is_none() && local_secrets.is_empty() && !remote_secrets.is_empty())
            {
                let mut changed_any = false;
                for (pid, secret) in &remote_secrets {
                    if cloud_id_set.contains(pid)
                        && local_secrets.get(pid).map(String::as_str) != Some(secret.as_str())
                    {
                        llm.import_provider_secret(pid, secret)?;
                        changed_any = true;
                    }
                }
                if base_row.is_some() {
                    for pid in local_secrets.keys() {
                        if !remote_secrets.contains_key(pid) {
                            llm.delete_provider_secret(pid)?;
                            changed_any = true;
                        }
                    }
                }
                if changed_any {
                    outcome.ai_providers_changed = true;
                    outcome.downloaded += 1;
                }
                record_base_section(next_base_entities, SECTION_AI_SECRETS, remote_sha, now_ms);
            } else if local_changed && !remote_changed {
                let payload = RemoteAiSecretsPayload {
                    version: 1,
                    updated_at: now_ms,
                    secrets: local_secrets,
                };
                let plain = serde_json::to_vec(&payload)?;
                let encrypted = crypto::encrypt_bytes(e2ee_key, &plain)?;
                remote.put_bytes(&secrets_path, &encrypted).await?;
                outcome.uploaded += 1;
                record_base_section(next_base_entities, SECTION_AI_SECRETS, local_sha, now_ms);
            } else {
                // Both sides have different secrets: union-merge per cloud provider ID.
                // Enforce `cloud_id_set.contains(pid)` and never blindly overwrite existing local
                // keys when `base_row.is_none()`.
                let mut merged = local_secrets.clone();
                let mut imported = 0usize;
                for (pid, rsecret) in &remote_secrets {
                    if !cloud_id_set.contains(pid) {
                        continue;
                    }
                    match local_secrets.get(pid) {
                        None => {
                            llm.import_provider_secret(pid, rsecret)?;
                            merged.insert(pid.clone(), rsecret.clone());
                            imported += 1;
                        }
                        Some(lsecret) if lsecret != rsecret => {
                            if let Some(base) = base_row {
                                if remote_payload.updated_at > base.updated_at {
                                    llm.import_provider_secret(pid, rsecret)?;
                                    merged.insert(pid.clone(), rsecret.clone());
                                    imported += 1;
                                }
                            }
                        }
                        _ => {}
                    }
                }
                if imported > 0 {
                    outcome.ai_providers_changed = true;
                    outcome.downloaded += 1;
                }
                let merged_sha = secrets_sha256(&merged);
                if merged_sha != remote_sha {
                    let payload = RemoteAiSecretsPayload {
                        version: 1,
                        updated_at: now_ms,
                        secrets: merged,
                    };
                    let plain = serde_json::to_vec(&payload)?;
                    let encrypted = crypto::encrypt_bytes(e2ee_key, &plain)?;
                    remote.put_bytes(&secrets_path, &encrypted).await?;
                    outcome.uploaded += 1;
                }
                record_base_section(next_base_entities, SECTION_AI_SECRETS, merged_sha, now_ms);
            }
        }
    }

    Ok(())
}

// -----------------------------------------------------------------------------
// Local Data Loaders & Appliers
// -----------------------------------------------------------------------------

fn load_local_extensions_section(storage: &Storage) -> AppResult<ExtensionsSection> {
    let mut installed = Vec::new();
    let mut max_ts = 0i64;

    storage.with_main_db(|conn| {
        let mut stmt = conn.prepare(
            "SELECT plugin_id, version, enabled, install_path, manifest_json, updated_at
             FROM installed_plugins
             ORDER BY sort_order ASC, installed_at ASC",
        )?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let plugin_id: String = row.get(0)?;
            let version: String = row.get(1)?;
            let enabled: bool = row.get::<_, i64>(2)? != 0;
            let install_path: String = row.get(3)?;
            let manifest_json: String = row.get(4)?;
            let updated_at: i64 = row.get(5)?;
            max_ts = max_ts.max(updated_at);

            let manifest: JsonValue =
                serde_json::from_str(&manifest_json).unwrap_or(JsonValue::Null);

            // Exclude dev-mounted plugins (`devDir` / `devUrl`).
            let is_dev_mounted = manifest
                .get("devDir")
                .and_then(|v| v.as_str())
                .map(|s| !s.trim().is_empty())
                .unwrap_or(false)
                || manifest
                    .get("devUrl")
                    .and_then(|v| v.as_str())
                    .map(|s| !s.trim().is_empty())
                    .unwrap_or(false)
                || install_path.starts_with("dev:");
            if is_dev_mounted {
                continue;
            }

            let kind = manifest
                .get("kind")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("plugin")
                .to_string();

            let name = manifest
                .get("name")
                .and_then(|v| v.as_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or(&plugin_id)
                .to_string();

            let source_url = ["sourceUrl", "downloadUrl", "registryUrl", "homepage"]
                .iter()
                .find_map(|field| {
                    manifest
                        .get(*field)
                        .and_then(|v| v.as_str())
                        .map(str::trim)
                        .filter(|s| s.starts_with("http://") || s.starts_with("https://"))
                        .map(ToString::to_string)
                });

            let platforms: Vec<String> = manifest
                .get("platforms")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(ToString::to_string))
                        .collect()
                })
                .unwrap_or_default();

            let local_only = manifest
                .get("localOnly")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);

            installed.push(SyncWorkspaceExtensionEntry {
                id: plugin_id,
                kind,
                name,
                version,
                enabled,
                source_url,
                platforms,
                local_only,
            });
        }
        Ok(())
    })?;

    let (sources, sources_ts) = load_kv_with_ts(storage, HOST_NAMESPACE, KV_SOURCES)?;
    let (disabled_skills, ds_ts) = load_kv_with_ts(storage, HOST_NAMESPACE, KV_DISABLED_SKILLS)?;
    let (rail_order, ro_ts) = load_kv_with_ts(storage, HOST_NAMESPACE, KV_RAIL_ORDER)?;

    max_ts = max_ts.max(sources_ts).max(ds_ts).max(ro_ts);

    Ok(ExtensionsSection {
        updated_at: max_ts,
        installed,
        sources,
        disabled_skills,
        rail_order,
    })
}

fn apply_extensions_kv_locally(storage: &Storage, ext: &ExtensionsSection) -> AppResult<()> {
    if let Some(ref val) = ext.sources {
        storage.kv_set(HOST_NAMESPACE, KV_SOURCES, val)?;
    }
    if let Some(ref val) = ext.disabled_skills {
        storage.kv_set(HOST_NAMESPACE, KV_DISABLED_SKILLS, val)?;
    }
    if let Some(ref val) = ext.rail_order {
        storage.kv_set(HOST_NAMESPACE, KV_RAIL_ORDER, val)?;
    }
    Ok(())
}

fn load_kv_with_ts(
    storage: &Storage,
    namespace: &str,
    key: &str,
) -> AppResult<(Option<JsonValue>, i64)> {
    storage.with_main_db(|conn| {
        let mut stmt = conn.prepare(
            "SELECT value_json, updated_at FROM plugin_kv WHERE namespace = ?1 AND key = ?2",
        )?;
        let mut rows = stmt.query(params![namespace, key])?;
        if let Some(row) = rows.next()? {
            let raw: String = row.get(0)?;
            let ts: i64 = row.get(1)?;
            let val: JsonValue = serde_json::from_str(&raw)?;
            Ok((Some(val), ts))
        } else {
            Ok((None, 0))
        }
    })
}

fn load_local_pref_section(
    storage: &Storage,
    allowed_keys: &[&str],
) -> AppResult<Option<(BTreeMap<String, JsonValue>, i64)>> {
    let (val_opt, ts) = load_kv_with_ts(storage, HOST_NAMESPACE, KV_PREFERENCES)?;
    let Some(JsonValue::Object(obj)) = val_opt else {
        return Ok(None);
    };
    let mut fields = BTreeMap::new();
    for key in allowed_keys {
        if let Some(v) = obj.get(*key) {
            fields.insert((*key).to_string(), v.clone());
        }
    }
    Ok(Some((fields, ts)))
}

fn apply_appearance_fields_locally(
    storage: &Storage,
    remote_fields: &BTreeMap<String, JsonValue>,
) -> AppResult<()> {
    let mut prefs_obj = match storage.kv_get(HOST_NAMESPACE, KV_PREFERENCES)? {
        Some(JsonValue::Object(map)) => map,
        _ => {
            let mut m = JsonMap::new();
            m.insert("version".to_string(), JsonValue::from(1));
            m
        }
    };

    let prev_theme_ref = prefs_obj.get("activeThemeRef").cloned();
    let next_theme_ref = remote_fields.get("activeThemeRef").cloned();

    for key in APPEARANCE_ALLOWED_KEYS {
        if let Some(val) = remote_fields.get(*key) {
            prefs_obj.insert((*key).to_string(), val.clone());
        }
    }

    // Clear stale compiled boot theme caches whenever activeThemeRef changes.
    if next_theme_ref.is_some() && prev_theme_ref != next_theme_ref {
        prefs_obj.insert("bootThemeVars".to_string(), JsonValue::Null);
        prefs_obj.insert("bootThemeArtwork".to_string(), JsonValue::Null);
    }

    storage.kv_set(HOST_NAMESPACE, KV_PREFERENCES, &JsonValue::Object(prefs_obj))
}

fn apply_shortcuts_fields_locally(
    storage: &Storage,
    remote_fields: &BTreeMap<String, JsonValue>,
) -> AppResult<()> {
    let mut prefs_obj = match storage.kv_get(HOST_NAMESPACE, KV_PREFERENCES)? {
        Some(JsonValue::Object(map)) => map,
        _ => {
            let mut m = JsonMap::new();
            m.insert("version".to_string(), JsonValue::from(1));
            m
        }
    };

    for key in SHORTCUTS_ALLOWED_KEYS {
        if let Some(val) = remote_fields.get(*key) {
            prefs_obj.insert((*key).to_string(), val.clone());
        }
    }

    storage.kv_set(HOST_NAMESPACE, KV_PREFERENCES, &JsonValue::Object(prefs_obj))
}

fn load_local_cloud_ai_providers(storage: &Storage) -> AppResult<Vec<SyncedAiProviderRecord>> {
    storage.with_main_db(|conn| {
        let mut stmt = conn.prepare(
            "SELECT id, name, protocol, base_url, models_json, default_model,
                    enabled, mode, headers_json, timeout_secs, proxy_url, updated_at
             FROM ai_providers
             ORDER BY id ASC",
        )?;
        let mut rows = stmt.query([])?;
        let mut out = Vec::new();
        while let Some(row) = rows.next()? {
            let id: String = row.get(0)?;
            let name: String = row.get(1)?;
            let protocol: String = row.get(2)?;
            let base_url: String = row.get(3)?;
            let models_json: String = row.get(4)?;
            let models: Vec<String> = serde_json::from_str(&models_json).unwrap_or_default();
            let default_model: String = row.get(5)?;
            let enabled: bool = row.get::<_, i64>(6)? != 0;
            let mode: String = row.get(7)?;
            if is_local_ai_provider(&protocol, &base_url, &mode) {
                continue;
            }
            let headers_json: String = row.get(8)?;
            let headers: BTreeMap<String, String> =
                serde_json::from_str(&headers_json).unwrap_or_default();
            let timeout_secs: i64 = row.get(9)?;
            let proxy_url: Option<String> = row.get(10)?;
            let updated_at: i64 = row.get(11)?;

            out.push(SyncedAiProviderRecord {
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
            });
        }
        Ok(out)
    })
}

fn delete_cloud_ai_providers(storage: &Storage, provider_ids: &[String]) -> AppResult<()> {
    if provider_ids.is_empty() {
        return Ok(());
    }
    storage.with_main_db(|conn| {
        let tx = conn.transaction()?;
        for pid in provider_ids {
            let row: Option<(String, String, String)> = {
                let mut stmt = tx.prepare(
                    "SELECT protocol, base_url, mode FROM ai_providers WHERE id = ?1",
                )?;
                let mut rows = stmt.query(params![pid])?;
                if let Some(r) = rows.next()? {
                    Some((r.get(0)?, r.get(1)?, r.get(2)?))
                } else {
                    None
                }
            };
            if let Some((protocol, base_url, mode)) = row {
                if !is_local_ai_provider(&protocol, &base_url, &mode) {
                    tx.execute("DELETE FROM ai_providers WHERE id = ?1", params![pid])?;
                }
            }
        }
        tx.commit()?;
        Ok(())
    })
}

fn upsert_cloud_ai_providers(
    storage: &Storage,
    providers: &[SyncedAiProviderRecord],
    preserve_local_sensitive_fields: bool,
) -> AppResult<()> {
    storage.with_main_db(|conn| {
        let tx = conn.transaction()?;
        for p in providers {
            if is_local_ai_provider(&p.protocol, &p.base_url, &p.mode) {
                continue;
            }
            let mut effective_headers = p.headers.clone();
            let mut effective_proxy_url = p.proxy_url.clone();

            if preserve_local_sensitive_fields {
                let existing: Option<(String, Option<String>)> = {
                    let mut stmt = tx.prepare(
                        "SELECT headers_json, proxy_url FROM ai_providers WHERE id = ?1",
                    )?;
                    let mut rows = stmt.query(params![&p.id])?;
                    if let Some(r) = rows.next()? {
                        Some((r.get(0)?, r.get(1)?))
                    } else {
                        None
                    }
                };
                if let Some((existing_headers_json, existing_proxy)) = existing {
                    if let Ok(existing_headers) =
                        serde_json::from_str::<BTreeMap<String, String>>(&existing_headers_json)
                    {
                        for (k, v) in existing_headers {
                            if is_sensitive_ai_header(&k) && !effective_headers.contains_key(&k) {
                                effective_headers.insert(k, v);
                            }
                        }
                    }
                    if let Some(local_proxy) = existing_proxy {
                        let sanitized_local = sanitize_proxy_url_credentials(&local_proxy);
                        if !sanitized_local.is_empty()
                            && effective_proxy_url.as_deref() == Some(sanitized_local.as_str())
                        {
                            effective_proxy_url = Some(local_proxy);
                        }
                    }
                }
            }

            let models_json = serde_json::to_string(&p.models)?;
            let headers_json = serde_json::to_string(&effective_headers)?;
            tx.execute(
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
                    &p.id,
                    &p.name,
                    &p.protocol,
                    &p.base_url,
                    &models_json,
                    &p.default_model,
                    if p.enabled { 1 } else { 0 },
                    &p.mode,
                    &headers_json,
                    p.timeout_secs,
                    &effective_proxy_url,
                    p.updated_at,
                ],
            )?;
        }
        tx.commit()?;
        Ok(())
    })
}

fn providers_content_eq(a: &SyncedAiProviderRecord, b: &SyncedAiProviderRecord) -> bool {
    a.id == b.id
        && a.name == b.name
        && a.protocol == b.protocol
        && a.base_url == b.base_url
        && a.models == b.models
        && a.default_model == b.default_model
        && a.enabled == b.enabled
        && a.mode == b.mode
        && a.headers == b.headers
        && a.timeout_secs == b.timeout_secs
        && a.proxy_url == b.proxy_url
}

// -----------------------------------------------------------------------------
// Deterministic Section Hashing (excludes volatile timestamps)
// -----------------------------------------------------------------------------

fn extensions_kv_sha256(ext: &ExtensionsSection) -> String {
    let val = serde_json::json!({
        "sources": ext.sources,
        "disabledSkills": ext.disabled_skills,
        "railOrder": ext.rail_order,
    });
    canonical_json_sha256(&val)
}

fn extensions_installed_sha256(installed: &[SyncWorkspaceExtensionEntry]) -> String {
    let mut sorted = installed.to_vec();
    sorted.sort_by(|a, b| a.id.cmp(&b.id));
    let val = serde_json::to_value(&sorted).unwrap_or(JsonValue::Null);
    canonical_json_sha256(&val)
}

fn fields_sha256(fields: &BTreeMap<String, JsonValue>) -> String {
    let mut obj = JsonMap::with_capacity(fields.len());
    for (k, v) in fields {
        obj.insert(k.clone(), v.clone());
    }
    canonical_json_sha256(&JsonValue::Object(obj))
}

fn ai_providers_sha256(providers: &[SyncedAiProviderRecord]) -> String {
    let normalized: Vec<JsonValue> = providers
        .iter()
        .map(|p| {
            serde_json::json!({
                "id": p.id,
                "name": p.name,
                "protocol": p.protocol,
                "baseUrl": p.base_url,
                "models": p.models,
                "defaultModel": p.default_model,
                "enabled": p.enabled,
                "mode": p.mode,
                "headers": p.headers,
                "timeoutSecs": p.timeout_secs,
                "proxyUrl": p.proxy_url,
            })
        })
        .collect();
    canonical_json_sha256(&JsonValue::Array(normalized))
}

fn secrets_sha256(secrets: &BTreeMap<String, String>) -> String {
    let bytes = serde_json::to_vec(secrets).unwrap_or_default();
    sha256_hex(&bytes)
}
