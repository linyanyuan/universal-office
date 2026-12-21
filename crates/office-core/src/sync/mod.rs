pub mod crypto;
pub mod local_folder;
pub mod notes_codec;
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
const MAX_SYNC_LOGS: usize = 20;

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
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncConfigInput {
    pub enabled: bool,
    pub provider: SyncProviderKind,
    pub auto_sync: bool,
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
struct StoredSyncConfig {
    enabled: bool,
    provider: SyncProviderKind,
    auto_sync: bool,
    interval_mins: u32,
    e2ee_enabled: bool,
    device_id: String,
    device_name: String,
    webdav: WebDavSyncConfig,
    s3: S3SyncConfig,
    local_folder: LocalFolderSyncConfig,
}

impl StoredSyncConfig {
    fn default_with_device(device_id: String) -> Self {
        Self {
            enabled: false,
            provider: SyncProviderKind::None,
            auto_sync: false,
            interval_mins: 15,
            e2ee_enabled: false,
            device_id,
            device_name: default_device_name(),
            webdav: WebDavSyncConfig::default(),
            s3: S3SyncConfig::default(),
            local_folder: LocalFolderSyncConfig::default(),
        }
    }

    fn target_fingerprint(&self) -> String {
        match self.provider {
            SyncProviderKind::None => "none".to_string(),
            SyncProviderKind::Webdav => format!(
                "webdav|{}|{}|{}",
                self.webdav.url.trim(),
                self.webdav.username.trim(),
                self.webdav.remote_path.trim()
            ),
            SyncProviderKind::S3 => format!(
                "s3|{}|{}|{}|{}",
                self.s3.endpoint.trim(),
                self.s3.bucket.trim(),
                self.s3.prefix.trim(),
                self.s3.force_path_style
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
struct RemoteManifest {
    version: u32,
    updated_at: i64,
    device_id: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    folders_sha256: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    folders_updated_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    vault_lock_sha256: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    vault_lock_updated_at: Option<i64>,
    #[serde(default)]
    notes: HashMap<String, RemoteNoteEntry>,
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
        }
    }
}

#[derive(Debug, Clone)]
struct BaseEntityRow {
    rev: i64,
    sha256: String,
    updated_at: i64,
    deleted_at: Option<i64>,
    remote_etag: Option<String>,
}

enum SyncRemote {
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

    async fn get_bytes(&self, rel_path: &str) -> AppResult<Option<Vec<u8>>> {
        match self {
            SyncRemote::WebDav(a) => a.get_bytes(rel_path).await,
            SyncRemote::S3(a) => a.get_bytes(rel_path).await,
            SyncRemote::LocalFolder(a) => a.get_bytes(rel_path),
        }
    }

    async fn put_bytes(&self, rel_path: &str, data: &[u8]) -> AppResult<Option<String>> {
        match self {
            SyncRemote::WebDav(a) => a.put_bytes(rel_path, data).await,
            SyncRemote::S3(a) => a.put_bytes(rel_path, data).await,
            SyncRemote::LocalFolder(a) => a.put_bytes(rel_path, data),
        }
    }

    async fn delete(&self, rel_path: &str) -> AppResult<()> {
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

    fn meta_prefix(&self, e2ee_enabled: bool) -> &'static str {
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
        Ok(Self {
            storage,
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

        let next = StoredSyncConfig {
            enabled: input.enabled,
            provider: input.provider,
            auto_sync: input.auto_sync,
            interval_mins: input.interval_mins.clamp(1, 1440),
            e2ee_enabled: input.e2ee_enabled,
            device_id: prev.device_id.clone(),
            device_name,
            webdav,
            s3,
            local_folder,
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
                interval_mins: inp.interval_mins.clamp(1, 1440),
                e2ee_enabled: inp.e2ee_enabled,
                device_id: stored.device_id,
                device_name: inp.device_name.unwrap_or(stored.device_name),
                webdav: inp.webdav,
                s3: inp.s3,
                local_folder: inp.local_folder,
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
        let mut base_entities = self.load_base_entities()?;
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

        // 3. Sync folders first so folder paths are accurate when exporting/importing notes.
        let (folders_changed_local, folders_changed_remote, next_folders_sha) = self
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
        let mut scanned_notes_cache: HashMap<String, (SyncNoteRecord, String)> = HashMap::new();
        if readable_md_mode {
            if let SyncRemote::LocalFolder(ref folder_adapter) = remote {
                let default_folder_id = local_state
                    .folders
                    .first()
                    .map(|f| f.id.clone())
                    .unwrap_or_else(|| "default".to_string());
                let scanned = folder_adapter.scan_markdown_files()?;
                let mut seen_ids = HashSet::new();

                for file in scanned {
                    let rel_dir = file
                        .rel_path
                        .rsplit_once('/')
                        .map(|(d, _)| d)
                        .unwrap_or("");
                    let fallback_fid = if rel_dir.is_empty() || rel_dir == "_trash" {
                        default_folder_id.clone()
                    } else {
                        ensure_folder_for_rel_dir(&mut local_state.folders, rel_dir, &default_folder_id)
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
        let now_ms = Utc::now().timestamp_millis();
        let mut next_base_entities: HashMap<(String, String), BaseEntityRow> = HashMap::new();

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
                            let dl_sha = note_content_sha256(&downloaded_note);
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
                            let remote_sha = note_content_sha256(&remote_note);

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
                            let dl_sha = note_content_sha256(&downloaded_note);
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

        // 8. Upload updated manifest to remote.
        if remote_manifest_dirty {
            remote_manifest.updated_at = Utc::now().timestamp_millis();
            remote_manifest.device_id = cfg.device_id.clone();
            let raw_manifest = serde_json::to_vec_pretty(&remote_manifest)?;
            let encoded = encode_payload(&raw_manifest, e2ee_key.as_ref())?;
            remote.put_bytes(&manifest_path, &encoded).await?;
        }

        // 9. Persist updated base snapshot in SQLite `sync_entities`.
        next_base_entities.insert(
            (ENTITY_TYPE_FOLDERS.to_string(), "all".to_string()),
            BaseEntityRow {
                rev: 1,
                sha256: next_folders_sha,
                updated_at: now_ms,
                deleted_at: None,
                remote_etag: None,
            },
        );
        if let Some(vsha) = next_vault_sha {
            next_base_entities.insert(
                (ENTITY_TYPE_VAULT_LOCK.to_string(), "default".to_string()),
                BaseEntityRow {
                    rev: 1,
                    sha256: vsha,
                    updated_at: now_ms,
                    deleted_at: None,
                    remote_etag: None,
                },
            );
        }
        base_entities.clear();
        self.replace_base_entities(&next_base_entities)?;

        let duration_ms = started.elapsed().as_millis() as u64;
        let message = if conflicts > 0 {
            format!(
                "同步完成：上传 {uploaded}，下载 {downloaded}，删除 {deleted}，发现 {conflicts} 个冲突（已自动保留冲突副本）"
            )
        } else if uploaded == 0 && downloaded == 0 && deleted == 0 {
            "已是最新状态，无需变更".to_string()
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
            local_changed: local_state_dirty,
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
            if !local_state.folders.is_empty() {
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

            if !local_changed && remote_changed || local_state.folders.is_empty() {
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
        let id = Uuid::new_v4().to_string();
        let json = serde_json::to_string(result)?;
        let created_at = result.timestamp;
        self.storage.with_main_db(|conn| {
            let tx = conn.transaction()?;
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

fn encode_payload(plain: &[u8], e2ee_key: Option<&[u8; 32]>) -> AppResult<Vec<u8>> {
    match e2ee_key {
        Some(key) => crypto::encrypt_bytes(key, plain),
        None => Ok(plain.to_vec()),
    }
}

fn decode_payload(raw: &[u8], e2ee_key: Option<&[u8; 32]>) -> AppResult<Vec<u8>> {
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

fn ensure_referenced_folders_exist(
    folders: &mut Vec<SyncFolderRecord>,
    notes: &[SyncNoteRecord],
) {
    let mut existing_ids: HashSet<String> = folders.iter().map(|f| f.id.clone()).collect();
    for note in notes {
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
