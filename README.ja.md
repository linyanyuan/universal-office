# Universal Office

プラグインランタイム、内蔵 AI エージェント、セルフホスト型の増分同期を備えたローカルファーストなマイクロカーネル作業環境です。

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Tauri 2](https://img.shields.io/badge/Tauri-2.x-24C8D8?logo=tauri&logoColor=white)](https://tauri.app/)
[![Rust](https://img.shields.io/badge/Rust-2021-orange?logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

[English](README.md) | [简体中文](README.zh-CN.md) | **日本語** | [한국어](README.ko.md) | [Русский](README.ru.md)

---

## 概要

ホスト本体は最小限に抑えており、Tauri 2 のデスクトップ／モバイルシェル、ストレージ・同期・認証情報・HTTP プロキシを担う Rust コア（`crates/office-core`）、`uplugin://` で `.uop` パッケージを読み込むプラグインランタイムで構成されています。標準同梱のノート、家計・経費帳、公文書エディタもすべて `@uoffice/plugin-sdk` 上で実装され、個別に有効化・無効化・アンインストールできます。

普段の読み書きや全文検索はローカルの SQLite 上でオフライン動作します。ネットワーク通信は、クラウド LLM API の呼び出し、リモート同期先との送受信、および将来的なリモートプラグインレジストリ利用時にのみ発生します。

## 主な機能

### ホストシェル
- フレームレスウィンドウ、マルチタブ、Pointer Events によるドラッグ並べ替え対応のアクティビティレール、コマンドパレット（`Ctrl/Cmd+K`）、ステータスバー。
- システムトレイ、自動起動（ポータブル版を移動した際の実行パス自動修復を含む）、ウィンドウ位置・サイズの記憶、起動時のちらつき抑制。
- ライト／ウォームペーパー／ダークの 3 テーマを `--uo-*` CSS トークンでプラグインと共有。UI・等幅・AI 応答フォントを個別に設定可能。
- ホスト UI の中国語（簡体字）／英語のリアルタイム切り替え（プラグインは `onLocaleChange` で追従）。
- Tauri 2 Android 向けのレスポンシブモバイルシェル。

### 同梱プラグイン
リポジトリ内の 3 つのプラグインは、いずれも標準 SDK で実装されています。
- **ノート（`com.uoffice.notes`）** — Tiptap v3 ベースの純粋な Markdown エディタ（WYSIWYG／ソース切り替え）、階層フォルダ、タグ、アウトライン、履歴、Callout、GFM テーブル、スラッシュコマンド、検索・置換、任意の暗号化ノート（PBKDF2 + AES-256-GCM）。
- **帳簿 Ledger（`com.uoffice.ledger`）** — 複数帳簿の収支管理、クイック記帳、予算、精算フロー、分析ビュー、権限付きでのノート参照。
- **公文書作成（`com.uoffice.official-doc`）** — 中国の公文書規格 GB/T 9704-2012 に準拠した赤ヘッダープレビュー、校正、`.docx` エクスポート。

### 内蔵 AI ランタイム
- `@mariozechner/pi-agent-core` を採用し、SSE ストリーミングは Rust 側（`reqwest` + `rustls`）でプロキシ。
- OpenAI 互換（DeepSeek、OpenAI、DashScope、Zhipu GLM、Moonshot、SiliconFlow、OpenRouter、Ollama、LM Studio、カスタム URL）、Anthropic Messages API、Google Gemini の各プリセットを内蔵。
- API キーと同期シークレットは OS のキーリング（`windows-native` / `apple-native`）に保存し、フロントエンドストレージには保存しません。
- 「開いているページの添付」と「FTS5 全文検索」を独立したコンテキスト設定として分離。
- `write` / `destructive` レベルのツール実行前に確認カードを表示し、プラグイン提供の `SKILL.md` を必要時に読み込み。
- 選択テキスト・表セル・画像に対するステートレスなインライン AI 処理（チャット履歴を汚しません）。

### セルフホスト増分同期
- SQLite ファイル丸ごとではなく、ノートやフォルダ単位の 3-way 増分同期。
- `crates/office-core/src/sync/` に 3 種類のバックエンドを実装：
  - **ローカルフォルダ** — Syncthing やクラウドストレージ同期フォルダと相性の良い Markdown + YAML Frontmatter のアトミック書き出し。
  - **WebDAV**
  - **S3 互換ストレージ**（OpenSSL 非依存の純 Rust SigV4 署名）
- 任意のエンドツーエンド暗号化（`UOE1` 形式：PBKDF2-HMAC-SHA256 100,000 回 + AES-256-GCM）。
- 同時編集時は上書きせずコンフリクトコピーを作成。

### プラグインシステム（`.uop`）
- `manifest.json`、`ui/index.js`（任意の `ui/style.css`）、`skills/*/SKILL.md`、`assets/` を収めた標準 ZIP アーカイブ。
- `globalThis.__UOFFICE_SHARED__` 経由で `react`、`react-dom`、`react/jsx-runtime`、`@uoffice/plugin-sdk` をホストと共有し、React の二重バンドルを回避。
- `manifest.json` による最小権限宣言（`storage:self`、`files:*`、`ai:*`、`net:http:<domain>`、`cross-plugin:<id>:<scope>`）。
- 依存ゼロの CLI（`scripts/uoffice-plugin-cli.mjs`）でひな形生成、検証、SHA-256 付きパッケージングが可能。

## ディレクトリ構成

```text
universal-office/
├── apps/universal-office/     # Tauri 2 シェル + React 19 フロントエンド
│   ├── src/                   # シェル UI、ランタイム、ストア、i18n、IPC ブリッジ
│   └── src-tauri/             # Tauri コマンド、uplugin://、トレイ、Android プロジェクト
├── crates/office-core/        # Rust コア：ストレージ、FTS5、同期、LLM プロキシ、キーリング
├── packages/
│   ├── plugin-sdk/            # @uoffice/plugin-sdk、型定義、テスト補助、manifest スキーマ
│   └── ui-tokens/             # 共通 --uo-* CSS カスタムプロパティ
├── plugins/
│   ├── builtin-notes/         # com.uoffice.notes
│   ├── sample-ledger/         # com.uoffice.ledger
│   └── sample-official-doc/   # com.uoffice.official-doc
├── scripts/
│   └── uoffice-plugin-cli.mjs # init / validate / pack CLI
├── templates/plugin-starter/  # 外部 .uop プラグイン用スターター
└── docs/                      # 設計・プラグイン開発ドキュメント（中国語）
```

## 技術スタック

| レイヤー | 技術 |
| :--- | :--- |
| デスクトップ／モバイルシェル | Tauri 2、WebView2 / WKWebView / Android WebView |
| コアバックエンド | Rust (2021)、`rusqlite`（同梱 SQLite + FTS5）、`reqwest`（`rustls`、`socks`）、`aes-gcm`、`pbkdf2`、`keyring` |
| フロントエンド | React 19、TypeScript 5.7、Vite 6、Tailwind CSS 4、Zustand 5、Tiptap 3 |
| AI ランタイム | `@mariozechner/pi-agent-core`、OpenAI / Anthropic / Gemini ストリーミング |
| プラグイン形式 | `.uop`（ZIP）、ESM + Web API / WASM、JSON Schema Manifest |

## 開発環境のセットアップ

### 前提条件
- Node.js 20+ と npm
- Rust ツールチェーン（stable）
- Tauri 2 の OS 別要件は [Tauri 公式ドキュメント](https://v2.tauri.app/start/prerequisites/) を参照してください
- Android ビルドには Android SDK、NDK、JDK、Rust ターゲット `aarch64-linux-android` / `x86_64-linux-android` が必要です

### 開発起動

```bash
git clone https://github.com/linyanyuan/universal-office.git
cd universal-office
npm install

# Web UI のみプレビュー（Tauri IPC 非対応箇所はブラウザ用フォールバック）
npm run dev

# Rust バックエンド込みのデスクトップ開発起動
npm run tauri:dev
```

### ビルド

```bash
# 型チェックとフロントエンドビルド
npm run typecheck
npm run build

# Tauri デスクトップインストーラ
npm run tauri:build

# Windows ポータブル単一実行ファイル（MSI/NSIS なし）
cd apps/universal-office && npx tauri build --no-bundle

# Android APK（aarch64, x86_64）
npm run tauri:android:build
```

補足：`.cargo/config.toml` では Android 15+ 互換のため 16 KB ページサイズアライメント（`max-page-size=16384`）を有効にしています。

### チェックとテスト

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

## プラグイン開発

内蔵 CLI を使って `templates/plugin-starter/` からプラグインを作成・検証・パッケージ化できます。

```bash
# 1. ひな形生成（my-plugins/ は .gitignore 対象）
npm run plugin:init -- my-plugins/kanban --id com.example.kanban --name "Kanban"

# 2. プラグインディレクトリで依存インストールとビルド
cd my-plugins/kanban && npm install && npm run typecheck && npm run build && cd ../..

# 3. manifest、SKILL.md、禁止 Node.js import を検証
npm run plugin:validate -- my-plugins/kanban

# 4. .uop へパッケージ化（サイズと SHA-256 を表示）
npm run plugin:pack -- my-plugins/kanban dist/com.example.kanban-0.1.0.uop
```

出力された `.uop` は **プラグインセンター → ローカルインポート** からインストールできます。`HostContext` API、権限一覧、WebView2 向けの注意点（HTML5 `draggable` の代わりに Pointer Events を使う、`createPortal` を使う等）は [docs/plugin-development-guide.md](docs/plugin-development-guide.md)（中国語）を参照してください。

## ドキュメント

`docs/` 配下の設計ドキュメントは現在中国語で記載されています。

| ドキュメント | 内容 |
| :--- | :--- |
| [docs/prd.md](docs/prd.md) | 製品要件定義 |
| [docs/architecture-and-plugin-sdk.md](docs/architecture-and-plugin-sdk.md) | マイクロカーネル設計と Plugin SDK プロトコル |
| [docs/backend-design.md](docs/backend-design.md) | Rust `office-core` と Tauri 2 IPC 設計 |
| [docs/frontend-design.md](docs/frontend-design.md) | デスクトップレイアウト、状態管理、デザイントークン |
| [docs/plugin-development-guide.md](docs/plugin-development-guide.md) | `.uop` プラグイン開発ガイド |
| [docs/plugin-marketplace-deployment.md](docs/plugin-marketplace-deployment.md) | 静的レジストリと CDN 配信の計画 |

## 現在の状況と今後の予定

初期開発段階（マニフェスト上のバージョンは `0.1.0`）です。

- **実装済み**：デスクトップシェル、Rust コア、ローカル SQLite/FTS5、OS キーリング管理、ノート／帳簿／公文書プラグイン、ツール確認カード付き Pi Agent、インライン AI、ローカルフォルダ／WebDAV／S3 増分同期と任意 E2EE、ローカル `.uop` インポート、Tauri 2 Android プロジェクト構成。
- **未実装／予定**：
  - リモートプラグイン市場の `registry.json` 取得、ダウンロード検証、Ed25519 署名検証（[docs/plugin-marketplace-deployment.md](docs/plugin-marketplace-deployment.md)）。
  - Windows / macOS / Android 向けの CI 自動ビルドおよび署名付きリリース。
  - `@uoffice/plugin-sdk` の独立公開と外部プラグイン用テンプレートリポジトリの分離。

## コントリビューション

Issue や Pull Request を歓迎します。PR を送る前に [チェックとテスト](#チェックとテスト) のコマンドを通し、シークレット、ローカル DB、ビルド成果物を含めないでください。

## ライセンス

[MIT License](LICENSE) の下で公開されています。
