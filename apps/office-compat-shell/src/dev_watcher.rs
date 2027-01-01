use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use office_core::OfficeCore;
use serde::Serialize;

use crate::events::EventBus;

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
    pub fn spawn(core: OfficeCore, events: EventBus) -> Self {
        let signal = Arc::new((Mutex::new(WatcherSignal::default()), Condvar::new()));
        let worker_signal = Arc::clone(&signal);

        let _ = std::thread::Builder::new()
            .name("uoffice-compat-dev-watcher".to_string())
            .spawn(move || {
                watch_loop(core, events, worker_signal);
            });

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
    events: EventBus,
    signal: Arc<(Mutex<WatcherSignal>, Condvar)>,
) {
    let mut stable_fps: HashMap<String, String> = HashMap::new();
    let mut pending_fps: HashMap<String, String> = HashMap::new();

    loop {
        let mounts = core.plugin_dev_list_mounts().unwrap_or_default();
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

        let active_ids: HashSet<&str> = active_auto.iter().map(|m| m.plugin_id.as_str()).collect();
        stable_fps.retain(|k, _| active_ids.contains(k.as_str()));
        pending_fps.retain(|k, _| active_ids.contains(k.as_str()));

        for mount in &active_auto {
            let Ok(Some(current_fp)) = core.plugin_dev_compute_fingerprint(&mount.plugin_id) else {
                continue;
            };

            let Some(last_stable) = stable_fps.get(&mount.plugin_id) else {
                stable_fps.insert(mount.plugin_id.clone(), current_fp);
                continue;
            };

            if *last_stable == current_fp {
                pending_fps.remove(&mount.plugin_id);
                continue;
            }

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
                    if let Ok(val) = serde_json::to_value(payload) {
                        events.emit(DEV_PLUGIN_CHANGED_EVENT, val);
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
