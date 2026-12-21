# Universal Office 开源插件开发指南

本文面向社区插件作者与开源贡献者，介绍如何在 **Universal Office（万能办公）** 微内核架构下开发、测试、校验并打包可跨平台（Windows / macOS / Android）运行的 `.uop` 插件包。

---

## 1. 四位一体 `.uop` 插件架构与技术红线

Universal Office 的插件以标准 ZIP 归档（扩展名为 `.uop`）分发，遵循 **四位一体（Manifest + UI + Logic + Skill）** 结构：

```text
com.example.my-plugin-1.0.0.uop (ZIP)
├── manifest.json                 # 声明式元数据、视图/命令/文件关联、权限清单
├── ui/
│   ├── index.js                  # ESM 插件入口（export default definePlugin(...)）
│   └── style.css                 # 可选独立样式表（宿主按 uplugin:// 注入）
├── skills/
│   └── my-skill/
│       └── SKILL.md              # 供内置 Pi Agent 读取的技能说明书（YAML Frontmatter）
└── assets/                       # 可选图标、字体（.woff2）、WASM、模板等静态资源
```

### 宿主共享桥接（`window.__UOFFICE_SHARED__`）

外部 `.uop` 插件通过宿主自定义协议 `uplugin://<pluginId>/<asset>` 动态 `import()` 加载。由于 WebView 环境无法依赖动态注入的 `<script type="importmap">`，宿主在启动时将 `react`、`react-dom`、`react/jsx-runtime` 和 `@uoffice/plugin-sdk` 挂载到 `globalThis.__UOFFICE_SHARED__`（契约定义见 `packages/plugin-sdk/src/hostBridge.ts`）。

脚手架 `templates/plugin-starter/vite.config.ts` 已内置轻量 Vite 虚拟模块插件，在构建和开发时自动将上述 4 个包改写为读取 `globalThis.__UOFFICE_SHARED__` 的薄 ESM Shim，确保：

- 插件与宿主共享同一个 React 实例（不会出现双份 React Hooks 崩溃）；
- 构建产物 `ui/index.js` 体积极小，开箱即跑。

### 跨端技术红线（必须严格遵守）

1. **纯前端 Web 标准技术栈**：插件代码只能使用 **JavaScript / TypeScript + Web API + WebAssembly（WASM）**，确保同一份 `.uop` 包可在 Windows、macOS、Android 无差别运行。
2. **严禁 Node.js 原生模块与本地二进制**：禁止引入 `node:fs`、`node:child_process`、`node:os`、`path`、`better-sqlite3`、`sharp`、`ffi-napi`、`electron` 等依赖。需要本地持久化、文件读写或跨域 HTTP 请求时，一律通过 `HostContext` 提供的 `ctx.storage`、`ctx.files`、`ctx.net` 能力完成。`plugin:validate` 会自动扫描并拦截违规导入。
3. **禁止路径穿越**：`manifest.json` 中的 `entry.module`、`entry.style`、`fonts[].src`、`skills[].path` 必须为安全相对路径，严禁出现 `..` 或绝对路径。

---

## 2. 5 分钟快速上手

仓库根目录内置了零依赖的插件 CLI 工具链（`scripts/uoffice-plugin-cli.mjs`）：

### 第 1 步：初始化插件脚手架

```bash
npm run plugin:init -- my-plugins/kanban --id com.example.kanban --name "看板助手"
```

脚手架会复制 `templates/plugin-starter/` 并自动替换插件 ID、名称与 `$schema` 相对路径。

### 第 2 步：安装依赖并开发构建

```bash
cd my-plugins/kanban
npm install
npm run typecheck
npm run build
```

构建完成后，会在插件目录生成 `ui/index.js`（以及可选的 `ui/style.css`）。

### 第 3 步：校验 Manifest、技能与合规性

回到仓库根目录执行：

```bash
npm run plugin:validate -- my-plugins/kanban
```

校验器会自动检查：

- `manifest.json` 必填字段、插件 ID 正则、SemVer 版本号、平台枚举、权限白名单；
- `skills/**/SKILL.md` 的 YAML Frontmatter 是否包含 `name` 与 `description`；
- `src/` 与 `ui/` 中是否存在违规 Node 原生模块导入或 `..` 路径穿越。

### 第 4 步：打包生成 `.uop` 安装包

```bash
npm run plugin:pack -- my-plugins/kanban dist/com.example.kanban-0.1.0.uop
```

CLI 会先运行严格校验，随后使用内置纯 JS ZIP 写入器打包 `manifest.json`、`ui/**`、`skills/**`、`assets/**`，并在终端输出文件体积与 **SHA-256 校验和**（用于插件市场 `registry.json` 发布）。

---

## 3. `manifest.json` 与权限声明速查

### 开启 IDE 智能提示

在 `manifest.json` 顶部保留 `$schema` 字段即可在 VS Code / JetBrains 中获得全字段自动补全与静态检查：

```json
{
  "$schema": "../../packages/plugin-sdk/manifest.schema.json",
  "schemaVersion": 1,
  "id": "com.example.kanban",
  "name": "看板助手",
  "version": "0.1.0",
  "minHostVersion": "0.1.0",
  "description": "本地看板任务管理，支持 AI 自动拆解需求为卡片。",
  "category": "思维工具",
  "platforms": ["windows", "macos", "android"],
  "entry": {
    "module": "ui/index.js",
    "style": "ui/style.css"
  },
  "contributes": {
    "views": [
      {
        "id": "kanban.workspace",
        "title": "看板",
        "icon": "kanban",
        "location": "sidebar",
        "mobileTab": true
      }
    ],
    "commands": [
      {
        "id": "kanban.new-card",
        "title": "新建看板卡片",
        "shortcut": "Mod+Shift+K"
      }
    ],
    "skills": [
      {
        "id": "kanban-guide",
        "path": "skills/kanban-guide/SKILL.md"
      }
    ]
  },
  "permissions": [
    "storage:self",
    "ai:register-tools",
    "ai:register-skills",
    "ai:read-active-context"
  ]
}
```

### 核心字段约束

| 字段 | 规则说明 |
| :--- | :--- |
| `schemaVersion` | 固定为 `1` |
| `id` | 反向域名风格，正则 `^[a-z0-9][a-z0-9.-]{1,62}$`（如 `com.example.kanban`） |
| `version` / `minHostVersion` | 标准 SemVer 2.0.0（如 `1.0.0`、`0.1.0`） |
| `platforms` | 非空数组，取值 `windows` / `macos` / `android` |
| `entry.module` | 打包后的 ESM 入口相对路径，推荐 `ui/index.js` |
| `contributes.views` | 侧栏入口视图，组件在 `definePlugin({ views: { [viewId]: Component } })` 中注册 |
| `contributes.fileHandlers` | 可选，声明可处理的文件扩展名（如 `[".docx"]`）及支持模式（`view` / `edit`） |
| `contributes.skills` | 可选，声明插件自带的 `SKILL.md` 路径，供 AI 自动装配领域规范 |

### 声明式权限清单（最小权限原则）

未在 `manifest.permissions` 声明的能力会被宿主运行时直接拒绝：

| 权限标识 / 模式 | 能力范围 |
| :--- | :--- |
| `storage:self` | 读写本插件隔离命名空间的 KV、SQLite 表与 FTS5 全文索引 |
| `files:self` | 读取插件包内 `assets/` 静态资源与私有附件 |
| `files:open-handled-types` | 经系统文件选择器打开/保存 `fileHandlers` 声明后缀的用户文件 |
| `files:.ext1,.ext2` | 指定允许打开的文件扩展名集合（如 `files:.md,.markdown`） |
| `ai:register-tools` | 向内置 Pi Agent 注册只读/写入/破坏性工具函数 |
| `ai:register-skills` | 注册 `SKILL.md` 技能说明书 |
| `ai:read-active-context` | 注册 `ActiveContextProvider` 暴露当前工作区上下文摘要 |
| `ai:invoke` | 从插件 UI 主动唤起 AI 侧栏并发起任务 |
| `net:http:<domain>` | 经宿主 Rust 代理请求白名单域名（免 CORS，如 `net:http:api.example.com`） |
| `cross-plugin:<targetId>:<scope>` | 跨插件 RPC 调用（`scope` 为 `read`、`write` 或 `*`，如 `cross-plugin:com.uoffice.notes:read`） |

---

## 4. `HostContext` 能力总览

插件入口通过 `definePlugin({ activate(ctx), deactivate(), views })` 接收强类型 `HostContext`：

### 4.1 隔离存储与全文检索（`ctx.storage`）

- **KV 存储**（`ctx.storage.kv.get / set / delete`）：适合配置项、轻量 JSON 列表与草稿状态，按 `pluginId` 自动隔离。
- **结构化 SQLite**（`ctx.storage.sql.migrate / query / execute`）：适合高频检索、流水表与关系型数据，宿主强制表名前缀隔离。
- **全局全文索引 FTS5**（`ctx.storage.search.upsertDocument / removeDocument`）：写入后可直接在宿主全局搜索框（`Ctrl/Cmd+K`）及 AI 本地检索中命中。

### 4.2 AI 工具注册（`ctx.ai.registerTool`）

所有工具必须声明 `riskLevel`：

- `"read"`：纯查询/解析类操作，Pi Agent 可静默自动执行；
- `"write"` / `"destructive"`：任何会修改持久化数据或覆盖用户内容的操作，**宿主会先向用户弹出安全确认卡片**，授权后才调用 `execute()`。

> **强烈建议为 `write` / `destructive` 工具实现 `describeAction(args)`**：返回 `{ title, summary, items }`，让确认卡片清晰列出每一条将被写入或删除的业务字段，而不是让用户面对晦涩的原始 JSON 参数。

```ts
ctx.ai.registerTool<{ title: string }>({
  name: "add_item",
  description: "新增一条本地清单记录",
  parameters: {
    type: "object",
    required: ["title"],
    properties: { title: { type: "string", description: "标题" } },
  },
  riskLevel: "write",
  describeAction(args) {
    return {
      title: "新增清单记录",
      summary: `即将写入 1 条记录：${args.title}`,
      items: [{ label: args.title, value: "新增" }],
    };
  },
  async execute(args, signal) {
    if (signal.aborted) return { success: false };
    // ... 写入 ctx.storage.kv 并返回结构化结果
    return { success: true };
  },
});
```

### 4.3 技能说明书（`SKILL.md`）与上下文提供者（`ActiveContextProvider`）

- **`SKILL.md`**：顶部必须包含 `---` 包裹的 YAML Frontmatter，至少提供 `name` 和 `description`，正文用简洁 Markdown 说明工具调用顺序、业务口径与注意事项。
- **`ctx.ai.registerContextProvider`**：向 AI 侧栏暴露当前打开的文档/账单/卡片摘要；每当插件内活动对象切换或内容保存时，建议发射 `ctx.events.emit("context:changed", { pluginId: ctx.pluginId })` 触发侧栏即时刷新。

### 4.4 事件总线与跨插件通信

- **同进程事件总线**（`ctx.events.emit` / `ctx.events.on`）：用于通知本插件 React 视图同步 AI 工具写入结果，或监听其他插件广播的业务事件（如 `ledger:synced`）。
- **跨插件 RPC**（`ctx.crossPlugin.expose` / `ctx.crossPlugin.call`）：通过显式 `cross-plugin:<targetId>:<scope>` 权限实现插件间安全数据协同。
- **生命周期清理**：`activate(ctx)` 中注册的所有 `Disposable` 必须在 `deactivate()` 中统一调用 `.dispose()`，避免热重载或卸载重装时产生重复监听器。

---

## 5. UI 主题与 Tauri WebView2 避坑手册

Universal Office 采用五区桌面微内核布局（顶部标题栏、左侧导航轨、插件工作区、右侧 AI 侧栏、底部状态栏）。为确保你的插件与宿主视觉无缝融合且在 Windows WebView2 / macOS WKWebView 下零异常，请务必遵循以下规范：

### 5.1 拖拽交互铁律：禁用 HTML5 原生 `draggable`

> **关键避坑**：在 Tauri 2 + Windows WebView2 桌面端中，宿主窗口启用了原生文件拖放监听，**HTML5 原生 `draggable="true"` / `onDragStart` / `onDrop` 会被 WebView2 拖放管线拦截导致拖拽无响应或手势卡死**。
>
> **正确做法**：所有插件内部的列表排序、看板卡片拖拽、树节点移动，**必须使用 Pointer Events（`onPointerDown` / `onPointerMove` / `onPointerUp`）或 `@dnd-kit/core`** 实现，严禁依赖 HTML5 原生 `draggable`。

### 5.2 Portal 浮层防裁切

宿主工作区容器为了锁定桌面滚动区域设置了 `overflow: hidden`。插件中的右键菜单、下拉选择器、Tooltip、悬浮气泡、Popovers：

- **禁止**直接绝对定位在局部 `overflow: hidden / auto` 面板内部（极易被边界截断）；
- **必须**使用 `createPortal(node, document.body)` 挂载到 `document.body`，并通过 `getBoundingClientRect()` 结合 `window.innerWidth` / `window.innerHeight` 做视口碰撞翻边修正。

### 5.3 使用 `--uo-*` 语义 Design Tokens 自动适配浅色/暗色主题

禁止硬编码 `#ffffff`、`#000000` 或固定灰阶背景色，请优先使用宿主注入的 `--uo-*` CSS 变量（完整定义见 `packages/ui-tokens/src/tokens.css`）：

| Token | 用途 |
| :--- | :--- |
| `--uo-bg-app` / `--uo-bg-surface` / `--uo-bg-subtle` / `--uo-bg-muted` | 应用画布 / 卡片表面 / 浅底输入区 / 弱化块背景 |
| `--uo-bg-elevated` | 弹窗、浮层菜单等抬升容器背景 |
| `--uo-border` | 分割线与控件边框 |
| `--uo-text-primary` / `--uo-text-secondary` / `--uo-text-muted` | 主正文 / 次级说明 / 占位与弱提示文字 |
| `--uo-accent` / `--uo-accent-soft` | 主交互强调色 |
| `--uo-success` / `--uo-warning` / `--uo-error` | 成功 / 警告 / 危险状态色 |
| `--uo-font-sans` / `--uo-font-serif` / `--uo-font-mono` | 正文无衬线 / 文档衬线 / 等宽代码字体栈 |

当插件内有 Canvas、图表或代码高亮组件需要感知主题切换时，使用 `ctx.ui.getTheme()` 读取初始主题，并订阅 `ctx.ui.onThemeChange((theme) => ...)` 实时同步。

### 5.4 样式隔离与滚动边界

- 插件根容器应占满 `height: 100%` 并自行管理内部 `overflow-y: auto`，切勿修改全局 `html` / `body` 样式。
- 宿主默认对桌面壳设置了 `user-select: none`；需要用户自由划词复制的文档正文、表格或代码区域，请显式添加 `selectable-text` 类或 `user-select: text`。

---

## 6. 三层测试与调试流程

推荐按「**单元测试 → 开发者热重载 → 真包验收**」三层流水线开发，兼顾效率与上线质量：

### 第 1 层：`createMockHostContext` 单元测试（秒级反馈，无需启动 Tauri）

`@uoffice/plugin-sdk/testing` 提供了轻量级内存宿主模拟器 `createMockHostContext`，可直接测试插件 `activate()`、KV 存储、全文索引、AI 工具执行与 `describeAction` 预览、事件总线以及主题切换：

```ts
import assert from "node:assert/strict";
import { createMockHostContext } from "@uoffice/plugin-sdk/testing";
import myPlugin from "../src/index";

const host = createMockHostContext({
  pluginId: "com.example.kanban",
  initialTheme: "light",
  initialKv: { "starter:items": [] },
});

await myPlugin.activate(host.ctx);

// 1. 验证写入工具的确认卡片描述与实际落盘
const addTool = host.tools.get("add_item");
assert.ok(addTool?.describeAction);
const preview = addTool.describeAction({ title: "发布 v0.1.0" });
assert.match(preview.summary, /1 条/);

const result = await host.invokeTool<{ success: boolean }>("add_item", {
  title: "发布 v0.1.0",
});
assert.equal(result.success, true);
assert.ok(host.searchDocs.has("com.example.kanban:items"));
assert.equal(host.toasts.length, 1);

// 2. 验证 ActiveContextProvider 与主题响应
const summary = await host.getActiveContextSummary();
assert.ok(summary?.snippet?.includes("1 条"));
host.setTheme("dark");
assert.equal(host.ctx.ui.getTheme(), "dark");

// 3. 验证清理无残留
await myPlugin.deactivate?.();
host.disposeAll();
assert.equal(host.tools.size, 0);
```

### 第 2 层：客户端开发者模式本地 URL 热重载

1. 在插件目录启动 Vite 开发服务（模板已默认开启 `--cors`）：
   ```bash
   npm run dev
   ```
2. 在 Universal Office 桌面客户端中打开「插件市场 / 开发者模式」，填入本地开发入口 URL（如 `http://localhost:5174/src/index.ts` 或构建后的本地 `ui/index.js` 服务地址），即可在真实桌面壳与真实 Pi Agent 环境中联调界面样式、主题切换与 AI 确认卡片。

### 第 3 层：`.uop` 真包校验与本地安装验收

发布或提 PR 前，务必执行完整打包与真包安装验收：

```bash
# 1. 构建生产产物
cd my-plugins/kanban && npm run build

# 2. 校验 manifest、SKILL.md 与依赖合规性
cd ../..
npm run plugin:validate -- my-plugins/kanban --strict-entry

# 3. 打包标准 .uop 归档并生成 SHA-256
npm run plugin:pack -- my-plugins/kanban dist/com.example.kanban-0.1.0.uop
```

将生成的 `.uop` 文件通过客户端「从本地 `.uop` 安装」导入，依次验证：

1. 侧栏图标与视图渲染正常，浅色/暗色主题切换无色差；
2. 写入数据后重启客户端，确认 `ctx.storage.kv` / SQLite 持久化正常；
3. 在 AI 侧栏自然语言触发只读工具与写入工具（确认卡片展示正确、点取消不落盘、点确认落盘并同步 UI）；
4. 卸载插件后检查无报错、无残留命令或事件监听。
