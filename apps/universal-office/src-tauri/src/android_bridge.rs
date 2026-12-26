#[cfg(target_os = "android")]
use std::path::Path;

#[cfg(target_os = "android")]
use office_core::{AppError, AppResult, UpdateApplyResult};
#[cfg(target_os = "android")]
use serde::{Deserialize, Serialize};
#[cfg(target_os = "android")]
use tauri::{plugin::PluginHandle, Manager};

#[cfg(target_os = "android")]
pub struct AndroidSystemBridge<R: tauri::Runtime = tauri::Wry>(pub PluginHandle<R>);

#[cfg(target_os = "android")]
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct InstallApkRequest<'a> {
    file_path: &'a str,
}

#[cfg(target_os = "android")]
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct InstallApkResponse {
    status: String,
    message: Option<String>,
}

#[cfg(target_os = "android")]
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenExternalUrlRequest<'a> {
    url: &'a str,
}

#[cfg(target_os = "android")]
impl<R: tauri::Runtime> AndroidSystemBridge<R> {
    pub async fn install_apk(&self, canonical_path: &Path) -> AppResult<UpdateApplyResult> {
        let path_str = canonical_path.to_string_lossy().into_owned();
        let response: InstallApkResponse = self
            .0
            .run_mobile_plugin_async("installApk", InstallApkRequest { file_path: &path_str })
            .await
            .map_err(|e| AppError::Validation(format!("拉起 Android 安装器失败: {e}")))?;

        let (mode, default_message) = if response.status == "permission_required" {
            (
                "android_permission_required",
                "请在系统设置中允许安装未知应用，授权返回后将自动继续安装",
            )
        } else {
            (
                "android_installer_launched",
                "已唤起系统安装器，请按提示完成覆盖升级",
            )
        };

        let message = response
            .message
            .map(|m| m.trim().to_string())
            .filter(|m| !m.is_empty())
            .unwrap_or_else(|| default_message.to_string());

        Ok(UpdateApplyResult {
            ok: true,
            mode: mode.to_string(),
            should_exit: false,
            message,
        })
    }

    pub async fn open_external_url(&self, safe_url: &str) -> AppResult<()> {
        let _: serde_json::Value = self
            .0
            .run_mobile_plugin_async("openExternalUrl", OpenExternalUrlRequest { url: safe_url })
            .await
            .map_err(|e| AppError::Validation(format!("打开外部浏览器失败: {e}")))?;
        Ok(())
    }
}

pub fn init<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("uoffice-android")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            {
                let handle =
                    _api.register_android_plugin("com.uoffice.desktop", "AndroidSystemPlugin")?;
                _app.manage(AndroidSystemBridge(handle));
            }
            Ok(())
        })
        .build()
}
