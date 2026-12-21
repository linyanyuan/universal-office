use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{Cursor, Read};
use std::path::{Component, Path, PathBuf};
use std::sync::{Arc, Mutex};

use chrono::Utc;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use sha2::{Digest, Sha256};
use uuid::Uuid;
use zip::ZipArchive;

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
        })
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
