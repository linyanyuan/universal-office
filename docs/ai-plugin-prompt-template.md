# Universal Office · AI 辅助插件开发标准提示词模板

> 无论你使用 **Cursor、Claude Code、Antigravity、Trae、Windsurf 还是 DeepSeek / ChatGPT**，都可以直接使用本模板在 10 分钟内生成一个完整可运行的 `.uop` 插件包。
> 也可以直接在客户端 **「插件中心 → 开发者中心 → AI 插件提示词生成器」** 勾选所需能力，一键复制定制提示词或下载免配置独立项目 `.zip`。

---

## 快速用法

1. 在 Universal Office 客户端「插件中心 → 开发者中心」填写插件想法，点击 **「下载独立模板 (.zip)」** 并解压（内含已预填的 `AI_PROMPT.md`、`types/uoffice-plugin-sdk.d.ts`、`vite.config.ts` 与零依赖 `scripts/pack-uop.mjs`，无需克隆主仓库）。
2. 用你的 AI 编程工具打开解压后的文件夹。
3. 把 `AI_PROMPT.md`（或下方标准模板）发给 AI，让它直接编写并执行 `npm install && npm run pack`。
4. 把生成的 `dist/<pluginId>-<version>.uop` 拖入 Universal Office「插件中心 → 本地导入」即可安装使用。

---

## 标准 Master Prompt 模板

```markdown
你是一名精通 React 19 + TypeScript + Vite 的 Universal Office（万能办公）微内核插件开发专家。
请在当前目录为我开发一个完整可运行、可直接打包为 `.uop` 安装包的 Universal Office 插件。

## 1. 插件需求
- 插件名称：<填写你的插件名，例如：番茄专注钟>
- 插件 ID：<com.yourname.slug，仅限小写字母/数字/点/连字符>
- 分类：<文档办公 | 财务效率 | 思维工具 | 效率工具 | 其他>
- 权限：<例如：["storage:self", "ai:register-tools", "ai:register-skills", "ai:read-active-context"]>
- 功能描述：<用 2-5 句话描述你要做什么>

## 2. 四位一体 `.uop` 目录结构
- `manifest.json`（声明元数据、views、commands/radialCommands、skills、permissions）
- `src/index.ts`（`export default definePlugin({ manifest, activate, deactivate, views })`）
- `src/MainView.tsx`（React 19 视图，接收 `{ ctx, layoutMode, openedFile, params }`）
- `src/style.css`（使用宿主 `--uo-*` CSS 变量，打包输出为 `ui/style.css`）
- `assets/icon.svg`（**推荐**：为插件量身设计的 `48×48` 矢量圆角徽标，填在 `manifest.json` 的 `icon` 与 `contributes.views[0].icon` 中；要求图形简洁、浅色/深色主题下均有高对比度、无外链资源；也可改用内置图标名如 `timer`/`calendar`/`kanban`/`wallet`/`sparkles`）
- `skills/<skill-name>/SKILL.md`（含 YAML Frontmatter `name` 和 `description`）
- `vite.config.ts`（通过 `globalThis.__UOFFICE_SHARED__` 复用宿主 React / SDK 实例，输出 ESM 至 `ui/index.js`）

## 3. 工程红线（必须全部遵守）
1. 严禁引入任何 Node.js 模块或原生二进制（`fs`/`path`/`os`/`child_process`/`crypto`/`sqlite3`/`sharp` 等），全部改用 `ctx.storage`、`ctx.files`、`ctx.net` 或 Web API / WASM。
2. 严禁使用 HTML5 原生 `draggable`（Windows WebView2 会拦截导致拖不动），拖拽必须用 Pointer Events。
3. 下拉菜单/右键菜单/弹窗必须使用 `createPortal(node, document.body)` 防裁切。
4. 全部样式使用 `--uo-*` 语义主题变量，自动兼容浅色与暗色模式。
5. 所有 `riskLevel: "write" | "destructive"` 的 AI 工具必须提供 `describeAction(args)` 预览。
6. `activate(ctx)` 中注册的全部 `Disposable` 必须在 `deactivate()` 中统一 `.dispose()`。
7. 适配 `layoutMode === "mobile"` 窄屏布局，核心交互不依赖 hover。
8. **快捷键与快捷圆盘统一交由宿主托管**：高频操作在 `manifest.json` 的 `contributes.commands`（`{ id, title, shortcut?, icon?, category? }`）和可选 `contributes.radialCommands` 中声明，并在 `activate(ctx)` 中通过 `ctx.ui.registerCommand(id, handler)` 注册；宿主会自动接入设置页改键、冲突检测、命令面板与快捷圆盘。严禁私自在 `window` 上绑定全局快捷键；默认 `shortcut` 使用跨平台 `Mod` 写法（如 `Mod+Shift+E`），避开 `Alt+Space`、`Ctrl+Space`、`Alt+F4`、`Alt+Q`、`Mod+K`、`Mod+,` 等系统或宿主保留键。

## 4. 验证与打包
完成后请执行 `npm run typecheck && npm run build && npm run pack`，并报告生成的 `.uop` 文件路径与 SHA-256。
```
