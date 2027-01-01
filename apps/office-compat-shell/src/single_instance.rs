use std::fs;
use std::io::{Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use serde::{Deserialize, Serialize};

use crate::auth::FOCUS_TOKEN_HEADER;

pub const RUNTIME_INFO_FILE: &str = "compat-runtime.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CompatRuntimeInfo {
    pub port: u16,
    pub pid: u32,
    pub focus_token: String,
    pub started_at: u64,
}

pub fn runtime_info_path(data_dir: &Path) -> PathBuf {
    data_dir.join(RUNTIME_INFO_FILE)
}

pub fn write_runtime_info(data_dir: &Path, port: u16, focus_token: &str) -> std::io::Result<()> {
    fs::create_dir_all(data_dir)?;
    let info = CompatRuntimeInfo {
        port,
        pid: std::process::id(),
        focus_token: focus_token.to_string(),
        started_at: SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_secs())
            .unwrap_or(0),
    };
    let json = serde_json::to_string_pretty(&info)
        .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;
    let path = runtime_info_path(data_dir);
    let tmp = data_dir.join(format!("{RUNTIME_INFO_FILE}.tmp.{}", std::process::id()));
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        let mut file = fs::OpenOptions::new()
            .create(true)
            .truncate(true)
            .write(true)
            .mode(0o600)
            .open(&tmp)?;
        file.write_all(json.as_bytes())?;
        file.sync_all()?;
        fs::rename(&tmp, &path)?;
    }
    #[cfg(not(unix))]
    {
        fs::write(&tmp, &json)?;
        if fs::rename(&tmp, &path).is_err() {
            let _ = fs::remove_file(&path);
            fs::rename(&tmp, &path)?;
        }
    }
    Ok(())
}

pub fn cleanup_runtime_info(data_dir: &Path) {
    let path = runtime_info_path(data_dir);
    if let Ok(raw) = fs::read_to_string(&path) {
        if let Ok(info) = serde_json::from_str::<CompatRuntimeInfo>(&raw) {
            if info.pid != std::process::id() {
                return;
            }
        }
    }
    let _ = fs::remove_file(path);
}

/// Notify an already-running compat shell instance to bring its window to focus.
pub fn notify_existing_instance(data_dir: &Path) -> bool {
    let path = runtime_info_path(data_dir);
    let Ok(raw) = fs::read_to_string(&path) else {
        return false;
    };
    let Ok(info) = serde_json::from_str::<CompatRuntimeInfo>(&raw) else {
        return false;
    };
    if info.port == 0 {
        return false;
    }

    let addr = SocketAddr::from(([127, 0, 0, 1], info.port));
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, Duration::from_millis(600)) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(Duration::from_millis(600)));
    let _ = stream.set_write_timeout(Some(Duration::from_millis(600)));

    let req = format!(
        "POST /api/internal/focus HTTP/1.1\r\nHost: 127.0.0.1:{}\r\n{}: {}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
        info.port, FOCUS_TOKEN_HEADER, info.focus_token
    );
    if stream.write_all(req.as_bytes()).is_err() {
        return false;
    }
    let mut buf = [0u8; 256];
    let n = stream.read(&mut buf).unwrap_or(0);
    let head = String::from_utf8_lossy(&buf[..n]);
    head.starts_with("HTTP/1.1 200") || head.starts_with("HTTP/1.0 200")
}

#[cfg(target_os = "windows")]
mod platform {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;
    use std::path::Path;

    const ERROR_ALREADY_EXISTS: u32 = 183;

    #[link(name = "kernel32")]
    extern "system" {
        fn CreateMutexW(
            lp_mutex_attributes: *mut core::ffi::c_void,
            b_initial_owner: i32,
            lp_name: *const u16,
        ) -> *mut core::ffi::c_void;
        fn GetLastError() -> u32;
        fn CloseHandle(h_object: *mut core::ffi::c_void) -> i32;
    }

    pub struct SingleInstanceGuard {
        handle: *mut core::ffi::c_void,
    }

    unsafe impl Send for SingleInstanceGuard {}
    unsafe impl Sync for SingleInstanceGuard {}

    impl Drop for SingleInstanceGuard {
        fn drop(&mut self) {
            if !self.handle.is_null() {
                unsafe {
                    CloseHandle(self.handle);
                }
                self.handle = core::ptr::null_mut();
            }
        }
    }

    pub fn try_acquire(_data_dir: &Path, custom_key: Option<&str>) -> Option<SingleInstanceGuard> {
        let name = match custom_key {
            Some(key) if !key.is_empty() => format!("Local\\UniversalOfficeCompatShell_{key}"),
            _ => "Local\\UniversalOfficeCompatShell".to_string(),
        };
        let wide: Vec<u16> = OsStr::new(&name)
            .encode_wide()
            .chain(std::iter::once(0))
            .collect();

        let handle = unsafe { CreateMutexW(core::ptr::null_mut(), 0, wide.as_ptr()) };
        if handle.is_null() {
            // Do not block startup if mutex creation fails unexpectedly.
            return Some(SingleInstanceGuard {
                handle: core::ptr::null_mut(),
            });
        }
        let err = unsafe { GetLastError() };
        if err == ERROR_ALREADY_EXISTS {
            unsafe {
                CloseHandle(handle);
            }
            return None;
        }
        Some(SingleInstanceGuard { handle })
    }
}

#[cfg(unix)]
mod platform {
    use std::fs::{File, OpenOptions};
    use std::os::unix::io::AsRawFd;
    use std::path::Path;

    const LOCK_EX: i32 = 2;
    const LOCK_NB: i32 = 4;

    extern "C" {
        fn flock(fd: i32, operation: i32) -> i32;
    }

    pub struct SingleInstanceGuard {
        _file: File,
    }

    pub fn try_acquire(data_dir: &Path, _custom_key: Option<&str>) -> Option<SingleInstanceGuard> {
        let _ = std::fs::create_dir_all(data_dir);
        let lock_path = data_dir.join("compat.lock");
        let file = OpenOptions::new()
            .create(true)
            .read(true)
            .write(true)
            .open(&lock_path)
            .ok()?;

        let rc = unsafe { flock(file.as_raw_fd(), LOCK_EX | LOCK_NB) };
        if rc != 0 {
            return None;
        }
        Some(SingleInstanceGuard { _file: file })
    }
}

#[cfg(not(any(target_os = "windows", unix)))]
mod platform {
    use std::path::Path;

    pub struct SingleInstanceGuard;

    pub fn try_acquire(_data_dir: &Path, _custom_key: Option<&str>) -> Option<SingleInstanceGuard> {
        Some(SingleInstanceGuard)
    }
}

pub use platform::try_acquire;
