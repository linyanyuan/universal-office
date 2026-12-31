pub mod crypto;
pub mod local_folder;
pub mod notes_codec;
pub mod plugin_kv_codec;
pub mod profile_codec;
pub mod s3;
pub mod webdav;

use std::collections::{HashMap, HashSet};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;

use chrono::{Local, Utc};
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{Map as JsonMap, Value as JsonValue};
use tracing::warn;
use uuid::Uuid;

use crate::error::{AppError, AppResult};
use crate::llm_proxy::LlmProxy;
use crate::secret_vault::SecretVault;
use crate::storage::Storage;
use crate::sync::crypto::E2eeMeta;
use crate::sync::local_folder::{LocalFolderAdapter, SYNC_META_DIR};
use crate::sync::notes_codec::{
    build_folder_path_map, decode_note_markdown_with_hints, encode_note_markdown,
    ensure_folder_for_rel_dir, folders_sha256, load_notes_state, note_content_sha256,
    remove_note_search_index, sanitize_filename, save_notes_state, sync_note_search_index,
    vault_lock_sha256, NotesPersistedState, SyncFolderRecord, SyncNoteRecord,
};
use crate::sync::plugin_kv_codec::{
    is_transient_kv_key, load_plugin_sync_policies, sync_all_plugin_kv, RemotePluginKvEntry,
};
use crate::sync::profile_codec::sync_workspace_profile;
use crate::sync::s3::S3Adapter;
use crate::sync::webdav::WebDavAdapter;

#[cfg(not(target_os = "android"))]
const SYNC_KEYRING_SERVICE: &str = "com.uoffice.universal-office";
const KEY_WEBDAV_PASSWORD: &str = "sync:webdav_password";
const KEY_S3_SECRET_KEY: &str = "sync:s3_secret_key";
const KEY_E2EE_PASSPHRASE: &str = "sync:e2ee_passphrase";

const ENTITY_TYPE_NOTE: &str = "note";
const ENTITY_TYPE_FOLDERS: &str = "folders";
const ENTITY_TYPE_VAULT_LOCK: &str = "vault_lock";
const HOST_META_RECONCILE_SUMMARY_KEY: &str = "sync.reconcile_summary.v1";
const HOST_META_RECONCILE_DISMISSED_SIG_KEY: &str = "sync.reconcile_dismissed_sig.v1";
const OVERSIZED_PLUGIN_WARNING_BYTES: u64 = 10 * 1024 * 1024;
const MAX_SYNC_LOGS: usize = 20;

fn compute_reconcile_signature(summary: &SyncReconcileSummary) -> Option<String> {
    if summary.missing_extensions.is_empty() && summary.remote_only_plugin_data.is_empty() {
        return None;
    }
    let mut ext_ids: Vec<&str> = summary
        .missing_extensions
        .iter()
        .map(|e| e.id.as_str())
        .collect();
    ext_ids.sort_unstable();
    ext_ids.dedup();

    let mut data_ids: Vec<&str> = summary
        .remote_only_plugin_data
        .iter()
        .map(|d| d.plugin_id.as_str())
        .collect();
    data_ids.sort_unstable();
    data_ids.dedup();

    let payload = serde_json::json!({
        "missingExtensions": ext_ids,
        "remoteOnlyPluginData": data_ids,
    });
    let bytes = serde_json::to_vec(&payload).unwrap_or_default();
    Some(crate::sync::notes_codec::sha256_hex(&bytes))
}

fn default_true() -> bool {
    true
}

fn default_enabled_plugin_data_ids() -> Vec<String> {
    vec![
        "com.uoffice.notes".to_string(),
        "com.uoffice.ledger".to_string(),
        "com.uoffice.todo".to_string(),
    ]
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncScopeConfig {
    #[serde(default = "default_true")]
    pub workspace_extensions: bool,
    #[serde(default = "default_true")]
    pub workspace_appearance: bool,
    #[serde(default = "default_true")]
    pub workspace_shortcuts: bool,
    #[serde(default = "default_true")]
    pub ai_providers: bool,
    #[serde(default = "default_true")]
    pub ai_secrets_e2ee: bool,
    #[serde(default = "default_enabled_plugin_data_ids")]
    pub enabled_plugin_data_ids: Vec<String>,
    #[serde(default)]
    pub disabled_plugin_data_ids: Vec<String>,
}

impl Default for SyncScopeConfig {
    fn default() -> Self {
        Self {
            workspace_extensions: true,
            workspace_appearance: true,
            workspace_shortcuts: true,
            ai_providers: true,
            ai_secrets_e2ee: true,
            enabled_plugin_data_ids: default_enabled_plugin_data_ids(),
            disabled_plugin_data_ids: Vec::new(),
        }
    }
}

pub fn is_plugin_data_enabled(scope: &SyncScopeConfig, plugin_id: &str) -> bool {
    if scope.disabled_plugin_data_ids.iter().any(|x| x == plugin_id) {
        return false;
    }
    if scope.enabled_plugin_data_ids.iter().any(|x| x == plugin_id) {
        return true;
    }
    if plugin_id.ends_with(".todo") {
        return true;
    }
    false
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncPluginStorageStat {
    pub plugin_id: String,
    pub key_count: usize,
    pub total_bytes: u64,
    pub sync_mode: String,
    pub oversized_warning: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncWorkspaceExtensionEntry {
    pub id: String,
    pub kind: String,
    pub name: String,
    pub version: String,
    pub enabled: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub source_url: Option<String>,
    #[serde(default)]
    pub platforms: Vec<String>,
    #[serde(default)]
    pub local_only: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRemotePluginDataSummary {
    pub plugin_id: String,
    pub key_count: usize,
    pub total_bytes: u64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncReconcileSummary {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub remote_device_name: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub updated_at: Option<i64>,
    #[serde(default)]
    pub missing_extensions: Vec<SyncWorkspaceExtensionEntry>,
    #[serde(default)]
    pub remote_only_plugin_data: Vec<SyncRemotePluginDataSummary>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum SyncProviderKind {
    None,
    Webdav,
    S3,
    LocalFolder,
}

impl SyncProviderKind {
    pub fn as_str(&self) -> &'static str {
        match self {
            SyncProviderKind::None => "none",
            SyncProviderKind::Webdav => "webdav",
            SyncProviderKind::S3 => "s3",
            SyncProviderKind::LocalFolder => "local_folder",
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WebDavSyncConfig {
    pub url: String,
    pub username: String,
    pub remote_path: String,
    pub concurrency: u32,
}

impl Default for WebDavSyncConfig {
    fn default() -> Self {
        Self {
            url: String::new(),
            username: String::new(),
            remote_path: "/UniversalOffice".to_string(),
            concurrency: 2,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct S3SyncConfig {
    pub endpoint: String,
    pub region: String,
    pub bucket: String,
    pub access_key_id: String,
    pub prefix: String,
    pub force_path_style: bool,
}

impl Default for S3SyncConfig {
    fn default() -> Self {
        Self {
            endpoint: String::new(),
            region: "us-east-1".to_string(),
            bucket: String::new(),
            access_key_id: String::new(),
            prefix: "uoffice".to_string(),
            force_path_style: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LocalFolderSyncConfig {
    pub path: String,
    pub export_readable_markdown: bool,
}

impl Default for LocalFolderSyncConfig {
    fn default() -> Self {
        Self {
            path: String::new(),
            export_readable_markdown: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncConfigView {
    pub enabled: bool,
    pub provider: SyncProviderKind,
    pub auto_sync: bool,
    #[serde(default = "default_true")]
    pub sync_on_change: bool,
    pub interval_mins: u32,
    pub e2ee_enabled: bool,
    pub has_webdav_password: bool,
    pub has_s3_secret: bool,
    pub has_e2ee_passphrase: bool,
    pub device_id: String,
    pub device_name: String,
    pub webdav: WebDavSyncConfig,
    pub s3: S3SyncConfig,
    pub local_folder: LocalFolderSyncConfig,
    #[serde(default)]
    pub scope: SyncScopeConfig,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncConfigInput {
    pub enabled: bool,
    pub provider: SyncProviderKind,
    pub auto_sync: bool,
    #[serde(default = "default_true")]
    pub sync_on_change: bool,
    pub interval_mins: u32,
    pub e2ee_enabled: bool,
    pub device_name: Option<String>,
    pub webdav: WebDavSyncConfig,
    pub s3: S3SyncConfig,
    pub local_folder: LocalFolderSyncConfig,
    pub webdav_password: Option<String>,
    pub clear_webdav_password: Option<bool>,
    pub s3_secret_key: Option<String>,
    pub clear_s3_secret_key: Option<bool>,
    pub e2ee_passphrase: Option<String>,
    pub clear_e2ee_passphrase: Option<bool>,
    #[serde(default)]
    pub scope: Option<SyncScopeConfig>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncTestResult {
    pub ok: bool,
    pub latency_ms: u64,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRunResult {
    pub ok: bool,
    pub provider: String,
    pub uploaded: usize,
    pub downloaded: usize,
    pub deleted: usize,
    pub conflicts: usize,
    pub skipped: usize,
    pub duration_ms: u64,
    pub timestamp: i64,
    pub message: String,
    pub conflict_titles: Vec<String>,
    #[serde(default)]
    pub local_changed: bool,
    #[serde(default)]
    pub changed_plugin_ids: Vec<String>,
    #[serde(default)]
    pub profile_changed: bool,
    #[serde(default)]
    pub ai_providers_changed: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub reconcile: Option<SyncReconcileSummary>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncStatusView {
    pub syncing: bool,
    pub last_sync_at: Option<i64>,
    pub last_result: Option<SyncRunResult>,
    pub history: Vec<SyncRunResult>,
}

/// Persisted in SQLite `sync_config` table (NEVER holds secrets).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StoredSyncConfig {
    pub(crate) enabled: bool,
    pub(crate) provider: SyncProviderKind,
    pub(crate) auto_sync: bool,
    #[serde(default = "default_true")]
    pub(crate) sync_on_change: bool,
    pub(crate) interval_mins: u32,
    pub(crate) e2ee_enabled: bool,
    pub(crate) device_id: String,
    pub(crate) device_name: String,
    pub(crate) webdav: WebDavSyncConfig,
    pub(crate) s3: S3SyncConfig,
    pub(crate) local_folder: LocalFolderSyncConfig,
    #[serde(default)]
    pub(crate) scope: SyncScopeConfig,
}

impl StoredSyncConfig {
    fn default_with_device(device_id: String) -> Self {
        Self {
            enabled: false,
            provider: SyncProviderKind::None,
            auto_sync: false,
            sync_on_change: true,
            interval_mins: 15,
            e2ee_enabled: false,
            device_id,
            device_name: default_device_name(),
            webdav: WebDavSyncConfig::default(),
            s3: S3SyncConfig::default(),
            local_folder: LocalFolderSyncConfig::default(),
            scope: SyncScopeConfig::default(),
        }
    }

    fn target_fingerprint(&self) -> String {
        match self.provider {
            SyncProviderKind::None => "none".to_string(),
            SyncProviderKind::Webdav => format!(
                "webdav|{}|{}|{}|{}",
                self.webdav.url.trim(),
                self.webdav.username.trim(),
                self.webdav.remote_path.trim(),
                self.e2ee_enabled
            ),
            SyncProviderKind::S3 => format!(
                "s3|{}|{}|{}|{}|{}|{}",
                self.s3.endpoint.trim(),
                self.s3.region.trim(),
                self.s3.bucket.trim(),
                self.s3.prefix.trim(),
                self.s3.force_path_style,
                self.e2ee_enabled
            ),
            SyncProviderKind::LocalFolder => format!(
                "local_folder|{}|{}|{}",
                self.local_folder.path.trim(),
                self.local_folder.export_readable_markdown,
                self.e2ee_enabled
            ),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemoteNoteEntry {
    id: String,
    rev: i64,
    sha256: String,
    updated_at: i64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    deleted_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    rel_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RemoteManifest {
    pub(crate) version: u32,
    pub(crate) updated_at: i64,
    pub(crate) device_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) folders_sha256: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) folders_updated_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) vault_lock_sha256: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub(crate) vault_lock_updated_at: Option<i64>,
    #[serde(default)]
    notes: HashMap<String, RemoteNoteEntry>,
    #[serde(default, skip_serializing_if = "HashMap::is_empty")]
    pub(crate) plugin_kv: HashMap<String, HashMap<String, RemotePluginKvEntry>>,
}

impl RemoteManifest {
    fn new(device_id: &str) -> Self {
        Self {
            version: 1,
            updated_at: Utc::now().timestamp_millis(),
            device_id: device_id.to_string(),
            folders_sha256: None,
            folders_updated_at: None,
            vault_lock_sha256: None,
            vault_lock_updated_at: None,
            notes: HashMap::new(),
            plugin_kv: HashMap::new(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct BaseEntityRow {
    pub(crate) rev: i64,
    pub(crate) sha256: String,
    pub(crate) updated_at: i64,
    pub(crate) deleted_at: Option<i64>,
    pub(crate) remote_etag: Option<String>,
}

pub(crate) enum SyncRemote {
    WebDav(WebDavAdapter),
    S3(S3Adapter),
    LocalFolder(LocalFolderAdapter),
}

impl SyncRemote {
    async fn test_connection(&self) -> AppResult<SyncTestResult> {
        match self {
            SyncRemote::WebDav(a) => a.test_connection().await,
            SyncRemote::S3(a) => a.test_connection().await,
            SyncRemote::LocalFolder(a) => a.test_connection(),
        }
    }

    pub(crate) async fn get_bytes(&self, rel_path: &str) -> AppResult<Option<Vec<u8>>> {
        match self {
            SyncRemote::WebDav(a) => a.get_bytes(rel_path).await,
            SyncRemote::S3(a) => a.get_bytes(rel_path).await,
            SyncRemote::LocalFolder(a) => a.get_bytes(rel_path),
        }
    }

    pub(crate) async fn put_bytes(&self, rel_path: &str, data: &[u8]) -> AppResult<Option<String>> {
        match self {
            SyncRemote::WebDav(a) => a.put_bytes(rel_path, data).await,
            SyncRemote::S3(a) => a.put_bytes(rel_path, data).await,
            SyncRemote::LocalFolder(a) => a.put_bytes(rel_path, data),
        }
    }

    pub(crate) async fn delete(&self, rel_path: &str) -> AppResult<()> {
        match self {
            SyncRemote::WebDav(a) => a.delete(rel_path).await,
            SyncRemote::S3(a) => a.delete(rel_path).await,
            SyncRemote::LocalFolder(a) => a.delete(rel_path),
        }
    }

    fn is_readable_markdown_mode(&self, e2ee_enabled: bool) -> bool {
        match self {
            SyncRemote::LocalFolder(a) => a.export_readable_markdown() && !e2ee_enabled,
            _ => false,
        }
    }

    pub(crate) fn meta_prefix(&self, e2ee_enabled: bool) -> &'static str {
        match self {
            SyncRemote::LocalFolder(a) => {
                if a.export_readable_markdown() && !e2ee_enabled {
                    SYNC_META_DIR
                } else {
                    ".uoffice-sync/meta"
                }
            }
            _ => "meta",
        }
    }

    pub(crate) fn workspace_profile_path(&self, e2ee_enabled: bool) -> String {
        format!("{}/workspace-profile.json", self.meta_prefix(e2ee_enabled))
    }

    pub(crate) fn ai_secrets_path(&self, e2ee_enabled: bool) -> String {
        format!("{}/ai-secrets.uoe1", self.meta_prefix(e2ee_enabled))
    }

    pub(crate) fn plugin_kv_object_path(&self, plugin_id: &str, key_hash: &str) -> String {
        match self {
            SyncRemote::LocalFolder(_) => {
                format!("{SYNC_META_DIR}/plugins/{plugin_id}/kv/{key_hash}.json")
            }
            _ => format!("plugins/{plugin_id}/kv/{key_hash}.json"),
        }
    }

    fn e2ee_meta_path(&self) -> &'static str {
        match self {
            SyncRemote::LocalFolder(_) => ".uoffice-sync/meta/e2ee.json",
            _ => "meta/e2ee.json",
        }
    }

    fn note_object_path(&self, note_id: &str, e2ee_enabled: bool) -> String {
        let ext = if e2ee_enabled { "bin" } else { "json" };
        match self {
            SyncRemote::LocalFolder(_) => format!("{SYNC_META_DIR}/notes/{note_id}.{ext}"),
            _ => format!("notes/{note_id}.{ext}"),
        }
    }
}

struct SyncingGuard {
    flag: Arc<AtomicBool>,
}

impl Drop for SyncingGuard {
    fn drop(&mut self) {
        self.flag.store(false, Ordering::SeqCst);
    }
}

#[derive(Debug)]
pub struct SyncEngine {
    storage: Arc<Storage>,
    llm: Option<Arc<LlmProxy>>,
    syncing: Arc<AtomicBool>,
    fallback_secrets: Mutex<HashMap<String, String>>,
    #[allow(dead_code)]
    secret_vault: Arc<SecretVault>,
    use_os_keyring: bool,
}

impl SyncEngine {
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
        Self::with_llm(storage, secret_vault, use_os_keyring, None)
    }

    pub fn with_llm(
        storage: Arc<Storage>,
        secret_vault: Arc<SecretVault>,
        use_os_keyring: bool,
        llm: Option<Arc<LlmProxy>>,
    ) -> AppResult<Self> {
        Ok(Self {
            storage,
            llm,
            syncing: Arc::new(AtomicBool::new(false)),
            fallback_secrets: Mutex::new(HashMap::new()),
            secret_vault,
            use_os_keyring,
        })
    }

    pub fn get_config(&self) -> AppResult<SyncConfigView> {
        let cfg = self.load_or_init_config()?;
        Ok(self.to_config_view(&cfg))
    }

    pub fn save_config(&self, input: SyncConfigInput) -> AppResult<SyncConfigView> {
        let prev = self.load_or_init_config()?;
        let prev_fp = prev.target_fingerprint();

        let device_name = input
            .device_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .unwrap_or_else(|| prev.device_name.clone());

        let mut webdav = input.webdav;
        webdav.url = webdav.url.trim().to_string();
        webdav.username = webdav.username.trim().to_string();
        webdav.remote_path = if webdav.remote_path.trim().is_empty() {
            "/UniversalOffice".to_string()
        } else {
            webdav.remote_path.trim().to_string()
        };
        webdav.concurrency = if webdav.concurrency == 0 {
            2
        } else {
            webdav.concurrency.clamp(1, 8)
        };

        let mut s3 = input.s3;
        s3.endpoint = s3.endpoint.trim().to_string();
        s3.region = if s3.region.trim().is_empty() {
            "us-east-1".to_string()
        } else {
            s3.region.trim().to_string()
        };
        s3.bucket = s3.bucket.trim().to_string();
        s3.access_key_id = s3.access_key_id.trim().to_string();
        s3.prefix = s3.prefix.trim().to_string();

        let mut local_folder = input.local_folder;
        local_folder.path = local_folder.path.trim().to_string();

        let scope = input.scope.unwrap_or_else(|| prev.scope.clone());

        let next = StoredSyncConfig {
            enabled: input.enabled,
            provider: input.provider,
            auto_sync: input.auto_sync,
            sync_on_change: input.sync_on_change,
            interval_mins: input.interval_mins.clamp(1, 1440),
            e2ee_enabled: input.e2ee_enabled,
            device_id: prev.device_id.clone(),
            device_name,
            webdav,
            s3,
            local_folder,
            scope,
        };

        // Update secrets in OS keyring (or in-memory fallback in tests); NEVER store in SQLite.
        self.apply_secret_update(
            KEY_WEBDAV_PASSWORD,
            input.webdav_password.as_deref(),
            input.clear_webdav_password.unwrap_or(false),
        )?;
        self.apply_secret_update(
            KEY_S3_SECRET_KEY,
            input.s3_secret_key.as_deref(),
            input.clear_s3_secret_key.unwrap_or(false),
        )?;
        self.apply_secret_update(
            KEY_E2EE_PASSPHRASE,
            input.e2ee_passphrase.as_deref(),
            input.clear_e2ee_passphrase.unwrap_or(false),
        )?;

        self.persist_config(&next)?;

        // Reset entity sync base if the target remote identity changed so stale tombstones from
        // another remote cannot accidentally delete notes on the new target.
        if prev_fp != next.target_fingerprint() {
            self.clear_sync_entities()?;
        }

        Ok(self.to_config_view(&next))
    }

    pub async fn test_connection(&self, input: Option<SyncConfigInput>) -> AppResult<SyncTestResult> {
        let (cfg, webdav_pw, s3_secret, e2ee_pass) = if let Some(inp) = input {
            let stored = self.load_or_init_config()?;
            let temp_cfg = StoredSyncConfig {
                enabled: inp.enabled,
                provider: inp.provider,
                auto_sync: inp.auto_sync,
                sync_on_change: inp.sync_on_change,
                interval_mins: inp.interval_mins.clamp(1, 1440),
                e2ee_enabled: inp.e2ee_enabled,
                device_id: stored.device_id,
                device_name: inp.device_name.unwrap_or(stored.device_name),
                webdav: inp.webdav,
                s3: inp.s3,
                local_folder: inp.local_folder,
                scope: inp.scope.unwrap_or(stored.scope),
            };
            let wp = self.resolve_effective_secret(
                KEY_WEBDAV_PASSWORD,
                inp.webdav_password.as_deref(),
                inp.clear_webdav_password.unwrap_or(false),
            )?;
            let s3s = self.resolve_effective_secret(
                KEY_S3_SECRET_KEY,
                inp.s3_secret_key.as_deref(),
                inp.clear_s3_secret_key.unwrap_or(false),
            )?;
            let e2p = self.resolve_effective_secret(
                KEY_E2EE_PASSPHRASE,
                inp.e2ee_passphrase.as_deref(),
                inp.clear_e2ee_passphrase.unwrap_or(false),
            )?;
            (temp_cfg, wp, s3s, e2p)
        } else {
            let stored = self.load_or_init_config()?;
            let wp = self.load_secret(KEY_WEBDAV_PASSWORD)?;
            let s3s = self.load_secret(KEY_S3_SECRET_KEY)?;
            let e2p = self.load_secret(KEY_E2EE_PASSPHRASE)?;
            (stored, wp, s3s, e2p)
        };

        if cfg.provider == SyncProviderKind::None {
            return Ok(SyncTestResult {
                ok: false,
                latency_ms: 0,
                message: "请先选择同步方式（WebDAV、S3 或本地同步文件夹）".to_string(),
            });
        }

        let remote = self.build_remote(&cfg, webdav_pw, s3_secret)?;
        let mut res = remote.test_connection().await?;
        if res.ok && cfg.e2ee_enabled {
            let pass = e2ee_pass.unwrap_or_default();
            if pass.is_empty() {
                res.ok = false;
                res.message = "已启用端到端加密，但尚未填写加密口令".to_string();
                return Ok(res);
            }
            if let Some(meta_bytes) = remote.get_bytes(remote.e2ee_meta_path()).await? {
                let meta: E2eeMeta = serde_json::from_slice(&meta_bytes)?;
                if let Err(err) = crypto::verify_and_derive_key(&meta, &pass) {
                    res.ok = false;
                    res.message = err
                        .detail()
                        .unwrap_or("端到端加密口令不正确，无法解密远端数据")
                        .to_string();
                }
            }
        }
        Ok(res)
    }

    pub fn get_status(&self) -> AppResult<SyncStatusView> {
        let history = self.load_sync_logs()?;
        let last_result = history.first().cloned();
        let last_sync_at = last_result.as_ref().map(|r| r.timestamp);
        Ok(SyncStatusView {
            syncing: self.syncing.load(Ordering::SeqCst),
            last_sync_at,
            last_result,
            history,
        })
    }

    pub fn list_plugin_storage_stats(&self) -> AppResult<Vec<SyncPluginStorageStat>> {
        let namespaces = self.storage.kv_namespace_stats()?;
        let policies = load_plugin_sync_policies(&self.storage).unwrap_or_default();
        let mut stats = Vec::new();
        for (ns, _, _) in namespaces {
            if ns == "com.uoffice.host" {
                continue;
            }
            let policy = policies.get(&ns);
            let rows = self.storage.kv_list_namespace(&ns)?;
            let mut key_count = 0usize;
            let mut total_bytes = 0u64;
            for (key, value_json, _) in rows {
                if is_transient_kv_key(&key)
                    || policy.map(|p| p.is_key_excluded(&key)).unwrap_or(false)
                {
                    continue;
                }
                key_count += 1;
                total_bytes = total_bytes.saturating_add(value_json.len() as u64);
            }
            if key_count == 0 {
                continue;
            }
            let sync_mode = if policy.map(|p| !p.syncable).unwrap_or(false) {
                "local_only".to_string()
            } else {
                match ns.as_str() {
                    "com.uoffice.notes" | "com.uoffice.ledger" | "com.uoffice.official-doc" => {
                        "fine_grained".to_string()
                    }
                    _ => "generic_kv".to_string(),
                }
            };
            stats.push(SyncPluginStorageStat {
                plugin_id: ns,
                key_count,
                total_bytes,
                sync_mode,
                oversized_warning: total_bytes > OVERSIZED_PLUGIN_WARNING_BYTES,
            });
        }
        stats.sort_by(|a, b| a.plugin_id.cmp(&b.plugin_id));
        Ok(stats)
    }

    pub fn get_reconcile_summary(&self) -> AppResult<SyncReconcileSummary> {
        self.storage.with_main_db(|conn| {
            let raw: Option<String> = conn
                .query_row(
                    "SELECT value FROM host_meta WHERE key = ?1",
                    params![HOST_META_RECONCILE_SUMMARY_KEY],
                    |row| row.get(0),
                )
                .optional()?;
            let summary: SyncReconcileSummary = match raw {
                Some(text) => serde_json::from_str(&text).unwrap_or_default(),
                None => return Ok(SyncReconcileSummary::default()),
            };
            let Some(current_sig) = compute_reconcile_signature(&summary) else {
                return Ok(SyncReconcileSummary::default());
            };
            let dismissed_sig: Option<String> = conn
                .query_row(
                    "SELECT value FROM host_meta WHERE key = ?1",
                    params![HOST_META_RECONCILE_DISMISSED_SIG_KEY],
                    |row| row.get(0),
                )
                .optional()?;
            if dismissed_sig.as_deref() == Some(current_sig.as_str()) {
                return Ok(SyncReconcileSummary::default());
            }
            Ok(summary)
        })
    }

    pub fn dismiss_reconcile(&self) -> AppResult<()> {
        self.storage.with_main_db(|conn| {
            let raw: Option<String> = conn
                .query_row(
                    "SELECT value FROM host_meta WHERE key = ?1",
                    params![HOST_META_RECONCILE_SUMMARY_KEY],
                    |row| row.get(0),
                )
                .optional()?;
            if let Some(text) = raw {
                if let Ok(summary) = serde_json::from_str::<SyncReconcileSummary>(&text) {
                    if let Some(sig) = compute_reconcile_signature(&summary) {
                        conn.execute(
                            "INSERT INTO host_meta (key, value) VALUES (?1, ?2)
                             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                            params![HOST_META_RECONCILE_DISMISSED_SIG_KEY, sig],
                        )?;
                    }
                }
            }
            conn.execute(
                "DELETE FROM host_meta WHERE key = ?1",
                params![HOST_META_RECONCILE_SUMMARY_KEY],
            )?;
            Ok(())
        })
    }

    fn save_reconcile_summary(
        &self,
        summary: &SyncReconcileSummary,
    ) -> AppResult<SyncReconcileSummary> {
        let new_sig = compute_reconcile_signature(summary);
        self.storage.with_main_db(|conn| {
            let dismissed_sig: Option<String> = conn
                .query_row(
                    "SELECT value FROM host_meta WHERE key = ?1",
                    params![HOST_META_RECONCILE_DISMISSED_SIG_KEY],
                    |row| row.get(0),
                )
                .optional()?;

            match new_sig {
                None => {
                    conn.execute(
                        "DELETE FROM host_meta WHERE key = ?1",
                        params![HOST_META_RECONCILE_DISMISSED_SIG_KEY],
                    )?;
                    conn.execute(
                        "DELETE FROM host_meta WHERE key = ?1",
                        params![HOST_META_RECONCILE_SUMMARY_KEY],
                    )?;
                    Ok(SyncReconcileSummary::default())
                }
                Some(ref sig) if dismissed_sig.as_deref() == Some(sig.as_str()) => {
                    conn.execute(
                        "DELETE FROM host_meta WHERE key = ?1",
                        params![HOST_META_RECONCILE_SUMMARY_KEY],
                    )?;
                    Ok(SyncReconcileSummary::default())
                }
                Some(_) => {
                    if dismissed_sig.is_some() {
                        conn.execute(
                            "DELETE FROM host_meta WHERE key = ?1",
                            params![HOST_META_RECONCILE_DISMISSED_SIG_KEY],
                        )?;
                    }
                    let json = serde_json::to_string(summary)?;
                    conn.execute(
                        "INSERT INTO host_meta (key, value) VALUES (?1, ?2)
                         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                        params![HOST_META_RECONCILE_SUMMARY_KEY, json],
                    )?;
                    Ok(summary.clone())
                }
            }
        })
    }

    pub async fn run_now(&self) -> AppResult<SyncRunResult> {
        if self
            .syncing
            .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
            .is_err()
        {
            return Err(AppError::Validation("同步正在进行中，请稍候".into()));
        }
        let _guard = SyncingGuard {
            flag: Arc::clone(&self.syncing),
        };

        let started = Instant::now();
        let cfg = self.load_or_init_config()?;
        if !cfg.enabled || cfg.provider == SyncProviderKind::None {
            return Err(AppError::Validation(
                "尚未启用同步或未配置同步目标，请先在同步设置中完成配置".into(),
            ));
        }

        let provider_label = cfg.provider.as_str().to_string();
        match self.execute_sync(&cfg, started).await {
            Ok(result) => {
                self.record_sync_log(&result)?;
                Ok(result)
            }
            Err(err) => {
                let fail_result = SyncRunResult {
                    ok: false,
                    provider: provider_label,
                    uploaded: 0,
                    downloaded: 0,
                    deleted: 0,
                    conflicts: 0,
                    skipped: 0,
                    duration_ms: started.elapsed().as_millis() as u64,
                    timestamp: Utc::now().timestamp_millis(),
                    message: err
                        .detail()
                        .map(ToString::to_string)
                        .unwrap_or_else(|| err.to_string()),
                    conflict_titles: Vec::new(),
                    local_changed: false,
                    changed_plugin_ids: Vec::new(),
                    profile_changed: false,
                    ai_providers_changed: false,
                    reconcile: None,
                };
                let _ = self.record_sync_log(&fail_result);
                Err(err)
            }
        }
    }

    async fn execute_sync(
        &self,
        cfg: &StoredSyncConfig,
        started: Instant,
    ) -> AppResult<SyncRunResult> {
        let webdav_pw = self.load_secret(KEY_WEBDAV_PASSWORD)?;
        let s3_secret = self.load_secret(KEY_S3_SECRET_KEY)?;
        let e2ee_pass = self.load_secret(KEY_E2EE_PASSPHRASE)?;

        let remote = self.build_remote(cfg, webdav_pw, s3_secret)?;
        let readable_md_mode = remote.is_readable_markdown_mode(cfg.e2ee_enabled);

        // 1. Verify or initialize E2EE metadata on remote.
        let e2ee_key = self
            .prepare_e2ee_key(&remote, cfg.e2ee_enabled, e2ee_pass.as_deref())
            .await?;

        let meta_prefix = remote.meta_prefix(cfg.e2ee_enabled);
        let manifest_path = format!("{meta_prefix}/manifest.json");
        let folders_path = format!("{meta_prefix}/folders.json");
        let vault_lock_path = format!("{meta_prefix}/vault_lock.json");

        // 2. Load Base (SQLite sync_entities), Local (notes.state.v2), and Remote (manifest.json).
        let base_entities = self.load_base_entities()?;
        let mut local_state = load_notes_state(&self.storage)?;

        let (mut remote_manifest, remote_manifest_existed) =
            match remote.get_bytes(&manifest_path).await? {
                Some(raw) => {
                    let plain = decode_payload(&raw, e2ee_key.as_ref())?;
                    let parsed: RemoteManifest = serde_json::from_slice(&plain)?;
                    (parsed, true)
                }
                None => (RemoteManifest::new(&cfg.device_id), false),
            };
        let initial_manifest_snapshot = if remote_manifest_existed {
            Some(remote_manifest.clone())
        } else {
            None
        };

        let mut uploaded = 0usize;
        let mut downloaded = 0usize;
        let mut deleted = 0usize;
        let mut conflicts = 0usize;
        let mut skipped = 0usize;
        let mut conflict_titles: Vec<String> = Vec::new();
        let mut local_state_dirty = false;
        let mut remote_manifest_dirty = !remote_manifest_existed;
        let mut touched_search_notes: Vec<SyncNoteRecord> = Vec::new();
        let mut removed_search_ids: Vec<String> = Vec::new();
        let mut next_base_entities: HashMap<(String, String), BaseEntityRow> = HashMap::new();
        let now_ms = Utc::now().timestamp_millis();

        let notes_sync_enabled = is_plugin_data_enabled(&cfg.scope, "com.uoffice.notes");

        if notes_sync_enabled {
        // 3. Sync folders first so folder paths are accurate when exporting/importing notes.
        let (folders_changed_local, folders_changed_remote, mut next_folders_sha) = self
            .sync_folders(
                &remote,
                &folders_path,
                e2ee_key.as_ref(),
                &mut local_state,
                &mut remote_manifest,
                base_entities.get(&(ENTITY_TYPE_FOLDERS.to_string(), "all".to_string())),
            )
            .await?;
        if folders_changed_local {
            local_state_dirty = true;
        }
        if folders_changed_remote {
            remote_manifest_dirty = true;
        }

        // 4. Sync vaultLock metadata (required so private notes can be unlocked across devices).
        let (vault_changed_local, vault_changed_remote, next_vault_sha) = self
            .sync_vault_lock(
                &remote,
                &vault_lock_path,
                e2ee_key.as_ref(),
                &mut local_state,
                &mut remote_manifest,
                base_entities.get(&(ENTITY_TYPE_VAULT_LOCK.to_string(), "default".to_string())),
            )
            .await?;
        if vault_changed_local {
            local_state_dirty = true;
        }
        if vault_changed_remote {
            remote_manifest_dirty = true;
        }

        // 5. If LocalFolder readable markdown mode, scan `.md` files on disk so external edits,
        //    additions, and deletions (e.g. via Syncthing or external editors) are merged!
        //    IMPORTANT: Do NOT mutate `local_state.folders` during scanning; only recreate folders
        //    from `rel_dir` in Step 6 if an active (non-trashed) remote note is actually adopted.
        let mut scanned_notes_cache: HashMap<String, (SyncNoteRecord, String)> = HashMap::new();
        let default_folder_id_for_md = local_state
            .folders
            .first()
            .map(|f| f.id.clone())
            .unwrap_or_else(|| "default".to_string());
        if readable_md_mode {
            if let SyncRemote::LocalFolder(ref folder_adapter) = remote {
                let existing_path_to_id: HashMap<String, String> =
                    build_folder_path_map(&local_state.folders)
                        .into_iter()
                        .map(|(fid, rel)| (rel.to_ascii_lowercase(), fid))
                        .collect();
                let scanned = folder_adapter.scan_markdown_files()?;
                let mut seen_ids = HashSet::new();

                for file in scanned {
                    let rel_dir = file
                        .rel_path
                        .rsplit_once('/')
                        .map(|(d, _)| d)
                        .unwrap_or("");
                    let fallback_fid = if rel_dir.is_empty() || rel_dir == "_trash" {
                        default_folder_id_for_md.clone()
                    } else {
                        existing_path_to_id
                            .get(&rel_dir.to_ascii_lowercase())
                            .cloned()
                            .unwrap_or_default()
                    };
                    let Ok(mut decoded) = decode_note_markdown_with_hints(
                        &file.content,
                        &fallback_fid,
                        Some(&file.rel_path),
                        Some(file.mtime_ms),
                    ) else {
                        continue;
                    };
                    if rel_dir == "_trash" {
                        decoded.trashed = true;
                    }
                    let sha = note_content_sha256(&decoded);
                    let id = decoded.id.clone();
                    seen_ids.insert(id.clone());

                    let needs_manifest_refresh = match remote_manifest.notes.get(&id) {
                        Some(existing) => {
                            existing.deleted_at.is_some()
                                || existing.sha256 != sha
                                || existing.rel_path.as_deref() != Some(file.rel_path.as_str())
                        }
                        None => true,
                    };
                    if needs_manifest_refresh {
                        let next_rev = remote_manifest
                            .notes
                            .get(&id)
                            .map(|e| e.rev + 1)
                            .unwrap_or(1);
                        remote_manifest.notes.insert(
                            id.clone(),
                            RemoteNoteEntry {
                                id: id.clone(),
                                rev: next_rev,
                                sha256: sha,
                                updated_at: decoded.updated_at.max(file.mtime_ms),
                                deleted_at: None,
                                rel_path: Some(file.rel_path.clone()),
                            },
                        );
                        remote_manifest_dirty = true;
                    }
                    scanned_notes_cache.insert(id, (decoded, file.rel_path));
                }

                // Any live manifest note whose `.md` file disappeared externally is treated as deleted.
                let now_ms = Utc::now().timestamp_millis();
                for (id, entry) in remote_manifest.notes.iter_mut() {
                    if entry.deleted_at.is_none() && !seen_ids.contains(id) {
                        entry.deleted_at = Some(now_ms);
                        entry.rev += 1;
                        entry.updated_at = now_ms;
                        remote_manifest_dirty = true;
                    }
                }
            }
        }

        // 6. Build note maps for 3-way diff.
        let mut local_notes_map: HashMap<String, SyncNoteRecord> = local_state
            .notes
            .iter()
            .cloned()
            .map(|n| (n.id.clone(), n))
            .collect();

        let mut all_note_ids: HashSet<String> = HashSet::new();
        for id in local_notes_map.keys() {
            all_note_ids.insert(id.clone());
        }
        for id in remote_manifest.notes.keys() {
            all_note_ids.insert(id.clone());
        }
        for (etype, eid) in base_entities.keys() {
            if etype == ENTITY_TYPE_NOTE {
                all_note_ids.insert(eid.clone());
            }
        }

        let mut sorted_ids: Vec<String> = all_note_ids.into_iter().collect();
        sorted_ids.sort();

        // Track occupied readable `.md` paths (case-insensitive) to avoid filename collisions.
        let mut occupied_md_paths: HashMap<String, String> = HashMap::new();
        if readable_md_mode {
            for (id, entry) in &remote_manifest.notes {
                if entry.deleted_at.is_none() {
                    if let Some(ref p) = entry.rel_path {
                        occupied_md_paths.insert(p.to_ascii_lowercase(), id.clone());
                    }
                }
            }
        }

        let folder_paths = build_folder_path_map(&local_state.folders);

        for note_id in sorted_ids {
            let base = base_entities.get(&(ENTITY_TYPE_NOTE.to_string(), note_id.clone()));
            let base_live = base.filter(|b| b.deleted_at.is_none());

            let local_opt = local_notes_map.get(&note_id).cloned();
            let remote_entry_opt = remote_manifest.notes.get(&note_id).cloned();
            let remote_live = remote_entry_opt.as_ref().filter(|r| r.deleted_at.is_none());
            let remote_deleted = remote_entry_opt
                .as_ref()
                .map(|r| r.deleted_at.is_some())
                .unwrap_or(false);

            match (local_opt, remote_live) {
                // Case A: Both Local and Remote have a live version.
                (Some(mut local_note), Some(remote_entry)) => {
                    local_note.enforce_private_invariant();
                    let local_sha = note_content_sha256(&local_note);

                    if local_sha == remote_entry.sha256 {
                        skipped += 1;
                        next_base_entities.insert(
                            (ENTITY_TYPE_NOTE.to_string(), note_id.clone()),
                            BaseEntityRow {
                                rev: remote_entry.rev,
                                sha256: local_sha,
                                updated_at: local_note.updated_at,
                                deleted_at: None,
                                remote_etag: base.and_then(|b| b.remote_etag.clone()),
                            },
                        );
                        continue;
                    }

                    let (local_changed, remote_changed) = match base_live {
                        Some(b) => (local_sha != b.sha256, remote_entry.sha256 != b.sha256),
                        None => (true, true), // Both independently created same ID with different content
                    };

                    if local_changed && !remote_changed {
                        // Upload local version.
                        let (new_rel_path, etag) = self
                            .upload_note(
                                &remote,
                                &local_note,
                                &folder_paths,
                                readable_md_mode,
                                e2ee_key.as_ref(),
                                remote_entry.rel_path.as_deref(),
                                &mut occupied_md_paths,
                            )
                            .await?;
                        let next_rev = remote_entry.rev + 1;
                        remote_manifest.notes.insert(
                            note_id.clone(),
                            RemoteNoteEntry {
                                id: note_id.clone(),
                                rev: next_rev,
                                sha256: local_sha.clone(),
                                updated_at: local_note.updated_at,
                                deleted_at: None,
                                rel_path: Some(new_rel_path),
                            },
                        );
                        next_base_entities.insert(
                            (ENTITY_TYPE_NOTE.to_string(), note_id.clone()),
                            BaseEntityRow {
                                rev: next_rev,
                                sha256: local_sha,
                                updated_at: local_note.updated_at,
                                deleted_at: None,
                                remote_etag: etag,
                            },
                        );
                        uploaded += 1;
                        remote_manifest_dirty = true;
                    } else if !local_changed && remote_changed {
                        // Download remote version.
                        if let Some(mut downloaded_note) = self
                            .download_note(
                                &remote,
                                remote_entry,
                                readable_md_mode,
                                e2ee_key.as_ref(),
                                &scanned_notes_cache,
                            )
                            .await?
                        {
                            downloaded_note.enforce_private_invariant();
                            let folder_rebound = readable_md_mode
                                && !downloaded_note.trashed
                                && attach_folder_for_adopted_md_note(
                                    &mut local_state.folders,
                                    &mut downloaded_note,
                                    scanned_notes_cache
                                        .get(&note_id)
                                        .map(|(_, p)| p.as_str())
                                        .or(remote_entry.rel_path.as_deref()),
                                    &default_folder_id_for_md,
                                );
                            let dl_sha = note_content_sha256(&downloaded_note);
                            if folder_rebound {
                                if let Some(entry) = remote_manifest.notes.get_mut(&note_id) {
                                    entry.sha256 = dl_sha.clone();
                                    remote_manifest_dirty = true;
                                }
                            }
                            local_notes_map.insert(note_id.clone(), downloaded_note.clone());
                            touched_search_notes.push(downloaded_note.clone());
                            next_base_entities.insert(
                                (ENTITY_TYPE_NOTE.to_string(), note_id.clone()),
                                BaseEntityRow {
                                    rev: remote_entry.rev,
                                    sha256: dl_sha,
                                    updated_at: downloaded_note.updated_at,
                                    deleted_at: None,
                                    remote_etag: None,
                                },
                            );
                            downloaded += 1;
                            local_state_dirty = true;
                        }
                    } else {
                        // CONFLICT: Both sides modified with different hashes!
                        // Never silently overwrite: keep remote version under original ID,
                        // preserve local version as a new conflict-copy note and upload it.
                        if let Some(mut remote_note) = self
                            .download_note(
                                &remote,
                                remote_entry,
                                readable_md_mode,
                                e2ee_key.as_ref(),
                                &scanned_notes_cache,
                            )
                            .await?
                        {
                            remote_note.enforce_private_invariant();
                            let folder_rebound = readable_md_mode
                                && !remote_note.trashed
                                && attach_folder_for_adopted_md_note(
                                    &mut local_state.folders,
                                    &mut remote_note,
                                    scanned_notes_cache
                                        .get(&note_id)
                                        .map(|(_, p)| p.as_str())
                                        .or(remote_entry.rel_path.as_deref()),
                                    &default_folder_id_for_md,
                                );
                            let remote_sha = note_content_sha256(&remote_note);
                            if folder_rebound {
                                if let Some(entry) = remote_manifest.notes.get_mut(&note_id) {
                                    entry.sha256 = remote_sha.clone();
                                }
                            }

                            let ts_label = Local::now().format("%Y-%m-%d %H:%M").to_string();
                            let conflict_id = format!("note-conflict-{}", Uuid::new_v4());
                            let conflict_title = format!("{} (冲突副本 {ts_label})", local_note.title);

                            let mut conflict_copy = local_note.clone();
                            conflict_copy.id = conflict_id.clone();
                            conflict_copy.title = conflict_title.clone();
                            conflict_copy.updated_at = now_ms;
                            conflict_copy.enforce_private_invariant();
                            let conflict_sha = note_content_sha256(&conflict_copy);

                            // Replace original ID locally with remote version.
                            local_notes_map.insert(note_id.clone(), remote_note.clone());
                            touched_search_notes.push(remote_note.clone());
                            next_base_entities.insert(
                                (ENTITY_TYPE_NOTE.to_string(), note_id.clone()),
                                BaseEntityRow {
                                    rev: remote_entry.rev,
                                    sha256: remote_sha,
                                    updated_at: remote_note.updated_at,
                                    deleted_at: None,
                                    remote_etag: None,
                                },
                            );

                            // Save conflict copy locally AND upload it to remote so both devices see it.
                            local_notes_map.insert(conflict_id.clone(), conflict_copy.clone());
                            touched_search_notes.push(conflict_copy.clone());

                            let (conflict_rel_path, conflict_etag) = self
                                .upload_note(
                                    &remote,
                                    &conflict_copy,
                                    &folder_paths,
                                    readable_md_mode,
                                    e2ee_key.as_ref(),
                                    None,
                                    &mut occupied_md_paths,
                                )
                                .await?;

                            remote_manifest.notes.insert(
                                conflict_id.clone(),
                                RemoteNoteEntry {
                                    id: conflict_id.clone(),
                                    rev: 1,
                                    sha256: conflict_sha.clone(),
                                    updated_at: conflict_copy.updated_at,
                                    deleted_at: None,
                                    rel_path: Some(conflict_rel_path),
                                },
                            );
                            next_base_entities.insert(
                                (ENTITY_TYPE_NOTE.to_string(), conflict_id),
                                BaseEntityRow {
                                    rev: 1,
                                    sha256: conflict_sha,
                                    updated_at: conflict_copy.updated_at,
                                    deleted_at: None,
                                    remote_etag: conflict_etag,
                                },
                            );

                            conflict_titles.push(conflict_title);
                            conflicts += 1;
                            downloaded += 1;
                            uploaded += 1;
                            local_state_dirty = true;
                            remote_manifest_dirty = true;
                        }
                    }
                }

                // Case B: Only Local has the note (Remote missing or tombstoned).
                (Some(mut local_note), None) => {
                    local_note.enforce_private_invariant();
                    let local_sha = note_content_sha256(&local_note);

                    let should_delete_locally = if remote_deleted {
                        base_live
                            .map(|b| b.sha256 == local_sha)
                            .unwrap_or(false)
                    } else {
                        remote_manifest_existed
                            && base_live
                                .map(|b| b.sha256 == local_sha)
                                .unwrap_or(false)
                    };

                    if should_delete_locally {
                        local_notes_map.remove(&note_id);
                        removed_search_ids.push(note_id.clone());
                        let del_ts = remote_entry_opt
                            .as_ref()
                            .and_then(|r| r.deleted_at)
                            .unwrap_or(now_ms);
                        next_base_entities.insert(
                            (ENTITY_TYPE_NOTE.to_string(), note_id.clone()),
                            BaseEntityRow {
                                rev: remote_entry_opt.as_ref().map(|r| r.rev).unwrap_or(1),
                                sha256: local_sha,
                                updated_at: del_ts,
                                deleted_at: Some(del_ts),
                                remote_etag: None,
                            },
                        );
                        deleted += 1;
                        local_state_dirty = true;
                    } else {
                        // Upload new or locally modified note.
                        let (new_rel_path, etag) = self
                            .upload_note(
                                &remote,
                                &local_note,
                                &folder_paths,
                                readable_md_mode,
                                e2ee_key.as_ref(),
                                remote_entry_opt.as_ref().and_then(|r| r.rel_path.as_deref()),
                                &mut occupied_md_paths,
                            )
                            .await?;
                        let next_rev = remote_entry_opt.as_ref().map(|r| r.rev + 1).unwrap_or(1);
                        remote_manifest.notes.insert(
                            note_id.clone(),
                            RemoteNoteEntry {
                                id: note_id.clone(),
                                rev: next_rev,
                                sha256: local_sha.clone(),
                                updated_at: local_note.updated_at,
                                deleted_at: None,
                                rel_path: Some(new_rel_path),
                            },
                        );
                        next_base_entities.insert(
                            (ENTITY_TYPE_NOTE.to_string(), note_id.clone()),
                            BaseEntityRow {
                                rev: next_rev,
                                sha256: local_sha,
                                updated_at: local_note.updated_at,
                                deleted_at: None,
                                remote_etag: etag,
                            },
                        );
                        uploaded += 1;
                        remote_manifest_dirty = true;
                    }
                }

                // Case C: Only Remote has a live version (Local missing).
                (None, Some(remote_entry)) => {
                    let deleted_locally_without_remote_change = base_live
                        .map(|b| b.sha256 == remote_entry.sha256)
                        .unwrap_or(false);

                    if deleted_locally_without_remote_change {
                        // Propagate local deletion to remote & record tombstone.
                        let target_path = remote_entry.rel_path.clone().unwrap_or_else(|| {
                            remote.note_object_path(&note_id, cfg.e2ee_enabled)
                        });
                        remote.delete(&target_path).await?;
                        if readable_md_mode {
                            occupied_md_paths.remove(&target_path.to_ascii_lowercase());
                        }
                        let next_rev = remote_entry.rev + 1;
                        remote_manifest.notes.insert(
                            note_id.clone(),
                            RemoteNoteEntry {
                                id: note_id.clone(),
                                rev: next_rev,
                                sha256: remote_entry.sha256.clone(),
                                updated_at: now_ms,
                                deleted_at: Some(now_ms),
                                rel_path: Some(target_path),
                            },
                        );
                        next_base_entities.insert(
                            (ENTITY_TYPE_NOTE.to_string(), note_id.clone()),
                            BaseEntityRow {
                                rev: next_rev,
                                sha256: remote_entry.sha256.clone(),
                                updated_at: now_ms,
                                deleted_at: Some(now_ms),
                                remote_etag: None,
                            },
                        );
                        deleted += 1;
                        remote_manifest_dirty = true;
                    } else {
                        // Download new remote note (or remote-modified note that was deleted locally).
                        if let Some(mut downloaded_note) = self
                            .download_note(
                                &remote,
                                remote_entry,
                                readable_md_mode,
                                e2ee_key.as_ref(),
                                &scanned_notes_cache,
                            )
                            .await?
                        {
                            downloaded_note.enforce_private_invariant();
                            let folder_rebound = readable_md_mode
                                && !downloaded_note.trashed
                                && attach_folder_for_adopted_md_note(
                                    &mut local_state.folders,
                                    &mut downloaded_note,
                                    scanned_notes_cache
                                        .get(&note_id)
                                        .map(|(_, p)| p.as_str())
                                        .or(remote_entry.rel_path.as_deref()),
                                    &default_folder_id_for_md,
                                );
                            let dl_sha = note_content_sha256(&downloaded_note);
                            if folder_rebound {
                                if let Some(entry) = remote_manifest.notes.get_mut(&note_id) {
                                    entry.sha256 = dl_sha.clone();
                                    remote_manifest_dirty = true;
                                }
                            }
                            local_notes_map.insert(note_id.clone(), downloaded_note.clone());
                            touched_search_notes.push(downloaded_note.clone());
                            next_base_entities.insert(
                                (ENTITY_TYPE_NOTE.to_string(), note_id.clone()),
                                BaseEntityRow {
                                    rev: remote_entry.rev,
                                    sha256: dl_sha,
                                    updated_at: downloaded_note.updated_at,
                                    deleted_at: None,
                                    remote_etag: None,
                                },
                            );
                            downloaded += 1;
                            local_state_dirty = true;
                        }
                    }
                }

                // Case D: Neither Local nor Remote has a live version (both deleted/tombstoned).
                (None, None) => {
                    if let Some(r) = remote_entry_opt {
                        next_base_entities.insert(
                            (ENTITY_TYPE_NOTE.to_string(), note_id.clone()),
                            BaseEntityRow {
                                rev: r.rev,
                                sha256: r.sha256,
                                updated_at: r.updated_at,
                                deleted_at: r.deleted_at.or(Some(now_ms)),
                                remote_etag: None,
                            },
                        );
                    }
                }
            }
        }

        // 7. Reassemble local_state notes and ensure folders & activeNoteId consistency.
        if local_state_dirty {
            let mut merged_notes: Vec<SyncNoteRecord> = local_notes_map.into_values().collect();
            merged_notes.sort_by(|a, b| b.updated_at.cmp(&a.updated_at).then_with(|| a.id.cmp(&b.id)));

            ensure_referenced_folders_exist(&mut local_state.folders, &merged_notes);

            if !merged_notes.iter().any(|n| n.id == local_state.active_note_id) {
                local_state.active_note_id = merged_notes
                    .iter()
                    .find(|n| !n.trashed)
                    .or_else(|| merged_notes.first())
                    .map(|n| n.id.clone())
                    .unwrap_or_default();
            }

            local_state.notes = merged_notes;
            save_notes_state(&self.storage, &mut local_state)?;

            for note in &touched_search_notes {
                let _ = sync_note_search_index(&self.storage, note);
            }
            for id in &removed_search_ids {
                let _ = remove_note_search_index(&self.storage, id);
            }
        }

        // 7b. Reconcile folders.json & base folders sha if Step 6/7 added new folders for adopted notes.
        let final_folders_sha = folders_sha256(&local_state.folders);
        if final_folders_sha != next_folders_sha {
            let bytes = serde_json::to_vec_pretty(&local_state.folders)?;
            let payload = encode_payload(&bytes, e2ee_key.as_ref())?;
            remote.put_bytes(&folders_path, &payload).await?;
            remote_manifest.folders_sha256 = Some(final_folders_sha.clone());
            remote_manifest.folders_updated_at = Some(Utc::now().timestamp_millis());
            remote_manifest_dirty = true;
            next_folders_sha = final_folders_sha;
        }

        let folders_base_key = (ENTITY_TYPE_FOLDERS.to_string(), "all".to_string());
        let folders_ts = base_entities
            .get(&folders_base_key)
            .filter(|b| b.sha256 == next_folders_sha)
            .map(|b| b.updated_at)
            .unwrap_or(now_ms);
        next_base_entities.insert(
            folders_base_key,
            BaseEntityRow {
                rev: 1,
                sha256: next_folders_sha,
                updated_at: folders_ts,
                deleted_at: None,
                remote_etag: None,
            },
        );
        if let Some(vsha) = next_vault_sha {
            let vault_base_key = (ENTITY_TYPE_VAULT_LOCK.to_string(), "default".to_string());
            let vault_ts = base_entities
                .get(&vault_base_key)
                .filter(|b| b.sha256 == vsha)
                .map(|b| b.updated_at)
                .unwrap_or(now_ms);
            next_base_entities.insert(
                vault_base_key,
                BaseEntityRow {
                    rev: 1,
                    sha256: vsha,
                    updated_at: vault_ts,
                    deleted_at: None,
                    remote_etag: None,
                },
            );
        }
        } else {
            // Preserve existing notes/folders/vault_lock sync base while notes sync is disabled.
            for ((etype, eid), row) in &base_entities {
                if etype == ENTITY_TYPE_NOTE
                    || etype == ENTITY_TYPE_FOLDERS
                    || etype == ENTITY_TYPE_VAULT_LOCK
                {
                    next_base_entities.insert((etype.clone(), eid.clone()), row.clone());
                }
            }
        }

        // 7c. Sync per-plugin KV data (Ledger L2 merge, Official-Doc index L2 merge, Todo & 3rd-party KV).
        let kv_outcome = sync_all_plugin_kv(
            &self.storage,
            &remote,
            cfg,
            e2ee_key.as_ref(),
            &mut remote_manifest,
            remote_manifest_existed,
            &base_entities,
            &mut next_base_entities,
        )
        .await?;
        uploaded += kv_outcome.uploaded;
        downloaded += kv_outcome.downloaded;
        deleted += kv_outcome.deleted;
        conflicts += kv_outcome.conflicts;
        skipped += kv_outcome.skipped;
        conflict_titles.extend(kv_outcome.conflict_titles);
        if kv_outcome.remote_manifest_dirty {
            remote_manifest_dirty = true;
        }

        // 7d. Sync workspace profile (extensions, appearance, shortcuts, cloud AI providers)
        //     and E2EE-only AI provider secrets (metadata sync, like folders & vault_lock,
        //     tracked via `profile_changed` / `ai_providers_changed` without inflating item counters).
        let profile_outcome = sync_workspace_profile(
            &self.storage,
            self.llm.as_deref(),
            &remote,
            cfg,
            e2ee_key.as_ref(),
            &base_entities,
            &mut next_base_entities,
        )
        .await?;

        let mut changed_plugin_ids = kv_outcome.changed_plugin_ids;
        if local_state_dirty && !changed_plugin_ids.iter().any(|id| id == "com.uoffice.notes") {
            changed_plugin_ids.push("com.uoffice.notes".to_string());
            changed_plugin_ids.sort();
        }
        let any_local_changed = local_state_dirty
            || !changed_plugin_ids.is_empty()
            || profile_outcome.profile_changed
            || profile_outcome.ai_providers_changed;

        // 8. Upload updated manifest to remote.
        //    Before overwriting an existing manifest, re-read once to preserve concurrent updates
        //    written by another device to untouched entries while this sync was in flight.
        if remote_manifest_dirty {
            if let Some(ref initial_manifest) = initial_manifest_snapshot {
                if let Ok(Some(raw_latest)) = remote.get_bytes(&manifest_path).await {
                    if let Ok(plain_latest) = decode_payload(&raw_latest, e2ee_key.as_ref()) {
                        if let Ok(latest_remote) =
                            serde_json::from_slice::<RemoteManifest>(&plain_latest)
                        {
                            if latest_remote.updated_at != initial_manifest.updated_at
                                || latest_remote.device_id != initial_manifest.device_id
                            {
                                merge_concurrent_remote_manifest(
                                    &mut remote_manifest,
                                    initial_manifest,
                                    &latest_remote,
                                );
                            }
                        }
                    }
                }
            }
            remote_manifest.updated_at = Utc::now().timestamp_millis();
            remote_manifest.device_id = cfg.device_id.clone();
            let raw_manifest = serde_json::to_vec_pretty(&remote_manifest)?;
            let encoded = encode_payload(&raw_manifest, e2ee_key.as_ref())?;
            remote.put_bytes(&manifest_path, &encoded).await?;
        }

        // 9. Persist updated base snapshot in SQLite `sync_entities` (skip write tx if unchanged)
        //    & reconcile summary in `host_meta`.
        if base_entities != next_base_entities {
            self.replace_base_entities(&next_base_entities)?;
        }

        let raw_reconcile = SyncReconcileSummary {
            remote_device_name: profile_outcome.remote_device_name,
            updated_at: profile_outcome
                .remote_updated_at
                .or(Some(remote_manifest.updated_at)),
            missing_extensions: profile_outcome.missing_extensions,
            remote_only_plugin_data: kv_outcome.remote_only_plugin_data,
        };
        let reconcile = self.save_reconcile_summary(&raw_reconcile)?;

        let duration_ms = started.elapsed().as_millis() as u64;
        let message = if conflicts > 0 {
            format!(
                "同步完成：上传 {uploaded}，下载 {downloaded}，删除 {deleted}，发现 {conflicts} 个冲突（已自动保留冲突副本）"
            )
        } else if uploaded == 0 && downloaded == 0 && deleted == 0 {
            if profile_outcome.profile_changed
                || profile_outcome.ai_providers_changed
                || profile_outcome.uploaded > 0
                || profile_outcome.downloaded > 0
            {
                "工作区配置已同步".to_string()
            } else {
                "已是最新状态，无需变更".to_string()
            }
        } else {
            format!("同步完成：上传 {uploaded}，下载 {downloaded}，删除 {deleted}，跳过 {skipped}")
        };

        Ok(SyncRunResult {
            ok: true,
            provider: cfg.provider.as_str().to_string(),
            uploaded,
            downloaded,
            deleted,
            conflicts,
            skipped,
            duration_ms,
            timestamp: Utc::now().timestamp_millis(),
            message,
            conflict_titles,
            local_changed: any_local_changed,
            changed_plugin_ids,
            profile_changed: profile_outcome.profile_changed,
            ai_providers_changed: profile_outcome.ai_providers_changed,
            reconcile: Some(reconcile),
        })
    }

    async fn prepare_e2ee_key(
        &self,
        remote: &SyncRemote,
        e2ee_enabled: bool,
        passphrase: Option<&str>,
    ) -> AppResult<Option<[u8; 32]>> {
        let e2ee_path = remote.e2ee_meta_path();
        let existing_meta_bytes = remote.get_bytes(e2ee_path).await?;

        if e2ee_enabled {
            let pass = passphrase.unwrap_or("");
            if pass.is_empty() {
                return Err(AppError::Validation(
                    "已开启端到端加密，请先在同步设置中填写加密口令".into(),
                ));
            }
            if let Some(raw) = existing_meta_bytes {
                let meta: E2eeMeta = serde_json::from_slice(&raw)?;
                let key = crypto::verify_and_derive_key(&meta, pass)?;
                Ok(Some(key))
            } else {
                let (meta, key) = crypto::create_e2ee_meta(pass)?;
                let meta_bytes = serde_json::to_vec_pretty(&meta)?;
                remote.put_bytes(e2ee_path, &meta_bytes).await?;
                Ok(Some(key))
            }
        } else {
            if existing_meta_bytes.is_some() {
                return Err(AppError::Validation(
                    "远端同步目录已启用端到端加密，请开启端到端加密并填写口令后再同步".into(),
                ));
            }
            Ok(None)
        }
    }

    async fn sync_folders(
        &self,
        remote: &SyncRemote,
        folders_path: &str,
        e2ee_key: Option<&[u8; 32]>,
        local_state: &mut NotesPersistedState,
        remote_manifest: &mut RemoteManifest,
        base: Option<&BaseEntityRow>,
    ) -> AppResult<(bool, bool, String)> {
        let local_sha = folders_sha256(&local_state.folders);
        let remote_sha = remote_manifest.folders_sha256.clone();

        if remote_sha.as_deref() == Some(local_sha.as_str()) {
            return Ok((false, false, local_sha));
        }

        let base_sha = base.map(|b| b.sha256.as_str());
        let local_changed = base_sha != Some(local_sha.as_str());
        let remote_changed = match (&remote_sha, base_sha) {
            (Some(r), Some(b)) => r.as_str() != b,
            (Some(_), None) => true,
            (None, _) => false,
        };

        if remote_sha.is_none() || (local_changed && !remote_changed) {
            if !local_state.folders.is_empty() || base.is_some() {
                let bytes = serde_json::to_vec_pretty(&local_state.folders)?;
                let payload = encode_payload(&bytes, e2ee_key)?;
                remote.put_bytes(folders_path, &payload).await?;
                remote_manifest.folders_sha256 = Some(local_sha.clone());
                remote_manifest.folders_updated_at = Some(Utc::now().timestamp_millis());
                return Ok((false, true, local_sha));
            }
            return Ok((false, false, local_sha));
        }

        if let Some(raw) = remote.get_bytes(folders_path).await? {
            let plain = decode_payload(&raw, e2ee_key)?;
            let remote_folders: Vec<SyncFolderRecord> = serde_json::from_slice(&plain)?;

            if (!local_changed && remote_changed) || (local_state.folders.is_empty() && base.is_none()) {
                let expanded_map: HashMap<String, bool> = local_state
                    .folders
                    .iter()
                    .map(|f| (f.id.clone(), f.expanded))
                    .collect();
                local_state.folders = remote_folders
                    .into_iter()
                    .map(|mut f| {
                        if let Some(&exp) = expanded_map.get(&f.id) {
                            f.expanded = exp;
                        }
                        f
                    })
                    .collect();
                let next_sha = folders_sha256(&local_state.folders);
                return Ok((true, false, next_sha));
            }

            // Both sides modified folders: union-merge by folder id (prefer remote metadata on collision).
            let mut merged_map: HashMap<String, SyncFolderRecord> = local_state
                .folders
                .iter()
                .cloned()
                .map(|f| (f.id.clone(), f))
                .collect();
            for mut rf in remote_folders {
                if let Some(existing) = merged_map.get(&rf.id) {
                    rf.expanded = existing.expanded;
                }
                merged_map.insert(rf.id.clone(), rf);
            }
            let mut merged: Vec<SyncFolderRecord> = merged_map.into_values().collect();
            merged.sort_by(|a, b| a.created_at.cmp(&b.created_at).then_with(|| a.id.cmp(&b.id)));

            let next_sha = folders_sha256(&merged);
            local_state.folders = merged;
            let bytes = serde_json::to_vec_pretty(&local_state.folders)?;
            let payload = encode_payload(&bytes, e2ee_key)?;
            remote.put_bytes(folders_path, &payload).await?;
            remote_manifest.folders_sha256 = Some(next_sha.clone());
            remote_manifest.folders_updated_at = Some(Utc::now().timestamp_millis());
            return Ok((true, true, next_sha));
        }

        Ok((false, false, local_sha))
    }

    async fn sync_vault_lock(
        &self,
        remote: &SyncRemote,
        vault_lock_path: &str,
        e2ee_key: Option<&[u8; 32]>,
        local_state: &mut NotesPersistedState,
        remote_manifest: &mut RemoteManifest,
        base: Option<&BaseEntityRow>,
    ) -> AppResult<(bool, bool, Option<String>)> {
        let local_sha = vault_lock_sha256(&local_state.vault_lock);
        let remote_sha = remote_manifest.vault_lock_sha256.clone();

        if local_sha == remote_sha {
            return Ok((false, false, local_sha));
        }

        match (&local_sha, &remote_sha) {
            (Some(lsha), None) => {
                if let Some(ref vl) = local_state.vault_lock {
                    let bytes = serde_json::to_vec_pretty(vl)?;
                    let payload = encode_payload(&bytes, e2ee_key)?;
                    remote.put_bytes(vault_lock_path, &payload).await?;
                    remote_manifest.vault_lock_sha256 = Some(lsha.clone());
                    remote_manifest.vault_lock_updated_at =
                        vl.get("updatedAt").and_then(|v| v.as_i64());
                    return Ok((false, true, Some(lsha.clone())));
                }
                Ok((false, false, local_sha))
            }
            (None, Some(rsha)) => {
                if let Some(raw) = remote.get_bytes(vault_lock_path).await? {
                    let plain = decode_payload(&raw, e2ee_key)?;
                    let parsed: JsonValue = serde_json::from_slice(&plain)?;
                    local_state.vault_lock = Some(parsed);
                    return Ok((true, false, Some(rsha.clone())));
                }
                Ok((false, false, None))
            }
            (Some(lsha), Some(rsha)) => {
                let base_sha = base.map(|b| b.sha256.as_str());
                if base_sha == Some(rsha.as_str()) {
                    // Only local changed -> upload
                    if let Some(ref vl) = local_state.vault_lock {
                        let bytes = serde_json::to_vec_pretty(vl)?;
                        let payload = encode_payload(&bytes, e2ee_key)?;
                        remote.put_bytes(vault_lock_path, &payload).await?;
                        remote_manifest.vault_lock_sha256 = Some(lsha.clone());
                        remote_manifest.vault_lock_updated_at =
                            vl.get("updatedAt").and_then(|v| v.as_i64());
                        return Ok((false, true, Some(lsha.clone())));
                    }
                }
                if let Some(raw) = remote.get_bytes(vault_lock_path).await? {
                    let plain = decode_payload(&raw, e2ee_key)?;
                    let remote_vl: JsonValue = serde_json::from_slice(&plain)?;
                    let local_ts = local_state
                        .vault_lock
                        .as_ref()
                        .and_then(|v| v.get("updatedAt"))
                        .and_then(|v| v.as_i64())
                        .unwrap_or(0);
                    let remote_ts = remote_vl
                        .get("updatedAt")
                        .and_then(|v| v.as_i64())
                        .unwrap_or(0);
                    if remote_ts >= local_ts {
                        local_state.vault_lock = Some(remote_vl);
                        return Ok((true, false, Some(rsha.clone())));
                    } else if let Some(ref vl) = local_state.vault_lock {
                        let bytes = serde_json::to_vec_pretty(vl)?;
                        let payload = encode_payload(&bytes, e2ee_key)?;
                        remote.put_bytes(vault_lock_path, &payload).await?;
                        remote_manifest.vault_lock_sha256 = Some(lsha.clone());
                        remote_manifest.vault_lock_updated_at = Some(local_ts);
                        return Ok((false, true, Some(lsha.clone())));
                    }
                }
                Ok((false, false, local_sha))
            }
            (None, None) => Ok((false, false, None)),
        }
    }

    #[allow(clippy::too_many_arguments)]
    async fn upload_note(
        &self,
        remote: &SyncRemote,
        note: &SyncNoteRecord,
        folder_paths: &HashMap<String, String>,
        readable_md_mode: bool,
        e2ee_key: Option<&[u8; 32]>,
        prev_rel_path: Option<&str>,
        occupied_md_paths: &mut HashMap<String, String>,
    ) -> AppResult<(String, Option<String>)> {
        let mut clean_note = note.clone();
        clean_note.enforce_private_invariant();

        if readable_md_mode {
            let folder_path = folder_paths
                .get(&clean_note.folder_id)
                .map(String::as_str)
                .unwrap_or("");
            let target_rel_path =
                choose_readable_md_path(&clean_note, folder_path, occupied_md_paths);
            let md = encode_note_markdown(&clean_note, folder_path);
            let etag = remote.put_bytes(&target_rel_path, md.as_bytes()).await?;

            // Remove old file if title/folder changed so stale duplicates don't linger.
            if let Some(old_path) = prev_rel_path {
                if !old_path.eq_ignore_ascii_case(&target_rel_path) {
                    let _ = remote.delete(old_path).await;
                    occupied_md_paths.remove(&old_path.to_ascii_lowercase());
                }
            }
            occupied_md_paths.insert(target_rel_path.to_ascii_lowercase(), clean_note.id.clone());
            Ok((target_rel_path, etag))
        } else {
            let rel_path = remote.note_object_path(&clean_note.id, e2ee_key.is_some());
            let json_bytes = serde_json::to_vec(&clean_note)?;
            let payload = encode_payload(&json_bytes, e2ee_key)?;
            let etag = remote.put_bytes(&rel_path, &payload).await?;
            Ok((rel_path, etag))
        }
    }

    async fn download_note(
        &self,
        remote: &SyncRemote,
        entry: &RemoteNoteEntry,
        readable_md_mode: bool,
        e2ee_key: Option<&[u8; 32]>,
        scanned_cache: &HashMap<String, (SyncNoteRecord, String)>,
    ) -> AppResult<Option<SyncNoteRecord>> {
        if readable_md_mode {
            if let Some((cached, _)) = scanned_cache.get(&entry.id) {
                return Ok(Some(cached.clone()));
            }
            let Some(ref rel_path) = entry.rel_path else {
                return Ok(None);
            };
            let Some(bytes) = remote.get_bytes(rel_path).await? else {
                return Ok(None);
            };
            let text = String::from_utf8(bytes)
                .map_err(|_| AppError::Validation(format!("远端 Markdown 文件编码无效: {rel_path}")))?;
            let decoded =
                decode_note_markdown_with_hints(&text, "default", Some(rel_path), Some(entry.updated_at))?;
            return Ok(Some(decoded));
        }

        let rel_path = entry
            .rel_path
            .clone()
            .unwrap_or_else(|| remote.note_object_path(&entry.id, e2ee_key.is_some()));
        let Some(raw) = remote.get_bytes(&rel_path).await? else {
            return Ok(None);
        };
        let plain = decode_payload(&raw, e2ee_key)?;
        let mut note: SyncNoteRecord = serde_json::from_slice(&plain)?;
        note.enforce_private_invariant();
        Ok(Some(note))
    }

    fn build_remote(
        &self,
        cfg: &StoredSyncConfig,
        webdav_pw: Option<String>,
        s3_secret: Option<String>,
    ) -> AppResult<SyncRemote> {
        match cfg.provider {
            SyncProviderKind::None => Err(AppError::Validation("尚未选择同步服务提供商".into())),
            SyncProviderKind::Webdav => Ok(SyncRemote::WebDav(WebDavAdapter::new(
                &cfg.webdav,
                webdav_pw.unwrap_or_default(),
            )?)),
            SyncProviderKind::S3 => Ok(SyncRemote::S3(S3Adapter::new(
                &cfg.s3,
                s3_secret.unwrap_or_default(),
            )?)),
            SyncProviderKind::LocalFolder => Ok(SyncRemote::LocalFolder(LocalFolderAdapter::new(
                &cfg.local_folder,
            )?)),
        }
    }

    // -------------------------------------------------------------------------
    // Config, Entities, and Log Persistence
    // -------------------------------------------------------------------------

    fn load_or_init_config(&self) -> AppResult<StoredSyncConfig> {
        let loaded = self.storage.with_main_db(|conn| {
            let raw: Option<String> = conn
                .query_row("SELECT config_json FROM sync_config WHERE id = 1", [], |row| {
                    row.get(0)
                })
                .optional()?;
            match raw {
                Some(text) => Ok(Some(serde_json::from_str::<StoredSyncConfig>(&text)?)),
                None => Ok(None),
            }
        })?;

        if let Some(cfg) = loaded {
            return Ok(cfg);
        }

        // Persist stable device_id on first initialization.
        let device_id = format!("dev-{}", Uuid::new_v4());
        let default_cfg = StoredSyncConfig::default_with_device(device_id);
        self.persist_config(&default_cfg)?;
        Ok(default_cfg)
    }

    fn persist_config(&self, cfg: &StoredSyncConfig) -> AppResult<()> {
        let json = serde_json::to_string(cfg)?;
        let now = Utc::now().timestamp_millis();
        self.storage.with_main_db(|conn| {
            conn.execute(
                "INSERT INTO sync_config (id, config_json, updated_at)
                 VALUES (1, ?1, ?2)
                 ON CONFLICT(id) DO UPDATE SET
                   config_json = excluded.config_json,
                   updated_at = excluded.updated_at",
                params![json, now],
            )?;
            Ok(())
        })
    }

    fn to_config_view(&self, cfg: &StoredSyncConfig) -> SyncConfigView {
        SyncConfigView {
            enabled: cfg.enabled,
            provider: cfg.provider,
            auto_sync: cfg.auto_sync,
            sync_on_change: cfg.sync_on_change,
            interval_mins: cfg.interval_mins,
            e2ee_enabled: cfg.e2ee_enabled,
            has_webdav_password: self.has_secret(KEY_WEBDAV_PASSWORD),
            has_s3_secret: self.has_secret(KEY_S3_SECRET_KEY),
            has_e2ee_passphrase: self.has_secret(KEY_E2EE_PASSPHRASE),
            device_id: cfg.device_id.clone(),
            device_name: cfg.device_name.clone(),
            webdav: cfg.webdav.clone(),
            s3: cfg.s3.clone(),
            local_folder: cfg.local_folder.clone(),
            scope: cfg.scope.clone(),
        }
    }

    fn load_base_entities(&self) -> AppResult<HashMap<(String, String), BaseEntityRow>> {
        self.storage.with_main_db(|conn| {
            let mut stmt = conn.prepare(
                "SELECT entity_type, entity_id, rev, sha256, updated_at, deleted_at, remote_etag
                 FROM sync_entities",
            )?;
            let mut rows = stmt.query([])?;
            let mut map = HashMap::new();
            while let Some(row) = rows.next()? {
                let etype: String = row.get(0)?;
                let eid: String = row.get(1)?;
                map.insert(
                    (etype, eid),
                    BaseEntityRow {
                        rev: row.get(2)?,
                        sha256: row.get(3)?,
                        updated_at: row.get(4)?,
                        deleted_at: row.get(5)?,
                        remote_etag: row.get(6)?,
                    },
                );
            }
            Ok(map)
        })
    }

    fn replace_base_entities(
        &self,
        entities: &HashMap<(String, String), BaseEntityRow>,
    ) -> AppResult<()> {
        self.storage.with_main_db(|conn| {
            let tx = conn.transaction()?;
            tx.execute("DELETE FROM sync_entities", [])?;
            {
                let mut stmt = tx.prepare(
                    "INSERT INTO sync_entities (
                        entity_type, entity_id, rev, sha256, updated_at, deleted_at, remote_etag
                     ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                )?;
                for ((etype, eid), row) in entities {
                    stmt.execute(params![
                        etype,
                        eid,
                        row.rev,
                        &row.sha256,
                        row.updated_at,
                        row.deleted_at,
                        &row.remote_etag
                    ])?;
                }
            }
            tx.commit()?;
            Ok(())
        })
    }

    fn clear_sync_entities(&self) -> AppResult<()> {
        self.storage.with_main_db(|conn| {
            conn.execute("DELETE FROM sync_entities", [])?;
            Ok(())
        })
    }

    fn record_sync_log(&self, result: &SyncRunResult) -> AppResult<()> {
        let json = serde_json::to_string(result)?;
        let created_at = result.timestamp;
        let incoming_noop = is_noop_sync_result(result);
        self.storage.with_main_db(|conn| {
            let tx = conn.transaction()?;
            if incoming_noop {
                let latest: Option<(String, String)> = tx
                    .query_row(
                        "SELECT id, result_json FROM sync_logs ORDER BY created_at DESC LIMIT 1",
                        [],
                        |row| Ok((row.get(0)?, row.get(1)?)),
                    )
                    .optional()?;
                if let Some((latest_id, latest_json)) = latest {
                    if let Ok(parsed) = serde_json::from_str::<SyncRunResult>(&latest_json) {
                        if is_noop_sync_result(&parsed) {
                            tx.execute(
                                "UPDATE sync_logs SET result_json = ?1, created_at = ?2 WHERE id = ?3",
                                params![json, created_at, latest_id],
                            )?;
                            tx.commit()?;
                            return Ok(());
                        }
                    }
                }
            }
            let id = Uuid::new_v4().to_string();
            tx.execute(
                "INSERT INTO sync_logs (id, result_json, created_at) VALUES (?1, ?2, ?3)",
                params![id, json, created_at],
            )?;
            tx.execute(
                "DELETE FROM sync_logs WHERE id NOT IN (
                    SELECT id FROM sync_logs ORDER BY created_at DESC LIMIT ?1
                 )",
                params![MAX_SYNC_LOGS as i64],
            )?;
            tx.commit()?;
            Ok(())
        })
    }

    fn load_sync_logs(&self) -> AppResult<Vec<SyncRunResult>> {
        self.storage.with_main_db(|conn| {
            let mut stmt = conn.prepare(
                "SELECT result_json FROM sync_logs ORDER BY created_at DESC LIMIT ?1",
            )?;
            let mut rows = stmt.query(params![MAX_SYNC_LOGS as i64])?;
            let mut out = Vec::new();
            while let Some(row) = rows.next()? {
                let raw: String = row.get(0)?;
                if let Ok(parsed) = serde_json::from_str::<SyncRunResult>(&raw) {
                    out.push(parsed);
                }
            }
            Ok(out)
        })
    }

    // -------------------------------------------------------------------------
    // OS Keyring & In-Memory Fallback Secret Store (mirrors llm_proxy.rs)
    // -------------------------------------------------------------------------

    fn apply_secret_update(
        &self,
        key: &str,
        value: Option<&str>,
        clear: bool,
    ) -> AppResult<()> {
        if clear {
            self.delete_secret(key)?;
        } else if let Some(val) = value {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                self.store_secret(key, trimmed)?;
            }
        }
        Ok(())
    }

    fn resolve_effective_secret(
        &self,
        key: &str,
        override_val: Option<&str>,
        clear: bool,
    ) -> AppResult<Option<String>> {
        if clear {
            return Ok(None);
        }
        if let Some(val) = override_val {
            let trimmed = val.trim();
            if !trimmed.is_empty() {
                return Ok(Some(trimmed.to_string()));
            }
        }
        self.load_secret(key)
    }

    #[cfg(target_os = "android")]
    fn vault_key(key: &str) -> String {
        if key.starts_with("sync:") {
            key.to_string()
        } else {
            format!("sync:{key}")
        }
    }

    fn store_secret(&self, key: &str, secret: &str) -> AppResult<()> {
        if self.use_os_keyring {
            #[cfg(not(target_os = "android"))]
            {
                match keyring::Entry::new(SYNC_KEYRING_SERVICE, key) {
                    Ok(entry) => match entry.set_password(secret) {
                        Ok(()) => {
                            if let Ok(mut fallback) = self.fallback_secrets.lock() {
                                fallback.remove(key);
                            }
                            return Ok(());
                        }
                        Err(err) => {
                            warn!(
                                key,
                                error = %err,
                                "OS keyring unavailable for sync secret; falling back to memory"
                            );
                        }
                    },
                    Err(err) => {
                        warn!(
                            key,
                            error = %err,
                            "OS keyring init failed for sync secret; falling back to memory"
                        );
                    }
                }
            }

            #[cfg(target_os = "android")]
            {
                match self.secret_vault.set(&Self::vault_key(key), secret) {
                    Ok(()) => {
                        if let Ok(mut fallback) = self.fallback_secrets.lock() {
                            fallback.remove(key);
                        }
                        return Ok(());
                    }
                    Err(err) => {
                        warn!(
                            key,
                            error = %err,
                            "Android secret vault unavailable for sync secret; falling back to memory"
                        );
                    }
                }
            }
        }

        let mut fallback = self
            .fallback_secrets
            .lock()
            .map_err(|_| AppError::Internal("Sync secret fallback store lock poisoned".into()))?;
        fallback.insert(key.to_string(), secret.to_string());
        Ok(())
    }

    fn delete_secret(&self, key: &str) -> AppResult<()> {
        if self.use_os_keyring {
            #[cfg(not(target_os = "android"))]
            {
                if let Ok(entry) = keyring::Entry::new(SYNC_KEYRING_SERVICE, key) {
                    let _ = entry.delete_credential();
                }
            }

            #[cfg(target_os = "android")]
            {
                if let Err(err) = self.secret_vault.delete(&Self::vault_key(key)) {
                    warn!(
                        key,
                        error = %err,
                        "Failed deleting sync secret from Android secret vault"
                    );
                }
            }
        }
        let mut fallback = self
            .fallback_secrets
            .lock()
            .map_err(|_| AppError::Internal("Sync secret fallback store lock poisoned".into()))?;
        fallback.remove(key);
        Ok(())
    }

    fn load_secret(&self, key: &str) -> AppResult<Option<String>> {
        if let Ok(fallback) = self.fallback_secrets.lock() {
            if let Some(val) = fallback.get(key) {
                if !val.is_empty() {
                    return Ok(Some(val.clone()));
                }
            }
        }

        if self.use_os_keyring {
            #[cfg(not(target_os = "android"))]
            {
                match keyring::Entry::new(SYNC_KEYRING_SERVICE, key) {
                    Ok(entry) => match entry.get_password() {
                        Ok(secret) if !secret.is_empty() => return Ok(Some(secret)),
                        Ok(_) => return Ok(None),
                        Err(keyring::Error::NoEntry) => return Ok(None),
                        Err(err) => {
                            warn!(key, error = %err, "Failed reading sync secret from OS keyring");
                        }
                    },
                    Err(err) => {
                        warn!(key, error = %err, "Failed opening OS keyring entry for sync secret");
                    }
                }
            }

            #[cfg(target_os = "android")]
            {
                match self.secret_vault.get(&Self::vault_key(key)) {
                    Ok(Some(secret)) if !secret.is_empty() => return Ok(Some(secret)),
                    Ok(_) => return Ok(None),
                    Err(err) => {
                        warn!(
                            key,
                            error = %err,
                            "Failed reading sync secret from Android secret vault"
                        );
                    }
                }
            }
        }

        Ok(None)
    }

    fn has_secret(&self, key: &str) -> bool {
        self.load_secret(key)
            .ok()
            .flatten()
            .map(|s| !s.is_empty())
            .unwrap_or(false)
    }
}

fn is_noop_sync_result(result: &SyncRunResult) -> bool {
    result.ok
        && result.uploaded == 0
        && result.downloaded == 0
        && result.deleted == 0
        && result.conflicts == 0
        && !result.local_changed
        && result.changed_plugin_ids.is_empty()
        && !result.profile_changed
        && !result.ai_providers_changed
}

fn merge_concurrent_remote_manifest(
    current: &mut RemoteManifest,
    initial: &RemoteManifest,
    latest: &RemoteManifest,
) {
    if current.folders_sha256 == initial.folders_sha256
        && latest.folders_sha256 != initial.folders_sha256
    {
        current.folders_sha256 = latest.folders_sha256.clone();
        current.folders_updated_at = latest.folders_updated_at;
    }
    if current.vault_lock_sha256 == initial.vault_lock_sha256
        && latest.vault_lock_sha256 != initial.vault_lock_sha256
    {
        current.vault_lock_sha256 = latest.vault_lock_sha256.clone();
        current.vault_lock_updated_at = latest.vault_lock_updated_at;
    }

    for (note_id, latest_entry) in &latest.notes {
        let initial_entry = initial.notes.get(note_id);
        let our_entry = current.notes.get(note_id);
        let we_touched = match (initial_entry, our_entry) {
            (None, None) => false,
            (Some(i), Some(o)) => {
                i.rev != o.rev || i.sha256 != o.sha256 || i.deleted_at != o.deleted_at
            }
            _ => true,
        };
        let remote_changed = match initial_entry {
            None => true,
            Some(i) => {
                latest_entry.rev > i.rev
                    || latest_entry.sha256 != i.sha256
                    || latest_entry.deleted_at != i.deleted_at
            }
        };
        if !we_touched && remote_changed {
            current.notes.insert(note_id.clone(), latest_entry.clone());
        }
    }

    for (plugin_id, latest_keys) in &latest.plugin_kv {
        for (key, latest_entry) in latest_keys {
            let initial_entry = initial.plugin_kv.get(plugin_id).and_then(|m| m.get(key));
            let our_entry = current.plugin_kv.get(plugin_id).and_then(|m| m.get(key));
            let we_touched = match (initial_entry, our_entry) {
                (None, None) => false,
                (Some(i), Some(o)) => {
                    i.rev != o.rev || i.sha256 != o.sha256 || i.deleted_at != o.deleted_at
                }
                _ => true,
            };
            let remote_changed = match initial_entry {
                None => true,
                Some(i) => {
                    latest_entry.rev > i.rev
                        || latest_entry.sha256 != i.sha256
                        || latest_entry.deleted_at != i.deleted_at
                }
            };
            if !we_touched && remote_changed {
                current
                    .plugin_kv
                    .entry(plugin_id.clone())
                    .or_default()
                    .insert(key.clone(), latest_entry.clone());
            }
        }
    }
}

pub(crate) fn encode_payload(plain: &[u8], e2ee_key: Option<&[u8; 32]>) -> AppResult<Vec<u8>> {
    match e2ee_key {
        Some(key) => crypto::encrypt_bytes(key, plain),
        None => Ok(plain.to_vec()),
    }
}

pub(crate) fn decode_payload(raw: &[u8], e2ee_key: Option<&[u8; 32]>) -> AppResult<Vec<u8>> {
    match e2ee_key {
        Some(key) => crypto::decrypt_bytes(key, raw),
        None => {
            if crypto::is_encrypted_blob(raw) {
                return Err(AppError::Validation(
                    "远端数据已加密，请开启端到端加密并输入正确口令".into(),
                ));
            }
            Ok(raw.to_vec())
        }
    }
}

fn choose_readable_md_path(
    note: &SyncNoteRecord,
    folder_path: &str,
    occupied: &HashMap<String, String>,
) -> String {
    let base_name = sanitize_filename(&note.title);
    let prefix = if note.trashed {
        "_trash".to_string()
    } else {
        folder_path.trim().trim_matches('/').to_string()
    };

    let candidate = if prefix.is_empty() {
        format!("{base_name}.md")
    } else {
        format!("{prefix}/{base_name}.md")
    };

    let collision = occupied
        .get(&candidate.to_ascii_lowercase())
        .map(|owner_id| owner_id != &note.id)
        .unwrap_or(false);

    if !collision {
        return candidate;
    }

    let short_id: String = note
        .id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(6)
        .collect();
    let suffix = if short_id.is_empty() {
        "dup".to_string()
    } else {
        short_id
    };

    if prefix.is_empty() {
        format!("{base_name}-{suffix}.md")
    } else {
        format!("{prefix}/{base_name}-{suffix}.md")
    }
}

fn attach_folder_for_adopted_md_note(
    folders: &mut Vec<SyncFolderRecord>,
    note: &mut SyncNoteRecord,
    rel_path: Option<&str>,
    default_folder_id: &str,
) -> bool {
    if note.trashed {
        return false;
    }
    let Some(path) = rel_path else {
        return false;
    };
    let rel_dir = path.rsplit_once('/').map(|(d, _)| d).unwrap_or("");
    if rel_dir.is_empty() || rel_dir == "_trash" {
        return false;
    }
    let existing_exists = !note.folder_id.is_empty()
        && folders.iter().any(|f| f.id == note.folder_id);
    if !existing_exists {
        let fid = ensure_folder_for_rel_dir(folders, rel_dir, default_folder_id);
        let changed = note.folder_id != fid;
        note.folder_id = fid;
        return changed;
    }
    false
}

fn ensure_referenced_folders_exist(
    folders: &mut Vec<SyncFolderRecord>,
    notes: &[SyncNoteRecord],
) {
    let mut existing_ids: HashSet<String> = folders.iter().map(|f| f.id.clone()).collect();
    for note in notes {
        if note.trashed {
            continue;
        }
        if !note.folder_id.is_empty() && !existing_ids.contains(&note.folder_id) {
            folders.push(SyncFolderRecord {
                id: note.folder_id.clone(),
                name: if note.folder_id == "default" {
                    "未分类".to_string()
                } else {
                    note.folder_id.clone()
                },
                parent_id: None,
                expanded: true,
                created_at: Utc::now().timestamp_millis(),
                extra: JsonMap::new(),
            });
            existing_ids.insert(note.folder_id.clone());
        }
    }
}

fn default_device_name() -> String {
    std::env::var("COMPUTERNAME")
        .or_else(|_| std::env::var("HOSTNAME"))
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "Universal Office".to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ensure_referenced_folders_exist_skips_trashed_notes() {
        let mut folders = vec![SyncFolderRecord {
            id: "default".to_string(),
            name: "未分类".to_string(),
            parent_id: None,
            expanded: true,
            created_at: 1000,
            extra: JsonMap::new(),
        }];

        let notes = vec![
            SyncNoteRecord {
                id: "note-trashed".to_string(),
                folder_id: "folder-deleted".to_string(),
                title: "已删除文件夹中的回收站笔记".to_string(),
                content: "content".to_string(),
                tags: vec![],
                starred: false,
                pinned: false,
                trashed: true,
                is_private: None,
                encrypted_content: None,
                created_at: 1000,
                updated_at: 2000,
                extra: JsonMap::new(),
            },
            SyncNoteRecord {
                id: "note-active".to_string(),
                folder_id: "folder-active".to_string(),
                title: "正常笔记".to_string(),
                content: "content".to_string(),
                tags: vec![],
                starred: false,
                pinned: false,
                trashed: false,
                is_private: None,
                encrypted_content: None,
                created_at: 1000,
                updated_at: 2000,
                extra: JsonMap::new(),
            },
        ];

        ensure_referenced_folders_exist(&mut folders, &notes);

        let folder_ids: HashSet<&str> = folders.iter().map(|f| f.id.as_str()).collect();
        assert!(
            !folder_ids.contains("folder-deleted"),
            "trashed note must not resurrect deleted folder"
        );
        assert!(
            folder_ids.contains("folder-active"),
            "active note must still recreate missing folder"
        );
    }

    #[test]
    fn local_folder_sync_does_not_resurrect_deleted_folder_or_emptied_tree() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("tokio runtime");
        let root = std::env::temp_dir().join(format!(
            "uoffice-sync-del-folder-{}",
            Uuid::new_v4()
        ));
        let data_dir = root.join("data");
        let sync_dir = root.join("sync");
        std::fs::create_dir_all(&data_dir).unwrap();
        std::fs::create_dir_all(&sync_dir).unwrap();

        let storage = Arc::new(Storage::new(data_dir).expect("storage"));
        let sync_mgr = SyncEngine::with_keyring_enabled(Arc::clone(&storage), false).expect("sync engine");

        // 1. Seed initial state: 1 folder "Work" + 1 active note inside it.
        let mut initial_state = NotesPersistedState {
            folders: vec![SyncFolderRecord {
                id: "f-work".to_string(),
                name: "Work".to_string(),
                parent_id: None,
                expanded: true,
                created_at: 1000,
                extra: JsonMap::new(),
            }],
            notes: vec![SyncNoteRecord {
                id: "n-1".to_string(),
                folder_id: "f-work".to_string(),
                title: "Plan".to_string(),
                content: "Initial body".to_string(),
                tags: vec![],
                starred: false,
                pinned: false,
                trashed: false,
                is_private: None,
                encrypted_content: None,
                created_at: 1000,
                updated_at: 1000,
                extra: JsonMap::new(),
            }],
            active_note_id: "n-1".to_string(),
            vault_lock: None,
            ..NotesPersistedState::default()
        };
        save_notes_state(&storage, &mut initial_state).unwrap();

        let cfg = SyncConfigInput {
            enabled: true,
            provider: SyncProviderKind::LocalFolder,
            device_name: Some("TestPC".to_string()),
            auto_sync: false,
            sync_on_change: false,
            interval_mins: 60,
            e2ee_enabled: false,
            webdav_password: None,
            clear_webdav_password: None,
            s3_secret_key: None,
            clear_s3_secret_key: None,
            e2ee_passphrase: None,
            clear_e2ee_passphrase: Some(false),
            local_folder: LocalFolderSyncConfig {
                path: sync_dir.to_string_lossy().to_string(),
                export_readable_markdown: true,
            },
            webdav: WebDavSyncConfig::default(),
            s3: S3SyncConfig::default(),
            scope: None,
        };
        sync_mgr.save_config(cfg).unwrap();

        rt.block_on(async {
            // Sync 1: exports Work/Plan.md and folders.json=[Work].
            let r1 = sync_mgr.run_now().await.expect("sync 1");
            assert!(r1.ok, "sync 1 failed: {}", r1.message);
            assert!(sync_dir.join("Work").join("Plan.md").exists());

            // 2. Cascade delete "Work" locally: folders=[], note moved to trash.
            let mut after_del = load_notes_state(&storage).unwrap();
            after_del.folders.clear();
            after_del.notes[0].trashed = true;
            after_del.notes[0].updated_at = 2000;
            after_del.active_note_id.clear();
            save_notes_state(&storage, &mut after_del).unwrap();

            // Sync 2: must upload folders=[] and move Plan.md to _trash without resurrecting "Work".
            let r2 = sync_mgr.run_now().await.expect("sync 2");
            assert!(r2.ok, "sync 2 failed: {}", r2.message);
            let state_after_s2 = load_notes_state(&storage).unwrap();
            assert!(
                state_after_s2.folders.is_empty(),
                "deleted last folder must not resurrect on sync 2, got: {:?}",
                state_after_s2.folders
            );
            assert!(state_after_s2.notes[0].trashed);
            assert!(sync_dir.join("_trash").join("Plan.md").exists());
            assert!(!sync_dir.join("Work").join("Plan.md").exists());

            // Sync 3: repeated sync must STILL keep folders empty!
            let r3 = sync_mgr.run_now().await.expect("sync 3");
            assert!(r3.ok, "sync 3 failed: {}", r3.message);
            let state_after_s3 = load_notes_state(&storage).unwrap();
            assert!(
                state_after_s3.folders.is_empty(),
                "deleted last folder must not resurrect on sync 3, got: {:?}",
                state_after_s3.folders
            );
        });

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn local_folder_sync_adopts_external_md_in_new_subdir_and_updates_folders_sha() {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("tokio runtime");
        let root = std::env::temp_dir().join(format!(
            "uoffice-sync-ext-subdir-{}",
            Uuid::new_v4()
        ));
        let data_dir = root.join("data");
        let sync_dir = root.join("sync");
        std::fs::create_dir_all(&data_dir).unwrap();
        std::fs::create_dir_all(&sync_dir).unwrap();

        let storage = Arc::new(Storage::new(data_dir).expect("storage"));
        let sync_mgr = SyncEngine::with_keyring_enabled(Arc::clone(&storage), false).expect("sync engine");

        let mut initial_state = NotesPersistedState {
            folders: vec![SyncFolderRecord {
                id: "default".to_string(),
                name: "我的笔记".to_string(),
                parent_id: None,
                expanded: true,
                created_at: 1000,
                extra: JsonMap::new(),
            }],
            notes: vec![],
            active_note_id: String::new(),
            vault_lock: None,
            ..NotesPersistedState::default()
        };
        save_notes_state(&storage, &mut initial_state).unwrap();

        let cfg = SyncConfigInput {
            enabled: true,
            provider: SyncProviderKind::LocalFolder,
            device_name: Some("TestPC".to_string()),
            auto_sync: false,
            sync_on_change: false,
            interval_mins: 60,
            e2ee_enabled: false,
            webdav_password: None,
            clear_webdav_password: None,
            s3_secret_key: None,
            clear_s3_secret_key: None,
            e2ee_passphrase: None,
            clear_e2ee_passphrase: Some(false),
            local_folder: LocalFolderSyncConfig {
                path: sync_dir.to_string_lossy().to_string(),
                export_readable_markdown: true,
            },
            webdav: WebDavSyncConfig::default(),
            s3: S3SyncConfig::default(),
            scope: None,
        };
        sync_mgr.save_config(cfg).unwrap();

        rt.block_on(async {
            let r1 = sync_mgr.run_now().await.expect("sync 1");
            assert!(r1.ok);

            // External editor drops a brand-new `.md` inside a new subdirectory `ProjectX`.
            let ext_dir = sync_dir.join("ProjectX");
            std::fs::create_dir_all(&ext_dir).unwrap();
            std::fs::write(ext_dir.join("spec.md"), "# Spec\nHello external subdir").unwrap();

            let r2 = sync_mgr.run_now().await.expect("sync 2");
            assert!(r2.ok, "sync 2 failed: {}", r2.message);
            assert_eq!(r2.downloaded, 1);

            let state_after_s2 = load_notes_state(&storage).unwrap();
            let project_folder = state_after_s2
                .folders
                .iter()
                .find(|f| f.name == "ProjectX")
                .expect("ProjectX folder must be created for adopted external note");
            let adopted = state_after_s2
                .notes
                .iter()
                .find(|n| n.title == "spec")
                .expect("external note adopted");
            assert_eq!(adopted.folder_id, project_folder.id);

            // Sync 3 must be a clean no-op (no stale folders sha or duplicate downloads).
            let r3 = sync_mgr.run_now().await.expect("sync 3");
            assert!(r3.ok);
            assert_eq!(r3.downloaded, 0, "must not re-download adopted note");
            assert_eq!(r3.uploaded, 0, "must not re-upload unchanged note");
        });

        let _ = std::fs::remove_dir_all(&root);
    }

    fn make_test_local_folder_input(
        sync_dir: &std::path::Path,
        device_name: &str,
        e2ee_enabled: bool,
        passphrase: Option<&str>,
        scope: Option<SyncScopeConfig>,
    ) -> SyncConfigInput {
        SyncConfigInput {
            enabled: true,
            provider: SyncProviderKind::LocalFolder,
            device_name: Some(device_name.to_string()),
            auto_sync: false,
            sync_on_change: false,
            interval_mins: 60,
            e2ee_enabled,
            webdav_password: None,
            clear_webdav_password: None,
            s3_secret_key: None,
            clear_s3_secret_key: None,
            e2ee_passphrase: passphrase.map(ToString::to_string),
            clear_e2ee_passphrase: None,
            local_folder: LocalFolderSyncConfig {
                path: sync_dir.to_string_lossy().to_string(),
                export_readable_markdown: !e2ee_enabled,
            },
            webdav: WebDavSyncConfig::default(),
            s3: S3SyncConfig::default(),
            scope,
        }
    }

    #[test]
    fn default_sync_scope_config_and_helpers() {
        let scope = SyncScopeConfig::default();
        assert!(scope.workspace_extensions);
        assert!(scope.workspace_appearance);
        assert!(scope.workspace_shortcuts);
        assert!(scope.ai_providers);
        assert!(scope.ai_secrets_e2ee);
        assert!(is_plugin_data_enabled(&scope, "com.uoffice.notes"));
        assert!(is_plugin_data_enabled(&scope, "com.uoffice.ledger"));
        assert!(is_plugin_data_enabled(&scope, "com.uoffice.todo"));
        assert!(is_plugin_data_enabled(&scope, "com.community.todo"));
        assert!(!is_plugin_data_enabled(&scope, "com.community.pomodoro"));

        let mut custom = scope.clone();
        custom
            .disabled_plugin_data_ids
            .push("com.community.todo".to_string());
        assert!(!is_plugin_data_enabled(&custom, "com.community.todo"));

        // Transient key filter must NOT exclude real official-doc drafts!
        assert!(!is_transient_kv_key("official-doc.draft.v3:doc-1"));
        assert!(!is_transient_kv_key("official-doc.index.v3"));
        assert!(!is_transient_kv_key("ledger.state.v2"));
        assert!(is_transient_kv_key("todo.cache.v1"));
        assert!(is_transient_kv_key("todo.tmp.1"));
        assert!(is_transient_kv_key("doc.snapshots.v1"));
        assert!(is_transient_kv_key("app.legacy_state"));
        assert!(is_transient_kv_key("todo.items.sync-conflict-12345"));
        assert!(is_transient_kv_key("foo.cache"));
        assert!(is_transient_kv_key("foo.tmp"));
    }

    #[tokio::test]
    async fn generic_third_party_plugin_kv_sync_and_conflict_preservation() {
        let root = std::env::temp_dir().join(format!("uoffice-sync-kv-{}", Uuid::new_v4()));
        let sync_dir = root.join("sync");
        std::fs::create_dir_all(&sync_dir).unwrap();

        let core_a = crate::OfficeCore::with_options(root.join("dev-a"), false).unwrap();
        let core_b = crate::OfficeCore::with_options(root.join("dev-b"), false).unwrap();

        core_a
            .sync_save_config(make_test_local_folder_input(
                &sync_dir,
                "Device-A",
                false,
                None,
                None,
            ))
            .unwrap();
        core_b
            .sync_save_config(make_test_local_folder_input(
                &sync_dir,
                "Device-B",
                false,
                None,
                None,
            ))
            .unwrap();

        // Device A writes community Todo KV (auto-opted-in via `.todo` suffix) + a transient cache key.
        core_a
            .storage()
            .kv_set(
                "com.community.todo",
                "todo.items.v1",
                &serde_json::json!({ "items": ["Buy milk"] }),
            )
            .unwrap();
        core_a
            .storage()
            .kv_set(
                "com.community.todo",
                "todo.cache.ui",
                &serde_json::json!({ "scroll": 42 }),
            )
            .unwrap();

        let stats_a = core_a.sync_list_plugin_storage_stats().unwrap();
        let todo_stat = stats_a
            .iter()
            .find(|s| s.plugin_id == "com.community.todo")
            .expect("todo storage stat");
        assert_eq!(todo_stat.key_count, 1, "transient cache key excluded from stats");
        assert_eq!(todo_stat.sync_mode, "generic_kv");
        assert!(!todo_stat.oversized_warning);

        let r1 = core_a.sync_run_now().await.unwrap();
        assert!(r1.ok);

        // Device B syncs and receives `todo.items.v1` (and NOT `todo.cache.ui`).
        let r2 = core_b.sync_run_now().await.unwrap();
        assert!(r2.ok);
        assert!(r2.changed_plugin_ids.contains(&"com.community.todo".to_string()));
        assert_eq!(
            core_b
                .storage()
                .kv_get("com.community.todo", "todo.items.v1")
                .unwrap(),
            Some(serde_json::json!({ "items": ["Buy milk"] }))
        );
        assert_eq!(
            core_b
                .storage()
                .kv_get("com.community.todo", "todo.cache.ui")
                .unwrap(),
            None
        );

        // Reconcile summary should report `com.community.todo` in remote_only_plugin_data
        // since it is not installed locally in `installed_plugins`.
        let reconcile = core_b.sync_get_reconcile_summary().unwrap();
        assert!(reconcile
            .remote_only_plugin_data
            .iter()
            .any(|p| p.plugin_id == "com.community.todo"));

        // Concurrent edits on both devices -> conflict preservation.
        core_a
            .storage()
            .kv_set_raw(
                "com.community.todo",
                "todo.items.v1",
                r#"{"items":["Buy milk","Call Alice"]}"#,
                10_000,
            )
            .unwrap();
        core_b
            .storage()
            .kv_set_raw(
                "com.community.todo",
                "todo.items.v1",
                r#"{"items":["Buy milk","Call Bob"]}"#,
                20_000,
            )
            .unwrap();

        let r3 = core_a.sync_run_now().await.unwrap();
        assert!(r3.ok);

        let r4 = core_b.sync_run_now().await.unwrap();
        assert!(r4.ok);
        assert_eq!(r4.conflicts, 1);
        assert!(!r4.conflict_titles.is_empty());

        // Main key kept newer version (Device B, ts=20_000), losing version (Device A) saved in `.sync-conflict-*`.
        let main_val = core_b
            .storage()
            .kv_get("com.community.todo", "todo.items.v1")
            .unwrap()
            .unwrap();
        assert_eq!(
            main_val,
            serde_json::json!({ "items": ["Buy milk", "Call Bob"] })
        );
        let all_rows = core_b
            .storage()
            .kv_list_namespace("com.community.todo")
            .unwrap();
        let conflict_row = all_rows
            .iter()
            .find(|(k, _, _)| k.starts_with("todo.items.v1.sync-conflict-"))
            .expect("losing value must be preserved in .sync-conflict-* key");
        assert!(conflict_row.1.contains("Call Alice"));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn ledger_v2_concurrent_transaction_merge_preserves_both_devices() {
        let root = std::env::temp_dir().join(format!("uoffice-sync-ledger-{}", Uuid::new_v4()));
        let sync_dir = root.join("sync");
        std::fs::create_dir_all(&sync_dir).unwrap();

        let core_a = crate::OfficeCore::with_options(root.join("dev-a"), false).unwrap();
        let core_b = crate::OfficeCore::with_options(root.join("dev-b"), false).unwrap();

        core_a
            .sync_save_config(make_test_local_folder_input(
                &sync_dir,
                "Device-A",
                false,
                None,
                None,
            ))
            .unwrap();
        core_b
            .sync_save_config(make_test_local_folder_input(
                &sync_dir,
                "Device-B",
                false,
                None,
                None,
            ))
            .unwrap();

        // Initial shared ledger state on Device A.
        let initial = serde_json::json!({
            "version": 2,
            "books": [{ "id": "book-1", "name": "Daily", "updatedAt": 1000 }],
            "transactions": [{ "id": "tx-0", "bookId": "book-1", "date": "2026-04-01", "amount": 10, "updatedAt": 1000 }],
            "activeBookId": "book-1",
            "activeMonth": "2026-04",
            "initialized": true
        });
        core_a
            .storage()
            .kv_set("com.uoffice.ledger", "ledger.state.v2", &initial)
            .unwrap();

        assert!(core_a.sync_run_now().await.unwrap().ok);
        assert!(core_b.sync_run_now().await.unwrap().ok);

        // Device A adds tx-a; Device B concurrently adds tx-b and switches activeMonth locally.
        let state_a = serde_json::json!({
            "version": 2,
            "books": [
                { "id": "book-1", "name": "Daily", "updatedAt": 1000 },
                { "id": "book-a", "name": "Travel A", "updatedAt": 2000 }
            ],
            "transactions": [
                { "id": "tx-0", "bookId": "book-1", "date": "2026-04-01", "amount": 10, "updatedAt": 1000 },
                { "id": "tx-a", "bookId": "book-1", "date": "2026-04-02", "amount": 55, "updatedAt": 2000 }
            ],
            "activeBookId": "book-a",
            "activeMonth": "2026-04",
            "initialized": true
        });
        let state_b = serde_json::json!({
            "version": 2,
            "books": [
                { "id": "book-1", "name": "Daily", "updatedAt": 1000 },
                { "id": "book-b", "name": "Project B", "updatedAt": 2100 }
            ],
            "transactions": [
                { "id": "tx-0", "bookId": "book-1", "date": "2026-04-01", "amount": 10, "updatedAt": 1000 },
                { "id": "tx-b", "bookId": "book-1", "date": "2026-04-03", "amount": 88, "updatedAt": 2100 }
            ],
            "activeBookId": "book-b",
            "activeMonth": "2026-03",
            "initialized": true
        });
        core_a
            .storage()
            .kv_set("com.uoffice.ledger", "ledger.state.v2", &state_a)
            .unwrap();
        core_b
            .storage()
            .kv_set("com.uoffice.ledger", "ledger.state.v2", &state_b)
            .unwrap();

        // A uploads first, then B syncs -> smart L2 merge combines both without data loss!
        assert!(core_a.sync_run_now().await.unwrap().ok);
        let rb = core_b.sync_run_now().await.unwrap();
        assert!(rb.ok);
        assert_eq!(rb.conflicts, 0, "L2 merge should resolve cleanly without conflict copy");

        let merged_b = core_b
            .storage()
            .kv_get("com.uoffice.ledger", "ledger.state.v2")
            .unwrap()
            .unwrap();
        let tx_ids_b: HashSet<&str> = merged_b["transactions"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|t| t["id"].as_str())
            .collect();
        assert!(tx_ids_b.contains("tx-0"));
        assert!(tx_ids_b.contains("tx-a"));
        assert!(tx_ids_b.contains("tx-b"));
        assert_eq!(merged_b["activeBookId"], "book-b");
        assert_eq!(merged_b["activeMonth"], "2026-03");

        // A syncs again and receives the merged ledger including tx-b.
        let ra2 = core_a.sync_run_now().await.unwrap();
        assert!(ra2.ok);
        let merged_a = core_a
            .storage()
            .kv_get("com.uoffice.ledger", "ledger.state.v2")
            .unwrap()
            .unwrap();
        let tx_ids_a: HashSet<&str> = merged_a["transactions"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|t| t["id"].as_str())
            .collect();
        assert!(tx_ids_a.contains("tx-a"));
        assert!(tx_ids_a.contains("tx-b"));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn workspace_profile_reconcile_and_e2ee_ai_secrets_guard() {
        let root = std::env::temp_dir().join(format!("uoffice-sync-profile-{}", Uuid::new_v4()));
        let plain_sync_dir = root.join("sync-plain");
        let e2ee_sync_dir = root.join("sync-e2ee");
        std::fs::create_dir_all(&plain_sync_dir).unwrap();
        std::fs::create_dir_all(&e2ee_sync_dir).unwrap();

        let core_a = crate::OfficeCore::with_options(root.join("dev-a"), false).unwrap();
        let core_b = crate::OfficeCore::with_options(root.join("dev-b"), false).unwrap();

        // Seed Device A with:
        // 1. An installed non-builtin plugin (missing on Device B)
        core_a
            .storage()
            .with_main_db(|conn| {
                conn.execute(
                    "INSERT INTO installed_plugins (
                        plugin_id, version, is_builtin, enabled, install_path,
                        manifest_json, sha256, sort_order, installed_at, updated_at
                     ) VALUES (?1, ?2, 0, 1, ?3, ?4, ?5, 10, 1000, 2000)",
                    params![
                        "com.example.kanban",
                        "1.2.0",
                        "/tmp/kanban",
                        r#"{"id":"com.example.kanban","kind":"app","name":"Kanban Board","platforms":["windows","macos"],"sourceUrl":"https://registry.example.com/kanban.uop"}"#,
                        "abc123"
                    ],
                )?;
                Ok(())
            })
            .unwrap();

        // 2. Appearance + shortcuts prefs on Device A (including device-local fields that MUST NOT leak)
        core_a
            .storage()
            .kv_set(
                "com.uoffice.host",
                "preferences.v1",
                &serde_json::json!({
                    "version": 1,
                    "locale": "en-US",
                    "themePreference": "dark",
                    "lightPalette": "eyecare",
                    "accentColor": "emerald",
                    "activeThemeRef": { "source": "plugin", "pluginId": "com.uoffice.theme-bamboo", "themeId": "bamboo" },
                    "bootThemeVars": { "shouldNotSync": true },
                    "uiZoom": 120,
                    "keybindings": { "commandPalette": "Ctrl+K" },
                    "actionRingEnabled": true,
                    "actionRingMiddleClick": false
                }),
            )
            .unwrap();

        // 3. Cloud AI provider (with API key) + local CLI & localhost providers (MUST NOT sync!)
        core_a
            .ai_provider_save(
                &crate::AiProviderConfig {
                    id: "cloud-custom".into(),
                    name: "Cloud Custom".into(),
                    protocol: "openai_compatible".into(),
                    base_url: "https://api.example.com/v1".into(),
                    models: vec!["gpt-4.1".into()],
                    default_model: "gpt-4.1".into(),
                    enabled: true,
                    mode: "cloud".into(),
                    headers: HashMap::new(),
                    timeout_secs: Some(60),
                    proxy_url: None,
                },
                Some("sk-super-secret-cloud-key"),
                false,
            )
            .unwrap();
        core_a
            .ai_provider_save(
                &crate::AiProviderConfig {
                    id: "local-cli".into(),
                    name: "Local Claude CLI".into(),
                    protocol: "cli_claude".into(),
                    base_url: "cli://claude".into(),
                    models: vec!["claude-sonnet".into()],
                    default_model: "claude-sonnet".into(),
                    enabled: true,
                    mode: "cli".into(),
                    headers: HashMap::new(),
                    timeout_secs: Some(60),
                    proxy_url: None,
                },
                None,
                false,
            )
            .unwrap();
        core_a
            .ai_provider_save(
                &crate::AiProviderConfig {
                    id: "local-lmstudio".into(),
                    name: "LM Studio".into(),
                    protocol: "openai_compatible".into(),
                    base_url: "http://127.0.0.1:1234/v1".into(),
                    models: vec!["qwen".into()],
                    default_model: "qwen".into(),
                    enabled: true,
                    mode: "local".into(),
                    headers: HashMap::new(),
                    timeout_secs: Some(60),
                    proxy_url: None,
                },
                Some("sk-local-never-sync"),
                false,
            )
            .unwrap();

        // Part 1: Plaintext sync (`e2ee_enabled = false`) MUST NEVER upload `ai-secrets.uoe1`!
        core_a
            .sync_save_config(make_test_local_folder_input(
                &plain_sync_dir,
                "Workstation-A",
                false,
                None,
                None,
            ))
            .unwrap();
        let plain_res = core_a.sync_run_now().await.unwrap();
        assert!(plain_res.ok);
        assert!(
            !plain_sync_dir
                .join(".uoffice-sync")
                .join("ai-secrets.uoe1")
                .exists(),
            "ai-secrets.uoe1 MUST NOT be written when e2ee_enabled == false"
        );
        assert!(
            !plain_sync_dir
                .join(".uoffice-sync")
                .join("meta")
                .join("ai-secrets.uoe1")
                .exists(),
            "ai-secrets.uoe1 MUST NOT be written when e2ee_enabled == false"
        );
        // Verify plaintext workspace-profile.json does NOT contain secret or local providers.
        let plain_profile_text = std::fs::read_to_string(
            plain_sync_dir
                .join(".uoffice-sync")
                .join("workspace-profile.json"),
        )
        .unwrap();
        assert!(!plain_profile_text.contains("sk-super-secret-cloud-key"));
        assert!(!plain_profile_text.contains("local-cli"));
        assert!(!plain_profile_text.contains("local-lmstudio"));
        assert!(plain_profile_text.contains("cloud-custom"));

        // Part 2: E2EE sync (`e2ee_enabled = true`, `ai_secrets_e2ee = true`) syncs profile + encrypted secrets!
        core_b
            .storage()
            .kv_set(
                "com.uoffice.host",
                "preferences.v1",
                &serde_json::json!({
                    "version": 1,
                    "locale": "zh-CN",
                    "themePreference": "light",
                    "activeThemeRef": null,
                    "bootThemeVars": { "oldLocalCache": true },
                    "bootThemeArtwork": { "oldBg": "x" },
                    "uiZoom": 90
                }),
            )
            .unwrap();
        // Give Device A a newer timestamp on preferences.v1 than Device B for deterministic win.
        core_a
            .storage()
            .kv_set_raw(
                "com.uoffice.host",
                "preferences.v1",
                &core_a
                    .storage()
                    .kv_get("com.uoffice.host", "preferences.v1")
                    .unwrap()
                    .unwrap()
                    .to_string(),
                Utc::now().timestamp_millis() + 50_000,
            )
            .unwrap();

        core_a
            .sync_save_config(make_test_local_folder_input(
                &e2ee_sync_dir,
                "Workstation-A",
                true,
                Some("strong-passphrase-2026"),
                None,
            ))
            .unwrap();
        core_b
            .sync_save_config(make_test_local_folder_input(
                &e2ee_sync_dir,
                "Laptop-B",
                true,
                Some("strong-passphrase-2026"),
                None,
            ))
            .unwrap();

        let ra = core_a.sync_run_now().await.unwrap();
        assert!(ra.ok);

        // Verify ai-secrets.uoe1 exists and is UOE1 ciphertext (NOT plaintext!).
        let secrets_bytes = std::fs::read(
            e2ee_sync_dir
                .join(".uoffice-sync")
                .join("meta")
                .join("ai-secrets.uoe1"),
        )
        .expect("encrypted ai-secrets.uoe1 must exist under E2EE");
        assert!(crypto::is_encrypted_blob(&secrets_bytes));
        assert!(
            !String::from_utf8_lossy(&secrets_bytes).contains("sk-super-secret-cloud-key"),
            "secret must be encrypted on disk"
        );

        let rb = core_b.sync_run_now().await.unwrap();
        assert!(rb.ok);
        assert!(rb.profile_changed);
        assert!(rb.ai_providers_changed);

        // Verify Device B appearance merged safely: synced fields updated, uiZoom=90 preserved,
        // and stale bootThemeVars/bootThemeArtwork cleared because activeThemeRef changed!
        let prefs_b = core_b
            .storage()
            .kv_get("com.uoffice.host", "preferences.v1")
            .unwrap()
            .unwrap();
        assert_eq!(prefs_b["themePreference"], "dark");
        assert_eq!(prefs_b["locale"], "en-US");
        assert_eq!(prefs_b["accentColor"], "emerald");
        assert_eq!(prefs_b["uiZoom"], 90, "device-local uiZoom must be preserved");
        assert!(
            prefs_b["bootThemeVars"].is_null(),
            "stale bootThemeVars must be cleared when activeThemeRef changed"
        );
        assert!(
            prefs_b["bootThemeArtwork"].is_null(),
            "stale bootThemeArtwork must be cleared when activeThemeRef changed"
        );
        assert_eq!(prefs_b["keybindings"]["commandPalette"], "Ctrl+K");
        assert_eq!(prefs_b["actionRingMiddleClick"], false);

        // Verify Device B received cloud-custom provider + its API key, and NOT local providers!
        let providers_b = core_b.ai_provider_list().unwrap();
        let cloud_b = providers_b
            .iter()
            .find(|p| p.id == "cloud-custom")
            .expect("cloud provider synced to Device B");
        assert!(cloud_b.has_api_key, "E2EE AI secret must be imported into Device B");
        assert!(
            !providers_b.iter().any(|p| p.id == "local-cli" || p.id == "local-lmstudio"),
            "local/CLI providers must never sync"
        );
        let exported_b = core_b
            .llm()
            .export_provider_secrets(&["cloud-custom".to_string()])
            .unwrap();
        assert_eq!(
            exported_b.get("cloud-custom").map(String::as_str),
            Some("sk-super-secret-cloud-key")
        );

        // Verify missing_extensions reconcile summary & dismiss.
        let reconcile_b = core_b.sync_get_reconcile_summary().unwrap();
        assert_eq!(reconcile_b.remote_device_name.as_deref(), Some("Workstation-A"));
        assert!(reconcile_b
            .missing_extensions
            .iter()
            .any(|e| e.id == "com.example.kanban" && !e.local_only));

        core_b.sync_dismiss_reconcile().unwrap();
        let after_dismiss = core_b.sync_get_reconcile_summary().unwrap();
        assert!(after_dismiss.missing_extensions.is_empty());

        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn turning_off_ai_providers_blocks_e2ee_secret_upload_and_import() {
        let root = std::env::temp_dir().join(format!("uoffice-sync-e2ee-guard-{}", Uuid::new_v4()));
        let sync_dir = root.join("sync");
        std::fs::create_dir_all(&sync_dir).unwrap();

        let core_a = crate::OfficeCore::with_options(root.join("dev-a"), false).unwrap();
        let core_b = crate::OfficeCore::with_options(root.join("dev-b"), false).unwrap();

        core_a
            .ai_provider_save(
                &crate::AiProviderConfig {
                    id: "cloud-secret-guard".into(),
                    name: "Guard Cloud".into(),
                    protocol: "openai_compatible".into(),
                    base_url: "https://api.example.com/v1".into(),
                    models: vec!["gpt-4.1".into()],
                    default_model: "gpt-4.1".into(),
                    enabled: true,
                    mode: "cloud".into(),
                    headers: HashMap::new(),
                    timeout_secs: Some(60),
                    proxy_url: None,
                },
                Some("sk-must-not-upload-when-ai-providers-off"),
                false,
            )
            .unwrap();

        let mut scope_off = SyncScopeConfig::default();
        scope_off.ai_providers = false;
        scope_off.ai_secrets_e2ee = true;

        core_a
            .sync_save_config(make_test_local_folder_input(
                &sync_dir,
                "Device-A",
                true,
                Some("pass-1234"),
                Some(scope_off.clone()),
            ))
            .unwrap();

        let ra = core_a.sync_run_now().await.unwrap();
        assert!(ra.ok);
        assert!(
            !sync_dir
                .join(".uoffice-sync")
                .join("meta")
                .join("ai-secrets.uoe1")
                .exists(),
            "ai-secrets.uoe1 MUST NOT be uploaded when scope.ai_providers == false"
        );

        // Now Device A turns ai_providers ON and uploads the secret; Device B with ai_providers OFF
        // must NOT import it!
        let mut scope_on = SyncScopeConfig::default();
        scope_on.ai_providers = true;
        scope_on.ai_secrets_e2ee = true;
        core_a
            .sync_save_config(make_test_local_folder_input(
                &sync_dir,
                "Device-A",
                true,
                Some("pass-1234"),
                Some(scope_on),
            ))
            .unwrap();
        assert!(core_a.sync_run_now().await.unwrap().ok);
        assert!(sync_dir
            .join(".uoffice-sync")
            .join("meta")
            .join("ai-secrets.uoe1")
            .exists());

        core_b
            .sync_save_config(make_test_local_folder_input(
                &sync_dir,
                "Device-B",
                true,
                Some("pass-1234"),
                Some(scope_off),
            ))
            .unwrap();
        assert!(core_b.sync_run_now().await.unwrap().ok);
        let exported_b = core_b
            .llm()
            .export_provider_secrets(&["cloud-secret-guard".to_string()])
            .unwrap();
        assert!(
            exported_b.is_empty(),
            "Device B with scope.ai_providers == false must NOT import E2EE secrets"
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn fresh_device_first_sync_adopts_remote_profile_even_with_newer_local_defaults() {
        let root = std::env::temp_dir().join(format!("uoffice-sync-fresh-dev-{}", Uuid::new_v4()));
        let sync_dir = root.join("sync");
        std::fs::create_dir_all(&sync_dir).unwrap();

        let core_a = crate::OfficeCore::with_options(root.join("dev-a"), false).unwrap();
        let core_b = crate::OfficeCore::with_options(root.join("dev-b"), false).unwrap();

        // Device A configured appearance, shortcuts, extensions KV, and a marketplace plugin
        // WITHOUT sourceUrl/downloadUrl (real .uop archive manifest) and without `kind`.
        core_a
            .storage()
            .with_main_db(|conn| {
                conn.execute(
                    "INSERT INTO installed_plugins (
                        plugin_id, version, is_builtin, enabled, install_path,
                        manifest_json, sha256, sort_order, installed_at, updated_at
                     ) VALUES (?1, ?2, 0, 1, ?3, ?4, ?5, 10, 1000, 2000)",
                    params![
                        "com.example.pomodoro",
                        "1.0.0",
                        "/tmp/pomodoro",
                        r#"{"id":"com.example.pomodoro","name":"Pomodoro"}"#,
                        "sha-pomo"
                    ],
                )?;
                conn.execute(
                    "INSERT INTO installed_plugins (
                        plugin_id, version, is_builtin, enabled, install_path,
                        manifest_json, sha256, sort_order, installed_at, updated_at
                     ) VALUES (?1, ?2, 0, 1, ?3, ?4, ?5, 11, 1000, 2000)",
                    params![
                        "com.example.sideload",
                        "0.1.0",
                        "/tmp/sideload",
                        r#"{"id":"com.example.sideload","name":"Sideload","localOnly":true}"#,
                        "sha-side"
                    ],
                )?;
                Ok(())
            })
            .unwrap();

        core_a
            .storage()
            .kv_set_raw(
                "com.uoffice.host",
                "preferences.v1",
                &serde_json::json!({
                    "version": 1,
                    "locale": "en-US",
                    "themePreference": "dark",
                    "accentColor": "rose",
                    "keybindings": { "commandPalette": "Ctrl+Shift+P" },
                    "actionRingEnabled": true
                })
                .to_string(),
                10_000,
            )
            .unwrap();
        core_a
            .storage()
            .kv_set_raw(
                "com.uoffice.host",
                "marketplace.sources.v1",
                r#"[{"id":"custom","url":"https://registry.example.com"}]"#,
                10_000,
            )
            .unwrap();
        core_a
            .storage()
            .kv_set_raw(
                "com.uoffice.host",
                "marketplace.disabled_skills.v1",
                r#"["skill.noisy"]"#,
                10_000,
            )
            .unwrap();
        core_a
            .storage()
            .kv_set_raw(
                "com.uoffice.host",
                "rail.order.v1",
                r#"["com.uoffice.notes","com.uoffice.ledger"]"#,
                10_000,
            )
            .unwrap();

        core_a
            .sync_save_config(make_test_local_folder_input(
                &sync_dir,
                "Device-A",
                false,
                None,
                None,
            ))
            .unwrap();
        assert!(core_a.sync_run_now().await.unwrap().ok);

        // Fresh Device B boots later with factory defaults whose `updated_at` is MUCH NEWER
        // than Device A's remote config, and has `rail.order.v1` seeded while `sources` &
        // `disabled_skills` are None.
        let future_ts = Utc::now().timestamp_millis() + 600_000;
        core_b
            .storage()
            .kv_set_raw(
                "com.uoffice.host",
                "preferences.v1",
                &serde_json::json!({
                    "version": 1,
                    "locale": "zh-CN",
                    "themePreference": "light",
                    "accentColor": "blue",
                    "keybindings": { "commandPalette": "Ctrl+K" },
                    "actionRingEnabled": false
                })
                .to_string(),
                future_ts,
            )
            .unwrap();
        core_b
            .storage()
            .kv_set_raw(
                "com.uoffice.host",
                "rail.order.v1",
                r#"["com.uoffice.notes"]"#,
                future_ts,
            )
            .unwrap();

        core_b
            .sync_save_config(make_test_local_folder_input(
                &sync_dir,
                "Device-B",
                false,
                None,
                None,
            ))
            .unwrap();
        let rb = core_b.sync_run_now().await.unwrap();
        assert!(rb.ok);

        // Device B MUST adopt Device A's appearance, shortcuts, and extensions KV!
        let prefs_b = core_b
            .storage()
            .kv_get("com.uoffice.host", "preferences.v1")
            .unwrap()
            .unwrap();
        assert_eq!(prefs_b["locale"], "en-US");
        assert_eq!(prefs_b["themePreference"], "dark");
        assert_eq!(prefs_b["accentColor"], "rose");
        assert_eq!(prefs_b["keybindings"]["commandPalette"], "Ctrl+Shift+P");
        assert_eq!(prefs_b["actionRingEnabled"], true);

        assert_eq!(
            core_b
                .storage()
                .kv_get("com.uoffice.host", "marketplace.sources.v1")
                .unwrap(),
            Some(serde_json::json!([{"id":"custom","url":"https://registry.example.com"}]))
        );
        assert_eq!(
            core_b
                .storage()
                .kv_get("com.uoffice.host", "marketplace.disabled_skills.v1")
                .unwrap(),
            Some(serde_json::json!(["skill.noisy"]))
        );
        assert_eq!(
            core_b
                .storage()
                .kv_get("com.uoffice.host", "rail.order.v1")
                .unwrap(),
            Some(serde_json::json!(["com.uoffice.notes", "com.uoffice.ledger"]))
        );

        // Defect #1 assertions: missing extension without `sourceUrl` has `local_only == false`
        // and fallback `kind == "plugin"`, while explicit `"localOnly": true` is preserved.
        let rec_b = core_b.sync_get_reconcile_summary().unwrap();
        let pomo = rec_b
            .missing_extensions
            .iter()
            .find(|e| e.id == "com.example.pomodoro")
            .expect("pomodoro missing extension");
        assert!(!pomo.local_only, "missing sourceUrl must default local_only to false");
        assert_eq!(pomo.kind, "plugin", "missing kind must fall back to 'plugin'");
        let side = rec_b
            .missing_extensions
            .iter()
            .find(|e| e.id == "com.example.sideload")
            .expect("sideload missing extension");
        assert!(side.local_only, "explicit localOnly: true must be honored");

        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn reconcile_dismiss_persists_across_syncs_until_remote_set_changes() {
        let root = std::env::temp_dir().join(format!("uoffice-sync-dismiss-{}", Uuid::new_v4()));
        let sync_dir = root.join("sync");
        std::fs::create_dir_all(&sync_dir).unwrap();

        let core_a = crate::OfficeCore::with_options(root.join("dev-a"), false).unwrap();
        let core_b = crate::OfficeCore::with_options(root.join("dev-b"), false).unwrap();

        core_a
            .storage()
            .with_main_db(|conn| {
                conn.execute(
                    "INSERT INTO installed_plugins (
                        plugin_id, version, is_builtin, enabled, install_path,
                        manifest_json, sha256, sort_order, installed_at, updated_at
                     ) VALUES (?1, ?2, 0, 1, ?3, ?4, ?5, 10, 1000, 2000)",
                    params![
                        "com.example.kanban",
                        "1.0.0",
                        "/tmp/kanban",
                        r#"{"id":"com.example.kanban","kind":"plugin","name":"Kanban"}"#,
                        "sha-k1"
                    ],
                )?;
                Ok(())
            })
            .unwrap();

        core_a
            .sync_save_config(make_test_local_folder_input(
                &sync_dir,
                "Device-A",
                false,
                None,
                None,
            ))
            .unwrap();
        core_b
            .sync_save_config(make_test_local_folder_input(
                &sync_dir,
                "Device-B",
                false,
                None,
                None,
            ))
            .unwrap();

        assert!(core_a.sync_run_now().await.unwrap().ok);
        let rb1 = core_b.sync_run_now().await.unwrap();
        assert!(rb1.ok);
        assert_eq!(
            rb1.reconcile.as_ref().unwrap().missing_extensions.len(),
            1
        );

        // User dismisses reconcile banner on Device B.
        core_b.sync_dismiss_reconcile().unwrap();
        assert!(core_b
            .sync_get_reconcile_summary()
            .unwrap()
            .missing_extensions
            .is_empty());

        // Subsequent sync with unchanged remote set MUST keep banner dismissed!
        let rb2 = core_b.sync_run_now().await.unwrap();
        assert!(rb2.ok);
        assert!(
            rb2.reconcile.as_ref().unwrap().missing_extensions.is_empty(),
            "dismissed reconcile must stay suppressed across subsequent syncs"
        );
        assert!(core_b
            .sync_get_reconcile_summary()
            .unwrap()
            .missing_extensions
            .is_empty());

        // Device A installs a second plugin -> remote missing set changes!
        core_a
            .storage()
            .with_main_db(|conn| {
                conn.execute(
                    "INSERT INTO installed_plugins (
                        plugin_id, version, is_builtin, enabled, install_path,
                        manifest_json, sha256, sort_order, installed_at, updated_at
                     ) VALUES (?1, ?2, 0, 1, ?3, ?4, ?5, 11, 2000, 3000)",
                    params![
                        "com.example.calendar",
                        "1.0.0",
                        "/tmp/calendar",
                        r#"{"id":"com.example.calendar","kind":"plugin","name":"Calendar"}"#,
                        "sha-c1"
                    ],
                )?;
                Ok(())
            })
            .unwrap();
        assert!(core_a.sync_run_now().await.unwrap().ok);

        // Device B syncs again -> banner MUST re-appear because the remote missing set changed!
        let rb3 = core_b.sync_run_now().await.unwrap();
        assert!(rb3.ok);
        let rec3 = core_b.sync_get_reconcile_summary().unwrap();
        assert_eq!(rec3.missing_extensions.len(), 2);

        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn malicious_manifest_rel_path_and_invalid_plugin_ids_are_ignored() {
        let root = std::env::temp_dir().join(format!("uoffice-sync-path-sec-{}", Uuid::new_v4()));
        let sync_dir = root.join("sync");
        std::fs::create_dir_all(&sync_dir).unwrap();

        // Place a sentinel file outside sync_dir to ensure path traversal can NEVER read it!
        let outside_secret = root.join("outside-secret.json");
        std::fs::write(
            &outside_secret,
            r#"{"pluginId":"com.community.todo","key":"todo.items.v1","value":{"stolen":true},"updatedAt":9999}"#,
        )
        .unwrap();

        let core_a = crate::OfficeCore::with_options(root.join("dev-a"), false).unwrap();
        let core_b = crate::OfficeCore::with_options(root.join("dev-b"), false).unwrap();

        core_a
            .sync_save_config(make_test_local_folder_input(
                &sync_dir,
                "Device-A",
                false,
                None,
                None,
            ))
            .unwrap();
        core_b
            .sync_save_config(make_test_local_folder_input(
                &sync_dir,
                "Device-B",
                false,
                None,
                None,
            ))
            .unwrap();

        core_a
            .storage()
            .kv_set(
                "com.community.todo",
                "todo.items.v1",
                &serde_json::json!({ "safe": true }),
            )
            .unwrap();
        assert!(core_a.sync_run_now().await.unwrap().ok);

        // Tamper with remote manifest.json:
        // 1. Replace `relPath` of valid `com.community.todo` entry with a `../outside-secret.json` traversal!
        // 2. Inject an invalid plugin_id `../../evil` and an entry with an invalid `keyHash`.
        let manifest_file = sync_dir.join(".uoffice-sync").join("manifest.json");
        let mut manifest_val: JsonValue =
            serde_json::from_str(&std::fs::read_to_string(&manifest_file).unwrap()).unwrap();
        manifest_val["pluginKv"]["com.community.todo"]["todo.items.v1"]["relPath"] =
            JsonValue::String("../outside-secret.json".to_string());
        manifest_val["pluginKv"]["com.community.todo"]["todo.badhash"] = serde_json::json!({
            "key": "todo.badhash",
            "keyHash": "../../outside-secret",
            "rev": 1,
            "sha256": "deadbeef",
            "updatedAt": 5000,
            "sizeBytes": 10,
            "relPath": "../outside-secret.json"
        });
        manifest_val["pluginKv"]["../../evil"] = serde_json::json!({
            "k": {
                "key": "k",
                "keyHash": "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
                "rev": 1,
                "sha256": "deadbeef",
                "updatedAt": 5000,
                "sizeBytes": 10
            }
        });
        std::fs::write(
            &manifest_file,
            serde_json::to_vec_pretty(&manifest_val).unwrap(),
        )
        .unwrap();

        // Device B syncs: MUST ignore tampered `relPath`, use canonical path, skip invalid
        // plugin_id and invalid key_hash, and NEVER read `outside-secret.json`!
        let rb = core_b.sync_run_now().await.unwrap();
        assert!(rb.ok);
        assert_eq!(
            core_b
                .storage()
                .kv_get("com.community.todo", "todo.items.v1")
                .unwrap(),
            Some(serde_json::json!({ "safe": true }))
        );
        assert_eq!(
            core_b
                .storage()
                .kv_get("com.community.todo", "todo.badhash")
                .unwrap(),
            None
        );
        let rec_b = core_b.sync_get_reconcile_summary().unwrap();
        assert!(
            !rec_b
                .remote_only_plugin_data
                .iter()
                .any(|p| p.plugin_id == "../../evil"),
            "invalid plugin IDs must be excluded from remote_only_plugin_data"
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn ledger_tie_break_official_doc_prune_and_bundled_plugin_exclusion() {
        // Defect #4a: Ledger equal timestamp prefers local, and does NOT inject `initialized: false`.
        let local_ledger = serde_json::json!({
            "version": 2,
            "books": [{ "id": "b1", "name": "Local Book", "updatedAt": 1000 }],
            "transactions": [{ "id": "tx1", "date": "2026-04-01", "amount": 42, "updatedAt": 1000 }]
        });
        let remote_ledger = serde_json::json!({
            "version": 2,
            "books": [{ "id": "b1", "name": "Remote Book", "updatedAt": 1000 }],
            "transactions": [{ "id": "tx1", "date": "2026-04-01", "amount": 99, "updatedAt": 1000 }]
        });
        let merged = plugin_kv_codec::try_merge_ledger_state_v2(&local_ledger, &remote_ledger)
            .expect("ledger merge");
        assert_eq!(merged["books"][0]["name"], "Local Book");
        assert_eq!(merged["transactions"][0]["amount"], 42);
        assert!(
            merged.get("initialized").is_none(),
            "must NOT inject initialized: false when absent in both local and remote"
        );

        // Defect #4b & #7: Official-doc orphan draft pruning & bundled plugins excluded from remote_only_plugin_data.
        let root = std::env::temp_dir().join(format!("uoffice-sync-odoc-{}", Uuid::new_v4()));
        let sync_dir = root.join("sync");
        std::fs::create_dir_all(&sync_dir).unwrap();

        let core_a = crate::OfficeCore::with_options(root.join("dev-a"), false).unwrap();
        let core_b = crate::OfficeCore::with_options(root.join("dev-b"), false).unwrap();

        let mut scope = SyncScopeConfig::default();
        scope
            .enabled_plugin_data_ids
            .push("com.uoffice.official-doc".to_string());

        core_a
            .sync_save_config(make_test_local_folder_input(
                &sync_dir,
                "Device-A",
                false,
                None,
                Some(scope.clone()),
            ))
            .unwrap();
        core_b
            .sync_save_config(make_test_local_folder_input(
                &sync_dir,
                "Device-B",
                false,
                None,
                Some(scope),
            ))
            .unwrap();

        // Seed two official-doc drafts + ledger on Device A and sync to Device B.
        core_a
            .storage()
            .kv_set(
                "com.uoffice.ledger",
                "ledger.state.v2",
                &serde_json::json!({ "version": 2, "books": [], "transactions": [] }),
            )
            .unwrap();
        core_a
            .storage()
            .kv_set(
                "com.uoffice.official-doc",
                "official-doc.draft.v3:doc-1",
                &serde_json::json!({ "id": "doc-1", "title": "Doc 1" }),
            )
            .unwrap();
        core_a
            .storage()
            .kv_set(
                "com.uoffice.official-doc",
                "official-doc.draft.v3:doc-2",
                &serde_json::json!({ "id": "doc-2", "title": "Doc 2" }),
            )
            .unwrap();
        core_a
            .storage()
            .kv_set(
                "com.uoffice.official-doc",
                "official-doc.index.v3",
                &serde_json::json!({
                    "version": 3,
                    "activeDraftId": "doc-2",
                    "items": [
                        { "id": "doc-1", "title": "Doc 1", "updatedAt": 1000 },
                        { "id": "doc-2", "title": "Doc 2", "updatedAt": 2000 }
                    ]
                }),
            )
            .unwrap();

        assert!(core_a.sync_run_now().await.unwrap().ok);
        assert!(core_b.sync_run_now().await.unwrap().ok);

        // Defect #7: bundled plugins (`com.uoffice.ledger`, `com.uoffice.official-doc`) MUST NOT
        // appear in `remote_only_plugin_data`!
        let rec_b = core_b.sync_get_reconcile_summary().unwrap();
        assert!(
            !rec_b.remote_only_plugin_data.iter().any(|p| {
                p.plugin_id == "com.uoffice.ledger" || p.plugin_id == "com.uoffice.official-doc"
            }),
            "bundled core plugins must be excluded from remote_only_plugin_data"
        );

        // Device A deletes `doc-2` draft (while Device B concurrently modifies index so L2 merge
        // would otherwise keep `doc-2` as a ghost entry!).
        core_a
            .storage()
            .kv_delete("com.uoffice.official-doc", "official-doc.draft.v3:doc-2")
            .unwrap();
        core_a
            .storage()
            .kv_set(
                "com.uoffice.official-doc",
                "official-doc.index.v3",
                &serde_json::json!({
                    "version": 3,
                    "activeDraftId": "doc-1",
                    "items": [
                        { "id": "doc-1", "title": "Doc 1", "updatedAt": 1000 }
                    ]
                }),
            )
            .unwrap();
        // Device B edits doc-1 title in index concurrently.
        core_b
            .storage()
            .kv_set(
                "com.uoffice.official-doc",
                "official-doc.index.v3",
                &serde_json::json!({
                    "version": 3,
                    "activeDraftId": "doc-2",
                    "items": [
                        { "id": "doc-1", "title": "Doc 1 Edited", "updatedAt": 3000 },
                        { "id": "doc-2", "title": "Doc 2", "updatedAt": 2000 }
                    ]
                }),
            )
            .unwrap();

        assert!(core_a.sync_run_now().await.unwrap().ok);
        assert!(core_b.sync_run_now().await.unwrap().ok);

        // On Device B, `doc-2` draft was deleted AND `official-doc.index.v3` MUST have pruned `doc-2`!
        assert_eq!(
            core_b
                .storage()
                .kv_get("com.uoffice.official-doc", "official-doc.draft.v3:doc-2")
                .unwrap(),
            None
        );
        let idx_b = core_b
            .storage()
            .kv_get("com.uoffice.official-doc", "official-doc.index.v3")
            .unwrap()
            .unwrap();
        let item_ids: Vec<&str> = idx_b["items"]
            .as_array()
            .unwrap()
            .iter()
            .filter_map(|i| i["id"].as_str())
            .collect();
        assert_eq!(item_ids, vec!["doc-1"], "deleted ghost draft must be pruned from index");
        assert_eq!(idx_b["activeDraftId"], "doc-1");

        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn ai_provider_local_detection_plaintext_sanitization_and_deletion_propagation() {
        // Defect #5a: comprehensive `is_local_ai_provider` checks.
        assert!(profile_codec::is_local_ai_provider("cli_claude", "cli://claude", "cloud"));
        assert!(profile_codec::is_local_ai_provider("openai_compatible", "https://api.example.com/v1", "local"));
        assert!(profile_codec::is_local_ai_provider("openai_compatible", "https://api.example.com/v1", "cli"));
        assert!(profile_codec::is_local_ai_provider("openai_compatible", "http://127.0.0.2:11434/v1", "cloud"));
        assert!(profile_codec::is_local_ai_provider("openai_compatible", "http://127.255.0.1:8080/v1", "cloud"));
        assert!(profile_codec::is_local_ai_provider("openai_compatible", "http://0.0.0.0:8000/v1", "cloud"));
        assert!(profile_codec::is_local_ai_provider("openai_compatible", "http://[::1]:11434/v1", "cloud"));
        assert!(profile_codec::is_local_ai_provider("openai_compatible", "http://my-mac.local:11434/v1", "cloud"));
        assert!(!profile_codec::is_local_ai_provider("openai_compatible", "https://api.openai.com/v1", "cloud"));

        let root = std::env::temp_dir().join(format!("uoffice-sync-ai-sec-{}", Uuid::new_v4()));
        let plain_dir = root.join("sync-plain");
        let e2ee_dir = root.join("sync-e2ee");
        std::fs::create_dir_all(&plain_dir).unwrap();
        std::fs::create_dir_all(&e2ee_dir).unwrap();

        let core_a = crate::OfficeCore::with_options(root.join("dev-a"), false).unwrap();
        let core_b = crate::OfficeCore::with_options(root.join("dev-b"), false).unwrap();

        // Save a cloud provider with sensitive headers & proxy credentials on Device A.
        let mut headers = HashMap::new();
        headers.insert("Authorization".to_string(), "Bearer top-secret-hdr".to_string());
        headers.insert("X-API-Key".to_string(), "hdr-api-key-secret".to_string());
        headers.insert("Proxy-Authorization".to_string(), "Basic secret-proxy-auth".to_string());
        headers.insert("X-Custom-Org".to_string(), "acme-corp".to_string());

        core_a
            .ai_provider_save(
                &crate::AiProviderConfig {
                    id: "cloud-sanitized".into(),
                    name: "Sanitized Cloud".into(),
                    protocol: "openai_compatible".into(),
                    base_url: "https://api.example.com/v1".into(),
                    models: vec!["gpt-4.1".into()],
                    default_model: "gpt-4.1".into(),
                    enabled: true,
                    mode: "cloud".into(),
                    headers,
                    timeout_secs: Some(60),
                    proxy_url: Some("http://alice:superpass@proxy.example.com:8080".into()),
                },
                Some("sk-cloud-key-1"),
                false,
            )
            .unwrap();

        // Defect #5b: Plaintext sync must strip sensitive headers and proxy user:pass@.
        core_a
            .sync_save_config(make_test_local_folder_input(
                &plain_dir,
                "Device-A",
                false,
                None,
                None,
            ))
            .unwrap();
        assert!(core_a.sync_run_now().await.unwrap().ok);

        let plain_profile = std::fs::read_to_string(
            plain_dir.join(".uoffice-sync").join("workspace-profile.json"),
        )
        .unwrap();
        assert!(!plain_profile.contains("top-secret-hdr"));
        assert!(!plain_profile.contains("hdr-api-key-secret"));
        assert!(!plain_profile.contains("secret-proxy-auth"));
        assert!(!plain_profile.contains("alice:superpass"));
        assert!(plain_profile.contains("acme-corp"));
        assert!(plain_profile.contains("proxy.example.com:8080"));

        // Defect #5c: Deletion propagation for cloud provider + E2EE secret without touching local providers!
        core_b
            .ai_provider_save(
                &crate::AiProviderConfig {
                    id: "local-box".into(),
                    name: "Local Box".into(),
                    protocol: "openai_compatible".into(),
                    base_url: "http://127.0.0.5:11434/v1".into(),
                    models: vec!["qwen".into()],
                    default_model: "qwen".into(),
                    enabled: true,
                    mode: "local".into(),
                    headers: HashMap::new(),
                    timeout_secs: Some(60),
                    proxy_url: None,
                },
                None,
                false,
            )
            .unwrap();

        core_a
            .sync_save_config(make_test_local_folder_input(
                &e2ee_dir,
                "Device-A",
                true,
                Some("pass-e2ee-del"),
                None,
            ))
            .unwrap();
        core_b
            .sync_save_config(make_test_local_folder_input(
                &e2ee_dir,
                "Device-B",
                true,
                Some("pass-e2ee-del"),
                None,
            ))
            .unwrap();

        assert!(core_a.sync_run_now().await.unwrap().ok);
        assert!(core_b.sync_run_now().await.unwrap().ok);

        // Device B received cloud-sanitized and its secret.
        assert!(core_b
            .ai_provider_list()
            .unwrap()
            .iter()
            .any(|p| p.id == "cloud-sanitized" && p.has_api_key));

        // Device A deletes cloud-sanitized and syncs.
        core_a.ai_provider_delete("cloud-sanitized").unwrap();
        assert!(core_a.sync_run_now().await.unwrap().ok);

        // Device B syncs: cloud-sanitized & its secret MUST be deleted, while local-box MUST survive!
        assert!(core_b.sync_run_now().await.unwrap().ok);
        let list_b = core_b.ai_provider_list().unwrap();
        assert!(
            !list_b.iter().any(|p| p.id == "cloud-sanitized"),
            "deleted cloud provider must propagate deletion to Device B"
        );
        assert!(
            list_b.iter().any(|p| p.id == "local-box"),
            "local provider on Device B must NEVER be deleted by cloud deletion propagation"
        );
        let secrets_b = core_b
            .llm()
            .export_provider_secrets(&["cloud-sanitized".to_string()])
            .unwrap();
        assert!(
            secrets_b.is_empty(),
            "deleted cloud provider secret must be removed on Device B"
        );

        let _ = std::fs::remove_dir_all(&root);
    }

    #[tokio::test]
    async fn noop_sync_deduplicates_logs_and_preserves_base_timestamps() {
        let root = std::env::temp_dir().join(format!("uoffice-sync-noop-{}", Uuid::new_v4()));
        let sync_dir = root.join("remote");
        let app_dir = root.join("app");
        std::fs::create_dir_all(&sync_dir).unwrap();
        std::fs::create_dir_all(&app_dir).unwrap();

        let core = crate::OfficeCore::with_options(app_dir, false).unwrap();
        core.sync_save_config(make_test_local_folder_input(
            &sync_dir,
            "Device-Noop",
            false,
            None,
            None,
        ))
        .unwrap();

        // First sync uploads initial state.
        let r1 = core.sync_run_now().await.unwrap();
        assert!(r1.ok);
        let base_after_first = core.sync.load_base_entities().unwrap();

        // Second & third syncs are no-ops: base_entities timestamps stay identical and
        // consecutive no-op log rows are collapsed into a single entry.
        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        let r2 = core.sync_run_now().await.unwrap();
        assert!(is_noop_sync_result(&r2));
        let base_after_second = core.sync.load_base_entities().unwrap();
        assert_eq!(base_after_first, base_after_second);

        tokio::time::sleep(std::time::Duration::from_millis(20)).await;
        let r3 = core.sync_run_now().await.unwrap();
        assert!(is_noop_sync_result(&r3));

        let status = core.sync_get_status().unwrap();
        let noop_count = status
            .history
            .iter()
            .filter(|item| is_noop_sync_result(item))
            .count();
        assert_eq!(noop_count, 1, "consecutive no-op sync logs should collapse into one row");
        assert_eq!(status.last_sync_at, Some(r3.timestamp));

        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn target_fingerprint_tracks_e2ee_for_webdav_and_s3() {
        let mut cfg = StoredSyncConfig::default_with_device("dev-1".to_string());
        cfg.provider = SyncProviderKind::Webdav;
        cfg.webdav.url = "https://dav.example.com/dav".to_string();
        cfg.webdav.username = "alice".to_string();
        cfg.e2ee_enabled = false;
        let fp_plain = cfg.target_fingerprint();
        cfg.e2ee_enabled = true;
        let fp_e2ee = cfg.target_fingerprint();
        assert_ne!(fp_plain, fp_e2ee);

        cfg.provider = SyncProviderKind::S3;
        cfg.s3.endpoint = "https://s3.example.com".to_string();
        cfg.s3.bucket = "bkt".to_string();
        cfg.s3.region = "us-east-1".to_string();
        cfg.e2ee_enabled = false;
        let s3_plain = cfg.target_fingerprint();
        cfg.e2ee_enabled = true;
        let s3_e2ee = cfg.target_fingerprint();
        assert_ne!(s3_plain, s3_e2ee);
    }

    #[test]
    fn merge_concurrent_remote_manifest_preserves_untouched_peer_entries() {
        let initial = RemoteManifest::new("dev-a");
        let mut current = initial.clone();
        current.notes.insert(
            "note-a".to_string(),
            RemoteNoteEntry {
                id: "note-a".to_string(),
                rev: 1,
                sha256: "sha-a".to_string(),
                updated_at: 100,
                deleted_at: None,
                rel_path: None,
            },
        );

        let mut latest = initial.clone();
        latest.device_id = "dev-b".to_string();
        latest.updated_at = 200;
        latest.notes.insert(
            "note-b".to_string(),
            RemoteNoteEntry {
                id: "note-b".to_string(),
                rev: 1,
                sha256: "sha-b".to_string(),
                updated_at: 200,
                deleted_at: None,
                rel_path: None,
            },
        );

        merge_concurrent_remote_manifest(&mut current, &initial, &latest);
        assert!(current.notes.contains_key("note-a"));
        assert!(current.notes.contains_key("note-b"));
    }

    #[tokio::test]
    async fn plugin_manifest_syncable_false_and_exclude_keys_are_respected() {
        let root = std::env::temp_dir().join(format!("uoffice-sync-policy-{}", Uuid::new_v4()));
        let sync_dir = root.join("remote");
        let app_dir = root.join("app");
        std::fs::create_dir_all(&sync_dir).unwrap();
        std::fs::create_dir_all(&app_dir).unwrap();

        let core = crate::OfficeCore::with_options(app_dir, false).unwrap();
        // Register two installed plugins: one syncable=false, one with syncExcludeKeys.
        core.storage
            .with_main_db(|conn| {
                conn.execute(
                    "INSERT INTO installed_plugins (
                        plugin_id, version, is_builtin, enabled, install_path,
                        manifest_json, sha256, sort_order, installed_at, updated_at
                     ) VALUES (?1, '1.0.0', 0, 1, '/tmp/p1', ?2, 'sha1', 0, 1, 1),
                              (?3, '1.0.0', 0, 1, '/tmp/p2', ?4, 'sha2', 1, 1, 1)",
                    params![
                        "com.test.device-only",
                        r#"{"id":"com.test.device-only","name":"Device Only","syncable":false}"#,
                        "com.test.partial",
                        r#"{"id":"com.test.partial","name":"Partial","syncExcludeKeys":["device:*","exact-secret"]}"#,
                    ],
                )?;
                Ok(())
            })
            .unwrap();

        core.storage
            .kv_set("com.test.device-only", "cred", &serde_json::json!({"k": "v"}))
            .unwrap();
        core.storage
            .kv_set("com.test.partial", "device:id", &serde_json::json!("dev-1"))
            .unwrap();
        core.storage
            .kv_set("com.test.partial", "exact-secret", &serde_json::json!("s3cr3t"))
            .unwrap();
        core.storage
            .kv_set("com.test.partial", "shared:data", &serde_json::json!({"ok": true}))
            .unwrap();

        let mut scope = SyncScopeConfig::default();
        scope.enabled_plugin_data_ids.push("com.test.device-only".to_string());
        scope.enabled_plugin_data_ids.push("com.test.partial".to_string());

        core.sync_save_config(make_test_local_folder_input(
            &sync_dir,
            "Device-Policy",
            false,
            None,
            Some(scope),
        ))
        .unwrap();

        let res = core.sync_run_now().await.unwrap();
        assert!(res.ok);

        // Storage stats must report local_only for syncable=false and exclude filtered keys.
        let stats = core.sync_list_plugin_storage_stats().unwrap();
        let dev_stat = stats.iter().find(|s| s.plugin_id == "com.test.device-only").unwrap();
        assert_eq!(dev_stat.sync_mode, "local_only");
        let part_stat = stats.iter().find(|s| s.plugin_id == "com.test.partial").unwrap();
        assert_eq!(part_stat.key_count, 1);

        // Remote manifest must NOT include com.test.device-only or excluded keys from com.test.partial.
        let manifest_raw = std::fs::read(sync_dir.join(".uoffice-sync/manifest.json")).unwrap();
        let manifest: RemoteManifest = serde_json::from_slice(&manifest_raw).unwrap();
        assert!(!manifest.plugin_kv.contains_key("com.test.device-only"));
        let partial_remote = manifest.plugin_kv.get("com.test.partial").unwrap();
        assert!(partial_remote.contains_key("shared:data"));
        assert!(!partial_remote.contains_key("device:id"));
        assert!(!partial_remote.contains_key("exact-secret"));

        let _ = std::fs::remove_dir_all(&root);
    }
}
