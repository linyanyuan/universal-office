use aes_gcm::aead::{Aead, KeyInit};
use aes_gcm::{Aes256Gcm, Nonce};
use base64::engine::general_purpose::STANDARD as BASE64;
use base64::Engine;
use pbkdf2::pbkdf2_hmac;
use rand::rngs::OsRng;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::Sha256;

use crate::error::{AppError, AppResult};

pub const MAGIC: &[u8; 4] = b"UOE1";
pub const PBKDF2_ITERATIONS: u32 = 100_000;
pub const SALT_LEN: usize = 16;
pub const NONCE_LEN: usize = 12;
const VERIFIER_PLAINTEXT: &[u8] = b"uoffice-e2ee-verifier-v1";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct E2eeMeta {
    pub version: u32,
    pub kdf: String,
    pub iterations: u32,
    pub salt: String,
    pub verifier: String,
}

pub fn derive_key(passphrase: &str, salt: &[u8], iterations: u32) -> [u8; 32] {
    let mut key = [0u8; 32];
    pbkdf2_hmac::<Sha256>(passphrase.as_bytes(), salt, iterations, &mut key);
    key
}

pub fn create_e2ee_meta(passphrase: &str) -> AppResult<(E2eeMeta, [u8; 32])> {
    if passphrase.is_empty() {
        return Err(AppError::Validation(
            "启用端到端加密时必须提供加密口令".into(),
        ));
    }

    let mut salt = [0u8; SALT_LEN];
    OsRng.fill_bytes(&mut salt);
    let key = derive_key(passphrase, &salt, PBKDF2_ITERATIONS);
    let verifier_blob = encrypt_bytes(&key, VERIFIER_PLAINTEXT)?;

    let meta = E2eeMeta {
        version: 1,
        kdf: "pbkdf2-sha256".to_string(),
        iterations: PBKDF2_ITERATIONS,
        salt: BASE64.encode(salt),
        verifier: BASE64.encode(verifier_blob),
    };

    Ok((meta, key))
}

pub fn verify_and_derive_key(meta: &E2eeMeta, passphrase: &str) -> AppResult<[u8; 32]> {
    if passphrase.is_empty() {
        return Err(AppError::Validation(
            "远端数据已启用端到端加密，请输入加密口令".into(),
        ));
    }
    if meta.version != 1 {
        return Err(AppError::Validation(format!(
            "不支持的端到端加密元数据版本: {}",
            meta.version
        )));
    }
    if meta.iterations < 1_000 {
        return Err(AppError::Validation("端到端加密元数据迭代次数无效".into()));
    }

    let salt = BASE64
        .decode(meta.salt.trim())
        .map_err(|_| AppError::Validation("端到端加密盐值格式无效".into()))?;
    let verifier_blob = BASE64
        .decode(meta.verifier.trim())
        .map_err(|_| AppError::Validation("端到端加密校验字段格式无效".into()))?;

    let key = derive_key(passphrase, &salt, meta.iterations);
    let decrypted = decrypt_bytes(&key, &verifier_blob)
        .map_err(|_| AppError::Validation("端到端加密口令不正确，无法解密远端数据".into()))?;

    if decrypted != VERIFIER_PLAINTEXT {
        return Err(AppError::Validation(
            "端到端加密口令不正确，无法解密远端数据".into(),
        ));
    }

    Ok(key)
}

pub fn encrypt_bytes(key: &[u8; 32], plaintext: &[u8]) -> AppResult<Vec<u8>> {
    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|e| AppError::Internal(format!("AES-256-GCM 初始化失败: {e}")))?;

    let mut nonce_bytes = [0u8; NONCE_LEN];
    OsRng.fill_bytes(&mut nonce_bytes);
    let nonce = Nonce::from_slice(&nonce_bytes);

    let ciphertext = cipher
        .encrypt(nonce, plaintext)
        .map_err(|e| AppError::Internal(format!("端到端加密失败: {e}")))?;

    let mut out = Vec::with_capacity(MAGIC.len() + NONCE_LEN + ciphertext.len());
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&nonce_bytes);
    out.extend_from_slice(&ciphertext);
    Ok(out)
}

pub fn decrypt_bytes(key: &[u8; 32], data: &[u8]) -> AppResult<Vec<u8>> {
    if data.len() < MAGIC.len() + NONCE_LEN + 16 || &data[..4] != MAGIC {
        return Err(AppError::Validation(
            "远端数据不是有效的 UOE1 端到端加密格式".into(),
        ));
    }

    let cipher = Aes256Gcm::new_from_slice(key)
        .map_err(|e| AppError::Internal(format!("AES-256-GCM 初始化失败: {e}")))?;

    let nonce = Nonce::from_slice(&data[4..4 + NONCE_LEN]);
    let ciphertext = &data[4 + NONCE_LEN..];

    cipher
        .decrypt(nonce, ciphertext)
        .map_err(|_| AppError::Validation("端到端加密口令不正确或数据已损坏".into()))
}

pub fn is_encrypted_blob(data: &[u8]) -> bool {
    data.len() >= MAGIC.len() + NONCE_LEN + 16 && &data[..4] == MAGIC
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn e2ee_roundtrip_and_wrong_passphrase_rejection() {
        let (meta, key) = create_e2ee_meta("super-secret-passphrase-2026").unwrap();
        assert_eq!(meta.version, 1);
        assert_eq!(meta.kdf, "pbkdf2-sha256");
        assert_eq!(meta.iterations, 100_000);

        let verified_key = verify_and_derive_key(&meta, "super-secret-passphrase-2026").unwrap();
        assert_eq!(key, verified_key);

        let plaintext = b"{\"title\":\"\xe6\xb5\x8b\xe8\xaf\x95\xe7\xac\x94\xe8\xae\xb0\",\"content\":\"hello world\"}";
        let encrypted = encrypt_bytes(&key, plaintext).unwrap();
        assert!(is_encrypted_blob(&encrypted));
        assert_ne!(&encrypted[16..], plaintext);

        let decrypted = decrypt_bytes(&verified_key, &encrypted).unwrap();
        assert_eq!(decrypted, plaintext);

        // Wrong passphrase must fail fast with clear Chinese message.
        let err = verify_and_derive_key(&meta, "wrong-passphrase").unwrap_err();
        assert!(err
            .to_string()
            .contains("端到端加密口令不正确，无法解密远端数据"));

        // Tampered ciphertext must fail decryption.
        let mut tampered = encrypted.clone();
        let last = tampered.len() - 1;
        tampered[last] ^= 0xFF;
        assert!(decrypt_bytes(&verified_key, &tampered).is_err());
    }
}
