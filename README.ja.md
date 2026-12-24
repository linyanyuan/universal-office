# Universal Office

ローカルファーストでマイクロカーネル型のクロスプラットフォーム作業環境です。純粋な Markdown ノートブック、3 種類の拡張機能マーケットプレイス（アプリ / AI スキル / テーマ）、内蔵 AI コパイロット、モジュール式セルフホスト増分同期を統合しています。

[![Latest Release](https://img.shields.io/github/v/release/linyanyuan/universal-office?color=blue)](https://github.com/linyanyuan/universal-office/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/linyanyuan/universal-office/total)](https://github.com/linyanyuan/universal-office/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Tauri 2](https://img.shields.io/badge/Tauri-2.x-24C8D8?logo=tauri&logoColor=white)](https://tauri.app/)
[![Rust 2021](https://img.shields.io/badge/Rust-2021-orange?logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript 5.7](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Platforms](https://img.shields.io/badge/Platforms-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Android-2ea44f)](#ダウンロードとインストール)

[English](README.md) | [简体中文](README.zh-CN.md) | **日本語** | [한국어](README.ko.md) | [Русский](README.ru.md)

---

## 概要

Universal Office はホストシェルを極限までシンプルに保ち、Tauri 2 によるデスクトップ／モバイルシェル、SQLite/FTS5 ストレージ・増分同期・OS キーリングによる認証情報保護・ストリーミング HTTP プロキシを担う Rust コア（`crates/office-core`）、そして `uplugin://` プロトコル経由で `.uop` パッケージを読み込むプラグインランタイムで構成されています。**ノート**、**帳簿（Ledger）**、**公文書アシスタント（Official Doc）** を含むすべてのオフィス機能は `@uoffice/plugin-sdk` 上で構築されており、個別に有効化・無効化・アンインストールできます。

日常的な読み書きや全文検索はローカルの SQLite ストレージ上でオフライン動作します。ネットワーク通信は、クラウド LLM API の呼び出し、リモート同期先との同期、またはリモート拡張機能マーケットプレイスからのパッケージ取得時にのみ使用されます。

## ダウンロードとインストール

最新のインストーラー、ポータブル版バイナリ、チェックサムファイルは **[GitHub Releases（最新版）](https://github.com/linyanyuan/universal-office/releases/latest)** から取得できます。

| プラットフォーム | パッケージ / 成果物 | 備考 |
| :--- | :--- | :--- |
| **Windows (x64)** | `*_x64-setup.exe` / `*_x64_en-US.msi` | 標準デスクトップインストーラー（NSIS / MSI） |
| **Windows ポータブル版 (x64)** | `*_x64-portable.exe` | 単一ファイルのポータブル実行形式（インストール不要） |
| **macOS (Apple Silicon)** | `*_aarch64.dmg` | M1 / M2 / M3 / M4 Mac 向けネイティブビルド |
| **macOS (Intel)** | `*_x64.dmg` | Intel x86_64 Mac 向けビルド |
| **Linux (x64)** | `*_amd64.deb` / `*.x86_64.rpm` / `*_amd64.AppImage` | Ubuntu 22.04+、Debian 12+、Deepin 23、UOS V25、新世代 Kylin 対応 |
| **Linux (ARM64)** | `*_arm64.deb` / `*.aarch64.rpm` / `*_aarch64.AppImage` | `glibc >= 2.35` および WebKitGTK 4.1 を満たす ARM64 Linux ディストリビューション向け |
| **Android** | `*-arm64.apk` / `*-universal.apk` / `*-x86_64.apk` | ほとんどのスマートフォンは `arm64`、エミュレーターは `x86_64` を使用 |
| **チェックサム** | `SHA256SUMS.txt` | すべてのリリース成果物のダウンロード整合性を検証 |

<details>
<summary><strong>初回起動のヒントとプラットフォーム互換性（インストール前にお読みください）</strong></summary>

- **クリーンな初回起動（Pure First-Run）**: 新規インストール時は、コア内蔵の **ノート** プラグインのみが有効な状態でクリーンに起動します。左下サイドバーの **拡張機能マーケットプレイス** を開くと、公式の **帳簿（Ledger）** と **公文書アシスタント（Official Doc）** をワンクリックでオフラインインストールできます。
- **Windows SmartScreen**: 現在、リリースバイナリには商用コード署名証明書が付与されていません。SmartScreen で *「Windows によって PC が保護されました」* と表示された場合は、**詳細情報 → 実行** をクリックしてください。
- **macOS Gatekeeper（未署名アプリ）**: `Universal Office.app` を `/Applications`（「アプリケーション」）へドラッグした後、ターミナルで次のコマンドを 1 回実行して検疫属性（quarantine）を解除してください:
  ```bash
  xattr -cr "/Applications/Universal Office.app"
  ```
- **Linux 互換性**: Tauri 2 ベースで構築されており、**`libwebkit2gtk-4.1-0`** および **`glibc >= 2.35`** が必要です（Ubuntu 22.04+、Debian 12+、Deepin 23、UOS V25、新世代 Kylin で動作します）。**UOS V20（Debian 10 / glibc 2.28）および旧バージョンの Kylin V10 SP1 は非対応です**——旧世代の国産 Linux ディストリビューション向けの専用 Electron シェル版はロードマップに含まれています。
- **Android**: 提供元不明のアプリのインストールを許可してください。モバイル版では AI プロバイダーに API キーモードを使用します（デスクトップ透明オーバーレイウィンドウおよびローカル CLI プロキシはデスクトップ版限定です）。

</details>

## 主な機能（`v0.3.0`）

### マイクロカーネル・ホストシェル
- **マルチタブ・フレームレスワークスペース**: ドラッグ並べ替え対応のアクティビティレール（Pointer Events）、統一ショートカットレジストリ（`Ctrl+Tab` でタブ切り替え、`Ctrl+W` でタブを閉じる、`Ctrl/Cmd+K` でコマンドパレット）、適応型ラジアルクイックアクションリング、ステータスバーを搭載。
- **デスクトップ統合**: システムトレイ、ポータブル実行ファイルの移動時に自動でパスを修復する自動起動、ウィンドウ位置・サイズの永続化、起動時ゼロフラッシュ表示に対応。
- **透明最前面オーバーレイ（`ui:overlay-window`）**: デスクトップウィジェットやユーティリティプラグイン向けのネイティブ・フレームレス透明オーバーレイウィンドウ機能。
- **バイリンガル UI とモバイルシェル**: `zh-CN` / `en-US` のリアルタイム切り替え（`onLocaleChange` 経由でプラグインへ通知）に加え、Android 15+ の 16 KB ページサイズアライメントに対応したレスポンシブな Tauri 2 Android シェルを提供。

### コア内蔵・公式オフライン拡張機能
- **ノート（`com.uoffice.notes`、コア内蔵）** — Tiptap v3 を採用した純粋な Markdown エディタ。WYSIWYG／ソースのロスレス双方向変換、分割ペインのマルチタブ編集、タブのドラッグ＆コンテキストメニュー、階層フォルダとカスケード型ゴミ箱／復元、タグ、アウトライン、バージョン履歴、Callout、GFM テーブル、スラッシュコマンド、検索・置換、外部デフォルトエディタでの編集＆書き戻し、PBKDF2 + AES-256-GCM によるプライベートノート暗号化に対応。
- **帳簿 Ledger（`com.uoffice.ledger`、マーケットプレイス公式オフラインパッケージ）** — 複数帳簿の収支管理、自然言語によるクイック記帳、純粋な JS による `.xlsx` および GBK CSV 明細インポート、レシート一括 OCR、予算管理、経費精算ワークフロー、分析ビュー、認可に基づくノートからのプラグイン間データ読み取りを提供。
- **公文書アシスタント（`com.uoffice.official-doc`、マーケットプレイス公式オフラインパッケージ）** — GB/T 9704-2012 中国公文書規格に基づくワンクリック組版、A4 複数ページレイアウト＆ページネーション、4 種類の独立したフォント変数、赤ヘッダープレビュー、AI 校正、`.docx` インポート／エクスポート、複数ソースからの参考資料アップロードに対応。
- **リポジトリ内サンプルプラグイン** — 実装リファレンスとして `plugins/sample-pomodoro`（`com.uoffice.pomodoro`：AI ツール／スキル連携対応のローカルポモドーロタイマー）と `plugins/sample-theme-bamboo`（`com.uoffice.theme.bamboo-paper`：宣言的アイケアテーマパック）を同梱。

### 拡張機能マーケットプレイス（3 種類）とテーマスタジオ
- **アプリ（`kind: "plugin"`）** — `uplugin://` 経由で読み込まれる標準 `.uop`（ZIP）バンドル。単一のホスト React/SDK インスタンス（`globalThis.__UOFFICE_SHARED__`）を共有し、最小権限のマニフェスト権限宣言（`storage:self`、`files:*`、`ai:*`、`ui:overlay-window`、`net:http:<domain>`、`cross-plugin:<id>:<scope>`）の下で動作。
- **AI スキル（`kind: "skill"`）** — AI コパイロットのグローバルスキルプールにマウントされるゼロスクリプトの純粋 Markdown（`SKILL.md`）スキルパッケージ。段階的開示（progressive disclosure）、入力欄での `@` / `/` 明示アタッチ、スキル単位のトグル切り替えに対応。
- **テーマパック（`kind: "theme"`）とテーマスタジオ** — カスタム背景アートワーク、コーナー装飾、ガラスサーフェスに対応する宣言的テーマパック。外観ギャラリーおよび AI カラーパレット・SVG アイコン生成機能を備えたオープンキャンバス型テーマスタジオと連携。
- **配信・審査パイプライン** — SHA-256 整合性検証付きのリモートレジストリ取得、ローカル `.uop` / `SKILL.md` / ディレクトリインポート、開発者ホットリロード、コミュニティ投稿ゲートウェイおよび審査ワークフローを実装。

### 内蔵 AI コパイロットとインライン AI
- **Pi Agent ランタイム（`@mariozechner/pi-agent-core`）** — Rust 側（`reqwest` + `rustls`）でストリーミング SSE をプロキシ。OpenAI 互換エンドポイント（DeepSeek、OpenAI、DashScope、Zhipu GLM、Moonshot、SiliconFlow、OpenRouter、カスタム URL）、Anthropic Messages、Google Gemini に対応。
- **ローカル LLM と BYOS CLI プロキシ** — ローカルの Ollama / LM Studio インスタンスの自動検出に加え、ローカル環境にインストール済みの **Claude Code**、**Codex**、**Gemini CLI** のサブスクリプションを再利用できるキーレスなネイティブ CLI プロキシ（BYOS）を搭載。
- **セキュリティと直交コンテキスト** — API シークレットは OS キーリング（`windows-native` / `apple-native`）に保管され、フロントエンドストレージには一切保存されません。アクティブページコンテキストと全保管庫 FTS5 検索は独立して切り替え可能で、`write` および `destructive` ツール呼び出しには明示的な確認カードを表示。
- **ステートレスなマルチモーダル・インライン AI** — メインのチャット履歴を汚さずに、選択テキスト、テーブル範囲、画像に対して直接即時 AI アクションを実行。

### モジュール式セルフホスト増分同期
- **3 種類のバックエンド（`crates/office-core/src/sync/`）** — 生の `.db` ファイルのコピーではなく、エンティティ単位の 3-way 増分同期を実行:
  - **ローカルフォルダ**: アトミックで人間が読める Markdown + YAML Frontmatter 形式（Syncthing やクラウドドライブと互換）。
  - **WebDAV**
  - **S3 互換オブジェクトストレージ**（OpenSSL 非依存の純 Rust SigV4 署名）。
- **モジュール式スコープと任意の E2EE** — ノート＆フォルダ、ワークスペースプロファイル、アプリごとのプラグイン KV/L2 データマージを個別に同期可能。暗号化された AI シークレットを含む任意のエンドツーエンド暗号化（`UOE1`: PBKDF2-HMAC-SHA256 + AES-256-GCM）、デバイス間のインストール済み拡張機能の整合性調整、同時編集時の競合コピー保持に対応。

## リポジトリ構成

```text
universal-office/
├── .github/
│   ├── release-notes/             # バージョン別 GitHub Release ノート（例: v0.3.0.md）
│   └── workflows/release.yml      # マルチプラットフォーム CI/CD リリースパイプライン
├── apps/universal-office/         # Tauri 2 シェル + React 19 フロントエンド
│   ├── src/                       # シェル UI、プラグインランタイム、AI コパイロット、テーマスタジオ、ストア、i18n
│   └── src-tauri/                 # Tauri コマンド、uplugin://、オーバーレイウィンドウ、トレイ、Android 生成物
├── crates/office-core/            # Rust コア: SQLite/FTS5、同期、LLM/CLI プロキシ、キーリング、プラグイン管理
├── packages/
│   ├── plugin-sdk/                # @uoffice/plugin-sdk、型定義、テストヘルパー、マニフェストスキーマ
│   └── ui-tokens/                 # 共通 --uo-* CSS デザイントークン
├── plugins/
│   ├── builtin-notes/             # com.uoffice.notes（コア内蔵）
│   ├── sample-ledger/             # com.uoffice.ledger（公式オフラインバンドル）
│   ├── sample-official-doc/       # com.uoffice.official-doc（公式オフラインバンドル）
│   ├── sample-pomodoro/           # com.uoffice.pomodoro（リファレンスアプリプラグイン）
│   └── sample-theme-bamboo/       # com.uoffice.theme.bamboo-paper（リファレンステーマパック）
├── registry/                      # 拡張機能マーケットプレイス・レジストリ索引、スクリプト、Worker ゲートウェイ
├── scripts/
│   └── uoffice-plugin-cli.mjs     # 依存ゼロの init / validate / pack CLI
├── templates/plugin-starter/      # 外部 .uop プラグイン向けスターターテンプレート
├── docs/                          # アーキテクチャ・設計・プラグイン開発ドキュメント（中国語）
└── CHANGELOG.md                   # リリース変更履歴
```

## 技術スタック

| レイヤー | 技術 |
| :--- | :--- |
| デスクトップ／モバイルシェル | Tauri 2、WebView2 (Windows) / WKWebView (macOS) / WebKitGTK 4.1 (Linux) / Android WebView |
| コアバックエンド | Rust (2021)、`rusqlite`（同梱 SQLite + FTS5）、`reqwest`（`rustls`、`socks`）、`aes-gcm`、`pbkdf2`、`keyring` |
| フロントエンド | React 19、TypeScript 5.7、Vite 6、Tailwind CSS 4、Zustand 5、Tiptap 3 |
| AI ランタイム | `@mariozechner/pi-agent-core`、OpenAI / Anthropic / Gemini ストリーミング SSE + BYOS CLI プロキシ |
| 拡張パッケージング | `.uop`（ZIP）、`SKILL.md`（Markdown）、宣言的 `theme/*.json`、ESM + Web API / WASM |

## 開発環境のセットアップ

### 前提条件
- Node.js 20+ および npm
- Rust ツールチェーン（stable）
- Tauri 2 のプラットフォーム別依存関係: [Tauri 前提条件ガイド](https://v2.tauri.app/start/prerequisites/) を参照（Linux では `libwebkit2gtk-4.1-dev` および `glibc >= 2.35` が必要）
- Android ビルド用: Android SDK、NDK、Java JDK 21、および Rust ターゲット `aarch64-linux-android` / `x86_64-linux-android`

### 開発起動

```bash
git clone https://github.com/linyanyuan/universal-office.git
cd universal-office
npm install

# フロントエンドのみの Web プレビュー（Tauri IPC が利用できない場合はブラウザ用フォールバックを使用）
npm run dev

# Rust バックエンドを含むフルデスクトップアプリを起動
npm run tauri:dev
```

### ビルド

```bash
# 型チェックとフロントエンドアセットのビルド
npm run typecheck
npm run build

# Tauri デスクトップインストーラー（MSI/NSIS、DMG、DEB/RPM/AppImage）
npm run tauri:build

# Windows ポータブル単一実行ファイル（MSI/NSIS バンドルなし）
cd apps/universal-office && npx tauri build --no-bundle

# Android APK（aarch64、x86_64）
npm run tauri:android:build
```

補足: `.cargo/config.toml` では Android 15+ 互換性のため 16 KB ページサイズアライメント（`max-page-size=16384`）を有効にしています。

### チェックとテスト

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

## プラグイン開発

`scripts/uoffice-plugin-cli.mjs` に含まれる依存ゼロの CLI を使い、`templates/plugin-starter/` から `.uop` プラグインのひな形生成、検証、パッケージングを行えます:

```bash
# 1. ひな形を生成（my-plugins/ は .gitignore 対象）
npm run plugin:init -- my-plugins/kanban --id com.example.kanban --name "Kanban"

# 2. プラグインディレクトリ内で依存関係をインストールしビルド
cd my-plugins/kanban && npm install && npm run typecheck && npm run build && cd ../..

# 3. manifest、SKILL.md フロントマター、禁止 Node.js インポートを検証
npm run plugin:validate -- my-plugins/kanban

# 4. .uop アーカイブへパッケージ化（バンドルサイズと SHA-256 を出力）
npm run plugin:pack -- my-plugins/kanban dist/com.example.kanban-0.1.0.uop
```

生成された `.uop` アーカイブ、単体の `SKILL.md` ファイル、またはローカルのプラグインディレクトリは **拡張機能マーケットプレイス → ローカルインポート** からインストールできます（開発者向けホットリロード対応）。`HostContext` API、権限モデル、WebView2 におけるベストプラクティス（HTML5 `draggable` の代わりに Pointer Events を使用する、`createPortal` 経由でポップオーバーを描画するなど）の詳細は [docs/plugin-development-guide.md](docs/plugin-development-guide.md)（中国語）を参照してください。

## ドキュメント

`docs/` 配下の設計・開発ドキュメントは中国語で記述されています:

| ドキュメント | 内容 |
| :--- | :--- |
| [CHANGELOG.md](CHANGELOG.md) | リリース履歴と `v0.3.0` のハイライト |
| [docs/prd.md](docs/prd.md) | プロダクト要件定義書 |
| [docs/architecture-and-plugin-sdk.md](docs/architecture-and-plugin-sdk.md) | マイクロカーネル設計と Plugin SDK プロトコル |
| [docs/backend-design.md](docs/backend-design.md) | Rust `office-core` と Tauri 2 IPC 設計 |
| [docs/frontend-design.md](docs/frontend-design.md) | デスクトップレイアウト、状態管理、デザイントークン |
| [docs/plugin-development-guide.md](docs/plugin-development-guide.md) | ステップバイステップの `.uop` プラグイン開発ガイド |
| [docs/theme-plugin-and-marketplace-taxonomy-design.md](docs/theme-plugin-and-marketplace-taxonomy-design.md) | 3 種類のマーケットプレイス分類体系と宣言的テーマパック仕様 |
| [docs/plugin-marketplace-deployment.md](docs/plugin-marketplace-deployment.md) | 静的レジストリ索引、SHA-256 検証、投稿・審査パイプライン |
| [docs/ai-plugin-prompt-template.md](docs/ai-plugin-prompt-template.md) | AI 支援プラグイン生成プロンプトテンプレート |

## 現在のステータスとロードマップ

**現在のリリース:** **`v0.3.0`** — 初の公開マルチプラットフォームリリース（詳細は [CHANGELOG.md](CHANGELOG.md) を参照）。

- **`v0.3.0` でリリース済み:** マイクロカーネル型デスクトップ＆Android シェル、クリーンな初回起動ノート + マーケットプレイスのオフライン版 Ledger・Official Doc バンドル、3 種類の拡張機能マーケットプレイス（アプリ / AI スキル / テーマパック）＆テーマスタジオ、透明デスクトップオーバーレイ（`ui:overlay-window`）、ローカル LLM 自動検出＆BYOS CLI プロキシ対応の Pi Agent AI コパイロット、ステートレスなマルチモーダル・インライン AI、モジュール式セルフホスト増分同期（ローカル / WebDAV / S3 + 任意の `UOE1` E2EE）、および GitHub Actions による 4 プラットフォーム自動リリース。
- **今後の予定:**
  - 旧世代の国産 Linux システム（**UOS V20 / Debian 10 / `glibc 2.28`** および **旧バージョン Kylin V10 SP1**）向けの専用 Electron シェルビルド。
  - iOS プラットフォーム対応。
  - 商用デスクトップコード署名証明書の導入（Windows Authenticode および Apple 公証）。
  - `@uoffice/plugin-sdk` の npm 公開および外部開発者向けスタンドアロン・プラグインスターターリポジトリの分離公開。

## コントリビューション

Issue や Pull Request を歓迎します。PR を作成する前に [チェックとテスト](#チェックとテスト) に記載された TypeScript、Vite ビルド、Rust のチェックを実行し、シークレット、ローカルデータベース、ビルド済みバイナリをコミットしないようご注意ください。

## ライセンス

[MIT License](LICENSE) の下で公開されています。
