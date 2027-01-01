use std::path::PathBuf;

pub async fn pick_file(filter_label: Option<&str>, exts: &[&str]) -> Option<PathBuf> {
    #[cfg(not(target_os = "linux"))]
    {
        let mut dialog = rfd::AsyncFileDialog::new();
        if !exts.is_empty() {
            dialog = dialog.add_filter(filter_label.unwrap_or("Files"), exts);
        }
        dialog.pick_file().await.map(|h| h.path().to_path_buf())
    }

    #[cfg(target_os = "linux")]
    {
        linux_dialog::pick_file(filter_label, exts).await
    }
}

pub async fn pick_files(filter_label: Option<&str>, exts: &[&str]) -> Option<Vec<PathBuf>> {
    #[cfg(not(target_os = "linux"))]
    {
        let mut dialog = rfd::AsyncFileDialog::new();
        if !exts.is_empty() {
            dialog = dialog.add_filter(filter_label.unwrap_or("Files"), exts);
        }
        dialog
            .pick_files()
            .await
            .map(|list| list.into_iter().map(|h| h.path().to_path_buf()).collect())
    }

    #[cfg(target_os = "linux")]
    {
        linux_dialog::pick_files(filter_label, exts).await
    }
}

pub async fn pick_folder() -> Option<PathBuf> {
    #[cfg(not(target_os = "linux"))]
    {
        rfd::AsyncFileDialog::new()
            .pick_folder()
            .await
            .map(|h| h.path().to_path_buf())
    }

    #[cfg(target_os = "linux")]
    {
        linux_dialog::pick_folder().await
    }
}

pub async fn save_file(
    default_name: &str,
    filter_label: Option<&str>,
    exts: &[&str],
) -> Option<PathBuf> {
    #[cfg(not(target_os = "linux"))]
    {
        let mut dialog = rfd::AsyncFileDialog::new().set_file_name(default_name);
        if !exts.is_empty() {
            dialog = dialog.add_filter(filter_label.unwrap_or("Files"), exts);
        }
        dialog.save_file().await.map(|h| h.path().to_path_buf())
    }

    #[cfg(target_os = "linux")]
    {
        linux_dialog::save_file(default_name, filter_label, exts).await
    }
}

#[cfg(target_os = "linux")]
mod linux_dialog {
    use std::path::PathBuf;
    use tokio::process::Command;

    #[derive(Clone, Copy)]
    enum Backend {
        Zenity,
        Qarma,
        Kdialog,
    }

    fn command_exists(bin: &str) -> bool {
        if let Some(paths) = std::env::var_os("PATH") {
            for dir in std::env::split_paths(&paths) {
                let candidate = dir.join(bin);
                if candidate.is_file() {
                    return true;
                }
            }
        }
        false
    }

    fn detect_backend() -> Option<(Backend, &'static str)> {
        if command_exists("zenity") {
            Some((Backend::Zenity, "zenity"))
        } else if command_exists("qarma") {
            Some((Backend::Qarma, "qarma"))
        } else if command_exists("kdialog") {
            Some((Backend::Kdialog, "kdialog"))
        } else {
            None
        }
    }

    fn format_zenity_filter(label: Option<&str>, exts: &[&str]) -> Option<String> {
        let patterns: Vec<String> = exts
            .iter()
            .map(|e| e.trim().trim_start_matches('.'))
            .filter(|e| !e.is_empty())
            .map(|e| format!("*.{e}"))
            .collect();
        if patterns.is_empty() {
            return None;
        }
        let name = label.unwrap_or("Supported Files").replace('|', " ");
        Some(format!("{} | {}", name, patterns.join(" ")))
    }

    fn format_kdialog_filter(label: Option<&str>, exts: &[&str]) -> String {
        let patterns: Vec<String> = exts
            .iter()
            .map(|e| e.trim().trim_start_matches('.'))
            .filter(|e| !e.is_empty())
            .map(|e| format!("*.{e}"))
            .collect();
        if patterns.is_empty() {
            "*".to_string()
        } else {
            let name = label.unwrap_or("Supported Files");
            format!("{} ({})", name, patterns.join(" "))
        }
    }

    async fn run_dialog(bin: &str, args: &[String]) -> Option<String> {
        let output = match Command::new(bin).args(args).output().await {
            Ok(out) => out,
            Err(err) => {
                tracing::warn!("Failed to launch Linux file dialog '{}': {}", bin, err);
                return None;
            }
        };
        if !output.status.success() {
            return None;
        }
        let text = String::from_utf8_lossy(&output.stdout)
            .trim_end_matches(&['\r', '\n'][..])
            .to_string();
        if text.is_empty() {
            None
        } else {
            Some(text)
        }
    }

    pub async fn pick_file(filter_label: Option<&str>, exts: &[&str]) -> Option<PathBuf> {
        let (backend, bin) = detect_backend()?;
        let mut args = Vec::new();
        match backend {
            Backend::Zenity | Backend::Qarma => {
                args.push("--file-selection".to_string());
                if let Some(filter) = format_zenity_filter(filter_label, exts) {
                    args.push(format!("--file-filter={filter}"));
                }
            }
            Backend::Kdialog => {
                args.push("--getopenfilename".to_string());
                args.push(".".to_string());
                args.push(format_kdialog_filter(filter_label, exts));
            }
        }
        run_dialog(bin, &args).await.map(PathBuf::from)
    }

    pub async fn pick_files(filter_label: Option<&str>, exts: &[&str]) -> Option<Vec<PathBuf>> {
        let (backend, bin) = detect_backend()?;
        let mut args = Vec::new();
        match backend {
            Backend::Zenity | Backend::Qarma => {
                args.push("--file-selection".to_string());
                args.push("--multiple".to_string());
                args.push("--separator=\n".to_string());
                if let Some(filter) = format_zenity_filter(filter_label, exts) {
                    args.push(format!("--file-filter={filter}"));
                }
            }
            Backend::Kdialog => {
                args.push("--getopenfilename".to_string());
                args.push("--multiple".to_string());
                args.push("--separate-output".to_string());
                args.push(".".to_string());
                args.push(format_kdialog_filter(filter_label, exts));
            }
        }
        let raw = run_dialog(bin, &args).await?;
        let paths: Vec<PathBuf> = raw
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty())
            .map(PathBuf::from)
            .collect();
        if paths.is_empty() {
            None
        } else {
            Some(paths)
        }
    }

    pub async fn pick_folder() -> Option<PathBuf> {
        let (backend, bin) = detect_backend()?;
        let args = match backend {
            Backend::Zenity | Backend::Qarma => {
                vec!["--file-selection".to_string(), "--directory".to_string()]
            }
            Backend::Kdialog => vec!["--getexistingdirectory".to_string(), ".".to_string()],
        };
        run_dialog(bin, &args).await.map(PathBuf::from)
    }

    pub async fn save_file(
        default_name: &str,
        filter_label: Option<&str>,
        exts: &[&str],
    ) -> Option<PathBuf> {
        let (backend, bin) = detect_backend()?;
        let mut args = Vec::new();
        match backend {
            Backend::Zenity | Backend::Qarma => {
                args.push("--file-selection".to_string());
                args.push("--save".to_string());
                args.push("--confirm-overwrite".to_string());
                args.push(format!("--filename={default_name}"));
                if let Some(filter) = format_zenity_filter(filter_label, exts) {
                    args.push(format!("--file-filter={filter}"));
                }
            }
            Backend::Kdialog => {
                args.push("--getsavefilename".to_string());
                args.push(default_name.to_string());
                args.push(format_kdialog_filter(filter_label, exts));
            }
        }
        run_dialog(bin, &args).await.map(PathBuf::from)
    }
}
