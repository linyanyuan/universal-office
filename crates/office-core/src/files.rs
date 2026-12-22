use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::error::{AppError, AppResult};
use crate::storage::validate_plugin_id;

const DROPPED_PATH_TTL: Duration = Duration::from_secs(60);

fn normalize_dropped_path_key(path: &Path) -> String {
    let resolved = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let mut text = resolved.to_string_lossy().replace('\\', "/");
    if let Some(stripped) = text.strip_prefix("//?/") {
        text = stripped.to_string();
    }
    #[cfg(target_os = "windows")]
    {
        text = text.to_ascii_lowercase();
    }
    text
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct OpenedFileHandle {
    pub handle_id: String,
    pub name: String,
    pub extension: String,
}

#[derive(Debug, Clone)]
struct RegisteredFile {
    plugin_id: String,
    path: PathBuf,
}

#[derive(Debug, Default)]
pub struct FileRegistry {
    handles: Mutex<HashMap<String, RegisteredFile>>,
    dropped_paths: Mutex<HashMap<String, Instant>>,
}

impl FileRegistry {
    pub fn new() -> Self {
        Self {
            handles: Mutex::new(HashMap::new()),
            dropped_paths: Mutex::new(HashMap::new()),
        }
    }

    pub fn register_dropped_paths(&self, paths: &[PathBuf]) -> AppResult<()> {
        let now = Instant::now();
        let mut map = self
            .dropped_paths
            .lock()
            .map_err(|_| AppError::Internal("FileRegistry dropped_paths lock poisoned".into()))?;
        map.retain(|_, ts| now.saturating_duration_since(*ts) <= DROPPED_PATH_TTL);
        for path in paths {
            map.insert(normalize_dropped_path_key(path), now);
        }
        Ok(())
    }

    pub fn is_dropped_path_allowed(&self, path: &Path) -> AppResult<bool> {
        let now = Instant::now();
        let key = normalize_dropped_path_key(path);
        let mut map = self
            .dropped_paths
            .lock()
            .map_err(|_| AppError::Internal("FileRegistry dropped_paths lock poisoned".into()))?;
        map.retain(|_, ts| now.saturating_duration_since(*ts) <= DROPPED_PATH_TTL);
        Ok(map.contains_key(&key))
    }

    pub fn register_file(&self, plugin_id: &str, path: PathBuf) -> AppResult<OpenedFileHandle> {
        validate_plugin_id(plugin_id)?;

        let name = path
            .file_name()
            .and_then(|n| n.to_str())
            .ok_or_else(|| AppError::Validation("File path has no valid file name".into()))?
            .to_string();

        let extension = path
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| format!(".{}", e.to_ascii_lowercase()))
            .unwrap_or_default();

        let handle_id = Uuid::new_v4().to_string();
        let mut map = self
            .handles
            .lock()
            .map_err(|_| AppError::Internal("FileRegistry lock poisoned".into()))?;

        map.insert(
            handle_id.clone(),
            RegisteredFile {
                plugin_id: plugin_id.to_string(),
                path,
            },
        );

        Ok(OpenedFileHandle {
            handle_id,
            name,
            extension,
        })
    }

    pub fn read_binary(&self, plugin_id: &str, handle_id: &str) -> AppResult<Vec<u8>> {
        let path = self.resolve_owned_path(plugin_id, handle_id)?;
        let bytes = fs::read(&path)?;
        Ok(bytes)
    }

    pub fn write_binary(&self, plugin_id: &str, handle_id: &str, data: &[u8]) -> AppResult<()> {
        let path = self.resolve_owned_path(plugin_id, handle_id)?;
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent)?;
            }
        }
        fs::write(&path, data)?;
        Ok(())
    }

    pub fn revoke_plugin_handles(&self, plugin_id: &str) -> AppResult<()> {
        let mut map = self
            .handles
            .lock()
            .map_err(|_| AppError::Internal("FileRegistry lock poisoned".into()))?;
        map.retain(|_, entry| entry.plugin_id != plugin_id);
        Ok(())
    }

    fn resolve_owned_path(&self, plugin_id: &str, handle_id: &str) -> AppResult<PathBuf> {
        validate_plugin_id(plugin_id)?;
        let map = self
            .handles
            .lock()
            .map_err(|_| AppError::Internal("FileRegistry lock poisoned".into()))?;
        let entry = map
            .get(handle_id)
            .ok_or_else(|| AppError::NotFound(format!("File handle not found: {handle_id}")))?;
        if entry.plugin_id != plugin_id {
            return Err(AppError::PermissionDenied(format!(
                "File handle {handle_id} does not belong to plugin {plugin_id}"
            )));
        }
        Ok(entry.path.clone())
    }
}
