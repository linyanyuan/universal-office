<p align="center"><img src="apps/universal-office/public/app-icon.svg" width="96" alt="Universal Office アイコン"></p>

<h1 align="center">Universal Office</h1>

<p align="center"><b>すべてが拡張機能で成り立つ、ローカルファーストのクロスプラットフォーム・ワークスペース。</b><br>
極小のマイクロカーネルに、ノート・AI コパイロット・3種類の拡張エコシステムを搭載。アプリ・AI スキル・外観テーマを必要な分だけ自在に組み合わせ、オフラインで完結。データはすべてあなたの手元に。</p>

<p align="center">
  <a href="https://github.com/linyanyuan/universal-office/releases/latest"><img src="https://img.shields.io/github/v/release/linyanyuan/universal-office?label=Release&color=2563eb" alt="最新リリース"></a>
  <a href="https://github.com/linyanyuan/universal-office/stargazers"><img src="https://img.shields.io/github/stars/linyanyuan/universal-office?style=flat&label=Stars&color=2563eb" alt="GitHub Stars"></a>
  <a href="https://github.com/linyanyuan/universal-office/releases"><img src="https://img.shields.io/github/downloads/linyanyuan/universal-office/total?label=Downloads&color=2563eb" alt="総ダウンロード数"></a>
  <a href="#ダウンロードとインストール"><img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Android-2563eb" alt="対応プラットフォーム"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-AGPL--3.0-2563eb" alt="AGPL-3.0"></a>
</p>

<p align="center"><a href="README.md">简体中文</a> · <a href="README.en.md">English</a> · <b>日本語</b> · <a href="README.ko.md">한국어</a> · <a href="README.ru.md">Русский</a></p>

<p align="center">
  <img src=".github/assets/hero.png" alt="Universal Office デスクトップ版メイン画面：5ペイン構成、複数プラグインのタブ表示、リッチテキスト／Markdown デュアルモード対応ノート">
</p>

<div align="center">

## ダウンロードとインストール

**[GitHub Releases（最新版）](https://github.com/linyanyuan/universal-office/releases/latest)** から、お使いの環境向けのインストーラー、ポータブル版、およびチェックサムファイルを入手できます：

| プラットフォーム | 推奨パッケージ | 備考 |
| :--- | :--- | :--- |
| **Windows (x64)** | `*_x64-setup.exe` · `*_x64_en-US.msi` · `*_x64-portable.exe` | 標準インストーラー（NSIS / MSI）および単一実行ファイルのポータブル版 |
| **macOS** | `*_aarch64.dmg` · `*_x64.dmg` | Apple Silicon（M1–M4）および Intel ネイティブビルド |
| **Linux (x64 / ARM64)** | `*.deb` · `*.rpm` · `*.AppImage` | `glibc >= 2.35` および WebKitGTK 4.1 搭載ディストリビューション向け |
| **Android** | `*-arm64.apk` · `*-universal.apk` · `*-x86_64.apk` | 一般的な Android 端末は `arm64` を推奨。Android 15+ の 16 KB ページサイズに対応 |

[すべてのリリース履歴](https://github.com/linyanyuan/universal-office/releases) · [SHA-256 チェックサム](https://github.com/linyanyuan/universal-office/releases/latest) · [変更履歴](CHANGELOG.md) · [初回起動とシステム要件](#よくある質問)

</div>

> [!TIP]
> **クリーンな初回起動**：新規インストール時は組み込みの**ノート**のみを有効にし、ワークスペースを軽快な状態に保ちます。左側のアクティビティバー下部にある**「拡張マーケット」**を開けば、公式の**マルチ帳簿・収支管理**や**公文書作成アシスタント**をワンクリックでオフライン導入でき、必要に応じて他のアプリ・AI スキル・外観テーマも追加できます。

<table align="center">
  <tr>
    <td align="center" width="25%"><h3>すべてが拡張機能</h3>アプリ · AI スキル · 外観テーマ<br><sub>必要なものだけ装脱着、本体は常に軽快</sub></td>
    <td align="center" width="25%"><h3>ローカルファースト</h3>オフライン SQLite 全文検索<br><sub>ノートも API キーもローカル完結</sub></td>
    <td align="center" width="25%"><h3>AI ネイティブ</h3>内蔵コパイロット + インライン AI<br><sub>ローカルモデル＆CLI サブスク再利用</sub></td>
    <td align="center" width="25%"><h3>アカウント・テレメトリ 0</h3>広告なし・強制ログインなし<br><sub>セルフホスト E2EE 差分同期に対応</sub></td>
  </tr>
</table>

## コア体験

なぜ「すべてが拡張機能」なのか？

- **肥大化しないマイクロカーネル**：ホスト本体が担うのはウィンドウ管理、マルチタブ、権限サンドボックス、ローカルストレージのみ。ノート、収支管理、公文書作成アシスタントに至るまで独立した拡張機能として設計されており、不要なモジュールはいつでも無効化・アンインストールできます。
- **3種類のファーストクラス拡張**：機能を追加する**アプリプラグイン（`.uop`）**に加え、スクリプト不要のプレーンテキスト **AI スキル（`SKILL.md`）**、さらにイラスト背景・コーナー装飾・すりガラス質感まで定義できる**宣言的な外観テーマパック**をワンクリックで導入できます。
- **好みの AI を自由に連携**：主要なクラウド LLM はもちろん、ローカルの Ollama / LM Studio を自動検出。さらに API キー不要で、ローカルにインストール済みの **Claude Code**・**Codex**・**Gemini CLI** のサブスクリプションをそのまま活用できます。
- **完全なデータ主権**：エンティティ単位の差分同期に対応。ローカル同期フォルダ（純粋な Markdown + YAML）、WebDAV、S3 互換オブジェクトストレージから選べ、オプションでエンドツーエンド暗号化（E2EE）も有効にできます。
- **手になじむデスクトップ操作**：フレームレスのマルチタブワークスペース、ドラッグで並べ替えられるアクティビティバー、コマンドパレット（`Ctrl/Cmd+K`）、アダプティブ・ラジアルメニュー、システムトレイ、ネイティブ透過の最前面フローティングウィンドウを備えています。

Universal Office が日々の作業に役立ったら、ぜひ ⭐ を付けて応援してください。

<table>
  <tr>
    <td width="50%" valign="top"><img src=".github/assets/feature-marketplace.png" alt="拡張マーケットの発見画面：アプリ、AI スキル、外観テーマのワンクリック導入およびローカル拡張管理"><br><b>拡張マーケット · すべてが拡張機能</b><br>アプリプラグイン・AI スキル・外観テーマを一元管理。リモートマーケットからのワンクリック導入、公式オフラインパッケージの即時インストール、ローカルパッケージ読み込み、開発者向けホットリロードに対応しています。</td>
    <td width="50%" valign="top"><img src=".github/assets/feature-notes.png" alt="内蔵ノートの左右分割編集ビュー：マルチタブ比較と構造化リッチテキスト編集"><br><b>純粋な Markdown ノート · 分割ビュー対応</b><br>リッチテキストと Markdown ソースを劣化なく双方向切替。左右分割マルチタブ、多階層フォルダと連動ゴミ箱、コールアウト、テーブル、アウトライン、外部エディタからの書き戻し、プライベートノートの暗号化に対応しています。</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src=".github/assets/feature-ai.png" alt="内蔵 AI アシスタントのサイドバー：現在のノート文脈の参照、プラグイン横断連携、結果のワンクリック反映"><br><b>内蔵 AI コパイロット＆インライン AI</b><br>現在のノート文脈と全ノート検索を個別にオン／オフでき、入力欄から <code>@</code> / <code>/</code> でスキルを即座に呼び出せます。プラグイン横断連携や結果のワンクリック挿入／新規ノート保存に対応し、書き込み操作前には必ず安全確認カードを表示します。</td>
    <td width="50%" valign="top"><img src=".github/assets/feature-themes.png" alt="宣言的外観テーマ「朱韻鎏金」の適用例：カスタムイラストのコーナー装飾、暖色系 UI、テーマスタジオへの入口"><br><b>宣言的な外観テーマ＆テーマスタジオ</b><br>専用イラスト・コーナー装飾・すりガラス質感を備えた多彩なテーマパックをワンクリックで切替可能。内蔵のテーマスタジオで配色を自在に調整したり、AI でオリジナルスタイルを生成したりすることもできます。</td>
  </tr>
</table>

- **さらに広がる公式拡張**：拡張マーケットからオフラインでワンクリック導入できる**マルチ帳簿・収支管理**（自然言語での一言記録、Excel/CSV 明細インポート、レシート一括 OCR、予算・経費精算レポート）や**公文書作成アシスタント**（GB/T 9704-2012 準拠の中国公文書 A4 マルチページ組版、AI 校正、`.docx` 双方向インポート／エクスポート）など、多彩な拡張を体験できます。
- **モジュラーなセルフホスト差分同期**：ノートディレクトリ、ワークスペース設定、各プラグインデータを個別に選んで同期可能。同時編集時も競合コピーを自動保持し、データベースファイルを強制上書きすることはありません。
- **デスクトップとモバイルの連携**：デスクトップ版は透過・最前面フローティングウィンドウ、OS 起動時の自動開始、ポータブル版のパス自動修復に対応。Android 版はレスポンシブなモバイル UI で、外出先でも快適に閲覧・記録できます。

## プライバシーとデータ主権

Universal Office はテレメトリを一切収集・送信せず、アカウント登録も広告もありません。

- **デフォルトで完全オフライン**：日々の執筆、全文検索、オフライン拡張機能はすべてローカルの SQLite 上で完結します。
- **フロントエンドに鍵を残さない**：すべての LLM API キーは OS の資格情報ストア（Windows 資格情報マネージャー / macOS キーチェーン）で安全に保管されます。
- **オンデマンド通信と E2EE**：ネットワーク通信が発生するのは、クラウド LLM の呼び出し、セルフホスト同期サービスへの接続、リモートマーケットからの拡張ダウンロードなど、明示的に操作したときのみ。同期にはオプションで `UOE1`（PBKDF2-HMAC-SHA256 + AES-256-GCM）エンドツーエンド暗号化を利用できます。

## よくある質問

<details>
<summary><b>AGPL-3.0 ライセンスの下で、個人や企業の日常業務に利用する際の制限はありますか？</b></summary>

一切ありません。AGPL-3.0 で変更内容のソースコード公開が求められるのは、**ソースコードを改変して再配布する場合**、または**改変版をネットワーク経由のオンラインサービスとして他者に提供する場合**に限られます。個人や社内でそのままダウンロードして日常業務に使う分に義務は発生しません。

</details>

<details>
<summary><b>Universal Office 向けに開発するサードパーティ拡張機能も AGPL-3.0 にする必要がありますか？</b></summary>

いいえ、必要ありません。公式拡張インターフェースパッケージ [`@uoffice/plugin-sdk`](packages/plugin-sdk/LICENSE) は独立して **MIT** ライセンスを採用しています。公式 SDK に基づいて開発されたサードパーティの独立拡張機能（アプリプラグイン `.uop`、AI スキル `SKILL.md`、外観テーマパック）はホスト側のライセンスに制約されず、オープンソース・商用を問わず任意のライセンスを自由に選択できます。

</details>

<details>
<summary><b>Windows の SmartScreen や macOS で「開発元を確認できない／壊れている」と表示された場合は？</b></summary>

現在のリリースでは商用コード署名証明書および Apple 公証（Notarization）を未取得のため、初回起動時に警告が表示されることがあります：

- **Windows**：SmartScreen で「Windows によって PC が保護されました」と表示された場合は、**「詳細情報」→「実行」** をクリックしてください。
- **macOS**：`Universal Office.app` を「アプリケーション」フォルダにドラッグした後、ターミナルで以下のコマンドを一度実行して隔離属性を解除すると正常に起動できます：
  ```bash
  xattr -cr "/Applications/Universal Office.app"
  ```

各リリースページには `SHA256SUMS.txt` を添付しているため、ダウンロードしたパッケージの整合性を検証できます。

</details>

<details>
<summary><b>Linux の対応ディストリビューションは？古いシステムでも動作しますか？</b></summary>

現在の Linux パッケージは **`libwebkit2gtk-4.1-0`** と **`glibc >= 2.35`** に依存しています。Ubuntu 22.04+、Debian 12+、Deepin 23、UOS V25 および新しい Kylin 系ディストリビューションに対応しています。UOS V20（Debian 10 / `glibc 2.28`）や旧版の Kylin V10 SP1 は**非対応**です。

</details>

## コミュニティへの謝辞

[LINUX DO](https://linux.do/)、ならびにコード・フィードバック・提案を寄せてくださったすべての皆さまに感謝します。

## ライセンス

本プロジェクト本体は [GNU AGPL-3.0](LICENSE) ライセンスの下で公開されています。

拡張インターフェースパッケージ [`packages/plugin-sdk`](packages/plugin-sdk/LICENSE) は独立して [MIT License](packages/plugin-sdk/LICENSE) を採用しています。公式 SDK を用いて開発されたサードパーティの独立拡張機能（アプリプラグイン、AI スキル、外観テーマ）は、ホストの AGPL-3.0 に縛られることなく、オープンソース・商用を含む任意のライセンスを自由に選択できます。
