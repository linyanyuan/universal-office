# 主题包规范（`kind: "theme"`）与市场分类重命名设计方案

> 状态：**P0–P2 已落地（Schema 对齐、扩展市场/应用重命名、`kind: "theme"` 全链路已实现；P3 R2 包体分离待后续演进）**  
> 关联文档：[architecture-and-plugin-sdk.md](./architecture-and-plugin-sdk.md) · [plugin-marketplace-deployment.md](./plugin-marketplace-deployment.md) · [frontend-design.md](./frontend-design.md)

---

## 1. 背景与设计目标

随着 Universal Office 从「功能插件」演进为同时分发「功能插件 + AI 技能」并进一步支持「外观主题 / 字体 / 模板 / 连接器」，现行设计出现两处明显约束：

1. **主题仍硬编码在宿主**：明/暗模式、暖纸护眼（`eyecare`）与 5 套强调色写死在 `packages/ui-tokens/src/tokens.css` 与 `apps/universal-office/src/styles/globals.css`，SDK 与投稿网关仅允许 `kind: "plugin" | "skill"`。
2. **市场命名同名嵌套**：总入口叫「插件中心与市场 / 插件与技能市场」，而它下面的平级子类又叫「插件」和「AI 技能」，后续再新增「主题」「模板」「连接器」会持续失衡。

本方案坚持一条核心原则：**底层架构继续保持「一切皆插件（统一 `.uop` 包、SHA-256 校验、签名与审核管线）」，上层产品文案按用户心智清晰分层。**

---

## 2. `kind: "theme"` 外观主题包规范

### 2.1 定位与安全边界（零脚本纯声明式）

参考 `kind: "skill"` 的安全模型，`kind: "theme"` 定位为**纯声明式 Token 包**：

- **零可执行代码**：严禁包含 `ui/` 目录以及任何 `.js`、`.mjs`、`.cjs`、`.ts`、`.tsx`、`.wasm` 文件；不允许 `entry.module` / `entry.style`。
- **零任意 CSS 注入**：不允许作者直接提供原始 `.css` 覆盖宿主选择器（避免破坏布局、隐藏安全确认按钮或触发 `url()` 外链请求）；仅允许提交受 Schema 严格校验的语义 JSON 色板，由宿主编译器生成受控 `<style data-uo-active-theme="...">`。
- **零权限默认运行**：主题包默认 `permissions: []`；低风险主题投稿在通过 CI 校验后可走自动合并通道。
- **不越权覆写铁律**：
  - 严禁覆写宿主 3 个软件级字体槽位偏好（`--uo-font-ui` / `--uo-font-mono` / `--uo-font-reply` 仍由用户掌控）。
  - 严禁覆写公文排版专用字体 `--uo-font-serif` 与公文红头标准红 `--uo-official-red`。
  - 严禁覆写字号、圆角体系、布局宽度与 `z-index`。

### 2.2 标准 `.uop` 包目录结构

```text
my-theme/
├── manifest.json            # 必填：kind: "theme" + contributes.themes[]
├── theme/
│   ├── light.json           # 可选（light/dark 至少提供一个）
│   └── dark.json            # 可选
├── assets/
│   ├── icon.svg             # 推荐：48×48 无底框矢量图标（复用 SVG XSS 校验）
│   ├── preview-light.png    # 可选：市场详情页预览图（≤512 KB）
│   └── preview-dark.png     # 可选
├── README.md                # 可选
└── LICENSE                  # 可选
```

### 2.3 Manifest 契约与 `manifest.schema.json` 对齐

> 顺带修正当前 Schema 漂移：`packages/plugin-sdk/manifest.schema.json` 目前缺失 `kind` 字段，且 `category` 枚举仍含旧值 `思维工具`、缺少 `开发辅助` 与技能分类。

`manifest.json` 示例：

```json
{
  "$schema": "https://universal-office.dev/schemas/plugin-manifest.v1.json",
  "schemaVersion": 1,
  "kind": "theme",
  "id": "com.example.theme.bamboo-paper",
  "name": "竹笺护眼",
  "version": "1.0.0",
  "minHostVersion": "0.2.23",
  "description": "低饱和青竹墨色办公主题，兼顾日间护眼阅读与夜间低眩光写作。",
  "icon": "assets/icon.svg",
  "category": "浅色护眼",
  "platforms": ["windows", "macos", "android"],
  "contributes": {
    "themes": [
      {
        "id": "bamboo-paper",
        "label": "竹笺护眼",
        "labelEn": "Bamboo Paper",
        "modes": {
          "light": "theme/light.json",
          "dark": "theme/dark.json"
        },
        "previewSwatches": ["#F3F5F0", "#FAFBF8", "#2B6B58", "#1F2925"]
      }
    ]
  },
  "permissions": []
}
```

SDK 类型扩展建议（`packages/plugin-sdk/src/index.ts`）：

```ts
export type PluginKind = "plugin" | "skill" | "theme";

export const THEME_CATEGORIES = [
  "极简中性",
  "浅色护眼",
  "深色极客",
  "品牌配色",
  "高对比度",
  "季节插画",
] as const;

export interface PluginManifestTheme {
  id: string;
  label: string;
  labelEn?: string;
  modes: {
    light?: string; // relative path to JSON inside theme/
    dark?: string;
  };
  previewSwatches?: string[]; // 2..5 hex swatches for UI card preview
}
```

> 一个主题包允许在 `contributes.themes` 中打包 1 个或多个成套变体（如「晨雾 / 暮色」），单文件包上限建议 `2 MB`（无字体时通常 `< 20 KB`；若未来附带 `.woff2` 字体资源则放宽至 `10 MB` 并仅注册进字体下拉，不强制激活）。

### 2.4 双层 Token JSON 规范与白名单编译

宿主当前同时使用两套变量层：
- **语义变量层**：`packages/ui-tokens/src/tokens.css` 的 `--uo-*`
- **Tailwind `@theme` 变量层**：`apps/universal-office/src/styles/globals.css` 的 `--color-light-*` / `--color-dark-*` / `--color-office-blue*`

主题作者**只需填写一套极简语义色板 JSON**，宿主编译器自动派生并同步写入两层变量，避免维护重复两份颜色：

```json
{
  "$schema": "https://universal-office.dev/schemas/theme-palette.v1.json",
  "mode": "light",
  "colors": {
    "bgApp": "#F3F5F0",
    "bgSurface": "#FAFBF8",
    "bgSubtle": "#F1F4EE",
    "bgMuted": "#E7ECE3",
    "bgHigh": "#DCE3D6",
    "bgHighest": "#CFD8C7",
    "border": "#D2DACB",
    "textPrimary": "#1F2925",
    "textSecondary": "#4D5C55",
    "textMuted": "#6B7A72",
    "accent": "#2B6B58",
    "accentSoft": "#3E8570",
    "accentContainer": "#E2F1EC",
    "onAccentContainer": "#164235",
    "success": "#12883E",
    "warning": "#B36205",
    "error": "#BA1A1A"
  }
}
```

| 语义字段（JSON） | 自动写入 `--uo-*`（`tokens.css`） | 自动派生 Tailwind Token（`globals.css`） | 必填 |
| :--- | :--- | :--- | :---: |
| `bgApp` | `--uo-bg-app` | `--color-{mode}-background` | 是 |
| `bgSurface` | `--uo-bg-surface`, `--uo-bg-elevated` | `--color-{mode}-surface`, `--color-{mode}-surface-container-lowest` | 是 |
| `bgSubtle` | `--uo-bg-subtle` | `--color-{mode}-surface-container-low` | 是 |
| `bgMuted` | `--uo-bg-muted` | `--color-{mode}-surface-container` | 是 |
| `bgHigh` / `bgHighest` | — | `--color-{mode}-surface-container-high` / `-highest` | 可选（自动按亮度插值） |
| `border` | `--uo-border` | `--color-{mode}-outline-variant` | 是 |
| `textPrimary` | `--uo-text-primary` | `--color-{mode}-on-background`, `--color-{mode}-on-surface` | 是 |
| `textSecondary` | `--uo-text-secondary` | `--color-{mode}-on-surface-variant` | 是 |
| `textMuted` | `--uo-text-muted` | `--color-{mode}-outline` | 是 |
| `accent` | `--uo-accent` | `--color-office-blue`, `--color-{mode}-primary`, `--color-{mode}-primary-container` | 是 |
| `accentSoft` | `--uo-accent-soft` | `--color-office-blue-soft` | 可选 |
| `accentContainer` / `onAccentContainer` | — | `--color-{mode}-secondary-container` / `--color-{mode}-on-secondary-container` | 可选 |
| `success` / `warning` / `error` | `--uo-success` / `--uo-warning` / `--uo-error` | `--color-{mode}-success` / `-warning` / `-error` | 可选 |

**严格校验规则**：
- 仅接受 `#RGB`、`#RRGGBB`、`#RRGGBBAA`、`rgb()/rgba()`、`hsl()/hsla()`、`oklch()` 字面量；拒绝 `url()`、`var()`、`;`、`{`、`}`、`/*` 等任何表达式或注入字符。
- `mode` 必须与 `contributes.themes[].modes` 对应键（`light` / `dark`）一致。
- 只提供单模式（如纯深色主题）时，用户切到另一模式自动回退宿主默认色板（并在主题卡片标注「仅深色」/「仅浅色」）。
- **可访问性警告**：`textPrimary` vs `bgSurface` WCAG 对比度 `< 4.5:1`、`textSecondary` vs `bgSurface` `< 3:1` 时输出警告（不硬拦截高风格创意主题，但提示审核者与作者）。

### 2.5 零闪启动、优先级与生命周期

```mermaid
flowchart LR
    Install["安装 theme .uop"] --> Enable["设置页或详情抽屉点击「应用主题」"]
    Enable --> Compile["宿主校验并编译为受控 CSS 变量字典"]
    Compile --> Style["注入 <style data-uo-active-theme='id'>"]
    Compile --> Persist["主存 SQLite KV preferences.v1 + 镜像 localStorage"]
    Persist --> Boot["下次启动 boot-theme.js 首帧直接铺底色与关键变量"]
    Uninstall["卸载 / 停用 / 损坏"] --> Fallback["移除 <style> 并回退内置默认 paper / dark"]
```

- **覆盖优先级**：`自定义激活主题` > `内置浅色色盘 (paper/eyecare)` / `内置深色`；默认情况下主题包接管 `accent`，同时在「设置 → 外观」保留「恢复默认内置外观」一键出口以及「保留我的强调色」可选开关（默认关）。
- **零闪烁启动契约**：在 `AppPreferences` 增加可选字段：
  - `activeThemeRef: { pluginId: string; themeId: string } | null`
  - `uoffice:preferences_mirror_v1` 额外缓存编译后的轻量 `bootThemeVars: { light?: Record<string, string>; dark?: Record<string, string> }`（体积约 `1 KB`）。
  - `apps/universal-office/public/boot-theme.js` 在首帧同步应用 `bootThemeVars` 与 `bgApp`，保持 Windows `visible: false` 零黑边零白闪启动体验。
- **插件兼容与移动端**：所有内置与社区插件已约定消费 `--uo-*` 与 `light-*`/`dark-*` Token，主题切换实时生效且无需修改插件代码；Android 移动端共享同一套 `settingsStore` 与 `<style>` 注入链路。

### 2.6 全链路改造面清单

| 层级 | 文件 | 改动摘要 |
| :--- | :--- | :--- |
| **SDK / Schema** | `packages/plugin-sdk/src/index.ts`, `manifest.schema.json` | 扩展 `PluginKind` 含 `"theme"`，增加 `THEME_CATEGORIES` 与 `contributes.themes`；顺带补齐缺失的 `kind` 与更新后的 `category` 枚举 |
| **CLI 校验打包** | `scripts/uoffice-plugin-cli.mjs` | `VALID_KINDS` 增加 `"theme"`；校验零脚本/禁 `ui/`、`theme/*.json` 白名单色值与对比度警告；打包 `theme/` 与 `assets/` |
| **Rust 内核** | `crates/office-core/src/plugin_mgr.rs`, `plugin_publish.rs` | `is_theme_only()` 判定、解包与发布预检禁止脚本与 `ui/`、放行 `theme/*.json` 并校验大小与色值格式；新增读取主题 JSON 辅助方法 |
| **宿主前端** | `src/runtime/themeLoader.ts`（新）, `src/stores/settingsStore.ts`, `src/stores/pluginStore.ts`, `public/boot-theme.js` | 白名单编译器、`<style data-uo-active-theme>` 生命周期、`activeThemeRef` 持久化/回退、首帧零闪镜像；`pluginStore` 中 `theme` 不进活动栏拖拽排序 |
| **UI 界面** | `AppearanceSettingsSection.tsx`, `PluginCard.tsx`, `PluginDetailDrawer.tsx`, `PublishPluginModal.tsx`, `PluginCenter.tsx` | 外观页新增「已安装主题」卡片网格与预览色块；市场支持「外观主题」筛选与色板预览卡；发布向导支持 `theme` 分类与无代码预检提示 |
| **网关与 CI** | `registry/worker/src/index.js`, `registry/scripts/{verify-submission,audit-pr,build-registry}.mjs` | `ALLOWED_KINDS` 增加 `"theme"`；`extractPrMeta` 与 `prTitle` 支持 `feat(theme):`；`audit-pr.mjs` 按零脚本低风险规则校验色板 JSON 并支持自动合并 |

---

## 3. 市场重命名与分类体系方案

### 3.1 命名原则（解决「插件市场 → 插件」同名嵌套）

参考 VS Code `Extensions` 与 Raycast `Store`，统一区隔「底层技术概念」与「产品导航概念」：

- **底层协议保持不变**：继续叫 `.uop` 插件包（微内核一切皆插件）。
- **用户可见总入口**：由「插件中心与市场 / 插件与技能市场」升级为 **「扩展市场」**（英文 `Extensions`）。
- **平级导航类型（不再出现“总名 = 子名”）**：

| `manifest.kind` | 中文侧栏导航 | 中文卡片徽章 | 英文导航 | 英文徽章 | 现状 |
| :--- | :--- | :--- | :--- | :--- | :--- |
| *(全部视图)* | 全部 | — | All | — | 已存在 |
| `"plugin"`（缺省） | **应用** | **应用** | Apps | App | 已在 P0 落地 |
| `"skill"` | **AI 技能** | AI 技能 | AI Skills | AI Skill | 已存在 |
| `"theme"` *(新增)* | **外观主题** | 主题 | Themes | Theme | 待 P1/P2 落地 |
| *(未来预留)* `"template"` | 模板 | 模板 | Templates | Template | 预留 |
| *(未来预留)* `"font"` | 字体包 | 字体 | Fonts | Font | 预留 |
| *(未来预留)* `"connector"` | 连接器 | 连接器 | Connectors | Connector | 预留 |

> **说明**：采用「扩展市场 → 全部 / 应用 / AI 技能 / 外观主题」后，未来每增加一种声明式资源，只需新增一个平级一级项，**永远不再需要修改总标题文案**。

### 3.2 现有用户可见文案精确映射表

> **兼容性红线**：所有内部 i18n key（如 `marketplace.*`）、路由 ID、SQLite KV 键名、`.uop` 扩展名、GitHub 仓库名 `universal-office-registry` 和 Worker URL 路径**均保持不变**，避免破坏本地数据、历史对话或外部脚本。

| 文件 / i18n Key | 现行文案（zh-CN / en-US） | 建议新文案（zh-CN / en-US） |
| :--- | :--- | :--- |
| `rail.pluginMarket` | 插件中心与市场 / Plugin Center & Marketplace | 扩展中心与市场 / Extensions & Store |
| `statusbar.marketplace` | 插件市场 / Marketplace | 扩展市场 / Extensions |
| `commandPalette.openMarketplace` | 打开插件中心与市场 / Open Plugin Center & Marketplace | 打开扩展中心与市场 / Open Extensions & Store |
| `app.pluginDisabledDesc` | ...在插件中心重新启用... / ...in the Plugin Center... | ...在扩展中心重新启用... / ...in Extensions... |
| `app.goToMarketplace` | 前往插件中心 / Open Plugin Center | 前往扩展中心 / Open Extensions |
| `marketplace.title` | 插件中心与市场 / Plugin Center & Marketplace | 扩展中心与市场 / Extensions & Store |
| `PluginCenter.tsx:818,836` *(硬编码)* | 插件与技能市场 / Plugins & Skills | 扩展市场 / Extensions *(改走 `t("marketplace.title")`)* |
| `marketplace.navPlugins` | 插件 / Plugins | 功能插件 / Plugins |
| `marketplace.sectionPlugins` | 应用插件 / Plugins | 功能插件 / Plugins |
| `marketplace.pluginBadge` | 应用插件 / Plugin | 功能插件 / Plugin |
| `marketplace.headingAll` | 全部插件与 AI 技能 / All Plugins & AI Skills | 全部扩展 / All Extensions |
| `marketplace.installedTabPlugins` | 插件 / Plugins | 功能插件 / Plugins |
| `marketplace.installedEmptyPlugins` | 暂未安装任何应用插件 | 暂未安装任何功能插件 |
| `marketplace.navAllPlugins` | 全部插件 / All Plugins | 全部功能插件 / All Plugins |
| `marketplace.viewAllPlugins` | 查看全部插件 | 查看全部功能插件 |
| `marketplace.sourcesTitle` | 插件市场源管理 | 扩展市场源管理 |
| `marketplace.publishCta` | 发布插件 / 技能 | 发布扩展 |
| `marketplace.searchPlaceholderV2` | 搜索插件、AI 技能或能力关键词... | 搜索功能插件、AI 技能、主题或关键词... |
| `marketplace.publishCardTitle` | 一键打包并发布到官方插件市场 | 一键打包并发布到官方扩展市场 |
| `marketplace.publishPhaseCreatePr` | 自动发起官方插件市场审核 PR | 自动发起官方扩展市场审核 PR |
| `marketplace.androidImportUnsupported` | ...请在插件市场直接安装... | ...请在扩展市场直接安装... |
| `marketplace.uninstallConfirmKeep` | ...可随时在插件市场重新安装... | ...可随时在扩展市场重新安装... |
| `marketplace.toastUninstalled` | ...可随时在插件市场重新安装... | ...可随时在扩展市场重新安装... |
| `mobile.myRowMarketTitle` | 插件中心与市场 / Plugin Center & Market | 扩展中心与市场 / Extensions & Store |
| `mobile.myRowMarketDesc` | 管理办公插件与技能扩展 | 管理功能插件、AI 技能与外观主题 |
| `agentRuntime.ts:2210` | ...请前往插件市场启用后再写入。 | ...请前往扩展市场启用后再写入。 |
| `aiPluginPromptBuilder.ts:179,826` | 「插件中心 → 开发者中心」 | 「扩展中心 → 开发者中心」 |
| `registry/scripts/build-registry.mjs:50` | `Universal Office 官方插件市场` | `Universal Office 官方扩展市场` |
| `registry/worker/src/index.js:1411` | `kindLabel`: AI 技能 / 插件 | AI 技能 / 外观主题 / 功能插件 |

---

## 4. 分期落地路线与验收标准

| 阶段 | 范围 | 验收标准 |
| :--- | :--- | :--- |
| **P0：Schema 对齐 + 重命名** | 补齐 `manifest.schema.json` 的 `kind` 与最新 `category` 枚举；按 §3.2 批量更新双语 i18n 文案与 `PluginCenter.tsx` 硬编码标题 | 全站不再出现「插件市场 → 插件」同名嵌套；中英文零漏翻；`npm run typecheck` 通过 |
| **P1：主题包内核与宿主运行** | SDK + CLI + Rust 预检/解包 + `themeLoader.ts` + `settingsStore` + `boot-theme.js` + 外观页主题选择区 + 1 个官方示例主题 `.uop` | 导入主题 `.uop` 后浅/深模式实时生效；重启零闪烁；卸载主题自动无损回退默认；禁止脚本与 `ui/` 校验有单测覆盖 |
| **P2：市场与审核链路放行** | Worker `/v1/submit` & `extractPrMeta` + `verify-submission.mjs` + `audit-pr.mjs` + 市场「外观主题」一级树与色板预览卡 | 一键发布 `kind: "theme"` 可自动生成合规 PR、通过零脚本审计并上线拉取 |
| **P3（远期）** | 评估将 `releases/*.uop` 迁移至 Cloudflare R2；按需复用本声明式规范扩展 `template` / `font` / `connector` | Git 市场仓库仅存 JSON 元数据与索引，新增扩展类型零架构返工 |

---

## 5. 已确认产品决策

已由用户确认并纳入 P0 实施：
1. 总入口文案：**「扩展市场」**（英文 `Extensions`）。
2. `kind: "plugin"` 子类中文标签：**「应用」**（英文 `Apps` / `App`）。
