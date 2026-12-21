use std::collections::HashMap;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use rand::rngs::OsRng;
use rand::RngCore;
use tracing::warn;

use crate::error::{AppError, AppResult};

const VAULT_KEY_FILE: &str = ".uoffice-vault.key";
const VAULT_BIN_FILE: &str = ".uoffice-vault.bin";
const VAULT_MAGIC: &[u8; 4] = b"UOV1";
const KEY_LEN: usize = 32;
const NONCE_LEN: usize = 12;
const AUTH_TAG_LEN: usize = 16;

/// AES-256-GCM encrypted on-disk secret vault used as the Android secret backend
/// (and compiled on all platforms for full cross-platform test coverage).
#[derive(Debug)]
pub struct SecretVault {
    base_dir: PathBuf,
    lock: Mutex<()>,
}

impl SecretVault {
    pub fn new(base_dir: impl Into<PathBuf>) -> Self {
        Self {
            base_dir: base_dir.into(),
            lock: Mutex::new(()),
        }
    }

    pub fn set(&self, key: &str, value: &str) -> AppResult<()> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| AppError::Internal("SecretVault lock poisoned".into()))?;

        fs::create_dir_all(&self.base_dir)?;
        let (master_key, key_recreated) = self.load_or_create_key_locked()?;

        let mut map = if key_recreated {
            if self.vault_bin_path().exists() {
                warn!(
                    path = %self.vault_bin_path().display(),
                    "SecretVault master key was created or reset; resetting encrypted vault store"
                );
            }
            HashMap::new()
        } else {
            self.load_map_or_empty_locked(&master_key)
        };

        map.insert(key.to_string(), value.to_string());
        self.persist_map_locked(&master_key, &map)
    }

    pub fn get(&self, key: &str) -> AppResult<Option<String>> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| AppError::Internal("SecretVault lock poisoned".into()))?;

        let bin_path = self.vault_bin_path();
        if !bin_path.exists() {
            return Ok(None);
        }

        let Some(master_key) = self.load_existing_key_locked() else {
            warn!(
                path = %self.vault_key_path().display(),
                "SecretVault key missing or unreadable while vault file exists"
            );
            return Ok(None);
        };

        let Some(map) = self.try_load_map_locked(&master_key) else {
            return Ok(None);
        };

        Ok(map.get(key).cloned())
    }

    pub fn delete(&self, key: &str) -> AppResult<()> {
        let _guard = self
            .lock
            .lock()
            .map_err(|_| AppError::Internal("SecretVault lock poisoned".into()))?;

        let bin_path = self.vault_bin_path();
        if !bin_path.exists() {
            return Ok(());
        }

        let Some(master_key) = self.load_existing_key_locked() else {
            warn!(
                path = %self.vault_key_path().display(),
                "SecretVault key missing or unreadable during delete; skipping"
            );
            return Ok(());
        };

        let Some(mut map) = self.try_load_map_locked(&master_key) else {
            return Ok(());
        };

        if map.remove(key).is_none() {
            return Ok(());
        }

        self.persist_map_locked(&master_key, &map)
    }

    fn vault_key_path(&self) -> PathBuf {
        self.base_dir.join(VAULT_KEY_FILE)
    }

    fn vault_bin_path(&self) -> PathBuf {
        self.base_dir.join(VAULT_BIN_FILE)
    }

    fn load_existing_key_locked(&self) -> Option<[u8; KEY_LEN]> {
        let key_path = self.vault_key_path();
        let bytes = match fs::read(&key_path) {
            Ok(b) => b,
            Err(err) => {
                if err.kind() != std::io::ErrorKind::NotFound {
                    warn!(
                        path = %key_path.display(),
                        error = %err,
                        "Failed reading SecretVault master key"
                    );
                }
                return None;
            }
        };

        if bytes.len() != KEY_LEN {
            warn!(
                path = %key_path.display(),
                len = bytes.len(),
                "SecretVault master key has invalid length"
            );
            return None;
        }

        let mut key = [0u8; KEY_LEN];
        key.copy_from_slice(&bytes);
        Some(key)
    }

    fn load_or_create_key_locked(&self) -> AppResult<([u8; KEY_LEN], bool)> {
        if let Some(existing) = self.load_existing_key_locked() {
            return Ok((existing, false));
        }

        let mut key = [0u8; KEY_LEN];
        OsRng.fill_bytes(&mut key);
        atomic_write_file(&self.vault_key_path(), &key)?;
        Ok((key, true))
    }

    fn load_map_or_empty_locked(&self, master_key: &[u8; KEY_LEN]) -> HashMap<String, String> {
        if !self.vault_bin_path().exists() {
            return HashMap::new();
        }
        self.try_load_map_locked(master_key).unwrap_or_default()
    }

    fn try_load_map_locked(&self, master_key: &[u8; KEY_LEN]) -> Option<HashMap<String, String>> {
        let bin_path = self.vault_bin_path();
        let raw = match fs::read(&bin_path) {
            Ok(data) => data,
            Err(err) => {
                if err.kind() != std::io::ErrorKind::NotFound {
                    warn!(
                        path = %bin_path.display(),
                        error = %err,
                        "Failed reading SecretVault file"
                    );
                }
                return None;
            }
        };

        let min_len = VAULT_MAGIC.len() + NONCE_LEN + AUTH_TAG_LEN;
        if raw.len() < min_len || &raw[..VAULT_MAGIC.len()] != VAULT_MAGIC {
            warn!(
                path = %bin_path.display(),
                len = raw.len(),
                "SecretVault file header or size is invalid"
            );
            return None;
        }

        let cipher = match Aes256Gcm::new_from_slice(master_key) {
            Ok(c) => c,
            Err(err) => {
                warn!(error = %err, "Failed initializing SecretVault cipher");
                return None;
            }
        };

        let nonce = Nonce::from_slice(&raw[VAULT_MAGIC.len()..VAULT_MAGIC.len() + NONCE_LEN]);
        let ciphertext = &raw[VAULT_MAGIC.len() + NONCE_LEN..];

        let plaintext = match cipher.decrypt(nonce, ciphertext) {
            Ok(p) => p,
            Err(_) => {
                warn!(
                    path = %bin_path.display(),
                    "SecretVault decryption failed (corrupted vault or mismatched key)"
                );
                return None;
            }
        };

        match serde_json::from_slice::<HashMap<String, String>>(&plaintext) {
            Ok(map) => Some(map),
            Err(err) => {
                warn!(
                    path = %bin_path.display(),
                    error = %err,
                    "SecretVault JSON payload is corrupted"
                );
                None
            }
        }
    }

    fn persist_map_locked(
        &self,
        master_key: &[u8; KEY_LEN],
        map: &HashMap<String, String>,
    ) -> AppResult<()> {
        let plaintext = serde_json::to_vec(map)?;
        let cipher = Aes256Gcm::new_from_slice(master_key)
            .map_err(|e| AppError::Internal(format!("SecretVault AES-256-GCM init failed: {e}")))?;

        let mut nonce_bytes = [0u8; NONCE_LEN];
        OsRng.fill_bytes(&mut nonce_bytes);
        let nonce = Nonce::from_slice(&nonce_bytes);

        let ciphertext = cipher
            .encrypt(nonce, plaintext.as_slice())
            .map_err(|e| AppError::Internal(format!("SecretVault encryption failed: {e}")))?;

        let mut blob = Vec::with_capacity(VAULT_MAGIC.len() + NONCE_LEN + ciphertext.len());
        blob.extend_from_slice(VAULT_MAGIC);
        blob.extend_from_slice(&nonce_bytes);
        blob.extend_from_slice(&ciphertext);

        atomic_write_file(&self.vault_bin_path(), &blob)
    }
}

fn atomic_write_file(target: &Path, data: &[u8]) -> AppResult<()> {
    let file_name = target
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| AppError::Internal("Invalid SecretVault target path".into()))?;
    let tmp_path = target.with_file_name(format!("{file_name}.tmp"));

    {
        let mut opts = fs::OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }

        let mut file = opts.open(&tmp_path)?;
        file.write_all(data)?;
        file.sync_all()?;
    }

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&tmp_path, fs::Permissions::from_mode(0o600))?;
    }

    if let Err(rename_err) = fs::rename(&tmp_path, target) {
        #[cfg(windows)]
        {
            let mut dst = fs::OpenOptions::new()
                .write(true)
                .create(true)
                .truncate(true)
                .open(target)
                .map_err(|_| rename_err)?;
            dst.write_all(data)?;
            dst.sync_all()?;
            let _ = fs::remove_file(&tmp_path);
        }
        #[cfg(not(windows))]
        {
            let _ = fs::remove_file(&tmp_path);
            return Err(rename_err.into());
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::thread;
    use uuid::Uuid;

    struct TempVaultDir {
        path: PathBuf,
    }

    impl TempVaultDir {
        fn new(label: &str) -> Self {
            let path = std::env::temp_dir()
                .join("uoffice-vault-tests")
                .join(format!("{label}-{}", Uuid::new_v4()));
            fs::create_dir_all(&path).expect("create temp vault dir");
            Self { path }
        }

        fn path(&self) -> &Path {
            &self.path
        }
    }

    impl Drop for TempVaultDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.path);
        }
    }

    #[test]
    fn vault_set_get_overwrite_and_delete() {
        let dir = TempVaultDir::new("crud");
        let vault = SecretVault::new(dir.path());

        // Missing vault returns None and does not lazily create key file.
        assert_eq!(vault.get("llm:ai_provider:openai").unwrap(), None);
        assert!(!dir.path().join(VAULT_KEY_FILE).exists());
        assert!(!dir.path().join(VAULT_BIN_FILE).exists());

        // Deleting from missing vault is a no-op.
        vault.delete("llm:ai_provider:openai").unwrap();
        assert!(!dir.path().join(VAULT_KEY_FILE).exists());

        // Set and read back.
        vault.set("llm:ai_provider:openai", "sk-initial-123").unwrap();
        assert!(dir.path().join(VAULT_KEY_FILE).exists());
        assert!(dir.path().join(VAULT_BIN_FILE).exists());
        assert_eq!(
            vault.get("llm:ai_provider:openai").unwrap().as_deref(),
            Some("sk-initial-123")
        );

        // On-disk file starts with UOV1 magic and does not store plaintext.
        let raw = fs::read(dir.path().join(VAULT_BIN_FILE)).unwrap();
        assert_eq!(&raw[..4], VAULT_MAGIC);
        assert!(
            !raw.windows(b"sk-initial-123".len())
                .any(|w| w == b"sk-initial-123")
        );

        // Overwrite existing key.
        vault.set("llm:ai_provider:openai", "sk-updated-456").unwrap();
        assert_eq!(
            vault.get("llm:ai_provider:openai").unwrap().as_deref(),
            Some("sk-updated-456")
        );

        // Delete existing key and verify missing key delete is still a no-op.
        vault.delete("llm:ai_provider:openai").unwrap();
        assert_eq!(vault.get("llm:ai_provider:openai").unwrap(), None);
        vault.delete("llm:ai_provider:openai").unwrap();
    }

    #[test]
    fn vault_persists_across_instances() {
        let dir = TempVaultDir::new("reload");
        {
            let v1 = SecretVault::new(dir.path());
            v1.set("llm:ai_provider:deepseek", "sk-deepseek-secret")
                .unwrap();
            v1.set("sync:webdav_password", "webdav-pass-2026").unwrap();
            v1.set("sync:e2ee_passphrase", "中文加密口令-!@#").unwrap();
        }

        let v2 = SecretVault::new(dir.path());
        assert_eq!(
            v2.get("llm:ai_provider:deepseek").unwrap().as_deref(),
            Some("sk-deepseek-secret")
        );
        assert_eq!(
            v2.get("sync:webdav_password").unwrap().as_deref(),
            Some("webdav-pass-2026")
        );
        assert_eq!(
            v2.get("sync:e2ee_passphrase").unwrap().as_deref(),
            Some("中文加密口令-!@#")
        );
    }

    #[test]
    fn vault_handles_concurrent_multithreaded_writes() {
        let dir = TempVaultDir::new("concurrent");
        let vault = Arc::new(SecretVault::new(dir.path()));

        let mut handles = Vec::new();
        for idx in 0..8 {
            let v = Arc::clone(&vault);
            handles.push(thread::spawn(move || {
                for j in 0..10 {
                    let llm_key = format!("llm:ai_provider:p{idx}_{j}");
                    let sync_key = format!("sync:secret_{idx}_{j}");
                    v.set(&llm_key, &format!("llm-val-{idx}-{j}")).unwrap();
                    v.set(&sync_key, &format!("sync-val-{idx}-{j}")).unwrap();
                }
            }));
        }

        for h in handles {
            h.join().expect("worker thread panicked");
        }

        // Verify zero lost writes across both LlmProxy and SyncEngine namespaces.
        let reloaded = SecretVault::new(dir.path());
        for idx in 0..8 {
            for j in 0..10 {
                assert_eq!(
                    reloaded
                        .get(&format!("llm:ai_provider:p{idx}_{j}"))
                        .unwrap()
                        .as_deref(),
                    Some(format!("llm-val-{idx}-{j}").as_str())
                );
                assert_eq!(
                    reloaded
                        .get(&format!("sync:secret_{idx}_{j}"))
                        .unwrap()
                        .as_deref(),
                    Some(format!("sync-val-{idx}-{j}").as_str())
                );
            }
        }
    }

    #[test]
    fn vault_gracefully_recovers_from_corrupted_files() {
        let dir = TempVaultDir::new("corrupted");
        let vault = SecretVault::new(dir.path());
        vault.set("llm:ai_provider:anthropic", "sk-ant-1").unwrap();

        // 1. Corrupt magic/payload -> get returns Ok(None) instead of crashing.
        fs::write(dir.path().join(VAULT_BIN_FILE), b"BAD!short").unwrap();
        assert_eq!(vault.get("llm:ai_provider:anthropic").unwrap(), None);

        // 2. Subsequent write recovers cleanly.
        vault.set("llm:ai_provider:anthropic", "sk-ant-2").unwrap();
        assert_eq!(
            vault.get("llm:ai_provider:anthropic").unwrap().as_deref(),
            Some("sk-ant-2")
        );

        // 3. Flip a bit in ciphertext/auth tag -> get returns Ok(None).
        let mut raw = fs::read(dir.path().join(VAULT_BIN_FILE)).unwrap();
        let last = raw.len() - 1;
        raw[last] ^= 0xFF;
        fs::write(dir.path().join(VAULT_BIN_FILE), &raw).unwrap();
        assert_eq!(vault.get("llm:ai_provider:anthropic").unwrap(), None);

        // 4. Corrupt key length -> get returns Ok(None), delete is no-op, set regenerates cleanly.
        fs::write(dir.path().join(VAULT_KEY_FILE), b"too-short").unwrap();
        assert_eq!(vault.get("llm:ai_provider:anthropic").unwrap(), None);
        vault.delete("llm:ai_provider:anthropic").unwrap();
        vault.set("sync:s3_secret_key", "s3-fresh-secret").unwrap();
        assert_eq!(
            vault.get("sync:s3_secret_key").unwrap().as_deref(),
            Some("s3-fresh-secret")
        );
    }
}
