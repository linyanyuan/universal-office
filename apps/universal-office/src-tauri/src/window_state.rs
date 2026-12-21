#[cfg(not(any(target_os = "android", target_os = "ios")))]
use serde::{Deserialize, Serialize};

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PersistedWindowState {
    pub width: u32,
    pub height: u32,
    pub x: i32,
    pub y: i32,
    pub maximized: bool,
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn apply_and_track_window_state(_app: &tauri::App, _default_data_dir: &std::path::Path) {}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn reset_window_state(
    _app: &tauri::AppHandle,
    _default_data_dir: &std::path::Path,
) -> Result<(), String> {
    Ok(())
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn toggle_maximize_window(_app: &tauri::AppHandle) -> Result<bool, String> {
    Ok(false)
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn is_launched_minimized() -> bool {
    false
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn mark_main_window_shown() {}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn reveal_main_window_if_allowed(_app: &tauri::AppHandle) {}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
mod desktop {
    use std::fs;
    use std::path::{Path, PathBuf};
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::{Arc, Mutex};
    use std::time::{Duration, Instant};

    use tauri::{LogicalPosition, LogicalSize, Manager, Monitor, WebviewWindow, WindowEvent};

    use super::PersistedWindowState;

    static MAIN_WINDOW_SHOWN: AtomicBool = AtomicBool::new(false);

    pub fn is_launched_minimized() -> bool {
        std::env::args().any(|a| a == "--minimized")
    }

    pub fn mark_main_window_shown() {
        MAIN_WINDOW_SHOWN.store(true, Ordering::SeqCst);
    }

    pub fn reveal_main_window_if_allowed(app: &tauri::AppHandle) {
        if is_launched_minimized() {
            if !MAIN_WINDOW_SHOWN.swap(true, Ordering::SeqCst) {
                crate::tray::TrayController::handle_startup_minimized_handle(app);
            }
            return;
        }

        if MAIN_WINDOW_SHOWN.swap(true, Ordering::SeqCst) {
            return;
        }

        if let Some(window) = app.get_webview_window("main") {
            let _ = window.show();
            let _ = window.set_focus();
        }
    }

    const WINDOW_STATE_FILE: &str = "window-state.json";
    const MIN_WIDTH: u32 = 1024;
    const MIN_HEIGHT: u32 = 680;
    const MAX_DIMENSION: u32 = 16384;
    const SAVE_DEBOUNCE_MS: u64 = 600;

    #[derive(Debug, Clone, Copy)]
    struct LogicalRect {
        x: f64,
        y: f64,
        width: f64,
        height: f64,
    }

    struct TrackerState {
        state: PersistedWindowState,
        last_saved: Instant,
    }

    fn safe_scale_factor(sf: f64) -> f64 {
        if sf.is_finite() && sf > 0.0 {
            sf
        } else {
            1.0
        }
    }

    fn monitor_logical_work_area(monitor: &Monitor) -> LogicalRect {
        let sf = safe_scale_factor(monitor.scale_factor());
        let wa = monitor.work_area();
        LogicalRect {
            x: wa.position.x as f64 / sf,
            y: wa.position.y as f64 / sf,
            width: wa.size.width as f64 / sf,
            height: wa.size.height as f64 / sf,
        }
    }

    fn is_sane_size(width: u32, height: u32) -> bool {
        (MIN_WIDTH..=MAX_DIMENSION).contains(&width)
            && (MIN_HEIGHT..=MAX_DIMENSION).contains(&height)
    }

    /// Detects Windows maximized / near-fullscreen rects (including `-8, -8` frame overhangs)
    /// so transient maximize transitions never overwrite the normal restored window geometry.
    fn is_near_fullscreen_rect(
        width: f64,
        height: f64,
        x: f64,
        y: f64,
        wa: LogicalRect,
    ) -> bool {
        if wa.width <= 0.0 || wa.height <= 0.0 {
            return false;
        }
        let covers_screen = width >= wa.width * 0.96 && height >= wa.height * 0.96;
        let has_win_maximize_overhang =
            x <= wa.x - 4.0 && y <= wa.y - 4.0 && width >= wa.width * 0.92;
        covers_screen || has_win_maximize_overhang
    }

    fn current_window_is_near_fullscreen(window: &WebviewWindow) -> bool {
        let monitor = window
            .current_monitor()
            .ok()
            .flatten()
            .or_else(|| window.primary_monitor().ok().flatten());
        let Some(monitor) = monitor else {
            return false;
        };
        let wa = monitor_logical_work_area(&monitor);
        let sf = safe_scale_factor(window.scale_factor().unwrap_or(1.0));
        let Ok(size) = window.inner_size() else {
            return false;
        };
        let Ok(pos) = window.outer_position() else {
            return false;
        };
        let lw = size.width as f64 / sf;
        let lh = size.height as f64 / sf;
        let lx = pos.x as f64 / sf;
        let ly = pos.y as f64 / sf;
        is_near_fullscreen_rect(lw, lh, lx, ly, wa)
    }

    fn rect_has_usable_overlap(saved: &PersistedWindowState, monitor_rect: LogicalRect) -> bool {
        let sx = saved.x as f64;
        let sy = saved.y as f64;
        let sw = saved.width as f64;
        let sh = saved.height as f64;

        let left = sx.max(monitor_rect.x);
        let top = sy.max(monitor_rect.y);
        let right = (sx + sw).min(monitor_rect.x + monitor_rect.width);
        let bottom = (sy + sh).min(monitor_rect.y + monitor_rect.height);

        let overlap_w = right - left;
        let overlap_h = bottom - top;

        overlap_w >= 120.0
            && overlap_h >= 80.0
            && sy >= monitor_rect.y - 24.0
            && sy <= monitor_rect.y + monitor_rect.height - 48.0
    }

    fn clamp_to_work_area(value: f64, min_value: f64, avail: f64) -> f64 {
        if avail <= 0.0 {
            return min_value;
        }
        if avail < min_value {
            avail.round()
        } else {
            value.clamp(min_value, avail).round()
        }
    }

    fn load_window_state(path: &Path) -> Option<PersistedWindowState> {
        let raw = fs::read_to_string(path).ok()?;
        let parsed: PersistedWindowState = serde_json::from_str(&raw).ok()?;
        if is_sane_size(parsed.width, parsed.height) {
            Some(parsed)
        } else {
            None
        }
    }

    fn persist_window_state(path: &Path, state: &PersistedWindowState) {
        if let Some(parent) = path.parent() {
            if let Err(err) = fs::create_dir_all(parent) {
                tracing::warn!(
                    "Failed to create window state parent dir '{}': {}",
                    parent.display(),
                    err
                );
                return;
            }
        }

        let payload = match serde_json::to_string_pretty(state) {
            Ok(json) => json,
            Err(err) => {
                tracing::warn!("Failed to serialize window state: {}", err);
                return;
            }
        };

        let tmp_path = path.with_extension("json.tmp");
        if fs::write(&tmp_path, &payload).is_ok() {
            if fs::rename(&tmp_path, path).is_ok() {
                return;
            }
            let _ = fs::remove_file(&tmp_path);
        }

        if let Err(err) = fs::write(path, payload) {
            tracing::warn!(
                "Failed to write window state file '{}': {}",
                path.display(),
                err
            );
        }
    }

    fn apply_first_launch_sizing(window: &WebviewWindow) -> PersistedWindowState {
        let monitor = window
            .current_monitor()
            .ok()
            .flatten()
            .or_else(|| window.primary_monitor().ok().flatten());

        let Some(monitor) = monitor else {
            let _ = window.center();
            return PersistedWindowState {
                width: 1600,
                height: 960,
                x: 0,
                y: 0,
                maximized: false,
            };
        };

        let wa = monitor_logical_work_area(&monitor);
        let avail_w = wa.width;
        let avail_h = wa.height;
        let work_x = wa.x;
        let work_y = wa.y;

        let (target_w, target_h) = if avail_w < 1360.0 {
            let w = clamp_to_work_area(avail_w * 0.92, MIN_WIDTH as f64, avail_w);
            let h = clamp_to_work_area(avail_h * 0.92, MIN_HEIGHT as f64, avail_h);
            (w, h)
        } else if avail_w < 1800.0 {
            let w = (avail_w * 0.88)
                .round()
                .max(MIN_WIDTH as f64)
                .min(avail_w - 24.0)
                .round();
            let h = (avail_h * 0.88)
                .round()
                .max(MIN_HEIGHT as f64)
                .min(avail_h - 24.0)
                .round();
            (w, h)
        } else {
            let max_w = (avail_w - 60.0).max(MIN_WIDTH as f64).min(avail_w);
            let max_h = (avail_h - 60.0).max(MIN_HEIGHT as f64).min(avail_h);
            let w = (avail_w * 0.80).clamp(1440.0, 1720.0).min(max_w).round();
            let h = (avail_h * 0.80).clamp(860.0, 1020.0).min(max_h).round();
            (w, h)
        };

        let target_x = (work_x + ((avail_w - target_w) / 2.0).max(0.0)).round();
        let target_y = (work_y + ((avail_h - target_h) / 2.0).max(0.0)).round();

        if window.is_maximized().unwrap_or(false) {
            let _ = window.unmaximize();
        }
        let _ = window.set_size(LogicalSize::new(target_w, target_h));
        let _ = window.set_position(LogicalPosition::new(target_x, target_y));

        PersistedWindowState {
            width: target_w as u32,
            height: target_h as u32,
            x: target_x as i32,
            y: target_y as i32,
            maximized: false,
        }
    }

    fn apply_saved_state(
        window: &WebviewWindow,
        saved: PersistedWindowState,
    ) -> PersistedWindowState {
        // Always launch in a comfortable centered normal window (never forced fullscreen).
        // If persisted geometry was polluted by a prior maximize/fullscreen rect, recompute cleanly.
        let monitors = window.available_monitors().unwrap_or_default();
        let matching_monitor = monitors
            .iter()
            .map(monitor_logical_work_area)
            .find(|rect| rect_has_usable_overlap(&saved, *rect));

        if let Some(wa) = matching_monitor {
            if is_near_fullscreen_rect(
                saved.width as f64,
                saved.height as f64,
                saved.x as f64,
                saved.y as f64,
                wa,
            ) {
                return apply_first_launch_sizing(window);
            }

            if window.is_maximized().unwrap_or(false) {
                let _ = window.unmaximize();
            }
            let _ = window.set_size(LogicalSize::new(saved.width as f64, saved.height as f64));
            let _ = window.set_position(LogicalPosition::new(saved.x as f64, saved.y as f64));
            return PersistedWindowState {
                maximized: false,
                ..saved
            };
        }

        apply_first_launch_sizing(window)
    }

    fn update_state_from_window(window: &WebviewWindow, state: &mut PersistedWindowState) -> bool {
        if window.is_minimized().unwrap_or(false) {
            return false;
        }

        let maximized = window.is_maximized().unwrap_or(false);
        state.maximized = maximized;

        if !maximized {
            let sf = safe_scale_factor(window.scale_factor().unwrap_or(1.0));
            let monitor_wa = window
                .current_monitor()
                .ok()
                .flatten()
                .or_else(|| window.primary_monitor().ok().flatten())
                .map(|m| monitor_logical_work_area(&m));

            let logical_size = window.inner_size().ok().and_then(|size| {
                if size.width > 0 && size.height > 0 {
                    let lw = (size.width as f64 / sf).round() as u32;
                    let lh = (size.height as f64 / sf).round() as u32;
                    if is_sane_size(lw, lh) {
                        Some((lw, lh))
                    } else {
                        None
                    }
                } else {
                    None
                }
            });

            let logical_pos = window.outer_position().ok().and_then(|pos| {
                let lx = (pos.x as f64 / sf).round() as i32;
                let ly = (pos.y as f64 / sf).round() as i32;
                // Guard against Windows minimized sentinel coordinates (-32000, -32000)
                if lx > -10000 && ly > -10000 {
                    Some((lx, ly))
                } else {
                    None
                }
            });

            if let (Some((lw, lh)), Some((lx, ly))) = (logical_size, logical_pos) {
                let is_fullscreen_like = monitor_wa
                    .map(|wa| is_near_fullscreen_rect(lw as f64, lh as f64, lx as f64, ly as f64, wa))
                    .unwrap_or(false);
                if !is_fullscreen_like {
                    state.width = lw;
                    state.height = lh;
                    state.x = lx;
                    state.y = ly;
                }
            }
        }

        true
    }

    pub fn apply_and_track_window_state(app: &tauri::App, default_data_dir: &Path) {
        let Some(window) = app.get_webview_window("main") else {
            return;
        };

        let state_path: PathBuf = default_data_dir.join(WINDOW_STATE_FILE);
        let initial_state = match load_window_state(&state_path) {
            Some(saved) => {
                let applied = apply_saved_state(&window, saved);
                persist_window_state(&state_path, &applied);
                applied
            }
            None => {
                let applied = apply_first_launch_sizing(&window);
                persist_window_state(&state_path, &applied);
                applied
            }
        };

        let tracker = Arc::new(Mutex::new(TrackerState {
            state: initial_state,
            last_saved: Instant::now(),
        }));

        let tracked_window = window.clone();
        let tracked_path = state_path;
        window.on_window_event(move |event| match event {
            WindowEvent::Moved(_) | WindowEvent::Resized(_) => {
                let snapshot = {
                    let Ok(mut guard) = tracker.lock() else {
                        return;
                    };
                    if !update_state_from_window(&tracked_window, &mut guard.state) {
                        return;
                    }
                    if guard.last_saved.elapsed() >= Duration::from_millis(SAVE_DEBOUNCE_MS) {
                        guard.last_saved = Instant::now();
                        Some(guard.state.clone())
                    } else {
                        None
                    }
                };
                if let Some(state) = snapshot {
                    persist_window_state(&tracked_path, &state);
                }
            }
            WindowEvent::CloseRequested { api, .. } => {
                if let Ok(mut guard) = tracker.lock() {
                    let _ = update_state_from_window(&tracked_window, &mut guard.state);
                    guard.last_saved = Instant::now();
                    let snapshot = guard.state.clone();
                    drop(guard);
                    persist_window_state(&tracked_path, &snapshot);
                }

                if let Some(tray) = tracked_window
                    .app_handle()
                    .try_state::<crate::tray::TrayController>()
                {
                    if tray.should_hide_on_close() {
                        api.prevent_close();
                        let _ = tracked_window.hide();
                    }
                }
            }
            _ => {}
        });
    }

    pub fn reset_window_state(
        app: &tauri::AppHandle,
        default_data_dir: &Path,
    ) -> Result<(), String> {
        let state_path = default_data_dir.join(WINDOW_STATE_FILE);
        if let Err(err) = fs::remove_file(&state_path) {
            if err.kind() != std::io::ErrorKind::NotFound {
                return Err(format!(
                    "Failed to remove persisted window state '{}': {err}",
                    state_path.display()
                ));
            }
        }

        let Some(window) = app.get_webview_window("main") else {
            return Err("Main window not found".into());
        };

        if window.is_minimized().unwrap_or(false) {
            let _ = window.unminimize();
        }
        if window.is_maximized().unwrap_or(false) {
            let _ = window.unmaximize();
        }
        let _ = apply_first_launch_sizing(&window);
        Ok(())
    }

    pub fn toggle_maximize_window(app: &tauri::AppHandle) -> Result<bool, String> {
        let Some(window) = app.get_webview_window("main") else {
            return Err("Main window not found".into());
        };

        let is_max = window.is_maximized().unwrap_or(false);
        if is_max {
            window
                .unmaximize()
                .map_err(|e| format!("Failed to unmaximize window: {e}"))?;
            if current_window_is_near_fullscreen(&window) {
                let _ = apply_first_launch_sizing(&window);
            }
            return Ok(false);
        }

        if current_window_is_near_fullscreen(&window) {
            let _ = apply_first_launch_sizing(&window);
            return Ok(false);
        }

        window
            .maximize()
            .map_err(|e| format!("Failed to maximize window: {e}"))?;
        Ok(true)
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub use desktop::{
    apply_and_track_window_state, is_launched_minimized, mark_main_window_shown,
    reset_window_state, reveal_main_window_if_allowed, toggle_maximize_window,
};
