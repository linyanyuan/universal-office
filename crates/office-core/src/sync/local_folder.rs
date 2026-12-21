use std::fs::{self, File};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::time::{Instant, UNIX_EPOCH};

use uuid::Uuid;

use crate::error::{AppError, AppResult};
use crate::sync::notes_codec::sha256_hex;
use crate::sync::{LocalFolderSyncConfig, SyncTestResult};

pub const SYNC_META_DIR: &str = ".uoffice-sync";

#[derive(Debug, Clone)]
pub struct ScannedMarkdownFile {
    pub rel_path: String,
    pub content: String,
    pub mtime_ms: i64,
}

#[derive(Debug, Clone)]
pub struct LocalFolderAdapter {
    root: PathBuf,
    export_readable_markdown: bool,
}

impl LocalFolderAdapter {
    pub fn new(config: &LocalFolderSyncConfig) -> AppResult<Self> {
        let trimmed = config.path.trim();
        if trimmed.is_empty() {
            return Err(AppError::Validation("本地同步目录路径不能为空".into()));
        }
        if trimmed.contains('\0') {
            return Err(AppError::Validation("本地同步目录路径包含非法字符".into()));
        }
        let root = PathBuf::from(trimmed);
        if root.exists() && root.is_file() {
            return Err(AppError::Validation(
                "本地同步路径已存在且是一个文件，请选择文件夹".into(),
            ));
        }

        Ok(Self {
            root,
            export_readable_markdown: config.export_readable_markdown,
        })
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn export_readable_markdown(&self) -> bool {
        self.export_readable_markdown
    }

    fn resolve_safe_path(&self, rel_path: &str) -> AppResult<PathBuf> {
        let normalized = rel_path.trim().replace('\\', "/");
        let candidate = Path::new(&normalized);
        if candidate.is_absolute() {
            return Err(AppError::PathTraversal(format!(
                "不允许在同步目录中使用绝对路径: {rel_path}"
            )));
        }

        let mut out = self.root.clone();
        for comp in candidate.components() {
            match comp {
                Component::Normal(part) => out.push(part),
                Component::CurDir => {}
                Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                    return Err(AppError::PathTraversal(format!(
                        "同步路径存在越界跳转: {rel_path}"
                    )));
                }
            }
        }
        Ok(out)
    }

    pub fn test_connection(&self) -> AppResult<SyncTestResult> {
        let started = Instant::now();
        fs::create_dir_all(&self.root)
            .map_err(|e| AppError::PermissionDenied(format!("无法创建或访问本地同步目录: {e}")))?;

        let probe_path = self.root.join(format!(".uoffice_sync_probe_{}", Uuid::new_v4()));
        atomic_write(&probe_path, b"uoffice-sync-probe")
            .map_err(|e| AppError::PermissionDenied(format!("本地同步目录不可写: {e}")))?;
        let _ = fs::remove_file(&probe_path);

        Ok(SyncTestResult {
            ok: true,
            latency_ms: started.elapsed().as_millis() as u64,
            message: format!("本地同步目录可正常读写：{}", self.root.display()),
        })
    }

    pub fn get_bytes(&self, rel_path: &str) -> AppResult<Option<Vec<u8>>> {
        let target = self.resolve_safe_path(rel_path)?;
        if !target.exists() {
            return Ok(None);
        }
        let bytes = fs::read(&target)?;
        Ok(Some(bytes))
    }

    pub fn put_bytes(&self, rel_path: &str, data: &[u8]) -> AppResult<Option<String>> {
        fs::create_dir_all(&self.root)?;
        let target = self.resolve_safe_path(rel_path)?;
        atomic_write(&target, data)?;
        Ok(Some(sha256_hex(data)))
    }

    pub fn delete(&self, rel_path: &str) -> AppResult<()> {
        let target = self.resolve_safe_path(rel_path)?;
        if target.exists() && target.is_file() {
            fs::remove_file(&target)?;
            self.prune_empty_parents(target.parent());
        }
        Ok(())
    }

    fn prune_empty_parents(&self, mut dir: Option<&Path>) {
        while let Some(cur) = dir {
            if cur == self.root {
                break;
            }
            // Never remove .uoffice-sync root directory.
            if cur.file_name().and_then(|n| n.to_str()) == Some(SYNC_META_DIR) {
                break;
            }
            let is_empty = fs::read_dir(cur)
                .map(|mut it| it.next().is_none())
                .unwrap_or(false);
            if is_empty {
                let _ = fs::remove_dir(cur);
                dir = cur.parent();
            } else {
                break;
            }
        }
    }

    /// Scans all readable `.md` files in the local sync root (excluding `.uoffice-sync` and hidden directories).
    pub fn scan_markdown_files(&self) -> AppResult<Vec<ScannedMarkdownFile>> {
        if !self.root.exists() {
            return Ok(Vec::new());
        }
        let mut results = Vec::new();
        self.walk_md_dir(&self.root, &mut results)?;
        results.sort_by(|a, b| a.rel_path.cmp(&b.rel_path));
        Ok(results)
    }

    fn walk_md_dir(&self, current: &Path, out: &mut Vec<ScannedMarkdownFile>) -> AppResult<()> {
        for entry in fs::read_dir(current)? {
            let entry = entry?;
            let name = entry.file_name();
            let name_str = name.to_string_lossy();
            if name_str == SYNC_META_DIR || name_str.starts_with('.') {
                continue;
            }

            let file_type = entry.file_type()?;
            if file_type.is_symlink() {
                continue;
            }

            let path = entry.path();
            if file_type.is_dir() {
                self.walk_md_dir(&path, out)?;
            } else if file_type.is_file() {
                let is_md = path
                    .extension()
                    .and_then(|e| e.to_str())
                    .map(|e| e.eq_ignore_ascii_case("md"))
                    .unwrap_or(false);
                if !is_md {
                    continue;
                }

                let rel_path = path
                    .strip_prefix(&self.root)
                    .unwrap_or(&path)
                    .to_string_lossy()
                    .replace('\\', "/");

                let Ok(content) = fs::read_to_string(&path) else {
                    continue;
                };

                let mtime_ms = entry
                    .metadata()
                    .ok()
                    .and_then(|m| m.modified().ok())
                    .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                    .map(|d| d.as_millis() as i64)
                    .unwrap_or(0);

                out.push(ScannedMarkdownFile {
                    rel_path,
                    content,
                    mtime_ms,
                });
            }
        }
        Ok(())
    }
}

/// Atomically writes `data` to `target` using a sibling temporary file + rename so Syncthing/OneDrive
/// never observe partially written files.
pub fn atomic_write(target: &Path, data: &[u8]) -> AppResult<()> {
    let parent = target
        .parent()
        .ok_or_else(|| AppError::Io("目标文件缺少父目录".into()))?;
    fs::create_dir_all(parent)?;

    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("file");
    let tmp_path = parent.join(format!(".{file_name}.uoffice-tmp-{}", Uuid::new_v4()));

    let write_res = (|| -> std::io::Result<()> {
        let mut f = File::create(&tmp_path)?;
        f.write_all(data)?;
        f.sync_all()?;
        Ok(())
    })();

    if let Err(err) = write_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(AppError::Io(format!("写入临时文件失败: {err}")));
    }

    if let Err(err) = fs::rename(&tmp_path, target) {
        // Fallback for platforms/filesystems where rename over existing file fails.
        if target.exists() {
            let _ = fs::remove_file(target);
            if let Err(err2) = fs::rename(&tmp_path, target) {
                let _ = fs::remove_file(&tmp_path);
                return Err(AppError::Io(format!("原子替换文件失败: {err2}")));
            }
        } else {
            let _ = fs::remove_file(&tmp_path);
            return Err(AppError::Io(format!("原子替换文件失败: {err}")));
        }
    }

    Ok(())
}
