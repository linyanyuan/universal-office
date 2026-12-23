use std::time::Instant;

use chrono::Utc;
use hmac::{Hmac, Mac};
use reqwest::StatusCode;
use sha2::{Digest, Sha256};
use url::Url;

use crate::error::{AppError, AppResult};
use crate::sync::{S3SyncConfig, SyncTestResult};

type HmacSha256 = Hmac<Sha256>;

#[derive(Debug, Clone)]
pub struct SigV4Signature {
    pub authorization: String,
    pub amz_date: String,
    pub payload_hash: String,
    pub host: String,
    pub canonical_request: String,
    pub string_to_sign: String,
    pub signature: String,
}

#[derive(Debug, Clone)]
pub struct S3Adapter {
    client: reqwest::Client,
    endpoint: Url,
    region: String,
    bucket: String,
    access_key_id: String,
    secret_access_key: String,
    prefix: String,
    force_path_style: bool,
}

impl S3Adapter {
    pub fn new(config: &S3SyncConfig, secret_access_key: String) -> AppResult<Self> {
        let raw_endpoint = config.endpoint.trim();
        if raw_endpoint.is_empty() {
            return Err(AppError::Validation("S3 Endpoint 地址不能为空".into()));
        }
        let endpoint = Url::parse(raw_endpoint)
            .map_err(|e| AppError::Validation(format!("S3 Endpoint URL 格式无效: {e}")))?;
        if endpoint.scheme() != "http" && endpoint.scheme() != "https" {
            return Err(AppError::Validation(
                "S3 Endpoint 仅支持 http:// 或 https:// 协议".into(),
            ));
        }

        let bucket = config.bucket.trim().to_string();
        if bucket.is_empty() {
            return Err(AppError::Validation("S3 Bucket 名称不能为空".into()));
        }
        let access_key_id = config.access_key_id.trim().to_string();
        if access_key_id.is_empty() {
            return Err(AppError::Validation("S3 Access Key ID 不能为空".into()));
        }
        if secret_access_key.is_empty() {
            return Err(AppError::Validation("S3 Secret Access Key 不能为空".into()));
        }
        let region = if config.region.trim().is_empty() {
            "us-east-1".to_string()
        } else {
            config.region.trim().to_string()
        };

        let prefix = validate_clean_rel_path(&config.prefix)?;

        let client = crate::llm_proxy::build_http_client(Some(60), None)?;

        Ok(Self {
            client,
            endpoint,
            region,
            bucket,
            access_key_id,
            secret_access_key,
            prefix,
            force_path_style: config.force_path_style,
        })
    }

    fn object_key(&self, rel_path: &str) -> AppResult<String> {
        let clean = validate_clean_rel_path(rel_path)?;
        if self.prefix.is_empty() {
            Ok(clean)
        } else if clean.is_empty() {
            Ok(self.prefix.clone())
        } else {
            Ok(format!("{}/{clean}", self.prefix))
        }
    }

    fn build_target(&self, object_key: Option<&str>) -> AppResult<(String, String, String)> {
        let base_host = self
            .endpoint
            .host_str()
            .ok_or_else(|| AppError::Validation("S3 Endpoint 缺少主机名".into()))?;
        let port_suffix = match self.endpoint.port() {
            Some(p) => format!(":{p}"),
            None => String::new(),
        };

        let base_path = self.endpoint.path().trim_matches('/');

        if self.force_path_style {
            let host = format!("{base_host}{port_suffix}");
            let mut segments = Vec::new();
            if !base_path.is_empty() {
                for seg in base_path.split('/').filter(|s| !s.is_empty()) {
                    segments.push(aws_uri_encode(seg, true));
                }
            }
            segments.push(aws_uri_encode(&self.bucket, true));
            if let Some(key) = object_key {
                for seg in key.split('/').filter(|s| !s.is_empty()) {
                    segments.push(aws_uri_encode(seg, true));
                }
            }
            let canonical_uri = format!("/{}", segments.join("/"));
            let url = format!("{}://{}{}", self.endpoint.scheme(), host, canonical_uri);
            Ok((url, host, canonical_uri))
        } else {
            let host = format!("{}.{base_host}{port_suffix}", self.bucket);
            let mut segments = Vec::new();
            if !base_path.is_empty() {
                for seg in base_path.split('/').filter(|s| !s.is_empty()) {
                    segments.push(aws_uri_encode(seg, true));
                }
            }
            if let Some(key) = object_key {
                for seg in key.split('/').filter(|s| !s.is_empty()) {
                    segments.push(aws_uri_encode(seg, true));
                }
            }
            let canonical_uri = if segments.is_empty() {
                "/".to_string()
            } else {
                format!("/{}", segments.join("/"))
            };
            let url = format!("{}://{}{}", self.endpoint.scheme(), host, canonical_uri);
            Ok((url, host, canonical_uri))
        }
    }

    async fn send_signed(
        &self,
        method: reqwest::Method,
        object_key: Option<&str>,
        query: &[(&str, &str)],
        payload: &[u8],
    ) -> AppResult<reqwest::Response> {
        let (base_url, host, canonical_uri) = self.build_target(object_key)?;
        let amz_date = Utc::now().format("%Y%m%dT%H%M%SZ").to_string();
        let sig = sign_v4_request(
            method.as_str(),
            &host,
            &canonical_uri,
            query,
            payload,
            &self.access_key_id,
            &self.secret_access_key,
            &self.region,
            "s3",
            &amz_date,
        );

        let full_url = if query.is_empty() {
            base_url
        } else {
            format!("{}?{}", base_url, build_canonical_query_string(query))
        };

        let mut req = self
            .client
            .request(method, &full_url)
            .header("Host", &sig.host)
            .header("x-amz-date", &sig.amz_date)
            .header("x-amz-content-sha256", &sig.payload_hash)
            .header("Authorization", &sig.authorization);

        if !payload.is_empty() {
            req = req.body(payload.to_vec());
        }

        req.send()
            .await
            .map_err(|e| AppError::Network(format!("S3 请求发送失败: {e}")))
    }

    pub async fn test_connection(&self) -> AppResult<SyncTestResult> {
        let started = Instant::now();
        let mut query = vec![("list-type", "2"), ("max-keys", "1")];
        if !self.prefix.is_empty() {
            query.push(("prefix", self.prefix.as_str()));
        }

        let resp = self
            .send_signed(reqwest::Method::GET, None, &query, &[])
            .await?;
        let status = resp.status();
        let latency_ms = started.elapsed().as_millis() as u64;

        if status.is_success() {
            return Ok(SyncTestResult {
                ok: true,
                latency_ms,
                message: format!("S3 连接成功，存储桶 {} 可正常访问", self.bucket),
            });
        }

        let err = map_s3_status(status, "连接测试");
        Ok(SyncTestResult {
            ok: false,
            latency_ms,
            message: err.detail().unwrap_or("S3 连接测试失败").to_string(),
        })
    }

    pub async fn head_object(&self, rel_path: &str) -> AppResult<Option<String>> {
        let key = self.object_key(rel_path)?;
        let resp = self
            .send_signed(reqwest::Method::HEAD, Some(&key), &[], &[])
            .await?;
        let status = resp.status();
        if status == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !status.is_success() {
            return Err(map_s3_status(status, &format!("检查对象 {rel_path}")));
        }
        let etag = resp
            .headers()
            .get("etag")
            .and_then(|v| v.to_str().ok())
            .map(|s| s.trim_matches('"').to_string())
            .unwrap_or_default();
        Ok(Some(etag))
    }

    pub async fn get_bytes(&self, rel_path: &str) -> AppResult<Option<Vec<u8>>> {
        let key = self.object_key(rel_path)?;
        let resp = self
            .send_signed(reqwest::Method::GET, Some(&key), &[], &[])
            .await?;
        let status = resp.status();
        if status == StatusCode::NOT_FOUND {
            return Ok(None);
        }
        if !status.is_success() {
            return Err(map_s3_status(status, &format!("下载对象 {rel_path}")));
        }
        let bytes = resp
            .bytes()
            .await
            .map_err(|e| AppError::Network(format!("读取 S3 对象内容失败: {e}")))?;
        Ok(Some(bytes.to_vec()))
    }

    pub async fn put_bytes(&self, rel_path: &str, data: &[u8]) -> AppResult<Option<String>> {
        let key = self.object_key(rel_path)?;
        let resp = self
            .send_signed(reqwest::Method::PUT, Some(&key), &[], data)
            .await?;
        let status = resp.status();
        if !status.is_success() {
            return Err(map_s3_status(status, &format!("上传对象 {rel_path}")));
        }
        let etag = resp
            .headers()
            .get("etag")
            .and_then(|v| v.to_str().ok())
            .map(|s| s.trim_matches('"').to_string());
        Ok(etag)
    }

    pub async fn delete(&self, rel_path: &str) -> AppResult<()> {
        let key = self.object_key(rel_path)?;
        let resp = self
            .send_signed(reqwest::Method::DELETE, Some(&key), &[], &[])
            .await?;
        let status = resp.status();
        if status == StatusCode::NOT_FOUND || status.is_success() {
            return Ok(());
        }
        Err(map_s3_status(status, &format!("删除对象 {rel_path}")))
    }
}

fn validate_clean_rel_path(path: &str) -> AppResult<String> {
    if path.contains('\0') || path.contains('\\') {
        return Err(AppError::Validation(format!(
            "S3 对象路径包含非法字符: {path}"
        )));
    }
    let clean = path.trim().trim_matches('/');
    for seg in clean.split('/').filter(|s| !s.is_empty()) {
        if seg == ".." {
            return Err(AppError::Validation(format!(
                "S3 对象路径禁止包含上级目录遍历 (..): {path}"
            )));
        }
    }
    Ok(clean.to_string())
}

/// Pure-Rust AWS SigV4 request signer (deterministic for given `amz_date` in `YYYYMMDDTHHMMSSZ` format).
#[allow(clippy::too_many_arguments)]
pub fn sign_v4_request(
    method: &str,
    host: &str,
    canonical_uri: &str,
    query_params: &[(&str, &str)],
    payload: &[u8],
    access_key: &str,
    secret_key: &str,
    region: &str,
    service: &str,
    amz_date: &str,
) -> SigV4Signature {
    let date_stamp = &amz_date[..8.min(amz_date.len())];
    let payload_hash = sha256_hex(payload);
    let canonical_query = build_canonical_query_string(query_params);

    let host_lower = host.trim();
    let canonical_headers = format!(
        "host:{host_lower}\nx-amz-content-sha256:{payload_hash}\nx-amz-date:{amz_date}\n"
    );
    let signed_headers = "host;x-amz-content-sha256;x-amz-date";

    let canonical_request = format!(
        "{method}\n{canonical_uri}\n{canonical_query}\n{canonical_headers}\n{signed_headers}\n{payload_hash}"
    );

    let credential_scope = format!("{date_stamp}/{region}/{service}/aws4_request");
    let canonical_request_hash = sha256_hex(canonical_request.as_bytes());
    let string_to_sign = format!(
        "AWS4-HMAC-SHA256\n{amz_date}\n{credential_scope}\n{canonical_request_hash}"
    );

    let k_secret = format!("AWS4{secret_key}");
    let k_date = hmac_sha256(k_secret.as_bytes(), date_stamp.as_bytes());
    let k_region = hmac_sha256(&k_date, region.as_bytes());
    let k_service = hmac_sha256(&k_region, service.as_bytes());
    let k_signing = hmac_sha256(&k_service, b"aws4_request");
    let sig_bytes = hmac_sha256(&k_signing, string_to_sign.as_bytes());
    let signature = hex::encode(sig_bytes);

    let authorization = format!(
        "AWS4-HMAC-SHA256 Credential={access_key}/{credential_scope}, SignedHeaders={signed_headers}, Signature={signature}"
    );

    SigV4Signature {
        authorization,
        amz_date: amz_date.to_string(),
        payload_hash,
        host: host_lower.to_string(),
        canonical_request,
        string_to_sign,
        signature,
    }
}

pub fn aws_uri_encode(input: &str, encode_slash: bool) -> String {
    let mut out = String::with_capacity(input.len());
    for byte in input.as_bytes() {
        let is_unreserved = byte.is_ascii_alphanumeric()
            || matches!(*byte, b'-' | b'_' | b'.' | b'~')
            || (!encode_slash && *byte == b'/');
        if is_unreserved {
            out.push(*byte as char);
        } else {
            out.push_str(&format!("%{:02X}", byte));
        }
    }
    out
}

pub fn build_canonical_query_string(params: &[(&str, &str)]) -> String {
    if params.is_empty() {
        return String::new();
    }
    let mut encoded: Vec<(String, String)> = params
        .iter()
        .map(|(k, v)| (aws_uri_encode(k, true), aws_uri_encode(v, true)))
        .collect();
    encoded.sort_by(|a, b| a.0.cmp(&b.0).then_with(|| a.1.cmp(&b.1)));
    encoded
        .into_iter()
        .map(|(k, v)| format!("{k}={v}"))
        .collect::<Vec<_>>()
        .join("&")
}

fn sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    hex::encode(hasher.finalize())
}

fn hmac_sha256(key: &[u8], data: &[u8]) -> [u8; 32] {
    let mut mac = HmacSha256::new_from_slice(key).expect("HMAC accepts any key length");
    mac.update(data);
    let result = mac.finalize().into_bytes();
    let mut out = [0u8; 32];
    out.copy_from_slice(&result);
    out
}

fn map_s3_status(status: StatusCode, op: &str) -> AppError {
    match status.as_u16() {
        401 | 403 => AppError::PermissionDenied(
            "S3 认证或权限校验失败 (403)：请检查 Access Key / Secret Key / Region 及存储桶读写权限"
                .into(),
        ),
        404 => AppError::NotFound(format!("S3 存储桶或对象不存在 (404)：{op}")),
        429 | 503 => AppError::Network("S3 请求限流或服务暂时不可用，请稍后重试".into()),
        code => AppError::Network(format!("S3 {op}失败 (HTTP {code})")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn s3_sigv4_deterministic_canonical_and_signature() {
        // Official AWS S3 SigV4 GET Bucket (List Objects) test vector structure:
        // Example credentials from AWS SigV4 documentation:
        // AccessKey: AKIAIOSFODNN7EXAMPLE
        // SecretKey: wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY
        // Region: us-east-1, Service: s3, Date: 20130524T000000Z
        let sig = sign_v4_request(
            "GET",
            "examplebucket.s3.amazonaws.com",
            "/",
            &[("max-keys", "2"), ("prefix", "J")],
            b"",
            "AKIAIOSFODNN7EXAMPLE",
            "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
            "us-east-1",
            "s3",
            "20130524T000000Z",
        );

        let expected_empty_hash =
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855";
        assert_eq!(sig.payload_hash, expected_empty_hash);

        let expected_canonical = format!(
            "GET\n/\nmax-keys=2&prefix=J\nhost:examplebucket.s3.amazonaws.com\nx-amz-content-sha256:{expected_empty_hash}\nx-amz-date:20130524T000000Z\n\nhost;x-amz-content-sha256;x-amz-date\n{expected_empty_hash}"
        );
        assert_eq!(sig.canonical_request, expected_canonical);

        // Matches the official AWS SigV4 ListBucket signature test vector!
        assert_eq!(
            sig.signature,
            "34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7"
        );
        assert_eq!(
            sig.authorization,
            "AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7"
        );
    }

    #[test]
    fn s3_uri_encoding_and_path_vs_virtual_host_style() {
        assert_eq!(aws_uri_encode("中文 笔记/a~b-c_d.md", false), "%E4%B8%AD%E6%96%87%20%E7%AC%94%E8%AE%B0/a~b-c_d.md");

        let path_cfg = S3SyncConfig {
            endpoint: "http://127.0.0.1:9000".into(),
            region: "us-east-1".into(),
            bucket: "notes-bucket".into(),
            access_key_id: "minioadmin".into(),
            prefix: "uoffice".into(),
            force_path_style: true,
        };
        let path_adapter = S3Adapter::new(&path_cfg, "miniosecret".into()).unwrap();
        let (url, host, uri) = path_adapter.build_target(Some("uoffice/meta/manifest.json")).unwrap();
        assert_eq!(host, "127.0.0.1:9000");
        assert_eq!(uri, "/notes-bucket/uoffice/meta/manifest.json");
        assert_eq!(url, "http://127.0.0.1:9000/notes-bucket/uoffice/meta/manifest.json");

        let vhost_cfg = S3SyncConfig {
            force_path_style: false,
            endpoint: "https://s3.us-east-1.amazonaws.com".into(),
            ..path_cfg
        };
        let vhost_adapter = S3Adapter::new(&vhost_cfg, "miniosecret".into()).unwrap();
        let (url2, host2, uri2) = vhost_adapter.build_target(Some("uoffice/meta/manifest.json")).unwrap();
        assert_eq!(host2, "notes-bucket.s3.us-east-1.amazonaws.com");
        assert_eq!(uri2, "/uoffice/meta/manifest.json");
        assert_eq!(url2, "https://notes-bucket.s3.us-east-1.amazonaws.com/uoffice/meta/manifest.json");
    }

    #[test]
    fn s3_object_key_rejects_traversal_and_invalid_chars() {
        let cfg = S3SyncConfig {
            endpoint: "http://127.0.0.1:9000".into(),
            region: "us-east-1".into(),
            bucket: "notes-bucket".into(),
            access_key_id: "minioadmin".into(),
            prefix: "uoffice".into(),
            force_path_style: true,
        };
        let adapter = S3Adapter::new(&cfg, "miniosecret".into()).unwrap();
        assert_eq!(
            adapter.object_key("/meta/manifest.json").unwrap(),
            "uoffice/meta/manifest.json"
        );
        assert!(matches!(
            adapter.object_key("../secret.json"),
            Err(AppError::Validation(_))
        ));
        assert!(matches!(
            adapter.object_key("plugins/../../etc/passwd"),
            Err(AppError::Validation(_))
        ));
        assert!(matches!(
            adapter.object_key("meta\\manifest.json"),
            Err(AppError::Validation(_))
        ));
        assert!(matches!(
            adapter.object_key("meta/mani\0fest.json"),
            Err(AppError::Validation(_))
        ));
    }
}
