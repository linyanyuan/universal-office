use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Cursor, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};

use chrono::Utc;
use futures_util::StreamExt;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use sha2::{Digest, Sha256};
use url::Url;
use uuid::Uuid;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

const MAX_REMOTE_UOP_BYTES: usize = 50 * 1024 * 1024;
const MAX_REGISTRY_BYTES: usize = 5 * 1024 * 1024;

use crate::error::{AppError, AppResult};
use crate::files::FileRegistry;
use crate::storage::{validate_plugin_id, Storage};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginEntry {
    pub module: String,
    #[serde(default)]
    pub style: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginManifest {
    pub schema_version: u32,
    pub id: String,
    pub name: String,
    pub version: String,
    #[serde(default)]
    pub min_host_version: String,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub icon: Option<String>,
    #[serde(default)]
    pub category: Option<String>,
    #[serde(default)]
    pub size_label: Option<String>,
    #[serde(default)]
    pub author: Option<JsonValue>,
    #[serde(default)]
    pub platforms: Vec<String>,
    pub entry: PluginEntry,
    #[serde(default)]
    pub contributes: Option<JsonValue>,
    #[serde(default)]
    pub permissions: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginRecord {
    pub plugin_id: String,
    pub version: String,
    pub is_builtin: bool,
    pub enabled: bool,
    pub install_path: String,
    pub manifest: JsonValue,
    pub sha256: String,
    pub sort_order: i64,
    pub installed_at: i64,
    pub updated_at: i64,
    pub granted_permissions: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SkillIndexItem {
    pub skill_id: String,
    pub plugin_id: String,
    pub name: String,
    pub description: String,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginInstallPreview {
    pub staging_id: String,
    pub manifest: JsonValue,
    pub sha256: String,
    pub size_bytes: u64,
    pub permissions: Vec<String>,
    pub skills: Vec<SkillIndexItem>,
    pub already_installed_version: Option<String>,
    #[serde(default)]
    pub warnings: Vec<String>,
    #[serde(default)]
    pub source_label: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RegistryFetchResult {
    pub registry_version: u32,
    pub registry_name: String,
    pub updated_at: Option<String>,
    pub plugins: Vec<JsonValue>,
    pub source_url: String,
    pub from_cache: bool,
    pub fetched_at: i64,
    pub error: Option<String>,
}

#[derive(Debug, Clone)]
pub struct ResolvedAsset {
    pub bytes: Vec<u8>,
    pub mime_type: &'static str,
}

#[derive(Debug, Clone)]
struct StagedInstall {
    file_path: PathBuf,
    sha256: String,
    manifest: PluginManifest,
    manifest_raw: String,
    is_temp_file: bool,
}

#[derive(Debug)]
pub struct PluginManager {
    storage: Arc<Storage>,
    files: Arc<FileRegistry>,
    staged: Mutex<HashMap<String, StagedInstall>>,
}

impl PluginManager {
    pub fn new(storage: Arc<Storage>, files: Arc<FileRegistry>) -> Self {
        Self {
            storage,
            files,
            staged: Mutex::new(HashMap::new()),
        }
    }

    pub fn list_plugins(&self) -> AppResult<Vec<PluginRecord>> {
        self.storage.with_main_db(|conn| {
            let mut stmt = conn.prepare(
                "SELECT plugin_id, version, is_builtin, enabled, install_path,
                        manifest_json, sha256, sort_order, installed_at, updated_at
                 FROM installed_plugins
                 ORDER BY sort_order ASC, installed_at ASC",
            )?;

            let mut rows = stmt.query([])?;
            let mut plugins = Vec::new();
            while let Some(row) = rows.next()? {
                let plugin_id: String = row.get(0)?;
                let manifest_json: String = row.get(5)?;
                let manifest: JsonValue = serde_json::from_str(&manifest_json)?;
                plugins.push(PluginRecord {
                    plugin_id,
                    version: row.get(1)?,
                    is_builtin: row.get::<_, i64>(2)? != 0,
                    enabled: row.get::<_, i64>(3)? != 0,
                    install_path: row.get(4)?,
                    manifest,
                    sha256: row.get(6)?,
                    sort_order: row.get(7)?,
                    installed_at: row.get(8)?,
                    updated_at: row.get(9)?,
                    granted_permissions: Vec::new(),
                });
            }
            drop(rows);
            drop(stmt);

            for plugin in &mut plugins {
                plugin.granted_permissions = load_granted_permissions(conn, &plugin.plugin_id)?;
            }

            Ok(plugins)
        })
    }

    pub fn install_local_preview(&self, file_path: &Path) -> AppResult<PluginInstallPreview> {
        self.install_local_preview_with_meta(
            file_path,
            false,
            Some("local-uop".to_string()),
            Vec::new(),
        )
    }

    fn install_local_preview_with_meta(
        &self,
        file_path: &Path,
        is_temp_file: bool,
        source_label: Option<String>,
        mut extra_warnings: Vec<String>,
    ) -> AppResult<PluginInstallPreview> {
        if !file_path.is_file() {
            return Err(AppError::NotFound(format!(
                "Plugin package not found: {}",
                file_path.display()
            )));
        }

        let bytes = fs::read(file_path)?;
        let size_bytes = bytes.len() as u64;
        let sha256 = compute_sha256_hex(&bytes);

        let mut archive = ZipArchive::new(Cursor::new(bytes))?;
        let mut entry_paths = HashSet::new();
        let mut manifest_raw: Option<String> = None;
        let mut skill_blobs: Vec<(String, String)> = Vec::new();

        for i in 0..archive.len() {
            let mut file = archive.by_index(i)?;
            let rel_path = sanitize_zip_entry_path(file.name())?;
            let normalized = path_to_slash_string(&rel_path);
            if !file.is_dir() {
                entry_paths.insert(normalized.clone());
                if normalized == "manifest.json" {
                    let mut buf = String::new();
                    file.read_to_string(&mut buf)?;
                    manifest_raw = Some(buf);
                } else if is_skill_markdown_path(&normalized) {
                    let mut buf = String::new();
                    if file.read_to_string(&mut buf).is_ok() {
                        skill_blobs.push((normalized, buf));
                    }
                }
            }
        }

        let manifest_raw = manifest_raw.ok_or_else(|| {
            AppError::Plugin("Plugin archive is missing root manifest.json".into())
        })?;
        let manifest_value: JsonValue = serde_json::from_str(&manifest_raw)?;
        let manifest: PluginManifest = serde_json::from_value(manifest_value.clone())?;
        validate_manifest(&manifest, &entry_paths)?;

        if source_label.as_deref() == Some("local-uop")
            || source_label.as_deref() == Some("local-dir")
        {
            extra_warnings.push(
                "该插件来自本地未签名安装包，安装前请确认来源可信并核对下方申请的权限。".into(),
            );
        }

        let already_installed_version = self.storage.with_main_db(|conn| {
            let ver: Option<String> = conn
                .query_row(
                    "SELECT version FROM installed_plugins WHERE plugin_id = ?1",
                    params![&manifest.id],
                    |row| row.get(0),
                )
                .optional()?;
            Ok(ver)
        })?;

        let mut skills = Vec::new();
        for (rel_skill_path, content) in skill_blobs {
            if let Some(item) = build_skill_item(&manifest.id, &rel_skill_path, &content) {
                skills.push(item);
            }
        }
        skills.sort_by(|a, b| a.skill_id.cmp(&b.skill_id));

        let staging_id = Uuid::new_v4().to_string();
        let permissions = manifest.permissions.clone();
        let staged_install = StagedInstall {
            file_path: file_path.to_path_buf(),
            sha256: sha256.clone(),
            manifest,
            manifest_raw,
            is_temp_file,
        };

        let mut staged_map = self
            .staged
            .lock()
            .map_err(|_| AppError::Internal("Plugin staging lock poisoned".into()))?;
        staged_map.insert(staging_id.clone(), staged_install);

        Ok(PluginInstallPreview {
            staging_id,
            manifest: manifest_value,
            sha256,
            size_bytes,
            permissions,
            skills,
            already_installed_version,
            warnings: extra_warnings,
            source_label,
        })
    }

    pub fn install_dir_preview(&self, dir_path: &Path) -> AppResult<PluginInstallPreview> {
        if !dir_path.is_dir() {
            return Err(AppError::NotFound(format!(
                "Plugin directory not found: {}",
                dir_path.display()
            )));
        }

        let manifest_path = dir_path.join("manifest.json");
        if !manifest_path.is_file() {
            return Err(AppError::Plugin(
                "所选目录根目录缺少 manifest.json，请先选择有效的插件项目目录".into(),
            ));
        }

        let manifest_raw = fs::read_to_string(&manifest_path)?;
        let manifest_value: JsonValue = serde_json::from_str(&manifest_raw)?;
        let manifest: PluginManifest = serde_json::from_value(manifest_value)?;

        let canonical_dir = fs::canonicalize(dir_path)?;
        let mut files_to_pack: HashMap<String, PathBuf> = HashMap::new();
        files_to_pack.insert("manifest.json".to_string(), manifest_path);

        for subdir in ["ui", "skills", "assets"] {
            let sub = dir_path.join(subdir);
            if sub.is_dir() {
                collect_dir_files_safe(&canonical_dir, &sub, &mut files_to_pack)?;
            }
        }

        let entry_rel = sanitize_relative_asset_path(&manifest.entry.module)?;
        let entry_abs = dir_path.join(&entry_rel);
        if !entry_abs.is_file() {
            return Err(AppError::Plugin(format!(
                "未找到已构建的入口文件 '{}'，请先在插件目录运行 npm run build",
                manifest.entry.module
            )));
        }
        let canonical_entry = fs::canonicalize(&entry_abs)?;
        if !canonical_entry.starts_with(&canonical_dir) {
            return Err(AppError::PathTraversal(
                "Manifest entry.module escapes plugin directory".into(),
            ));
        }
        files_to_pack.insert(path_to_slash_string(&entry_rel), canonical_entry);

        if let Some(ref style) = manifest.entry.style {
            if !style.trim().is_empty() {
                let style_rel = sanitize_relative_asset_path(style)?;
                let style_abs = dir_path.join(&style_rel);
                if style_abs.is_file() {
                    let canonical_style = fs::canonicalize(&style_abs)?;
                    if !canonical_style.starts_with(&canonical_dir) {
                        return Err(AppError::PathTraversal(
                            "Manifest entry.style escapes plugin directory".into(),
                        ));
                    }
                    files_to_pack.insert(path_to_slash_string(&style_rel), canonical_style);
                }
            }
        }

        let staging_dir = self.storage.app_data_dir().join("staging");
        fs::create_dir_all(&staging_dir)?;
        let temp_uop_path = staging_dir.join(format!("dir-{}.uop", Uuid::new_v4()));

        let write_result = (|| -> AppResult<()> {
            let out_file = fs::File::create(&temp_uop_path)?;
            let mut zip = ZipWriter::new(out_file);
            let options = SimpleFileOptions::default()
                .compression_method(CompressionMethod::Deflated);

            let mut sorted_keys: Vec<String> = files_to_pack.keys().cloned().collect();
            sorted_keys.sort();
            for rel_name in sorted_keys {
                if let Some(abs) = files_to_pack.get(&rel_name) {
                    let data = fs::read(abs)?;
                    zip.start_file(&rel_name, options)?;
                    zip.write_all(&data)?;
                }
            }
            zip.finish()?;
            Ok(())
        })();

        if let Err(err) = write_result {
            let _ = fs::remove_file(&temp_uop_path);
            return Err(err);
        }

        match self.install_local_preview_with_meta(
            &temp_uop_path,
            true,
            Some("local-dir".to_string()),
            Vec::new(),
        ) {
            Ok(preview) => Ok(preview),
            Err(err) => {
                let _ = fs::remove_file(&temp_uop_path);
                Err(err)
            }
        }
    }

    pub async fn fetch_registry(&self, raw_url: &str) -> AppResult<RegistryFetchResult> {
        let trimmed = raw_url.trim();
        let parsed = Url::parse(trimmed)
            .map_err(|e| AppError::Validation(format!("市场源 URL 格式无效: {e}")))?;
        if parsed.scheme() != "http" && parsed.scheme() != "https" {
            return Err(AppError::Validation(
                "市场源仅支持 http:// 或 https:// 协议".into(),
            ));
        }

        // Strip only transient cache-busting params (`fresh`, `_t`) for the offline cache key,
        // preserving legitimate query parameters on custom/private registry URLs.
        let mut cache_key_url = parsed.clone();
        let kept_pairs: Vec<(String, String)> = parsed
            .query_pairs()
            .filter(|(k, _)| k != "fresh" && k != "_t")
            .map(|(k, v)| (k.into_owned(), v.into_owned()))
            .collect();
        if kept_pairs.is_empty() {
            cache_key_url.set_query(None);
        } else {
            let mut qp = cache_key_url.query_pairs_mut();
            qp.clear();
            for (k, v) in &kept_pairs {
                qp.append_pair(k, v);
            }
        }
        let is_force_fresh = parsed
            .query_pairs()
            .any(|(k, _)| k == "fresh" || k == "_t");
        let canonical_source_url = cache_key_url.as_str().to_string();

        let cache_dir = self.storage.app_data_dir().join("cache").join("registries");
        let cache_file = cache_dir.join(format!(
            "{}.json",
            compute_sha256_hex(canonical_source_url.as_bytes())
        ));

        let client = crate::llm_proxy::build_http_client(Some(18), None)?;

        let fetch_attempt: AppResult<RegistryFetchResult> = async {
            let mut req = client.get(parsed);
            if is_force_fresh {
                req = req.header("Cache-Control", "no-cache");
            }
            let resp = req
                .send()
                .await
                .map_err(|e| AppError::Network(format!("拉取插件市场源失败: {e}")))?;
            let status = resp.status();
            if !status.is_success() {
                return Err(AppError::Network(format!(
                    "插件市场源返回错误状态 HTTP {}",
                    status.as_u16()
                )));
            }

            let mut buf = Vec::new();
            let mut stream = resp.bytes_stream();
            while let Some(chunk_res) = stream.next().await {
                let chunk = chunk_res
                    .map_err(|e| AppError::Network(format!("读取市场源响应失败: {e}")))?;
                if buf.len() + chunk.len() > MAX_REGISTRY_BYTES {
                    return Err(AppError::Validation("市场索引文件超过 5 MB 上限".into()));
                }
                buf.extend_from_slice(&chunk);
            }

            let value: JsonValue = serde_json::from_slice(&buf)
                .map_err(|e| AppError::Validation(format!("市场索引 JSON 解析失败: {e}")))?;
            let registry_version = value
                .get("registryVersion")
                .and_then(|v| v.as_u64())
                .unwrap_or(1) as u32;
            if registry_version != 1 {
                return Err(AppError::Validation(format!(
                    "不支持的市场索引版本: {registry_version}"
                )));
            }
            let registry_name = value
                .get("registryName")
                .and_then(|v| v.as_str())
                .unwrap_or("Universal Office Registry")
                .to_string();
            let updated_at = value
                .get("updatedAt")
                .and_then(|v| v.as_str())
                .map(ToString::to_string);
            let plugins = value
                .get("plugins")
                .and_then(|v| v.as_array())
                .ok_or_else(|| AppError::Validation("市场索引缺少 plugins 数组".into()))?
                .clone();

            let now = Utc::now().timestamp_millis();
            let result = RegistryFetchResult {
                registry_version,
                registry_name,
                updated_at,
                plugins,
                source_url: canonical_source_url,
                from_cache: false,
                fetched_at: now,
                error: None,
            };

            if fs::create_dir_all(&cache_dir).is_ok() {
                if let Ok(serialized) = serde_json::to_vec(&result) {
                    let _ = fs::write(&cache_file, serialized);
                }
            }

            Ok(result)
        }
        .await;

        match fetch_attempt {
            Ok(res) => Ok(res),
            Err(err) => {
                if cache_file.is_file() {
                    if let Ok(raw_cache) = fs::read(&cache_file) {
                        if let Ok(mut cached) =
                            serde_json::from_slice::<RegistryFetchResult>(&raw_cache)
                        {
                            cached.from_cache = true;
                            cached.error = Some(err.to_string());
                            return Ok(cached);
                        }
                    }
                }
                Err(err)
            }
        }
    }

    pub async fn download_and_preview(
        &self,
        raw_url: &str,
        expected_sha256: Option<&str>,
        source_label: Option<&str>,
    ) -> AppResult<PluginInstallPreview> {
        let trimmed = raw_url.trim();
        let parsed = Url::parse(trimmed)
            .map_err(|e| AppError::Validation(format!("插件下载 URL 格式无效: {e}")))?;
        if parsed.scheme() != "http" && parsed.scheme() != "https" {
            return Err(AppError::Validation(
                "插件包下载仅支持 http:// 或 https:// 协议".into(),
            ));
        }

        let client = crate::llm_proxy::build_http_client(Some(90), None)?;

        let resp = client
            .get(parsed)
            .send()
            .await
            .map_err(|e| AppError::Network(format!("下载 .uop 插件包失败: {e}")))?;
        let status = resp.status();
        if !status.is_success() {
            return Err(AppError::Network(format!(
                "下载插件包失败 (HTTP {})",
                status.as_u16()
            )));
        }

        if let Some(len) = resp.content_length() {
            if len as usize > MAX_REMOTE_UOP_BYTES {
                return Err(AppError::Validation(
                    "插件包体积超过 50 MB 安全限制，已中止下载".into(),
                ));
            }
        }

        let mut bytes = Vec::new();
        let mut stream = resp.bytes_stream();
        while let Some(chunk_res) = stream.next().await {
            let chunk =
                chunk_res.map_err(|e| AppError::Network(format!("接收插件包数据失败: {e}")))?;
            if bytes.len() + chunk.len() > MAX_REMOTE_UOP_BYTES {
                return Err(AppError::Validation(
                    "插件包体积超过 50 MB 安全限制，已中止下载".into(),
                ));
            }
            bytes.extend_from_slice(&chunk);
        }

        let actual_sha = compute_sha256_hex(&bytes);
        let mut warnings = Vec::new();
        if let Some(expected) = expected_sha256.map(str::trim).filter(|s| !s.is_empty()) {
            if !actual_sha.eq_ignore_ascii_case(expected) {
                return Err(AppError::Plugin(format!(
                    "插件包 SHA-256 校验失败：期望 {}，实际 {}，已拒绝安装",
                    expected, actual_sha
                )));
            }
        } else {
            warnings.push(
                "该远程插件链接未提供 SHA-256 校验值，请确保下载来源可信。".into(),
            );
        }

        let staging_dir = self.storage.app_data_dir().join("staging");
        fs::create_dir_all(&staging_dir)?;
        let temp_uop_path = staging_dir.join(format!("dl-{}.uop", Uuid::new_v4()));
        fs::write(&temp_uop_path, &bytes)?;

        let label = source_label
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(ToString::to_string)
            .or_else(|| Some(format!("url:{trimmed}")));

        match self.install_local_preview_with_meta(&temp_uop_path, true, label, warnings) {
            Ok(preview) => Ok(preview),
            Err(err) => {
                let _ = fs::remove_file(&temp_uop_path);
                Err(err)
            }
        }
    }

    pub fn cancel_staging(&self, staging_id: &str) -> AppResult<()> {
        let removed = {
            let mut staged_map = self
                .staged
                .lock()
                .map_err(|_| AppError::Internal("Plugin staging lock poisoned".into()))?;
            staged_map.remove(staging_id)
        };
        if let Some(staged) = removed {
            if staged.is_temp_file {
                let _ = fs::remove_file(&staged.file_path);
            }
        }
        Ok(())
    }

    pub fn confirm_install(
        &self,
        staging_id: &str,
        granted_permissions: Vec<String>,
    ) -> AppResult<PluginRecord> {
        let staged = {
            let mut staged_map = self
                .staged
                .lock()
                .map_err(|_| AppError::Internal("Plugin staging lock poisoned".into()))?;
            staged_map.remove(staging_id).ok_or_else(|| {
                AppError::NotFound(format!("Staging session not found: {staging_id}"))
            })?
        };

        let bytes = fs::read(&staged.file_path)?;
        let actual_sha256 = compute_sha256_hex(&bytes);
        if actual_sha256 != staged.sha256 {
            return Err(AppError::Plugin(
                "Package SHA-256 changed since preview; aborting installation".into(),
            ));
        }

        let install_dir = self
            .storage
            .plugins_install_root()
            .join(&staged.manifest.id)
            .join(&staged.manifest.version);

        if install_dir.exists() {
            fs::remove_dir_all(&install_dir)?;
        }
        fs::create_dir_all(&install_dir)?;
        let canonical_root = fs::canonicalize(&install_dir)?;

        let mut archive = ZipArchive::new(Cursor::new(bytes))?;
        for i in 0..archive.len() {
            let mut file = archive.by_index(i)?;
            let rel_path = sanitize_zip_entry_path(file.name())?;
            let target = install_dir.join(&rel_path);

            if file.is_dir() {
                fs::create_dir_all(&target)?;
                continue;
            }

            if let Some(parent) = target.parent() {
                fs::create_dir_all(parent)?;
                let canonical_parent = fs::canonicalize(parent)?;
                if !canonical_parent.starts_with(&canonical_root) {
                    return Err(AppError::PathTraversal(format!(
                        "Zip entry escapes plugin root: {}",
                        file.name()
                    )));
                }
            }

            let mut out_file = fs::File::create(&target)?;
            std::io::copy(&mut file, &mut out_file)?;
        }

        let now = Utc::now().timestamp_millis();
        let install_path_str = canonical_root.to_string_lossy().into_owned();
        let declared_perms: HashSet<String> = staged.manifest.permissions.iter().cloned().collect();
        let granted_set: HashSet<String> = granted_permissions
            .into_iter()
            .filter(|p| declared_perms.contains(p))
            .collect();

        self.storage.with_main_db(|conn| {
            let tx = conn.transaction()?;

            let existing_sort: Option<(i64, i64)> = tx
                .query_row(
                    "SELECT sort_order, installed_at FROM installed_plugins WHERE plugin_id = ?1",
                    params![&staged.manifest.id],
                    |row| Ok((row.get(0)?, row.get(1)?)),
                )
                .optional()?;

            let (sort_order, installed_at) = match existing_sort {
                Some((sort, installed)) => (sort, installed),
                None => {
                    let max_sort: i64 = tx.query_row(
                        "SELECT COALESCE(MAX(sort_order), 0) FROM installed_plugins",
                        [],
                        |row| row.get(0),
                    )?;
                    (max_sort + 10, now)
                }
            };

            tx.execute(
                "INSERT INTO installed_plugins (
                    plugin_id, version, is_builtin, enabled, install_path,
                    manifest_json, sha256, sort_order, installed_at, updated_at
                 ) VALUES (?1, ?2, 0, 1, ?3, ?4, ?5, ?6, ?7, ?8)
                 ON CONFLICT(plugin_id) DO UPDATE SET
                    version = excluded.version,
                    enabled = 1,
                    install_path = excluded.install_path,
                    manifest_json = excluded.manifest_json,
                    sha256 = excluded.sha256,
                    updated_at = excluded.updated_at",
                params![
                    &staged.manifest.id,
                    &staged.manifest.version,
                    &install_path_str,
                    &staged.manifest_raw,
                    &staged.sha256,
                    sort_order,
                    installed_at,
                    now
                ],
            )?;

            tx.execute(
                "DELETE FROM plugin_permissions WHERE plugin_id = ?1",
                params![&staged.manifest.id],
            )?;
            for perm in &staged.manifest.permissions {
                let status = if granted_set.contains(perm) {
                    "granted"
                } else {
                    "denied"
                };
                tx.execute(
                    "INSERT INTO plugin_permissions (plugin_id, permission, status, updated_at)
                     VALUES (?1, ?2, ?3, ?4)",
                    params![&staged.manifest.id, perm, status, now],
                )?;
            }

            tx.commit()?;
            Ok(())
        })?;

        if staged.is_temp_file {
            let _ = fs::remove_file(&staged.file_path);
        }

        self.get_plugin(&staged.manifest.id)?
            .ok_or_else(|| AppError::Internal("Installed plugin could not be reloaded".into()))
    }

    pub fn get_plugin(&self, plugin_id: &str) -> AppResult<Option<PluginRecord>> {
        validate_plugin_id(plugin_id)?;
        self.storage.with_main_db(|conn| {
            let row = conn
                .query_row(
                    "SELECT plugin_id, version, is_builtin, enabled, install_path,
                            manifest_json, sha256, sort_order, installed_at, updated_at
                     FROM installed_plugins
                     WHERE plugin_id = ?1",
                    params![plugin_id],
                    |row| {
                        let manifest_json: String = row.get(5)?;
                        Ok((
                            row.get::<_, String>(0)?,
                            row.get::<_, String>(1)?,
                            row.get::<_, i64>(2)? != 0,
                            row.get::<_, i64>(3)? != 0,
                            row.get::<_, String>(4)?,
                            manifest_json,
                            row.get::<_, String>(6)?,
                            row.get::<_, i64>(7)?,
                            row.get::<_, i64>(8)?,
                            row.get::<_, i64>(9)?,
                        ))
                    },
                )
                .optional()?;

            match row {
                Some((
                    plugin_id,
                    version,
                    is_builtin,
                    enabled,
                    install_path,
                    manifest_json,
                    sha256,
                    sort_order,
                    installed_at,
                    updated_at,
                )) => {
                    let manifest: JsonValue = serde_json::from_str(&manifest_json)?;
                    let granted_permissions = load_granted_permissions(conn, &plugin_id)?;
                    Ok(Some(PluginRecord {
                        plugin_id,
                        version,
                        is_builtin,
                        enabled,
                        install_path,
                        manifest,
                        sha256,
                        sort_order,
                        installed_at,
                        updated_at,
                        granted_permissions,
                    }))
                }
                None => Ok(None),
            }
        })
    }

    pub fn set_enabled(&self, plugin_id: &str, enabled: bool) -> AppResult<()> {
        validate_plugin_id(plugin_id)?;
        let now = Utc::now().timestamp_millis();
        let affected = self.storage.with_main_db(|conn| {
            let count = conn.execute(
                "UPDATE installed_plugins SET enabled = ?1, updated_at = ?2 WHERE plugin_id = ?3",
                params![if enabled { 1 } else { 0 }, now, plugin_id],
            )?;
            Ok(count)
        })?;
        if affected == 0 {
            return Err(AppError::NotFound(format!(
                "Plugin not installed: {plugin_id}"
            )));
        }
        if !enabled {
            let _ = self.files.revoke_plugin_handles(plugin_id);
        }
        Ok(())
    }

    pub fn uninstall(&self, plugin_id: &str, purge_data: bool) -> AppResult<()> {
        validate_plugin_id(plugin_id)?;
        let plugin = self
            .get_plugin(plugin_id)?
            .ok_or_else(|| AppError::NotFound(format!("Plugin not installed: {plugin_id}")))?;
        if plugin.is_builtin {
            return Err(AppError::PermissionDenied(format!(
                "Built-in plugin '{plugin_id}' cannot be uninstalled"
            )));
        }

        self.storage.with_main_db(|conn| {
            conn.execute(
                "DELETE FROM installed_plugins WHERE plugin_id = ?1",
                params![plugin_id],
            )?;
            Ok(())
        })?;

        let _ = self.files.revoke_plugin_handles(plugin_id);

        let plugin_code_dir = self.storage.plugins_install_root().join(plugin_id);
        if plugin_code_dir.exists() {
            fs::remove_dir_all(&plugin_code_dir)?;
        }

        if purge_data {
            self.storage.purge_plugin_data(plugin_id)?;
        }

        Ok(())
    }

    pub fn reorder(&self, ordered_ids: &[String]) -> AppResult<()> {
        for id in ordered_ids {
            validate_plugin_id(id)?;
        }
        let now = Utc::now().timestamp_millis();
        self.storage.with_main_db(|conn| {
            let tx = conn.transaction()?;
            for (index, plugin_id) in ordered_ids.iter().enumerate() {
                let order = ((index + 1) * 10) as i64;
                tx.execute(
                    "UPDATE installed_plugins SET sort_order = ?1, updated_at = ?2 WHERE plugin_id = ?3",
                    params![order, now, plugin_id],
                )?;
            }
            tx.commit()?;
            Ok(())
        })
    }

    pub fn list_skills(&self) -> AppResult<Vec<SkillIndexItem>> {
        let plugins = self.list_plugins()?;
        let mut results = Vec::new();
        let mut seen = HashSet::new();

        for plugin in plugins.into_iter().filter(|p| p.enabled) {
            let install_root = PathBuf::from(&plugin.install_path);
            let skills_dir = install_root.join("skills");
            if !skills_dir.is_dir() {
                continue;
            }

            if let Ok(entries) = fs::read_dir(&skills_dir) {
                for entry in entries.flatten() {
                    let entry_path = entry.path();
                    if !entry_path.is_dir() {
                        continue;
                    }
                    let folder_name = match entry.file_name().to_str() {
                        Some(name) if is_safe_segment(name) => name.to_string(),
                        _ => continue,
                    };
                    let skill_md = entry_path.join("SKILL.md");
                    if !skill_md.is_file() {
                        continue;
                    }
                    let rel_path = format!("skills/{folder_name}/SKILL.md");
                    if let Ok(content) = fs::read_to_string(&skill_md) {
                        if let Some(item) = build_skill_item(&plugin.plugin_id, &rel_path, &content)
                        {
                            if seen.insert(item.skill_id.clone()) {
                                results.push(item);
                            }
                        }
                    }
                }
            }
        }

        results.sort_by(|a, b| a.skill_id.cmp(&b.skill_id));
        Ok(results)
    }

    pub fn read_skill(&self, plugin_id: &str, skill_path: &str) -> AppResult<String> {
        validate_plugin_id(plugin_id)?;
        let plugin = self
            .get_plugin(plugin_id)?
            .ok_or_else(|| AppError::NotFound(format!("Plugin not found: {plugin_id}")))?;
        if !plugin.enabled {
            return Err(AppError::PermissionDenied(format!(
                "Plugin '{plugin_id}' is disabled"
            )));
        }

        let sanitized = sanitize_relative_asset_path(skill_path)?;
        let normalized = path_to_slash_string(&sanitized);
        if !normalized.starts_with("skills/") {
            return Err(AppError::PathTraversal(format!(
                "Skill path must be inside skills/: {skill_path}"
            )));
        }

        let install_root = PathBuf::from(&plugin.install_path);
        let skills_root = install_root.join("skills");
        if !skills_root.is_dir() {
            return Err(AppError::NotFound(format!(
                "Plugin '{plugin_id}' has no skills directory"
            )));
        }

        let canonical_skills = fs::canonicalize(&skills_root)?;
        let candidate = install_root.join(&sanitized);
        if !candidate.exists() {
            return Err(AppError::NotFound(format!(
                "Skill file not found: {skill_path}"
            )));
        }
        let canonical_target = fs::canonicalize(&candidate)?;
        if !canonical_target.starts_with(&canonical_skills) || !canonical_target.is_file() {
            return Err(AppError::PathTraversal(format!(
                "Skill path escapes skills directory: {skill_path}"
            )));
        }

        let content = fs::read_to_string(&canonical_target)?;
        Ok(content)
    }

    pub fn resolve_plugin_asset(&self, plugin_id: &str, rel_path: &str) -> AppResult<ResolvedAsset> {
        // Step 1: Validate plugin_id and check enabled = 1 in DB
        validate_plugin_id(plugin_id)?;
        let plugin = self
            .get_plugin(plugin_id)?
            .ok_or_else(|| AppError::NotFound(format!("Plugin not found: {plugin_id}")))?;
        if !plugin.enabled {
            return Err(AppError::PermissionDenied(format!(
                "Plugin '{plugin_id}' is disabled"
            )));
        }

        // Step 2: Reject .., null bytes, backslashes, drive prefixes, absolute paths
        let sanitized = sanitize_relative_asset_path(rel_path)?;

        // Step 3: Canonicalize and verify strict prefix containment
        let install_root = PathBuf::from(&plugin.install_path);
        let canonical_root = fs::canonicalize(&install_root).map_err(|_| {
            AppError::NotFound(format!("Plugin install directory missing for {plugin_id}"))
        })?;
        let candidate = install_root.join(&sanitized);
        if !candidate.exists() {
            return Err(AppError::NotFound(format!(
                "Asset not found: {plugin_id}/{rel_path}"
            )));
        }
        let canonical_target = fs::canonicalize(&candidate)?;
        if !canonical_target.starts_with(&canonical_root) {
            return Err(AppError::PathTraversal(format!(
                "Asset path escapes plugin root: {rel_path}"
            )));
        }
        if !canonical_target.is_file() {
            return Err(AppError::NotFound(format!(
                "Asset is not a file: {rel_path}"
            )));
        }

        // Step 4: Return bytes + explicit safe MIME type
        let bytes = fs::read(&canonical_target)?;
        let mime_type = mime_type_for_path(&canonical_target);
        Ok(ResolvedAsset { bytes, mime_type })
    }

    pub fn has_net_permission(&self, plugin_id: &str, host: &str) -> AppResult<bool> {
        validate_plugin_id(plugin_id)?;
        let plugin = match self.get_plugin(plugin_id)? {
            Some(p) if p.enabled => p,
            _ => return Ok(false),
        };
        let host_lower = host.to_ascii_lowercase();
        for perm in &plugin.granted_permissions {
            if let Some(domain) = perm.strip_prefix("net:http:") {
                let domain_lower = domain.to_ascii_lowercase();
                if domain_lower == "*" || domain_lower == host_lower {
                    return Ok(true);
                }
                if let Some(suffix) = domain_lower.strip_prefix("*.") {
                    if host_lower == suffix || host_lower.ends_with(&format!(".{suffix}")) {
                        return Ok(true);
                    }
                }
            }
        }
        Ok(false)
    }
}

fn load_granted_permissions(
    conn: &rusqlite::Connection,
    plugin_id: &str,
) -> AppResult<Vec<String>> {
    let mut stmt = conn.prepare(
        "SELECT permission FROM plugin_permissions
         WHERE plugin_id = ?1 AND status = 'granted'
         ORDER BY permission ASC",
    )?;
    let mut rows = stmt.query(params![plugin_id])?;
    let mut perms = Vec::new();
    while let Some(row) = rows.next()? {
        perms.push(row.get(0)?);
    }
    Ok(perms)
}

fn compute_sha256_hex(bytes: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(bytes);
    hex::encode(hasher.finalize())
}

fn validate_manifest(manifest: &PluginManifest, entry_paths: &HashSet<String>) -> AppResult<()> {
    if manifest.schema_version != 1 {
        return Err(AppError::Validation(format!(
            "Unsupported manifest schemaVersion: {}",
            manifest.schema_version
        )));
    }
    validate_plugin_id(&manifest.id)?;
    if manifest.name.trim().is_empty() {
        return Err(AppError::Validation("manifest.name cannot be empty".into()));
    }
    if manifest.version.trim().is_empty() || !is_safe_segment(&manifest.version) {
        return Err(AppError::Validation(format!(
            "Invalid manifest.version: '{}'",
            manifest.version
        )));
    }

    let entry_rel = sanitize_relative_asset_path(&manifest.entry.module)?;
    let entry_norm = path_to_slash_string(&entry_rel);
    if !entry_paths.contains(&entry_norm) {
        return Err(AppError::Plugin(format!(
            "Manifest entry module '{}' not found in package",
            manifest.entry.module
        )));
    }

    if let Some(style) = &manifest.entry.style {
        if !style.trim().is_empty() {
            let style_rel = sanitize_relative_asset_path(style)?;
            let style_norm = path_to_slash_string(&style_rel);
            if !entry_paths.contains(&style_norm) {
                return Err(AppError::Plugin(format!(
                    "Manifest entry style '{style}' not found in package"
                )));
            }
        }
    }

    Ok(())
}

fn is_safe_segment(seg: &str) -> bool {
    !seg.is_empty()
        && seg != "."
        && seg != ".."
        && !seg.contains('/')
        && !seg.contains('\\')
        && !seg.contains('\0')
        && !seg.contains(':')
}

fn sanitize_zip_entry_path(raw: &str) -> AppResult<PathBuf> {
    if raw.contains('\0') || raw.contains('\\') || raw.starts_with('/') {
        return Err(AppError::PathTraversal(format!(
            "Illegal zip entry path: {raw}"
        )));
    }
    let path = Path::new(raw);
    let mut clean = PathBuf::new();
    for comp in path.components() {
        match comp {
            Component::Normal(part) => {
                let s = part.to_str().ok_or_else(|| {
                    AppError::PathTraversal(format!("Non-UTF8 zip entry: {raw}"))
                })?;
                if s.contains(':') {
                    return Err(AppError::PathTraversal(format!(
                        "Drive prefix in zip entry: {raw}"
                    )));
                }
                clean.push(s);
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(AppError::PathTraversal(format!(
                    "Path traversal in zip entry: {raw}"
                )));
            }
        }
    }
    if clean.as_os_str().is_empty() {
        return Err(AppError::PathTraversal("Empty zip entry path".into()));
    }
    Ok(clean)
}

pub(crate) fn sanitize_relative_asset_path(raw: &str) -> AppResult<PathBuf> {
    if raw.contains('\0') {
        return Err(AppError::PathTraversal(
            "Null byte in asset path".into(),
        ));
    }
    if raw.contains('\\') {
        return Err(AppError::PathTraversal(format!(
            "Backslash prohibited in asset path: {raw}"
        )));
    }
    if raw.starts_with("//") {
        return Err(AppError::PathTraversal(format!(
            "Absolute network path prohibited: {raw}"
        )));
    }

    let trimmed = raw.trim_start_matches('/');
    if trimmed.is_empty() {
        return Err(AppError::Validation("Asset path cannot be empty".into()));
    }

    let mut clean = PathBuf::new();
    for segment in trimmed.split('/') {
        if segment.is_empty() || segment == "." {
            continue;
        }
        if segment == ".." || segment.contains(':') {
            return Err(AppError::PathTraversal(format!(
                "Path traversal segment in asset path: {raw}"
            )));
        }
        clean.push(segment);
    }

    if clean.as_os_str().is_empty() {
        return Err(AppError::Validation("Asset path resolved to empty".into()));
    }
    Ok(clean)
}

fn path_to_slash_string(path: &Path) -> String {
    path.components()
        .filter_map(|c| match c {
            Component::Normal(s) => s.to_str(),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn is_skill_markdown_path(normalized: &str) -> bool {
    let parts: Vec<&str> = normalized.split('/').collect();
    parts.len() == 3 && parts[0] == "skills" && !parts[1].is_empty() && parts[2] == "SKILL.md"
}

fn build_skill_item(plugin_id: &str, rel_path: &str, content: &str) -> Option<SkillIndexItem> {
    let parts: Vec<&str> = rel_path.split('/').collect();
    let folder = parts.get(1)?;
    let (fm_name, fm_desc) = parse_skill_frontmatter(content);
    let name = fm_name.unwrap_or_else(|| (*folder).to_string());
    let description = fm_desc.unwrap_or_default();
    Some(SkillIndexItem {
        skill_id: format!("{plugin_id}/{folder}"),
        plugin_id: plugin_id.to_string(),
        name,
        description,
        path: rel_path.to_string(),
    })
}

/// Parses YAML frontmatter (`--- ... ---`) at the start of a `SKILL.md` file to extract
/// `name` and `description` without requiring an external YAML parser crate.
pub(crate) fn parse_skill_frontmatter(content: &str) -> (Option<String>, Option<String>) {
    let normalized = content.trim_start_matches('\u{feff}');
    let mut lines = normalized.lines();
    let first = match lines.next() {
        Some(line) if line.trim() == "---" => line,
        _ => return (None, None),
    };
    let _ = first;

    let mut name: Option<String> = None;
    let mut description: Option<String> = None;
    let mut current_multiline: Option<(&'static str, Vec<String>)> = None;

    for line in lines {
        let trimmed = line.trim();
        if trimmed == "---" || trimmed == "..." {
            break;
        }

        if let Some((field, ref mut acc)) = current_multiline {
            if line.starts_with(' ') || line.starts_with('\t') || trimmed.is_empty() {
                acc.push(trimmed.to_string());
                continue;
            } else {
                let joined = acc
                    .iter()
                    .filter(|s| !s.is_empty())
                    .cloned()
                    .collect::<Vec<_>>()
                    .join(" ");
                if field == "name" {
                    name = Some(joined);
                } else {
                    description = Some(joined);
                }
                current_multiline = None;
            }
        }

        if let Some((key, raw_val)) = line.split_once(':') {
            let key = key.trim();
            let val = raw_val.trim();
            if key == "name" || key == "description" {
                let target_key: &'static str = if key == "name" { "name" } else { "description" };
                if matches!(val, "|" | ">" | "|-" | ">-") {
                    current_multiline = Some((target_key, Vec::new()));
                } else {
                    let unquoted = unquote_yaml_scalar(val);
                    if target_key == "name" {
                        name = Some(unquoted);
                    } else {
                        description = Some(unquoted);
                    }
                }
            }
        }
    }

    if let Some((field, acc)) = current_multiline {
        let joined = acc
            .iter()
            .filter(|s| !s.is_empty())
            .cloned()
            .collect::<Vec<_>>()
            .join(" ");
        if field == "name" {
            name = Some(joined);
        } else {
            description = Some(joined);
        }
    }

    (name, description)
}

fn unquote_yaml_scalar(val: &str) -> String {
    if val.len() >= 2
        && ((val.starts_with('"') && val.ends_with('"'))
            || (val.starts_with('\'') && val.ends_with('\'')))
    {
        val[1..val.len() - 1].to_string()
    } else {
        val.to_string()
    }
}

pub fn mime_type_for_path(path: &Path) -> &'static str {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase());

    match ext.as_deref() {
        Some("js") | Some("mjs") => "application/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("wasm") => "application/wasm",
        Some("svg") => "image/svg+xml",
        Some("woff2") => "font/woff2",
        Some("woff") => "font/woff",
        Some("ttf") => "font/ttf",
        Some("otf") => "font/otf",
        Some("md") | Some("markdown") => "text/markdown; charset=utf-8",
        Some("json") => "application/json; charset=utf-8",
        Some("html") | Some("htm") => "text/html; charset=utf-8",
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("webp") => "image/webp",
        Some("gif") => "image/gif",
        Some("txt") => "text/plain; charset=utf-8",
        _ => "application/octet-stream",
    }
}

fn collect_dir_files_safe(
    canonical_root: &Path,
    dir: &Path,
    out: &mut HashMap<String, PathBuf>,
) -> AppResult<()> {
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let name = entry.file_name();
        let name_str = name.to_string_lossy();
        if name_str == ".DS_Store"
            || name_str == "Thumbs.db"
            || name_str == "node_modules"
            || name_str == ".git"
        {
            continue;
        }
        let ftype = entry.file_type()?;
        if ftype.is_symlink() {
            continue;
        }
        let path = entry.path();
        if ftype.is_dir() {
            collect_dir_files_safe(canonical_root, &path, out)?;
        } else if ftype.is_file() {
            let canonical_file = fs::canonicalize(&path)?;
            if !canonical_file.starts_with(canonical_root) {
                continue;
            }
            let rel = canonical_file
                .strip_prefix(canonical_root)
                .map_err(|_| AppError::PathTraversal("File outside plugin directory".into()))?;
            let rel_str = path_to_slash_string(rel);
            if !rel_str.is_empty() {
                out.insert(rel_str, canonical_file);
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpListener;

    struct TempPluginTestDir(PathBuf);
    impl TempPluginTestDir {
        fn new(label: &str) -> Self {
            let path = std::env::temp_dir()
                .join("uoffice-plugin-mgr-tests")
                .join(format!("{label}-{}", Uuid::new_v4()));
            fs::create_dir_all(&path).unwrap();
            Self(path)
        }
    }
    impl Drop for TempPluginTestDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    async fn spawn_http_server(
        routes: HashMap<String, (u16, &'static str, Vec<u8>)>,
    ) -> String {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let routes = Arc::new(routes);
        tokio::spawn(async move {
            loop {
                let Ok((mut socket, _)) = listener.accept().await else {
                    break;
                };
                let routes = Arc::clone(&routes);
                tokio::spawn(async move {
                    let mut buf = [0u8; 4096];
                    let Ok(n) = socket.read(&mut buf).await else {
                        return;
                    };
                    let head = String::from_utf8_lossy(&buf[..n]);
                    let path = head
                        .lines()
                        .next()
                        .and_then(|l| l.split_whitespace().nth(1))
                        .unwrap_or("/");
                    let (status, reason, body) = routes
                        .get(path)
                        .cloned()
                        .unwrap_or((404, "Not Found", b"not found".to_vec()));
                    let resp = format!(
                        "HTTP/1.1 {status} {reason}\r\nContent-Length: {}\r\nConnection: close\r\n\r\n",
                        body.len()
                    );
                    let _ = socket.write_all(resp.as_bytes()).await;
                    let _ = socket.write_all(&body).await;
                });
            }
        });
        format!("http://{addr}")
    }

    #[tokio::test]
    async fn dir_preview_and_remote_registry_download_sha_verification() {
        let ws = TempPluginTestDir::new("marketplace");
        let storage = Arc::new(Storage::new(ws.0.join("app-data")).unwrap());
        let files = Arc::new(FileRegistry::new());
        let mgr = PluginManager::new(storage, files);

        // 1. Build a sample plugin directory and test install_dir_preview + confirm_install.
        let src_dir = ws.0.join("sample-plugin");
        fs::create_dir_all(src_dir.join("ui")).unwrap();
        fs::create_dir_all(src_dir.join("skills").join("demo")).unwrap();
        fs::write(
            src_dir.join("manifest.json"),
            r#"{
                "schemaVersion": 1,
                "id": "com.test.pomodoro",
                "name": "测试番茄钟",
                "version": "1.0.0",
                "minHostVersion": "0.1.0",
                "description": "测试本地目录打包与远程下载",
                "platforms": ["windows", "macos", "android"],
                "entry": { "module": "ui/index.js" },
                "permissions": ["storage:self"]
            }"#,
        )
        .unwrap();
        fs::write(
            src_dir.join("ui").join("index.js"),
            "export default { activate() {} };",
        )
        .unwrap();
        fs::write(
            src_dir.join("skills").join("demo").join("SKILL.md"),
            "---\nname: 专注助手\ndescription: 统计专注记录\n---\n# Guide",
        )
        .unwrap();

        let dir_preview = mgr.install_dir_preview(&src_dir).unwrap();
        assert_eq!(dir_preview.manifest["id"], "com.test.pomodoro");
        assert_eq!(dir_preview.skills.len(), 1);
        assert_eq!(dir_preview.source_label.as_deref(), Some("local-dir"));

        // Capture a real .uop zip buffer for HTTP download test before cancelling.
        let uop_bytes = {
            let map = mgr.staged.lock().unwrap();
            fs::read(&map.get(&dir_preview.staging_id).unwrap().file_path).unwrap()
        };
        let uop_sha = compute_sha256_hex(&uop_bytes);
        mgr.cancel_staging(&dir_preview.staging_id).unwrap();

        // 2. Serve registry.json & .uop over mock HTTP and verify fetch + SHA check.
        let registry_json = serde_json::json!({
            "registryVersion": 1,
            "registryName": "Test Registry",
            "updatedAt": "2026-12-21T00:00:00Z",
            "plugins": [{
                "id": "com.test.pomodoro",
                "name": "测试番茄钟",
                "latestVersion": "1.0.0",
                "sha256": uop_sha
            }]
        })
        .to_string()
        .into_bytes();

        let mut routes = HashMap::new();
        routes.insert("/registry.json".to_string(), (200, "OK", registry_json));
        routes.insert("/pomodoro.uop".to_string(), (200, "OK", uop_bytes));
        let base = spawn_http_server(routes).await;

        let reg = mgr
            .fetch_registry(&format!("{base}/registry.json"))
            .await
            .unwrap();
        assert!(!reg.from_cache);
        assert_eq!(reg.plugins.len(), 1);

        // Wrong SHA-256 must be rejected immediately.
        let bad_sha = mgr
            .download_and_preview(
                &format!("{base}/pomodoro.uop"),
                Some("0000000000000000000000000000000000000000000000000000000000000000"),
                Some("official"),
            )
            .await;
        assert!(bad_sha.is_err());

        // Matching SHA-256 succeeds and confirms cleanly.
        let dl_preview = mgr
            .download_and_preview(
                &format!("{base}/pomodoro.uop"),
                Some(&uop_sha),
                Some("official"),
            )
            .await
            .unwrap();
        assert_eq!(dl_preview.sha256, uop_sha);
        let rec = mgr
            .confirm_install(&dl_preview.staging_id, vec!["storage:self".into()])
            .unwrap();
        assert_eq!(rec.plugin_id, "com.test.pomodoro");
        assert!(rec.enabled);
    }
}
