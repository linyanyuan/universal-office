# Universal Office

Local-first, microkernel cross-platform workspace combining a pure Markdown notebook, 3-kind Extensions Marketplace (Apps / AI Skills / Themes), built-in AI Copilot, and modular self-hosted incremental sync.

[![Latest Release](https://img.shields.io/github/v/release/linyanyuan/universal-office?color=blue)](https://github.com/linyanyuan/universal-office/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/linyanyuan/universal-office/total)](https://github.com/linyanyuan/universal-office/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Tauri 2](https://img.shields.io/badge/Tauri-2.x-24C8D8?logo=tauri&logoColor=white)](https://tauri.app/)
[![Rust 2021](https://img.shields.io/badge/Rust-2021-orange?logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript 5.7](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Platforms](https://img.shields.io/badge/Platforms-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Android-2ea44f)](#download--install)

**English** | [简体中文](README.zh-CN.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | [Русский](README.ru.md)

---

## Overview

Universal Office keeps the host shell lean: a Tauri 2 desktop and mobile wrapper, a Rust core (`crates/office-core`) handling SQLite/FTS5 storage, incremental sync, OS keyring secrets, and streaming HTTP proxying, and a plugin runtime loading `.uop` packages over `uplugin://`. All office modules—including **Notes**, **Ledger**, and **Official Doc**—are built on `@uoffice/plugin-sdk` and can be enabled, disabled, or uninstalled independently.

Core reading, writing, and full-text search run offline against local SQLite storage. Network access is only used when invoking cloud LLM APIs, syncing with a remote target, or fetching packages from the remote Extensions Marketplace.

## Download & Install

Grab the latest installers, portable binaries, and checksums from **[GitHub Releases (Latest)](https://github.com/linyanyuan/universal-office/releases/latest)**.

| Platform | Package / Artifact | Notes |
| :--- | :--- | :--- |
| **Windows (x64)** | `*_x64-setup.exe` / `*_x64_en-US.msi` | Standard desktop installers (NSIS / MSI) |
| **Windows Portable (x64)** | `*_x64-portable.exe` | Single-file portable executable, no installation required |
| **macOS (Apple Silicon)** | `*_aarch64.dmg` | Native build for M1 / M2 / M3 / M4 Macs |
| **macOS (Intel)** | `*_x64.dmg` | Build for Intel x86_64 Macs |
| **Linux (x64)** | `*_amd64.deb` / `*.x86_64.rpm` / `*_amd64.AppImage` | Ubuntu 22.04+, Debian 12+, Deepin 23, UOS V25, newer Kylin |
| **Linux (ARM64)** | `*_arm64.deb` / `*.aarch64.rpm` / `*_aarch64.AppImage` | ARM64 Linux distros meeting `glibc >= 2.35` & WebKitGTK 4.1 |
| **Android** | `*-arm64.apk` / `*-universal.apk` / `*-x86_64.apk` | Use `arm64` for most phones; `x86_64` for emulators |
| **Checksums** | `SHA256SUMS.txt` | Verify download integrity across all release assets |

<details>
<summary><strong>First-Launch Tips &amp; Platform Compatibility (Read Before Installing)</strong></summary>

- **Pure First-Run Experience**: Fresh installations start cleanly with only the core **Notes** plugin enabled. Open **Extensions Marketplace** (bottom-left sidebar) to install official **Ledger** and **Official Doc** offline in one click.
- **Windows SmartScreen**: Releases are currently unsigned with commercial certificates. If SmartScreen shows *"Windows protected your PC"*, click **More info → Run anyway**.
- **macOS Gatekeeper (Unsigned App)**: After dragging `Universal Office.app` into `/Applications`, run the following command once in Terminal to clear the quarantine attribute:
  ```bash
  xattr -cr "/Applications/Universal Office.app"
  ```
- **Linux Compatibility**: Built on Tauri 2, requiring **`libwebkit2gtk-4.1-0`** and **`glibc >= 2.35`** (supported on Ubuntu 22.04+, Debian 12+, Deepin 23, UOS V25, and newer Kylin releases). **NOT supported on UOS V20 (Debian 10 / glibc 2.28) or legacy Kylin V10 SP1**—support for legacy domestic Linux distributions via a dedicated Electron shell is on the roadmap.
- **Android**: Enable installing apps from unknown sources. Mobile uses API-key mode for AI providers (desktop overlay windows and local CLI proxies are desktop-only).

</details>

## Features (`v0.3.0`)

### Microkernel Host Shell
- **Multi-Tab Frameless Workspace**: Drag-reorderable activity rail (Pointer Events), unified shortcut registry (`Ctrl+Tab` tab cycling, `Ctrl+W` close tab, `Ctrl/Cmd+K` command palette), adaptive radial quick-action ring, and status bar.
- **Desktop Integration**: System tray, autostart with automatic portable executable path repair, window geometry persistence, and zero-flash startup.
- **Transparent Always-on-Top Overlays (`ui:overlay-window`)**: Native frameless transparent overlay window capability for desktop widgets and utility plugins.
- **Bilingual UI & Mobile Shell**: Live `zh-CN` / `en-US` switching (propagated to plugins via `onLocaleChange`), plus a responsive Tauri 2 Android shell with 16 KB page-size alignment for Android 15+.

### Core Built-in & Official Offline Extensions
- **Notes (`com.uoffice.notes`, core built-in)** — Pure Markdown editor powered by Tiptap v3 with lossless WYSIWYG/source roundtrip, split-pane multi-tab editing, tab drag & context menu, nested folders with cascading trash/restore, tags, outline, version history, callouts, GFM tables, slash commands, find/replace, external editor open & writeback, and PBKDF2 + AES-256-GCM private-note encryption.
- **Ledger (`com.uoffice.ledger`, official offline package in Marketplace)** — Multi-book income/expense tracking, natural-language quick entry, pure-JS `.xlsx` & GBK CSV bill import, batch receipt OCR, budgets, reimbursement workflows, analytics, and authorized cross-plugin read access from Notes.
- **Official Doc (`com.uoffice.official-doc`, official offline package in Marketplace)** — GB/T 9704-2012 Chinese official document formatting with one-click typesetting, A4 multi-page layout & pagination, 4 decoupled font variables, red-header preview, AI proofreading, `.docx` import/export, and multi-source reference upload.
- **Repository Sample Plugins** — Includes `plugins/sample-pomodoro` (`com.uoffice.pomodoro`, local Pomodoro timer with AI tools/skills) and `plugins/sample-theme-bamboo` (`com.uoffice.theme.bamboo-paper`, declarative eye-care theme pack) as reference implementations.

### Extensions Marketplace (3 Kinds) & Theme Studio
- **Apps (`kind: "plugin"`)** — Standard `.uop` (ZIP) bundles loaded via `uplugin://`, sharing a single host React/SDK instance (`globalThis.__UOFFICE_SHARED__`) under least-privilege manifest permissions (`storage:self`, `files:*`, `ai:*`, `ui:overlay-window`, `net:http:<domain>`, `cross-plugin:<id>:<scope>`).
- **AI Skills (`kind: "skill"`)** — Zero-script pure Markdown (`SKILL.md`) skill packages mounted in AI Copilot's global skill pool with progressive disclosure, `@` / `/` explicit composer attachment, and per-skill toggles.
- **Theme Packs (`kind: "theme"`) & Theme Studio** — Declarative theme packs supporting custom artwork backgrounds, corner decorations, and glass surfaces; paired with the Appearance Gallery and an open-canvas Theme Studio featuring AI palette and SVG icon generation.
- **Distribution & Moderation Pipeline** — Remote registry fetching with SHA-256 integrity verification, local `.uop` / `SKILL.md` / directory import, developer hot-reload, community submission gateway, and moderation workflow.

### Built-in AI Copilot & Inline AI
- **Pi Agent Runtime (`@mariozechner/pi-agent-core`)** — Streaming SSE proxied via Rust (`reqwest` + `rustls`), supporting OpenAI-compatible endpoints (DeepSeek, OpenAI, DashScope, Zhipu GLM, Moonshot, SiliconFlow, OpenRouter, or custom URLs), Anthropic Messages, and Google Gemini.
- **Local LLM & BYOS CLI Proxy** — Automatic discovery for local Ollama / LM Studio instances, plus a keyless native CLI subscription proxy (BYOS) reusing locally installed **Claude Code**, **Codex**, or **Gemini CLI**.
- **Security & Orthogonal Context** — API secrets live in the OS keyring (`windows-native` / `apple-native`), never in frontend storage; active-page context and full-vault FTS5 search toggle independently; `write` and `destructive` tool calls require explicit confirmation cards.
- **Stateless Multimodal Inline AI** — Trigger instant AI actions directly on selected text, table ranges, and images without polluting main chat history.

### Modular Self-Hosted Incremental Sync
- **Three Backends (`crates/office-core/src/sync/`)** — Entity-level 3-way sync (never raw `.db` copying) across:
  - **Local Folder**: Atomic human-readable Markdown + YAML frontmatter (compatible with Syncthing and cloud drives).
  - **WebDAV**
  - **S3-Compatible Object Storage** (pure Rust SigV4 signing, zero OpenSSL dependency).
- **Modular Scopes & Optional E2EE** — Independently sync Notes & Folders, workspace profile, and per-app plugin KV/L2 data merges; enable optional end-to-end encryption (`UOE1`: PBKDF2-HMAC-SHA256 + AES-256-GCM) including encrypted AI secrets; reconcile installed extensions across devices and preserve concurrent edits as conflict copies.

## Repository Layout

```text
universal-office/
├── .github/
│   ├── release-notes/             # Versioned GitHub Release notes (e.g. v0.3.0.md)
│   └── workflows/release.yml      # Multi-platform CI/CD release pipeline
├── apps/universal-office/         # Tauri 2 shell + React 19 frontend
│   ├── src/                       # Shell UI, plugin runtime, AI Copilot, Theme Studio, stores, i18n
│   └── src-tauri/                 # Tauri commands, uplugin://, overlay windows, tray, Android gen
├── crates/office-core/            # Rust core: SQLite/FTS5, sync, LLM/CLI proxy, keyring, plugins
├── packages/
│   ├── plugin-sdk/                # @uoffice/plugin-sdk, types, testing helper, manifest schema
│   └── ui-tokens/                 # Shared --uo-* CSS design tokens
├── plugins/
│   ├── builtin-notes/             # com.uoffice.notes (core built-in)
│   ├── sample-ledger/             # com.uoffice.ledger (official offline bundle)
│   ├── sample-official-doc/       # com.uoffice.official-doc (official offline bundle)
│   ├── sample-pomodoro/           # com.uoffice.pomodoro (reference app plugin)
│   └── sample-theme-bamboo/       # com.uoffice.theme.bamboo-paper (reference theme pack)
├── registry/                      # Extensions Marketplace registry index, scripts & Worker gateway
├── scripts/
│   └── uoffice-plugin-cli.mjs     # Zero-dependency init / validate / pack CLI
├── templates/plugin-starter/      # Starter template for external .uop plugins
├── docs/                          # Architecture, design, and plugin docs (Chinese)
└── CHANGELOG.md                   # Release changelog
```

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| Desktop & Mobile Shell | Tauri 2, WebView2 (Windows) / WKWebView (macOS) / WebKitGTK 4.1 (Linux) / Android WebView |
| Core Backend | Rust (2021), `rusqlite` (bundled SQLite + FTS5), `reqwest` (`rustls`, `socks`), `aes-gcm`, `pbkdf2`, `keyring` |
| Frontend | React 19, TypeScript 5.7, Vite 6, Tailwind CSS 4, Zustand 5, Tiptap 3 |
| AI Runtime | `@mariozechner/pi-agent-core`, OpenAI / Anthropic / Gemini streaming SSE + BYOS CLI proxy |
| Extension Packaging | `.uop` (ZIP), `SKILL.md` (Markdown), declarative `theme/*.json`, ESM + Web APIs / WASM |

## Getting Started

### Prerequisites
- Node.js 20+ and npm
- Rust toolchain (stable)
- Platform dependencies for Tauri 2: see the [Tauri prerequisites guide](https://v2.tauri.app/start/prerequisites/) (Linux requires `libwebkit2gtk-4.1-dev` and `glibc >= 2.35`)
- For Android builds: Android SDK, NDK, Java JDK 21, and Rust targets `aarch64-linux-android` / `x86_64-linux-android`

### Development

```bash
git clone https://github.com/linyanyuan/universal-office.git
cd universal-office
npm install

# Frontend-only web preview (uses browser fallback where Tauri IPC is unavailable)
npm run dev

# Full desktop app with Rust backend
npm run tauri:dev
```

### Build

```bash
# Typecheck and build frontend assets
npm run typecheck
npm run build

# Tauri desktop installers (MSI/NSIS, DMG, DEB/RPM/AppImage)
npm run tauri:build

# Windows portable single executable (no MSI/NSIS bundle)
cd apps/universal-office && npx tauri build --no-bundle

# Android APKs (aarch64, x86_64)
npm run tauri:android:build
```

Note: `.cargo/config.toml` enables 16 KB page-size alignment (`max-page-size=16384`) for Android 15+ compatibility.

### Checks and Tests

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

## Plugin Development

Use the zero-dependency CLI in `scripts/uoffice-plugin-cli.mjs` to scaffold, validate, and pack a `.uop` plugin from `templates/plugin-starter/`:

```bash
# 1. Scaffold (my-plugins/ is ignored by .gitignore)
npm run plugin:init -- my-plugins/kanban --id com.example.kanban --name "Kanban"

# 2. Install and build inside the plugin directory
cd my-plugins/kanban && npm install && npm run typecheck && npm run build && cd ../..

# 3. Validate manifest, SKILL.md frontmatter, and forbidden Node.js imports
npm run plugin:validate -- my-plugins/kanban

# 4. Pack into a .uop archive (prints bundle size and SHA-256)
npm run plugin:pack -- my-plugins/kanban dist/com.example.kanban-0.1.0.uop
```

Install the generated `.uop` archive, a standalone `SKILL.md` file, or a local plugin directory via **Extensions Marketplace → Local Import** (with developer hot-reload supported). See [docs/plugin-development-guide.md](docs/plugin-development-guide.md) (Chinese) for the complete `HostContext` API, permissions model, and WebView2 best practices (such as using Pointer Events instead of HTML5 `draggable` and rendering popovers through `createPortal`).

## Documentation

Design and engineering documentation under `docs/` is written in Chinese:

| Document | Description |
| :--- | :--- |
| [CHANGELOG.md](CHANGELOG.md) | Release history and `v0.3.0` highlights |
| [docs/prd.md](docs/prd.md) | Product requirements document |
| [docs/architecture-and-plugin-sdk.md](docs/architecture-and-plugin-sdk.md) | Microkernel architecture and Plugin SDK protocol |
| [docs/backend-design.md](docs/backend-design.md) | Rust `office-core` and Tauri 2 IPC design |
| [docs/frontend-design.md](docs/frontend-design.md) | Desktop layout, state management, and design tokens |
| [docs/plugin-development-guide.md](docs/plugin-development-guide.md) | Step-by-step `.uop` plugin authoring guide |
| [docs/theme-plugin-and-marketplace-taxonomy-design.md](docs/theme-plugin-and-marketplace-taxonomy-design.md) | 3-kind Marketplace taxonomy and declarative Theme Pack specification |
| [docs/plugin-marketplace-deployment.md](docs/plugin-marketplace-deployment.md) | Static registry index, SHA-256 verification, and submission/moderation pipeline |
| [docs/ai-plugin-prompt-template.md](docs/ai-plugin-prompt-template.md) | AI-assisted plugin generation prompt template |

## Status & Roadmap

**Current Release:** **`v0.3.0`** — first public multi-platform release (see [CHANGELOG.md](CHANGELOG.md)).

- **Shipped in `v0.3.0`:** Microkernel desktop & Android shell, pure first-run Notes + offline Marketplace Ledger & Official Doc bundles, 3-kind Extensions Marketplace (Apps / AI Skills / Theme Packs) & Theme Studio, transparent desktop overlays (`ui:overlay-window`), Pi Agent AI Copilot with local LLM discovery & BYOS CLI proxy, stateless multimodal inline AI, modular self-hosted incremental sync (Local / WebDAV / S3 + optional `UOE1` E2EE), and automated 4-platform GitHub Actions releases.
- **Planned:**
  - Dedicated Electron shell build for legacy domestic Linux systems (**UOS V20 / Debian 10 / `glibc 2.28`** and **legacy Kylin V10 SP1**).
  - iOS platform support.
  - Commercial desktop code-signing certificates (Windows Authenticode & Apple notarization).
  - Publishing `@uoffice/plugin-sdk` to npm and a standalone plugin starter repository for external authors.

## Contributing

Issues and pull requests are welcome. Before opening a PR, run the TypeScript, Vite build, and Rust checks in [Checks and Tests](#checks-and-tests), and do not commit secrets, local databases, or built binaries.

## License

Released under the [MIT License](LICENSE).
