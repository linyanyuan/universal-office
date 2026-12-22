use std::collections::HashMap;
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use office_core::OfficeCore;
use serde::Serialize;
use tauri::{AppHandle, Emitter};

pub const DEV_PLUGIN_CHANGED_EVENT: &str = "uoffice:plugin-dev-changed";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DevPluginChangedEvent {
    pub plugin_id: String,
    pub dir_path: String,
    pub timestamp: i64,
}

#[derive(Default)]
struct WatcherSignal {
    revision: u64,
}

#[derive(Clone)]
pub struct DevWatcher {
    signal: Arc<(Mutex<WatcherSignal>, Condvar)>,
}

impl DevWatcher {
    pub fn spawn(core: OfficeCore, app_handle: AppHandle) -> Self {
        let signal = Arc::new((Mutex::new(WatcherSignal::default()), Condvar::new()));
        let worker_signal = Arc::clone(&signal);

        std::thread::Builder::new()
            .name("uoffice-dev-plugin-watcher".to_string())
            .spawn(move || {
                watch_loop(core, app_handle, worker_signal);
            })
            .ok();

        Self { signal }
    }

    pub fn notify(&self) {
        let (lock, cvar) = &*self.signal;
        if let Ok(mut guard) = lock.lock() {
            guard.revision = guard.revision.wrapping_add(1);
            cvar.notify_all();
        }
    }
}

fn watch_loop(
    core: OfficeCore,
    app_handle: AppHandle,
    signal: Arc<(Mutex<WatcherSignal>, Condvar)>,
) {
    let mut stable_fps: HashMap<String, String> = HashMap::new();
    let mut pending_fps: HashMap<String, String> = HashMap::new();

    loop {
        let mounts = match core.plugin_dev_list_mounts() {
            Ok(list) => list,
            Err(_) => Vec::new(),
        };

        let active_auto: Vec<_> = mounts.into_iter().filter(|m| m.auto_reload).collect();

        if active_auto.is_empty() {
            stable_fps.clear();
            pending_fps.clear();
            let (lock, cvar) = &*signal;
            if let Ok(guard) = lock.lock() {
                let start_rev = guard.revision;
                drop(cvar.wait_while(guard, |state| state.revision == start_rev));
            }
            continue;
        }

        let active_ids: std::collections::HashSet<&str> =
            active_auto.iter().map(|m| m.plugin_id.as_str()).collect();
        stable_fps.retain(|k, _| active_ids.contains(k.as_str()));
        pending_fps.retain(|k, _| active_ids.contains(k.as_str()));

        for mount in &active_auto {
            let Ok(Some(current_fp)) = core.plugin_dev_compute_fingerprint(&mount.plugin_id) else {
                continue;
            };

            let Some(last_stable) = stable_fps.get(&mount.plugin_id) else {
                // First observation after mount: establish baseline without firing reload
                stable_fps.insert(mount.plugin_id.clone(), current_fp);
                continue;
            };

            if *last_stable == current_fp {
                pending_fps.remove(&mount.plugin_id);
                continue;
            }

            // Require two consecutive polls with identical new fingerprint (~350ms stability window)
            // so bundlers like `vite build --watch` finish writing both index.js and style.css.
            match pending_fps.get(&mount.plugin_id) {
                Some(prev_pending) if *prev_pending == current_fp => {
                    stable_fps.insert(mount.plugin_id.clone(), current_fp);
                    pending_fps.remove(&mount.plugin_id);
                    let _ = core.plugin_dev_refresh_manifest(&mount.plugin_id);
                    let timestamp = SystemTime::now()
                        .duration_since(UNIX_EPOCH)
                        .map(|d| d.as_millis() as i64)
                        .unwrap_or(0);
                    let payload = DevPluginChangedEvent {
                        plugin_id: mount.plugin_id.clone(),
                        dir_path: mount.dir_path.clone(),
                        timestamp,
                    };
                    if let Err(err) = app_handle.emit(DEV_PLUGIN_CHANGED_EVENT, payload) {
                        tracing::warn!(
                            "Failed to emit {} for '{}': {}",
                            DEV_PLUGIN_CHANGED_EVENT,
                            mount.plugin_id,
                            err
                        );
                    }
                }
                _ => {
                    pending_fps.insert(mount.plugin_id.clone(), current_fp);
                }
            }
        }

        let (lock, cvar) = &*signal;
        if let Ok(guard) = lock.lock() {
            let start_rev = guard.revision;
            drop(cvar.wait_timeout_while(
                guard,
                Duration::from_millis(350),
                |state| state.revision == start_rev,
            ));
        }
    }
}
