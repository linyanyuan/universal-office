import { PLUGIN_CATEGORIES } from "@/components/marketplace/marketplaceConstants";

export type PluginCategory = (typeof PLUGIN_CATEGORIES)[number];

export type AiPluginCapabilityId =
  | "storage"
  | "ai"
  | "notesRead"
  | "files"
  | "network";

export interface AiPluginPromptInput {
  name: string;
  pluginId: string;
  description: string;
  category: PluginCategory;
  capabilities: AiPluginCapabilityId[];
  networkDomain?: string;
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
- 使用清晰的 Markdown 分级标题与无序列表，重点结论加粗。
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
    perms.add(`net:http:${cleanHost || "api.example.com"}`);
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

## 3. 插件专属图标设计规范（强烈推荐为插件设计独立 Logo）
- 请根据插件主题「${name}」，在 \`assets/icon.svg\` 设计一枚**透明底、极简现代的 \`48×48\` 矢量线框/几何图标**（不要千篇一律套用默认星星或拼图）：
  - 画布使用 \`viewBox="0 0 48 48"\`，**不要在 SVG 底层画不透明浅色背景方框**（宿主左侧活动栏、标签页与插件市场卡片本身已自带圆角底容器，再画底框会造成“方框套方框”且在暗色模式下发白突兀）；
  - 前景使用 2~3 条清晰简洁的几何线条（描边建议 \`stroke-width="3.4"\` 左右，确保缩放到侧栏 \`18×18\` 与标签页 \`14×14\` 时依然清晰可辨），选用在浅色与深色背景下均有良好对比度的主题色（如 \`#2563EB\` / \`#0D9488\` / \`#D97706\`），严禁引用外链图片或外部字体，体积控制在 10 KB 以内。
- 若暂不需要自定义 SVG，也可填写宿主内置 Lucide 图标名：\`timer | clock | calendar | check-square | list-todo | kanban | git-branch | table | database | calculator | bar-chart-3 | wallet | file-text | notebook-pen | pen-tool | bookmark | globe | code-2 | scan-text | music | film | compass | wrench | sparkles\`。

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
ctx.ai.registerTool({ name, description, parameters, riskLevel: "read" | "write" | "destructive", describeAction?, execute(args, signal) })
ctx.ai.registerContextProvider({ id, getSummary })
ctx.ai.inlineGenerate?.({ kind: "text" | "table" | "image", instruction, content, signal, onDelta })
ctx.events.emit(event, payload) / on(event, listener)
ctx.net.fetch(url, { method, headers, body })         // 需在 permissions 声明 net:http:<domain>
ctx.crossPlugin.call(targetPluginId, method, payload) / expose(method, handler)
\`\`\`

## 5. 必须严守的跨端与安全红线
1. **零 Node.js 与原生依赖**：严禁引入 \`fs\`、\`path\`、\`os\`、\`child_process\`、\`crypto\`、\`http\`、\`sqlite3\`、\`sharp\` 等模块；持久化/文件/网络一律走 \`ctx.*\` 或浏览器 Web API / WASM。
2. **禁止 HTML5 原生 \`draggable\`**：Windows WebView2 会拦截 HTML5 拖拽导致无响应；列表排序或拖拽必须用 Pointer Events（\`onPointerDown/Move/Up\`）。
3. **浮层菜单必须使用 \`createPortal(node, document.body)\`**：宿主工作区设置了 \`overflow: hidden\`，局部绝对定位弹窗会被裁切。
4. **全面使用 \`--uo-*\` 语义主题变量**：严禁硬编码 \`#fff\` / \`#000\`，使用 \`--uo-bg-app\`、\`--uo-bg-surface\`、\`--uo-bg-subtle\`、\`--uo-border\`、\`--uo-text-primary\`、\`--uo-text-secondary\`、\`--uo-accent\`、\`--uo-success\`、\`--uo-warning\`、\`--uo-error\`，确保浅色/深色自动适配。
5. **AI 写操作必须提供 \`describeAction\`**：所有 \`riskLevel: "write" | "destructive"\` 工具必须返回 \`{ title, summary, items }\`，经用户确认后才落盘。
6. **彻底清理副作用**：\`activate(ctx)\` 返回的所有 \`Disposable\` 必须在 \`deactivate()\` 中全部 \`.dispose()\`。
7. **兼顾桌面与手机**：根据 \`layoutMode === "mobile"\` 做好窄屏单列自适应，核心交互不依赖悬停（hover）。

8. **快捷键与快捷圆盘统一交由宿主托管**：
   - 为高频操作在 \`manifest.json\` 的 \`contributes.commands\` 声明 \`{ id, title, shortcut?, icon?, category? }\`（可选在 \`contributes.radialCommands\` 列出 4~6 个默认圆盘槽位 ID），并在 \`activate(ctx)\` 中通过 \`ctx.ui.registerCommand(id, handler)\` 注册执行逻辑。
   - 宿主会自动把声明的命令接入 **「系统设置 → 快捷键与快捷圆盘」**（支持用户自定义改键与冲突检测）、\`Ctrl+K\` 命令面板以及上下文快捷圆盘。
   - **严禁插件在 \`window\` 上私自监听全局快捷键**（局部编辑器内的 \`Ctrl+S\`/\`Ctrl+Z\` 必须限定在插件根容器内且不拦截输入框）；默认 \`shortcut\` 须用跨平台 \`Mod\` 写法（如 \`Mod+Shift+E\`），**禁止占用系统与宿主保留键**（\`Alt+Space\`、\`Ctrl+Space\`、\`Alt+F4\`、\`Alt+Q\`、\`Mod+K\`、\`Mod+,\`）。

## 6. 交付与验证步骤
1. 实现上述全部源码文件并保持 TypeScript 严格模式 0 报错；
2. 运行 \`npm install && npm run typecheck && npm run build\` 产出 \`ui/index.js\` 与 \`ui/style.css\`；
3. 运行 \`npm run pack\` 校验并生成 \`<pluginId>-<version>.uop\` 安装包和 SHA-256；
4. 告诉我如何运行 \`npm run dev\`（监听编译到 \`ui/\`），然后在 Universal Office「插件中心 → 开发者中心 → 选择本地插件目录」直接挂载目录自动热重载调试，确认无误后再点「打包发布」或拖入 \`.uop\`。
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
    id: string;
    name: string;
    version: string;
    minHostVersion: string;
    description: string;
    icon?: string;
    category?: "文档办公" | "财务效率" | "效率工具" | "思维创意" | "开发辅助" | "其他";
    sizeLabel?: string;
    author?: { name: string; url?: string };
    platforms: Platform[];
    entry: { module: string; style?: string };
    contributes?: {
      views?: Array<{ id: string; title: string; icon: string; location: "sidebar"; mobileTab?: boolean }>;
      commands?: Array<{ id: string; title: string; shortcut?: string; icon?: string; category?: string }>;
      radialCommands?: string[];
      skills?: Array<{ id: string; path: string; name?: string; description?: string }>;
    };
    permissions: string[];
  }

  export interface Disposable { dispose(): void; }
  export interface OpenedFileHandle { handleId: string; name: string; extension: string; }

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
    };
    readonly ui: {
      toast(message: string, variant?: "info" | "success" | "warning" | "error"): void;
      confirm(options: { title: string; description: string; destructive?: boolean }): Promise<boolean>;
      registerCommand(id: string, handler: () => void | Promise<void>): Disposable;
      openAiSidebar(initialPrompt?: string): void;
      openView(pluginId: string, viewId?: string, params?: Record<string, unknown>): void;
      getTheme(): ThemeMode;
      onThemeChange(cb: (theme: ThemeMode) => void): Disposable;
      getLocale?(): LocaleCode;
      onLocaleChange?(cb: (locale: LocaleCode) => void): Disposable;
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
  cloneElement, createContext, createElement, createRef, forwardRef, isValidElement,
  lazy, memo, startTransition, useCallback, useContext, useDebugValue, useDeferredValue,
  useEffect, useId, useImperativeHandle, useInsertionEffect, useLayoutEffect, useMemo,
  useReducer, useRef, useState, useSyncExternalStore, useTransition, version
} = R;\`;
  }
  if (target === "react-dom" || target === "react-dom/client") {
    return \`\${guard}
const RD = __bridge.reactDom;
export default RD;
export const { createPortal, flushSync, version } = RD;\`;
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
export const definePlugin = SDK.definePlugin ?? ((mod) => mod);\`;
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
  server: {
    cors: true,
    headers: { "Access-Control-Allow-Origin": "*" },
  },
  build: {
    outDir: "ui",
    emptyOutDir: true,
    sourcemap: false,
    lib: {
      entry: "src/index.ts",
      formats: ["es"],
      fileName: () => "index.js",
    },
    rollupOptions: {
      output: {
        assetFileNames: (info) =>
          info.name && info.name.endsWith(".css") ? "style.css" : "assets/[name][extname]",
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
  const [text, setText] = useState("");
  const [items, setItems] = useState<string[]>([]);

  useEffect(() => {
    void ctx.storage.kv.get<string[]>("items").then((saved) => {
      if (Array.isArray(saved)) setItems(saved);
    });
  }, [ctx]);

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
    <div className={\`uo-plug-root \${layoutMode === "mobile" ? "is-mobile" : ""}\`}>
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
  height: 100%;
  overflow-y: auto;
  background: var(--uo-bg-app, #ffffff);
  color: var(--uo-text-primary, #111315);
  padding: 24px;
}
.uo-plug-root.is-mobile { padding: 16px; }
.uo-plug-container { max-width: 720px; margin: 0 auto; display: flex; flex-direction: column; gap: 16px; }
.uo-plug-header h1 { margin: 0; font-size: 20px; font-weight: 600; }
.uo-plug-header p { margin: 4px 0 0; font-size: 13px; color: var(--uo-text-secondary, #525866); }
.uo-plug-form { display: flex; gap: 8px; }
.uo-plug-form input {
  flex: 1; height: 36px; padding: 0 12px; border-radius: 8px;
  border: 1px solid var(--uo-border, #e2e2e2); background: var(--uo-bg-surface, #ffffff); color: inherit;
}
.uo-plug-form button {
  height: 36px; padding: 0 16px; border-radius: 8px; border: none;
  background: var(--uo-accent, #1a56db); color: #ffffff; cursor: pointer; font-weight: 500;
}
.uo-plug-list { list-style: none; padding: 0; margin: 0; display: flex; flex-direction: column; gap: 8px; }
.uo-plug-list li {
  padding: 10px 12px; border-radius: 8px;
  border: 1px solid var(--uo-border, #e2e2e2); background: var(--uo-bg-surface, #ffffff);
}
`;

  const skillMd = `---
name: ${name} 助手
description: ${description}
---

# ${name} 使用技能

当用户希望操作「${name}」时，请优先使用本插件注册的工具完成查询或写入；任何写操作前须向用户清晰展示变更摘要。
`;

  const readmeMd = `# ${name} (${pluginId})

独立开箱即用的 Universal Office 插件工程（无需克隆主仓库）。

## 快速开发（含 AI 辅助）

1. 解压后用 Cursor / Claude Code / Antigravity / VS Code 打开本文件夹。
2. 安装依赖：\`npm install\`
3. 将目录内的 \`AI_PROMPT.md\` 发给你的 AI 编程助手，让它直接按需求补全代码。
4. 本地目录自动热重载调试（推荐）：运行 \`npm run dev\`（实时监听编译输出到 \`ui/\`），在 Universal Office「插件中心 → 开发者中心」点击「选择本地插件目录」选中本项目文件夹，之后每次保存代码都会自动热重载。
5. 调试无误后发布或打包：可直接在开发者中心点击「打包发布」提交到官方市场，或运行 \`npm run pack\` 生成 \`dist/${pluginId}-0.1.0.uop\`。
6. 投稿上架官方市场：发布 \`.uop\` 到你的 GitHub Release，向 \`https://github.com/linyanyuan/universal-office-registry\` 提交 PR。
`;

  const defaultIconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="none">
  <rect x="8" y="8" width="32" height="32" rx="9" stroke="#2563EB" stroke-width="3.5"/>
  <path d="M24 16v16M16 24h16" stroke="#2563EB" stroke-width="3.5" stroke-linecap="round"/>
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
