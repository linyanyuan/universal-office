use std::collections::HashMap;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::sync::atomic::AtomicBool;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Mutex;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
use std::time::Duration;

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
const MAX_OVERLAY_COORD: f64 = 16_384.0;
const MAX_HIT_REGIONS: usize = 64;
const MAX_HIT_REGION_SIZE: f64 = 8_192.0;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
const HIT_REGION_PADDING_LOGICAL: f64 = 4.0;
#[cfg(not(any(target_os = "android", target_os = "ios")))]
const HIT_TEST_POLL_INTERVAL_MS: u64 = 16;

static NEXT_OVERLAY_NONCE: AtomicU64 = AtomicU64::new(1);

#[cfg(target_os = "windows")]
mod win_mouse {
    #[repr(C)]
    struct Point {
        x: i32,
        y: i32,
    }

    #[link(name = "user32")]
    extern "system" {
        fn GetCursorPos(lp_point: *mut Point) -> i32;
        fn GetAsyncKeyState(v_key: i32) -> i16;
    }

    const VK_LBUTTON: i32 = 0x01;
    const VK_RBUTTON: i32 = 0x02;
    const VK_MBUTTON: i32 = 0x04;

    pub fn cursor_pos() -> Option<(f64, f64)> {
        let mut pt = Point { x: 0, y: 0 };
        let ok = unsafe { GetCursorPos(&mut pt) };
        if ok != 0 {
            Some((pt.x as f64, pt.y as f64))
        } else {
            None
        }
    }

    pub fn any_mouse_button_down() -> bool {
        unsafe {
            (GetAsyncKeyState(VK_LBUTTON) as u16 & 0x8000) != 0
                || (GetAsyncKeyState(VK_RBUTTON) as u16 & 0x8000) != 0
                || (GetAsyncKeyState(VK_MBUTTON) as u16 & 0x8000) != 0
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct OverlayHitRegion {
    pub x: f64,
    pub y: f64,
    pub width: f64,
    pub height: f64,
}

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
    pub selective_click_through: Option<bool>,
    #[serde(default)]
    pub hit_regions: Option<Vec<OverlayHitRegion>>,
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

#[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
#[derive(Debug, Clone, Copy, PartialEq)]
struct OverlayNativeBounds {
    phys_x: f64,
    phys_y: f64,
    phys_w: f64,
    phys_h: f64,
    scale: f64,
}

#[derive(Debug, Clone)]
struct OverlayEntry {
    nonce: u64,
    meta: OverlayWindowMeta,
    hit_regions: Option<Vec<OverlayHitRegion>>,
    applied_ignore: bool,
    #[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
    bounds: Option<OverlayNativeBounds>,
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
#[derive(Debug, Clone)]
struct SelectiveWindowSnapshot {
    label: String,
    nonce: u64,
    bounds: Option<OverlayNativeBounds>,
    hit_regions: Vec<OverlayHitRegion>,
    applied_ignore: bool,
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
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    poller_running: AtomicBool,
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
    fn reserve_slot(
        &self,
        meta: OverlayWindowMeta,
        hit_regions: Option<Vec<OverlayHitRegion>>,
        applied_ignore: bool,
    ) -> AppResult<ReserveResult> {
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
        guard.insert(
            meta.label.clone(),
            OverlayEntry {
                nonce,
                meta,
                hit_regions,
                applied_ignore,
                bounds: None,
            },
        );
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

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    fn update_meta_on_reuse(
        &self,
        label: &str,
        view_id: String,
        title: String,
        always_on_top: bool,
        click_through: bool,
        explicit_hit_regions: Option<Vec<OverlayHitRegion>>,
        selective_flag: Option<bool>,
        bounds: Option<OverlayNativeBounds>,
        params: JsonValue,
    ) -> Option<(u64, OverlayWindowMeta, bool, bool)> {
        let mut guard = self.windows.lock().ok()?;
        let entry = guard.get_mut(label)?;
        entry.meta.view_id = view_id;
        entry.meta.title = title;
        entry.meta.always_on_top = always_on_top;
        entry.meta.click_through = click_through;
        entry.meta.params = params;
        if let Some(next_regions) = explicit_hit_regions {
            entry.hit_regions = Some(next_regions);
        } else if selective_flag == Some(false) {
            entry.hit_regions = None;
        } else if selective_flag == Some(true) && entry.hit_regions.is_none() {
            // Preserve live hit_regions if the reused overlay was already in selective mode
            entry.hit_regions = Some(Vec::new());
        }
        let selective_active = !entry.meta.click_through && entry.hit_regions.is_some();
        let initial_ignore = entry.meta.click_through || entry.hit_regions.is_some();
        entry.applied_ignore = initial_ignore;
        if bounds.is_some() {
            entry.bounds = bounds;
        }
        Some((entry.nonce, entry.meta.clone(), selective_active, initial_ignore))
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
    fn set_click_through_state(&self, label: &str, enabled: bool) -> Option<(u64, bool)> {
        let mut guard = self.windows.lock().ok()?;
        let entry = guard.get_mut(label)?;
        entry.meta.click_through = enabled;
        let selective_active = !enabled && entry.hit_regions.is_some();
        Some((entry.nonce, selective_active))
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    fn set_applied_ignore_for_nonce(&self, label: &str, expected_nonce: u64, ignored: bool) {
        if let Ok(mut guard) = self.windows.lock() {
            if let Some(entry) = guard.get_mut(label) {
                if entry.nonce == expected_nonce {
                    entry.applied_ignore = ignored;
                }
            }
        }
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    fn set_hit_regions_state(
        &self,
        label: &str,
        regions: Option<Vec<OverlayHitRegion>>,
    ) -> Option<(u64, bool, bool)> {
        let mut guard = self.windows.lock().ok()?;
        let entry = guard.get_mut(label)?;
        entry.hit_regions = regions;
        let click_through = entry.meta.click_through;
        let selective_active = !click_through && entry.hit_regions.is_some();
        Some((entry.nonce, click_through, selective_active))
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    fn set_applied_ignore_if_selective(&self, label: &str, expected_nonce: u64, ignored: bool) {
        if let Ok(mut guard) = self.windows.lock() {
            if let Some(entry) = guard.get_mut(label) {
                if entry.nonce == expected_nonce
                    && !entry.meta.click_through
                    && entry.hit_regions.is_some()
                {
                    entry.applied_ignore = ignored;
                }
            }
        }
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    fn update_bounds_for_nonce(
        &self,
        label: &str,
        expected_nonce: u64,
        bounds: OverlayNativeBounds,
    ) {
        if let Ok(mut guard) = self.windows.lock() {
            if let Some(entry) = guard.get_mut(label) {
                if entry.nonce == expected_nonce {
                    entry.bounds = Some(bounds);
                }
            }
        }
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    fn update_bounds(&self, label: &str, bounds: OverlayNativeBounds) {
        if let Ok(mut guard) = self.windows.lock() {
            if let Some(entry) = guard.get_mut(label) {
                entry.bounds = Some(bounds);
            }
        }
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    fn update_position_for_nonce(&self, label: &str, expected_nonce: u64, phys_x: f64, phys_y: f64) {
        if let Ok(mut guard) = self.windows.lock() {
            if let Some(entry) = guard.get_mut(label) {
                if entry.nonce == expected_nonce {
                    if let Some(b) = entry.bounds.as_mut() {
                        b.phys_x = phys_x;
                        b.phys_y = phys_y;
                    }
                }
            }
        }
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    fn update_size_for_nonce(&self, label: &str, expected_nonce: u64, phys_w: f64, phys_h: f64) {
        if let Ok(mut guard) = self.windows.lock() {
            if let Some(entry) = guard.get_mut(label) {
                if entry.nonce == expected_nonce {
                    if let Some(b) = entry.bounds.as_mut() {
                        b.phys_w = phys_w;
                        b.phys_h = phys_h;
                    }
                }
            }
        }
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    fn invalidate_bounds_for_nonce(&self, label: &str, expected_nonce: u64) {
        if let Ok(mut guard) = self.windows.lock() {
            if let Some(entry) = guard.get_mut(label) {
                if entry.nonce == expected_nonce {
                    entry.bounds = None;
                }
            }
        }
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    fn snapshot_selective_windows(&self) -> Vec<SelectiveWindowSnapshot> {
        self.windows
            .lock()
            .map(|guard| {
                guard
                    .values()
                    .filter_map(|e| {
                        if e.meta.click_through {
                            return None;
                        }
                        let regions = e.hit_regions.as_ref()?;
                        Some(SelectiveWindowSnapshot {
                            label: e.meta.label.clone(),
                            nonce: e.nonce,
                            bounds: e.bounds,
                            hit_regions: regions.clone(),
                            applied_ignore: e.applied_ignore,
                        })
                    })
                    .collect()
            })
            .unwrap_or_default()
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    fn snapshot_selective_window(
        &self,
        label: &str,
        expected_nonce: u64,
    ) -> Option<SelectiveWindowSnapshot> {
        let guard = self.windows.lock().ok()?;
        let entry = guard.get(label)?;
        if entry.nonce != expected_nonce || entry.meta.click_through {
            return None;
        }
        let regions = entry.hit_regions.as_ref()?;
        Some(SelectiveWindowSnapshot {
            label: entry.meta.label.clone(),
            nonce: entry.nonce,
            bounds: entry.bounds,
            hit_regions: regions.clone(),
            applied_ignore: entry.applied_ignore,
        })
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    fn has_active_selective(&self) -> bool {
        self.windows
            .lock()
            .map(|guard| {
                guard
                    .values()
                    .any(|e| !e.meta.click_through && e.hit_regions.is_some())
            })
            .unwrap_or(false)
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

fn validate_hit_regions(regions: Vec<OverlayHitRegion>) -> AppResult<Vec<OverlayHitRegion>> {
    if regions.len() > MAX_HIT_REGIONS {
        return Err(AppError::Validation(format!(
            "Overlay hitRegions exceeds {MAX_HIT_REGIONS} items limit"
        )));
    }
    let mut cleaned = Vec::with_capacity(regions.len());
    for r in regions {
        if !r.x.is_finite()
            || !r.y.is_finite()
            || !r.width.is_finite()
            || !r.height.is_finite()
        {
            return Err(AppError::Validation(
                "Overlay hit region contains non-finite coordinates".into(),
            ));
        }
        if r.width < 0.0 || r.height < 0.0 {
            return Err(AppError::Validation(
                "Overlay hit region width/height must be non-negative".into(),
            ));
        }
        if r.width == 0.0 || r.height == 0.0 {
            continue;
        }
        cleaned.push(OverlayHitRegion {
            x: r.x.clamp(-MAX_OVERLAY_COORD, MAX_OVERLAY_COORD),
            y: r.y.clamp(-MAX_OVERLAY_COORD, MAX_OVERLAY_COORD),
            width: r.width.min(MAX_HIT_REGION_SIZE),
            height: r.height.min(MAX_HIT_REGION_SIZE),
        });
    }
    Ok(cleaned)
}

#[cfg(any(test, not(any(target_os = "android", target_os = "ios"))))]
fn point_hits_regions(
    cursor_phys_x: f64,
    cursor_phys_y: f64,
    bounds: OverlayNativeBounds,
    regions: &[OverlayHitRegion],
    padding_logical: f64,
) -> bool {
    if regions.is_empty() || bounds.phys_w <= 0.0 || bounds.phys_h <= 0.0 {
        return false;
    }
    if cursor_phys_x < bounds.phys_x
        || cursor_phys_x > bounds.phys_x + bounds.phys_w
        || cursor_phys_y < bounds.phys_y
        || cursor_phys_y > bounds.phys_y + bounds.phys_h
    {
        return false;
    }
    let scale = bounds.scale.max(0.5);
    let local_x = (cursor_phys_x - bounds.phys_x) / scale;
    let local_y = (cursor_phys_y - bounds.phys_y) / scale;
    let pad = padding_logical.max(0.0);
    regions.iter().any(|r| {
        local_x >= r.x - pad
            && local_x <= r.x + r.width + pad
            && local_y >= r.y - pad
            && local_y <= r.y + r.height + pad
    })
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn read_native_bounds(win: &tauri::WebviewWindow) -> Option<OverlayNativeBounds> {
    let pos = win.inner_position().ok()?;
    let size = win.inner_size().ok()?;
    let scale = win.scale_factor().ok().unwrap_or(1.0).max(0.5);
    Some(OverlayNativeBounds {
        phys_x: pos.x as f64,
        phys_y: pos.y as f64,
        phys_w: size.width as f64,
        phys_h: size.height as f64,
        scale,
    })
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn evaluate_selective_snapshot(
    app: &AppHandle,
    registry: &OverlayRegistry,
    snap: &SelectiveWindowSnapshot,
    global_cursor: Option<(f64, f64)>,
) {
    let Some(win) = app.get_webview_window(&snap.label) else {
        return;
    };
    let bounds = match snap.bounds {
        Some(b) => b,
        None => match read_native_bounds(&win) {
            Some(b) => {
                registry.update_bounds_for_nonce(&snap.label, snap.nonce, b);
                b
            }
            None => return,
        },
    };
    let cursor = global_cursor.or_else(|| {
        win.cursor_position()
            .ok()
            .map(|p| (p.x, p.y))
    });
    let Some((cx, cy)) = cursor else {
        return;
    };
    let should_ignore = !point_hits_regions(
        cx,
        cy,
        bounds,
        &snap.hit_regions,
        HIT_REGION_PADDING_LOGICAL,
    );
    if should_ignore != snap.applied_ignore {
        if win.set_ignore_cursor_events(should_ignore).is_ok() {
            registry.set_applied_ignore_if_selective(&snap.label, snap.nonce, should_ignore);
        }
    }
}

#[cfg(not(any(target_os = "android", target_os = "ios")))]
fn ensure_hit_test_poller(app: &AppHandle, registry: &OverlayRegistry) {
    if registry
        .poller_running
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .is_err()
    {
        return;
    }
    let app_handle = app.clone();
    let spawn_res = std::thread::Builder::new()
        .name("uoffice-overlay-hittest".into())
        .spawn(move || loop {
            let Some(reg) = app_handle.try_state::<OverlayRegistry>() else {
                break;
            };
            let snapshots = reg.snapshot_selective_windows();
            if snapshots.is_empty() {
                reg.poller_running.store(false, Ordering::Release);
                // Guard against lost wakeup if a selective window was registered concurrently
                if reg.has_active_selective()
                    && reg
                        .poller_running
                        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
                        .is_ok()
                {
                    continue;
                }
                break;
            }

            #[cfg(target_os = "windows")]
            let mouse_down = win_mouse::any_mouse_button_down();
            #[cfg(not(target_os = "windows"))]
            let mouse_down = false;

            if !mouse_down {
                #[cfg(target_os = "windows")]
                let global_cursor = win_mouse::cursor_pos();
                #[cfg(not(target_os = "windows"))]
                let global_cursor: Option<(f64, f64)> = None;

                for snap in &snapshots {
                    evaluate_selective_snapshot(&app_handle, &reg, snap, global_cursor);
                }
            }

            std::thread::sleep(Duration::from_millis(HIT_TEST_POLL_INTERVAL_MS));
        });
    if spawn_res.is_err() {
        registry.poller_running.store(false, Ordering::Release);
    }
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
    let explicit_hit_regions = match req.hit_regions {
        Some(raw) => Some(validate_hit_regions(raw)?),
        None => None,
    };
    let selective_flag = req.selective_click_through;
    let initial_hit_regions = match &explicit_hit_regions {
        Some(regions) => Some(regions.clone()),
        None if selective_flag == Some(true) => Some(Vec::new()),
        None => None,
    };
    let initial_ignore = click_through || initial_hit_regions.is_some();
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
    let nonce = match registry.reserve_slot(meta, initial_hit_regions.clone(), initial_ignore)? {
        ReserveResult::AlreadyExists => {
            if let Some(existing) = app.get_webview_window(&label) {
                let _ = existing.set_title(&title);
                let _ = existing.set_size(LogicalSize::new(width, height));
                let _ = existing.set_position(LogicalPosition::new(pos_x, pos_y));
                let _ = existing.set_always_on_top(always_on_top);
                let _ = existing.set_skip_taskbar(skip_taskbar);
                let _ = existing.set_focusable(focusable);
                let _ = existing.show();
                if focusable {
                    let _ = existing.set_focus();
                }
                let updated_bounds = read_native_bounds(&existing);
                if let Some((existing_nonce, updated, selective_active, effective_ignore)) =
                    registry.update_meta_on_reuse(
                        &label,
                        view_id,
                        title,
                        always_on_top,
                        click_through,
                        explicit_hit_regions,
                        selective_flag,
                        updated_bounds,
                        params,
                    )
                {
                    let _ = existing.set_ignore_cursor_events(effective_ignore);
                    if selective_active {
                        if let Some(snap) =
                            registry.snapshot_selective_window(&label, existing_nonce)
                        {
                            #[cfg(target_os = "windows")]
                            let cursor = win_mouse::cursor_pos();
                            #[cfg(not(target_os = "windows"))]
                            let cursor = None;
                            evaluate_selective_snapshot(app, registry, &snap, cursor);
                        }
                        ensure_hit_test_poller(app, registry);
                    }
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

    if let Some(bounds) = read_native_bounds(&win) {
        registry.update_bounds_for_nonce(&label, nonce, bounds);
    }

    if initial_ignore {
        let _ = win.set_ignore_cursor_events(true);
    }

    let app_handle = app.clone();
    let label_for_event = label.clone();
    win.on_window_event(move |event| match event {
        WindowEvent::Moved(pos) => {
            if let Some(reg) = app_handle.try_state::<OverlayRegistry>() {
                reg.update_position_for_nonce(
                    &label_for_event,
                    nonce,
                    pos.x as f64,
                    pos.y as f64,
                );
            }
        }
        WindowEvent::Resized(size) => {
            if let Some(reg) = app_handle.try_state::<OverlayRegistry>() {
                reg.update_size_for_nonce(
                    &label_for_event,
                    nonce,
                    size.width as f64,
                    size.height as f64,
                );
            }
        }
        WindowEvent::ScaleFactorChanged { .. } => {
            // Invalidate cached bounds so the poller atomically re-reads position, size, and new DPI
            if let Some(reg) = app_handle.try_state::<OverlayRegistry>() {
                reg.invalidate_bounds_for_nonce(&label_for_event, nonce);
            }
        }
        WindowEvent::Destroyed => {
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
        _ => {}
    });

    if !click_through && initial_hit_regions.is_some() {
        if let Some(snap) = registry.snapshot_selective_window(&label, nonce) {
            #[cfg(target_os = "windows")]
            let cursor = win_mouse::cursor_pos();
            #[cfg(not(target_os = "windows"))]
            let cursor = None;
            evaluate_selective_snapshot(app, registry, &snap, cursor);
        }
        ensure_hit_test_poller(app, registry);
    }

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
        let Some((nonce, selective_active)) = registry.set_click_through_state(&label, enabled)
        else {
            return Err(AppError::NotFound(format!("Overlay window not found: {label}")));
        };
        if enabled {
            win.set_ignore_cursor_events(true)
                .map_err(|e| AppError::Internal(format!("Failed to toggle click-through: {e}")))?;
            registry.set_applied_ignore_for_nonce(&label, nonce, true);
        } else if selective_active {
            if let Some(snap) = registry.snapshot_selective_window(&label, nonce) {
                #[cfg(target_os = "windows")]
                let cursor = win_mouse::cursor_pos();
                #[cfg(not(target_os = "windows"))]
                let cursor = None;
                evaluate_selective_snapshot(app, registry, &snap, cursor);
            }
            ensure_hit_test_poller(app, registry);
        } else {
            win.set_ignore_cursor_events(false)
                .map_err(|e| AppError::Internal(format!("Failed to toggle click-through: {e}")))?;
            registry.set_applied_ignore_for_nonce(&label, nonce, false);
        }
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (app, registry, label, enabled);
    }
    Ok(())
}

pub fn set_hit_regions(
    app: &AppHandle,
    registry: &OverlayRegistry,
    plugin_id: &str,
    overlay_id: &str,
    regions: Option<Vec<OverlayHitRegion>>,
) -> AppResult<()> {
    let label = build_overlay_label(plugin_id, overlay_id)?;
    let validated = match regions {
        Some(raw) => Some(validate_hit_regions(raw)?),
        None => None,
    };
    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    {
        let Some(win) = app.get_webview_window(&label) else {
            return Err(AppError::NotFound(format!("Overlay window not found: {label}")));
        };
        let Some((nonce, click_through, selective_active)) =
            registry.set_hit_regions_state(&label, validated)
        else {
            return Err(AppError::NotFound(format!("Overlay window not found: {label}")));
        };
        if !click_through {
            if selective_active {
                if let Some(snap) = registry.snapshot_selective_window(&label, nonce) {
                    #[cfg(target_os = "windows")]
                    let mouse_down = win_mouse::any_mouse_button_down();
                    #[cfg(not(target_os = "windows"))]
                    let mouse_down = false;
                    if !mouse_down {
                        #[cfg(target_os = "windows")]
                        let cursor = win_mouse::cursor_pos();
                        #[cfg(not(target_os = "windows"))]
                        let cursor = None;
                        evaluate_selective_snapshot(app, registry, &snap, cursor);
                    }
                }
                ensure_hit_test_poller(app, registry);
            } else {
                win.set_ignore_cursor_events(false).map_err(|e| {
                    AppError::Internal(format!("Failed to reset click-through: {e}"))
                })?;
                registry.set_applied_ignore_for_nonce(&label, nonce, false);
            }
        }
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (app, registry, label, validated);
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
    registry: &OverlayRegistry,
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
        if let Some(updated) = read_native_bounds(&win) {
            registry.update_bounds(&label, updated);
        }
    }
    #[cfg(any(target_os = "android", target_os = "ios"))]
    {
        let _ = (app, registry, label, bounds);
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

    #[test]
    fn hit_region_validation_filters_empty_and_rejects_invalid() {
        let valid = validate_hit_regions(vec![
            OverlayHitRegion {
                x: 10.0,
                y: 20.0,
                width: 162.0,
                height: 122.0,
            },
            OverlayHitRegion {
                x: 0.0,
                y: 0.0,
                width: 0.0,
                height: 50.0,
            },
        ])
        .unwrap();
        assert_eq!(valid.len(), 1);
        assert_eq!(valid[0].width, 162.0);

        assert!(validate_hit_regions(vec![OverlayHitRegion {
            x: f64::NAN,
            y: 0.0,
            width: 10.0,
            height: 10.0,
        }])
        .is_err());
        assert!(validate_hit_regions(vec![OverlayHitRegion {
            x: 0.0,
            y: 0.0,
            width: -1.0,
            height: 10.0,
        }])
        .is_err());
        assert!(validate_hit_regions(vec![
            OverlayHitRegion {
                x: 0.0,
                y: 0.0,
                width: 10.0,
                height: 10.0,
            };
            MAX_HIT_REGIONS + 1
        ])
        .is_err());
    }

    #[test]
    fn point_hits_regions_respects_dpi_and_gaps_between_cards() {
        // 150% DPI monitor, overlay starts at physical (150, 30), logical size 1200x210
        let bounds = OverlayNativeBounds {
            phys_x: 150.0,
            phys_y: 30.0,
            phys_w: 1800.0,
            phys_h: 315.0,
            scale: 1.5,
        };
        let regions = vec![
            OverlayHitRegion {
                x: 500.0,
                y: 5.0,
                width: 200.0,
                height: 34.0,
            },
            OverlayHitRegion {
                x: 120.0,
                y: 50.0,
                width: 162.0,
                height: 122.0,
            },
            OverlayHitRegion {
                x: 420.0,
                y: 50.0,
                width: 162.0,
                height: 122.0,
            },
        ];
        // Inside card 1: logical (200, 100) -> physical (150 + 300, 30 + 150) = (450, 180)
        assert!(point_hits_regions(450.0, 180.0, bounds, &regions, 4.0));
        // Transparent gap between card 1 (ends 282) and card 2 (starts 420): logical (350, 100) -> physical (675, 180)
        assert!(!point_hits_regions(675.0, 180.0, bounds, &regions, 4.0));
        // Inside top control bar: logical (600, 20) -> physical (1050, 60)
        assert!(point_hits_regions(1050.0, 60.0, bounds, &regions, 4.0));
        // Outside overlay window entirely (above window)
        assert!(!point_hits_regions(1050.0, 10.0, bounds, &regions, 4.0));
    }

    #[cfg(not(any(target_os = "android", target_os = "ios")))]
    #[test]
    fn reuse_preserves_existing_hit_regions_and_scale_change_invalidates_bounds() {
        let reg = OverlayRegistry::new();
        let meta = OverlayWindowMeta {
            label: "overlay__com_dcommunity_dtodo__rope".into(),
            plugin_id: "com.community.todo".into(),
            overlay_id: "rope".into(),
            view_id: "todo.rope".into(),
            title: "Rope".into(),
            always_on_top: true,
            click_through: false,
            params: JsonValue::Object(Default::default()),
        };
        let ReserveResult::Reserved(nonce) = reg
            .reserve_slot(meta.clone(), Some(Vec::new()), true)
            .unwrap()
        else {
            panic!("expected reserved");
        };
        let card = OverlayHitRegion {
            x: 100.0,
            y: 40.0,
            width: 162.0,
            height: 122.0,
        };
        reg.set_hit_regions_state(&meta.label, Some(vec![card]));
        reg.update_bounds_for_nonce(
            &meta.label,
            nonce,
            OverlayNativeBounds {
                phys_x: 10.0,
                phys_y: 20.0,
                phys_w: 1000.0,
                phys_h: 210.0,
                scale: 1.0,
            },
        );

        // Re-opening with selective_click_through=Some(true) must preserve live hit regions
        let (_, _, selective, effective_ignore) = reg
            .update_meta_on_reuse(
                &meta.label,
                meta.view_id.clone(),
                meta.title.clone(),
                true,
                false,
                None,
                Some(true),
                None,
                JsonValue::Object(Default::default()),
            )
            .unwrap();
        assert!(selective);
        assert!(effective_ignore);
        let snap = reg.snapshot_selective_window(&meta.label, nonce).unwrap();
        assert_eq!(snap.hit_regions, vec![card]);

        // Scale change must invalidate cached bounds so poller refreshes position + DPI atomically
        reg.invalidate_bounds_for_nonce(&meta.label, nonce);
        let snap_after = reg.snapshot_selective_window(&meta.label, nonce).unwrap();
        assert!(snap_after.bounds.is_none());
    }
}
