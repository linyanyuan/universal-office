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
use crate::llm_proxy::build_http_client;
use crate::plugin_mgr::PluginManifest;
use crate::secret_vault::SecretVault;
use crate::storage::{validate_plugin_id, Storage};

pub const DEFAULT_UPSTREAM_REGISTRY_REPO: &str = "linyanyuan/universal-office-registry";
const MAX_PUBLISH_UOP_BYTES: usize = 15 * 1024 * 1024;
const MAX_ICON_BYTES: usize = 512 * 1024;
const KEYRING_SERVICE: &str = "com.uoffice.desktop";
const KEYRING_GITHUB_ACCOUNT: &str = "marketplace:publish_github_token";
const VAULT_GITHUB_KEY: &str = "marketplace:publish_github_token";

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
    pub source_kind: String, // "dir" | "uop"
    pub source_path: String,
    pub file_name: String,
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

        let parsed = Url::parse(trimmed)
            .map_err(|e| AppError::Validation(format!("投稿网关 URL 格式无效: {e}")))?;
        if parsed.scheme() != "https"
            && !(parsed.scheme() == "http"
                && matches!(parsed.host_str(), Some("localhost" | "127.0.0.1")))
        {
            return Err(AppError::Validation(
                "投稿网关仅支持 https://（或本地调试 http://localhost）".into(),
            ));
        }

        let entry = self.get_staged_entry(&meta.staging_id)?;
        let uop_bytes = fs::read(&entry.uop_path)?;
        if uop_bytes.len() > MAX_PUBLISH_UOP_BYTES {
            return Err(AppError::Validation(format!(
                "插件包体积超过 {} MB 上限",
                MAX_PUBLISH_UOP_BYTES / (1024 * 1024)
            )));
        }

        let registry_entry = build_registry_entry_json(&entry, meta, None, None);
        let payload = json!({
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

        let client = build_http_client(Some(90), None)?;
        let resp = client
            .post(parsed)
            .header("Accept", "application/json")
            .json(&payload)
            .send()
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
            let reason = parsed_body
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
                });
            return Err(AppError::Network(format!("投稿网关拒绝请求：{reason}")));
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

        let pr_url = parsed_body
            .get("prUrl")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());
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
        })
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

        Ok(PublishSubmitResult {
            channel: "github".into(),
            submission_id: pr_number,
            pr_url,
            branch_name: Some(branch_name),
            plugin_id: entry.plugin_id,
            version: entry.version,
            sha256: entry.sha256,
            message: "已自动提交 Pull Request 到官方插件市场仓库，审核合并后即对全部用户生效".into(),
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

        for subdir in ["ui", "skills", "assets"] {
            let sub = dir_path.join(subdir);
            if sub.is_dir() {
                collect_dir_files_safe(&canonical_dir, &sub, &mut files_to_pack)?;
            }
        }

        // Ensure entry.module exists and is packed
        let entry_rel = sanitize_relative_path(&manifest.entry.module)?;
        let entry_abs = dir_path.join(&entry_rel);
        if !entry_abs.is_file() {
            return Err(AppError::Plugin(format!(
                "未找到已构建的入口文件 '{}'，请先在插件目录运行 npm run build（或让 AI 构建产物）",
                manifest.entry.module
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
        if let Some(ref style) = manifest.entry.style {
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
            if !entry.is_dir() {
                file_names.insert(entry.name().replace('\\', "/"));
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

        // Check 2: Entry file & size limit
        let entry_norm = manifest
            .entry
            .module
            .trim()
            .trim_start_matches("./")
            .trim_start_matches('/')
            .replace('\\', "/");
        let entry_exists = file_names.contains(&entry_norm);
        let style_norm = manifest
            .entry
            .style
            .as_deref()
            .map(|s| s.trim().trim_start_matches("./").trim_start_matches('/').replace('\\', "/"))
            .filter(|s| !s.is_empty());
        let style_ok = style_norm.as_deref().map(|s| file_names.contains(s)).unwrap_or(true);
        let size_ok = bytes.len() <= MAX_PUBLISH_UOP_BYTES;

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
            if !entry_exists {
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

        // Check 3: Icon resolution & preview extraction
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
            .unwrap_or_else(|| "puzzle".to_string());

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
            .unwrap_or_else(|| "效率工具".into());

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
                        "puzzle".into()
                    } else {
                        raw_icon.clone()
                    },
                    icon_bytes,
                    icon_ext,
                },
            );
        }

        Ok(PreparedPublishPackage {
            staging_id,
            source_kind: source_kind.to_string(),
            source_path: source_path.to_string_lossy().into_owned(),
            file_name,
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

    fn write_github_token(&self, token: &str) -> AppResult<()> {
        #[cfg(not(target_os = "android"))]
        if self.use_os_keyring {
            match keyring::Entry::new(KEYRING_SERVICE, KEYRING_GITHUB_ACCOUNT) {
                Ok(entry) => match entry.set_password(token) {
                    Ok(()) => {
                        let _ = self.secret_vault.delete(VAULT_GITHUB_KEY);
                        return Ok(());
                    }
                    Err(err) => {
                        warn!(%err, "OS keyring set failed for GitHub token; falling back to SecretVault");
                    }
                },
                Err(err) => {
                    warn!(%err, "OS keyring init failed for GitHub token; falling back to SecretVault");
                }
            }
        }
        self.secret_vault.set(VAULT_GITHUB_KEY, token)
    }

    fn read_github_token(&self) -> AppResult<Option<String>> {
        #[cfg(not(target_os = "android"))]
        if self.use_os_keyring {
            if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, KEYRING_GITHUB_ACCOUNT) {
                if let Ok(secret) = entry.get_password() {
                    if !secret.trim().is_empty() {
                        return Ok(Some(secret));
                    }
                }
            }
        }
        let val = self.secret_vault.get(VAULT_GITHUB_KEY)?;
        Ok(val.filter(|s| !s.trim().is_empty()))
    }

    fn delete_github_token(&self) -> AppResult<()> {
        #[cfg(not(target_os = "android"))]
        if self.use_os_keyring {
            if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, KEYRING_GITHUB_ACCOUNT) {
                let _ = entry.delete_credential();
            }
        }
        self.secret_vault.delete(VAULT_GITHUB_KEY)
    }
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
    let mut file = archive.by_name(name).ok()?;
    let mut s = String::new();
    file.read_to_string(&mut s).ok()?;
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
            Component::Normal(seg) => clean.push(seg),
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
}
