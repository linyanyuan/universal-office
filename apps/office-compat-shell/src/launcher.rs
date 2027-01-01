use std::path::{Path, PathBuf};
use std::process::{Child, Command};

#[derive(Debug, Clone)]
pub struct BrowserCandidate {
    pub path: PathBuf,
    pub supports_app_mode: bool,
}

pub struct LaunchedBrowser {
    pub child: Option<Child>,
    pub browser_path: PathBuf,
    pub supports_app_mode: bool,
}

pub fn launch_browser(
    url: &str,
    data_dir: &Path,
    minimized: bool,
) -> Result<LaunchedBrowser, String> {
    let Some(candidate) = discover_browser(data_dir) else {
        let msg = missing_browser_message(data_dir);
        show_missing_browser_alert(&msg);
        return Err(msg);
    };

    let profile_dir = data_dir.join("compat-browser-profile");
    let _ = std::fs::create_dir_all(&profile_dir);

    let mut cmd = Command::new(&candidate.path);
    if candidate.supports_app_mode {
        cmd.arg(format!("--app={url}"))
            .arg(format!("--user-data-dir={}", profile_dir.display()))
            .arg("--window-size=1440,900")
            .arg("--no-first-run")
            .arg("--no-default-browser-check")
            .arg("--disable-features=Translate");
        if minimized {
            cmd.arg("--start-minimized");
        }
    } else {
        cmd.arg(url);
    }

    let child = cmd.spawn().map_err(|err| {
        format!(
            "无法启动浏览器 '{}'：{err}",
            candidate.path.display()
        )
    })?;

    Ok(LaunchedBrowser {
        child: Some(child),
        browser_path: candidate.path,
        supports_app_mode: candidate.supports_app_mode,
    })
}

pub fn discover_browser(data_dir: &Path) -> Option<BrowserCandidate> {
    // 1. Explicit override via environment variable
    if let Ok(raw) = std::env::var("UOFFICE_BROWSER_BIN") {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            if let Some(resolved) = resolve_executable(trimmed) {
                let supports_app = is_chromium_like(&resolved);
                return Some(BrowserCandidate {
                    path: resolved,
                    supports_app_mode: supports_app,
                });
            }
        }
    }

    #[cfg(target_os = "windows")]
    {
        discover_windows_browser(data_dir)
    }

    #[cfg(target_os = "linux")]
    {
        let _ = data_dir;
        discover_linux_browser()
    }

    #[cfg(target_os = "macos")]
    {
        let _ = data_dir;
        discover_macos_browser()
    }

    #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
    {
        let _ = data_dir;
        None
    }
}

fn is_chromium_like(path: &Path) -> bool {
    let lower = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or_default()
        .to_ascii_lowercase();
    !lower.contains("firefox") && !lower.contains("xdg-open") && lower != "open"
}

fn resolve_executable(raw: &str) -> Option<PathBuf> {
    let direct = PathBuf::from(raw);
    if direct.is_file() {
        return Some(direct);
    }
    find_in_path(raw)
}

fn find_in_path(bin: &str) -> Option<PathBuf> {
    let path_var = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path_var) {
        let candidate = dir.join(bin);
        if candidate.is_file() {
            return Some(candidate);
        }
        #[cfg(target_os = "windows")]
        {
            if !bin.to_ascii_lowercase().ends_with(".exe") {
                let with_exe = dir.join(format!("{bin}.exe"));
                if with_exe.is_file() {
                    return Some(with_exe);
                }
            }
        }
    }
    None
}

#[cfg(target_os = "windows")]
fn discover_windows_browser(data_dir: &Path) -> Option<BrowserCandidate> {
    let mut candidates: Vec<PathBuf> = Vec::new();

    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            candidates.push(exe_dir.join("runtime").join("supermium").join("chrome.exe"));
            candidates.push(exe_dir.join("runtime").join("supermium").join("supermium.exe"));
            candidates.push(exe_dir.join("runtime").join("thorium").join("thorium.exe"));
        }
    }

    candidates.push(data_dir.join("runtime").join("supermium").join("chrome.exe"));
    candidates.push(data_dir.join("runtime").join("supermium").join("supermium.exe"));
    candidates.push(data_dir.join("runtime").join("thorium").join("thorium.exe"));

    let local_app_data = std::env::var_os("LOCALAPPDATA").map(PathBuf::from);
    let program_files = std::env::var_os("ProgramFiles").map(PathBuf::from);
    let program_files_x86 = std::env::var_os("ProgramFiles(x86)").map(PathBuf::from);

    for base in [&local_app_data, &program_files, &program_files_x86]
        .into_iter()
        .flatten()
    {
        candidates.push(base.join("Supermium").join("Application").join("chrome.exe"));
        candidates.push(base.join("Supermium").join("Application").join("supermium.exe"));
        candidates.push(base.join("Thorium").join("Application").join("thorium.exe"));
    }

    for base in [&program_files_x86, &program_files, &local_app_data]
        .into_iter()
        .flatten()
    {
        candidates.push(
            base.join("Microsoft")
                .join("Edge")
                .join("Application")
                .join("msedge.exe"),
        );
        candidates.push(
            base.join("Google")
                .join("Chrome")
                .join("Application")
                .join("chrome.exe"),
        );
    }

    for path in candidates {
        if path.is_file() {
            return Some(BrowserCandidate {
                path,
                supports_app_mode: true,
            });
        }
    }

    for fallback_bin in ["chrome.exe", "msedge.exe"] {
        if let Some(found) = find_in_path(fallback_bin) {
            return Some(BrowserCandidate {
                path: found,
                supports_app_mode: true,
            });
        }
    }

    None
}

#[cfg(target_os = "linux")]
fn discover_linux_browser() -> Option<BrowserCandidate> {
    let app_mode_candidates = [
        "/usr/bin/browser",
        "/usr/bin/uos-browser",
        "org.deepin.browser",
        "browser",
        "uos-browser",
        "/usr/bin/qaxbrowser-safe-stable",
        "qaxbrowser-safe-stable",
        "/usr/bin/360browser",
        "360browser",
        "360browser-stable",
        "chromium",
        "chromium-browser",
        "google-chrome",
        "google-chrome-stable",
        "microsoft-edge",
        "microsoft-edge-stable",
    ];

    for item in app_mode_candidates {
        if let Some(found) = resolve_executable(item) {
            return Some(BrowserCandidate {
                path: found,
                supports_app_mode: true,
            });
        }
    }

    for fallback in ["firefox", "xdg-open"] {
        if let Some(found) = resolve_executable(fallback) {
            return Some(BrowserCandidate {
                path: found,
                supports_app_mode: false,
            });
        }
    }

    None
}

#[cfg(target_os = "macos")]
fn discover_macos_browser() -> Option<BrowserCandidate> {
    let candidates = [
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ];
    for item in candidates {
        let p = PathBuf::from(item);
        if p.is_file() {
            return Some(BrowserCandidate {
                path: p,
                supports_app_mode: true,
            });
        }
    }
    resolve_executable("open").map(|path| BrowserCandidate {
        path,
        supports_app_mode: false,
    })
}

fn missing_browser_message(data_dir: &Path) -> String {
    #[cfg(target_os = "windows")]
    {
        let expected_runtime = data_dir.join("runtime").join("supermium").join("chrome.exe");
        format!(
            "未检测到可用的浏览器运行环境（Supermium / Thorium / Chrome / Edge）。\n\n\
             请将便携版 Supermium 解压到以下任意目录后重试：\n\
             1. 程序同目录\\runtime\\supermium\\chrome.exe\n\
             2. {}\n\n\
             也可通过环境变量 UOFFICE_BROWSER_BIN 指定浏览器可执行文件路径。",
            expected_runtime.display()
        )
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = data_dir;
        "未检测到可用的系统浏览器（统信浏览器 / 奇安信浏览器 / Chromium / Chrome / Firefox）。\n\
         请安装任一 Chromium 内核浏览器，或通过环境变量 UOFFICE_BROWSER_BIN 指定浏览器路径。"
            .to_string()
    }
}

#[cfg(target_os = "windows")]
fn show_missing_browser_alert(message: &str) {
    use std::ffi::OsStr;
    use std::os::windows::ffi::OsStrExt;

    const MB_OK: u32 = 0x0000_0000;
    const MB_ICONERROR: u32 = 0x0000_0010;

    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(
            hwnd: *mut core::ffi::c_void,
            lp_text: *const u16,
            lp_caption: *const u16,
            u_type: u32,
        ) -> i32;
    }

    let text: Vec<u16> = OsStr::new(message)
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    let title: Vec<u16> = OsStr::new("万能办公 — 缺少浏览器运行环境")
        .encode_wide()
        .chain(std::iter::once(0))
        .collect();
    unsafe {
        MessageBoxW(
            core::ptr::null_mut(),
            text.as_ptr(),
            title.as_ptr(),
            MB_OK | MB_ICONERROR,
        );
    }
}

#[cfg(not(target_os = "windows"))]
fn show_missing_browser_alert(message: &str) {
    eprintln!("[Universal Office Compat Shell] {message}");
}

/// Attempt to restore and foreground the compat browser window on Windows.
#[cfg(target_os = "windows")]
pub fn focus_browser_window(target_pid: Option<u32>) -> bool {
    const SW_RESTORE: i32 = 9;

    type EnumWindowsProc = unsafe extern "system" fn(*mut core::ffi::c_void, isize) -> i32;

    #[link(name = "user32")]
    extern "system" {
        fn EnumWindows(lp_enum_func: EnumWindowsProc, l_param: isize) -> i32;
        fn IsWindowVisible(hwnd: *mut core::ffi::c_void) -> i32;
        fn GetWindowThreadProcessId(hwnd: *mut core::ffi::c_void, lpdw_process_id: *mut u32)
            -> u32;
        fn GetWindowTextW(
            hwnd: *mut core::ffi::c_void,
            lp_string: *mut u16,
            n_max_count: i32,
        ) -> i32;
        fn ShowWindow(hwnd: *mut core::ffi::c_void, n_cmd_show: i32) -> i32;
        fn SetForegroundWindow(hwnd: *mut core::ffi::c_void) -> i32;
    }

    struct EnumSearch {
        target_pid: Option<u32>,
        exact_match: *mut core::ffi::c_void,
        title_match: *mut core::ffi::c_void,
        pid_match: *mut core::ffi::c_void,
    }

    unsafe extern "system" fn enum_cb(hwnd: *mut core::ffi::c_void, l_param: isize) -> i32 {
        let state = &mut *(l_param as *mut EnumSearch);
        if IsWindowVisible(hwnd) == 0 {
            return 1;
        }

        let mut buf = [0u16; 256];
        let len = GetWindowTextW(hwnd, buf.as_mut_ptr(), buf.len() as i32);
        let title = if len > 0 {
            String::from_utf16_lossy(&buf[..len as usize])
        } else {
            String::new()
        };

        let mut pid: u32 = 0;
        GetWindowThreadProcessId(hwnd, &mut pid);

        let pid_matches = state.target_pid.map(|p| p == pid).unwrap_or(false);
        let title_matches =
            title.contains("万能办公") || title.to_ascii_lowercase().contains("universal office");

        if pid_matches && title_matches {
            state.exact_match = hwnd;
            return 0;
        }
        if title_matches && state.title_match.is_null() {
            state.title_match = hwnd;
        }
        if pid_matches && !title.is_empty() && state.pid_match.is_null() {
            state.pid_match = hwnd;
        }
        1
    }

    let mut search = EnumSearch {
        target_pid,
        exact_match: core::ptr::null_mut(),
        title_match: core::ptr::null_mut(),
        pid_match: core::ptr::null_mut(),
    };

    unsafe {
        EnumWindows(enum_cb, (&mut search as *mut EnumSearch) as isize);
        let hwnd = if !search.exact_match.is_null() {
            search.exact_match
        } else if !search.title_match.is_null() {
            search.title_match
        } else {
            search.pid_match
        };

        if !hwnd.is_null() {
            ShowWindow(hwnd, SW_RESTORE);
            SetForegroundWindow(hwnd);
            return true;
        }
    }
    false
}

#[cfg(not(target_os = "windows"))]
pub fn focus_browser_window(_target_pid: Option<u32>) -> bool {
    false
}
