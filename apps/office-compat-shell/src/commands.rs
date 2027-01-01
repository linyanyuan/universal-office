use std::collections::HashMap;
use std::path::PathBuf;

use office_core::{
    AiMessageRecord, AiProviderConfig, AiSessionRecord, AppError, AppResult, FetchModelsRequest,
    HttpProxyOptions, InstallKind, PublishMetadataInput, SearchDocInput, SkillDraftInput,
    SubmitFeedbackRequest, SyncConfigInput, TestConnectionRequest, ThemeDraftInput,
};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as JsonValue};

use crate::server::AppState;

pub const EVENT_UPDATE_DOWNLOAD_PROGRESS: &str = "uoffice:update-download-progress";
pub const EVENT_COMPAT_FOCUS: &str = "uoffice:compat-focus";

/// Commands with full implementation (OfficeCore, native rfd dialogs, SSE/lifecycle) in compat shell.
pub const CORE_COMMANDS: &[&str] = &[
    "plugin_list",
    "plugin_pick_uop_file",
    "plugin_install_local",
    "plugin_install_local_bytes",
    "plugin_install_dir_preview",
    "plugin_pick_skill_md_file",
    "plugin_install_skill_md",
    "plugin_install_skill_md_bytes",
    "plugin_fetch_registry",
    "plugin_download_and_preview",
    "plugin_cancel_staging",
    "plugin_confirm_install",
    "plugin_set_enabled",
    "plugin_uninstall",
    "plugin_reorder",
    "plugin_list_skills",
    "plugin_read_skill",
    "plugin_read_theme_palette",
    "plugin_pick_dir",
    "plugin_dev_mount_dir",
    "plugin_dev_unmount_dir",
    "plugin_dev_list_mounts",
    "plugin_dev_refresh_manifest",
    "plugin_dev_set_auto_reload",
    "plugin_publish_prepare",
    "plugin_publish_export_uop",
    "plugin_publish_github_token_status",
    "plugin_publish_set_github_token",
    "plugin_publish_via_gateway",
    "plugin_publish_via_github",
    "plugin_publish_prepare_skill",
    "plugin_publish_prepare_theme",
    "plugin_publish_list_managed",
    "plugin_publish_unpublish",
    "plugin_publish_fetch_statuses",
    "plugin_publish_withdraw",
    "plugin_admin_status",
    "plugin_admin_set_token",
    "plugin_admin_clear_token",
    "plugin_admin_list_queue",
    "plugin_admin_moderate",
    "plugin_market_api",
    "storage_kv_get",
    "storage_kv_set",
    "storage_kv_del",
    "storage_sql_migrate",
    "storage_sql_query",
    "storage_sql_execute",
    "search_upsert_doc",
    "search_remove_doc",
    "search_query",
    "ai_provider_save",
    "ai_provider_list",
    "ai_provider_delete",
    "ai_provider_fetch_models",
    "ai_provider_test_connection",
    "ai_discover_local_providers",
    "ai_detect_cli_providers",
    "ai_cli_launch_login",
    "ai_session_list",
    "ai_session_save",
    "ai_session_delete",
    "ai_message_list",
    "ai_message_save",
    "ai_stream_request",
    "ai_abort_request",
    "file_pick_and_register",
    "file_read_binary",
    "file_write_binary",
    "file_save_as",
    "file_read_image_data_url",
    "file_read_dropped_text",
    "notes_prepare_external_file",
    "notes_check_external_file",
    "file_reveal_in_explorer",
    "file_open_default",
    "system_open_external_url",
    "net_proxy_fetch",
    "system_get_info",
    "system_open_data_dir",
    "system_pick_directory",
    "system_set_data_dir",
    "system_reset_data_dir",
    "system_restart_app",
    "system_get_autostart",
    "system_set_autostart",
    "system_list_fonts",
    "system_collect_diagnostic_logs",
    "system_submit_feedback",
    "sync_get_config",
    "sync_save_config",
    "sync_test_connection",
    "sync_run_now",
    "sync_get_status",
    "sync_list_plugin_storage_stats",
    "sync_get_reconcile_summary",
    "sync_dismiss_reconcile",
    "ai_pick_context_files",
    "ai_pick_context_folder",
    "ai_read_context_path",
    "updater_get_install_kind",
    "updater_check",
    "updater_download",
    "updater_cancel_download",
    "updater_apply_update",
];

/// Desktop-Tauri-exclusive / overlay / Android commands explicitly shimmed in compat shell.
pub const COMPAT_SHIM_COMMANDS: &[&str] = &[
    "system_set_android_bars",
    "system_reset_window_state",
    "system_toggle_maximize",
    "system_show_main_window",
    "system_focus_main_window",
    "system_set_close_behavior",
    "system_update_tray_labels",
    "overlay_open",
    "overlay_get_meta",
    "overlay_close",
    "overlay_close_all_for_plugin",
    "overlay_close_all",
    "overlay_list_for_plugin",
    "overlay_set_click_through",
    "overlay_set_hit_regions",
    "overlay_set_always_on_top",
    "overlay_set_bounds",
    "overlay_start_dragging",
    "overlay_update_params",
    "overlay_broadcast_event",
    "plugin_window_open",
    "plugin_window_get_meta",
    "plugin_window_show",
    "plugin_window_focus",
    "plugin_window_close",
    "plugin_window_list",
    "plugin_window_set_always_on_top",
    "plugin_window_toggle_maximize",
    "plugin_window_broadcast_event",
    "notification_get_permission_status",
    "notification_request_permission",
    "notification_open_exact_alarm_settings",
    "notification_sync_batch",
    "notification_cancel_plugin",
    "notification_consume_launch_target",
];

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct NotificationPermissionStatus {
    supported: bool,
    notification_granted: bool,
    exact_alarm_granted: bool,
    background_supported: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct NotificationSyncResult {
    scheduled: usize,
    cancelled: usize,
    exact_alarm_granted: bool,
}

fn parse_args<T: for<'de> Deserialize<'de>>(payload: JsonValue) -> AppResult<T> {
    let normalized = if payload.is_null() {
        json!({})
    } else {
        payload
    };
    serde_json::from_value(normalized)
        .map_err(|e| AppError::Validation(format!("Invalid command arguments: {e}")))
}

fn to_json<T: Serialize>(value: T) -> AppResult<JsonValue> {
    serde_json::to_value(value).map_err(|e| AppError::Internal(format!("Serialize failed: {e}")))
}

pub async fn dispatch_command(
    state: &AppState,
    cmd: &str,
    payload: JsonValue,
) -> AppResult<JsonValue> {
    let core = &state.core;

    match cmd {
        // ---------------------------------------------------------------------
        // Plugin Management Commands
        // ---------------------------------------------------------------------
        "plugin_list" => to_json(core.plugin_list()?),
        "plugin_pick_uop_file" => {
            let picked = rfd::AsyncFileDialog::new()
                .add_filter("Universal Office Plugin (.uop)", &["uop"])
                .pick_file()
                .await;
            to_json(picked.map(|h| h.path().to_string_lossy().into_owned()))
        }
        "plugin_install_local" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                file_path: String,
            }
            let args: Args = parse_args(payload)?;
            to_json(core.plugin_install_local(&PathBuf::from(args.file_path))?)
        }
        "plugin_install_local_bytes" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                file_name: String,
                base64_data: String,
            }
            let args: Args = parse_args(payload)?;
            to_json(core.plugin_install_local_base64(&args.file_name, &args.base64_data)?)
        }
        "plugin_install_dir_preview" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                dir_path: String,
            }
            let args: Args = parse_args(payload)?;
            to_json(core.plugin_install_dir_preview(&PathBuf::from(args.dir_path))?)
        }
        "plugin_pick_skill_md_file" => {
            let picked = rfd::AsyncFileDialog::new()
                .add_filter("Skill Markdown (.md)", &["md", "markdown"])
                .pick_file()
                .await;
            to_json(picked.map(|h| h.path().to_string_lossy().into_owned()))
        }
        "plugin_install_skill_md" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                file_path: String,
            }
            let args: Args = parse_args(payload)?;
            to_json(core.plugin_install_skill_md(&PathBuf::from(args.file_path))?)
        }
        "plugin_install_skill_md_bytes" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                file_name: String,
                base64_data: String,
            }
            let args: Args = parse_args(payload)?;
            to_json(core.plugin_install_skill_md_base64(&args.file_name, &args.base64_data)?)
        }
        "plugin_fetch_registry" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                url: String,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            to_json(core_owned.plugin_fetch_registry(&args.url).await?)
        }
        "plugin_download_and_preview" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                url: String,
                #[serde(default)]
                expected_sha256: Option<String>,
                #[serde(default)]
                source_label: Option<String>,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            to_json(
                core_owned
                    .plugin_download_and_preview(
                        &args.url,
                        args.expected_sha256.as_deref(),
                        args.source_label.as_deref(),
                    )
                    .await?,
            )
        }
        "plugin_cancel_staging" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                staging_id: String,
            }
            let args: Args = parse_args(payload)?;
            core.plugin_cancel_staging(&args.staging_id)?;
            Ok(JsonValue::Null)
        }
        "plugin_confirm_install" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                staging_id: String,
                #[serde(default)]
                granted_permissions: Vec<String>,
            }
            let args: Args = parse_args(payload)?;
            to_json(core.plugin_confirm_install(&args.staging_id, args.granted_permissions)?)
        }
        "plugin_set_enabled" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                plugin_id: String,
                enabled: bool,
            }
            let args: Args = parse_args(payload)?;
            core.plugin_set_enabled(&args.plugin_id, args.enabled)?;
            Ok(JsonValue::Null)
        }
        "plugin_uninstall" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                plugin_id: String,
                #[serde(default)]
                purge_data: bool,
            }
            let args: Args = parse_args(payload)?;
            core.plugin_uninstall(&args.plugin_id, args.purge_data)?;
            Ok(JsonValue::Null)
        }
        "plugin_reorder" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                ordered_ids: Vec<String>,
            }
            let args: Args = parse_args(payload)?;
            core.plugin_reorder(&args.ordered_ids)?;
            Ok(JsonValue::Null)
        }
        "plugin_list_skills" => to_json(core.plugin_list_skills()?),
        "plugin_read_skill" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                plugin_id: String,
                skill_path: String,
            }
            let args: Args = parse_args(payload)?;
            to_json(core.plugin_read_skill(&args.plugin_id, &args.skill_path)?)
        }
        "plugin_read_theme_palette" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                plugin_id: String,
                palette_path: String,
            }
            let args: Args = parse_args(payload)?;
            to_json(core.plugin_read_theme_palette(&args.plugin_id, &args.palette_path)?)
        }
        "plugin_pick_dir" => {
            let picked = rfd::AsyncFileDialog::new().pick_folder().await;
            to_json(picked.map(|h| h.path().to_string_lossy().into_owned()))
        }
        "plugin_dev_mount_dir" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                dir_path: String,
            }
            let args: Args = parse_args(payload)?;
            let info = core.plugin_dev_mount_dir(&PathBuf::from(args.dir_path))?;
            state.dev_watcher.notify();
            to_json(info)
        }
        "plugin_dev_unmount_dir" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                plugin_id: String,
            }
            let args: Args = parse_args(payload)?;
            let removed = core.plugin_dev_unmount_dir(&args.plugin_id)?;
            state.dev_watcher.notify();
            to_json(removed)
        }
        "plugin_dev_list_mounts" => to_json(core.plugin_dev_list_mounts()?),
        "plugin_dev_refresh_manifest" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                plugin_id: String,
            }
            let args: Args = parse_args(payload)?;
            to_json(core.plugin_dev_refresh_manifest(&args.plugin_id)?)
        }
        "plugin_dev_set_auto_reload" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                plugin_id: String,
                auto_reload: bool,
            }
            let args: Args = parse_args(payload)?;
            let info = core.plugin_dev_set_auto_reload(&args.plugin_id, args.auto_reload)?;
            state.dev_watcher.notify();
            to_json(info)
        }
        "plugin_publish_prepare" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                source_path: String,
                is_dir: bool,
            }
            let args: Args = parse_args(payload)?;
            to_json(core.plugin_publish_prepare(&PathBuf::from(args.source_path), args.is_dir)?)
        }
        "plugin_publish_export_uop" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                staging_id: String,
            }
            let args: Args = parse_args(payload)?;
            let default_name = core.plugin_publish_staged_file_name(&args.staging_id)?;
            let picked = rfd::AsyncFileDialog::new()
                .set_file_name(&default_name)
                .add_filter("Universal Office Plugin (.uop)", &["uop"])
                .save_file()
                .await;
            let Some(handle) = picked else {
                return Ok(JsonValue::Null);
            };
            let saved = core.plugin_publish_export_uop(&args.staging_id, handle.path())?;
            to_json(Some(saved))
        }
        "plugin_publish_github_token_status" => {
            #[derive(Deserialize, Default)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                #[serde(default)]
                verify: Option<bool>,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            to_json(
                core_owned
                    .plugin_publish_github_token_status(args.verify.unwrap_or(false))
                    .await?,
            )
        }
        "plugin_publish_set_github_token" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                token: String,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            to_json(
                core_owned
                    .plugin_publish_set_github_token(&args.token)
                    .await?,
            )
        }
        "plugin_publish_via_gateway" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                gateway_url: String,
                meta: PublishMetadataInput,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            to_json(
                core_owned
                    .plugin_publish_via_gateway(&args.gateway_url, &args.meta)
                    .await?,
            )
        }
        "plugin_publish_via_github" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                meta: PublishMetadataInput,
                #[serde(default)]
                target_repo: Option<String>,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            to_json(
                core_owned
                    .plugin_publish_via_github(&args.meta, args.target_repo.as_deref())
                    .await?,
            )
        }
        "plugin_publish_prepare_skill" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                draft: SkillDraftInput,
            }
            let args: Args = parse_args(payload)?;
            to_json(core.plugin_publish_prepare_skill(&args.draft)?)
        }
        "plugin_publish_prepare_theme" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                draft: ThemeDraftInput,
            }
            let args: Args = parse_args(payload)?;
            to_json(core.plugin_publish_prepare_theme(&args.draft)?)
        }
        "plugin_publish_list_managed" => to_json(core.plugin_publish_list_managed()?),
        "plugin_publish_unpublish" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                gateway_url: String,
                plugin_id: String,
                reason: String,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            to_json(
                core_owned
                    .plugin_publish_unpublish(&args.gateway_url, &args.plugin_id, &args.reason)
                    .await?,
            )
        }
        "plugin_publish_fetch_statuses" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                gateway_url: String,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            to_json(
                core_owned
                    .plugin_publish_fetch_statuses(&args.gateway_url)
                    .await?,
            )
        }
        "plugin_publish_withdraw" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                gateway_url: String,
                plugin_id: String,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            to_json(
                core_owned
                    .plugin_publish_withdraw(&args.gateway_url, &args.plugin_id)
                    .await?,
            )
        }
        "plugin_admin_status" => to_json(core.plugin_admin_status()?),
        "plugin_admin_set_token" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                gateway_url: String,
                token: String,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            to_json(
                core_owned
                    .plugin_admin_set_token(&args.gateway_url, &args.token)
                    .await?,
            )
        }
        "plugin_admin_clear_token" => to_json(core.plugin_admin_clear_token()?),
        "plugin_admin_list_queue" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                gateway_url: String,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            to_json(core_owned.plugin_admin_list_queue(&args.gateway_url).await?)
        }
        "plugin_admin_moderate" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                gateway_url: String,
                plugin_id: String,
                action: String,
                #[serde(default)]
                reason: Option<String>,
                #[serde(default)]
                pr_number: Option<u64>,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            to_json(
                core_owned
                    .plugin_admin_moderate(
                        &args.gateway_url,
                        &args.plugin_id,
                        &args.action,
                        args.reason.as_deref(),
                        args.pr_number,
                    )
                    .await?,
            )
        }
        "plugin_market_api" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                gateway_base_url: String,
                path: String,
                method: String,
                #[serde(default)]
                payload: Option<JsonValue>,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            core_owned
                .plugin_market_api(&args.gateway_base_url, &args.path, &args.method, args.payload)
                .await
        }

        // ---------------------------------------------------------------------
        // Storage & Global Search Commands
        // ---------------------------------------------------------------------
        "storage_kv_get" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                plugin_id: String,
                key: String,
            }
            let args: Args = parse_args(payload)?;
            to_json(core.storage_kv_get(&args.plugin_id, &args.key)?)
        }
        "storage_kv_set" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                plugin_id: String,
                key: String,
                value: JsonValue,
            }
            let args: Args = parse_args(payload)?;
            core.storage_kv_set(&args.plugin_id, &args.key, &args.value)?;
            Ok(JsonValue::Null)
        }
        "storage_kv_del" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                plugin_id: String,
                key: String,
            }
            let args: Args = parse_args(payload)?;
            core.storage_kv_del(&args.plugin_id, &args.key)?;
            Ok(JsonValue::Null)
        }
        "storage_sql_migrate" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                plugin_id: String,
                version: i64,
                statements: Vec<String>,
            }
            let args: Args = parse_args(payload)?;
            core.storage_sql_migrate(&args.plugin_id, args.version, &args.statements)?;
            Ok(JsonValue::Null)
        }
        "storage_sql_query" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                plugin_id: String,
                sql: String,
                #[serde(default)]
                params: Option<Vec<JsonValue>>,
            }
            let args: Args = parse_args(payload)?;
            let bound = args.params.unwrap_or_default();
            to_json(core.storage_sql_query(&args.plugin_id, &args.sql, &bound)?)
        }
        "storage_sql_execute" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                plugin_id: String,
                sql: String,
                #[serde(default)]
                params: Option<Vec<JsonValue>>,
            }
            let args: Args = parse_args(payload)?;
            let bound = args.params.unwrap_or_default();
            to_json(core.storage_sql_execute(&args.plugin_id, &args.sql, &bound)?)
        }
        "search_upsert_doc" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                plugin_id: String,
                doc_id: String,
                title: String,
                content: String,
                #[serde(default)]
                tags: Option<Vec<String>>,
                #[serde(default)]
                updated_at: Option<i64>,
            }
            let args: Args = parse_args(payload)?;
            let doc = SearchDocInput {
                plugin_id: args.plugin_id,
                doc_id: args.doc_id,
                title: args.title,
                content: args.content,
                tags: args.tags.unwrap_or_default(),
                updated_at: args.updated_at,
            };
            core.search_upsert_doc(&doc)?;
            Ok(JsonValue::Null)
        }
        "search_remove_doc" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                plugin_id: String,
                doc_id: String,
            }
            let args: Args = parse_args(payload)?;
            core.search_remove_doc(&args.plugin_id, &args.doc_id)?;
            Ok(JsonValue::Null)
        }
        "search_query" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                query: String,
                #[serde(default)]
                plugin_ids: Option<Vec<String>>,
                #[serde(default)]
                limit: Option<usize>,
            }
            let args: Args = parse_args(payload)?;
            to_json(core.search_query(
                &args.query,
                args.plugin_ids.as_deref(),
                args.limit.unwrap_or(20),
            )?)
        }

        // ---------------------------------------------------------------------
        // AI Provider, Sessions & Proxy Commands
        // ---------------------------------------------------------------------
        "ai_provider_save" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                provider: AiProviderConfig,
                #[serde(default)]
                api_key: Option<String>,
                #[serde(default)]
                clear_api_key: Option<bool>,
            }
            let args: Args = parse_args(payload)?;
            core.ai_provider_save(
                &args.provider,
                args.api_key.as_deref(),
                args.clear_api_key.unwrap_or(false),
            )?;
            Ok(JsonValue::Null)
        }
        "ai_provider_list" => to_json(core.ai_provider_list()?),
        "ai_provider_delete" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                provider_id: String,
            }
            let args: Args = parse_args(payload)?;
            core.ai_provider_delete(&args.provider_id)?;
            Ok(JsonValue::Null)
        }
        "ai_provider_fetch_models" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                request: FetchModelsRequest,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            to_json(core_owned.ai_provider_fetch_models(args.request).await?)
        }
        "ai_provider_test_connection" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                request: TestConnectionRequest,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            to_json(core_owned.ai_provider_test_connection(args.request).await?)
        }
        "ai_discover_local_providers" => {
            let core_owned = core.clone();
            to_json(core_owned.ai_discover_local_providers().await?)
        }
        "ai_detect_cli_providers" => {
            let core_owned = core.clone();
            to_json(core_owned.ai_detect_cli_providers().await?)
        }
        "ai_cli_launch_login" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                cli_kind: String,
                #[serde(default)]
                custom_binary: Option<String>,
                #[serde(default)]
                proxy_url: Option<String>,
                #[serde(default)]
                headers: Option<HashMap<String, String>>,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            to_json(
                core_owned
                    .ai_cli_launch_login(
                        &args.cli_kind,
                        args.custom_binary.as_deref(),
                        args.proxy_url.as_deref(),
                        args.headers.as_ref(),
                    )
                    .await?,
            )
        }
        "ai_session_list" => to_json(core.ai_session_list()?),
        "ai_session_save" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                session: AiSessionRecord,
            }
            let args: Args = parse_args(payload)?;
            core.ai_session_save(&args.session)?;
            Ok(JsonValue::Null)
        }
        "ai_session_delete" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                session_id: String,
            }
            let args: Args = parse_args(payload)?;
            core.ai_session_delete(&args.session_id)?;
            Ok(JsonValue::Null)
        }
        "ai_message_list" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                session_id: String,
            }
            let args: Args = parse_args(payload)?;
            to_json(core.ai_message_list(&args.session_id)?)
        }
        "ai_message_save" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                message: AiMessageRecord,
            }
            let args: Args = parse_args(payload)?;
            core.ai_message_save(&args.message)?;
            Ok(JsonValue::Null)
        }
        "ai_stream_request" => Err(AppError::Validation(
            "ai_stream_request must be called via POST /api/ai/stream (SSE)".into(),
        )),
        "ai_abort_request" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                request_id: String,
            }
            let args: Args = parse_args(payload)?;
            core.ai_abort_request(&args.request_id)?;
            Ok(JsonValue::Null)
        }

        // ---------------------------------------------------------------------
        // Files, External Notes & Network Proxy Commands
        // ---------------------------------------------------------------------
        "file_pick_and_register" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                plugin_id: String,
                #[serde(default)]
                extensions: Vec<String>,
                #[serde(default)]
                multiple: bool,
            }
            let args: Args = parse_args(payload)?;
            let mut dialog = rfd::AsyncFileDialog::new();
            let clean_exts: Vec<String> = args
                .extensions
                .iter()
                .map(|e| e.trim().trim_start_matches('.').to_string())
                .filter(|e| !e.is_empty())
                .collect();
            if !clean_exts.is_empty() {
                let refs: Vec<&str> = clean_exts.iter().map(String::as_str).collect();
                dialog = dialog.add_filter("Supported Files", &refs);
            }
            let paths: Vec<PathBuf> = if args.multiple {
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
                handles.push(core.file_register(&args.plugin_id, path)?);
            }
            to_json(handles)
        }
        "file_read_binary" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                plugin_id: String,
                handle_id: String,
            }
            let args: Args = parse_args(payload)?;
            to_json(core.file_read_binary(&args.plugin_id, &args.handle_id)?)
        }
        "file_write_binary" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                plugin_id: String,
                handle_id: String,
                data: Vec<u8>,
            }
            let args: Args = parse_args(payload)?;
            core.file_write_binary(&args.plugin_id, &args.handle_id, &args.data)?;
            Ok(JsonValue::Null)
        }
        "file_save_as" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                plugin_id: String,
                default_name: String,
                data: Vec<u8>,
            }
            let args: Args = parse_args(payload)?;
            let effective_name = sanitize_save_dialog_filename(&args.default_name);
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
                return Ok(JsonValue::Null);
            };

            let path = picked.path().to_path_buf();
            let write_path = path.clone();
            let bytes = args.data;
            tokio::task::spawn_blocking(move || -> AppResult<()> {
                if let Some(parent) = write_path.parent() {
                    if !parent.as_os_str().is_empty() {
                        std::fs::create_dir_all(parent)?;
                    }
                }
                std::fs::write(&write_path, &bytes)?;
                Ok(())
            })
            .await
            .map_err(|e| AppError::Internal(format!("File save task failed: {e}")))??;

            let handle = core.file_register(&args.plugin_id, path)?;
            to_json(Some(handle))
        }
        "file_read_image_data_url" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                path: String,
                #[serde(default)]
                max_bytes: Option<usize>,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            let img = tokio::task::spawn_blocking(move || {
                core_owned.read_image_data_url(&PathBuf::from(args.path), args.max_bytes)
            })
            .await
            .map_err(|e| AppError::Internal(format!("Image read task failed: {e}")))??;
            to_json(img)
        }
        "file_read_dropped_text" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                path: String,
                #[serde(default)]
                extensions: Option<Vec<String>>,
                #[serde(default)]
                max_bytes: Option<usize>,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            let text = tokio::task::spawn_blocking(move || {
                core_owned.read_dropped_text_file(
                    &PathBuf::from(args.path),
                    args.extensions.as_deref(),
                    args.max_bytes,
                )
            })
            .await
            .map_err(|e| AppError::Internal(format!("Text file read task failed: {e}")))??;
            to_json(text)
        }
        "notes_prepare_external_file" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                note_id: String,
                title: String,
                content: String,
                is_private: bool,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            let info = tokio::task::spawn_blocking(move || {
                core_owned.notes_prepare_external_file(
                    &args.note_id,
                    &args.title,
                    &args.content,
                    args.is_private,
                )
            })
            .await
            .map_err(|e| {
                AppError::Internal(format!("Prepare external note file task failed: {e}"))
            })??;
            to_json(info)
        }
        "notes_check_external_file" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                path: String,
                expected_sha256: String,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            let result = tokio::task::spawn_blocking(move || {
                core_owned.notes_check_external_file(&args.path, &args.expected_sha256)
            })
            .await
            .map_err(|e| {
                AppError::Internal(format!("Check external note file task failed: {e}"))
            })??;
            to_json(result)
        }
        "file_reveal_in_explorer" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                path: String,
            }
            let args: Args = parse_args(payload)?;
            core.file_reveal_in_explorer(&args.path)?;
            Ok(JsonValue::Null)
        }
        "file_open_default" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                path: String,
            }
            let args: Args = parse_args(payload)?;
            core.file_open_default(&args.path)?;
            Ok(JsonValue::Null)
        }
        "system_open_external_url" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                url: String,
            }
            let args: Args = parse_args(payload)?;
            core.system_open_external_url(&args.url)?;
            Ok(JsonValue::Null)
        }
        "net_proxy_fetch" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                plugin_id: String,
                url: String,
                #[serde(default)]
                method: Option<String>,
                #[serde(default)]
                headers: Option<HashMap<String, String>>,
                #[serde(default)]
                body: Option<String>,
                #[serde(default)]
                body_base64: Option<String>,
                #[serde(default)]
                follow_redirects: Option<bool>,
                #[serde(default)]
                timeout_ms: Option<u64>,
                #[serde(default)]
                return_bytes: Option<bool>,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            to_json(
                core_owned
                    .net_proxy_fetch_with_options(
                        &args.plugin_id,
                        &args.url,
                        args.method.as_deref().unwrap_or("GET"),
                        args.headers,
                        args.body,
                        HttpProxyOptions {
                            body_base64: args.body_base64,
                            follow_redirects: args.follow_redirects.unwrap_or(false),
                            timeout_ms: args.timeout_ms,
                            return_bytes: args.return_bytes.unwrap_or(false),
                        },
                    )
                    .await?,
            )
        }

        // ---------------------------------------------------------------------
        // System Info, Data Dir, Autostart & Diagnostics
        // ---------------------------------------------------------------------
        "system_get_info" => to_json(core.system_get_info()),
        "system_open_data_dir" => {
            let dir = core.data_dir_path();
            std::fs::create_dir_all(dir)?;
            #[cfg(target_os = "windows")]
            {
                std::process::Command::new("explorer").arg(dir).spawn()?;
            }
            #[cfg(target_os = "macos")]
            {
                std::process::Command::new("open").arg(dir).spawn()?;
            }
            #[cfg(all(unix, not(target_os = "macos")))]
            {
                std::process::Command::new("xdg-open").arg(dir).spawn()?;
            }
            Ok(JsonValue::Null)
        }
        "system_pick_directory" => {
            let picked = rfd::AsyncFileDialog::new().pick_folder().await;
            to_json(picked.map(|h| h.path().to_string_lossy().into_owned()))
        }
        "system_set_data_dir" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                new_dir: String,
                migrate_data: bool,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            let res = tokio::task::spawn_blocking(move || {
                core_owned.system_set_data_dir(&args.new_dir, args.migrate_data)
            })
            .await
            .map_err(|e| AppError::Internal(format!("Data dir task failed: {e}")))??;
            to_json(res)
        }
        "system_reset_data_dir" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                migrate_data: bool,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            let res = tokio::task::spawn_blocking(move || {
                core_owned.system_reset_data_dir(args.migrate_data)
            })
            .await
            .map_err(|e| AppError::Internal(format!("Data dir reset task failed: {e}")))??;
            to_json(res)
        }
        "system_restart_app" => {
            state.schedule_restart(250);
            Ok(JsonValue::Null)
        }
        "system_get_autostart" => to_json(core.system_get_autostart()?),
        "system_set_autostart" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                enabled: bool,
                minimized: bool,
            }
            let args: Args = parse_args(payload)?;
            to_json(core.system_set_autostart(args.enabled, args.minimized)?)
        }
        "system_list_fonts" => to_json(core.system_list_fonts()?),
        "system_collect_diagnostic_logs" => {
            #[derive(Deserialize, Default)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                #[serde(default)]
                max_lines: Option<usize>,
            }
            let args: Args = parse_args(payload)?;
            to_json(core.collect_diagnostic_logs(args.max_lines.unwrap_or(200)))
        }
        "system_submit_feedback" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                request: SubmitFeedbackRequest,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            to_json(core_owned.submit_feedback(args.request).await?)
        }

        // ---------------------------------------------------------------------
        // Cloud Sync Commands
        // ---------------------------------------------------------------------
        "sync_get_config" => to_json(core.sync_get_config()?),
        "sync_save_config" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                config: SyncConfigInput,
            }
            let args: Args = parse_args(payload)?;
            to_json(core.sync_save_config(args.config)?)
        }
        "sync_test_connection" => {
            #[derive(Deserialize, Default)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                #[serde(default)]
                config: Option<SyncConfigInput>,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            to_json(core_owned.sync_test_connection(args.config).await?)
        }
        "sync_run_now" => {
            let core_owned = core.clone();
            to_json(core_owned.sync_run_now().await?)
        }
        "sync_get_status" => to_json(core.sync_get_status()?),
        "sync_list_plugin_storage_stats" => to_json(core.sync_list_plugin_storage_stats()?),
        "sync_get_reconcile_summary" => to_json(core.sync_get_reconcile_summary()?),
        "sync_dismiss_reconcile" => {
            core.sync_dismiss_reconcile()?;
            Ok(JsonValue::Null)
        }

        // ---------------------------------------------------------------------
        // AI Local Context Attachment Commands
        // ---------------------------------------------------------------------
        "ai_pick_context_files" => {
            #[derive(Deserialize, Default)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                #[serde(default)]
                max_chars: Option<usize>,
            }
            let args: Args = parse_args(payload)?;
            let picked = rfd::AsyncFileDialog::new()
                .add_filter(
                    "文档与代码文件",
                    &[
                        "md", "markdown", "txt", "json", "csv", "ts", "tsx", "js", "jsx", "py",
                        "rs", "go", "java", "html", "css", "xml", "yaml", "yml", "toml", "sql",
                        "log", "docx",
                    ],
                )
                .pick_files()
                .await;

            let Some(handles) = picked else {
                return to_json(Vec::<JsonValue>::new());
            };
            if handles.is_empty() {
                return to_json(Vec::<JsonValue>::new());
            }

            let paths: Vec<PathBuf> = handles
                .into_iter()
                .map(|handle| handle.path().to_path_buf())
                .collect();
            let core_owned = core.clone();
            let max_chars = args.max_chars;

            let attachments = tokio::task::spawn_blocking(move || {
                let mut items = Vec::with_capacity(paths.len());
                let mut last_err: Option<AppError> = None;
                for path in paths {
                    match core_owned.read_context_file(&path, max_chars) {
                        Ok(att) => items.push(att),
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
                if items.is_empty() {
                    if let Some(err) = last_err {
                        return Err(err);
                    }
                }
                Ok(items)
            })
            .await
            .map_err(|e| AppError::Internal(format!("Context file read task failed: {e}")))??;
            to_json(attachments)
        }
        "ai_pick_context_folder" => {
            #[derive(Deserialize, Default)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                #[serde(default)]
                max_files: Option<usize>,
                #[serde(default)]
                max_chars: Option<usize>,
            }
            let args: Args = parse_args(payload)?;
            let picked = rfd::AsyncFileDialog::new().pick_folder().await;
            let Some(handle) = picked else {
                return Ok(JsonValue::Null);
            };
            let path = handle.path().to_path_buf();
            let core_owned = core.clone();
            let att = tokio::task::spawn_blocking(move || {
                core_owned
                    .scan_context_folder(&path, args.max_files, args.max_chars)
                    .map(Some)
            })
            .await
            .map_err(|e| AppError::Internal(format!("Context folder scan task failed: {e}")))??;
            to_json(att)
        }
        "ai_read_context_path" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                path: String,
                #[serde(default)]
                max_chars: Option<usize>,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            let att = tokio::task::spawn_blocking(move || {
                core_owned.read_context_path(&PathBuf::from(args.path), args.max_chars)
            })
            .await
            .map_err(|e| AppError::Internal(format!("Context path read task failed: {e}")))??;
            to_json(att)
        }

        // ---------------------------------------------------------------------
        // In-App Updater Commands
        // ---------------------------------------------------------------------
        "updater_get_install_kind" => {
            let core_owned = core.clone();
            let kind = tokio::task::spawn_blocking(move || core_owned.updater_get_install_kind())
                .await
                .map_err(|e| {
                    AppError::Internal(format!("Detect install kind task failed: {e}"))
                })?;
            to_json(kind)
        }
        "updater_check" => {
            #[derive(Deserialize, Default)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                #[serde(default)]
                channel: Option<String>,
                #[serde(default)]
                custom_mirror_url: Option<String>,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            to_json(
                core_owned
                    .updater_check(args.channel.as_deref(), args.custom_mirror_url.as_deref())
                    .await?,
            )
        }
        "updater_download" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                download_id: String,
                download_url: String,
                file_name: String,
                #[serde(default)]
                expected_sha256: Option<String>,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            let events = state.events.clone();
            to_json(
                core_owned
                    .updater_download(
                        args.download_id,
                        args.download_url,
                        args.file_name,
                        args.expected_sha256,
                        move |progress| {
                            if let Ok(val) = serde_json::to_value(progress) {
                                events.emit(EVENT_UPDATE_DOWNLOAD_PROGRESS, val);
                            }
                        },
                    )
                    .await?,
            )
        }
        "updater_cancel_download" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                download_id: String,
            }
            let args: Args = parse_args(payload)?;
            to_json(core.updater_cancel_download(&args.download_id))
        }
        "updater_apply_update" => {
            #[derive(Deserialize)]
            #[serde(rename_all = "camelCase")]
            struct Args {
                file_path: String,
                install_kind: InstallKind,
            }
            let args: Args = parse_args(payload)?;
            let core_owned = core.clone();
            let result = tokio::task::spawn_blocking(move || {
                core_owned.updater_apply_update(&args.file_path, args.install_kind)
            })
            .await
            .map_err(|e| AppError::Internal(format!("Apply update task failed: {e}")))??;

            if result.should_exit {
                state.schedule_shutdown(300);
            }
            to_json(result)
        }

        // ---------------------------------------------------------------------
        // Compat Shim Commands (Tauri-exclusive window / overlay / Android APIs)
        // ---------------------------------------------------------------------
        "system_set_android_bars"
        | "system_reset_window_state"
        | "system_show_main_window"
        | "system_set_close_behavior"
        | "system_update_tray_labels"
        | "overlay_close"
        | "overlay_close_all_for_plugin"
        | "overlay_close_all"
        | "overlay_set_click_through"
        | "overlay_set_hit_regions"
        | "overlay_set_always_on_top"
        | "overlay_set_bounds"
        | "overlay_start_dragging"
        | "overlay_update_params"
        | "overlay_broadcast_event"
        | "plugin_window_show"
        | "plugin_window_broadcast_event"
        | "notification_open_exact_alarm_settings"
        | "notification_cancel_plugin" => Ok(JsonValue::Null),

        "system_focus_main_window" => {
            state.events.emit(EVENT_COMPAT_FOCUS, json!({ "source": "command" }));
            Ok(JsonValue::Null)
        }

        "system_toggle_maximize"
        | "plugin_window_focus"
        | "plugin_window_close"
        | "plugin_window_set_always_on_top"
        | "plugin_window_toggle_maximize" => Ok(JsonValue::Bool(false)),

        "overlay_get_meta"
        | "plugin_window_get_meta"
        | "notification_consume_launch_target" => Ok(JsonValue::Null),

        "overlay_list_for_plugin" | "plugin_window_list" => Ok(json!([])),

        "overlay_open" => Err(AppError::Validation(
            "当前兼容运行模式暂不支持桌面透明置顶浮窗".into(),
        )),

        "plugin_window_open" => Err(AppError::Validation(
            "当前兼容运行模式不支持原生独立窗口，请在浏览器弹窗中打开".into(),
        )),

        "notification_get_permission_status" | "notification_request_permission" => {
            to_json(NotificationPermissionStatus::default())
        }

        "notification_sync_batch" => to_json(NotificationSyncResult::default()),

        unknown => Err(AppError::NotFound(format!("Unknown compat command: {unknown}"))),
    }
}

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

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;
    use std::path::Path;

    fn extract_tauri_handler_commands(lib_rs_source: &str) -> Vec<String> {
        let marker = "tauri::generate_handler![";
        let start = lib_rs_source
            .find(marker)
            .expect("tauri::generate_handler![ not found in src-tauri/src/lib.rs");
        let after = &lib_rs_source[start + marker.len()..];
        let end = after
            .find("])")
            .expect("closing ]) of tauri::generate_handler! not found");
        let block = &after[..end];

        let mut cmds = Vec::new();
        for line in block.lines() {
            let trimmed = line.split("//").next().unwrap_or("").trim();
            if let Some(rest) = trimmed.strip_prefix("commands::") {
                let name = rest.trim_end_matches(',').trim();
                if !name.is_empty() {
                    cmds.push(name.to_string());
                }
            }
        }
        cmds
    }

    #[test]
    fn tauri_commands_are_100_percent_covered() {
        let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
        let lib_rs_path = manifest_dir
            .join("..")
            .join("universal-office")
            .join("src-tauri")
            .join("src")
            .join("lib.rs");
        let source = std::fs::read_to_string(&lib_rs_path).unwrap_or_else(|e| {
            panic!("Failed to read {}: {e}", lib_rs_path.display());
        });

        let tauri_cmds = extract_tauri_handler_commands(&source);
        assert!(
            tauri_cmds.len() >= 135,
            "Expected >=135 Tauri commands, parsed {}",
            tauri_cmds.len()
        );

        let core_set: HashSet<&str> = CORE_COMMANDS.iter().copied().collect();
        let shim_set: HashSet<&str> = COMPAT_SHIM_COMMANDS.iter().copied().collect();

        // Ensure no overlap between core and shim registries
        let overlap: Vec<&str> = core_set.intersection(&shim_set).copied().collect();
        assert!(
            overlap.is_empty(),
            "Commands listed in both CORE_COMMANDS and COMPAT_SHIM_COMMANDS: {overlap:?}"
        );

        // Ensure every single Tauri command is registered
        let mut missing = Vec::new();
        for cmd in &tauri_cmds {
            if !core_set.contains(cmd.as_str()) && !shim_set.contains(cmd.as_str()) {
                missing.push(cmd.clone());
            }
        }
        assert!(
            missing.is_empty(),
            "Missing Tauri commands in office-compat-shell/src/commands.rs: {missing:?}"
        );

        // Ensure no stale commands remain in compat-shell registries
        let tauri_set: HashSet<&str> = tauri_cmds.iter().map(String::as_str).collect();
        let stale: Vec<&str> = core_set
            .union(&shim_set)
            .copied()
            .filter(|cmd| !tauri_set.contains(cmd))
            .collect();
        assert!(
            stale.is_empty(),
            "Stale commands in office-compat-shell not present in src-tauri/src/lib.rs: {stale:?}"
        );

        // Also ensure dispatch_command handles every registered command (never hits unknown branch)
        let commands_src = include_str!("commands.rs");
        for cmd in &tauri_cmds {
            let quoted = format!("\"{cmd}\"");
            assert!(
                commands_src.matches(&quoted).count() >= 2,
                "Command '{cmd}' must appear both in registry list AND in dispatch_command match arm"
            );
        }
    }
}
