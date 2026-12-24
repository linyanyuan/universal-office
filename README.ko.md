# Universal Office

순수 Markdown 노트북, 3종 확장 마켓(앱 / AI 스킬 / 테마), 내장 AI 코파일럿, 모듈형 자체 호스팅 증분 동기화를 통합한 로컬 우선 마이크로커널 크로스 플랫폼 워크스페이스입니다.

[![Latest Release](https://img.shields.io/github/v/release/linyanyuan/universal-office?color=blue)](https://github.com/linyanyuan/universal-office/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/linyanyuan/universal-office/total)](https://github.com/linyanyuan/universal-office/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Tauri 2](https://img.shields.io/badge/Tauri-2.x-24C8D8?logo=tauri&logoColor=white)](https://tauri.app/)
[![Rust 2021](https://img.shields.io/badge/Rust-2021-orange?logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript 5.7](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Platforms](https://img.shields.io/badge/Platforms-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Android-2ea44f)](#다운로드-및-설치)

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md) | **한국어** | [Русский](README.ru.md)

---

## 개요

Universal Office는 호스트 셸을 극도로 간결하게 유지합니다. Tauri 2 기반 데스크톱 및 모바일 셸, SQLite/FTS5 저장소·증분 동기화·OS 키링 시크릿·스트리밍 HTTP 프록시를 담당하는 Rust 코어(`crates/office-core`), 그리고 `uplugin://` 프로토콜로 `.uop` 패키지를 로드하는 플러그인 런타임으로 구성됩니다. **노트(Notes)**, **가계부(Ledger)**, **공문서 작성(Official Doc)**을 비롯한 모든 오피스 모듈은 `@uoffice/plugin-sdk` 기반으로 구현되어 독립적으로 활성화·비활성화하거나 제거할 수 있습니다.

기본적인 읽기, 쓰기, 전문 검색은 로컬 SQLite 저장소에서 오프라인으로 동작합니다. 네트워크는 클라우드 LLM API를 호출하거나 원격 동기화 대상과 연결하거나 원격 확장 마켓에서 패키지를 내려받을 때만 사용됩니다.

## 다운로드 및 설치

**[GitHub Releases(최신 버전)](https://github.com/linyanyuan/universal-office/releases/latest)**에서 플랫폼별 설치 파일, 포터블 바이너리, 체크섬 파일을 내려받으세요.

| 플랫폼 | 패키지 / 아티팩트 | 비고 |
| :--- | :--- | :--- |
| **Windows (x64)** | `*_x64-setup.exe` / `*_x64_en-US.msi` | 표준 데스크톱 설치 관리자 (NSIS / MSI) |
| **Windows 포터블 (x64)** | `*_x64-portable.exe` | 설치가 필요 없는 단일 파일 포터블 실행 파일 |
| **macOS (Apple Silicon)** | `*_aarch64.dmg` | M1 / M2 / M3 / M4 Mac용 네이티브 빌드 |
| **macOS (Intel)** | `*_x64.dmg` | Intel x86_64 Mac용 빌드 |
| **Linux (x64)** | `*_amd64.deb` / `*.x86_64.rpm` / `*_amd64.AppImage` | Ubuntu 22.04+, Debian 12+, Deepin 23, UOS V25, 최신 Kylin 지원 |
| **Linux (ARM64)** | `*_arm64.deb` / `*.aarch64.rpm` / `*_aarch64.AppImage` | `glibc >= 2.35` 및 WebKitGTK 4.1을 충족하는 ARM64 Linux 배포판 |
| **Android** | `*-arm64.apk` / `*-universal.apk` / `*-x86_64.apk` | 일반 스마트폰은 `arm64`, 에뮬레이터는 `x86_64` 사용 |
| **체크섬** | `SHA256SUMS.txt` | 모든 릴리스 자산의 SHA-256 무결성 검증용 |

<details>
<summary><strong>첫 실행 안내 및 플랫폼 호환성 (설치 전 필독)</strong></summary>

- **깔끔한 첫 실행 환경**: 신규 설치 시 핵심 내장 **노트(Notes)** 플러그인만 활성화된 상태로 시작합니다. 좌측 하단 사이드바의 **확장 마켓(Extensions Marketplace)**을 열면 공식 **가계부(Ledger)**와 **공문서 작성(Official Doc)**을 오프라인에서 원클릭으로 설치할 수 있습니다.
- **Windows SmartScreen**: 현재 릴리스에는 상용 코드 서명 인증서가 적용되어 있지 않습니다. SmartScreen에 *"Windows의 PC 보호"* 창이 표시되면 **추가 정보 → 실행**을 클릭하세요.
- **macOS Gatekeeper (미서명 앱)**: `Universal Office.app`을 `/Applications` 폴더로 드래그한 뒤, 터미널에서 아래 명령을 한 번 실행하여 격리 속성을 해제하세요.
  ```bash
  xattr -cr "/Applications/Universal Office.app"
  ```
- **Linux 호환성**: Tauri 2 기반으로 빌드되어 **`libwebkit2gtk-4.1-0`**과 **`glibc >= 2.35`**가 필요합니다(Ubuntu 22.04+, Debian 12+, Deepin 23, UOS V25 및 최신 Kylin 릴리스 지원). **UOS V20(Debian 10 / glibc 2.28) 및 구버전 Kylin V10 SP1은 지원하지 않으며**, 구형 Linux 배포판을 위한 전용 Electron 셸 지원이 로드맵에 포함되어 있습니다.
- **Android**: 알 수 없는 출처의 앱 설치를 허용해야 합니다. 모바일에서는 AI 제공업체 연동 시 API 키 모드를 사용합니다(데스크톱 투명 오버레이 창과 로컬 CLI 프록시는 데스크톱 전용).

</details>

## 주요 기능 (`v0.3.0`)

### 마이크로커널 호스트 셸
- **멀티 탭 프레임리스 워크스페이스**: 드래그로 순서를 바꿀 수 있는 활동 바(Pointer Events), 통합 단축키 레지스트리(`Ctrl+Tab` 탭 전환, `Ctrl+W` 탭 닫기, `Ctrl/Cmd+K` 명령 팔레트), 적응형 방사형 빠른 실행 링, 상태 표시줄을 제공합니다.
- **데스크톱 통합**: 시스템 트레이, 포터블 실행 파일 경로 변경 시 자동 복구를 포함한 시작 프로그램 등록, 창 위치·크기 기억, 시작 시 화면 깜빡임 방지(zero-flash startup)를 지원합니다.
- **투명 항상 위 오버레이 창 (`ui:overlay-window`)**: 데스크톱 위젯과 유틸리티 플러그인을 위한 네이티브 프레임리스 투명 오버레이 창 기능을 제공합니다.
- **이중 언어 UI 및 모바일 셸**: `zh-CN` / `en-US` 실시간 전환(`onLocaleChange`로 플러그인에 전파)과 Android 15+의 16 KB 페이지 크기 정렬이 적용된 반응형 Tauri 2 Android 셸을 지원합니다.

### 핵심 내장 및 공식 오프라인 확장
- **노트 (`com.uoffice.notes`, 핵심 내장)** — Tiptap v3 기반 순수 Markdown 편집기로 무손실 WYSIWYG/소스 왕복 전환, 분할 화면 멀티 탭 편집, 탭 드래그 및 컨텍스트 메뉴, 계층형 폴더 및 연쇄 휴지통/복원, 태그, 개요, 버전 기록, Callout, GFM 표, 슬래시 명령, 찾기/바꾸기, 외부 기본 편집기 열기 및 되쓰기(writeback), PBKDF2 + AES-256-GCM 비공개 노트 암호화를 지원합니다.
- **가계부 Ledger (`com.uoffice.ledger`, 확장 마켓 공식 오프라인 패키지)** — 다중 장부 수입/지출 관리, 자연어 빠른 입력, 순수 JS `.xlsx` 및 GBK CSV 명세서 가져오기, 영수증 일괄 OCR, 예산 관리, 정산 워크플로, 통계 분석, 노트에서의 권한 기반 크로스 플러그인 읽기 접근을 지원합니다.
- **공문서 작성 (`com.uoffice.official-doc`, 확장 마켓 공식 오프라인 패키지)** — 중국 공문서 표준 GB/T 9704-2012 기반 원클릭 조판, A4 다중 페이지 레이아웃 및 페이지네이션, 4종 분리형 글꼴 변수, 홍두(Red-header) 미리보기, AI 교정, `.docx` 가져오기/내보내기, 다중 출처 참고 자료 업로드를 제공합니다.
- **저장소 샘플 플러그인** — 개발 참고용으로 `plugins/sample-pomodoro`(`com.uoffice.pomodoro`, AI 도구/스킬 포함 로컬 뽀모도로 타이머)와 `plugins/sample-theme-bamboo`(`com.uoffice.theme.bamboo-paper`, 선언적 눈 보호 테마 팩)를 포함합니다.

### 확장 마켓(3종) 및 테마 스튜디오
- **앱 (`kind: "plugin"`)** — `uplugin://`으로 로드되는 표준 `.uop`(ZIP) 번들로, 최소 권한 매니페스트(`storage:self`, `files:*`, `ai:*`, `ui:overlay-window`, `net:http:<domain>`, `cross-plugin:<id>:<scope>`) 아래 호스트의 단일 React/SDK 인스턴스(`globalThis.__UOFFICE_SHARED__`)를 공유합니다.
- **AI 스킬 (`kind: "skill"`)** — AI 코파일럿 전역 스킬 풀에 탑재되는 무스크립트 순수 Markdown(`SKILL.md`) 스킬 패키지로, 점진적 공개(progressive disclosure), `@` / `/` 명시적 첨부, 스킬별 개별 활성화/비활성화를 지원합니다.
- **테마 팩 (`kind: "theme"`) 및 테마 스튜디오** — 커스텀 배경 아트워크, 모서리 장식, 글래스 표면을 지원하는 선언적 테마 팩과 외관 갤러리, 그리고 AI 색상 팔레트 및 SVG 아이콘 생성을 지원하는 오픈 캔버스 테마 스튜디오를 제공합니다.
- **배포 및 검수 파이프라인** — SHA-256 무결성 검증을 포함한 원격 레지스트리 조회, 로컬 `.uop` / `SKILL.md` / 디렉터리 가져오기, 개발자 핫 리로드, 커뮤니티 제출 게이트웨이 및 검수 워크플로를 지원합니다.

### 내장 AI 코파일럿 및 인라인 AI
- **Pi Agent 런타임 (`@mariozechner/pi-agent-core`)** — Rust(`reqwest` + `rustls`)가 SSE 스트리밍을 프록시하며, OpenAI 호환 엔드포인트(DeepSeek, OpenAI, DashScope, Zhipu GLM, Moonshot, SiliconFlow, OpenRouter 또는 사용자 지정 URL), Anthropic Messages, Google Gemini를 지원합니다.
- **로컬 LLM 및 BYOS CLI 프록시** — 로컬 Ollama / LM Studio 인스턴스를 자동 탐지하며, 로컬에 설치된 **Claude Code**, **Codex**, **Gemini CLI** 구독을 API 키 없이 재사용하는 네이티브 CLI 프록시(BYOS)를 지원합니다.
- **보안 및 직교 컨텍스트** — API 시크릿은 프런트엔드 저장소가 아닌 OS 키링(`windows-native` / `apple-native`)에 보관합니다. 현재 페이지 컨텍스트와 전체 보관함 FTS5 검색은 서로 독립적으로 켜고 끌 수 있으며, `write` 및 `destructive` 도구 호출 시 명시적 확인 카드를 표시합니다.
- **무상태 멀티모달 인라인 AI** — 선택한 텍스트, 표 범위, 이미지에서 메인 대화 기록을 오염시키지 않고 즉시 AI 작업을 실행할 수 있습니다.

### 모듈형 자체 호스팅 증분 동기화
- **3가지 백엔드 (`crates/office-core/src/sync/`)** — 원본 `.db` 파일을 덮어쓰지 않는 엔티티 단위 3-way 동기화를 지원합니다.
  - **로컬 폴더**: Syncthing 및 클라우드 드라이브와 호환되는 사람이 읽을 수 있는 Markdown + YAML Frontmatter 원자적 저장.
  - **WebDAV**
  - **S3 호환 오브젝트 스토리지** (OpenSSL 의존성이 없는 순수 Rust SigV4 서명).
- **모듈형 범위 및 선택적 종단간 암호화(E2EE)** — 노트와 폴더, 워크스페이스 프로필, 앱별 플러그인 KV/L2 데이터 병합을 독립적으로 동기화하며, 암호화된 AI 시크릿을 포함한 선택적 종단간 암호화(`UOE1`: PBKDF2-HMAC-SHA256 + AES-256-GCM), 기기 간 설치된 확장 재조정, 동시 편집 시 충돌 사본 보존을 지원합니다.

## 저장소 구조

```text
universal-office/
├── .github/
│   ├── release-notes/             # 버전별 GitHub Release 노트 (예: v0.3.0.md)
│   └── workflows/release.yml      # 멀티 플랫폼 CI/CD 릴리스 파이프라인
├── apps/universal-office/         # Tauri 2 셸 + React 19 프런트엔드
│   ├── src/                       # 셸 UI, 플러그인 런타임, AI 코파일럿, 테마 스튜디오, 스토어, i18n
│   └── src-tauri/                 # Tauri 명령, uplugin://, 오버레이 창, 트레이, Android 프로젝트
├── crates/office-core/            # Rust 코어: SQLite/FTS5, 동기화, LLM/CLI 프록시, 키링, 플러그인
├── packages/
│   ├── plugin-sdk/                # @uoffice/plugin-sdk, 타입, 테스트 헬퍼, 매니페스트 스키마
│   └── ui-tokens/                 # 공통 --uo-* CSS 디자인 토큰
├── plugins/
│   ├── builtin-notes/             # com.uoffice.notes (핵심 내장)
│   ├── sample-ledger/             # com.uoffice.ledger (공식 오프라인 번들)
│   ├── sample-official-doc/       # com.uoffice.official-doc (공식 오프라인 번들)
│   ├── sample-pomodoro/           # com.uoffice.pomodoro (참고용 앱 플러그인)
│   └── sample-theme-bamboo/       # com.uoffice.theme.bamboo-paper (참고용 테마 팩)
├── registry/                      # 확장 마켓 레지스트리 인덱스, 스크립트 및 Worker 게이트웨이
├── scripts/
│   └── uoffice-plugin-cli.mjs     # 의존성 없는 init / validate / pack CLI
├── templates/plugin-starter/      # 외부 .uop 플러그인 시작 템플릿
├── docs/                          # 아키텍처, 설계, 플러그인 개발 문서 (중국어)
└── CHANGELOG.md                   # 릴리스 변경 로그
```

## 기술 스택

| 계층 | 기술 |
| :--- | :--- |
| 데스크톱 및 모바일 셸 | Tauri 2, WebView2 (Windows) / WKWebView (macOS) / WebKitGTK 4.1 (Linux) / Android WebView |
| 코어 백엔드 | Rust (2021), `rusqlite` (내장 SQLite + FTS5), `reqwest` (`rustls`, `socks`), `aes-gcm`, `pbkdf2`, `keyring` |
| 프런트엔드 | React 19, TypeScript 5.7, Vite 6, Tailwind CSS 4, Zustand 5, Tiptap 3 |
| AI 런타임 | `@mariozechner/pi-agent-core`, OpenAI / Anthropic / Gemini 스트리밍 SSE + BYOS CLI 프록시 |
| 확장 패키징 | `.uop` (ZIP), `SKILL.md` (Markdown), 선언적 `theme/*.json`, ESM + Web API / WASM |

## 시작하기

### 사전 요구 사항
- Node.js 20+ 및 npm
- Rust 툴체인 (stable)
- Tauri 2 플랫폼별 의존성: [Tauri 사전 요구 사항 가이드](https://v2.tauri.app/start/prerequisites/) 참고 (Linux는 `libwebkit2gtk-4.1-dev` 및 `glibc >= 2.35` 필요)
- Android 빌드 시: Android SDK, NDK, Java JDK 21 및 Rust 타깃 `aarch64-linux-android` / `x86_64-linux-android`

### 개발 실행

```bash
git clone https://github.com/linyanyuan/universal-office.git
cd universal-office
npm install

# 프런트엔드 전용 웹 미리보기 (Tauri IPC 미지원 시 브라우저 폴백 사용)
npm run dev

# Rust 백엔드 포함 전체 데스크톱 앱 실행
npm run tauri:dev
```

### 빌드

```bash
# 타입 검사 및 프런트엔드 자산 빌드
npm run typecheck
npm run build

# Tauri 데스크톱 설치 파일 (MSI/NSIS, DMG, DEB/RPM/AppImage)
npm run tauri:build

# Windows 포터블 단일 실행 파일 (MSI/NSIS 번들 제외)
cd apps/universal-office && npx tauri build --no-bundle

# Android APK (aarch64, x86_64)
npm run tauri:android:build
```

참고: `.cargo/config.toml`에는 Android 15+ 호환성을 위해 16 KB 페이지 크기 정렬(`max-page-size=16384`)이 활성화되어 있습니다.

### 검사 및 테스트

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

## 플러그인 개발

`scripts/uoffice-plugin-cli.mjs`의 의존성 없는 CLI를 사용해 `templates/plugin-starter/`에서 `.uop` 플러그인을 생성, 검증, 패키징할 수 있습니다.

```bash
# 1. 스캐폴딩 (my-plugins/는 .gitignore에 의해 무시됨)
npm run plugin:init -- my-plugins/kanban --id com.example.kanban --name "Kanban"

# 2. 플러그인 디렉터리 내부에서 의존성 설치 및 빌드
cd my-plugins/kanban && npm install && npm run typecheck && npm run build && cd ../..

# 3. manifest, SKILL.md 프런트매터, 금지된 Node.js import 검증
npm run plugin:validate -- my-plugins/kanban

# 4. .uop 아카이브로 패키징 (번들 크기와 SHA-256 출력)
npm run plugin:pack -- my-plugins/kanban dist/com.example.kanban-0.1.0.uop
```

생성된 `.uop` 아카이브, 단독 `SKILL.md` 파일 또는 로컬 플러그인 디렉터리는 **확장 마켓 → 로컬 가져오기**에서 설치할 수 있습니다(개발자 핫 리로드 지원). 전체 `HostContext` API, 권한 모델 및 WebView2 모범 사례(HTML5 `draggable` 대신 Pointer Events 사용, `createPortal`을 통한 팝오버 렌더링 등)는 [docs/plugin-development-guide.md](docs/plugin-development-guide.md)(중국어)를 참고하세요.

## 문서

`docs/` 아래의 설계 및 엔지니어링 문서는 중국어로 작성되어 있습니다.

| 문서 | 설명 |
| :--- | :--- |
| [CHANGELOG.md](CHANGELOG.md) | 릴리스 기록 및 `v0.3.0` 주요 변경 사항 |
| [docs/prd.md](docs/prd.md) | 제품 요구 사항 정의서 |
| [docs/architecture-and-plugin-sdk.md](docs/architecture-and-plugin-sdk.md) | 마이크로커널 아키텍처 및 Plugin SDK 프로토콜 |
| [docs/backend-design.md](docs/backend-design.md) | Rust `office-core` 및 Tauri 2 IPC 설계 |
| [docs/frontend-design.md](docs/frontend-design.md) | 데스크톱 레이아웃, 상태 관리 및 디자인 토큰 |
| [docs/plugin-development-guide.md](docs/plugin-development-guide.md) | `.uop` 플러그인 제작 단계별 가이드 |
| [docs/theme-plugin-and-marketplace-taxonomy-design.md](docs/theme-plugin-and-marketplace-taxonomy-design.md) | 3종 확장 마켓 분류 체계 및 선언적 테마 팩 명세 |
| [docs/plugin-marketplace-deployment.md](docs/plugin-marketplace-deployment.md) | 정적 레지스트리 인덱스, SHA-256 검증 및 제출·검수 파이프라인 |
| [docs/ai-plugin-prompt-template.md](docs/ai-plugin-prompt-template.md) | AI 보조 플러그인 생성 프롬프트 템플릿 |

## 현재 상태 및 로드맵

**현재 릴리스:** **`v0.3.0`** — 최초 공개 멀티 플랫폼 릴리스 ([CHANGELOG.md](CHANGELOG.md) 참고).

- **`v0.3.0`에 포함된 기능:** 마이크로커널 데스크톱 및 Android 셸, 깔끔한 첫 실행 노트 + 마켓플레이스 공식 오프라인 가계부·공문서 번들, 3종 확장 마켓(앱 / AI 스킬 / 테마 팩) 및 테마 스튜디오, 투명 데스크톱 오버레이 창(`ui:overlay-window`), 로컬 LLM 자동 탐지 및 BYOS CLI 프록시를 지원하는 Pi Agent AI 코파일럿, 무상태 멀티모달 인라인 AI, 모듈형 자체 호스팅 증분 동기화(로컬 / WebDAV / S3 + 선택적 `UOE1` E2EE), 4개 플랫폼 자동 GitHub Actions 릴리스.
- **예정 사항:**
  - 구형 중국계 Linux 시스템(**UOS V20 / Debian 10 / `glibc 2.28`** 및 **구버전 Kylin V10 SP1**)을 위한 전용 Electron 셸 빌드.
  - iOS 플랫폼 지원.
  - 상용 데스크톱 코드 서명 인증서 적용 (Windows Authenticode 및 Apple 공증).
  - `@uoffice/plugin-sdk` npm 배포 및 외부 제작자를 위한 독립형 플러그인 스타터 저장소 분리.

## 기여

Issue와 Pull Request를 환영합니다. PR을 열기 전에 [검사 및 테스트](#검사-및-테스트)의 TypeScript, Vite 빌드, Rust 검사를 실행하고, 시크릿·로컬 데이터베이스·빌드 바이너리를 커밋하지 마세요.

## 라이선스

[MIT License](LICENSE)로 배포됩니다.
