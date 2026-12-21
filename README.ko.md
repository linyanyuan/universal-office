# Universal Office

플러그인 런타임, 내장 AI 에이전트, 자체 호스팅 증분 동기화를 갖춘 로컬 우선 마이크로커널 워크스페이스입니다.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Tauri 2](https://img.shields.io/badge/Tauri-2.x-24C8D8?logo=tauri&logoColor=white)](https://tauri.app/)
[![Rust](https://img.shields.io/badge/Rust-2021-orange?logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md) | **한국어** | [Русский](README.ru.md)

---

## 개요

호스트 본체는 Tauri 2 데스크톱/모바일 셸, 저장소·동기화·비밀 정보·HTTP 프록시를 담당하는 Rust 코어(`crates/office-core`), `uplugin://`으로 `.uop` 패키지를 로드하는 플러그인 런타임만 유지합니다. 기본 탑재된 노트, 가계부(원장), 공문서 플러그인 역시 `@uoffice/plugin-sdk`로 작성되어 각각 활성화/비활성화 및 제거할 수 있습니다.

일반적인 읽기와 전문 검색은 로컬 SQLite에서 오프라인으로 동작합니다. 네트워크는 클라우드 LLM API 호출, 원격 동기화 대상 연결, 그리고 추후 원격 플러그인 레지스트리를 사용할 때만 필요합니다.

## 주요 기능

### 호스트 셸
- 프레임리스 데스크톱 창, 멀티 탭, Pointer Events 기반 드래그 정렬 활동 바, 명령 팔레트(`Ctrl/Cmd+K`), 상태 표시줄.
- 시스템 트레이, 자동 실행(포터블 이동 시 실행 경로 자동 보정 포함), 창 위치·크기 기억, 시작 시 깜빡임 방지.
- 라이트, 웜 페이퍼, 다크 테마를 `--uo-*` CSS 토큰으로 플러그인과 공유하고, UI·고정폭·AI 응답 글꼴을 개별 설정 가능.
- 호스트 UI 중국어(간체) / 영어 실시간 전환 지원(플러그인은 `onLocaleChange`로 연동).
- Tauri 2 Android용 반응형 모바일 셸 구성.

### 기본 제공 플러그인
저장소의 세 플러그인 모두 표준 SDK 규격으로 작성되어 있습니다.
- **노트(`com.uoffice.notes`)** — Tiptap v3 기반 순수 Markdown 편집기(WYSIWYG 및 소스 전환), 중첩 폴더, 태그, 개요, 버전 기록, Callout, GFM 표, 슬래시 명령, 찾기/바꾸기, 선택적 비공개 노트 암호화(PBKDF2 + AES-256-GCM).
- **가계부 Ledger(`com.uoffice.ledger`)** — 다중 장부 수입/지출 관리, 빠른 입력, 예산, 정산 워크플로, 분석 뷰, 권한 기반 노트 참조.
- **공문서 작성(`com.uoffice.official-doc`)** — 중국 공문서 표준 GB/T 9704-2012 기반 서식 미리보기, 교정, `.docx` 내보내기.

### 내장 AI 런타임
- `@mariozechner/pi-agent-core` 기반, SSE 스트리밍은 Rust(`reqwest` + `rustls`)가 프록시.
- OpenAI 호환(DeepSeek, OpenAI, DashScope, Zhipu GLM, Moonshot, SiliconFlow, OpenRouter, Ollama, LM Studio, 사용자 지정 URL), Anthropic Messages API, Google Gemini 프리셋 내장.
- API 키와 동기화 비밀 값은 OS 키링(`windows-native` / `apple-native`)에 저장하며 프런트엔드 저장소에 두지 않습니다.
- 현재 페이지 첨부와 FTS5 전체 검색을 독립된 컨텍스트 옵션으로 분리.
- `write` / `destructive` 도구 실행 전 확인 카드를 표시하며, 플러그인의 `SKILL.md`를 필요 시 로드.
- 선택 텍스트·표 셀·이미지에 대한 무상태 인라인 AI 처리(대화 기록에 섞이지 않음).

### 자체 호스팅 증분 동기화
- SQLite 원본 파일 대신 노트·폴더 단위의 3-way 증분 동기화.
- `crates/office-core/src/sync/`에서 3가지 백엔드 지원:
  - **로컬 폴더** — Syncthing 및 클라우드 드라이브와 호환되는 Markdown + YAML Frontmatter 원자적 저장.
  - **WebDAV**
  - **S3 호환 스토리지** (OpenSSL 없는 순수 Rust SigV4 서명)
- 선택적 종단간 암호화(`UOE1` 포맷: PBKDF2-HMAC-SHA256 100,000회 + AES-256-GCM).
- 동시 수정 시 데이터를 덮어쓰지 않고 충돌 사본 생성.

### 플러그인 시스템(`.uop`)
- `manifest.json`, `ui/index.js`(선택 `ui/style.css`), `skills/*/SKILL.md`, `assets/`를 담은 표준 ZIP 아카이브.
- `globalThis.__UOFFICE_SHARED__`로 `react`, `react-dom`, `react/jsx-runtime`, `@uoffice/plugin-sdk`를 공유해 React 중복 번들을 방지.
- `manifest.json` 최소 권한 선언(`storage:self`, `files:*`, `ai:*`, `net:http:<domain>`, `cross-plugin:<id>:<scope>`).
- 의존성 없는 CLI(`scripts/uoffice-plugin-cli.mjs`)로 템플릿 생성, 검증, SHA-256 출력 포함 패키징 지원.

## 저장소 구조

```text
universal-office/
├── apps/universal-office/     # Tauri 2 셸 + React 19 프런트엔드
│   ├── src/                   # 셸 UI, 런타임, 스토어, i18n, IPC 브리지
│   └── src-tauri/             # Tauri 명령, uplugin://, 트레이, Android 프로젝트
├── crates/office-core/        # Rust 코어: 저장소, FTS5, 동기화, LLM 프록시, 키링
├── packages/
│   ├── plugin-sdk/            # @uoffice/plugin-sdk, 타입, 테스트 헬퍼, manifest 스키마
│   └── ui-tokens/             # 공통 --uo-* CSS 변수
├── plugins/
│   ├── builtin-notes/         # com.uoffice.notes
│   ├── sample-ledger/         # com.uoffice.ledger
│   └── sample-official-doc/   # com.uoffice.official-doc
├── scripts/
│   └── uoffice-plugin-cli.mjs # init / validate / pack CLI
├── templates/plugin-starter/  # 외부 .uop 플러그인 시작 템플릿
└── docs/                      # 아키텍처·설계·플러그인 문서(중국어)
```

## 기술 스택

| 계층 | 기술 |
| :--- | :--- |
| 데스크톱 / 모바일 셸 | Tauri 2, WebView2 / WKWebView / Android WebView |
| 코어 백엔드 | Rust (2021), `rusqlite`(내장 SQLite + FTS5), `reqwest`(`rustls`, `socks`), `aes-gcm`, `pbkdf2`, `keyring` |
| 프런트엔드 | React 19, TypeScript 5.7, Vite 6, Tailwind CSS 4, Zustand 5, Tiptap 3 |
| AI 런타임 | `@mariozechner/pi-agent-core`, OpenAI / Anthropic / Gemini 스트리밍 |
| 플러그인 포맷 | `.uop`(ZIP), ESM + Web API / WASM, JSON Schema Manifest |

## 시작하기

### 사전 요구 사항
- Node.js 20+ 및 npm
- Rust 툴체인(stable)
- Tauri 2 플랫폼별 요구 사항: [Tauri 사전 요구 사항 문서](https://v2.tauri.app/start/prerequisites/)
- Android 빌드 시 Android SDK, NDK, JDK 및 Rust 타깃 `aarch64-linux-android` / `x86_64-linux-android` 필요

### 개발 실행

```bash
git clone https://github.com/linyanyuan/universal-office.git
cd universal-office
npm install

# 웹 UI 미리보기(Tauri 백엔드 없음, 브라우저 폴백 사용)
npm run dev

# Rust 백엔드 포함 데스크톱 실행
npm run tauri:dev
```

### 빌드

```bash
# 타입 검사 및 프런트엔드 빌드
npm run typecheck
npm run build

# Tauri 데스크톱 인스톨러
npm run tauri:build

# Windows 포터블 단일 실행 파일(MSI/NSIS 제외)
cd apps/universal-office && npx tauri build --no-bundle

# Android APK (aarch64, x86_64)
npm run tauri:android:build
```

참고: `.cargo/config.toml`에는 Android 15+ 호환을 위해 16 KB 페이지 정렬(`max-page-size=16384`)이 설정되어 있습니다.

### 검사 및 테스트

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

## 플러그인 개발

내장 CLI로 `templates/plugin-starter/`에서 `.uop` 플러그인을 생성, 검증, 패키징할 수 있습니다.

```bash
# 1. 스캐폴딩(my-plugins/는 .gitignore 대상)
npm run plugin:init -- my-plugins/kanban --id com.example.kanban --name "Kanban"

# 2. 플러그인 디렉터리에서 의존성 설치 및 빌드
cd my-plugins/kanban && npm install && npm run typecheck && npm run build && cd ../..

# 3. manifest, SKILL.md, 금지된 Node.js import 검증
npm run plugin:validate -- my-plugins/kanban

# 4. .uop 패키징(크기와 SHA-256 출력)
npm run plugin:pack -- my-plugins/kanban dist/com.example.kanban-0.1.0.uop
```

생성된 `.uop` 파일은 **플러그인 센터 → 로컬 가져오기**에서 설치합니다. `HostContext` API, 권한 목록, WebView2 주의 사항(HTML5 `draggable` 대신 Pointer Events 사용, 팝오버에 `createPortal` 사용 등)은 [docs/plugin-development-guide.md](docs/plugin-development-guide.md)(중국어)를 참고하세요.

## 문서

`docs/`의 설계 문서는 현재 중국어로 작성되어 있습니다.

| 문서 | 설명 |
| :--- | :--- |
| [docs/prd.md](docs/prd.md) | 제품 요구 사항 |
| [docs/architecture-and-plugin-sdk.md](docs/architecture-and-plugin-sdk.md) | 마이크로커널 구조 및 Plugin SDK 프로토콜 |
| [docs/backend-design.md](docs/backend-design.md) | Rust `office-core` 및 Tauri 2 IPC 설계 |
| [docs/frontend-design.md](docs/frontend-design.md) | 데스크톱 레이아웃, 상태 관리, 디자인 토큰 |
| [docs/plugin-development-guide.md](docs/plugin-development-guide.md) | `.uop` 플러그인 개발 가이드 |
| [docs/plugin-marketplace-deployment.md](docs/plugin-marketplace-deployment.md) | 정적 레지스트리 및 CDN 배포 계획 |

## 현재 상태 및 로드맵

초기 개발 단계입니다(매니페스트 버전 `0.1.0`).

- **구현됨**: 데스크톱 셸, Rust 코어, 로컬 SQLite/FTS5, OS 키링, 노트/가계부/공문서 플러그인, 도구 확인 카드 포함 Pi Agent, 인라인 AI, 로컬 폴더/WebDAV/S3 증분 동기화 및 선택적 E2EE, 로컬 `.uop` 가져오기, Tauri 2 Android 프로젝트 구성.
- **예정 / 미완료**:
  - 원격 플러그인 마켓 `registry.json` 조회, 다운로드 검증, Ed25519 서명 검증([docs/plugin-marketplace-deployment.md](docs/plugin-marketplace-deployment.md)).
  - Windows / macOS / Android 자동화 CI 빌드 및 서명 릴리스.
  - `@uoffice/plugin-sdk` 독립 배포 및 외부 플러그인 템플릿 저장소 분리.

## 기여

Issue와 Pull Request를 환영합니다. PR 전에 [검사 및 테스트](#검사-및-테스트) 명령을 실행하고, 시크릿·로컬 데이터베이스·빌드 산출물을 커밋하지 마세요.

## 라이선스

[MIT License](LICENSE)로 배포됩니다.
