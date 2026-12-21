import type { ComponentType } from "react";

export type Platform = "windows" | "macos" | "android";
export type LayoutMode = "desktop" | "mobile";
export type ThemeMode = "light" | "dark";
export type LocaleCode = "zh-CN" | "en-US";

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

export interface PluginManifest {
  schemaVersion: 1;
  id: string;
  name: string;
  version: string;
  minHostVersion: string;
  description: string;
  icon?: string;
  category?: "文档办公" | "财务效率" | "思维工具" | "效率工具" | "其他";
  sizeLabel?: string;
  author?: {
    name: string;
    url?: string;
  };
  platforms: Platform[];
  entry: {
    module: string;
    style?: string;
  };
  contributes?: {
    views?: PluginManifestView[];
    fileHandlers?: PluginManifestFileHandler[];
    commands?: PluginManifestCommand[];
    fonts?: PluginManifestFont[];
    skills?: PluginManifestSkill[];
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

export interface FilesAPI {
  readAsset(relativePath: string): Promise<Uint8Array>;
  readBinary(handle: OpenedFileHandle): Promise<Uint8Array>;
  writeBinary(handle: OpenedFileHandle, data: Uint8Array): Promise<void>;
  pickFile(options: { extensions: string[]; multiple?: boolean }): Promise<OpenedFileHandle[]>;
  saveFileAs(options: { defaultName: string; data: Uint8Array }): Promise<OpenedFileHandle | null>;
  readDroppedImage?(path: string): Promise<DroppedImageData>;
}

export interface UIAPI {
  toast(message: string, variant?: "info" | "success" | "warning" | "error"): void;
  confirm(options: {
    title: string;
    description: string;
    destructive?: boolean;
  }): Promise<boolean>;
  registerCommand(id: string, handler: () => void | Promise<void>): Disposable;
  openAiSidebar(initialPrompt?: string): void;
  openView(pluginId: string, viewId?: string, params?: Record<string, unknown>): void;
  getTheme(): ThemeMode;
  onThemeChange(cb: (theme: ThemeMode) => void): Disposable;
  getLocale?(): LocaleCode;
  onLocaleChange?(cb: (locale: LocaleCode) => void): Disposable;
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

export interface NetAPI {
  fetch(
    url: string,
    init?: { method?: string; headers?: Record<string, string>; body?: string }
  ): Promise<{
    status: number;
    headers: Record<string, string>;
    text(): Promise<string>;
  }>;
}

export interface EventBusAPI {
  emit(event: string, payload?: unknown): void;
  on(event: string, listener: (payload: unknown) => void): Disposable;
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
