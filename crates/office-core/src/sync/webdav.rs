use std::collections::HashSet;
use std::sync::{Arc, Mutex};
use std::time::Instant;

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

        let remote_root = normalize_rel_path(&config.remote_path)?;

        let client = crate::llm_proxy::build_http_client(Some(60), None)?;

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
        let norm_rel = normalize_rel_path(rel_path)?;
        let mut url = self.base_url.clone();
        {
            let mut segments = url
                .path_segments_mut()
                .map_err(|_| AppError::Validation("WebDAV URL 不支持路径拼接".into()))?;
            segments.pop_if_empty();

            for seg in self.remote_root.split('/').filter(|s| !s.is_empty()) {
                segments.push(seg);
            }
            for seg in norm_rel.split('/').filter(|s| !s.is_empty()) {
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
        let norm = normalize_rel_path(rel_path)?;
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
                return Err(error_from_response(resp, "创建远端目录").await);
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

        let err = error_from_response(resp, "连接测试").await;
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
            return Err(error_from_response(resp, &format!("下载 {rel_path}")).await);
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
            return Err(error_from_response(resp, &format!("上传 {rel_path}")).await);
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
        Err(error_from_response(resp, &format!("删除 {rel_path}")).await)
    }
}

fn normalize_rel_path(path: &str) -> AppResult<String> {
    if path.contains('\0') || path.contains('\\') {
        return Err(AppError::Validation(format!(
            "WebDAV 路径包含非法字符: {path}"
        )));
    }
    let clean = path.trim().trim_matches('/');
    for seg in clean.split('/').filter(|s| !s.is_empty()) {
        if seg == ".." {
            return Err(AppError::Validation(format!(
                "WebDAV 路径禁止包含上级目录遍历 (..): {path}"
            )));
        }
    }
    Ok(clean.to_string())
}

async fn error_from_response(resp: reqwest::Response, op: &str) -> AppError {
    let status = resp.status();
    let body = resp.text().await.unwrap_or_default();
    let summary = extract_error_summary(&body);
    map_webdav_status(status, op, summary.as_deref())
}

fn map_webdav_status(status: StatusCode, op: &str, detail: Option<&str>) -> AppError {
    let suffix = detail
        .filter(|s| !s.is_empty())
        .map(|s| format!("（服务端返回：{s}）"))
        .unwrap_or_default();

    match status.as_u16() {
        401 => AppError::PermissionDenied(format!(
            "WebDAV 认证失败 (401)：请核对 ① 用户名是否为完整注册邮箱（非昵称/手机号）；② 密码是否为「应用专用密码」（坚果云不可使用登录密码）；③ 若刚重置密码，请重新粘贴并避免多余空格{suffix}"
        )),
        403 => AppError::PermissionDenied(format!(
            "WebDAV 访问被拒绝 (403)：请检查目录读写权限、安全策略或是否触发频控{suffix}"
        )),
        404 => AppError::NotFound(format!("WebDAV 远端路径不存在 (404)：{op}{suffix}")),
        429 => AppError::Network(format!(
            "WebDAV 请求过于频繁 (429)：请降低并发数或稍后重试{suffix}"
        )),
        507 => AppError::Network(format!("WebDAV 远端存储空间不足 (507){suffix}")),
        code => AppError::Network(format!("WebDAV {op}失败 (HTTP {code}){suffix}")),
    }
}

fn extract_error_summary(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }

    let candidate = extract_xml_message_tag(trimmed).unwrap_or_else(|| strip_markup_tags(trimmed));
    let decoded = decode_basic_xml_entities(&candidate);
    let collapsed = decoded.split_whitespace().collect::<Vec<_>>().join(" ");
    let clean = collapsed.trim();
    if clean.is_empty() {
        return None;
    }

    let truncated: String = clean.chars().take(140).collect();
    Some(if clean.chars().count() > 140 {
        format!("{truncated}…")
    } else {
        truncated
    })
}

fn extract_xml_message_tag(input: &str) -> Option<String> {
    let lower = input.to_ascii_lowercase();
    for tag in ["d:message", "s:message", "message"] {
        let open_needle = format!("<{tag}");
        let mut search_from = 0;
        while let Some(rel_start) = lower[search_from..].find(&open_needle) {
            let start = search_from + rel_start;
            let after_name = start + open_needle.len();
            let valid_boundary = lower
                .as_bytes()
                .get(after_name)
                .map(|b| matches!(*b, b'>' | b' ' | b'\t' | b'\r' | b'\n' | b'/'))
                .unwrap_or(false);
            if !valid_boundary {
                search_from = after_name;
                continue;
            }
            let Some(rel_gt) = lower[after_name..].find('>') else {
                break;
            };
            let gt_pos = after_name + rel_gt;
            if lower.as_bytes().get(gt_pos.saturating_sub(1)) == Some(&b'/') {
                search_from = gt_pos + 1;
                continue;
            }
            let close_needle = format!("</{tag}>");
            let content_start = gt_pos + 1;
            if let Some(rel_end) = lower[content_start..].find(&close_needle) {
                let text = input[content_start..content_start + rel_end].trim();
                if !text.is_empty() {
                    return Some(text.to_string());
                }
            }
            break;
        }
    }
    None
}

fn strip_markup_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_tag = false;
    for ch in input.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => {
                in_tag = false;
                out.push(' ');
            }
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out
}

fn decode_basic_xml_entities(input: &str) -> String {
    input
        .replace("&lt;", "<")
        .replace("&gt;", ">")
        .replace("&quot;", "\"")
        .replace("&apos;", "'")
        .replace("&amp;", "&")
}

#[cfg(test)]
mod tests {
    use super::*;
    use base64::engine::general_purpose::STANDARD as BASE64;
    use base64::Engine;
    use std::sync::Arc;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;
    use tokio::sync::Mutex as TokioMutex;

    #[derive(Debug, Clone)]
    struct RecordedRequest {
        method: String,
        path: String,
        auth: Option<String>,
        depth: Option<String>,
        body: Vec<u8>,
    }

    async fn spawn_mock_webdav(
        handler: impl Fn(&RecordedRequest) -> (u16, &'static str, Vec<u8>) + Send + Sync + 'static,
    ) -> (String, Arc<TokioMutex<Vec<RecordedRequest>>>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.expect("bind mock");
        let addr = listener.local_addr().expect("local addr");
        let recorded = Arc::new(TokioMutex::new(Vec::new()));
        let recorded_clone = Arc::clone(&recorded);
        let handler = Arc::new(handler);

        tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                let recorded = Arc::clone(&recorded_clone);
                let handler = Arc::clone(&handler);
                tokio::spawn(async move {
                    let mut buf = Vec::new();
                    let mut tmp = [0u8; 4096];
                    let header_end = loop {
                        let Ok(n) = socket.read(&mut tmp).await else {
                            return;
                        };
                        if n == 0 {
                            return;
                        }
                        buf.extend_from_slice(&tmp[..n]);
                        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                            break pos;
                        }
                    };
                    let header_text = String::from_utf8_lossy(&buf[..header_end]).to_string();
                    let mut lines = header_text.lines();
                    let req_line = lines.next().unwrap_or("");
                    let mut parts = req_line.split_whitespace();
                    let method = parts.next().unwrap_or("").to_string();
                    let path = parts.next().unwrap_or("").to_string();

                    let mut auth = None;
                    let mut depth = None;
                    let mut content_len = 0usize;
                    for line in lines {
                        if let Some((k, v)) = line.split_once(':') {
                            let key = k.trim().to_ascii_lowercase();
                            let val = v.trim().to_string();
                            if key == "authorization" {
                                auth = Some(val);
                            } else if key == "depth" {
                                depth = Some(val);
                            } else if key == "content-length" {
                                content_len = val.parse().unwrap_or(0);
                            }
                        }
                    }

                    let mut body = buf[header_end + 4..].to_vec();
                    while body.len() < content_len {
                        let Ok(n) = socket.read(&mut tmp).await else {
                            break;
                        };
                        if n == 0 {
                            break;
                        }
                        body.extend_from_slice(&tmp[..n]);
                    }
                    body.truncate(content_len);

                    let req = RecordedRequest {
                        method,
                        path,
                        auth,
                        depth,
                        body,
                    };
                    recorded.lock().await.push(req.clone());

                    let (status, reason, resp_body) = handler(&req);
                    let resp_head = format!(
                        "HTTP/1.1 {status} {reason}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        resp_body.len()
                    );
                    let _ = socket.write_all(resp_head.as_bytes()).await;
                    let _ = socket.write_all(&resp_body).await;
                });
            }
        });

        (format!("http://{addr}/dav/"), recorded)
    }

    #[test]
    fn extract_error_summary_parses_xml_and_plain_text() {
        let sabre_xml = r#"<?xml version="1.0" encoding="utf-8"?>
<d:error xmlns:d="DAV:" xmlns:s="http://sabredav.org/ns">
  <s:exception>Sabre\DAV\Exception\NotAuthenticated</s:exception>
  <s:message>Username or password was incorrect &amp; rejected</s:message>
</d:error>"#;
        assert_eq!(
            extract_error_summary(sabre_xml).as_deref(),
            Some("Username or password was incorrect & rejected")
        );

        let html = "<html><body><h1>401 Unauthorized</h1><p>Use app password</p></body></html>";
        assert_eq!(
            extract_error_summary(html).as_deref(),
            Some("401 Unauthorized Use app password")
        );
        assert_eq!(extract_error_summary("   \n  "), None);
    }

    #[tokio::test]
    async fn webdav_test_connection_sends_basic_auth_and_surfaces_401_detail() {
        let (base_url, recorded) = spawn_mock_webdav(|req| {
            if req.auth.as_deref()
                == Some(&format!("Basic {}", BASE64.encode("alice@example.com:app-pw-123")))
            {
                (207, "Multi-Status", b"<d:multistatus/>".to_vec())
            } else {
                (
                    401,
                    "Unauthorized",
                    br#"<d:error><s:message>Invalid app password</s:message></d:error>"#.to_vec(),
                )
            }
        })
        .await;

        let ok_adapter = WebDavAdapter::new(
            &WebDavSyncConfig {
                url: base_url.clone(),
                username: "alice@example.com".into(),
                remote_path: "/UniversalOffice/".into(),
                concurrency: 2,
            },
            "app-pw-123".into(),
        )
        .unwrap();
        let ok_res = ok_adapter.test_connection().await.unwrap();
        assert!(ok_res.ok);

        let bad_adapter = WebDavAdapter::new(
            &WebDavSyncConfig {
                url: base_url,
                username: "alice@example.com".into(),
                remote_path: "/UniversalOffice/".into(),
                concurrency: 2,
            },
            "login-pw".into(),
        )
        .unwrap();
        let bad_res = bad_adapter.test_connection().await.unwrap();
        assert!(!bad_res.ok);
        assert!(bad_res.message.contains("401"));
        assert!(bad_res.message.contains("应用专用密码"));
        assert!(bad_res.message.contains("Invalid app password"));

        let reqs = recorded.lock().await;
        assert_eq!(reqs.len(), 2);
        assert_eq!(reqs[0].method, "PROPFIND");
        assert_eq!(reqs[0].path, "/dav/UniversalOffice/");
        assert_eq!(reqs[0].depth.as_deref(), Some("0"));
    }

    #[tokio::test]
    async fn webdav_auto_mkcol_and_put_get_delete_roundtrip() {
        let store: Arc<std::sync::Mutex<std::collections::HashMap<String, Vec<u8>>>> =
            Arc::new(std::sync::Mutex::new(std::collections::HashMap::new()));
        let store_clone = Arc::clone(&store);
        let dir_exists = Arc::new(std::sync::atomic::AtomicBool::new(false));
        let dir_exists_clone = Arc::clone(&dir_exists);

        let (base_url, recorded) = spawn_mock_webdav(move |req| match req.method.as_str() {
            "PROPFIND" => {
                if dir_exists_clone.load(std::sync::atomic::Ordering::SeqCst) {
                    (207, "Multi-Status", Vec::new())
                } else {
                    (404, "Not Found", Vec::new())
                }
            }
            "MKCOL" => {
                let already = dir_exists_clone.swap(true, std::sync::atomic::Ordering::SeqCst);
                if already {
                    (405, "Method Not Allowed", Vec::new())
                } else {
                    (201, "Created", Vec::new())
                }
            }
            "PUT" => {
                store_clone
                    .lock()
                    .unwrap()
                    .insert(req.path.clone(), req.body.clone());
                (201, "Created", Vec::new())
            }
            "GET" => match store_clone.lock().unwrap().get(&req.path) {
                Some(data) => (200, "OK", data.clone()),
                None => (404, "Not Found", Vec::new()),
            },
            "DELETE" => {
                store_clone.lock().unwrap().remove(&req.path);
                (204, "No Content", Vec::new())
            }
            _ => (405, "Method Not Allowed", Vec::new()),
        })
        .await;

        let adapter = WebDavAdapter::new(
            &WebDavSyncConfig {
                url: base_url,
                username: "u@example.com".into(),
                remote_path: "/UniversalOffice/".into(),
                concurrency: 2,
            },
            "pw".into(),
        )
        .unwrap();

        let test_res = adapter.test_connection().await.unwrap();
        assert!(test_res.ok);

        adapter
            .put_bytes("meta/manifest.json", br#"{"ok":true}"#)
            .await
            .unwrap();
        let fetched = adapter.get_bytes("meta/manifest.json").await.unwrap();
        assert_eq!(fetched.as_deref(), Some(&br#"{"ok":true}"#[..]));

        adapter.delete("meta/manifest.json").await.unwrap();
        assert_eq!(adapter.get_bytes("meta/manifest.json").await.unwrap(), None);

        let reqs = recorded.lock().await;
        assert!(reqs
            .iter()
            .any(|r| r.method == "MKCOL" && r.path == "/dav/UniversalOffice/"));
        assert!(reqs
            .iter()
            .any(|r| r.method == "PUT" && r.path == "/dav/UniversalOffice/meta/manifest.json"));
    }

    #[test]
    fn webdav_normalize_rel_path_rejects_traversal_and_invalid_chars() {
        assert_eq!(
            normalize_rel_path("/meta/manifest.json/").unwrap(),
            "meta/manifest.json"
        );
        assert!(matches!(
            normalize_rel_path("../secret.json"),
            Err(AppError::Validation(_))
        ));
        assert!(matches!(
            normalize_rel_path("plugins/../../etc/passwd"),
            Err(AppError::Validation(_))
        ));
        assert!(matches!(
            normalize_rel_path("meta\\manifest.json"),
            Err(AppError::Validation(_))
        ));
        assert!(matches!(
            normalize_rel_path("meta/mani\0fest.json"),
            Err(AppError::Validation(_))
        ));
    }
}
