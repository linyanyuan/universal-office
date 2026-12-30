pub mod cli_agent;
pub mod context_reader;
pub mod diagnostics;
pub mod error;
pub mod external_files;
pub mod files;
pub mod llm_proxy;
pub mod plugin_mgr;
pub mod plugin_publish;
mod secret_vault;
pub mod storage;
pub mod sync;
pub mod system_prefs;
pub mod updater;

use std::collections::HashMap;
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::{Deserialize, Serialize};
use serde_json::{Map as JsonMap, Value as JsonValue};
use url::Url;

pub use cli_agent::{CliLoginLaunchResult, CliProviderStatus};
pub use context_reader::{LocalContextAttachment, LocalImageFile, LocalTextFile};
pub use diagnostics::{
    DiagnosticLogsBundle, FeedbackEnvironmentInput, FeedbackScreenshotInput,
    SubmitFeedbackRequest, SubmitFeedbackResult, DEFAULT_FEEDBACK_GATEWAY_URL,
};
pub use error::{AppError, AppResult};
pub use external_files::{ExternalNoteCheckResult, ExternalNoteFileInfo};
pub use files::{FileRegistry, OpenedFileHandle};
pub use llm_proxy::{
    build_http_client, resolve_endpoint_url, AiProviderConfig, AiProviderView, FetchModelsRequest,
    FetchModelsResult, FetchedModelInfo, HttpProxyOptions, HttpProxyResponse, LlmProxy,
    LocalProviderDiscovery, StreamEvent, TestConnectionRequest, TestConnectionResult,
};
pub use plugin_mgr::{
    DevMountInfo, PluginEntry, PluginInstallPreview, PluginManager, PluginManifest, PluginRecord,
    RegistryFetchResult, ResolvedAsset, SkillIndexItem,
};
pub use plugin_publish::{
    AdminModerateResult, AdminModerationQueue, AdminQueueItem, AdminTokenStatus, GithubTokenStatus,
    ManagedPublishedPlugin, PluginPublisher, PreparedPublishPackage, PublishMetadataInput,
    PublishPreflightCheck, PublishSubmitResult, SkillDraftInput, SubmissionStatusItem,
    ThemeDraftAsset, ThemeDraftInput, UnpublishResult, WithdrawSubmissionResult,
    DEFAULT_UPSTREAM_REGISTRY_REPO,
};
pub use secret_vault::SecretVault;
pub use storage::{
    AiMessageRecord, AiSessionRecord, SearchDocInput, SearchHit, SqlExecuteResult, Storage,
};
pub use sync::{
    is_plugin_data_enabled, LocalFolderSyncConfig, S3SyncConfig, SyncConfigInput, SyncConfigView,
    SyncEngine, SyncPluginStorageStat, SyncProviderKind, SyncReconcileSummary,
    SyncRemotePluginDataSummary, SyncRunResult, SyncScopeConfig, SyncStatusView, SyncTestResult,
    SyncWorkspaceExtensionEntry, WebDavSyncConfig,
};
pub use system_prefs::{AutostartState, SystemFontInfo};
pub use updater::{
    AppUpdater, InstallKind, UpdateApplyResult, UpdateAssetInfo, UpdateChannel, UpdateCheckResult,
    UpdateDownloadProgress, UpdateDownloadResult,
};

const BOOTSTRAP_CONFIG_FILE: &str = "bootstrap.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BootstrapConfig {
    pub custom_data_dir: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DataDirChangeResult {
    pub ok: bool,
    pub target_dir: String,
    pub migrated: bool,
    pub requires_restart: bool,
    pub message: String,
}

/// Resolves the active data directory by reading `<default_dir>/bootstrap.json`.
/// Returns `(active_dir, is_custom)`. Falls back to `(default_dir, false)` when
/// the file is absent, malformed, empty, or invalid.
pub fn resolve_active_data_dir(default_dir: &Path) -> (PathBuf, bool) {
    let bootstrap_path = default_dir.join(BOOTSTRAP_CONFIG_FILE);
    let raw = match fs::read_to_string(&bootstrap_path) {
        Ok(text) => text,
        Err(_) => return (default_dir.to_path_buf(), false),
    };

    let cfg: BootstrapConfig = match serde_json::from_str(&raw) {
        Ok(parsed) => parsed,
        Err(_) => return (default_dir.to_path_buf(), false),
    };

    let Some(custom_raw) = cfg.custom_data_dir else {
        return (default_dir.to_path_buf(), false);
    };
    let trimmed = custom_raw.trim();
    if trimmed.is_empty() || trimmed.contains('\0') {
        return (default_dir.to_path_buf(), false);
    }

    let custom_path = clean_path(&PathBuf::from(trimmed));
    if !custom_path.is_absolute() || custom_path.is_file() {
        return (default_dir.to_path_buf(), false);
    }

    if paths_equivalent(&custom_path, default_dir) {
        return (default_dir.to_path_buf(), false);
    }

    (custom_path, true)
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SystemInfo {
    pub app_name: String,
    pub app_version: String,
    pub platform: String,
    pub arch: String,
    pub data_dir: String,
    pub default_data_dir: String,
    pub is_custom_data_dir: bool,
    pub pending_data_dir: Option<String>,
}

#[derive(Debug, Clone)]
pub struct OfficeCore {
    data_dir: PathBuf,
    default_data_dir: PathBuf,
    is_custom_data_dir: bool,
    pending_data_dir: Arc<Mutex<Option<String>>>,
    storage: Arc<Storage>,
    plugins: Arc<PluginManager>,
    publisher: Arc<PluginPublisher>,
    llm: Arc<LlmProxy>,
    files: Arc<FileRegistry>,
    sync: Arc<SyncEngine>,
    updater: Arc<AppUpdater>,
}

impl OfficeCore {
    pub fn new(app_data_dir: impl Into<PathBuf>) -> AppResult<Self> {
        Self::with_options(app_data_dir, true)
    }

    pub fn with_options(app_data_dir: impl Into<PathBuf>, use_os_keyring: bool) -> AppResult<Self> {
        let dir = app_data_dir.into();
        Self::with_default_dir(dir.clone(), dir, use_os_keyring)
    }

    pub fn with_default_dir(
        active_data_dir: impl Into<PathBuf>,
        default_data_dir: impl Into<PathBuf>,
        use_os_keyring: bool,
    ) -> AppResult<Self> {
        let data_dir = clean_path(&active_data_dir.into());
        let default_data_dir = clean_path(&default_data_dir.into());
        diagnostics::attach_log_dir(&data_dir.join("logs"));
        let is_custom_data_dir = !paths_equivalent(&data_dir, &default_data_dir);
        let storage = Arc::new(Storage::new(&data_dir)?);
        let secret_vault = Arc::new(SecretVault::new(default_data_dir.clone()));
        let files = Arc::new(FileRegistry::new());
        let plugins = Arc::new(PluginManager::new(Arc::clone(&storage), Arc::clone(&files)));
        let publisher = Arc::new(PluginPublisher::new(
            Arc::clone(&storage),
            Arc::clone(&secret_vault),
            use_os_keyring,
        ));
        let llm = Arc::new(LlmProxy::with_secret_vault(
            Arc::clone(&storage),
            Arc::clone(&secret_vault),
            use_os_keyring,
        )?);
        let sync = Arc::new(SyncEngine::with_llm(
            Arc::clone(&storage),
            Arc::clone(&secret_vault),
            use_os_keyring,
            Some(Arc::clone(&llm)),
        )?);
        let updater = Arc::new(AppUpdater::new(data_dir.clone()));

        Ok(Self {
            data_dir,
            default_data_dir,
            is_custom_data_dir,
            pending_data_dir: Arc::new(Mutex::new(None)),
            storage,
            plugins,
            publisher,
            llm,
            files,
            sync,
            updater,
        })
    }

    pub fn data_dir_path(&self) -> &Path {
        &self.data_dir
    }

    pub fn storage(&self) -> &Storage {
        &self.storage
    }

    pub fn plugins(&self) -> &PluginManager {
        &self.plugins
    }

    pub fn publisher(&self) -> &PluginPublisher {
        &self.publisher
    }

    // -------------------------------------------------------------------------
    // Plugin Publish Facade
    // -------------------------------------------------------------------------

    pub fn plugin_publish_prepare(
        &self,
        source_path: &Path,
        is_dir: bool,
    ) -> AppResult<PreparedPublishPackage> {
        self.publisher.prepare_package(source_path, is_dir)
    }

    pub fn plugin_publish_prepare_skill(
        &self,
        draft: &SkillDraftInput,
    ) -> AppResult<PreparedPublishPackage> {
        self.publisher.prepare_skill_draft(draft)
    }

    pub fn plugin_publish_prepare_theme(
        &self,
        draft: &ThemeDraftInput,
    ) -> AppResult<PreparedPublishPackage> {
        self.publisher.prepare_theme_draft(draft)
    }

    pub fn plugin_publish_list_managed(&self) -> AppResult<Vec<ManagedPublishedPlugin>> {
        self.publisher.list_managed_plugins()
    }

    pub async fn plugin_publish_unpublish(
        &self,
        gateway_url: &str,
        plugin_id: &str,
        reason: &str,
    ) -> AppResult<UnpublishResult> {
        self.publisher
            .unpublish_via_gateway(gateway_url, plugin_id, reason)
            .await
    }

    pub async fn plugin_publish_fetch_statuses(
        &self,
        gateway_url: &str,
    ) -> AppResult<Vec<SubmissionStatusItem>> {
        self.publisher.fetch_submission_statuses(gateway_url).await
    }

    pub async fn plugin_publish_withdraw(
        &self,
        gateway_url: &str,
        plugin_id: &str,
    ) -> AppResult<WithdrawSubmissionResult> {
        self.publisher
            .withdraw_submission(gateway_url, plugin_id)
            .await
    }

    pub fn plugin_admin_status(&self) -> AppResult<AdminTokenStatus> {
        self.publisher.admin_status()
    }

    pub async fn plugin_admin_set_token(
        &self,
        gateway_url: &str,
        token: &str,
    ) -> AppResult<AdminTokenStatus> {
        self.publisher.admin_set_token(gateway_url, token).await
    }

    pub fn plugin_admin_clear_token(&self) -> AppResult<AdminTokenStatus> {
        self.publisher.admin_clear_token()
    }

    pub async fn plugin_admin_list_queue(
        &self,
        gateway_url: &str,
    ) -> AppResult<AdminModerationQueue> {
        self.publisher.admin_list_queue(gateway_url).await
    }

    pub async fn plugin_admin_moderate(
        &self,
        gateway_url: &str,
        plugin_id: &str,
        action: &str,
        reason: Option<&str>,
        pr_number: Option<u64>,
    ) -> AppResult<AdminModerateResult> {
        self.publisher
            .admin_moderate(gateway_url, plugin_id, action, reason, pr_number)
            .await
    }

    pub async fn plugin_market_api(
        &self,
        gateway_base_url: &str,
        path: &str,
        method: &str,
        payload: Option<JsonValue>,
    ) -> AppResult<JsonValue> {
        self.publisher
            .market_api_request(gateway_base_url, path, method, payload)
            .await
    }

    pub fn plugin_publish_staged_file_name(&self, staging_id: &str) -> AppResult<String> {
        self.publisher.staged_file_name(staging_id)
    }

    pub fn plugin_publish_export_uop(
        &self,
        staging_id: &str,
        dest_path: &Path,
    ) -> AppResult<String> {
        self.publisher.export_staged_uop(staging_id, dest_path)
    }

    pub async fn plugin_publish_github_token_status(
        &self,
        verify: bool,
    ) -> AppResult<GithubTokenStatus> {
        self.publisher.github_token_status(verify).await
    }

    pub async fn plugin_publish_set_github_token(
        &self,
        token: &str,
    ) -> AppResult<GithubTokenStatus> {
        self.publisher.set_github_token(token).await
    }

    pub async fn plugin_publish_via_gateway(
        &self,
        gateway_url: &str,
        meta: &PublishMetadataInput,
    ) -> AppResult<PublishSubmitResult> {
        self.publisher.publish_via_gateway(gateway_url, meta).await
    }

    pub async fn plugin_publish_via_github(
        &self,
        meta: &PublishMetadataInput,
        target_repo: Option<&str>,
    ) -> AppResult<PublishSubmitResult> {
        self.publisher.publish_via_github(meta, target_repo).await
    }

    pub fn llm(&self) -> &LlmProxy {
        &self.llm
    }

    pub fn files(&self) -> &FileRegistry {
        &self.files
    }

    pub fn sync(&self) -> &SyncEngine {
        &self.sync
    }

    // -------------------------------------------------------------------------
    // Sync Engine Facade
    // -------------------------------------------------------------------------

    pub fn sync_get_config(&self) -> AppResult<SyncConfigView> {
        self.sync.get_config()
    }

    pub fn sync_save_config(&self, input: SyncConfigInput) -> AppResult<SyncConfigView> {
        self.sync.save_config(input)
    }

    pub async fn sync_test_connection(
        &self,
        input: Option<SyncConfigInput>,
    ) -> AppResult<SyncTestResult> {
        self.sync.test_connection(input).await
    }

    pub async fn sync_run_now(&self) -> AppResult<SyncRunResult> {
        self.sync.run_now().await
    }

    pub fn sync_get_status(&self) -> AppResult<SyncStatusView> {
        self.sync.get_status()
    }

    pub fn sync_list_plugin_storage_stats(&self) -> AppResult<Vec<SyncPluginStorageStat>> {
        self.sync.list_plugin_storage_stats()
    }

    pub fn sync_get_reconcile_summary(&self) -> AppResult<SyncReconcileSummary> {
        self.sync.get_reconcile_summary()
    }

    pub fn sync_dismiss_reconcile(&self) -> AppResult<()> {
        self.sync.dismiss_reconcile()
    }

    // -------------------------------------------------------------------------
    // Local Context Reader Facade
    // -------------------------------------------------------------------------

    pub fn read_context_file(
        &self,
        path: &Path,
        max_chars: Option<usize>,
    ) -> AppResult<LocalContextAttachment> {
        context_reader::read_context_file(path, max_chars)
    }

    pub fn scan_context_folder(
        &self,
        path: &Path,
        max_files: Option<usize>,
        max_chars: Option<usize>,
    ) -> AppResult<LocalContextAttachment> {
        context_reader::scan_context_folder(path, max_files, max_chars)
    }

    pub fn read_context_path(
        &self,
        path: &Path,
        max_chars: Option<usize>,
    ) -> AppResult<LocalContextAttachment> {
        context_reader::read_context_path(path, max_chars)
    }

    pub fn read_image_data_url(
        &self,
        path: &Path,
        max_bytes: Option<usize>,
    ) -> AppResult<LocalImageFile> {
        context_reader::read_image_data_url(path, max_bytes)
    }

    pub fn register_dropped_paths(&self, paths: &[PathBuf]) -> AppResult<()> {
        self.files.register_dropped_paths(paths)
    }

    pub fn read_dropped_text_file(
        &self,
        path: &Path,
        allowed_extensions: Option<&[String]>,
        max_bytes: Option<usize>,
    ) -> AppResult<LocalTextFile> {
        if !self.files.is_dropped_path_allowed(path)? {
            return Err(AppError::PermissionDenied(
                "仅允许读取用户通过系统拖放传入的本地文件".into(),
            ));
        }
        context_reader::read_dropped_text_file(path, allowed_extensions, max_bytes)
    }

    // -------------------------------------------------------------------------
    // Plugin Management Facade
    // -------------------------------------------------------------------------

    pub fn plugin_list(&self) -> AppResult<Vec<PluginRecord>> {
        self.plugins.list_plugins()
    }

    pub fn plugin_install_local(&self, file_path: &Path) -> AppResult<PluginInstallPreview> {
        self.plugins.install_local_preview(file_path)
    }

    pub fn plugin_install_local_base64(
        &self,
        file_name: &str,
        base64_data: &str,
    ) -> AppResult<PluginInstallPreview> {
        self.plugins
            .install_local_base64_preview(file_name, base64_data)
    }

    pub fn plugin_install_dir_preview(&self, dir_path: &Path) -> AppResult<PluginInstallPreview> {
        self.plugins.install_dir_preview(dir_path)
    }

    pub fn plugin_install_skill_md(&self, file_path: &Path) -> AppResult<PluginInstallPreview> {
        self.plugins.install_skill_md_preview(file_path)
    }

    pub fn plugin_install_skill_md_base64(
        &self,
        file_name: &str,
        base64_data: &str,
    ) -> AppResult<PluginInstallPreview> {
        self.plugins
            .install_skill_md_base64_preview(file_name, base64_data)
    }

    pub async fn plugin_fetch_registry(&self, url: &str) -> AppResult<RegistryFetchResult> {
        self.plugins.fetch_registry(url).await
    }

    pub async fn plugin_download_and_preview(
        &self,
        url: &str,
        expected_sha256: Option<&str>,
        source_label: Option<&str>,
    ) -> AppResult<PluginInstallPreview> {
        self.plugins
            .download_and_preview(url, expected_sha256, source_label)
            .await
    }

    pub fn plugin_cancel_staging(&self, staging_id: &str) -> AppResult<()> {
        self.plugins.cancel_staging(staging_id)
    }

    pub fn plugin_confirm_install(
        &self,
        staging_id: &str,
        granted_permissions: Vec<String>,
    ) -> AppResult<PluginRecord> {
        self.plugins
            .confirm_install(staging_id, granted_permissions)
    }

    pub fn plugin_set_enabled(&self, plugin_id: &str, enabled: bool) -> AppResult<()> {
        self.plugins.set_enabled(plugin_id, enabled)
    }

    pub fn plugin_has_permission(&self, plugin_id: &str, required: &str) -> AppResult<bool> {
        self.plugins.has_plugin_permission(plugin_id, required)
    }

    pub fn plugin_exists(&self, plugin_id: &str) -> AppResult<bool> {
        self.plugins.has_plugin_record_or_mount(plugin_id)
    }

    pub fn plugin_uninstall(&self, plugin_id: &str, purge_data: bool) -> AppResult<()> {
        self.plugins.uninstall(plugin_id, purge_data)
    }

    pub fn plugin_reorder(&self, ordered_ids: &[String]) -> AppResult<()> {
        self.plugins.reorder(ordered_ids)
    }

    pub fn plugin_list_skills(&self) -> AppResult<Vec<SkillIndexItem>> {
        self.plugins.list_skills()
    }

    pub fn plugin_read_skill(&self, plugin_id: &str, skill_path: &str) -> AppResult<String> {
        self.plugins.read_skill(plugin_id, skill_path)
    }

    pub fn plugin_read_theme_palette(
        &self,
        plugin_id: &str,
        palette_path: &str,
    ) -> AppResult<String> {
        self.plugins.read_theme_palette(plugin_id, palette_path)
    }

    pub fn resolve_plugin_asset(
        &self,
        plugin_id: &str,
        rel_path: &str,
    ) -> AppResult<ResolvedAsset> {
        self.plugins.resolve_plugin_asset(plugin_id, rel_path)
    }

    pub fn plugin_dev_mount_dir(&self, dir_path: &Path) -> AppResult<DevMountInfo> {
        self.plugins.mount_dev_dir(dir_path)
    }

    pub fn plugin_dev_unmount_dir(&self, plugin_id: &str) -> AppResult<bool> {
        self.plugins.unmount_dev_dir(plugin_id)
    }

    pub fn plugin_dev_list_mounts(&self) -> AppResult<Vec<DevMountInfo>> {
        self.plugins.list_dev_mounts()
    }

    pub fn plugin_dev_refresh_manifest(&self, plugin_id: &str) -> AppResult<DevMountInfo> {
        self.plugins.refresh_dev_mount_manifest(plugin_id)
    }

    pub fn plugin_dev_set_auto_reload(
        &self,
        plugin_id: &str,
        auto_reload: bool,
    ) -> AppResult<DevMountInfo> {
        self.plugins.set_dev_mount_auto_reload(plugin_id, auto_reload)
    }

    pub fn plugin_dev_compute_fingerprint(&self, plugin_id: &str) -> AppResult<Option<String>> {
        self.plugins.compute_dev_mount_fingerprint(plugin_id)
    }

    // -------------------------------------------------------------------------
    // Storage & Search Facade
    // -------------------------------------------------------------------------

    pub fn storage_kv_get(&self, plugin_id: &str, key: &str) -> AppResult<Option<JsonValue>> {
        self.storage.kv_get(plugin_id, key)
    }

    pub fn storage_kv_set(&self, plugin_id: &str, key: &str, value: &JsonValue) -> AppResult<()> {
        self.storage.kv_set(plugin_id, key, value)
    }

    pub fn storage_kv_del(&self, plugin_id: &str, key: &str) -> AppResult<()> {
        self.storage.kv_del(plugin_id, key)
    }

    pub fn storage_sql_migrate(
        &self,
        plugin_id: &str,
        version: i64,
        statements: &[String],
    ) -> AppResult<()> {
        self.storage.sql_migrate(plugin_id, version, statements)
    }

    pub fn storage_sql_query(
        &self,
        plugin_id: &str,
        sql: &str,
        params: &[JsonValue],
    ) -> AppResult<Vec<JsonMap<String, JsonValue>>> {
        self.storage.sql_query(plugin_id, sql, params)
    }

    pub fn storage_sql_execute(
        &self,
        plugin_id: &str,
        sql: &str,
        params: &[JsonValue],
    ) -> AppResult<SqlExecuteResult> {
        self.storage.sql_execute(plugin_id, sql, params)
    }

    pub fn search_upsert_doc(&self, doc: &SearchDocInput) -> AppResult<()> {
        self.storage.search_upsert_doc(doc)
    }

    pub fn search_remove_doc(&self, plugin_id: &str, doc_id: &str) -> AppResult<()> {
        self.storage.search_remove_doc(plugin_id, doc_id)
    }

    pub fn search_query(
        &self,
        query: &str,
        plugin_ids: Option<&[String]>,
        limit: usize,
    ) -> AppResult<Vec<SearchHit>> {
        self.storage.search_query(query, plugin_ids, limit)
    }

    // -------------------------------------------------------------------------
    // AI & Network Proxy Facade
    // -------------------------------------------------------------------------

    pub fn ai_provider_save(
        &self,
        provider: &AiProviderConfig,
        api_key: Option<&str>,
        clear_api_key: bool,
    ) -> AppResult<()> {
        self.llm.save_provider(provider, api_key, clear_api_key)
    }

    pub fn ai_provider_list(&self) -> AppResult<Vec<AiProviderView>> {
        self.llm.list_providers()
    }

    pub fn ai_provider_delete(&self, provider_id: &str) -> AppResult<()> {
        self.llm.delete_provider(provider_id)
    }

    pub async fn ai_provider_fetch_models(
        &self,
        req: FetchModelsRequest,
    ) -> AppResult<FetchModelsResult> {
        self.llm.fetch_models(req).await
    }

    pub async fn ai_provider_test_connection(
        &self,
        req: TestConnectionRequest,
    ) -> AppResult<TestConnectionResult> {
        self.llm.test_connection(req).await
    }

    pub async fn ai_discover_local_providers(&self) -> AppResult<Vec<LocalProviderDiscovery>> {
        self.llm.discover_local_providers().await
    }

    pub async fn ai_detect_cli_providers(&self) -> AppResult<Vec<CliProviderStatus>> {
        let saved: Vec<AiProviderConfig> = self
            .llm
            .list_providers()
            .unwrap_or_default()
            .into_iter()
            .filter(|p| cli_agent::is_cli_protocol(&p.protocol))
            .map(|p| AiProviderConfig {
                id: p.id,
                name: p.name,
                protocol: p.protocol,
                base_url: p.base_url,
                models: p.models,
                default_model: p.default_model,
                enabled: p.enabled,
                mode: p.mode,
                headers: p.headers,
                timeout_secs: p.timeout_secs,
                proxy_url: p.proxy_url,
            })
            .collect();
        cli_agent::detect_cli_providers_with_providers(&saved).await
    }

    pub async fn ai_cli_launch_login(
        &self,
        cli_kind: &str,
        custom_binary: Option<&str>,
        proxy_url: Option<&str>,
        headers: Option<&HashMap<String, String>>,
    ) -> AppResult<CliLoginLaunchResult> {
        let kind = cli_agent::CliKind::from_kind(cli_kind)?;
        let matching_provider = self
            .llm
            .list_providers()
            .unwrap_or_default()
            .into_iter()
            .find(|p| p.protocol == kind.protocol());

        let effective_custom = custom_binary
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or_else(|| {
                matching_provider
                    .as_ref()
                    .and_then(|p| cli_agent::custom_binary_from_base_url(&p.base_url))
                    .map(str::to_string)
            });

        let effective_proxy = proxy_url
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string)
            .or_else(|| {
                matching_provider
                    .as_ref()
                    .and_then(|p| p.proxy_url.clone())
                    .filter(|s| !s.trim().is_empty())
            });

        let mut merged_headers = matching_provider
            .as_ref()
            .map(|p| p.headers.clone())
            .unwrap_or_default();
        if let Some(draft_headers) = headers {
            for (k, v) in draft_headers {
                let key = k.trim();
                if key.is_empty() {
                    continue;
                }
                if v.trim().is_empty() {
                    merged_headers.remove(key);
                } else {
                    merged_headers.insert(key.to_string(), v.trim().to_string());
                }
            }
        }

        let env_overrides =
            cli_agent::collect_cli_env_overrides(effective_proxy.as_deref(), Some(&merged_headers));

        cli_agent::launch_cli_login_with_env(
            cli_kind,
            effective_custom.as_deref(),
            &env_overrides,
        )
        .await
    }

    pub fn ai_session_list(&self) -> AppResult<Vec<AiSessionRecord>> {
        self.storage.ai_session_list()
    }

    pub fn ai_session_save(&self, session: &AiSessionRecord) -> AppResult<()> {
        self.storage.ai_session_save(session)
    }

    pub fn ai_session_delete(&self, session_id: &str) -> AppResult<()> {
        self.storage.ai_session_delete(session_id)
    }

    pub fn ai_message_list(&self, session_id: &str) -> AppResult<Vec<AiMessageRecord>> {
        self.storage.ai_message_list(session_id)
    }

    pub fn ai_message_save(&self, message: &AiMessageRecord) -> AppResult<()> {
        self.storage.ai_message_save(message)
    }

    pub async fn ai_stream_request<F>(
        &self,
        request_id: String,
        provider_id: &str,
        endpoint_path: &str,
        body: JsonValue,
        on_event: F,
    ) -> AppResult<()>
    where
        F: FnMut(StreamEvent) + Send,
    {
        self.llm
            .stream_request(request_id, provider_id, endpoint_path, body, on_event)
            .await
    }

    pub fn ai_abort_request(&self, request_id: &str) -> AppResult<()> {
        self.llm.abort_request(request_id)
    }

    pub async fn net_proxy_fetch(
        &self,
        plugin_id: &str,
        url: &str,
        method: &str,
        headers: Option<HashMap<String, String>>,
        body: Option<String>,
    ) -> AppResult<HttpProxyResponse> {
        self.net_proxy_fetch_with_options(
            plugin_id,
            url,
            method,
            headers,
            body,
            HttpProxyOptions::default(),
        )
        .await
    }

    pub async fn net_proxy_fetch_with_options(
        &self,
        plugin_id: &str,
        url: &str,
        method: &str,
        headers: Option<HashMap<String, String>>,
        body: Option<String>,
        options: HttpProxyOptions,
    ) -> AppResult<HttpProxyResponse> {
        const MAX_REDIRECTS: usize = 8;

        let mut current_url = Url::parse(url)?;
        if !matches!(current_url.scheme(), "http" | "https") {
            return Err(AppError::Validation(format!(
                "Unsupported URL scheme: {}",
                current_url.scheme()
            )));
        }
        let initial_host = current_url
            .host_str()
            .ok_or_else(|| AppError::Validation("URL is missing host".into()))?;
        if !self.plugins.has_net_permission(plugin_id, initial_host)? {
            return Err(AppError::PermissionDenied(format!(
                "Plugin '{plugin_id}' lacks net:http:{initial_host} permission"
            )));
        }

        let mut current_method = method.trim().to_ascii_uppercase();
        let mut current_headers = headers.unwrap_or_default();
        let mut current_body = body;
        let mut current_options = options;
        let mut collected_set_cookies: Vec<String> = Vec::new();

        for hop in 0..=MAX_REDIRECTS {
            let mut resp = self
                .llm
                .proxy_fetch_once(
                    current_url.as_str(),
                    &current_method,
                    Some(current_headers.clone()),
                    current_body.clone(),
                    &current_options,
                )
                .await?;

            let is_redirect = matches!(resp.status, 301 | 302 | 303 | 307 | 308);
            let location = if current_options.follow_redirects && is_redirect {
                resp.headers
                    .get("location")
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
            } else {
                None
            };

            let Some(loc) = location else {
                if !collected_set_cookies.is_empty() {
                    if let Some(final_sc) = resp.headers.get("set-cookie") {
                        for line in final_sc.split('\n') {
                            if !line.trim().is_empty() {
                                collected_set_cookies.push(line.to_string());
                            }
                        }
                    }
                    resp.headers
                        .insert("set-cookie".to_string(), collected_set_cookies.join("\n"));
                }
                resp.final_url = Some(current_url.to_string());
                return Ok(resp);
            };

            if hop == MAX_REDIRECTS {
                return Err(AppError::Network(format!(
                    "Too many redirects (exceeded {MAX_REDIRECTS})"
                )));
            }

            let next_url = current_url.join(&loc).map_err(|e| {
                AppError::Validation(format!("Invalid redirect Location '{loc}': {e}"))
            })?;
            if !matches!(next_url.scheme(), "http" | "https") {
                return Err(AppError::Validation(format!(
                    "Unsupported redirect URL scheme: {}",
                    next_url.scheme()
                )));
            }
            let next_host = next_url
                .host_str()
                .ok_or_else(|| AppError::Validation("Redirect URL is missing host".into()))?;
            if !self.plugins.has_net_permission(plugin_id, next_host)? {
                return Err(AppError::PermissionDenied(format!(
                    "Plugin '{plugin_id}' lacks net:http:{next_host} permission for redirect target"
                )));
            }

            let same_origin = is_same_origin(&current_url, &next_url);
            if !same_origin {
                remove_header_case_insensitive(&mut current_headers, "authorization");
                remove_header_case_insensitive(&mut current_headers, "proxy-authorization");
                remove_header_case_insensitive(&mut current_headers, "cookie");
            }

            let can_carry_set_cookie = same_origin
                || (is_same_registrable_domain(&current_url, &next_url)
                    && !(current_url.scheme().eq_ignore_ascii_case("https")
                        && next_url.scheme().eq_ignore_ascii_case("http")));
            if can_carry_set_cookie {
                if let Some(sc_header) = resp.headers.get("set-cookie") {
                    let current_host_lower = current_url
                        .host_str()
                        .map(|h| h.to_ascii_lowercase())
                        .unwrap_or_default();
                    let next_host_lower = next_host.to_ascii_lowercase();
                    let mut eligible_lines = Vec::new();
                    for line in sc_header.split('\n') {
                        let trimmed = line.trim();
                        if trimmed.is_empty() {
                            continue;
                        }
                        if same_origin
                            || set_cookie_applies_to_host(
                                trimmed,
                                &current_host_lower,
                                &next_host_lower,
                            )
                        {
                            eligible_lines.push(trimmed.to_string());
                        }
                    }
                    if !eligible_lines.is_empty() {
                        merge_set_cookies_into_request_headers(
                            &mut current_headers,
                            &eligible_lines,
                        );
                        collected_set_cookies.extend(eligible_lines);
                    }
                }
            }

            if matches!(resp.status, 301 | 302 | 303)
                && !matches!(current_method.as_str(), "GET" | "HEAD")
            {
                current_method = "GET".to_string();
                current_body = None;
                current_options.body_base64 = None;
                remove_header_case_insensitive(&mut current_headers, "content-length");
                remove_header_case_insensitive(&mut current_headers, "content-type");
            }

            current_url = next_url;
        }

        Err(AppError::Network(format!(
            "Too many redirects (exceeded {MAX_REDIRECTS})"
        )))
    }

    // -------------------------------------------------------------------------
    // File Handles & System Info
    // -------------------------------------------------------------------------

    pub fn file_register(&self, plugin_id: &str, path: PathBuf) -> AppResult<OpenedFileHandle> {
        self.files.register_file(plugin_id, path)
    }

    pub fn file_read_binary(&self, plugin_id: &str, handle_id: &str) -> AppResult<Vec<u8>> {
        self.files.read_binary(plugin_id, handle_id)
    }

    pub fn file_write_binary(
        &self,
        plugin_id: &str,
        handle_id: &str,
        data: &[u8],
    ) -> AppResult<()> {
        self.files.write_binary(plugin_id, handle_id, data)
    }

    // -------------------------------------------------------------------------
    // External Note Editing & Safe Desktop File Actions
    // -------------------------------------------------------------------------

    pub fn notes_prepare_external_file(
        &self,
        note_id: &str,
        title: &str,
        content: &str,
        is_private: bool,
    ) -> AppResult<ExternalNoteFileInfo> {
        let sync_cfg = self.sync.get_config()?;
        external_files::prepare_external_note_file(
            &self.data_dir,
            &sync_cfg,
            note_id,
            title,
            content,
            is_private,
        )
    }

    pub fn notes_check_external_file(
        &self,
        path: &str,
        expected_sha256: &str,
    ) -> AppResult<ExternalNoteCheckResult> {
        let sync_cfg = self.sync.get_config()?;
        external_files::check_external_note_file(
            &self.data_dir,
            &sync_cfg,
            path,
            expected_sha256,
        )
    }

    pub fn file_reveal_in_explorer(&self, path: &str) -> AppResult<()> {
        let sync_cfg = self.sync.get_config()?;
        external_files::reveal_file_in_explorer(&self.data_dir, &sync_cfg, path)
    }

    pub fn file_open_default(&self, path: &str) -> AppResult<()> {
        let sync_cfg = self.sync.get_config()?;
        external_files::open_file_default(&self.data_dir, &sync_cfg, path)
    }

    pub fn system_open_external_url(&self, url: &str) -> AppResult<()> {
        external_files::open_external_url(url)
    }

    pub fn validate_external_url(&self, url: &str) -> AppResult<String> {
        external_files::validate_external_http_url(url)
    }

    pub fn system_get_info(&self) -> SystemInfo {
        let platform = if cfg!(target_os = "windows") {
            "windows"
        } else if cfg!(target_os = "macos") {
            "macos"
        } else if cfg!(target_os = "android") {
            "android"
        } else {
            std::env::consts::OS
        };

        let pending_data_dir = self
            .pending_data_dir
            .lock()
            .ok()
            .and_then(|guard| guard.clone());

        SystemInfo {
            app_name: "Universal Office".into(),
            app_version: env!("CARGO_PKG_VERSION").into(),
            platform: platform.into(),
            arch: std::env::consts::ARCH.into(),
            data_dir: self.data_dir.to_string_lossy().into_owned(),
            default_data_dir: self.default_data_dir.to_string_lossy().into_owned(),
            is_custom_data_dir: self.is_custom_data_dir,
            pending_data_dir,
        }
    }

    pub fn system_set_data_dir(
        &self,
        new_dir: &str,
        migrate_data: bool,
    ) -> AppResult<DataDirChangeResult> {
        let trimmed = new_dir.trim();
        if trimmed.is_empty() {
            return Err(AppError::Validation("数据目录路径不能为空".into()));
        }
        if trimmed.contains('\0') {
            return Err(AppError::Validation("数据目录路径包含非法字符".into()));
        }

        let raw_path = PathBuf::from(trimmed);
        let target_path = if raw_path.is_absolute() {
            clean_path(&raw_path)
        } else {
            clean_path(&std::env::current_dir()?.join(raw_path))
        };

        if paths_equivalent(&target_path, &self.data_dir) {
            return Err(AppError::Validation("新目录与当前数据目录相同".into()));
        }

        if is_subpath(&target_path, &self.data_dir) {
            return Err(AppError::Validation(
                "不能将新目录设置在当前数据目录的子目录中".into(),
            ));
        }

        if target_path.exists() && target_path.is_file() {
            return Err(AppError::Validation("目标路径已存在且不是文件夹".into()));
        }

        fs::create_dir_all(&target_path)?;
        let probe_path = target_path.join(".uoffice_write_probe");
        fs::write(&probe_path, b"uoffice-write-probe")
            .map_err(|e| AppError::PermissionDenied(format!("目标目录不可写: {e}")))?;
        let _ = fs::remove_file(&probe_path);

        let normalized_target = canonical_display_path(&target_path);
        if paths_equivalent(&normalized_target, &self.data_dir) {
            return Err(AppError::Validation("新目录与当前数据目录相同".into()));
        }
        if is_subpath(&normalized_target, &self.data_dir) {
            return Err(AppError::Validation(
                "不能将新目录设置在当前数据目录的子目录中".into(),
            ));
        }

        if migrate_data {
            self.storage.checkpoint_all()?;
            for subdir in ["data", "plugins"] {
                let src_dir = self.data_dir.join(subdir);
                if src_dir.exists() {
                    copy_dir_recursive(&src_dir, &normalized_target.join(subdir))?;
                }
            }
        }

        fs::create_dir_all(&self.default_data_dir)?;
        let bootstrap_path = self.default_data_dir.join(BOOTSTRAP_CONFIG_FILE);
        let target_string = normalized_target.to_string_lossy().into_owned();

        if paths_equivalent(&normalized_target, &self.default_data_dir) {
            if bootstrap_path.exists() {
                fs::remove_file(&bootstrap_path)?;
            }
        } else {
            let cfg = BootstrapConfig {
                custom_data_dir: Some(target_string.clone()),
            };
            let json = serde_json::to_string_pretty(&cfg)?;
            fs::write(&bootstrap_path, json)?;
        }

        if let Ok(mut pending) = self.pending_data_dir.lock() {
            *pending = Some(target_string.clone());
        }

        let message = if migrate_data {
            format!("已将数据迁移至 {target_string}，重启应用后生效")
        } else {
            format!("已设置新数据目录为 {target_string}，重启应用后生效")
        };

        Ok(DataDirChangeResult {
            ok: true,
            target_dir: target_string,
            migrated: migrate_data,
            requires_restart: true,
            message,
        })
    }

    pub fn system_reset_data_dir(&self, migrate_data: bool) -> AppResult<DataDirChangeResult> {
        let default_display = canonical_display_path(&self.default_data_dir);
        let default_string = default_display.to_string_lossy().into_owned();

        if paths_equivalent(&self.data_dir, &self.default_data_dir) {
            let bootstrap_path = self.default_data_dir.join(BOOTSTRAP_CONFIG_FILE);
            if bootstrap_path.exists() {
                fs::remove_file(&bootstrap_path)?;
            }
            if let Ok(mut pending) = self.pending_data_dir.lock() {
                *pending = None;
            }
            return Ok(DataDirChangeResult {
                ok: true,
                target_dir: default_string,
                migrated: false,
                requires_restart: false,
                message: "当前已使用默认数据目录".into(),
            });
        }

        self.system_set_data_dir(&default_string, migrate_data)
    }

    pub fn system_get_autostart(&self) -> AppResult<AutostartState> {
        system_prefs::get_autostart_state()
    }

    pub fn system_set_autostart(&self, enabled: bool, minimized: bool) -> AppResult<AutostartState> {
        system_prefs::set_autostart_state(enabled, minimized)
    }

    pub fn system_repair_autostart(&self) -> AppResult<AutostartState> {
        system_prefs::repair_autostart_path_if_needed()
    }

    pub fn system_list_fonts(&self) -> AppResult<Vec<SystemFontInfo>> {
        system_prefs::list_system_fonts()
    }

    pub fn collect_diagnostic_logs(&self, max_lines: usize) -> DiagnosticLogsBundle {
        diagnostics::collect_diagnostic_logs(&self.data_dir.join("logs"), max_lines)
    }

    pub async fn submit_feedback(
        &self,
        req: SubmitFeedbackRequest,
    ) -> AppResult<SubmitFeedbackResult> {
        diagnostics::submit_feedback(req).await
    }

    // -------------------------------------------------------------------------
    // In-App Updater Facade
    // -------------------------------------------------------------------------

    pub fn updater(&self) -> &AppUpdater {
        &self.updater
    }

    pub fn updater_get_install_kind(&self) -> InstallKind {
        self.updater.get_install_kind()
    }

    pub async fn updater_check(
        &self,
        channel: Option<&str>,
        custom_mirror_url: Option<&str>,
    ) -> AppResult<UpdateCheckResult> {
        let parsed_channel = UpdateChannel::parse_opt(channel)?;
        self.updater
            .check_for_update(parsed_channel, custom_mirror_url)
            .await
    }

    pub async fn updater_download<F>(
        &self,
        download_id: String,
        download_url: String,
        file_name: String,
        expected_sha256: Option<String>,
        on_progress: F,
    ) -> AppResult<UpdateDownloadResult>
    where
        F: FnMut(UpdateDownloadProgress) + Send,
    {
        self.updater
            .download_update(
                download_id,
                download_url,
                file_name,
                expected_sha256,
                on_progress,
            )
            .await
    }

    pub fn updater_cancel_download(&self, download_id: &str) -> bool {
        self.updater.cancel_download(download_id)
    }

    pub fn updater_apply_update(
        &self,
        file_path: &str,
        install_kind: InstallKind,
    ) -> AppResult<UpdateApplyResult> {
        self.updater
            .apply_update(&self.storage, file_path, install_kind)
    }

    pub fn updater_prepare_android_apk(&self, file_path: &str) -> AppResult<PathBuf> {
        self.updater
            .prepare_android_apk_update(&self.storage, file_path)
    }
}

fn clean_path(path: &Path) -> PathBuf {
    let mut out = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::CurDir => {}
            Component::ParentDir => {
                if !matches!(
                    out.components().next_back(),
                    None | Some(Component::RootDir) | Some(Component::Prefix(_))
                ) {
                    out.pop();
                }
            }
            other => out.push(other.as_os_str()),
        }
    }
    strip_windows_verbatim(out)
}

pub(crate) fn strip_windows_verbatim(path: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        let s = path.to_string_lossy();
        if let Some(stripped) = s.strip_prefix(r"\\?\UNC\") {
            return PathBuf::from(format!(r"\\{stripped}"));
        }
        if let Some(stripped) = s.strip_prefix(r"\\?\") {
            return PathBuf::from(stripped);
        }
    }
    path
}

pub(crate) fn canonical_display_path(path: &Path) -> PathBuf {
    match fs::canonicalize(path) {
        Ok(canon) => strip_windows_verbatim(canon),
        Err(_) => clean_path(path),
    }
}

pub(crate) fn normalize_for_compare(path: &Path) -> PathBuf {
    if let Ok(canon) = fs::canonicalize(path) {
        return normalize_case(strip_windows_verbatim(canon));
    }

    let cleaned = clean_path(path);
    let mut existing = cleaned.as_path();
    let mut tail = Vec::new();
    while !existing.exists() {
        match existing.file_name() {
            Some(name) => {
                tail.push(name.to_os_string());
                match existing.parent() {
                    Some(parent) => existing = parent,
                    None => break,
                }
            }
            None => break,
        }
    }

    let mut base = fs::canonicalize(existing)
        .map(strip_windows_verbatim)
        .unwrap_or_else(|_| existing.to_path_buf());
    for part in tail.into_iter().rev() {
        base.push(part);
    }
    normalize_case(clean_path(&base))
}

fn normalize_case(path: PathBuf) -> PathBuf {
    #[cfg(windows)]
    {
        PathBuf::from(path.to_string_lossy().to_ascii_lowercase())
    }
    #[cfg(not(windows))]
    {
        path
    }
}

fn paths_equivalent(a: &Path, b: &Path) -> bool {
    normalize_for_compare(a) == normalize_for_compare(b)
}

pub(crate) fn is_subpath(candidate: &Path, parent: &Path) -> bool {
    let norm_candidate = normalize_for_compare(candidate);
    let norm_parent = normalize_for_compare(parent);
    norm_candidate != norm_parent && norm_candidate.starts_with(&norm_parent)
}

fn copy_dir_recursive(src: &Path, dst: &Path) -> AppResult<()> {
    fs::create_dir_all(dst)?;
    for entry in fs::read_dir(src)? {
        let entry = entry?;
        let file_name = entry.file_name();
        let name_str = file_name.to_string_lossy();
        let lower_name = name_str.to_ascii_lowercase();
        if lower_name.ends_with("-wal") || lower_name.ends_with("-shm") {
            continue;
        }

        let src_path = entry.path();
        let dst_path = dst.join(&file_name);
        let file_type = entry.file_type()?;

        if file_type.is_dir() {
            copy_dir_recursive(&src_path, &dst_path)?;
        } else if file_type.is_file() {
            if let Some(parent) = dst_path.parent() {
                fs::create_dir_all(parent)?;
            }
            if lower_name.ends_with(".db") {
                for suffix in ["-wal", "-shm"] {
                    let stale = PathBuf::from(format!("{}{}", dst_path.display(), suffix));
                    if stale.exists() {
                        let _ = fs::remove_file(&stale);
                    }
                }
            }
            fs::copy(&src_path, &dst_path)?;
        }
    }
    Ok(())
}

fn is_same_origin(a: &Url, b: &Url) -> bool {
    a.scheme().eq_ignore_ascii_case(b.scheme())
        && a.host_str().map(|h| h.to_ascii_lowercase())
            == b.host_str().map(|h| h.to_ascii_lowercase())
        && a.port_or_known_default() == b.port_or_known_default()
}

fn is_same_registrable_domain(a: &Url, b: &Url) -> bool {
    let (Some(url::Host::Domain(da)), Some(url::Host::Domain(db))) = (a.host(), b.host()) else {
        return false;
    };
    let da = da.trim_end_matches('.').to_ascii_lowercase();
    let db = db.trim_end_matches('.').to_ascii_lowercase();
    if da == "localhost" || db == "localhost" {
        return false;
    }
    if da == db {
        return true;
    }
    let pa: Vec<&str> = da.split('.').collect();
    let pb: Vec<&str> = db.split('.').collect();
    if pa.len() < 2 || pb.len() < 2 {
        return false;
    }
    let suffix_len = if matches!(
        (pa[pa.len() - 2], pa[pa.len() - 1]),
        (
            "com" | "net" | "org" | "gov" | "edu" | "ac" | "co",
            "cn" | "uk" | "jp" | "au" | "hk" | "tw" | "sg" | "kr" | "nz" | "br" | "in"
        )
    ) {
        3
    } else {
        2
    };
    if pa.len() < suffix_len || pb.len() < suffix_len {
        return false;
    }
    pa[pa.len() - suffix_len..] == pb[pb.len() - suffix_len..]
}

fn set_cookie_applies_to_host(
    set_cookie_line: &str,
    source_host_lower: &str,
    target_host_lower: &str,
) -> bool {
    for attr in set_cookie_line.split(';').skip(1) {
        let trimmed = attr.trim();
        if let Some((k, v)) = trimmed.split_once('=') {
            if k.trim().eq_ignore_ascii_case("domain") {
                let dom = v.trim().trim_start_matches('.').to_ascii_lowercase();
                if dom.is_empty() {
                    return false;
                }
                return target_host_lower == dom
                    || target_host_lower.ends_with(&format!(".{dom}"));
            }
        }
    }
    source_host_lower == target_host_lower
}

fn remove_header_case_insensitive(
    headers: &mut HashMap<String, String>,
    target_lower: &str,
) -> Option<String> {
    let keys: Vec<String> = headers
        .keys()
        .filter(|k| k.eq_ignore_ascii_case(target_lower))
        .cloned()
        .collect();
    let mut last = None;
    for k in keys {
        last = headers.remove(&k);
    }
    last
}

fn merge_set_cookies_into_request_headers(
    headers: &mut HashMap<String, String>,
    set_cookie_lines: &[String],
) {
    let existing = remove_header_case_insensitive(headers, "cookie");
    let mut pairs: Vec<(String, String)> = Vec::new();
    if let Some(cookie_str) = existing {
        for part in cookie_str.split(';') {
            let trimmed = part.trim();
            if let Some((k, v)) = trimmed.split_once('=') {
                let key = k.trim();
                if !key.is_empty() {
                    pairs.push((key.to_string(), v.trim().to_string()));
                }
            }
        }
    }

    for line in set_cookie_lines {
        let first_seg = line.split(';').next().unwrap_or("").trim();
        if let Some((k, v)) = first_seg.split_once('=') {
            let key = k.trim();
            if key.is_empty() {
                continue;
            }
            let val = v.trim().to_string();
            if let Some(existing_entry) = pairs.iter_mut().find(|(ek, _)| ek == key) {
                existing_entry.1 = val;
            } else {
                pairs.push((key.to_string(), val));
            }
        }
    }

    if !pairs.is_empty() {
        let merged = pairs
            .into_iter()
            .map(|(k, v)| format!("{k}={v}"))
            .collect::<Vec<_>>()
            .join("; ");
        headers.insert("Cookie".to_string(), merged);
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use std::fs;
    use std::io::Write;
    use uuid::Uuid;
    use zip::write::SimpleFileOptions;
    use zip::ZipWriter;

    struct TempWorkspace {
        path: PathBuf,
    }

    impl TempWorkspace {
        fn new(label: &str) -> Self {
            let path = std::env::temp_dir()
                .join("uoffice-core-tests")
                .join(format!("{label}-{}", Uuid::new_v4()));
            fs::create_dir_all(&path).expect("create temp workspace");
            Self { path }
        }

        fn path(&self) -> &Path {
            &self.path
        }
    }

    impl Drop for TempWorkspace {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    fn build_sample_uop(dest: &Path, entries: &[(&str, &[u8])]) {
        let file = fs::File::create(dest).expect("create uop file");
        let mut zip = ZipWriter::new(file);
        let options = SimpleFileOptions::default();
        for (name, bytes) in entries {
            zip.start_file(*name, options).expect("start zip entry");
            zip.write_all(bytes).expect("write zip entry");
        }
        zip.finish().expect("finish zip");
    }

    #[test]
    fn db_init_and_kv_isolation() {
        let tmp = TempWorkspace::new("db-kv");
        let core = OfficeCore::with_options(tmp.path(), false).expect("init core");

        // Verify all required core tables exist and WAL mode is enabled.
        core.storage()
            .with_main_db(|conn| {
                let mode: String =
                    conn.query_row("PRAGMA journal_mode", [], |row| row.get(0))?;
                assert_eq!(mode.to_ascii_lowercase(), "wal");

                for table in [
                    "installed_plugins",
                    "plugin_permissions",
                    "plugin_kv",
                    "search_fts",
                    "ai_providers",
                    "ai_sessions",
                    "ai_messages",
                    "sync_config",
                    "sync_entities",
                    "sync_logs",
                ] {
                    let exists: i64 = conn.query_row(
                        "SELECT COUNT(*) FROM sqlite_master WHERE name = ?1",
                        rusqlite::params![table],
                        |row| row.get(0),
                    )?;
                    assert_eq!(exists, 1, "missing table {table}");
                }
                Ok(())
            })
            .expect("verify tables");

        // KV namespace isolation
        core.storage_kv_set("com.uoffice.notes", "theme", &json!({"mode": "dark"}))
            .expect("set notes kv");
        core.storage_kv_set("com.uoffice.ledger", "theme", &json!({"mode": "light"}))
            .expect("set ledger kv");

        assert_eq!(
            core.storage_kv_get("com.uoffice.notes", "theme").unwrap(),
            Some(json!({"mode": "dark"}))
        );
        assert_eq!(
            core.storage_kv_get("com.uoffice.ledger", "theme").unwrap(),
            Some(json!({"mode": "light"}))
        );

        core.storage_kv_del("com.uoffice.notes", "theme").unwrap();
        assert_eq!(
            core.storage_kv_get("com.uoffice.notes", "theme").unwrap(),
            None
        );
        assert_eq!(
            core.storage_kv_get("com.uoffice.ledger", "theme").unwrap(),
            Some(json!({"mode": "light"}))
        );
    }

    #[test]
    fn fts5_and_short_chinese_search() {
        let tmp = TempWorkspace::new("fts-search");
        let core = OfficeCore::with_options(tmp.path(), false).expect("init core");

        core.search_upsert_doc(&SearchDocInput {
            plugin_id: "com.uoffice.notes".into(),
            doc_id: "note-1".into(),
            title: "年度财务预算报告".into(),
            content: "2026年第四季度办公自动化研发投入与预算明细".into(),
            tags: vec!["预算".into(), "研发".into()],
            updated_at: Some(1_700_000_000),
        })
        .unwrap();

        core.search_upsert_doc(&SearchDocInput {
            plugin_id: "com.uoffice.official-doc".into(),
            doc_id: "doc-1".into(),
            title: "关于印发公文格式规范的通知".into(),
            content: "按照 GB/T 9704 标准执行公文排版与核稿流程。".into(),
            tags: vec!["公文".into(), "规范".into()],
            updated_at: Some(1_700_000_001),
        })
        .unwrap();

        // 3+ char trigram FTS5 query
        let hits = core.search_query("预算明细", None, 10).unwrap();
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].doc_id, "note-1");

        // 1-2 char Chinese query -> LIKE fallback
        let short_hits = core.search_query("公文", None, 10).unwrap();
        assert_eq!(short_hits.len(), 1);
        assert_eq!(short_hits[0].doc_id, "doc-1");

        let single_char_hits = core.search_query("预", None, 10).unwrap();
        assert_eq!(single_char_hits.len(), 1);
        assert_eq!(single_char_hits[0].doc_id, "note-1");

        // Plugin filter
        let filtered = core
            .search_query("预算", Some(&["com.uoffice.official-doc".into()]), 10)
            .unwrap();
        assert!(filtered.is_empty());

        // Remove doc
        core.search_remove_doc("com.uoffice.notes", "note-1")
            .unwrap();
        assert!(core.search_query("预算明细", None, 10).unwrap().is_empty());
    }

    #[test]
    fn isolated_plugin_sql_and_injection_guard() {
        let tmp = TempWorkspace::new("plugin-sql");
        let core = OfficeCore::with_options(tmp.path(), false).expect("init core");

        let migration = vec![
            "CREATE TABLE entries (id INTEGER PRIMARY KEY AUTOINCREMENT, title TEXT NOT NULL, amount REAL NOT NULL)".into(),
        ];
        core.storage_sql_migrate("com.uoffice.ledger", 1, &migration)
            .expect("migrate ledger");
        // Idempotent re-run of version 1
        core.storage_sql_migrate("com.uoffice.ledger", 1, &migration)
            .expect("idempotent migrate");

        let exec = core
            .storage_sql_execute(
                "com.uoffice.ledger",
                "INSERT INTO entries (title, amount) VALUES (?1, ?2)",
                &[json!("办公耗材"), json!(128.5)],
            )
            .expect("insert row");
        assert_eq!(exec.rows_affected, 1);
        assert_eq!(exec.last_insert_id, Some(1));

        let rows = core
            .storage_sql_query(
                "com.uoffice.ledger",
                "SELECT id, title, amount FROM entries WHERE amount > ?1",
                &[json!(100.0)],
            )
            .expect("query rows");
        assert_eq!(rows.len(), 1);
        assert_eq!(rows[0].get("title"), Some(&json!("办公耗材")));

        // Another plugin cannot see ledger's table
        let other_err = core.storage_sql_query("com.uoffice.notes", "SELECT * FROM entries", &[]);
        assert!(other_err.is_err());

        // Multi-statement SQL injection is rejected
        let stacked = core.storage_sql_query(
            "com.uoffice.ledger",
            "SELECT * FROM entries; DROP TABLE entries;",
            &[],
        );
        assert!(matches!(stacked, Err(AppError::PermissionDenied(_))));

        // ATTACH DATABASE escape is rejected
        let attach = core.storage_sql_execute(
            "com.uoffice.ledger",
            "ATTACH DATABASE '../office.db' AS host",
            &[],
        );
        assert!(matches!(attach, Err(AppError::PermissionDenied(_))));

        // Semicolon inside string literal is still allowed
        let quoted_semi = core.storage_sql_execute(
            "com.uoffice.ledger",
            "INSERT INTO entries (title, amount) VALUES (?1, ?2); ",
            &[json!("A;B"), json!(10.0)],
        );
        assert!(quoted_semi.is_ok());
    }

    #[test]
    fn uop_install_skills_assets_and_traversal_defense() {
        let tmp = TempWorkspace::new("uop-flow");
        let core = OfficeCore::with_options(tmp.path(), false).expect("init core");

        let manifest = json!({
            "schemaVersion": 1,
            "id": "com.uoffice.official-doc",
            "name": "公文写作与排版",
            "version": "1.0.0",
            "minHostVersion": "0.1.0",
            "description": "DOCX 编辑器与公文规范校对",
            "platforms": ["windows", "macos", "android"],
            "entry": {
                "module": "ui/index.js",
                "style": "ui/style.css"
            },
            "permissions": [
                "storage:self",
                "ai:register-skills",
                "net:http:api.example.com"
            ]
        });

        let skill_md = r#"---
name: official-writing
description: "GB/T 9704 公文写作与润色校对规范"
---
# 公文写作指南

正文采用三号仿宋_GB2312。
"#;

        let uop_path = tmp.path().join("official-doc.uop");
        build_sample_uop(
            &uop_path,
            &[
                ("manifest.json", manifest.to_string().as_bytes()),
                ("ui/index.js", b"export default { activate() {} };"),
                ("ui/style.css", b".doc { color: #111; }"),
                ("ui/engine.wasm", b"\0asm\x01\0\0\0"),
                ("assets/icon.svg", b"<svg></svg>"),
                ("assets/font.woff2", b"wOF2"),
                ("skills/official-writing/SKILL.md", skill_md.as_bytes()),
                (
                    "skills/official-writing/references/rules.md",
                    b"# Rules\nLine height 28pt.",
                ),
            ],
        );

        // Stage preview
        let preview = core
            .plugin_install_local(&uop_path)
            .expect("preview install");
        assert_eq!(preview.sha256.len(), 64);
        assert_eq!(preview.skills.len(), 1);
        assert_eq!(preview.skills[0].name, "official-writing");
        assert_eq!(
            preview.skills[0].description,
            "GB/T 9704 公文写作与润色校对规范"
        );

        // Confirm install
        let record = core
            .plugin_confirm_install(
                &preview.staging_id,
                vec!["storage:self".into(), "ai:register-skills".into()],
            )
            .expect("confirm install");
        assert_eq!(record.plugin_id, "com.uoffice.official-doc");
        assert!(record.enabled);
        assert_eq!(core.plugin_list().unwrap().len(), 1);

        // Verify MIME types for resolved assets
        assert_eq!(
            core.resolve_plugin_asset("com.uoffice.official-doc", "ui/index.js")
                .unwrap()
                .mime_type,
            "application/javascript; charset=utf-8"
        );
        assert_eq!(
            core.resolve_plugin_asset("com.uoffice.official-doc", "ui/style.css")
                .unwrap()
                .mime_type,
            "text/css; charset=utf-8"
        );
        assert_eq!(
            core.resolve_plugin_asset("com.uoffice.official-doc", "ui/engine.wasm")
                .unwrap()
                .mime_type,
            "application/wasm"
        );
        assert_eq!(
            core.resolve_plugin_asset("com.uoffice.official-doc", "assets/icon.svg")
                .unwrap()
                .mime_type,
            "image/svg+xml"
        );
        assert_eq!(
            core.resolve_plugin_asset("com.uoffice.official-doc", "assets/font.woff2")
                .unwrap()
                .mime_type,
            "font/woff2"
        );
        assert_eq!(
            core.resolve_plugin_asset("com.uoffice.official-doc", "manifest.json")
                .unwrap()
                .mime_type,
            "application/json; charset=utf-8"
        );
        assert_eq!(
            core.resolve_plugin_asset(
                "com.uoffice.official-doc",
                "skills/official-writing/SKILL.md"
            )
            .unwrap()
            .mime_type,
            "text/markdown; charset=utf-8"
        );

        // Path traversal attacks must be blocked
        for bad_path in [
            "../manifest.json",
            "ui/../../office.db",
            "ui\\index.js",
            "ui/index.js\0.png",
            "C:/Windows/win.ini",
        ] {
            let err = core.resolve_plugin_asset("com.uoffice.official-doc", bad_path);
            assert!(
                matches!(err, Err(AppError::PathTraversal(_))),
                "expected PathTraversal for '{bad_path}', got {err:?}"
            );
        }

        // Skill listing and safe reading
        let skills = core.plugin_list_skills().unwrap();
        assert_eq!(skills.len(), 1);
        assert_eq!(skills[0].skill_id, "com.uoffice.official-doc/official-writing");

        let skill_text = core
            .plugin_read_skill(
                "com.uoffice.official-doc",
                "skills/official-writing/references/rules.md",
            )
            .unwrap();
        assert!(skill_text.contains("28pt"));

        // Reading outside skills/ via read_skill must be blocked
        assert!(matches!(
            core.plugin_read_skill("com.uoffice.official-doc", "manifest.json"),
            Err(AppError::PathTraversal(_))
        ));

        // Disabling plugin blocks asset resolution and hides skills
        core.plugin_set_enabled("com.uoffice.official-doc", false)
            .unwrap();
        assert!(matches!(
            core.resolve_plugin_asset("com.uoffice.official-doc", "ui/index.js"),
            Err(AppError::PermissionDenied(_))
        ));
        assert!(core.plugin_list_skills().unwrap().is_empty());

        // Write plugin DB & attachment, then uninstall with purge_data=true
        core.storage_sql_migrate(
            "com.uoffice.official-doc",
            1,
            &["CREATE TABLE t (id INTEGER PRIMARY KEY)".into()],
        )
        .unwrap();
        let attach_dir = core
            .storage()
            .plugin_attachments_dir("com.uoffice.official-doc")
            .unwrap();
        fs::create_dir_all(&attach_dir).unwrap();
        fs::write(attach_dir.join("sample.docx"), b"PK").unwrap();

        core.plugin_uninstall("com.uoffice.official-doc", true)
            .unwrap();
        assert!(core.plugin_list().unwrap().is_empty());
        assert!(!core
            .storage()
            .plugin_db_path("com.uoffice.official-doc")
            .unwrap()
            .exists());
        assert!(!attach_dir.exists());
    }

    #[test]
    fn zip_slip_uop_is_rejected() {
        let tmp = TempWorkspace::new("zip-slip");
        let core = OfficeCore::with_options(tmp.path(), false).expect("init core");
        let bad_uop = tmp.path().join("evil.uop");
        build_sample_uop(&bad_uop, &[("../evil.txt", b"boom")]);

        let err = core.plugin_install_local(&bad_uop);
        assert!(matches!(err, Err(AppError::PathTraversal(_))));
    }

    #[test]
    fn file_registry_and_ai_provider_secret_redaction() {
        let tmp = TempWorkspace::new("files-ai");
        let core = OfficeCore::with_options(tmp.path(), false).expect("init core");

        // File handle scoping
        let doc_path = tmp.path().join("report.docx");
        fs::write(&doc_path, b"hello-docx").unwrap();
        let handle = core
            .file_register("com.uoffice.official-doc", doc_path)
            .unwrap();
        assert_eq!(handle.name, "report.docx");
        assert_eq!(handle.extension, ".docx");
        assert_eq!(
            core.file_read_binary("com.uoffice.official-doc", &handle.handle_id)
                .unwrap(),
            b"hello-docx"
        );
        // Cross-plugin access denied
        assert!(matches!(
            core.file_read_binary("com.uoffice.notes", &handle.handle_id),
            Err(AppError::PermissionDenied(_))
        ));
        core.file_write_binary("com.uoffice.official-doc", &handle.handle_id, b"updated")
            .unwrap();
        assert_eq!(
            core.file_read_binary("com.uoffice.official-doc", &handle.handle_id)
                .unwrap(),
            b"updated"
        );

        // AI provider secret never returned in plaintext
        let cfg = AiProviderConfig {
            id: "openai-main".into(),
            name: "OpenAI Custom".into(),
            protocol: "openai_compatible".into(),
            base_url: "https://api.openai.com/v1".into(),
            models: vec!["gpt-4.1".into()],
            default_model: "gpt-4.1".into(),
            enabled: true,
            mode: "cloud".into(),
            headers: HashMap::new(),
            timeout_secs: Some(60),
            proxy_url: None,
        };
        core.ai_provider_save(&cfg, Some("sk-super-secret-value"), false)
            .unwrap();

        let providers = core.ai_provider_list().unwrap();
        let saved = providers
            .iter()
            .find(|p| p.id == "openai-main")
            .expect("find saved provider");
        assert!(saved.has_api_key);
        assert_eq!(saved.key_storage, "memory");
        let serialized = serde_json::to_string(&providers).unwrap();
        assert!(!serialized.contains("sk-super-secret-value"));
    }

    #[test]
    fn default_ai_provider_seeding_is_one_time() {
        let tmp = TempWorkspace::new("ai-seeding");
        {
            let core = OfficeCore::with_options(tmp.path(), false).expect("init core");
            let providers = core.ai_provider_list().unwrap();
            assert_eq!(providers.len(), 5);

            let by_id: HashMap<&str, &AiProviderView> =
                providers.iter().map(|p| (p.id.as_str(), p)).collect();

            let deepseek = by_id.get("deepseek").expect("deepseek seeded");
            assert_eq!(deepseek.protocol, "openai_compatible");
            assert_eq!(deepseek.default_model, "deepseek-chat");
            assert_eq!(deepseek.mode, "cloud");
            assert_eq!(deepseek.timeout_secs, Some(60));
            assert_eq!(deepseek.key_storage, "none");

            let openai = by_id.get("openai").expect("openai seeded");
            assert_eq!(openai.default_model, "gpt-4.1-mini");

            let anthropic = by_id.get("anthropic").expect("anthropic seeded");
            assert_eq!(anthropic.protocol, "anthropic");
            assert_eq!(anthropic.default_model, "claude-sonnet-4-5");

            let google = by_id.get("google").expect("google seeded");
            assert_eq!(google.protocol, "google");
            assert_eq!(google.default_model, "gemini-2.5-flash");

            let ollama = by_id.get("ollama").expect("ollama seeded");
            assert_eq!(ollama.protocol, "openai_compatible");
            assert_eq!(ollama.mode, "local");
            assert_eq!(ollama.default_model, "qwen3:14b");

            // Delete all seeded providers
            for p in &providers {
                core.ai_provider_delete(&p.id).unwrap();
            }
            assert!(core.ai_provider_list().unwrap().is_empty());
        }

        // Re-opening must NOT re-seed because host_meta records ai_providers_seeded = '1'
        let core2 = OfficeCore::with_options(tmp.path(), false).expect("reopen core");
        assert!(core2.ai_provider_list().unwrap().is_empty());
    }

    #[test]
    fn cli_provider_config_validation_and_persistence() {
        let tmp = TempWorkspace::new("cli-provider-cfg");
        let core = OfficeCore::with_options(tmp.path(), false).expect("init core");

        let mut env_headers = HashMap::new();
        env_headers.insert("CLAUDE_CONFIG_DIR".into(), r"C:\Users\测试\.claude-work".into());

        let cli_cfg = AiProviderConfig {
            id: "cli-claude-work".into(),
            name: "Claude Code (Work)".into(),
            protocol: "cli_claude".into(),
            base_url: "cli://claude".into(),
            models: vec!["sonnet".into(), "opus".into()],
            default_model: "sonnet".into(),
            enabled: true,
            mode: "cli".into(),
            headers: env_headers,
            timeout_secs: Some(60),
            proxy_url: Some("http://127.0.0.1:7890".into()),
        };
        core.ai_provider_save(&cli_cfg, None, false)
            .expect("save cli provider");

        let providers = core.ai_provider_list().unwrap();
        let saved = providers
            .iter()
            .find(|p| p.id == "cli-claude-work")
            .expect("cli provider listed");
        assert_eq!(saved.protocol, "cli_claude");
        assert_eq!(saved.mode, "cli");
        assert_eq!(saved.base_url, "cli://claude");
        assert!(!saved.has_api_key);
        assert_eq!(saved.key_storage, "none");

        // Reject control characters in CLI base_url
        let mut bad_cfg = cli_cfg.clone();
        bad_cfg.base_url = "C:\\evil\npath".into();
        assert!(core.ai_provider_save(&bad_cfg, None, false).is_err());

        // Reject unknown protocol
        let mut unknown_proto = cli_cfg;
        unknown_proto.protocol = "cli_other".into();
        assert!(core.ai_provider_save(&unknown_proto, None, false).is_err());
    }

    #[test]
    fn legacy_ai_providers_migration_is_idempotent() {
        let tmp = TempWorkspace::new("ai-migration");
        let data_dir = tmp.path().join("data");
        fs::create_dir_all(&data_dir).unwrap();
        let db_path = data_dir.join("office.db");

        // Create a legacy schema without host_meta or the 4 new ai_providers columns
        {
            let conn = rusqlite::Connection::open(&db_path).unwrap();
            conn.execute_batch(
                r#"
                CREATE TABLE ai_providers (
                    id TEXT PRIMARY KEY,
                    name TEXT NOT NULL,
                    protocol TEXT NOT NULL,
                    base_url TEXT NOT NULL,
                    models_json TEXT NOT NULL,
                    default_model TEXT NOT NULL,
                    enabled INTEGER NOT NULL DEFAULT 1,
                    updated_at INTEGER NOT NULL
                );
                INSERT INTO ai_providers (
                    id, name, protocol, base_url, models_json, default_model, enabled, updated_at
                ) VALUES (
                    'legacy-custom', 'Legacy Custom', 'openai_compatible',
                    'https://legacy.example.com/v1', '["model-a"]', 'model-a', 1, 1700000000
                );
                "#,
            )
            .unwrap();
        }

        // First open: migrates columns, preserves existing row, does NOT seed defaults
        {
            let core = OfficeCore::with_options(tmp.path(), false).expect("migrate legacy db");
            let providers = core.ai_provider_list().unwrap();
            assert_eq!(providers.len(), 1);
            assert_eq!(providers[0].id, "legacy-custom");
            assert_eq!(providers[0].mode, "cloud");
            assert_eq!(providers[0].timeout_secs, Some(60));
            assert!(providers[0].headers.is_empty());
            assert_eq!(providers[0].proxy_url, None);
        }

        // Second open: idempotent re-run succeeds with no errors
        let core2 = OfficeCore::with_options(tmp.path(), false).expect("second open idempotent");
        let providers = core2.ai_provider_list().unwrap();
        assert_eq!(providers.len(), 1);
        assert_eq!(providers[0].id, "legacy-custom");
    }

    #[test]
    fn ai_provider_key_lifecycle_and_delete() {
        let tmp = TempWorkspace::new("ai-key-lifecycle");
        let core = OfficeCore::with_options(tmp.path(), false).expect("init core");

        let mut custom_headers = HashMap::new();
        custom_headers.insert("X-Title".into(), "Universal Office".into());

        let mut cfg = AiProviderConfig {
            id: "custom-openrouter".into(),
            name: "OpenRouter".into(),
            protocol: "openai_compatible".into(),
            base_url: "https://openrouter.ai/api/v1".into(),
            models: vec!["openai/gpt-4o-mini".into()],
            default_model: "openai/gpt-4o-mini".into(),
            enabled: true,
            mode: "cloud".into(),
            headers: custom_headers,
            timeout_secs: Some(90),
            proxy_url: Some("http://127.0.0.1:7890".into()),
        };

        // 1. Save with API key
        core.ai_provider_save(&cfg, Some("sk-or-secret-1"), false)
            .unwrap();
        let view = core
            .ai_provider_list()
            .unwrap()
            .into_iter()
            .find(|p| p.id == "custom-openrouter")
            .unwrap();
        assert!(view.has_api_key);
        assert_eq!(view.key_storage, "memory");
        assert_eq!(view.timeout_secs, Some(90));
        assert_eq!(view.proxy_url.as_deref(), Some("http://127.0.0.1:7890"));
        assert_eq!(
            view.headers.get("X-Title").map(String::as_str),
            Some("Universal Office")
        );

        // 2. Save with empty string & clear_api_key = false -> keeps existing key untouched
        cfg.name = "OpenRouter Updated".into();
        core.ai_provider_save(&cfg, Some(""), false).unwrap();
        let view2 = core
            .ai_provider_list()
            .unwrap()
            .into_iter()
            .find(|p| p.id == "custom-openrouter")
            .unwrap();
        assert_eq!(view2.name, "OpenRouter Updated");
        assert!(view2.has_api_key);

        // 3. Save with clear_api_key = true -> removes stored key
        core.ai_provider_save(&cfg, None, true).unwrap();
        let view3 = core
            .ai_provider_list()
            .unwrap()
            .into_iter()
            .find(|p| p.id == "custom-openrouter")
            .unwrap();
        assert!(!view3.has_api_key);
        assert_eq!(view3.key_storage, "none");

        // 4. Re-add key then delete provider -> both DB row and stored key are purged
        core.ai_provider_save(&cfg, Some("sk-or-secret-2"), false)
            .unwrap();
        core.ai_provider_delete("custom-openrouter").unwrap();
        assert!(!core
            .ai_provider_list()
            .unwrap()
            .iter()
            .any(|p| p.id == "custom-openrouter"));

        // Re-creating same id without api_key confirms old key was deleted
        core.ai_provider_save(&cfg, None, false).unwrap();
        let view4 = core
            .ai_provider_list()
            .unwrap()
            .into_iter()
            .find(|p| p.id == "custom-openrouter")
            .unwrap();
        assert!(!view4.has_api_key);
    }

    #[test]
    fn resolve_endpoint_url_normal_and_verbatim() {
        assert_eq!(
            resolve_endpoint_url("https://api.openai.com/v1", "/chat/completions")
                .unwrap()
                .as_str(),
            "https://api.openai.com/v1/chat/completions"
        );
        assert_eq!(
            resolve_endpoint_url("https://api.openai.com/v1/", "/chat/completions")
                .unwrap()
                .as_str(),
            "https://api.openai.com/v1/chat/completions"
        );
        // Avoid duplicating /chat/completions
        assert_eq!(
            resolve_endpoint_url(
                "https://api.openai.com/v1/chat/completions",
                "/chat/completions"
            )
            .unwrap()
            .as_str(),
            "https://api.openai.com/v1/chat/completions"
        );
        // Auto-rewrite /chat/completions to /models
        assert_eq!(
            resolve_endpoint_url("https://api.openai.com/v1/chat/completions", "/models")
                .unwrap()
                .as_str(),
            "https://api.openai.com/v1/models"
        );
        // Verbatim '#' suffix uses exact URL for chat endpoint
        assert_eq!(
            resolve_endpoint_url("https://proxy.local/custom/chat#", "/chat/completions")
                .unwrap()
                .as_str(),
            "https://proxy.local/custom/chat"
        );
        // Verbatim '#' suffix with /chat/completions replaces suffix with /models
        assert_eq!(
            resolve_endpoint_url("https://proxy.local/v1/chat/completions#", "/models")
                .unwrap()
                .as_str(),
            "https://proxy.local/v1/models"
        );
        // Unsupported scheme is rejected
        assert!(resolve_endpoint_url("ftp://example.com/v1", "/models").is_err());
    }

    #[test]
    fn ai_session_and_message_crud_with_cascade_delete() {
        let tmp = TempWorkspace::new("ai-sessions");
        let core = OfficeCore::with_options(tmp.path(), false).expect("init core");

        assert!(core.ai_session_list().unwrap().is_empty());

        let s1 = AiSessionRecord {
            id: "sess-1".into(),
            title: "季度总结".into(),
            provider_id: Some("deepseek".into()),
            model_id: Some("deepseek-chat".into()),
            created_at: 1000,
            updated_at: 2000,
        };
        let s2 = AiSessionRecord {
            id: "sess-2".into(),
            title: "公文核稿".into(),
            provider_id: Some("openai".into()),
            model_id: Some("gpt-4o-mini".into()),
            created_at: 1500,
            updated_at: 3000,
        };

        core.ai_session_save(&s1).unwrap();
        core.ai_session_save(&s2).unwrap();

        // Ordered by updated_at DESC
        let sessions = core.ai_session_list().unwrap();
        assert_eq!(sessions.len(), 2);
        assert_eq!(sessions[0].id, "sess-2");
        assert_eq!(sessions[1].id, "sess-1");

        // Update s1 title & bump updated_at
        let s1_updated = AiSessionRecord {
            title: "季度总结（修订）".into(),
            updated_at: 5000,
            ..s1.clone()
        };
        core.ai_session_save(&s1_updated).unwrap();
        let sessions = core.ai_session_list().unwrap();
        assert_eq!(sessions[0].id, "sess-1");
        assert_eq!(sessions[0].title, "季度总结（修订）");

        // Save messages out of order and verify ASC ordering
        let m2 = AiMessageRecord {
            id: "msg-2".into(),
            session_id: "sess-1".into(),
            role: "assistant".into(),
            payload_json: r#"{"content":"好的，以下是摘要。"}"#.into(),
            created_at: 2020,
        };
        let m1 = AiMessageRecord {
            id: "msg-1".into(),
            session_id: "sess-1".into(),
            role: "user".into(),
            payload_json: r#"{"content":"请帮我总结本季度工作"}"#.into(),
            created_at: 2010,
        };
        core.ai_message_save(&m2).unwrap();
        core.ai_message_save(&m1).unwrap();

        let msgs = core.ai_message_list("sess-1").unwrap();
        assert_eq!(msgs.len(), 2);
        assert_eq!(msgs[0].id, "msg-1");
        assert_eq!(msgs[1].id, "msg-2");

        // Cascade delete: deleting sess-1 also removes all its messages
        core.ai_session_delete("sess-1").unwrap();
        let remaining_sessions = core.ai_session_list().unwrap();
        assert_eq!(remaining_sessions.len(), 1);
        assert_eq!(remaining_sessions[0].id, "sess-2");
        assert!(core.ai_message_list("sess-1").unwrap().is_empty());
    }

    #[test]
    fn bootstrap_config_resolution_and_fallbacks() {
        let default_ws = TempWorkspace::new("bootstrap-default");
        let custom_ws = TempWorkspace::new("bootstrap-custom");

        // No bootstrap.json -> default dir
        let (dir, is_custom) = resolve_active_data_dir(default_ws.path());
        assert_eq!(dir, default_ws.path());
        assert!(!is_custom);

        // Malformed bootstrap.json -> falls back to default dir
        let bootstrap_path = default_ws.path().join(BOOTSTRAP_CONFIG_FILE);
        fs::write(&bootstrap_path, "{ invalid json").unwrap();
        let (dir, is_custom) = resolve_active_data_dir(default_ws.path());
        assert_eq!(dir, default_ws.path());
        assert!(!is_custom);

        // Empty customDataDir -> falls back to default dir
        fs::write(&bootstrap_path, r#"{"customDataDir": "   "}"#).unwrap();
        let (dir, is_custom) = resolve_active_data_dir(default_ws.path());
        assert_eq!(dir, default_ws.path());
        assert!(!is_custom);

        // Valid customDataDir -> resolves to custom dir
        let cfg = BootstrapConfig {
            custom_data_dir: Some(custom_ws.path().to_string_lossy().into_owned()),
        };
        fs::write(&bootstrap_path, serde_json::to_string(&cfg).unwrap()).unwrap();
        let (dir, is_custom) = resolve_active_data_dir(default_ws.path());
        assert!(paths_equivalent(&dir, custom_ws.path()));
        assert!(is_custom);
    }

    #[test]
    fn data_dir_rejects_same_and_subdirectory_loop() {
        let default_ws = TempWorkspace::new("datadir-guard");
        let core = OfficeCore::with_options(default_ws.path(), false).expect("init core");

        // Same directory rejected
        let same_err = core
            .system_set_data_dir(&default_ws.path().to_string_lossy(), true)
            .unwrap_err();
        assert!(matches!(same_err, AppError::Validation(_)));
        assert!(same_err.to_string().contains("新目录与当前数据目录相同"));

        // Subdirectory of active data dir rejected
        let nested = default_ws.path().join("nested").join("child");
        let sub_err = core
            .system_set_data_dir(&nested.to_string_lossy(), true)
            .unwrap_err();
        assert!(matches!(sub_err, AppError::Validation(_)));
        assert!(sub_err
            .to_string()
            .contains("不能将新目录设置在当前数据目录的子目录中"));
    }

    #[test]
    fn checkpoint_all_migration_and_reset_roundtrip() {
        let default_ws = TempWorkspace::new("migrate-default");
        let custom_ws = TempWorkspace::new("migrate-custom");
        let custom_target = custom_ws.path().join("office-data");

        // 1. Initialize at default dir and populate main DB, plugin DB, and plugins dir
        {
            let core =
                OfficeCore::with_default_dir(default_ws.path(), default_ws.path(), false)
                    .expect("init default core");
            let info = core.system_get_info();
            assert!(!info.is_custom_data_dir);
            assert_eq!(info.pending_data_dir, None);

            core.storage_kv_set("com.uoffice.notes", "greeting", &json!("hello-migrate"))
                .unwrap();
            core.storage_sql_migrate(
                "com.uoffice.ledger",
                1,
                &["CREATE TABLE items (id INTEGER PRIMARY KEY, label TEXT NOT NULL)".into()],
            )
            .unwrap();
            core.storage_sql_execute(
                "com.uoffice.ledger",
                "INSERT INTO items (label) VALUES (?1)",
                &[json!("报销单")],
            )
            .unwrap();

            let plugin_marker = default_ws
                .path()
                .join("plugins")
                .join("com.uoffice.sample")
                .join("manifest.json");
            fs::create_dir_all(plugin_marker.parent().unwrap()).unwrap();
            fs::write(&plugin_marker, br#"{"id":"com.uoffice.sample"}"#).unwrap();

            // Explicit checkpoint_all succeeds on main + plugin DBs
            core.storage().checkpoint_all().expect("checkpoint_all");

            // Migrate to custom dir
            let result = core
                .system_set_data_dir(&custom_target.to_string_lossy(), true)
                .expect("migrate to custom dir");
            assert!(result.ok);
            assert!(result.migrated);
            assert!(result.requires_restart);

            let updated_info = core.system_get_info();
            assert_eq!(
                updated_info.pending_data_dir.as_deref(),
                Some(result.target_dir.as_str())
            );

            // WAL/SHM files must not be copied
            assert!(!custom_target.join("data").join("office.db-wal").exists());
            assert!(!custom_target.join("data").join("office.db-shm").exists());
            assert!(custom_target
                .join("plugins")
                .join("com.uoffice.sample")
                .join("manifest.json")
                .exists());
            assert!(default_ws.path().join(BOOTSTRAP_CONFIG_FILE).exists());
        }

        // 2. Simulate restart: resolve_active_data_dir picks custom dir and data is intact
        let (active_dir, is_custom) = resolve_active_data_dir(default_ws.path());
        assert!(is_custom);
        assert!(paths_equivalent(&active_dir, &custom_target));

        {
            let core_custom = OfficeCore::with_default_dir(&active_dir, default_ws.path(), false)
                .expect("init custom core");
            let info = core_custom.system_get_info();
            assert!(info.is_custom_data_dir);
            assert_eq!(info.pending_data_dir, None);

            assert_eq!(
                core_custom
                    .storage_kv_get("com.uoffice.notes", "greeting")
                    .unwrap(),
                Some(json!("hello-migrate"))
            );
            let rows = core_custom
                .storage_sql_query("com.uoffice.ledger", "SELECT label FROM items", &[])
                .unwrap();
            assert_eq!(rows.len(), 1);
            assert_eq!(rows[0].get("label"), Some(&json!("报销单")));

            // Mutate in custom dir, then reset back to default dir with migration
            core_custom
                .storage_kv_set("com.uoffice.notes", "greeting", &json!("from-custom"))
                .unwrap();

            let reset_res = core_custom
                .system_reset_data_dir(true)
                .expect("reset to default dir");
            assert!(reset_res.ok);
            assert!(reset_res.migrated);
            assert!(reset_res.requires_restart);
            assert!(!default_ws.path().join(BOOTSTRAP_CONFIG_FILE).exists());
        }

        // 3. Simulate second restart: back on default dir with migrated update
        let (reverted_dir, is_custom_after) = resolve_active_data_dir(default_ws.path());
        assert!(!is_custom_after);
        assert!(paths_equivalent(&reverted_dir, default_ws.path()));

        let core_back = OfficeCore::with_default_dir(&reverted_dir, default_ws.path(), false)
            .expect("reopen default core");
        assert_eq!(
            core_back
                .storage_kv_get("com.uoffice.notes", "greeting")
                .unwrap(),
            Some(json!("from-custom"))
        );
    }

    fn make_local_folder_config(
        sync_dir: &Path,
        export_readable_markdown: bool,
        e2ee_enabled: bool,
        passphrase: Option<&str>,
    ) -> SyncConfigInput {
        SyncConfigInput {
            enabled: true,
            provider: SyncProviderKind::LocalFolder,
            auto_sync: false,
            sync_on_change: false,
            interval_mins: 15,
            e2ee_enabled,
            device_name: Some("Test-Device".into()),
            webdav: WebDavSyncConfig::default(),
            s3: S3SyncConfig::default(),
            local_folder: LocalFolderSyncConfig {
                path: sync_dir.to_string_lossy().into_owned(),
                export_readable_markdown,
            },
            webdav_password: None,
            clear_webdav_password: None,
            s3_secret_key: None,
            clear_s3_secret_key: None,
            e2ee_passphrase: passphrase.map(ToString::to_string),
            clear_e2ee_passphrase: None,
            scope: None,
        }
    }

    #[tokio::test]
    async fn local_folder_two_device_sync_conflicts_tombstones_and_readable_md() {
        let dev_a_ws = TempWorkspace::new("sync-dev-a");
        let dev_b_ws = TempWorkspace::new("sync-dev-b");
        let shared_sync_ws = TempWorkspace::new("sync-shared-dir");

        let core_a = OfficeCore::with_options(dev_a_ws.path(), false).expect("init core A");
        let core_b = OfficeCore::with_options(dev_b_ws.path(), false).expect("init core B");

        // Configure both devices against the same LocalFolder sync directory with readable markdown enabled.
        let cfg_a = core_a
            .sync_save_config(make_local_folder_config(
                shared_sync_ws.path(),
                true,
                false,
                None,
            ))
            .expect("save config A");
        assert!(cfg_a.enabled);
        assert_eq!(cfg_a.provider, SyncProviderKind::LocalFolder);

        let test_res = core_a.sync_test_connection(None).await.expect("test conn A");
        assert!(test_res.ok);

        core_b
            .sync_save_config(make_local_folder_config(
                shared_sync_ws.path(),
                true,
                false,
                None,
            ))
            .expect("save config B");

        // Seed notes on Device A (including one normal note, one note to delete later, and one private encrypted note).
        let state_a = json!({
            "folders": [
                { "id": "f-work", "name": "工作", "parentId": null, "expanded": true, "createdAt": 1000 }
            ],
            "notes": [
                {
                    "id": "n-1",
                    "folderId": "f-work",
                    "title": "项目周报",
                    "content": "# 周报\n\n初始版本内容",
                    "tags": ["周报"],
                    "starred": true,
                    "pinned": false,
                    "trashed": false,
                    "createdAt": 1000,
                    "updatedAt": 2000
                },
                {
                    "id": "n-2",
                    "folderId": "f-work",
                    "title": "待删除草稿",
                    "content": "这是一条临时草稿",
                    "tags": [],
                    "starred": false,
                    "pinned": false,
                    "trashed": false,
                    "createdAt": 1001,
                    "updatedAt": 2001
                },
                {
                    "id": "n-priv",
                    "folderId": "f-work",
                    "title": "隐私备忘",
                    "content": "SHOULD_BE_WIPED",
                    "tags": ["隐私"],
                    "starred": false,
                    "pinned": false,
                    "trashed": false,
                    "isPrivate": true,
                    "encryptedContent": {
                        "v": 1,
                        "alg": "AES-GCM",
                        "iv": "aabbccddeeff001122334455",
                        "ciphertext": "ZW5jcnlwdGVkLWNvbnRlbnQ="
                    },
                    "createdAt": 1002,
                    "updatedAt": 2002
                }
            ],
            "activeNoteId": "n-1",
            "editorMode": "rich",
            "customUnknownField": { "keep": true }
        });
        core_a
            .storage_kv_set("com.uoffice.notes", "notes.state.v2", &state_a)
            .unwrap();

        // 1. Device A initial upload
        let run_a1 = core_a.sync_run_now().await.expect("sync A1");
        assert!(run_a1.ok);
        assert_eq!(run_a1.uploaded, 3);
        assert_eq!(run_a1.downloaded, 0);
        assert_eq!(run_a1.conflicts, 0);

        // Verify human-readable Markdown file exists on disk with YAML frontmatter and private note never leaks plaintext!
        let md_path = shared_sync_ws.path().join("工作").join("项目周报.md");
        assert!(md_path.exists(), "readable markdown file should exist on disk");
        let md_text = fs::read_to_string(&md_path).unwrap();
        assert!(md_text.starts_with("---\n"));
        assert!(md_text.contains("初始版本内容"));

        let priv_md_path = shared_sync_ws.path().join("工作").join("隐私备忘.md");
        let priv_md_text = fs::read_to_string(&priv_md_path).unwrap();
        assert!(!priv_md_text.contains("SHOULD_BE_WIPED"));
        assert!(priv_md_text.contains("encryptedPayload:"));

        // 2. Device B incremental download
        let run_b1 = core_b.sync_run_now().await.expect("sync B1");
        assert!(run_b1.ok);
        assert_eq!(run_b1.downloaded, 3);
        assert_eq!(run_b1.uploaded, 0);

        let b_state = core_b
            .storage_kv_get("com.uoffice.notes", "notes.state.v2")
            .unwrap()
            .expect("B notes state");
        let b_notes = b_state["notes"].as_array().unwrap();
        assert_eq!(b_notes.len(), 3);
        // Verify private note is NOT indexed in FTS5 on Device B, while normal note IS indexed.
        let normal_hits = core_b.search_query("初始版本内容", None, 10).unwrap();
        assert_eq!(normal_hits.len(), 1);
        assert_eq!(normal_hits[0].doc_id, "n-1");
        let priv_hits = core_b.search_query("隐私备忘", None, 10).unwrap();
        assert!(priv_hits.is_empty(), "private note must never be indexed in FTS5");

        // 3. Concurrent edit on n-1 on BOTH Device A and Device B -> conflict copy preserved!
        let mut a_state_mut = core_a
            .storage_kv_get("com.uoffice.notes", "notes.state.v2")
            .unwrap()
            .unwrap();
        for n in a_state_mut["notes"].as_array_mut().unwrap() {
            if n["id"] == "n-1" {
                n["content"] = json!("# 周报\n\n来自设备 A 的修改");
                n["updatedAt"] = json!(3000);
            }
        }
        core_a
            .storage_kv_set("com.uoffice.notes", "notes.state.v2", &a_state_mut)
            .unwrap();
        let run_a2 = core_a.sync_run_now().await.expect("sync A2");
        assert_eq!(run_a2.uploaded, 1);

        let mut b_state_mut = core_b
            .storage_kv_get("com.uoffice.notes", "notes.state.v2")
            .unwrap()
            .unwrap();
        for n in b_state_mut["notes"].as_array_mut().unwrap() {
            if n["id"] == "n-1" {
                n["content"] = json!("# 周报\n\n来自设备 B 的并发修改");
                n["updatedAt"] = json!(3500);
            }
        }
        core_b
            .storage_kv_set("com.uoffice.notes", "notes.state.v2", &b_state_mut)
            .unwrap();

        let run_b2 = core_b.sync_run_now().await.expect("sync B2 conflict");
        assert!(run_b2.ok);
        assert_eq!(run_b2.conflicts, 1);
        assert_eq!(run_b2.conflict_titles.len(), 1);
        assert!(run_b2.conflict_titles[0].contains("冲突副本"));

        // Verify BOTH edits are preserved on Device B (original has A's remote version, conflict copy has B's version).
        let b_after_conflict = core_b
            .storage_kv_get("com.uoffice.notes", "notes.state.v2")
            .unwrap()
            .unwrap();
        let b_notes_after = b_after_conflict["notes"].as_array().unwrap();
        assert_eq!(b_notes_after.len(), 4);
        assert!(b_notes_after
            .iter()
            .any(|n| n["id"] == "n-1" && n["content"].as_str().unwrap().contains("来自设备 A")));
        assert!(b_notes_after.iter().any(|n| n["title"]
            .as_str()
            .unwrap()
            .contains("冲突副本")
            && n["content"].as_str().unwrap().contains("来自设备 B")));

        // 4. Deletion tombstone propagation: Device A deletes n-2 -> sync A -> sync B -> n-2 removed on B.
        let mut a_state_del = core_a
            .storage_kv_get("com.uoffice.notes", "notes.state.v2")
            .unwrap()
            .unwrap();
        a_state_del["notes"]
            .as_array_mut()
            .unwrap()
            .retain(|n| n["id"] != "n-2");
        core_a
            .storage_kv_set("com.uoffice.notes", "notes.state.v2", &a_state_del)
            .unwrap();

        let run_a3 = core_a.sync_run_now().await.expect("sync A3 delete");
        assert_eq!(run_a3.deleted, 1);
        // A also receives the conflict copy uploaded by B.
        assert_eq!(run_a3.downloaded, 1);
        // Verify custom unknown field in notes.state.v2 survived roundtrip on A!
        let a_final = core_a
            .storage_kv_get("com.uoffice.notes", "notes.state.v2")
            .unwrap()
            .unwrap();
        assert_eq!(a_final["customUnknownField"]["keep"], json!(true));

        let run_b3 = core_b.sync_run_now().await.expect("sync B3 delete");
        assert_eq!(run_b3.deleted, 1);
        let b_final = core_b
            .storage_kv_get("com.uoffice.notes", "notes.state.v2")
            .unwrap()
            .unwrap();
        assert!(!b_final["notes"]
            .as_array()
            .unwrap()
            .iter()
            .any(|n| n["id"] == "n-2"));

        // Verify sync_get_status returns history and syncing == false.
        let status_b = core_b.sync_get_status().unwrap();
        assert!(!status_b.syncing);
        assert!(status_b.last_sync_at.is_some());
        assert_eq!(status_b.history.len(), 3);
    }

    #[tokio::test]
    async fn local_folder_e2ee_sync_roundtrip_and_wrong_passphrase() {
        let dev_a_ws = TempWorkspace::new("sync-e2ee-a");
        let dev_b_ws = TempWorkspace::new("sync-e2ee-b");
        let shared_ws = TempWorkspace::new("sync-e2ee-shared");

        let core_a = OfficeCore::with_options(dev_a_ws.path(), false).unwrap();
        let core_b = OfficeCore::with_options(dev_b_ws.path(), false).unwrap();

        let cfg_view_a = core_a
            .sync_save_config(make_local_folder_config(
                shared_ws.path(),
                false,
                true,
                Some("VaultMasterPass#2026"),
            ))
            .unwrap();
        assert!(cfg_view_a.e2ee_enabled);
        assert!(cfg_view_a.has_e2ee_passphrase);

        // Verify passphrase is NOT leaked in SQLite sync_config table!
        core_a
            .storage()
            .with_main_db(|conn| {
                let raw: String = conn.query_row(
                    "SELECT config_json FROM sync_config WHERE id = 1",
                    [],
                    |r| r.get(0),
                )?;
                assert!(!raw.contains("VaultMasterPass#2026"));
                Ok(())
            })
            .unwrap();

        core_a
            .storage_kv_set(
                "com.uoffice.notes",
                "notes.state.v2",
                &json!({
                    "folders": [
                        { "id": "f1", "name": "机密", "parentId": null, "expanded": true, "createdAt": 100 }
                    ],
                    "notes": [
                        {
                            "id": "e2ee-note-1",
                            "folderId": "f1",
                            "title": "端到端加密笔记",
                            "content": "TOP_SECRET_E2EE_PAYLOAD_TEXT",
                            "tags": ["加密"],
                            "starred": false,
                            "pinned": false,
                            "trashed": false,
                            "createdAt": 100,
                            "updatedAt": 200
                        }
                    ],
                    "activeNoteId": "e2ee-note-1"
                }),
            )
            .unwrap();

        let up = core_a.sync_run_now().await.expect("E2EE upload");
        assert_eq!(up.uploaded, 1);

        // Verify disk files are encrypted UOE1 blobs and never contain plaintext!
        let note_blob = fs::read(
            shared_ws
                .path()
                .join(".uoffice-sync")
                .join("notes")
                .join("e2ee-note-1.bin"),
        )
        .expect("encrypted note blob exists");
        assert!(sync::crypto::is_encrypted_blob(&note_blob));
        assert!(!String::from_utf8_lossy(&note_blob).contains("TOP_SECRET_E2EE_PAYLOAD_TEXT"));

        // Device B with WRONG passphrase must fail fast.
        core_b
            .sync_save_config(make_local_folder_config(
                shared_ws.path(),
                false,
                true,
                Some("WrongPassphrase"),
            ))
            .unwrap();
        let err = core_b.sync_run_now().await.unwrap_err();
        assert!(err
            .to_string()
            .contains("端到端加密口令不正确，无法解密远端数据"));

        // Device B with CORRECT passphrase succeeds and decrypts note.
        core_b
            .sync_save_config(make_local_folder_config(
                shared_ws.path(),
                false,
                true,
                Some("VaultMasterPass#2026"),
            ))
            .unwrap();
        let dl = core_b.sync_run_now().await.expect("E2EE download");
        assert!(dl.ok);
        assert_eq!(dl.downloaded, 1);

        let b_state = core_b
            .storage_kv_get("com.uoffice.notes", "notes.state.v2")
            .unwrap()
            .unwrap();
        assert_eq!(
            b_state["notes"][0]["content"],
            json!("TOP_SECRET_E2EE_PAYLOAD_TEXT")
        );
    }

    #[test]
    fn context_reader_facade_dispatches_file_and_folder() {
        let ws = TempWorkspace::new("ctx-facade");
        let core = OfficeCore::with_options(ws.path(), false).unwrap();

        let sample_dir = ws.path().join("project-sample");
        fs::create_dir_all(sample_dir.join("node_modules")).unwrap();
        fs::write(sample_dir.join("node_modules/ignored.js"), "skip").unwrap();
        let md_file = sample_dir.join("notes.md");
        fs::write(&md_file, "# 会议纪要\n\n测试正文").unwrap();

        let file_att = core.read_context_path(&md_file, Some(500)).unwrap();
        assert_eq!(file_att.kind, "local_file");
        assert!(file_att.content.contains("会议纪要"));

        let dir_att = core.read_context_path(&sample_dir, Some(5000)).unwrap();
        assert_eq!(dir_att.kind, "local_folder");
        assert!(dir_att.content.contains("notes.md"));
        assert!(!dir_att.content.contains("node_modules"));
    }

    #[test]
    fn dropped_text_file_requires_registered_os_drop_path() {
        let ws = TempWorkspace::new("dropped-text-guard");
        let core = OfficeCore::with_options(ws.path(), false).unwrap();

        let md_file = ws.path().join("dropped.md");
        fs::write(&md_file, "# 拖入笔记\n\n安全校验通过").unwrap();
        let exts = vec![".md".to_string(), ".markdown".to_string(), ".txt".to_string()];

        // Unregistered path must be rejected with PermissionDenied
        let err = core
            .read_dropped_text_file(&md_file, Some(&exts), None)
            .unwrap_err();
        assert!(matches!(err, AppError::PermissionDenied(_)));

        // Once registered via OS drop event, reading succeeds
        core.register_dropped_paths(&[md_file.clone()]).unwrap();
        let file = core
            .read_dropped_text_file(&md_file, Some(&exts), None)
            .unwrap();
        assert_eq!(file.name, "dropped.md");
        assert_eq!(file.extension, ".md");
        assert_eq!(file.content, "# 拖入笔记\n\n安全校验通过");
    }

    #[tokio::test]
    async fn net_proxy_wildcard_permission_and_redirect_security() {
        use std::io::{Read, Write};
        use std::net::TcpListener;

        let ws = TempWorkspace::new("net-proxy-redirect");
        let core = OfficeCore::with_options(ws.path(), false).unwrap();

        let install_plugin = |plugin_id: &str, perms: &[&str]| {
            let manifest = json!({
                "schemaVersion": 1,
                "id": plugin_id,
                "name": plugin_id,
                "version": "1.0.0",
                "minHostVersion": "0.1.0",
                "description": "net test plugin",
                "platforms": ["windows", "macos", "android"],
                "entry": { "module": "ui/index.js" },
                "permissions": perms
            });
            let uop = ws.path().join(format!("{plugin_id}.uop"));
            build_sample_uop(
                &uop,
                &[
                    ("manifest.json", manifest.to_string().as_bytes()),
                    ("ui/index.js", b"export default { activate() {} };"),
                ],
            );
            let preview = core.plugin_install_local(&uop).expect("preview");
            core.plugin_confirm_install(
                &preview.staging_id,
                perms.iter().map(|s| s.to_string()).collect(),
            )
            .expect("confirm");
        };

        install_plugin("com.test.net.wildcard", &["net:http:*"]);
        install_plugin("com.test.net.loopback", &["net:http:127.0.0.1"]);

        // 1. Verify `net:http:*` grants any domain, while specific allowlist denies others
        assert!(core
            .plugins()
            .has_net_permission("com.test.net.wildcard", "example.com")
            .unwrap());
        assert!(core
            .plugins()
            .has_net_permission("com.test.net.wildcard", "sub.zhihu.com")
            .unwrap());
        assert!(core
            .plugins()
            .has_net_permission("com.test.net.loopback", "127.0.0.1")
            .unwrap());
        assert!(!core
            .plugins()
            .has_net_permission("com.test.net.loopback", "evil.example.org")
            .unwrap());

        // 2. Per-hop permission check: redirect to disallowed host must fail closed
        {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let port = listener.local_addr().unwrap().port();
            let srv = std::thread::spawn(move || {
                if let Ok((mut stream, _)) = listener.accept() {
                    let mut buf = [0u8; 1024];
                    let _ = stream.read(&mut buf);
                    let resp = "HTTP/1.1 302 Found\r\nLocation: https://evil.example.org/steal\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = stream.write_all(resp.as_bytes());
                }
            });

            let err = core
                .net_proxy_fetch_with_options(
                    "com.test.net.loopback",
                    &format!("http://127.0.0.1:{port}/start"),
                    "GET",
                    None,
                    None,
                    HttpProxyOptions {
                        follow_redirects: true,
                        ..Default::default()
                    },
                )
                .await
                .unwrap_err();
            assert!(
                matches!(err, AppError::PermissionDenied(_)),
                "expected PermissionDenied on disallowed redirect hop, got {err:?}"
            );
            let _ = srv.join();
        }

        // 3. Same-origin 302 POST->GET switch + cookie jar merge + final Set-Cookie accumulation
        {
            let listener = TcpListener::bind("127.0.0.1:0").unwrap();
            let port = listener.local_addr().unwrap().port();
            let srv = std::thread::spawn(move || {
                // Hop 1: POST /login -> 302 /dashboard with two Set-Cookie headers
                if let Ok((mut s1, _)) = listener.accept() {
                    let mut buf = [0u8; 2048];
                    let n = s1.read(&mut buf).unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    assert!(req.starts_with("POST /login HTTP/1.1"));
                    let resp = "HTTP/1.1 302 Found\r\nLocation: /dashboard\r\nSet-Cookie: sid=abc123; Path=/; HttpOnly\r\nSet-Cookie: theme=dark; Path=/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
                    let _ = s1.write_all(resp.as_bytes());
                }
                // Hop 2: GET /dashboard with merged Cookie + preserved same-origin Authorization
                if let Ok((mut s2, _)) = listener.accept() {
                    let mut buf = [0u8; 2048];
                    let n = s2.read(&mut buf).unwrap_or(0);
                    let req = String::from_utf8_lossy(&buf[..n]);
                    let req_lower = req.to_ascii_lowercase();
                    assert!(
                        req.starts_with("GET /dashboard HTTP/1.1"),
                        "302 should switch POST to GET, got: {req}"
                    );
                    assert!(
                        req_lower.contains("authorization: bearer same-origin-token"),
                        "same-origin redirect should preserve Authorization"
                    );
                    assert!(
                        req_lower.contains("cookie:")
                            && req_lower.contains("prev=1")
                            && req_lower.contains("sid=abc123")
                            && req_lower.contains("theme=dark"),
                        "same-origin redirect should merge Set-Cookie into Cookie header, got: {req}"
                    );
                    assert!(
                        !req_lower.contains("content-type:"),
                        "302 POST->GET should strip Content-Type"
                    );
                    let body = "dashboard-ok";
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nSet-Cookie: final=yes; Path=/\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        body.len(),
                        body
                    );
                    let _ = s2.write_all(resp.as_bytes());
                }
            });

            let mut hdrs = HashMap::new();
            hdrs.insert(
                "Authorization".to_string(),
                "Bearer same-origin-token".to_string(),
            );
            hdrs.insert("Cookie".to_string(), "prev=1".to_string());
            hdrs.insert("Content-Type".to_string(), "application/json".to_string());

            let res = core
                .net_proxy_fetch_with_options(
                    "com.test.net.wildcard",
                    &format!("http://127.0.0.1:{port}/login"),
                    "POST",
                    Some(hdrs),
                    Some("{\"u\":\"a\"}".to_string()),
                    HttpProxyOptions {
                        follow_redirects: true,
                        ..Default::default()
                    },
                )
                .await
                .expect("same-origin redirect should succeed");

            assert_eq!(res.status, 200);
            assert_eq!(res.body, "dashboard-ok");
            assert_eq!(
                res.final_url.as_deref(),
                Some(format!("http://127.0.0.1:{port}/dashboard").as_str())
            );
            let sc = res.headers.get("set-cookie").expect("set-cookie preserved");
            assert!(sc.contains("sid=abc123"));
            assert!(sc.contains("theme=dark"));
            assert!(sc.contains("final=yes"));
            let _ = srv.join();
        }

        // 4. Cross-origin redirect (different port) strips Authorization, Proxy-Authorization, and Cookie
        {
            let listener_a = TcpListener::bind("127.0.0.1:0").unwrap();
            let port_a = listener_a.local_addr().unwrap().port();
            let listener_b = TcpListener::bind("127.0.0.1:0").unwrap();
            let port_b = listener_b.local_addr().unwrap().port();

            let srv_a = std::thread::spawn(move || {
                if let Ok((mut s, _)) = listener_a.accept() {
                    let mut buf = [0u8; 1024];
                    let _ = s.read(&mut buf);
                    let resp = format!(
                        "HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:{port_b}/landing\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
                    );
                    let _ = s.write_all(resp.as_bytes());
                }
            });
            let srv_b = std::thread::spawn(move || {
                if let Ok((mut s, _)) = listener_b.accept() {
                    let mut buf = [0u8; 2048];
                    let n = s.read(&mut buf).unwrap_or(0);
                    let req_lower = String::from_utf8_lossy(&buf[..n]).to_ascii_lowercase();
                    assert!(
                        !req_lower.contains("authorization:"),
                        "cross-origin redirect must strip Authorization, got: {req_lower}"
                    );
                    assert!(
                        !req_lower.contains("proxy-authorization:"),
                        "cross-origin redirect must strip Proxy-Authorization, got: {req_lower}"
                    );
                    assert!(
                        !req_lower.contains("cookie:"),
                        "cross-origin redirect must strip Cookie, got: {req_lower}"
                    );
                    assert!(
                        req_lower.contains("x-safe: keep-me"),
                        "cross-origin redirect should preserve non-sensitive headers"
                    );
                    let body = "cross-ok";
                    let resp = format!(
                        "HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
                        body.len(),
                        body
                    );
                    let _ = s.write_all(resp.as_bytes());
                }
            });

            let mut hdrs = HashMap::new();
            hdrs.insert("Authorization".to_string(), "Bearer secret".to_string());
            hdrs.insert("Proxy-Authorization".to_string(), "Basic secret".to_string());
            hdrs.insert("Cookie".to_string(), "session=secret".to_string());
            hdrs.insert("X-Safe".to_string(), "keep-me".to_string());

            let res = core
                .net_proxy_fetch_with_options(
                    "com.test.net.wildcard",
                    &format!("http://127.0.0.1:{port_a}/cross"),
                    "GET",
                    Some(hdrs),
                    None,
                    HttpProxyOptions {
                        follow_redirects: true,
                        ..Default::default()
                    },
                )
                .await
                .expect("cross-origin redirect should succeed for wildcard plugin");

            assert_eq!(res.status, 200);
            assert_eq!(res.body, "cross-ok");
            assert_eq!(
                res.final_url.as_deref(),
                Some(format!("http://127.0.0.1:{port_b}/landing").as_str())
            );
            let _ = srv_a.join();
            let _ = srv_b.join();
        }
    }
}
