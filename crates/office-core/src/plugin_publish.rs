use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Cursor, Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use base64::Engine;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as JsonValue};
use sha2::{Digest, Sha256};
use tracing::warn;
use url::Url;
use uuid::Uuid;
use zip::write::SimpleFileOptions;
use zip::{CompressionMethod, ZipArchive, ZipWriter};

use crate::error::{AppError, AppResult};
use crate::llm_proxy::{build_http_client, send_with_direct_fallback};
use crate::plugin_mgr::{
    ensure_skill_frontmatter, is_executable_script_or_wasm, is_skill_markdown_path,
    parse_skill_frontmatter, slugify_skill_id, PluginManifest,
};
use crate::secret_vault::SecretVault;
use crate::storage::{validate_plugin_id, Storage};

pub const DEFAULT_UPSTREAM_REGISTRY_REPO: &str = "linyanyuan/universal-office-registry";
const DEFAULT_MARKETPLACE_GATEWAY_ORIGIN: &str = "https://market.universaloffice.cc";
const MAX_SUBMISSION_STATUS_BATCH: usize = 25;
const MAX_PUBLISH_UOP_BYTES: usize = 15 * 1024 * 1024;
const MAX_ICON_BYTES: usize = 512 * 1024;
const MAX_SKILL_MD_BYTES: usize = 512 * 1024;
const KEYRING_SERVICE: &str = "com.uoffice.desktop";
const KEYRING_GITHUB_ACCOUNT: &str = "marketplace:publish_github_token";
const VAULT_GITHUB_KEY: &str = "marketplace:publish_github_token";
const KEYRING_ADMIN_TOKEN_ACCOUNT: &str = "marketplace:admin_token";
const VAULT_ADMIN_TOKEN_KEY: &str = "marketplace:admin_token";
const KEYRING_MANAGE_TOKEN_PREFIX: &str = "marketplace:manage_token:";
const HOST_PLUGIN_ID: &str = "com.uoffice.host";
const MANAGED_PLUGINS_KV_KEY: &str = "marketplace.managed_plugins.v1";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishPreflightCheck {
    pub id: String,
    pub label: String,
    pub status: String, // "pass" | "warn" | "fail"
    pub detail: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreparedPublishPackage {
    pub staging_id: String,
    pub source_kind: String, // "dir" | "uop" | "skill-draft"
    pub source_path: String,
    pub file_name: String,
    pub kind: String, // "plugin" | "skill"
    pub manifest: JsonValue,
    pub plugin_id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub category: String,
    pub min_host_version: String,
    pub platforms: Vec<String>,
    pub permissions: Vec<String>,
    pub has_ai_tools: bool,
    pub has_ai_skills: bool,
    pub author_name: String,
    pub author_url: Option<String>,
    pub icon: String,
    pub icon_asset_rel_path: Option<String>,
    pub icon_data_url: Option<String>,
    pub size_bytes: u64,
    pub sha256: String,
    pub checks: Vec<PublishPreflightCheck>,
    pub ready: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishMetadataInput {
    pub staging_id: String,
    pub name: String,
    #[serde(default)]
    pub name_en: Option<String>,
    pub tagline: String,
    pub description: String,
    pub category: String,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub changelog: String,
    pub author_name: String,
    #[serde(default)]
    pub author_url: Option<String>,
    #[serde(default)]
    pub author_github: Option<String>,
    #[serde(default)]
    pub repo_url: Option<String>,
    #[serde(default)]
    pub issues_url: Option<String>,
    #[serde(default)]
    pub license: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PublishSubmitResult {
    pub channel: String, // "gateway" | "github"
    pub submission_id: String,
    pub pr_url: Option<String>,
    pub branch_name: Option<String>,
    pub plugin_id: String,
    pub version: String,
    pub sha256: String,
    pub message: String,
    #[serde(default)]
    pub manage_token_saved: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SkillDraftInput {
    pub id: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub category: String,
    #[serde(default)]
    pub author_name: Option<String>,
    pub skill_name: String,
    pub skill_description: String,
    pub skill_markdown: String,
    #[serde(default)]
    pub icon: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemeDraftAsset {
    pub path: String,
    pub content_base64: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ThemeDraftInput {
    pub id: String,
    pub name: String,
    #[serde(default)]
    pub name_en: Option<String>,
    pub version: String,
    pub description: String,
    pub category: String,
    #[serde(default)]
    pub author_name: Option<String>,
    #[serde(default)]
    pub light_palette_json: Option<String>,
    #[serde(default)]
    pub dark_palette_json: Option<String>,
    #[serde(default)]
    pub preview_swatches: Vec<String>,
    #[serde(default)]
    pub icon_svg: Option<String>,
    #[serde(default)]
    pub assets: Vec<ThemeDraftAsset>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ManagedPublishedPlugin {
    pub plugin_id: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
    pub published_at: i64,
    #[serde(default)]
    pub gateway_url: Option<String>,
    #[serde(default)]
    pub channel: Option<String>,
    #[serde(default)]
    pub pr_url: Option<String>,
    pub has_manage_token: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UnpublishResult {
    pub ok: bool,
    pub plugin_id: String,
    pub status: String,
    #[serde(default)]
    pub pr_url: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct SubmissionStatusItem {
    pub plugin_id: String,
    pub status: String,
    #[serde(default)]
    pub pr_number: Option<u64>,
    #[serde(default)]
    pub pr_url: Option<String>,
    #[serde(default)]
    pub feedback: Option<String>,
    #[serde(default)]
    pub health_status: Option<String>,
    #[serde(default)]
    pub updated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct WithdrawSubmissionResult {
    pub ok: bool,
    pub plugin_id: String,
    pub status: String,
    #[serde(default)]
    pub released_id: bool,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
struct StoredAdminToken {
    origin: String,
    token: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AdminTokenStatus {
    pub configured: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AdminQueueItem {
    pub plugin_id: String,
    #[serde(default)]
    pub name: Option<String>,
    #[serde(default)]
    pub version: Option<String>,
    #[serde(default)]
    pub kind: Option<String>,
    #[serde(default)]
    pub author: Option<String>,
    pub status: String,
    #[serde(default)]
    pub pr_number: Option<u64>,
    #[serde(default)]
    pub pr_url: Option<String>,
    #[serde(default)]
    pub feedback: Option<String>,
    #[serde(default)]
    pub updated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct AdminModerationQueue {
    #[serde(default)]
    pub pending: Vec<AdminQueueItem>,
    #[serde(default)]
    pub yanked: Vec<AdminQueueItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AdminModerateResult {
    pub ok: bool,
    pub plugin_id: String,
    pub action: String,
    pub status: String,
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ManagedPluginRecord {
    plugin_id: String,
    #[serde(default)]
    name: Option<String>,
    #[serde(default)]
    version: Option<String>,
    #[serde(default)]
    kind: Option<String>,
    published_at: i64,
    #[serde(default)]
    gateway_url: Option<String>,
    #[serde(default)]
    channel: Option<String>,
    #[serde(default)]
    pr_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GithubTokenStatus {
    pub has_token: bool,
    pub login: Option<String>,
    pub avatar_url: Option<String>,
}

#[derive(Debug, Clone)]
struct StagedPublishEntry {
    uop_path: PathBuf,
    file_name: String,
    kind: String, // "plugin" | "skill" | "theme"
    plugin_id: String,
    version: String,
    sha256: String,
    size_bytes: u64,
    min_host_version: String,
    platforms: Vec<String>,
    permissions: Vec<String>,
    has_ai_tools: bool,
    has_ai_skills: bool,
    icon: String,
    icon_bytes: Option<Vec<u8>>,
    icon_ext: Option<String>,
    preview_swatches: Vec<String>,
}

#[derive(Debug)]
pub struct PluginPublisher {
    storage: Arc<Storage>,
    secret_vault: Arc<SecretVault>,
    use_os_keyring: bool,
    staged: Mutex<HashMap<String, StagedPublishEntry>>,
}

impl PluginPublisher {
    pub fn new(
        storage: Arc<Storage>,
        secret_vault: Arc<SecretVault>,
        use_os_keyring: bool,
    ) -> Self {
        Self {
            storage,
            secret_vault,
            use_os_keyring,
            staged: Mutex::new(HashMap::new()),
        }
    }

    pub fn prepare_package(
        &self,
        source_path: &Path,
        is_dir: bool,
    ) -> AppResult<PreparedPublishPackage> {
        let staging_dir = self.storage.app_data_dir().join("staging").join("publish");
        fs::create_dir_all(&staging_dir)?;

        let (uop_path, source_kind) = if is_dir {
            if !source_path.is_dir() {
                return Err(AppError::NotFound(format!(
                    "未找到插件目录: {}",
                    source_path.display()
                )));
            }
            let packed = self.pack_plugin_directory(source_path, &staging_dir)?;
            (packed, "dir".to_string())
        } else {
            if !source_path.is_file() {
                return Err(AppError::NotFound(format!(
                    "未找到 .uop 安装包: {}",
                    source_path.display()
                )));
            }
            let target = staging_dir.join(format!("pkg-{}.uop", Uuid::new_v4()));
            fs::copy(source_path, &target)?;
            (target, "uop".to_string())
        };

        let result = self.inspect_staged_uop(&uop_path, source_path, &source_kind);
        if result.is_err() {
            let _ = fs::remove_file(&uop_path);
        }
        result
    }

    pub fn prepare_skill_draft(&self, draft: &SkillDraftInput) -> AppResult<PreparedPublishPackage> {
        let plugin_id = draft.id.trim();
        validate_plugin_id(plugin_id)?;
        let name = draft.name.trim();
        if name.is_empty() {
            return Err(AppError::Validation("技能包名称不能为空".into()));
        }
        let version = draft.version.trim();
        if !is_valid_semver(version) {
            return Err(AppError::Validation(format!(
                "版本号 '{version}' 需符合语义化格式（如 1.0.0）"
            )));
        }
        if draft.skill_markdown.trim().is_empty() {
            return Err(AppError::Validation("SKILL.md 正文内容不能为空".into()));
        }
        if draft.skill_markdown.len() > MAX_SKILL_MD_BYTES {
            return Err(AppError::Validation("SKILL.md 正文超过 512 KB 上限".into()));
        }

        let description = if draft.description.trim().is_empty() {
            draft.skill_description.trim().to_string()
        } else {
            draft.description.trim().to_string()
        };
        let category = if draft.category.trim().is_empty() {
            "通用效率".to_string()
        } else {
            draft.category.trim().to_string()
        };
        let skill_name = if draft.skill_name.trim().is_empty() {
            name.to_string()
        } else {
            draft.skill_name.trim().to_string()
        };
        let skill_description = if draft.skill_description.trim().is_empty() {
            description.clone()
        } else {
            draft.skill_description.trim().to_string()
        };

        let slug = {
            let tail = plugin_id.rsplit('.').next().unwrap_or("");
            let from_tail = slugify_skill_id(tail);
            if !from_tail.is_empty() {
                from_tail
            } else {
                let from_name = slugify_skill_id(&skill_name);
                if !from_name.is_empty() {
                    from_name
                } else {
                    format!("skill-{}", &compute_sha256_hex(draft.skill_markdown.as_bytes())[..8])
                }
            }
        };
        let skill_rel_path = format!("skills/{slug}/SKILL.md");
        let skill_md_content =
            ensure_skill_frontmatter(&draft.skill_markdown, &skill_name, &skill_description);

        let raw_icon = draft
            .icon
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .unwrap_or("sparkles");
        let (manifest_icon, svg_bytes) = if raw_icon.len() >= 4 && raw_icon[..4].eq_ignore_ascii_case("<svg") {
            if raw_icon.len() > MAX_ICON_BYTES {
                return Err(AppError::Validation("自定义 SVG 图标超过 512 KB 上限".into()));
            }
            crate::plugin_mgr::validate_safe_svg(raw_icon)?;
            ("assets/icon.svg".to_string(), Some(raw_icon.as_bytes().to_vec()))
        } else {
            (raw_icon.to_string(), None)
        };

        let mut manifest_obj = serde_json::Map::new();
        manifest_obj.insert("schemaVersion".into(), json!(1));
        manifest_obj.insert("kind".into(), json!("skill"));
        manifest_obj.insert("id".into(), json!(plugin_id));
        manifest_obj.insert("name".into(), json!(name));
        manifest_obj.insert("version".into(), json!(version));
        manifest_obj.insert("minHostVersion".into(), json!("0.1.0"));
        manifest_obj.insert("description".into(), json!(description));
        manifest_obj.insert("icon".into(), json!(manifest_icon));
        manifest_obj.insert("category".into(), json!(category));
        if let Some(author) = draft
            .author_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            manifest_obj.insert("author".into(), json!({ "name": author }));
        }
        manifest_obj.insert("platforms".into(), json!(["windows", "macos", "android"]));
        manifest_obj.insert(
            "contributes".into(),
            json!({
                "skills": [
                    {
                        "id": slug,
                        "path": skill_rel_path,
                        "name": skill_name,
                        "description": skill_description,
                    }
                ]
            }),
        );
        manifest_obj.insert("permissions".into(), json!(["ai:register-skills"]));

        let manifest_bytes = serde_json::to_vec_pretty(&JsonValue::Object(manifest_obj))?;

        let staging_dir = self.storage.app_data_dir().join("staging").join("publish");
        fs::create_dir_all(&staging_dir)?;
        let uop_path = staging_dir.join(format!("skill-draft-{}.uop", Uuid::new_v4()));

        let write_res = (|| -> AppResult<()> {
            let out_file = fs::File::create(&uop_path)?;
            let mut zip = ZipWriter::new(out_file);
            let options = SimpleFileOptions::default()
                .compression_method(CompressionMethod::Deflated);
            zip.start_file("manifest.json", options)?;
            zip.write_all(&manifest_bytes)?;
            zip.start_file(&skill_rel_path, options)?;
            zip.write_all(skill_md_content.as_bytes())?;
            if let Some(ref icon_data) = svg_bytes {
                zip.start_file("assets/icon.svg", options)?;
                zip.write_all(icon_data)?;
            }
            zip.finish()?;
            Ok(())
        })();

        if let Err(err) = write_res {
            let _ = fs::remove_file(&uop_path);
            return Err(err);
        }

        let result = self.inspect_staged_uop(&uop_path, &uop_path, "skill-draft");
        if result.is_err() {
            let _ = fs::remove_file(&uop_path);
        }
        result
    }

    pub fn prepare_theme_draft(&self, draft: &ThemeDraftInput) -> AppResult<PreparedPublishPackage> {
        const MAX_THEME_PALETTE_BYTES: usize = 256 * 1024;
        let plugin_id = draft.id.trim();
        validate_plugin_id(plugin_id)?;

        let name = draft.name.trim();
        if name.is_empty() {
            return Err(AppError::Validation("主题名称不能为空".into()));
        }
        let version = draft.version.trim();
        if !is_valid_semver(version) {
            return Err(AppError::Validation(format!(
                "版本号 '{version}' 需符合语义化格式（如 1.0.0）"
            )));
        }
        let description = draft.description.trim();
        if description.is_empty() {
            return Err(AppError::Validation("主题简介不能为空".into()));
        }
        let category = if draft.category.trim().is_empty() {
            "极简中性".to_string()
        } else {
            draft.category.trim().to_string()
        };

        let light_raw = draft
            .light_palette_json
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let dark_raw = draft
            .dark_palette_json
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());

        if light_raw.is_none() && dark_raw.is_none() {
            return Err(AppError::Validation(
                "至少需要提供浅色（light）或深色（dark）色板之一".into(),
            ));
        }

        let mut referenced_artwork_paths: Vec<String> = Vec::new();
        let mut normalized_light: Option<Vec<u8>> = None;
        if let Some(raw) = light_raw {
            if raw.len() > MAX_THEME_PALETTE_BYTES {
                return Err(AppError::Validation("浅色色板 JSON 超过 256 KB 上限".into()));
            }
            let art_paths =
                crate::plugin_mgr::validate_theme_palette_json(raw, "light", "theme/light.json")?;
            referenced_artwork_paths.extend(art_paths);
            let parsed: JsonValue = serde_json::from_str(raw)?;
            let mut pretty = serde_json::to_vec_pretty(&parsed)?;
            pretty.push(b'\n');
            normalized_light = Some(pretty);
        }

        let mut normalized_dark: Option<Vec<u8>> = None;
        if let Some(raw) = dark_raw {
            if raw.len() > MAX_THEME_PALETTE_BYTES {
                return Err(AppError::Validation("深色色板 JSON 超过 256 KB 上限".into()));
            }
            let art_paths =
                crate::plugin_mgr::validate_theme_palette_json(raw, "dark", "theme/dark.json")?;
            referenced_artwork_paths.extend(art_paths);
            let parsed: JsonValue = serde_json::from_str(raw)?;
            let mut pretty = serde_json::to_vec_pretty(&parsed)?;
            pretty.push(b'\n');
            normalized_dark = Some(pretty);
        }

        let raw_svg = draft
            .icon_svg
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let (manifest_icon, svg_bytes) = if let Some(svg) = raw_svg {
            if svg.len() < 4 || !svg[..4].eq_ignore_ascii_case("<svg") {
                return Err(AppError::Validation("主题图标必须为合法的 <svg> 内容".into()));
            }
            if svg.len() > MAX_ICON_BYTES {
                return Err(AppError::Validation("自定义 SVG 图标超过 512 KB 上限".into()));
            }
            crate::plugin_mgr::validate_safe_svg(svg)?;
            ("assets/icon.svg".to_string(), Some(svg.as_bytes().to_vec()))
        } else {
            ("palette".to_string(), None)
        };

        const MAX_THEME_DRAFT_ASSETS_TOTAL_BYTES: usize = 12 * 1024 * 1024;
        let max_asset_bytes = crate::plugin_mgr::MAX_THEME_ASSET_BYTES;
        let max_b64_len = (max_asset_bytes / 3 + 2) * 4;
        let mut seen_asset_paths: HashSet<String> = HashSet::new();
        let mut decoded_assets: Vec<(String, Vec<u8>)> = Vec::new();
        let mut total_asset_bytes: usize = 0;

        for asset in &draft.assets {
            if !crate::plugin_mgr::is_safe_theme_asset_path(&asset.path) {
                return Err(AppError::Validation(format!(
                    "主题资源路径不安全或格式不受支持: '{}'",
                    asset.path
                )));
            }
            if !seen_asset_paths.insert(asset.path.clone()) {
                return Err(AppError::Validation(format!(
                    "主题资源路径重复: '{}'",
                    asset.path
                )));
            }
            if svg_bytes.is_some() && asset.path.eq_ignore_ascii_case("assets/icon.svg") {
                return Err(AppError::Validation(
                    "主题资源 'assets/icon.svg' 与自定义主题图标路径冲突".into(),
                ));
            }
            let cleaned_b64: String = asset
                .content_base64
                .chars()
                .filter(|c| !c.is_ascii_whitespace())
                .collect();
            if cleaned_b64.is_empty() {
                return Err(AppError::Validation(format!(
                    "主题资源 '{}' 内容不能为空",
                    asset.path
                )));
            }
            if cleaned_b64.len() > max_b64_len {
                return Err(AppError::Validation(format!(
                    "主题资源 '{}' 超出 {} MB 上限",
                    asset.path,
                    max_asset_bytes / (1024 * 1024)
                )));
            }
            let decoded = BASE64_STANDARD.decode(&cleaned_b64).map_err(|e| {
                AppError::Validation(format!(
                    "主题资源 '{}' Base64 解码失败: {e}",
                    asset.path
                ))
            })?;
            if decoded.is_empty() {
                return Err(AppError::Validation(format!(
                    "主题资源 '{}' 内容不能为空",
                    asset.path
                )));
            }
            if decoded.len() > max_asset_bytes {
                return Err(AppError::Validation(format!(
                    "主题资源 '{}' 超出 {} MB 上限",
                    asset.path,
                    max_asset_bytes / (1024 * 1024)
                )));
            }
            total_asset_bytes = total_asset_bytes.saturating_add(decoded.len());
            if total_asset_bytes > MAX_THEME_DRAFT_ASSETS_TOTAL_BYTES {
                return Err(AppError::Validation(format!(
                    "主题资源总大小超出 {} MB 上限",
                    MAX_THEME_DRAFT_ASSETS_TOTAL_BYTES / (1024 * 1024)
                )));
            }
            if asset.path.to_ascii_lowercase().ends_with(".svg") {
                let svg_text = std::str::from_utf8(&decoded).map_err(|_| {
                    AppError::Validation(format!(
                        "主题 SVG 资源 '{}' 不是有效的 UTF-8 文本",
                        asset.path
                    ))
                })?;
                crate::plugin_mgr::validate_safe_svg(svg_text)?;
            }
            decoded_assets.push((asset.path.clone(), decoded));
        }

        for req_path in &referenced_artwork_paths {
            let exists_in_assets = seen_asset_paths.contains(req_path);
            let exists_as_icon = svg_bytes.is_some() && req_path == "assets/icon.svg";
            if !exists_in_assets && !exists_as_icon {
                return Err(AppError::Validation(format!(
                    "主题色板 artwork 引用的资源文件 '{req_path}' 未在 assets 中提供"
                )));
            }
        }

        let theme_id = {
            let tail = plugin_id.rsplit('.').next().unwrap_or("");
            let from_tail = slugify_skill_id(tail);
            if !from_tail.is_empty() {
                from_tail
            } else {
                "custom-theme".to_string()
            }
        };

        let mut modes_obj = serde_json::Map::new();
        if normalized_light.is_some() {
            modes_obj.insert("light".into(), json!("theme/light.json"));
        }
        if normalized_dark.is_some() {
            modes_obj.insert("dark".into(), json!("theme/dark.json"));
        }

        let mut theme_entry = serde_json::Map::new();
        theme_entry.insert("id".into(), json!(theme_id));
        theme_entry.insert("label".into(), json!(name));
        if let Some(label_en) = draft
            .name_en
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            theme_entry.insert("labelEn".into(), json!(label_en));
        }
        theme_entry.insert("modes".into(), JsonValue::Object(modes_obj));
        let cleaned_swatches: Vec<String> = draft
            .preview_swatches
            .iter()
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty())
            .collect();
        if !cleaned_swatches.is_empty() {
            theme_entry.insert("previewSwatches".into(), json!(cleaned_swatches));
        }
        let theme_entry_val = JsonValue::Object(theme_entry);
        crate::plugin_mgr::validate_theme_entry_swatches(&theme_entry_val)?;

        let mut manifest_obj = serde_json::Map::new();
        manifest_obj.insert("schemaVersion".into(), json!(1));
        manifest_obj.insert("kind".into(), json!("theme"));
        manifest_obj.insert("id".into(), json!(plugin_id));
        manifest_obj.insert("name".into(), json!(name));
        manifest_obj.insert("version".into(), json!(version));
        manifest_obj.insert("minHostVersion".into(), json!("0.2.22"));
        manifest_obj.insert("description".into(), json!(description));
        manifest_obj.insert("icon".into(), json!(manifest_icon));
        manifest_obj.insert("category".into(), json!(category));
        if let Some(author) = draft
            .author_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            manifest_obj.insert("author".into(), json!({ "name": author }));
        }
        manifest_obj.insert("platforms".into(), json!(["windows", "macos", "android"]));
        manifest_obj.insert(
            "contributes".into(),
            json!({
                "themes": [theme_entry_val]
            }),
        );
        manifest_obj.insert("permissions".into(), json!([]));

        let mut manifest_bytes = serde_json::to_vec_pretty(&JsonValue::Object(manifest_obj))?;
        manifest_bytes.push(b'\n');

        let staging_dir = self.storage.app_data_dir().join("staging").join("publish");
        fs::create_dir_all(&staging_dir)?;
        let uop_path = staging_dir.join(format!("theme-draft-{}.uop", Uuid::new_v4()));

        let write_res = (|| -> AppResult<()> {
            let out_file = fs::File::create(&uop_path)?;
            let mut zip = ZipWriter::new(out_file);
            let options = SimpleFileOptions::default()
                .compression_method(CompressionMethod::Deflated);
            zip.start_file("manifest.json", options)?;
            zip.write_all(&manifest_bytes)?;
            if let Some(ref light_bytes) = normalized_light {
                zip.start_file("theme/light.json", options)?;
                zip.write_all(light_bytes)?;
            }
            if let Some(ref dark_bytes) = normalized_dark {
                zip.start_file("theme/dark.json", options)?;
                zip.write_all(dark_bytes)?;
            }
            if let Some(ref icon_data) = svg_bytes {
                zip.start_file("assets/icon.svg", options)?;
                zip.write_all(icon_data)?;
            }
            for (asset_path, asset_bytes) in &decoded_assets {
                zip.start_file(asset_path, options)?;
                zip.write_all(asset_bytes)?;
            }
            zip.finish()?;
            Ok(())
        })();

        if let Err(err) = write_res {
            let _ = fs::remove_file(&uop_path);
            return Err(err);
        }

        let result = self.inspect_staged_uop(&uop_path, &uop_path, "theme-draft");
        if result.is_err() {
            let _ = fs::remove_file(&uop_path);
        }
        result
    }

    pub fn export_staged_uop(&self, staging_id: &str, dest_path: &Path) -> AppResult<String> {
        let entry = self.get_staged_entry(staging_id)?;
        if let Some(parent) = dest_path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::copy(&entry.uop_path, dest_path)?;
        Ok(dest_path.to_string_lossy().into_owned())
    }

    pub fn staged_file_name(&self, staging_id: &str) -> AppResult<String> {
        let entry = self.get_staged_entry(staging_id)?;
        Ok(entry.file_name)
    }

    pub async fn github_token_status(&self, verify: bool) -> AppResult<GithubTokenStatus> {
        let Some(token) = self.read_github_token()? else {
            return Ok(GithubTokenStatus {
                has_token: false,
                login: None,
                avatar_url: None,
            });
        };

        if !verify {
            return Ok(GithubTokenStatus {
                has_token: true,
                login: None,
                avatar_url: None,
            });
        }

        let (login, avatar_url) = fetch_github_user(&token).await?;
        Ok(GithubTokenStatus {
            has_token: true,
            login: Some(login),
            avatar_url,
        })
    }

    pub async fn set_github_token(&self, raw_token: &str) -> AppResult<GithubTokenStatus> {
        let trimmed = raw_token.trim();
        if trimmed.is_empty() {
            self.delete_github_token()?;
            return Ok(GithubTokenStatus {
                has_token: false,
                login: None,
                avatar_url: None,
            });
        }

        // Verify token validity before saving to OS keyring
        let (login, avatar_url) = fetch_github_user(trimmed).await?;
        self.write_github_token(trimmed)?;
        Ok(GithubTokenStatus {
            has_token: true,
            login: Some(login),
            avatar_url,
        })
    }

    pub async fn publish_via_gateway(
        &self,
        gateway_url: &str,
        meta: &PublishMetadataInput,
    ) -> AppResult<PublishSubmitResult> {
        let trimmed = gateway_url.trim();
        if trimmed.is_empty() {
            return Err(AppError::Validation(
                "尚未配置官方投稿网关地址，请填写自定义域名网关 URL 或改用「GitHub 账号直连提 PR」通道".into(),
            ));
        }

        let parsed = validate_gateway_url(trimmed)?;

        let entry = self.get_staged_entry(&meta.staging_id)?;
        let uop_bytes = fs::read(&entry.uop_path)?;
        if uop_bytes.len() > MAX_PUBLISH_UOP_BYTES {
            return Err(AppError::Validation(format!(
                "插件包体积超过 {} MB 上限",
                MAX_PUBLISH_UOP_BYTES / (1024 * 1024)
            )));
        }

        let registry_entry = build_registry_entry_json(&entry, meta, None, None);
        let mut payload = json!({
            "schemaVersion": 1,
            "pluginId": entry.plugin_id,
            "version": entry.version,
            "uopFileName": entry.file_name,
            "sha256": entry.sha256,
            "sizeBytes": entry.size_bytes,
            "uopBase64": BASE64_STANDARD.encode(&uop_bytes),
            "iconExt": entry.icon_ext,
            "iconBase64": entry.icon_bytes.as_ref().map(|b| BASE64_STANDARD.encode(b)),
            "metadata": registry_entry,
        });
        if let Some(existing_token) = self.read_secret(&manage_token_key(&entry.plugin_id))? {
            payload["manageToken"] = JsonValue::String(existing_token);
        }

        let resp = send_with_direct_fallback(Some(90), |c| {
            c.post(parsed.clone())
                .header("Accept", "application/json")
                .json(&payload)
        })
        .await
        .map_err(|e| {
            AppError::Network(format!(
                "连接投稿网关失败（请检查网络或确认网关域名已绑定部署）: {e}"
            ))
        })?;

        let status = resp.status();
        let body_text = resp
            .text()
            .await
            .unwrap_or_else(|_| String::new());

        let parsed_body: JsonValue = serde_json::from_str(&body_text).unwrap_or(JsonValue::Null);
        if !status.is_success() || parsed_body.get("ok").and_then(|v| v.as_bool()) == Some(false) {
            let reason = extract_gateway_error(&parsed_body, &body_text, status);
            return Err(AppError::Network(format!("投稿网关拒绝请求：{reason}")));
        }

        let mut manage_token_saved = false;
        if let Some(new_token) = parsed_body
            .get("manageToken")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            match self.write_secret(&manage_token_key(&entry.plugin_id), new_token) {
                Ok(()) => manage_token_saved = true,
                Err(err) => warn!(%err, plugin_id = %entry.plugin_id, "Failed saving manageToken"),
            }
        }

        let pr_url = parsed_body
            .get("prUrl")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());

        if let Err(err) = self.upsert_managed_plugin_record(ManagedPluginRecord {
            plugin_id: entry.plugin_id.clone(),
            name: Some(meta.name.trim().to_string()),
            version: Some(entry.version.clone()),
            kind: Some(entry.kind.clone()),
            published_at: Utc::now().timestamp_millis(),
            gateway_url: Some(trimmed.to_string()),
            channel: Some("gateway".into()),
            pr_url: pr_url.clone(),
        }) {
            warn!(%err, plugin_id = %entry.plugin_id, "Failed updating managed plugins KV");
        }

        let submission_id = parsed_body
            .get("submissionId")
            .or_else(|| parsed_body.get("prNumber"))
            .and_then(|v| {
                v.as_str()
                    .map(|s| s.to_string())
                    .or_else(|| v.as_i64().map(|n| format!("#{n}")))
            })
            .unwrap_or_else(|| format!("sub-{}", &entry.sha256[..8]));

        let branch_name = parsed_body
            .get("branchName")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
        let message = parsed_body
            .get("message")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
            .unwrap_or_else(|| "已成功通过官方免登录通道提交审核".into());

        Ok(PublishSubmitResult {
            channel: "gateway".into(),
            submission_id,
            pr_url,
            branch_name,
            plugin_id: entry.plugin_id,
            version: entry.version,
            sha256: entry.sha256,
            message,
            manage_token_saved,
        })
    }

    pub fn list_managed_plugins(&self) -> AppResult<Vec<ManagedPublishedPlugin>> {
        let mut records = self.read_managed_plugin_records()?;
        records.sort_by(|a, b| b.published_at.cmp(&a.published_at));
        Ok(records
            .into_iter()
            .map(|rec| {
                let has_manage_token = self
                    .read_secret(&manage_token_key(&rec.plugin_id))
                    .ok()
                    .flatten()
                    .is_some();
                ManagedPublishedPlugin {
                    plugin_id: rec.plugin_id,
                    name: rec.name,
                    version: rec.version,
                    kind: rec.kind,
                    published_at: rec.published_at,
                    gateway_url: rec.gateway_url,
                    channel: rec.channel,
                    pr_url: rec.pr_url,
                    has_manage_token,
                }
            })
            .collect())
    }

    pub async fn unpublish_via_gateway(
        &self,
        gateway_url: &str,
        plugin_id: &str,
        reason: &str,
    ) -> AppResult<UnpublishResult> {
        let clean_id = plugin_id.trim();
        validate_plugin_id(clean_id)?;
        let endpoint = derive_gateway_endpoint(gateway_url, "/v1/unpublish")?;
        let token = self
            .read_secret(&manage_token_key(clean_id))?
            .ok_or_else(|| {
                AppError::Auth(format!(
                    "未找到插件 '{clean_id}' 的管理密钥，无法通过网关发起下架"
                ))
            })?;

        let payload = json!({
            "pluginId": clean_id,
            "manageToken": token,
            "reason": reason.trim(),
        });
        let resp = send_with_direct_fallback(Some(30), |c| {
            c.post(endpoint.clone())
                .header("Accept", "application/json")
                .json(&payload)
        })
        .await
        .map_err(|e| AppError::Network(format!("请求下架接口失败: {e}")))?;

        let status = resp.status();
        let body_text = resp.text().await.unwrap_or_default();
        let parsed_body: JsonValue = serde_json::from_str(&body_text).unwrap_or(JsonValue::Null);
        if !status.is_success() || parsed_body.get("ok").and_then(|v| v.as_bool()) == Some(false) {
            let err_reason = extract_gateway_error(&parsed_body, &body_text, status);
            return Err(AppError::Network(format!("下架请求被拒绝：{err_reason}")));
        }

        let resp_status = parsed_body
            .get("status")
            .and_then(|v| v.as_str())
            .unwrap_or("submitted")
            .to_string();
        let pr_url = parsed_body
            .get("prUrl")
            .and_then(|v| v.as_str())
            .map(ToString::to_string);
        let message = parsed_body
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("已提交下架申请")
            .to_string();

        Ok(UnpublishResult {
            ok: true,
            plugin_id: clean_id.to_string(),
            status: resp_status,
            pr_url,
            message,
        })
    }

    pub async fn fetch_submission_statuses(
        &self,
        gateway_url: &str,
    ) -> AppResult<Vec<SubmissionStatusItem>> {
        let managed = self.list_managed_plugins()?;
        if managed.is_empty() {
            return Ok(Vec::new());
        }

        let target_origin = normalize_gateway_origin(gateway_url)?;
        let mut items = Vec::new();
        for plugin in managed {
            if !managed_record_matches_origin(plugin.gateway_url.as_deref(), &target_origin) {
                continue;
            }
            if let Some(token) = self.read_secret(&manage_token_key(&plugin.plugin_id))? {
                items.push(json!({
                    "pluginId": plugin.plugin_id,
                    "manageToken": token,
                }));
            }
        }
        if items.is_empty() {
            return Ok(Vec::new());
        }

        let endpoint = derive_gateway_endpoint(gateway_url, "/v1/submissions/status")?;
        let mut all_statuses = Vec::new();
        for chunk in items.chunks(MAX_SUBMISSION_STATUS_BATCH) {
            let payload = json!({ "items": chunk });
            let resp = send_with_direct_fallback(Some(25), |c| {
                c.post(endpoint.clone())
                    .header("Accept", "application/json")
                    .json(&payload)
            })
            .await
            .map_err(|e| AppError::Network(format!("查询投稿状态失败: {e}")))?;

            let status = resp.status();
            let body_text = resp.text().await.unwrap_or_default();
            let parsed_body: JsonValue = serde_json::from_str(&body_text).unwrap_or(JsonValue::Null);
            if !status.is_success() || parsed_body.get("ok").and_then(|v| v.as_bool()) == Some(false)
            {
                let reason = extract_gateway_error(&parsed_body, &body_text, status);
                return Err(AppError::Network(format!("查询投稿状态被拒绝：{reason}")));
            }

            let statuses_val = parsed_body
                .get("statuses")
                .cloned()
                .unwrap_or_else(|| json!([]));
            let mut batch_statuses: Vec<SubmissionStatusItem> =
                serde_json::from_value(statuses_val)
                    .map_err(|e| AppError::Network(format!("解析投稿状态响应失败: {e}")))?;
            all_statuses.append(&mut batch_statuses);
        }
        Ok(all_statuses)
    }

    pub async fn withdraw_submission(
        &self,
        gateway_url: &str,
        plugin_id: &str,
    ) -> AppResult<WithdrawSubmissionResult> {
        let clean_id = plugin_id.trim();
        validate_plugin_id(clean_id)?;
        let endpoint = derive_gateway_endpoint(gateway_url, "/v1/submissions/withdraw")?;
        let token = self
            .read_secret(&manage_token_key(clean_id))?
            .ok_or_else(|| {
                AppError::Auth(format!(
                    "未找到插件 '{clean_id}' 的管理密钥，无法撤回投稿"
                ))
            })?;

        let payload = json!({
            "pluginId": clean_id,
            "manageToken": token,
        });
        let resp = send_with_direct_fallback(Some(30), |c| {
            c.post(endpoint.clone())
                .header("Accept", "application/json")
                .json(&payload)
        })
        .await
        .map_err(|e| AppError::Network(format!("请求撤回投稿接口失败: {e}")))?;

        let status = resp.status();
        let body_text = resp.text().await.unwrap_or_default();
        let parsed_body: JsonValue = serde_json::from_str(&body_text).unwrap_or(JsonValue::Null);
        if !status.is_success() || parsed_body.get("ok").and_then(|v| v.as_bool()) == Some(false) {
            let reason = extract_gateway_error(&parsed_body, &body_text, status);
            if status.as_u16() == 401 || status.as_u16() == 403 {
                return Err(AppError::Auth(format!("撤回投稿鉴权失败：{reason}")));
            }
            return Err(AppError::Network(format!("撤回投稿被拒绝：{reason}")));
        }

        let resp_status = parsed_body
            .get("status")
            .and_then(|v| v.as_str())
            .unwrap_or("withdrawn")
            .to_string();
        let released_id = parsed_body
            .get("releasedId")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let message = parsed_body
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("已撤回该插件投稿")
            .to_string();

        if released_id {
            if let Err(err) = self.delete_secret(&manage_token_key(clean_id)) {
                warn!(%err, plugin_id = %clean_id, "Failed deleting invalidated manageToken after withdraw");
            }
            if let Err(err) = self.remove_managed_plugin_record(clean_id) {
                warn!(%err, plugin_id = %clean_id, "Failed removing managed plugin record after withdraw");
            }
        }

        Ok(WithdrawSubmissionResult {
            ok: true,
            plugin_id: clean_id.to_string(),
            status: resp_status,
            released_id,
            message,
        })
    }

    pub fn admin_status(&self) -> AppResult<AdminTokenStatus> {
        let configured = self.read_admin_token()?.is_some();
        Ok(AdminTokenStatus { configured })
    }

    pub async fn admin_set_token(
        &self,
        gateway_url: &str,
        token: &str,
    ) -> AppResult<AdminTokenStatus> {
        let trimmed = token.trim();
        if trimmed.is_empty() {
            return Err(AppError::Validation("管理员密钥不能为空".into()));
        }

        let endpoint = derive_gateway_endpoint(gateway_url, "/v1/admin/verify")?;
        let origin = normalize_gateway_origin(gateway_url)?;
        let resp = send_with_direct_fallback(Some(20), |c| {
            c.post(endpoint.clone())
                .header("Accept", "application/json")
                .header("Authorization", format!("Bearer {trimmed}"))
                .json(&json!({}))
        })
        .await
        .map_err(|e| AppError::Network(format!("验证管理员密钥失败: {e}")))?;

        let status = resp.status();
        let body_text = resp.text().await.unwrap_or_default();
        let parsed_body: JsonValue = serde_json::from_str(&body_text).unwrap_or(JsonValue::Null);
        if !status.is_success() || parsed_body.get("ok").and_then(|v| v.as_bool()) == Some(false) {
            let reason = extract_gateway_error(&parsed_body, &body_text, status);
            if status.as_u16() == 401 || status.as_u16() == 403 {
                return Err(AppError::Auth(format!(
                    "管理员密钥无效或无权限：{reason}"
                )));
            }
            return Err(AppError::Network(format!("管理员密钥校验失败：{reason}")));
        }

        self.write_admin_token(&origin, trimmed)?;
        Ok(AdminTokenStatus { configured: true })
    }

    pub fn admin_clear_token(&self) -> AppResult<AdminTokenStatus> {
        self.delete_admin_token()?;
        Ok(AdminTokenStatus { configured: false })
    }

    pub async fn admin_list_queue(
        &self,
        gateway_url: &str,
    ) -> AppResult<AdminModerationQueue> {
        let endpoint = derive_gateway_endpoint(gateway_url, "/v1/admin/queue")?;
        let token = self.read_admin_token_for_origin(gateway_url)?;
        let resp = send_with_direct_fallback(Some(25), |c| {
            c.get(endpoint.clone())
                .header("Accept", "application/json")
                .header("Authorization", format!("Bearer {token}"))
        })
        .await
        .map_err(|e| AppError::Network(format!("拉取审核队列失败: {e}")))?;

        let status = resp.status();
        let body_text = resp.text().await.unwrap_or_default();
        let parsed_body: JsonValue = serde_json::from_str(&body_text).unwrap_or(JsonValue::Null);
        if !status.is_success() || parsed_body.get("ok").and_then(|v| v.as_bool()) == Some(false) {
            let reason = extract_gateway_error(&parsed_body, &body_text, status);
            if status.as_u16() == 401 || status.as_u16() == 403 {
                return Err(AppError::Auth(format!("管理员鉴权失败：{reason}")));
            }
            return Err(AppError::Network(format!("拉取审核队列失败：{reason}")));
        }

        serde_json::from_value(parsed_body)
            .map_err(|e| AppError::Network(format!("解析审核队列响应失败: {e}")))
    }

    pub async fn admin_moderate(
        &self,
        gateway_url: &str,
        plugin_id: &str,
        action: &str,
        reason: Option<&str>,
        pr_number: Option<u64>,
    ) -> AppResult<AdminModerateResult> {
        let clean_id = plugin_id.trim();
        validate_plugin_id(clean_id)?;
        let clean_action = action.trim();
        if !matches!(
            clean_action,
            "approve" | "request_changes" | "yank" | "restore" | "delete"
        ) {
            return Err(AppError::Validation(format!(
                "不支持的审核操作 '{clean_action}'"
            )));
        }

        let endpoint = derive_gateway_endpoint(gateway_url, "/v1/admin/moderate")?;
        let token = self.read_admin_token_for_origin(gateway_url)?;
        let payload = json!({
            "pluginId": clean_id,
            "action": clean_action,
            "reason": reason.map(str::trim).filter(|s| !s.is_empty()),
            "prNumber": pr_number,
        });
        let resp = send_with_direct_fallback(Some(30), |c| {
            c.post(endpoint.clone())
                .header("Accept", "application/json")
                .header("Authorization", format!("Bearer {token}"))
                .json(&payload)
        })
        .await
        .map_err(|e| AppError::Network(format!("执行审核操作失败: {e}")))?;

        let status = resp.status();
        let body_text = resp.text().await.unwrap_or_default();
        let parsed_body: JsonValue = serde_json::from_str(&body_text).unwrap_or(JsonValue::Null);
        if !status.is_success() || parsed_body.get("ok").and_then(|v| v.as_bool()) == Some(false) {
            let err_reason = extract_gateway_error(&parsed_body, &body_text, status);
            if status.as_u16() == 401 || status.as_u16() == 403 {
                return Err(AppError::Auth(format!("管理员鉴权失败：{err_reason}")));
            }
            return Err(AppError::Network(format!("审核操作被拒绝：{err_reason}")));
        }

        let resp_status = parsed_body
            .get("status")
            .and_then(|v| v.as_str())
            .unwrap_or(clean_action)
            .to_string();
        let message = parsed_body
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("审核操作已执行")
            .to_string();

        Ok(AdminModerateResult {
            ok: true,
            plugin_id: clean_id.to_string(),
            action: clean_action.to_string(),
            status: resp_status,
            message,
        })
    }

    pub async fn market_api_request(
        &self,
        gateway_base_url: &str,
        path: &str,
        method: &str,
        payload: Option<JsonValue>,
    ) -> AppResult<JsonValue> {
        let target = build_market_api_url(gateway_base_url, path)?;
        let method_upper = method.trim().to_ascii_uppercase();
        let req_method = match method_upper.as_str() {
            "GET" => reqwest::Method::GET,
            "POST" => reqwest::Method::POST,
            other => {
                return Err(AppError::Validation(format!(
                    "不支持的 HTTP 方法 '{other}'，仅允许 GET 或 POST"
                )));
            }
        };

        let body_payload = payload.unwrap_or_else(|| json!({}));
        let resp = send_with_direct_fallback(Some(20), |c| {
            let mut req = c
                .request(req_method.clone(), target.clone())
                .header("Accept", "application/json");
            if req_method == reqwest::Method::POST {
                req = req.json(&body_payload);
            }
            req
        })
        .await
        .map_err(|e| AppError::Network(format!("请求市场网关 API 失败: {e}")))?;
        let status = resp.status();
        let body_text = resp.text().await.unwrap_or_default();
        let parsed_body: JsonValue = if body_text.trim().is_empty() && status.is_success() {
            json!({ "ok": true })
        } else {
            serde_json::from_str(&body_text).unwrap_or(JsonValue::Null)
        };

        if !status.is_success() || parsed_body.get("ok").and_then(|v| v.as_bool()) == Some(false) {
            let reason = extract_gateway_error(&parsed_body, &body_text, status);
            return Err(AppError::Network(format!("市场网关返回错误：{reason}")));
        }

        Ok(parsed_body)
    }

    pub async fn publish_via_github(
        &self,
        meta: &PublishMetadataInput,
        target_repo: Option<&str>,
    ) -> AppResult<PublishSubmitResult> {
        let token = self.read_github_token()?.ok_or_else(|| {
            AppError::Auth("请先配置并验证 GitHub Token（支持一键保存至系统钥匙串）".into())
        })?;

        let entry = self.get_staged_entry(&meta.staging_id)?;
        let uop_bytes = fs::read(&entry.uop_path)?;
        if uop_bytes.len() > MAX_PUBLISH_UOP_BYTES {
            return Err(AppError::Validation(format!(
                "插件包体积超过 {} MB 上限",
                MAX_PUBLISH_UOP_BYTES / (1024 * 1024)
            )));
        }

        let upstream = target_repo
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .unwrap_or(DEFAULT_UPSTREAM_REGISTRY_REPO);
        let (upstream_owner, upstream_repo) = parse_github_repo(upstream)?;

        let client = build_http_client(Some(90), None)?;

        // 1. Identify authenticated GitHub user
        let (user_login, _) = fetch_github_user(&token).await?;

        // 2. Inspect upstream repository to find default branch
        let upstream_info = github_request_json(
            &client,
            reqwest::Method::GET,
            &format!("https://api.github.com/repos/{upstream_owner}/{upstream_repo}"),
            &token,
            None,
        )
        .await?;
        let default_branch = upstream_info
            .get("default_branch")
            .and_then(|v| v.as_str())
            .unwrap_or("main")
            .to_string();

        // 3. Determine working repo (direct if owner, else fork)
        let (work_owner, work_repo) = if user_login.eq_ignore_ascii_case(&upstream_owner) {
            (upstream_owner.clone(), upstream_repo.clone())
        } else {
            let fork_info = github_request_json(
                &client,
                reqwest::Method::POST,
                &format!("https://api.github.com/repos/{upstream_owner}/{upstream_repo}/forks"),
                &token,
                Some(json!({})),
            )
            .await?;
            let fork_owner = fork_info
                .get("owner")
                .and_then(|o| o.get("login"))
                .and_then(|v| v.as_str())
                .unwrap_or(&user_login)
                .to_string();
            let fork_name = fork_info
                .get("name")
                .and_then(|v| v.as_str())
                .unwrap_or(&upstream_repo)
                .to_string();

            // Wait briefly for newly created fork branch ref to materialize
            let mut ready = false;
            for _ in 0..8 {
                let ref_check = github_request_json(
                    &client,
                    reqwest::Method::GET,
                    &format!(
                        "https://api.github.com/repos/{fork_owner}/{fork_name}/git/ref/heads/{default_branch}"
                    ),
                    &token,
                    None,
                )
                .await;
                if ref_check.is_ok() {
                    ready = true;
                    break;
                }
                tokio::time::sleep(Duration::from_millis(1200)).await;
            }
            if !ready {
                return Err(AppError::Network(
                    "GitHub Fork 正在初始化中，请等待几秒后重试点击发布".into(),
                ));
            }

            // Best-effort sync fork with upstream default branch
            let _ = github_request_json(
                &client,
                reqwest::Method::POST,
                &format!("https://api.github.com/repos/{fork_owner}/{fork_name}/merge-upstream"),
                &token,
                Some(json!({ "branch": default_branch })),
            )
            .await;

            (fork_owner, fork_name)
        };

        // 4. Resolve base commit SHA and create unique submission branch
        let base_ref = github_request_json(
            &client,
            reqwest::Method::GET,
            &format!(
                "https://api.github.com/repos/{work_owner}/{work_repo}/git/ref/heads/{default_branch}"
            ),
            &token,
            None,
        )
        .await?;
        let base_sha = base_ref
            .get("object")
            .and_then(|o| o.get("sha"))
            .and_then(|v| v.as_str())
            .ok_or_else(|| AppError::Network("无法读取市场仓库主分支提交 SHA".into()))?
            .to_string();

        let short_id = &Uuid::new_v4().simple().to_string()[..6];
        let safe_ver = entry
            .version
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() || c == '.' || c == '-' { c } else { '-' })
            .collect::<String>();
        let branch_name = format!("submit/{}-{}-{}", entry.plugin_id, safe_ver, short_id);

        github_request_json(
            &client,
            reqwest::Method::POST,
            &format!("https://api.github.com/repos/{work_owner}/{work_repo}/git/refs"),
            &token,
            Some(json!({
                "ref": format!("refs/heads/{branch_name}"),
                "sha": base_sha,
            })),
        )
        .await?;

        // 5. Commit .uop binary into releases/<id>-<version>.uop
        let uop_repo_path = format!("releases/{}", entry.file_name);
        github_put_file(
            &client,
            &token,
            &work_owner,
            &work_repo,
            &branch_name,
            &uop_repo_path,
            &uop_bytes,
            &format!("chore(release): upload {}", entry.file_name),
        )
        .await?;

        let download_url = format!(
            "https://raw.githubusercontent.com/{upstream_owner}/{upstream_repo}/{default_branch}/{uop_repo_path}"
        );

        // 6. Commit optional custom icon into assets/<id>/icon.<ext>
        let mut icon_url_opt = None;
        if let (Some(icon_bytes), Some(icon_ext)) = (&entry.icon_bytes, &entry.icon_ext) {
            let icon_repo_path = format!("assets/{}/icon.{}", entry.plugin_id, icon_ext);
            github_put_file(
                &client,
                &token,
                &work_owner,
                &work_repo,
                &branch_name,
                &icon_repo_path,
                icon_bytes,
                &format!("chore(icon): upload icon for {}", entry.plugin_id),
            )
            .await?;
            icon_url_opt = Some(format!(
                "https://raw.githubusercontent.com/{upstream_owner}/{upstream_repo}/{default_branch}/{icon_repo_path}"
            ));
        }

        // 7. Commit compliant plugins/<plugin_id>.json
        let mut enriched_meta = meta.clone();
        if enriched_meta
            .author_github
            .as_deref()
            .map(|s| s.trim().is_empty())
            .unwrap_or(true)
        {
            enriched_meta.author_github = Some(user_login.clone());
        }
        let registry_entry = build_registry_entry_json(
            &entry,
            &enriched_meta,
            Some(download_url),
            icon_url_opt,
        );
        let entry_json_bytes = serde_json::to_vec_pretty(&registry_entry)?;
        let meta_repo_path = format!("plugins/{}.json", entry.plugin_id);
        github_put_file(
            &client,
            &token,
            &work_owner,
            &work_repo,
            &branch_name,
            &meta_repo_path,
            &entry_json_bytes,
            &format!(
                "feat(plugin): publish {} v{}",
                entry.plugin_id, entry.version
            ),
        )
        .await?;

        // 8. Open Pull Request against upstream registry repo
        let head_ref = if work_owner.eq_ignore_ascii_case(&upstream_owner) {
            branch_name.clone()
        } else {
            format!("{work_owner}:{branch_name}")
        };
        let pr_title = format!(
            "feat(plugin): {} ({} v{})",
            meta.name.trim(),
            entry.plugin_id,
            entry.version
        );
        let pr_body = build_pr_description(&entry, &enriched_meta);
        let pr_resp = github_request_json(
            &client,
            reqwest::Method::POST,
            &format!("https://api.github.com/repos/{upstream_owner}/{upstream_repo}/pulls"),
            &token,
            Some(json!({
                "title": pr_title,
                "head": head_ref,
                "base": default_branch,
                "body": pr_body,
            })),
        )
        .await?;

        let pr_number = pr_resp
            .get("number")
            .and_then(|v| v.as_i64())
            .map(|n| format!("#{n}"))
            .unwrap_or_else(|| "PR".into());
        let pr_url = pr_resp
            .get("html_url")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());

        if let Err(err) = self.upsert_managed_plugin_record(ManagedPluginRecord {
            plugin_id: entry.plugin_id.clone(),
            name: Some(meta.name.trim().to_string()),
            version: Some(entry.version.clone()),
            kind: Some(entry.kind.clone()),
            published_at: Utc::now().timestamp_millis(),
            gateway_url: None,
            channel: Some("github".into()),
            pr_url: pr_url.clone(),
        }) {
            warn!(%err, plugin_id = %entry.plugin_id, "Failed updating managed plugins KV after GitHub submit");
        }

        Ok(PublishSubmitResult {
            channel: "github".into(),
            submission_id: pr_number,
            pr_url,
            branch_name: Some(branch_name),
            plugin_id: entry.plugin_id,
            version: entry.version,
            sha256: entry.sha256,
            message: "已自动提交 Pull Request 到官方插件市场仓库，审核合并后即对全部用户生效".into(),
            manage_token_saved: false,
        })
    }

    fn get_staged_entry(&self, staging_id: &str) -> AppResult<StagedPublishEntry> {
        let guard = self
            .staged
            .lock()
            .map_err(|_| AppError::Internal("Publish staging lock poisoned".into()))?;
        guard.get(staging_id).cloned().ok_or_else(|| {
            AppError::NotFound("暂存的发布包已失效，请重新选择插件目录或 .uop 文件".into())
        })
    }

    fn pack_plugin_directory(&self, dir_path: &Path, staging_dir: &Path) -> AppResult<PathBuf> {
        let manifest_path = dir_path.join("manifest.json");
        if !manifest_path.is_file() {
            return Err(AppError::Plugin(
                "所选文件夹根目录缺少 manifest.json，请选择正确的插件项目目录".into(),
            ));
        }

        let manifest_raw = fs::read_to_string(&manifest_path)?;
        let manifest_value: JsonValue = serde_json::from_str(&manifest_raw).map_err(|e| {
            AppError::Plugin(format!("manifest.json 不是合法的 JSON 格式: {e}"))
        })?;
        let manifest: PluginManifest = serde_json::from_value(manifest_value).map_err(|e| {
            AppError::Plugin(format!("manifest.json 缺少必填字段或类型错误: {e}"))
        })?;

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
        } else if manifest.is_theme_only() {
            if dir_path.join("ui").exists() {
                return Err(AppError::Plugin(
                    "纯主题包 (kind: \"theme\") 不允许包含 ui/ 目录".into(),
                ));
            }
            for subdir in ["theme", "assets", "skills"] {
                let sub = dir_path.join(subdir);
                if sub.is_dir() {
                    collect_dir_files_safe(&canonical_dir, &sub, &mut files_to_pack)?;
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
            // Ensure entry.module exists and is packed
            let entry_rel = sanitize_relative_path(entry_module)?;
            let entry_abs = dir_path.join(&entry_rel);
            if !entry_abs.is_file() {
                return Err(AppError::Plugin(format!(
                    "未找到已构建的入口文件 '{}'，请先在插件目录运行 npm run build（或让 AI 构建产物）",
                    entry_module
                )));
            }
            let canonical_entry = fs::canonicalize(&entry_abs)?;
            if !canonical_entry.starts_with(&canonical_dir) {
                return Err(AppError::PathTraversal(
                    "entry.module 路径越界，禁止指向插件目录之外".into(),
                ));
            }
            files_to_pack.insert(path_to_slash(&entry_rel), canonical_entry);

            // Optional entry.style
            if let Some(style) = manifest.entry.as_ref().and_then(|e| e.style.as_deref()) {
                if !style.trim().is_empty() {
                    let style_rel = sanitize_relative_path(style)?;
                    let style_abs = dir_path.join(&style_rel);
                    if style_abs.is_file() {
                        let canonical_style = fs::canonicalize(&style_abs)?;
                        if !canonical_style.starts_with(&canonical_dir) {
                            return Err(AppError::PathTraversal(
                                "entry.style 路径越界，禁止指向插件目录之外".into(),
                            ));
                        }
                        files_to_pack.insert(path_to_slash(&style_rel), canonical_style);
                    }
                }
            }
        }

        // Optional README / LICENSE if present at root
        for doc_name in ["README.md", "LICENSE"] {
            let p = dir_path.join(doc_name);
            if p.is_file() {
                if let Ok(canon) = fs::canonicalize(&p) {
                    if canon.starts_with(&canonical_dir) {
                        files_to_pack.insert(doc_name.to_string(), canon);
                    }
                }
            }
        }

        let out_path = staging_dir.join(format!("dir-{}.uop", Uuid::new_v4()));
        let write_res = (|| -> AppResult<()> {
            let out_file = fs::File::create(&out_path)?;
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

        if let Err(err) = write_res {
            let _ = fs::remove_file(&out_path);
            return Err(err);
        }
        Ok(out_path)
    }

    fn inspect_staged_uop(
        &self,
        uop_path: &Path,
        source_path: &Path,
        source_kind: &str,
    ) -> AppResult<PreparedPublishPackage> {
        let bytes = fs::read(uop_path)?;
        let size_bytes = bytes.len() as u64;
        let sha256 = compute_sha256_hex(&bytes);

        let mut archive = ZipArchive::new(Cursor::new(&bytes))
            .map_err(|e| AppError::Plugin(format!("无效的 .uop 压缩包: {e}")))?;

        let mut file_names = HashSet::new();
        for i in 0..archive.len() {
            let entry = archive
                .by_index(i)
                .map_err(|e| AppError::Plugin(format!("读取 .uop 目录失败: {e}")))?;
            let clean_rel = sanitize_relative_path(entry.name())?;
            if !entry.is_dir() {
                let norm = path_to_slash(&clean_rel);
                if !file_names.insert(norm.clone()) {
                    return Err(AppError::Plugin(format!(".uop 包含重复条目: '{norm}'")));
                }
            }
        }

        let manifest_raw = read_zip_text(&mut archive, "manifest.json")
            .ok_or_else(|| AppError::Plugin(".uop 压缩包根目录缺少 manifest.json".into()))?;
        let manifest_json: JsonValue = serde_json::from_str(&manifest_raw)
            .map_err(|e| AppError::Plugin(format!("manifest.json JSON 语法错误: {e}")))?;
        let manifest: PluginManifest = serde_json::from_value(manifest_json.clone())
            .map_err(|e| AppError::Plugin(format!("manifest.json 字段不完整: {e}")))?;

        let mut checks = Vec::new();

        // Check 1: Identity & semver
        let id_ok = validate_plugin_id(&manifest.id).is_ok();
        let ver_ok = is_valid_semver(&manifest.version);
        if id_ok && ver_ok && !manifest.name.trim().is_empty() {
            checks.push(PublishPreflightCheck {
                id: "identity".into(),
                label: "插件身份与版本合规".into(),
                status: "pass".into(),
                detail: format!("{} · v{}", manifest.id, manifest.version),
            });
        } else {
            checks.push(PublishPreflightCheck {
                id: "identity".into(),
                label: "插件身份或版本格式有误".into(),
                status: "fail".into(),
                detail: format!(
                    "ID({}) 需为反向域名格式，版本号({}) 需符合 x.y.z",
                    manifest.id, manifest.version
                ),
            });
        }

        let is_skill = manifest.is_skill_only();
        let is_theme = manifest.is_theme_only();
        let kind = if is_skill {
            "skill".to_string()
        } else if is_theme {
            "theme".to_string()
        } else {
            "plugin".to_string()
        };
        let size_ok = bytes.len() <= MAX_PUBLISH_UOP_BYTES;

        // Check 2: Entry file / skill / theme layout & size limit
        if is_theme {
            if size_ok {
                checks.push(PublishPreflightCheck {
                    id: "bundle".into(),
                    label: "主题包体体积合规".into(),
                    status: "pass".into(),
                    detail: format!("纯主题包 · {}", format_bytes(size_bytes)),
                });
            } else {
                checks.push(PublishPreflightCheck {
                    id: "bundle".into(),
                    label: "主题包体积超限".into(),
                    status: "fail".into(),
                    detail: format!(
                        "包体 {} 超出 {} MB 上限",
                        format_bytes(size_bytes),
                        MAX_PUBLISH_UOP_BYTES / (1024 * 1024)
                    ),
                });
            }

            let mut forbidden_files: Vec<String> = file_names
                .iter()
                .filter(|f| {
                    let lower = f.to_ascii_lowercase();
                    is_executable_script_or_wasm(f) || lower.starts_with("ui/")
                })
                .cloned()
                .collect();
            forbidden_files.sort();
            if !manifest.permissions.is_empty() {
                checks.push(PublishPreflightCheck {
                    id: "theme_check".into(),
                    label: "纯主题包不允许申请运行时权限".into(),
                    status: "fail".into(),
                    detail: format!("permissions 必须为空，当前为: {}", manifest.permissions.join(", ")),
                });
            } else if !forbidden_files.is_empty() {
                checks.push(PublishPreflightCheck {
                    id: "theme_check".into(),
                    label: "纯主题包包含禁止的脚本或 ui/ 目录".into(),
                    status: "fail".into(),
                    detail: forbidden_files.join(", "),
                });
            } else {
                let mut theme_err: Option<String> = None;
                let mut palette_count = 0usize;
                let themes = manifest
                    .contributes
                    .as_ref()
                    .and_then(|c| c.get("themes"))
                    .and_then(|t| t.as_array());
                match themes {
                    Some(arr) if !arr.is_empty() => {
                        for item in arr {
                            if let Err(e) = crate::plugin_mgr::validate_theme_entry_swatches(item) {
                                theme_err = Some(e.to_string());
                                break;
                            }
                            let Some(modes) = item.get("modes").and_then(|m| m.as_object()) else {
                                theme_err = Some("主题条目缺少 modes 对象".into());
                                break;
                            };
                            let mut has_mode = false;
                            for mode_key in ["light", "dark"] {
                                let Some(val) = modes.get(mode_key) else {
                                    continue;
                                };
                                let Some(rel) = val.as_str() else {
                                    theme_err = Some(format!("modes.{mode_key} 必须为字符串路径"));
                                    break;
                                };
                                has_mode = true;
                                if !crate::plugin_mgr::is_theme_json_path(rel) {
                                    theme_err = Some(format!("路径 '{rel}' 须匹配 theme/<name>.json"));
                                    break;
                                }
                                let Some(raw) = read_zip_text(&mut archive, rel) else {
                                    theme_err = Some(format!("缺少主题色板文件 '{rel}'"));
                                    break;
                                };
                                match crate::plugin_mgr::validate_theme_palette_json(&raw, mode_key, rel) {
                                    Ok(artwork_paths) => {
                                        for asset_path in artwork_paths {
                                            if !file_names.contains(&asset_path) {
                                                theme_err = Some(format!(
                                                    "主题色板 '{rel}' 引用的资源文件 '{asset_path}' 不存在"
                                                ));
                                                break;
                                            }
                                        }
                                        if theme_err.is_some() {
                                            break;
                                        }
                                    }
                                    Err(e) => {
                                        theme_err = Some(e.to_string());
                                        break;
                                    }
                                }
                                palette_count += 1;
                            }
                            if theme_err.is_some() {
                                break;
                            }
                            if !has_mode {
                                theme_err = Some("主题条目至少需提供 modes.light 或 modes.dark".into());
                                break;
                            }
                        }
                        if theme_err.is_none() {
                            if let Err(e) = crate::plugin_mgr::validate_theme_archive_assets(&mut archive) {
                                theme_err = Some(e.to_string());
                            }
                        }
                    }
                    _ => {
                        theme_err = Some("contributes.themes 至少需要声明一套主题".into());
                    }
                }
                if let Some(err_msg) = theme_err {
                    checks.push(PublishPreflightCheck {
                        id: "theme_check".into(),
                        label: "主题色板校验未通过".into(),
                        status: "fail".into(),
                        detail: err_msg,
                    });
                } else {
                    checks.push(PublishPreflightCheck {
                        id: "theme_check".into(),
                        label: "纯主题包结构与安全色板合规".into(),
                        status: "pass".into(),
                        detail: format!("{} 份色板 JSON · 零脚本零权限", palette_count),
                    });
                }
            }
        } else if is_skill {
            if size_ok {
                checks.push(PublishPreflightCheck {
                    id: "bundle".into(),
                    label: "技能包体体积合规".into(),
                    status: "pass".into(),
                    detail: format!("纯技能包 · {}", format_bytes(size_bytes)),
                });
            } else {
                checks.push(PublishPreflightCheck {
                    id: "bundle".into(),
                    label: "技能包体积超限".into(),
                    status: "fail".into(),
                    detail: format!(
                        "包体 {} 超出 {} MB 上限",
                        format_bytes(size_bytes),
                        MAX_PUBLISH_UOP_BYTES / (1024 * 1024)
                    ),
                });
            }

            let mut forbidden_files: Vec<String> = file_names
                .iter()
                .filter(|f| is_executable_script_or_wasm(f))
                .cloned()
                .collect();
            forbidden_files.sort();
            let mut skill_files: Vec<String> = file_names
                .iter()
                .filter(|f| is_skill_markdown_path(f))
                .cloned()
                .collect();
            skill_files.sort();

            if !forbidden_files.is_empty() {
                checks.push(PublishPreflightCheck {
                    id: "skill_check".into(),
                    label: "纯技能包包含禁止的可执行文件".into(),
                    status: "fail".into(),
                    detail: format!("检测到脚本或 WASM：{}", forbidden_files.join(", ")),
                });
            } else if skill_files.is_empty() {
                checks.push(PublishPreflightCheck {
                    id: "skill_check".into(),
                    label: "缺少 SKILL.md 技能文件".into(),
                    status: "fail".into(),
                    detail: "纯技能包至少需要包含一个 skills/<id>/SKILL.md".into(),
                });
            } else {
                let mut invalid_fm = Vec::new();
                for sf in &skill_files {
                    match read_zip_text(&mut archive, sf) {
                        Some(text) => {
                            let (fm_name, fm_desc) = parse_skill_frontmatter(&text);
                            let ok_name = fm_name.as_deref().map(|s| !s.trim().is_empty()).unwrap_or(false);
                            let ok_desc = fm_desc.as_deref().map(|s| !s.trim().is_empty()).unwrap_or(false);
                            if !ok_name || !ok_desc {
                                invalid_fm.push(sf.clone());
                            }
                        }
                        None => invalid_fm.push(sf.clone()),
                    }
                }
                if !invalid_fm.is_empty() {
                    checks.push(PublishPreflightCheck {
                        id: "skill_check".into(),
                        label: "SKILL.md Frontmatter 不完整".into(),
                        status: "fail".into(),
                        detail: format!(
                            "以下文件缺少 name 或 description：{}",
                            invalid_fm.join(", ")
                        ),
                    });
                } else {
                    checks.push(PublishPreflightCheck {
                        id: "skill_check".into(),
                        label: "纯技能包结构与 Frontmatter 合规".into(),
                        status: "pass".into(),
                        detail: format!("{} 个技能 · 零可执行脚本", skill_files.len()),
                    });
                }
            }
        } else {
            let entry_norm = manifest
                .entry
                .as_ref()
                .and_then(|e| e.module.as_deref())
                .map(|s| s.trim().trim_start_matches("./").trim_start_matches('/').replace('\\', "/"))
                .unwrap_or_default();
            let entry_exists = !entry_norm.is_empty() && file_names.contains(&entry_norm);
            let style_norm = manifest
                .entry
                .as_ref()
                .and_then(|e| e.style.as_deref())
                .map(|s| s.trim().trim_start_matches("./").trim_start_matches('/').replace('\\', "/"))
                .filter(|s| !s.is_empty());
            let style_ok = style_norm.as_deref().map(|s| file_names.contains(s)).unwrap_or(true);

            if entry_exists && style_ok && size_ok {
                let style_hint = style_norm
                    .as_deref()
                    .map(|s| format!(" + {s}"))
                    .unwrap_or_default();
                checks.push(PublishPreflightCheck {
                    id: "bundle".into(),
                    label: "入口文件与包体体积合规".into(),
                    status: "pass".into(),
                    detail: format!(
                        "{}{} · {}",
                        entry_norm,
                        style_hint,
                        format_bytes(size_bytes)
                    ),
                });
            } else {
                let mut reasons = Vec::new();
                if entry_norm.is_empty() {
                    reasons.push("manifest 缺少 entry.module".into());
                } else if !entry_exists {
                    reasons.push(format!("缺少入口 {entry_norm}"));
                }
                if !style_ok {
                    reasons.push("缺少声明的样式文件".into());
                }
                if !size_ok {
                    reasons.push(format!(
                        "包体 {} 超出 {} MB 上限",
                        format_bytes(size_bytes),
                        MAX_PUBLISH_UOP_BYTES / (1024 * 1024)
                    ));
                }
                checks.push(PublishPreflightCheck {
                    id: "bundle".into(),
                    label: "入口或体积校验未通过".into(),
                    status: "fail".into(),
                    detail: reasons.join("；"),
                });
            }

            if entry_exists {
                let entry_js = read_zip_text(&mut archive, &entry_norm).unwrap_or_default();
                if entry_js.trim().is_empty() {
                    checks.push(PublishPreflightCheck {
                        id: "runtime_sanity".into(),
                        label: "入口脚本内容为空".into(),
                        status: "fail".into(),
                        detail: format!("'{entry_norm}' 为空文件，无法加载插件"),
                    });
                } else if let Some(builtin) = find_node_builtin_import(&entry_js) {
                    checks.push(PublishPreflightCheck {
                        id: "runtime_sanity".into(),
                        label: "检测到禁止的 Node 内置模块引用".into(),
                        status: "fail".into(),
                        detail: format!(
                            "'{entry_norm}' 引用了 '{builtin}'，跨端插件仅支持 Web API / WASM 或 HostContext"
                        ),
                    });
                } else {
                    let mut warns = Vec::new();
                    let bundled_react = entry_js
                        .contains("__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED")
                        || (entry_js.contains("createContext")
                            && entry_js.contains("useState")
                            && !entry_js.contains("__UOFFICE_SHARED__"));
                    if bundled_react {
                        warns.push(
                            "疑似打包了独立 React 副本（可能导致 hooks 异常），建议复用 globalThis.__UOFFICE_SHARED__"
                                .to_string(),
                        );
                    }
                    if !entry_js.contains("activate") {
                        warns.push("未检测到 activate 导出，运行时可能无法激活插件".to_string());
                    }
                    if warns.is_empty() {
                        checks.push(PublishPreflightCheck {
                            id: "runtime_sanity".into(),
                            label: "入口脚本运行时静态检查通过".into(),
                            status: "pass".into(),
                            detail: format!("{entry_norm} · 无 Node 原生依赖"),
                        });
                    } else {
                        checks.push(PublishPreflightCheck {
                            id: "runtime_sanity".into(),
                            label: "入口脚本存在兼容性提醒".into(),
                            status: "warn".into(),
                            detail: warns.join("；"),
                        });
                    }
                }
            }
        }

        // Check 3: Icon resolution & preview extraction
        let default_icon = if is_theme {
            "palette"
        } else if is_skill {
            "sparkles"
        } else {
            "puzzle"
        };
        let raw_icon = manifest
            .icon
            .clone()
            .or_else(|| {
                manifest
                    .contributes
                    .as_ref()
                    .and_then(|c| c.get("views"))
                    .and_then(|v| v.as_array())
                    .and_then(|arr| arr.first())
                    .and_then(|v| v.get("icon"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
            })
            .unwrap_or_else(|| default_icon.to_string());

        let mut icon_asset_rel_path = None;
        let mut icon_bytes = None;
        let mut icon_ext = None;
        let mut icon_data_url = None;

        if looks_like_asset_path(&raw_icon) {
            let icon_norm = raw_icon
                .trim()
                .trim_start_matches("./")
                .trim_start_matches('/')
                .replace('\\', "/");
            if let Some(data) = read_zip_bytes(&mut archive, &icon_norm) {
                if data.len() <= MAX_ICON_BYTES {
                    if let Some((ext, mime)) = icon_ext_and_mime(&icon_norm) {
                        icon_data_url = Some(format!(
                            "data:{mime};base64,{}",
                            BASE64_STANDARD.encode(&data)
                        ));
                        icon_asset_rel_path = Some(icon_norm.clone());
                        icon_bytes = Some(data);
                        icon_ext = Some(ext.to_string());
                        checks.push(PublishPreflightCheck {
                            id: "icon".into(),
                            label: "专属插件图标就绪".into(),
                            status: "pass".into(),
                            detail: format!("{icon_norm}（已生成实时预览）"),
                        });
                    } else {
                        checks.push(PublishPreflightCheck {
                            id: "icon".into(),
                            label: "图标格式不支持".into(),
                            status: "warn".into(),
                            detail: "推荐使用 .svg / .png / .webp 图标文件".into(),
                        });
                    }
                } else {
                    checks.push(PublishPreflightCheck {
                        id: "icon".into(),
                        label: "图标文件体积偏大".into(),
                        status: "warn".into(),
                        detail: format!("建议图标小于 256 KB（当前 {}）", format_bytes(data.len() as u64)),
                    });
                }
            } else {
                checks.push(PublishPreflightCheck {
                    id: "icon".into(),
                    label: "未找到声明的图标文件".into(),
                    status: "fail".into(),
                    detail: format!("manifest 声明了 '{icon_norm}'，但包内不存在"),
                });
            }
        } else {
            checks.push(PublishPreflightCheck {
                id: "icon".into(),
                label: "使用宿主内置矢量图标".into(),
                status: "pass".into(),
                detail: format!("内置图标 \"{raw_icon}\"（也可以在 assets/icon.svg 提供专属图标）"),
            });
        }

        // Check 4: Permissions & AI capabilities
        let has_net = manifest.permissions.iter().any(|p| p.starts_with("net:"));
        checks.push(PublishPreflightCheck {
            id: "permissions".into(),
            label: if has_net {
                "包含网络访问权限（审核将重点复核）".into()
            } else {
                "权限范围清晰安全".into()
            },
            status: if has_net { "warn".into() } else { "pass".into() },
            detail: if manifest.permissions.is_empty() {
                "仅基础视图展示，无额外敏感权限".into()
            } else {
                format!("共声明 {} 项权限", manifest.permissions.len())
            },
        });

        let has_ai_skills = manifest
            .contributes
            .as_ref()
            .and_then(|c| c.get("skills"))
            .and_then(|v| v.as_array())
            .map(|a| !a.is_empty())
            .unwrap_or(false);
        let has_ai_tools = manifest
            .permissions
            .iter()
            .any(|p| p == "ai:register-tools");

        let author_name = manifest
            .author
            .as_ref()
            .and_then(|a| {
                a.as_str()
                    .map(|s| s.to_string())
                    .or_else(|| a.get("name").and_then(|v| v.as_str()).map(|s| s.to_string()))
            })
            .unwrap_or_default();
        let author_url = manifest
            .author
            .as_ref()
            .and_then(|a| a.get("url"))
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());

        let platforms = if manifest.platforms.is_empty() {
            vec!["windows".into(), "macos".into()]
        } else {
            manifest.platforms.clone()
        };
        let min_host_version = if manifest.min_host_version.trim().is_empty() {
            "0.1.0".into()
        } else {
            manifest.min_host_version.clone()
        };
        let category = manifest
            .category
            .clone()
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| {
                if is_skill {
                    "通用效率".into()
                } else if is_theme {
                    "浅色护眼".into()
                } else {
                    "效率工具".into()
                }
            });

        let preview_swatches: Vec<String> = if is_theme {
            manifest
                .contributes
                .as_ref()
                .and_then(|c| c.get("themes"))
                .and_then(|t| t.as_array())
                .and_then(|arr| arr.first())
                .and_then(|item| item.get("previewSwatches"))
                .and_then(|sw| sw.as_array())
                .map(|arr| {
                    let valid: Vec<String> = arr
                        .iter()
                        .filter_map(|v| v.as_str())
                        .map(|s| s.trim().to_string())
                        .filter(|s| crate::plugin_mgr::is_safe_color_literal(s))
                        .take(5)
                        .collect();
                    if valid.len() >= 2 { valid } else { Vec::new() }
                })
                .unwrap_or_default()
        } else {
            Vec::new()
        };

        let ready = checks.iter().all(|c| c.status != "fail");
        let file_name = format!("{}-{}.uop", manifest.id, manifest.version);
        let staging_id = Uuid::new_v4().to_string();

        {
            let mut guard = self
                .staged
                .lock()
                .map_err(|_| AppError::Internal("Publish staging lock poisoned".into()))?;
            guard.insert(
                staging_id.clone(),
                StagedPublishEntry {
                    uop_path: uop_path.to_path_buf(),
                    file_name: file_name.clone(),
                    kind: kind.clone(),
                    plugin_id: manifest.id.clone(),
                    version: manifest.version.clone(),
                    sha256: sha256.clone(),
                    size_bytes,
                    min_host_version: min_host_version.clone(),
                    platforms: platforms.clone(),
                    permissions: manifest.permissions.clone(),
                    has_ai_tools,
                    has_ai_skills,
                    icon: if icon_asset_rel_path.is_some() {
                        default_icon.into()
                    } else {
                        raw_icon.clone()
                    },
                    icon_bytes,
                    icon_ext,
                    preview_swatches,
                },
            );
        }

        Ok(PreparedPublishPackage {
            staging_id,
            source_kind: source_kind.to_string(),
            source_path: source_path.to_string_lossy().into_owned(),
            file_name,
            kind,
            manifest: manifest_json,
            plugin_id: manifest.id,
            name: manifest.name,
            version: manifest.version,
            description: manifest.description,
            category,
            min_host_version,
            platforms,
            permissions: manifest.permissions,
            has_ai_tools,
            has_ai_skills,
            author_name,
            author_url,
            icon: raw_icon,
            icon_asset_rel_path,
            icon_data_url,
            size_bytes,
            sha256,
            checks,
            ready,
        })
    }

    fn write_secret(&self, key: &str, value: &str) -> AppResult<()> {
        #[cfg(not(target_os = "android"))]
        if self.use_os_keyring {
            match keyring::Entry::new(KEYRING_SERVICE, key) {
                Ok(entry) => match entry.set_password(value) {
                    Ok(()) => {
                        let _ = self.secret_vault.delete(key);
                        return Ok(());
                    }
                    Err(err) => {
                        warn!(%err, %key, "OS keyring set failed; falling back to SecretVault");
                    }
                },
                Err(err) => {
                    warn!(%err, %key, "OS keyring init failed; falling back to SecretVault");
                }
            }
        }
        self.secret_vault.set(key, value)
    }

    fn read_secret(&self, key: &str) -> AppResult<Option<String>> {
        #[cfg(not(target_os = "android"))]
        if self.use_os_keyring {
            if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, key) {
                if let Ok(secret) = entry.get_password() {
                    if !secret.trim().is_empty() {
                        return Ok(Some(secret));
                    }
                }
            }
        }
        let val = self.secret_vault.get(key)?;
        Ok(val.filter(|s| !s.trim().is_empty()))
    }

    fn delete_secret(&self, key: &str) -> AppResult<()> {
        #[cfg(not(target_os = "android"))]
        if self.use_os_keyring {
            if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, key) {
                let _ = entry.delete_credential();
            }
        }
        self.secret_vault.delete(key)
    }

    fn write_github_token(&self, token: &str) -> AppResult<()> {
        debug_assert_eq!(KEYRING_GITHUB_ACCOUNT, VAULT_GITHUB_KEY);
        self.write_secret(VAULT_GITHUB_KEY, token)
    }

    fn read_github_token(&self) -> AppResult<Option<String>> {
        self.read_secret(VAULT_GITHUB_KEY)
    }

    fn delete_github_token(&self) -> AppResult<()> {
        self.delete_secret(VAULT_GITHUB_KEY)
    }

    fn write_admin_token(&self, origin: &str, token: &str) -> AppResult<()> {
        debug_assert_eq!(KEYRING_ADMIN_TOKEN_ACCOUNT, VAULT_ADMIN_TOKEN_KEY);
        let payload = serde_json::to_string(&StoredAdminToken {
            origin: normalize_gateway_origin(origin)?,
            token: token.trim().to_string(),
        })?;
        self.write_secret(VAULT_ADMIN_TOKEN_KEY, &payload)
    }

    fn read_admin_token(&self) -> AppResult<Option<StoredAdminToken>> {
        let Some(raw) = self.read_secret(VAULT_ADMIN_TOKEN_KEY)? else {
            return Ok(None);
        };
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return Ok(None);
        }
        if trimmed.starts_with('{') {
            let Ok(parsed) = serde_json::from_str::<StoredAdminToken>(trimmed) else {
                return Ok(None);
            };
            let clean_token = parsed.token.trim();
            if clean_token.is_empty() {
                return Ok(None);
            }
            let Ok(origin) = normalize_gateway_origin(&parsed.origin) else {
                return Ok(None);
            };
            return Ok(Some(StoredAdminToken {
                origin,
                token: clean_token.to_string(),
            }));
        }
        // Legacy plaintext token: restrict to the default official marketplace gateway origin.
        Ok(Some(StoredAdminToken {
            origin: DEFAULT_MARKETPLACE_GATEWAY_ORIGIN.to_string(),
            token: trimmed.to_string(),
        }))
    }

    fn read_admin_token_for_origin(&self, gateway_url: &str) -> AppResult<String> {
        let target_origin = normalize_gateway_origin(gateway_url)?;
        let stored = self
            .read_admin_token()?
            .ok_or_else(|| AppError::Auth("请先配置并验证管理员密钥".into()))?;
        if stored.origin != target_origin {
            return Err(AppError::Auth(
                "当前管理员密钥绑定于其他市场网关，请先重新验证".into(),
            ));
        }
        Ok(stored.token)
    }

    fn delete_admin_token(&self) -> AppResult<()> {
        self.delete_secret(VAULT_ADMIN_TOKEN_KEY)
    }

    fn read_managed_plugin_records(&self) -> AppResult<Vec<ManagedPluginRecord>> {
        let Some(val) = self.storage.kv_get(HOST_PLUGIN_ID, MANAGED_PLUGINS_KV_KEY)? else {
            return Ok(Vec::new());
        };
        Ok(serde_json::from_value(val).unwrap_or_default())
    }

    fn upsert_managed_plugin_record(&self, record: ManagedPluginRecord) -> AppResult<()> {
        let mut records = self.read_managed_plugin_records()?;
        records.retain(|r| r.plugin_id != record.plugin_id);
        records.push(record);
        let value = serde_json::to_value(&records)?;
        self.storage
            .kv_set(HOST_PLUGIN_ID, MANAGED_PLUGINS_KV_KEY, &value)
    }

    fn remove_managed_plugin_record(&self, plugin_id: &str) -> AppResult<()> {
        let mut records = self.read_managed_plugin_records()?;
        let before = records.len();
        records.retain(|r| r.plugin_id != plugin_id);
        if records.len() == before {
            return Ok(());
        }
        let value = serde_json::to_value(&records)?;
        self.storage
            .kv_set(HOST_PLUGIN_ID, MANAGED_PLUGINS_KV_KEY, &value)
    }
}

fn manage_token_key(plugin_id: &str) -> String {
    format!("{KEYRING_MANAGE_TOKEN_PREFIX}{plugin_id}")
}

fn normalize_gateway_origin(gateway_url: &str) -> AppResult<String> {
    let parsed = Url::parse(gateway_url.trim())
        .map_err(|e| AppError::Validation(format!("投稿网关 URL 格式无效: {e}")))?;
    let scheme = parsed.scheme().to_ascii_lowercase();
    if scheme != "http" && scheme != "https" {
        return Err(AppError::Validation(
            "投稿网关 URL 协议仅支持 http:// 或 https://".into(),
        ));
    }
    let host = parsed
        .host_str()
        .ok_or_else(|| AppError::Validation("投稿网关 URL 缺少主机名".into()))?
        .to_ascii_lowercase();
    let origin = match parsed.port() {
        Some(port) => format!("{scheme}://{host}:{port}"),
        None => format!("{scheme}://{host}"),
    };
    Ok(origin)
}

fn managed_record_matches_origin(record_gateway_url: Option<&str>, target_origin: &str) -> bool {
    match record_gateway_url.map(str::trim).filter(|s| !s.is_empty()) {
        Some(rec_url) => normalize_gateway_origin(rec_url)
            .map(|rec_origin| rec_origin == target_origin)
            .unwrap_or(false),
        None => target_origin == DEFAULT_MARKETPLACE_GATEWAY_ORIGIN,
    }
}

fn validate_gateway_url(raw: &str) -> AppResult<Url> {
    let parsed = Url::parse(raw.trim())
        .map_err(|e| AppError::Validation(format!("投稿网关 URL 格式无效: {e}")))?;
    if parsed.scheme() != "https"
        && !(parsed.scheme() == "http"
            && matches!(parsed.host_str(), Some("localhost" | "127.0.0.1")))
    {
        return Err(AppError::Validation(
            "投稿网关仅支持 https://（或本地调试 http://localhost）".into(),
        ));
    }
    Ok(parsed)
}

fn derive_gateway_endpoint(gateway_url: &str, endpoint_path: &str) -> AppResult<Url> {
    let mut parsed = validate_gateway_url(gateway_url)?;
    let orig_path = parsed.path().trim_end_matches('/');
    let new_path = if let Some(prefix) = orig_path.strip_suffix("/v1/submit") {
        format!("{prefix}{endpoint_path}")
    } else if let Some((prefix, _)) = orig_path.split_once("/v1/") {
        format!("{prefix}{endpoint_path}")
    } else {
        format!("{orig_path}{endpoint_path}")
    };
    parsed.set_path(&new_path);
    parsed.set_query(None);
    parsed.set_fragment(None);
    Ok(parsed)
}

fn build_market_api_url(gateway_base_url: &str, path: &str) -> AppResult<Url> {
    let base = validate_gateway_url(gateway_base_url)?;
    let trimmed_path = path.trim();
    if !trimmed_path.starts_with("/v1/") {
        return Err(AppError::Validation("市场 API 路径必须以 /v1/ 开头".into()));
    }
    if trimmed_path.contains("..")
        || trimmed_path.contains('\\')
        || trimmed_path.contains('\0')
        || trimmed_path.contains("://")
    {
        return Err(AppError::PathTraversal(
            "市场 API 路径包含非法字符或越界片段".into(),
        ));
    }

    let orig_path = base.path().trim_end_matches('/');
    let prefix = orig_path.strip_suffix("/v1/submit").unwrap_or(orig_path);
    let (path_only, query_opt) = match trimmed_path.split_once('?') {
        Some((p, q)) => (p, Some(q)),
        None => (trimmed_path, None),
    };
    let mut target = base.clone();
    target.set_path(&format!("{prefix}{path_only}"));
    target.set_query(query_opt);
    target.set_fragment(None);

    if target.scheme() != base.scheme() || target.host_str() != base.host_str() {
        return Err(AppError::PathTraversal("市场 API 请求目标主机越界".into()));
    }
    Ok(target)
}

fn extract_gateway_error(
    parsed_body: &JsonValue,
    body_text: &str,
    status: reqwest::StatusCode,
) -> String {
    parsed_body
        .get("error")
        .or_else(|| parsed_body.get("message"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            let snippet: String = body_text.trim().chars().take(160).collect();
            if snippet.is_empty() {
                format!("HTTP {}", status.as_u16())
            } else {
                format!("HTTP {}: {}", status.as_u16(), snippet)
            }
        })
}

fn strip_js_comments(src: &str) -> String {
    let bytes = src.as_bytes();
    let mut out = String::with_capacity(src.len());
    let mut i = 0;
    while i < bytes.len() {
        if i + 1 < bytes.len() && bytes[i] == b'/' && bytes[i + 1] == b'/' {
            while i < bytes.len() && bytes[i] != b'\n' {
                i += 1;
            }
            continue;
        }
        if i + 1 < bytes.len() && bytes[i] == b'/' && bytes[i + 1] == b'*' {
            i += 2;
            while i + 1 < bytes.len() && !(bytes[i] == b'*' && bytes[i + 1] == b'/') {
                i += 1;
            }
            i = (i + 2).min(bytes.len());
            out.push(' ');
            continue;
        }
        let ch = src[i..].chars().next().unwrap();
        out.push(ch);
        i += ch.len_utf8();
    }
    out
}

fn find_node_builtin_import(js: &str) -> Option<String> {
    const NODE_BUILTINS: &[&str] = &[
        "fs",
        "fs/promises",
        "path",
        "path/posix",
        "path/win32",
        "os",
        "child_process",
        "cluster",
        "crypto",
        "dgram",
        "dns",
        "dns/promises",
        "http",
        "http2",
        "https",
        "inspector",
        "module",
        "net",
        "perf_hooks",
        "process",
        "readline",
        "readline/promises",
        "repl",
        "stream",
        "stream/promises",
        "tls",
        "tty",
        "v8",
        "vm",
        "worker_threads",
        "zlib",
        "electron",
    ];

    let stripped = strip_js_comments(js);
    let is_forbidden = |spec: &str| -> bool {
        if spec.starts_with("node:") {
            return true;
        }
        NODE_BUILTINS.contains(&spec)
    };

    let bytes = stripped.as_bytes();
    let extract_quoted = |start: usize| -> Option<String> {
        let mut i = start;
        while i < bytes.len() && bytes[i].is_ascii_whitespace() {
            i += 1;
        }
        if i >= bytes.len() || (bytes[i] != b'"' && bytes[i] != b'\'') {
            return None;
        }
        let quote = bytes[i];
        i += 1;
        let begin = i;
        while i < bytes.len() && bytes[i] != quote && bytes[i] != b'\n' {
            i += 1;
        }
        if i < bytes.len() && bytes[i] == quote {
            stripped.get(begin..i).map(ToString::to_string)
        } else {
            None
        }
    };

    let mut i = 0;
    while i < bytes.len() {
        let prev_ok = i == 0 || !(bytes[i - 1].is_ascii_alphanumeric() || bytes[i - 1] == b'_' || bytes[i - 1] == b'$');
        if prev_ok {
            if stripped[i..].starts_with("from")
                && bytes.get(i + 4).map(|b| b.is_ascii_whitespace() || *b == b'"' || *b == b'\'').unwrap_or(false)
            {
                if let Some(spec) = extract_quoted(i + 4) {
                    if is_forbidden(&spec) {
                        return Some(spec);
                    }
                }
            } else if stripped[i..].starts_with("require") {
                let mut k = i + 7;
                while k < bytes.len() && bytes[k].is_ascii_whitespace() {
                    k += 1;
                }
                if k < bytes.len() && bytes[k] == b'(' {
                    if let Some(spec) = extract_quoted(k + 1) {
                        if is_forbidden(&spec) {
                            return Some(spec);
                        }
                    }
                }
            } else if stripped[i..].starts_with("import") {
                let mut k = i + 6;
                while k < bytes.len() && bytes[k].is_ascii_whitespace() {
                    k += 1;
                }
                if k < bytes.len() && bytes[k] == b'(' {
                    if let Some(spec) = extract_quoted(k + 1) {
                        if is_forbidden(&spec) {
                            return Some(spec);
                        }
                    }
                }
            }
        }
        let ch = stripped[i..].chars().next().unwrap();
        i += ch.len_utf8();
    }
    None
}

fn build_registry_entry_json(
    entry: &StagedPublishEntry,
    meta: &PublishMetadataInput,
    download_url: Option<String>,
    icon_url: Option<String>,
) -> JsonValue {
    let mut author = serde_json::Map::new();
    author.insert(
        "name".into(),
        JsonValue::String(if meta.author_name.trim().is_empty() {
            "Community Developer".into()
        } else {
            meta.author_name.trim().to_string()
        }),
    );
    if let Some(ref gh) = meta.author_github {
        if !gh.trim().is_empty() {
            author.insert("github".into(), JsonValue::String(gh.trim().to_string()));
        }
    }
    if let Some(ref url) = meta.author_url {
        if !url.trim().is_empty() {
            author.insert("url".into(), JsonValue::String(url.trim().to_string()));
        }
    }
    author.insert("verified".into(), JsonValue::Bool(false));

    let clean_tags: Vec<String> = meta
        .tags
        .iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .take(8)
        .collect();

    let mut obj = serde_json::Map::new();
    obj.insert("id".into(), JsonValue::String(entry.plugin_id.clone()));
    obj.insert("kind".into(), JsonValue::String(entry.kind.clone()));
    obj.insert("name".into(), JsonValue::String(meta.name.trim().to_string()));
    if let Some(ref en) = meta.name_en {
        if !en.trim().is_empty() {
            obj.insert("nameEn".into(), JsonValue::String(en.trim().to_string()));
        }
    }
    obj.insert(
        "tagline".into(),
        JsonValue::String(meta.tagline.trim().to_string()),
    );
    obj.insert(
        "description".into(),
        JsonValue::String(if meta.description.trim().is_empty() {
            meta.tagline.trim().to_string()
        } else {
            meta.description.trim().to_string()
        }),
    );
    obj.insert(
        "category".into(),
        JsonValue::String(if meta.category.trim().is_empty() {
            "其他".into()
        } else {
            meta.category.trim().to_string()
        }),
    );
    obj.insert("tags".into(), json!(clean_tags));
    if !entry.preview_swatches.is_empty() {
        obj.insert("previewSwatches".into(), json!(entry.preview_swatches));
    }
    obj.insert("author".into(), JsonValue::Object(author));
    obj.insert("trustTier".into(), JsonValue::String("community".into()));
    obj.insert("icon".into(), JsonValue::String(entry.icon.clone()));
    if let Some(url) = icon_url {
        obj.insert("iconUrl".into(), JsonValue::String(url));
    }
    obj.insert("screenshots".into(), json!([]));
    obj.insert(
        "latestVersion".into(),
        JsonValue::String(entry.version.clone()),
    );
    obj.insert(
        "minHostVersion".into(),
        JsonValue::String(entry.min_host_version.clone()),
    );
    obj.insert(
        "releasedAt".into(),
        JsonValue::String(Utc::now().to_rfc3339()),
    );
    if !meta.changelog.trim().is_empty() {
        obj.insert(
            "changelog".into(),
            JsonValue::String(meta.changelog.trim().to_string()),
        );
    }
    obj.insert("platforms".into(), json!(entry.platforms));
    obj.insert("permissions".into(), json!(entry.permissions));
    obj.insert("hasAiTools".into(), JsonValue::Bool(entry.has_ai_tools));
    obj.insert("hasAiSkills".into(), JsonValue::Bool(entry.has_ai_skills));
    obj.insert("sizeBytes".into(), json!(entry.size_bytes));
    if let Some(url) = download_url {
        obj.insert("downloadUrl".into(), JsonValue::String(url));
    }
    obj.insert("sha256".into(), JsonValue::String(entry.sha256.clone()));
    if let Some(ref repo) = meta.repo_url {
        if !repo.trim().is_empty() {
            obj.insert("repoUrl".into(), JsonValue::String(repo.trim().to_string()));
        }
    }
    if let Some(ref issues) = meta.issues_url {
        if !issues.trim().is_empty() {
            obj.insert(
                "issuesUrl".into(),
                JsonValue::String(issues.trim().to_string()),
            );
        }
    }
    obj.insert(
        "license".into(),
        JsonValue::String(
            meta.license
                .as_deref()
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .unwrap_or("MIT")
                .to_string(),
        ),
    );
    JsonValue::Object(obj)
}

fn build_pr_description(entry: &StagedPublishEntry, meta: &PublishMetadataInput) -> String {
    let perms = if entry.permissions.is_empty() {
        "无特殊权限".to_string()
    } else {
        entry
            .permissions
            .iter()
            .map(|p| format!("`{p}`"))
            .collect::<Vec<_>>()
            .join(", ")
    };
    let changelog = if meta.changelog.trim().is_empty() {
        "Initial / version release."
    } else {
        meta.changelog.trim()
    };
    format!(
        "## 插件上架 / 更新申请\n\n\
        - **插件名称**: {} (`{}`)\n\
        - **版本号**: `v{}`\n\
        - **分类**: {}\n\
        - **作者**: {}\n\
        - **包体大小**: {}\n\
        - **SHA-256**: `{}`\n\
        - **声明权限**: {}\n\n\
        ### 一句话简介\n{}\n\n\
        ### 更新日志\n{}\n\n\
        ---\n\
        *由 Universal Office 客户端「一键发布向导」自动生成并校验。*",
        meta.name.trim(),
        entry.plugin_id,
        entry.version,
        meta.category.trim(),
        meta.author_name.trim(),
        format_bytes(entry.size_bytes),
        entry.sha256,
        perms,
        meta.tagline.trim(),
        changelog
    )
}

async fn fetch_github_user(token: &str) -> AppResult<(String, Option<String>)> {
    let client = build_http_client(Some(20), None)?;
    let info = github_request_json(
        &client,
        reqwest::Method::GET,
        "https://api.github.com/user",
        token,
        None,
    )
    .await?;
    let login = info
        .get("login")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string())
        .ok_or_else(|| AppError::Auth("无法识别 GitHub 账号，请检查 Token 是否有效".into()))?;
    let avatar_url = info
        .get("avatar_url")
        .and_then(|v| v.as_str())
        .map(|s| s.to_string());
    Ok((login, avatar_url))
}

async fn github_put_file(
    client: &reqwest::Client,
    token: &str,
    owner: &str,
    repo: &str,
    branch: &str,
    file_path: &str,
    content: &[u8],
    commit_message: &str,
) -> AppResult<()> {
    let url = format!("https://api.github.com/repos/{owner}/{repo}/contents/{file_path}");
    let existing_sha = github_request_json(
        client,
        reqwest::Method::GET,
        &format!("{url}?ref={branch}"),
        token,
        None,
    )
    .await
    .ok()
    .and_then(|v| v.get("sha").and_then(|s| s.as_str()).map(|s| s.to_string()));

    let mut body = json!({
        "message": commit_message,
        "content": BASE64_STANDARD.encode(content),
        "branch": branch,
    });
    if let Some(sha) = existing_sha {
        body["sha"] = JsonValue::String(sha);
    }

    github_request_json(client, reqwest::Method::PUT, &url, token, Some(body)).await?;
    Ok(())
}

async fn github_request_json(
    client: &reqwest::Client,
    method: reqwest::Method,
    url: &str,
    token: &str,
    body: Option<JsonValue>,
) -> AppResult<JsonValue> {
    let mut req = client
        .request(method, url)
        .header("Accept", "application/vnd.github+json")
        .header("Authorization", format!("Bearer {token}"))
        .header("X-GitHub-Api-Version", "2022-11-28");

    if let Some(payload) = body {
        req = req.json(&payload);
    }

    let resp = req
        .send()
        .await
        .map_err(|e| AppError::Network(format!("请求 GitHub API 失败: {e}")))?;

    let status = resp.status();
    let text = resp.text().await.unwrap_or_default();
    let parsed: JsonValue = serde_json::from_str(&text).unwrap_or(JsonValue::Null);

    if !status.is_success() {
        let msg = parsed
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("GitHub API 返回错误");
        let detail = parsed
            .get("errors")
            .and_then(|v| v.as_array())
            .and_then(|arr| arr.first())
            .and_then(|e| e.get("message").and_then(|m| m.as_str()))
            .map(|d| format!(" ({d})"))
            .unwrap_or_default();
        if status.as_u16() == 401 {
            return Err(AppError::Auth(format!(
                "GitHub Token 无效或已过期，请重新生成并粘贴: {msg}"
            )));
        }
        if status.as_u16() == 403 {
            return Err(AppError::Auth(format!(
                "GitHub Token 权限不足（需勾选 public_repo 权限）: {msg}{detail}"
            )));
        }
        return Err(AppError::Network(format!(
            "GitHub API HTTP {}: {msg}{detail}",
            status.as_u16()
        )));
    }

    Ok(parsed)
}

fn parse_github_repo(repo_str: &str) -> AppResult<(String, String)> {
    let clean = repo_str
        .trim()
        .trim_start_matches("https://github.com/")
        .trim_start_matches("http://github.com/")
        .trim_end_matches(".git")
        .trim_matches('/');
    let parts: Vec<&str> = clean.split('/').filter(|s| !s.is_empty()).collect();
    if parts.len() != 2 {
        return Err(AppError::Validation(format!(
            "无效的 GitHub 仓库格式 '{repo_str}'，应为 owner/repo"
        )));
    }
    Ok((parts[0].to_string(), parts[1].to_string()))
}

fn compute_sha256_hex(data: &[u8]) -> String {
    let mut hasher = Sha256::new();
    hasher.update(data);
    hex::encode(hasher.finalize())
}

fn format_bytes(bytes: u64) -> String {
    if bytes < 1024 {
        format!("{bytes} B")
    } else if bytes < 1024 * 1024 {
        format!("{:.1} KB", bytes as f64 / 1024.0)
    } else {
        format!("{:.2} MB", bytes as f64 / (1024.0 * 1024.0))
    }
}

fn is_valid_semver(version: &str) -> bool {
    let v = version.trim().trim_start_matches('v');
    let main = v.split('-').next().unwrap_or("");
    let parts: Vec<&str> = main.split('.').collect();
    parts.len() == 3 && parts.iter().all(|p| !p.is_empty() && p.chars().all(|c| c.is_ascii_digit()))
}

fn looks_like_asset_path(raw: &str) -> bool {
    let t = raw.trim();
    t.contains('/')
        || t.ends_with(".svg")
        || t.ends_with(".png")
        || t.ends_with(".jpg")
        || t.ends_with(".jpeg")
        || t.ends_with(".webp")
}

fn icon_ext_and_mime(path: &str) -> Option<(&'static str, &'static str)> {
    let lower = path.to_ascii_lowercase();
    if lower.ends_with(".svg") {
        Some(("svg", "image/svg+xml"))
    } else if lower.ends_with(".png") {
        Some(("png", "image/png"))
    } else if lower.ends_with(".webp") {
        Some(("webp", "image/webp"))
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        Some(("jpg", "image/jpeg"))
    } else {
        None
    }
}

fn read_zip_text(archive: &mut ZipArchive<Cursor<&Vec<u8>>>, name: &str) -> Option<String> {
    const MAX_ZIP_TEXT_BYTES: usize = 2 * 1024 * 1024;
    let mut file = archive.by_name(name).ok()?;
    let mut s = String::new();
    (&mut file)
        .take((MAX_ZIP_TEXT_BYTES + 1) as u64)
        .read_to_string(&mut s)
        .ok()?;
    if s.len() > MAX_ZIP_TEXT_BYTES {
        return None;
    }
    Some(s)
}

fn read_zip_bytes(archive: &mut ZipArchive<Cursor<&Vec<u8>>>, name: &str) -> Option<Vec<u8>> {
    let mut file = archive.by_name(name).ok()?;
    let mut buf = Vec::new();
    file.read_to_end(&mut buf).ok()?;
    Some(buf)
}

fn sanitize_relative_path(raw: &str) -> AppResult<PathBuf> {
    let trimmed = raw.trim().replace('\\', "/");
    let mut clean = PathBuf::new();
    for comp in Path::new(&trimmed).components() {
        match comp {
            Component::Normal(seg) => {
                if seg.to_string_lossy().contains(':') {
                    return Err(AppError::PathTraversal(format!(
                        "不允许含冒号的非法路径段: {raw}"
                    )));
                }
                clean.push(seg);
            }
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err(AppError::PathTraversal(format!(
                    "不允许越界或绝对路径: {raw}"
                )));
            }
        }
    }
    if clean.as_os_str().is_empty() {
        return Err(AppError::Validation("路径不能为空".into()));
    }
    Ok(clean)
}

fn path_to_slash(p: &Path) -> String {
    p.components()
        .filter_map(|c| match c {
            Component::Normal(s) => Some(s.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn collect_dir_files_safe(
    canonical_root: &Path,
    current_dir: &Path,
    out: &mut HashMap<String, PathBuf>,
) -> AppResult<()> {
    for entry_res in fs::read_dir(current_dir)? {
        let entry = entry_res?;
        let path = entry.path();
        let file_name = entry.file_name();
        let name_str = file_name.to_string_lossy();
        if name_str.starts_with('.') || name_str == "node_modules" {
            continue;
        }
        let file_type = entry.file_type()?;
        if file_type.is_symlink() {
            continue;
        }
        let canon = fs::canonicalize(&path)?;
        if !canon.starts_with(canonical_root) {
            return Err(AppError::PathTraversal(
                "插件目录中存在指向外部目录的符号链接".into(),
            ));
        }
        if canon.is_dir() {
            collect_dir_files_safe(canonical_root, &canon, out)?;
        } else if canon.is_file() {
            let rel = canon
                .strip_prefix(canonical_root)
                .map_err(|_| AppError::PathTraversal("无法解析插件内相对路径".into()))?;
            out.insert(path_to_slash(rel), canon);
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prepares_and_packs_valid_plugin_directory() {
        let tmp = std::env::temp_dir().join(format!("uo-publish-test-{}", Uuid::new_v4()));
        let data_dir = tmp.join("data");
        let plugin_dir = tmp.join("my-plugin");
        fs::create_dir_all(plugin_dir.join("ui")).unwrap();
        fs::create_dir_all(plugin_dir.join("assets")).unwrap();

        fs::write(
            plugin_dir.join("manifest.json"),
            r#"{
              "schemaVersion": 1,
              "id": "com.demo.hello",
              "name": "测试插件",
              "version": "1.0.0",
              "minHostVersion": "0.1.0",
              "description": "这是一个测试插件",
              "icon": "assets/icon.svg",
              "category": "效率工具",
              "author": { "name": "Alice" },
              "platforms": ["windows", "macos"],
              "entry": { "module": "ui/index.js", "style": "ui/style.css" },
              "permissions": ["storage:self", "ai:register-tools"]
            }"#,
        )
        .unwrap();
        fs::write(plugin_dir.join("ui/index.js"), "export default {};").unwrap();
        fs::write(plugin_dir.join("ui/style.css"), ".x { color: red; }").unwrap();
        fs::write(
            plugin_dir.join("assets/icon.svg"),
            "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 24 24\"></svg>",
        )
        .unwrap();

        let storage = Arc::new(Storage::new(&data_dir).unwrap());
        let vault = Arc::new(SecretVault::new(data_dir.clone()));
        let publisher = PluginPublisher::new(storage, vault, false);

        let prepared = publisher.prepare_package(&plugin_dir, true).unwrap();
        assert!(prepared.ready);
        assert_eq!(prepared.plugin_id, "com.demo.hello");
        assert_eq!(prepared.version, "1.0.0");
        assert_eq!(prepared.file_name, "com.demo.hello-1.0.0.uop");
        assert_eq!(prepared.sha256.len(), 64);
        assert!(prepared.icon_data_url.as_deref().unwrap_or("").starts_with("data:image/svg+xml;base64,"));
        assert!(prepared.has_ai_tools);

        // Export staged .uop and re-prepare from .uop directly
        let exported = tmp.join("exported.uop");
        publisher
            .export_staged_uop(&prepared.staging_id, &exported)
            .unwrap();
        let from_uop = publisher.prepare_package(&exported, false).unwrap();
        assert!(from_uop.ready);
        assert_eq!(from_uop.sha256, prepared.sha256);

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn semver_and_repo_parsers_work() {
        assert!(is_valid_semver("1.0.0"));
        assert!(is_valid_semver("0.2.14-beta.1"));
        assert!(!is_valid_semver("1.0"));
        assert_eq!(
            parse_github_repo("https://github.com/linyanyuan/universal-office-registry.git").unwrap(),
            ("linyanyuan".into(), "universal-office-registry".into())
        );
    }

    #[test]
    fn prepare_skill_draft_builds_valid_package_and_validates_svg() {
        let tmp = std::env::temp_dir().join(format!("uo-skill-draft-test-{}", Uuid::new_v4()));
        let data_dir = tmp.join("data");
        let storage = Arc::new(Storage::new(&data_dir).unwrap());
        let vault = Arc::new(SecretVault::new(data_dir));
        let publisher = PluginPublisher::new(storage, vault, false);

        let draft = SkillDraftInput {
            id: "com.demo.skill.meeting-notes".into(),
            name: "会议复盘助手".into(),
            version: "1.0.0".into(),
            description: "提取会议纪要中的决议与待办".into(),
            category: "会议复盘".into(),
            author_name: Some("Alice".into()),
            skill_name: "会议复盘".into(),
            skill_description: "自动提炼纪要行动项".into(),
            skill_markdown: "# 执行步骤\n1. 提取决议\n2. 列出行动项".into(),
            icon: Some(r#"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10"/></svg>"#.into()),
        };
        let prepared = publisher.prepare_skill_draft(&draft).unwrap();
        assert!(prepared.ready, "checks: {:?}", prepared.checks);
        assert_eq!(prepared.kind, "skill");
        assert_eq!(prepared.plugin_id, "com.demo.skill.meeting-notes");
        assert!(prepared.checks.iter().any(|c| c.id == "skill_check" && c.status == "pass"));
        assert!(prepared
            .icon_data_url
            .as_deref()
            .unwrap_or("")
            .starts_with("data:image/svg+xml;base64,"));

        // Reject unsafe SVG with <script> or on*=
        let mut bad_script = draft.clone();
        bad_script.icon = Some("<svg><script>alert(1)</script></svg>".into());
        assert!(publisher.prepare_skill_draft(&bad_script).is_err());

        let mut bad_handler = draft;
        bad_handler.icon = Some(r#"<svg onload="alert(1)"></svg>"#.into());
        assert!(publisher.prepare_skill_draft(&bad_handler).is_err());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn prepare_theme_draft_builds_valid_package_and_rejects_unsafe_inputs() {
        let tmp = std::env::temp_dir().join(format!("uo-theme-draft-test-{}", Uuid::new_v4()));
        let data_dir = tmp.join("data");
        let storage = Arc::new(Storage::new(&data_dir).unwrap());
        let vault = Arc::new(SecretVault::new(data_dir));
        let publisher = PluginPublisher::new(storage, vault, false);

        let valid_light = r##"{
          "mode": "light",
          "colors": {
            "bgApp": "#F3F5F0",
            "bgSurface": "#FAFBF8",
            "bgSubtle": "#EFF3EC",
            "bgMuted": "#E5EBE1",
            "border": "#D1DACB",
            "textPrimary": "#1F2925",
            "textSecondary": "#4D5C55",
            "textMuted": "#697971",
            "accent": "#2B6B58"
          }
        }"##;

        let draft = ThemeDraftInput {
            id: "com.demo.theme.bamboo".into(),
            name: "竹笺主题".into(),
            name_en: Some("Bamboo".into()),
            version: "1.0.0".into(),
            description: "温润低饱和青竹办公主题".into(),
            category: "浅色护眼".into(),
            author_name: Some("Alice".into()),
            light_palette_json: Some(valid_light.into()),
            dark_palette_json: None,
            preview_swatches: vec!["#F3F5F0".into(), "#FAFBF8".into(), "#2B6B58".into(), "#1F2925".into()],
            icon_svg: Some(r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><circle cx="24" cy="24" r="16" fill="#2B6B58"/></svg>"##.into()),
            assets: Vec::new(),
        };

        let prepared = publisher.prepare_theme_draft(&draft).unwrap();
        assert!(prepared.ready, "checks: {:?}", prepared.checks);
        assert_eq!(prepared.kind, "theme");
        assert_eq!(prepared.plugin_id, "com.demo.theme.bamboo");
        assert!(prepared.permissions.is_empty());
        assert!(prepared.checks.iter().any(|c| c.id == "theme_check" && c.status == "pass"));
        assert!(prepared
            .icon_data_url
            .as_deref()
            .unwrap_or("")
            .starts_with("data:image/svg+xml;base64,"));

        let staged_entry = publisher
            .staged
            .lock()
            .unwrap()
            .get(&prepared.staging_id)
            .cloned()
            .expect("staged entry should exist");
        assert_eq!(staged_entry.icon, "palette");
        assert_eq!(
            staged_entry.preview_swatches,
            vec!["#F3F5F0", "#FAFBF8", "#2B6B58", "#1F2925"]
        );
        let meta = PublishMetadataInput {
            staging_id: prepared.staging_id.clone(),
            name: "竹笺主题".into(),
            name_en: Some("Bamboo".into()),
            tagline: "温润低饱和青竹办公主题".into(),
            description: "温润低饱和青竹办公主题".into(),
            category: "浅色护眼".into(),
            tags: vec!["浅色护眼".into()],
            changelog: "v1.0.0".into(),
            author_name: "Alice".into(),
            author_github: None,
            author_url: None,
            repo_url: None,
            issues_url: None,
            license: Some("MIT".into()),
        };
        let registry_entry = build_registry_entry_json(&staged_entry, &meta, None, None);
        assert_eq!(registry_entry["kind"], "theme");
        assert_eq!(registry_entry["icon"], "palette");
        assert_eq!(
            registry_entry["previewSwatches"],
            json!(["#F3F5F0", "#FAFBF8", "#2B6B58", "#1F2925"])
        );

        // Reject missing both light & dark
        let mut empty_modes = draft.clone();
        empty_modes.light_palette_json = None;
        empty_modes.dark_palette_json = None;
        assert!(publisher.prepare_theme_draft(&empty_modes).is_err());

        // Reject unsafe SVG
        let mut bad_svg = draft.clone();
        bad_svg.icon_svg = Some("<svg><script>alert(1)</script></svg>".into());
        assert!(publisher.prepare_theme_draft(&bad_svg).is_err());

        // Reject unsafe color literal in swatches
        let mut bad_swatches = draft;
        bad_swatches.preview_swatches = vec!["url(https://evil.com)".into(), "#FFFFFF".into()];
        assert!(publisher.prepare_theme_draft(&bad_swatches).is_err());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn prepare_theme_draft_packs_artwork_assets_and_enforces_safety() {
        let tmp = std::env::temp_dir().join(format!("uo-theme-artwork-draft-{}", Uuid::new_v4()));
        let data_dir = tmp.join("data");
        let storage = Arc::new(Storage::new(&data_dir).unwrap());
        let vault = Arc::new(SecretVault::new(data_dir));
        let publisher = PluginPublisher::new(storage, vault, false);

        let palette_with_artwork = r##"{
          "mode": "light",
          "colors": {
            "bgApp": "#F3F5F0",
            "bgSurface": "#FAFBF8",
            "bgSubtle": "#EFF3EC",
            "bgMuted": "#E5EBE1",
            "border": "#D1DACB",
            "textPrimary": "#1F2925",
            "textSecondary": "#4D5C55",
            "textMuted": "#697971",
            "accent": "#2B6B58"
          },
          "artwork": {
            "backgroundImage": "assets/christmas-bg.svg",
            "backgroundFit": "cover",
            "backgroundOpacity": 0.9,
            "surfaceGlassOpacity": 0.82,
            "surfaceBlurPx": 8,
            "decorations": [
              { "slot": "top-right", "image": "assets/pine-bell.svg", "widthPx": 260, "opacity": 0.95, "offsetX": 0, "offsetY": 0 }
            ]
          }
        }"##;

        let safe_svg = r##"<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#2B6B58"/></svg>"##;
        let safe_b64 = BASE64_STANDARD.encode(safe_svg.as_bytes());
        let evil_b64 = BASE64_STANDARD.encode(b"<svg><script>alert(1)</script></svg>");

        let valid_draft = ThemeDraftInput {
            id: "com.demo.theme.xmas".into(),
            name: "圣诞雪松".into(),
            name_en: Some("Christmas Pine".into()),
            version: "1.0.0".into(),
            description: "带氛围插画背景的节日主题".into(),
            category: "节日限定".into(),
            author_name: Some("Alice".into()),
            light_palette_json: Some(palette_with_artwork.into()),
            dark_palette_json: None,
            preview_swatches: vec!["#F3F5F0".into(), "#2B6B58".into()],
            icon_svg: Some(safe_svg.into()),
            assets: vec![
                ThemeDraftAsset {
                    path: "assets/christmas-bg.svg".into(),
                    content_base64: safe_b64.clone(),
                },
                ThemeDraftAsset {
                    path: "assets/pine-bell.svg".into(),
                    content_base64: safe_b64.clone(),
                },
            ],
        };

        let prepared = publisher.prepare_theme_draft(&valid_draft).unwrap();
        assert!(prepared.ready, "checks: {:?}", prepared.checks);
        assert!(prepared.checks.iter().any(|c| c.id == "theme_check" && c.status == "pass"));

        // Reject missing referenced artwork asset
        let mut missing_asset = valid_draft.clone();
        missing_asset.assets.pop();
        assert!(publisher.prepare_theme_draft(&missing_asset).is_err());

        // Reject unsafe SVG inside assets/
        let mut evil_asset = valid_draft.clone();
        evil_asset.assets[1].content_base64 = evil_b64;
        assert!(publisher.prepare_theme_draft(&evil_asset).is_err());

        // Reject duplicate asset path
        let mut dup_asset = valid_draft.clone();
        dup_asset.assets.push(ThemeDraftAsset {
            path: "assets/christmas-bg.svg".into(),
            content_base64: safe_b64.clone(),
        });
        assert!(publisher.prepare_theme_draft(&dup_asset).is_err());

        // Reject collision with assets/icon.svg when icon_svg is provided
        let mut icon_collision = valid_draft.clone();
        icon_collision.assets.push(ThemeDraftAsset {
            path: "assets/icon.svg".into(),
            content_base64: safe_b64,
        });
        assert!(publisher.prepare_theme_draft(&icon_collision).is_err());

        // Reject invalid artwork backgroundImage path
        let mut bad_path = valid_draft;
        bad_path.light_palette_json = Some(
            palette_with_artwork.replace("assets/christmas-bg.svg", "https://evil.example/a.svg"),
        );
        assert!(publisher.prepare_theme_draft(&bad_path).is_err());

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn runtime_sanity_preflight_checks_node_builtins_and_react_warnings() {
        let tmp = std::env::temp_dir().join(format!("uo-runtime-sanity-{}", Uuid::new_v4()));
        let data_dir = tmp.join("data");
        let storage = Arc::new(Storage::new(&data_dir).unwrap());
        let vault = Arc::new(SecretVault::new(data_dir));
        let publisher = PluginPublisher::new(storage, vault, false);

        let build_plugin = |label: &str, js: &str| {
            let dir = tmp.join(label);
            fs::create_dir_all(dir.join("ui")).unwrap();
            fs::write(
                dir.join("manifest.json"),
                r#"{
                  "schemaVersion": 1,
                  "id": "com.demo.sanity",
                  "name": "Sanity",
                  "version": "1.0.0",
                  "description": "test",
                  "platforms": ["windows"],
                  "entry": { "module": "ui/index.js" },
                  "permissions": []
                }"#,
            )
            .unwrap();
            fs::write(dir.join("ui/index.js"), js).unwrap();
            publisher.prepare_package(&dir, true).unwrap()
        };

        let empty = build_plugin("empty", "   ");
        assert!(!empty.ready);
        assert!(empty
            .checks
            .iter()
            .any(|c| c.id == "runtime_sanity" && c.status == "fail"));

        let node_fs = build_plugin("node-fs", "import fs from \"node:fs\"; export function activate() {}");
        assert!(!node_fs.ready);
        assert!(node_fs
            .checks
            .iter()
            .any(|c| c.id == "runtime_sanity" && c.status == "fail" && c.detail.contains("node:fs")));

        let react_bundle = build_plugin(
            "react-bundle",
            "const x = __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED; export function activate() { return x; }",
        );
        assert!(react_bundle.ready);
        assert!(react_bundle
            .checks
            .iter()
            .any(|c| c.id == "runtime_sanity" && c.status == "warn"));

        let clean = build_plugin("clean", "export default { activate() {} };");
        assert!(clean.ready);
        assert!(clean
            .checks
            .iter()
            .any(|c| c.id == "runtime_sanity" && c.status == "pass"));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[test]
    fn gateway_endpoint_and_market_api_url_validation() {
        assert_eq!(
            derive_gateway_endpoint("https://market.moyanlin.cn", "/v1/unpublish")
                .unwrap()
                .as_str(),
            "https://market.moyanlin.cn/v1/unpublish"
        );
        assert_eq!(
            derive_gateway_endpoint("https://market.moyanlin.cn/v1/submit", "/v1/unpublish")
                .unwrap()
                .as_str(),
            "https://market.moyanlin.cn/v1/unpublish"
        );
        assert_eq!(
            build_market_api_url("https://market.moyanlin.cn/v1/submit", "/v1/stats?pluginId=a")
                .unwrap()
                .as_str(),
            "https://market.moyanlin.cn/v1/stats?pluginId=a"
        );
        assert!(build_market_api_url("http://evil.example.com", "/v1/stats").is_err());
        assert!(build_market_api_url("https://market.moyanlin.cn", "/api/other").is_err());
        assert!(build_market_api_url("https://market.moyanlin.cn", "/v1/../secret").is_err());
    }

    fn spawn_mock_http_server(
        routes: Vec<(String, String, u16, String)>,
    ) -> (String, std::thread::JoinHandle<Vec<(String, String, String, String)>>) {
        use std::io::{Read as _, Write as _};
        use std::net::TcpListener;

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind mock server");
        let port = listener.local_addr().unwrap().port();
        let base_url = format!("http://127.0.0.1:{port}");
        let expected_count = routes.len();

        let handle = std::thread::spawn(move || {
            let mut recorded = Vec::new();
            for _ in 0..expected_count {
                let (mut stream, _) = listener.accept().expect("accept");
                let mut buf = Vec::new();
                let mut chunk = [0u8; 4096];
                let mut header_end = None;
                let mut content_len = 0usize;

                loop {
                    let n = stream.read(&mut chunk).unwrap_or(0);
                    if n == 0 {
                        break;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                    if header_end.is_none() {
                        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                            header_end = Some(pos + 4);
                            let hdr = String::from_utf8_lossy(&buf[..pos]);
                            for line in hdr.lines().skip(1) {
                                if let Some((k, v)) = line.split_once(':') {
                                    if k.trim().eq_ignore_ascii_case("content-length") {
                                        content_len = v.trim().parse().unwrap_or(0);
                                    }
                                }
                            }
                        }
                    }
                    if let Some(hend) = header_end {
                        if buf.len() >= hend + content_len {
                            break;
                        }
                    }
                }

                let hend = header_end.unwrap_or(buf.len());
                let header_text = String::from_utf8_lossy(&buf[..hend]).to_string();
                let body_text = String::from_utf8_lossy(&buf[hend..]).to_string();
                let first_line = header_text.lines().next().unwrap_or("");
                let mut parts = first_line.split_whitespace();
                let method = parts.next().unwrap_or("").to_string();
                let path = parts.next().unwrap_or("").to_string();
                let auth = header_text
                    .lines()
                    .find_map(|l| {
                        let (k, v) = l.split_once(':')?;
                        if k.trim().eq_ignore_ascii_case("authorization") {
                            Some(v.trim().to_string())
                        } else {
                            None
                        }
                    })
                    .unwrap_or_default();

                recorded.push((method.clone(), path.clone(), auth, body_text));

                let (status, resp_body) = routes
                    .iter()
                    .find(|(m, p, _, _)| m == &method && p == &path)
                    .map(|(_, _, s, b)| (*s, b.clone()))
                    .unwrap_or((404, r#"{"ok":false,"error":"not found"}"#.to_string()));

                let response = format!(
                    "HTTP/1.1 {status} OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{resp_body}",
                    resp_body.len()
                );
                let _ = stream.write_all(response.as_bytes());
                let _ = stream.flush();
            }
            recorded
        });

        (base_url, handle)
    }

    #[tokio::test]
    async fn submission_status_withdraw_and_admin_moderation_flow() {
        let tmp = std::env::temp_dir().join(format!("uo-admin-flow-{}", Uuid::new_v4()));
        let data_dir = tmp.join("data");
        let storage = Arc::new(Storage::new(&data_dir).unwrap());
        let vault = Arc::new(SecretVault::new(data_dir));
        let publisher = PluginPublisher::new(storage, vault, false);

        // No managed plugins -> empty list without hitting network.
        assert!(publisher
            .fetch_submission_statuses("http://127.0.0.1:9")
            .await
            .unwrap()
            .is_empty());
        assert!(!publisher.admin_status().unwrap().configured);

        // Invalid moderation action rejected before network call.
        assert!(matches!(
            publisher
                .admin_moderate("http://127.0.0.1:9", "com.demo.a", "drop_db", None, None)
                .await
                .unwrap_err(),
            AppError::Validation(_)
        ));

        let (base_url, server) = spawn_mock_http_server(vec![
            (
                "POST".into(),
                "/v1/submissions/status".into(),
                200,
                r#"{"ok":true,"statuses":[{"pluginId":"com.demo.a","status":"pending_review","prNumber":12,"prUrl":"https://github.com/x/y/pull/12","feedback":null,"healthStatus":"healthy","updatedAt":1700000000000}]}"#.into(),
            ),
            (
                "POST".into(),
                "/v1/submissions/withdraw".into(),
                200,
                r#"{"ok":true,"pluginId":"com.demo.a","status":"withdrawn","releasedId":false,"message":"已撤回"}"#.into(),
            ),
            (
                "POST".into(),
                "/v1/admin/verify".into(),
                401,
                r#"{"ok":false,"error":"bad token"}"#.into(),
            ),
        ]);

        // Seed managed plugin + manageToken bound to this mock gateway origin.
        publisher
            .write_secret(&manage_token_key("com.demo.a"), "mgr-secret-1")
            .unwrap();
        publisher
            .upsert_managed_plugin_record(ManagedPluginRecord {
                plugin_id: "com.demo.a".into(),
                name: Some("Demo A".into()),
                version: Some("1.0.0".into()),
                kind: Some("plugin".into()),
                published_at: 1000,
                gateway_url: Some(base_url.clone()),
                channel: Some("gateway".into()),
                pr_url: None,
            })
            .unwrap();

        let statuses = publisher.fetch_submission_statuses(&base_url).await.unwrap();
        assert_eq!(statuses.len(), 1);
        assert_eq!(statuses[0].plugin_id, "com.demo.a");
        assert_eq!(statuses[0].status, "pending_review");
        assert_eq!(statuses[0].updated_at, Some(1700000000000));
        assert_eq!(statuses[0].pr_number, Some(12));

        let withdrawn = publisher
            .withdraw_submission(&base_url, "com.demo.a")
            .await
            .unwrap();
        assert!(withdrawn.ok);
        assert_eq!(withdrawn.status, "withdrawn");
        assert!(!withdrawn.released_id);
        assert!(publisher
            .read_secret(&manage_token_key("com.demo.a"))
            .unwrap()
            .is_some());

        // Failed admin verify MUST NOT persist token.
        let bad_verify = publisher.admin_set_token(&base_url, "wrong-tok").await;
        assert!(matches!(bad_verify, Err(AppError::Auth(_))));
        assert!(!publisher.admin_status().unwrap().configured);

        let recorded = server.join().unwrap();
        assert_eq!(recorded.len(), 3);
        assert!(recorded[0].3.contains("mgr-secret-1"));
        assert!(recorded[1].3.contains("mgr-secret-1"));
        assert_eq!(recorded[2].2, "Bearer wrong-tok");

        // Valid admin verify, queue fetch, moderate, clear.
        let (base_url2, server2) = spawn_mock_http_server(vec![
            ("POST".into(), "/v1/admin/verify".into(), 200, r#"{"ok":true}"#.into()),
            (
                "GET".into(),
                "/v1/admin/queue".into(),
                200,
                r#"{"ok":true,"pending":[{"pluginId":"com.demo.a","name":"Demo A","version":"1.0.0","kind":"plugin","author":"Alice","status":"pending_review","prNumber":12,"updatedAt":1700000000000}],"yanked":[]}"#.into(),
            ),
            (
                "POST".into(),
                "/v1/admin/moderate".into(),
                200,
                r#"{"ok":true,"pluginId":"com.demo.a","action":"approve","status":"approved","message":"已通过"}"#.into(),
            ),
        ]);

        assert!(publisher.admin_set_token(&base_url2, "good-adm").await.unwrap().configured);
        assert!(publisher.admin_status().unwrap().configured);
        let stored_raw = publisher.read_secret(VAULT_ADMIN_TOKEN_KEY).unwrap().unwrap();
        let stored_json: JsonValue = serde_json::from_str(&stored_raw).unwrap();
        assert_eq!(stored_json.get("origin").and_then(|v| v.as_str()), Some(base_url2.as_str()));
        assert_eq!(stored_json.get("token").and_then(|v| v.as_str()), Some("good-adm"));

        // Mismatched origin must be blocked before hitting network.
        let mismatch_err = publisher
            .admin_list_queue("https://other-gateway.example.com")
            .await
            .unwrap_err();
        assert!(matches!(mismatch_err, AppError::Auth(_)));
        assert!(mismatch_err.to_string().contains("绑定于其他市场网关"));

        let mismatch_mod = publisher
            .admin_moderate("https://other-gateway.example.com", "com.demo.a", "approve", None, None)
            .await
            .unwrap_err();
        assert!(matches!(mismatch_mod, AppError::Auth(_)));
        assert!(mismatch_mod.to_string().contains("绑定于其他市场网关"));

        let queue = publisher.admin_list_queue(&base_url2).await.unwrap();
        assert_eq!(queue.pending.len(), 1);
        assert_eq!(queue.pending[0].plugin_id, "com.demo.a");
        assert_eq!(queue.pending[0].status, "pending_review");
        assert_eq!(queue.pending[0].updated_at, Some(1700000000000));

        let mod_res = publisher
            .admin_moderate(&base_url2, "com.demo.a", "approve", Some("LGTM"), Some(12))
            .await
            .unwrap();
        assert!(mod_res.ok);
        assert_eq!(mod_res.status, "approved");

        assert!(!publisher.admin_clear_token().unwrap().configured);
        assert!(publisher.admin_list_queue(&base_url2).await.is_err());

        let recorded2 = server2.join().unwrap();
        assert_eq!(recorded2[0].2, "Bearer good-adm");
        assert_eq!(recorded2[1].2, "Bearer good-adm");
        assert_eq!(recorded2[2].2, "Bearer good-adm");
        assert!(recorded2[2].3.contains("\"action\":\"approve\""));
        assert!(recorded2[2].3.contains("\"prNumber\":12"));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn gateway_origin_binding_legacy_token_chunking_and_withdraw_cleanup() {
        use std::io::{Read as _, Write as _};
        use std::net::TcpListener;

        assert_eq!(
            normalize_gateway_origin("HTTPS://MARKET.UniversalOffice.CC:443/v1/submit?foo=1").unwrap(),
            "https://market.universaloffice.cc"
        );
        assert_eq!(
            normalize_gateway_origin("http://127.0.0.1:8787/api/v1/submit").unwrap(),
            "http://127.0.0.1:8787"
        );
        assert!(normalize_gateway_origin("ftp://example.com/v1").is_err());
        assert!(managed_record_matches_origin(None, DEFAULT_MARKETPLACE_GATEWAY_ORIGIN));
        assert!(!managed_record_matches_origin(None, "http://127.0.0.1:8787"));
        assert!(managed_record_matches_origin(
            Some("https://market.universaloffice.cc/v1/submit"),
            "https://market.universaloffice.cc"
        ));
        assert!(!managed_record_matches_origin(
            Some("https://other.example.com/v1/submit"),
            "https://market.universaloffice.cc"
        ));

        let tmp = std::env::temp_dir().join(format!("uo-origin-chunk-{}", Uuid::new_v4()));
        let data_dir = tmp.join("data");
        let storage = Arc::new(Storage::new(&data_dir).unwrap());
        let vault = Arc::new(SecretVault::new(data_dir));
        let publisher = PluginPublisher::new(storage, vault, false);

        // Legacy plaintext admin token only matches default official gateway origin.
        publisher
            .write_secret(VAULT_ADMIN_TOKEN_KEY, "legacy-plain-admin")
            .unwrap();
        assert!(publisher.admin_status().unwrap().configured);
        let parsed_legacy = publisher.read_admin_token().unwrap().unwrap();
        assert_eq!(parsed_legacy.origin, DEFAULT_MARKETPLACE_GATEWAY_ORIGIN);
        assert_eq!(parsed_legacy.token, "legacy-plain-admin");
        let legacy_err = publisher
            .admin_list_queue("http://127.0.0.1:9")
            .await
            .unwrap_err();
        assert!(matches!(legacy_err, AppError::Auth(_)));
        assert!(legacy_err.to_string().contains("绑定于其他市场网关"));

        // Dynamic server verifying chunked POST /v1/submissions/status (25 + 5 = 30)
        // and excluding None / mismatched-origin records.
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let port = listener.local_addr().unwrap().port();
        let base_url = format!("http://127.0.0.1:{port}");

        // 1 legacy (None) + 1 other origin + 30 matching origin
        publisher
            .write_secret(&manage_token_key("com.legacy.none"), "tok-legacy")
            .unwrap();
        publisher
            .upsert_managed_plugin_record(ManagedPluginRecord {
                plugin_id: "com.legacy.none".into(),
                name: None,
                version: None,
                kind: None,
                published_at: 1,
                gateway_url: None,
                channel: None,
                pr_url: None,
            })
            .unwrap();
        publisher
            .write_secret(&manage_token_key("com.other.gw"), "tok-other")
            .unwrap();
        publisher
            .upsert_managed_plugin_record(ManagedPluginRecord {
                plugin_id: "com.other.gw".into(),
                name: None,
                version: None,
                kind: None,
                published_at: 2,
                gateway_url: Some("https://other.example.com/v1/submit".into()),
                channel: Some("gateway".into()),
                pr_url: None,
            })
            .unwrap();
        for i in 0..30 {
            let pid = format!("com.batch.p{i:02}");
            publisher
                .write_secret(&manage_token_key(&pid), &format!("tok-{i}"))
                .unwrap();
            publisher
                .upsert_managed_plugin_record(ManagedPluginRecord {
                    plugin_id: pid,
                    name: None,
                    version: None,
                    kind: None,
                    published_at: 100 + i as i64,
                    gateway_url: Some(format!("{base_url}/v1/submit")),
                    channel: Some("gateway".into()),
                    pr_url: None,
                })
                .unwrap();
        }

        let handle = std::thread::spawn(move || {
            let mut batch_sizes = Vec::new();
            for _ in 0..2 {
                let (mut stream, _) = listener.accept().unwrap();
                let mut buf = Vec::new();
                let mut chunk = [0u8; 4096];
                let mut header_end = None;
                let mut content_len = 0usize;
                loop {
                    let n = stream.read(&mut chunk).unwrap_or(0);
                    if n == 0 {
                        break;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                    if header_end.is_none() {
                        if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                            header_end = Some(pos + 4);
                            let hdr = String::from_utf8_lossy(&buf[..pos]);
                            for line in hdr.lines().skip(1) {
                                if let Some((k, v)) = line.split_once(':') {
                                    if k.trim().eq_ignore_ascii_case("content-length") {
                                        content_len = v.trim().parse().unwrap_or(0);
                                    }
                                }
                            }
                        }
                    }
                    if let Some(hend) = header_end {
                        if buf.len() >= hend + content_len {
                            break;
                        }
                    }
                }
                let hend = header_end.unwrap_or(buf.len());
                let body: JsonValue = serde_json::from_slice(&buf[hend..]).unwrap();
                let items = body.get("items").and_then(|v| v.as_array()).unwrap();
                batch_sizes.push(items.len());
                let statuses: Vec<JsonValue> = items
                    .iter()
                    .map(|it| {
                        let pid = it.get("pluginId").and_then(|v| v.as_str()).unwrap();
                        assert_ne!(pid, "com.legacy.none");
                        assert_ne!(pid, "com.other.gw");
                        json!({
                            "pluginId": pid,
                            "status": "pending_review",
                            "updatedAt": 1700000000000i64,
                        })
                    })
                    .collect();
                let resp_body = json!({ "ok": true, "statuses": statuses }).to_string();
                let response = format!(
                    "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{resp_body}",
                    resp_body.len()
                );
                let _ = stream.write_all(response.as_bytes());
                let _ = stream.flush();
            }
            batch_sizes
        });

        let statuses = publisher.fetch_submission_statuses(&base_url).await.unwrap();
        assert_eq!(statuses.len(), 30);
        let batch_sizes = handle.join().unwrap();
        assert_eq!(batch_sizes, vec![25, 5]);

        // Withdraw with releasedId: true deletes local manageToken and managed record.
        let (withdraw_url, withdraw_server) = spawn_mock_http_server(vec![(
            "POST".into(),
            "/v1/submissions/withdraw".into(),
            200,
            r#"{"ok":true,"pluginId":"com.batch.p00","status":"withdrawn","releasedId":true,"message":"已释放"}"#.into(),
        )]);
        let withdrawn = publisher
            .withdraw_submission(&withdraw_url, "com.batch.p00")
            .await
            .unwrap();
        withdraw_server.join().unwrap();
        assert!(withdrawn.released_id);
        assert!(publisher
            .read_secret(&manage_token_key("com.batch.p00"))
            .unwrap()
            .is_none());
        assert!(!publisher
            .list_managed_plugins()
            .unwrap()
            .iter()
            .any(|p| p.plugin_id == "com.batch.p00"));

        let _ = fs::remove_dir_all(&tmp);
    }

    #[tokio::test]
    async fn github_channel_managed_record_roundtrips_without_gateway_token() {
        let tmp = std::env::temp_dir().join(format!(
            "uoffice-publish-gh-managed-{}",
            Uuid::new_v4()
        ));
        let data_dir = tmp.join("data");
        let storage = Arc::new(Storage::new(&data_dir).unwrap());
        let vault = Arc::new(SecretVault::new(data_dir));
        let publisher = PluginPublisher::new(storage, vault, false);

        publisher
            .upsert_managed_plugin_record(ManagedPluginRecord {
                plugin_id: "com.community.gh-demo".into(),
                name: Some("GitHub Demo".into()),
                version: Some("0.1.0".into()),
                kind: Some("plugin".into()),
                published_at: 1700000001000,
                gateway_url: None,
                channel: Some("github".into()),
                pr_url: Some("https://github.com/linyanyuan/universal-office-registry/pull/42".into()),
            })
            .unwrap();

        let listed = publisher.list_managed_plugins().unwrap();
        assert_eq!(listed.len(), 1);
        assert_eq!(listed[0].plugin_id, "com.community.gh-demo");
        assert_eq!(listed[0].channel.as_deref(), Some("github"));
        assert_eq!(
            listed[0].pr_url.as_deref(),
            Some("https://github.com/linyanyuan/universal-office-registry/pull/42")
        );
        assert!(!listed[0].has_manage_token);

        // No manageToken means fetch_submission_statuses skips cleanly without hitting network.
        let statuses = publisher
            .fetch_submission_statuses("https://market.universaloffice.cc")
            .await
            .unwrap();
        assert!(statuses.is_empty());

        let _ = fs::remove_dir_all(&tmp);
    }
}
