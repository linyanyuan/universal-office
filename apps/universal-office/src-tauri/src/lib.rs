mod android_bridge;
mod app_window;
mod commands;
mod dev_watcher;
mod overlay;
mod protocol;
mod tray;
mod window_state;

use std::fmt::Write as _;

use office_core::OfficeCore;
use tauri::Manager;
use tracing::field::{Field, Visit};
use tracing::{Event, Subscriber};
use tracing_subscriber::layer::{Context, Layer};
use tracing_subscriber::prelude::*;
use tracing_subscriber::EnvFilter;

struct DiagnosticFieldVisitor {
    message: Option<String>,
    fields: Vec<String>,
}

impl DiagnosticFieldVisitor {
    fn new() -> Self {
        Self {
            message: None,
            fields: Vec::new(),
        }
    }

    fn into_formatted(self) -> String {
        let mut out = self.message.unwrap_or_default();
        for kv in self.fields {
            if !out.is_empty() {
                out.push(' ');
            }
            out.push_str(&kv);
        }
        out
    }
}

impl Visit for DiagnosticFieldVisitor {
    fn record_str(&mut self, field: &Field, value: &str) {
        if field.name() == "message" {
            self.message = Some(value.to_string());
        } else {
            self.fields.push(format!("{}={}", field.name(), value));
        }
    }

    fn record_debug(&mut self, field: &Field, value: &dyn std::fmt::Debug) {
        if field.name() == "message" {
            let mut buf = String::new();
            let _ = write!(&mut buf, "{:?}", value);
            self.message = Some(buf);
        } else {
            let mut buf = String::new();
            let _ = write!(&mut buf, "{}={:?}", field.name(), value);
            self.fields.push(buf);
        }
    }
}

struct DiagnosticLogLayer;

impl<S: Subscriber> Layer<S> for DiagnosticLogLayer {
    fn on_event(&self, event: &Event<'_>, _ctx: Context<'_, S>) {
        let meta = event.metadata();
        let mut visitor = DiagnosticFieldVisitor::new();
        event.record(&mut visitor);
        office_core::diagnostics::record_event(
            meta.level().as_str(),
            meta.target(),
            &visitor.into_formatted(),
        );
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    office_core::diagnostics::install_panic_hook();

    let env_filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("info,office_core=debug"));
    let _ = tracing_subscriber::registry()
        .with(env_filter)
        .with(tracing_subscriber::fmt::layer())
        .with(DiagnosticLogLayer)
        .try_init();

    let mut builder = tauri::Builder::default();

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, _cwd| {
            if argv.iter().any(|arg| arg == "--minimized") {
                return;
            }
            tray::show_and_focus_main_window(app);
        }));
    }

    builder
        .plugin(android_bridge::init())
        .register_uri_scheme_protocol("uplugin", protocol::handle_uplugin_request)
        .setup(|app| {
            let default_dir = app
                .path()
                .app_data_dir()
                .map_err(|e| format!("Failed to resolve app_data_dir: {e}"))?;
            let (active_dir, is_custom) = office_core::resolve_active_data_dir(&default_dir);
            let core = match OfficeCore::with_default_dir(&active_dir, &default_dir, true) {
                Ok(core) => core,
                Err(err) if is_custom => {
                    tracing::warn!(
                        "Failed to initialize OfficeCore at custom data dir '{}': {}. Falling back to default '{}'",
                        active_dir.display(),
                        err,
                        default_dir.display()
                    );
                    OfficeCore::with_default_dir(&default_dir, &default_dir, true).map_err(
                        |fallback_err| format!("Failed to initialize OfficeCore: {fallback_err}"),
                    )?
                }
                Err(err) => {
                    return Err(format!("Failed to initialize OfficeCore: {err}").into());
                }
            };
            #[cfg(not(target_os = "android"))]
            if let Err(err) = core.system_repair_autostart() {
                tracing::warn!("Failed to repair autostart executable path: {}", err);
            }
            #[cfg(not(target_os = "android"))]
            if let Some(main_window) = app.get_webview_window("main") {
                let core_for_drag = core.clone();
                let app_for_close = app.handle().clone();
                main_window.on_window_event(move |event| match event {
                    tauri::WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) => {
                        if let Err(err) = core_for_drag.register_dropped_paths(paths) {
                            tracing::warn!("Failed to register dropped file paths: {}", err);
                        }
                    }
                    tauri::WindowEvent::Destroyed => {
                        overlay::close_all_overlays(&app_for_close);
                        app_window::close_all_plugin_windows(&app_for_close);
                    }
                    _ => {}
                });
            }
            let dev_watcher = dev_watcher::DevWatcher::spawn(core.clone(), app.handle().clone());
            app.manage(core);
            app.manage(dev_watcher);
            app.manage(overlay::OverlayRegistry::new());
            app.manage(app_window::PluginWindowRegistry::new());

            let tray_controller = tray::TrayController::new(default_dir.clone());
            tray_controller.setup_tray(app);
            app.manage(tray_controller);

            window_state::apply_and_track_window_state(app, &default_dir);
            if window_state::is_launched_minimized() {
                app.state::<tray::TrayController>()
                    .handle_startup_minimized(app);
            } else {
                let fallback_handle = app.handle().clone();
                std::thread::spawn(move || {
                    std::thread::sleep(std::time::Duration::from_millis(1600));
                    window_state::reveal_main_window_if_allowed(&fallback_handle);
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::plugin_list,
            commands::plugin_pick_uop_file,
            commands::plugin_install_local,
            commands::plugin_install_local_bytes,
            commands::plugin_install_dir_preview,
            commands::plugin_pick_skill_md_file,
            commands::plugin_install_skill_md,
            commands::plugin_install_skill_md_bytes,
            commands::plugin_fetch_registry,
            commands::plugin_download_and_preview,
            commands::plugin_cancel_staging,
            commands::plugin_confirm_install,
            commands::plugin_set_enabled,
            commands::plugin_uninstall,
            commands::plugin_reorder,
            commands::plugin_list_skills,
            commands::plugin_read_skill,
            commands::plugin_read_theme_palette,
            commands::plugin_pick_dir,
            commands::plugin_dev_mount_dir,
            commands::plugin_dev_unmount_dir,
            commands::plugin_dev_list_mounts,
            commands::plugin_dev_refresh_manifest,
            commands::plugin_dev_set_auto_reload,
            commands::plugin_publish_prepare,
            commands::plugin_publish_export_uop,
            commands::plugin_publish_github_token_status,
            commands::plugin_publish_set_github_token,
            commands::plugin_publish_via_gateway,
            commands::plugin_publish_via_github,
            commands::plugin_publish_prepare_skill,
            commands::plugin_publish_prepare_theme,
            commands::plugin_publish_list_managed,
            commands::plugin_publish_unpublish,
            commands::plugin_publish_fetch_statuses,
            commands::plugin_publish_withdraw,
            commands::plugin_admin_status,
            commands::plugin_admin_set_token,
            commands::plugin_admin_clear_token,
            commands::plugin_admin_list_queue,
            commands::plugin_admin_moderate,
            commands::plugin_market_api,
            commands::storage_kv_get,
            commands::storage_kv_set,
            commands::storage_kv_del,
            commands::storage_sql_migrate,
            commands::storage_sql_query,
            commands::storage_sql_execute,
            commands::search_upsert_doc,
            commands::search_remove_doc,
            commands::search_query,
            commands::ai_provider_save,
            commands::ai_provider_list,
            commands::ai_provider_delete,
            commands::ai_provider_fetch_models,
            commands::ai_provider_test_connection,
            commands::ai_discover_local_providers,
            commands::ai_detect_cli_providers,
            commands::ai_cli_launch_login,
            commands::ai_session_list,
            commands::ai_session_save,
            commands::ai_session_delete,
            commands::ai_message_list,
            commands::ai_message_save,
            commands::ai_stream_request,
            commands::ai_abort_request,
            commands::file_pick_and_register,
            commands::file_read_binary,
            commands::file_write_binary,
            commands::file_save_as,
            commands::file_read_image_data_url,
            commands::file_read_dropped_text,
            commands::notes_prepare_external_file,
            commands::notes_check_external_file,
            commands::file_reveal_in_explorer,
            commands::file_open_default,
            commands::system_open_external_url,
            commands::system_set_android_bars,
            commands::net_proxy_fetch,
            commands::system_get_info,
            commands::system_open_data_dir,
            commands::system_pick_directory,
            commands::system_set_data_dir,
            commands::system_reset_data_dir,
            commands::system_restart_app,
            commands::system_get_autostart,
            commands::system_set_autostart,
            commands::system_list_fonts,
            commands::system_reset_window_state,
            commands::system_toggle_maximize,
            commands::system_show_main_window,
            commands::system_focus_main_window,
            commands::system_set_close_behavior,
            commands::system_update_tray_labels,
            commands::system_collect_diagnostic_logs,
            commands::system_submit_feedback,
            commands::sync_get_config,
            commands::sync_save_config,
            commands::sync_test_connection,
            commands::sync_run_now,
            commands::sync_get_status,
            commands::sync_list_plugin_storage_stats,
            commands::sync_get_reconcile_summary,
            commands::sync_dismiss_reconcile,
            commands::ai_pick_context_files,
            commands::ai_pick_context_folder,
            commands::ai_read_context_path,
            commands::overlay_open,
            commands::overlay_get_meta,
            commands::overlay_close,
            commands::overlay_close_all_for_plugin,
            commands::overlay_close_all,
            commands::overlay_list_for_plugin,
            commands::overlay_set_click_through,
            commands::overlay_set_hit_regions,
            commands::overlay_set_always_on_top,
            commands::overlay_set_bounds,
            commands::overlay_start_dragging,
            commands::overlay_update_params,
            commands::overlay_broadcast_event,
            commands::plugin_window_open,
            commands::plugin_window_get_meta,
            commands::plugin_window_show,
            commands::plugin_window_focus,
            commands::plugin_window_close,
            commands::plugin_window_list,
            commands::plugin_window_set_always_on_top,
            commands::plugin_window_toggle_maximize,
            commands::plugin_window_broadcast_event,
            commands::updater_get_install_kind,
            commands::updater_check,
            commands::updater_download,
            commands::updater_cancel_download,
            commands::updater_apply_update,
            commands::notification_get_permission_status,
            commands::notification_request_permission,
            commands::notification_open_exact_alarm_settings,
            commands::notification_sync_batch,
            commands::notification_cancel_plugin,
            commands::notification_consume_launch_target,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Universal Office");
}
