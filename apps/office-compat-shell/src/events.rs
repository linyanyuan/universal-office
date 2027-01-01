use std::sync::atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::{SystemTime, UNIX_EPOCH};

use serde::Serialize;
use serde_json::Value;
use tokio::sync::broadcast;

#[derive(Debug, Clone, Serialize)]
pub struct CompatEvent {
    pub event: String,
    pub payload: Value,
}

#[derive(Clone)]
pub struct EventBus {
    tx: broadcast::Sender<CompatEvent>,
    active_sse_clients: Arc<AtomicUsize>,
    ever_had_sse_client: Arc<AtomicBool>,
    last_sse_disconnect_ms: Arc<AtomicU64>,
}

impl EventBus {
    pub fn new() -> Self {
        let (tx, _) = broadcast::channel(256);
        Self {
            tx,
            active_sse_clients: Arc::new(AtomicUsize::new(0)),
            ever_had_sse_client: Arc::new(AtomicBool::new(false)),
            last_sse_disconnect_ms: Arc::new(AtomicU64::new(0)),
        }
    }

    pub fn emit(&self, event: impl Into<String>, payload: Value) {
        let _ = self.tx.send(CompatEvent {
            event: event.into(),
            payload,
        });
    }

    pub fn subscribe(&self) -> (broadcast::Receiver<CompatEvent>, SseClientGuard) {
        let rx = self.tx.subscribe();
        self.active_sse_clients.fetch_add(1, Ordering::SeqCst);
        self.ever_had_sse_client.store(true, Ordering::SeqCst);
        let guard = SseClientGuard {
            active_sse_clients: Arc::clone(&self.active_sse_clients),
            last_sse_disconnect_ms: Arc::clone(&self.last_sse_disconnect_ms),
        };
        (rx, guard)
    }

    pub fn active_clients(&self) -> usize {
        self.active_sse_clients.load(Ordering::SeqCst)
    }

    pub fn ever_had_client(&self) -> bool {
        self.ever_had_sse_client.load(Ordering::SeqCst)
    }

    pub fn millis_since_last_disconnect(&self) -> Option<u64> {
        let last = self.last_sse_disconnect_ms.load(Ordering::SeqCst);
        if last == 0 {
            return None;
        }
        Some(now_ms().saturating_sub(last))
    }
}

pub struct SseClientGuard {
    active_sse_clients: Arc<AtomicUsize>,
    last_sse_disconnect_ms: Arc<AtomicU64>,
}

impl Drop for SseClientGuard {
    fn drop(&mut self) {
        let prev = self.active_sse_clients.fetch_sub(1, Ordering::SeqCst);
        if prev <= 1 {
            self.last_sse_disconnect_ms
                .store(now_ms(), Ordering::SeqCst);
        }
    }
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}
