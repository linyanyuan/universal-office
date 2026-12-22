use std::collections::HashMap;
use std::path::PathBuf;

use office_core::{
    AdminModerateResult, AdminModerationQueue, AdminTokenStatus, AiMessageRecord, AiProviderConfig,
    AiProviderView, AiSessionRecord, AppError, AppResult, AutostartState, DataDirChangeResult,
    DevMountInfo, ExternalNoteCheckResult, ExternalNoteFileInfo, FetchModelsRequest,
    FetchModelsResult, GithubTokenStatus, HttpProxyResponse, LocalContextAttachment,
    LocalImageFile, LocalTextFile, ManagedPublishedPlugin, OfficeCore, OpenedFileHandle,
    PluginInstallPreview, PluginRecord, PreparedPublishPackage, PublishMetadataInput,
    PublishSubmitResult, RegistryFetchResult, SearchDocInput, SearchHit, SkillDraftInput,
    SkillIndexItem, SqlExecuteResult, StreamEvent, SubmissionStatusItem, SyncConfigInput,
    SyncConfigView, SyncRunResult, SyncStatusView, SyncTestResult, SystemFontInfo, SystemInfo,
    TestConnectionRequest, TestConnectionResult, UnpublishResult, WithdrawSubmissionResult,
};
use serde_json::{Map as JsonMap, Value as JsonValue};
use tauri::ipc::Channel;
use tauri::State;

use crate::dev_watcher::DevWatcher;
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
pub fn plugin_confirm_install(
    core: State<'_, OfficeCore>,
    staging_id: String,
    granted_permissions: Vec<String>,
) -> AppResult<PluginRecord> {
    core.plugin_confirm_install(&staging_id, granted_permissions)
}

#[tauri::command]
pub fn plugin_set_enabled(
    core: State<'_, OfficeCore>,
    plugin_id: String,
    enabled: bool,
) -> AppResult<()> {
    core.plugin_set_enabled(&plugin_id, enabled)
}

#[tauri::command]
pub fn plugin_uninstall(
    core: State<'_, OfficeCore>,
    plugin_id: String,
    purge_data: bool,
) -> AppResult<()> {
    core.plugin_uninstall(&plugin_id, purge_data)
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
pub fn plugin_dev_unmount_dir(
    core: State<'_, OfficeCore>,
    watcher: State<'_, DevWatcher>,
    plugin_id: String,
) -> AppResult<bool> {
    let removed = core.plugin_dev_unmount_dir(&plugin_id)?;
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

#[tauri::command]
pub async fn file_save_as(
    core: State<'_, OfficeCore>,
    plugin_id: String,
    default_name: String,
    data: Vec<u8>,
) -> AppResult<Option<OpenedFileHandle>> {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let clean_name = default_name.trim();
        let effective_name = if clean_name.is_empty() {
            "untitled.txt"
        } else {
            clean_name
        };

        let mut dialog = rfd::AsyncFileDialog::new().set_file_name(effective_name);
        if let Some(ext) = std::path::Path::new(effective_name)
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
pub async fn net_proxy_fetch(
    core: State<'_, OfficeCore>,
    plugin_id: String,
    url: String,
    method: Option<String>,
    headers: Option<HashMap<String, String>>,
    body: Option<String>,
) -> AppResult<HttpProxyResponse> {
    let core_owned = core.inner().clone();
    core_owned
        .net_proxy_fetch(
            &plugin_id,
            &url,
            method.as_deref().unwrap_or("GET"),
            headers,
            body,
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
