<p align="center"><img src="apps/universal-office/public/app-icon.svg" width="96" alt="Universal Office 아이콘"></p>

<h1 align="center">Universal Office</h1>

<p align="center"><b>모든 것이 확장인 로컬 우선 크로스 플랫폼 오피스 워크스페이스.</b><br>
가벼운 마이크로커널 위에 노트, AI 코파일럿, 그리고 앱·AI 스킬·테마 세 가지 확장 생태계를 담았습니다. 필요한 기능만 골라 쓰고, 오프라인에서도 동작하며, 데이터는 오직 당신의 것입니다.</p>

<p align="center">
  <a href="https://github.com/linyanyuan/universal-office/releases/latest"><img src="https://img.shields.io/github/v/release/linyanyuan/universal-office?label=%EB%B2%84%EC%A0%84&color=2563eb" alt="최신 버전"></a>
  <a href="https://github.com/linyanyuan/universal-office/stargazers"><img src="https://img.shields.io/github/stars/linyanyuan/universal-office?style=flat&label=Stars&color=2563eb" alt="GitHub Stars"></a>
  <a href="https://github.com/linyanyuan/universal-office/releases"><img src="https://img.shields.io/github/downloads/linyanyuan/universal-office/total?label=%EB%8B%A4%EC%9A%B4%EB%A1%9C%EB%93%9C&color=2563eb" alt="총 다운로드"></a>
  <a href="#다운로드-및-설치"><img src="https://img.shields.io/badge/%ED%94%8C%EB%9E%AB%ED%8F%BC-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Android-2563eb" alt="지원 플랫폼"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/%EB%9D%BC%EC%9D%B4%EC%84%A0%EC%8A%A4-AGPL--3.0-2563eb" alt="AGPL-3.0"></a>
</p>

<p align="center"><a href="README.md">简体中文</a> · <a href="README.en.md">English</a> · <a href="README.ja.md">日本語</a> · <b>한국어</b> · <a href="README.ru.md">Русский</a></p>

<p align="center">
  <img src=".github/assets/hero.png" alt="5영역 레이아웃, 멀티 플러그인 탭, 리치 텍스트/Markdown 듀얼 모드 노트를 보여주는 Universal Office 데스크톱 메인 화면">
</p>

<div align="center">

## 다운로드 및 설치

**[GitHub Releases(최신 버전)](https://github.com/linyanyuan/universal-office/releases/latest)**에서 플랫폼별 설치 파일, 포터블 버전 및 무결성 검증 파일을 내려받으세요:

| 플랫폼 | 권장 파일 | 설명 |
| :--- | :--- | :--- |
| **Windows (x64)** | `*_x64-setup.exe` · `*_x64_en-US.msi` · `*_x64-portable.exe` | 표준 설치 버전(NSIS / MSI) 및 무설치 단일 파일 포터블 버전 |
| **macOS** | `*_aarch64.dmg` · `*_x64.dmg` | Apple Silicon(M1–M4) 및 Intel 네이티브 빌드 |
| **Linux (x64 / ARM64)** | `*.deb` · `*.rpm` · `*.AppImage` | `glibc >= 2.35` 및 WebKitGTK 4.1 기반 배포판 지원 |
| **Android** | `*-arm64.apk` · `*-universal.apk` · `*-x86_64.apk` | 일반 안드로이드 스마트폰은 `arm64` 권장, Android 15+ 16 KB 페이지 정렬 지원 |

[전체 이전 버전](https://github.com/linyanyuan/universal-office/releases) · [SHA-256 체크섬](https://github.com/linyanyuan/universal-office/releases/latest) · [변경 기록](CHANGELOG.md) · [첫 실행 및 시스템 안내](#자주-묻는-질문)

</div>

> [!TIP]
> **가볍고 깔끔한 첫 실행**: 새로 설치하면 기본으로 내장 **노트**만 활성화되어 워크스페이스가 가볍게 유지됩니다. 왼쪽 액티비티 바 하단의 **「확장 마켓」**을 열면 공식 **멀티 장부 가계부**와 **공문서 작성 도우미**를 오프라인으로 원클릭 설치하거나, 필요한 앱·AI 스킬·테마를 자유롭게 추가할 수 있습니다.

<table align="center">
  <tr>
    <td align="center" width="25%"><h3>모든 것이 확장</h3>앱 · AI 스킬 · 테마<br><sub>필요할 때만 설치, 본체는 늘 가볍게</sub></td>
    <td align="center" width="25%"><h3>로컬 우선</h3>오프라인 SQLite 전문 검색<br><sub>노트와 API 키는 기기 안에만 보관</sub></td>
    <td align="center" width="25%"><h3>AI 네이티브</h3>내장 코파일럿 + 인라인 AI<br><sub>로컬 모델 및 CLI 구독 재사용 지원</sub></td>
    <td align="center" width="25%"><h3>계정 0 · 텔레메트리 0</h3>광고 없음 · 강제 로그인 없음<br><sub>셀프 호스팅 E2EE 증분 동기화 지원</sub></td>
  </tr>
</table>

## 핵심 경험

왜 「모든 것이 확장」일까요?

- **군더더기 없는 마이크로커널**: 호스트 워크스페이스는 창 관리, 멀티 탭, 권한 샌드박스, 로컬 스토리지만 담당합니다. 노트, 가계부, 공문서 작성 도우미까지 모두 독립된 확장으로 구성되어, 쓰지 않는 모듈은 언제든 끄거나 삭제할 수 있습니다.
- **세 가지 일급 확장 생태계**: 기능형 **앱 플러그인(`.uop`)**뿐만 아니라 스크립트 없는 순수 텍스트 **AI 스킬(`SKILL.md`)**, 일러스트 배경·코너 장식·글래스모피즘을 지원하는 **선언적 외관 테마 팩**까지 원클릭으로 설치할 수 있습니다.
- **원하는 AI를 자유롭게 연결**: 주요 클라우드 LLM을 지원하고 로컬 Ollama / LM Studio를 자동 감지합니다. 기기에 설치된 **Claude Code**, **Codex**, **Gemini CLI** 구독을 별도 API Key 없이 그대로 활용할 수도 있습니다.
- **완전한 데이터 소유권**: 엔티티 단위 증분 동기화를 통해 로컬 동기화 폴더(순수 Markdown + YAML), WebDAV, S3 호환 오브젝트 스토리지를 지원하며, 선택적으로 종단간 암호화(E2EE)를 적용할 수 있습니다.
- **손에 익는 데스크톱 생산성**: 프레임리스 멀티 탭 워크스페이스, 드래그 정렬 액티비티 바, 커맨드 팔레트(`Ctrl/Cmd+K`), 적응형 방사형 퀵 메뉴, 시스템 트레이, 네이티브 투명 항상 위 플로팅 창을 제공합니다.

Universal Office가 도움이 되었다면 ⭐ 스타를 눌러 더 많은 분들에게 알려주세요.

<table>
  <tr>
    <td width="50%" valign="top"><img src=".github/assets/feature-marketplace.png" alt="앱, AI 스킬, 외관 테마의 원클릭 설치와 로컬 확장 관리를 지원하는 확장 마켓 탐색 화면"><br><b>확장 마켓 · 모든 것이 확장</b><br>앱 플러그인, AI 스킬, 외관 테마를 한곳에서 관리합니다. 원격 마켓 원클릭 설치, 공식 오프라인 번들 즉시 설치, 로컬 패키지 가져오기 및 개발자 핫 리로드를 지원합니다.</td>
    <td width="50%" valign="top"><img src=".github/assets/feature-notes.png" alt="멀티 탭 비교와 구조화된 리치 텍스트 편집을 지원하는 내장 노트 좌우 분할 편집 화면"><br><b>순수 Markdown 노트 · 분할 편집</b><br>리치 텍스트와 Markdown 소스를 손실 없이 전환합니다. 좌우 분할 멀티 탭, 다단계 폴더와 연동 휴지통, 콜아웃, 표, 개요, 외부 편집기 양방향 반영 및 비밀 노트 암호화를 지원합니다.</td>
  </tr>
  <tr>
    <td width="50%" valign="top"><img src=".github/assets/feature-ai.png" alt="현재 노트 컨텍스트 인식, 플러그인 간 연동 및 결과 원클릭 반영을 지원하는 내장 AI 어시스턴트 사이드바"><br><b>내장 AI 코파일럿 및 인라인 AI</b><br>현재 노트 컨텍스트와 전체 보관함 검색을 독립적으로 켜고 끌 수 있으며, 입력창에서 <code>@</code> / <code>/</code>로 언제든 스킬을 호출합니다. 플러그인 간 연동과 결과 원클릭 삽입·새 노트 저장을 지원하며, 쓰기 작업 전에는 반드시 안전 확인 카드를 띄웁니다.</td>
    <td width="50%" valign="top"><img src=".github/assets/feature-themes.png" alt="전용 일러스트 코너 장식, 따뜻한 색감의 인터페이스와 테마 스튜디오 진입점을 보여주는 선언적 테마 화면"><br><b>선언적 테마 및 테마 스튜디오</b><br>전용 일러스트, 코너 장식, 글래스 질감을 담은 다양한 테마 팩을 원클릭으로 전환할 수 있으며, 내장 테마 스튜디오에서 색상을 직접 다듬거나 AI로 나만의 스타일을 생성할 수 있습니다.</td>
  </tr>
</table>

- **더 많은 공식 확장 살펴보기**: 확장 마켓에서 **멀티 장부 가계부**(자연어 한 줄 빠른 기록, Excel/CSV 명세서 가져오기, 영수증 일괄 OCR, 예산·지출 정산 리포트)와 **공문서 작성 도우미**(GB/T 9704-2012 공문서 A4 다중 페이지 조판, AI 교정, `.docx` 양방향 가져오기·내보내기)를 오프라인 원클릭으로 설치해 직접 경험해 보세요.
- **모듈형 셀프 호스팅 증분 동기화**: 노트 디렉터리, 워크스페이스 설정, 각 플러그인 데이터를 필요에 따라 선택적으로 동기화할 수 있으며, 동시 편집 시 충돌 사본을 자동 보존해 데이터베이스 파일을 강제로 덮어쓰지 않습니다.
- **데스크톱과 모바일의 매끄러운 연결**: 데스크톱에서는 투명 항상 위 플로팅 창, 부팅 시 자동 실행, 포터블 경로 자동 복구를 제공하며, Android에서는 반응형 모바일 UI로 언제 어디서나 간편하게 확인하고 기록할 수 있습니다.

## 개인정보 보호 및 데이터 주권

Universal Office는 어떠한 텔레메트리 데이터도 수집하거나 전송하지 않으며, 계정 가입도 광고도 없습니다.

- **기본 오프라인 실행**: 일상적인 글쓰기, 전문 검색, 오프라인 확장은 모두 로컬 SQLite에서 완결됩니다.
- **프론트엔드에 키를 저장하지 않음**: 모든 LLM API 키는 운영체제 키체인(Windows 자격 증명 관리자 / macOS 키체인)에 안전하게 보관됩니다.
- **필요할 때만 네트워크 연결 + 종단간 암호화**: 클라우드 LLM을 호출하거나 셀프 호스팅 동기화 서버에 연결하거나 원격 마켓에서 확장을 받을 때만 네트워크를 사용합니다. 동기화는 선택적 `UOE1`(PBKDF2-HMAC-SHA256 + AES-256-GCM) 종단간 암호화를 지원합니다.

## 자주 묻는 질문

<details>
<summary><b>AGPL-3.0 라이선스인데, 개인이나 회사에서 일상 업무용으로 사용하는 데 제한이 있나요?</b></summary>

전혀 없습니다. AGPL-3.0은 **소스코드를 수정해 재배포**하거나, 수정한 버전을 **온라인 네트워크 서비스로 배포해 제3자에게 제공할 때**에만 수정 내용 공개 의무를 요구합니다. 개인이나 사내 업무 환경에서 내려받아 사용하는 데에는 아무런 의무도 따르지 않습니다.

</details>

<details>
<summary><b>Universal Office용으로 개발한 서드파티 확장도 AGPL-3.0을 따라야 하나요?</b></summary>

아니요. 공식 확장 인터페이스 패키지 [`@uoffice/plugin-sdk`](packages/plugin-sdk/LICENSE)는 별도로 **MIT** 라이선스를 따릅니다. 공식 SDK를 기반으로 개발한 독립 서드파티 확장(앱 플러그인 `.uop`, AI 스킬 `SKILL.md`, 외관 테마 팩)은 호스트 라이선스의 영향을 받지 않으며, 오픈소스나 상용 라이선스를 자유롭게 선택할 수 있습니다.

</details>

<details>
<summary><b>Windows SmartScreen이나 macOS에서 "확인되지 않은 개발자 / 손상됨" 경고가 뜨면 어떻게 하나요?</b></summary>

현재 버전에는 상용 코드 서명 인증서와 Apple 공증이 적용되어 있지 않습니다:

- **Windows**: SmartScreen에서 「Windows의 PC 보호」 창이 뜨면 **「추가 정보」 → 「실행」**을 클릭하세요.
- **macOS**: `Universal Office.app`을 「응용 프로그램」 폴더로 옮긴 뒤, 터미널에서 아래 명령을 한 번 실행해 격리 속성을 해제하면 정상적으로 열립니다:
  ```bash
  xattr -cr "/Applications/Universal Office.app"
  ```

모든 릴리스에는 Releases 페이지에 `SHA256SUMS.txt`가 함께 제공되므로 설치 파일의 무결성을 직접 검증할 수 있습니다.

</details>

<details>
<summary><b>Linux는 어떤 배포판을 지원하나요? 구형 배포판에서도 실행할 수 있나요?</b></summary>

현재 Linux 패키지는 **`libwebkit2gtk-4.1-0`**과 **`glibc >= 2.35`**를 필요로 합니다. Ubuntu 22.04+, Debian 12+, Deepin 23, UnionTech UOS V25 및 최신 Kylin 계열 배포판을 지원하며, 구형 UnionTech UOS V20(Debian 10 / `glibc 2.28`) 및 구버전 Kylin V10 SP1은 **지원하지 않습니다**.

</details>

## 커뮤니티 감사

[LINUX DO](https://linux.do/)와 코드, 피드백, 아이디어를 나누어 주신 모든 분들께 감사드립니다.

## 라이선스

이 프로젝트의 본체는 [GNU AGPL-3.0](LICENSE) 라이선스로 공개됩니다.

확장 인터페이스 패키지 [`packages/plugin-sdk`](packages/plugin-sdk/LICENSE)는 별도로 [MIT License](packages/plugin-sdk/LICENSE)를 따릅니다. 공식 SDK를 기반으로 제작한 독립 서드파티 확장(앱 플러그인, AI 스킬, 외관 테마)은 호스트의 AGPL-3.0 제한을 받지 않으며 오픈소스 또는 상용 라이선스를 자유롭게 선택할 수 있습니다.
