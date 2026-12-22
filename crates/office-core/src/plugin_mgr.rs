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
const MAX_SKILL_MD_BYTES: usize = 512 * 1024;

use crate::error::{AppError, AppResult};
use crate::files::FileRegistry;
use crate::storage::{validate_plugin_id, Storage};

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginEntry {
    #[serde(default)]
    pub module: Option<String>,
    #[serde(default)]
    pub style: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PluginManifest {
    pub schema_version: u32,
    #[serde(default)]
    pub kind: Option<String>,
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
    #[serde(default)]
    pub entry: Option<PluginEntry>,
    #[serde(default)]
    pub contributes: Option<JsonValue>,
    #[serde(default)]
    pub permissions: Vec<String>,
}

impl PluginManifest {
    pub fn is_skill_only(&self) -> bool {
        self.kind.as_deref() == Some("skill")
    }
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

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DevMountInfo {
    pub plugin_id: String,
    pub dir_path: String,
    pub manifest: JsonValue,
    pub auto_reload: bool,
    pub mounted_at: i64,
}

#[derive(Debug, Clone)]
struct DevMountEntry {
    plugin_id: String,
    dir_path: PathBuf,
    canonical_root: PathBuf,
    manifest: PluginManifest,
    manifest_value: JsonValue,
    auto_reload: bool,
    mounted_at: i64,
}

impl DevMountEntry {
    fn to_info(&self) -> DevMountInfo {
        DevMountInfo {
            plugin_id: self.plugin_id.clone(),
            dir_path: self.dir_path.to_string_lossy().into_owned(),
            manifest: self.manifest_value.clone(),
            auto_reload: self.auto_reload,
            mounted_at: self.mounted_at,
        }
    }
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
    dev_mounts: Mutex<HashMap<String, DevMountEntry>>,
}

impl PluginManager {
    pub fn new(storage: Arc<Storage>, files: Arc<FileRegistry>) -> Self {
        Self {
            storage,
            files,
            staged: Mutex::new(HashMap::new()),
            dev_mounts: Mutex::new(HashMap::new()),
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

        if manifest.is_skill_only() {
            if dir_path.join("ui").exists() {
                return Err(AppError::Plugin(
                    "纯技能包 (kind: \"skill\") 不允许包含 ui/ 目录".into(),
                ));
            }
            for subdir in ["skills", "assets"] {
                let sub = dir_path.join(subdir);
                if sub.is_dir() {
                    collect_dir_files_safe(&canonical_dir, &sub, &mut files_to_pack)?;
                }
            }
            for rel_name in files_to_pack.keys() {
                if is_executable_script_or_wasm(rel_name) {
                    return Err(AppError::Plugin(format!(
                        "纯技能包禁止包含可执行脚本或 WASM 文件: '{rel_name}'"
                    )));
                }
            }
        } else {
            for subdir in ["ui", "skills", "assets"] {
                let sub = dir_path.join(subdir);
                if sub.is_dir() {
                    collect_dir_files_safe(&canonical_dir, &sub, &mut files_to_pack)?;
                }
            }

            let entry_module = manifest
                .entry
                .as_ref()
                .and_then(|e| e.module.as_deref())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .ok_or_else(|| {
                    AppError::Plugin("manifest.json 缺少必填的 entry.module 字段".into())
                })?;
            let entry_rel = sanitize_relative_asset_path(entry_module)?;
            let entry_abs = dir_path.join(&entry_rel);
            if !entry_abs.is_file() {
                return Err(AppError::Plugin(format!(
                    "未找到已构建的入口文件 '{}'，请先在插件目录运行 npm run build",
                    entry_module
                )));
            }
            let canonical_entry = fs::canonicalize(&entry_abs)?;
            if !canonical_entry.starts_with(&canonical_dir) {
                return Err(AppError::PathTraversal(
                    "Manifest entry.module escapes plugin directory".into(),
                ));
            }
            files_to_pack.insert(path_to_slash_string(&entry_rel), canonical_entry);

            if let Some(style) = manifest.entry.as_ref().and_then(|e| e.style.as_deref()) {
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

    pub fn install_skill_md_preview(&self, md_path: &Path) -> AppResult<PluginInstallPreview> {
        if !md_path.is_file() {
            return Err(AppError::NotFound(format!(
                "Skill markdown file not found: {}",
                md_path.display()
            )));
        }

        let ext = md_path
            .extension()
            .and_then(|e| e.to_str())
            .map(|s| s.to_ascii_lowercase());
        if !matches!(ext.as_deref(), Some("md") | Some("markdown")) {
            return Err(AppError::Validation(
                "仅支持导入 .md 或 .markdown 格式的 SKILL.md 文件".into(),
            ));
        }

        let meta = fs::metadata(md_path)?;
        if meta.len() as usize > MAX_SKILL_MD_BYTES {
            return Err(AppError::Validation(
                "SKILL.md 文件体积超过 512 KB 上限".into(),
            ));
        }

        let raw_bytes = fs::read(md_path)?;
        if raw_bytes.len() > MAX_SKILL_MD_BYTES {
            return Err(AppError::Validation(
                "SKILL.md 文件体积超过 512 KB 上限".into(),
            ));
        }
        let raw_content = String::from_utf8(raw_bytes)
            .map_err(|_| AppError::Validation("SKILL.md 必须是有效的 UTF-8 文本文件".into()))?;

        let (fm_name, fm_desc) = parse_skill_frontmatter(&raw_content);
        let file_stem = md_path
            .file_stem()
            .and_then(|s| s.to_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("skill");
        let fallback_name = if file_stem.eq_ignore_ascii_case("skill") {
            md_path
                .parent()
                .and_then(|p| p.file_name())
                .and_then(|s| s.to_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("skill")
                .to_string()
        } else {
            file_stem.to_string()
        };

        let name = fm_name
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| fallback_name.clone());
        let description = fm_desc
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| {
                let para = first_non_empty_paragraph(&raw_content);
                if para.is_empty() {
                    format!("导入的 AI 技能：{name}")
                } else {
                    para
                }
            });

        let slug = {
            let from_name = slugify_skill_id(&name);
            if !from_name.is_empty() {
                from_name
            } else {
                let from_fallback = slugify_skill_id(&fallback_name);
                if !from_fallback.is_empty() {
                    from_fallback
                } else {
                    format!("skill-{}", &compute_sha256_hex(raw_content.as_bytes())[..8])
                }
            }
        };
        let plugin_id = format!("com.local.skill.{slug}");
        let skill_rel_path = format!("skills/{slug}/SKILL.md");
        let packed_md = ensure_skill_frontmatter(&raw_content, &name, &description);

        let manifest_json = serde_json::json!({
            "schemaVersion": 1,
            "kind": "skill",
            "id": plugin_id,
            "name": name,
            "version": "1.0.0",
            "minHostVersion": "0.1.0",
            "description": description,
            "category": "通用效率",
            "platforms": ["windows", "macos", "android"],
            "contributes": {
                "skills": [
                    {
                        "id": slug,
                        "path": skill_rel_path,
                        "name": name,
                        "description": description,
                    }
                ]
            },
            "permissions": ["ai:register-skills"],
        });
        let manifest_bytes = serde_json::to_vec_pretty(&manifest_json)?;

        let staging_dir = self.storage.app_data_dir().join("staging");
        fs::create_dir_all(&staging_dir)?;
        let temp_uop_path = staging_dir.join(format!("skill-{}.uop", Uuid::new_v4()));

        let write_result = (|| -> AppResult<()> {
            let out_file = fs::File::create(&temp_uop_path)?;
            let mut zip = ZipWriter::new(out_file);
            let options = SimpleFileOptions::default()
                .compression_method(CompressionMethod::Deflated);
            zip.start_file("manifest.json", options)?;
            zip.write_all(&manifest_bytes)?;
            zip.start_file(&skill_rel_path, options)?;
            zip.write_all(packed_md.as_bytes())?;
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
            Some("local-skill-md".to_string()),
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

        let fetch_attempt: AppResult<RegistryFetchResult> = async {
            let resp = crate::llm_proxy::send_with_direct_fallback(Some(18), |c| {
                let mut req = c.get(parsed.clone());
                if is_force_fresh {
                    req = req.header("Cache-Control", "no-cache");
                }
                req
            })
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

        let resp = crate::llm_proxy::send_with_direct_fallback(Some(90), |c| {
            c.get(parsed.clone())
        })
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
        let mut results = Vec::new();
        let mut seen = HashSet::new();
        let mut dev_mounted_ids = HashSet::new();

        // Active local dev mounts take priority over installed DB plugins with the same ID
        if let Ok(mounts) = self.dev_mounts.lock() {
            for mount in mounts.values() {
                dev_mounted_ids.insert(mount.plugin_id.clone());
                collect_skills_from_root(&mount.plugin_id, &mount.dir_path, &mut seen, &mut results);
            }
        }

        let plugins = self.list_plugins()?;
        for plugin in plugins.into_iter().filter(|p| p.enabled) {
            if dev_mounted_ids.contains(&plugin.plugin_id) {
                continue;
            }
            let install_root = PathBuf::from(&plugin.install_path);
            collect_skills_from_root(&plugin.plugin_id, &install_root, &mut seen, &mut results);
        }

        results.sort_by(|a, b| a.skill_id.cmp(&b.skill_id));
        Ok(results)
    }

    pub fn read_skill(&self, plugin_id: &str, skill_path: &str) -> AppResult<String> {
        validate_plugin_id(plugin_id)?;
        let install_root = if let Some(dev_root) = self.get_dev_mount_root(plugin_id)? {
            dev_root
        } else {
            let plugin = self
                .get_plugin(plugin_id)?
                .ok_or_else(|| AppError::NotFound(format!("Plugin not found: {plugin_id}")))?;
            if !plugin.enabled {
                return Err(AppError::PermissionDenied(format!(
                    "Plugin '{plugin_id}' is disabled"
                )));
            }
            PathBuf::from(&plugin.install_path)
        };

        let sanitized = sanitize_relative_asset_path(skill_path)?;
        let normalized = path_to_slash_string(&sanitized);
        if !normalized.starts_with("skills/") {
            return Err(AppError::PathTraversal(format!(
                "Skill path must be inside skills/: {skill_path}"
            )));
        }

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
        // Step 1: Validate plugin_id and check dev mount or enabled = 1 in DB
        validate_plugin_id(plugin_id)?;
        let install_root = if let Some(dev_root) = self.get_dev_mount_root(plugin_id)? {
            dev_root
        } else {
            let plugin = self
                .get_plugin(plugin_id)?
                .ok_or_else(|| AppError::NotFound(format!("Plugin not found: {plugin_id}")))?;
            if !plugin.enabled {
                return Err(AppError::PermissionDenied(format!(
                    "Plugin '{plugin_id}' is disabled"
                )));
            }
            PathBuf::from(&plugin.install_path)
        };

        // Step 2: Reject .., null bytes, backslashes, drive prefixes, absolute paths
        let sanitized = sanitize_relative_asset_path(rel_path)?;

        // Step 3: Canonicalize and verify strict prefix containment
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
        let permissions: Vec<String> = {
            let mounts = self
                .dev_mounts
                .lock()
                .map_err(|_| AppError::Internal("Dev mount lock poisoned".into()))?;
            if let Some(mount) = mounts.get(plugin_id) {
                mount.manifest.permissions.clone()
            } else {
                drop(mounts);
                match self.get_plugin(plugin_id)? {
                    Some(p) if p.enabled => p.granted_permissions,
                    _ => return Ok(false),
                }
            }
        };
        let host_lower = host.to_ascii_lowercase();
        for perm in &permissions {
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

    // -------------------------------------------------------------------------
    // Local Directory Dev Hot-Reload Mounts
    // -------------------------------------------------------------------------

    fn get_dev_mount_root(&self, plugin_id: &str) -> AppResult<Option<PathBuf>> {
        let mounts = self
            .dev_mounts
            .lock()
            .map_err(|_| AppError::Internal("Dev mount lock poisoned".into()))?;
        Ok(mounts.get(plugin_id).map(|m| m.dir_path.clone()))
    }

    pub fn mount_dev_dir(&self, dir_path: &Path) -> AppResult<DevMountInfo> {
        let (canonical_root, manifest, manifest_value) = load_and_validate_dev_dir(dir_path)?;
        let plugin_id = manifest.id.clone();
        let entry = DevMountEntry {
            plugin_id: plugin_id.clone(),
            dir_path: dir_path.to_path_buf(),
            canonical_root,
            manifest,
            manifest_value,
            auto_reload: true,
            mounted_at: Utc::now().timestamp_millis(),
        };
        let info = entry.to_info();
        let mut mounts = self
            .dev_mounts
            .lock()
            .map_err(|_| AppError::Internal("Dev mount lock poisoned".into()))?;
        mounts.insert(plugin_id, entry);
        Ok(info)
    }

    pub fn refresh_dev_mount_manifest(&self, plugin_id: &str) -> AppResult<DevMountInfo> {
        validate_plugin_id(plugin_id)?;
        let (dir_path, prev_auto_reload, prev_mounted_at) = {
            let mounts = self
                .dev_mounts
                .lock()
                .map_err(|_| AppError::Internal("Dev mount lock poisoned".into()))?;
            let existing = mounts.get(plugin_id).ok_or_else(|| {
                AppError::NotFound(format!("Dev mount not found for plugin: {plugin_id}"))
            })?;
            (
                existing.dir_path.clone(),
                existing.auto_reload,
                existing.mounted_at,
            )
        };

        let (canonical_root, manifest, manifest_value) = load_and_validate_dev_dir(&dir_path)?;
        if manifest.id != plugin_id {
            return Err(AppError::Validation(format!(
                "manifest.json 中的插件 ID 已从 '{}' 变更为 '{}'，请重新挂载该本地目录",
                plugin_id, manifest.id
            )));
        }

        let updated = DevMountEntry {
            plugin_id: plugin_id.to_string(),
            dir_path,
            canonical_root,
            manifest,
            manifest_value,
            auto_reload: prev_auto_reload,
            mounted_at: prev_mounted_at,
        };
        let info = updated.to_info();
        let mut mounts = self
            .dev_mounts
            .lock()
            .map_err(|_| AppError::Internal("Dev mount lock poisoned".into()))?;
        mounts.insert(plugin_id.to_string(), updated);
        Ok(info)
    }

    pub fn unmount_dev_dir(&self, plugin_id: &str) -> AppResult<bool> {
        validate_plugin_id(plugin_id)?;
        let mut mounts = self
            .dev_mounts
            .lock()
            .map_err(|_| AppError::Internal("Dev mount lock poisoned".into()))?;
        Ok(mounts.remove(plugin_id).is_some())
    }

    pub fn set_dev_mount_auto_reload(
        &self,
        plugin_id: &str,
        auto_reload: bool,
    ) -> AppResult<DevMountInfo> {
        validate_plugin_id(plugin_id)?;
        let mut mounts = self
            .dev_mounts
            .lock()
            .map_err(|_| AppError::Internal("Dev mount lock poisoned".into()))?;
        let entry = mounts.get_mut(plugin_id).ok_or_else(|| {
            AppError::NotFound(format!("Dev mount not found for plugin: {plugin_id}"))
        })?;
        entry.auto_reload = auto_reload;
        Ok(entry.to_info())
    }

    pub fn list_dev_mounts(&self) -> AppResult<Vec<DevMountInfo>> {
        let mounts = self
            .dev_mounts
            .lock()
            .map_err(|_| AppError::Internal("Dev mount lock poisoned".into()))?;
        let mut list: Vec<DevMountInfo> = mounts.values().map(DevMountEntry::to_info).collect();
        list.sort_by_key(|m| m.mounted_at);
        Ok(list)
    }

    pub fn compute_dev_mount_fingerprint(&self, plugin_id: &str) -> AppResult<Option<String>> {
        let (canonical_root, entry_module, entry_style) = {
            let mounts = self
                .dev_mounts
                .lock()
                .map_err(|_| AppError::Internal("Dev mount lock poisoned".into()))?;
            let Some(mount) = mounts.get(plugin_id) else {
                return Ok(None);
            };
            (
                mount.canonical_root.clone(),
                mount
                    .manifest
                    .entry
                    .as_ref()
                    .and_then(|e| e.module.clone()),
                mount.manifest.entry.as_ref().and_then(|e| e.style.clone()),
            )
        };

        let mut records: Vec<(String, u64, u128)> = Vec::new();
        let mut seen: HashSet<String> = HashSet::new();

        // Always watch manifest.json
        record_file_stat(&canonical_root, "manifest.json", &mut seen, &mut records);

        // Explicitly watch entry.module & entry.style even if placed outside ui/
        if let Some(mod_path) = entry_module {
            if let Ok(rel) = sanitize_relative_asset_path(&mod_path) {
                record_file_stat(
                    &canonical_root,
                    &path_to_slash_string(&rel),
                    &mut seen,
                    &mut records,
                );
            }
        }
        if let Some(style_path) = entry_style {
            if let Ok(rel) = sanitize_relative_asset_path(&style_path) {
                record_file_stat(
                    &canonical_root,
                    &path_to_slash_string(&rel),
                    &mut seen,
                    &mut records,
                );
            }
        }

        // Watch built output + skills + assets (skip src/ and node_modules/ so reload fires after build writes ui/)
        for subdir in ["ui", "skills", "assets"] {
            let sub = canonical_root.join(subdir);
            if sub.is_dir() {
                collect_fingerprint_dir(&canonical_root, &sub, &mut seen, &mut records);
            }
        }

        records.sort_by(|a, b| a.0.cmp(&b.0));
        let mut hasher = Sha256::new();
        for (rel, len, mtime_nanos) in records {
            hasher.update(rel.as_bytes());
            hasher.update(b"\0");
            hasher.update(len.to_le_bytes());
            hasher.update(mtime_nanos.to_le_bytes());
        }
        Ok(Some(hex::encode(hasher.finalize())))
    }
}

fn collect_skills_from_root(
    plugin_id: &str,
    install_root: &Path,
    seen: &mut HashSet<String>,
    results: &mut Vec<SkillIndexItem>,
) {
    let skills_dir = install_root.join("skills");
    if !skills_dir.is_dir() {
        return;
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
                if let Some(item) = build_skill_item(plugin_id, &rel_path, &content) {
                    if seen.insert(item.skill_id.clone()) {
                        results.push(item);
                    }
                }
            }
        }
    }
}

fn load_and_validate_dev_dir(dir_path: &Path) -> AppResult<(PathBuf, PluginManifest, JsonValue)> {
    if !dir_path.is_dir() {
        return Err(AppError::NotFound(format!(
            "本地插件目录不存在: {}",
            dir_path.display()
        )));
    }
    let canonical_root = fs::canonicalize(dir_path)?;
    let manifest_path = canonical_root.join("manifest.json");
    if !manifest_path.is_file() {
        return Err(AppError::Plugin(
            "所选目录根目录缺少 manifest.json，请选择有效的插件项目目录".into(),
        ));
    }

    let manifest_raw = fs::read_to_string(&manifest_path)?;
    let manifest_value: JsonValue = serde_json::from_str(&manifest_raw).map_err(|e| {
        AppError::Validation(format!("manifest.json 解析失败: {e}"))
    })?;
    let manifest: PluginManifest = serde_json::from_value(manifest_value.clone()).map_err(|e| {
        AppError::Validation(format!("manifest.json 字段不合法: {e}"))
    })?;

    if manifest.schema_version != 1 {
        return Err(AppError::Validation(format!(
            "Unsupported manifest schemaVersion: {}",
            manifest.schema_version
        )));
    }
    validate_plugin_id(&manifest.id)?;
    if manifest.name.trim().is_empty() {
        return Err(AppError::Validation("manifest.name 不能为空".into()));
    }
    if manifest.version.trim().is_empty() || !is_safe_segment(&manifest.version) {
        return Err(AppError::Validation(format!(
            "无效的 manifest.version: '{}'",
            manifest.version
        )));
    }

    if !manifest.is_skill_only() {
        let entry_module = manifest
            .entry
            .as_ref()
            .and_then(|e| e.module.as_deref())
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .ok_or_else(|| AppError::Plugin("manifest.json 缺少必填的 entry.module 字段".into()))?;
        let entry_rel = sanitize_relative_asset_path(entry_module)?;
        let entry_abs = canonical_root.join(&entry_rel);
        if !entry_abs.is_file() {
            return Err(AppError::Plugin(format!(
                "未找到已构建的入口文件 '{}'，请先在插件目录运行 npm run dev 或 npm run build",
                entry_module
            )));
        }
        let canonical_entry = fs::canonicalize(&entry_abs)?;
        if !canonical_entry.starts_with(&canonical_root) {
            return Err(AppError::PathTraversal(
                "Manifest entry.module escapes plugin directory".into(),
            ));
        }

        if let Some(style) = manifest.entry.as_ref().and_then(|e| e.style.as_deref()) {
            if !style.trim().is_empty() {
                let style_rel = sanitize_relative_asset_path(style)?;
                let style_abs = canonical_root.join(&style_rel);
                if style_abs.exists() {
                    let canonical_style = fs::canonicalize(&style_abs)?;
                    if !canonical_style.starts_with(&canonical_root) {
                        return Err(AppError::PathTraversal(
                            "Manifest entry.style escapes plugin directory".into(),
                        ));
                    }
                }
            }
        }
    }

    Ok((canonical_root, manifest, manifest_value))
}

fn record_file_stat(
    canonical_root: &Path,
    rel_slash: &str,
    seen: &mut HashSet<String>,
    out: &mut Vec<(String, u64, u128)>,
) {
    if !seen.insert(rel_slash.to_string()) {
        return;
    }
    let path = canonical_root.join(rel_slash);
    if let Ok(meta) = fs::metadata(&path) {
        if meta.is_file() {
            let mtime_nanos = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map(|d| d.as_nanos())
                .unwrap_or(0);
            out.push((rel_slash.to_string(), meta.len(), mtime_nanos));
        }
    }
}

fn collect_fingerprint_dir(
    canonical_root: &Path,
    dir: &Path,
    seen: &mut HashSet<String>,
    out: &mut Vec<(String, u64, u128)>,
) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let path = entry.path();
        let Ok(file_type) = entry.file_type() else {
            continue;
        };
        if file_type.is_symlink() {
            continue;
        }
        if file_type.is_dir() {
            if let Some(name) = entry.file_name().to_str() {
                if name.starts_with('.') || name == "node_modules" {
                    continue;
                }
            }
            collect_fingerprint_dir(canonical_root, &path, seen, out);
        } else if file_type.is_file() {
            if let Ok(rel) = path.strip_prefix(canonical_root) {
                let rel_slash = path_to_slash_string(rel);
                if seen.insert(rel_slash.clone()) {
                    if let Ok(meta) = entry.metadata() {
                        let mtime_nanos = meta
                            .modified()
                            .ok()
                            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                            .map(|d| d.as_nanos())
                            .unwrap_or(0);
                        out.push((rel_slash, meta.len(), mtime_nanos));
                    }
                }
            }
        }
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

    if manifest.is_skill_only() {
        for path in entry_paths {
            if is_executable_script_or_wasm(path) {
                return Err(AppError::Plugin(format!(
                    "Skill-only package must not contain executable script or WASM file: '{path}'"
                )));
            }
        }
        if !entry_paths.iter().any(|p| is_skill_markdown_path(p)) {
            return Err(AppError::Plugin(
                "Skill-only package must contain at least one skills/<id>/SKILL.md file".into(),
            ));
        }
        return Ok(());
    }

    let entry_module = manifest
        .entry
        .as_ref()
        .and_then(|e| e.module.as_deref())
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| AppError::Plugin("Manifest is missing required entry.module".into()))?;
    let entry_rel = sanitize_relative_asset_path(entry_module)?;
    let entry_norm = path_to_slash_string(&entry_rel);
    if !entry_paths.contains(&entry_norm) {
        return Err(AppError::Plugin(format!(
            "Manifest entry module '{}' not found in package",
            entry_module
        )));
    }

    if let Some(style) = manifest.entry.as_ref().and_then(|e| e.style.as_deref()) {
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

pub(crate) fn is_executable_script_or_wasm(path: &str) -> bool {
    let lower = path.to_ascii_lowercase();
    lower.ends_with(".js")
        || lower.ends_with(".mjs")
        || lower.ends_with(".cjs")
        || lower.ends_with(".wasm")
        || lower.ends_with(".ts")
        || lower.ends_with(".tsx")
}

pub(crate) fn is_skill_markdown_path(normalized: &str) -> bool {
    let parts: Vec<&str> = normalized.split('/').collect();
    parts.len() == 3 && parts[0] == "skills" && !parts[1].is_empty() && parts[2] == "SKILL.md"
}

pub(crate) fn slugify_skill_id(raw: &str) -> String {
    let mut out = String::new();
    let mut last_dash = false;
    for ch in raw.chars() {
        if ch.is_ascii_alphanumeric() {
            out.push(ch.to_ascii_lowercase());
            last_dash = false;
        } else if (ch == '-' || ch == '_' || ch == '.' || ch.is_whitespace())
            && !out.is_empty()
            && !last_dash
        {
            out.push('-');
            last_dash = true;
        }
    }
    let trimmed = out.trim_matches('-');
    // Keep `com.local.skill.<slug>` strictly <= 63 chars for validate_plugin_id.
    const MAX_SLUG_LEN: usize = 47;
    if trimmed.len() > MAX_SLUG_LEN {
        trimmed[..MAX_SLUG_LEN].trim_end_matches('-').to_string()
    } else {
        trimmed.to_string()
    }
}

pub(crate) fn ensure_skill_frontmatter(raw: &str, name: &str, description: &str) -> String {
    let normalized = raw.trim_start_matches('\u{feff}');
    let escaped_name = escape_yaml_double_quoted(name);
    let escaped_desc = escape_yaml_double_quoted(description);

    let (fm_name, fm_desc) = parse_skill_frontmatter(normalized);
    let has_name = fm_name.as_deref().map(|s| !s.trim().is_empty()).unwrap_or(false);
    let has_desc = fm_desc.as_deref().map(|s| !s.trim().is_empty()).unwrap_or(false);

    let mut lines = normalized.lines();
    if matches!(lines.next(), Some(line) if line.trim() == "---") {
        let mut fm_lines = Vec::new();
        let mut closed = false;
        let mut offset_after = 0usize;
        let mut consumed = 0usize;

        for segment in normalized.split_inclusive('\n') {
            let line_no_nl = segment.trim_end_matches(&['\r', '\n'][..]);
            if consumed == 0 {
                consumed += segment.len();
                continue;
            }
            if line_no_nl.trim() == "---" || line_no_nl.trim() == "..." {
                closed = true;
                offset_after = consumed + segment.len();
                break;
            }
            fm_lines.push(line_no_nl);
            consumed += segment.len();
        }

        if closed {
            if has_name && has_desc {
                return normalized.to_string();
            }
            let mut out = String::from("---\n");
            for l in fm_lines {
                out.push_str(l);
                out.push('\n');
            }
            if !has_name {
                out.push_str(&format!("name: \"{escaped_name}\"\n"));
            }
            if !has_desc {
                out.push_str(&format!("description: \"{escaped_desc}\"\n"));
            }
            out.push_str("---\n");
            out.push_str(&normalized[offset_after..]);
            return out;
        }
    }

    format!(
        "---\nname: \"{escaped_name}\"\ndescription: \"{escaped_desc}\"\n---\n\n{}",
        normalized
    )
}

fn escape_yaml_double_quoted(val: &str) -> String {
    val.replace(['\r', '\n'], " ")
        .trim()
        .replace('\\', "\\\\")
        .replace('"', "\\\"")
}

fn first_non_empty_paragraph(content: &str) -> String {
    let normalized = content.trim_start_matches('\u{feff}');
    let mut lines = normalized.lines().peekable();

    // Skip YAML frontmatter if present
    if matches!(lines.peek(), Some(l) if l.trim() == "---") {
        lines.next();
        for l in lines.by_ref() {
            if l.trim() == "---" || l.trim() == "..." {
                break;
            }
        }
    }

    let mut heading_fallback: Option<String> = None;
    let mut para_lines: Vec<String> = Vec::new();
    for line in lines {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            if !para_lines.is_empty() {
                break;
            }
            continue;
        }
        if para_lines.is_empty() && trimmed.starts_with('#') {
            if heading_fallback.is_none() {
                let text = trimmed.trim_start_matches('#').trim();
                if !text.is_empty() {
                    heading_fallback = Some(text.to_string());
                }
            }
            continue;
        }
        para_lines.push(trimmed.to_string());
    }

    let raw = if !para_lines.is_empty() {
        para_lines.join(" ")
    } else {
        heading_fallback.unwrap_or_default()
    };
    raw.chars().take(160).collect()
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

    #[test]
    fn skill_only_uop_preview_and_confirm_install() {
        let ws = TempPluginTestDir::new("skill-only");
        let storage = Arc::new(Storage::new(ws.0.join("app-data")).unwrap());
        let files = Arc::new(FileRegistry::new());
        let mgr = PluginManager::new(storage, files);

        let src_dir = ws.0.join("writer-skill");
        fs::create_dir_all(src_dir.join("skills").join("polish")).unwrap();
        fs::write(
            src_dir.join("manifest.json"),
            r#"{
                "schemaVersion": 1,
                "kind": "skill",
                "id": "com.test.skill.polish",
                "name": "润色助手",
                "version": "1.0.0",
                "minHostVersion": "0.1.0",
                "description": "纯技能润色包",
                "category": "写作润色",
                "platforms": ["windows", "macos", "android"],
                "permissions": ["ai:register-skills"]
            }"#,
        )
        .unwrap();
        fs::write(
            src_dir.join("skills").join("polish").join("SKILL.md"),
            "---\nname: 文本润色\ndescription: 将草稿润色为专业表述\n---\n# 润色流程",
        )
        .unwrap();

        let preview = mgr.install_dir_preview(&src_dir).unwrap();
        assert_eq!(preview.manifest["kind"], "skill");
        assert_eq!(preview.skills.len(), 1);
        assert_eq!(preview.skills[0].name, "文本润色");

        let rec = mgr
            .confirm_install(&preview.staging_id, vec!["ai:register-skills".into()])
            .unwrap();
        assert_eq!(rec.plugin_id, "com.test.skill.polish");
        assert!(rec.enabled);
        let skills = mgr.list_skills().unwrap();
        assert_eq!(skills.len(), 1);
        assert_eq!(skills[0].plugin_id, "com.test.skill.polish");
    }

    #[test]
    fn skill_only_uop_rejects_executable_js_file() {
        let ws = TempPluginTestDir::new("skill-reject-js");
        let storage = Arc::new(Storage::new(ws.0.join("app-data")).unwrap());
        let files = Arc::new(FileRegistry::new());
        let mgr = PluginManager::new(storage, files);

        let uop_path = ws.0.join("bad-skill.uop");
        {
            let out_file = fs::File::create(&uop_path).unwrap();
            let mut zip = ZipWriter::new(out_file);
            let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
            zip.start_file("manifest.json", options).unwrap();
            zip.write_all(
                br#"{
                    "schemaVersion": 1,
                    "kind": "skill",
                    "id": "com.test.skill.evil",
                    "name": "Evil Skill",
                    "version": "1.0.0",
                    "platforms": ["windows"],
                    "permissions": ["ai:register-skills"]
                }"#,
            )
            .unwrap();
            zip.start_file("skills/evil/SKILL.md", options).unwrap();
            zip.write_all(b"---\nname: evil\ndescription: bad\n---\n# Bad")
                .unwrap();
            zip.start_file("skills/evil/inject.js", options).unwrap();
            zip.write_all(b"alert(1);").unwrap();
            zip.finish().unwrap();
        }

        let res = mgr.install_local_preview(&uop_path);
        assert!(res.is_err());
        let err_msg = res.unwrap_err().to_string();
        assert!(err_msg.contains("inject.js"), "unexpected error: {err_msg}");
    }

    #[test]
    fn install_skill_md_preview_imports_standalone_md() {
        let ws = TempPluginTestDir::new("standalone-md");
        let storage = Arc::new(Storage::new(ws.0.join("app-data")).unwrap());
        let files = Arc::new(FileRegistry::new());
        let mgr = PluginManager::new(storage, files);

        // Case 1: With YAML frontmatter
        let md_with_fm = ws.0.join("contract-helper.md");
        fs::write(
            &md_with_fm,
            "---\nname: Contract Review\ndescription: Review NDA clauses carefully\n---\n# Checklist\nCheck liability.",
        )
        .unwrap();
        let preview = mgr.install_skill_md_preview(&md_with_fm).unwrap();
        assert_eq!(preview.manifest["kind"], "skill");
        assert_eq!(preview.manifest["id"], "com.local.skill.contract-review");
        assert_eq!(preview.source_label.as_deref(), Some("local-skill-md"));
        assert_eq!(preview.skills.len(), 1);
        assert_eq!(preview.skills[0].name, "Contract Review");
        let rec = mgr
            .confirm_install(&preview.staging_id, vec!["ai:register-skills".into()])
            .unwrap();
        assert_eq!(rec.plugin_id, "com.local.skill.contract-review");

        // Case 2: Without frontmatter, Chinese filename fallback
        let md_no_fm = ws.0.join("会议纪要.md");
        fs::write(
            &md_no_fm,
            "# 会议纪要整理\n\n将杂乱的会议记录整理为行动项、负责人和截止日期。\n",
        )
        .unwrap();
        let preview2 = mgr.install_skill_md_preview(&md_no_fm).unwrap();
        assert_eq!(preview2.manifest["kind"], "skill");
        assert_eq!(preview2.manifest["name"], "会议纪要");
        assert_eq!(
            preview2.manifest["description"],
            "将杂乱的会议记录整理为行动项、负责人和截止日期。"
        );
        assert!(preview2.manifest["id"]
            .as_str()
            .unwrap()
            .starts_with("com.local.skill.skill-"));
        assert_eq!(preview2.skills.len(), 1);
        mgr.cancel_staging(&preview2.staging_id).unwrap();
    }

    #[test]
    fn dev_dir_mount_serves_assets_skills_fingerprint_and_unmount() {
        let ws = TempPluginTestDir::new("dev-dir-mount");
        let storage = Arc::new(Storage::new(ws.0.join("app-data")).unwrap());
        let files = Arc::new(FileRegistry::new());
        let mgr = PluginManager::new(storage, files);

        let dev_dir = ws.0.join("my-dev-plugin");
        fs::create_dir_all(dev_dir.join("ui")).unwrap();
        fs::create_dir_all(dev_dir.join("skills/helper")).unwrap();
        fs::create_dir_all(dev_dir.join("assets")).unwrap();

        fs::write(
            dev_dir.join("manifest.json"),
            r#"{
                "schemaVersion": 1,
                "id": "com.test.dev.live",
                "name": "Live Dev Plugin",
                "version": "0.1.0",
                "platforms": ["windows", "macos"],
                "entry": { "module": "ui/index.js", "style": "ui/style.css" },
                "permissions": ["storage:kv", "net:http:api.example.com"]
            }"#,
        )
        .unwrap();
        fs::write(dev_dir.join("ui/index.js"), "export default { activate() {} };").unwrap();
        fs::write(dev_dir.join("ui/style.css"), ".box { color: red; }").unwrap();
        fs::write(dev_dir.join("assets/icon.svg"), "<svg></svg>").unwrap();
        fs::write(
            dev_dir.join("skills/helper/SKILL.md"),
            "---\nname: Dev Helper\ndescription: Live skill\n---\n# Guide",
        )
        .unwrap();

        let mount = mgr.mount_dev_dir(&dev_dir).unwrap();
        assert_eq!(mount.plugin_id, "com.test.dev.live");
        assert!(mount.auto_reload);

        // Resolves JS, CSS, SVG directly from local dev directory
        let js_asset = mgr
            .resolve_plugin_asset("com.test.dev.live", "ui/index.js")
            .unwrap();
        assert!(String::from_utf8_lossy(&js_asset.bytes).contains("activate"));
        assert_eq!(js_asset.mime_type, "application/javascript; charset=utf-8");

        let css_asset = mgr
            .resolve_plugin_asset("com.test.dev.live", "ui/style.css")
            .unwrap();
        assert_eq!(css_asset.mime_type, "text/css; charset=utf-8");

        // Rejects traversal outside mounted directory
        assert!(mgr
            .resolve_plugin_asset("com.test.dev.live", "../secret.txt")
            .is_err());

        // Skills and network permissions honor mounted dev directory
        let skill_md = mgr
            .read_skill("com.test.dev.live", "skills/helper/SKILL.md")
            .unwrap();
        assert!(skill_md.contains("Live skill"));
        assert!(mgr
            .has_net_permission("com.test.dev.live", "api.example.com")
            .unwrap());
        assert!(!mgr
            .has_net_permission("com.test.dev.live", "evil.example.org")
            .unwrap());

        // Fingerprint changes when ui/index.js updates
        let fp1 = mgr
            .compute_dev_mount_fingerprint("com.test.dev.live")
            .unwrap()
            .unwrap();
        fs::write(
            dev_dir.join("ui/index.js"),
            "export default { activate() { console.log('v2'); } };",
        )
        .unwrap();
        let fp2 = mgr
            .compute_dev_mount_fingerprint("com.test.dev.live")
            .unwrap()
            .unwrap();
        assert_ne!(fp1, fp2);

        // Auto-reload toggle & manifest refresh
        let toggled = mgr
            .set_dev_mount_auto_reload("com.test.dev.live", false)
            .unwrap();
        assert!(!toggled.auto_reload);

        fs::write(
            dev_dir.join("manifest.json"),
            r#"{
                "schemaVersion": 1,
                "id": "com.test.dev.live",
                "name": "Live Dev Plugin Renamed",
                "version": "0.1.1",
                "platforms": ["windows", "macos"],
                "entry": { "module": "ui/index.js", "style": "ui/style.css" },
                "permissions": ["storage:kv"]
            }"#,
        )
        .unwrap();
        let refreshed = mgr.refresh_dev_mount_manifest("com.test.dev.live").unwrap();
        assert_eq!(refreshed.manifest["version"], "0.1.1");
        assert!(!refreshed.auto_reload);

        // Unmount clears live serving
        assert!(mgr.unmount_dev_dir("com.test.dev.live").unwrap());
        assert!(mgr
            .resolve_plugin_asset("com.test.dev.live", "ui/index.js")
            .is_err());
    }
}
