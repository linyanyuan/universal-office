use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use chrono::Utc;
use rusqlite::types::{Value as SqlValue, ValueRef};
use rusqlite::{params, params_from_iter, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{Map as JsonMap, Number as JsonNumber, Value as JsonValue};

use crate::error::{AppError, AppResult};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SqlExecuteResult {
    pub rows_affected: usize,
    pub last_insert_id: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchDocInput {
    pub plugin_id: String,
    pub doc_id: String,
    pub title: String,
    pub content: String,
    #[serde(default)]
    pub tags: Vec<String>,
    pub updated_at: Option<i64>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub plugin_id: String,
    pub doc_id: String,
    pub title: String,
    pub snippet: String,
    pub tags: Vec<String>,
    pub score: f64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiSessionRecord {
    pub id: String,
    pub title: String,
    pub provider_id: Option<String>,
    pub model_id: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AiMessageRecord {
    pub id: String,
    pub session_id: String,
    pub role: String,
    pub payload_json: String,
    pub created_at: i64,
}

#[derive(Debug)]
pub struct Storage {
    app_data_dir: PathBuf,
    main_db: Mutex<Connection>,
    plugin_dbs: Mutex<HashMap<String, Arc<Mutex<Connection>>>>,
}

/// Validates plugin IDs against `^[a-z0-9][a-z0-9.-]{1,62}$` and blocks `..`.
pub fn validate_plugin_id(plugin_id: &str) -> AppResult<()> {
    let bytes = plugin_id.as_bytes();
    if bytes.len() < 2 || bytes.len() > 63 {
        return Err(AppError::Validation(format!(
            "Invalid plugin_id length: '{plugin_id}'"
        )));
    }
    let first = bytes[0];
    if !(first.is_ascii_lowercase() || first.is_ascii_digit()) {
        return Err(AppError::Validation(format!(
            "Invalid plugin_id start character: '{plugin_id}'"
        )));
    }
    if !bytes
        .iter()
        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || *b == b'.' || *b == b'-')
    {
        return Err(AppError::Validation(format!(
            "Invalid characters in plugin_id: '{plugin_id}'"
        )));
    }
    if plugin_id.contains("..") || plugin_id.ends_with('.') {
        return Err(AppError::Validation(format!(
            "Invalid dot sequence in plugin_id: '{plugin_id}'"
        )));
    }
    Ok(())
}

impl Storage {
    pub fn new(app_data_dir: impl Into<PathBuf>) -> AppResult<Self> {
        let app_data_dir = app_data_dir.into();
        let data_dir = app_data_dir.join("data");
        let plugins_data_dir = data_dir.join("plugins");
        let attachments_dir = data_dir.join("attachments");
        let plugins_dir = app_data_dir.join("plugins");
        let cache_dir = app_data_dir.join("cache");
        let logs_dir = app_data_dir.join("logs");

        for dir in [
            &data_dir,
            &plugins_data_dir,
            &attachments_dir,
            &plugins_dir,
            &cache_dir,
            &logs_dir,
        ] {
            fs::create_dir_all(dir)?;
        }

        let db_path = data_dir.join("office.db");
        let conn = open_sqlite(&db_path)?;
        init_main_schema(&conn)?;

        Ok(Self {
            app_data_dir,
            main_db: Mutex::new(conn),
            plugin_dbs: Mutex::new(HashMap::new()),
        })
    }

    pub fn app_data_dir(&self) -> &Path {
        &self.app_data_dir
    }

    pub fn plugins_install_root(&self) -> PathBuf {
        self.app_data_dir.join("plugins")
    }

    pub fn plugin_db_path(&self, plugin_id: &str) -> AppResult<PathBuf> {
        validate_plugin_id(plugin_id)?;
        Ok(self
            .app_data_dir
            .join("data")
            .join("plugins")
            .join(format!("{plugin_id}.db")))
    }

    pub fn plugin_attachments_dir(&self, plugin_id: &str) -> AppResult<PathBuf> {
        validate_plugin_id(plugin_id)?;
        Ok(self
            .app_data_dir
            .join("data")
            .join("attachments")
            .join(plugin_id))
    }

    pub fn with_main_db<T, F>(&self, f: F) -> AppResult<T>
    where
        F: FnOnce(&mut Connection) -> AppResult<T>,
    {
        let mut conn = self
            .main_db
            .lock()
            .map_err(|_| AppError::Internal("Main DB lock poisoned".into()))?;
        f(&mut conn)
    }

    /// Flushes WAL pages into the main `.db` file and every cached plugin `.db` file.
    pub fn checkpoint_all(&self) -> AppResult<()> {
        self.with_main_db(|conn| {
            conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")?;
            Ok(())
        })?;

        let plugin_handles: Vec<Arc<Mutex<Connection>>> = {
            let cache = self
                .plugin_dbs
                .lock()
                .map_err(|_| AppError::Internal("Plugin DB cache lock poisoned".into()))?;
            cache.values().cloned().collect()
        };

        for handle in plugin_handles {
            let conn = handle
                .lock()
                .map_err(|_| AppError::Internal("Plugin DB lock poisoned".into()))?;
            conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);")?;
        }

        Ok(())
    }

    // -------------------------------------------------------------------------
    // KV Storage
    // -------------------------------------------------------------------------

    pub fn kv_get(&self, plugin_id: &str, key: &str) -> AppResult<Option<JsonValue>> {
        validate_plugin_id(plugin_id)?;
        if key.is_empty() {
            return Err(AppError::Validation("KV key cannot be empty".into()));
        }
        self.with_main_db(|conn| {
            let raw: Option<String> = conn
                .query_row(
                    "SELECT value_json FROM plugin_kv WHERE namespace = ?1 AND key = ?2",
                    params![plugin_id, key],
                    |row| row.get(0),
                )
                .optional()?;
            match raw {
                Some(text) => Ok(Some(serde_json::from_str(&text)?)),
                None => Ok(None),
            }
        })
    }

    pub fn kv_set(&self, plugin_id: &str, key: &str, value: &JsonValue) -> AppResult<()> {
        validate_plugin_id(plugin_id)?;
        if key.is_empty() {
            return Err(AppError::Validation("KV key cannot be empty".into()));
        }
        let serialized = serde_json::to_string(value)?;
        let now = Utc::now().timestamp_millis();
        self.with_main_db(|conn| {
            conn.execute(
                "INSERT INTO plugin_kv (namespace, key, value_json, updated_at)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(namespace, key) DO UPDATE SET
                   value_json = excluded.value_json,
                   updated_at = excluded.updated_at",
                params![plugin_id, key, serialized, now],
            )?;
            Ok(())
        })
    }

    pub fn kv_del(&self, plugin_id: &str, key: &str) -> AppResult<()> {
        validate_plugin_id(plugin_id)?;
        if key.is_empty() {
            return Err(AppError::Validation("KV key cannot be empty".into()));
        }
        self.with_main_db(|conn| {
            conn.execute(
                "DELETE FROM plugin_kv WHERE namespace = ?1 AND key = ?2",
                params![plugin_id, key],
            )?;
            Ok(())
        })
    }

    pub fn kv_delete(&self, namespace: &str, key: &str) -> AppResult<()> {
        self.kv_del(namespace, key)
    }

    pub fn kv_list_namespace(&self, namespace: &str) -> AppResult<Vec<(String, String, i64)>> {
        validate_plugin_id(namespace)?;
        self.with_main_db(|conn| {
            let mut stmt = conn.prepare(
                "SELECT key, value_json, updated_at
                 FROM plugin_kv
                 WHERE namespace = ?1
                 ORDER BY key ASC",
            )?;
            let mut rows = stmt.query(params![namespace])?;
            let mut out = Vec::new();
            while let Some(row) = rows.next()? {
                out.push((row.get(0)?, row.get(1)?, row.get(2)?));
            }
            Ok(out)
        })
    }

    pub fn kv_namespace_stats(&self) -> AppResult<Vec<(String, usize, u64)>> {
        self.with_main_db(|conn| {
            let mut stmt = conn.prepare(
                "SELECT namespace, COUNT(*), COALESCE(SUM(LENGTH(CAST(value_json AS BLOB))), 0)
                 FROM plugin_kv
                 GROUP BY namespace
                 ORDER BY namespace ASC",
            )?;
            let mut rows = stmt.query([])?;
            let mut out = Vec::new();
            while let Some(row) = rows.next()? {
                let ns: String = row.get(0)?;
                let count: i64 = row.get(1)?;
                let bytes: i64 = row.get(2)?;
                out.push((ns, count.max(0) as usize, bytes.max(0) as u64));
            }
            Ok(out)
        })
    }

    pub(crate) fn kv_set_raw(
        &self,
        namespace: &str,
        key: &str,
        value_json: &str,
        updated_at: i64,
    ) -> AppResult<()> {
        validate_plugin_id(namespace)?;
        if key.is_empty() {
            return Err(AppError::Validation("KV key cannot be empty".into()));
        }
        self.with_main_db(|conn| {
            conn.execute(
                "INSERT INTO plugin_kv (namespace, key, value_json, updated_at)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(namespace, key) DO UPDATE SET
                   value_json = excluded.value_json,
                   updated_at = excluded.updated_at",
                params![namespace, key, value_json, updated_at],
            )?;
            Ok(())
        })
    }

    // -------------------------------------------------------------------------
    // Per-Plugin Isolated SQLite DB
    // -------------------------------------------------------------------------

    fn get_plugin_db(&self, plugin_id: &str) -> AppResult<Arc<Mutex<Connection>>> {
        validate_plugin_id(plugin_id)?;
        let mut cache = self
            .plugin_dbs
            .lock()
            .map_err(|_| AppError::Internal("Plugin DB cache lock poisoned".into()))?;
        if let Some(existing) = cache.get(plugin_id) {
            return Ok(Arc::clone(existing));
        }

        let db_path = self.plugin_db_path(plugin_id)?;
        if let Some(parent) = db_path.parent() {
            fs::create_dir_all(parent)?;
        }
        let conn = open_sqlite(&db_path)?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS _uoffice_migrations (
                version INTEGER PRIMARY KEY,
                applied_at INTEGER NOT NULL
            );",
        )?;

        let handle = Arc::new(Mutex::new(conn));
        cache.insert(plugin_id.to_string(), Arc::clone(&handle));
        Ok(handle)
    }

    pub fn sql_migrate(
        &self,
        plugin_id: &str,
        version: i64,
        statements: &[String],
    ) -> AppResult<()> {
        if version <= 0 {
            return Err(AppError::Validation(
                "Migration version must be a positive integer".into(),
            ));
        }
        for stmt in statements {
            validate_single_plugin_sql(stmt)?;
        }

        let db = self.get_plugin_db(plugin_id)?;
        let mut conn = db
            .lock()
            .map_err(|_| AppError::Internal("Plugin DB lock poisoned".into()))?;

        let already_applied: Option<i64> = conn
            .query_row(
                "SELECT version FROM _uoffice_migrations WHERE version = ?1",
                params![version],
                |row| row.get(0),
            )
            .optional()?;
        if already_applied.is_some() {
            return Ok(());
        }

        let tx = conn.transaction()?;
        for stmt in statements {
            let trimmed = stmt.trim();
            if !trimmed.is_empty() {
                tx.execute(trimmed, [])?;
            }
        }
        tx.execute(
            "INSERT INTO _uoffice_migrations (version, applied_at) VALUES (?1, ?2)",
            params![version, Utc::now().timestamp_millis()],
        )?;
        tx.commit()?;
        Ok(())
    }

    pub fn sql_query(
        &self,
        plugin_id: &str,
        sql: &str,
        params_json: &[JsonValue],
    ) -> AppResult<Vec<JsonMap<String, JsonValue>>> {
        let safe_sql = validate_single_plugin_sql(sql)?;
        let sql_params: Vec<SqlValue> = params_json.iter().map(json_to_sql_value).collect();

        let db = self.get_plugin_db(plugin_id)?;
        let conn = db
            .lock()
            .map_err(|_| AppError::Internal("Plugin DB lock poisoned".into()))?;

        let mut stmt = conn.prepare(safe_sql)?;
        let column_names: Vec<String> = stmt
            .column_names()
            .into_iter()
            .map(|s| s.to_string())
            .collect();

        let mut rows = stmt.query(params_from_iter(sql_params.iter()))?;
        let mut out = Vec::new();

        while let Some(row) = rows.next()? {
            let mut obj = JsonMap::with_capacity(column_names.len());
            for (idx, col_name) in column_names.iter().enumerate() {
                let val_ref = row.get_ref(idx)?;
                obj.insert(col_name.clone(), sql_value_to_json(val_ref));
            }
            out.push(obj);
        }

        Ok(out)
    }

    pub fn sql_execute(
        &self,
        plugin_id: &str,
        sql: &str,
        params_json: &[JsonValue],
    ) -> AppResult<SqlExecuteResult> {
        let safe_sql = validate_single_plugin_sql(sql)?;
        let sql_params: Vec<SqlValue> = params_json.iter().map(json_to_sql_value).collect();

        let db = self.get_plugin_db(plugin_id)?;
        let conn = db
            .lock()
            .map_err(|_| AppError::Internal("Plugin DB lock poisoned".into()))?;

        let rows_affected = conn.execute(safe_sql, params_from_iter(sql_params.iter()))?;
        let last_id = conn.last_insert_rowid();
        Ok(SqlExecuteResult {
            rows_affected,
            last_insert_id: if last_id > 0 { Some(last_id) } else { None },
        })
    }

    pub fn purge_plugin_data(&self, plugin_id: &str) -> AppResult<()> {
        validate_plugin_id(plugin_id)?;

        // Drop open connection handle before removing files (required on Windows).
        {
            let mut cache = self
                .plugin_dbs
                .lock()
                .map_err(|_| AppError::Internal("Plugin DB cache lock poisoned".into()))?;
            cache.remove(plugin_id);
        }

        let db_path = self.plugin_db_path(plugin_id)?;
        for suffix in ["", "-wal", "-shm"] {
            let candidate = PathBuf::from(format!("{}{}", db_path.display(), suffix));
            if candidate.exists() {
                fs::remove_file(&candidate)?;
            }
        }

        let attach_dir = self.plugin_attachments_dir(plugin_id)?;
        if attach_dir.exists() {
            fs::remove_dir_all(&attach_dir)?;
        }

        self.with_main_db(|conn| {
            let tx = conn.transaction()?;
            tx.execute(
                "DELETE FROM plugin_kv WHERE namespace = ?1",
                params![plugin_id],
            )?;
            tx.execute(
                "DELETE FROM search_fts WHERE plugin_id = ?1",
                params![plugin_id],
            )?;
            tx.execute(
                "DELETE FROM search_chunks WHERE plugin_id = ?1",
                params![plugin_id],
            )?;
            tx.execute(
                "DELETE FROM plugin_permissions WHERE plugin_id = ?1",
                params![plugin_id],
            )?;
            tx.commit()?;
            Ok(())
        })
    }

    // -------------------------------------------------------------------------
    // Global FTS5 Search (Trigram + LIKE fallback for 1-2 char queries)
    // -------------------------------------------------------------------------

    pub fn search_upsert_doc(&self, doc: &SearchDocInput) -> AppResult<()> {
        validate_plugin_id(&doc.plugin_id)?;
        if doc.doc_id.trim().is_empty() {
            return Err(AppError::Validation("doc_id cannot be empty".into()));
        }
        let tags_joined = doc.tags.join(" ");
        self.with_main_db(|conn| {
            let tx = conn.transaction()?;
            tx.execute(
                "DELETE FROM search_fts WHERE plugin_id = ?1 AND doc_id = ?2",
                params![&doc.plugin_id, &doc.doc_id],
            )?;
            tx.execute(
                "INSERT INTO search_fts (plugin_id, doc_id, title, content, tags)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
                params![
                    &doc.plugin_id,
                    &doc.doc_id,
                    &doc.title,
                    &doc.content,
                    &tags_joined
                ],
            )?;
            tx.commit()?;
            Ok(())
        })
    }

    pub fn search_remove_doc(&self, plugin_id: &str, doc_id: &str) -> AppResult<()> {
        validate_plugin_id(plugin_id)?;
        self.with_main_db(|conn| {
            conn.execute(
                "DELETE FROM search_fts WHERE plugin_id = ?1 AND doc_id = ?2",
                params![plugin_id, doc_id],
            )?;
            Ok(())
        })
    }

    pub fn search_query(
        &self,
        query: &str,
        plugin_ids: Option<&[String]>,
        limit: usize,
    ) -> AppResult<Vec<SearchHit>> {
        let trimmed = query.trim();
        if trimmed.is_empty() {
            return Ok(Vec::new());
        }
        let effective_limit = if limit == 0 { 20 } else { limit.min(200) } as i64;

        if let Some(ids) = plugin_ids {
            for id in ids {
                validate_plugin_id(id)?;
            }
            if ids.is_empty() {
                return Ok(Vec::new());
            }
        }

        let tokens: Vec<&str> = trimmed.split_whitespace().collect();
        let can_use_trigram = !tokens.is_empty() && tokens.iter().all(|t| t.chars().count() >= 3);

        self.with_main_db(|conn| {
            if can_use_trigram {
                let fts_query = tokens
                    .iter()
                    .map(|t| format!("\"{}\"", t.replace('"', "\"\"")))
                    .collect::<Vec<_>>()
                    .join(" ");

                let hits = run_fts_query(conn, &fts_query, plugin_ids, effective_limit)?;
                if !hits.is_empty() {
                    return Ok(hits);
                }
            }

            run_like_fallback_query(conn, trimmed, plugin_ids, effective_limit)
        })
    }

    // -------------------------------------------------------------------------
    // AI Sessions & Messages Persistence
    // -------------------------------------------------------------------------

    pub fn ai_session_list(&self) -> AppResult<Vec<AiSessionRecord>> {
        self.with_main_db(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, title, provider_id, model_id, created_at, updated_at
                 FROM ai_sessions
                 ORDER BY updated_at DESC, id ASC",
            )?;
            let mut rows = stmt.query([])?;
            let mut out = Vec::new();
            while let Some(row) = rows.next()? {
                out.push(AiSessionRecord {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    provider_id: row.get(2)?,
                    model_id: row.get(3)?,
                    created_at: row.get(4)?,
                    updated_at: row.get(5)?,
                });
            }
            Ok(out)
        })
    }

    pub fn ai_session_save(&self, session: &AiSessionRecord) -> AppResult<()> {
        let id = session.id.trim();
        if id.is_empty() {
            return Err(AppError::Validation("Session id cannot be empty".into()));
        }
        let now = Utc::now().timestamp_millis();
        let created_at = if session.created_at > 0 {
            session.created_at
        } else {
            now
        };
        let updated_at = if session.updated_at > 0 {
            session.updated_at
        } else {
            now
        };

        self.with_main_db(|conn| {
            conn.execute(
                "INSERT INTO ai_sessions (id, title, provider_id, model_id, created_at, updated_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)
                 ON CONFLICT(id) DO UPDATE SET
                    title = excluded.title,
                    provider_id = excluded.provider_id,
                    model_id = excluded.model_id,
                    updated_at = excluded.updated_at",
                params![
                    id,
                    &session.title,
                    &session.provider_id,
                    &session.model_id,
                    created_at,
                    updated_at
                ],
            )?;
            Ok(())
        })
    }

    pub fn ai_session_delete(&self, session_id: &str) -> AppResult<()> {
        let id = session_id.trim();
        if id.is_empty() {
            return Err(AppError::Validation("Session id cannot be empty".into()));
        }
        self.with_main_db(|conn| {
            conn.execute("DELETE FROM ai_sessions WHERE id = ?1", params![id])?;
            Ok(())
        })
    }

    pub fn ai_message_list(&self, session_id: &str) -> AppResult<Vec<AiMessageRecord>> {
        let sid = session_id.trim();
        if sid.is_empty() {
            return Err(AppError::Validation("Session id cannot be empty".into()));
        }
        self.with_main_db(|conn| {
            let mut stmt = conn.prepare(
                "SELECT id, session_id, role, payload_json, created_at
                 FROM ai_messages
                 WHERE session_id = ?1
                 ORDER BY created_at ASC, rowid ASC",
            )?;
            let mut rows = stmt.query(params![sid])?;
            let mut out = Vec::new();
            while let Some(row) = rows.next()? {
                out.push(AiMessageRecord {
                    id: row.get(0)?,
                    session_id: row.get(1)?,
                    role: row.get(2)?,
                    payload_json: row.get(3)?,
                    created_at: row.get(4)?,
                });
            }
            Ok(out)
        })
    }

    pub fn ai_message_save(&self, message: &AiMessageRecord) -> AppResult<()> {
        let id = message.id.trim();
        if id.is_empty() {
            return Err(AppError::Validation("Message id cannot be empty".into()));
        }
        let sid = message.session_id.trim();
        if sid.is_empty() {
            return Err(AppError::Validation("Session id cannot be empty".into()));
        }
        let role = message.role.trim();
        if role.is_empty() {
            return Err(AppError::Validation("Message role cannot be empty".into()));
        }
        let now = Utc::now().timestamp_millis();
        let created_at = if message.created_at > 0 {
            message.created_at
        } else {
            now
        };

        self.with_main_db(|conn| {
            conn.execute(
                "INSERT INTO ai_messages (id, session_id, role, payload_json, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(id) DO UPDATE SET
                    session_id = excluded.session_id,
                    role = excluded.role,
                    payload_json = excluded.payload_json,
                    created_at = excluded.created_at",
                params![id, sid, role, &message.payload_json, created_at],
            )?;
            Ok(())
        })
    }
}

fn open_sqlite(path: &Path) -> AppResult<Connection> {
    let conn = Connection::open(path)?;
    conn.busy_timeout(Duration::from_secs(5))?;
    conn.pragma_update(None, "journal_mode", "WAL")?;
    conn.pragma_update(None, "foreign_keys", "ON")?;
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    Ok(conn)
}

fn init_main_schema(conn: &Connection) -> AppResult<()> {
    conn.execute_batch(
        r#"
        CREATE TABLE IF NOT EXISTS installed_plugins (
            plugin_id TEXT PRIMARY KEY,
            version TEXT NOT NULL,
            is_builtin INTEGER NOT NULL DEFAULT 0,
            enabled INTEGER NOT NULL DEFAULT 1,
            install_path TEXT NOT NULL,
            manifest_json TEXT NOT NULL,
            sha256 TEXT NOT NULL,
            sort_order INTEGER NOT NULL DEFAULT 100,
            installed_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS plugin_permissions (
            plugin_id TEXT NOT NULL,
            permission TEXT NOT NULL,
            status TEXT NOT NULL CHECK (status IN ('granted', 'denied', 'ask')),
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (plugin_id, permission)
        );

        CREATE TABLE IF NOT EXISTS plugin_kv (
            namespace TEXT NOT NULL,
            key TEXT NOT NULL,
            value_json TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            PRIMARY KEY (namespace, key)
        );

        CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
            plugin_id UNINDEXED,
            doc_id UNINDEXED,
            title,
            content,
            tags,
            tokenize = 'trigram'
        );

        CREATE TABLE IF NOT EXISTS search_chunks (
            chunk_id TEXT PRIMARY KEY,
            plugin_id TEXT NOT NULL,
            doc_id TEXT NOT NULL,
            chunk_index INTEGER NOT NULL,
            chunk_text TEXT NOT NULL,
            embedding BLOB,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS host_meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS ai_providers (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            protocol TEXT NOT NULL,
            base_url TEXT NOT NULL,
            models_json TEXT NOT NULL,
            default_model TEXT NOT NULL,
            enabled INTEGER NOT NULL DEFAULT 1,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS ai_sessions (
            id TEXT PRIMARY KEY,
            title TEXT NOT NULL,
            provider_id TEXT,
            model_id TEXT,
            created_at INTEGER NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS ai_messages (
            id TEXT PRIMARY KEY,
            session_id TEXT NOT NULL REFERENCES ai_sessions(id) ON DELETE CASCADE,
            role TEXT NOT NULL,
            payload_json TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_ai_messages_session_created
            ON ai_messages(session_id, created_at);

        CREATE TABLE IF NOT EXISTS sync_config (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            config_json TEXT NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS sync_entities (
            entity_type TEXT NOT NULL,
            entity_id TEXT NOT NULL,
            rev INTEGER NOT NULL DEFAULT 1,
            sha256 TEXT NOT NULL,
            updated_at INTEGER NOT NULL,
            deleted_at INTEGER,
            remote_etag TEXT,
            PRIMARY KEY (entity_type, entity_id)
        );

        CREATE TABLE IF NOT EXISTS sync_logs (
            id TEXT PRIMARY KEY,
            result_json TEXT NOT NULL,
            created_at INTEGER NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_sync_logs_created
            ON sync_logs(created_at DESC);
        "#,
    )?;

    migrate_ai_providers_columns(conn)?;
    seed_default_ai_providers(conn)?;
    Ok(())
}

fn migrate_ai_providers_columns(conn: &Connection) -> AppResult<()> {
    let mut existing_cols = HashSet::new();
    {
        let mut stmt = conn.prepare("PRAGMA table_info(ai_providers)")?;
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            let col_name: String = row.get(1)?;
            existing_cols.insert(col_name);
        }
    }

    let migrations: [(&str, &str); 4] = [
        (
            "mode",
            "ALTER TABLE ai_providers ADD COLUMN mode TEXT NOT NULL DEFAULT 'cloud'",
        ),
        (
            "headers_json",
            "ALTER TABLE ai_providers ADD COLUMN headers_json TEXT NOT NULL DEFAULT '{}'",
        ),
        (
            "timeout_secs",
            "ALTER TABLE ai_providers ADD COLUMN timeout_secs INTEGER NOT NULL DEFAULT 60",
        ),
        (
            "proxy_url",
            "ALTER TABLE ai_providers ADD COLUMN proxy_url TEXT",
        ),
    ];

    for (col_name, ddl) in migrations {
        if !existing_cols.contains(col_name) {
            conn.execute(ddl, [])?;
        }
    }

    Ok(())
}

fn seed_default_ai_providers(conn: &Connection) -> AppResult<()> {
    let seeded: Option<String> = conn
        .query_row(
            "SELECT value FROM host_meta WHERE key = 'ai_providers_seeded'",
            [],
            |row| row.get(0),
        )
        .optional()?;

    if seeded.as_deref() == Some("1") {
        return Ok(());
    }

    let count: i64 = conn.query_row("SELECT COUNT(*) FROM ai_providers", [], |row| row.get(0))?;

    if count == 0 {
        let now = Utc::now().timestamp_millis();
        let defaults: [(&str, &str, &str, &str, &[&str], &str, &str); 5] = [
            (
                "deepseek",
                "DeepSeek",
                "openai_compatible",
                "https://api.deepseek.com/v1",
                &["deepseek-chat", "deepseek-reasoner"],
                "deepseek-chat",
                "cloud",
            ),
            (
                "openai",
                "OpenAI",
                "openai_compatible",
                "https://api.openai.com/v1",
                &["gpt-4.1-mini", "gpt-4.1", "o4-mini", "gpt-4o-mini"],
                "gpt-4.1-mini",
                "cloud",
            ),
            (
                "anthropic",
                "Anthropic",
                "anthropic",
                "https://api.anthropic.com/v1",
                &[
                    "claude-sonnet-4-5",
                    "claude-sonnet-4-20250514",
                    "claude-haiku-4-5",
                ],
                "claude-sonnet-4-5",
                "cloud",
            ),
            (
                "google",
                "Google Gemini",
                "google",
                "https://generativelanguage.googleapis.com/v1beta",
                &["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.5-flash-lite"],
                "gemini-2.5-flash",
                "cloud",
            ),
            (
                "ollama",
                "Ollama 本地模型",
                "openai_compatible",
                "http://localhost:11434/v1",
                &["qwen3:14b", "qwen3:8b", "qwen2.5:14b", "llama3.1:8b"],
                "qwen3:14b",
                "local",
            ),
        ];

        for (idx, (id, name, protocol, base_url, models, default_model, mode)) in
            defaults.into_iter().enumerate()
        {
            let models_json = serde_json::to_string(&models)?;
            let ts = now - idx as i64;
            // Default seeded providers stay disabled until the user configures an API key or explicitly enables them
            conn.execute(
                "INSERT INTO ai_providers (
                    id, name, protocol, base_url, models_json, default_model,
                    enabled, mode, headers_json, timeout_secs, proxy_url, updated_at
                 ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, '{}', 60, NULL, ?8)",
                params![id, name, protocol, base_url, models_json, default_model, mode, ts],
            )?;
        }
    }

    conn.execute(
        "INSERT INTO host_meta (key, value) VALUES ('ai_providers_seeded', '1')
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [],
    )?;

    Ok(())
}

fn run_fts_query(
    conn: &Connection,
    fts_query: &str,
    plugin_ids: Option<&[String]>,
    limit: i64,
) -> AppResult<Vec<SearchHit>> {
    let mut sql = String::from(
        "SELECT plugin_id, doc_id, title,
                snippet(search_fts, 3, '', '', '...', 18) AS snippet,
                tags,
                bm25(search_fts) AS rank
         FROM search_fts
         WHERE search_fts MATCH ?1",
    );

    let mut params_vec: Vec<SqlValue> = vec![SqlValue::Text(fts_query.to_string())];
    if let Some(ids) = plugin_ids {
        let placeholders: Vec<String> = ids
            .iter()
            .enumerate()
            .map(|(i, _)| format!("?{}", i + 2))
            .collect();
        sql.push_str(&format!(" AND plugin_id IN ({})", placeholders.join(", ")));
        for id in ids {
            params_vec.push(SqlValue::Text(id.clone()));
        }
    }
    let limit_idx = params_vec.len() + 1;
    sql.push_str(&format!(" ORDER BY rank ASC LIMIT ?{limit_idx}"));
    params_vec.push(SqlValue::Integer(limit));

    let mut stmt = conn.prepare(&sql)?;
    let mut rows = stmt.query(params_from_iter(params_vec.iter()))?;
    let mut hits = Vec::new();

    while let Some(row) = rows.next()? {
        let tags_raw: String = row.get(4)?;
        let rank: f64 = row.get(5).unwrap_or(0.0);
        hits.push(SearchHit {
            plugin_id: row.get(0)?,
            doc_id: row.get(1)?,
            title: row.get(2)?,
            snippet: row.get(3)?,
            tags: split_tags(&tags_raw),
            score: -rank,
        });
    }
    Ok(hits)
}

fn run_like_fallback_query(
    conn: &Connection,
    query: &str,
    plugin_ids: Option<&[String]>,
    limit: i64,
) -> AppResult<Vec<SearchHit>> {
    let escaped = escape_like_pattern(query);
    let like_pattern = format!("%{escaped}%");

    let mut sql = String::from(
        "SELECT plugin_id, doc_id, title, content, tags
         FROM search_fts
         WHERE (title LIKE ?1 ESCAPE '\\' OR content LIKE ?1 ESCAPE '\\' OR tags LIKE ?1 ESCAPE '\\')",
    );

    let mut params_vec: Vec<SqlValue> = vec![SqlValue::Text(like_pattern)];
    if let Some(ids) = plugin_ids {
        let placeholders: Vec<String> = ids
            .iter()
            .enumerate()
            .map(|(i, _)| format!("?{}", i + 2))
            .collect();
        sql.push_str(&format!(" AND plugin_id IN ({})", placeholders.join(", ")));
        for id in ids {
            params_vec.push(SqlValue::Text(id.clone()));
        }
    }
    let limit_idx = params_vec.len() + 1;
    sql.push_str(&format!(" LIMIT ?{limit_idx}"));
    params_vec.push(SqlValue::Integer(limit));

    let mut stmt = conn.prepare(&sql)?;
    let mut rows = stmt.query(params_from_iter(params_vec.iter()))?;
    let mut hits = Vec::new();

    while let Some(row) = rows.next()? {
        let title: String = row.get(2)?;
        let content: String = row.get(3)?;
        let tags_raw: String = row.get(4)?;
        let snippet = build_utf8_snippet(&content, query, 120);
        let score = if title.to_lowercase().contains(&query.to_lowercase()) {
            2.0
        } else {
            1.0
        };
        hits.push(SearchHit {
            plugin_id: row.get(0)?,
            doc_id: row.get(1)?,
            title,
            snippet,
            tags: split_tags(&tags_raw),
            score,
        });
    }
    hits.sort_by(|a, b| {
        b.score
            .partial_cmp(&a.score)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    Ok(hits)
}

fn escape_like_pattern(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        match ch {
            '\\' | '%' | '_' => {
                out.push('\\');
                out.push(ch);
            }
            _ => out.push(ch),
        }
    }
    out
}

fn split_tags(raw: &str) -> Vec<String> {
    raw.split_whitespace().map(|s| s.to_string()).collect()
}

fn build_utf8_snippet(content: &str, query: &str, max_chars: usize) -> String {
    let chars: Vec<char> = content.chars().collect();
    if chars.len() <= max_chars {
        return content.to_string();
    }

    let lower_content = content.to_lowercase();
    let lower_query = query.to_lowercase();
    let match_char_idx = lower_content
        .find(&lower_query)
        .map(|byte_idx| lower_content[..byte_idx].chars().count())
        .unwrap_or(0);

    let half = max_chars / 2;
    let start = match_char_idx.saturating_sub(half);
    let end = (start + max_chars).min(chars.len());
    let mut result = String::new();
    if start > 0 {
        result.push_str("...");
    }
    for ch in &chars[start..end] {
        result.push(*ch);
    }
    if end < chars.len() {
        result.push_str("...");
    }
    result
}

/// Ensures SQL is a single statement (blocking `;` stacked injection) and rejects
/// database escape commands (`ATTACH`, `DETACH`).
pub(crate) fn validate_single_plugin_sql(sql: &str) -> AppResult<&str> {
    let trimmed = sql.trim();
    if trimmed.is_empty() {
        return Err(AppError::Validation("SQL statement cannot be empty".into()));
    }

    let bytes = trimmed.as_bytes();
    let mut i = 0;
    let mut in_single = false;
    let mut in_double = false;
    let mut in_backtick = false;
    let mut in_bracket = false;
    let mut in_line_comment = false;
    let mut in_block_comment = false;
    let mut seen_semicolon = false;
    let mut first_word = String::new();
    let mut capturing_first_word = true;

    while i < bytes.len() {
        let b = bytes[i];
        let next = bytes.get(i + 1).copied();

        if in_line_comment {
            if b == b'\n' {
                in_line_comment = false;
            }
            i += 1;
            continue;
        }
        if in_block_comment {
            if b == b'*' && next == Some(b'/') {
                in_block_comment = false;
                i += 2;
            } else {
                i += 1;
            }
            continue;
        }
        if in_single {
            if b == b'\'' {
                if next == Some(b'\'') {
                    i += 2;
                    continue;
                }
                in_single = false;
            }
            i += 1;
            continue;
        }
        if in_double {
            if b == b'"' {
                if next == Some(b'"') {
                    i += 2;
                    continue;
                }
                in_double = false;
            }
            i += 1;
            continue;
        }
        if in_backtick {
            if b == b'`' {
                in_backtick = false;
            }
            i += 1;
            continue;
        }
        if in_bracket {
            if b == b']' {
                in_bracket = false;
            }
            i += 1;
            continue;
        }

        // Comment start
        if b == b'-' && next == Some(b'-') {
            in_line_comment = true;
            i += 2;
            continue;
        }
        if b == b'/' && next == Some(b'*') {
            in_block_comment = true;
            i += 2;
            continue;
        }

        if seen_semicolon {
            if !b.is_ascii_whitespace() {
                return Err(AppError::PermissionDenied(
                    "Multi-statement SQL is prohibited".into(),
                ));
            }
            i += 1;
            continue;
        }

        if capturing_first_word {
            if b.is_ascii_alphabetic() || b == b'_' {
                first_word.push((b as char).to_ascii_uppercase());
            } else if !first_word.is_empty() {
                capturing_first_word = false;
            } else if !b.is_ascii_whitespace() {
                capturing_first_word = false;
            }
        }

        match b {
            b'\'' => in_single = true,
            b'"' => in_double = true,
            b'`' => in_backtick = true,
            b'[' => in_bracket = true,
            b';' => seen_semicolon = true,
            _ => {}
        }
        i += 1;
    }

    if in_single || in_double || in_backtick || in_bracket || in_block_comment {
        return Err(AppError::Validation(
            "Unterminated SQL literal or comment".into(),
        ));
    }

    if matches!(first_word.as_str(), "ATTACH" | "DETACH") {
        return Err(AppError::PermissionDenied(format!(
            "SQL statement '{first_word}' is not allowed in plugin database"
        )));
    }

    Ok(trimmed)
}

fn json_to_sql_value(val: &JsonValue) -> SqlValue {
    match val {
        JsonValue::Null => SqlValue::Null,
        JsonValue::Bool(b) => SqlValue::Integer(if *b { 1 } else { 0 }),
        JsonValue::Number(n) => {
            if let Some(i) = n.as_i64() {
                SqlValue::Integer(i)
            } else if let Some(u) = n.as_u64() {
                if u <= i64::MAX as u64 {
                    SqlValue::Integer(u as i64)
                } else {
                    SqlValue::Real(u as f64)
                }
            } else {
                SqlValue::Real(n.as_f64().unwrap_or(0.0))
            }
        }
        JsonValue::String(s) => SqlValue::Text(s.clone()),
        JsonValue::Array(_) | JsonValue::Object(_) => SqlValue::Text(val.to_string()),
    }
}

fn sql_value_to_json(val: ValueRef<'_>) -> JsonValue {
    match val {
        ValueRef::Null => JsonValue::Null,
        ValueRef::Integer(i) => JsonValue::Number(JsonNumber::from(i)),
        ValueRef::Real(f) => JsonNumber::from_f64(f)
            .map(JsonValue::Number)
            .unwrap_or(JsonValue::Null),
        ValueRef::Text(bytes) => JsonValue::String(String::from_utf8_lossy(bytes).into_owned()),
        ValueRef::Blob(bytes) => {
            JsonValue::Array(bytes.iter().map(|b| JsonValue::from(*b)).collect())
        }
    }
}
