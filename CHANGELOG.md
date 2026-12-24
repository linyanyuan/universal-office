# Changelog

All notable changes to **Universal Office** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.0] - 2026-12-24

First public multi-platform release of **Universal Office** (Windows, macOS, Linux x64/ARM64, and Android).

### Added

#### Microkernel Shell & Workspace
- **Pure first-run experience**: Fresh installations start cleanly with only the core **Notes** plugin enabled; official **Ledger** and **Official Doc** bundles remain available offline in the Extensions Marketplace for one-click installation.
- **Desktop shell**: Frameless multi-tab workspace, drag-reorderable activity rail, unified shortcut registry (`Ctrl+Tab` tab cycling, `Ctrl+W` close tab, `Ctrl/Cmd+K` command palette), adaptive radial quick-action ring, system tray, autostart with portable executable path repair, zero-flash startup, and bilingual UI (`zh-CN` / `en-US`).
- **Transparent always-on-top desktop overlays (`ui:overlay-window`)**: Native overlay window support for desktop widgets and utility plugins.
- **Responsive Android shell**: Tauri 2 Android build with mobile navigation and 16 KB page-size alignment for Android 15+.

#### Core Built-in & Official Offline Extensions
- **Notes (`com.uoffice.notes`, core built-in)**: Tiptap v3 Markdown editor with WYSIWYG/source roundtrip, split-pane multi-tab editing, tab drag/context menu, nested folders with cascading trash/restore, tags, outline, version history, callouts, GFM tables, external editor open & writeback, and PBKDF2 + AES-256-GCM private-note encryption.
- **Ledger (`com.uoffice.ledger`, official offline package)**: Multi-book income/expense tracking, quick natural-language entry, pure-JS Excel (`.xlsx`) & GBK CSV bill import, batch receipt OCR, budgets, reimbursement workflows, and analytics.
- **Official Doc (`com.uoffice.official-doc`, official offline package)**: GB/T 9704-2012 Chinese official document editor with one-click formatting, A4 multi-page layout & pagination, decoupled 4-font variables, red-header preview, AI proofreading, `.docx` import/export, and multi-source reference uploads.

#### Extensions Marketplace & Theme Studio
- **Three first-class extension kinds**: Functional **Apps** (`kind: "plugin"`), zero-script Markdown **AI Skills** (`kind: "skill"`), and declarative **Theme Packs** (`kind: "theme"`).
- **Theme Studio & Appearance Gallery**: Create declarative theme packs with custom artwork backgrounds, corner decorations, glass surfaces, and open-canvas AI palette/SVG icon generation.
- **Marketplace & Publishing Pipeline**: Remote registry fetching with SHA-256 verification, local `.uop` / `SKILL.md` / directory import, developer hot-reload, submission gateway, and moderation workflow.

#### Built-in AI Copilot & Inline AI
- **Pi Agent Runtime (`@mariozechner/pi-agent-core`)**: Streaming SSE proxied via Rust (`reqwest` + `rustls`), supporting OpenAI-compatible endpoints, Anthropic Messages, and Google Gemini.
- **Local LLM & Keyless Native CLI Proxy (BYOS)**: Auto-discovery for Ollama / LM Studio, plus headless proxy support for locally installed Claude Code, Codex, and Gemini CLI subscriptions.
- **Safe & Orthogonal Context**: Independent active-page context vs. full-vault FTS5 search, progressive `SKILL.md` disclosure + `@`/`/` explicit mounting, OS keyring secret storage, explicit confirmation cards for write/destructive tools, and stateless multimodal inline AI for text, tables, and images.

#### Modular Self-Hosted Incremental Sync
- **Three backends**: Local Folder (Markdown + YAML frontmatter), WebDAV, and S3-compatible object storage (pure Rust SigV4).
- **Modular sync scopes**: Independent sync for Notes/Folders, workspace profile, per-app plugin KV/L2 data merging, optional E2EE (`UOE1`: PBKDF2-HMAC-SHA256 + AES-256-GCM) including encrypted AI secrets, and cross-device extension reconciliation.

#### Multi-Platform Release Automation
- Added GitHub Actions workflow (`.github/workflows/release.yml`) building Windows (MSI, NSIS, portable EXE), macOS (`arm64` & `x64` DMG), Linux (`amd64` & `arm64` DEB / RPM / AppImage), Android (`arm64` & `x86_64` APK), and `SHA256SUMS.txt`.
