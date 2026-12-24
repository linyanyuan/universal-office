# Universal Office（万能办公）

本地优先、微内核插件化的跨平台办公工作台，集纯 Markdown 笔记本、三类扩展市场（应用 / AI 技能 / 外观主题）、内置 AI 副驾与模块化自托管增量同步于一体。

[![Latest Release](https://img.shields.io/github/v/release/linyanyuan/universal-office?color=blue)](https://github.com/linyanyuan/universal-office/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/linyanyuan/universal-office/total)](https://github.com/linyanyuan/universal-office/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Tauri 2](https://img.shields.io/badge/Tauri-2.x-24C8D8?logo=tauri&logoColor=white)](https://tauri.app/)
[![Rust 2021](https://img.shields.io/badge/Rust-2021-orange?logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript 5.7](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Platforms](https://img.shields.io/badge/Platforms-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Android-2ea44f)](#下载与安装)

[English](README.md) | **简体中文** | [日本語](README.ja.md) | [한국어](README.ko.md) | [Русский](README.ru.md)

---

## 简介

Universal Office 将宿主本体保持极简：桌面/移动端 Tauri 2 壳工程、负责 SQLite/FTS5 存储与同步/钥匙串/流式代理的 Rust 内核（`crates/office-core`），以及通过 `uplugin://` 协议加载 `.uop` 插件包的微内核运行时。包括 **笔记本**、**记账本**、**公文写作助手** 在内的所有办公模块均基于 `@uoffice/plugin-sdk` 实现，可独立启停与卸载。

日常读写与全文检索默认完全离线运行在本地 SQLite 上；仅在调用云端大模型 API、连接远端同步目标或从远程扩展市场下载包时才需要联网。

## 下载与安装

前往 **[GitHub Releases（最新版）](https://github.com/linyanyuan/universal-office/releases/latest)** 下载对应平台的安装包、便携版及校验文件：

| 平台 | 推荐安装包 / 产物 | 说明 |
| :--- | :--- | :--- |
| **Windows (x64)** | `*_x64-setup.exe` / `*_x64_en-US.msi` | 标准桌面安装包（NSIS / MSI） |
| **Windows 便携版 (x64)** | `*_x64-portable.exe` | 单文件免安装，双击即用 |
| **macOS (Apple Silicon)** | `*_aarch64.dmg` | M1 / M2 / M3 / M4 原生版 |
| **macOS (Intel)** | `*_x64.dmg` | Intel x86_64 版本 |
| **Linux (x64)** | `*_amd64.deb` / `*.x86_64.rpm` / `*_amd64.AppImage` | 适用于 Ubuntu 22.04+ / Debian 12+ / Deepin 23 / 统信 UOS V25 / 新版麒麟 |
| **Linux (ARM64)** | `*_arm64.deb` / `*.aarch64.rpm` / `*_aarch64.AppImage` | 适用于满足 `glibc >= 2.35` 与 WebKitGTK 4.1 的 ARM64 发行版 |
| **Android** | `*-arm64.apk` / `*-universal.apk` / `*-x86_64.apk` | 绝大多数安卓手机选 `arm64`；模拟器可选 `x86_64` |
| **完整性校验** | `SHA256SUMS.txt` | 用于核对全部发布产物的 SHA-256 哈希值 |

<details>
<summary><strong>首次启动提示与平台兼容性说明（安装前必读）</strong></summary>

- **纯净首次启动**：全新安装默认仅启用核心内置的 **笔记本**；点击左侧底部 **「扩展市场」**，即可直接离线一键安装官方 **多账本记账本** 与 **公文写作助手**。
- **Windows SmartScreen 提示**：当前版本暂未购置商业代码签名证书，如弹出「Windows 已保护你的电脑」，点击 **「更多信息」→「仍要运行」** 即可。
- **macOS 首次打开提示「已损坏 / 无法验证开发者」**：因暂未进行 Apple 公证，将 `Universal Office.app` 拖入「应用程序」后，在终端执行一次以下命令解除隔离属性即可启动：
  ```bash
  xattr -cr "/Applications/Universal Office.app"
  ```
- **Linux 系统兼容性**：基于 Tauri 2 构建，依赖 **`libwebkit2gtk-4.1-0`** 与 **`glibc >= 2.35`**（支持 Ubuntu 22.04+、Debian 12+、Deepin 23、统信 UOS V25 及新版麒麟）。**暂不支持统信 UOS V20（Debian 10 / glibc 2.28）及老版本银河麒麟 V10 SP1**——针对老旧信创 Linux 的 Electron 专版已列入路线图。
- **Android 端说明**：请先允许安装未知来源应用；移动端请使用 API 密钥模式接入大模型（桌面透明浮窗与本机 CLI 代理仅桌面端可用）。

</details>

## 核心功能（`v0.3.0`）

### 微内核宿主工作台
- **无边框多标签工作区**：可拖拽排序的活动栏（Pointer Events）、统一快捷键注册表（`Ctrl+Tab` 切换标签、`Ctrl+W` 关闭标签、`Ctrl/Cmd+K` 命令面板）、自适应快捷圆盘与状态栏。
- **桌面增强体验**：系统托盘、开机自启（便携版移动路径后自动修复）、窗口几何尺寸记忆与首帧防闪烁启动。
- **桌面透明置顶浮窗（`ui:overlay-window`）**：为桌面挂件与效率小工具提供原生无边框透明置顶窗口能力。
- **双语切换与移动端壳**：宿主界面支持 `zh-CN` / `en-US` 实时切换（通过 `onLocaleChange` 同步通知插件），并提供支持 Android 15+ 16 KB 页大小对齐的 Tauri 2 Android 响应式移动端壳。

### 核心内置与官方离线扩展
- **笔记本（`com.uoffice.notes`，核心内置）**：基于 Tiptap v3 的纯 Markdown 编辑器（所见即所得 / 源码无损双模切换），支持分屏多标签编辑、标签拖拽与右键菜单、多级目录与级联回收站/恢复、标签、大纲、版本历史、Callout、GFM 表格、斜杠命令、查找替换、外部默认编辑器打开与回写，以及私密笔记端到端加密（PBKDF2 + AES-256-GCM）。
- **多账本记账本（`com.uoffice.ledger`，扩展市场官方离线包）**：多账本收支管理、自然语言一句话快记、纯 JS 解析 `.xlsx` 与 GBK CSV 账单导入、批量小票 OCR、预算管理、报销流程、统计报表，以及经授权跨插件读取笔记。
- **公文写作助手（`com.uoffice.official-doc`，扩展市场官方离线包）**：按 GB/T 9704-2012 提供一键公文排版、A4 多页排版与翻页预览、4 套解耦公文字体变量、红头预览、AI 校对、`.docx` 双向导入导出与多源参考材料上传。
- **仓库示例插件**：附带 `plugins/sample-pomodoro`（`com.uoffice.pomodoro`，带 AI 工具与技能的番茄专注钟）与 `plugins/sample-theme-bamboo`（`com.uoffice.theme.bamboo-paper`，声明式护眼主题包）作为开发参考。

### 扩展市场（三类扩展）与主题工坊
- **应用插件（`kind: "plugin"`）**：标准 `.uop`（ZIP）包，经 `uplugin://` 加载并通过 `globalThis.__UOFFICE_SHARED__` 共享宿主唯一 React/SDK 实例，采用最小权限声明（`storage:self`、`files:*`、`ai:*`、`ui:overlay-window`、`net:http:<domain>`、`cross-plugin:<id>:<scope>`）。
- **AI 技能（`kind: "skill"`）**：零脚本纯 Markdown（`SKILL.md`）技能包，自动挂载至 AI 副驾全局技能池，支持按需渐进式披露、输入框 `@` / `/` 显式挂载及单技能独立启停。
- **外观主题包（`kind: "theme"`）与主题工坊**：纯声明式主题包，支持自定义背景插画、角标装饰与毛玻璃表面；内置外观画廊与开放式主题工坊，支持 AI 生成色板与 SVG 图标。
- **分发与审核管线**：支持远程市场索引拉取与 SHA-256 完整性校验、本地 `.uop` / `SKILL.md` / 目录导入、开发者热重载，以及社区投稿网关与审核流水线。

### 内置 AI 副驾与原地 AI
- **Pi Agent 运行时（`@mariozechner/pi-agent-core`）**：流式 SSE 由 Rust 侧 `reqwest` + `rustls` 代理，内置 DeepSeek、OpenAI、通义千问 DashScope、智谱 GLM、月之暗面 Kimi、硅基流动、OpenRouter 及自定义 OpenAI 兼容地址预设，同时原生支持 Anthropic Messages 与 Google Gemini。
- **本地模型与免密钥本机 CLI 代理（BYOS）**：支持自动发现本地 Ollama / LM Studio 服务，并支持免 API Key 复用本机已安装的 **Claude Code**、**Codex**、**Gemini CLI** 订阅。
- **安全可控与正交上下文**：API 密钥统一托管于系统钥匙串（`windows-native` / `apple-native`），不落盘至前端存储；当前页面上下文与全库 FTS5 检索正交独立开关；所有 `write` / `destructive` 工具调用均弹出可视化安全确认卡片。
- **无状态多模态原地 AI**：对选段文本、表格选区与图片直接唤起原地 AI 处理，不污染主对话历史。

### 模块化自托管增量同步
- **三种同步后端（`crates/office-core/src/sync/`）**：采用实体级 3-way 增量同步（不直接覆盖 SQLite `.db` 文件）：
  - **本地同步文件夹**：以人类可读的纯 Markdown + YAML Frontmatter 原子写入，兼容 Syncthing 与各类网盘同步盘。
  - **WebDAV**
  - **S3 兼容对象存储**（纯 Rust SigV4 签名，无 OpenSSL 依赖）。
- **模块化范围与可选端到端加密**：支持按需同步笔记目录、工作区配置与按应用隔离的插件 KV/L2 数据合并；支持可选端到端加密（`UOE1`：PBKDF2-HMAC-SHA256 + AES-256-GCM，含加密同步 AI 密钥）、跨设备扩展对账及并发修改自动生成冲突副本。

## 目录结构

```text
universal-office/
├── .github/
│   ├── release-notes/             # 各版本 GitHub Release 说明（如 v0.3.0.md）
│   └── workflows/release.yml      # 四端自动构建与发版流水线
├── apps/universal-office/         # Tauri 2 壳工程 + React 19 前端
│   ├── src/                       # 工作台界面、插件运行时、AI 副驾、主题工坊、Store、i18n
│   └── src-tauri/                 # Tauri 命令、uplugin://、透明浮窗、托盘、Android 工程
├── crates/office-core/            # Rust 内核：SQLite/FTS5、同步、LLM/CLI 代理、钥匙串、插件管理
├── packages/
│   ├── plugin-sdk/                # @uoffice/plugin-sdk、类型定义、测试工具、Manifest Schema
│   └── ui-tokens/                 # 共享 --uo-* CSS 设计变量
├── plugins/
│   ├── builtin-notes/             # com.uoffice.notes（核心内置）
│   ├── sample-ledger/             # com.uoffice.ledger（官方离线包）
│   ├── sample-official-doc/       # com.uoffice.official-doc（官方离线包）
│   ├── sample-pomodoro/           # com.uoffice.pomodoro（示例应用插件）
│   └── sample-theme-bamboo/       # com.uoffice.theme.bamboo-paper（示例主题包）
├── registry/                      # 扩展市场静态索引、校验脚本与投稿审核 Worker
├── scripts/
│   └── uoffice-plugin-cli.mjs     # 零依赖 init / validate / pack CLI
├── templates/plugin-starter/      # 外部 .uop 插件起始模板
├── docs/                          # 架构、设计与插件开发文档
└── CHANGELOG.md                   # 版本更新日志
```

## 技术栈

| 层级 | 技术选型 |
| :--- | :--- |
| 桌面与移动端壳 | Tauri 2、WebView2（Windows）/ WKWebView（macOS）/ WebKitGTK 4.1（Linux）/ Android WebView |
| Rust 内核 | Rust (2021)、`rusqlite`（内置 SQLite + FTS5）、`reqwest`（`rustls`、`socks`）、`aes-gcm`、`pbkdf2`、`keyring` |
| 前端界面 | React 19、TypeScript 5.7、Vite 6、Tailwind CSS 4、Zustand 5、Tiptap 3 |
| AI 运行时 | `@mariozechner/pi-agent-core`、OpenAI / Anthropic / Gemini 流式 SSE + BYOS CLI 代理 |
| 扩展包格式 | `.uop`（ZIP）、`SKILL.md`（Markdown）、声明式 `theme/*.json`、ESM + Web API / WASM |

## 本地开发与构建

### 环境要求
- Node.js 20+ 与 npm
- Rust 工具链（stable）
- Tauri 2 平台依赖见 [Tauri 官方环境准备文档](https://v2.tauri.app/start/prerequisites/)（Linux 需 `libwebkit2gtk-4.1-dev` 且 `glibc >= 2.35`）
- 构建 Android 另需 Android SDK、NDK、JDK 21，以及 Rust 目标 `aarch64-linux-android` / `x86_64-linux-android`

### 启动开发

```bash
git clone https://github.com/linyanyuan/universal-office.git
cd universal-office
npm install

# 仅前端预览（无 Tauri 后端时自动走浏览器降级）
npm run dev

# 完整桌面端联调（含 Rust 内核）
npm run tauri:dev
```

### 构建产物

```bash
# 类型检查与前端构建
npm run typecheck
npm run build

# Tauri 桌面安装包（MSI/NSIS、DMG、DEB/RPM/AppImage）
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
npx tsc --noEmit -p plugins/sample-pomodoro/tsconfig.json
npm run typecheck --workspace=@uoffice/app
npm run build
cargo test -p office-core --lib
cargo check --workspace
```

## 插件开发

使用 `scripts/uoffice-plugin-cli.mjs` 提供的零依赖 CLI 从 `templates/plugin-starter/` 创建、校验并打包 `.uop` 插件：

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

生成的 `.uop` 包、单个 `SKILL.md` 文件或本地插件目录均可通过 **扩展市场 → 本地导入** 安装（并支持开发目录热重载）。完整的 `HostContext` API、权限模型与 WebView2 注意事项（如内部拖拽使用 Pointer Events 代替 HTML5 `draggable`、浮层通过 `createPortal` 挂载）请参阅 [docs/plugin-development-guide.md](docs/plugin-development-guide.md)。

## 文档索引

| 文档 | 说明 |
| :--- | :--- |
| [CHANGELOG.md](CHANGELOG.md) | 版本更新日志与 `v0.3.0` 变更说明 |
| [docs/prd.md](docs/prd.md) | 产品需求文档 |
| [docs/architecture-and-plugin-sdk.md](docs/architecture-and-plugin-sdk.md) | 微内核架构与 Plugin SDK 协议 |
| [docs/backend-design.md](docs/backend-design.md) | Rust `office-core` 与 Tauri 2 IPC 设计 |
| [docs/frontend-design.md](docs/frontend-design.md) | 桌面布局、状态管理与设计变量 |
| [docs/plugin-development-guide.md](docs/plugin-development-guide.md) | `.uop` 插件开发指南 |
| [docs/theme-plugin-and-marketplace-taxonomy-design.md](docs/theme-plugin-and-marketplace-taxonomy-design.md) | 三类扩展市场分类体系与声明式主题包规范 |
| [docs/plugin-marketplace-deployment.md](docs/plugin-marketplace-deployment.md) | 静态索引分发、SHA-256 校验与投稿审核流水线 |
| [docs/ai-plugin-prompt-template.md](docs/ai-plugin-prompt-template.md) | AI 辅助生成插件提示词模板 |

## 当前状态与路线图

**当前版本：** **`v0.3.0`** — 首个公开多端版本（详见 [CHANGELOG.md](CHANGELOG.md)）。

- **已在 `v0.3.0` 发布**：微内核桌面与 Android 壳、纯净首次启动笔记本 + 扩展市场官方离线包（记账本与公文写作）、三类扩展市场（应用 / AI 技能 / 外观主题）与主题工坊、桌面透明置顶浮窗（`ui:overlay-window`）、Pi Agent AI 副驾（含本地模型发现与 BYOS 本机 CLI 代理）、无状态多模态原地 AI、模块化自托管增量同步（本地目录 / WebDAV / S3 + 可选 `UOE1` 端到端加密），以及 GitHub Actions 四端自动化发版流水线。
- **后续规划**：
  - 面向老旧信创 Linux（**统信 UOS V20 / Debian 10 / `glibc 2.28`** 与 **老版本银河麒麟 V10 SP1**）的 Electron 专版外壳适配。
  - iOS 端支持。
  - 购置商业代码签名证书与 Apple 公证，消除 Windows / macOS 首次运行安全拦截。
  - 将 `@uoffice/plugin-sdk` 独立发布至 npm 并提供外部插件脚手架模板仓库。

## 参与贡献

欢迎提交 Issue 与 Pull Request。提交 PR 前请确认 [检查与测试](#检查与测试) 中的 TypeScript、构建与 Rust 检查全部通过，且不要提交密钥、本地数据库或编译产物。

## 许可证

基于 [MIT License](LICENSE) 开源。
