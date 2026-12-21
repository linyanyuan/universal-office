# Universal Office

Local-first, microkernel workspace with a plugin runtime, built-in AI agent, and self-hosted incremental sync.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Tauri 2](https://img.shields.io/badge/Tauri-2.x-24C8D8?logo=tauri&logoColor=white)](https://tauri.app/)
[![Rust](https://img.shields.io/badge/Rust-2021-orange?logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

**English** | [简体中文](README.zh-CN.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | [Русский](README.ru.md)

---

## Overview

Universal Office keeps the host shell small: a Tauri 2 desktop/mobile wrapper, a Rust core (`crates/office-core`) for storage, sync, secrets, and HTTP proxying, and a plugin runtime that loads `.uop` packages over `uplugin://`. All office modules—including the preinstalled Notes, Ledger, and Official Doc plugins—are implemented against `@uoffice/plugin-sdk` and can be enabled, disabled, or uninstalled independently.

Most workflows work offline against local SQLite storage. Network access is only used when calling cloud LLM APIs, fetching from a remote sync target, or downloading plugins once the remote registry is enabled.

## Features

### Host Shell
- Frameless desktop window with multi-tab workspace, drag-reorderable activity rail, command palette (`Ctrl/Cmd+K`), and status bar.
- System tray integration, autostart support (with executable path repair on portable moves), window geometry persistence, and zero-flash startup.
- Light, warm-paper, and dark themes with shared `--uo-*` CSS design tokens and configurable UI / monospace / reply fonts.
- Bilingual host UI (`zh-CN` / `en-US`) with live switching; plugins subscribe via `onLocaleChange`.
- Responsive mobile shell for Android builds (Tauri 2 Android).

### Preinstalled Plugins
All three ship inside the monorepo as standard SDK plugins:
- **Notes (`com.uoffice.notes`)** — Pure Markdown editor built on Tiptap v3 (WYSIWYG and source toggle), nested folders, tags, outline, version history, callouts, GFM tables, slash commands, find/replace, and optional private-note encryption (PBKDF2 + AES-256-GCM).
- **Ledger (`com.uoffice.ledger`)** — Multi-book income/expense tracking, quick entry, budgets, reimbursement workflows, analytics, and cross-plugin read access from Notes.
- **Official Doc (`com.uoffice.official-doc`)** — Chinese official document formatting following GB/T 9704-2012, red-header preview, proofreading, and `.docx` export.

### Built-in AI Runtime
- Powered by `@mariozechner/pi-agent-core` with streaming SSE proxied through Rust (`reqwest` + `rustls`).
- Provider presets for OpenAI-compatible endpoints (DeepSeek, OpenAI, DashScope, Zhipu GLM, Moonshot, SiliconFlow, OpenRouter, Ollama, LM Studio, or any custom URL), Anthropic Messages API, and Google Gemini.
- API keys are stored in the OS keyring (`windows-native` / `apple-native`), never in frontend local storage.
- Orthogonal context controls: attach the active plugin page independently from FTS5 full-vault search.
- Tool execution with explicit confirmation cards before any `write` or `destructive` tool runs; plugin-provided `SKILL.md` guides are loaded on demand.
- Stateless inline AI actions for selected text, table selections, and images without polluting chat history.

### Self-Hosted Incremental Sync
- Entity-level 3-way sync (notes and folders) instead of syncing raw SQLite files.
- Three backends in `crates/office-core/src/sync/`:
  - **Local Folder** — Human-readable Markdown + YAML frontmatter written atomically (compatible with Syncthing and cloud drive folders).
  - **WebDAV**
  - **S3-compatible storage** (pure Rust SigV4 signing, no OpenSSL dependency)
- Optional end-to-end encryption (`UOE1` envelope: PBKDF2-HMAC-SHA256, 100,000 iterations + AES-256-GCM).
- Concurrent edits create conflict copies instead of silently overwriting data.

### Plugin System (`.uop`)
- Standard ZIP archive (`.uop`) containing `manifest.json`, `ui/index.js` (optional `ui/style.css`), `skills/*/SKILL.md`, and `assets/`.
- Shared host bridge (`globalThis.__UOFFICE_SHARED__`) exposes `react`, `react-dom`, `react/jsx-runtime`, and `@uoffice/plugin-sdk` so plugins share a single React instance.
- Declared least-privilege permissions (`storage:self`, `files:*`, `ai:*`, `net:http:<domain>`, `cross-plugin:<id>:<scope>`).
- Zero-dependency CLI in `scripts/uoffice-plugin-cli.mjs` for scaffolding, validation, and packaging with SHA-256 output.

## Repository Layout

```text
universal-office/
├── apps/universal-office/     # Tauri 2 shell + React 19 frontend
│   ├── src/                   # Shell UI, runtime, stores, i18n, bridge
│   └── src-tauri/             # Tauri commands, uplugin:// protocol, tray, Android gen
├── crates/office-core/        # Rust core: storage, FTS5, sync, LLM proxy, keyring, plugins
├── packages/
│   ├── plugin-sdk/            # @uoffice/plugin-sdk, types, testing helper, manifest schema
│   └── ui-tokens/             # Shared --uo-* CSS custom properties
├── plugins/
│   ├── builtin-notes/         # com.uoffice.notes
│   ├── sample-ledger/         # com.uoffice.ledger
│   └── sample-official-doc/   # com.uoffice.official-doc
├── scripts/
│   └── uoffice-plugin-cli.mjs # init / validate / pack CLI
├── templates/plugin-starter/  # Starter template for external .uop plugins
└── docs/                      # Architecture, design, and plugin docs (Chinese)
```

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| Desktop & Mobile Shell | Tauri 2, WebView2 / WKWebView / Android WebView |
| Core Backend | Rust (2021), `rusqlite` (bundled SQLite + FTS5), `reqwest` (`rustls`, `socks`), `aes-gcm`, `pbkdf2`, `keyring` |
| Frontend | React 19, TypeScript 5.7, Vite 6, Tailwind CSS 4, Zustand 5, Tiptap 3 |
| AI Runtime | `@mariozechner/pi-agent-core`, OpenAI / Anthropic / Gemini streaming protocols |
| Plugin Package Format | `.uop` (ZIP), ESM + Web APIs / WASM, JSON Schema manifest |

## Getting Started

### Prerequisites
- Node.js 20+ and npm
- Rust toolchain (stable)
- Platform prerequisites for Tauri 2: see the [Tauri prerequisites guide](https://v2.tauri.app/start/prerequisites/)
- For Android builds: Android SDK, NDK, Java JDK, and Rust targets `aarch64-linux-android` / `x86_64-linux-android`

### Development

```bash
git clone https://github.com/linyanyuan/universal-office.git
cd universal-office
npm install

# Web UI preview only (uses browser fallback where Tauri IPC is unavailable)
npm run dev

# Full desktop app with Rust backend
npm run tauri:dev
```

### Build

```bash
# Typecheck and build frontend assets
npm run typecheck
npm run build

# Tauri desktop installers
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
npm run typecheck --workspace=@uoffice/app
npm run build
cargo test -p office-core --lib
cargo check --workspace
```

## Plugin Development

Use the built-in CLI to scaffold, validate, and pack a `.uop` plugin from `templates/plugin-starter/`:

```bash
# 1. Scaffold (my-plugins/ is ignored by .gitignore)
npm run plugin:init -- my-plugins/kanban --id com.example.kanban --name "Kanban"

# 2. Install and build inside the plugin directory
cd my-plugins/kanban && npm install && npm run typecheck && npm run build && cd ../..

# 3. Validate manifest, SKILL.md frontmatter, and forbidden Node.js imports
npm run plugin:validate -- my-plugins/kanban

# 4. Pack into a .uop archive (prints size and SHA-256)
npm run plugin:pack -- my-plugins/kanban dist/com.example.kanban-0.1.0.uop
```

Install the resulting `.uop` file via **Plugin Center -> Local Import**. See [docs/plugin-development-guide.md](docs/plugin-development-guide.md) (Chinese) for the full `HostContext` API, permissions list, and WebView2 notes (such as using Pointer Events instead of HTML5 `draggable` and rendering popovers through `createPortal`).

## Documentation

Current design documents under `docs/` are written in Chinese:

| Document | Description |
| :--- | :--- |
| [docs/prd.md](docs/prd.md) | Product requirements |
| [docs/architecture-and-plugin-sdk.md](docs/architecture-and-plugin-sdk.md) | Microkernel architecture and Plugin SDK protocol |
| [docs/backend-design.md](docs/backend-design.md) | Rust `office-core` and Tauri 2 IPC design |
| [docs/frontend-design.md](docs/frontend-design.md) | Desktop layout, state management, and design tokens |
| [docs/plugin-development-guide.md](docs/plugin-development-guide.md) | Step-by-step `.uop` plugin authoring guide |
| [docs/plugin-marketplace-deployment.md](docs/plugin-marketplace-deployment.md) | Planned static registry and CDN distribution design |

## Status & Roadmap

This project is under active early development (manifest version `0.1.0`).

- **Implemented:** Desktop shell, Rust core, local SQLite/FTS5 storage, OS keyring secret storage, Notes / Ledger / Official Doc plugins, Pi Agent runtime with tool confirmation cards, inline AI, Local Folder / WebDAV / S3 incremental sync with optional E2EE, local `.uop` import, Android Tauri project setup.
- **Planned / Not yet complete:**
  - Remote plugin marketplace registry fetching, download verification, and Ed25519 signature checks (see [docs/plugin-marketplace-deployment.md](docs/plugin-marketplace-deployment.md)).
  - Automated CI builds and signed releases for Windows, macOS, and Android.
  - Publishing `@uoffice/plugin-sdk` and a standalone plugin template repository for external plugin authors.

## Contributing

Issues and pull requests are welcome. Before opening a PR, run the TypeScript, Vite build, and Rust checks listed in [Checks and Tests](#checks-and-tests), and do not commit secrets, local databases, or built binaries.

## License

Released under the [MIT License](LICENSE).
