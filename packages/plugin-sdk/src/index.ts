import type { ComponentType } from "react";

export type Platform = "windows" | "macos" | "android";
export type LayoutMode = "desktop" | "mobile";
export type ThemeMode = "light" | "dark";
export type LocaleCode = "zh-CN" | "en-US";
export type PluginKind = "plugin" | "skill" | "theme";

export const PLUGIN_CATEGORIES = [
  "文档办公",
  "财务效率",
  "效率工具",
  "思维创意",
  "开发辅助",
  "其他",
] as const;

export const SKILL_CATEGORIES = [
  "写作润色",
  "公文与合同",
  "数据分析",
  "会议复盘",
  "代码辅助",
  "通用效率",
] as const;

export const THEME_CATEGORIES = [
  "极简中性",
  "浅色护眼",
  "深色极客",
  "品牌配色",
  "高对比度",
  "季节插画",
] as const;

export type PluginCategory = (typeof PLUGIN_CATEGORIES)[number];
export type SkillCategory = (typeof SKILL_CATEGORIES)[number];
export type ThemeCategory = (typeof THEME_CATEGORIES)[number];

export interface PluginManifestView {
  id: string;
  title: string;
  icon: string;
  location: "sidebar";
  mobileTab?: boolean;
}

export interface PluginManifestFileHandler {
  extensions: string[];
  viewId: string;
  modes: Array<"view" | "edit">;
  priority?: number;
}

export interface PluginManifestCommand {
  id: string;
  title: string;
  shortcut?: string;
  icon?: string;
  category?: string;
}

export interface PluginManifestFont {
  family: string;
  src: string;
  weight?: string;
}

export interface PluginManifestSkill {
  id: string;
  path: string;
  name?: string;
  description?: string;
}

export interface PluginManifestTheme {
  id: string;
  label: string;
  labelEn?: string;
  modes: {
    light?: string;
    dark?: string;
  };
  previewSwatches?: string[];
}

export interface ThemePaletteColors {
  bgApp: string;
  bgSurface: string;
  bgSubtle: string;
  bgMuted: string;
  bgHigh?: string;
  bgHighest?: string;
  border: string;
  textPrimary: string;
  textSecondary: string;
  textMuted: string;
  accent: string;
  accentSoft?: string;
  accentContainer?: string;
  onAccentContainer?: string;
  success?: string;
  warning?: string;
  error?: string;
}

export type ThemeArtworkFit = "cover" | "contain" | "tile";

export type ThemeArtworkDecorationSlot =
  | "top-left"
  | "top-center"
  | "top-right"
  | "bottom-left"
  | "bottom-center"
  | "bottom-right"
  | "brand-badge";

export interface ThemeArtworkDecoration {
  slot: ThemeArtworkDecorationSlot;
  /** Local package asset path strictly under assets/ (svg/png/webp/jpg/jpeg). */
  image: string;
  /** Logical width in CSS pixels (16..420). */
  widthPx?: number;
  /** Opacity (0.05..1, default 1). */
  opacity?: number;
  /** Horizontal offset in CSS pixels (-64..64, default 0). */
  offsetX?: number;
  /** Vertical offset in CSS pixels (-64..64, default 0). */
  offsetY?: number;
}

export interface ThemeArtworkConfig {
  /** Local package background artwork path strictly under assets/ (svg/png/webp/jpg/jpeg). */
  backgroundImage?: string;
  /** How the background artwork scales ("cover" | "contain" | "tile", default "cover"). */
  backgroundFit?: ThemeArtworkFit;
  /** Background artwork opacity (0..1, default 0.9). */
  backgroundOpacity?: number;
  /** Translucent glass surface opacity for major panels (0.5..1, default 0.82 when backgroundImage is set). */
  surfaceGlassOpacity?: number;
  /** Backdrop blur radius in CSS pixels (0..24, default 8). */
  surfaceBlurPx?: number;
  /** Optional decorative corner / brand-badge overlays (max 6, pointer-events: none). */
  decorations?: ThemeArtworkDecoration[];
}

export interface ThemePaletteFile {
  $schema?: string;
  mode: ThemeMode;
  colors: ThemePaletteColors;
  artwork?: ThemeArtworkConfig;
}

export interface PluginManifest {
  schemaVersion: 1;
  kind?: PluginKind;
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
  author?: {
    name: string;
    url?: string;
  };
  platforms: Platform[];
  /** Set to `false` for device-local plugins (e.g. local credentials/relays) whose KV must never sync across devices. */
  syncable?: boolean;
  /** Optional KV keys or `prefix*` patterns excluded from cross-device sync. */
  syncExcludeKeys?: string[];
  entry?: {
    module?: string;
    style?: string;
  };
  contributes?: {
    views?: PluginManifestView[];
    fileHandlers?: PluginManifestFileHandler[];
    commands?: PluginManifestCommand[];
    radialCommands?: string[];
    fonts?: PluginManifestFont[];
    skills?: PluginManifestSkill[];
    themes?: PluginManifestTheme[];
  };
  permissions: string[];
}

export interface OpenedFileHandle {
  handleId: string;
  name: string;
  extension: string;
}

export interface Disposable {
  dispose(): void;
}

export interface StorageAPI {
  kv: {
    get<T = unknown>(key: string): Promise<T | null>;
    set<T = unknown>(key: string, value: T): Promise<void>;
    delete(key: string): Promise<void>;
  };
  sql: {
    migrate(version: number, statements: string[]): Promise<void>;
    query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
    execute(
      sql: string,
      params?: unknown[]
    ): Promise<{ rowsAffected: number; lastInsertId?: number }>;
  };
  search: {
    upsertDocument(doc: {
      docId: string;
      title: string;
      content: string;
      tags?: string[];
      updatedAt: number;
    }): Promise<void>;
    removeDocument(docId: string): Promise<void>;
  };
}

export interface DroppedImageData {
  path: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataUrl: string;
}

export interface DroppedTextFileData {
  path: string;
  name: string;
  extension: string;
  sizeBytes: number;
  content: string;
}

export interface ExternalNoteFileInfo {
  path: string;
  isSyncedFile: boolean;
  mtimeMs: number;
  sha256: string;
}

export interface ExternalNoteCheckResult {
  exists: boolean;
  changed: boolean;
  content?: string;
  mtimeMs?: number;
  sha256?: string;
}

export interface FilesAPI {
  readAsset(relativePath: string): Promise<Uint8Array>;
  readBinary(handle: OpenedFileHandle): Promise<Uint8Array>;
  writeBinary(handle: OpenedFileHandle, data: Uint8Array): Promise<void>;
  pickFile(options: { extensions: string[]; multiple?: boolean }): Promise<OpenedFileHandle[]>;
  saveFileAs(options: { defaultName: string; data: Uint8Array }): Promise<OpenedFileHandle | null>;
  readDroppedImage?(path: string): Promise<DroppedImageData>;
  readDroppedTextFile?(
    path: string,
    options?: { extensions?: string[]; maxBytes?: number }
  ): Promise<DroppedTextFileData>;
  prepareNoteExternalFile?(input: {
    noteId: string;
    title: string;
    content: string;
    isPrivate?: boolean;
  }): Promise<ExternalNoteFileInfo>;
  checkNoteExternalFile?(input: {
    path: string;
    expectedSha256: string;
  }): Promise<ExternalNoteCheckResult>;
  revealInExplorer?(path: string): Promise<void>;
  openWithDefaultApp?(path: string): Promise<void>;
}

export interface OverlayHitRegion {
  /** Logical CSS X offset relative to the overlay viewport. */
  x: number;
  /** Logical CSS Y offset relative to the overlay viewport. */
  y: number;
  /** Logical CSS width. */
  width: number;
  /** Logical CSS height. */
  height: number;
}

export interface OverlayWindowOptions {
  /** Plugin-scoped window ID (1-32 chars: a-z, A-Z, 0-9, '.', '_', '-'). */
  id: string;
  /** View ID exported in the plugin's module.views map. */
  viewId: string;
  title?: string;
  /** Logical width in CSS pixels (clamped to monitor work area). */
  width: number;
  /** Logical height in CSS pixels (clamped to monitor work area). */
  height: number;
  /** Optional logical X coordinate (defaults to top-center). */
  x?: number;
  /** Optional logical Y coordinate (defaults to top work-area + 16px). */
  y?: number;
  /** Keep overlay above regular windows (default: true). */
  alwaysOnTop?: boolean;
  /** Ignore pointer events on the whole window until toggled off (default: false). */
  clickThrough?: boolean;
  /**
   * Enable selective click-through so transparent background areas pass pointer events
   * through to underlying desktop apps while rects reported via `setHitRegions` remain
   * directly interactive (default: false).
   */
  selectiveClickThrough?: boolean;
  /** Optional initial interactive regions in logical CSS coordinates (implies selectiveClickThrough). */
  hitRegions?: OverlayHitRegion[];
  /** Hide overlay from taskbar / window switcher (default: true). */
  skipTaskbar?: boolean;
  /** Focus the overlay window on open (default: false to avoid stealing typing focus). */
  focusable?: boolean;
  /** Optional serializable props passed into the overlay view. */
  params?: Record<string, unknown>;
}

export interface OverlayWindowBounds {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

export interface OverlayAPI {
  readonly supported: boolean;
  open(options: OverlayWindowOptions): Promise<{ windowId: string }>;
  close(id: string): Promise<void>;
  closeAll(): Promise<void>;
  list(): Promise<string[]>;
  setClickThrough(id: string, enabled: boolean): Promise<void>;
  /**
   * Update interactive regions (in CSS pixels relative to the overlay viewport).
   * Pass an array to enable per-region hit-testing (empty areas click through);
   * pass `null` to revert to standard whole-window hit-testing.
   */
  setHitRegions?(id: string, regions: OverlayHitRegion[] | null): Promise<void>;
  setAlwaysOnTop(id: string, enabled: boolean): Promise<void>;
  setBounds(id: string, bounds: OverlayWindowBounds): Promise<void>;
  startDragging(id: string): Promise<void>;
  updateParams?(id: string, params: Record<string, unknown>): Promise<void>;
}

export interface OpenAiSidebarOptions {
  /**
   * When `false`, pre-fills `initialPrompt` into the AI Assistant composer and
   * focuses the input without sending immediately, letting the user add or edit
   * instructions first. Defaults to `true` for backward compatibility.
   */
  autoSend?: boolean;
}

export interface UIAPI {
  toast(message: string, variant?: "info" | "success" | "warning" | "error"): void;
  confirm(options: {
    title: string;
    description: string;
    destructive?: boolean;
  }): Promise<boolean>;
  registerCommand(id: string, handler: () => void | Promise<void>): Disposable;
  openAiSidebar(initialPrompt?: string, options?: OpenAiSidebarOptions): void;
  openView(pluginId: string, viewId?: string, params?: Record<string, unknown>): void;
  getTheme(): ThemeMode;
  onThemeChange(cb: (theme: ThemeMode) => void): Disposable;
  getLocale?(): LocaleCode;
  onLocaleChange?(cb: (locale: LocaleCode) => void): Disposable;
  readonly overlay?: OverlayAPI;
}

export interface AgentToolDefinition<
  TArgs extends Record<string, unknown> = Record<string, unknown>,
  TResult = unknown,
> {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
  riskLevel: "read" | "write" | "destructive";
  /** Optional human-readable preview generator for write/destructive confirmation cards */
  describeAction?: (args: TArgs) => {
    title: string;
    summary: string;
    items?: Array<{ label: string; detail?: string; value?: string }>;
  };
  execute(args: TArgs, signal: AbortSignal): Promise<TResult>;
}

export interface ActiveContextSummary {
  pluginId: string;
  title: string;
  entityType: string;
  snippet?: string;
  metadata?: Record<string, unknown>;
}

export interface ActiveContextProvider {
  id: string;
  getSummary(): Promise<Omit<ActiveContextSummary, "pluginId"> | null>;
}

export interface InlineAiImageInput {
  /** Data URL (data:image/...;base64,...) or remote URL */
  dataUrl: string;
  mimeType?: string;
  alt?: string;
}

export interface InlineAiTableSelection {
  /** 1-based row indices (1 = first/header row) */
  startRow: number;
  endRow: number;
  /** 1-based column indices */
  startCol: number;
  endCol: number;
  cellCount: number;
  /** Header labels for the selected columns when available */
  columnHeaders?: string[];
  /** Selected cell text values as a 2D matrix [row][col] */
  selectedCells?: string[][];
  /** Human-readable compact badge summary (e.g. "已选 3 格 · 金额列") */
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

export interface AgentAPI {
  registerTool<
    TArgs extends Record<string, unknown> = Record<string, unknown>,
    TResult = unknown,
  >(tool: AgentToolDefinition<TArgs, TResult>): Disposable;
  registerContextProvider(provider: ActiveContextProvider): Disposable;
  registerSkill?(skill: { id: string; name: string; description: string; content: string }): Disposable;
  inlineGenerate?(request: InlineAiRequest): Promise<InlineAiResult>;
}

export interface CrossPluginAPI {
  call<TReq = unknown, TRes = unknown>(
    targetPluginId: string,
    method: string,
    payload?: TReq
  ): Promise<TRes>;
  expose(
    method: string,
    handler: (payload: unknown, callerPluginId: string) => Promise<unknown>
  ): Disposable;
}

export interface NetFetchInit {
  method?: string;
  headers?: Record<string, string>;
  body?: string;
  bodyBase64?: string;
  followRedirects?: boolean;
  timeoutMs?: number;
  returnBytes?: boolean;
}

export interface NetFetchResponse {
  ok: boolean;
  status: number;
  url: string;
  headers: Record<string, string>;
  bodyBase64?: string;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface NetAPI {
  fetch(url: string, init?: NetFetchInit): Promise<NetFetchResponse>;
}

export interface EventBusAPI {
  emit(event: string, payload?: unknown): void;
  on(event: string, listener: (payload: unknown) => void): Disposable;
}

export interface LocalReminderInput {
  /** Plugin-scoped unique reminder ID (1-80 chars). */
  id: string;
  /** Notification title (max 120 chars). */
  title: string;
  /** Optional notification body text (max 240 chars). */
  body?: string;
  /** Epoch milliseconds (UTC) when the reminder should fire. */
  triggerAtMs: number;
  /** Optional view ID to open when the user taps the notification. */
  viewId?: string;
  /** Optional serializable flat string params passed to the view on tap. */
  params?: Record<string, string>;
}

export interface NotificationPermissionStatus {
  /** Whether native scheduled local notifications are supported on this platform. */
  supported: boolean;
  /** Whether OS notification posting is currently permitted. */
  notificationGranted: boolean;
  /** Whether exact background alarms (e.g. Android 13+ SCHEDULE_EXACT_ALARM) are granted. */
  exactAlarmGranted: boolean;
  /** Whether reminders can fire while the app is closed or backgrounded. */
  backgroundSupported: boolean;
}

export interface NotificationSyncResult {
  scheduled: number;
  cancelled: number;
  exactAlarmGranted: boolean;
}

export interface NotificationsAPI {
  readonly supported: boolean;
  getPermissionStatus(): Promise<NotificationPermissionStatus>;
  requestPermission(): Promise<NotificationPermissionStatus>;
  openExactAlarmSettings?(): Promise<void>;
  /**
   * Atomically replaces all pending scheduled reminders belonging to this plugin.
   * Passing an empty array cancels all pending reminders for this plugin.
   */
  syncBatch(reminders: LocalReminderInput[]): Promise<NotificationSyncResult>;
  cancelAll(): Promise<void>;
}

export interface HostContext {
  readonly pluginId: string;
  readonly platform: Platform;
  readonly storage: StorageAPI;
  readonly files: FilesAPI;
  readonly ui: UIAPI;
  readonly ai: AgentAPI;
  readonly events: EventBusAPI;
  readonly net: NetAPI;
  readonly crossPlugin: CrossPluginAPI;
  readonly notifications?: NotificationsAPI;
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

export function definePlugin(mod: PluginModule): PluginModule {
  return mod;
}

export {
  UOFFICE_SHARED_GLOBAL,
  getHostSharedBridge,
  type UOfficeSharedHostBridge,
} from "./hostBridge";
