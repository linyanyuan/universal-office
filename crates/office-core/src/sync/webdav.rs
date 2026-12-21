use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use reqwest::{Method, StatusCode};
use tokio::sync::Semaphore;
use url::Url;

use crate::error::{AppError, AppResult};
use crate::sync::{SyncTestResult, WebDavSyncConfig};

#[derive(Debug, Clone)]
pub struct WebDavAdapter {
    client: reqwest::Client,
    base_url: Url,
    remote_root: String,
    username: String,
    password: String,
    semaphore: Arc<Semaphore>,
    ensured_dirs: Arc<Mutex<HashSet<String>>>,
}

impl WebDavAdapter {
    pub fn new(config: &WebDavSyncConfig, password: String) -> AppResult<Self> {
        let raw_url = config.url.trim();
        if raw_url.is_empty() {
            return Err(AppError::Validation("WebDAV 服务器地址不能为空".into()));
        }
        let base_url = Url::parse(raw_url)
            .map_err(|e| AppError::Validation(format!("WebDAV 地址格式无效: {e}")))?;
        if base_url.scheme() != "http" && base_url.scheme() != "https" {
            return Err(AppError::Validation(
                "WebDAV 地址仅支持 http:// 或 https:// 协议".into(),
            ));
        }
        let username = config.username.trim().to_string();
        if username.is_empty() {
            return Err(AppError::Validation("WebDAV 用户名不能为空".into()));
        }
        if password.is_empty() {
            return Err(AppError::Validation(
                "WebDAV 密码不能为空（坚果云请填写应用专用密码）".into(),
            ));
        }

        let concurrency = if config.concurrency == 0 {
            2
        } else {
            config.concurrency.clamp(1, 8) as usize
        };

        let remote_root = normalize_rel_path(&config.remote_path);

        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(60))
            .build()?;

        Ok(Self {
            client,
            base_url,
            remote_root,
            username,
            password,
            semaphore: Arc::new(Semaphore::new(concurrency)),
            ensured_dirs: Arc::new(Mutex::new(HashSet::new())),
        })
    }

    fn build_url(&self, rel_path: &str, trailing_slash: bool) -> AppResult<Url> {
        let mut url = self.base_url.clone();
        {
            let mut segments = url
                .path_segments_mut()
                .map_err(|_| AppError::Validation("WebDAV URL 不支持路径拼接".into()))?;
            segments.pop_if_empty();

            for seg in self.remote_root.split('/').filter(|s| !s.is_empty()) {
                segments.push(seg);
            }
            for seg in normalize_rel_path(rel_path)
                .split('/')
                .filter(|s| !s.is_empty())
            {
                segments.push(seg);
            }
            if trailing_slash {
                segments.push("");
            }
        }
        Ok(url)
    }

    fn build_root_dir_url(&self, dir_segments: &[&str]) -> AppResult<Url> {
        let mut url = self.base_url.clone();
        {
            let mut segments = url
                .path_segments_mut()
                .map_err(|_| AppError::Validation("WebDAV URL 不支持路径拼接".into()))?;
            segments.pop_if_empty();
            for seg in dir_segments {
                if !seg.is_empty() {
                    segments.push(seg);
                }
            }
            segments.push("");
        }
        Ok(url)
    }

    async fn ensure_parent_dir(&self, rel_path: &str) -> AppResult<()> {
        let norm = normalize_rel_path(rel_path);
        let parent = match norm.rsplit_once('/') {
            Some((dir, _)) => dir.to_string(),
            None => String::new(),
        };

        let full_dir_key = if parent.is_empty() {
            self.remote_root.clone()
        } else if self.remote_root.is_empty() {
            parent.clone()
        } else {
            format!("{}/{parent}", self.remote_root)
        };

        if full_dir_key.is_empty() {
            return Ok(());
        }

        if let Ok(cache) = self.ensured_dirs.lock() {
            if cache.contains(&full_dir_key) {
                return Ok(());
            }
        }

        let parts: Vec<&str> = full_dir_key.split('/').filter(|s| !s.is_empty()).collect();
        let mkcol = Method::from_bytes(b"MKCOL")
            .map_err(|e| AppError::Internal(format!("构造 MKCOL 方法失败: {e}")))?;

        let mut prefix = Vec::with_capacity(parts.len());
        for part in parts {
            prefix.push(part);
            let key = prefix.join("/");
            let already = self
                .ensured_dirs
                .lock()
                .map(|c| c.contains(&key))
                .unwrap_or(false);
            if already {
                continue;
            }

            let url = self.build_root_dir_url(&prefix)?;
            let _permit = self
                .semaphore
                .acquire()
                .await
                .map_err(|_| AppError::Internal("WebDAV 并发信号量已关闭".into()))?;
            let resp = self
                .client
                .request(mkcol.clone(), url)
                .basic_auth(&self.username, Some(&self.password))
                .send()
                .await
                .map_err(|e| AppError::Network(format!("WebDAV 创建目录失败: {e}")))?;

            let status = resp.status();
            if status.is_success()
                || status == StatusCode::METHOD_NOT_ALLOWED
                || status == StatusCode::MOVED_PERMANENTLY
                || status == StatusCode::FOUND
                || status == StatusCode::CONFLICT
            {
                // 405 = directory already exists on standard WebDAV servers (including Jianguoyun)
                if let Ok(mut cache) = self.ensured_dirs.lock() {
                    cache.insert(key);
                }
            } else {
                return Err(map_webdav_status(status, "创建远端目录"));
            }
        }

        Ok(())
    }

    pub async fn test_connection(&self) -> AppResult<SyncTestResult> {
        let started = Instant::now();
        let propfind = Method::from_bytes(b"PROPFIND")
            .map_err(|e| AppError::Internal(format!("构造 PROPFIND 方法失败: {e}")))?;

        let target_url = self.build_url("", true)?;
        let resp = {
            let _permit = self
                .semaphore
                .acquire()
                .await
                .map_err(|_| AppError::Internal("WebDAV 并发信号量已关闭".into()))?;
            self.client
                .request(propfind, target_url)
                .basic_auth(&self.username, Some(&self.password))
                .header("Depth", "0")
                .send()
                .await
                .map_err(|e| AppError::Network(format!("无法连接 WebDAV 服务器: {e}")))?
        };

        let status = resp.status();
        let latency_ms = started.elapsed().as_millis() as u64;

        if status.is_success() || status == StatusCode::MULTI_STATUS {
            return Ok(SyncTestResult {
                ok: true,
                latency_ms,
                message: "WebDAV 连接成功，远端同步目录可访问".to_string(),
            });
        }

        if status == StatusCode::NOT_FOUND && !self.remote_root.is_empty() {
            // Try creating the configured remote directory automatically.
            self.ensure_parent_dir("probe").await?;
            return Ok(SyncTestResult {
                ok: true,
                latency_ms: started.elapsed().as_millis() as u64,
                message: "WebDAV 连接成功，已自动创建远端同步目录".to_string(),
            });
        }

        let err = map_webdav_status(status, "连接测试");
        Ok(SyncTestResult {
            ok: false,
            latency_ms,
            message: err.detail().unwrap_or("WebDAV 连接测试失败").to_string(),
        })
    }

    pub async fn get_bytes(&self, rel_path: &str) -> AppResult<Option<Vec<u8>>> {
        let url = self.build_url(rel_path, false)?;
        let _permit = self
            .semaphore
            .acquire()
            .await
            .map_err(|_| AppError::Internal("WebDAV 并发信号量已关闭".into()))?;

        let resp = self
            .client
            .get(url)
            .basic_auth(&self.username, Some(&self.password))
            .send()
            .await
            .map_err(|e| AppError::Network(format!("WebDAV 下载失败 ({rel_path}): {e}")))?;

        let status = resp.status();
        if status == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !status.is_success() {
            return Err(map_webdav_status(status, &format!("下载 {rel_path}")));
        }

        let bytes = resp
            .bytes()
            .await
            .map_err(|e| AppError::Network(format!("读取 WebDAV 响应体失败: {e}")))?;
        Ok(Some(bytes.to_vec()))
    }

    pub async fn put_bytes(&self, rel_path: &str, data: &[u8]) -> AppResult<Option<String>> {
        self.ensure_parent_dir(rel_path).await?;
        let url = self.build_url(rel_path, false)?;
        let _permit = self
            .semaphore
            .acquire()
            .await
            .map_err(|_| AppError::Internal("WebDAV 并发信号量已关闭".into()))?;

        let resp = self
            .client
            .put(url)
            .basic_auth(&self.username, Some(&self.password))
            .body(data.to_vec())
            .send()
            .await
            .map_err(|e| AppError::Network(format!("WebDAV 上传失败 ({rel_path}): {e}")))?;

        let status = resp.status();
        if !status.is_success() {
            return Err(map_webdav_status(status, &format!("上传 {rel_path}")));
        }

        let etag = resp
            .headers()
            .get("etag")
            .and_then(|v| v.to_str().ok())
            .map(|s| s.trim_matches('"').to_string());
        Ok(etag)
    }

    pub async fn delete(&self, rel_path: &str) -> AppResult<()> {
        let url = self.build_url(rel_path, false)?;
        let _permit = self
            .semaphore
            .acquire()
            .await
            .map_err(|_| AppError::Internal("WebDAV 并发信号量已关闭".into()))?;

        let resp = self
            .client
            .delete(url)
            .basic_auth(&self.username, Some(&self.password))
            .send()
            .await
            .map_err(|e| AppError::Network(format!("WebDAV 删除失败 ({rel_path}): {e}")))?;

        let status = resp.status();
        if status == StatusCode::NOT_FOUND || status.is_success() {
            return Ok(());
        }
        Err(map_webdav_status(status, &format!("删除 {rel_path}")))
    }
}

fn normalize_rel_path(path: &str) -> String {
    path.trim()
        .replace('\\', "/")
        .trim_matches('/')
        .to_string()
}

fn map_webdav_status(status: StatusCode, op: &str) -> AppError {
    match status.as_u16() {
        401 => AppError::PermissionDenied(
            "WebDAV 认证失败 (401)：请检查用户名与应用专用密码（坚果云需使用应用密码）".into(),
        ),
        403 => AppError::PermissionDenied(
            "WebDAV 访问被拒绝 (403)：请检查目录读写权限或服务端安全策略".into(),
        ),
        404 => AppError::NotFound(format!("WebDAV 远端路径不存在 (404)：{op}")),
        429 => AppError::Network(
            "WebDAV 请求过于频繁 (429)：请降低并发数或稍后重试".into(),
        ),
        507 => AppError::Network("WebDAV 远端存储空间不足 (507)".into()),
        code => AppError::Network(format!("WebDAV {op}失败 (HTTP {code})")),
    }
}
