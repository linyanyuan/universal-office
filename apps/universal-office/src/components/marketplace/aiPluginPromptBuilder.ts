import { PLUGIN_CATEGORIES } from "@/components/marketplace/marketplaceConstants";

export type PluginCategory = (typeof PLUGIN_CATEGORIES)[number];

export type AiPluginCapabilityId =
  | "storage"
  | "ai"
  | "notesRead"
  | "files"
  | "network"
  | "overlay";

export interface AiPluginPromptInput {
  name: string;
  pluginId: string;
  description: string;
  category: PluginCategory;
  capabilities: AiPluginCapabilityId[];
  networkDomain?: string;
}

export interface ThemeStarterPromptInput {
  name?: string;
  nameEn?: string;
  pluginId?: string;
  description?: string;
  category?: string;
}

export interface AiIconDesignPromptInput {
  name: string;
  description?: string;
  kind: "plugin" | "skill" | "theme";
  locale?: "zh-CN" | "en-US";
}

export function buildAiIconDesignPrompt(
  input: AiIconDesignPromptInput
): string {
  const isEn = input.locale === "en-US";
  const kind = input.kind;
  const fallbackName =
    kind === "skill"
      ? isEn
        ? "AI Productivity Skill"
        : "我的 AI 技能"
      : kind === "theme"
      ? isEn
        ? "Custom Workspace Theme"
        : "我的外观主题"
      : isEn
      ? "Workspace App"
      : "我的效率应用";
  const cleanName = input.name.trim() || fallbackName;
  const cleanDesc =
    input.description?.trim() ||
    (kind === "skill"
      ? isEn
        ? "A focused AI workflow skill that transforms, summarizes, or reviews user content."
        : "一个帮助用户高效提炼、结构化处理或审查内容的 AI 办公技能。"
      : kind === "theme"
      ? isEn
        ? "A balanced desktop and mobile color theme with harmonious contrast."
        : "一套兼顾浅色与深色阅读层次、克制护眼的界面外观主题。"
      : isEn
      ? "A clean, local-first office utility inside Universal Office."
      : "一个简洁实用的本地优先办公应用工具。");

  if (isEn) {
    const kindLabel =
      kind === "skill" ? "AI Skill" : kind === "theme" ? "Theme Pack" : "App";
    const styleGuidance =
      kind === "theme"
        ? `- Use a full-canvas rounded Squircle backdrop (\`<rect width="48" height="48" rx="12" .../>\`) or balanced layered geometric color-swatch emblem expressing the theme's signature hues, keeping an \`8px\` safe margin around the central foreground motif (within \`[8, 40]\`).`
        : `- Use a modern desktop App-Store style full-canvas rounded Squircle backdrop (\`<rect width="48" height="48" rx="12" .../>\`) with a tasteful solid color or subtle diagonal \`<linearGradient>\`, paired with a centered high-contrast geometric foreground motif (keep an \`8px\` safe padding on all four sides, staying inside \`[8, 40]\`).`;

    return `You are a senior desktop icon designer creating an exclusive vector icon for a Universal Office ${kindLabel}.

## Extension Context
- Type: ${kindLabel}
- Name: ${cleanName}
- Purpose: ${cleanDesc}

## Visual Design Requirements
- Canvas: \`48×48\` pure static SVG (\`xmlns="http://www.w3.org/2000/svg"\`, \`viewBox="0 0 48 48"\`).
- Semantic originality: Choose a distinctive, tasteful brand color palette and a clean, iconic geometric symbol derived directly from "${cleanName}" and its purpose. Do NOT use generic puzzle pieces or default sparkle stars.
${styleGuidance}
- Multi-size legibility (Desktop + Mobile): Keep shapes bold and uncluttered (2–5 clean paths/primitives) so the icon looks crisp at \`48px\` in the Extensions Marketplace, \`20px\` in the mobile bottom tab bar, and downscaled to \`18px\` in the desktop sidebar/tabs.

## Strict Host Security & Output Rules
- Output ONLY the raw \`<svg ...>...</svg>\` markup (no markdown fences, no commentary).
- Pure static SVG only: FORBID \`<script>\`, \`<foreignObject>\`, \`<animate>\`, \`<set>\`, \`xlink:href\`, inline event handlers (\`on*\`), \`javascript:\`, \`vbscript:\`, \`data:text/html\`, \`<!DOCTYPE>\`, \`<!ENTITY>\`, \`@import\`, external \`url(...)\`, \`http(s)://\` links (except the standard SVG \`xmlns\`), and external fonts.
- Keep total file size under \`10 KB\`.`;
  }

  const kindLabel =
    kind === "skill" ? "AI 技能" : kind === "theme" ? "外观主题" : "应用";
  const styleGuidance =
    kind === "theme"
      ? `- 推荐使用现代桌面 App-Store 风格圆角 Squircle 满画布底板（\`<rect width="48" height="48" rx="12" .../>\`），在中心区域（四周预留 \`8px\` 安全边距，主体位于 \`[8, 40]\` 内）用简洁几何色块或叠层图形表达主题核心配色与氛围。`
      : `- 推荐使用现代桌面 App-Store 风格圆角 Squircle 满画布底板（\`<rect width="48" height="48" rx="12" .../>\`，可用克制的高级纯色或柔和 \`<linearGradient>\`），搭配居中高对比度前景象征图形（四周预留 \`8px\` 安全边距，主体位于 \`[8, 40]\` 内）。`;

  return `你是一名顶级桌面软件与品牌图标设计师，请为 Universal Office（万能办公）的以下${kindLabel}设计一枚专属矢量图标。

## 扩展信息
- 类型：${kindLabel}
- 名称：${cleanName}
- 用途简介：${cleanDesc}

## 视觉设计要求
- 画布规格：\`48×48\` 纯静态矢量 SVG，必须声明 \`xmlns="http://www.w3.org/2000/svg"\` 与 \`viewBox="0 0 48 48"\`。
- 语义原创辨识度：根据「${cleanName}」的语义与用途，自主构思高辨识度的品牌主色配色与简洁几何象征图形；**严禁套用千篇一律的泛用拼图或默认星星**。
${styleGuidance}
- 多尺寸清晰锐利（桌面 + 移动端）：控制在 2~5 个干净几何元素，避免过细碎线条，确保在扩展市场 \`48px\` 列表行展示饱满精致，在手机底部导航栏 \`20px\` 与桌面侧栏 \`18px\` 下依然清晰可辨。

## 严格安全与输出规范
- **仅输出纯 \`<svg ...>...</svg>\` 源码**，不要附带任何解释文字或 Markdown 代码块围栏。
- 严格遵守宿主安全 SVG 规范：严禁包含 \`<script>\`、\`<foreignObject>\`、\`<animate>\`/\`<set>\`、\`xlink:href\`、任何 \`on*\` 事件属性、\`javascript:\`/\`vbscript:\`/\`data:text/html\`、\`<!DOCTYPE>\`/\`<!ENTITY>\`、\`@import\`、外部 \`url(...)\`、任何外链 \`http(s)://\`（标准 SVG \`xmlns\` 声明除外）以及外部字体引用。
- 体积控制在 \`10 KB\` 以内。`;
}

export function suggestPluginId(name: string): string {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 28);
  return `com.community.${ascii || "my-plugin"}`;
}

export function suggestSkillPluginId(name: string): string {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 28);
  return `com.community.skill.${ascii || "my-skill"}`;
}

export function suggestThemePluginId(name: string): string {
  const ascii = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 28);
  return `com.community.theme.${ascii || "my-theme"}`;
}

export function buildSkillMarkdownTemplate(
  name: string,
  triggerDesc: string
): string {
  const cleanName = name.trim() || "效率助手技能";
  const cleanTrigger =
    triggerDesc.trim() ||
    "当用户需要按固定专业规范整理、提炼或审查文本内容时触发。";

  return `# ${cleanName}

## 适用场景
${cleanTrigger}

## 执行步骤
1. **理解目标**：识别用户输入的核心主题、受众与期望输出格式；若关键信息缺失，用一句话简短追问。
2. **结构化拆解**：按「核心结论 → 关键要点 → 风险/卡点 → 下一步行动」提炼信息，剔除冗余口语。
3. **自检校验**：确认专有名词、时间节点、数字指标与原文完全一致，禁止臆造事实。

## 输出格式
- 使用清晰的 Markdown 分级标题与无序列表，核心结论前置并加粗，方便桌面端与手机窄屏快速扫读。
- 兼顾移动端阅读体验：控制段落简洁，优先使用要点清单或键值摘要；涉及表格时尽量控制在 **≤ 3 列**（避免 6~8 列超宽表格在手机屏上严重折行或横向溢出）。
- 涉及待办事项时统一标注：\`- [ ] 任务内容（负责人 / 截止时间）\`。

## 约束与边界
- 保持客观、专业、简洁，避免空话与过度客套。
- 若输入文本包含隐私或敏感数据，仅做必要结构化总结，不在回复中扩写无关推测。
`;
}

export const DEFAULT_SKILL_MARKDOWN_TEMPLATE = buildSkillMarkdownTemplate(
  "周报结构化提炼助手",
  "当用户粘贴零散工作记录、聊天记录或待办清单，希望生成结构化周报、管理层摘要或下周计划时触发。"
);

export function resolvePermissionsFromCapabilities(
  capabilities: AiPluginCapabilityId[],
  networkDomain?: string
): string[] {
  const perms = new Set<string>();
  if (capabilities.includes("storage")) {
    perms.add("storage:self");
  }
  if (capabilities.includes("ai")) {
    perms.add("ai:register-tools");
    perms.add("ai:register-skills");
    perms.add("ai:read-active-context");
  }
  if (capabilities.includes("notesRead")) {
    perms.add("cross-plugin:com.uoffice.notes:read");
  }
  if (capabilities.includes("files")) {
    perms.add("files:.md,.txt,.json,.csv");
  }
  if (capabilities.includes("network")) {
    const cleanHost = (networkDomain ?? "")
      .trim()
      .replace(/^https?:\/\//i, "")
      .split("/")[0]
      .trim();
    // Never silently inject placeholder domains like "api.example.com"
    if (cleanHost && cleanHost.toLowerCase() !== "api.example.com") {
      perms.add(`net:http:${cleanHost}`);
    }
  }
  if (capabilities.includes("overlay")) {
    perms.add("ui:overlay-window");
  }
  return Array.from(perms);
}

export function buildAiPluginPrompt(input: AiPluginPromptInput): string {
  const name = input.name.trim() || "我的效率插件";
  const pluginId = input.pluginId.trim() || suggestPluginId(name);
  const desc =
    input.description.trim() ||
    "请为我设计一个简洁实用的本地优先办公工具，支持数据持久化与浅色/暗色主题切换。";
  const permissions = resolvePermissionsFromCapabilities(
    input.capabilities,
    input.networkDomain
  );
  const permsJson = JSON.stringify(permissions);

  return `你是一名精通 React 19 + TypeScript + Vite 的 Universal Office（万能办公）微内核插件开发专家。
请在当前目录为我开发一个完整可运行、可直接打包为 \`.uop\` 安装包的 Universal Office 插件。

## 1. 插件目标与需求
- 插件名称：${name}
- 插件 ID：\`${pluginId}\`（反向域名格式，仅限小写字母/数字/点/连字符）
- 插件分类：${input.category}
- 申请权限：\`${permsJson}\`
- 功能需求：
  ${desc}

## 2. 四位一体 \`.uop\` 插件包结构（必须严格遵守）
- \`manifest.json\`：声明 \`schemaVersion: 1\`、\`id\`、\`name\`、\`version\`、\`minHostVersion: "0.1.0"\`、\`platforms: ["windows", "macos", "android"]\`、\`entry: { "module": "ui/index.js", "style": "ui/style.css" }\`、\`contributes.views\`、\`contributes.commands\`（可选默认快捷键）、\`contributes.radialCommands\`（可选快捷圆盘槽位）、\`contributes.skills\`、\`permissions\`。
- \`src/index.ts\`：使用 \`definePlugin({ manifest, activate, deactivate, views })\` 默认导出插件模块。
- \`src/MainView.tsx\`：React 19 视图组件，接收 \`{ ctx, layoutMode, openedFile, params }\`。
- \`src/style.css\`：独立样式表，全部使用宿主 \`--uo-*\` CSS 变量，打包输出至 \`ui/style.css\`（不可依赖宿主未使用的 Tailwind 类名）。
- \`assets/icon.svg\`：**插件专属图标（强烈推荐）**，在 \`manifest.json\` 的顶层 \`icon\` 和 \`contributes.views[0].icon\` 中填写 \`"assets/icon.svg"\`。
- \`skills/guide/SKILL.md\`：顶部必须包含 YAML Frontmatter（\`name\` 与 \`description\`），向内置 AI 助手说明何时及如何调用本插件工具。
- \`vite.config.ts\`：保留模板内置的 \`globalThis.__UOFFICE_SHARED__\` 桥接插件，将 \`react\`、\`react-dom\`、\`react/jsx-runtime\`、\`@uoffice/plugin-sdk\` 映射为宿主共享实例，输出 ESM 到 \`ui/index.js\`。

## 3. 插件专属图标与上架元数据设计规范（强烈推荐打造高颜值上架卡片）
- **专属图标（\`assets/icon.svg\`）**：请根据插件名称「${name}」与功能需求，自由构思高辨识度品牌色彩与简洁几何象征图形（**不要千篇一律套用泛用拼图或默认星星**），按现代桌面 App-Store 风格设计一枚 \`48×48\` 纯静态安全 SVG：
  - 画布必须声明 \`xmlns="http://www.w3.org/2000/svg"\` 与 \`viewBox="0 0 48 48"\`；
  - 推荐使用圆角 Squircle 满画布底板（\`<rect width="48" height="48" rx="12" .../>\`，可配克制纯色或柔和 \`<linearGradient>\`）+ 居中高对比前景主体，四周预留 \`8px\` 安全边距（主体位于 \`[8, 40]\` 内），兼顾扩展市场 \`48px\` 展示质感与侧栏 \`18px\` 清晰锐利；
  - 严格遵守宿主安全 SVG 规范：严禁 \`<script>\`、\`<foreignObject>\`、\`<animate>\`/\`<set>\`、\`xlink:href\`、\`on*\` 事件属性、外链 \`url()\` / \`http(s)://\` 与外部字体，体积控制在 10 KB 以内。
  - 若暂不需要自定义 SVG，也可填写宿主内置 Lucide 图标名：\`timer | clock | calendar | check-square | list-todo | kanban | git-branch | table | database | calculator | bar-chart-3 | wallet | file-text | notebook-pen | pen-tool | bookmark | globe | code-2 | scan-text | music | film | compass | wrench | sparkles\`。
- **上架元数据同步提供**：请同时在交付说明与 \`manifest.json\` 中准备好：
  - 精炼 **1 行 \`tagline\`（≤ 24 字）**：突出核心价值，供扩展市场无框双列列表行清晰展示；
  - 结构化 **\`description\`**（2~4 句功能亮点）与 **\`changelog\`**（本次版本变更要点）：供扩展全页详情页完整呈现。

## 4. HostContext 核心 API 速查（仅可使用以下能力）
\`\`\`ts
ctx.pluginId
ctx.platform                                          // "windows" | "macos" | "android"
ctx.storage.kv.get<T>(key) / set(key, val) / delete(key)
ctx.storage.sql.migrate(ver, stmts) / query(sql, params) / execute(sql, params)
ctx.storage.search.upsertDocument({ docId, title, content, tags, updatedAt }) / removeDocument(docId)
ctx.files.pickFile({ extensions, multiple }) / readBinary(handle) / writeBinary(handle, data) / saveFileAs({ defaultName, data })
ctx.ui.toast(msg, "info" | "success" | "warning" | "error")
ctx.ui.confirm({ title, description, destructive })
ctx.ui.registerCommand(id, handler) / openAiSidebar(prompt) / openView(pluginId, viewId)
ctx.ui.getTheme() / onThemeChange(cb) / getLocale?.() / onLocaleChange?.(cb)
ctx.ui.overlay?.{ supported, open({ id, viewId, width, height, x?, y?, alwaysOnTop?, clickThrough?, selectiveClickThrough?, hitRegions?, skipTaskbar?, focusable?, params? }), close(id), closeAll(), list(), setClickThrough(id, bool), setHitRegions?(id, rects | null), setAlwaysOnTop(id, bool), setBounds(id, bounds), startDragging(id), updateParams?(id, params) } // 需权限 ui:overlay-window，仅桌面端支持
ctx.ai.registerTool({ name, description, parameters, riskLevel: "read" | "write" | "destructive", describeAction?, execute(args, signal) })
ctx.ai.registerContextProvider({ id, getSummary })
ctx.ai.inlineGenerate?.({ kind: "text" | "table" | "image", instruction, content?, image?, tableSelection?, docTitle?, signal?, onDelta?: (delta, fullText) => void })
ctx.events.emit(event, payload) / on(event, listener) // 移动端事件：监听 "host:mobile-back" 消费返回键，发 "host:mobile-immersive" 控制宿主底栏显隐
ctx.net.fetch(url, { method, headers, body })         // 需在 permissions 声明 net:http:<domain>
ctx.crossPlugin.call(targetPluginId, method, payload) / expose(method, handler)
\`\`\`

## 5. 必须严守的跨端与安全红线
1. **零 Node.js 与原生依赖**：严禁引入 \`fs\`、\`path\`、\`os\`、\`child_process\`、\`crypto\`、\`http\`、\`sqlite3\`、\`sharp\` 等模块；持久化/文件/网络一律走 \`ctx.*\` 或浏览器 Web API / WASM。
2. **根容器必须显式撑满宽高（防白屏/裁切）**：\`MainView\` 最外层根容器必须设置 \`width: 100%; height: 100%; flex: 1; min-width: 0; min-height: 0; box-sizing: border-box;\`；**若根容器使用 CSS 容器查询（\`container-type: inline-size\` / \`container: ... / inline-size\`），务必同时声明 \`width: 100%; flex: 1;\`**，否则在弹性布局下固有宽度会坍缩为 \`0px\` 导致白屏。
3. **禁止 HTML5 原生 \`draggable\`，桌面外部拖入须兼容原生事件**：Windows WebView2 会拦截 HTML5 拖拽导致无响应——应用内排序/拖拽必须用 Pointer Events（\`onPointerDown/Move/Up\`）；外部文件拖入在桌面端会被 Tauri 原生截获，**务必以 \`ctx.files.pickFile(...)\` 作为主入口**（如需支持桌面拖入，可额外监听 \`ctx.events.on("host:native-file-drag", ...)\` 并配合 \`ctx.files.readDroppedImage\` / \`ctx.files.readDroppedTextFile\`）。
4. **浮层菜单必须使用 \`createPortal(node, document.body)\`**：宿主工作区设置了 \`overflow: hidden\`，局部绝对定位弹窗会被裁切。
5. **全面使用真实存在的 \`--uo-*\` 语义主题变量与可选中正文**：严禁硬编码 \`#fff\` / \`#000\`，仅使用宿主实际定义的变量：\`--uo-bg-app\`、\`--uo-bg-surface\`、\`--uo-bg-subtle\`、\`--uo-bg-muted\`、\`--uo-bg-elevated\`、\`--uo-border\`、\`--uo-text-primary\`、\`--uo-text-secondary\`、\`--uo-text-muted\`、\`--uo-accent\`、\`--uo-accent-soft\`、\`--uo-success\`、\`--uo-warning\`、\`--uo-error\`、\`--uo-font-ui\`、\`--uo-font-mono\`（**不要编造不存在的 \`--uo-border-subtle\` / \`--uo-bg-hover\`**）；宿主默认全局 \`user-select: none\`，正文/结果/代码区域请显式加 \`user-select: text\`。
6. **AI 写操作必须提供 \`describeAction\`**：所有 \`riskLevel: "write" | "destructive"\` 工具必须返回 \`{ title, summary, items }\`，经用户确认后才落盘。
7. **彻底清理副作用**：\`activate(ctx)\` 返回的所有 \`Disposable\` 必须在 \`deactivate()\` 中全部 \`.dispose()\`。
8. **移动端全链路适配规范（360px–430px 竖屏必守，禁止敷衍套壳）**：
   - **分级适配与 \`mobileTab\` 声明**：常规/高频双端工具在 \`manifest.json\` 中设 \`platforms: ["windows", "macos", "android"]\` 与 \`contributes.views[0].mobileTab: true\`；纯桌面重键鼠或纯桌面浮窗工具（L0）应设 \`mobileTab: false\`（或仅声明桌面平台），避免占用手机底部主导航栏。
   - **视口、安全区与零横向溢出**：在 \`layoutMode === "mobile"\`（及 \`< 640px\` 窄屏）下严格杜绝整页横向溢出；宿主 \`MobileShell\` 已自动为第三方插件提供带顶部安全区的默认顶栏与底部导航栏，插件 \`MainView\` 内**不要重复绘制顶栏或叠加 \`safe-area-inset-top\`**（仅 \`position: fixed\` 全屏浮层/抽屉需加 \`env(safe-area-inset-top, 0px)\`），滚动区底部与底部操作条须预留 \`env(safe-area-inset-bottom, 0px)\`；宽表格与代码块请局部包裹 \`overflow-x: auto\`。
   - **弹窗与菜单必须 Bottom Sheet 化**：移动端**严禁**沿用桌面固定宽左右分栏弹窗（如左侧 \`240px+\` 列表 + 右侧预览，会把预览区挤成竖条）或侧飞二级右键菜单（会直接裁切出屏）；一律通过 \`createPortal(..., document.body)\` 渲染为顶部圆角底部抽屉（Bottom Sheet，\`max-height: 85dvh\`），二级选择（如移动目录、模板预览）在抽屉内通过「‹ 返回」切换视图。
   - **触控热区、分层导航与无 Hover 依赖**：按钮、表单输入与列表操作行最小触控高度建议 **\`≥ 40–44px\`**；严禁把编辑/删除/更多等核心操作藏在 \`:hover\` 中；固定系统筛选（如全部/收藏/回收站）与动态用户目录/标签请分层展示，防止目录过多把核心筛选挤出屏幕。
   - **移动端返回键与沉浸态联动**：若插件在手机端存在「列表 → 详情」或全屏编辑/浮层，必须监听 \`ctx.events.on("host:mobile-back", (payload) => { ... })\` 按「浮层/抽屉 → 编辑态 → 详情页」逐层消费（消费后置 \`(payload as { handled?: boolean }).handled = true\`）；进入沉浸阅读/编辑时可发 \`ctx.events.emit("host:mobile-immersive", { immersive: true })\` 隐藏宿主底栏，**退出及组件卸载（cleanup）时务必发 \`{ immersive: false }\` 恢复**。
   - **桌面专属能力优雅降级**：Android / 移动端不支持透明置顶浮窗（须判断 \`ctx.ui.overlay?.supported\`）、系统资源管理器外链与键鼠拖拽提示；文件导入统一以 \`ctx.files.pickFile()\` 为主入口。
9. **快捷键与快捷圆盘统一交由宿主托管**：
   - 为高频操作在 \`manifest.json\` 的 \`contributes.commands\` 声明 \`{ id, title, shortcut?, icon?, category? }\`（可选在 \`contributes.radialCommands\` 列出 4~6 个默认圆盘槽位 ID），并在 \`activate(ctx)\` 中通过 \`ctx.ui.registerCommand(id, handler)\` 注册执行逻辑。
   - 宿主会自动把声明的命令接入 **「系统设置 → 快捷键与快捷圆盘」**（支持用户自定义改键与冲突检测）、\`Ctrl+K\` 命令面板以及上下文快捷圆盘。
   - **严禁插件在 \`window\` 上私自监听全局快捷键**（局部编辑器内的 \`Ctrl+S\`/\`Ctrl+Z\` 必须限定在插件根容器内且不拦截输入框）；默认 \`shortcut\` 须用跨平台 \`Mod\` 写法（如 \`Mod+Shift+E\`），**禁止占用系统与宿主保留键**（\`Alt+Space\`、\`Ctrl+Space\`、\`Alt+F4\`、\`Alt+Q\`、\`Mod+K\`、\`Mod+,\`）。
10. **桌面透明置顶浮窗严禁使用 \`window.documentPictureInPicture\` 或 \`window.open\`**：
    - Tauri WebView2 不支持浏览器文档画中画 API；如需桌面悬浮窗（如卡片绳子、迷你计时器），须声明 \`ui:overlay-window\` 权限、在 \`views\` 中单独导出透明背景视图（根容器 \`background: transparent\`），并通过 \`ctx.ui.overlay?.open(...)\` 拉起，跨窗口数据同步走 \`ctx.storage\` + \`ctx.events\`；务必判断 \`ctx.ui.overlay?.supported\` 对浏览器/Android 做优雅降级。
11. **最小权限与正式 ID 自查（交付前必做）**：
    - 打包前核对 \`manifest.json\` 的 \`permissions\`，**删除代码中未实际使用的权限**，严禁残留 \`net:http:api.example.com\` 等示例占位符域名（额外高权限会导致安装警告并在市场审核时转人工复核）；若 \`manifest.id\` 仍为默认占位符 \`com.community.my-plugin\`，正式发布前务必改为专属反向域名 ID。

## 6. 交付与验证步骤
1. 实现上述全部源码文件并保持 TypeScript 严格模式 0 报错；
2. 运行 \`npm install && npm run typecheck && npm run build\` 产出 \`ui/index.js\` 与 \`ui/style.css\`；
3. 运行 \`npm run pack\` 校验并生成 \`<pluginId>-<version>.uop\` 安装包和 SHA-256；
4. **开发期双端热重载自检**：运行 \`npm run dev\`（监听编译到 \`ui/\`），在 Universal Office「扩展市场 → 开发者中心 → 本地调试与成包测试 → 源码目录热重载」中选择插件目录挂载，保存代码即自动热刷新；同时请拉窄窗口至 \`390px\`（或 Android 真机）实测移动端列表、弹窗/抽屉、返回路径与深浅色主题，确认无横向溢出、无截断、无安全区遮挡；
5. **发版前 \`.uop\` 验收**：运行 \`npm run pack\` 生成 \`<pluginId>-<version>.uop\` 与 SHA-256 后，切到「扩展市场 → 开发者中心 → 本地调试与成包测试 → 测试 \`.uop\` 安装包」，拖入或选择该 \`.uop\` 走真实体检与安装链路实测，确认无误后直接点「验收通过 · 直接发布」。
`;
}

// ============================================================================
// Pure-JS Zero-Dependency Standard ZIP Builder (Store mode, UTF-8 names)
// ============================================================================

const CRC_TABLE = (() => {
  const tbl = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    tbl[i] = c >>> 0;
  }
  return tbl;
})();

function crc32Bytes(data: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < data.length; i += 1) {
    crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function buildStoreZip(files: Record<string, string>): Uint8Array {
  const encoder = new TextEncoder();
  const now = new Date();
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    ((now.getSeconds() >> 1) & 0x1f);
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f);

  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;
  const entries = Object.entries(files).sort(([a], [b]) => a.localeCompare(b));

  for (const [name, content] of entries) {
    const nameBytes = encoder.encode(name);
    const dataBytes = encoder.encode(content);
    const crc = crc32Bytes(dataBytes);

    const local = new Uint8Array(30);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true); // UTF-8
    lv.setUint16(8, 0, true); // Store
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localParts.push(local, nameBytes, dataBytes);

    const central = new Uint8Array(46);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralParts.push(central, nameBytes);

    offset += local.length + nameBytes.length + dataBytes.length;
  }

  let centralLen = 0;
  for (const p of centralParts) centralLen += p.length;

  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralLen, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalLen = offset + centralLen + eocd.length;
  const out = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    out.set(part, pos);
    pos += part.length;
  }
  return out;
}

const STANDALONE_SDK_DTS = `declare module "@uoffice/plugin-sdk" {
  import type { ComponentType } from "react";

  export type Platform = "windows" | "macos" | "android";
  export type LayoutMode = "desktop" | "mobile";
  export type ThemeMode = "light" | "dark";
  export type LocaleCode = "zh-CN" | "en-US";

  export interface PluginManifest {
    schemaVersion: 1;
    kind?: "plugin" | "skill" | "theme";
    id: string;
    name: string;
    nameEn?: string;
    version: string;
    minHostVersion: string;
    tagline?: string;
    description: string;
    changelog?: string;
    icon?: string;
    category?: string;
    sizeLabel?: string;
    author?: { name: string; url?: string };
    platforms: Platform[];
    entry?: { module?: string; style?: string };
    contributes?: {
      views?: Array<{ id: string; title: string; icon: string; location: "sidebar"; mobileTab?: boolean }>;
      fileHandlers?: Array<{ extensions: string[]; viewId: string; modes: Array<"view" | "edit">; priority?: number }>;
      commands?: Array<{ id: string; title: string; shortcut?: string; icon?: string; category?: string }>;
      radialCommands?: string[];
      fonts?: Array<{ family: string; src: string; weight?: string }>;
      skills?: Array<{ id: string; path: string; name?: string; description?: string }>;
      themes?: Array<{ id: string; label: string; labelEn?: string; modes: { light?: string; dark?: string }; previewSwatches?: string[] }>;
    };
    permissions: string[];
  }

  export interface Disposable { dispose(): void; }
  export interface OpenedFileHandle { handleId: string; name: string; extension: string; }
  export interface DroppedImageData { path: string; name: string; mimeType: string; sizeBytes: number; dataUrl: string; }
  export interface DroppedTextFileData { path: string; name: string; extension: string; sizeBytes: number; content: string; }

  export interface InlineAiImageInput {
    dataUrl: string;
    mimeType?: string;
    alt?: string;
  }

  export interface InlineAiTableSelection {
    startRow: number;
    endRow: number;
    startCol: number;
    endCol: number;
    cellCount: number;
    columnHeaders?: string[];
    selectedCells?: string[][];
    summary?: string;
  }

  export interface InlineAiRequest {
    kind: "text" | "table" | "image";
    instruction: string;
    content?: string;
    image?: InlineAiImageInput;
    tableSelection?: InlineAiTableSelection;
    docTitle?: string;
    signal?: AbortSignal;
    onDelta?: (delta: string, fullText: string) => void;
  }

  export interface InlineAiResult {
    text: string;
    modelLabel?: string;
    mode: "replace" | "insert";
    aborted?: boolean;
  }

  export interface HostContext {
    readonly pluginId: string;
    readonly platform: Platform;
    readonly storage: {
      kv: {
        get<T = unknown>(key: string): Promise<T | null>;
        set<T = unknown>(key: string, value: T): Promise<void>;
        delete(key: string): Promise<void>;
      };
      sql: {
        migrate(version: number, statements: string[]): Promise<void>;
        query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
        execute(sql: string, params?: unknown[]): Promise<{ rowsAffected: number; lastInsertId?: number }>;
      };
      search: {
        upsertDocument(doc: { docId: string; title: string; content: string; tags?: string[]; updatedAt: number }): Promise<void>;
        removeDocument(docId: string): Promise<void>;
      };
    };
    readonly files: {
      readAsset(relativePath: string): Promise<Uint8Array>;
      readBinary(handle: OpenedFileHandle): Promise<Uint8Array>;
      writeBinary(handle: OpenedFileHandle, data: Uint8Array): Promise<void>;
      pickFile(options: { extensions: string[]; multiple?: boolean }): Promise<OpenedFileHandle[]>;
      saveFileAs(options: { defaultName: string; data: Uint8Array }): Promise<OpenedFileHandle | null>;
      readDroppedImage?(path: string): Promise<DroppedImageData>;
      readDroppedTextFile?(path: string, options?: { extensions?: string[]; maxBytes?: number }): Promise<DroppedTextFileData>;
    };
    readonly ui: {
      toast(message: string, variant?: "info" | "success" | "warning" | "error"): void;
      confirm(options: { title: string; description: string; destructive?: boolean }): Promise<boolean>;
      registerCommand(id: string, handler: () => void | Promise<void>): Disposable;
      openAiSidebar(initialPrompt?: string, options?: { autoSend?: boolean }): void;
      openView(pluginId: string, viewId?: string, params?: Record<string, unknown>): void;
      getTheme(): ThemeMode;
      onThemeChange(cb: (theme: ThemeMode) => void): Disposable;
      getLocale?(): LocaleCode;
      onLocaleChange?(cb: (locale: LocaleCode) => void): Disposable;
      readonly overlay?: {
        readonly supported: boolean;
        open(options: {
          id: string;
          viewId: string;
          title?: string;
          width: number;
          height: number;
          x?: number;
          y?: number;
          alwaysOnTop?: boolean;
          clickThrough?: boolean;
          selectiveClickThrough?: boolean;
          hitRegions?: Array<{ x: number; y: number; width: number; height: number }>;
          skipTaskbar?: boolean;
          focusable?: boolean;
          params?: Record<string, unknown>;
        }): Promise<{ windowId: string }>;
        close(id: string): Promise<void>;
        closeAll(): Promise<void>;
        list(): Promise<string[]>;
        setClickThrough(id: string, enabled: boolean): Promise<void>;
        setHitRegions?(
          id: string,
          regions: Array<{ x: number; y: number; width: number; height: number }> | null
        ): Promise<void>;
        setAlwaysOnTop(id: string, enabled: boolean): Promise<void>;
        setBounds(id: string, bounds: { x?: number; y?: number; width?: number; height?: number }): Promise<void>;
        startDragging(id: string): Promise<void>;
        updateParams?(id: string, params: Record<string, unknown>): Promise<void>;
      };
    };
    readonly ai: {
      registerTool<TArgs extends Record<string, unknown> = Record<string, unknown>, TResult = unknown>(tool: {
        name: string;
        description: string;
        parameters: Record<string, unknown>;
        riskLevel: "read" | "write" | "destructive";
        describeAction?: (args: TArgs) => { title: string; summary: string; items?: Array<{ label: string; detail?: string; value?: string }> };
        execute(args: TArgs, signal: AbortSignal): Promise<TResult>;
      }): Disposable;
      registerContextProvider(provider: {
        id: string;
        getSummary(): Promise<{ title: string; entityType: string; snippet?: string; metadata?: Record<string, unknown> } | null>;
      }): Disposable;
      registerSkill?(skill: {
        id: string;
        name: string;
        description: string;
        content: string;
      }): Disposable;
      inlineGenerate?(request: InlineAiRequest): Promise<InlineAiResult>;
    };
    readonly events: {
      emit(event: string, payload?: unknown): void;
      on(event: string, listener: (payload: unknown) => void): Disposable;
    };
    readonly net: {
      fetch(url: string, init?: { method?: string; headers?: Record<string, string>; body?: string }): Promise<{ status: number; headers: Record<string, string>; text(): Promise<string> }>;
    };
    readonly crossPlugin: {
      call<TReq = unknown, TRes = unknown>(targetPluginId: string, method: string, payload?: TReq): Promise<TRes>;
      expose(method: string, handler: (payload: unknown, callerPluginId: string) => Promise<unknown>): Disposable;
    };
  }

  export interface PluginViewProps {
    ctx: HostContext;
    layoutMode: LayoutMode;
    openedFile?: OpenedFileHandle;
    params?: Record<string, unknown>;
  }

  export interface PluginModule {
    manifest?: PluginManifest;
    activate(ctx: HostContext): Promise<void> | void;
    deactivate?(): Promise<void> | void;
    views?: Record<string, ComponentType<PluginViewProps>>;
  }

  export function definePlugin(mod: PluginModule): PluginModule;
}
`;

const STANDALONE_VITE_CONFIG = `import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

const SHARED_PREFIX = "\\0uoffice-shared:";
const SHARED_TARGETS = new Set([
  "react",
  "react-dom",
  "react-dom/client",
  "react/jsx-runtime",
  "react/jsx-dev-runtime",
  "@uoffice/plugin-sdk",
]);

function buildSharedShim(target: string): string {
  const guard = \`const __bridge = globalThis.__UOFFICE_SHARED__;
if (!__bridge) {
  throw new Error("[Universal Office Plugin] Host bridge globalThis.__UOFFICE_SHARED__ is unavailable.");
}\`;
  if (target === "react") {
    return \`\${guard}
const R = __bridge.react;
export default R;
export const {
  Children, Component, Fragment, Profiler, PureComponent, StrictMode, Suspense,
  cache, cloneElement, createContext, createElement, createRef, forwardRef, isValidElement,
  lazy, memo, startTransition, use, useActionState, useCallback, useContext, useDebugValue,
  useDeferredValue, useEffect, useId, useImperativeHandle, useInsertionEffect, useLayoutEffect,
  useMemo, useOptimistic, useReducer, useRef, useState, useSyncExternalStore, useTransition, version
} = R;\`;
  }
  if (target === "react-dom" || target === "react-dom/client") {
    return \`\${guard}
const RD = __bridge.reactDom;
export default RD;
export const {
  createPortal, flushSync, preconnect, prefetchDNS, preinit, preload, useFormStatus, version
} = RD;\`;
  }
  if (target === "react/jsx-runtime" || target === "react/jsx-dev-runtime") {
    return \`\${guard}
const J = __bridge.jsxRuntime;
export default J;
export const Fragment = J.Fragment;
export const jsx = J.jsx;
export const jsxs = J.jsxs;
export const jsxDEV = J.jsxDEV ?? J.jsx;\`;
  }
  return \`\${guard}
const SDK = __bridge.pluginSdk;
export default SDK;
export const definePlugin = SDK.definePlugin ?? ((mod) => mod);
export const UOFFICE_SHARED_GLOBAL = SDK.UOFFICE_SHARED_GLOBAL ?? "__UOFFICE_SHARED__";
export const getHostSharedBridge = SDK.getHostSharedBridge ?? (() => __bridge);\`;
}

function uofficeSharedBridgePlugin(): Plugin {
  return {
    name: "uoffice-shared-bridge",
    enforce: "pre",
    resolveId(source) {
      return SHARED_TARGETS.has(source) ? \`\${SHARED_PREFIX}\${source}\` : null;
    },
    load(id) {
      return id.startsWith(SHARED_PREFIX) ? buildSharedShim(id.slice(SHARED_PREFIX.length)) : null;
    },
  };
}

export default defineConfig({
  plugins: [uofficeSharedBridgePlugin(), react()],
  define: {
    "process.env.NODE_ENV": JSON.stringify("production"),
  },
  server: {
    cors: true,
    headers: { "Access-Control-Allow-Origin": "*" },
  },
  build: {
    outDir: "ui",
    emptyOutDir: true,
    sourcemap: false,
    cssCodeSplit: false,
    lib: {
      entry: "src/index.ts",
      formats: ["es"],
      fileName: () => "index.js",
      cssFileName: "style",
    },
    rollupOptions: {
      output: {
        assetFileNames: (info) => {
          const names = Array.isArray(info.names) ? info.names : info.name ? [info.name] : [];
          return names.some((n) => n.endsWith(".css")) ? "style.css" : "assets/[name][extname]";
        },
      },
    },
  },
});
`;

const STANDALONE_PACK_SCRIPT = `#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const root = process.cwd();
const manifestPath = path.join(root, "manifest.json");
if (!fs.existsSync(manifestPath)) {
  console.error("[FAIL] Missing manifest.json");
  process.exit(1);
}
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
const entryPath = path.join(root, manifest.entry?.module || "ui/index.js");
if (!fs.existsSync(entryPath)) {
  console.error("[FAIL] Entry bundle missing. Run 'npm run build' first.");
  process.exit(1);
}
if (manifest.entry?.style) {
  const stylePath = path.join(root, manifest.entry.style);
  if (!fs.existsSync(stylePath)) {
    console.error(\`[FAIL] Declared entry.style "\${manifest.entry.style}" not found. Import './style.css' in src/index.ts or remove entry.style from manifest.json.\`);
    process.exit(1);
  }
}
if (manifest.id === "com.community.my-plugin") {
  console.warn('[WARN] manifest.id is still the default placeholder "com.community.my-plugin". Please change it to a unique reverse-domain ID before publishing.');
}

const files = [];
const addFile = (rel) => {
  const abs = path.join(root, rel);
  if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
    files.push({ name: rel.replace(/\\\\/g, "/"), data: fs.readFileSync(abs) });
  }
};
const walk = (dir) => {
  const absDir = path.join(root, dir);
  if (!fs.existsSync(absDir)) return;
  for (const e of fs.readdirSync(absDir, { withFileTypes: true })) {
    const rel = path.posix.join(dir, e.name);
    if (e.isDirectory()) walk(rel);
    else if (e.isFile()) addFile(rel);
  }
};

addFile("manifest.json");
walk("ui");
walk("skills");
walk("assets");

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[i] = c >>> 0;
}
const crc32 = (b) => {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

const localParts = [];
const centralParts = [];
let offset = 0;
for (const f of files) {
  const nameBuf = Buffer.from(f.name, "utf8");
  const deflated = zlib.deflateRawSync(f.data, { level: 9 });
  const useDeflate = deflated.length < f.data.length;
  const payload = useDeflate ? deflated : f.data;
  const method = useDeflate ? 8 : 0;
  const crc = crc32(f.data);

  const lh = Buffer.alloc(30);
  lh.writeUInt32LE(0x04034b50, 0);
  lh.writeUInt16LE(20, 4);
  lh.writeUInt16LE(0x0800, 6);
  lh.writeUInt16LE(method, 8);
  lh.writeUInt32LE(crc, 14);
  lh.writeUInt32LE(payload.length, 18);
  lh.writeUInt32LE(f.data.length, 22);
  lh.writeUInt16LE(nameBuf.length, 26);
  localParts.push(lh, nameBuf, payload);

  const ch = Buffer.alloc(46);
  ch.writeUInt32LE(0x02014b50, 0);
  ch.writeUInt16LE(20, 4);
  ch.writeUInt16LE(20, 6);
  ch.writeUInt16LE(0x0800, 8);
  ch.writeUInt16LE(method, 10);
  ch.writeUInt32LE(crc, 16);
  ch.writeUInt32LE(payload.length, 20);
  ch.writeUInt32LE(f.data.length, 24);
  ch.writeUInt16LE(nameBuf.length, 28);
  ch.writeUInt32LE(offset, 42);
  centralParts.push(ch, nameBuf);

  offset += lh.length + nameBuf.length + payload.length;
}

const cd = Buffer.concat(centralParts);
const eocd = Buffer.alloc(22);
eocd.writeUInt32LE(0x06054b50, 0);
eocd.writeUInt16LE(files.length, 8);
eocd.writeUInt16LE(files.length, 10);
eocd.writeUInt32LE(cd.length, 12);
eocd.writeUInt32LE(offset, 16);

const zipBuf = Buffer.concat([...localParts, cd, eocd]);
const outDir = path.join(root, "dist");
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, \`\${manifest.id}-\${manifest.version}.uop\`);
fs.writeFileSync(outFile, zipBuf);
const sha256 = crypto.createHash("sha256").update(zipBuf).digest("hex");
console.log(\`[PACKED] \${outFile}\`);
console.log(\`  Size   : \${zipBuf.length} bytes\`);
console.log(\`  SHA-256: \${sha256}\`);
`;

export function buildStandaloneStarterZip(input: AiPluginPromptInput): {
  fileName: string;
  bytes: Uint8Array;
} {
  const name = input.name.trim() || "My Plugin";
  const pluginId = input.pluginId.trim() || suggestPluginId(name);
  const slug = pluginId.split(".").pop() || "my-plugin";
  const description = input.description.trim() || `${name} for Universal Office`;
  const permissions = resolvePermissionsFromCapabilities(
    input.capabilities,
    input.networkDomain
  );
  const rootPrefix = `uoffice-plugin-${slug}/`;

  const manifestObj = {
    schemaVersion: 1,
    id: pluginId,
    name,
    version: "0.1.0",
    minHostVersion: "0.1.0",
    description,
    icon: "assets/icon.svg",
    category: input.category,
    author: { name: "Community Developer" },
    platforms: ["windows", "macos", "android"],
    entry: { module: "ui/index.js", style: "ui/style.css" },
    contributes: {
      views: [
        {
          id: `${slug}.main`,
          title: name,
          icon: "assets/icon.svg",
          location: "sidebar",
          mobileTab: true,
        },
      ],
      ...(input.capabilities.includes("ai")
        ? {
            skills: [
              {
                id: `${slug}-guide`,
                path: "skills/guide/SKILL.md",
                name: `${name} 助手`,
                description,
              },
            ],
          }
        : {}),
    },
    permissions,
  };

  const pkgJson = {
    name: `uoffice-plugin-${slug}`,
    version: "0.1.0",
    private: true,
    type: "module",
    scripts: {
      dev: "vite build --watch",
      "dev:serve": "vite preview --port 5174 --cors",
      build: "vite build",
      typecheck: "tsc --noEmit",
      pack: "npm run build && node scripts/pack-uop.mjs",
    },
    devDependencies: {
      "@types/react": "^19.0.0",
      "@types/react-dom": "^19.0.0",
      "@vitejs/plugin-react": "^4.3.4",
      react: "^19.0.0",
      "react-dom": "^19.0.0",
      typescript: "^5.7.0",
      vite: "^6.2.0",
    },
  };

  const tsConfig = {
    compilerOptions: {
      target: "ES2022",
      module: "ESNext",
      moduleResolution: "Bundler",
      jsx: "react-jsx",
      strict: true,
      noEmit: true,
      skipLibCheck: true,
      typeRoots: ["./node_modules/@types", "./types"],
    },
    include: ["src", "types"],
  };

  const indexTs = `import { definePlugin, type Disposable, type HostContext } from "@uoffice/plugin-sdk";
import manifest from "../manifest.json";
import { MainView } from "./MainView";
import "./style.css";

let disposables: Disposable[] = [];

export default definePlugin({
  manifest: manifest as unknown as import("@uoffice/plugin-sdk").PluginManifest,
  activate(ctx: HostContext) {
    disposables = [];
    if (manifest.permissions.includes("ai:read-active-context")) {
      disposables.push(
        ctx.ai.registerContextProvider({
          id: "${slug}-context",
          async getSummary() {
            return {
              title: "${name}",
              entityType: "${slug}",
              snippet: "${description.replace(/"/g, '\\"')}",
            };
          },
        })
      );
    }
  },
  deactivate() {
    disposables.forEach((d) => d.dispose());
    disposables = [];
  },
  views: {
    "${slug}.main": MainView,
  },
});
`;

  const mainViewTsx = `import { useEffect, useState } from "react";
import type { PluginViewProps } from "@uoffice/plugin-sdk";

export function MainView({ ctx, layoutMode }: PluginViewProps) {
  const isMobile = layoutMode === "mobile";
  const [text, setText] = useState("");
  const [items, setItems] = useState<string[]>([]);

  useEffect(() => {
    void ctx.storage.kv.get<string[]>("items").then((saved) => {
      if (Array.isArray(saved)) setItems(saved);
    });
  }, [ctx]);

  // 移动端如有二级详情页或全屏浮层，监听 host:mobile-back 逐层消费硬件返回键
  useEffect(() => {
    if (!isMobile) return;
    const sub = ctx.events.on("host:mobile-back", (_payload) => {
      // 示例：若当前打开了抽屉/详情页，关闭它并设置 (payload as { handled?: boolean }).handled = true
    });
    return () => sub.dispose();
  }, [ctx, isMobile]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    const next = [text.trim(), ...items];
    setItems(next);
    setText("");
    await ctx.storage.kv.set("items", next);
    ctx.ui.toast("已保存", "success");
  };

  return (
    <div className={\`uo-plug-root \${isMobile ? "is-mobile" : ""}\`}>
      <div className="uo-plug-container">
        <header className="uo-plug-header">
          <h1>${name}</h1>
          <p>${description}</p>
        </header>
        <form onSubmit={handleAdd} className="uo-plug-form">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="输入内容测试本地持久化..."
          />
          <button type="submit">保存</button>
        </form>
        <ul className="uo-plug-list">
          {items.map((item, idx) => (
            <li key={idx}>{item}</li>
          ))}
        </ul>
      </div>
    </div>
  );
}
`;

  const styleCss = `.uo-plug-root {
  flex: 1;
  width: 100%;
  height: 100%;
  min-width: 0;
  min-height: 0;
  box-sizing: border-box;
  overflow-x: hidden;
  overflow-y: auto;
  background: var(--uo-bg-app, #ffffff);
  color: var(--uo-text-primary, #111315);
  padding: 24px;
}
.uo-plug-root.is-mobile {
  padding: 16px 16px max(24px, env(safe-area-inset-bottom, 0px));
}
.uo-plug-container {
  width: 100%;
  max-width: 720px;
  min-width: 0;
  margin: 0 auto;
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.uo-plug-header h1 { margin: 0; font-size: 20px; font-weight: 600; }
.uo-plug-header p { margin: 4px 0 0; font-size: 13px; color: var(--uo-text-secondary, #525866); }
.uo-plug-form { display: flex; gap: 8px; min-width: 0; }
.uo-plug-form input {
  flex: 1;
  min-width: 0;
  height: 36px;
  padding: 0 12px;
  border-radius: 8px;
  border: 1px solid var(--uo-border, #e2e2e2);
  background: var(--uo-bg-surface, #ffffff);
  color: inherit;
}
.uo-plug-form button {
  height: 36px;
  padding: 0 16px;
  border-radius: 8px;
  border: none;
  background: var(--uo-accent, #1a56db);
  color: #ffffff;
  cursor: pointer;
  font-weight: 500;
  white-space: nowrap;
  flex-shrink: 0;
}
.uo-plug-root.is-mobile .uo-plug-form input,
.uo-plug-root.is-mobile .uo-plug-form button {
  height: 42px;
  border-radius: 10px;
  font-size: 14px;
}
.uo-plug-list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
.uo-plug-list li {
  padding: 12px 14px;
  border-radius: 10px;
  border: 1px solid var(--uo-border, #e2e2e2);
  background: var(--uo-bg-surface, #ffffff);
  user-select: text;
  word-break: break-word;
}
`;

  const skillMd = `---
name: ${name} 助手
description: ${description}
---

# ${name} 使用技能

当用户希望操作「${name}」时，请优先使用本插件注册的工具完成查询或写入；任何写操作前须向用户清晰展示变更摘要。回复兼顾桌面与手机窄屏阅读，结论前置、控制表格列数不超过 3 列。
`;

  const readmeMd = `# ${name} (${pluginId})

独立开箱即用的 Universal Office 插件工程（无需克隆主仓库）。

## 快速开发（含 AI 辅助）

1. 解压后用 Cursor / Claude Code / Antigravity / VS Code 打开本文件夹。
2. 安装依赖：\`npm install\`
3. 将目录内的 \`AI_PROMPT.md\` 发给你的 AI 编程助手，让它直接按需求补全代码。
4. **开发期热重载**：运行 \`npm run dev\`（实时监听编译输出到 \`ui/\`），在 Universal Office「扩展市场 → 开发者中心 → 本地调试与成包测试 → 源码目录热重载」中选择本项目文件夹挂载，保存代码即自动热刷新。
5. **发版前 \`.uop\` 验收与发布**：运行 \`npm run pack\` 生成 \`dist/${pluginId}-0.1.0.uop\` 与 SHA-256 后，切到「扩展市场 → 开发者中心 → 本地调试与成包测试 → 测试 \`.uop\` 安装包」拖入或选择该 \`.uop\` 走真实体检与安装链路实测，确认无误后直接点「验收通过 · 直接发布」（也可从目录挂载卡片直接点击「打包发布」）。
6. 投稿上架官方市场（可选手动方式）：推荐使用客户端一键双通道发布（免登录网关 / GitHub 自动 Fork 提 PR），也可自行托管 Release 后向 \`https://github.com/linyanyuan/universal-office-registry\` 提交 PR。
`;

  const defaultIconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="none">
  <defs>
    <linearGradient id="uo-starter-bg" x1="4" y1="2" x2="44" y2="46" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#3B82F6"/>
      <stop offset="100%" stop-color="#1D4ED8"/>
    </linearGradient>
  </defs>
  <rect width="48" height="48" rx="12" fill="url(#uo-starter-bg)"/>
  <rect x="0.75" y="0.75" width="46.5" height="46.5" rx="11.25" stroke="#FFFFFF" stroke-opacity="0.22" stroke-width="1.5"/>
  <rect x="12" y="12" width="10.5" height="10.5" rx="3" fill="#FFFFFF"/>
  <rect x="25.5" y="12" width="10.5" height="10.5" rx="3" fill="#FFFFFF" fill-opacity="0.55"/>
  <rect x="12" y="25.5" width="10.5" height="10.5" rx="3" fill="#FFFFFF" fill-opacity="0.78"/>
  <path d="M30.75 25.5v10.5M25.5 30.75H36" stroke="#FFFFFF" stroke-width="3" stroke-linecap="round"/>
</svg>
`;

  const files: Record<string, string> = {
    [`${rootPrefix}manifest.json`]: JSON.stringify(manifestObj, null, 2) + "\n",
    [`${rootPrefix}package.json`]: JSON.stringify(pkgJson, null, 2) + "\n",
    [`${rootPrefix}tsconfig.json`]: JSON.stringify(tsConfig, null, 2) + "\n",
    [`${rootPrefix}vite.config.ts`]: STANDALONE_VITE_CONFIG,
    [`${rootPrefix}types/uoffice-plugin-sdk.d.ts`]: STANDALONE_SDK_DTS,
    [`${rootPrefix}scripts/pack-uop.mjs`]: STANDALONE_PACK_SCRIPT,
    [`${rootPrefix}assets/icon.svg`]: defaultIconSvg,
    [`${rootPrefix}src/index.ts`]: indexTs,
    [`${rootPrefix}src/MainView.tsx`]: mainViewTsx,
    [`${rootPrefix}src/style.css`]: styleCss,
    [`${rootPrefix}skills/guide/SKILL.md`]: skillMd,
    [`${rootPrefix}AI_PROMPT.md`]: buildAiPluginPrompt(input),
    [`${rootPrefix}README.md`]: readmeMd,
  };

  return {
    fileName: `uoffice-plugin-${slug}-starter.zip`,
    bytes: buildStoreZip(files),
  };
}

// ============================================================================
// Pure Declarative Theme Pack AI Master Prompt & Standalone Starter ZIP
// ============================================================================

const STANDALONE_THEME_PACK_SCRIPT = `#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const REQUIRED_COLOR_KEYS = [
  "bgApp",
  "bgSurface",
  "bgSubtle",
  "bgMuted",
  "border",
  "textPrimary",
  "textSecondary",
  "textMuted",
  "accent",
];

const ALLOWED_COLOR_KEYS = new Set([
  ...REQUIRED_COLOR_KEYS,
  "bgHigh",
  "bgHighest",
  "accentSoft",
  "accentContainer",
  "onAccentContainer",
  "success",
  "warning",
  "error",
]);

function isSafeColorLiteral(raw) {
  if (typeof raw !== "string") return false;
  const s = raw.trim();
  if (s.startsWith("#")) {
    const hex = s.slice(1);
    return (hex.length === 3 || hex.length === 4 || hex.length === 6 || hex.length === 8) && /^[0-9a-fA-F]+$/.test(hex);
  }
  const lower = s.toLowerCase();
  const funcs = [
    ["rgb(", false],
    ["rgba(", false],
    ["hsl(", true],
    ["hsla(", true],
    ["oklch(", true],
  ];
  for (const [prefix, allowAngle] of funcs) {
    if (lower.startsWith(prefix) && lower.endsWith(")")) {
      const inner = lower.slice(prefix.length, -1).trim();
      if (!inner || inner.includes("//") || inner.includes(",,") || inner.includes("..") || !/[0-9]/.test(inner)) {
        return false;
      }
      const cleaned = allowAngle
        ? inner
            .replaceAll("grad", "")
            .replaceAll("turn", "")
            .replaceAll("deg", "")
            .replaceAll("rad", "")
            .replaceAll("none", "0")
        : inner.replaceAll("none", "0");
      if (!/[0-9]/.test(cleaned)) return false;
      return /^[0-9.%,/\\s]+$/.test(cleaned);
    }
  }
  return false;
}

function fail(msg) {
  console.error(\`[FAIL] \${msg}\`);
  process.exit(1);
}

const root = process.cwd();
const manifestPath = path.join(root, "manifest.json");
if (!fs.existsSync(manifestPath)) {
  fail("Missing manifest.json");
}

let manifest;
try {
  manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
} catch (err) {
  fail(\`Invalid manifest.json: \${err.message}\`);
}

if (manifest.schemaVersion !== 1) fail("manifest.schemaVersion must be 1");
if (manifest.kind !== "theme") fail('manifest.kind must be "theme"');
if (typeof manifest.id !== "string" || !/^[a-z0-9][a-z0-9.-]{2,63}$/.test(manifest.id)) {
  fail("manifest.id must be a valid reverse-domain identifier (lowercase letters, digits, dots, hyphens)");
}
if (typeof manifest.version !== "string" || !manifest.version.trim()) {
  fail("manifest.version is required");
}
if (!Array.isArray(manifest.permissions) || manifest.permissions.length > 0) {
  fail("Pure declarative theme packages must declare permissions: []");
}
if (manifest.entry?.module) {
  fail("Theme packages cannot declare entry.module (pure declarative JSON only)");
}

const themes = manifest.contributes?.themes;
if (!Array.isArray(themes) || themes.length === 0) {
  fail("manifest.contributes.themes must be a non-empty array");
}

function resolveInsideRoot(relPath) {
  const normalized = relPath.replace(/\\\\/g, "/").replace(/^\\.\\//, "");
  const abs = path.resolve(root, normalized);
  const rel = path.relative(root, abs);
  if (rel.startsWith("..") || path.isAbsolute(rel)) {
    fail(\`Path escapes project root: \${relPath}\`);
  }
  return { abs, norm: normalized };
}

const ALLOWED_ARTWORK_FITS = new Set(["cover", "contain", "tile"]);
const ALLOWED_ARTWORK_SLOTS = new Set([
  "top-left",
  "top-center",
  "top-right",
  "bottom-left",
  "bottom-center",
  "bottom-right",
  "brand-badge",
]);
const ALLOWED_ARTWORK_EXTS = new Set([".png", ".webp", ".jpg", ".jpeg", ".svg"]);
const MAX_ARTWORK_BYTES = 4 * 1024 * 1024;

function validateArtworkAsset(relPath, ownerLabel) {
  if (typeof relPath !== "string" || !relPath.trim()) {
    fail(\`\${ownerLabel}: asset path must be a non-empty string\`);
  }
  const clean = relPath.trim().replace(/\\\\/g, "/");
  if (/^https?:\\/\\/|^data:/i.test(clean) || clean.includes("..") || !clean.startsWith("assets/")) {
    fail(\`\${ownerLabel}: artwork asset must be a local path strictly under assets/: \${relPath}\`);
  }
  const ext = path.extname(clean).toLowerCase();
  if (!ALLOWED_ARTWORK_EXTS.has(ext)) {
    fail(\`\${ownerLabel}: unsupported artwork extension "\${ext}" (allowed: png, webp, jpg, jpeg, svg)\`);
  }
  const { abs, norm } = resolveInsideRoot(clean);
  if (!fs.existsSync(abs)) {
    fail(\`\${ownerLabel}: referenced artwork file missing: \${norm}\`);
  }
  const buf = fs.readFileSync(abs);
  if (buf.length === 0 || buf.length > MAX_ARTWORK_BYTES) {
    fail(\`\${ownerLabel}: artwork file must be > 0 B and <= 4 MB: \${norm}\`);
  }
  if (ext === ".svg") {
    const svgText = buf.toString("utf8");
    const sanitizedSvg = svgText.replace(
      /\\bxmlns(?::(?:svg|xlink))?\\s*=\\s*(['"])https?:\\/\\/www\\.w3\\.org\\/(?:2000\\/svg|1999\\/xlink)\\1/gi,
      ""
    );
    if (/<script\\b|<foreignObject\\b|<(?:animate|set)\\b|(?:^|[\\s<>/"'])on[a-z]+\\s*=|\\bxlink:href\\s*=|javascript:|vbscript:|<!DOCTYPE\\b|<!ENTITY\\b|@import\\b|https?:\\/\\//i.test(sanitizedSvg)) {
      fail(\`\${ownerLabel}: SVG artwork fails security check: \${norm}\`);
    }
  }
}

function validatePaletteFile(relPath, expectedMode) {
  const { abs, norm } = resolveInsideRoot(relPath);
  if (!fs.existsSync(abs)) {
    fail(\`Missing theme palette file: \${norm}\`);
  }
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(abs, "utf8"));
  } catch (err) {
    fail(\`Invalid JSON in \${norm}: \${err.message}\`);
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    fail(\`\${norm}: root must be a JSON object\`);
  }
  if (parsed.mode !== expectedMode) {
    fail(\`\${norm}: mode "\${String(parsed.mode)}" does not match expected "\${expectedMode}"\`);
  }
  if (!parsed.colors || typeof parsed.colors !== "object" || Array.isArray(parsed.colors)) {
    fail(\`\${norm}: missing colors object\`);
  }
  for (const key of REQUIRED_COLOR_KEYS) {
    if (!isSafeColorLiteral(parsed.colors[key])) {
      fail(\`\${norm}: missing or invalid required color "\${key}"\`);
    }
  }
  for (const [k, v] of Object.entries(parsed.colors)) {
    if (!ALLOWED_COLOR_KEYS.has(k)) {
      fail(\`\${norm}: unsupported color token "\${k}"\`);
    }
    if (!isSafeColorLiteral(v)) {
      fail(\`\${norm}: unsafe color literal for "\${k}": \${String(v)}\`);
    }
  }
  if (parsed.artwork !== undefined) {
    if (!parsed.artwork || typeof parsed.artwork !== "object" || Array.isArray(parsed.artwork)) {
      fail(\`\${norm}: artwork must be an object\`);
    }
    const art = parsed.artwork;
    if (art.backgroundImage !== undefined) {
      validateArtworkAsset(art.backgroundImage, \`\${norm} artwork.backgroundImage\`);
    }
    if (art.backgroundFit !== undefined && !ALLOWED_ARTWORK_FITS.has(art.backgroundFit)) {
      fail(\`\${norm}: invalid artwork.backgroundFit "\${String(art.backgroundFit)}"\`);
    }
    if (art.backgroundOpacity !== undefined && (typeof art.backgroundOpacity !== "number" || art.backgroundOpacity < 0 || art.backgroundOpacity > 1)) {
      fail(\`\${norm}: artwork.backgroundOpacity must be a number in [0, 1]\`);
    }
    if (art.surfaceGlassOpacity !== undefined && (typeof art.surfaceGlassOpacity !== "number" || art.surfaceGlassOpacity < 0.5 || art.surfaceGlassOpacity > 1)) {
      fail(\`\${norm}: artwork.surfaceGlassOpacity must be a number in [0.5, 1]\`);
    }
    if (art.surfaceBlurPx !== undefined && (typeof art.surfaceBlurPx !== "number" || art.surfaceBlurPx < 0 || art.surfaceBlurPx > 24)) {
      fail(\`\${norm}: artwork.surfaceBlurPx must be a number in [0, 24]\`);
    }
    if (art.decorations !== undefined) {
      if (!Array.isArray(art.decorations) || art.decorations.length > 6) {
        fail(\`\${norm}: artwork.decorations must be an array of at most 6 items\`);
      }
      for (let i = 0; i < art.decorations.length; i += 1) {
        const d = art.decorations[i];
        if (!d || typeof d !== "object") fail(\`\${norm}: artwork.decorations[\${i}] must be an object\`);
        if (!ALLOWED_ARTWORK_SLOTS.has(d.slot)) {
          fail(\`\${norm}: invalid artwork.decorations[\${i}].slot "\${String(d.slot)}"\`);
        }
        validateArtworkAsset(d.image, \`\${norm} artwork.decorations[\${i}].image\`);
        if (d.widthPx !== undefined && (typeof d.widthPx !== "number" || d.widthPx < 16 || d.widthPx > 420)) {
          fail(\`\${norm}: artwork.decorations[\${i}].widthPx must be in [16, 420]\`);
        }
        if (d.opacity !== undefined && (typeof d.opacity !== "number" || d.opacity < 0.05 || d.opacity > 1)) {
          fail(\`\${norm}: artwork.decorations[\${i}].opacity must be in [0.05, 1]\`);
        }
        if (d.offsetX !== undefined && (typeof d.offsetX !== "number" || d.offsetX < -64 || d.offsetX > 64)) {
          fail(\`\${norm}: artwork.decorations[\${i}].offsetX must be in [-64, 64]\`);
        }
        if (d.offsetY !== undefined && (typeof d.offsetY !== "number" || d.offsetY < -64 || d.offsetY > 64)) {
          fail(\`\${norm}: artwork.decorations[\${i}].offsetY must be in [-64, 64]\`);
        }
      }
    }
  }
}

const seenThemeIds = new Set();
for (const theme of themes) {
  if (!theme || typeof theme !== "object") fail("Invalid entry in contributes.themes");
  if (typeof theme.id !== "string" || !theme.id.trim()) fail("Each theme entry requires a non-empty id");
  if (seenThemeIds.has(theme.id)) fail(\`Duplicate theme id "\${theme.id}"\`);
  seenThemeIds.add(theme.id);
  if (typeof theme.label !== "string" || !theme.label.trim()) fail(\`Theme "\${theme.id}" requires a label\`);
  const modes = theme.modes;
  if (!modes || (!modes.light && !modes.dark)) {
    fail(\`Theme "\${theme.id}" must declare at least one of modes.light or modes.dark\`);
  }
  if (modes.light) validatePaletteFile(modes.light, "light");
  if (modes.dark) validatePaletteFile(modes.dark, "dark");
  if (Array.isArray(theme.previewSwatches)) {
    for (const sw of theme.previewSwatches) {
      if (!isSafeColorLiteral(sw)) {
        fail(\`Theme "\${theme.id}" contains invalid previewSwatch: \${String(sw)}\`);
      }
    }
  }
}

if (typeof manifest.icon === "string" && manifest.icon.endsWith(".svg")) {
  const { abs, norm } = resolveInsideRoot(manifest.icon);
  if (!fs.existsSync(abs)) {
    fail(\`Declared icon missing: \${norm}\`);
  }
  const svgBuf = fs.readFileSync(abs);
  if (svgBuf.length > 32 * 1024) {
    fail(\`SVG icon exceeds 32 KB limit: \${norm}\`);
  }
  const svgText = svgBuf.toString("utf8");
  const sanitizedSvg = svgText.replace(
    /\\bxmlns(?::(?:svg|xlink))?\\s*=\\s*(['"])https?:\\/\\/www\\.w3\\.org\\/(?:2000\\/svg|1999\\/xlink)\\1/gi,
    ""
  );
  if (/<script\\b|<foreignObject\\b|<(?:animate|set)\\b|(?:^|[\\s<>/"'])on[a-z]+\\s*=|\\bxlink:href\\s*=|javascript:|vbscript:|<!DOCTYPE\\b|<!ENTITY\\b|@import\\b|https?:\\/\\//i.test(sanitizedSvg)) {
    fail(\`SVG icon fails security check (disallowed script/handler/foreignObject/external URL): \${norm}\`);
  }
}

const files = [];
const addFile = (rel) => {
  const abs = path.join(root, rel);
  if (fs.existsSync(abs) && fs.statSync(abs).isFile()) {
    files.push({ name: rel.replace(/\\\\/g, "/"), data: fs.readFileSync(abs) });
  }
};
const walk = (dir) => {
  const absDir = path.join(root, dir);
  if (!fs.existsSync(absDir)) return;
  for (const e of fs.readdirSync(absDir, { withFileTypes: true })) {
    if (e.name.startsWith(".")) continue;
    const rel = path.posix.join(dir, e.name);
    if (e.isDirectory()) walk(rel);
    else if (e.isFile()) addFile(rel);
  }
};

addFile("manifest.json");
walk("theme");
walk("assets");
files.sort((a, b) => a.name.localeCompare(b.name));

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
  CRC_TABLE[i] = c >>> 0;
}
const crc32 = (b) => {
  let c = 0xffffffff;
  for (let i = 0; i < b.length; i++) c = CRC_TABLE[(c ^ b[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

const localParts = [];
const centralParts = [];
let offset = 0;
for (const f of files) {
  const nameBuf = Buffer.from(f.name, "utf8");
  const deflated = zlib.deflateRawSync(f.data, { level: 9 });
  const useDeflate = deflated.length < f.data.length;
  const payload = useDeflate ? deflated : f.data;
  const method = useDeflate ? 8 : 0;
  const crc = crc32(f.data);

  const lh = Buffer.alloc(30);
  lh.writeUInt32LE(0x04034b50, 0);
  lh.writeUInt16LE(20, 4);
  lh.writeUInt16LE(0x0800, 6);
  lh.writeUInt16LE(method, 8);
  lh.writeUInt32LE(crc, 14);
  lh.writeUInt32LE(payload.length, 18);
  lh.writeUInt32LE(f.data.length, 22);
  lh.writeUInt16LE(nameBuf.length, 26);
  localParts.push(lh, nameBuf, payload);

  const ch = Buffer.alloc(46);
  ch.writeUInt32LE(0x02014b50, 0);
  ch.writeUInt16LE(20, 4);
  ch.writeUInt16LE(20, 6);
  ch.writeUInt16LE(0x0800, 8);
  ch.writeUInt16LE(method, 10);
  ch.writeUInt32LE(crc, 16);
  ch.writeUInt32LE(payload.length, 20);
  ch.writeUInt32LE(f.data.length, 24);
  ch.writeUInt16LE(nameBuf.length, 28);
  ch.writeUInt32LE(offset, 42);
  centralParts.push(ch, nameBuf);

  offset += lh.length + nameBuf.length + payload.length;
}

const cd = Buffer.concat(centralParts);
const eocd = Buffer.alloc(22);
eocd.writeUInt32LE(0x06054b50, 0);
eocd.writeUInt16LE(files.length, 8);
eocd.writeUInt16LE(files.length, 10);
eocd.writeUInt32LE(cd.length, 12);
eocd.writeUInt32LE(offset, 16);

const zipBuf = Buffer.concat([...localParts, cd, eocd]);
const outDir = path.join(root, "dist");
fs.mkdirSync(outDir, { recursive: true });
const outFile = path.join(outDir, \`\${manifest.id}-\${manifest.version}.uop\`);
fs.writeFileSync(outFile, zipBuf);
const sha256 = crypto.createHash("sha256").update(zipBuf).digest("hex");
console.log(\`[PACKED] \${outFile}\`);
console.log(\`  Files  : \${files.map((f) => f.name).join(", ")}\`);
console.log(\`  Size   : \${zipBuf.length} bytes\`);
console.log(\`  SHA-256: \${sha256}\`);
`;

export function buildThemeAiPrompt(input?: ThemeStarterPromptInput): string {
  const name = input?.name?.trim() || "（由用户指定主题名称）";
  const nameEn = input?.nameEn?.trim() || "（Optional English Name）";
  const pluginId =
    input?.pluginId?.trim() ||
    (input?.nameEn?.trim() || input?.name?.trim()
      ? suggestThemePluginId(input?.nameEn?.trim() || input?.name?.trim() || "")
      : "com.community.theme.my-theme");
  const category = input?.category?.trim() || "极简中性";
  const desc =
    input?.description?.trim() ||
    "（请根据用户的色彩情绪、材质灵感、明暗偏好与使用场景从零原创设计；若用户尚未说明具体风格，请先用一句话简短询问其理想氛围或主色倾向，不要默认套用任何既有固定配色模板。）";

  return `你是一名精通现代 UI 色彩系统、无障碍对比度与桌面/移动端界面层次设计的 Universal Office（万能办公）主题设计专家。
请在当前目录为我设计并生成一个**纯声明式、零代码、零权限**的 Universal Office 外观主题包（\`kind: "theme"\`，\`permissions: []\`），并可直接打包为 \`.uop\` 安装包。

## 1. 主题目标与创作方向（零预设偏见）
- 主题名称：${name}
- 英文名称：${nameEn}
- 主题 ID：\`${pluginId}\`（反向域名格式，仅限小写字母、数字、点、连字符）
- 主题分类：${category}（可选：\`极简中性 | 浅色护眼 | 深色极客 | 品牌配色 | 高对比度 | 季节插画\`）
- 设计方向与需求：
  ${desc}
- **重要创作原则**：不要预设或照搬任何固定风格（例如不要默认强行输出泛黄纸张、青绿竹色或赛博紫粉），请严格依据上述设计方向独立推导色相、明度阶梯、饱和度克制策略与昼夜双模式情绪连贯性。

## 2. 纯声明式 \`.uop\` 主题包结构（必须严格遵守）
主题包**不包含任何 JavaScript 或自定义 CSS 文件**（严禁声明 \`entry.module\`），权限数组必须为空（\`permissions: []\`）：
\`\`\`text
.
├── manifest.json        # 主题元数据与 contributes.themes[] 声明
├── theme/
│   ├── light.json       # 浅色模式色板（mode: "light"，可选 artwork 底图/挂饰配置）
│   └── dark.json        # 深色模式色板（mode: "dark"，可选 artwork 底图/挂饰配置）
├── assets/
│   ├── icon.svg         # 48×48 透明底极简矢量图标
│   └── ...              # （可选）本地底图与边角挂饰图片（png/webp/jpg/svg，单文件 ≤ 4 MB）
└── scripts/
    └── pack-theme.mjs   # 零依赖校验并打包 dist/<id>-<version>.uop
\`\`\`

### \`manifest.json\` 核心字段与多变体支持
- 必填顶层字段：\`schemaVersion: 1\`、\`kind: "theme"\`、\`id\`、\`name\`、\`nameEn?\`、\`version\`、\`minHostVersion: "0.2.22"\`、\`description\`、\`icon: "assets/icon.svg"\`、\`category\`、\`author: { "name": "..." }\`、\`platforms: ["windows", "macos", "android"]\`、\`permissions: []\`。
- \`contributes.themes[]\`（数组，**支持单包内提供多个主题变体**，例如标准版 + 高对比/柔和变体）：
  \`\`\`json
  "contributes": {
    "themes": [
      {
        "id": "default-variant",
        "label": "主题中文名",
        "labelEn": "Theme Name",
        "modes": {
          "light": "theme/light.json",
          "dark": "theme/dark.json"
        },
        "previewSwatches": ["#F8F9FA", "#FFFFFF", "#2563EB", "#141518"]
      }
    ]
  }
  \`\`\`
  - 每个变体须有唯一 \`id\`、中英文名称 \`label\` / \`labelEn\`，并在 \`modes\` 中至少声明 \`light\` 或 \`dark\` 之一（强烈建议同时提供浅色与深色两套精心调校的色板）。
  - \`previewSwatches\` 建议提供 4 个具代表性的安全色值（例如 \`[bgApp, bgSurface, accent, textPrimary]\` 或浅/深核心色带），用于市场卡片与详情页色板预览。

## 3. 完整色板 Token 契约（9 必填 + 8 可选）
每个 \`theme/*.json\` 必须遵循 \`{ "mode": "light" | "dark", "colors": { ... } }\` 结构，仅允许以下 **17 个白名单 Token**（出现未知键名或非法色值会被宿主校验拒绝；宿主保留的字体变量 \`--uo-font-*\` 与公文红头色 \`--uo-official-red\` 不可覆盖）：

### 必填 Token（9 项，缺一不可）
| Token | 映射宿主变量 | 界面职责与层级建议 |
| :--- | :--- | :--- |
| \`bgApp\` | \`--uo-bg-app\` | 应用最外层画布 / 活动栏 / 标题栏底色 |
| \`bgSurface\` | \`--uo-bg-surface\` / \`--uo-bg-elevated\` | 主内容卡片、文档纸面、弹窗与主工作区表面 |
| \`bgSubtle\` | \`--uo-bg-subtle\` | 侧边栏、工具栏、次级面板与弱化容器 |
| \`bgMuted\` | \`--uo-bg-muted\` | 悬停底、标签底、输入框凹槽与中性分段背景 |
| \`border\` | \`--uo-border\` | 1px 细分割线、卡片边框与输入描边 |
| \`textPrimary\` | \`--uo-text-primary\` | 正文、标题与核心可读信息 |
| \`textSecondary\` | \`--uo-text-secondary\` | 次级说明、标签文字与图标默认色 |
| \`textMuted\` | \`--uo-text-muted\` | 占位符、辅助时间戳与弱提示 |
| \`accent\` | \`--uo-accent\` / \`--color-office-blue\` | 品牌主强调色、主按钮、焦点环与激活态 |

### 可选 Token（8 项，强烈建议显式精调而非依赖自动推导）
| Token | 映射宿主变量 | 界面职责与层级建议 |
| :--- | :--- | :--- |
| \`bgHigh\` | \`--color-{mode}-surface-container-high\` | 高于 \`bgMuted\` 一级的容器层次 |
| \`bgHighest\` | \`--color-{mode}-surface-container-highest\` | 最高级中性表面（如开关轨道、徽章底） |
| \`accentSoft\` | \`--uo-accent-soft\` | 主强调色悬停 / 柔和态 |
| \`accentContainer\` | \`--color-{mode}-secondary-container\` | 选中项胶囊、高亮标签与激活工具按钮背景 |
| \`onAccentContainer\` | \`--color-{mode}-on-secondary-container\` | \`accentContainer\` 上的高对比文字与图标色 |
| \`success\` | \`--uo-success\` | 成功 / 健康 / 在线状态语义色 |
| \`warning\` | \`--uo-warning\` | 警告 / 提醒 / 待确认语义色 |
| \`error\` | \`--uo-error\` | 错误 / 危险操作语义色 |

## 3.5 可选声明式底图与边角挂饰（\`artwork\`，按浅色/深色独立配置）
纯色主题可直接省略 \`artwork\` 字段；若希望打造水墨/季节/毛玻璃氛围主题，可在 \`theme/light.json\` 与 \`theme/dark.json\` 顶层分别添加可选 \`artwork\` 对象：
\`\`\`json
{
  "mode": "light",
  "colors": { "...": "..." },
  "artwork": {
    "backgroundImage": "assets/bg-light.webp",
    "backgroundFit": "cover",
    "backgroundOpacity": 0.9,
    "surfaceGlassOpacity": 0.82,
    "surfaceBlurPx": 8,
    "decorations": [
      {
        "slot": "top-right",
        "image": "assets/deco-light-0.svg",
        "widthPx": 180,
        "opacity": 0.9,
        "offsetX": 0,
        "offsetY": 0
      },
      {
        "slot": "brand-badge",
        "image": "assets/badge-light.svg",
        "widthPx": 22,
        "opacity": 0.95
      }
    ]
  }
}
\`\`\`
- **字段说明**：
  - \`backgroundImage?\`：底图路径，严格限定为包内 \`assets/*\` 本地文件（支持 \`.png\` / \`.webp\` / \`.jpg\` / \`.jpeg\` / \`.svg\`）。
  - \`backgroundFit?\`：\`"cover"\`（默认铺满）| \`"contain"\`（完整适应）| \`"tile"\`（无缝平铺）。
  - \`backgroundOpacity?\`：底图不透明度，\`0\`–\`1\`（推荐 \`0.1\`–\`1\`，默认 \`0.9\`）。
  - \`surfaceGlassOpacity?\`：主面板毛玻璃不透明度，\`0.5\`–\`1\`（推荐 \`0.55\`–\`0.96\`，设置底图时默认 \`0.82\`，兼顾底图透出与正文可读性）。
  - \`surfaceBlurPx?\`：毛玻璃背景模糊半径，\`0\`–\`24\`（默认 \`8\` px）。
  - \`decorations?\`：最多 **6** 个挂饰（宿主一律以 \`pointer-events: none\` 渲染，绝不拦截点击），每项支持：
    - \`slot\`（7 个合法槽位）：\`"top-left"\` | \`"top-center"\` | \`"top-right"\` | \`"bottom-left"\` | \`"bottom-center"\` | \`"bottom-right"\` | \`"brand-badge"\`；
    - \`image\`：严格限定为包内 \`assets/*\` 相对路径；
    - \`widthPx?\`：逻辑宽度 \`16\`–\`420\` px（\`brand-badge\` 建议 \`18\`–\`28\` px）；
    - \`opacity?\`：\`0.05\`–\`1\`（默认 \`1\`）；
    - \`offsetX?\` / \`offsetY?\`：微调偏移 \`-64\`–\`64\` px（默认 \`0\`）。
- **Artwork 安全与移动端竖屏适配红线**：
  - **仅允许本地 \`assets/*\` 路径**，严禁 \`http(s)://\` 外链、\`data:\` 内联 URI 或 \`../\` 路径穿越；
  - 单个图片资源体积 **≤ 4 MB**；
  - 所有 \`.svg\` 挂饰或底图均须通过严格安全校验（严禁 \`<script>\`、\`<foreignObject>\`、\`<animate>\`/\`<set>\`、\`on*\` 事件属性、\`xlink:href\`、\`javascript:\`、\`<!DOCTYPE>\`、\`<!ENTITY>\`、\`@import\` 或外部 \`url(...)\`）；
  - **移动端竖屏防遮挡与可读性**：手机竖屏仅 \`360–430px\` 宽，边角挂饰 \`widthPx\` 建议控制在 **\`≤ 180px\`**（避免大挂饰横跨屏幕干扰顶栏、底栏与正文）；启用底图时 \`surfaceGlassOpacity\` 建议 **\`≥ 0.82\`**（浅色模式推荐 \`0.85–0.94\`），确保户外高亮度手机屏下正文、时间戳与列表分割线依然清晰锐利。

## 4. 安全色值字面量约束、WCAG 对比度与移动端层次标准
1. **安全色值白名单**：仅允许标准纯色字面量：\`#RGB\`、\`#RGBA\`、\`#RRGGBB\`、\`#RRGGBBAA\`、\`rgb(...)\`、\`rgba(...)\`、\`hsl(...)\`、\`hsla(...)\`、\`oklch(...)\`（**推荐统一使用 6 位 Hex \`#RRGGBB\`**，确保自动明度混色、防闪烁启动缓存与色板芯片展示最稳定）。
   - **严禁**使用 \`var(...)\`、\`calc(...)\`、\`color-mix(...)\`、\`linear-gradient(...)\`、\`url(...)\` 或任何包含分号/注释的表达式。
2. **WCAG AA / AAA 可读性硬指标**：
   - \`textPrimary\` 对比 \`bgSurface\` 与 \`bgApp\`：**建议达到 AAA ≥ 7:1**（最低必须 ≥ 4.5:1）；
   - \`textSecondary\` 对比 \`bgSurface\` 与 \`bgSubtle\`：**必须达到 AA ≥ 4.5:1**；
   - \`textMuted\` 对比 \`bgSurface\`：**≥ 3.0:1**（辅助信息可辨识不发虚）；
   - \`onAccentContainer\` 对比 \`accentContainer\`：**≥ 4.5:1**；
   - 主按钮前景色（通常为 \`#FFFFFF\`）对比 \`accent\`：**≥ 4.5:1**（大字号/粗体控件最低 ≥ 3.0:1）；
   - 表面层级遵循清晰单调的明度阶梯（浅色模式从 \`bgSurface\` → \`bgApp\`/\`bgSubtle\` → \`bgMuted\` → \`bgHigh\` → \`bgHighest\` 细腻递进；深色模式从 \`bgApp\` → \`bgSurface\` → \`bgSubtle\` → \`bgMuted\` → \`bgHigh\` → \`bgHighest\` 逐层抬升），避免死黑 \`#000000\` 刺眼高反差（高对比度无障碍主题除外）。
3. **移动端双端界面层级校验**：
   - 手机端高频使用底部 Tab 导航、分组卡片与底部抽屉（Bottom Sheet），\`bgApp\`（画布底）、\`bgSurface\`（卡片/抽屉面）与 \`border\`（1px 分割线）之间须有清晰柔和的层次感，避免深色模式下卡片与底色融成一团或浅色模式下分割线消失；
   - \`accent\` 与 \`accentContainer\` / \`onAccentContainer\` 须保证移动端激活 Tab、筛选胶囊与主按钮一眼可辨。

## 5. 主题图标安全与视觉规范（\`assets/icon.svg\`）
- 画布必须声明 \`xmlns="http://www.w3.org/2000/svg"\` 与 \`viewBox="0 0 48 48"\`，推荐采用现代圆角 Squircle 底板（\`<rect width="48" height="48" rx="12" .../>\`）或平衡叠层几何色块徽章，四周预留 \`8px\` 安全边距（核心图形位于 \`[8, 40]\` 内），文件体积 ≤ 10 KB。
- 用简洁现代的 2~5 个几何色块或线条呼应主题核心色板，确保在扩展市场 \`48px\`、移动端底部导航 \`20px\` 与桌面侧栏 \`18px\` 尺寸下依然清晰利落。
- **SVG 安全红线**：严禁包含 \`<script>\`、任何 \`on*\` 内联事件属性、\`<foreignObject>\`、外部 \`href\`/\`xlink:href\`、\`http(s)://\` 外链资源或外部字体引用。

## 6. 本地热重载调试与一键打包交付
1. **实时预览与热重载（零构建）**：
   打开 Universal Office → **「开发者中心 → 设计外观主题 → 本地工程模式 → 挂载源码目录」**，选择当前主题工程目录挂载；此后每次编辑并保存 \`theme/light.json\` 或 \`theme/dark.json\`，宿主窗口会**即时热刷新全局配色**，方便你边调色边在笔记、设置、市场等界面实看对比度与层次。
2. **校验与打包 \`.uop\`**：
   调色定稿后，在项目根目录运行：
   \`\`\`bash
   node scripts/pack-theme.mjs
   \`\`\`
   脚本会自动校验 \`manifest.json\`、所有变体色板 Token 白名单与安全色值、SVG 安全性，并在 \`dist/<id>-<version>.uop\` 输出可直接安装与投稿的主题包及 SHA-256 校验值。
3. **验证与发布**：
   将生成的 \`.uop\` 拖入「开发者中心 → 测试 \`.uop\` 安装包」完成体检与实装验收，确认浅色/深色模式切换无闪烁、细节层次自然后即可一键发布至扩展市场。
`;
}

export function buildStandaloneThemeStarterZip(input?: ThemeStarterPromptInput): {
  fileName: string;
  bytes: Uint8Array;
} {
  const name = input?.name?.trim() || "我的自定义主题";
  const nameEn = input?.nameEn?.trim() || "My Custom Theme";
  const seedForId =
    input?.nameEn?.trim() ||
    (input?.name?.trim() ? input.name.trim() : "my-theme");
  const pluginId = input?.pluginId?.trim() || suggestThemePluginId(seedForId);
  const slug = pluginId.split(".").pop() || "my-theme";
  const category = input?.category?.trim() || "极简中性";
  const description =
    input?.description?.trim() ||
    "干净克制的空白中性主题模板，提供浅色与深色双模式清晰表面层次，可直接作为自定义调色起点。";

  const rootPrefix = `uoffice-theme-${slug}/`;

  const manifestObj = {
    schemaVersion: 1,
    kind: "theme",
    id: pluginId,
    name,
    nameEn,
    version: "0.1.0",
    minHostVersion: "0.2.22",
    description,
    icon: "assets/icon.svg",
    category,
    author: { name: "Community Designer" },
    platforms: ["windows", "macos", "android"],
    contributes: {
      themes: [
        {
          id: slug,
          label: name,
          labelEn: nameEn,
          modes: {
            light: "theme/light.json",
            dark: "theme/dark.json",
          },
          previewSwatches: ["#F8F9FA", "#FFFFFF", "#2563EB", "#141518"],
        },
      ],
    },
    permissions: [],
  };

  const lightPalette = {
    mode: "light",
    colors: {
      bgApp: "#F8F9FA",
      bgSurface: "#FFFFFF",
      bgSubtle: "#F3F4F6",
      bgMuted: "#E9ECEF",
      bgHigh: "#DFE3E8",
      bgHighest: "#D3D9E0",
      border: "#DCE0E5",
      textPrimary: "#111827",
      textSecondary: "#4B5563",
      textMuted: "#6B7280",
      accent: "#2563EB",
      accentSoft: "#3B82F6",
      accentContainer: "#E8F0FE",
      onAccentContainer: "#1E40AF",
      success: "#15803D",
      warning: "#B45309",
      error: "#DC2626",
    },
  };

  const darkPalette = {
    mode: "dark",
    colors: {
      bgApp: "#141518",
      bgSurface: "#191B1F",
      bgSubtle: "#1E2126",
      bgMuted: "#252930",
      bgHigh: "#2D323B",
      bgHighest: "#373D48",
      border: "#2E333C",
      textPrimary: "#F3F4F6",
      textSecondary: "#A1A9B8",
      textMuted: "#768091",
      accent: "#3B82F6",
      accentSoft: "#60A5FA",
      accentContainer: "#1C2E4A",
      onAccentContainer: "#CFE2FF",
      success: "#4ADE80",
      warning: "#FBBF24",
      error: "#F87171",
    },
  };

  const iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="none">
  <circle cx="19" cy="24" r="11" stroke="#64748B" stroke-width="3.2"/>
  <circle cx="29" cy="24" r="11" stroke="#2563EB" stroke-width="3.2"/>
  <circle cx="24" cy="24" r="3" fill="#2563EB"/>
</svg>
`;

  const readmeMd = `# ${name} (${pluginId})

独立开箱即用的 Universal Office 纯声明式外观主题工程（零构建依赖、零代码、零权限）。

## 快速上手

1. 解压后使用 Cursor / Claude Code / Antigravity / VS Code 打开本文件夹。
2. 如需 AI 协助设计整套昼夜配色、底图挂饰与图标，可直接将目录内的 \`THEME_AI_PROMPT.md\` 连同你的风格描述发给 AI 助手。
3. **实时热重载预览**：打开 Universal Office →「开发者中心 → 设计外观主题 → 本地工程模式 → 挂载源码目录」，选择本文件夹；修改并保存 \`theme/light.json\` 或 \`theme/dark.json\` 后，主窗口会即时热刷新配色与底图挂饰。
4. **可选声明式底图与挂饰（\`artwork\`）**：可在 \`theme/light.json\` 与 \`theme/dark.json\` 顶层分别添加可选 \`artwork\` 对象，配置 \`backgroundImage\`、\`backgroundFit\`（\`cover | contain | tile\`）、\`backgroundOpacity\`（\`0..1\`）、\`surfaceGlassOpacity\`（\`0.5..1\`）、\`surfaceBlurPx\`（\`0..24\`）以及最多 6 个 \`decorations[]\`（支持 7 个槽位：\`top-left\` / \`top-center\` / \`top-right\` / \`bottom-left\` / \`bottom-center\` / \`bottom-right\` / \`brand-badge\`，每项可配 \`image\`、\`widthPx\`、\`opacity\`、\`offsetX\`、\`offsetY\`）。所有图片须放在 \`assets/*\` 下（支持 PNG/WebP/JPG/安全 SVG，单文件 ≤ 4 MB，严禁外链 URL 与脚本/外链 SVG）。
5. **校验并打包 \`.uop\`**：运行 \`node scripts/pack-theme.mjs\`，将在 \`dist/${pluginId}-0.1.0.uop\` 生成安装包并输出 SHA-256。
6. **实装测试与发布**：在「开发者中心 → 测试 \`.uop\` 安装包」拖入生成的 \`.uop\` 完成体检与安装验证，确认无误后一键发布至扩展市场。
`;

  const files: Record<string, string> = {
    [`${rootPrefix}manifest.json`]: JSON.stringify(manifestObj, null, 2) + "\n",
    [`${rootPrefix}theme/light.json`]: JSON.stringify(lightPalette, null, 2) + "\n",
    [`${rootPrefix}theme/dark.json`]: JSON.stringify(darkPalette, null, 2) + "\n",
    [`${rootPrefix}assets/icon.svg`]: iconSvg,
    [`${rootPrefix}THEME_AI_PROMPT.md`]: buildThemeAiPrompt(input),
    [`${rootPrefix}scripts/pack-theme.mjs`]: STANDALONE_THEME_PACK_SCRIPT,
    [`${rootPrefix}README.md`]: readmeMd,
  };

  return {
    fileName: `uoffice-theme-${slug}-starter.zip`,
    bytes: buildStoreZip(files),
  };
}
