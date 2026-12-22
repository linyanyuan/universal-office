import type {
  ActiveContextProvider,
  AgentToolDefinition,
  Disposable,
  DroppedImageData,
  DroppedTextFileData,
  HostContext,
  InlineAiRequest,
  InlineAiResult,
  LocaleCode,
  OpenedFileHandle,
  PluginManifest,
  ThemeMode,
} from "@uoffice/plugin-sdk";
import { resolveUpluginUrl } from "@/runtime/upluginUrl";
import { detectClientPlatform, isTauriRuntime, tauriBridge } from "@/services/tauriBridge";

export interface HostContextCallbacks {
  getTheme(): ThemeMode;
  onThemeChange(cb: (theme: ThemeMode) => void): Disposable;
  getLocale?(): LocaleCode;
  onLocaleChange?(cb: (locale: LocaleCode) => void): Disposable;
  toast(message: string, variant?: "info" | "success" | "warning" | "error"): void;
  confirm(options: {
    title: string;
    description: string;
    destructive?: boolean;
  }): Promise<boolean>;
  openAiSidebar(initialPrompt?: string): void;
  openView(pluginId: string, viewId?: string, params?: Record<string, unknown>): void;
  registerCommand(
    pluginId: string,
    id: string,
    handler: () => void | Promise<void>
  ): Disposable;
  registerTool<
    TArgs extends Record<string, unknown> = Record<string, unknown>,
    TResult = unknown,
  >(
    pluginId: string,
    tool: AgentToolDefinition<TArgs, TResult>
  ): Disposable;
  registerContextProvider(
    pluginId: string,
    provider: ActiveContextProvider
  ): Disposable;
  registerSkill(
    pluginId: string,
    skill: { id: string; name: string; description: string; content: string }
  ): Disposable;
  inlineGenerate(pluginId: string, request: InlineAiRequest): Promise<InlineAiResult>;
  emitEvent(event: string, payload?: unknown): void;
  onEvent(event: string, listener: (payload: unknown) => void): Disposable;
  callCrossPlugin<TReq = unknown, TRes = unknown>(
    callerPluginId: string,
    targetPluginId: string,
    method: string,
    payload?: TReq
  ): Promise<TRes>;
  exposeCrossPlugin(
    pluginId: string,
    method: string,
    handler: (payload: unknown, callerPluginId: string) => Promise<unknown>
  ): Disposable;
}

function hasPermission(
  permissions: string[],
  required: string | string[]
): boolean {
  const candidates = Array.isArray(required) ? required : [required];
  return candidates.some((req) => {
    if (permissions.includes(req)) return true;
    // Wildcard prefix match e.g. "storage:*" or "files:*"
    const prefix = req.split(":")[0];
    if (permissions.includes(`${prefix}:*`)) return true;
    return false;
  });
}

function assertPermission(
  pluginId: string,
  permissions: string[],
  required: string | string[],
  actionLabel: string
): void {
  if (!hasPermission(permissions, required)) {
    const reqStr = Array.isArray(required) ? required.join(" | ") : required;
    throw new Error(
      `[PluginSandbox] 插件 "${pluginId}" 缺少权限 "${reqStr}"，已拦截操作：${actionLabel}`
    );
  }
}

function extractLowercaseExtension(filePath: string): string {
  const name = filePath.split(/[\\/]/).pop() ?? filePath;
  const dotIdx = name.lastIndexOf(".");
  if (dotIdx <= 0 || dotIdx === name.length - 1) return "";
  return name.slice(dotIdx).toLowerCase();
}

function collectAllowedFileExtensions(manifest: PluginManifest): Set<string> {
  const allowed = new Set<string>();
  const permissions = manifest.permissions ?? [];
  for (const perm of permissions) {
    if (perm === "files:open-handled-types") {
      for (const handler of manifest.contributes?.fileHandlers ?? []) {
        for (const ext of handler.extensions ?? []) {
          const clean = ext.trim().toLowerCase();
          if (clean) {
            allowed.add(clean.startsWith(".") ? clean : `.${clean}`);
          }
        }
      }
      continue;
    }
    if (perm.startsWith("files:") && perm !== "files:self" && perm !== "files:*") {
      const rawExts = perm.slice("files:".length);
      for (const part of rawExts.split(",")) {
        const clean = part.trim().toLowerCase();
        if (clean) {
          allowed.add(clean.startsWith(".") ? clean : `.${clean}`);
        }
      }
    }
  }
  return allowed;
}

function assertDroppedTextFilePermission(
  manifest: PluginManifest,
  filePath: string
): void {
  const permissions = manifest.permissions ?? [];
  if (permissions.includes("files:*")) return;

  const ext = extractLowercaseExtension(filePath);
  const allowed = collectAllowedFileExtensions(manifest);
  if (!ext || !allowed.has(ext)) {
    throw new Error(
      `[PluginSandbox] 插件 "${manifest.id}" 缺少文件读取权限 "${ext || "files:*"}"，已拦截操作：files.readDroppedTextFile`
    );
  }
}

export function createHostContext(
  manifest: PluginManifest,
  callbacks: HostContextCallbacks,
  trackDisposable: (d: Disposable) => Disposable
): HostContext {
  const pluginId = manifest.id;
  const permissions = manifest.permissions ?? [];
  const platform = detectClientPlatform();

  return {
    pluginId,
    platform,

    storage: {
      kv: {
        async get<T = unknown>(key: string): Promise<T | null> {
          assertPermission(pluginId, permissions, ["storage:self", "storage:vault"], "storage.kv.get");
          return tauriBridge.storageKvGet<T>(pluginId, key);
        },
        async set<T = unknown>(key: string, value: T): Promise<void> {
          assertPermission(pluginId, permissions, ["storage:self", "storage:vault"], "storage.kv.set");
          return tauriBridge.storageKvSet<T>(pluginId, key, value);
        },
        async delete(key: string): Promise<void> {
          assertPermission(pluginId, permissions, ["storage:self", "storage:vault"], "storage.kv.delete");
          return tauriBridge.storageKvDel(pluginId, key);
        },
      },
      sql: {
        async migrate(version: number, statements: string[]): Promise<void> {
          assertPermission(pluginId, permissions, ["storage:self", "storage:vault"], "storage.sql.migrate");
          return tauriBridge.storageSqlMigrate(pluginId, version, statements);
        },
        async query<T = Record<string, unknown>>(
          sql: string,
          params?: unknown[]
        ): Promise<T[]> {
          assertPermission(pluginId, permissions, ["storage:self", "storage:vault"], "storage.sql.query");
          return tauriBridge.storageSqlQuery<T>(pluginId, sql, params);
        },
        async execute(
          sql: string,
          params?: unknown[]
        ): Promise<{ rowsAffected: number; lastInsertId?: number }> {
          assertPermission(pluginId, permissions, ["storage:self", "storage:vault"], "storage.sql.execute");
          return tauriBridge.storageSqlExecute(pluginId, sql, params);
        },
      },
      search: {
        async upsertDocument(doc): Promise<void> {
          assertPermission(pluginId, permissions, ["storage:self", "storage:vault"], "storage.search.upsertDocument");
          return tauriBridge.searchUpsertDoc({
            pluginId,
            docId: doc.docId,
            title: doc.title,
            content: doc.content,
            tags: doc.tags,
            updatedAt: doc.updatedAt,
          });
        },
        async removeDocument(docId: string): Promise<void> {
          assertPermission(pluginId, permissions, ["storage:self", "storage:vault"], "storage.search.removeDocument");
          return tauriBridge.searchRemoveDoc(pluginId, docId);
        },
      },
    },

    files: {
      async readAsset(relativePath: string): Promise<Uint8Array> {
        const clean = relativePath.replace(/^\/+/, "");
        if (clean.includes("..")) {
          throw new Error("[PluginSandbox] 禁止读取越界相对路径资源");
        }
        const url = isTauriRuntime()
          ? resolveUpluginUrl(pluginId, clean)
          : `/plugins/${pluginId}/${clean}`;
        const resp = await fetch(url);
        if (!resp.ok) {
          throw new Error(`Failed to read plugin asset ${clean}: ${resp.status}`);
        }
        return new Uint8Array(await resp.arrayBuffer());
      },
      async readBinary(handle: OpenedFileHandle): Promise<Uint8Array> {
        return tauriBridge.fileReadBinary(pluginId, handle.handleId);
      },
      async writeBinary(handle: OpenedFileHandle, data: Uint8Array): Promise<void> {
        return tauriBridge.fileWriteBinary(pluginId, handle.handleId, data);
      },
      async pickFile(options): Promise<OpenedFileHandle[]> {
        return tauriBridge.filePickAndRegister(
          pluginId,
          options.extensions,
          Boolean(options.multiple)
        );
      },
      async saveFileAs(options): Promise<OpenedFileHandle | null> {
        return tauriBridge.fileSaveAs(pluginId, options.defaultName, options.data);
      },
      async readDroppedImage(path: string): Promise<DroppedImageData> {
        return tauriBridge.fileReadImageDataUrl(path);
      },
      async readDroppedTextFile(
        path: string,
        options?: { extensions?: string[]; maxBytes?: number }
      ): Promise<DroppedTextFileData> {
        assertDroppedTextFilePermission(manifest, path);
        return tauriBridge.fileReadDroppedText(path, options?.extensions, options?.maxBytes);
      },
      async prepareNoteExternalFile(input) {
        if (pluginId !== "com.uoffice.notes") {
          throw new Error(
            `[PluginSandbox] 权限拒绝：仅内置笔记插件可调用 files.prepareNoteExternalFile（当前插件 "${pluginId}"）`
          );
        }
        return tauriBridge.notesPrepareExternalFile(
          input.noteId,
          input.title,
          input.content,
          Boolean(input.isPrivate)
        );
      },
      async checkNoteExternalFile(input) {
        if (pluginId !== "com.uoffice.notes") {
          throw new Error(
            `[PluginSandbox] 权限拒绝：仅内置笔记插件可调用 files.checkNoteExternalFile（当前插件 "${pluginId}"）`
          );
        }
        return tauriBridge.notesCheckExternalFile(input.path, input.expectedSha256);
      },
      async revealInExplorer(path: string): Promise<void> {
        if (
          pluginId !== "com.uoffice.notes" &&
          !hasPermission(permissions, "files:open-handled-types")
        ) {
          throw new Error(
            `[PluginSandbox] 权限拒绝：插件 "${pluginId}" 缺少权限 "files:open-handled-types" 或 "files:*"，已拦截操作：files.revealInExplorer`
          );
        }
        return tauriBridge.fileRevealInExplorer(path);
      },
      async openWithDefaultApp(path: string): Promise<void> {
        if (
          pluginId !== "com.uoffice.notes" &&
          !hasPermission(permissions, "files:open-handled-types")
        ) {
          throw new Error(
            `[PluginSandbox] 权限拒绝：插件 "${pluginId}" 缺少权限 "files:open-handled-types" 或 "files:*"，已拦截操作：files.openWithDefaultApp`
          );
        }
        return tauriBridge.fileOpenDefault(path);
      },
    },

    ui: {
      toast(message, variant) {
        callbacks.toast(message, variant);
      },
      confirm(options) {
        return callbacks.confirm(options);
      },
      registerCommand(id, handler) {
        return trackDisposable(callbacks.registerCommand(pluginId, id, handler));
      },
      openAiSidebar(initialPrompt) {
        callbacks.openAiSidebar(initialPrompt);
      },
      openView(targetPluginId, viewId, params) {
        callbacks.openView(targetPluginId, viewId, params);
      },
      getTheme() {
        return callbacks.getTheme();
      },
      onThemeChange(cb) {
        return trackDisposable(callbacks.onThemeChange(cb));
      },
      getLocale() {
        return callbacks.getLocale ? callbacks.getLocale() : "zh-CN";
      },
      onLocaleChange(cb) {
        if (callbacks.onLocaleChange) {
          return trackDisposable(callbacks.onLocaleChange(cb));
        }
        return { dispose() {} };
      },
    },

    ai: {
      registerTool(tool) {
        assertPermission(pluginId, permissions, "ai:register-tools", `ai.registerTool(${tool.name})`);
        return trackDisposable(callbacks.registerTool(pluginId, tool));
      },
      registerContextProvider(provider) {
        return trackDisposable(callbacks.registerContextProvider(pluginId, provider));
      },
      registerSkill(skill) {
        return trackDisposable(callbacks.registerSkill(pluginId, skill));
      },
      inlineGenerate(request) {
        return callbacks.inlineGenerate(pluginId, request);
      },
    },

    events: {
      emit(event, payload) {
        callbacks.emitEvent(event, payload);
      },
      on(event, listener) {
        return trackDisposable(callbacks.onEvent(event, listener));
      },
    },

    net: {
      async fetch(url, init) {
        const res = await tauriBridge.netProxyFetch(pluginId, url, init);
        return {
          status: res.status,
          headers: res.headers,
          async text() {
            return res.body;
          },
        };
      },
    },

    crossPlugin: {
      call<TReq = unknown, TRes = unknown>(
        targetPluginId: string,
        method: string,
        payload?: TReq
      ): Promise<TRes> {
        return callbacks.callCrossPlugin<TReq, TRes>(
          pluginId,
          targetPluginId,
          method,
          payload
        );
      },
      expose(method, handler) {
        return trackDisposable(callbacks.exposeCrossPlugin(pluginId, method, handler));
      },
    },
  };
}
