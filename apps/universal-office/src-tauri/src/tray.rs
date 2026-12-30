use std::fs;
use std::path::{Path, PathBuf};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::sync::{Arc, Mutex};

use office_core::{AppError, AppResult};
use serde::{Deserialize, Serialize};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri::menu::{MenuBuilder, MenuItem, PredefinedMenuItem};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri::{AppHandle, Emitter, Manager};

const TRAY_BEHAVIOR_FILE: &str = "tray-behavior.json";
#[cfg(not(any(target_os = "android", target_os = "ios")))]
const TRAY_ID: &str = "uoffice-tray";
#[cfg(not(any(target_os = "android", target_os = "ios")))]
const MENU_SHOW_ID: &str = "tray-show";
#[cfg(not(any(target_os = "android", target_os = "ios")))]
const MENU_SETTINGS_ID: &str = "tray-settings";
#[cfg(not(any(target_os = "android", target_os = "ios")))]
const MENU_CLOSE_OVERLAYS_ID: &str = "tray-close-overlays";
#[cfg(not(any(target_os = "android", target_os = "ios")))]
const MENU_QUIT_ID: &str = "tray-quit";
#[cfg(not(any(target_os = "android", target_os = "ios")))]
const EVENT_TRAY_OPEN_SETTINGS: &str = "uoffice:tray-open-settings";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TrayBehaviorConfig {
    close_behavior: String,
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
struct TrayMenuHandles {
    show_item: MenuItem<tauri::Wry>,
    settings_item: MenuItem<tauri::Wry>,
    close_overlays_item: MenuItem<tauri::Wry>,
    quit_item: MenuItem<tauri::Wry>,
}

pub struct TrayController {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    minimize_to_tray: Arc<AtomicBool>,
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    force_quit: Arc<AtomicBool>,
    default_data_dir: PathBuf,
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    tray_available: Arc<AtomicBool>,
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    menu_handles: Mutex<Option<TrayMenuHandles>>,
}

impl TrayController {
    pub fn new(default_data_dir: PathBuf) -> Self {
        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        let initial_minimize_to_tray = load_minimize_to_tray(&default_data_dir);
        Self {
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            minimize_to_tray: Arc::new(AtomicBool::new(initial_minimize_to_tray)),
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            force_quit: Arc::new(AtomicBool::new(false)),
            default_data_dir,
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            tray_available: Arc::new(AtomicBool::new(false)),
            #[cfg(not(any(target_os = "android", target_os = "ios")))]
            menu_handles: Mutex::new(None),
        }
    }

    pub fn default_data_dir(&self) -> &Path {
        &self.default_data_dir
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    pub fn is_minimize_to_tray(&self) -> bool {
        self.minimize_to_tray.load(Ordering::SeqCst)
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    pub fn is_tray_available(&self) -> bool {
        self.tray_available.load(Ordering::SeqCst)
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    pub fn should_hide_on_close(&self) -> bool {
        self.minimize_to_tray.load(Ordering::SeqCst)
            && !self.force_quit.load(Ordering::SeqCst)
            && self.tray_available.load(Ordering::SeqCst)
    }

    pub fn set_close_behavior(&self, behavior: &str) -> AppResult<()> {
        let normalized = match behavior.trim() {
            "exit" => "exit",
            "tray" => "tray",
            other => {
                return Err(AppError::Validation(format!(
                    "Unsupported close behavior '{other}'; expected 'exit' or 'tray'"
                )));
            }
        };

        #[cfg(not(any(target_os = "android", target_os = "ios")))]
        {
            let to_tray = normalized == "tray";
            self.minimize_to_tray.store(to_tray, Ordering::SeqCst);
        }
        persist_close_behavior(&self.default_data_dir, normalized)?;
        Ok(())
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    pub fn setup_tray(&self, app: &tauri::App) {
        let show_item = match MenuItem::with_id(app, MENU_SHOW_ID, "显示主窗口", true, None::<&str>)
        {
            Ok(item) => item,
            Err(err) => {
                tracing::warn!("Failed to create tray show menu item: {}", err);
                return;
            }
        };
        let settings_item =
            match MenuItem::with_id(app, MENU_SETTINGS_ID, "系统设置", true, None::<&str>) {
                Ok(item) => item,
                Err(err) => {
                    tracing::warn!("Failed to create tray settings menu item: {}", err);
                    return;
                }
            };
        let close_overlays_item = match MenuItem::with_id(
            app,
            MENU_CLOSE_OVERLAYS_ID,
            "关闭全部桌面浮窗",
            true,
            None::<&str>,
        ) {
            Ok(item) => item,
            Err(err) => {
                tracing::warn!("Failed to create tray close overlays item: {}", err);
                return;
            }
        };
        let separator = match PredefinedMenuItem::separator(app) {
            Ok(sep) => sep,
            Err(err) => {
                tracing::warn!("Failed to create tray separator item: {}", err);
                return;
            }
        };
        let quit_item = match MenuItem::with_id(app, MENU_QUIT_ID, "退出", true, None::<&str>) {
            Ok(item) => item,
            Err(err) => {
                tracing::warn!("Failed to create tray quit menu item: {}", err);
                return;
            }
        };

        let menu = match MenuBuilder::new(app)
            .item(&show_item)
            .item(&settings_item)
            .item(&close_overlays_item)
            .item(&separator)
            .item(&quit_item)
            .build()
        {
            Ok(menu) => menu,
            Err(err) => {
                tracing::warn!("Failed to build system tray menu: {}", err);
                return;
            }
        };

        let force_quit_flag = Arc::clone(&self.force_quit);
        let mut builder = TrayIconBuilder::with_id(TRAY_ID)
            .menu(&menu)
            .show_menu_on_left_click(false)
            .tooltip("万能办公")
            .on_menu_event(move |app_handle, event| match event.id().as_ref() {
                MENU_SHOW_ID => {
                    show_and_focus_main_window(app_handle);
                }
                MENU_SETTINGS_ID => {
                    show_and_focus_main_window(app_handle);
                    if let Err(err) = app_handle.emit(EVENT_TRAY_OPEN_SETTINGS, ()) {
                        tracing::warn!("Failed to emit tray open settings event: {}", err);
                    }
                }
                MENU_CLOSE_OVERLAYS_ID => {
                    crate::overlay::close_all_overlays(app_handle);
                }
                MENU_QUIT_ID => {
                    crate::overlay::close_all_overlays(app_handle);
                    crate::app_window::close_all_plugin_windows(app_handle);
                    force_quit_flag.store(true, Ordering::SeqCst);
                    app_handle.exit(0);
                }
                _ => {}
            })
            .on_tray_icon_event(|tray, event| match event {
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
                | TrayIconEvent::DoubleClick {
                    button: MouseButton::Left,
                    ..
                } => {
                    show_and_focus_main_window(tray.app_handle());
                }
                _ => {}
            });

        if let Some(icon) = app.default_window_icon().cloned() {
            builder = builder.icon(icon);
        }

        match builder.build(app) {
            Ok(_tray_icon) => {
                if let Ok(mut guard) = self.menu_handles.lock() {
                    *guard = Some(TrayMenuHandles {
                        show_item,
                        settings_item,
                        close_overlays_item,
                        quit_item,
                    });
                }
                self.tray_available.store(true, Ordering::SeqCst);
            }
            Err(err) => {
                tracing::warn!("Failed to initialize system tray icon: {}", err);
                self.tray_available.store(false, Ordering::SeqCst);
            }
        }
    }

    #[cfg(any(target_os = "android", target_os = "ios"))]
    pub fn setup_tray(&self, _app: &tauri::App) {}

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    pub fn update_labels(
        &self,
        show_label: &str,
        settings_label: &str,
        quit_label: &str,
    ) -> AppResult<()> {
        let (show_item, settings_item, close_overlays_item, quit_item) = {
            let guard = self
                .menu_handles
                .lock()
                .map_err(|_| AppError::Internal("Tray menu lock poisoned".into()))?;
            let Some(handles) = guard.as_ref() else {
                return Ok(());
            };
            (
                handles.show_item.clone(),
                handles.settings_item.clone(),
                handles.close_overlays_item.clone(),
                handles.quit_item.clone(),
            )
        };

        if !show_label.trim().is_empty() {
            show_item
                .set_text(show_label)
                .map_err(|e| AppError::Internal(format!("Failed to update show tray label: {e}")))?;
        }
        if !settings_label.trim().is_empty() {
            settings_item
                .set_text(settings_label)
                .map_err(|e| {
                    AppError::Internal(format!("Failed to update settings tray label: {e}"))
                })?;
        }
        let _ = &close_overlays_item;
        if !quit_label.trim().is_empty() {
            quit_item
                .set_text(quit_label)
                .map_err(|e| AppError::Internal(format!("Failed to update quit tray label: {e}")))?;
        }
        Ok(())
    }

    #[cfg(any(target_os = "android", target_os = "ios"))]
    pub fn update_labels(
        &self,
        _show_label: &str,
        _settings_label: &str,
        _quit_label: &str,
    ) -> AppResult<()> {
        Ok(())
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    fn apply_startup_minimized(&self, app: &AppHandle) {
        if !std::env::args().any(|a| a == "--minimized") {
            return;
        }
        let Some(window) = app.get_webview_window("main") else {
            return;
        };
        if self.is_tray_available() && self.is_minimize_to_tray() {
            let _ = window.hide();
        } else {
            #[cfg(not(target_os = "windows"))]
            let _ = window.show();
            let _ = window.minimize();
        }
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    pub fn handle_startup_minimized(&self, app: &tauri::App) {
        self.apply_startup_minimized(app.handle());
    }

    #[cfg(any(target_os = "android", target_os = "ios"))]
    pub fn handle_startup_minimized(&self, _app: &tauri::App) {}

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    pub fn handle_startup_minimized_handle(app: &AppHandle) {
        if let Some(tray) = app.try_state::<TrayController>() {
            tray.apply_startup_minimized(app);
        } else if std::env::args().any(|a| a == "--minimized") {
            if let Some(window) = app.get_webview_window("main") {
                #[cfg(not(target_os = "windows"))]
                let _ = window.show();
                let _ = window.minimize();
            }
        }
    }

    #[cfg(any(target_os = "android", target_os = "ios"))]
    pub fn handle_startup_minimized_handle(_app: &tauri::AppHandle) {}
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub(crate) fn show_and_focus_main_window(app: &AppHandle) {
    crate::window_state::mark_main_window_shown();
    if let Some(window) = app.get_webview_window("main") {
        if window.is_minimized().unwrap_or(false) {
            let _ = window.unminimize();
        }
        let _ = window.show();
        let _ = window.set_focus();
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn load_minimize_to_tray(default_data_dir: &Path) -> bool {
    let path = default_data_dir.join(TRAY_BEHAVIOR_FILE);
    let Ok(raw) = fs::read_to_string(&path) else {
        return false;
    };
    let Ok(cfg) = serde_json::from_str::<TrayBehaviorConfig>(&raw) else {
        return false;
    };
    cfg.close_behavior.trim() == "tray"
}

fn persist_close_behavior(default_data_dir: &Path, behavior: &str) -> AppResult<()> {
    fs::create_dir_all(default_data_dir)?;
    let path = default_data_dir.join(TRAY_BEHAVIOR_FILE);
    let cfg = TrayBehaviorConfig {
        close_behavior: behavior.to_string(),
    };
    let payload = serde_json::to_string_pretty(&cfg)?;

    let tmp_path = path.with_extension("json.tmp");
    if fs::write(&tmp_path, &payload).is_ok() {
        if fs::rename(&tmp_path, &path).is_ok() {
            return Ok(());
        }
        let _ = fs::remove_file(&tmp_path);
    }

    fs::write(&path, payload)?;
    Ok(())
}
