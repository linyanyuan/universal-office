use std::collections::{BTreeMap, HashMap, HashSet};

use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{Map as JsonMap, Value as JsonValue};

use crate::error::AppResult;
use crate::storage::{validate_plugin_id, Storage};
use crate::sync::notes_codec::sha256_hex;
use crate::sync::profile_codec::canonical_json_sha256;
use crate::sync::{
    decode_payload, encode_payload, is_plugin_data_enabled, BaseEntityRow, RemoteManifest,
    StoredSyncConfig, SyncRemote, SyncRemotePluginDataSummary,
};

pub(crate) const ENTITY_TYPE_PLUGIN_KV: &str = "plugin_kv";
pub const MAX_SYNC_KV_BYTES: usize = 4 * 1024 * 1024;

const NOTES_PLUGIN_ID: &str = "com.uoffice.notes";
const HOST_PLUGIN_ID: &str = "com.uoffice.host";
const LEDGER_PLUGIN_ID: &str = "com.uoffice.ledger";
const LEDGER_STATE_KEY_V2: &str = "ledger.state.v2";
const OFFICIAL_DOC_PLUGIN_ID: &str = "com.uoffice.official-doc";
const OFFICIAL_DOC_INDEX_KEY_V3: &str = "official-doc.index.v3";
const OFFICIAL_DOC_DRAFT_KEY_PREFIX: &str = "official-doc.draft.v3:";

const BUNDLED_CORE_PLUGIN_IDS: &[&str] = &[
    NOTES_PLUGIN_ID,
    LEDGER_PLUGIN_ID,
    OFFICIAL_DOC_PLUGIN_ID,
    HOST_PLUGIN_ID,
];

fn is_valid_key_hash(key_hash: &str) -> bool {
    key_hash.len() == 64 && key_hash.bytes().all(|b| b.is_ascii_hexdigit())
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RemotePluginKvEntry {
    pub key: String,
    pub key_hash: String,
    pub rev: i64,
    pub sha256: String,
    pub updated_at: i64,
    #[serde(default)]
    pub size_bytes: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub deleted_at: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub rel_path: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RemotePluginKvBlob {
    plugin_id: String,
    key: String,
    value: JsonValue,
    updated_at: i64,
}

#[derive(Debug, Default)]
pub(crate) struct PluginKvSyncOutcome {
    pub uploaded: usize,
    pub downloaded: usize,
    pub deleted: usize,
    pub conflicts: usize,
    pub skipped: usize,
    pub conflict_titles: Vec<String>,
    pub changed_plugin_ids: Vec<String>,
    pub remote_manifest_dirty: bool,
    pub remote_only_plugin_data: Vec<SyncRemotePluginDataSummary>,
}

#[derive(Debug, Clone)]
pub(crate) struct PluginSyncPolicy {
    pub syncable: bool,
    pub exclude_keys: Vec<String>,
}

impl Default for PluginSyncPolicy {
    fn default() -> Self {
        Self {
            syncable: true,
            exclude_keys: Vec::new(),
        }
    }
}

impl PluginSyncPolicy {
    pub(crate) fn is_key_excluded(&self, key: &str) -> bool {
        self.exclude_keys.iter().any(|pattern| {
            let trimmed = pattern.trim();
            if trimmed.is_empty() {
                return false;
            }
            if let Some(prefix) = trimmed.strip_suffix('*') {
                key.starts_with(prefix)
            } else {
                key == trimmed
            }
        })
    }
}

pub(crate) fn load_plugin_sync_policies(
    storage: &Storage,
) -> AppResult<HashMap<String, PluginSyncPolicy>> {
    storage.with_main_db(|conn| {
        let mut stmt = conn.prepare("SELECT plugin_id, manifest_json FROM installed_plugins")?;
        let mut rows = stmt.query([])?;
        let mut map = HashMap::new();
        while let Some(row) = rows.next()? {
            let pid: String = row.get(0)?;
            let manifest_json: String = row.get(1)?;
            let Ok(manifest) = serde_json::from_str::<JsonValue>(&manifest_json) else {
                continue;
            };
            let syncable = manifest
                .get("syncable")
                .and_then(|v| v.as_bool())
                .unwrap_or(true);
            let exclude_keys: Vec<String> = manifest
                .get("syncExcludeKeys")
                .and_then(|v| v.as_array())
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(str::trim).filter(|s| !s.is_empty()))
                        .map(ToString::to_string)
                        .collect()
                })
                .unwrap_or_default();
            if !syncable || !exclude_keys.is_empty() {
                map.insert(
                    pid,
                    PluginSyncPolicy {
                        syncable,
                        exclude_keys,
                    },
                );
            }
        }
        Ok(map)
    })
}

/// Returns `true` for cache/temp/snapshot/legacy/conflict keys that must NOT be synced.
/// Explicitly preserves real content keys such as `official-doc.draft.v3:*`.
pub fn is_transient_kv_key(key: &str) -> bool {
    key.contains(".cache.")
        || key.contains(".tmp.")
        || key.contains(".ui.")
        || key.contains(".snapshots.")
        || key.contains(".legacy_")
        || key.contains(".sync-conflict-")
        || key.ends_with(".cache")
        || key.ends_with(".tmp")
        || key.ends_with(".ui")
}

pub(crate) fn plugin_kv_entity_id(plugin_id: &str, key: &str) -> String {
    format!("{plugin_id}::{key}")
}

fn parse_plugin_kv_entity_id(entity_id: &str) -> Option<(&str, &str)> {
    entity_id.split_once("::")
}

fn value_sha256_from_json(value: &JsonValue) -> String {
    canonical_json_sha256(value)
}

fn parse_and_hash_raw_kv(raw_json: &str) -> (JsonValue, String) {
    match serde_json::from_str::<JsonValue>(raw_json) {
        Ok(val) => {
            let sha = value_sha256_from_json(&val);
            (val, sha)
        }
        Err(_) => (
            JsonValue::String(raw_json.to_string()),
            sha256_hex(raw_json.as_bytes()),
        ),
    }
}

#[allow(clippy::too_many_arguments)]
pub(crate) async fn sync_all_plugin_kv(
    storage: &Storage,
    remote: &SyncRemote,
    cfg: &StoredSyncConfig,
    e2ee_key: Option<&[u8; 32]>,
    remote_manifest: &mut RemoteManifest,
    remote_manifest_existed: bool,
    base_entities: &HashMap<(String, String), BaseEntityRow>,
    next_base_entities: &mut HashMap<(String, String), BaseEntityRow>,
) -> AppResult<PluginKvSyncOutcome> {
    let mut outcome = PluginKvSyncOutcome::default();
    let mut changed_plugins_set: HashSet<String> = HashSet::new();

    // 1. Collect all candidate plugin IDs across local KV, remote manifest, and base entities.
    let mut all_plugin_ids: HashSet<String> = HashSet::new();
    for (ns, _, _) in storage.kv_namespace_stats()? {
        if ns != NOTES_PLUGIN_ID && ns != HOST_PLUGIN_ID && validate_plugin_id(&ns).is_ok() {
            all_plugin_ids.insert(ns);
        }
    }
    for pid in remote_manifest.plugin_kv.keys() {
        if pid != NOTES_PLUGIN_ID && pid != HOST_PLUGIN_ID && validate_plugin_id(pid).is_ok() {
            all_plugin_ids.insert(pid.clone());
        }
    }
    for (etype, eid) in base_entities.keys() {
        if etype == ENTITY_TYPE_PLUGIN_KV {
            if let Some((pid, _)) = parse_plugin_kv_entity_id(eid) {
                if pid != NOTES_PLUGIN_ID
                    && pid != HOST_PLUGIN_ID
                    && validate_plugin_id(pid).is_ok()
                {
                    all_plugin_ids.insert(pid.to_string());
                }
            }
        }
    }

    let mut sorted_plugin_ids: Vec<String> = all_plugin_ids.into_iter().collect();
    sorted_plugin_ids.sort();

    let now_ms = Utc::now().timestamp_millis();
    let plugin_policies = load_plugin_sync_policies(storage).unwrap_or_default();

    for plugin_id in sorted_plugin_ids {
        let policy = plugin_policies.get(&plugin_id);
        let policy_disables_sync = policy.map(|p| !p.syncable).unwrap_or(false);
        if policy_disables_sync || !is_plugin_data_enabled(&cfg.scope, &plugin_id) {
            // Preserve base rows for disabled/non-syncable plugins so re-enabling later keeps its 3-way base.
            for ((etype, eid), row) in base_entities {
                if etype == ENTITY_TYPE_PLUGIN_KV {
                    if let Some((pid, _)) = parse_plugin_kv_entity_id(eid) {
                        if pid == plugin_id {
                            next_base_entities.insert((etype.clone(), eid.clone()), row.clone());
                        }
                    }
                }
            }
            continue;
        }

        // Load local non-transient KV rows for this plugin.
        let mut local_map: HashMap<String, (JsonValue, String, i64, usize)> = HashMap::new();
        for (key, value_json, updated_at) in storage.kv_list_namespace(&plugin_id)? {
            if is_transient_kv_key(&key)
                || policy.map(|p| p.is_key_excluded(&key)).unwrap_or(false)
            {
                continue;
            }
            let size_bytes = value_json.len();
            if size_bytes > MAX_SYNC_KV_BYTES {
                outcome.skipped += 1;
                continue;
            }
            let (val, sha) = parse_and_hash_raw_kv(&value_json);
            local_map.insert(key, (val, sha, updated_at, size_bytes));
        }

        let remote_plugin_map = remote_manifest
            .plugin_kv
            .entry(plugin_id.clone())
            .or_default();

        // Gather all keys across local, remote, and base for this plugin.
        let mut all_keys: HashSet<String> = HashSet::new();
        for k in local_map.keys() {
            all_keys.insert(k.clone());
        }
        for k in remote_plugin_map.keys() {
            if !is_transient_kv_key(k) && !policy.map(|p| p.is_key_excluded(k)).unwrap_or(false) {
                all_keys.insert(k.clone());
            }
        }
        for (etype, eid) in base_entities.keys() {
            if etype == ENTITY_TYPE_PLUGIN_KV {
                if let Some((pid, k)) = parse_plugin_kv_entity_id(eid) {
                    if pid == plugin_id
                        && !is_transient_kv_key(k)
                        && !policy.map(|p| p.is_key_excluded(k)).unwrap_or(false)
                    {
                        all_keys.insert(k.to_string());
                    }
                }
            }
        }

        let mut sorted_keys: Vec<String> = all_keys.into_iter().collect();
        sorted_keys.sort();

        for key in sorted_keys {
            let entity_id = plugin_kv_entity_id(&plugin_id, &key);
            let base = base_entities.get(&(ENTITY_TYPE_PLUGIN_KV.to_string(), entity_id.clone()));
            let base_live = base.filter(|b| b.deleted_at.is_none());

            let local_opt = local_map.get(&key);
            let remote_entry_opt = remote_plugin_map
                .get(&key)
                .filter(|r| is_valid_key_hash(&r.key_hash))
                .cloned();
            let remote_live = remote_entry_opt.as_ref().filter(|r| r.deleted_at.is_none());
            let remote_deleted = remote_entry_opt
                .as_ref()
                .map(|r| r.deleted_at.is_some())
                .unwrap_or(false);

            match (local_opt, remote_live) {
                // Case A: Both local and remote have a live value.
                (Some((local_val, local_sha, local_ts, local_bytes)), Some(remote_entry)) => {
                    if local_sha == &remote_entry.sha256 {
                        outcome.skipped += 1;
                        next_base_entities.insert(
                            (ENTITY_TYPE_PLUGIN_KV.to_string(), entity_id),
                            BaseEntityRow {
                                rev: remote_entry.rev,
                                sha256: local_sha.clone(),
                                updated_at: *local_ts,
                                deleted_at: None,
                                remote_etag: base.and_then(|b| b.remote_etag.clone()),
                            },
                        );
                        continue;
                    }

                    let (local_changed, remote_changed) = match base_live {
                        Some(b) => (local_sha != &b.sha256, remote_entry.sha256 != b.sha256),
                        None => (true, true),
                    };

                    if local_changed && !remote_changed {
                        let (rel_path, key_hash, etag) = upload_kv_blob(
                            remote,
                            &plugin_id,
                            &key,
                            local_val,
                            *local_ts,
                            e2ee_key,
                        )
                        .await?;
                        let next_rev = remote_entry.rev + 1;
                        remote_plugin_map.insert(
                            key.clone(),
                            RemotePluginKvEntry {
                                key: key.clone(),
                                key_hash,
                                rev: next_rev,
                                sha256: local_sha.clone(),
                                updated_at: *local_ts,
                                size_bytes: *local_bytes as u64,
                                deleted_at: None,
                                rel_path: Some(rel_path),
                            },
                        );
                        next_base_entities.insert(
                            (ENTITY_TYPE_PLUGIN_KV.to_string(), entity_id),
                            BaseEntityRow {
                                rev: next_rev,
                                sha256: local_sha.clone(),
                                updated_at: *local_ts,
                                deleted_at: None,
                                remote_etag: etag,
                            },
                        );
                        outcome.uploaded += 1;
                        outcome.remote_manifest_dirty = true;
                    } else if !local_changed && remote_changed {
                        if let Some(blob) =
                            download_kv_blob(remote, &plugin_id, remote_entry, e2ee_key).await?
                        {
                            let raw_json = serde_json::to_string(&blob.value)?;
                            let dl_sha = value_sha256_from_json(&blob.value);
                            storage.kv_set_raw(
                                &plugin_id,
                                &key,
                                &raw_json,
                                blob.updated_at.max(1),
                            )?;
                            changed_plugins_set.insert(plugin_id.clone());
                            next_base_entities.insert(
                                (ENTITY_TYPE_PLUGIN_KV.to_string(), entity_id),
                                BaseEntityRow {
                                    rev: remote_entry.rev,
                                    sha256: dl_sha,
                                    updated_at: blob.updated_at,
                                    deleted_at: None,
                                    remote_etag: None,
                                },
                            );
                            outcome.downloaded += 1;
                        }
                    } else {
                        // CONFLICT: Both sides modified with different hashes!
                        if let Some(remote_blob) =
                            download_kv_blob(remote, &plugin_id, remote_entry, e2ee_key).await?
                        {
                            if let Some(merged_val) =
                                try_smart_l2_merge(&plugin_id, &key, local_val, &remote_blob.value)
                            {
                                let merged_json = serde_json::to_string(&merged_val)?;
                                let merged_sha = value_sha256_from_json(&merged_val);
                                let merged_ts = now_ms.max(*local_ts).max(remote_blob.updated_at);
                                storage.kv_set_raw(&plugin_id, &key, &merged_json, merged_ts)?;

                                let (rel_path, key_hash, etag) = upload_kv_blob(
                                    remote,
                                    &plugin_id,
                                    &key,
                                    &merged_val,
                                    merged_ts,
                                    e2ee_key,
                                )
                                .await?;
                                let next_rev = remote_entry.rev + 1;
                                remote_plugin_map.insert(
                                    key.clone(),
                                    RemotePluginKvEntry {
                                        key: key.clone(),
                                        key_hash,
                                        rev: next_rev,
                                        sha256: merged_sha.clone(),
                                        updated_at: merged_ts,
                                        size_bytes: merged_json.len() as u64,
                                        deleted_at: None,
                                        rel_path: Some(rel_path),
                                    },
                                );
                                next_base_entities.insert(
                                    (ENTITY_TYPE_PLUGIN_KV.to_string(), entity_id),
                                    BaseEntityRow {
                                        rev: next_rev,
                                        sha256: merged_sha,
                                        updated_at: merged_ts,
                                        deleted_at: None,
                                        remote_etag: etag,
                                    },
                                );
                                changed_plugins_set.insert(plugin_id.clone());
                                outcome.uploaded += 1;
                                outcome.downloaded += 1;
                                outcome.remote_manifest_dirty = true;
                            } else {
                                // Generic KV conflict: keep newer updated_at as main value,
                                // preserve losing value in `{key}.sync-conflict-{ts}`!
                                let local_wins = *local_ts > remote_blob.updated_at;
                                let (winner_val, winner_ts, loser_val) = if local_wins {
                                    (local_val.clone(), *local_ts, remote_blob.value.clone())
                                } else {
                                    (
                                        remote_blob.value.clone(),
                                        remote_blob.updated_at,
                                        local_val.clone(),
                                    )
                                };

                                let conflict_key = format!("{key}.sync-conflict-{now_ms}");
                                let loser_json = serde_json::to_string(&loser_val)?;
                                storage.kv_set_raw(&plugin_id, &conflict_key, &loser_json, now_ms)?;

                                let winner_json = serde_json::to_string(&winner_val)?;
                                let winner_sha = value_sha256_from_json(&winner_val);
                                storage.kv_set_raw(
                                    &plugin_id,
                                    &key,
                                    &winner_json,
                                    winner_ts.max(1),
                                )?;

                                if local_wins {
                                    let (rel_path, key_hash, etag) = upload_kv_blob(
                                        remote,
                                        &plugin_id,
                                        &key,
                                        &winner_val,
                                        winner_ts,
                                        e2ee_key,
                                    )
                                    .await?;
                                    let next_rev = remote_entry.rev + 1;
                                    remote_plugin_map.insert(
                                        key.clone(),
                                        RemotePluginKvEntry {
                                            key: key.clone(),
                                            key_hash,
                                            rev: next_rev,
                                            sha256: winner_sha.clone(),
                                            updated_at: winner_ts,
                                            size_bytes: winner_json.len() as u64,
                                            deleted_at: None,
                                            rel_path: Some(rel_path),
                                        },
                                    );
                                    next_base_entities.insert(
                                        (ENTITY_TYPE_PLUGIN_KV.to_string(), entity_id),
                                        BaseEntityRow {
                                            rev: next_rev,
                                            sha256: winner_sha,
                                            updated_at: winner_ts,
                                            deleted_at: None,
                                            remote_etag: etag,
                                        },
                                    );
                                    outcome.uploaded += 1;
                                    outcome.remote_manifest_dirty = true;
                                } else {
                                    next_base_entities.insert(
                                        (ENTITY_TYPE_PLUGIN_KV.to_string(), entity_id),
                                        BaseEntityRow {
                                            rev: remote_entry.rev,
                                            sha256: winner_sha,
                                            updated_at: winner_ts,
                                            deleted_at: None,
                                            remote_etag: None,
                                        },
                                    );
                                    outcome.downloaded += 1;
                                }

                                changed_plugins_set.insert(plugin_id.clone());
                                outcome.conflicts += 1;
                                outcome
                                    .conflict_titles
                                    .push(format!("{plugin_id} / {key} (冲突副本)"));
                            }
                        }
                    }
                }

                // Case B: Only Local has the key (Remote missing or tombstoned).
                (Some((local_val, local_sha, local_ts, local_bytes)), None) => {
                    let should_delete_locally = if remote_deleted {
                        base_live.map(|b| &b.sha256 == local_sha).unwrap_or(false)
                    } else {
                        remote_manifest_existed
                            && base_live.map(|b| &b.sha256 == local_sha).unwrap_or(false)
                    };

                    if should_delete_locally {
                        storage.kv_delete(&plugin_id, &key)?;
                        changed_plugins_set.insert(plugin_id.clone());
                        let del_ts = remote_entry_opt
                            .as_ref()
                            .and_then(|r| r.deleted_at)
                            .unwrap_or(now_ms);
                        next_base_entities.insert(
                            (ENTITY_TYPE_PLUGIN_KV.to_string(), entity_id),
                            BaseEntityRow {
                                rev: remote_entry_opt.as_ref().map(|r| r.rev).unwrap_or(1),
                                sha256: local_sha.clone(),
                                updated_at: del_ts,
                                deleted_at: Some(del_ts),
                                remote_etag: None,
                            },
                        );
                        outcome.deleted += 1;
                    } else {
                        let (rel_path, key_hash, etag) = upload_kv_blob(
                            remote,
                            &plugin_id,
                            &key,
                            local_val,
                            *local_ts,
                            e2ee_key,
                        )
                        .await?;
                        let next_rev = remote_entry_opt.as_ref().map(|r| r.rev + 1).unwrap_or(1);
                        remote_plugin_map.insert(
                            key.clone(),
                            RemotePluginKvEntry {
                                key: key.clone(),
                                key_hash,
                                rev: next_rev,
                                sha256: local_sha.clone(),
                                updated_at: *local_ts,
                                size_bytes: *local_bytes as u64,
                                deleted_at: None,
                                rel_path: Some(rel_path),
                            },
                        );
                        next_base_entities.insert(
                            (ENTITY_TYPE_PLUGIN_KV.to_string(), entity_id),
                            BaseEntityRow {
                                rev: next_rev,
                                sha256: local_sha.clone(),
                                updated_at: *local_ts,
                                deleted_at: None,
                                remote_etag: etag,
                            },
                        );
                        outcome.uploaded += 1;
                        outcome.remote_manifest_dirty = true;
                    }
                }

                // Case C: Only Remote has a live key (Local missing).
                (None, Some(remote_entry)) => {
                    let deleted_locally_without_remote_change = base_live
                        .map(|b| b.sha256 == remote_entry.sha256)
                        .unwrap_or(false);

                    if deleted_locally_without_remote_change {
                        let target_path =
                            remote.plugin_kv_object_path(&plugin_id, &remote_entry.key_hash);
                        remote.delete(&target_path).await?;
                        let next_rev = remote_entry.rev + 1;
                        remote_plugin_map.insert(
                            key.clone(),
                            RemotePluginKvEntry {
                                key: key.clone(),
                                key_hash: remote_entry.key_hash.clone(),
                                rev: next_rev,
                                sha256: remote_entry.sha256.clone(),
                                updated_at: now_ms,
                                size_bytes: 0,
                                deleted_at: Some(now_ms),
                                rel_path: Some(target_path),
                            },
                        );
                        next_base_entities.insert(
                            (ENTITY_TYPE_PLUGIN_KV.to_string(), entity_id),
                            BaseEntityRow {
                                rev: next_rev,
                                sha256: remote_entry.sha256.clone(),
                                updated_at: now_ms,
                                deleted_at: Some(now_ms),
                                remote_etag: None,
                            },
                        );
                        outcome.deleted += 1;
                        outcome.remote_manifest_dirty = true;
                    } else if let Some(blob) =
                        download_kv_blob(remote, &plugin_id, remote_entry, e2ee_key).await?
                    {
                        let raw_json = serde_json::to_string(&blob.value)?;
                        let dl_sha = value_sha256_from_json(&blob.value);
                        storage.kv_set_raw(
                            &plugin_id,
                            &key,
                            &raw_json,
                            blob.updated_at.max(1),
                        )?;
                        changed_plugins_set.insert(plugin_id.clone());
                        next_base_entities.insert(
                            (ENTITY_TYPE_PLUGIN_KV.to_string(), entity_id),
                            BaseEntityRow {
                                rev: remote_entry.rev,
                                sha256: dl_sha,
                                updated_at: blob.updated_at,
                                deleted_at: None,
                                remote_etag: None,
                            },
                        );
                        outcome.downloaded += 1;
                    }
                }

                // Case D: Neither live.
                (None, None) => {
                    if let Some(r) = remote_entry_opt {
                        next_base_entities.insert(
                            (ENTITY_TYPE_PLUGIN_KV.to_string(), entity_id),
                            BaseEntityRow {
                                rev: r.rev,
                                sha256: r.sha256,
                                updated_at: r.updated_at,
                                deleted_at: r.deleted_at.or(Some(now_ms)),
                                remote_etag: None,
                            },
                        );
                    }
                }
            }
        }

        // Post-sync consistency for `com.uoffice.official-doc`:
        // After all `official-doc.draft.v3:*` keys are synced, prune any item in
        // `official-doc.index.v3` whose `id` has no matching local draft key so deleted drafts
        // never remain as broken ghost entries.
        if plugin_id == OFFICIAL_DOC_PLUGIN_ID {
            if let Some((pruned_val, pruned_json)) =
                prune_orphan_official_doc_index(storage, now_ms)?
            {
                let pruned_sha = value_sha256_from_json(&pruned_val);
                let (rel_path, key_hash, etag) = upload_kv_blob(
                    remote,
                    OFFICIAL_DOC_PLUGIN_ID,
                    OFFICIAL_DOC_INDEX_KEY_V3,
                    &pruned_val,
                    now_ms,
                    e2ee_key,
                )
                .await?;
                let next_rev = remote_plugin_map
                    .get(OFFICIAL_DOC_INDEX_KEY_V3)
                    .map(|e| e.rev + 1)
                    .unwrap_or(1);
                remote_plugin_map.insert(
                    OFFICIAL_DOC_INDEX_KEY_V3.to_string(),
                    RemotePluginKvEntry {
                        key: OFFICIAL_DOC_INDEX_KEY_V3.to_string(),
                        key_hash,
                        rev: next_rev,
                        sha256: pruned_sha.clone(),
                        updated_at: now_ms,
                        size_bytes: pruned_json.len() as u64,
                        deleted_at: None,
                        rel_path: Some(rel_path),
                    },
                );
                let entity_id =
                    plugin_kv_entity_id(OFFICIAL_DOC_PLUGIN_ID, OFFICIAL_DOC_INDEX_KEY_V3);
                next_base_entities.insert(
                    (ENTITY_TYPE_PLUGIN_KV.to_string(), entity_id),
                    BaseEntityRow {
                        rev: next_rev,
                        sha256: pruned_sha,
                        updated_at: now_ms,
                        deleted_at: None,
                        remote_etag: etag,
                    },
                );
                changed_plugins_set.insert(OFFICIAL_DOC_PLUGIN_ID.to_string());
                outcome.remote_manifest_dirty = true;
            }
        }

        if remote_plugin_map.is_empty() {
            remote_manifest.plugin_kv.remove(&plugin_id);
        }
    }

    // 2. Compute `remote_only_plugin_data` for plugins present in remote manifest.plugin_kv
    //    that are NOT currently installed locally (excluding bundled core plugins & host).
    let local_installed_ids = load_installed_plugin_ids(storage)?;
    let mut remote_only = Vec::new();
    for (plugin_id, entries) in &remote_manifest.plugin_kv {
        if validate_plugin_id(plugin_id).is_err()
            || BUNDLED_CORE_PLUGIN_IDS.contains(&plugin_id.as_str())
            || local_installed_ids.contains(plugin_id)
        {
            continue;
        }
        let mut key_count = 0usize;
        let mut total_bytes = 0u64;
        let mut max_updated_at = 0i64;
        for entry in entries.values() {
            if entry.deleted_at.is_none() && is_valid_key_hash(&entry.key_hash) {
                key_count += 1;
                total_bytes = total_bytes.saturating_add(entry.size_bytes);
                max_updated_at = max_updated_at.max(entry.updated_at);
            }
        }
        if key_count > 0 {
            remote_only.push(SyncRemotePluginDataSummary {
                plugin_id: plugin_id.clone(),
                key_count,
                total_bytes,
                updated_at: max_updated_at,
            });
        }
    }
    remote_only.sort_by(|a, b| a.plugin_id.cmp(&b.plugin_id));
    outcome.remote_only_plugin_data = remote_only;

    let mut changed_ids: Vec<String> = changed_plugins_set.into_iter().collect();
    changed_ids.sort();
    outcome.changed_plugin_ids = changed_ids;

    Ok(outcome)
}

async fn upload_kv_blob(
    remote: &SyncRemote,
    plugin_id: &str,
    key: &str,
    value: &JsonValue,
    updated_at: i64,
    e2ee_key: Option<&[u8; 32]>,
) -> AppResult<(String, String, Option<String>)> {
    let key_hash = sha256_hex(key.as_bytes());
    let rel_path = remote.plugin_kv_object_path(plugin_id, &key_hash);
    let blob = RemotePluginKvBlob {
        plugin_id: plugin_id.to_string(),
        key: key.to_string(),
        value: value.clone(),
        updated_at,
    };
    let plain = serde_json::to_vec(&blob)?;
    let encoded = encode_payload(&plain, e2ee_key)?;
    let etag = remote.put_bytes(&rel_path, &encoded).await?;
    Ok((rel_path, key_hash, etag))
}

async fn download_kv_blob(
    remote: &SyncRemote,
    plugin_id: &str,
    entry: &RemotePluginKvEntry,
    e2ee_key: Option<&[u8; 32]>,
) -> AppResult<Option<RemotePluginKvBlob>> {
    if validate_plugin_id(plugin_id).is_err() || !is_valid_key_hash(&entry.key_hash) {
        return Ok(None);
    }
    // NEVER trust `entry.rel_path` from a remote manifest; always derive the canonical object path.
    let rel_path = remote.plugin_kv_object_path(plugin_id, &entry.key_hash);
    let Some(raw) = remote.get_bytes(&rel_path).await? else {
        return Ok(None);
    };
    let plain = decode_payload(&raw, e2ee_key)?;
    let blob: RemotePluginKvBlob = serde_json::from_slice(&plain)?;
    Ok(Some(blob))
}

fn prune_orphan_official_doc_index(
    storage: &Storage,
    now_ms: i64,
) -> AppResult<Option<(JsonValue, String)>> {
    let rows = storage.kv_list_namespace(OFFICIAL_DOC_PLUGIN_ID)?;
    let mut existing_draft_ids: HashSet<String> = HashSet::new();
    let mut index_raw: Option<String> = None;

    for (key, value_json, _) in rows {
        if is_transient_kv_key(&key) {
            continue;
        }
        if key == OFFICIAL_DOC_INDEX_KEY_V3 {
            index_raw = Some(value_json);
        } else if let Some(draft_id) = key.strip_prefix(OFFICIAL_DOC_DRAFT_KEY_PREFIX) {
            if !draft_id.is_empty() {
                existing_draft_ids.insert(draft_id.to_string());
            }
        }
    }

    let Some(raw_index) = index_raw else {
        return Ok(None);
    };
    let Ok(JsonValue::Object(mut index_obj)) = serde_json::from_str::<JsonValue>(&raw_index) else {
        return Ok(None);
    };
    let Some(items_arr) = index_obj.get("items").and_then(|v| v.as_array()) else {
        return Ok(None);
    };

    let original_len = items_arr.len();
    let filtered_items: Vec<JsonValue> = items_arr
        .iter()
        .filter(|item| {
            item.get("id")
                .and_then(|v| v.as_str())
                .map(|id| existing_draft_ids.contains(id))
                .unwrap_or(false)
        })
        .cloned()
        .collect();

    let mut changed = filtered_items.len() != original_len;

    let active_invalid = index_obj
        .get("activeDraftId")
        .and_then(|v| v.as_str())
        .map(|id| !id.is_empty() && !existing_draft_ids.contains(id))
        .unwrap_or(false);

    if active_invalid {
        let next_active = filtered_items
            .first()
            .and_then(|item| item.get("id"))
            .and_then(|v| v.as_str())
            .map(|id| JsonValue::String(id.to_string()))
            .unwrap_or(JsonValue::Null);
        index_obj.insert("activeDraftId".to_string(), next_active);
        changed = true;
    }

    if !changed {
        return Ok(None);
    }

    index_obj.insert("items".to_string(), JsonValue::Array(filtered_items));
    let updated_val = JsonValue::Object(index_obj);
    let updated_json = serde_json::to_string(&updated_val)?;
    storage.kv_set_raw(
        OFFICIAL_DOC_PLUGIN_ID,
        OFFICIAL_DOC_INDEX_KEY_V3,
        &updated_json,
        now_ms.max(1),
    )?;
    Ok(Some((updated_val, updated_json)))
}

fn load_installed_plugin_ids(storage: &Storage) -> AppResult<HashSet<String>> {
    storage.with_main_db(|conn| {
        let mut stmt = conn.prepare("SELECT plugin_id FROM installed_plugins")?;
        let mut rows = stmt.query([])?;
        let mut out = HashSet::new();
        while let Some(row) = rows.next()? {
            let pid: String = row.get(0)?;
            out.insert(pid);
        }
        Ok(out)
    })
}

// -----------------------------------------------------------------------------
// Smart L2 JSON Merges for Built-in Structured Plugins
// -----------------------------------------------------------------------------

pub(crate) fn try_smart_l2_merge(
    plugin_id: &str,
    key: &str,
    local: &JsonValue,
    remote: &JsonValue,
) -> Option<JsonValue> {
    if plugin_id == LEDGER_PLUGIN_ID && key == LEDGER_STATE_KEY_V2 {
        return try_merge_ledger_state_v2(local, remote);
    }
    if plugin_id == OFFICIAL_DOC_PLUGIN_ID && key == OFFICIAL_DOC_INDEX_KEY_V3 {
        return try_merge_official_doc_index_v3(local, remote);
    }
    None
}

fn item_updated_ts(item: &JsonValue) -> i64 {
    item.get("updatedAt")
        .and_then(|v| v.as_i64())
        .or_else(|| item.get("updated_at").and_then(|v| v.as_i64()))
        .or_else(|| item.get("createdAt").and_then(|v| v.as_i64()))
        .or_else(|| item.get("created_at").and_then(|v| v.as_i64()))
        .unwrap_or(0)
}

fn merge_object_array_by_id(local_arr: &[JsonValue], remote_arr: &[JsonValue]) -> Vec<JsonValue> {
    let mut by_id: BTreeMap<String, JsonValue> = BTreeMap::new();
    let mut unnamed: Vec<JsonValue> = Vec::new();

    for item in local_arr {
        if let Some(id) = item
            .get("id")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
        {
            by_id.insert(id.to_string(), item.clone());
        } else {
            unnamed.push(item.clone());
        }
    }

    for item in remote_arr {
        if let Some(id) = item
            .get("id")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
        {
            match by_id.get(id) {
                None => {
                    by_id.insert(id.to_string(), item.clone());
                }
                Some(existing) => {
                    if item_updated_ts(item) > item_updated_ts(existing) {
                        by_id.insert(id.to_string(), item.clone());
                    }
                }
            }
        } else if !unnamed.contains(item) {
            unnamed.push(item.clone());
        }
    }

    let mut out: Vec<JsonValue> = by_id.into_values().collect();
    out.extend(unnamed);
    out
}

pub fn try_merge_ledger_state_v2(local: &JsonValue, remote: &JsonValue) -> Option<JsonValue> {
    let (JsonValue::Object(local_obj), JsonValue::Object(remote_obj)) = (local, remote) else {
        return None;
    };

    let local_books = local_obj
        .get("books")
        .and_then(|v| v.as_array())
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    let remote_books = remote_obj
        .get("books")
        .and_then(|v| v.as_array())
        .map(Vec::as_slice)
        .unwrap_or(&[]);

    let local_txs = local_obj
        .get("transactions")
        .and_then(|v| v.as_array())
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    let remote_txs = remote_obj
        .get("transactions")
        .and_then(|v| v.as_array())
        .map(Vec::as_slice)
        .unwrap_or(&[]);

    let merged_books = merge_object_array_by_id(local_books, remote_books);
    let mut merged_txs = merge_object_array_by_id(local_txs, remote_txs);
    merged_txs.sort_by(|a, b| {
        let da = a.get("date").and_then(|v| v.as_str()).unwrap_or("");
        let db = b.get("date").and_then(|v| v.as_str()).unwrap_or("");
        db.cmp(da)
            .then_with(|| item_updated_ts(b).cmp(&item_updated_ts(a)))
            .then_with(|| {
                let ia = a.get("id").and_then(|v| v.as_str()).unwrap_or("");
                let ib = b.get("id").and_then(|v| v.as_str()).unwrap_or("");
                ia.cmp(ib)
            })
    });

    let mut merged: JsonMap<String, JsonValue> = local_obj.clone();
    merged.insert("version".to_string(), JsonValue::from(2));
    merged.insert("books".to_string(), JsonValue::Array(merged_books));
    merged.insert("transactions".to_string(), JsonValue::Array(merged_txs));

    // Preserve local activeBookId / activeMonth; fall back to remote only if local is empty.
    let local_active_book = local_obj
        .get("activeBookId")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if local_active_book.is_empty() {
        if let Some(rb) = remote_obj.get("activeBookId") {
            merged.insert("activeBookId".to_string(), rb.clone());
        }
    }
    let local_active_month = local_obj
        .get("activeMonth")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if local_active_month.is_empty() {
        if let Some(rm) = remote_obj.get("activeMonth") {
            merged.insert("activeMonth".to_string(), rm.clone());
        }
    }

    let local_init = local_obj.get("initialized").and_then(|v| v.as_bool());
    let remote_init = remote_obj.get("initialized").and_then(|v| v.as_bool());
    if local_init.is_some() || remote_init.is_some() {
        let initialized = local_init.unwrap_or(false) || remote_init.unwrap_or(false);
        merged.insert("initialized".to_string(), JsonValue::Bool(initialized));
    }

    Some(JsonValue::Object(merged))
}

pub fn try_merge_official_doc_index_v3(local: &JsonValue, remote: &JsonValue) -> Option<JsonValue> {
    let (JsonValue::Object(local_obj), JsonValue::Object(remote_obj)) = (local, remote) else {
        return None;
    };

    let local_items = local_obj
        .get("items")
        .and_then(|v| v.as_array())
        .map(Vec::as_slice)
        .unwrap_or(&[]);
    let remote_items = remote_obj
        .get("items")
        .and_then(|v| v.as_array())
        .map(Vec::as_slice)
        .unwrap_or(&[]);

    let mut merged_items = merge_object_array_by_id(local_items, remote_items);
    merged_items.sort_by(|a, b| {
        item_updated_ts(b)
            .cmp(&item_updated_ts(a))
            .then_with(|| {
                let ia = a.get("id").and_then(|v| v.as_str()).unwrap_or("");
                let ib = b.get("id").and_then(|v| v.as_str()).unwrap_or("");
                ia.cmp(ib)
            })
    });

    let mut merged: JsonMap<String, JsonValue> = local_obj.clone();
    merged.insert("version".to_string(), JsonValue::from(3));
    merged.insert("items".to_string(), JsonValue::Array(merged_items));

    let local_active = local_obj
        .get("activeDraftId")
        .and_then(|v| v.as_str())
        .unwrap_or("");
    if local_active.is_empty() {
        if let Some(ra) = remote_obj.get("activeDraftId") {
            merged.insert("activeDraftId".to_string(), ra.clone());
        }
    }

    let privacy_ack = local_obj
        .get("privacyAcknowledged")
        .and_then(|v| v.as_bool())
        .unwrap_or(false)
        || remote_obj
            .get("privacyAcknowledged")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
    merged.insert(
        "privacyAcknowledged".to_string(),
        JsonValue::Bool(privacy_ack),
    );

    Some(JsonValue::Object(merged))
}
