# Changelog

All notable changes to **Universal Office** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.4] - 2026-12-26

### Added
- **Full Mobile UI/UX Redesign (Tonal Paper Surfaces & Symmetrical Liquid-Glass Dock)**:
  - Replaced the flat full-width mobile bottom bar with a symmetrical floating frosted-glass dock across all views, unifying theme token parity for Pure White, Warm Eye-Care, Dark, all 5 accent presets, and declarative theme packs (`MobileShell`, `MobileMyView`, `SettingsView`, `PluginCenter`, `AiSidebar`).
  - Re-architected Built-in Notes mobile experience with Scheme A compose placement (restrained top-right compose button + scrollable inline quick-capture bar with templates/import, removing the abrupt bottom FAB), Craft-style 2-column pinned cards, Bear-style time-grouped inset lists with safe inline image thumbnails, 2-column masonry gallery toggle, borderless glass reading bar (`AI | Edit | Outline`), and frosted keyboard formatting capsule.
  - Aligned Ledger mobile (`MobileLedgerView`) with Scheme A top-right `+` & inline quick-record/receipt strip, upgraded Official Doc mobile with `host:mobile-immersive` editor mode, GB/T 9704 mobile preview typography, and portaled AI/Proofread Bottom Sheet, and polished Pomodoro L1 mobile layout.
  - Hardened keep-alive multi-plugin `host:mobile-back` routing (`{ handled, activePluginId }`), `host:mobile-immersive` resync, and `host:active-view-changed` portal cleanup.
- **Android In-App APK Updater & External URL Opener**:
  - Enabled in-app APK download, SHA-256 + ZIP `PK\x03\x04` verification, `FileProvider` cache staging, and native `ACTION_VIEW` installer launch with `REQUEST_INSTALL_PACKAGES` auto-resume (`AndroidSystemPlugin.kt` + `android_bridge.rs`), alongside Android external browser URL opening (`system_open_external_url`).
- **Built-in Notes One-Click Empty Trash & Desktop Polish**:
  - Added one-click **Empty Trash** (`notes.emptyTrash`) across desktop sidebar, trashed note banner, and mobile trash strip.
  - Added desktop single-instance focus restoration without breaking maximized windows (`tauri-plugin-single-instance`), soft-break heading split, text-color persistence across line breaks, format painter, and floating centered pill editor toolbar.

### Fixed
- **Built-in Notes Inline AI & Selection Floating Popovers**: Eliminated top-left `(12, 8)` teleportation on keep-alive app switch, close-open flicker on blank margin clicks, viewport clipping, and `Escape` hierarchy conflicts (`floatingVisibility.ts`).
- **AI Draft Prefill & Session Lifecycle**: Draft-prefill `"Send to AI Assistant"` now focuses cleanly inside `requestAnimationFrame` without auto-sending, and `hydrateSessions` preserves active empty sessions.

## [0.3.3] - 2026-12-25

### Security & Networking
- **Sandboxed Plugin HTTP Proxy Hardening (`ctx.net.fetch`)**:
  - Updated Rust `LlmProxy::proxy_fetch` to strictly disable silent HTTP 30x redirects (`build_http_client_no_redirect`), preventing open-redirect bypass of `has_net_permission` host allowlists and cross-origin `Authorization` header leakage, while always bypassing system proxies for loopback (`127.0.0.1` / `localhost` / `::1`) companion endpoints; added unit test coverage in `office-core`.
  - Hardened browser preview fallback (`tauriBridge.netProxyFetch`) to reject native loopback `/v1/lan` control requests and enforce `redirect: "error"` + `credentials: "omit"` on authenticated or `/v1` calls.

### Changed
- **Wildcard & Custom Self-Hosted Network Permission Alignment**:
  - Aligned `packages/plugin-sdk/manifest.schema.json` and `scripts/uoffice-plugin-cli.mjs` with Rust `has_net_permission` to validate `net:http:*` and `net:http:*.domain` patterns for plugins supporting user-configured self-hosted relays/services.
  - Updated `permissionLabels.ts` to display an explicit high-risk bilingual explanation for `net:http:*` (custom/any domain access) and subdomain scopes during plugin installation and permission audit.

## [0.3.2] - 2026-12-24

### Added
- **In-App Problem Feedback & Sanitized Diagnostic Logs**:
  - Added a minimalist **Feedback & Support** section in System Settings (and Mobile "My" hub) aligned with native `SettingsPrimitives`, supporting 5 categories (`Bug`, `Feature`, `Extension`, `AI & Sync`, `Developer SDK`), dynamic plugin/SDK fields, one-click reproduction templates, up to 3 client-compressed screenshots, optional private contact, Markdown report copy, local `.txt` diagnostic export, and persistent ticket receipt history.
  - Added pure-Rust rolling diagnostic logging (`crates/office-core/src/diagnostics.rs`), panic hook capture, frontend runtime error ring buffer (`src/runtime/errorBuffer.ts`), and unified `<REDACTED>` / `<HOME>` privacy sanitization at write-time & pre-submission with an interactive Log Preview modal and strict HTTPS official-gateway SSRF allowlist.
  - Extended Cloudflare Worker gateway (`POST /v1/feedback`, `GET/POST /v1/admin/feedback`) with D1 persistence (`feedback_reports`), per-device rate limiting, and best-effort GitHub Issue sync (keeping user contact & raw screenshots strictly private in D1).

### Changed
- **Built-in Notes Mobile UI/UX Overhaul (`com.uoffice.notes`)**:
  - Replaced the crushed desktop split-pane Template Picker on mobile with a native two-step Bottom Sheet (2-column template gallery + full-width Markdown structure preview).
  - Re-architected `MobileNotesList` with safe-area top padding, two-layer navigation (fixed system views + dedicated horizontal folder chips), quick sort toggle, Markdown/text import button, pinned vs. regular grouped cards, and subfolder creation inside the Folder Manager sheet.
  - Upgraded note context menu, document header overflow menu (4-tile quick grid), outline panel, and private lock modal to native Bottom Sheets with full Android hardware back-button interception (`host:mobile-back`); enhanced mobile editor formatting bar with Italic, Strikethrough, and Insert Image plus responsive in-note Find/Replace bar.
- **Developer Marketplace Mobile-First Prompt & Starter Templates**:
  - Strengthened AI prompt generators (`aiPluginPromptBuilder.ts`, `docs/ai-plugin-prompt-template.md`, and `templates/plugin-starter/src/StarterView.tsx`) with explicit mobile adaptation rules (L0/L1/L2 `mobileTab` guidance, Bottom Sheets, `40–44px` touch targets, `MobileShell` safe-area ownership, `host:mobile-back` / `host:mobile-immersive`, mobile-scannable Skill output, and vertical-screen Theme `artwork` constraints).

## [0.3.1] - 2026-12-24

### Added
- **In-App Secure Update Checker & Push Notification**:
  - Rust updater engine (`crates/office-core/src/updater.rs`) with dual-source detection (official mirror `latest.json` with automatic fallback to GitHub Releases API) reusing Windows registry system proxy + direct fallback.
  - Security-hardened download & apply pipeline: per-hop manual redirect allowlist scoped to `linyanyuan/universal-office`, checked-asset binding, fail-closed `SHA256SUMS.txt` verification, pre-install TOCTOU re-hashing + PE `MZ` header check, SQLite WAL checkpointing before exit, and staged same-volume Windows portable self-replacement with rollback.
  - Non-intrusive desktop & mobile UX: post-boot silent check, Focus-Mode-aware `UpdateModal` with structured safe Markdown release notes, in-place download/verification progress, skip-version & release-channel controls, StatusBar/ActivityRail badges, Settings "About & Updates" section, and mobile "My" tab update badge & check row.
  - Multi-platform release workflow now automatically generates and publishes `latest.json` alongside `SHA256SUMS.txt`.
- **Extensions Marketplace "My Works" Workbench**:
  - Decoupled published extensions into a dedicated 4th tab (**My Works**) in Developer Hub with attention dot badge, status/kind/keyword filters, Portal sort menu, compact List / Grid view toggle, theme palette swatches, pagination, Portal overflow menu, and Portal unpublish confirmation modal.

### Changed
- **Unified System Sidebar Width (`236px`)**: Aligned Extensions Marketplace left navigation sidebar (`208px` → `236px`), padding, pill search box, and nav typography with System Settings to eliminate layout shift when switching views.
- **Built-in Notes Collapsible & Resizable Sidebar**: Moved collapse button (`PanelLeftClose`) inside the sidebar search header when expanded and show expand button (`PanelLeftOpen`) on the editor header only when collapsed (`Ctrl+Shift+B` / `⌘⇧B`), with smooth width transition, `inert` focus isolation, and Pointer Events drag-to-resize (`210px–380px`, snap-collapse `<130px`, double-click reset, narrow-viewport protection).
- **Documentation & License**: Refreshed multilingual product-focused READMEs with full-width lossless screenshots and switched the main application license to GNU AGPL-3.0 (keeping `@uoffice/plugin-sdk` under MIT).

### Fixed
- Excluded `linuxdeploy` temporary files from Linux AppImage bundle collection in CI release workflow.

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
