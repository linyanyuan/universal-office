import type {
  ActiveContextProvider,
  ActiveContextSummary,
  AgentToolDefinition,
  Disposable,
  HostContext,
  LocaleCode,
  OpenAiSidebarOptions,
  OpenedFileHandle,
  Platform,
  ThemeMode,
} from "./index";

export interface MockHostContextOptions {
  pluginId?: string;
  platform?: Platform;
  initialTheme?: ThemeMode;
  initialLocale?: LocaleCode;
  initialKv?: Record<string, unknown>;
  confirmResult?: boolean;
}

export interface MockSearchDocument {
  docId: string;
  title: string;
  content: string;
  tags?: string[];
  updatedAt: number;
}

export interface MockToastRecord {
  message: string;
  variant: "info" | "success" | "warning" | "error";
}

export interface MockConfirmRecord {
  title: string;
  description: string;
  destructive?: boolean;
}

export interface MockEventRecord {
  event: string;
  payload: unknown;
}

export interface MockSkillRecord {
  id: string;
  name: string;
  description: string;
  content: string;
}

export interface MockHostContextHandle {
  ctx: HostContext;
  kv: Map<string, unknown>;
  searchDocs: Map<string, MockSearchDocument>;
  toasts: MockToastRecord[];
  confirms: MockConfirmRecord[];
  commands: Map<string, () => void | Promise<void>>;
  tools: Map<string, AgentToolDefinition<Record<string, unknown>, unknown>>;
  skills: Map<string, MockSkillRecord>;
  contextProviders: Map<string, ActiveContextProvider>;
  events: MockEventRecord[];
  invokeTool<TResult = unknown>(
    name: string,
    args?: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<TResult>;
  getActiveContextSummary(): Promise<ActiveContextSummary | null>;
  setTheme(theme: ThemeMode): void;
  setLocale(locale: LocaleCode): void;
  disposeAll(): void;
}

/**
 * Creates a lightweight in-memory `HostContext` mock for unit-testing
 * Universal Office plugins (lifecycle, KV storage, FTS5 search indexing,
 * AI tools & `describeAction`, event bus, and theme reactivity) without Tauri.
 */
export function createMockHostContext(
  options: MockHostContextOptions = {}
): MockHostContextHandle {
  const pluginId = options.pluginId ?? "com.example.test-plugin";
  const platform: Platform = options.platform ?? "windows";
  let currentTheme: ThemeMode = options.initialTheme ?? "light";
  let currentLocale: LocaleCode = options.initialLocale ?? "zh-CN";
  const confirmResult = options.confirmResult ?? true;

  const kv = new Map<string, unknown>(Object.entries(options.initialKv ?? {}));
  const searchDocs = new Map<string, MockSearchDocument>();
  const toasts: MockToastRecord[] = [];
  const confirms: MockConfirmRecord[] = [];
  const commands = new Map<string, () => void | Promise<void>>();
  const tools = new Map<string, AgentToolDefinition<Record<string, unknown>, unknown>>();
  const skills = new Map<string, MockSkillRecord>();
  const contextProviders = new Map<string, ActiveContextProvider>();
  const events: MockEventRecord[] = [];

  const eventListeners = new Map<string, Set<(payload: unknown) => void>>();
  const themeListeners = new Set<(theme: ThemeMode) => void>();
  const localeListeners = new Set<(locale: LocaleCode) => void>();
  const exposedMethods = new Map<
    string,
    (payload: unknown, callerPluginId: string) => Promise<unknown>
  >();
  const memoryFiles = new Map<string, Uint8Array>();
  const externalNoteFiles = new Map<string, { content: string; mtimeMs: number; sha256: string }>();
  const disposables = new Set<Disposable>();

  const computeMockHash = (text: string): string => {
    let h = 2166136261;
    for (let i = 0; i < text.length; i += 1) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return `mock-${(h >>> 0).toString(16).padStart(8, "0")}-${text.length}`;
  };

  const track = (disposeFn: () => void): Disposable => {
    let disposed = false;
    const disp: Disposable = {
      dispose() {
        if (disposed) return;
        disposed = true;
        disposables.delete(disp);
        disposeFn();
      },
    };
    disposables.add(disp);
    return disp;
  };

  const ctx: HostContext = {
    pluginId,
    platform,

    storage: {
      kv: {
        async get<T = unknown>(key: string): Promise<T | null> {
          if (!kv.has(key)) return null;
          return kv.get(key) as T;
        },
        async set<T = unknown>(key: string, value: T): Promise<void> {
          kv.set(key, value);
        },
        async delete(key: string): Promise<void> {
          kv.delete(key);
        },
      },
      sql: {
        async migrate(_version: number, _statements: string[]): Promise<void> {
          // No-op in lightweight unit test harness
        },
        async query<T = Record<string, unknown>>(
          _sql: string,
          _params?: unknown[]
        ): Promise<T[]> {
          return [];
        },
        async execute(
          _sql: string,
          _params?: unknown[]
        ): Promise<{ rowsAffected: number; lastInsertId?: number }> {
          return { rowsAffected: 0 };
        },
      },
      search: {
        async upsertDocument(doc: MockSearchDocument): Promise<void> {
          searchDocs.set(doc.docId, { ...doc });
        },
        async removeDocument(docId: string): Promise<void> {
          searchDocs.delete(docId);
        },
      },
    },

    files: {
      async readAsset(relativePath: string): Promise<Uint8Array> {
        return memoryFiles.get(relativePath) ?? new Uint8Array();
      },
      async readBinary(handle: OpenedFileHandle): Promise<Uint8Array> {
        return memoryFiles.get(handle.handleId) ?? new Uint8Array();
      },
      async writeBinary(handle: OpenedFileHandle, data: Uint8Array): Promise<void> {
        memoryFiles.set(handle.handleId, new Uint8Array(data));
      },
      async pickFile(): Promise<OpenedFileHandle[]> {
        return [];
      },
      async saveFileAs(saveOpts): Promise<OpenedFileHandle | null> {
        const handleId = `mock-file-${memoryFiles.size + 1}`;
        memoryFiles.set(handleId, new Uint8Array(saveOpts.data));
        const dotIdx = saveOpts.defaultName.lastIndexOf(".");
        const extension = dotIdx >= 0 ? saveOpts.defaultName.slice(dotIdx) : "";
        return { handleId, name: saveOpts.defaultName, extension };
      },
      async readDroppedImage(path: string) {
        const name = path.split(/[\\/]/).pop() || "image.png";
        return {
          path,
          name,
          mimeType: "image/png",
          sizeBytes: 0,
          dataUrl: "data:image/png;base64,",
        };
      },
      async readDroppedTextFile(path: string) {
        const name = path.split(/[\\/]/).pop() || "note.md";
        const dotIdx = name.lastIndexOf(".");
        const extension = dotIdx >= 0 ? name.slice(dotIdx).toLowerCase() : "";
        return {
          path,
          name,
          extension,
          sizeBytes: 0,
          content: "",
        };
      },
      async prepareNoteExternalFile(input) {
        const safeName = (input.title || input.noteId)
          .replace(/[\\/:*?"<>|]/g, "_")
          .trim() || input.noteId;
        const path = `mock://notes/${safeName}.md`;
        const mtimeMs = Date.now();
        const sha256 = computeMockHash(input.content);
        externalNoteFiles.set(path, { content: input.content, mtimeMs, sha256 });
        return {
          path,
          isSyncedFile: false,
          mtimeMs,
          sha256,
        };
      },
      async checkNoteExternalFile(input) {
        const entry = externalNoteFiles.get(input.path);
        if (!entry) {
          return { exists: false, changed: false };
        }
        const changed = entry.sha256 !== input.expectedSha256;
        return changed
          ? {
              exists: true,
              changed: true,
              content: entry.content,
              mtimeMs: entry.mtimeMs,
              sha256: entry.sha256,
            }
          : {
              exists: true,
              changed: false,
              mtimeMs: entry.mtimeMs,
              sha256: entry.sha256,
            };
      },
      async revealInExplorer() {
        // No-op in mock harness
      },
      async openWithDefaultApp() {
        // No-op in mock harness
      },
    },

    ui: {
      toast(message, variant = "info") {
        toasts.push({ message, variant });
      },
      async confirm(confirmOpts) {
        confirms.push({ ...confirmOpts });
        return confirmResult;
      },
      registerCommand(id, handler) {
        commands.set(id, handler);
        return track(() => {
          if (commands.get(id) === handler) {
            commands.delete(id);
          }
        });
      },
      openAiSidebar(_initialPrompt?: string, _options?: OpenAiSidebarOptions) {
        // Recorded via events if needed; no-op in mock UI
      },
      openView(_targetPluginId: string, _viewId?: string, _params?: Record<string, unknown>) {
        // No-op in mock UI
      },
      getTheme() {
        return currentTheme;
      },
      onThemeChange(cb) {
        themeListeners.add(cb);
        return track(() => {
          themeListeners.delete(cb);
        });
      },
      getLocale() {
        return currentLocale;
      },
      onLocaleChange(cb) {
        localeListeners.add(cb);
        return track(() => {
          localeListeners.delete(cb);
        });
      },
    },

    ai: {
      registerTool<
        TArgs extends Record<string, unknown> = Record<string, unknown>,
        TResult = unknown,
      >(tool: AgentToolDefinition<TArgs, TResult>): Disposable {
        const stored = tool as unknown as AgentToolDefinition<Record<string, unknown>, unknown>;
        tools.set(tool.name, stored);
        return track(() => {
          if (tools.get(tool.name) === stored) {
            tools.delete(tool.name);
          }
        });
      },
      registerContextProvider(provider: ActiveContextProvider): Disposable {
        contextProviders.set(provider.id, provider);
        return track(() => {
          if (contextProviders.get(provider.id) === provider) {
            contextProviders.delete(provider.id);
          }
        });
      },
      registerSkill(skill: MockSkillRecord): Disposable {
        skills.set(skill.id, { ...skill });
        return track(() => {
          skills.delete(skill.id);
        });
      },
      async inlineGenerate(req) {
        const mockOut = `[Mock AI] ${req.instruction}${req.content ? `\n\n${req.content}` : ""}`;
        req.onDelta?.(mockOut, mockOut);
        return {
          text: mockOut,
          modelLabel: "mock-model",
          mode: req.kind === "image" ? "insert" : "replace",
        };
      },
    },

    events: {
      emit(event, payload) {
        events.push({ event, payload });
        const listeners = eventListeners.get(event);
        if (listeners) {
          for (const listener of Array.from(listeners)) {
            listener(payload);
          }
        }
      },
      on(event, listener) {
        let listeners = eventListeners.get(event);
        if (!listeners) {
          listeners = new Set();
          eventListeners.set(event, listeners);
        }
        listeners.add(listener);
        return track(() => {
          listeners?.delete(listener);
          if (listeners && listeners.size === 0) {
            eventListeners.delete(event);
          }
        });
      },
    },

    net: {
      async fetch(url) {
        return {
          ok: false,
          status: 501,
          url,
          headers: { "x-mock-url": url },
          async text() {
            return "";
          },
          async arrayBuffer() {
            return new ArrayBuffer(0);
          },
        };
      },
    },

    crossPlugin: {
      async call<TReq = unknown, TRes = unknown>(
        targetPluginId: string,
        method: string,
        payload?: TReq
      ): Promise<TRes> {
        if (targetPluginId === pluginId) {
          const handler = exposedMethods.get(method);
          if (handler) {
            return (await handler(payload, pluginId)) as TRes;
          }
        }
        throw new Error(
          `Mock crossPlugin.call: target "${targetPluginId}.${method}" is not registered.`
        );
      },
      expose(method, handler) {
        exposedMethods.set(method, handler);
        return track(() => {
          if (exposedMethods.get(method) === handler) {
            exposedMethods.delete(method);
          }
        });
      },
    },
  };

  async function invokeTool<TResult = unknown>(
    name: string,
    args: Record<string, unknown> = {},
    signal?: AbortSignal
  ): Promise<TResult> {
    const bareName = name.startsWith(`${pluginId}.`) ? name.slice(pluginId.length + 1) : name;
    const tool = tools.get(name) ?? tools.get(bareName);
    if (!tool) {
      throw new Error(`MockHostContext: tool "${name}" is not registered.`);
    }
    const effectiveSignal = signal ?? new AbortController().signal;
    return (await tool.execute(args, effectiveSignal)) as TResult;
  }

  async function getActiveContextSummary(): Promise<ActiveContextSummary | null> {
    const providers = Array.from(contextProviders.values());
    for (let i = providers.length - 1; i >= 0; i -= 1) {
      const summary = await providers[i].getSummary();
      if (summary) {
        return {
          pluginId,
          ...summary,
        };
      }
    }
    return null;
  }

  function setTheme(theme: ThemeMode): void {
    if (theme === currentTheme) return;
    currentTheme = theme;
    for (const listener of Array.from(themeListeners)) {
      listener(theme);
    }
  }

  function setLocale(locale: LocaleCode): void {
    if (locale === currentLocale) return;
    currentLocale = locale;
    for (const listener of Array.from(localeListeners)) {
      listener(locale);
    }
  }

  function disposeAll(): void {
    for (const disp of Array.from(disposables)) {
      disp.dispose();
    }
    disposables.clear();
    eventListeners.clear();
    themeListeners.clear();
    localeListeners.clear();
    exposedMethods.clear();
  }

  return {
    ctx,
    kv,
    searchDocs,
    toasts,
    confirms,
    commands,
    tools,
    skills,
    contextProviders,
    events,
    invokeTool,
    getActiveContextSummary,
    setTheme,
    setLocale,
    disposeAll,
  };
}
