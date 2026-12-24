# Universal Office

Локально-приоритетное микроядерное кроссплатформенное рабочее пространство, объединяющее чистый Markdown-блокнот, магазин расширений трёх типов (Приложения / ИИ-навыки / Темы оформления), встроенного ИИ-копилота и модульную самостоятельную инкрементальную синхронизацию.

[![Latest Release](https://img.shields.io/github/v/release/linyanyuan/universal-office?color=blue)](https://github.com/linyanyuan/universal-office/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/linyanyuan/universal-office/total)](https://github.com/linyanyuan/universal-office/releases)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Tauri 2](https://img.shields.io/badge/Tauri-2.x-24C8D8?logo=tauri&logoColor=white)](https://tauri.app/)
[![Rust 2021](https://img.shields.io/badge/Rust-2021-orange?logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript 5.7](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Platforms](https://img.shields.io/badge/Platforms-Windows%20%7C%20macOS%20%7C%20Linux%20%7C%20Android-2ea44f)](#скачивание-и-установка)

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | **Русский**

---

## О проекте

Universal Office сохраняет оболочку хоста максимально лёгкой: десктопная и мобильная обёртка на Tauri 2, ядро на Rust (`crates/office-core`), отвечающее за хранилище SQLite/FTS5, инкрементальную синхронизацию, системное хранилище ключей ОС и потоковое HTTP-проксирование, а также среда выполнения плагинов, загружающая пакеты `.uop` по протоколу `uplugin://`. Все офисные модули — включая **Заметки (Notes)**, **Учёт расходов (Ledger)** и **Официальные документы (Official Doc)** — созданы на базе `@uoffice/plugin-sdk` и могут включаться, отключаться или удаляться независимо друг от друга.

Основные операции чтения, редактирования и полнотекстового поиска работают полностью офлайн на локальной SQLite. Доступ к сети используется только при обращении к облачным LLM API, синхронизации с удалённым сервером или загрузке пакетов из удалённого Магазина расширений.

## Скачивание и установка

Актуальные установщики, портативные сборки и файлы контрольных сумм доступны на странице **[GitHub Releases (Последний релиз)](https://github.com/linyanyuan/universal-office/releases/latest)**.

| Платформа | Пакет / Артефакт | Примечания |
| :--- | :--- | :--- |
| **Windows (x64)** | `*_x64-setup.exe` / `*_x64_en-US.msi` | Стандартные десктопные установщики (NSIS / MSI) |
| **Windows Portable (x64)** | `*_x64-portable.exe` | Портативный однофайловый исполняемый файл, установка не требуется |
| **macOS (Apple Silicon)** | `*_aarch64.dmg` | Нативная сборка для Mac с чипами M1 / M2 / M3 / M4 |
| **macOS (Intel)** | `*_x64.dmg` | Сборка для Mac на базе Intel x86_64 |
| **Linux (x64)** | `*_amd64.deb` / `*.x86_64.rpm` / `*_amd64.AppImage` | Ubuntu 22.04+, Debian 12+, Deepin 23, UOS V25, новые версии Kylin |
| **Linux (ARM64)** | `*_arm64.deb` / `*.aarch64.rpm` / `*_aarch64.AppImage` | Дистрибутивы Linux ARM64 с `glibc >= 2.35` и WebKitGTK 4.1 |
| **Android** | `*-arm64.apk` / `*-universal.apk` / `*-x86_64.apk` | Выбирайте `arm64` для большинства смартфонов; `x86_64` для эмуляторов |
| **Контрольные суммы** | `SHA256SUMS.txt` | Проверка целостности всех загруженных артефактов релиза |

<details>
<summary><strong>Советы по первому запуску и совместимость платформ (прочтите перед установкой)</strong></summary>

- **Чистый первый запуск**: при свежей установке изначально включён только основной встроенный плагин **Заметки (Notes)**. Откройте **Магазин расширений (Extensions Marketplace)** (в нижней части левой боковой панели), чтобы в один клик офлайн установить официальные пакеты **Учёт расходов (Ledger)** и **Официальные документы (Official Doc)**.
- **Windows SmartScreen**: на данный момент релизы не подписаны коммерческими сертификатами подписи кода. Если SmartScreen показывает сообщение *«Система Windows защитила ваш компьютер»*, нажмите **Подробнее → Выполнить в любом случае**.
- **macOS Gatekeeper (неподписанное приложение)**: после перетаскивания `Universal Office.app` в `/Applications` выполните один раз в Терминале следующую команду, чтобы снять атрибут карантина:
  ```bash
  xattr -cr "/Applications/Universal Office.app"
  ```
- **Совместимость с Linux**: приложение построено на Tauri 2 и требует **`libwebkit2gtk-4.1-0`** и **`glibc >= 2.35`** (поддерживаются Ubuntu 22.04+, Debian 12+, Deepin 23, UOS V25 и новые выпуски Kylin). **НЕ поддерживается на UOS V20 (Debian 10 / glibc 2.28) и устаревшей Kylin V10 SP1** — поддержка устаревших локальных дистрибутивов Linux через отдельную оболочку Electron уже запланирована в дорожной карте.
- **Android**: разрешите установку приложений из неизвестных источников. На мобильных устройствах для работы с ИИ-провайдерами используется режим API-ключей (прозрачные окна-оверлеи рабочего стола и локальные CLI-прокси доступны только на десктопе).

</details>

## Возможности (`v0.3.0`)

### Микроядерная оболочка хоста
- **Безрамочное многовкладочное рабочее пространство**: панель активности с изменением порядка перетаскиванием (Pointer Events), единый реестр горячих клавиш (`Ctrl+Tab` для переключения вкладок, `Ctrl+W` для закрытия вкладки, `Ctrl/Cmd+K` для палитры команд), адаптивное радиальное кольцо быстрых действий и строка состояния.
- **Интеграция с рабочим столом**: системный трей, автозапуск с автоматическим исправлением пути при перемещении портативного исполняемого файла, сохранение геометрии окна и запуск без мерцания.
- **Прозрачные окна поверх всех окон (`ui:overlay-window`)**: нативная поддержка безрамочных прозрачных окон-оверлеев для десктопных виджетов и служебных плагинов.
- **Двуязычный интерфейс и мобильная оболочка**: переключение языка `zh-CN` / `en-US` на лету (передаётся плагинам через `onLocaleChange`), а также адаптивная оболочка Tauri 2 Android с выравниванием страниц памяти 16 КБ для совместимости с Android 15+.

### Основные встроенные и официальные офлайн-расширения
- **Заметки (`com.uoffice.notes`, базовый встроенный плагин)** — чистый Markdown-редактор на базе Tiptap v3 с переключением без потерь между WYSIWYG и исходным кодом, многовкладочное редактирование с разделением экрана (split-pane), перетаскивание вкладок и контекстное меню, вложенные папки с каскадным удалением в корзину и восстановлением, теги, оглавление, история версий, callout-блоки, GFM-таблицы, слэш-команды, поиск и замена, открытие и обратная запись через внешний редактор, а также шифрование приватных заметок (PBKDF2 + AES-256-GCM).
- **Учёт расходов (`com.uoffice.ledger`, официальный офлайн-пакет в Магазине)** — ведение доходов и расходов в нескольких книгах учёта, быстрый ввод на естественном языке, импорт выписок `.xlsx` и GBK CSV на чистом JS, пакетное OCR-распознавание чеков, бюджеты, процессы возмещения расходов, аналитика и авторизованное межплагинное чтение данных из Заметок.
- **Официальные документы (`com.uoffice.official-doc`, официальный офлайн-пакет в Магазине)** — оформление китайских официальных документов по стандарту GB/T 9704-2012 с вёрсткой в один клик, многостраничной разметкой A4 и пагинацией, 4 независимыми переменными шрифтов, предпросмотром с красной шапкой бланка, ИИ-вычиткой, импортом/экспортом `.docx` и загрузкой справочных материалов из нескольких источников.
- **Примеры плагинов в репозитории** — включают `plugins/sample-pomodoro` (`com.uoffice.pomodoro`, локальный таймер Помодоро с ИИ-инструментами и навыками) и `plugins/sample-theme-bamboo` (`com.uoffice.theme.bamboo-paper`, декларативный пакет темы для защиты зрения) в качестве эталонных реализаций.

### Магазин расширений (3 типа) и Студия тем
- **Приложения (`kind: "plugin"`)** — стандартные пакеты `.uop` (ZIP), загружаемые через `uplugin://` и разделяющие единый экземпляр React/SDK хоста (`globalThis.__UOFFICE_SHARED__`) в рамках минимально необходимых прав манифеста (`storage:self`, `files:*`, `ai:*`, `ui:overlay-window`, `net:http:<domain>`, `cross-plugin:<id>:<scope>`).
- **ИИ-навыки (`kind: "skill"`)** — пакеты навыков без скриптов на чистом Markdown (`SKILL.md`), подключаемые к общему пулу навыков ИИ-копилота с прогрессивным раскрытием, явным прикреплением в поле ввода через `@` / `/` и индивидуальными переключателями для каждого навыка.
- **Пакеты тем (`kind: "theme"`) и Студия тем** — декларативные пакеты тем с поддержкой пользовательских фоновых иллюстраций, угловых декоративных элементов и «стеклянных» поверхностей; работают в связке с Галереей оформления и Студией тем со свободным холстом, оснащённой ИИ-генерацией цветовых палитр и SVG-иконок.
- **Конвейер распространения и модерации** — загрузка из удалённого реестра с проверкой целостности SHA-256, локальный импорт `.uop` / `SKILL.md` / каталогов, горячая перезагрузка для разработчиков, шлюз отправки заявок от сообщества и рабочий процесс модерации.

### Встроенный ИИ-копилот и встроенный (Inline) ИИ
- **Среда выполнения Pi Agent (`@mariozechner/pi-agent-core`)** — потоковый SSE через Rust-прокси (`reqwest` + `rustls`), поддерживающий OpenAI-совместимые эндпоинты (DeepSeek, OpenAI, DashScope, Zhipu GLM, Moonshot, SiliconFlow, OpenRouter или пользовательские URL), Anthropic Messages и Google Gemini.
- **Локальные LLM и BYOS CLI-прокси** — автоматическое обнаружение локальных экземпляров Ollama / LM Studio, а также бесключевой нативный CLI-прокси по подписке (BYOS), переиспользующий локально установленные **Claude Code**, **Codex** или **Gemini CLI**.
- **Безопасность и ортогональный контекст** — API-секреты хранятся в системном хранилище ключей ОС (`windows-native` / `apple-native`), а не в хранилище фронтенда; контекст активной страницы и полнотекстовый поиск FTS5 по всему хранилищу переключаются независимо; вызовы инструментов категории `write` и `destructive` требуют явного подтверждения через карточки подтверждения.
- **Мультимодальный Inline-ИИ без сохранения состояния** — мгновенный запуск ИИ-действий непосредственно над выделенным текстом, диапазонами таблиц и изображениями без засорения истории основного чата.

### Модульная самостоятельная инкрементальная синхронизация
- **Три бэкенда (`crates/office-core/src/sync/`)** — трёхсторонняя (3-way) синхронизация на уровне сущностей (без прямого копирования бинарного файла `.db`) для:
  - **Локальная папка**: атомарная запись человекочитаемого Markdown + YAML frontmatter (совместимо с Syncthing и облачными дисками).
  - **WebDAV**
  - **S3-совместимое объектное хранилище** (подпись SigV4 на чистом Rust, без зависимости от OpenSSL).
- **Модульные области и опциональное сквозное шифрование (E2EE)** — независимая синхронизация Заметок и папок, профиля рабочего пространства и слияние данных KV/L2 для каждого плагина; опциональное сквозное шифрование (`UOE1`: PBKDF2-HMAC-SHA256 + AES-256-GCM), включая шифрование ИИ-секретов; сверка установленных расширений между устройствами и сохранение одновременных правок в виде копий конфликта.

## Структура репозитория

```text
universal-office/
├── .github/
│   ├── release-notes/             # Версионированные заметки о релизах GitHub (например, v0.3.0.md)
│   └── workflows/release.yml      # Мультиплатформенный CI/CD-конвейер выпуска релизов
├── apps/universal-office/         # Оболочка Tauri 2 + фронтенд React 19
│   ├── src/                       # UI оболочки, рантайм плагинов, ИИ-копилот, Студия тем, сторы, i18n
│   └── src-tauri/                 # Команды Tauri, uplugin://, окна-оверлеи, трей, сборка Android
├── crates/office-core/            # Ядро Rust: SQLite/FTS5, синхронизация, LLM/CLI-прокси, keyring, плагины
├── packages/
│   ├── plugin-sdk/                # @uoffice/plugin-sdk, типы, утилиты тестирования, схема manifest
│   └── ui-tokens/                 # Общие CSS-переменные дизайна --uo-*
├── plugins/
│   ├── builtin-notes/             # com.uoffice.notes (базовый встроенный плагин)
│   ├── sample-ledger/             # com.uoffice.ledger (официальный офлайн-пакет)
│   ├── sample-official-doc/       # com.uoffice.official-doc (официальный офлайн-пакет)
│   ├── sample-pomodoro/           # com.uoffice.pomodoro (эталонный плагин-приложение)
│   └── sample-theme-bamboo/       # com.uoffice.theme.bamboo-paper (эталонный пакет темы)
├── registry/                      # Индекс реестра Магазина расширений, скрипты и Worker-шлюз
├── scripts/
│   └── uoffice-plugin-cli.mjs     # CLI без внешних зависимостей: init / validate / pack
├── templates/plugin-starter/      # Стартовый шаблон для внешних плагинов .uop
├── docs/                          # Документация по архитектуре, дизайну и плагинам (на китайском)
└── CHANGELOG.md                   # Журнал изменений релизов
```

## Стек технологий

| Слой | Технологии |
| :--- | :--- |
| Десктоп и мобильная оболочка | Tauri 2, WebView2 (Windows) / WKWebView (macOS) / WebKitGTK 4.1 (Linux) / Android WebView |
| Основной бэкенд | Rust (2021), `rusqlite` (встроенный SQLite + FTS5), `reqwest` (`rustls`, `socks`), `aes-gcm`, `pbkdf2`, `keyring` |
| Фронтенд | React 19, TypeScript 5.7, Vite 6, Tailwind CSS 4, Zustand 5, Tiptap 3 |
| ИИ-рантайм | `@mariozechner/pi-agent-core`, потоковый SSE OpenAI / Anthropic / Gemini + BYOS CLI-прокси |
| Упаковка расширений | `.uop` (ZIP), `SKILL.md` (Markdown), декларативный `theme/*.json`, ESM + Web API / WASM |

## Начало работы

### Требования
- Node.js 20+ и npm
- Инструментарий Rust (stable)
- Зависимости платформы для Tauri 2: см. [руководство по требованиям Tauri](https://v2.tauri.app/start/prerequisites/) (для Linux требуются `libwebkit2gtk-4.1-dev` и `glibc >= 2.35`)
- Для сборок Android: Android SDK, NDK, Java JDK 21 и таргеты Rust `aarch64-linux-android` / `x86_64-linux-android`

### Запуск в режиме разработки

```bash
git clone https://github.com/linyanyuan/universal-office.git
cd universal-office
npm install

# Предпросмотр только веб-интерфейса (использует браузерный фолбэк при недоступности Tauri IPC)
npm run dev

# Полноценное десктопное приложение с Rust-бэкендом
npm run tauri:dev
```

### Сборка

```bash
# Проверка типов и сборка фронтенд-ресурсов
npm run typecheck
npm run build

# Десктопные установщики Tauri (MSI/NSIS, DMG, DEB/RPM/AppImage)
npm run tauri:build

# Портативный однофайловый исполняемый файл Windows (без пакета MSI/NSIS)
cd apps/universal-office && npx tauri build --no-bundle

# Android APK (aarch64, x86_64)
npm run tauri:android:build
```

Примечание: файл `.cargo/config.toml` включает выравнивание страниц памяти 16 КБ (`max-page-size=16384`) для совместимости с Android 15+.

### Проверки и тесты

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

## Разработка плагинов

Используйте CLI без внешних зависимостей в `scripts/uoffice-plugin-cli.mjs` для создания шаблона, валидации и упаковки плагина `.uop` из `templates/plugin-starter/`:

```bash
# 1. Создание структуры проекта (каталог my-plugins/ игнорируется в .gitignore)
npm run plugin:init -- my-plugins/kanban --id com.example.kanban --name "Kanban"

# 2. Установка зависимостей и сборка внутри каталога плагина
cd my-plugins/kanban && npm install && npm run typecheck && npm run build && cd ../..

# 3. Валидация manifest, frontmatter в SKILL.md и проверка запрещённых импортов Node.js
npm run plugin:validate -- my-plugins/kanban

# 4. Упаковка в архив .uop (выводит размер бандла и SHA-256)
npm run plugin:pack -- my-plugins/kanban dist/com.example.kanban-0.1.0.uop
```

Установите полученный архив `.uop`, отдельный файл `SKILL.md` или локальный каталог плагина через **Магазин расширений → Локальный импорт** (с поддержкой горячей перезагрузки для разработчиков). Полное описание `HostContext` API, модели разрешений и лучших практик для WebView2 (таких как использование Pointer Events вместо HTML5 `draggable` и рендеринг всплывающих элементов через `createPortal`) см. в [docs/plugin-development-guide.md](docs/plugin-development-guide.md) (на китайском языке).

## Документация

Проектная и инженерная документация в каталоге `docs/` написана на китайском языке:

| Документ | Описание |
| :--- | :--- |
| [CHANGELOG.md](CHANGELOG.md) | История версий и ключевые изменения `v0.3.0` |
| [docs/prd.md](docs/prd.md) | Документ с требованиями к продукту (PRD) |
| [docs/architecture-and-plugin-sdk.md](docs/architecture-and-plugin-sdk.md) | Архитектура микроядра и протокол Plugin SDK |
| [docs/backend-design.md](docs/backend-design.md) | Устройство Rust `office-core` и Tauri 2 IPC |
| [docs/frontend-design.md](docs/frontend-design.md) | Компоновка рабочего стола, управление состоянием и дизайн-токены |
| [docs/plugin-development-guide.md](docs/plugin-development-guide.md) | Пошаговое руководство по разработке `.uop`-плагинов |
| [docs/theme-plugin-and-marketplace-taxonomy-design.md](docs/theme-plugin-and-marketplace-taxonomy-design.md) | Классификация 3 типов в Магазине и спецификация декларативных пакетов тем |
| [docs/plugin-marketplace-deployment.md](docs/plugin-marketplace-deployment.md) | Статический индекс реестра, проверка SHA-256 и конвейер отправки/модерации |
| [docs/ai-plugin-prompt-template.md](docs/ai-plugin-prompt-template.md) | Шаблон промпта для генерации плагинов с помощью ИИ |

## Статус и дорожная карта

**Текущий релиз:** **`v0.3.0`** — первый публичный мультиплатформенный выпуск (см. [CHANGELOG.md](CHANGELOG.md)).

- **Выпущено в `v0.3.0`:** микроядерная десктопная и Android-оболочка, чистый первый запуск с Заметками + офлайн-пакетами Учёта расходов и Официальных документов в Магазине, Магазин расширений 3 типов (Приложения / ИИ-навыки / Пакеты тем) и Студия тем, прозрачные десктопные оверлеи (`ui:overlay-window`), ИИ-копилот на Pi Agent с обнаружением локальных LLM и BYOS CLI-прокси, мультимодальный Inline-ИИ без сохранения состояния, модульная самостоятельная инкрементальная синхронизация (Локальная папка / WebDAV / S3 + опциональное E2EE `UOE1`) и автоматизированные 4-платформенные релизы в GitHub Actions.
- **В планах:**
  - Специальная сборка оболочки на Electron для устаревших дистрибутивов Linux (**UOS V20 / Debian 10 / `glibc 2.28`** и **устаревшая Kylin V10 SP1**).
  - Поддержка платформы iOS.
  - Коммерческие сертификаты подписи кода для десктопа (Windows Authenticode и нотаризация Apple).
  - Публикация `@uoffice/plugin-sdk` в npm и отдельный стартовый репозиторий-шаблон для сторонних авторов плагинов.

## Участие в разработке

Приветствуются Issue и Pull Request. Перед открытием PR выполните проверки TypeScript, сборку Vite и проверки Rust из раздела [Проверки и тесты](#проверки-и-тесты) и не коммитьте секреты, локальные базы данных или собранные бинарные файлы.

## Лицензия

Выпускается под лицензией [MIT License](LICENSE).
