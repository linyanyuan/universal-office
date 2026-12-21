# Universal Office（万能办公）

本地优先的微内核办公工作台，提供插件运行时、内置 AI 副驾与自托管增量同步。

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Tauri 2](https://img.shields.io/badge/Tauri-2.x-24C8D8?logo=tauri&logoColor=white)](https://tauri.app/)
[![Rust](https://img.shields.io/badge/Rust-2021-orange?logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

[English](README.md) | **简体中文** | [日本語](README.ja.md) | [한국어](README.ko.md) | [Русский](README.ru.md)

---

## 简介

Universal Office 只在宿主本体中保留桌面/移动端壳子、Rust 内核（`crates/office-core`，负责存储、同步、凭据管理与网络代理）以及基于 `uplugin://` 协议的插件运行时。包括内置笔记本、记账本、公文写作在内的所有业务模块均通过 `@uoffice/plugin-sdk` 实现，支持独立启停与卸载。

日常读写与全文检索默认离线运行在本地 SQLite 上；仅在调用云端大模型 API、连接远端同步目标或后续启用远程插件市场时需要联网。

## 主要功能

### 宿主工作台
- 无边框桌面窗口、多标签页、可拖拽排序的活动栏（基于 Pointer Events）、全局命令面板（`Ctrl/Cmd+K`）与状态栏。
- 系统托盘、开机自启（便携版移动目录后自动修复路径）、窗口位置尺寸记忆与首帧防闪烁启动。
- 浅色、暖纸与深色三套主题，通过 `--uo-*` CSS 变量统一向插件透传；支持分别配置界面、等宽代码与 AI 回复字体。
- 宿主界面支持简体中文 / English 实时切换，插件可通过 `onLocaleChange` 同步响应。
- 已接入 Tauri 2 Android 响应式移动端壳。

### 预装插件
仓库内预装了三个基于标准 SDK 编写的插件：
- **内置笔记本（`com.uoffice.notes`）**：基于 Tiptap v3 的纯 Markdown 编辑器（所见即所得与源码双模切换），支持多级目录、标签、大纲、版本历史、Callout、GFM 表格、斜杠命令、查找替换，以及可选的私密笔记加密（PBKDF2 + AES-256-GCM）。
- **记账本（`com.uoffice.ledger`）**：多账本收支管理、一句话快记、预算管理、报销流程、统计视图，以及经权限授权跨插件读取笔记。
- **公文写作助手（`com.uoffice.official-doc`）**：按 GB/T 9704-2012 党政机关公文格式提供红头预览、校对批注与 `.docx` 导出。

### 内置 AI 副驾
- 基于 `@mariozechner/pi-agent-core`，流式 SSE 由 Rust 侧 `reqwest` + `rustls` 代理。
- 内置 DeepSeek、OpenAI、通义千问 DashScope、智谱 GLM、月之暗面 Kimi、硅基流动、OpenRouter、Ollama、LM Studio 及自定义 OpenAI 兼容地址预设，同时支持 Anthropic Messages 与 Google Gemini 原生协议。
- API Key 与同步密钥统一存入系统钥匙串（`windows-native` / `apple-native`），不落盘至前端存储。
- 上下文开关正交解耦：当前页面附着与全库 FTS5 检索可独立组合。
- 对 `write` / `destructive` 风险等级的工具调用弹出安全确认卡片，人工确认后才执行；按需加载插件提供的 `SKILL.md` 技能说明。
- 选段、表格选区与图片支持无状态原地 AI 处理，默认不污染右侧对话历史。

### 自托管增量同步
- 按单篇笔记与目录做 3-way 实体级增量同步，不直接同步 SQLite `.db` 文件。
- `crates/office-core/src/sync/` 内置三种后端：
  - **本地同步文件夹**：以纯 Markdown + YAML Frontmatter 原子写入，兼容 Syncthing 及各类网盘同步盘。
  - **WebDAV**
  - **S3 兼容对象存储**（纯 Rust SigV4 签名，无 OpenSSL 依赖）
- 可选全库端到端加密（`UOE1` 封包：PBKDF2-HMAC-SHA256 100,000 次迭代 + AES-256-GCM）。
- 并发修改自动生成冲突副本，不静默覆盖数据。

### 插件体系（`.uop`）
- 标准 ZIP 归档（`.uop`），包含 `manifest.json`、`ui/index.js`（可选 `ui/style.css`）、`skills/*/SKILL.md` 与 `assets/`。
- 宿主通过 `globalThis.__UOFFICE_SHARED__` 共享 `react`、`react-dom`、`react/jsx-runtime` 和 `@uoffice/plugin-sdk`，避免插件自带双份 React。
- 基于 `manifest.json` 的最小权限声明（`storage:self`、`files:*`、`ai:*`、`net:http:<domain>`、`cross-plugin:<id>:<scope>`）。
- `scripts/uoffice-plugin-cli.mjs` 提供零依赖的脚手架、校验与打包命令（自动输出 SHA-256）。

## 目录结构

```text
universal-office/
├── apps/universal-office/     # Tauri 2 壳工程 + React 19 前端
│   ├── src/                   # 工作台界面、运行时、Store、i18n、IPC 桥
│   └── src-tauri/             # Tauri 命令、uplugin:// 协议、托盘、Android 工程
├── crates/office-core/        # Rust 内核：存储、FTS5、同步、LLM 代理、钥匙串、插件管理
├── packages/
│   ├── plugin-sdk/            # @uoffice/plugin-sdk、类型定义、测试工具、Manifest Schema
│   └── ui-tokens/             # 共享 --uo-* CSS 设计变量
├── plugins/
│   ├── builtin-notes/         # com.uoffice.notes
│   ├── sample-ledger/         # com.uoffice.ledger
│   └── sample-official-doc/   # com.uoffice.official-doc
├── scripts/
│   └── uoffice-plugin-cli.mjs # init / validate / pack CLI
├── templates/plugin-starter/  # 外部 .uop 插件起始模板
└── docs/                      # 架构、设计与插件开发文档
```

## 技术栈

| 层级 | 技术选型 |
| :--- | :--- |
| 桌面与移动端壳 | Tauri 2、WebView2 / WKWebView / Android WebView |
| Rust 内核 | Rust (2021)、`rusqlite`（内置 SQLite + FTS5）、`reqwest`（`rustls`、`socks`）、`aes-gcm`、`pbkdf2`、`keyring` |
| 前端界面 | React 19、TypeScript 5.7、Vite 6、Tailwind CSS 4、Zustand 5、Tiptap 3 |
| AI 运行时 | `@mariozechner/pi-agent-core`、OpenAI / Anthropic / Gemini 流式协议 |
| 插件包格式 | `.uop`（ZIP）、ESM + Web API / WASM、JSON Schema Manifest |

## 本地开发与构建

### 环境要求
- Node.js 20+ 与 npm
- Rust 工具链（stable）
- Tauri 2 平台依赖见 [Tauri 官方环境准备文档](https://v2.tauri.app/start/prerequisites/)
- 构建 Android 另需 Android SDK、NDK、JDK，以及 Rust 目标 `aarch64-linux-android` / `x86_64-linux-android`

### 启动开发

```bash
git clone https://github.com/linyanyuan/universal-office.git
cd universal-office
npm install

# 仅前端预览（无 Tauri 后端时走浏览器降级）
npm run dev

# 完整桌面端联调（含 Rust 内核）
npm run tauri:dev
```

### 构建产物

```bash
# 类型检查与前端构建
npm run typecheck
npm run build

# Tauri 桌面安装包
npm run tauri:build

# Windows 免安装单文件 .exe（不生成 MSI/NSIS 安装包）
cd apps/universal-office && npx tauri build --no-bundle

# Android APK（aarch64、x86_64）
npm run tauri:android:build
```

说明：`.cargo/config.toml` 已配置 `max-page-size=16384`，以兼容 Android 15+ 的 16 KB 页大小要求。

### 检查与测试

```bash
npx tsc --noEmit -p packages/plugin-sdk/tsconfig.json
npx tsc --noEmit -p plugins/builtin-notes/tsconfig.json
npx tsc --noEmit -p plugins/sample-ledger/tsconfig.json
npx tsc --noEmit -p plugins/sample-official-doc/tsconfig.json
npm run typecheck --workspace=@uoffice/app
npm run build
cargo test -p office-core --lib
cargo check --workspace
```

## 插件开发

使用内置 CLI 从 `templates/plugin-starter/` 创建、校验并打包 `.uop` 插件：

```bash
# 1. 初始化脚手架（my-plugins/ 已加入 .gitignore）
npm run plugin:init -- my-plugins/kanban --id com.example.kanban --name "看板助手"

# 2. 进入插件目录安装依赖并构建
cd my-plugins/kanban && npm install && npm run typecheck && npm run build && cd ../..

# 3. 校验 manifest、SKILL.md 与违规 Node.js 导入
npm run plugin:validate -- my-plugins/kanban

# 4. 打包为 .uop 安装包（终端输出体积与 SHA-256）
npm run plugin:pack -- my-plugins/kanban dist/com.example.kanban-0.1.0.uop
```

生成的 `.uop` 可直接在 **插件中心 → 本地导入** 安装。完整的 `HostContext` API、权限说明及 WebView2 注意事项（如内部拖拽使用 Pointer Events 代替 HTML5 `draggable`、浮层通过 `createPortal` 挂载）请参阅 [docs/plugin-development-guide.md](docs/plugin-development-guide.md)。

## 文档索引

| 文档 | 说明 |
| :--- | :--- |
| [docs/prd.md](docs/prd.md) | 产品需求文档 |
| [docs/architecture-and-plugin-sdk.md](docs/architecture-and-plugin-sdk.md) | 微内核架构与 Plugin SDK 协议 |
| [docs/backend-design.md](docs/backend-design.md) | Rust `office-core` 与 Tauri 2 IPC 设计 |
| [docs/frontend-design.md](docs/frontend-design.md) | 桌面布局、状态管理与设计变量 |
| [docs/plugin-development-guide.md](docs/plugin-development-guide.md) | `.uop` 插件开发指南 |
| [docs/plugin-marketplace-deployment.md](docs/plugin-marketplace-deployment.md) | 插件市场静态索引与 CDN 分发规划 |

## 当前状态与路线图

项目目前处于早期开发阶段（清单版本号 `0.1.0`）。

- **已实现**：桌面壳与 Rust 内核、本地 SQLite/FTS5 存储、系统钥匙串凭据托管、笔记本 / 记账本 / 公文写作三个预装插件、Pi Agent 运行时与写操作确认卡片、无状态原地 AI、本地目录 / WebDAV / S3 增量同步及可选 E2EE、本地 `.uop` 导入、Tauri 2 Android 工程配置。
- **规划中 / 尚未完成**：
  - 远程插件市场 `registry.json` 拉取、下载校验与 Ed25519 签名验证（见 [docs/plugin-marketplace-deployment.md](docs/plugin-marketplace-deployment.md)）。
  - Windows、macOS、Android 的自动化 CI 构建与签名 Release 发布。
  - 将 `@uoffice/plugin-sdk` 独立发布并拆分外部插件模板仓库。

## 参与贡献

欢迎提交 Issue 与 Pull Request。提交 PR 前请确认 [检查与测试](#检查与测试) 中的 TypeScript、构建与 Rust 检查全部通过，且不要提交密钥、本地数据库或编译产物。

## 许可证

基于 [MIT License](LICENSE) 开源。
