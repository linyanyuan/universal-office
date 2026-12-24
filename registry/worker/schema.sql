-- Universal Office Plugin Marketplace — Cloudflare D1 (SQLite) Schema
-- Initialize with:
--   npx wrangler d1 execute universal-office-market --remote --file=./schema.sql

CREATE TABLE IF NOT EXISTS plugin_stats (
  plugin_id TEXT PRIMARY KEY,
  downloads INTEGER NOT NULL DEFAULT 0,
  rating_sum INTEGER NOT NULL DEFAULT 0,
  rating_count INTEGER NOT NULL DEFAULT 0,
  star_1 INTEGER NOT NULL DEFAULT 0,
  star_2 INTEGER NOT NULL DEFAULT 0,
  star_3 INTEGER NOT NULL DEFAULT 0,
  star_4 INTEGER NOT NULL DEFAULT 0,
  star_5 INTEGER NOT NULL DEFAULT 0,
  tag_counts TEXT NOT NULL DEFAULT '{}',
  report_count_7d INTEGER NOT NULL DEFAULT 0,
  health_status TEXT NOT NULL DEFAULT 'healthy'
    CHECK (health_status IN ('healthy', 'degraded', 'broken', 'yanked')),
  yanked_reason TEXT,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_plugin_stats_health
  ON plugin_stats (health_status);

CREATE TABLE IF NOT EXISTS plugin_ratings (
  plugin_id TEXT NOT NULL,
  device_hash TEXT NOT NULL,
  score INTEGER NOT NULL CHECK (score BETWEEN 1 AND 5),
  tags TEXT NOT NULL DEFAULT '[]',
  version TEXT NOT NULL DEFAULT '',
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (plugin_id, device_hash)
);

CREATE INDEX IF NOT EXISTS idx_plugin_ratings_plugin_updated
  ON plugin_ratings (plugin_id, updated_at);

CREATE TABLE IF NOT EXISTS install_dedup (
  plugin_id TEXT NOT NULL,
  device_hash TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  PRIMARY KEY (plugin_id, device_hash)
);

CREATE INDEX IF NOT EXISTS idx_install_dedup_plugin_created
  ON install_dedup (plugin_id, created_at);

CREATE TABLE IF NOT EXISTS plugin_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plugin_id TEXT NOT NULL,
  version TEXT NOT NULL DEFAULT '',
  device_hash TEXT NOT NULL,
  reason TEXT NOT NULL,
  detail TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_plugin_reports_plugin_created
  ON plugin_reports (plugin_id, created_at);

-- Supports fast 24h deduplication per (plugin_id, version, device_hash)
CREATE INDEX IF NOT EXISTS idx_plugin_reports_dedup_24h
  ON plugin_reports (plugin_id, version, device_hash, created_at);

CREATE TABLE IF NOT EXISTS plugin_owners (
  plugin_id TEXT PRIMARY KEY,
  manage_token_hash TEXT NOT NULL,
  author_name TEXT,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_plugin_owners_created
  ON plugin_owners (created_at);

CREATE TABLE IF NOT EXISTS plugin_submissions (
  plugin_id TEXT PRIMARY KEY,
  name TEXT,
  version TEXT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'plugin',
  author_name TEXT,
  pr_number INTEGER,
  pr_url TEXT,
  branch_name TEXT,
  status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (status IN ('pending_review', 'changes_requested', 'published', 'yanked', 'withdrawn', 'deleted')),
  feedback TEXT,
  updated_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_plugin_submissions_status
  ON plugin_submissions (status, updated_at);

CREATE TABLE IF NOT EXISTS feedback_reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ticket_id TEXT NOT NULL UNIQUE,
  category TEXT NOT NULL
    CHECK (category IN ('bug', 'feature', 'plugin', 'ai_sync', 'developer')),
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  plugin_id TEXT,
  sdk_ref TEXT,
  contact TEXT,
  device_hash TEXT NOT NULL,
  env_json TEXT NOT NULL DEFAULT '{}',
  logs_excerpt TEXT,
  screenshot_count INTEGER NOT NULL DEFAULT 0,
  screenshots_json TEXT,
  issue_number INTEGER,
  issue_url TEXT,
  status TEXT NOT NULL DEFAULT 'open'
    CHECK (status IN ('open', 'triaged', 'resolved', 'closed')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_feedback_reports_device_created
  ON feedback_reports (device_hash, created_at);

CREATE INDEX IF NOT EXISTS idx_feedback_reports_status_created
  ON feedback_reports (status, created_at);
