# Universal Office

Локально-приоритетное микроядерное рабочее пространство с системой плагинов, встроенным ИИ-агентом и самостоятельной инкрементальной синхронизацией.

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Tauri 2](https://img.shields.io/badge/Tauri-2.x-24C8D8?logo=tauri&logoColor=white)](https://tauri.app/)
[![Rust](https://img.shields.io/badge/Rust-2021-orange?logo=rust&logoColor=white)](https://www.rust-lang.org/)
[![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)

[English](README.md) | [简体中文](README.zh-CN.md) | [日本語](README.ja.md) | [한국어](README.ko.md) | **Русский**

---

## О проекте

Хост-приложение остаётся компактным: оболочка на Tauri 2 (десктоп и мобильная сборка), ядро на Rust (`crates/office-core`) для хранилища, синхронизации, секретов и HTTP-прокси, а также рантайм плагинов, загружающий пакеты `.uop` по протоколу `uplugin://`. Все модули — включая предустановленные Заметки, Учёт расходов и Официальные документы — реализованы через `@uoffice/plugin-sdk` и могут включаться, отключаться и удаляться независимо.

Повседневная работа и полнотекстовый поиск выполняются офлайн поверх локальной SQLite. Сеть требуется только для обращений к облачным LLM API, удалённой синхронизации и (после запуска реестра) загрузки плагинов.

## Возможности

### Оболочка
- Безрамочное окно, вкладки, панель активности с перетаскиванием на Pointer Events, палитра команд (`Ctrl/Cmd+K`) и строка состояния.
- Системный трей, автозапуск (с исправлением пути при переносе портативной сборки), сохранение геометрии окна и запуск без мерцания.
- Темы: светлая, тёплая бумага и тёмная; общие CSS-токены `--uo-*` для плагинов и раздельная настройка шрифтов интерфейса, кода и ответов ИИ.
- Переключение языка хоста (`zh-CN` / `en-US`) без перезапуска; плагины подписываются через `onLocaleChange`.
- Адаптивная мобильная оболочка для сборок Tauri 2 Android.

### Предустановленные плагины
Все три плагина поставляются в монорепозитории и используют стандартный SDK:
- **Заметки (`com.uoffice.notes`)** — редактор чистого Markdown на Tiptap v3 (визуальный режим и исходный код), вложенные папки, теги, оглавление, история версий, callout-блоки, GFM-таблицы, слэш-команды, поиск/замена и опциональное шифрование приватных заметок (PBKDF2 + AES-256-GCM).
- **Учёт расходов Ledger (`com.uoffice.ledger`)** — несколько книг учёта, быстрый ввод, бюджеты, возмещение расходов, аналитика и чтение заметок по выданному разрешению.
- **Официальные документы (`com.uoffice.official-doc`)** — оформление документов по стандарту GB/T 9704-2012, предпросмотр с бланком, проверка и экспорт в `.docx`.

### Встроенный ИИ-рантайм
- Основан на `@mariozechner/pi-agent-core`; SSE-поток проксируется через Rust (`reqwest` + `rustls`).
- Пресеты для OpenAI-совместимых API (DeepSeek, OpenAI, DashScope, Zhipu GLM, Moonshot, SiliconFlow, OpenRouter, Ollama, LM Studio или произвольный URL), Anthropic Messages API и Google Gemini.
- API-ключи и секреты синхронизации хранятся в системном связке ключей (`windows-native` / `apple-native`), а не в хранилище фронтенда.
- Раздельное управление контекстом: прикрепление текущей страницы не зависит от полнотекстового поиска FTS5 по всей базе.
- Карточки ручного подтверждения перед выполнением инструментов уровня `write` и `destructive`; файлы `SKILL.md` из плагинов подгружаются по требованию.
- Встроенные (inline) операции ИИ без сохранения состояния для выделенного текста, ячеек таблиц и изображений — без засорения истории чата.

### Самостоятельная инкрементальная синхронизация
- Трёхстороннее (3-way) сравнение на уровне отдельных заметок и папок вместо синхронизации бинарного файла SQLite.
- Три бэкенда в `crates/office-core/src/sync/`:
  - **Локальная папка** — атомарная запись Markdown + YAML frontmatter (подходит для Syncthing и облачных дисков).
  - **WebDAV**
  - **S3-совместимое хранилище** (подпись SigV4 на чистом Rust, без OpenSSL)
- Опциональное сквозное шифрование (формат `UOE1`: PBKDF2-HMAC-SHA256, 100 000 итераций + AES-256-GCM).
- При одновременном редактировании создаются копии конфликтов вместо тихой перезаписи.

### Система плагинов (`.uop`)
- Стандартный ZIP-архив (`.uop`) с `manifest.json`, `ui/index.js` (опционально `ui/style.css`), `skills/*/SKILL.md` и `assets/`.
- Общий мост `globalThis.__UOFFICE_SHARED__` предоставляет `react`, `react-dom`, `react/jsx-runtime` и `@uoffice/plugin-sdk`, исключая дублирование React.
- Минимальные права в `manifest.json` (`storage:self`, `files:*`, `ai:*`, `net:http:<domain>`, `cross-plugin:<id>:<scope>`).
- CLI без внешних зависимостей (`scripts/uoffice-plugin-cli.mjs`) для создания шаблона, валидации и сборки `.uop` с расчётом SHA-256.

## Структура репозитория

```text
universal-office/
├── apps/universal-office/     # Оболочка Tauri 2 + фронтенд React 19
│   ├── src/                   # UI, рантайм, сторы, i18n, мост IPC
│   └── src-tauri/             # Команды Tauri, uplugin://, трей, Android-проект
├── crates/office-core/        # Ядро Rust: хранилище, FTS5, синхронизация, LLM-прокси, keyring
├── packages/
│   ├── plugin-sdk/            # @uoffice/plugin-sdk, типы, утилиты тестов, схема manifest
│   └── ui-tokens/             # Общие CSS-переменные --uo-*
├── plugins/
│   ├── builtin-notes/         # com.uoffice.notes
│   ├── sample-ledger/         # com.uoffice.ledger
│   └── sample-official-doc/   # com.uoffice.official-doc
├── scripts/
│   └── uoffice-plugin-cli.mjs # CLI: init / validate / pack
├── templates/plugin-starter/  # Стартовый шаблон для внешних плагинов .uop
└── docs/                      # Документация по архитектуре и плагинам (на китайском)
```

## Стек технологий

| Слой | Технологии |
| :--- | :--- |
| Десктоп и мобильная оболочка | Tauri 2, WebView2 / WKWebView / Android WebView |
| Ядро | Rust (2021), `rusqlite` (встроенный SQLite + FTS5), `reqwest` (`rustls`, `socks`), `aes-gcm`, `pbkdf2`, `keyring` |
| Фронтенд | React 19, TypeScript 5.7, Vite 6, Tailwind CSS 4, Zustand 5, Tiptap 3 |
| ИИ-рантайм | `@mariozechner/pi-agent-core`, потоковые протоколы OpenAI / Anthropic / Gemini |
| Формат плагинов | `.uop` (ZIP), ESM + Web API / WASM, JSON Schema Manifest |

## Начало работы

### Требования
- Node.js 20+ и npm
- Rust (stable)
- Зависимости Tauri 2 для вашей ОС: [документация Tauri](https://v2.tauri.app/start/prerequisites/)
- Для Android: Android SDK, NDK, JDK и таргеты Rust `aarch64-linux-android` / `x86_64-linux-android`

### Запуск в режиме разработки

```bash
git clone https://github.com/linyanyuan/universal-office.git
cd universal-office
npm install

# Только предпросмотр веб-интерфейса (с браузерным фолбэком без Tauri IPC)
npm run dev

# Полноценное десктопное приложение с Rust-бэкендом
npm run tauri:dev
```

### Сборка

```bash
# Проверка типов и сборка фронтенда
npm run typecheck
npm run build

# Установщики Tauri для десктопа
npm run tauri:build

# Портативный исполняемый файл Windows (без MSI/NSIS)
cd apps/universal-office && npx tauri build --no-bundle

# Android APK (aarch64, x86_64)
npm run tauri:android:build
```

Примечание: в `.cargo/config.toml` включено выравнивание страниц 16 КБ (`max-page-size=16384`) для совместимости с Android 15+.

### Проверки и тесты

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

## Разработка плагинов

Встроенный CLI создаёт, проверяет и упаковывает плагин `.uop` из `templates/plugin-starter/`:

```bash
# 1. Создание проекта (папка my-plugins/ добавлена в .gitignore)
npm run plugin:init -- my-plugins/kanban --id com.example.kanban --name "Kanban"

# 2. Установка зависимостей и сборка внутри каталога плагина
cd my-plugins/kanban && npm install && npm run typecheck && npm run build && cd ../..

# 3. Проверка manifest, SKILL.md и запрещённых импортов Node.js
npm run plugin:validate -- my-plugins/kanban

# 4. Упаковка в .uop (выводит размер и SHA-256)
npm run plugin:pack -- my-plugins/kanban dist/com.example.kanban-0.1.0.uop
```

Полученный `.uop` устанавливается через **Центр плагинов → Локальный импорт**. Подробное описание `HostContext`, разрешений и особенностей WebView2 (использовать Pointer Events вместо HTML5 `draggable` и `createPortal` для всплывающих слоёв) приведено в [docs/plugin-development-guide.md](docs/plugin-development-guide.md) (на китайском языке).

## Документация

Проектная документация в `docs/` сейчас ведётся на китайском языке:

| Файл | Описание |
| :--- | :--- |
| [docs/prd.md](docs/prd.md) | Требования к продукту |
| [docs/architecture-and-plugin-sdk.md](docs/architecture-and-plugin-sdk.md) | Архитектура микроядра и протокол Plugin SDK |
| [docs/backend-design.md](docs/backend-design.md) | Устройство `office-core` и Tauri 2 IPC |
| [docs/frontend-design.md](docs/frontend-design.md) | Макет, управление состоянием и дизайн-токены |
| [docs/plugin-development-guide.md](docs/plugin-development-guide.md) | Руководство по созданию `.uop`-плагинов |
| [docs/plugin-marketplace-deployment.md](docs/plugin-marketplace-deployment.md) | План статического реестра и раздачи через CDN |

## Статус и планы

Проект находится на ранней стадии разработки (версия в манифестах: `0.1.0`).

- **Реализовано:** оболочка, ядро Rust, локальный SQLite/FTS5, системный keyring, плагины Заметок / Учёта расходов / Официальных документов, рантайм Pi Agent с подтверждением действий, inline ИИ, синхронизация через локальную папку / WebDAV / S3 с опциональным E2EE, локальный импорт `.uop`, конфигурация Android Tauri 2.
- **В планах:**
  - Загрузка удалённого реестра `registry.json`, проверка хешей и подписей Ed25519 (см. [docs/plugin-marketplace-deployment.md](docs/plugin-marketplace-deployment.md)).
  - Автоматические сборки CI и подписанные релизы для Windows, macOS и Android.
  - Публикация `@uoffice/plugin-sdk` и отдельного шаблонного репозитория для сторонних авторов плагинов.

## Участие в разработке

Приветствуются Issue и Pull Request. Перед отправкой PR запустите проверки из раздела [Проверки и тесты](#проверки-и-тесты) и не коммитьте секреты, локальные базы данных и бинарные артефакты сборки.

## Лицензия

Проект распространяется под лицензией [MIT](LICENSE).
