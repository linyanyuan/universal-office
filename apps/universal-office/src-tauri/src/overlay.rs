use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;

use office_core::{AppError, AppResult};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use tauri::{AppHandle, Emitter};

#[cfg(not(any(target_os = "android", target_os = "ios")))]
use tauri::{LogicalPosition, LogicalSize, Manager, WebviewUrl, WebviewWindowBuilder, WindowEvent};

pub const EVENT_OVERLAY_EVENT: &str = "uoffice:overlay-event";
pub const EVENT_OVERLAY_PARAMS_UPDATED: &str = "uoffice:overlay-params-updated";
pub const EVENT_OVERLAY_CLOSED: &str = "uoffice:overlay-closed";

#[cfg(not(any(target_os = "android", target_os = "ios")))]
const MAX_OVERLAYS_PER_PLUGIN: usize = 2;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
const MAX_OVERLAYS_TOTAL: usize = 8;
const MAX_OVERLAY_TITLE_CHARS: usize = 120;
const MAX_OVERLAY_JSON_BYTES: usize = 64 * 1024;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
const MAX_OVERLAY_COORD: f64 = 16_384.0;

static NEXT_OVERLAY_NONCE: AtomicU64 = AtomicU64::new(1);

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayOpenRequest {
    pub plugin_id: String,
    pub id: String,
    pub view_id: String,
    #[serde(default)]
    pub title: Option<String>,
    pub width: f64,
    pub height: f64,
    #[serde(default)]
    pub x: Option<f64>,
    #[serde(default)]
    pub y: Option<f64>,
    #[serde(default)]
    pub always_on_top: Option<bool>,
    #[serde(default)]
    pub click_through: Option<bool>,
    #[serde(default)]
    pub skip_taskbar: Option<bool>,
    #[serde(default)]
    pub focusable: Option<bool>,
    #[serde(default)]
    pub params: Option<JsonValue>,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayBoundsInput {
    #[serde(default)]
    pub x: Option<f64>,
    #[serde(default)]
    pub y: Option<f64>,
    #[serde(default)]
    pub width: Option<f64>,
    #[serde(default)]
    pub height: Option<f64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OverlayWindowMeta {
    pub label: String,
    pub plugin_id: String,
    pub overlay_id: String,
    pub view_id: String,
    pub title: String,
    pub always_on_top: bool,
    pub click_through: bool,
    pub params: JsonValue,
}

#[derive(Debug, Clone)]
struct OverlayEntry {
    nonce: u64,
    meta: OverlayWindowMeta,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OverlayEventEnvelope {
    event: String,
    payload: JsonValue,
    source_window: String,
    plugin_id: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OverlayParamsUpdatedEnvelope {
    label: String,
    plugin_id: String,
    overlay_id: String,
    params: JsonValue,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct OverlayClosedEnvelope {
    label: String,
    plugin_id: String,
    overlay_id: String,
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
enum ReserveResult {
    Reserved(u64),
    AlreadyExists,
}

#[derive(Default)]
pub struct OverlayRegistry {
    windows: Mutex<HashMap<String, OverlayEntry>>,
}

impl OverlayRegistry {
    pub fn new() -> Self {
        Self::default()
    }

    pub fn get_meta(&self, label: &str) -> Option<OverlayWindowMeta> {
        self.windows
            .lock()
            .ok()
            .and_then(|m| m.get(label).map(|e| e.meta.clone()))
    }

    pub fn list_for_plugin(&self, plugin_id: &str) -> Vec<String> {
        self.windows
            .lock()
            .map(|m| {
                let mut ids: Vec<String> = m
                    .values()
                    .filter(|e| e.meta.plugin_id == plugin_id)
                    .map(|e| e.meta.overlay_id.clone())
                    .collect();
                ids.sort();
                ids
            })
            .unwrap_or_default()
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    fn reserve_slot(&self, meta: OverlayWindowMeta) -> AppResult<ReserveResult> {
        let mut guard = self
            .windows
            .lock()
            .map_err(|_| AppError::Internal("Overlay registry lock poisoned".into()))?;
        if guard.contains_key(&meta.label) {
            return Ok(ReserveResult::AlreadyExists);
        }
        let total = guard.len();
        let per_plugin = guard
            .values()
            .filter(|e| e.meta.plugin_id == meta.plugin_id)
            .count();
        if per_plugin >= MAX_OVERLAYS_PER_PLUGIN {
            return Err(AppError::PermissionDenied(format!(
                "插件 '{}' 最多同时打开 {} 个桌面浮窗",
                meta.plugin_id, MAX_OVERLAYS_PER_PLUGIN
            )));
        }
        if total >= MAX_OVERLAYS_TOTAL {
            return Err(AppError::PermissionDenied(format!(
                "当前最多同时打开 {} 个桌面浮窗，请先关闭部分浮窗",
                MAX_OVERLAYS_TOTAL
            )));
        }
        let nonce = NEXT_OVERLAY_NONCE.fetch_add(1, Ordering::Relaxed);
        guard.insert(meta.label.clone(), OverlayEntry { nonce, meta });
        Ok(ReserveResult::Reserved(nonce))
    }

    fn remove(&self, label: &str) -> Option<OverlayWindowMeta> {
        self.windows
            .lock()
            .ok()
            .and_then(|mut m| m.remove(label).map(|e| e.meta))
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    fn remove_if_nonce(&self, label: &str, expected_nonce: u64) -> Option<OverlayWindowMeta> {
        let mut guard = self.windows.lock().ok()?;
        let matches = guard
            .get(label)
            .map(|e| e.nonce == expected_nonce)
            .unwrap_or(false);
        if matches {
            guard.remove(label).map(|e| e.meta)
        } else {
            None
        }
    }

    fn update_params(&self, label: &str, params: JsonValue) -> Option<OverlayWindowMeta> {
        let mut guard = self.windows.lock().ok()?;
        let entry = guard.get_mut(label)?;
        entry.meta.params = params;
        Some(entry.meta.clone())
    }

    fn update_meta_on_reuse(
        &self,
        label: &str,
        view_id: String,
        title: String,
        always_on_top: bool,
        click_through: bool,
        params: JsonValue,
    ) -> Option<OverlayWindowMeta> {
        let mut guard = self.windows.lock().ok()?;
        let entry = guard.get_mut(label)?;
        entry.meta.view_id = view_id;
        entry.meta.title = title;
        entry.meta.always_on_top = always_on_top;
        entry.meta.click_through = click_through;
        entry.meta.params = params;
        Some(entry.meta.clone())
    }

    fn update_flags(&self, label: &str, always_on_top: Option<bool>, click_through: Option<bool>) {
        if let Ok(mut guard) = self.windows.lock() {
            if let Some(entry) = guard.get_mut(label) {
                if let Some(aot) = always_on_top {
                    entry.meta.always_on_top = aot;
                }
                if let Some(ct) = click_through {
                    entry.meta.click_through = ct;
                }
            }
        }
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    fn labels_for_plugin(&self, plugin_id: &str) -> Vec<String> {
        self.windows
            .lock()
            .map(|m| {
                m.values()
                    .filter(|e| e.meta.plugin_id == plugin_id)
                    .map(|e| e.meta.label.clone())
                    .collect()
            })
            .unwrap_or_default()
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    fn all_labels(&self) -> Vec<String> {
        self.windows
            .lock()
            .map(|m| m.keys().cloned().collect())
            .unwrap_or_default()
    }
}

pub fn validate_overlay_segment(raw: &str, field: &str) -> AppResult<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed.len() > 63 {
        return Err(AppError::Validation(format!(
            "Invalid overlay {field}: '{raw}' (expected 1-63 chars)"
        )));
    }
    if !trimmed
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-' | b'_'))
    {
        return Err(AppError::Validation(format!(
            "Invalid overlay {field}: '{raw}' (only ASCII letters, digits, '.', '-', '_' allowed)"
        )));
    }
    if trimmed.contains("..") {
        return Err(AppError::Validation(format!(
            "Invalid overlay {field}: '{raw}'"
        )));
    }
    Ok(trimmed.to_string())
}

pub fn build_overlay_label(plugin_id: &str, overlay_id: &str) -> AppResult<String> {
    let pid = validate_overlay_segment(plugin_id, "pluginId")?;
    let oid = validate_overlay_segment(overlay_id, "id")?;
    if oid.len() > 32 {
        return Err(AppError::Validation(format!(
            "Overlay id '{oid}' exceeds 32 characters"
        )));
    }
    // Tauri forbids dots in window labels. Escape '_' first, making the
    // mapping injective and keeping the '__' field separator unambiguous.
    let encode = |s: &str| s.replace('_', "_u").replace('.', "_d");
    Ok(format!("overlay__{}__{}", encode(&pid), encode(&oid)))
}

fn validate_json_size(val: &JsonValue, label: &str) -> AppResult<()> {
    let bytes = serde_json::to_vec(val)
        .map_err(|e| AppError::Validation(format!("Invalid overlay {label}: {e}")))?;
    if bytes.len() > MAX_OVERLAY_JSON_BYTES {
        return Err(AppError::Validation(format!(
            "Overlay {label} exceeds {} KB limit",
            MAX_OVERLAY_JSON_BYTES / 1024
        )));
    }
    Ok(())
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn clamp_dimension(val: f64, min_v: f64, max_v: f64, fallback: f64) -> f64 {
    if !val.is_finite() {
        return fallback;
    }
    val.clamp(min_v, max_v)
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn clamp_coord(val: f64) -> f64 {
    val.clamp(-MAX_OVERLAY_COORD, MAX_OVERLAY_COORD)
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn open_overlay(
    app: &AppHandle,
    registry: &OverlayRegistry,
    req: OverlayOpenRequest,
) -> AppResult<String> {
    let plugin_id = validate_overlay_segment(&req.plugin_id, "pluginId")?;
    let overlay_id = validate_overlay_segment(&req.id, "id")?;
    let label = build_overlay_label(&plugin_id, &overlay_id)?;
    let view_id = req.view_id.trim().to_string();
    if view_id.is_empty() || view_id.len() > 128 {
        return Err(AppError::Validation("Overlay viewId cannot be empty".into()));
    }

    // Resolve primary monitor logical work area for safe bounds clamping and default top-center placement
    let (work_x, work_y, work_w, work_h) = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| {
            let scale = m.scale_factor().max(0.5);
            let wa = m.work_area();
            (
                wa.position.x as f64 / scale,
                wa.position.y as f64 / scale,
                (wa.size.width as f64 / scale).max(640.0),
                (wa.size.height as f64 / scale).max(480.0),
            )
        })
        .unwrap_or((0.0, 0.0, 1440.0, 900.0));

    let width = clamp_dimension(req.width, 120.0, work_w.min(3840.0), 420.0);
    let height = clamp_dimension(req.height, 60.0, work_h.min(2160.0), 220.0);
    let pos_x = req
        .x
        .filter(|v| v.is_finite())
        .map(clamp_coord)
        .unwrap_or(work_x + ((work_w - width) / 2.0).max(0.0));
    let pos_y = req
        .y
        .filter(|v| v.is_finite())
        .map(clamp_coord)
        .unwrap_or(work_y + 16.0);

    let always_on_top = req.always_on_top.unwrap_or(true);
    let click_through = req.click_through.unwrap_or(false);
    let skip_taskbar = req.skip_taskbar.unwrap_or(true);
    let focusable = req.focusable.unwrap_or(false);
    let title: String = req
        .title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Universal Office Overlay")
        .chars()
        .take(MAX_OVERLAY_TITLE_CHARS)
        .collect();
    let params = req.params.unwrap_or(JsonValue::Object(Default::default()));
    validate_json_size(&params, "params")?;

    let meta = OverlayWindowMeta {
        label: label.clone(),
        plugin_id: plugin_id.clone(),
        overlay_id: overlay_id.clone(),
        view_id: view_id.clone(),
        title: title.clone(),
        always_on_top,
        click_through,
        params: params.clone(),
    };

    // Atomically reserve slot so concurrent async calls cannot exceed limits or clobber live metadata
    let nonce = match registry.reserve_slot(meta)? {
        ReserveResult::AlreadyExists => {
            if let Some(existing) = app.get_webview_window(&label) {
                let _ = existing.set_title(&title);
                let _ = existing.set_size(LogicalSize::new(width, height));
                let _ = existing.set_position(LogicalPosition::new(pos_x, pos_y));
                let _ = existing.set_always_on_top(always_on_top);
                let _ = existing.set_skip_taskbar(skip_taskbar);
                let _ = existing.set_focusable(focusable);
                let _ = existing.set_ignore_cursor_events(click_through);
                let _ = existing.show();
                if focusable {
                    let _ = existing.set_focus();
                }
                if let Some(updated) = registry.update_meta_on_reuse(
                    &label,
                    view_id,
                    title,
                    always_on_top,
                    click_through,
                    params,
                ) {
                    let _ = app.emit(
                        EVENT_OVERLAY_PARAMS_UPDATED,
                        OverlayParamsUpdatedEnvelope {
                            label: updated.label,
                            plugin_id: updated.plugin_id,
                            overlay_id: updated.overlay_id,
                            params: updated.params,
                        },
                    );
                }
                return Ok(label);
            }
            return Err(AppError::Internal(
                "Overlay window is currently initializing or closing, please retry".into(),
            ));
        }
        ReserveResult::Reserved(n) => n,
    };

    // Guard against stale native window still tearing down with the same label
    if let Some(stale) = app.get_webview_window(&label) {
        let _ = stale.close();
    }

    let app_url = format!("index.html?uoOverlay=1&label={label}");
    let builder = WebviewWindowBuilder::new(app, &label, WebviewUrl::App(app_url.into()))
        .title(&title)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .resizable(false)
        .skip_taskbar(skip_taskbar)
        .always_on_top(always_on_top)
        .focusable(focusable)
        .focused(focusable)
        .inner_size(width, height)
        .position(pos_x, pos_y)
        .visible(true);

    let win = match builder.build() {
        Ok(w) => w,
        Err(err) => {
            registry.remove_if_nonce(&label, nonce);
            return Err(AppError::Internal(format!(
                "Failed to create overlay window '{label}': {err}"
            )));
        }
    };

    if click_through {
        let _ = win.set_ignore_cursor_events(true);
    }

    let app_handle = app.clone();
    let label_for_event = label.clone();
    win.on_window_event(move |event| {
        if let WindowEvent::Destroyed = event {
            let removed = app_handle
                .try_state::<OverlayRegistry>()
                .and_then(|reg| reg.remove_if_nonce(&label_for_event, nonce));
            if let Some(meta) = removed {
                let _ = app_handle.emit(
                    EVENT_OVERLAY_CLOSED,
                    OverlayClosedEnvelope {
                        label: meta.label,
                        plugin_id: meta.plugin_id,
                        overlay_id: meta.overlay_id,
                    },
                );
            }
        }
    });

    Ok(label)
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn open_overlay(
    _app: &AppHandle,
    _registry: &OverlayRegistry,
    _req: OverlayOpenRequest,
) -> AppResult<String> {
    Err(AppError::Plugin("当前平台不支持桌面透明置顶浮窗".into()))
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
pub fn close_overlay(
    app: &AppHandle,
    registry: &OverlayRegistry,
    plugin_id: &str,
    overlay_id: &str,
) -> AppResult<()> {
    let label = build_overlay_label(plugin_id, overlay_id)?;
    let removed = registry.remove(&label);
    if let Some(win) = app.get_webview_window(&label) {
        let _ = win.close();
    }
    if let Some(meta) = removed {
        let _ = app.emit(
            EVENT_OVERLAY_CLOSED,
            OverlayClosedEnvelope {
                label: meta.label,
                plugin_id: meta.plugin_id,
                overlay_id: meta.overlay_id,
            },
        );
    }
    Ok(())
}

#[cfg(any(target_os = "android", target_os = "ios"))]
pub fn close_overlay(
    _app: &AppHandle,
    _registry: &OverlayRegistry,
    _plugin_id: &str,
    _overlay_id: &str,
) -> AppResult<()> {
    Ok(())
}

pub fn close_plugin_overlays(app: &AppHandle, plugin_id: &str) {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        if let Some(reg) = app.try_state::<OverlayRegistry>() {
            let labels = reg.labels_for_plugin(plugin_id);
            for label in labels {
                let removed = reg.remove(&label);
                if let Some(win) = app.get_webview_window(&label) {
                    let _ = win.close();
                }
                if let Some(meta) = removed {
                    let _ = app.emit(
                        EVENT_OVERLAY_CLOSED,
                        OverlayClosedEnvelope {
                            label: meta.label,
                            plugin_id: meta.plugin_id,
                            overlay_id: meta.overlay_id,
                        },
                    );
                }
            }
        }
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (app, plugin_id);
    }
}

pub fn close_all_overlays(app: &AppHandle) {
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        if let Some(reg) = app.try_state::<OverlayRegistry>() {
            let labels = reg.all_labels();
            for label in labels {
                let removed = reg.remove(&label);
                if let Some(win) = app.get_webview_window(&label) {
                    let _ = win.close();
                }
                if let Some(meta) = removed {
                    let _ = app.emit(
                        EVENT_OVERLAY_CLOSED,
                        OverlayClosedEnvelope {
                            label: meta.label,
                            plugin_id: meta.plugin_id,
                            overlay_id: meta.overlay_id,
                        },
                    );
                }
            }
        }
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = app;
    }
}

pub fn set_click_through(
    app: &AppHandle,
    registry: &OverlayRegistry,
    plugin_id: &str,
    overlay_id: &str,
    enabled: bool,
) -> AppResult<()> {
    let label = build_overlay_label(plugin_id, overlay_id)?;
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let Some(win) = app.get_webview_window(&label) else {
            return Err(AppError::NotFound(format!("Overlay window not found: {label}")));
        };
        win.set_ignore_cursor_events(enabled)
            .map_err(|e| AppError::Internal(format!("Failed to toggle click-through: {e}")))?;
        registry.update_flags(&label, None, Some(enabled));
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (app, registry, label, enabled);
    }
    Ok(())
}

pub fn set_always_on_top(
    app: &AppHandle,
    registry: &OverlayRegistry,
    plugin_id: &str,
    overlay_id: &str,
    enabled: bool,
) -> AppResult<()> {
    let label = build_overlay_label(plugin_id, overlay_id)?;
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let Some(win) = app.get_webview_window(&label) else {
            return Err(AppError::NotFound(format!("Overlay window not found: {label}")));
        };
        win.set_always_on_top(enabled)
            .map_err(|e| AppError::Internal(format!("Failed to toggle always-on-top: {e}")))?;
        registry.update_flags(&label, Some(enabled), None);
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (app, registry, label, enabled);
    }
    Ok(())
}

pub fn set_bounds(
    app: &AppHandle,
    plugin_id: &str,
    overlay_id: &str,
    bounds: OverlayBoundsInput,
) -> AppResult<()> {
    let label = build_overlay_label(plugin_id, overlay_id)?;
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let Some(win) = app.get_webview_window(&label) else {
            return Err(AppError::NotFound(format!("Overlay window not found: {label}")));
        };
        let scale = win
            .current_monitor()
            .ok()
            .flatten()
            .map(|m| m.scale_factor().max(0.5))
            .unwrap_or(1.0);
        if bounds.width.is_some() || bounds.height.is_some() {
            let cur = win.inner_size().ok().map(|s| s.to_logical::<f64>(scale));
            let cw = clamp_dimension(
                bounds.width.unwrap_or_else(|| cur.map(|c| c.width).unwrap_or(420.0)),
                120.0,
                3840.0,
                420.0,
            );
            let ch = clamp_dimension(
                bounds.height.unwrap_or_else(|| cur.map(|c| c.height).unwrap_or(220.0)),
                60.0,
                2160.0,
                220.0,
            );
            win.set_size(LogicalSize::new(cw, ch))
                .map_err(|e| AppError::Internal(format!("Failed to resize overlay: {e}")))?;
        }
        if bounds.x.is_some() || bounds.y.is_some() {
            let cur = win.outer_position().ok().map(|p| p.to_logical::<f64>(scale));
            let cx = clamp_coord(
                bounds
                    .x
                    .filter(|v| v.is_finite())
                    .unwrap_or_else(|| cur.map(|c| c.x).unwrap_or(0.0)),
            );
            let cy = clamp_coord(
                bounds
                    .y
                    .filter(|v| v.is_finite())
                    .unwrap_or_else(|| cur.map(|c| c.y).unwrap_or(0.0)),
            );
            win.set_position(LogicalPosition::new(cx, cy))
                .map_err(|e| AppError::Internal(format!("Failed to move overlay: {e}")))?;
        }
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (app, label, bounds);
    }
    Ok(())
}

pub fn start_dragging(app: &AppHandle, plugin_id: &str, overlay_id: &str) -> AppResult<()> {
    let label = build_overlay_label(plugin_id, overlay_id)?;
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let Some(win) = app.get_webview_window(&label) else {
            return Err(AppError::NotFound(format!("Overlay window not found: {label}")));
        };
        win.start_dragging()
            .map_err(|e| AppError::Internal(format!("Failed to start overlay drag: {e}")))?;
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (app, label);
    }
    Ok(())
}

pub fn update_params(
    app: &AppHandle,
    registry: &OverlayRegistry,
    plugin_id: &str,
    overlay_id: &str,
    params: JsonValue,
) -> AppResult<()> {
    validate_json_size(&params, "params")?;
    let label = build_overlay_label(plugin_id, overlay_id)?;
    let Some(updated) = registry.update_params(&label, params) else {
        return Err(AppError::NotFound(format!("Overlay window not found: {label}")));
    };
    app.emit(
        EVENT_OVERLAY_PARAMS_UPDATED,
        OverlayParamsUpdatedEnvelope {
            label: updated.label,
            plugin_id: updated.plugin_id,
            overlay_id: updated.overlay_id,
            params: updated.params,
        },
    )
    .map_err(|e| AppError::Internal(format!("Failed to emit overlay params update: {e}")))?;
    Ok(())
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
        return Err(AppError::Validation("Invalid overlay event name".into()));
    }
    validate_json_size(&payload, "event payload")?;
    app.emit(
        EVENT_OVERLAY_EVENT,
        OverlayEventEnvelope {
            event: trimmed.to_string(),
            payload,
            source_window,
            plugin_id,
        },
    )
    .map_err(|e| AppError::Internal(format!("Failed to broadcast overlay event: {e}")))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn overlay_label_is_tauri_safe_and_unambiguous() {
        let label = build_overlay_label("com.community.todo", "my_rope.v1").unwrap();
        assert!(label.starts_with("overlay__"));
        assert!(label
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_')));
        assert_ne!(
            build_overlay_label("a.b", "c").unwrap(),
            build_overlay_label("a_db", "c").unwrap()
        );
        assert_ne!(
            build_overlay_label("a__b", "c").unwrap(),
            build_overlay_label("a", "b__c").unwrap()
        );
    }

    #[test]
    fn overlay_label_validation_blocks_traversal_and_bad_chars() {
        assert_eq!(
            build_overlay_label("com.community.todo", "rope").unwrap(),
            "overlay__com_dcommunity_dtodo__rope"
        );
        assert!(build_overlay_label("com.bad/../evil", "rope").is_err());
        assert!(build_overlay_label("com.community.todo", "bad id").is_err());
        assert!(build_overlay_label("com.community.todo", "").is_err());
        assert!(build_overlay_label("com.community.todo", &"a".repeat(33)).is_err());
    }
}
