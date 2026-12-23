# Universal Office · AI 辅助插件开发标准提示词模板

> 无论你使用 **Cursor、Claude Code、Antigravity、Trae、Windsurf 还是 DeepSeek / ChatGPT**，都可以直接使用本模板在 10 分钟内生成一个完整可运行的 `.uop` 插件包。
> 也可以直接在客户端 **「扩展市场 → 开发者中心 → AI 插件提示词生成器」** 勾选所需能力，一键复制定制提示词或下载免配置独立项目 `.zip`。

---

## 快速用法

1. 在 Universal Office 客户端「扩展市场 → 开发者中心」填写插件想法，点击 **「下载独立模板 (.zip)」** 并解压（内含已预填的 `AI_PROMPT.md`、`types/uoffice-plugin-sdk.d.ts`、`vite.config.ts` 与零依赖 `scripts/pack-uop.mjs`，无需克隆主仓库）。
2. 用你的 AI 编程工具打开解压后的文件夹。
3. 把 `AI_PROMPT.md`（或下方标准模板）发给 AI，让它直接编写并执行 `npm install && npm run pack`。
4. **开发期热重载**：运行 `npm run dev`（实时监听编译到 `ui/`），在 Universal Office「扩展市场 → 开发者中心 → 本地调试与成包测试 → 源码目录热重载」中选择插件目录挂载，保存代码即自动热刷新。
5. **发版前 `.uop` 验收**：运行 `npm run pack` 生成 `dist/<pluginId>-<version>.uop` 与 SHA-256 后，切到「扩展市场 → 开发者中心 → 本地调试与成包测试 → 测试 `.uop` 安装包」拖入或选择该 `.uop` 走真实体检与安装链路实测，确认无误后直接点「验收通过 · 直接发布」（普通用户接收分享的 `.uop` 安装，请走「扩展市场 → 本地导入」）。

---

## 标准 Master Prompt 模板

```markdown
你是一名精通 React 19 + TypeScript + Vite 的 Universal Office（万能办公）微内核插件开发专家。
请在当前目录为我开发一个完整可运行、可直接打包为 `.uop` 安装包的 Universal Office 插件。

## 1. 插件需求
- 插件名称：<填写你的插件名，例如：番茄专注钟>
- 插件 ID：<com.yourname.slug，仅限小写字母/数字/点/连字符>
- 分类：<文档办公 | 财务效率 | 效率工具 | 思维创意 | 开发辅助 | 其他>
- 权限：<例如：["storage:self", "ai:register-tools", "ai:register-skills", "ai:read-active-context"]>
- 功能描述：<用 2-5 句话描述你要做什么>

## 2. 四位一体 `.uop` 目录结构
- `manifest.json`（声明元数据、views、commands/radialCommands、skills、permissions）
- `src/index.ts`（`export default definePlugin({ manifest, activate, deactivate, views })`）
- `src/MainView.tsx`（React 19 视图，接收 `{ ctx, layoutMode, openedFile, params }`）
- `src/style.css`（使用宿主 `--uo-*` CSS 变量，打包输出为 `ui/style.css`）
- `assets/icon.svg`（**强烈推荐**：按下方 App-Store 风格 Squircle 规范量身设计的 `48×48` 专属矢量图标，填在 `manifest.json` 的 `icon` 与 `contributes.views[0].icon` 中；也可回退为内置图标名如 `timer`/`calendar`/`kanban`/`wallet`/`sparkles`）
- `skills/<skill-name>/SKILL.md`（含 YAML Frontmatter `name` 和 `description`）
- `vite.config.ts`（通过 `globalThis.__UOFFICE_SHARED__` 复用宿主 React / SDK 实例，输出 ESM 至 `ui/index.js`）

## 3. 专属图标设计与上架元数据规范
- **专属图标（`assets/icon.svg`）**：
  - 画布固定为 `48×48` 纯静态安全 SVG（`xmlns="http://www.w3.org/2000/svg"`、`viewBox="0 0 48 48"`）。
  - 根据插件名称与功能语义自主设计高辨识度品牌色彩与简洁几何象征图形（**不要套用泛用拼图或默认星星**）。
  - 推荐采用现代桌面 App-Store 风格圆角 Squircle 满画布底板（`<rect width="48" height="48" rx="12" .../>`，克制纯色或柔和 `<linearGradient>`）+ 居中高对比前景图形，四周预留 `8px` 安全边距（主体位于 `[8, 40]` 内），确保在扩展市场 `48px` 列表行与侧栏 `18px` 缩略图下都清晰锐利。
  - 严格遵守宿主安全 SVG 红线：禁止 `<script>`、`<foreignObject>`、`<animate>`/`<set>`、`xlink:href`、`on*` 事件属性、`javascript:`/`vbscript:`/`data:text/html`、`<!DOCTYPE>`/`<!ENTITY>`、`@import`、外链 `url()` / `http(s)://`（标准 SVG `xmlns` 除外）与外部字体，体积控制在 `10 KB` 以内。
- **上架元数据**：
  - 提供精炼 **1 行 `tagline`（≤ 24 字）**：用于扩展市场无框双列列表行快速传达核心价值；
  - 提供结构化 **`description`**（2~4 句功能说明）与 **`changelog`**（本次版本变更要点）：用于全页详情页完整展示。

## 4. 工程红线（必须全部遵守）
1. 严禁引入任何 Node.js 模块或原生二进制（`fs`/`path`/`os`/`child_process`/`crypto`/`sqlite3`/`sharp` 等），全部改用 `ctx.storage`、`ctx.files`、`ctx.net` 或 Web API / WASM。
2. **根容器必须显式撑满宽高（防白屏/裁切）**：`MainView` 最外层根容器必须设置 `width: 100%; height: 100%; flex: 1; min-width: 0; min-height: 0; box-sizing: border-box;`；若根容器使用 CSS 容器查询（`container-type: inline-size` / `container: ... / inline-size`），务必同时声明 `width: 100%; flex: 1;`，防止宽度坍缩为 `0px` 导致白屏。
3. **严禁使用 HTML5 原生 `draggable`，桌面外部拖入须兼容原生事件**：Windows WebView2 会拦截 HTML5 拖拽导致无响应，应用内拖拽必须用 Pointer Events；桌面端外部文件拖入会被 Tauri 原生截获，务必以 `ctx.files.pickFile(...)` 作为主入口，如需支持拖入可额外订阅 `ctx.events.on("host:native-file-drag", ...)`。
4. 下拉菜单/右键菜单/弹窗必须使用 `createPortal(node, document.body)` 防裁切。
5. **全部样式使用真实存在的 `--uo-*` 语义主题变量与可选中正文**：仅使用宿主定义的变量（`--uo-bg-app`、`--uo-bg-surface`、`--uo-bg-subtle`、`--uo-bg-muted`、`--uo-bg-elevated`、`--uo-border`、`--uo-text-primary`、`--uo-text-secondary`、`--uo-text-muted`、`--uo-accent`、`--uo-accent-soft`、`--uo-success`、`--uo-warning`、`--uo-error`、`--uo-font-ui`、`--uo-font-mono`，勿编造不存在的 `--uo-border-subtle` / `--uo-bg-hover`），自动兼容浅色与暗色模式；宿主默认全局 `user-select: none`，正文与可复制区域请显式加 `user-select: text`。
6. 所有 `riskLevel: "write" | "destructive"` 的 AI 工具必须提供 `describeAction(args)` 预览。
7. `activate(ctx)` 中注册的全部 `Disposable` 必须在 `deactivate()` 中统一 `.dispose()`。
8. 适配 `layoutMode === "mobile"` 窄屏布局，核心交互不依赖 hover。
9. **快捷键与快捷圆盘统一交由宿主托管**：高频操作在 `manifest.json` 的 `contributes.commands`（`{ id, title, shortcut?, icon?, category? }`）和可选 `contributes.radialCommands` 中声明，并在 `activate(ctx)` 中通过 `ctx.ui.registerCommand(id, handler)` 注册；宿主会自动接入设置页改键、冲突检测、命令面板与快捷圆盘。严禁私自在 `window` 上绑定全局快捷键；默认 `shortcut` 使用跨平台 `Mod` 写法（如 `Mod+Shift+E`），避开 `Alt+Space`、`Ctrl+Space`、`Alt+F4`、`Alt+Q`、`Mod+K`、`Mod+,` 等系统或宿主保留键。
10. **桌面透明置顶浮窗严禁使用 `window.documentPictureInPicture` 或 `window.open`**：Tauri WebView2 不支持浏览器文档画中画 API；如需桌面悬浮窗，须申请 `ui:overlay-window` 权限、单独导出透明背景视图（根容器 `background: transparent`），使用 `ctx.ui.overlay?.open(...)` 拉起并通过 `ctx.storage` + `ctx.events` 同步数据；同时检查 `ctx.ui.overlay?.supported` 兼容浏览器/Android 降级。
11. **最小权限与正式 ID 自查**：交付打包前必须核对 `manifest.json` 的 `permissions`，删除代码中未实际使用的权限，严禁残留 `net:http:api.example.com` 等示例占位符域名；发布前务必将默认占位 ID `com.community.my-plugin` 改为专属反向域名 ID。

## 5. 验证与打包
完成后请执行 `npm run typecheck && npm run build && npm run pack`，报告生成的 `.uop` 文件路径与 SHA-256，并提示以下两阶段验收步骤：
1. **开发期热重载**：运行 `npm run dev`（监听编译到 `ui/`），在 Universal Office「扩展市场 → 开发者中心 → 本地调试与成包测试 → 源码目录热重载」中挂载插件目录，保存代码即自动热刷新。
2. **发版前 `.uop` 验收**：切到「扩展市场 → 开发者中心 → 本地调试与成包测试 → 测试 `.uop` 安装包」，拖入或选择 `dist/<pluginId>-<version>.uop` 走真实体检与安装链路验收，确认无误后点「验收通过 · 直接发布」（普通用户分享安装走「扩展市场 → 本地导入」）。
```
