mod commands;
mod protocol;
mod tray;
mod window_state;

use office_core::OfficeCore;
use tauri::Manager;
use tracing_subscriber::EnvFilter;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| EnvFilter::new("info,office_core=debug")),
        )
        .try_init();

    tauri::Builder::default()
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
            app.manage(core);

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
            commands::plugin_install_dir_preview,
            commands::plugin_fetch_registry,
            commands::plugin_download_and_preview,
            commands::plugin_cancel_staging,
            commands::plugin_confirm_install,
            commands::plugin_set_enabled,
            commands::plugin_uninstall,
            commands::plugin_reorder,
            commands::plugin_list_skills,
            commands::plugin_read_skill,
            commands::plugin_pick_dir,
            commands::plugin_publish_prepare,
            commands::plugin_publish_export_uop,
            commands::plugin_publish_github_token_status,
            commands::plugin_publish_set_github_token,
            commands::plugin_publish_via_gateway,
            commands::plugin_publish_via_github,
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
            commands::file_read_image_data_url,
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
            commands::system_set_close_behavior,
            commands::system_update_tray_labels,
            commands::sync_get_config,
            commands::sync_save_config,
            commands::sync_test_connection,
            commands::sync_run_now,
            commands::sync_get_status,
            commands::ai_pick_context_files,
            commands::ai_pick_context_folder,
            commands::ai_read_context_path,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Universal Office");
}
