use std::collections::HashMap;
use std::path::PathBuf;

use office_core::{
    AdminModerateResult, AdminModerationQueue, AdminTokenStatus, AiMessageRecord, AiProviderConfig,
    AiProviderView, AiSessionRecord, AppError, AppResult, AutostartState, CliLoginLaunchResult,
    CliProviderStatus, DataDirChangeResult, DevMountInfo, DiagnosticLogsBundle,
    ExternalNoteCheckResult, ExternalNoteFileInfo, FetchModelsRequest, FetchModelsResult,
    GithubTokenStatus, HttpProxyOptions, HttpProxyResponse, InstallKind, LocalContextAttachment,
    LocalImageFile,
    LocalProviderDiscovery, LocalTextFile, ManagedPublishedPlugin, OfficeCore, OpenedFileHandle,
    PluginInstallPreview, PluginRecord, PreparedPublishPackage, PublishMetadataInput,
    PublishSubmitResult, RegistryFetchResult, SearchDocInput, SearchHit, SkillDraftInput,
    SkillIndexItem, SqlExecuteResult, StreamEvent, SubmissionStatusItem, SubmitFeedbackRequest,
    SubmitFeedbackResult, SyncConfigInput, SyncConfigView, SyncPluginStorageStat,
    SyncReconcileSummary, SyncRunResult, SyncStatusView, SyncTestResult, SystemFontInfo,
    SystemInfo, TestConnectionRequest, TestConnectionResult, ThemeDraftInput, UnpublishResult,
    UpdateApplyResult, UpdateCheckResult, UpdateDownloadResult, WithdrawSubmissionResult,
};
use serde_json::{Map as JsonMap, Value as JsonValue};
use tauri::ipc::Channel;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::android_bridge::{
    LocalReminderInput, NotificationLaunchTarget, NotificationPermissionStatus,
    NotificationSyncResult,
};
use crate::app_window::{PluginWindowMeta, PluginWindowOpenRequest, PluginWindowRegistry};
use crate::dev_watcher::DevWatcher;
use crate::overlay::{
    OverlayBoundsInput, OverlayHitRegion, OverlayOpenRequest, OverlayRegistry, OverlayWindowMeta,
};
use crate::tray::TrayController;

// -----------------------------------------------------------------------------
// Plugin Management Commands
// -----------------------------------------------------------------------------

#[tauri::command]
pub fn plugin_list(core: State<'_, OfficeCore>) -> AppResult<Vec<PluginRecord>> {
    core.plugin_list()
}

#[tauri::command]
pub async fn plugin_pick_uop_file() -> AppResult<Option<String>> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let picked = rfd::AsyncFileDialog::new()
            .add_filter("Universal Office Plugin (.uop)", &["uop"])
            .pick_file()
            .await;
        Ok(picked.map(|handle| handle.path().to_string_lossy().into_owned()))
    }

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        Ok(None)
    }
}

#[tauri::command]
pub fn plugin_install_local(
    core: State<'_, OfficeCore>,
    file_path: String,
) -> AppResult<PluginInstallPreview> {
    core.plugin_install_local(&PathBuf::from(file_path))
}

#[tauri::command]
pub fn plugin_install_local_bytes(
    core: State<'_, OfficeCore>,
    file_name: String,
    base64_data: String,
) -> AppResult<PluginInstallPreview> {
    core.plugin_install_local_base64(&file_name, &base64_data)
}

#[tauri::command]
pub fn plugin_install_dir_preview(
    core: State<'_, OfficeCore>,
    dir_path: String,
) -> AppResult<PluginInstallPreview> {
    core.plugin_install_dir_preview(&PathBuf::from(dir_path))
}

#[tauri::command]
pub async fn plugin_pick_skill_md_file() -> AppResult<Option<String>> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let picked = rfd::AsyncFileDialog::new()
            .add_filter("Skill Markdown (.md)", &["md", "markdown"])
            .pick_file()
            .await;
        Ok(picked.map(|handle| handle.path().to_string_lossy().into_owned()))
    }

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        Ok(None)
    }
}

#[tauri::command]
pub fn plugin_install_skill_md(
    core: State<'_, OfficeCore>,
    file_path: String,
) -> AppResult<PluginInstallPreview> {
    core.plugin_install_skill_md(&PathBuf::from(file_path))
}

#[tauri::command]
pub fn plugin_install_skill_md_bytes(
    core: State<'_, OfficeCore>,
    file_name: String,
    base64_data: String,
) -> AppResult<PluginInstallPreview> {
    core.plugin_install_skill_md_base64(&file_name, &base64_data)
}

#[tauri::command]
pub async fn plugin_fetch_registry(
    core: State<'_, OfficeCore>,
    url: String,
) -> AppResult<RegistryFetchResult> {
    let core_owned = core.inner().clone();
    core_owned.plugin_fetch_registry(&url).await
}

#[tauri::command]
pub async fn plugin_download_and_preview(
    core: State<'_, OfficeCore>,
    url: String,
    expected_sha256: Option<String>,
    source_label: Option<String>,
) -> AppResult<PluginInstallPreview> {
    let core_owned = core.inner().clone();
    core_owned
        .plugin_download_and_preview(&url, expected_sha256.as_deref(), source_label.as_deref())
        .await
}

#[tauri::command]
pub fn plugin_cancel_staging(core: State<'_, OfficeCore>, staging_id: String) -> AppResult<()> {
    core.plugin_cancel_staging(&staging_id)
}

#[tauri::command]
pub async fn plugin_confirm_install(
    app: AppHandle,
    core: State<'_, OfficeCore>,
    staging_id: String,
    granted_permissions: Vec<String>,
) -> AppResult<PluginRecord> {
    let record = core.plugin_confirm_install(&staging_id, granted_permissions)?;
    if !core
        .plugin_has_permission(&record.plugin_id, "notifications:schedule")
        .unwrap_or(false)
    {
        cancel_plugin_reminders_best_effort(&app, &record.plugin_id).await;
    }
    Ok(record)
}

#[tauri::command]
pub async fn plugin_set_enabled(
    app: AppHandle,
    core: State<'_, OfficeCore>,
    registry: State<'_, PluginWindowRegistry>,
    plugin_id: String,
    enabled: bool,
) -> AppResult<()> {
    core.plugin_set_enabled(&plugin_id, enabled)?;
    if !enabled {
        crate::overlay::close_plugin_overlays(&app, &plugin_id);
        let _ = crate::app_window::close_plugin_window(&app, &registry, &plugin_id, false);
        cancel_plugin_reminders_best_effort(&app, &plugin_id).await;
    }
    Ok(())
}

#[tauri::command]
pub async fn plugin_uninstall(
    app: AppHandle,
    core: State<'_, OfficeCore>,
    registry: State<'_, PluginWindowRegistry>,
    plugin_id: String,
    purge_data: bool,
) -> AppResult<()> {
    core.plugin_uninstall(&plugin_id, purge_data)?;
    crate::overlay::close_plugin_overlays(&app, &plugin_id);
    let _ = crate::app_window::close_plugin_window(&app, &registry, &plugin_id, false);
    cancel_plugin_reminders_best_effort(&app, &plugin_id).await;
    Ok(())
}

#[tauri::command]
pub fn plugin_reorder(core: State<'_, OfficeCore>, ordered_ids: Vec<String>) -> AppResult<()> {
    core.plugin_reorder(&ordered_ids)
}

#[tauri::command]
pub fn plugin_list_skills(core: State<'_, OfficeCore>) -> AppResult<Vec<SkillIndexItem>> {
    core.plugin_list_skills()
}

#[tauri::command]
pub fn plugin_read_skill(
    core: State<'_, OfficeCore>,
    plugin_id: String,
    skill_path: String,
) -> AppResult<String> {
    core.plugin_read_skill(&plugin_id, &skill_path)
}

#[tauri::command]
pub fn plugin_read_theme_palette(
    core: State<'_, OfficeCore>,
    plugin_id: String,
    palette_path: String,
) -> AppResult<String> {
    core.plugin_read_theme_palette(&plugin_id, &palette_path)
}

#[tauri::command]
pub async fn plugin_pick_dir() -> AppResult<Option<String>> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let picked = rfd::AsyncFileDialog::new().pick_folder().await;
        Ok(picked.map(|handle| handle.path().to_string_lossy().into_owned()))
    }

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        Ok(None)
    }
}

#[tauri::command]
pub fn plugin_dev_mount_dir(
    core: State<'_, OfficeCore>,
    watcher: State<'_, DevWatcher>,
    dir_path: String,
) -> AppResult<DevMountInfo> {
    let info = core.plugin_dev_mount_dir(&PathBuf::from(dir_path))?;
    watcher.notify();
    Ok(info)
}

#[tauri::command]
pub async fn plugin_dev_unmount_dir(
    app: AppHandle,
    core: State<'_, OfficeCore>,
    watcher: State<'_, DevWatcher>,
    plugin_windows: State<'_, PluginWindowRegistry>,
    plugin_id: String,
) -> AppResult<bool> {
    let removed = core.plugin_dev_unmount_dir(&plugin_id)?;
    if removed {
        crate::overlay::close_plugin_overlays(&app, &plugin_id);
        let _ = crate::app_window::close_plugin_window(&app, &plugin_windows, &plugin_id, false);
        cancel_plugin_reminders_best_effort(&app, &plugin_id).await;
    }
    watcher.notify();
    Ok(removed)
}

#[tauri::command]
pub fn plugin_dev_list_mounts(core: State<'_, OfficeCore>) -> AppResult<Vec<DevMountInfo>> {
    core.plugin_dev_list_mounts()
}

#[tauri::command]
pub fn plugin_dev_refresh_manifest(
    core: State<'_, OfficeCore>,
    plugin_id: String,
) -> AppResult<DevMountInfo> {
    core.plugin_dev_refresh_manifest(&plugin_id)
}

#[tauri::command]
pub fn plugin_dev_set_auto_reload(
    core: State<'_, OfficeCore>,
    watcher: State<'_, DevWatcher>,
    plugin_id: String,
    auto_reload: bool,
) -> AppResult<DevMountInfo> {
    let info = core.plugin_dev_set_auto_reload(&plugin_id, auto_reload)?;
    watcher.notify();
    Ok(info)
}

#[tauri::command]
pub fn plugin_publish_prepare(
    core: State<'_, OfficeCore>,
    source_path: String,
    is_dir: bool,
) -> AppResult<PreparedPublishPackage> {
    core.plugin_publish_prepare(&PathBuf::from(source_path), is_dir)
}

#[tauri::command]
pub async fn plugin_publish_export_uop(
    core: State<'_, OfficeCore>,
    staging_id: String,
) -> AppResult<Option<String>> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let default_name = core.plugin_publish_staged_file_name(&staging_id)?;
        let picked = rfd::AsyncFileDialog::new()
            .set_file_name(&default_name)
            .add_filter("Universal Office Plugin (.uop)", &["uop"])
            .save_file()
            .await;
        let Some(handle) = picked else {
            return Ok(None);
        };
        let saved = core.plugin_publish_export_uop(&staging_id, handle.path())?;
        Ok(Some(saved))
    }

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (core, staging_id);
        Ok(None)
    }
}

#[tauri::command]
pub async fn plugin_publish_github_token_status(
    core: State<'_, OfficeCore>,
    verify: Option<bool>,
) -> AppResult<GithubTokenStatus> {
    let core_owned = core.inner().clone();
    core_owned
        .plugin_publish_github_token_status(verify.unwrap_or(false))
        .await
}

#[tauri::command]
pub async fn plugin_publish_set_github_token(
    core: State<'_, OfficeCore>,
    token: String,
) -> AppResult<GithubTokenStatus> {
    let core_owned = core.inner().clone();
    core_owned.plugin_publish_set_github_token(&token).await
}

#[tauri::command]
pub async fn plugin_publish_via_gateway(
    core: State<'_, OfficeCore>,
    gateway_url: String,
    meta: PublishMetadataInput,
) -> AppResult<PublishSubmitResult> {
    let core_owned = core.inner().clone();
    core_owned
        .plugin_publish_via_gateway(&gateway_url, &meta)
        .await
}

#[tauri::command]
pub async fn plugin_publish_via_github(
    core: State<'_, OfficeCore>,
    meta: PublishMetadataInput,
    target_repo: Option<String>,
) -> AppResult<PublishSubmitResult> {
    let core_owned = core.inner().clone();
    core_owned
        .plugin_publish_via_github(&meta, target_repo.as_deref())
        .await
}

#[tauri::command]
pub fn plugin_publish_prepare_skill(
    core: State<'_, OfficeCore>,
    draft: SkillDraftInput,
) -> AppResult<PreparedPublishPackage> {
    core.plugin_publish_prepare_skill(&draft)
}

#[tauri::command]
pub fn plugin_publish_prepare_theme(
    core: State<'_, OfficeCore>,
    draft: ThemeDraftInput,
) -> AppResult<PreparedPublishPackage> {
    core.plugin_publish_prepare_theme(&draft)
}

#[tauri::command]
pub fn plugin_publish_list_managed(
    core: State<'_, OfficeCore>,
) -> AppResult<Vec<ManagedPublishedPlugin>> {
    core.plugin_publish_list_managed()
}

#[tauri::command]
pub async fn plugin_publish_unpublish(
    core: State<'_, OfficeCore>,
    gateway_url: String,
    plugin_id: String,
    reason: String,
) -> AppResult<UnpublishResult> {
    let core_owned = core.inner().clone();
    core_owned
        .plugin_publish_unpublish(&gateway_url, &plugin_id, &reason)
        .await
}

#[tauri::command]
pub async fn plugin_publish_fetch_statuses(
    core: State<'_, OfficeCore>,
    gateway_url: String,
) -> AppResult<Vec<SubmissionStatusItem>> {
    let core_owned = core.inner().clone();
    core_owned.plugin_publish_fetch_statuses(&gateway_url).await
}

#[tauri::command]
pub async fn plugin_publish_withdraw(
    core: State<'_, OfficeCore>,
    gateway_url: String,
    plugin_id: String,
) -> AppResult<WithdrawSubmissionResult> {
    let core_owned = core.inner().clone();
    core_owned
        .plugin_publish_withdraw(&gateway_url, &plugin_id)
        .await
}

#[tauri::command]
pub fn plugin_admin_status(core: State<'_, OfficeCore>) -> AppResult<AdminTokenStatus> {
    core.plugin_admin_status()
}

#[tauri::command]
pub async fn plugin_admin_set_token(
    core: State<'_, OfficeCore>,
    gateway_url: String,
    token: String,
) -> AppResult<AdminTokenStatus> {
    let core_owned = core.inner().clone();
    core_owned
        .plugin_admin_set_token(&gateway_url, &token)
        .await
}

#[tauri::command]
pub fn plugin_admin_clear_token(core: State<'_, OfficeCore>) -> AppResult<AdminTokenStatus> {
    core.plugin_admin_clear_token()
}

#[tauri::command]
pub async fn plugin_admin_list_queue(
    core: State<'_, OfficeCore>,
    gateway_url: String,
) -> AppResult<AdminModerationQueue> {
    let core_owned = core.inner().clone();
    core_owned.plugin_admin_list_queue(&gateway_url).await
}

#[tauri::command]
pub async fn plugin_admin_moderate(
    core: State<'_, OfficeCore>,
    gateway_url: String,
    plugin_id: String,
    action: String,
    reason: Option<String>,
    pr_number: Option<u64>,
) -> AppResult<AdminModerateResult> {
    let core_owned = core.inner().clone();
    core_owned
        .plugin_admin_moderate(
            &gateway_url,
            &plugin_id,
            &action,
            reason.as_deref(),
            pr_number,
        )
        .await
}

#[tauri::command]
pub async fn plugin_market_api(
    core: State<'_, OfficeCore>,
    gateway_base_url: String,
    path: String,
    method: String,
    payload: Option<JsonValue>,
) -> AppResult<JsonValue> {
    let core_owned = core.inner().clone();
    core_owned
        .plugin_market_api(&gateway_base_url, &path, &method, payload)
        .await
}

// -----------------------------------------------------------------------------
// Storage & Search Commands
// -----------------------------------------------------------------------------

#[tauri::command]
pub fn storage_kv_get(
    core: State<'_, OfficeCore>,
    plugin_id: String,
    key: String,
) -> AppResult<Option<JsonValue>> {
    core.storage_kv_get(&plugin_id, &key)
}

#[tauri::command]
pub fn storage_kv_set(
    core: State<'_, OfficeCore>,
    plugin_id: String,
    key: String,
    value: JsonValue,
) -> AppResult<()> {
    core.storage_kv_set(&plugin_id, &key, &value)
}

#[tauri::command]
pub fn storage_kv_del(
    core: State<'_, OfficeCore>,
    plugin_id: String,
    key: String,
) -> AppResult<()> {
    core.storage_kv_del(&plugin_id, &key)
}

#[tauri::command]
pub fn storage_sql_migrate(
    core: State<'_, OfficeCore>,
    plugin_id: String,
    version: i64,
    statements: Vec<String>,
) -> AppResult<()> {
    core.storage_sql_migrate(&plugin_id, version, &statements)
}

#[tauri::command]
pub fn storage_sql_query(
    core: State<'_, OfficeCore>,
    plugin_id: String,
    sql: String,
    params: Option<Vec<JsonValue>>,
) -> AppResult<Vec<JsonMap<String, JsonValue>>> {
    let bound = params.unwrap_or_default();
    core.storage_sql_query(&plugin_id, &sql, &bound)
}

#[tauri::command]
pub fn storage_sql_execute(
    core: State<'_, OfficeCore>,
    plugin_id: String,
    sql: String,
    params: Option<Vec<JsonValue>>,
) -> AppResult<SqlExecuteResult> {
    let bound = params.unwrap_or_default();
    core.storage_sql_execute(&plugin_id, &sql, &bound)
}

#[tauri::command]
pub fn search_upsert_doc(
    core: State<'_, OfficeCore>,
    plugin_id: String,
    doc_id: String,
    title: String,
    content: String,
    tags: Option<Vec<String>>,
    updated_at: Option<i64>,
) -> AppResult<()> {
    let doc = SearchDocInput {
        plugin_id,
        doc_id,
        title,
        content,
        tags: tags.unwrap_or_default(),
        updated_at,
    };
    core.search_upsert_doc(&doc)
}

#[tauri::command]
pub fn search_remove_doc(
    core: State<'_, OfficeCore>,
    plugin_id: String,
    doc_id: String,
) -> AppResult<()> {
    core.search_remove_doc(&plugin_id, &doc_id)
}

#[tauri::command]
pub fn search_query(
    core: State<'_, OfficeCore>,
    query: String,
    plugin_ids: Option<Vec<String>>,
    limit: Option<usize>,
) -> AppResult<Vec<SearchHit>> {
    core.search_query(&query, plugin_ids.as_deref(), limit.unwrap_or(20))
}

// -----------------------------------------------------------------------------
// AI Provider & Streaming Proxy Commands
// -----------------------------------------------------------------------------

#[tauri::command]
pub fn ai_provider_save(
    core: State<'_, OfficeCore>,
    provider: AiProviderConfig,
    api_key: Option<String>,
    clear_api_key: Option<bool>,
) -> AppResult<()> {
    core.ai_provider_save(&provider, api_key.as_deref(), clear_api_key.unwrap_or(false))
}

#[tauri::command]
pub fn ai_provider_list(core: State<'_, OfficeCore>) -> AppResult<Vec<AiProviderView>> {
    core.ai_provider_list()
}

#[tauri::command]
pub fn ai_provider_delete(core: State<'_, OfficeCore>, provider_id: String) -> AppResult<()> {
    core.ai_provider_delete(&provider_id)
}

#[tauri::command]
pub async fn ai_provider_fetch_models(
    core: State<'_, OfficeCore>,
    request: FetchModelsRequest,
) -> AppResult<FetchModelsResult> {
    let core_owned = core.inner().clone();
    core_owned.ai_provider_fetch_models(request).await
}

#[tauri::command]
pub async fn ai_provider_test_connection(
    core: State<'_, OfficeCore>,
    request: TestConnectionRequest,
) -> AppResult<TestConnectionResult> {
    let core_owned = core.inner().clone();
    core_owned.ai_provider_test_connection(request).await
}

#[tauri::command]
pub async fn ai_discover_local_providers(
    core: State<'_, OfficeCore>,
) -> AppResult<Vec<LocalProviderDiscovery>> {
    let core_owned = core.inner().clone();
    core_owned.ai_discover_local_providers().await
}

#[tauri::command]
pub async fn ai_detect_cli_providers(
    core: State<'_, OfficeCore>,
) -> AppResult<Vec<CliProviderStatus>> {
    let core_owned = core.inner().clone();
    core_owned.ai_detect_cli_providers().await
}

#[tauri::command]
pub async fn ai_cli_launch_login(
    core: State<'_, OfficeCore>,
    cli_kind: String,
    custom_binary: Option<String>,
    proxy_url: Option<String>,
    headers: Option<HashMap<String, String>>,
) -> AppResult<CliLoginLaunchResult> {
    let core_owned = core.inner().clone();
    core_owned
        .ai_cli_launch_login(
            &cli_kind,
            custom_binary.as_deref(),
            proxy_url.as_deref(),
            headers.as_ref(),
        )
        .await
}

#[tauri::command]
pub fn ai_session_list(core: State<'_, OfficeCore>) -> AppResult<Vec<AiSessionRecord>> {
    core.ai_session_list()
}

#[tauri::command]
pub fn ai_session_save(core: State<'_, OfficeCore>, session: AiSessionRecord) -> AppResult<()> {
    core.ai_session_save(&session)
}

#[tauri::command]
pub fn ai_session_delete(core: State<'_, OfficeCore>, session_id: String) -> AppResult<()> {
    core.ai_session_delete(&session_id)
}

#[tauri::command]
pub fn ai_message_list(
    core: State<'_, OfficeCore>,
    session_id: String,
) -> AppResult<Vec<AiMessageRecord>> {
    core.ai_message_list(&session_id)
}

#[tauri::command]
pub fn ai_message_save(core: State<'_, OfficeCore>, message: AiMessageRecord) -> AppResult<()> {
    core.ai_message_save(&message)
}

#[tauri::command]
pub async fn ai_stream_request(
    core: State<'_, OfficeCore>,
    request_id: String,
    provider_id: String,
    endpoint_path: String,
    body: JsonValue,
    on_chunk: Channel<StreamEvent>,
) -> AppResult<()> {
    let core_owned = core.inner().clone();
    core_owned
        .ai_stream_request(request_id, &provider_id, &endpoint_path, body, move |event| {
            let _ = on_chunk.send(event);
        })
        .await
}

#[tauri::command]
pub fn ai_abort_request(core: State<'_, OfficeCore>, request_id: String) -> AppResult<()> {
    core.ai_abort_request(&request_id)
}

// -----------------------------------------------------------------------------
// Files, Network Proxy & System Info Commands
// -----------------------------------------------------------------------------

#[tauri::command]
pub async fn file_pick_and_register(
    core: State<'_, OfficeCore>,
    plugin_id: String,
    extensions: Vec<String>,
    multiple: bool,
) -> AppResult<Vec<OpenedFileHandle>> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let mut dialog = rfd::AsyncFileDialog::new();
        let clean_exts: Vec<String> = extensions
            .iter()
            .map(|e| e.trim().trim_start_matches('.').to_string())
            .filter(|e| !e.is_empty())
            .collect();
        if !clean_exts.is_empty() {
            let refs: Vec<&str> = clean_exts.iter().map(String::as_str).collect();
            dialog = dialog.add_filter("Supported Files", &refs);
        }
        let paths: Vec<PathBuf> = if multiple {
            dialog
                .pick_files()
                .await
                .unwrap_or_default()
                .into_iter()
                .map(|h| h.path().to_path_buf())
                .collect()
        } else {
            dialog
                .pick_file()
                .await
                .map(|h| vec![h.path().to_path_buf()])
                .unwrap_or_default()
        };
        let mut handles = Vec::with_capacity(paths.len());
        for path in paths {
            handles.push(core.file_register(&plugin_id, path)?);
        }
        Ok(handles)
    }

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (&core, plugin_id, extensions, multiple);
        Ok(Vec::new())
    }
}

#[tauri::command]
pub fn file_read_binary(
    core: State<'_, OfficeCore>,
    plugin_id: String,
    handle_id: String,
) -> AppResult<Vec<u8>> {
    core.file_read_binary(&plugin_id, &handle_id)
}

#[tauri::command]
pub fn file_write_binary(
    core: State<'_, OfficeCore>,
    plugin_id: String,
    handle_id: String,
    data: Vec<u8>,
) -> AppResult<()> {
    core.file_write_binary(&plugin_id, &handle_id, &data)
}

#[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
fn is_windows_reserved_device_name(stem: &str) -> bool {
    let base = stem.split('.').next().unwrap_or(stem).trim();
    matches!(
        base.to_ascii_uppercase().as_str(),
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
    )
}

#[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
fn sanitize_save_dialog_filename(raw: &str) -> String {
    let mut cleaned = String::with_capacity(raw.len());
    let mut prev_space = false;

    for ch in raw.chars() {
        if matches!(ch, '\u{200B}' | '\u{200C}' | '\u{200D}' | '\u{FEFF}') {
            continue;
        }
        if matches!(ch, '\r' | '\n' | '\t') || (ch as u32) < 0x20 || (ch as u32) == 0x7f {
            if !prev_space {
                cleaned.push(' ');
                prev_space = true;
            }
            continue;
        }
        if matches!(ch, '\\' | '/' | ':' | '*' | '?' | '"' | '<' | '>' | '|') {
            cleaned.push('_');
            prev_space = false;
            continue;
        }
        if ch == ' ' {
            if !prev_space {
                cleaned.push(' ');
                prev_space = true;
            }
            continue;
        }
        cleaned.push(ch);
        prev_space = false;
    }

    let trimmed = cleaned.trim();
    let (raw_stem, ext_opt) = match trimmed.rsplit_once('.') {
        Some((left, right))
            if !right.is_empty()
                && right.len() <= 16
                && right.chars().all(|c| c.is_ascii_alphanumeric()) =>
        {
            (left, Some(right))
        }
        _ => (trimmed, None),
    };

    let mut stem: String = raw_stem
        .trim()
        .trim_end_matches(|c: char| c == '.' || c.is_whitespace())
        .chars()
        .take(120)
        .collect();
    stem = stem
        .trim()
        .trim_end_matches(|c: char| c == '.' || c.is_whitespace())
        .to_string();

    if stem.is_empty() {
        return match ext_opt {
            Some(ext) => format!("untitled.{ext}"),
            None => "untitled.txt".to_string(),
        };
    }

    if is_windows_reserved_device_name(&stem) {
        stem.insert(0, '_');
    }

    match ext_opt {
        Some(ext) => format!("{stem}.{ext}"),
        None => stem,
    }
}

#[tauri::command]
pub async fn file_save_as(
    core: State<'_, OfficeCore>,
    plugin_id: String,
    default_name: String,
    data: Vec<u8>,
) -> AppResult<Option<OpenedFileHandle>> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let effective_name = sanitize_save_dialog_filename(&default_name);

        let mut dialog = rfd::AsyncFileDialog::new().set_file_name(&effective_name);
        if let Some(ext) = std::path::Path::new(&effective_name)
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.trim().to_ascii_lowercase())
            .filter(|e| !e.is_empty())
        {
            let filter_label = match ext.as_str() {
                "md" | "markdown" => "Markdown (*.md)",
                "html" | "htm" => "HTML (*.html)",
                "txt" => "Plain Text (*.txt)",
                "json" => "JSON (*.json)",
                "csv" => "CSV (*.csv)",
                "docx" => "Word Document (*.docx)",
                "pdf" => "PDF (*.pdf)",
                _ => "File",
            };
            dialog = dialog.add_filter(filter_label, &[ext.as_str()]);
        }

        let Some(picked) = dialog.save_file().await else {
            return Ok(None);
        };

        let path = picked.path().to_path_buf();
        let write_path = path.clone();
        tokio::task::spawn_blocking(move || -> AppResult<()> {
            if let Some(parent) = write_path.parent() {
                if !parent.as_os_str().is_empty() {
                    std::fs::create_dir_all(parent)?;
                }
            }
            std::fs::write(&write_path, &data)?;
            Ok(())
        })
        .await
        .map_err(|e| AppError::Internal(format!("File save task failed: {e}")))??;

        let handle = core.file_register(&plugin_id, path)?;
        Ok(Some(handle))
    }

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (&core, plugin_id, default_name, data);
        Err(AppError::Validation(
            "Native save dialog is unavailable on mobile".into(),
        ))
    }
}

#[tauri::command]
pub async fn file_read_image_data_url(
    core: State<'_, OfficeCore>,
    path: String,
    max_bytes: Option<usize>,
) -> AppResult<LocalImageFile> {
    let core_owned = core.inner().clone();
    tokio::task::spawn_blocking(move || {
        core_owned.read_image_data_url(&PathBuf::from(path), max_bytes)
    })
    .await
    .map_err(|e| AppError::Internal(format!("Image read task failed: {e}")))?
}

#[tauri::command]
pub async fn file_read_dropped_text(
    core: State<'_, OfficeCore>,
    path: String,
    extensions: Option<Vec<String>>,
    max_bytes: Option<usize>,
) -> AppResult<LocalTextFile> {
    let core_owned = core.inner().clone();
    tokio::task::spawn_blocking(move || {
        core_owned.read_dropped_text_file(
            &PathBuf::from(path),
            extensions.as_deref(),
            max_bytes,
        )
    })
    .await
    .map_err(|e| AppError::Internal(format!("Text file read task failed: {e}")))?
}

#[tauri::command]
pub async fn notes_prepare_external_file(
    core: State<'_, OfficeCore>,
    note_id: String,
    title: String,
    content: String,
    is_private: bool,
) -> AppResult<ExternalNoteFileInfo> {
    let core_owned = core.inner().clone();
    tokio::task::spawn_blocking(move || {
        core_owned.notes_prepare_external_file(&note_id, &title, &content, is_private)
    })
    .await
    .map_err(|e| AppError::Internal(format!("Prepare external note file task failed: {e}")))?
}

#[tauri::command]
pub async fn notes_check_external_file(
    core: State<'_, OfficeCore>,
    path: String,
    expected_sha256: String,
) -> AppResult<ExternalNoteCheckResult> {
    let core_owned = core.inner().clone();
    tokio::task::spawn_blocking(move || {
        core_owned.notes_check_external_file(&path, &expected_sha256)
    })
    .await
    .map_err(|e| AppError::Internal(format!("Check external note file task failed: {e}")))?
}

#[tauri::command]
pub fn file_reveal_in_explorer(core: State<'_, OfficeCore>, path: String) -> AppResult<()> {
    core.file_reveal_in_explorer(&path)
}

#[tauri::command]
pub fn file_open_default(core: State<'_, OfficeCore>, path: String) -> AppResult<()> {
    core.file_open_default(&path)
}

#[tauri::command]
pub async fn system_open_external_url(
    app: AppHandle,
    core: State<'_, OfficeCore>,
    url: String,
) -> AppResult<()> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let safe_url = core.validate_external_url(&url)?;
        let bridge = app.state::<crate::android_bridge::AndroidSystemBridge>();
        return bridge.open_external_url(&safe_url).await;
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        core.system_open_external_url(&url)
    }
}

#[tauri::command]
pub async fn system_set_android_bars(
    app: AppHandle,
    background_color: String,
    is_dark: bool,
) -> AppResult<()> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let trimmed = background_color.trim();
        let valid_hex = trimmed.len() == 7
            && trimmed.starts_with('#')
            && trimmed[1..].bytes().all(|b| b.is_ascii_hexdigit());
        if !valid_hex {
            return Err(AppError::Validation("无效的系统栏颜色格式".into()));
        }
        if let Some(bridge) = app.try_state::<crate::android_bridge::AndroidSystemBridge>() {
            bridge.set_system_bars(trimmed, is_dark).await?;
        }
        Ok(())
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, background_color, is_dark);
        Ok(())
    }
}

#[tauri::command]
pub async fn net_proxy_fetch(
    core: State<'_, OfficeCore>,
    plugin_id: String,
    url: String,
    method: Option<String>,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
    body_base64: Option<String>,
    follow_redirects: Option<bool>,
    timeout_ms: Option<u64>,
    return_bytes: Option<bool>,
) -> AppResult<HttpProxyResponse> {
    let core_owned = core.inner().clone();
    core_owned
        .net_proxy_fetch_with_options(
            &plugin_id,
            &url,
            method.as_deref().unwrap_or("GET"),
            headers,
            body,
            HttpProxyOptions {
                body_base64,
                follow_redirects: follow_redirects.unwrap_or(false),
                timeout_ms,
                return_bytes: return_bytes.unwrap_or(false),
            },
        )
        .await
}

#[tauri::command]
pub fn system_get_info(core: State<'_, OfficeCore>) -> AppResult<SystemInfo> {
    Ok(core.system_get_info())
}

#[tauri::command]
pub fn system_open_data_dir(core: State<'_, OfficeCore>) -> AppResult<()> {
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = core;
        Err(AppError::Validation(
            "当前平台不支持打开本地文件夹".into(),
        ))
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let dir = core.data_dir_path();
        std::fs::create_dir_all(dir)?;

        #[cfg(target_os = "windows")]
        {
            std::process::Command::new("explorer").arg(dir).spawn()?;
            Ok(())
        }

        #[cfg(target_os = "macos")]
        {
            std::process::Command::new("open").arg(dir).spawn()?;
            Ok(())
        }

        #[cfg(all(unix, not(target_os = "macos")))]
        {
            std::process::Command::new("xdg-open").arg(dir).spawn()?;
            Ok(())
        }
    }
}

#[tauri::command]
pub async fn system_pick_directory() -> AppResult<Option<String>> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let picked = rfd::AsyncFileDialog::new().pick_folder().await;
        Ok(picked.map(|handle| handle.path().to_string_lossy().into_owned()))
    }

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        Ok(None)
    }
}

#[tauri::command]
pub async fn system_set_data_dir(
    core: State<'_, OfficeCore>,
    new_dir: String,
    migrate_data: bool,
) -> AppResult<DataDirChangeResult> {
    #[cfg(target_os = "android")]
    {
        let _ = (&core, new_dir, migrate_data);
        Err(AppError::Validation(
            "Android 端使用应用私有沙箱存储，不支持自定义数据目录".into(),
        ))
    }

    #[cfg(not(target_os = "android"))]
    {
        let core_owned = core.inner().clone();
        tokio::task::spawn_blocking(move || core_owned.system_set_data_dir(&new_dir, migrate_data))
            .await
            .map_err(|e| AppError::Internal(format!("Data dir task failed: {e}")))?
    }
}

#[tauri::command]
pub async fn system_reset_data_dir(
    core: State<'_, OfficeCore>,
    migrate_data: bool,
) -> AppResult<DataDirChangeResult> {
    #[cfg(target_os = "android")]
    {
        let _ = (&core, migrate_data);
        Err(AppError::Validation(
            "Android 端使用应用私有沙箱存储，不支持自定义数据目录".into(),
        ))
    }

    #[cfg(not(target_os = "android"))]
    {
        let core_owned = core.inner().clone();
        tokio::task::spawn_blocking(move || core_owned.system_reset_data_dir(migrate_data))
            .await
            .map_err(|e| AppError::Internal(format!("Data dir reset task failed: {e}")))?
    }
}

#[tauri::command]
pub fn system_restart_app(app: tauri::AppHandle) -> AppResult<()> {
    #[cfg(target_os = "android")]
    {
        let _ = app;
        Err(AppError::Validation(
            "Android 端不支持应用内重启，请手动重新打开应用".into(),
        ))
    }

    #[cfg(not(target_os = "android"))]
    {
        app.restart();
    }
}

#[tauri::command]
pub fn system_get_autostart(core: State<'_, OfficeCore>) -> AppResult<AutostartState> {
    core.system_get_autostart()
}

#[tauri::command]
pub fn system_set_autostart(
    core: State<'_, OfficeCore>,
    enabled: bool,
    minimized: bool,
) -> AppResult<AutostartState> {
    core.system_set_autostart(enabled, minimized)
}

#[tauri::command]
pub fn system_list_fonts(core: State<'_, OfficeCore>) -> AppResult<Vec<SystemFontInfo>> {
    core.system_list_fonts()
}

#[tauri::command]
pub fn system_reset_window_state(
    app: tauri::AppHandle,
    tray: State<'_, TrayController>,
) -> AppResult<()> {
    crate::window_state::reset_window_state(&app, tray.default_data_dir())
        .map_err(AppError::Internal)
}

#[tauri::command]
pub fn system_toggle_maximize(app: tauri::AppHandle) -> AppResult<bool> {
    crate::window_state::toggle_maximize_window(&app).map_err(AppError::Internal)
}

#[tauri::command]
pub fn system_show_main_window(app: tauri::AppHandle) -> AppResult<()> {
    crate::window_state::reveal_main_window_if_allowed(&app);
    Ok(())
}

#[tauri::command]
pub fn system_focus_main_window(app: tauri::AppHandle) -> AppResult<()> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    crate::tray::show_and_focus_main_window(&app);
    #[cfg(any(target_os = "android", target_os = "ios"))]
    let _ = &app;
    Ok(())
}

#[tauri::command]
pub fn system_set_close_behavior(
    tray: State<'_, TrayController>,
    behavior: String,
) -> AppResult<()> {
    tray.set_close_behavior(&behavior)
}

#[tauri::command]
pub fn system_update_tray_labels(
    tray: State<'_, TrayController>,
    show_label: String,
    settings_label: String,
    quit_label: String,
) -> AppResult<()> {
    tray.update_labels(&show_label, &settings_label, &quit_label)
}

#[tauri::command]
pub fn system_collect_diagnostic_logs(
    core: State<'_, OfficeCore>,
    max_lines: Option<usize>,
) -> AppResult<DiagnosticLogsBundle> {
    Ok(core.collect_diagnostic_logs(max_lines.unwrap_or(200)))
}

#[tauri::command]
pub async fn system_submit_feedback(
    core: State<'_, OfficeCore>,
    request: SubmitFeedbackRequest,
) -> AppResult<SubmitFeedbackResult> {
    let core_owned = core.inner().clone();
    core_owned.submit_feedback(request).await
}

// -----------------------------------------------------------------------------
// Cloud Sync Commands
// -----------------------------------------------------------------------------

#[tauri::command]
pub fn sync_get_config(core: State<'_, OfficeCore>) -> AppResult<SyncConfigView> {
    core.sync_get_config()
}

#[tauri::command]
pub fn sync_save_config(
    core: State<'_, OfficeCore>,
    config: SyncConfigInput,
) -> AppResult<SyncConfigView> {
    core.sync_save_config(config)
}

#[tauri::command]
pub async fn sync_test_connection(
    core: State<'_, OfficeCore>,
    config: Option<SyncConfigInput>,
) -> AppResult<SyncTestResult> {
    let core_owned = core.inner().clone();
    core_owned.sync_test_connection(config).await
}

#[tauri::command]
pub async fn sync_run_now(core: State<'_, OfficeCore>) -> AppResult<SyncRunResult> {
    let core_owned = core.inner().clone();
    core_owned.sync_run_now().await
}

#[tauri::command]
pub fn sync_get_status(core: State<'_, OfficeCore>) -> AppResult<SyncStatusView> {
    core.sync_get_status()
}

#[tauri::command]
pub fn sync_list_plugin_storage_stats(
    core: State<'_, OfficeCore>,
) -> AppResult<Vec<SyncPluginStorageStat>> {
    core.sync_list_plugin_storage_stats()
}

#[tauri::command]
pub fn sync_get_reconcile_summary(
    core: State<'_, OfficeCore>,
) -> AppResult<SyncReconcileSummary> {
    core.sync_get_reconcile_summary()
}

#[tauri::command]
pub fn sync_dismiss_reconcile(core: State<'_, OfficeCore>) -> AppResult<()> {
    core.sync_dismiss_reconcile()
}

// -----------------------------------------------------------------------------
// AI Local Context Attachment Commands
// -----------------------------------------------------------------------------

#[tauri::command]
pub async fn ai_pick_context_files(
    core: State<'_, OfficeCore>,
    max_chars: Option<usize>,
) -> AppResult<Vec<LocalContextAttachment>> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let picked = rfd::AsyncFileDialog::new()
            .add_filter(
                "文档与代码文件",
                &[
                    "md", "markdown", "txt", "json", "csv", "ts", "tsx", "js", "jsx", "py", "rs",
                    "go", "java", "html", "css", "xml", "yaml", "yml", "toml", "sql", "log",
                    "docx",
                ],
            )
            .pick_files()
            .await;

        let Some(handles) = picked else {
            return Ok(vec![]);
        };
        if handles.is_empty() {
            return Ok(vec![]);
        }

        let paths: Vec<PathBuf> = handles
            .into_iter()
            .map(|handle| handle.path().to_path_buf())
            .collect();
        let core_owned = core.inner().clone();

        tokio::task::spawn_blocking(move || {
            let mut attachments = Vec::with_capacity(paths.len());
            let mut last_err: Option<AppError> = None;
            for path in paths {
                match core_owned.read_context_file(&path, max_chars) {
                    Ok(attachment) => attachments.push(attachment),
                    Err(err) => {
                        tracing::warn!(
                            "Failed to read picked context file '{}': {}",
                            path.display(),
                            err
                        );
                        last_err = Some(err);
                    }
                }
            }
            if attachments.is_empty() {
                if let Some(err) = last_err {
                    return Err(err);
                }
            }
            Ok(attachments)
        })
        .await
        .map_err(|e| AppError::Internal(format!("Context file read task failed: {e}")))?
    }

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (&core, max_chars);
        Ok(vec![])
    }
}

#[tauri::command]
pub async fn ai_pick_context_folder(
    core: State<'_, OfficeCore>,
    max_files: Option<usize>,
    max_chars: Option<usize>,
) -> AppResult<Option<LocalContextAttachment>> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let picked = rfd::AsyncFileDialog::new().pick_folder().await;
        let Some(handle) = picked else {
            return Ok(None);
        };

        let path = handle.path().to_path_buf();
        let core_owned = core.inner().clone();

        tokio::task::spawn_blocking(move || {
            core_owned
                .scan_context_folder(&path, max_files, max_chars)
                .map(Some)
        })
        .await
        .map_err(|e| AppError::Internal(format!("Context folder scan task failed: {e}")))?
    }

    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (&core, max_files, max_chars);
        Ok(None)
    }
}

// -----------------------------------------------------------------------------
// Desktop Transparent Always-on-Top Overlay Window Commands (V1)
// -----------------------------------------------------------------------------

fn authorize_overlay_caller(
    window: &tauri::WebviewWindow,
    registry: &OverlayRegistry,
    requested_plugin_id: &str,
) -> AppResult<()> {
    if window.label() == "main" {
        return Ok(());
    }
    let caller_label = window.label();
    let trimmed_requested = requested_plugin_id.trim();
    if let Some(meta) = registry.get_meta(caller_label) {
        if meta.plugin_id != trimmed_requested {
            return Err(AppError::PermissionDenied(format!(
                "浮窗 '{}' 无权操作插件 '{}' 的浮窗资源",
                caller_label, requested_plugin_id
            )));
        }
        return Ok(());
    }
    if let Some(plugin_win_registry) = window.app_handle().try_state::<PluginWindowRegistry>() {
        if let Some(meta) = plugin_win_registry.get_meta(caller_label) {
            if meta.plugin_id != trimmed_requested {
                return Err(AppError::PermissionDenied(format!(
                    "独立窗口 '{}' 无权操作插件 '{}' 的浮窗资源",
                    caller_label, requested_plugin_id
                )));
            }
            return Ok(());
        }
    }
    Err(AppError::PermissionDenied("未注册的浮窗调用方".into()))
}

// Windows WebView2 can deadlock if a window is created/mutated in a synchronous command.
#[tauri::command]
pub async fn overlay_open(
    app: AppHandle,
    window: tauri::WebviewWindow,
    core: State<'_, OfficeCore>,
    registry: State<'_, OverlayRegistry>,
    req: OverlayOpenRequest,
) -> AppResult<String> {
    authorize_overlay_caller(&window, &registry, &req.plugin_id)?;
    // Enforce plugin permission in Rust as defense-in-depth (dev mount takes strict precedence over DB).
    let dev_mount = core
        .plugin_dev_list_mounts()?
        .into_iter()
        .find(|m| m.plugin_id == req.plugin_id.trim());
    if let Some(m) = dev_mount {
        let granted = m
            .manifest
            .get("permissions")
            .and_then(|v| v.as_array())
            .map(|arr| {
                arr.iter()
                    .any(|p| p.as_str() == Some("ui:overlay-window") || p.as_str() == Some("ui:*"))
            })
            .unwrap_or(false);
        if !granted {
            return Err(AppError::PermissionDenied(format!(
                "本地调试插件 '{}' 未声明 'ui:overlay-window' 权限，已拦截创建桌面浮窗",
                req.plugin_id
            )));
        }
    } else {
        let plugins = core.plugin_list()?;
        let rec = plugins
            .into_iter()
            .find(|p| p.plugin_id == req.plugin_id.trim())
            .ok_or_else(|| AppError::NotFound(format!("Plugin not found: {}", req.plugin_id)))?;
        if !rec.enabled {
            return Err(AppError::PermissionDenied(format!(
                "插件 '{}' 当前已停用，无法打开桌面浮窗",
                req.plugin_id
            )));
        }
        let granted = rec
            .granted_permissions
            .iter()
            .any(|p| p == "ui:overlay-window" || p == "ui:*");
        if !granted {
            return Err(AppError::PermissionDenied(format!(
                "插件 '{}' 未获授权 'ui:overlay-window' 权限，已拦截创建桌面浮窗",
                req.plugin_id
            )));
        }
    }
    crate::overlay::open_overlay(&app, &registry, req)
}

#[tauri::command]
pub fn overlay_get_meta(
    window: tauri::WebviewWindow,
    registry: State<'_, OverlayRegistry>,
    label: String,
) -> AppResult<Option<OverlayWindowMeta>> {
    if window.label() != "main" && window.label() != label {
        return Err(AppError::PermissionDenied("浮窗无权读取其他浮窗元数据".into()));
    }
    Ok(registry.get_meta(&label))
}

#[tauri::command]
pub async fn overlay_close(
    app: AppHandle,
    window: tauri::WebviewWindow,
    registry: State<'_, OverlayRegistry>,
    plugin_id: String,
    overlay_id: String,
) -> AppResult<()> {
    authorize_overlay_caller(&window, &registry, &plugin_id)?;
    crate::overlay::close_overlay(&app, &registry, &plugin_id, &overlay_id)
}

#[tauri::command]
pub async fn overlay_close_all_for_plugin(
    app: AppHandle,
    window: tauri::WebviewWindow,
    registry: State<'_, OverlayRegistry>,
    plugin_id: String,
) -> AppResult<()> {
    authorize_overlay_caller(&window, &registry, &plugin_id)?;
    crate::overlay::close_plugin_overlays(&app, &plugin_id);
    Ok(())
}

#[tauri::command]
pub async fn overlay_close_all(
    app: AppHandle,
    window: tauri::WebviewWindow,
) -> AppResult<()> {
    if window.label() != "main" {
        return Err(AppError::PermissionDenied("仅主窗口可执行全局关闭浮窗".into()));
    }
    crate::overlay::close_all_overlays(&app);
    Ok(())
}

#[tauri::command]
pub fn overlay_list_for_plugin(
    window: tauri::WebviewWindow,
    registry: State<'_, OverlayRegistry>,
    plugin_id: String,
) -> AppResult<Vec<String>> {
    authorize_overlay_caller(&window, &registry, &plugin_id)?;
    Ok(registry.list_for_plugin(&plugin_id))
}

#[tauri::command]
pub async fn overlay_set_click_through(
    app: AppHandle,
    window: tauri::WebviewWindow,
    registry: State<'_, OverlayRegistry>,
    plugin_id: String,
    overlay_id: String,
    enabled: bool,
) -> AppResult<()> {
    authorize_overlay_caller(&window, &registry, &plugin_id)?;
    crate::overlay::set_click_through(&app, &registry, &plugin_id, &overlay_id, enabled)
}

#[tauri::command]
pub async fn overlay_set_hit_regions(
    app: AppHandle,
    window: tauri::WebviewWindow,
    registry: State<'_, OverlayRegistry>,
    plugin_id: String,
    overlay_id: String,
    regions: Option<Vec<OverlayHitRegion>>,
) -> AppResult<()> {
    authorize_overlay_caller(&window, &registry, &plugin_id)?;
    crate::overlay::set_hit_regions(&app, &registry, &plugin_id, &overlay_id, regions)
}

#[tauri::command]
pub async fn overlay_set_always_on_top(
    app: AppHandle,
    window: tauri::WebviewWindow,
    registry: State<'_, OverlayRegistry>,
    plugin_id: String,
    overlay_id: String,
    enabled: bool,
) -> AppResult<()> {
    authorize_overlay_caller(&window, &registry, &plugin_id)?;
    crate::overlay::set_always_on_top(&app, &registry, &plugin_id, &overlay_id, enabled)
}

#[tauri::command]
pub async fn overlay_set_bounds(
    app: AppHandle,
    window: tauri::WebviewWindow,
    registry: State<'_, OverlayRegistry>,
    plugin_id: String,
    overlay_id: String,
    bounds: OverlayBoundsInput,
) -> AppResult<()> {
    authorize_overlay_caller(&window, &registry, &plugin_id)?;
    crate::overlay::set_bounds(&app, &registry, &plugin_id, &overlay_id, bounds)
}

#[tauri::command]
pub async fn overlay_start_dragging(
    app: AppHandle,
    window: tauri::WebviewWindow,
    registry: State<'_, OverlayRegistry>,
    plugin_id: String,
    overlay_id: String,
) -> AppResult<()> {
    authorize_overlay_caller(&window, &registry, &plugin_id)?;
    crate::overlay::start_dragging(&app, &plugin_id, &overlay_id)
}

#[tauri::command]
pub async fn overlay_update_params(
    app: AppHandle,
    window: tauri::WebviewWindow,
    registry: State<'_, OverlayRegistry>,
    plugin_id: String,
    overlay_id: String,
    params: JsonValue,
) -> AppResult<()> {
    authorize_overlay_caller(&window, &registry, &plugin_id)?;
    crate::overlay::update_params(&app, &registry, &plugin_id, &overlay_id, params)
}

#[tauri::command]
pub fn overlay_broadcast_event(
    app: AppHandle,
    window: tauri::WebviewWindow,
    registry: State<'_, OverlayRegistry>,
    event: String,
    payload: JsonValue,
    _source_window: String,
) -> AppResult<()> {
    // Never trust client-supplied sourceWindow; derive identity strictly from caller WebviewWindow.
    let actual_source = window.label().to_string();
    let trimmed_event = event.trim();
    let caller_plugin_id = if actual_source == "main" {
        None
    } else {
        let resolved_plugin_id = registry
            .get_meta(&actual_source)
            .map(|meta| meta.plugin_id)
            .or_else(|| {
                window
                    .app_handle()
                    .try_state::<PluginWindowRegistry>()
                    .and_then(|reg| reg.get_meta(&actual_source).map(|meta| meta.plugin_id))
            });
        let Some(plugin_id) = resolved_plugin_id else {
            return Err(AppError::PermissionDenied("未注册的浮窗调用方".into()));
        };
        if trimmed_event.starts_with("uoffice:")
            || trimmed_event == "sync:completed"
            || (trimmed_event.starts_with("host:")
                && !matches!(
                    trimmed_event,
                    "host:overlay-toast" | "host:overlay-open-ai" | "host:overlay-open-view"
                ))
        {
            return Err(AppError::PermissionDenied(format!(
                "浮窗禁止广播受保护事件 '{trimmed_event}'"
            )));
        }
        Some(plugin_id)
    };
    crate::overlay::broadcast_event(&app, event, payload, actual_source, caller_plugin_id)
}

// -----------------------------------------------------------------------------
// Desktop Detached Extension App Window Commands (Scheme A: Exclusive Detach)
// -----------------------------------------------------------------------------

fn authorize_plugin_window_caller(
    window: &tauri::WebviewWindow,
    registry: &PluginWindowRegistry,
    requested_plugin_id: &str,
) -> AppResult<()> {
    if window.label() == "main" {
        return Ok(());
    }
    let Some(meta) = registry.get_meta(window.label()) else {
        return Err(AppError::PermissionDenied(
            "Unregistered plugin window caller".into(),
        ));
    };
    if meta.plugin_id != requested_plugin_id.trim() {
        return Err(AppError::PermissionDenied(format!(
            "Plugin window '{}' cannot control detached window for '{}'",
            window.label(),
            requested_plugin_id
        )));
    }
    Ok(())
}

fn authorize_plugin_window_label_caller(
    window: &tauri::WebviewWindow,
    label: &str,
) -> AppResult<()> {
    if window.label() == "main" || window.label() == label {
        return Ok(());
    }
    Err(AppError::PermissionDenied(format!(
        "Window '{}' cannot control plugin window '{}'",
        window.label(),
        label
    )))
}

// Windows WebView2 can deadlock if a window is created/mutated in a synchronous command.
#[tauri::command]
pub async fn plugin_window_open(
    app: AppHandle,
    window: tauri::WebviewWindow,
    registry: State<'_, PluginWindowRegistry>,
    request: PluginWindowOpenRequest,
) -> AppResult<PluginWindowMeta> {
    authorize_plugin_window_caller(&window, &registry, &request.plugin_id)?;
    crate::app_window::open_plugin_window(&app, &registry, request)
}

#[tauri::command]
pub fn plugin_window_get_meta(
    window: tauri::WebviewWindow,
    registry: State<'_, PluginWindowRegistry>,
    label: String,
) -> AppResult<Option<PluginWindowMeta>> {
    authorize_plugin_window_label_caller(&window, &label)?;
    Ok(registry.get_meta(&label))
}

#[tauri::command]
pub async fn plugin_window_show(
    app: AppHandle,
    window: tauri::WebviewWindow,
    registry: State<'_, PluginWindowRegistry>,
    label: String,
) -> AppResult<()> {
    authorize_plugin_window_label_caller(&window, &label)?;
    crate::app_window::show_plugin_window(&app, &registry, &label)
}

#[tauri::command]
pub async fn plugin_window_focus(
    app: AppHandle,
    window: tauri::WebviewWindow,
    registry: State<'_, PluginWindowRegistry>,
    plugin_id: String,
) -> AppResult<bool> {
    authorize_plugin_window_caller(&window, &registry, &plugin_id)?;
    crate::app_window::focus_plugin_window(&app, &registry, &plugin_id)
}

#[tauri::command]
pub async fn plugin_window_close(
    app: AppHandle,
    window: tauri::WebviewWindow,
    registry: State<'_, PluginWindowRegistry>,
    plugin_id: String,
    dock_back: Option<bool>,
) -> AppResult<bool> {
    let expected_label = crate::app_window::build_plugin_window_label(&plugin_id)?;
    let is_self_label = window.label() == expected_label;
    if !is_self_label {
        authorize_plugin_window_caller(&window, &registry, &plugin_id)?;
    }
    let closed = crate::app_window::close_plugin_window(
        &app,
        &registry,
        &plugin_id,
        dock_back.unwrap_or(false),
    )?;
    if !closed && is_self_label {
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        let _ = window.destroy();
        return Ok(true);
    }
    Ok(closed)
}

#[tauri::command]
pub fn plugin_window_list(
    window: tauri::WebviewWindow,
    registry: State<'_, PluginWindowRegistry>,
) -> AppResult<Vec<PluginWindowMeta>> {
    if window.label() != "main" {
        return Err(AppError::PermissionDenied(
            "Only main window can list detached plugin windows".into(),
        ));
    }
    Ok(registry.list())
}

#[tauri::command]
pub async fn plugin_window_set_always_on_top(
    app: AppHandle,
    window: tauri::WebviewWindow,
    registry: State<'_, PluginWindowRegistry>,
    label: String,
    always_on_top: bool,
) -> AppResult<bool> {
    authorize_plugin_window_label_caller(&window, &label)?;
    crate::app_window::set_plugin_window_always_on_top(&app, &registry, &label, always_on_top)
}

#[tauri::command]
pub async fn plugin_window_toggle_maximize(
    app: AppHandle,
    window: tauri::WebviewWindow,
    label: String,
) -> AppResult<bool> {
    authorize_plugin_window_label_caller(&window, &label)?;
    crate::app_window::toggle_maximize_plugin_window(&app, &label)
}

#[tauri::command]
pub fn plugin_window_broadcast_event(
    app: AppHandle,
    window: tauri::WebviewWindow,
    registry: State<'_, PluginWindowRegistry>,
    event: String,
    payload: JsonValue,
    source_window: Option<String>,
    plugin_id: Option<String>,
) -> AppResult<()> {
    // Derive caller identity strictly from WebviewWindow rather than trusting client-supplied sourceWindow.
    let _ = source_window;
    let actual_source = window.label().to_string();
    let trimmed_event = event.trim();
    let effective_plugin_id = if actual_source == "main" {
        plugin_id
    } else {
        let Some(meta) = registry.get_meta(&actual_source) else {
            return Err(AppError::PermissionDenied(
                "Unregistered plugin window caller".into(),
            ));
        };
        if trimmed_event.starts_with("uoffice:")
            || trimmed_event == "sync:completed"
            || (trimmed_event.starts_with("host:")
                && !matches!(
                    trimmed_event,
                    "host:plugin-window-open-ai"
                        | "host:plugin-window-open-view"
                        | "host:plugin-window-kv-mutated"
                ))
        {
            return Err(AppError::PermissionDenied(format!(
                "Plugin window cannot broadcast protected system event '{trimmed_event}'"
            )));
        }
        Some(meta.plugin_id)
    };
    crate::app_window::broadcast_event(&app, event, payload, actual_source, effective_plugin_id)
}

#[tauri::command]
pub async fn ai_read_context_path(
    core: State<'_, OfficeCore>,
    path: String,
    max_chars: Option<usize>,
) -> AppResult<LocalContextAttachment> {
    let core_owned = core.inner().clone();
    tokio::task::spawn_blocking(move || {
        core_owned.read_context_path(&PathBuf::from(path), max_chars)
    })
    .await
    .map_err(|e| AppError::Internal(format!("Context path read task failed: {e}")))?
}

// -----------------------------------------------------------------------------
// In-App Updater Commands
// -----------------------------------------------------------------------------

const EVENT_UPDATE_DOWNLOAD_PROGRESS: &str = "uoffice:update-download-progress";

#[tauri::command]
pub async fn updater_get_install_kind(core: State<'_, OfficeCore>) -> AppResult<InstallKind> {
    let core_owned = core.inner().clone();
    tokio::task::spawn_blocking(move || core_owned.updater_get_install_kind())
        .await
        .map_err(|e| AppError::Internal(format!("Detect install kind task failed: {e}")))
}

#[tauri::command]
pub async fn updater_check(
    core: State<'_, OfficeCore>,
    channel: Option<String>,
    custom_mirror_url: Option<String>,
) -> AppResult<UpdateCheckResult> {
    let core_owned = core.inner().clone();
    core_owned
        .updater_check(channel.as_deref(), custom_mirror_url.as_deref())
        .await
}

#[tauri::command]
pub async fn updater_download(
    app: AppHandle,
    core: State<'_, OfficeCore>,
    download_id: String,
    download_url: String,
    file_name: String,
    expected_sha256: Option<String>,
) -> AppResult<UpdateDownloadResult> {
    let core_owned = core.inner().clone();
    let app_for_emit = app.clone();
    core_owned
        .updater_download(
            download_id,
            download_url,
            file_name,
            expected_sha256,
            move |progress| {
                if let Err(err) = app_for_emit.emit(EVENT_UPDATE_DOWNLOAD_PROGRESS, progress) {
                    tracing::warn!("Failed to emit update download progress: {}", err);
                }
            },
        )
        .await
}

#[tauri::command]
pub async fn updater_cancel_download(
    core: State<'_, OfficeCore>,
    download_id: String,
) -> AppResult<bool> {
    Ok(core.updater_cancel_download(&download_id))
}

#[tauri::command]
pub async fn updater_apply_update(
    app: AppHandle,
    core: State<'_, OfficeCore>,
    file_path: String,
    install_kind: InstallKind,
) -> AppResult<UpdateApplyResult> {
    #[cfg(target_os = "android")]
    if install_kind == InstallKind::AndroidApk {
        use tauri::Manager;
        let core_owned = core.inner().clone();
        let verified_path = tokio::task::spawn_blocking(move || {
            core_owned.updater_prepare_android_apk(&file_path)
        })
        .await
        .map_err(|e| AppError::Internal(format!("Prepare Android APK task failed: {e}")))??;

        let bridge = app.state::<crate::android_bridge::AndroidSystemBridge>();
        return bridge.install_apk(&verified_path).await;
    }

    let core_owned = core.inner().clone();
    let result = tokio::task::spawn_blocking(move || {
        core_owned.updater_apply_update(&file_path, install_kind)
    })
    .await
    .map_err(|e| AppError::Internal(format!("Apply update task failed: {e}")))??;

    if result.should_exit {
        let delay_ms = if result.mode == "portable_replace" {
            350
        } else {
            450
        };
        let app_for_exit = app.clone();
        tokio::spawn(async move {
            tokio::time::sleep(std::time::Duration::from_millis(delay_ms)).await;
            app_for_exit.exit(0);
        });
    }

    Ok(result)
}

// -----------------------------------------------------------------------------
// Local Scheduled Notifications Commands (Android Native AlarmManager Bridge)
// -----------------------------------------------------------------------------

async fn cancel_plugin_reminders_best_effort(app: &AppHandle, plugin_id: &str) {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        if let Ok(clean_id) = crate::android_bridge::validate_notification_plugin_id(plugin_id) {
            if let Some(bridge) = app.try_state::<crate::android_bridge::AndroidSystemBridge>() {
                if let Err(err) = bridge.cancel_plugin_reminders(&clean_id).await {
                    tracing::warn!(
                        "Failed to cancel Android reminders for plugin '{}': {}",
                        clean_id,
                        err
                    );
                }
            }
        }
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, plugin_id);
    }
}

#[tauri::command]
pub async fn notification_get_permission_status(
    app: AppHandle,
) -> AppResult<NotificationPermissionStatus> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let bridge = app
            .try_state::<crate::android_bridge::AndroidSystemBridge>()
            .ok_or_else(|| AppError::Internal("Android 通知桥接未就绪".into()))?;
        bridge.get_notification_permission_status().await
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(NotificationPermissionStatus::default())
    }
}

#[tauri::command]
pub async fn notification_request_permission(
    app: AppHandle,
) -> AppResult<NotificationPermissionStatus> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let bridge = app
            .try_state::<crate::android_bridge::AndroidSystemBridge>()
            .ok_or_else(|| AppError::Internal("Android 通知桥接未就绪".into()))?;
        bridge.request_notification_permission().await
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(NotificationPermissionStatus::default())
    }
}

#[tauri::command]
pub async fn notification_open_exact_alarm_settings(app: AppHandle) -> AppResult<()> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let bridge = app
            .try_state::<crate::android_bridge::AndroidSystemBridge>()
            .ok_or_else(|| AppError::Internal("Android 通知桥接未就绪".into()))?;
        bridge.open_exact_alarm_settings().await
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(())
    }
}

#[tauri::command]
pub async fn notification_sync_batch(
    app: AppHandle,
    core: State<'_, OfficeCore>,
    plugin_id: String,
    reminders: Vec<LocalReminderInput>,
) -> AppResult<NotificationSyncResult> {
    let clean_plugin_id = crate::android_bridge::validate_notification_plugin_id(&plugin_id)?;
    if !core.plugin_has_permission(&clean_plugin_id, "notifications:schedule")? {
        return Err(AppError::Validation(format!(
            "插件 '{clean_plugin_id}' 未获授权 'notifications:schedule' 权限"
        )));
    }
    let clean_reminders = crate::android_bridge::normalize_reminders(reminders);

    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let bridge = app
            .try_state::<crate::android_bridge::AndroidSystemBridge>()
            .ok_or_else(|| AppError::Internal("Android 通知桥接未就绪".into()))?;
        bridge.sync_reminders(&clean_plugin_id, &clean_reminders).await
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, clean_plugin_id, clean_reminders);
        Ok(NotificationSyncResult::default())
    }
}

#[tauri::command]
pub async fn notification_cancel_plugin(
    app: AppHandle,
    core: State<'_, OfficeCore>,
    plugin_id: String,
) -> AppResult<()> {
    let clean_plugin_id = crate::android_bridge::validate_notification_plugin_id(&plugin_id)?;
    if !core.plugin_exists(&clean_plugin_id)? {
        return Err(AppError::Validation(format!(
            "未找到插件 '{clean_plugin_id}'"
        )));
    }

    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let bridge = app
            .try_state::<crate::android_bridge::AndroidSystemBridge>()
            .ok_or_else(|| AppError::Internal("Android 通知桥接未就绪".into()))?;
        bridge.cancel_plugin_reminders(&clean_plugin_id).await
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = (app, clean_plugin_id);
        Ok(())
    }
}

#[tauri::command]
pub async fn notification_consume_launch_target(
    app: AppHandle,
) -> AppResult<Option<NotificationLaunchTarget>> {
    #[cfg(target_os = "android")]
    {
        use tauri::Manager;
        let bridge = app
            .try_state::<crate::android_bridge::AndroidSystemBridge>()
            .ok_or_else(|| AppError::Internal("Android 通知桥接未就绪".into()))?;
        bridge.consume_notification_launch_target().await
    }

    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(None)
    }
}

#[cfg(test)]
mod tests {
    use super::sanitize_save_dialog_filename;

    #[test]
    fn sanitizes_multiline_and_control_chars() {
        assert_eq!(
            sanitize_save_dialog_filename("关于加强\r\n防汛\t工作的通知\u{200B}.docx"),
            "关于加强 防汛 工作的通知.docx"
        );
        assert_eq!(
            sanitize_save_dialog_filename("a\x00\x1f   b\x7fc.txt"),
            "a b c.txt"
        );
    }

    #[test]
    fn sanitizes_illegal_chars_and_trailing_dots() {
        assert_eq!(
            sanitize_save_dialog_filename("a\\b/c:d*e?f\"g<h>i|j.docx"),
            "a_b_c_d_e_f_g_h_i_j.docx"
        );
        assert_eq!(
            sanitize_save_dialog_filename("report... .docx"),
            "report.docx"
        );
        assert_eq!(sanitize_save_dialog_filename("report..."), "report");
    }

    #[test]
    fn guards_windows_reserved_device_names_and_fallbacks() {
        assert_eq!(sanitize_save_dialog_filename("CON.docx"), "_CON.docx");
        assert_eq!(sanitize_save_dialog_filename("lpt1.txt"), "_lpt1.txt");
        assert_eq!(sanitize_save_dialog_filename("aux"), "_aux");
        assert_eq!(sanitize_save_dialog_filename("   \u{FEFF}\n "), "untitled.txt");
        assert_eq!(sanitize_save_dialog_filename(".docx"), "untitled.docx");
    }

    #[test]
    fn truncates_long_utf8_stem_safely() {
        let long_title = format!("{}.docx", "公".repeat(150));
        let out = sanitize_save_dialog_filename(&long_title);
        assert!(out.ends_with(".docx"));
        let stem = out.strip_suffix(".docx").unwrap();
        assert_eq!(stem.chars().count(), 120);
    }
}
