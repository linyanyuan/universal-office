#![cfg_attr(all(target_os = "windows", not(debug_assertions)), windows_subsystem = "windows")]

mod auth;
mod commands;
mod dev_watcher;
mod events;
mod file_dialog;
mod launcher;
mod server;
mod single_instance;

use std::fmt::Write as _;
use std::io::Write as _;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};

use office_core::OfficeCore;
use tokio::net::TcpListener;
use tokio::sync::watch;
use tracing::field::{Field, Visit};
use tracing::{Event, Subscriber};
use tracing_subscriber::layer::{Context, Layer};
use tracing_subscriber::prelude::*;
use tracing_subscriber::EnvFilter;

use crate::auth::AuthState;
use crate::dev_watcher::DevWatcher;
use crate::events::EventBus;
use crate::server::{build_router, AppState};

const APP_IDENTIFIER: &str = "com.uoffice.desktop";

#[derive(Debug, Default)]
struct CliOptions {
    no_launch: bool,
    port: u16,
    minimized: bool,
    print_url: bool,
    data_dir: Option<PathBuf>,
}

fn parse_cli_args() -> CliOptions {
    let mut opts = CliOptions::default();
    let mut iter = std::env::args().skip(1);
    while let Some(arg) = iter.next() {
        match arg.as_str() {
            "--no-launch" => opts.no_launch = true,
            "--minimized" => opts.minimized = true,
            "--print-url" => opts.print_url = true,
            "--port" => {
                if let Some(val) = iter.next() {
                    if let Ok(p) = val.parse::<u16>() {
                        opts.port = p;
                    }
                }
            }
            "--data-dir" => {
                if let Some(val) = iter.next() {
                    if !val.trim().is_empty() {
                        opts.data_dir = Some(PathBuf::from(val));
                    }
                }
            }
            other => {
                if let Some(raw) = other.strip_prefix("--port=") {
                    if let Ok(p) = raw.parse::<u16>() {
                        opts.port = p;
                    }
                } else if let Some(raw) = other.strip_prefix("--data-dir=") {
                    if !raw.trim().is_empty() {
                        opts.data_dir = Some(PathBuf::from(raw));
                    }
                }
            }
        }
    }
    opts
}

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

fn resolve_default_data_dir(cli_override: Option<&PathBuf>) -> PathBuf {
    if let Some(dir) = cli_override {
        return dir.clone();
    }
    // Matches Tauri's app_data_dir():
    // - Windows: %APPDATA%\com.uoffice.desktop
    // - Linux:   ~/.local/share/com.uoffice.desktop
    // - macOS:   ~/Library/Application Support/com.uoffice.desktop
    dirs::data_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join(APP_IDENTIFIER)
}

fn configure_compat_shell_env() {
    if std::env::var_os("UOFFICE_COMPAT_SHELL_KIND").is_none() {
        let kind = if cfg!(target_os = "windows") {
            "windows_win7_portable"
        } else if cfg!(target_os = "linux") {
            "linux_compat_portable"
        } else {
            "compat"
        };
        std::env::set_var("UOFFICE_COMPAT_SHELL_KIND", kind);
    }
}

fn custom_mutex_key(cli: &CliOptions) -> Option<String> {
    let dir = cli.data_dir.as_ref()?;
    let bytes = dir.to_string_lossy();
    let mut hash: u64 = 0xcbf29ce484222325;
    for b in bytes.as_bytes() {
        hash ^= *b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    Some(format!("{hash:016x}"))
}

fn main() {
    // Tag compat-shell kind before spawning any worker threads or initializing OfficeCore.
    configure_compat_shell_env();
    office_core::diagnostics::install_panic_hook();

    let env_filter = EnvFilter::try_from_default_env()
        .unwrap_or_else(|_| EnvFilter::new("info,office_core=debug"));
    let _ = tracing_subscriber::registry()
        .with(env_filter)
        .with(tracing_subscriber::fmt::layer())
        .with(DiagnosticLogLayer)
        .try_init();

    let cli = parse_cli_args();
    let default_dir = resolve_default_data_dir(cli.data_dir.as_ref());
    let (active_dir, is_custom) = office_core::resolve_active_data_dir(&default_dir);

    let mutex_key = custom_mutex_key(&cli);
    let single_instance_guard = match single_instance::try_acquire(&active_dir, mutex_key.as_deref()) {
        Some(guard) => guard,
        None => {
            if !cli.minimized {
                let notified = single_instance::notify_existing_instance(&active_dir)
                    || single_instance::notify_existing_instance(&default_dir);
                tracing::info!(
                    "Another compat-shell instance is already running (focus notified={notified}); exiting."
                );
            }
            return;
        }
    };

    let core = match OfficeCore::with_default_dir(&active_dir, &default_dir, true) {
        Ok(core) => core,
        Err(err) if is_custom => {
            tracing::warn!(
                "Failed to initialize OfficeCore at custom data dir '{}': {}. Falling back to default '{}'",
                active_dir.display(),
                err,
                default_dir.display()
            );
            match OfficeCore::with_default_dir(&default_dir, &default_dir, true) {
                Ok(fallback) => fallback,
                Err(fallback_err) => {
                    tracing::error!("Failed to initialize OfficeCore: {fallback_err}");
                    std::process::exit(1);
                }
            }
        }
        Err(err) => {
            tracing::error!("Failed to initialize OfficeCore: {err}");
            std::process::exit(1);
        }
    };

    if let Err(err) = core.system_repair_autostart() {
        tracing::warn!("Failed to repair autostart executable path: {}", err);
    }

    let runtime = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("Failed to create Tokio runtime");

    let runtime_dir = core.data_dir_path().to_path_buf();
    let should_restart = runtime.block_on(async_main(core, cli));

    single_instance::cleanup_runtime_info(&runtime_dir);
    drop(single_instance_guard);

    if should_restart {
        if let Ok(exe) = std::env::current_exe() {
            let mut cmd = std::process::Command::new(exe);
            for arg in std::env::args().skip(1) {
                if arg != "--minimized" {
                    cmd.arg(arg);
                }
            }
            let _ = cmd.spawn();
        }
    }
}

#[cfg(target_os = "windows")]
fn attach_parent_console_if_needed() {
    const STD_OUTPUT_HANDLE: u32 = (-11i32) as u32;
    const ATTACH_PARENT_PROCESS: u32 = 0xFFFF_FFFF;
    const FILE_TYPE_UNKNOWN: u32 = 0x0000;

    #[link(name = "kernel32")]
    extern "system" {
        fn GetStdHandle(n_std_handle: u32) -> *mut core::ffi::c_void;
        fn GetFileType(h_file: *mut core::ffi::c_void) -> u32;
        fn AttachConsole(dw_process_id: u32) -> i32;
    }

    unsafe {
        let handle = GetStdHandle(STD_OUTPUT_HANDLE);
        let invalid = (-1isize) as *mut core::ffi::c_void;
        if handle.is_null() || handle == invalid || GetFileType(handle) == FILE_TYPE_UNKNOWN {
            let _ = AttachConsole(ATTACH_PARENT_PROCESS);
        }
    }
}

async fn async_main(core: OfficeCore, cli: CliOptions) -> bool {
    let bind_addr = format!("127.0.0.1:{}", cli.port);
    let listener = match TcpListener::bind(&bind_addr).await {
        Ok(l) => l,
        Err(err) => {
            tracing::error!("Failed to bind compat server on {bind_addr}: {err}");
            return false;
        }
    };

    let port = listener
        .local_addr()
        .map(|a| a.port())
        .unwrap_or(cli.port);
    let auth = Arc::new(AuthState::new(port));
    let events = EventBus::new();
    let dev_watcher = DevWatcher::spawn(core.clone(), events.clone());
    let (shutdown_tx, mut shutdown_rx) = watch::channel(false);
    let restart_on_exit = Arc::new(AtomicBool::new(false));

    let runtime_dir = core.data_dir_path().to_path_buf();
    if let Err(err) = single_instance::write_runtime_info(&runtime_dir, port, auth.focus_token()) {
        tracing::warn!("Failed to write compat-runtime.json: {err}");
    }

    let initial_boot_token = auth.issue_boot_token();
    let launch_url = format!("http://127.0.0.1:{port}/?boot_token={initial_boot_token}");
    tracing::info!("Universal Office Compat Shell listening on http://127.0.0.1:{port}");

    if cli.print_url {
        #[cfg(target_os = "windows")]
        attach_parent_console_if_needed();
        println!("{launch_url}");
        let _ = std::io::stdout().flush();
    }

    let state = AppState::new(
        core.clone(),
        Arc::clone(&auth),
        events.clone(),
        dev_watcher,
        shutdown_tx.clone(),
        shutdown_rx.clone(),
        Arc::clone(&restart_on_exit),
        port,
        runtime_dir.clone(),
    );
    let app = build_router(state.clone());

    // Ctrl+C handler
    let ctrl_c_tx = shutdown_tx.clone();
    tokio::spawn(async move {
        if tokio::signal::ctrl_c().await.is_ok() {
            tracing::info!("Received Ctrl+C; shutting down compat shell...");
            let _ = ctrl_c_tx.send(true);
        }
    });

    // Launch browser window unless --no-launch
    if !cli.no_launch {
        let launch_started = Instant::now();
        match launcher::launch_browser(&launch_url, &runtime_dir, cli.minimized) {
            Ok(launched) => {
                let child_pid = launched.child.as_ref().map(|c| c.id());
                state.set_browser_pid(child_pid);
                tracing::info!(
                    "Launched compat browser '{}' (app_mode={}, pid={:?})",
                    launched.browser_path.display(),
                    launched.supports_app_mode,
                    child_pid
                );
                spawn_lifecycle_monitor(
                    launched.child,
                    launch_started,
                    events.clone(),
                    shutdown_tx.clone(),
                );
            }
            Err(err) => {
                tracing::error!("Failed to launch browser: {err}");
                let _ = shutdown_tx.send(true);
            }
        }
    }

    let mut serve_shutdown_rx = shutdown_rx.clone();
    let mut server_task = tokio::spawn(async move {
        axum::serve(listener, app)
            .with_graceful_shutdown(async move {
                let _ = serve_shutdown_rx.wait_for(|v| *v).await;
            })
            .await
    });

    tokio::select! {
        res = &mut server_task => {
            match res {
                Ok(Ok(())) => {}
                Ok(Err(err)) => tracing::error!("Compat HTTP server exited with error: {err}"),
                Err(err) => tracing::error!("Compat HTTP server task failed: {err}"),
            }
        }
        _ = shutdown_rx.wait_for(|v| *v) => {
            tracing::info!("Shutdown requested; draining HTTP server (max 1.5s)...");
            match tokio::time::timeout(Duration::from_millis(1500), &mut server_task).await {
                Ok(Ok(Ok(()))) => {
                    tracing::info!("Compat HTTP server drained cleanly.");
                }
                Ok(Ok(Err(err))) => {
                    tracing::error!("Compat HTTP server exited with error during shutdown: {err}");
                }
                Ok(Err(err)) => {
                    tracing::error!("Compat HTTP server task failed during shutdown: {err}");
                }
                Err(_) => {
                    tracing::warn!("Compat HTTP server graceful shutdown timed out after 1.5s; aborting.");
                    server_task.abort();
                }
            }
        }
    }

    restart_on_exit.load(Ordering::SeqCst)
}

fn spawn_lifecycle_monitor(
    child: Option<std::process::Child>,
    launch_started: Instant,
    events: EventBus,
    shutdown_tx: watch::Sender<bool>,
) {
    let child_exited = Arc::new(AtomicBool::new(child.is_none()));
    if let Some(mut proc_child) = child {
        let exited_flag = Arc::clone(&child_exited);
        // Use a detached OS thread instead of spawn_blocking so Runtime::drop never hangs
        // when shutting down while the browser window is still open.
        let _ = std::thread::Builder::new()
            .name("uoffice-compat-browser-wait".to_string())
            .spawn(move || {
                let exit_res = proc_child.wait();
                tracing::debug!(
                    "Compat browser process exited after {:?}: {:?}",
                    launch_started.elapsed(),
                    exit_res
                );
                exited_flag.store(true, Ordering::SeqCst);
            });
    }

    tokio::spawn(async move {
        let mut interval = tokio::time::interval(Duration::from_millis(500));
        let mut shutdown_rx = shutdown_tx.subscribe();
        loop {
            tokio::select! {
                _ = shutdown_rx.wait_for(|v| *v) => break,
                _ = interval.tick() => {}
            }
            if *shutdown_tx.borrow() {
                break;
            }

            let exited = child_exited.load(Ordering::SeqCst);
            let active = events.active_clients();
            let ever_had = events.ever_had_client();

            // Condition 1: Browser child exited + (had SSE client with >=3s no reconnect,
            // OR never had any SSE client and >=45s elapsed since launch).
            if exited && active == 0 {
                if ever_had {
                    if events.millis_since_last_disconnect().unwrap_or(0) >= 3_000 {
                        tracing::info!(
                            "Browser process exited and no active SSE clients for >=3s; exiting gracefully."
                        );
                        let _ = shutdown_tx.send(true);
                        break;
                    }
                } else if launch_started.elapsed() >= Duration::from_secs(45) {
                    tracing::info!(
                        "Browser process exited and no SSE client connected within 45s; exiting gracefully."
                    );
                    let _ = shutdown_tx.send(true);
                    break;
                }
            }

            // Condition 2: Previously had SSE clients and all stayed disconnected for >=15s
            // (handles resident background browsers whose child process does not exit).
            if ever_had && active == 0 {
                if let Some(idle_ms) = events.millis_since_last_disconnect() {
                    if idle_ms >= 15_000 {
                        tracing::info!(
                            "All compat SSE clients disconnected for >=15s; exiting gracefully."
                        );
                        let _ = shutdown_tx.send(true);
                        break;
                    }
                }
            }
        }
    });
}
