use std::collections::{HashMap, HashSet};
#[cfg(target_os = "android")]
use std::path::Path;

use office_core::{AppError, AppResult};
#[cfg(target_os = "android")]
use office_core::UpdateApplyResult;
use serde::{Deserialize, Serialize};
#[cfg(target_os = "android")]
use tauri::{plugin::PluginHandle, Manager};

pub const MAX_REMINDERS_PER_PLUGIN: usize = 64;
const MAX_PLUGIN_ID_LEN: usize = 100;
const MAX_REMINDER_ID_LEN: usize = 80;
const MAX_REMINDER_TITLE_LEN: usize = 120;
const MAX_REMINDER_BODY_LEN: usize = 240;
const MAX_VIEW_ID_LEN: usize = 80;
const MAX_PARAMS_ENTRIES: usize = 16;
const MAX_PARAM_KEY_LEN: usize = 64;
const MAX_PARAM_VALUE_LEN: usize = 256;

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NotificationPermissionStatus {
    pub supported: bool,
    pub notification_granted: bool,
    pub exact_alarm_granted: bool,
    pub background_supported: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalReminderInput {
    pub id: String,
    pub title: String,
    #[serde(default)]
    pub body: Option<String>,
    pub trigger_at_ms: i64,
    #[serde(default)]
    pub view_id: Option<String>,
    #[serde(default)]
    pub params: Option<HashMap<String, String>>,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NotificationSyncResult {
    pub scheduled: usize,
    pub cancelled: usize,
    pub exact_alarm_granted: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct NotificationLaunchTarget {
    pub plugin_id: String,
    #[serde(default)]
    pub view_id: Option<String>,
    #[serde(default)]
    pub params: Option<HashMap<String, String>>,
}

pub fn validate_notification_plugin_id(plugin_id: &str) -> AppResult<String> {
    let trimmed = plugin_id.trim();
    if trimmed.is_empty() || trimmed.len() > MAX_PLUGIN_ID_LEN {
        return Err(AppError::Validation(
            "插件 ID 不能为空且长度不能超过 100 个字符".into(),
        ));
    }
    if !trimmed
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-'))
    {
        return Err(AppError::Validation(
            "插件 ID 仅允许包含字母、数字、点、下划线和短横线".into(),
        ));
    }
    Ok(trimmed.to_string())
}

fn sanitize_single_line_text(raw: &str, max_chars: usize) -> String {
    let mut out = String::with_capacity(raw.len().min(max_chars * 4));
    let mut count = 0usize;
    let mut prev_space = false;

    for ch in raw.trim().chars() {
        let normalized = if matches!(ch, '\r' | '\n' | '\t') || (ch as u32) < 0x20 || (ch as u32) == 0x7F {
            ' '
        } else {
            ch
        };
        if normalized == ' ' {
            if prev_space || out.is_empty() {
                continue;
            }
            prev_space = true;
        } else {
            prev_space = false;
        }
        if count >= max_chars {
            break;
        }
        out.push(normalized);
        count += 1;
    }

    out.trim_end().to_string()
}

pub fn normalize_reminders(reminders: Vec<LocalReminderInput>) -> Vec<LocalReminderInput> {
    let mut normalized = Vec::with_capacity(reminders.len().min(MAX_REMINDERS_PER_PLUGIN));
    let mut seen_ids = HashSet::new();

    for item in reminders {
        if normalized.len() >= MAX_REMINDERS_PER_PLUGIN {
            break;
        }
        if item.trigger_at_ms <= 0 {
            continue;
        }
        let id = sanitize_single_line_text(&item.id, MAX_REMINDER_ID_LEN);
        if id.is_empty() || !seen_ids.insert(id.clone()) {
            continue;
        }
        let title = sanitize_single_line_text(&item.title, MAX_REMINDER_TITLE_LEN);
        if title.is_empty() {
            continue;
        }
        let body = item
            .body
            .as_deref()
            .map(|b| sanitize_single_line_text(b, MAX_REMINDER_BODY_LEN))
            .filter(|b| !b.is_empty());
        let view_id = item
            .view_id
            .as_deref()
            .map(|v| sanitize_single_line_text(v, MAX_VIEW_ID_LEN))
            .filter(|v| !v.is_empty());
        let params = item.params.and_then(|raw_map| {
            let mut clean_map = HashMap::new();
            for (k, v) in raw_map {
                if clean_map.len() >= MAX_PARAMS_ENTRIES {
                    break;
                }
                let ck = sanitize_single_line_text(&k, MAX_PARAM_KEY_LEN);
                if ck.is_empty() {
                    continue;
                }
                let cv = sanitize_single_line_text(&v, MAX_PARAM_VALUE_LEN);
                clean_map.insert(ck, cv);
            }
            if clean_map.is_empty() {
                None
            } else {
                Some(clean_map)
            }
        });

        normalized.push(LocalReminderInput {
            id,
            title,
            body,
            trigger_at_ms: item.trigger_at_ms,
            view_id,
            params,
        });
    }

    normalized
}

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
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SyncRemindersRequest<'a> {
    plugin_id: &'a str,
    reminders: &'a [LocalReminderInput],
}

#[cfg(target_os = "android")]
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct CancelPluginRemindersRequest<'a> {
    plugin_id: &'a str,
}

#[cfg(target_os = "android")]
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct SetSystemBarsRequest<'a> {
    background_color: &'a str,
    is_dark: bool,
}

#[cfg(target_os = "android")]
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ConsumeLaunchTargetResponse {
    #[serde(default)]
    target: Option<NotificationLaunchTarget>,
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

    pub async fn get_notification_permission_status(&self) -> AppResult<NotificationPermissionStatus> {
        self.0
            .run_mobile_plugin_async("getNotificationPermissionStatus", serde_json::json!({}))
            .await
            .map_err(|e| AppError::Internal(format!("查询 Android 通知权限状态失败: {e}")))
    }

    pub async fn request_notification_permission(&self) -> AppResult<NotificationPermissionStatus> {
        self.0
            .run_mobile_plugin_async("requestNotificationPermission", serde_json::json!({}))
            .await
            .map_err(|e| AppError::Internal(format!("请求 Android 通知权限失败: {e}")))
    }

    pub async fn open_exact_alarm_settings(&self) -> AppResult<()> {
        let _: serde_json::Value = self
            .0
            .run_mobile_plugin_async("openExactAlarmSettings", serde_json::json!({}))
            .await
            .map_err(|e| AppError::Internal(format!("打开 Android 精确闹钟设置失败: {e}")))?;
        Ok(())
    }

    pub async fn sync_reminders(
        &self,
        plugin_id: &str,
        reminders: &[LocalReminderInput],
    ) -> AppResult<NotificationSyncResult> {
        self.0
            .run_mobile_plugin_async(
                "syncReminders",
                SyncRemindersRequest {
                    plugin_id,
                    reminders,
                },
            )
            .await
            .map_err(|e| AppError::Internal(format!("同步 Android 本地定时提醒失败: {e}")))
    }

    pub async fn cancel_plugin_reminders(&self, plugin_id: &str) -> AppResult<()> {
        let _: serde_json::Value = self
            .0
            .run_mobile_plugin_async(
                "cancelPluginReminders",
                CancelPluginRemindersRequest { plugin_id },
            )
            .await
            .map_err(|e| AppError::Internal(format!("取消 Android 插件定时提醒失败: {e}")))?;
        Ok(())
    }

    pub async fn consume_notification_launch_target(
        &self,
    ) -> AppResult<Option<NotificationLaunchTarget>> {
        let resp: ConsumeLaunchTargetResponse = self
            .0
            .run_mobile_plugin_async("consumeNotificationLaunchTarget", serde_json::json!({}))
            .await
            .map_err(|e| AppError::Internal(format!("读取 Android 通知跳转目标失败: {e}")))?;
        Ok(resp.target)
    }

    pub async fn set_system_bars(&self, background_color: &str, is_dark: bool) -> AppResult<()> {
        let _: serde_json::Value = self
            .0
            .run_mobile_plugin_async(
                "setSystemBars",
                SetSystemBarsRequest {
                    background_color,
                    is_dark,
                },
            )
            .await
            .map_err(|e| AppError::Internal(format!("更新 Android 系统栏颜色失败: {e}")))?;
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_notification_plugin_id() {
        assert_eq!(
            validate_notification_plugin_id("com.uoffice.todo-app_1").unwrap(),
            "com.uoffice.todo-app_1"
        );
        assert!(validate_notification_plugin_id("").is_err());
        assert!(validate_notification_plugin_id("   ").is_err());
        assert!(validate_notification_plugin_id("bad/plugin").is_err());
        assert!(validate_notification_plugin_id(&"a".repeat(101)).is_err());
    }

    #[test]
    fn normalizes_and_caps_reminders() {
        let mut raw = Vec::new();
        for i in 0..80 {
            raw.push(LocalReminderInput {
                id: format!("rem-{i}-{}", "x".repeat(90)),
                title: format!("标题\r\n{i}-{}", "字".repeat(140)),
                body: Some(format!("正文\t{}", "文".repeat(260))),
                trigger_at_ms: 1_800_000_000_000 + i as i64,
                view_id: Some("main-view".to_string()),
                params: Some(HashMap::from([(
                    "itemId".to_string(),
                    format!("val-{i}"),
                )])),
            });
        }
        // Invalid items should be skipped
        raw.insert(
            0,
            LocalReminderInput {
                id: "   ".to_string(),
                title: "no id".to_string(),
                body: None,
                trigger_at_ms: 1_800_000_000_000,
                view_id: None,
                params: None,
            },
        );
        raw.insert(
            1,
            LocalReminderInput {
                id: "bad-time".to_string(),
                title: "past".to_string(),
                body: None,
                trigger_at_ms: 0,
                view_id: None,
                params: None,
            },
        );

        let cleaned = normalize_reminders(raw);
        assert_eq!(cleaned.len(), MAX_REMINDERS_PER_PLUGIN);
        assert_eq!(cleaned[0].id.chars().count(), MAX_REMINDER_ID_LEN);
        assert_eq!(cleaned[0].title.chars().count(), MAX_REMINDER_TITLE_LEN);
        assert_eq!(
            cleaned[0].body.as_ref().unwrap().chars().count(),
            MAX_REMINDER_BODY_LEN
        );
        assert!(!cleaned[0].title.contains('\n'));
    }
}
