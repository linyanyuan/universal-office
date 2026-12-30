use std::collections::HashMap;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::collections::HashSet;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::path::PathBuf;
#[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::time::Duration;

use office_core::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use tauri::{AppHandle, Emitter};

#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri::window::Color;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri::{Manager, Monitor, WebviewUrl, WebviewWindowBuilder, WindowEvent};

pub const EVENT_PLUGIN_WINDOW_CLOSED: &str = "uoffice:plugin-window-closed";
pub const EVENT_PLUGIN_WINDOW_EVENT: &str = "uoffice:plugin-window-event";

#[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
pub const MAX_PLUGIN_WINDOWS_TOTAL: usize = 8;
pub const MAX_TITLE_CHARS: usize = 120;
pub const MAX_PARAMS_JSON_BYTES: usize = 64 * 1024;
#[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
const DEFAULT_WINDOW_WIDTH: f64 = 1160.0;
#[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
const DEFAULT_WINDOW_HEIGHT: f64 = 780.0;
#[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
const MIN_WINDOW_WIDTH: f64 = 760.0;
#[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
const MIN_WINDOW_HEIGHT: f64 = 560.0;
#[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
const CASCADE_OFFSET_STEP: f64 = 32.0;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
const SHOW_FALLBACK_DELAY_MS: u64 = 1500;
const PLUGIN_WINDOW_LABEL_PREFIX: &str = "pluginwin__";

#[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
static NEXT_PLUGIN_WINDOW_NONCE: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginWindowOpenRequest {
    pub plugin_id: String,
    #[serde(default)]
    pub view_id: Option<String>,
    #[serde(default)]
    pub title: Option<String>,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub params: Option<JsonValue>,
    #[serde(default)]
    pub background_color: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct PluginWindowMeta {
    pub label: String,
    pub plugin_id: String,
    pub view_id: String,
    pub title: String,
    pub icon: Option<String>,
    pub always_on_top: bool,
    pub params: JsonValue,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginWindowClosedEnvelope {
    pub label: String,
    pub plugin_id: String,
    pub dock_back: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginWindowEventEnvelope {
    pub event: String,
    pub payload: JsonValue,
    pub source_window: String,
    pub plugin_id: Option<String>,
}

#[derive(Debug, Clone)]
struct PluginWindowEntry {
    #[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
    nonce: u64,
    meta: PluginWindowMeta,
    #[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
    shown: bool,
}

#[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
#[derive(Debug, Clone, PartialEq)]
enum ReserveResult {
    Reserved { nonce: u64, existing_count: usize },
    AlreadyExists(PluginWindowMeta),
}

#[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
#[derive(Debug, Clone, Copy, PartialEq)]
struct LogicalRect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
#[derive(Debug, Clone, Copy, PartialEq)]
struct InitialWindowGeometry {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
    min_width: f64,
    min_height: f64,
}

#[derive(Default)]
pub struct PluginWindowRegistry {
    windows: Mutex<HashMap<String, PluginWindowEntry>>,
}

impl PluginWindowRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn get_meta(&self, label: &str) -> Option<PluginWindowMeta> {
        self.windows
            .lock()
            .ok()
            .and_then(|m| m.get(label).map(|e| e.meta.clone()))
    }

    pub fn list(&self) -> Vec<PluginWindowMeta> {
        self.windows
            .lock()
            .map(|m| {
                let mut items: Vec<PluginWindowMeta> =
                    m.values().map(|e| e.meta.clone()).collect();
                items.sort_by(|a, b| {
                    a.plugin_id
                        .cmp(&b.plugin_id)
                        .then_with(|| a.label.cmp(&b.label))
                });
                items
            })
            .unwrap_or_default()
    }

    #[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
    pub fn find_label_by_plugin(&self, plugin_id: &str) -> Option<String> {
        let trimmed = plugin_id.trim();
        self.windows.lock().ok().and_then(|m| {
            m.values()
                .find(|e| e.meta.plugin_id == trimmed)
                .map(|e| e.meta.label.clone())
        })
    }

    #[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
    pub fn mark_shown(&self, label: &str) -> bool {
        if let Ok(mut guard) = self.windows.lock() {
            if let Some(entry) = guard.get_mut(label) {
                if !entry.shown {
                    entry.shown = true;
                    return true;
                }
            }
        }
        false
    }

    #[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
    pub fn mark_shown_if_nonce(&self, label: &str, expected_nonce: u64) -> bool {
        if let Ok(mut guard) = self.windows.lock() {
            if let Some(entry) = guard.get_mut(label) {
                if entry.nonce == expected_nonce && !entry.shown {
                    entry.shown = true;
                    return true;
                }
            }
        }
        false
    }

    #[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
    pub fn set_always_on_top_state(&self, label: &str, always_on_top: bool) -> Option<bool> {
        let mut guard = self.windows.lock().ok()?;
        let entry = guard.get_mut(label)?;
        entry.meta.always_on_top = always_on_top;
        Some(always_on_top)
    }

    #[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
    fn reserve_slot(&self, meta: PluginWindowMeta) -> AppResult<ReserveResult> {
        let mut guard = self
            .windows
            .lock()
            .map_err(|_| AppError::Internal("Plugin window registry lock poisoned".into()))?;
        if let Some(existing) = guard.get(&meta.label) {
            return Ok(ReserveResult::AlreadyExists(existing.meta.clone()));
        }
        let existing_count = guard.len();
        if existing_count >= MAX_PLUGIN_WINDOWS_TOTAL {
            return Err(AppError::Validation(format!(
                "Maximum detached plugin windows ({MAX_PLUGIN_WINDOWS_TOTAL}) reached"
            )));
        }
        let nonce = NEXT_PLUGIN_WINDOW_NONCE.fetch_add(1, Ordering::Relaxed);
        guard.insert(
            meta.label.clone(),
            PluginWindowEntry {
                nonce,
                meta,
                shown: false,
            },
        );
        Ok(ReserveResult::Reserved {
            nonce,
            existing_count,
        })
    }

    #[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
    fn remove_if_nonce(&self, label: &str, nonce: u64) -> Option<PluginWindowMeta> {
        let mut guard = self.windows.lock().ok()?;
        if guard.get(label).map(|e| e.nonce) == Some(nonce) {
            guard.remove(label).map(|e| e.meta)
        } else {
            None
        }
    }

    #[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
    fn remove(&self, label: &str) -> Option<PluginWindowMeta> {
        let mut guard = self.windows.lock().ok()?;
        guard.remove(label).map(|e| e.meta)
    }

    #[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
    fn drain_all(&self) -> Vec<(String, PluginWindowMeta)> {
        self.windows
            .lock()
            .map(|mut m| m.drain().map(|(k, v)| (k, v.meta)).collect())
            .unwrap_or_default()
    }
}

pub fn validate_plugin_id(raw: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 63 {
        return Err(AppError::Validation(format!(
            "Invalid pluginId: '{raw}' (expected 1-63 chars)"
        )));
    }
    if !trimmed
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
    {
        return Err(AppError::Validation(format!(
            "Invalid pluginId: '{raw}' (only ASCII letters, digits, '.', '-', '_' allowed)"
        )));
    }
    if trimmed.contains("..") {
        return Err(AppError::Validation(format!("Invalid pluginId: '{raw}'")));
    }
    Ok(trimmed.to_string())
}

pub fn build_plugin_window_label(plugin_id: &str) -> AppResult<String> {
    let pid = validate_plugin_id(plugin_id)?;
    // Tauri forbids dots in window labels. Escape '_' before '.' so the mapping is injective.
    let encode = |s: &str| s.replace('_', "_u").replace('.', "_d");
    Ok(format!("{PLUGIN_WINDOW_LABEL_PREFIX}{}", encode(&pid)))
}

#[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
fn encode_url_param(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    for byte in raw.bytes() {
        if byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~') {
            out.push(byte as char);
        } else {
            out.push_str(&format!("%{:02X}", byte));
        }
    }
    out
}

#[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
fn parse_hex_rgb(raw: Option<&str>) -> (u8, u8, u8) {
    let Some(trimmed) = raw.map(str::trim) else {
        return (255, 255, 255);
    };
    let Some(hex) = trimmed.strip_prefix('#') else {
        return (255, 255, 255);
    };
    if hex.len() != 6 || !hex.is_ascii() {
        return (255, 255, 255);
    }
    let Ok(r) = u8::from_str_radix(&hex[0..2], 16) else {
        return (255, 255, 255);
    };
    let Ok(g) = u8::from_str_radix(&hex[2..4], 16) else {
        return (255, 255, 255);
    };
    let Ok(b) = u8::from_str_radix(&hex[4..6], 16) else {
        return (255, 255, 255);
    };
    (r, g, b)
}

fn validate_json_size(val: &JsonValue, field: &str) -> AppResult<()> {
    let bytes = serde_json::to_vec(val)
        .map_err(|e| AppError::Validation(format!("Invalid plugin window {field}: {e}")))?;
    if bytes.len() > MAX_PARAMS_JSON_BYTES {
        return Err(AppError::Validation(format!(
            "Plugin window {field} exceeds {} KB limit",
            MAX_PARAMS_JSON_BYTES / 1024
        )));
    }
    Ok(())
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn monitor_logical_work_area(monitor: &Monitor) -> LogicalRect {
    let sf = monitor.scale_factor();
    let scale = if sf.is_finite() && sf > 0.0 { sf } else { 1.0 };
    let wa = monitor.work_area();
    LogicalRect {
        x: wa.position.x as f64 / scale,
        y: wa.position.y as f64 / scale,
        width: (wa.size.width as f64 / scale).max(320.0),
        height: (wa.size.height as f64 / scale).max(240.0),
    }
}

#[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
fn compute_initial_geometry(
    work_area: LogicalRect,
    main_pos: Option<(f64, f64)>,
    existing_count: usize,
) -> InitialWindowGeometry {
    let wa_w = work_area.width.max(320.0);
    let wa_h = work_area.height.max(240.0);

    let min_w = MIN_WINDOW_WIDTH.min(wa_w).round();
    let min_h = MIN_WINDOW_HEIGHT.min(wa_h).round();
    let max_w = (wa_w - 40.0).max(min_w).min(wa_w);
    let max_h = (wa_h - 40.0).max(min_h).min(wa_h);

    let width = DEFAULT_WINDOW_WIDTH.clamp(min_w, max_w).round();
    let height = DEFAULT_WINDOW_HEIGHT.clamp(min_h, max_h).round();

    let cascade = CASCADE_OFFSET_STEP * (existing_count + 1) as f64;
    let valid_main_pos = main_pos.filter(|(mx, my)| {
        mx.is_finite()
            && my.is_finite()
            && *mx > -10_000.0
            && *my > -10_000.0
            && *mx >= work_area.x - 120.0
            && *mx <= work_area.x + wa_w
            && *my >= work_area.y - 120.0
            && *my <= work_area.y + wa_h
    });

    let (raw_x, raw_y) = match valid_main_pos {
        Some((mx, my)) => (mx + cascade, my + cascade),
        None => {
            let centered_x = work_area.x + ((wa_w - width) / 2.0).max(0.0);
            let centered_y = work_area.y + ((wa_h - height) / 2.0).max(0.0);
            let fallback_cascade = CASCADE_OFFSET_STEP * (existing_count as f64);
            (centered_x + fallback_cascade, centered_y + fallback_cascade)
        }
    };

    let max_x = (work_area.x + wa_w - width).max(work_area.x);
    let max_y = (work_area.y + wa_h - height).max(work_area.y);
    let x = raw_x.clamp(work_area.x, max_x).round();
    let y = raw_y.clamp(work_area.y, max_y).round();

    InitialWindowGeometry {
        x,
        y,
        width,
        height,
        min_width: min_w,
        min_height: min_h,
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn show_plugin_window_internal(app: &AppHandle, label: &str, expected_nonce: u64) {
    let should_show = app
        .try_state::<PluginWindowRegistry>()
        .map(|reg| reg.mark_shown_if_nonce(label, expected_nonce))
        .unwrap_or(false);
    if !should_show {
        return;
    }
    if let Some(win) = app.get_webview_window(label) {
        if win.is_minimized().unwrap_or(false) {
            let _ = win.unminimize();
        }
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn open_plugin_window(
    app: &AppHandle,
    registry: &PluginWindowRegistry,
    req: PluginWindowOpenRequest,
) -> AppResult<PluginWindowMeta> {
    let plugin_id = validate_plugin_id(&req.plugin_id)?;
    let label = build_plugin_window_label(&plugin_id)?;

    let view_id = req
        .view_id
        .as_deref()
        .map(str::trim)
        .unwrap_or("")
        .to_string();
    if view_id.len() > 128 {
        return Err(AppError::Validation(
            "Plugin window viewId exceeds 128 characters".into(),
        ));
    }

    let title: String = req
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or(&plugin_id)
        .chars()
        .take(MAX_TITLE_CHARS)
        .collect();

    let icon = req
        .icon
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.chars().take(128).collect());

    let params = req.params.unwrap_or(JsonValue::Object(Default::default()));
    validate_json_size(&params, "params")?;

    let (bg_r, bg_g, bg_b) = parse_hex_rgb(req.background_color.as_deref());
    let bg_color = Color(bg_r, bg_g, bg_b, 255);

    let meta = PluginWindowMeta {
        label: label.clone(),
        plugin_id: plugin_id.clone(),
        view_id,
        title: title.clone(),
        icon,
        always_on_top: false,
        params,
    };

    let (nonce, existing_count) = match registry.reserve_slot(meta.clone())? {
        ReserveResult::AlreadyExists(existing_meta) => {
            if let Some(existing) = app.get_webview_window(&label) {
                if existing.is_minimized().unwrap_or(false) {
                    let _ = existing.unminimize();
                }
                let _ = existing.show();
                let _ = existing.set_focus();
                registry.mark_shown(&label);
                return Ok(existing_meta);
            }
            return Err(AppError::Internal(
                "Plugin window is currently initializing or closing, please retry".into(),
            ));
        }
        ReserveResult::Reserved {
            nonce,
            existing_count,
        } => (nonce, existing_count),
    };

    if let Some(stale) = app.get_webview_window(&label) {
        let _ = stale.destroy();
    }

    let main_window = app.get_webview_window("main");
    let work_area = main_window
        .as_ref()
        .and_then(|w| w.current_monitor().ok().flatten())
        .or_else(|| {
            main_window
                .as_ref()
                .and_then(|w| w.primary_monitor().ok().flatten())
        })
        .or_else(|| app.primary_monitor().ok().flatten())
        .map(|m| monitor_logical_work_area(&m))
        .unwrap_or(LogicalRect {
            x: 0.0,
            y: 0.0,
            width: 1440.0,
            height: 900.0,
        });

    let main_pos = main_window.as_ref().and_then(|w| {
        if w.is_minimized().unwrap_or(false) || !w.is_visible().unwrap_or(true) {
            return None;
        }
        let sf = w.scale_factor().unwrap_or(1.0);
        let scale = if sf.is_finite() && sf > 0.0 { sf } else { 1.0 };
        let pos = w.outer_position().ok()?;
        Some((pos.x as f64 / scale, pos.y as f64 / scale))
    });

    let geom = compute_initial_geometry(work_area, main_pos, existing_count);

    let app_url = format!(
        "index.html?uoPluginWindow=1&label={}&pluginId={}",
        label,
        encode_url_param(&plugin_id)
    );
    let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(PathBuf::from(app_url)))
        .title(&title)
        .inner_size(geom.width, geom.height)
        .min_inner_size(geom.min_width, geom.min_height)
        .position(geom.x, geom.y)
        .decorations(false)
        .transparent(false)
        .resizable(true)
        .visible(false)
        .background_color(bg_color);

    let win = match builder.build() {
        Ok(w) => w,
        Err(err) => {
            registry.remove_if_nonce(&label, nonce);
            return Err(AppError::Internal(format!(
                "Failed to create plugin window '{label}': {err}"
            )));
        }
    };

    let app_handle = app.clone();
    let label_for_event = label.clone();
    win.on_window_event(move |event| match event {
        WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) => {
            if let Some(core) = app_handle.try_state::<office_core::OfficeCore>() {
                if let Err(err) = core.register_dropped_paths(paths) {
                    tracing::warn!(
                        "Failed to register dropped file paths in plugin window '{}': {}",
                        label_for_event,
                        err
                    );
                }
            }
        }
        WindowEvent::Destroyed => {
            let removed = app_handle
                .try_state::<PluginWindowRegistry>()
                .and_then(|reg| reg.remove_if_nonce(&label_for_event, nonce));
            if let Some(closed_meta) = removed {
                let _ = app_handle.emit(
                    EVENT_PLUGIN_WINDOW_CLOSED,
                    PluginWindowClosedEnvelope {
                        label: closed_meta.label,
                        plugin_id: closed_meta.plugin_id,
                        dock_back: false,
                    },
                );
            }
        }
        _ => {}
    });

    let fallback_app = app.clone();
    let fallback_label = label.clone();
    std::thread::spawn(move || {
        std::thread::sleep(Duration::from_millis(SHOW_FALLBACK_DELAY_MS));
        show_plugin_window_internal(&fallback_app, &fallback_label, nonce);
    });

    Ok(meta)
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn open_plugin_window(
    _app: &AppHandle,
    _registry: &PluginWindowRegistry,
    _req: PluginWindowOpenRequest,
) -> AppResult<PluginWindowMeta> {
    Err(AppError::Validation(
        "Detached plugin windows are only supported on desktop".into(),
    ))
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn show_plugin_window(
    app: &AppHandle,
    registry: &PluginWindowRegistry,
    label: &str,
) -> AppResult<()> {
    if !label.starts_with(PLUGIN_WINDOW_LABEL_PREFIX) {
        return Err(AppError::Validation(format!(
            "Invalid plugin window label: '{label}'"
        )));
    }
    if registry.mark_shown(label) {
        if let Some(win) = app.get_webview_window(label) {
            if win.is_minimized().unwrap_or(false) {
                let _ = win.unminimize();
            }
            let _ = win.show();
            let _ = win.set_focus();
        }
    }
    Ok(())
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn show_plugin_window(
    _app: &AppHandle,
    _registry: &PluginWindowRegistry,
    _label: &str,
) -> AppResult<()> {
    Ok(())
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn focus_plugin_window(
    app: &AppHandle,
    registry: &PluginWindowRegistry,
    plugin_id: &str,
) -> AppResult<bool> {
    let pid = validate_plugin_id(plugin_id)?;
    let label = registry
        .find_label_by_plugin(&pid)
        .unwrap_or_else(|| build_plugin_window_label(&pid).unwrap_or_default());
    if label.is_empty() {
        return Ok(false);
    }
    if let Some(win) = app.get_webview_window(&label) {
        if win.is_minimized().unwrap_or(false) {
            let _ = win.unminimize();
        }
        let _ = win.show();
        let _ = win.set_focus();
        registry.mark_shown(&label);
        return Ok(true);
    }
    if let Some(meta) = registry.remove(&label) {
        let _ = app.emit(
            EVENT_PLUGIN_WINDOW_CLOSED,
            PluginWindowClosedEnvelope {
                label: meta.label,
                plugin_id: meta.plugin_id,
                dock_back: false,
            },
        );
    }
    Ok(false)
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn focus_plugin_window(
    _app: &AppHandle,
    _registry: &PluginWindowRegistry,
    _plugin_id: &str,
) -> AppResult<bool> {
    Ok(false)
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn close_plugin_window(
    app: &AppHandle,
    registry: &PluginWindowRegistry,
    plugin_id: &str,
    dock_back: bool,
) -> AppResult<bool> {
    let pid = validate_plugin_id(plugin_id)?;
    let label = build_plugin_window_label(&pid)?;
    let removed = registry.remove(&label);

    let had_native_window = if let Some(win) = app.get_webview_window(&label) {
        if let Err(err) = win.destroy() {
            tracing::warn!("Failed to destroy plugin window '{}': {}", label, err);
        }
        true
    } else {
        false
    };

    if let Some(meta) = removed {
        let _ = app.emit(
            EVENT_PLUGIN_WINDOW_CLOSED,
            PluginWindowClosedEnvelope {
                label: meta.label,
                plugin_id: meta.plugin_id,
                dock_back,
            },
        );
        return Ok(true);
    }

    Ok(had_native_window)
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn close_plugin_window(
    _app: &AppHandle,
    _registry: &PluginWindowRegistry,
    _plugin_id: &str,
    _dock_back: bool,
) -> AppResult<bool> {
    Ok(false)
}

pub fn close_all_plugin_windows(app: &AppHandle) {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let mut labels_to_destroy: HashSet<String> = HashSet::new();
        let mut removed_metas: Vec<PluginWindowMeta> = Vec::new();

        if let Some(reg) = app.try_state::<PluginWindowRegistry>() {
            for (label, meta) in reg.drain_all() {
                labels_to_destroy.insert(label);
                removed_metas.push(meta);
            }
        }

        for (label, _win) in app.webview_windows() {
            if label.starts_with(PLUGIN_WINDOW_LABEL_PREFIX) {
                labels_to_destroy.insert(label);
            }
        }

        for label in labels_to_destroy {
            if let Some(win) = app.get_webview_window(&label) {
                let _ = win.destroy();
            }
        }

        for meta in removed_metas {
            let _ = app.emit(
                EVENT_PLUGIN_WINDOW_CLOSED,
                PluginWindowClosedEnvelope {
                    label: meta.label,
                    plugin_id: meta.plugin_id,
                    dock_back: false,
                },
            );
        }
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = app;
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn set_plugin_window_always_on_top(
    app: &AppHandle,
    registry: &PluginWindowRegistry,
    label: &str,
    always_on_top: bool,
) -> AppResult<bool> {
    if !label.starts_with(PLUGIN_WINDOW_LABEL_PREFIX) {
        return Err(AppError::Validation(format!(
            "Invalid plugin window label: '{label}'"
        )));
    }
    let Some(win) = app.get_webview_window(label) else {
        return Err(AppError::NotFound(format!(
            "Plugin window not found: {label}"
        )));
    };
    win.set_always_on_top(always_on_top).map_err(|e| {
        AppError::Internal(format!("Failed to toggle plugin window always-on-top: {e}"))
    })?;
    registry.set_always_on_top_state(label, always_on_top);
    Ok(always_on_top)
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn set_plugin_window_always_on_top(
    _app: &AppHandle,
    _registry: &PluginWindowRegistry,
    _label: &str,
    _always_on_top: bool,
) -> AppResult<bool> {
    Ok(false)
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn toggle_maximize_plugin_window(app: &AppHandle, label: &str) -> AppResult<bool> {
    if !label.starts_with(PLUGIN_WINDOW_LABEL_PREFIX) {
        return Err(AppError::Validation(format!(
            "Invalid plugin window label: '{label}'"
        )));
    }
    let Some(win) = app.get_webview_window(label) else {
        return Err(AppError::NotFound(format!(
            "Plugin window not found: {label}"
        )));
    };
    let is_max = win.is_maximized().unwrap_or(false);
    if is_max {
        win.unmaximize().map_err(|e| {
            AppError::Internal(format!("Failed to unmaximize plugin window: {e}"))
        })?;
        Ok(false)
    } else {
        win.maximize().map_err(|e| {
            AppError::Internal(format!("Failed to maximize plugin window: {e}"))
        })?;
        Ok(true)
    }
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn toggle_maximize_plugin_window(_app: &AppHandle, _label: &str) -> AppResult<bool> {
    Ok(false)
}

pub fn broadcast_event(
    app: &AppHandle,
    event: String,
    payload: JsonValue,
    source_window: String,
    plugin_id: Option<String>,
) -> AppResult<()> {
    let trimmed = event.trim();
    if trimmed.is_empty() || trimmed.len() > 128 {
        return Err(AppError::Validation(
            "Invalid plugin window event name".into(),
        ));
    }
    validate_json_size(&payload, "event payload")?;
    app.emit(
        EVENT_PLUGIN_WINDOW_EVENT,
        PluginWindowEventEnvelope {
            event: trimmed.to_string(),
            payload,
            source_window,
            plugin_id,
        },
    )
    .map_err(|e| AppError::Internal(format!("Failed to broadcast plugin window event: {e}")))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_meta(plugin_id: &str) -> PluginWindowMeta {
        let label = build_plugin_window_label(plugin_id).unwrap();
        PluginWindowMeta {
            label,
            plugin_id: plugin_id.to_string(),
            view_id: "main".to_string(),
            title: format!("Title {plugin_id}"),
            icon: Some("FileText".to_string()),
            always_on_top: false,
            params: JsonValue::Object(Default::default()),
        }
    }

    #[test]
    fn plugin_window_label_is_injective_and_tauri_safe() {
        let label = build_plugin_window_label("com.uoffice.notes").unwrap();
        assert_eq!(label, "pluginwin__com_duoffice_dnotes");
        assert!(label.starts_with(PLUGIN_WINDOW_LABEL_PREFIX));
        assert!(!label.contains('.'));
        assert!(label
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_')));

        // Injectivity checks against delimiter collisions
        assert_ne!(
            build_plugin_window_label("a.b").unwrap(),
            build_plugin_window_label("a_db").unwrap()
        );
        assert_ne!(
            build_plugin_window_label("a_b").unwrap(),
            build_plugin_window_label("a_ub").unwrap()
        );
        assert_ne!(
            build_plugin_window_label("com.foo_bar").unwrap(),
            build_plugin_window_label("com_dfoo_ubar").unwrap()
        );
    }

    #[test]
    fn plugin_id_validation_rejects_invalid_inputs() {
        assert!(validate_plugin_id("").is_err());
        assert!(validate_plugin_id("   ").is_err());
        assert!(validate_plugin_id("com..evil").is_err());
        assert!(validate_plugin_id("com.bad/../evil").is_err());
        assert!(validate_plugin_id("has space").is_err());
        assert!(validate_plugin_id("中文插件").is_err());
        assert!(validate_plugin_id(&"a".repeat(64)).is_err());
        assert_eq!(
            validate_plugin_id("  com.uoffice.ledger-v2_beta  ").unwrap(),
            "com.uoffice.ledger-v2_beta"
        );
    }

    #[test]
    fn parse_hex_rgb_parses_valid_and_falls_back_to_white() {
        assert_eq!(parse_hex_rgb(Some("#1a2B3c")), (0x1a, 0x2b, 0x3c));
        assert_eq!(parse_hex_rgb(Some("  #000000  ")), (0, 0, 0));
        assert_eq!(parse_hex_rgb(Some("#F8FAFC")), (248, 250, 252));
        assert_eq!(parse_hex_rgb(None), (255, 255, 255));
        assert_eq!(parse_hex_rgb(Some("#fff")), (255, 255, 255));
        assert_eq!(parse_hex_rgb(Some("112233")), (255, 255, 255));
        assert_eq!(parse_hex_rgb(Some("#GGGGGG")), (255, 255, 255));
        assert_eq!(parse_hex_rgb(Some("#11223344")), (255, 255, 255));
    }

    #[test]
    fn encode_url_param_preserves_unreserved_and_escapes_others() {
        assert_eq!(encode_url_param("com.uoffice.notes-1_0"), "com.uoffice.notes-1_0");
        assert_eq!(encode_url_param("a b&c=d"), "a%20b%26c%3Dd");
    }

    #[test]
    fn compute_initial_geometry_cascades_and_clamps_to_work_area() {
        let standard = LogicalRect {
            x: 0.0,
            y: 0.0,
            width: 1920.0,
            height: 1040.0,
        };
        let g0 = compute_initial_geometry(standard, Some((100.0, 80.0)), 0);
        assert_eq!(g0.width, 1160.0);
        assert_eq!(g0.height, 780.0);
        assert_eq!(g0.min_width, 760.0);
        assert_eq!(g0.min_height, 560.0);
        assert_eq!(g0.x, 132.0);
        assert_eq!(g0.y, 112.0);

        let g2 = compute_initial_geometry(standard, Some((100.0, 80.0)), 2);
        assert_eq!(g2.x, 196.0);
        assert_eq!(g2.y, 176.0);

        // Near bottom-right edge clamps strictly inside work area
        let edge = compute_initial_geometry(standard, Some((1000.0, 600.0)), 0);
        assert_eq!(edge.x, 1920.0 - 1160.0);
        assert_eq!(edge.y, 1040.0 - 780.0);

        // Small monitor clamps default size to work_area - 40
        let small = LogicalRect {
            x: 0.0,
            y: 0.0,
            width: 1024.0,
            height: 640.0,
        };
        let gs = compute_initial_geometry(small, None, 0);
        assert_eq!(gs.width, 984.0);
        assert_eq!(gs.height, 600.0);
        assert_eq!(gs.min_width, 760.0);
        assert_eq!(gs.min_height, 560.0);
        assert_eq!(gs.x, 20.0);
        assert_eq!(gs.y, 20.0);

        // Tiny monitor clamps min size to work area as well
        let tiny = LogicalRect {
            x: 10.0,
            y: 20.0,
            width: 700.0,
            height: 500.0,
        };
        let gt = compute_initial_geometry(tiny, Some((-32000.0, -32000.0)), 0);
        assert_eq!(gt.width, 700.0);
        assert_eq!(gt.height, 500.0);
        assert_eq!(gt.min_width, 700.0);
        assert_eq!(gt.min_height, 500.0);
        assert_eq!(gt.x, 10.0);
        assert_eq!(gt.y, 20.0);
    }

    #[test]
    fn registry_enforces_limits_uniqueness_atomic_remove_and_nonce_guards() {
        let reg = PluginWindowRegistry::new();

        let mut nonces = Vec::new();
        for i in 0..MAX_PLUGIN_WINDOWS_TOTAL {
            let meta = make_meta(&format!("com.test.p{i}"));
            match reg.reserve_slot(meta).unwrap() {
                ReserveResult::Reserved {
                    nonce,
                    existing_count,
                } => {
                    assert_eq!(existing_count, i);
                    nonces.push(nonce);
                }
                ReserveResult::AlreadyExists(_) => panic!("expected fresh slot"),
            }
        }

        // Duplicate plugin reuses existing meta even when at max capacity
        let dup = make_meta("com.test.p0");
        match reg.reserve_slot(dup.clone()).unwrap() {
            ReserveResult::AlreadyExists(existing) => assert_eq!(existing.plugin_id, dup.plugin_id),
            ReserveResult::Reserved { .. } => panic!("expected existing slot"),
        }

        // 9th distinct plugin must be rejected
        assert!(reg.reserve_slot(make_meta("com.test.overflow")).is_err());

        let label0 = build_plugin_window_label("com.test.p0").unwrap();
        assert_eq!(reg.find_label_by_plugin("com.test.p0"), Some(label0.clone()));

        // Nonce-guarded fallback reveal rejects stale/wrong nonces without flipping shown
        assert!(!reg.mark_shown_if_nonce(&label0, nonces[0] + 999));
        assert!(reg.mark_shown_if_nonce(&label0, nonces[0]));
        assert!(!reg.mark_shown_if_nonce(&label0, nonces[0])); // Idempotent
        assert!(!reg.mark_shown(&label0)); // Already shown

        assert_eq!(reg.set_always_on_top_state(&label0, true), Some(true));
        assert!(reg.get_meta(&label0).unwrap().always_on_top);

        // Wrong nonce must not remove entry
        assert!(reg.remove_if_nonce(&label0, nonces[0] + 999).is_none());
        assert!(reg.get_meta(&label0).is_some());

        // Atomic remove removes entry immediately and makes subsequent remove_if_nonce a no-op
        let removed_meta = reg.remove(&label0).unwrap();
        assert_eq!(removed_meta.plugin_id, "com.test.p0");
        assert!(reg.remove(&label0).is_none());
        assert!(reg.remove_if_nonce(&label0, nonces[0]).is_none());
        assert!(reg.get_meta(&label0).is_none());

        // Reopen with a fresh nonce: stale timer nonce must NOT reveal the new window
        let new_nonce = match reg.reserve_slot(make_meta("com.test.p0")).unwrap() {
            ReserveResult::Reserved { nonce, .. } => nonce,
            ReserveResult::AlreadyExists(_) => panic!("expected fresh reopened slot"),
        };
        assert_ne!(new_nonce, nonces[0]);
        assert!(!reg.mark_shown_if_nonce(&label0, nonces[0]));
        assert!(reg.mark_shown_if_nonce(&label0, new_nonce));

        // Matching nonce removes the reopened entry cleanly
        let removed_reopened = reg.remove_if_nonce(&label0, new_nonce).unwrap();
        assert_eq!(removed_reopened.plugin_id, "com.test.p0");
        assert!(reg.get_meta(&label0).is_none());

        // Deterministic sorted list
        let listed = reg.list();
        assert_eq!(listed.len(), MAX_PLUGIN_WINDOWS_TOTAL - 1);
        assert_eq!(listed[0].plugin_id, "com.test.p1");

        // drain_all empties remaining entries atomically
        let drained = reg.drain_all();
        assert_eq!(drained.len(), MAX_PLUGIN_WINDOWS_TOTAL - 1);
        assert!(reg.list().is_empty());
    }

    #[test]
    fn validate_json_size_enforces_64kb_limit() {
        let ok = serde_json::json!({ "hello": "world" });
        assert!(validate_json_size(&ok, "params").is_ok());

        let too_big = serde_json::json!({ "blob": "x".repeat(MAX_PARAMS_JSON_BYTES + 1) });
        assert!(validate_json_size(&too_big, "params").is_err());
    }
}
