# Changelog

All notable changes to **Universal Office** will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.3.8] - 2027-01-01

### Added
- **Windows 7 SP1 & Legacy UOS / Kylin Single-Binary Compat Shell (`apps/office-compat-shell`)**:
  - Added a dedicated standalone compat shell reusing `crates/office-core` and embedded frontend assets over a hardened `127.0.0.1` HTTP/SSE bridge (Host DNS-rebinding check, one-time 60s TTL `boot_token` exchanged for `HttpOnly; SameSite=Strict` cookie, `X-UOffice-Client` + Origin CSRF guard, `nosniff`, 100% coverage of all 140 IPC commands with automated coverage tests, SSE graceful shutdown, and single-instance window refocus).
  - Enabled Win7 SP1 x64 native builds (`Universal-Office_<ver>_win7-x64-compat.exe`, ~11 MB) via `thunk-rs` (`YY-Thunks Win7(x64)` + `VC-LTL` + `/SUBSYSTEM:WINDOWS,6.01`), paired with decoupled portable Supermium `--app` launching and automated PE import/GUI gate (`scripts/check-win7-pe-imports.mjs --expect-gui`).
  - Enabled zero-GLIBC static `musl` Linux/UOS compat binaries (`amd64` / `arm64`, plus LoongArch64 build guide) and `VITE_COMPAT_LEGACY_CSS=1` CSS downleveling (flattening Tailwind v4 `@layer`, converting `oklch()` and individual transform properties for Chrome 88+ / legacy UOS browsers).
  - Extended `crates/office-core/src/updater.rs` with `WindowsWin7Portable` (Win7 PowerShell 2.0 compatible staged self-replace + read-only directory precheck) and `LinuxCompatPortable` (ELF + SHA-256 atomic self-replace, `.deb` preference in read-only install dirs), while isolating compat assets from existing Win10/11 portable & Linux `.deb` channels.
  - Added `linux.deb.depends` to `tauri.conf.json`, extended `.github/workflows/release.yml` with parallel `build-compat-win7` and `build-compat-linux` (static `musl`) jobs, and added `scripts/build-win7-compat.ps1`, `scripts/build-uos-compat.sh`, and `docs/win7-uos-compat-guide.md`.

### Changed
- **Mobile Multi-Extension Navigation Workbench & System Bar Polish**:
  - Improved mobile multi-extension navigation workbench, unified system bottom bar background styling, and added automatic bottom-bar hiding when the software keyboard is active.
- **Silent Sync Reliability & Local-Only Extension Isolation**:
  - Fixed frequent silent sync popups, missed scheduled pushes, and concurrent sync consistency issues, and added support for isolating local-only extensions from workspace sync.

## [0.3.7] - 2026-12-31

### Added
- **Detached Plugin Windows & Desktop Shell Context Menu (`app_window.rs` / `DetachedPluginApp`)**:
  - Added native multi-window support allowing installed plugins to be detached into independent desktop windows with dedicated capabilities (`capabilities/plugin-window.json`), window lifecycle & always-on-top controls, system tray linkage, and right-click shell context menus (`ShellContextMenu`) across the Activity Rail and Title Bar tabs.
- **Official Doc Assistant v4.0 (`com.uoffice.official-doc`)**:
  - Upgraded the built-in Official Doc plugin into a 3-layer native architecture: 0ms deterministic local guards (confidentiality blocker with local-LLM fallback, length-preserving PII redaction & lossless restoration, FactGuard for numbers/dates/document numbers/filenames, unit profile & banned-word library), outline-first 2-step AI drafting with persistent reference materials, and an upgraded `official-writing` skill with `read_unit_profile` tool.
  - Expanded document types to 15 (9 statutory + 6 administrative) with mismatch warnings, pre-send checklist (`PreSendChecklist`), urgency/disclosure metadata, find & replace, OA plain-text copy/PDF print, quieter proofreading highlights, collapsible sidebars, and 390px mobile 3-button action bar + Bottom Sheet back-key hierarchy.

### Changed
- **Plugin HTTP Proxy & Binary/Encoding Upgrade (`net_proxy_fetch` / `ctx.net.fetch`)**:
  - Fixed missing `ok` field in `ctx.net.fetch` responses and added `url`, `bodyBase64`, and `arrayBuffer()` support across Rust `office-core`, Tauri commands, `tauriBridge`, and `@uoffice/plugin-sdk`.
  - Added controlled per-hop redirect following (up to 8 hops) with per-hop `has_net_permission` allowlist checks, automatic cross-origin `Authorization`/`Cookie` stripping, same-origin `Set-Cookie` merging/forwarding, `bodyBase64` request bodies, automatic `bodyBase64` responses for non-UTF-8 (e.g. GBK/GB2312) sites, default desktop User-Agent, and a 16 MB response cap.

## [0.3.6] - 2026-12-27

### Added
- **Desktop Transparent Overlay Selective Click-Through (`selectiveClickThrough` / `setHitRegions`)**:
  - Extended the desktop overlay engine (`overlay.rs`, `commands.rs`, `lib.rs`, `@uoffice/plugin-sdk`, `tauriBridge`, and `hostContextFactory`) with per-region hit-testing (`overlay_set_hit_regions`) so multi-card transparent desktop widgets (such as the To-Do desktop rope) remain directly clickable on solid cards and toolbars while empty transparent areas automatically pass pointer events through to underlying desktop apps, with mouse-button drag protection, reuse hit-region preservation, and multi-monitor DPI bounds invalidation.
- **Mobile Global Typography Scale System (`--uo-mobile-scale`)**:
  - Introduced 4-step mobile font scaling (`Compact / Standard / Large / Extra Large`) with semantic `.uo-m-*` typography tokens and zero-flash boot mirroring across MobileShell, Settings, and built-in Notes, Ledger, and Official Doc mobile views, verified at 360px widths with zero desktop regressions.
- **Marketplace Automatic Release Pruning (Keep Latest 2 Versions)**:
  - Upgraded the Cloudflare Worker approval pipeline (`registry/worker/src/index.js`) with SemVer-ordered obsolete `.uop` pruning (always protecting the active manifest release, with `409 Conflict` retry) and added `registry/scripts/prune-old-releases.mjs` for CI/manual pruning.

### Changed
- **Mobile Appearance, General Settings & Marketplace UX Overhaul**:
  - Redesigned mobile Themes & Fonts and Language & General Settings with layered paper cards, color-mode / palette preview tiles, tactile accent dots, version update Hero card, and native Bottom Sheets; fixed mobile font switching by removing legacy `body` / `data-uo-mobile-font="serif"` overrides and filtering invalid desktop fonts on Android.
  - Added edge-safe horizontal swipe tab switching in mobile Marketplace and converted mobile Installed extension rows into stacked 2-tier cards to eliminate narrow-screen action overlaps.
- **Built-in Notes Desktop Find/Replace Popover & Chinese Brand Display Alignment**:
  - Upgraded desktop Notes Find/Replace into a right-wing anchored floating popover with smart `Ctrl+F` / `Ctrl+H` / `Esc` toggling; unified user-facing Chinese brand display as **万能办公** while keeping `productName` (`Universal Office`) and `identifier` unchanged for seamless upgrades.

## [0.3.5] - 2026-12-27

### Added
- **Android Native Local Scheduled Reminders (`notifications:schedule`)**:
  - Added an offline system-level local reminder contract for to-do and schedule plugins across Plugin SDK, Manifest Schema, CLI allowlist, bilingual permission descriptions, and `OfficeCore` authorization checks, automatically clearing scheduled alarms and active notifications when plugins are disabled, uninstalled, or downgraded.
  - Implemented Android native alarm scheduling via `AlarmManager.setAlarmClock` + `WAKE_LOCK` + `ReminderReceiver` + boot/timezone `ReminderBootReceiver` (`ReminderStore.kt`, `AndroidSystemPlugin.kt`, `android_bridge.rs`), with Android 13–16 `POST_NOTIFICATIONS` / channel / `SCHEDULE_EXACT_ALARM` guidance, `VISIBILITY_PUBLIC` + `setPublicVersion` + `BigTextStyle` lockscreen notification rendering, and cryptographically signed deep-link navigation into target plugin views.
- **Mobile & Android Local Extension Import (`.uop` & `SKILL.md`)**:
  - Added Rust/Tauri byte-stream staging commands (`plugin_install_local_bytes`, `plugin_install_skill_md_bytes`) with extension, size, ZIP magic, manifest, and SHA-256 verification.
  - Unlocked local `.uop` package import, standalone `SKILL.md` import, and Developer Hub `.uop` testing on Android using WebView-safe wildcard file selection so developers can sideload and test mobile plugin adaptations directly on phones.
- **Flagship Full-Bleed App Icon ("Obsidian Cobalt")**:
  - Redesigned the app icon across Android Adaptive Icons (`108dp` full-bleed midnight obsidian vector background, supersampled transparent 3D ceramic `U` + sapphire glass orb foreground scaled to Android's `72dp`/`66dp` safe zone, Android 13+ Material You `<monochrome>` themed icon, and round icons) and synced Web/Desktop icons (`app-icon.svg`, `src-tauri/icons/*`), eliminating the legacy white adaptive border and oversized mobile `U`.

### Changed
- **Mobile Multi-Device Sync Overhaul & Full Settings Mobile Audit**:
  - Redesigned mobile Sync Settings with a compact status Hero card, bottom "Edit Connection" sheet, streamlined Jianguoyun / WebDAV / S3 onboarding, 2-row per-app sync items, and direct 4-step interval pills.
  - Audited and polished all mobile Settings pages and modals (`360×800` verified): converted Add Custom AI Provider, Model Picker, Marketplace Install Confirmation, Registry Sources, and Update Modal to Portal Bottom Sheets; fixed `grid-cols-2` horizontal overflow in Add Custom Provider and clamped `SettingsPillSelect` / `FontPicker` widths; removed duplicate mobile sub-page `H1` headings; added a permanent "Themes & Fonts" shortcut in `MobileMyView`; and hid desktop-only startup copilot controls on mobile.
- **Built-in Notes Mobile Quick-Capture & Unified Release Signing**:
  - Upgraded mobile Notes with in-place expanding quick-capture, zero-blank-note lazy drafts, and `SwipeableNoteRow` actions (`Pin / Move Folder / Delete`); raised `ToastHost` to `z-[90]` above modal backdrops and unified local/CI Android Release signing configuration.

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
