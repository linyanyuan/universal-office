# Universal Office 架构与 Plugin SDK 协议设计（v0.1）

本文档定义 **Universal Office** 的核心架构与插件协议，作为后续搭建 Monorepo 脚手架、开发内置笔记本（第 0 号插件）及第三方插件（记账本、公文写作等）的统一技术基线。

---

## 1. 核心定位与设计原则

- **微内核办公宿主**：软件本体只内置 **「宿主壳 + AI 调度中枢 + 第 0 号内置插件（笔记本）」**，其余所有垂直能力（记账本、公文 DOCX 写作、脑图、表格等）均以插件形式按需从插件市场安装。
- **四位一体插件包（`.uop`）**：一个插件不只是 UI 页面，而是 **UI 视图（ESM/WASM） + 数据/文件接管 + AI Tools + AI Skills（`SKILL.md`）** 的统一能力包。
- **全端同构规范（Win / macOS / Android）**：插件市场标准包严守 **JS/TS + WebAssembly (WASM)**，不依赖平台原生动态库或 Node.js，确保一次开发全端安装即用。
- **狗粮原则**：内置「笔记本」强制通过 `@uoffice/plugin-sdk` 开发，不走宿主后门，以此验证插件 API 的完备性。

---

## 2. 总体架构与仓库规划

### 2.1 分层架构图

```mermaid
flowchart TB
    subgraph UI["WebView 前端层 (React + TS + shadcn/ui + Tailwind + Motion)"]
        Shell["宿主壳: 响应式布局 / 命令面板 / 全局搜索 / 主题 Token"]
        AI["AI 中枢: pi-agent-core (事件循环 + Skill 渐进加载 + Tool 调度)"]
        HostSDK["Plugin Runtime & HostSDK Bridge (权限拦截 + 懒加载)"]
        P0["第 0 号内置插件: 笔记本 (Markdown/Tiptap)"]
        P1["市场插件: 记账本 (SQLite 账单 + 图表 + Tools)"]
        P2["市场插件: 公文写作 (Canvas/DOCX + 字体 + Tools + SKILL.md)"]
        Shell --- HostSDK
        AI --- HostSDK
        HostSDK --> P0
        HostSDK --> P1
        HostSDK --> P2
    end

    subgraph Bridge["Tauri 2 IPC & 自定义协议 (uplugin://)"]
        IPC["Tauri Commands / Channels (SSE 流式推送)"]
        Proto["uplugin:// 协议 (跨端加载 JS / WASM / 字体 / SKILL.md)"]
    end

    subgraph Core["独立 Rust 内核 Crate: crates/office-core (与 Tauri 解耦)"]
        DB["存储引擎: SQLite + FTS5 全文检索 + sqlite-vec 本地向量"]
        Net["网络代理: LLM 流式 SSE 转发 (免 CORS) + 系统级 API Key 托管"]
        Pkg["插件管理器: .uop 解压 / SHA-256 校验 / 权限账本"]
        Sync["同步引擎: Local-First / Yjs 状态合并 / WebDAV & S3"]
    end

    UI <--> Bridge
    Bridge <--> Core
```

### 2.2 推荐 Monorepo 目录结构

```text
universal-office/
├── docs/
│   └── architecture-and-plugin-sdk.md   # 本协议文档
├── crates/
│   └── office-core/                     # 纯 Rust 业务内核（可复用到未来 NAS/无头同步服务）
│       ├── storage/                     # SQLite / FTS5 / sqlite-vec / 附件管理
│       ├── llm_proxy/                   # 免 CORS 流式代理 + Keychain/Keystore 密钥托管
│       ├── plugin_mgr/                  # .uop 安装、校验、权限、自定义协议读取
│       └── sync/                        # 增量同步 / WebDAV / S3
├── apps/
│   └── universal-office/                # Tauri 2 主工程（Win / macOS / Android）
│       ├── src-tauri/                   # 极薄的 Tauri 2 壳层，桥接 office-core
│       └── src/                         # React + shadcn/ui + Tailwind + Motion + pi-agent-core
├── packages/
│   ├── plugin-sdk/                      # @uoffice/plugin-sdk（类型、HostContext、Hooks、构建辅助）
│   └── ui-tokens/                       # 宿主与插件共享的 CSS Variables 与基础组件契约
└── plugins/
    ├── builtin-notes/                   # 第 0 号内置插件：笔记本
    ├── sample-ledger/                   # 示例外部插件：记账本
    └── sample-official-doc/             # 示例外部插件：公文写作（DOCX + SKILL.md）
```

---

## 3. 插件包格式（`.uop`）与 `manifest.json` 规范

### 3.1 `.uop` 标准目录结构

`.uop` 本质为标准 ZIP 压缩包，解压至本地 `app_data_dir/plugins/<plugin-id>/<version>/`：

```text
com.example.official-doc.uop
├── manifest.json                # 必填：元信息、入口、权限、文件关联、字体、AI 能力声明
├── ui/
│   ├── index.js                 # 必填：ESM 格式打包产物（外部化 react / @uoffice/plugin-sdk）
│   ├── style.css                # 可选：插件局部样式（优先复用宿主 Tailwind CSS 变量）
│   └── docx-engine.wasm         # 可选：Rust/C++ 编译的 WASM 计算模块
├── skills/                      # 可选：遵循 Agent Skills 规范，自动注入内置 AI
│   └── official-writing/
│       ├── SKILL.md             # 含 YAML frontmatter 的技能指令
│       └── references/          # 公文模板、GB/T 9704 规范、校对词表
└── assets/
    ├── icon.svg
    └── fonts/                   # 可选：跨端缺失字体（如仿宋_GB2312、小标宋）
```

### 3.2 `manifest.json` 完整 Schema 示例

以下以「公文写作插件」为例展示完整字段（记账本等轻量插件只需裁剪 `fileHandlers` 和 `fonts`）：

```json
{
  "schemaVersion": 1,
  "id": "com.uoffice.official-doc",
  "name": "公文写作与排版",
  "version": "1.0.0",
  "minHostVersion": "0.1.0",
  "description": "支持 DOCX 浏览与编辑、GB/T 9704 公文格式排版及 AI 润色校对。",
  "author": {
    "name": "Universal Office",
    "url": "https://example.com"
  },
  "platforms": ["windows", "macos", "android"],
  "entry": {
    "module": "ui/index.js",
    "style": "ui/style.css"
  },
  "contributes": {
    "views": [
      {
        "id": "official-doc.workspace",
        "title": "公文写作",
        "icon": "assets/icon.svg",
        "location": "sidebar",
        "mobileTab": true
      }
    ],
    "fileHandlers": [
      {
        "extensions": [".docx"],
        "viewId": "official-doc.workspace",
        "modes": ["view", "edit"],
        "priority": 100
      }
    ],
    "commands": [
      {
        "id": "official-doc.new",
        "title": "新建标准公文",
        "shortcut": "Mod+Shift+O"
      }
    ],
    "fonts": [
      {
        "family": "FangSong_GB2312",
        "src": "assets/fonts/fangsong_gb2312.woff2",
        "weight": "400"
      }
    ],
    "skills": [
      {
        "id": "official-writing",
        "path": "skills/official-writing/SKILL.md"
      }
    ]
  },
  "permissions": [
    "storage:self",
    "files:self",
    "files:open-handled-types",
    "ai:register-tools",
    "ai:register-skills",
    "ai:read-active-context",
    "cross-plugin:com.uoffice.notes:read"
  ]
}
```

### 3.3 声明式权限模型

未在 `manifest.json` 声明的权限，宿主运行时直接拒绝调用：

| 权限标识 | 能力范围 | 授权策略 |
| :--- | :--- | :--- |
| `storage:self` | 读写本插件隔离命名空间的 KV 与 SQLite 表 | 安装时静默授予 |
| `files:self` | 读写本插件私有附件目录 | 安装时静默授予 |
| `files:open-handled-types` | 打开/保存 `fileHandlers` 声明后缀的用户文件（经系统文件选择器） | 安装时提示 |
| `ai:register-tools` | 向内置 `pi-agent-core` 注册工具函数 | 安装时提示 |
| `ai:register-skills` | 向内置 AI 注册 `SKILL.md` 技能目录 | 安装时静默授予 |
| `ai:invoke` | 插件 UI 主动发起 AI 助手任务 | 安装时提示 |
| `net:http:<domain>` | 经 Rust 代理访问指定白名单域名（免 CORS） | 安装时显式提示 |
| `cross-plugin:<targetId>:<scope>` | 跨插件读取/写入数据（例：读取笔记本草稿转公文） | 首次调用弹窗确认 |

---

## 4. Plugin SDK 核心契约（`@uoffice/plugin-sdk`）

### 4.1 插件入口定义

```ts
import type { ComponentType } from "react";

export interface PluginModule {
  activate(ctx: HostContext): Promise<void> | void;
  deactivate?(): Promise<void> | void;
  views?: Record<string, ComponentType<PluginViewProps>>;
}

export interface PluginViewProps {
  ctx: HostContext;
  layoutMode: "desktop" | "mobile";
  openedFile?: OpenedFileHandle; // 从文件关联打开时注入（如 .docx）
}

export function definePlugin(mod: PluginModule): PluginModule {
  return mod;
}
```

### 4.2 `HostContext` 核心能力接口

```ts
export interface HostContext {
  readonly pluginId: string;
  readonly platform: "windows" | "macos" | "android";
  readonly storage: StorageAPI;
  readonly files: FilesAPI;
  readonly ui: UIAPI;
  readonly ai: AgentAPI;
  readonly events: EventBusAPI;
  readonly net: NetAPI;
  readonly crossPlugin: CrossPluginAPI;
}

/** 1. 统一存储（按 pluginId 强隔离，天然支持后续多端同步） */
export interface StorageAPI {
  kv: {
    get<T = unknown>(key: string): Promise<T | null>;
    set<T = unknown>(key: string, value: T): Promise<void>;
    delete(key: string): Promise<void>;
  };
  sql: {
    /** 仅允许操作自动隔离前缀 `p_<pluginHash>_*` 的表 */
    migrate(version: number, statements: string[]): Promise<void>;
    query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
    execute(sql: string, params?: unknown[]): Promise<{ rowsAffected: number; lastInsertId?: number }>;
  };
  search: {
    /** 写入 FTS5 全文索引与可选 sqlite-vec 向量索引（供全局搜索与本地 RAG） */
    upsertDocument(doc: {
      docId: string;
      title: string;
      content: string;
      tags?: string[];
      updatedAt: number;
    }): Promise<void>;
    removeDocument(docId: string): Promise<void>;
  };
}

/** 2. 文件与附件 */
export interface FilesAPI {
  readAsset(relativePath: string): Promise<Uint8Array>;
  readBinary(handle: OpenedFileHandle): Promise<Uint8Array>;
  writeBinary(handle: OpenedFileHandle, data: Uint8Array): Promise<void>;
  pickFile(options: { extensions: string[]; multiple?: boolean }): Promise<OpenedFileHandle[]>;
  saveFileAs(options: { defaultName: string; data: Uint8Array }): Promise<OpenedFileHandle | null>;
}

/** 3. UI 与宿主集成 */
export interface UIAPI {
  toast(message: string, variant?: "info" | "success" | "warning" | "error"): void;
  confirm(options: { title: string; description: string; destructive?: boolean }): Promise<boolean>;
  registerCommand(id: string, handler: () => void | Promise<void>): Disposable;
  openAiSidebar(initialPrompt?: string, options?: { autoSend?: boolean }): void;
  getTheme(): "light" | "dark";
  onThemeChange(cb: (theme: "light" | "dark") => void): Disposable;
}

/** 4. AI 中枢集成（对接 pi-agent-core + 兼容 MCP Tool Schema） */
export interface AgentAPI {
  registerTool<TArgs extends Record<string, unknown>, TResult = unknown>(
    tool: AgentToolDefinition<TArgs, TResult>
  ): Disposable;
  /** 注册“当前活跃上下文”，让 AI 知道用户正在看哪篇公文/记账本 */
  registerContextProvider(provider: ActiveContextProvider): Disposable;
}

export interface AgentToolDefinition<TArgs, TResult> {
  /** 宿主自动加上 `<pluginId>.` 前缀防止重名 */
  name: string;
  description: string;
  /** 标准 JSON Schema（直接兼容 pi-agent-core 与 MCP） */
  parameters: Record<string, unknown>;
  /** read: 自动执行；write/destructive: 弹窗或卡片确认后执行 */
  riskLevel: "read" | "write" | "destructive";
  execute(args: TArgs, signal: AbortSignal): Promise<TResult>;
}

export interface ActiveContextProvider {
  id: string;
  getSummary(): Promise<{
    title: string;
    entityType: string; // e.g. "note" | "docx" | "ledger"
    snippet?: string;
    metadata?: Record<string, unknown>;
  } | null>;
}

/** 5. 跨插件协作与免 CORS 网络 */
export interface CrossPluginAPI {
  /** 调用其他插件暴露的公共服务（需 manifest 声明权限） */
  call<TReq, TRes>(targetPluginId: string, method: string, payload: TReq): Promise<TRes>;
  expose(method: string, handler: (payload: unknown, callerPluginId: string) => Promise<unknown>): Disposable;
}

export interface NetAPI {
  fetch(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<{
    status: number;
    headers: Record<string, string>;
    text(): Promise<string>;
  }>;
}

export interface EventBusAPI {
  emit(event: string, payload?: unknown): void;
  on(event: string, listener: (payload: unknown) => void): Disposable;
}

export interface OpenedFileHandle {
  handleId: string;
  name: string;
  extension: string;
}

export interface Disposable {
  dispose(): void;
}
```

---

## 5. 内置 AI 中枢设计（`pi-agent-core` + Skills + Tools）

### 5.1 端到端协作时序图（以“公文润色校对”为例）

```mermaid
sequenceDiagram
    actor User as 用户
    participant Host as 宿主 AI 侧边栏
    participant Pi as pi-agent-core (前端 TS)
    participant Rust as Rust LLM Proxy (Tauri)
    participant LLM as 大模型 API / 本地 Ollama
    participant DocPlugin as 公文插件 (UI + Tools + SKILL.md)

    User->>Host: “帮我按公文规范润色当前文档并标出语病”
    Host->>DocPlugin: getSummary() 获取当前打开文档摘要
    Host->>Pi: 启动 Turn（注入活跃上下文 + 已装 Skill 名称/简介索引）
    Pi->>Rust: 发起流式请求 (Tauri IPC Channel，免 CORS，注入安全托管 Key)
    Rust->>LLM: HTTPS / SSE 流式转发
    LLM-->>Pi: Tool Call: host.read_skill("com.uoffice.official-doc/official-writing")
    Pi->>Rust: 读取 uplugin://.../skills/official-writing/SKILL.md
    Rust-->>Pi: 返回公文规范与校对流程指令
    LLM-->>Pi: Tool Call: com.uoffice.official-doc.read_sections()
    Pi->>DocPlugin: 执行 read_sections()
    DocPlugin-->>Pi: 返回当前 DOCX 段落结构
    LLM-->>Pi: Tool Call: com.uoffice.official-doc.apply_revisions(...)
    Host->>User: [riskLevel=write] 展示修订预览卡片，请求确认
    User->>Host: 点击“应用修改”
    Pi->>DocPlugin: 执行 apply_revisions() 直接更新编辑器视图
    DocPlugin-->>Pi: 修改完成
    LLM-->>Host: 流式输出修改总结与校对说明
```

### 5.2 Skill 渐进式披露机制（原生对齐 Agent Skills）

1. **发现阶段（低 Token 占用）**：宿主在启动或安装插件后，由 Rust 扫描所有已启用插件的 `skills/*/SKILL.md`，仅解析 YAML Frontmatter 的 `name` 与 `description`，拼装为极简索引注入 `pi-agent-core` 系统提示词。
2. **激活阶段（按需读取）**：宿主内置两个只读元工具：
   - `host.read_skill(skillId)`：返回完整 `SKILL.md` 正文。
   - `host.read_skill_reference(skillId, relativePath)`：按需读取 `references/` 下的模板或校对词库。
3. **执行阶段**：Agent 读完 Skill 后，按照指令组合调用对应插件注册的 Tools（如公文排版、账本记账、笔记搜索）。

### 5.3 跨端 LLM 代理协议（彻底解决 WebView CORS 与密钥安全）

- **API Key 托管**：`office-core` 接入各平台系统密钥链（Windows Credential Manager / macOS Keychain / Android Keystore），前端只能通过 `providerId` 引用配置，无法读取明文 Key。
- **自定义 Transport 注入 `pi-ai`**：前端为 `pi-ai` 封装 Tauri Transport 适配器，调用 Rust 命令 `llm_stream_request(providerId, payload, onEventChannel)`，通过 Tauri v2 `Channel` 零拷贝回传 SSE chunk，实现桌面与 Android 端 100% 一致的流式体验且零 CORS 拦截。

---

## 6. 跨端动态插件加载与安全隔离（PC / macOS / Android）

### 6.1 `uplugin://` 自定义协议加载链

1. **安装落盘**：Rust 下载 `.uop` 并校验 SHA-256，解压至 `app_data_dir/plugins/<pluginId>/<version>/`。
2. **协议映射**：Tauri 2 注册 `uplugin://` URI Scheme，请求 `uplugin://com.uoffice.official-doc/ui/index.js` 时：
   - 严格校验 `pluginId` 已启用且路径规范化后位于该插件目录内（防 `../` 路径穿越）。
   - 自动附加正确 `Content-Type`（`.js` -> `application/javascript`, `.wasm` -> `application/wasm`, `.woff2` -> `font/woff2`）。
3. **共享依赖去重（Import Map / 全局 Bridge）**：
   - 插件构建时将 `react`、`react-dom`、`@uoffice/plugin-sdk` 声明为 `external`，避免每个插件重复打包 React 导致 Android WebView 内存暴涨。
   - 宿主启动时挂载共享模块表，通过 `import("uplugin://<id>/ui/index.js")` 动态挂载插件。

### 6.2 沙箱隔离两阶段演进

| 阶段 | 运行方式 | 适用对象 | 特点 |
| :--- | :--- | :--- | :--- |
| **Phase 1（MVP）** | 同 WebView ESM 动态导入 + 代理包装的 `HostContext` | 内置插件 + 官方签名插件 | 零序列化开销、完美共享 shadcn/ui 样式与编辑器性能 |
| **Phase 2（开放市场）** | 隔离 `iframe (sandbox="allow-scripts")` 或 `Web Worker` + RPC Bridge | 第三方社区未审核插件 | 彻底隔绝宿主 DOM 与全局存储，所有调用强制经权限网关 |

### 6.3 Android 移动端专项优化约定

- **插件懒加载与切换回收**：移动端路由切换离开某插件超过阈值（或收到内存警告）时，宿主调用 `deactivate()` 卸载非活跃重型视图（如 DOCX/Canvas 编辑器），但保留该插件的轻量化 `manifest` 与 `SKILL.md` 元数据。
- **重任务全下沉 Rust**：SQLite 批量查询、FTS5/向量索引构建、`.uop` 解压校验、WebDAV/S3 同步全部运行在 `office-core` 的 Tokio 线程池，防止 Android 切后台导致 JS 主线程被系统挂起。
- **响应式契约**：所有插件视图通过 `props.layoutMode` 适配桌面多栏与手机单栏（手机端采用底栏导航 + `Motion` 手势抽屉唤起 AI 助手）。

---

## 7. 插件市场分发协议（轻量化无锁设计）

> 双通道一键投稿流程（Cloudflare Worker 免登录网关 + GitHub PAT 自动 Fork 提 PR）、镜像加速、D1 统计与治理及后续演进清单见独立文档：[plugin-marketplace-deployment.md](./plugin-marketplace-deployment.md)。

市场索引默认通过 `https://market.universaloffice.cc/mirror/dist/registry.json` 拉取（备用 GitHub raw 地址，支持多源切换与离线缓存）：

```json
{
  "registryVersion": 1,
  "updatedAt": "2026-12-18T00:00:00Z",
  "plugins": [
    {
      "id": "com.uoffice.official-doc",
      "name": "公文写作与排版",
      "category": "document",
      "latestVersion": "1.0.0",
      "minHostVersion": "0.1.0",
      "platforms": ["windows", "macos", "android"],
      "downloadUrl": "https://registry.example.com/packages/com.uoffice.official-doc-1.0.0.uop",
      "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
      "signature": "ed25519:...",
      "hasSkills": true,
      "sizeBytes": 1843200
    }
  ]
}
```

- **卸载与数据保护**：卸载插件仅移除 `plugins/<id>/` 代码包并注销其 Views/Tools/Skills；用户产生的数据表与附件默认保留，仅在用户勾选“同时清除该插件数据”时才清理。

---

## 8. 下一步 MVP 落地里程碑

| 里程碑 | 核心交付 | 验收标准 |
| :--- | :--- | :--- |
| **M1：微内核与第 0 号插件** | Monorepo 脚手架 + `office-core`（SQLite/FTS5/LLM Proxy）+ Tauri 2 宿主壳 + 内置「笔记本」插件 | 桌面端秒开、笔记本读写/全文检索正常、AI 侧边栏经 Rust 代理流畅对话 |
| **M2：热插拔与跨插件 AI** | `uplugin://` 动态加载器 + 外部「记账本」`.uop` 包 + `SKILL.md` 自动发现 | 从本地导入 `.uop` 即时出现记账本界面；AI 可按指令“把今日笔记里的消费记入账本” |
| **M3：公文重型插件验证** | 「公文写作」`.uop` 原型（DOCX 预览/生成 + 仿宋字体按需加载 + 公文 `SKILL.md`） | 打开/导出标准 `.docx`，AI 结合 Skill 完成润色与校对修订 |
| **M4：Android 跨端与同步** | Tauri 2 Android 编译 + 移动端响应式布局 + WebDAV/S3 同步 | 安卓端可安装同一份 `.uop` 插件包并与桌面端同步笔记与账本数据 |
