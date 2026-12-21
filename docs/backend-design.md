# Universal Office 后端架构设计（Rust `office-core` + Tauri 2）

> 关联文档：[architecture-and-plugin-sdk.md](./architecture-and-plugin-sdk.md) · [frontend-design.md](./frontend-design.md)

## 1. 后端分层原则

- **业务零耦合框架**：全部核心能力（存储、检索、插件管理、LLM 代理、密钥托管、同步）实现在独立 Rust Crate `crates/office-core`。
- **薄 Tauri 壳层**：`apps/universal-office/src-tauri` 仅负责应用生命周期、窗口控制、注册 `uplugin://` 协议，以及将 Tauri Commands/Channels 转发至 `office-core`。
- **优势**：同一套 `office-core` 既编译进 Win/macOS/Android 客户端，未来也能直接打包为 Docker/NAS 自托管同步服务端。

---

## 2. 本地数据目录布局（`app_data_dir`）

```text
<app_data_dir>/universal-office/
├── data/
│   ├── office.db                # 主 SQLite 数据库（WAL 模式 + FTS5 + sqlite-vec）
│   └── attachments/
│       └── <plugin_id>/         # 按插件隔离的附件目录（图片、导出文件等）
├── plugins/
│   └── <plugin_id>/
│       └── <version>/           # 解压后的 .uop 插件包内容（只读运行）
├── cache/
│   └── registry.json            # 插件市场索引本地缓存
└── logs/
    └── office.log               # 按日轮转的结构化日志（tracing）
```

---

## 3. SQLite 数据库核心 Schema 设计

### 3.1 宿主核心表

```sql
-- 1. 已安装插件注册表
CREATE TABLE installed_plugins (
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

-- 2. 插件权限授权账本（记录用户已批准/拒绝的敏感权限）
CREATE TABLE plugin_permissions (
    plugin_id TEXT NOT NULL,
    permission TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('granted', 'denied', 'ask')),
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (plugin_id, permission)
);

-- 3. 通用 KV 存储（按 namespace = plugin_id 强隔离）
CREATE TABLE plugin_kv (
    namespace TEXT NOT NULL,
    key TEXT NOT NULL,
    value_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL,
    PRIMARY KEY (namespace, key)
);

-- 4. 统一全文检索表（FTS5，支持中文分词/trigram，跨插件统一搜索）
CREATE VIRTUAL TABLE search_fts USING fts5(
    plugin_id UNINDEXED,
    doc_id UNINDEXED,
    title,
    content,
    tags,
    tokenize = 'trigram'
);

-- 5. 本地向量索引表（P1/P2 启用 sqlite-vec 支撑本地 RAG）
CREATE TABLE search_chunks (
    chunk_id TEXT PRIMARY KEY,
    plugin_id TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    chunk_index INTEGER NOT NULL,
    chunk_text TEXT NOT NULL,
    embedding BLOB,              -- float32 向量，由 sqlite-vec 索引
    updated_at INTEGER NOT NULL
);

-- 6. AI 模型商配置（不含明文 API Key，Key 存系统密钥链）
CREATE TABLE ai_providers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    protocol TEXT NOT NULL,      -- openai_compatible | anthropic | google
    base_url TEXT NOT NULL,
    models_json TEXT NOT NULL,
    default_model TEXT NOT NULL,
    enabled INTEGER NOT NULL DEFAULT 1,
    updated_at INTEGER NOT NULL
);

-- 7. AI 会话与消息持久化（直接存储 pi-agent-core 可序列化消息状态）
CREATE TABLE ai_sessions (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    provider_id TEXT,
    model_id TEXT,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
);

CREATE TABLE ai_messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES ai_sessions(id) ON DELETE CASCADE,
    role TEXT NOT NULL,          -- user | assistant | toolResult
    payload_json TEXT NOT NULL,  -- 完整 pi-agent-core 消息与 ToolCall/Skill 元数据
    created_at INTEGER NOT NULL
);
```

### 3.2 插件结构化 SQL 隔离机制

- 每个插件在 `storage.sql.migrate/query/execute` 中申请建表与查询时，Rust 侧校验并强制限定其仅能访问 **`p_<8位pluginId哈希>_*`** 前缀的表（或为重型插件分配独立子库 `data/plugins/<plugin_id>.db`）。
- **推荐策略（更干净、天然零越权）**：宿主系统表存 `office.db`；每个声明 `storage:self` 且使用 SQL 的插件自动分配独立 SQLite 文件 `data/plugins/<plugin_id>.db`，彻底杜绝 SQL 注入跨插件读表，且卸载清理、单插件备份/同步极其简单。

---

## 4. Tauri 2 IPC 接口契约（Commands & Channels）

所有命令统一返回 `Result<T, AppError>`（序列化为 `{ code, message, detail? }`）：

### 4.1 插件管理域
| Command | 入参 | 返回值 | 说明 |
| :--- | :--- | :--- | :--- |
| `plugin_list` | 无 | `PluginRecord[]` | 列出内置与外部插件及启用状态、排序 |
| `plugin_install_local` | `{ filePath }` | `PluginInstallPreview` | 解析 `.uop` manifest 与权限，返回供弹窗确认 |
| `plugin_confirm_install` | `{ stagingId, grantedPermissions }` | `PluginRecord` | 校验 SHA-256、落盘解压、写入权限与 Skill 索引 |
| `plugin_set_enabled` | `{ pluginId, enabled }` | `void` | 启用/停用插件 |
| `plugin_uninstall` | `{ pluginId, purgeData }` | `void` | 删除代码包；`purgeData=true` 时同步清理插件库与附件 |
| `plugin_reorder` | `{ orderedIds: string[] }` | `void` | 持久化左侧 Activity Rail 拖拽排序 |
| `plugin_list_skills` | 无 | `SkillIndexItem[]` | 扫描所有已启用插件的 `skills/*/SKILL.md` Frontmatter |
| `plugin_read_skill` | `{ pluginId, skillPath }` | `string` | 读取完整 `SKILL.md` 或 `references/*` 给 AI Agent |

### 4.2 数据存储与全局检索域
| Command | 入参 | 返回值 | 说明 |
| :--- | :--- | :--- | :--- |
| `storage_kv_get/set/del` | `{ pluginId, key, value? }` | `JsonValue` | 隔离 KV 读写 |
| `storage_sql_migrate` | `{ pluginId, version, statements }` | `void` | 执行该插件独立 SQLite 库的迁移脚本 |
| `storage_sql_query` | `{ pluginId, sql, params }` | `Row[]` | 参数化只读/写查询（禁止多语句堆叠） |
| `search_upsert_doc` | `{ pluginId, docId, title, content, tags }` | `void` | 更新 FTS5 索引（异步入队更新向量） |
| `search_query` | `{ query, pluginIds?, limit }` | `SearchHit[]` | 全局 `Ctrl+K` 检索与 AI RAG 召回 |

### 4.3 AI 模型托管与免 CORS 流式代理域
| Command | 入参 | 返回值 / Channel | 说明 |
| :--- | :--- | :--- | :--- |
| `ai_provider_save` | `{ provider, apiKey? }` | `void` | 配置存 SQLite；`apiKey` 写入系统密钥链（Keychain/Credential/Keystore） |
| `ai_provider_list` | 无 | `AiProviderView[]` | 返回模型商列表（含 `hasApiKey: bool`，永不返回明文 Key） |
| `ai_stream_request` | `{ requestId, providerId, endpointPath, body, onChunk: Channel<StreamEvent> }` | `void` | Rust `reqwest` 注入密钥转发请求，SSE 分片经 Channel 推回前端 `pi-ai` |
| `ai_abort_request` | `{ requestId }` | `void` | 中断正在进行的流式生成（取消 Tokio CancellationToken） |

### 4.4 文件与免 CORS 网络域
| Command | 入参 | 返回值 | 说明 |
| :--- | :--- | :--- | :--- |
| `file_pick_and_register` | `{ pluginId, extensions, multiple }` | `OpenedFileHandle[]` | 唤起系统文件框，签发短期 `handleId`（前端不直接传任意绝对路径） |
| `file_read_binary` / `write_binary` | `{ pluginId, handleId, data? }` | `Vec<u8>` | 校验 `handleId` 归属后读写（如 `.docx` 字节流） |
| `net_proxy_fetch` | `{ pluginId, url, method, headers, body }` | `HttpResponse` | 校验 URL 域名在插件 `manifest.permissions` 白名单内后转发 |

---

## 5. `uplugin://` 自定义协议安全规范

- **URL 格式**：`uplugin://<plugin_id>/<relative_asset_path>`
- **安全校验 4 步**：
  1. 校验 `<plugin_id>` 合法字符集（`^[a-z0-9][a-z0-9.-]{1,62}$`）且在数据库中处于 `enabled = 1`。
  2. 拒绝任何包含 `..`、空字节或绝对路径前缀的请求。
  3. 拼接物理路径并执行 `canonicalize()`，验证最终路径严格以 `<plugin_install_dir>` 为前缀。
  4. 按扩展名显式返回安全 `Content-Type`（`.js`/`.mjs`、`.css`、`.wasm`、`.svg`、`.woff2`、`.md`、`.json`），未知后缀默认 `application/octet-stream`。

---

## 6. 关键 Rust 依赖选型建议

- **异步与网络**：`tokio` + `reqwest`（`rustls-tls` 避免跨端 OpenSSL 编译噩梦，支持 Android）
- **数据库**：`rusqlite`（`bundled` + `fts5` 特性，全端零系统 SQLite 版本差异）
- **压缩与校验**：`zip` + `sha2` + `ed25519-dalek`（验证 `.uop` 插件包完整性与签名）
- **安全密钥**：桌面端 `keyring`，Android 端通过 Tauri Mobile Plugin 桥接 Android Keystore
- **日志观测**：`tracing` + `tracing-appender`
