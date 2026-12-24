<p align="center"><img src="apps/universal-office/public/app-icon.svg" width="96" alt="Universal Office icon"></p>

<h1 align="center">Universal Office</h1>

<p align="center"><b>A local-first, cross-platform office workbench where everything is an extension.</b><br>
A minimal microkernel hosting Notes, an AI copilot, and three extension ecosystems—apps, AI skills, and themes installed on demand, working offline with data that belongs strictly to you.</p>

<p align="center">
  <a href="https://github.com/linyanyuan/universal-office/releases/latest"><img src="https://img.shields.io/github/v/release/linyanyuan/universal-office?label=version&color=2563eb" alt="Latest Release"></a>
  <a href="https://github.com/linyanyuan/universal-office/stargazers"><img src="https://img.shields.io/github/stars/linyanyuan/universal-office?style=flat&label=stars&color=2563eb" alt="GitHub Stars"></a>
  <a href="https://github.com/linyanyuan/universal-office/releases"><img src="https://img.shields.io/github/downloads/linyanyuan/universal-office/total?label=downloads&color=2563eb" alt="Total Downloads"></a>
  <a href="#download--install"><img src="https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Android-2563eb" alt="Supported Platforms"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-AGPL--3.0-2563eb" alt="AGPL-3.0"></a>
</p>

<p align="center"><a href="README.md">简体中文</a> · <b>English</b> · <a href="README.ja.md">日本語</a> · <a href="README.ko.md">한국어</a> · <a href="README.ru.md">Русский</a></p>

<p align="center">
  <img src=".github/assets/hero.png" alt="Universal Office desktop interface showing the five-zone layout, multi-plugin tabs, and dual-mode rich text and Markdown notebook">
</p>

<div align="center">

## Download & Install

Download installers, portable builds, and integrity checksums for your platform from **[GitHub Releases (Latest)](https://github.com/linyanyuan/universal-office/releases/latest)**:

| Platform | Recommended Downloads | Notes |
| :--- | :--- | :--- |
| **Windows (x64)** | `*_x64-setup.exe` · `*_x64_en-US.msi` · `*_x64-portable.exe` | Standard installers (NSIS / MSI) and single-file portable executable |
| **macOS** | `*_aarch64.dmg` · `*_x64.dmg` | Native builds for Apple Silicon (M1–M4) and Intel |
| **Linux (x64 / ARM64)** | `*.deb` · `*.rpm` · `*.AppImage` | For distributions with `glibc >= 2.35` and WebKitGTK 4.1 |
| **Android** | `*-arm64.apk` · `*-universal.apk` · `*-x86_64.apk` | Choose `arm64` for most Android devices; supports Android 15+ 16 KB page alignment |

[All Releases](https://github.com/linyanyuan/universal-office/releases) · [SHA-256 Checksums](https://github.com/linyanyuan/universal-office/releases/latest) · [Changelog](CHANGELOG.md) · [First Launch & System Notes](#faq)

</div>

> [!TIP]
> **Clean First Launch**: A fresh install enables only the built-in **Notes** extension by default to keep your workspace lean and fast. Click **Extensions** at the bottom of the left activity bar to install the official **Multi-Ledger Bookkeeper** and **Official Document Writer** offline in one click, or discover more apps, AI skills, and themes on demand.

<table align="center">
  <tr>
    <td align="center" width="25%"><h3>Everything Is an Extension</h3>Apps · AI Skills · Themes<br><sub>Install on demand, zero bloat</sub></td>
    <td align="center" width="25%"><h3>Local-First</h3>Offline SQLite full-text search<br><sub>Notes and keys stay on your device</sub></td>
    <td align="center" width="25%"><h3>AI-Native</h3>Built-in copilot + inline AI<br><sub>Local models &amp; CLI subscription reuse</sub></td>
    <td align="center" width="25%"><h3>Zero Account, Zero Telemetry</h3>No ads, no forced sign-in<br><sub>Self-hosted E2EE incremental sync</sub></td>
  </tr>
</table>

## Core Experience

Why "everything is an extension"?

- **Zero-Bloat Microkernel**: The host shell provides only windows, multi-tab management, a permission sandbox, and local storage. Even Notes, Ledger, and Official Document Writer are standalone extensions—disable or uninstall anything you don't need at any time.
- **Three First-Class Extension Types**: Beyond functional **app plugins (`.uop`)**, install script-free plain-text **AI skills (`SKILL.md`)** and **declarative theme packs** featuring illustrated backgrounds, corner ornaments, and frosted-glass surfaces in one click.
- **Bring Your Own AI**: Connect major cloud LLMs, auto-discover local Ollama / LM Studio instances, or reuse your locally installed **Claude Code**, **Codex**, and **Gemini CLI** subscriptions without configuring extra API keys.
- **Full Data Sovereignty**: Entity-level incremental sync across local sync folders (plain Markdown + YAML), WebDAV, and S3-compatible object storage, with optional end-to-end encryption.
- **Effortless Desktop Flow**: Frameless multi-tab workspace, draggable activity bar, command palette (`Ctrl/Cmd+K`), adaptive radial action menu, system tray, and native transparent always-on-top overlay windows.

If Universal Office helps your workflow, consider leaving a ⭐ to help others discover it.

<table>
  <tr>
    <td width="50%" valign="top"><img src=".github/assets/feature-marketplace.png" alt="Extensions Marketplace discovery view supporting one-click installation of apps, AI skills, and themes alongside local extension management"><br><b>Extensions Marketplace · Everything Is an Extension</b><br>Manage app plugins, AI skills, and appearance themes in one place—with one-click remote installs, ready-to-use official offline bundles, local package import, and developer hot reload.</td>
    <td width="50%" valign="top"><img src=".github/assets/feature-notes.png" alt="Built-in Notes side-by-side split editing view with multi-tab comparison and structured rich-text formatting"><br><b>Pure Markdown Notes · Split-Pane Workflow</b><br>Lossless switching between rich text and raw Markdown, with side-by-side split tabs, nested folders and cascading trash, callouts, tables, document outline, external editor writeback, and encrypted private notes.</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src=".github/assets/feature-ai.png" alt="Built-in AI assistant sidebar with active note context awareness, cross-plugin collaboration, and one-click writeback"><br><b>Built-in AI Copilot &amp; Inline AI</b><br>Toggle current-note context and full-vault search independently, invoke skills inline via <code>@</code> / <code>/</code>, collaborate across plugins, and insert or save results as a new note in one click—every write action requires explicit confirmation.</td>
    <td width="50%" valign="top"><img src=".github/assets/feature-themes.png" alt="Declarative Vermilion Gold appearance theme featuring custom illustrated corner ornaments, warm palette, and Theme Studio access"><br><b>Declarative Themes &amp; Theme Studio</b><br>Switch instantly between curated theme packs with custom artwork, corner ornaments, and frosted-glass surfaces, or customize palettes and generate bespoke styles with AI in the built-in Theme Studio.</td>
  </tr>
</table>

- **More Official Extensions to Explore**: Open the Extensions Marketplace for one-click offline installation of **Multi-Ledger Bookkeeper** (single-sentence natural-language entries, Excel/CSV bill import, batch receipt OCR, budgets, and reimbursement reports) and **Official Document Writer** (GB/T 9704-2012 formal Chinese document A4 multi-page layout, AI proofreading, bidirectional `.docx` import/export)—with more waiting to be explored.
- **Modular Self-Hosted Incremental Sync**: Selectively sync note folders, workspace settings, and per-plugin data; concurrent edits automatically preserve conflict copies instead of forcefully overwriting database files.
- **Desktop & Mobile Continuity**: Desktop adds transparent always-on-top overlays, launch-at-login, and self-healing portable paths; Android delivers a responsive mobile experience for reading and capturing notes on the go.

## Privacy & Data Sovereignty

Universal Office collects and uploads zero telemetry, requires no account registration, and contains no ads.

- **Offline by Default**: Daily writing, full-text search, and offline extensions run entirely on local SQLite.
- **Keys Never Stored in Frontend Storage**: All LLM API keys are stored securely in the OS keychain (Windows Credential Manager / macOS Keychain).
- **On-Demand Networking & End-to-End Encryption**: Network requests occur only when you explicitly invoke a cloud LLM, connect a self-hosted sync backend, or download extensions from the remote marketplace. Sync supports optional `UOE1` (PBKDF2-HMAC-SHA256 + AES-256-GCM) end-to-end encryption.

## FAQ

<details>
<summary><b>Are there any restrictions on using Universal Office personally or inside a company under AGPL-3.0?</b></summary>

None at all. AGPL-3.0 only requires sharing your source modifications if you **modify and redistribute** the software, or **deploy a modified version as a network service** for others. Normal personal or internal business use carries zero obligations.

</details>

<details>
<summary><b>Do third-party extensions I build for Universal Office also have to be licensed under AGPL-3.0?</b></summary>

No. The official extension SDK [`@uoffice/plugin-sdk`](packages/plugin-sdk/LICENSE) is independently licensed under the **MIT** license. Standalone third-party extensions built on the official SDK (app plugins `.uop`, AI skills `SKILL.md`, and theme packs) are not subject to the host's copyleft and may use any open-source or commercial license.

</details>

<details>
<summary><b>What should I do if Windows SmartScreen or macOS warns "unidentified developer" or "app is damaged"?</b></summary>

Current releases do not yet include a commercial code-signing certificate or Apple notarization:

- **Windows**: If SmartScreen displays "Windows protected your PC", click **"More info" → "Run anyway"**.
- **macOS**: After dragging `Universal Office.app` into Applications, run this command once in Terminal to remove the quarantine attribute:
  ```bash
  xattr -cr "/Applications/Universal Office.app"
  ```

Every release includes a `SHA256SUMS.txt` file on GitHub Releases so you can verify package integrity.

</details>

<details>
<summary><b>Which Linux distributions are supported? Can it run on older systems?</b></summary>

Current Linux builds require **`libwebkit2gtk-4.1-0`** and **`glibc >= 2.35`**, supporting Ubuntu 22.04+, Debian 12+, Deepin 23, UOS V25, and newer Kylin releases. Older systems such as UOS V20 (Debian 10 / `glibc 2.28`) and Kylin V10 SP1 are **not currently supported**.

</details>

## Acknowledgements

Thanks to [LINUX DO](https://linux.do/) and everyone who has contributed code, feedback, and ideas.

## License

The core project is open-sourced under the [GNU AGPL-3.0](LICENSE) license.

The extension SDK package [`packages/plugin-sdk`](packages/plugin-sdk/LICENSE) is independently licensed under the [MIT License](packages/plugin-sdk/LICENSE). Standalone third-party extensions built on the official SDK (app plugins, AI skills, and appearance themes) are free to choose any open-source or commercial license without being restricted by the host's AGPL-3.0 license.
