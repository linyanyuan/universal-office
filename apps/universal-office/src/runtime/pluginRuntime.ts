import type { ComponentType } from "react";
import type {
  ActiveContextProvider,
  ActiveContextSummary,
  AgentToolDefinition,
  Disposable,
  HostContext,
  PluginManifest,
  PluginModule,
  PluginViewProps,
} from "@uoffice/plugin-sdk";
import {
  BUILTIN_NOTES_MANIFEST,
  BUILTIN_NOTES_SKILL_MD,
  builtinNotesPlugin,
} from "@uoffice/plugin-builtin-notes";
import {
  SAMPLE_LEDGER_MANIFEST,
  SAMPLE_LEDGER_SKILL_MD,
  sampleLedgerPlugin,
} from "@uoffice/plugin-sample-ledger";
import {
  SAMPLE_OFFICIAL_DOC_MANIFEST,
  SAMPLE_OFFICIAL_DOC_SKILL_MD,
  sampleOfficialDocPlugin,
} from "@uoffice/plugin-sample-official-doc";
import { createHostContext, type HostContextCallbacks } from "@/runtime/hostContextFactory";
import { resolveUpluginUrl } from "@/runtime/upluginUrl";
import { isTauriRuntime, tauriBridge } from "@/services/tauriBridge";

export interface RegisteredPluginView {
  pluginId: string;
  viewId: string;
  title: string;
  icon: string;
  component: ComponentType<PluginViewProps>;
}

export interface RegisteredCommand {
  id: string;
  fullId: string;
  pluginId: string;
  title: string;
  shortcut?: string;
  handler: () => void | Promise<void>;
}

export interface RegisteredPluginTool {
  fullName: string;
  pluginId: string;
  pluginName: string;
  tool: AgentToolDefinition<Record<string, unknown>, unknown>;
}

export interface RegisteredSkill {
  skillId: string;
  pluginId: string;
  pluginName: string;
  name: string;
  description: string;
  path: string;
  content: string;
}

export interface BundledPluginDescriptor {
  manifest: PluginManifest;
  module: PluginModule;
  builtin: boolean;
  bundledSkillMd?: string;
}

export const BUNDLED_PLUGIN_CATALOG: Record<string, BundledPluginDescriptor> = {
  [BUILTIN_NOTES_MANIFEST.id]: {
    manifest: BUILTIN_NOTES_MANIFEST,
    module: builtinNotesPlugin,
    builtin: true,
    bundledSkillMd: BUILTIN_NOTES_SKILL_MD,
  },
  [SAMPLE_LEDGER_MANIFEST.id]: {
    manifest: SAMPLE_LEDGER_MANIFEST,
    module: sampleLedgerPlugin,
    builtin: false,
    bundledSkillMd: SAMPLE_LEDGER_SKILL_MD,
  },
  [SAMPLE_OFFICIAL_DOC_MANIFEST.id]: {
    manifest: SAMPLE_OFFICIAL_DOC_MANIFEST,
    module: sampleOfficialDocPlugin,
    builtin: false,
    bundledSkillMd: SAMPLE_OFFICIAL_DOC_SKILL_MD,
  },
};

export interface RuntimePluginEntry {
  manifest: PluginManifest;
  module: PluginModule;
  builtin: boolean;
  enabled: boolean;
  active: boolean;
  ctx: HostContext | null;
  disposables: Disposable[];
  bundledSkillMd?: string;
  devUrl?: string;
  devDir?: string;
  devAutoReload?: boolean;
  reloadCount: number;
}

function isSkillManifest(manifest: Partial<PluginManifest> | undefined): boolean {
  return (manifest as (Partial<PluginManifest> & { kind?: "plugin" | "skill" | "theme" }) | undefined)?.kind === "skill";
}

function isThemeManifest(manifest: Partial<PluginManifest> | undefined): boolean {
  return (manifest as (Partial<PluginManifest> & { kind?: "plugin" | "skill" | "theme" }) | undefined)?.kind === "theme";
}

function isDeclarativeManifest(manifest: Partial<PluginManifest> | undefined): boolean {
  return isSkillManifest(manifest) || isThemeManifest(manifest);
}

function validateAndNormalizeManifest(
  candidate: unknown,
  sourceLabel: string
): PluginManifest {
  if (!candidate || typeof candidate !== "object") {
    throw new Error(
      `External plugin "${sourceLabel}" is missing a valid manifest (required: id, name, version).`
    );
  }
  const m = candidate as Partial<PluginManifest>;
  if (
    typeof m.id !== "string" ||
    !m.id.trim() ||
    typeof m.name !== "string" ||
    !m.name.trim() ||
    typeof m.version !== "string" ||
    !m.version.trim()
  ) {
    throw new Error(
      `External plugin "${sourceLabel}" manifest must define non-empty string fields: id, name, version.`
    );
  }
  return {
    ...m,
    schemaVersion: m.schemaVersion ?? 1,
    id: m.id.trim(),
    name: m.name.trim(),
    version: m.version.trim(),
    minHostVersion: m.minHostVersion ?? "0.1.0",
    description: m.description ?? "",
    platforms:
      Array.isArray(m.platforms) && m.platforms.length > 0
        ? m.platforms
        : ["windows", "macos"],
    entry: m.entry ?? (isDeclarativeManifest(m) ? { module: "" } : { module: "ui/index.js" }),
    permissions: Array.isArray(m.permissions) ? m.permissions : [],
  };
}

function parseSkillFrontmatter(
  rawMd: string,
  fallbackName: string,
  fallbackDesc: string
): { name: string; description: string } {
  const match = rawMd.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) {
    return { name: fallbackName, description: fallbackDesc };
  }
  const block = match[1];
  const nameMatch = block.match(/^name:\s*["']?(.+?)["']?\s*$/m);
  const descMatch = block.match(/^description:\s*["']?(.+?)["']?\s*$/m);
  return {
    name: nameMatch?.[1]?.trim() || fallbackName,
    description: descMatch?.[1]?.trim() || fallbackDesc,
  };
}

class PluginRuntime {
  private plugins = new Map<string, RuntimePluginEntry>();
  private views = new Map<string, RegisteredPluginView>();
  private commands = new Map<string, RegisteredCommand>();
  private tools = new Map<string, RegisteredPluginTool>();
  private skills = new Map<string, RegisteredSkill>();
  private disabledSkillKeys = new Set<string>();
  private contextProviders = new Map<string, { pluginId: string; provider: ActiveContextProvider }>();
  private eventListeners = new Map<string, Set<(payload: unknown) => void>>();
  private rpcHandlers = new Map<string, (payload: unknown, callerPluginId: string) => Promise<unknown>>();
  private runtimeListeners = new Set<() => void>();
  private hostCallbacks: HostContextCallbacks | null = null;
  private injectedFonts = new Set<string>();
  private injectedStyles = new Set<string>();
  private pluginLoadErrors = new Map<string, string>();
  private bootstrapped = false;

  setHostCallbacks(callbacks: Omit<
    HostContextCallbacks,
    | "registerCommand"
    | "registerTool"
    | "registerContextProvider"
    | "registerSkill"
    | "emitEvent"
    | "onEvent"
    | "callCrossPlugin"
    | "exposeCrossPlugin"
  >): void {
    this.hostCallbacks = {
      ...callbacks,
      registerCommand: (pluginId, id, handler) => this.registerCommand(pluginId, id, handler),
      registerTool: (pluginId, tool) =>
        this.registerTool(pluginId, tool as AgentToolDefinition<Record<string, unknown>, unknown>),
      registerContextProvider: (pluginId, provider) =>
        this.registerContextProvider(pluginId, provider),
      registerSkill: (pluginId, skill) => this.registerSkill(pluginId, skill),
      emitEvent: (event, payload) => this.emitEvent(event, payload),
      onEvent: (event, listener) => this.onEvent(event, listener),
      callCrossPlugin: (callerPluginId, targetPluginId, method, payload) =>
        this.callCrossPlugin(callerPluginId, targetPluginId, method, payload),
      exposeCrossPlugin: (pluginId, method, handler) =>
        this.exposeCrossPlugin(pluginId, method, handler),
    };
  }

  subscribe(listener: () => void): () => void {
    this.runtimeListeners.add(listener);
    return () => {
      this.runtimeListeners.delete(listener);
    };
  }

  private notify(): void {
    this.runtimeListeners.forEach((fn) => {
      try {
        fn();
      } catch (err) {
        console.error("[pluginRuntime] listener error:", err);
      }
    });
  }

  registerPlugin(options: {
    manifest: PluginManifest;
    module: PluginModule;
    builtin?: boolean;
    enabled?: boolean;
    bundledSkillMd?: string;
    devUrl?: string;
    devDir?: string;
    devAutoReload?: boolean;
  }): void {
    const id = options.manifest.id;
    const existing = this.plugins.get(id);
    if (existing) {
      existing.manifest = options.manifest;
      existing.module = options.module;
      existing.reloadCount += 1;
      if (options.bundledSkillMd) existing.bundledSkillMd = options.bundledSkillMd;
      if (options.devDir) {
        existing.devDir = options.devDir;
        existing.devUrl = undefined;
        existing.devAutoReload = options.devAutoReload ?? existing.devAutoReload ?? true;
      } else if (options.devUrl) {
        existing.devUrl = options.devUrl;
        existing.devDir = undefined;
        existing.devAutoReload = undefined;
      } else {
        if (options.devUrl !== undefined) existing.devUrl = options.devUrl;
        if (options.devDir !== undefined) existing.devDir = options.devDir;
        if (options.devAutoReload !== undefined) existing.devAutoReload = options.devAutoReload;
      }
      this.notify();
      return;
    }
    this.plugins.set(id, {
      manifest: options.manifest,
      module: options.module,
      builtin: Boolean(options.builtin),
      enabled: options.enabled ?? true,
      active: false,
      ctx: null,
      disposables: [],
      bundledSkillMd: options.bundledSkillMd,
      devUrl: options.devUrl,
      devDir: options.devDir,
      devAutoReload: options.devAutoReload,
      reloadCount: 0,
    });
    this.notify();
  }

  setDevAutoReload(pluginId: string, autoReload: boolean): void {
    const entry = this.plugins.get(pluginId);
    if (!entry) return;
    entry.devAutoReload = autoReload;
    this.notify();
  }

  async activatePlugin(pluginId: string): Promise<void> {
    const entry = this.plugins.get(pluginId);
    if (!entry) return;
    if (entry.active) return;
    if (!this.hostCallbacks) {
      throw new Error("[pluginRuntime] Host callbacks must be configured before activating plugins.");
    }

    entry.enabled = true;
    const disposables: Disposable[] = [];
    const track = (d: Disposable): Disposable => {
      disposables.push(d);
      return d;
    };

    // Pure declarative theme packages skip ESM execution, view/command registration, and font/style tags
    if (isThemeManifest(entry.manifest)) {
      entry.ctx = null;
      entry.disposables = disposables;
      entry.active = true;
      this.pluginLoadErrors.delete(pluginId);
      this.notify();
      return;
    }

    // Pure AI skill packages skip font/style injection, view registration, and module.activate
    if (isSkillManifest(entry.manifest)) {
      const ctx = createHostContext(entry.manifest, this.hostCallbacks, track);
      entry.ctx = ctx;
      entry.disposables = disposables;
      try {
        await this.registerManifestSkills(entry, track);
        entry.active = true;
        this.pluginLoadErrors.delete(pluginId);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.pluginLoadErrors.set(pluginId, msg);
        console.error(`[pluginRuntime] Failed to activate skill package "${pluginId}":`, err);
        disposables.forEach((d) => {
          try {
            d.dispose();
          } catch {
            // Ignore cleanup errors
          }
        });
        entry.disposables = [];
        entry.ctx = null;
        entry.active = false;
        throw err;
      }
      this.notify();
      return;
    }

    // 1. Inject declared fonts & optional stylesheet (tracked for clean removal on deactivate/reload)
    await this.injectPluginFonts(entry);
    this.injectPluginStyle(entry, track);

    // 2. Build sandboxed HostContext
    const ctx = createHostContext(entry.manifest, this.hostCallbacks, track);
    entry.ctx = ctx;
    entry.disposables = disposables;

    // 3. Register views declared in manifest & module
    const moduleViews = entry.module.views ?? {};
    const manifestViews = entry.manifest.contributes?.views ?? [];
    for (const mv of manifestViews) {
      const comp = moduleViews[mv.id];
      if (comp) {
        const key = `${pluginId}:${mv.id}`;
        this.views.set(key, {
          pluginId,
          viewId: mv.id,
          title: mv.title,
          icon: mv.icon,
          component: comp,
        });
        track({
          dispose: () => {
            this.views.delete(key);
          },
        });
      }
    }
    // Fallback: register any view exported in module.views not listed in manifest
    for (const [viewId, comp] of Object.entries(moduleViews)) {
      const key = `${pluginId}:${viewId}`;
      if (!this.views.has(key)) {
        this.views.set(key, {
          pluginId,
          viewId,
          title: entry.manifest.name,
          icon: manifestViews[0]?.icon ?? "puzzle",
          component: comp,
        });
        track({
          dispose: () => {
            this.views.delete(key);
          },
        });
      }
    }

    // 4. Register manifest-declared skills (progressive disclosure)
    await this.registerManifestSkills(entry, track);

    // 5. Run plugin activate lifecycle
    try {
      await entry.module.activate(ctx);
      entry.active = true;
      this.pluginLoadErrors.delete(pluginId);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.pluginLoadErrors.set(pluginId, msg);
      console.error(`[pluginRuntime] Failed to activate plugin "${pluginId}":`, err);
      disposables.forEach((d) => {
        try {
          d.dispose();
        } catch {
          // Ignore cleanup errors
        }
      });
      entry.disposables = [];
      entry.ctx = null;
      entry.active = false;
      throw err;
    }

    this.notify();
  }

  async deactivatePlugin(
    pluginId: string,
    options?: { keepEnabled?: boolean }
  ): Promise<void> {
    const entry = this.plugins.get(pluginId);
    if (!entry) return;
    if (!options?.keepEnabled) {
      entry.enabled = false;
    }
    if (!entry.active) {
      this.notify();
      return;
    }
    try {
      await entry.module.deactivate?.();
    } catch (err) {
      console.warn(`[pluginRuntime] Error during deactivate("${pluginId}"):`, err);
    }
    for (const d of entry.disposables) {
      try {
        d.dispose();
      } catch {
        // Ignore
      }
    }
    entry.disposables = [];
    entry.ctx = null;
    entry.active = false;
    this.notify();
  }

  async unregisterPlugin(pluginId: string): Promise<void> {
    await this.deactivatePlugin(pluginId);
    this.plugins.delete(pluginId);
    this.pluginLoadErrors.delete(pluginId);
    this.notify();
  }

  private async registerManifestSkills(
    entry: RuntimePluginEntry,
    track: (d: Disposable) => Disposable
  ): Promise<void> {
    const pluginId = entry.manifest.id;
    const declaredSkills = entry.manifest.contributes?.skills ?? [];

    if (declaredSkills.length > 0) {
      for (const s of declaredSkills) {
        let content = entry.bundledSkillMd ?? "";
        if (!content && entry.devUrl) {
          try {
            const devOriginUrl = new URL(s.path.replace(/^\/+/, ""), new URL("../", entry.devUrl));
            const res = await fetch(`${devOriginUrl.href}?_t=${Date.now()}`, { cache: "no-store" });
            if (res.ok) content = await res.text();
          } catch {
            content = "";
          }
        }
        if (!content && isTauriRuntime()) {
          try {
            content = await tauriBridge.pluginReadSkill(pluginId, s.path);
          } catch {
            content = "";
          }
        }
        const meta = parseSkillFrontmatter(
          content,
          s.name ?? `${entry.manifest.name} 技能`,
          s.description ?? entry.manifest.description
        );
        const fullKey = `${pluginId}:${s.id}`;
        this.skills.set(fullKey, {
          skillId: s.id,
          pluginId,
          pluginName: entry.manifest.name,
          name: meta.name,
          description: meta.description,
          path: s.path,
          content,
        });
        track({
          dispose: () => {
            this.skills.delete(fullKey);
          },
        });
      }
    } else if (entry.bundledSkillMd) {
      const meta = parseSkillFrontmatter(
        entry.bundledSkillMd,
        `${entry.manifest.name} 技能`,
        entry.manifest.description
      );
      const skillId = `${pluginId.split(".").pop() ?? "default"}-skill`;
      const fullKey = `${pluginId}:${skillId}`;
      this.skills.set(fullKey, {
        skillId,
        pluginId,
        pluginName: entry.manifest.name,
        name: meta.name,
        description: meta.description,
        path: "skills/SKILL.md",
        content: entry.bundledSkillMd,
      });
      track({
        dispose: () => {
          this.skills.delete(fullKey);
        },
      });
    }
  }

  private resolvePluginAssetHref(entry: RuntimePluginEntry, relPath: string): string {
    const clean = relPath.replace(/^\/+/, "");
    if (/^(https?:|uplugin:|data:|blob:)/i.test(clean)) {
      return clean;
    }
    if (entry.devUrl) {
      try {
        const parsed = new URL(entry.devUrl);
        const root =
          parsed.pathname.includes("/ui/") || parsed.pathname.includes("/src/")
            ? new URL("../", parsed)
            : new URL("./", parsed);
        return new URL(clean, root).href;
      } catch {
        // Fall through
      }
    }
    if (isTauriRuntime()) {
      return resolveUpluginUrl(entry.manifest.id, clean);
    }
    return `/plugins/${entry.manifest.id}/${clean}`;
  }

  private async injectPluginFonts(entry: RuntimePluginEntry): Promise<void> {
    if (typeof document === "undefined" || typeof FontFace === "undefined") return;
    const manifest = entry.manifest;
    const fonts = manifest.contributes?.fonts ?? [];
    for (const font of fonts) {
      const key = `${manifest.id}:${font.family}:${font.src}`;
      if (this.injectedFonts.has(key)) continue;
      this.injectedFonts.add(key);
      try {
        const url = this.resolvePluginAssetHref(entry, font.src);
        const face = new FontFace(font.family, `url("${url}")`, {
          weight: font.weight ?? "400",
        });
        const loaded = await face.load();
        document.fonts.add(loaded);
      } catch (err) {
        console.warn(`[pluginRuntime] FontFace load skipped for ${font.family}:`, err);
      }
    }
  }

  private injectPluginStyle(
    entry: RuntimePluginEntry,
    track: (d: Disposable) => Disposable
  ): void {
    const manifest = entry.manifest;
    const stylePath = manifest.entry?.style;
    if (typeof document === "undefined" || !stylePath) return;
    if (!isTauriRuntime() && !entry.devUrl) return;
    const key = `${manifest.id}:${stylePath}`;
    if (this.injectedStyles.has(key)) {
      document
        .querySelectorAll(`link[data-plugin-id="${manifest.id}"]`)
        .forEach((node) => node.remove());
      this.injectedStyles.delete(key);
    }
    this.injectedStyles.add(key);
    const link = document.createElement("link");
    link.rel = "stylesheet";
    const baseHref = this.resolvePluginAssetHref(entry, stylePath);
    link.href = `${baseHref}${baseHref.includes("?") ? "&" : "?"}_v=${Date.now()}`;
    link.dataset.pluginId = manifest.id;
    document.head.appendChild(link);
    track({
      dispose: () => {
        link.remove();
        this.injectedStyles.delete(key);
      },
    });
  }

  private async importRawPluginModule(
    url: string,
    cacheBust: boolean
  ): Promise<{ module: PluginModule; exportedManifest?: PluginManifest }> {
    const sep = url.includes("?") ? "&" : "?";
    const targetUrl = cacheBust ? `${url}${sep}_t=${Date.now()}` : url;
    const imported = (await import(/* @vite-ignore */ targetUrl)) as {
      default?: PluginModule;
      plugin?: PluginModule;
      manifest?: PluginManifest;
    };
    const mod = imported.default ?? imported.plugin;
    if (!mod || typeof mod.activate !== "function") {
      throw new Error(`External plugin "${url}" does not export a valid PluginModule.`);
    }
    return {
      module: mod,
      exportedManifest: mod.manifest ?? imported.manifest,
    };
  }

  /** Dynamically load an externally installed .uop ESM module via uplugin:// protocol */
  async loadExternalPluginModule(
    manifest: PluginManifest,
    cacheBust = false
  ): Promise<PluginModule> {
    if (isDeclarativeManifest(manifest)) {
      return { manifest, activate: () => {} };
    }
    const rawEntry = manifest.entry?.module?.trim();
    if (!rawEntry) {
      throw new Error(`Plugin "${manifest.id}" is missing entry.module.`);
    }
    const cleanEntry = rawEntry.replace(/^\/+/, "");
    const url = resolveUpluginUrl(manifest.id, cleanEntry);
    const { module: mod } = await this.importRawPluginModule(url, cacheBust);
    return mod;
  }

  /** Dynamically load an external/dev ESM plugin directly from a URL with cache-busting */
  async loadExternalPluginFromUrl(
    moduleUrl: string,
    manifest?: PluginManifest
  ): Promise<{ manifest: PluginManifest; module: PluginModule }> {
    const trimmedUrl = moduleUrl.trim();
    if (!trimmedUrl) {
      throw new Error("Plugin module URL cannot be empty.");
    }
    const { module: mod, exportedManifest } = await this.importRawPluginModule(
      trimmedUrl,
      true
    );
    const resolvedManifest = validateAndNormalizeManifest(
      manifest ?? exportedManifest,
      trimmedUrl
    );
    return { manifest: resolvedManifest, module: mod };
  }

  /** Hot-reload a registered plugin (dev URL, uplugin:// external, or bundled workspace plugin) */
  async reloadPlugin(pluginId: string): Promise<void> {
    const entry = this.plugins.get(pluginId);
    if (!entry) {
      throw new Error(`Plugin "${pluginId}" is not registered.`);
    }

    // 1. Dev-URL plugin: deactivate -> cache-busted re-import -> re-register -> re-activate
    if (entry.devUrl) {
      const devUrl = entry.devUrl;
      const prevManifest = entry.manifest;
      const wasBuiltin = entry.builtin;
      const bundledSkillMd = entry.bundledSkillMd;

      await this.deactivatePlugin(pluginId);
      const { module: freshMod, exportedManifest } = await this.importRawPluginModule(
        devUrl,
        true
      );
      const freshManifest = validateAndNormalizeManifest(
        exportedManifest ?? prevManifest,
        devUrl
      );
      if (freshManifest.id !== pluginId) {
        this.plugins.delete(pluginId);
      }
      this.registerPlugin({
        manifest: freshManifest,
        module: freshMod,
        builtin: wasBuiltin,
        enabled: true,
        bundledSkillMd,
        devUrl,
      });
      await this.activatePlugin(freshManifest.id);
      return;
    }

    // 2. Local directory dev mount: refresh manifest from disk -> deactivate -> cache-busted uplugin:// re-import -> re-activate
    if (entry.devDir && isTauriRuntime()) {
      const devDir = entry.devDir;
      const devAutoReload = entry.devAutoReload ?? true;
      const prevManifest = entry.manifest;
      const wasBuiltin = entry.builtin;
      const bundledSkillMd = entry.bundledSkillMd;

      try {
        const refreshedMount = await tauriBridge.pluginDevRefreshManifest(pluginId);
        const diskManifest = validateAndNormalizeManifest(
          refreshedMount.manifest ?? prevManifest,
          devDir
        );

        await this.deactivatePlugin(pluginId);
        const freshMod = await this.loadExternalPluginModule(diskManifest, true);
        const freshManifest = validateAndNormalizeManifest(
          diskManifest,
          devDir
        );

        this.registerPlugin({
          manifest: freshManifest,
          module: freshMod,
          builtin: wasBuiltin,
          enabled: true,
          bundledSkillMd,
          devDir: refreshedMount.dirPath || devDir,
          devAutoReload: refreshedMount.autoReload ?? devAutoReload,
        });
        await this.activatePlugin(freshManifest.id);
        this.pluginLoadErrors.delete(freshManifest.id);
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        this.pluginLoadErrors.set(pluginId, msg);
        this.notify();
        throw err;
      }
    }

    // 3. External uplugin:// plugin: deactivate -> cache-busted uplugin:// re-import -> re-register -> re-activate
    if (!(pluginId in BUNDLED_PLUGIN_CATALOG) && isTauriRuntime()) {
      const prevManifest = entry.manifest;
      const wasBuiltin = entry.builtin;
      const bundledSkillMd = entry.bundledSkillMd;

      await this.deactivatePlugin(pluginId);
      const freshMod = await this.loadExternalPluginModule(prevManifest, true);
      const freshManifest = validateAndNormalizeManifest(
        freshMod.manifest ?? prevManifest,
        prevManifest.id
      );
      this.registerPlugin({
        manifest: freshManifest,
        module: freshMod,
        builtin: wasBuiltin,
        enabled: true,
        bundledSkillMd,
      });
      await this.activatePlugin(freshManifest.id);
      return;
    }

    // 4. Bundled workspace plugin (or browser-only stub): clean deactivate -> activate cycle
    await this.deactivatePlugin(pluginId);
    await this.activatePlugin(pluginId);
    const refreshed = this.plugins.get(pluginId);
    if (refreshed) {
      refreshed.reloadCount += 1;
      this.notify();
    }
  }

  // --------------------------------------------------------------------------
  // Registries & Cross-Plugin Messaging
  // --------------------------------------------------------------------------

  private registerCommand(
    pluginId: string,
    id: string,
    handler: () => void | Promise<void>
  ): Disposable {
    const entry = this.plugins.get(pluginId);
    const manifestCmd = entry?.manifest.contributes?.commands?.find((c) => c.id === id);
    const fullId = id.startsWith(`${pluginId}.`) ? id : `${pluginId}.${id}`;
    this.commands.set(fullId, {
      id,
      fullId,
      pluginId,
      title: manifestCmd?.title ?? id,
      shortcut: manifestCmd?.shortcut,
      handler,
    });
    this.notify();
    return {
      dispose: () => {
        this.commands.delete(fullId);
        this.notify();
      },
    };
  }

  private registerTool(
    pluginId: string,
    tool: AgentToolDefinition<Record<string, unknown>, unknown>
  ): Disposable {
    const entry = this.plugins.get(pluginId);
    const fullName = tool.name.startsWith(`${pluginId}.`)
      ? tool.name
      : `${pluginId}.${tool.name}`;
    this.tools.set(fullName, {
      fullName,
      pluginId,
      pluginName: entry?.manifest.name ?? pluginId,
      tool,
    });
    this.notify();
    return {
      dispose: () => {
        this.tools.delete(fullName);
        this.notify();
      },
    };
  }

  private registerContextProvider(
    pluginId: string,
    provider: ActiveContextProvider
  ): Disposable {
    const key = `${pluginId}:${provider.id}`;
    this.contextProviders.set(key, { pluginId, provider });
    this.notify();
    return {
      dispose: () => {
        this.contextProviders.delete(key);
        this.notify();
      },
    };
  }

  private registerSkill(
    pluginId: string,
    skill: { id: string; name: string; description: string; content: string }
  ): Disposable {
    const entry = this.plugins.get(pluginId);
    const key = `${pluginId}:${skill.id}`;
    this.skills.set(key, {
      skillId: skill.id,
      pluginId,
      pluginName: entry?.manifest.name ?? pluginId,
      name: skill.name,
      description: skill.description,
      path: `runtime/${skill.id}/SKILL.md`,
      content: skill.content,
    });
    this.notify();
    return {
      dispose: () => {
        this.skills.delete(key);
        this.notify();
      },
    };
  }

  emitEvent(event: string, payload?: unknown): void {
    const set = this.eventListeners.get(event);
    if (!set) return;
    set.forEach((listener) => {
      try {
        listener(payload);
      } catch (err) {
        console.error(`[pluginRuntime] event "${event}" listener error:`, err);
      }
    });
  }

  onEvent(event: string, listener: (payload: unknown) => void): Disposable {
    let set = this.eventListeners.get(event);
    if (!set) {
      set = new Set();
      this.eventListeners.set(event, set);
    }
    set.add(listener);
    return {
      dispose: () => {
        set?.delete(listener);
      },
    };
  }

  private exposeCrossPlugin(
    pluginId: string,
    method: string,
    handler: (payload: unknown, callerPluginId: string) => Promise<unknown>
  ): Disposable {
    const key = `${pluginId}:${method}`;
    this.rpcHandlers.set(key, handler);
    return {
      dispose: () => {
        this.rpcHandlers.delete(key);
      },
    };
  }

  private async callCrossPlugin<TReq = unknown, TRes = unknown>(
    callerPluginId: string,
    targetPluginId: string,
    method: string,
    payload?: TReq
  ): Promise<TRes> {
    const key = `${targetPluginId}:${method}`;
    const handler = this.rpcHandlers.get(key);
    if (!handler) {
      throw new Error(`Cross-plugin RPC method not found: ${key}`);
    }
    return (await handler(payload, callerPluginId)) as TRes;
  }

  // --------------------------------------------------------------------------
  // Queries
  // --------------------------------------------------------------------------

  getPlugins(): RuntimePluginEntry[] {
    return Array.from(this.plugins.values());
  }

  getPluginLoadErrors(): Record<string, string> {
    return Object.fromEntries(this.pluginLoadErrors.entries());
  }

  recordPluginLoadError(pluginId: string, message: string): void {
    this.pluginLoadErrors.set(pluginId, message);
    this.notify();
  }

  clearPluginLoadError(pluginId: string): void {
    if (this.pluginLoadErrors.delete(pluginId)) {
      this.notify();
    }
  }

  getEnabledPluginIds(): string[] {
    return Array.from(this.plugins.values())
      .filter((entry) => entry.enabled)
      .map((entry) => entry.manifest.id);
  }

  getPlugin(pluginId: string): RuntimePluginEntry | undefined {
    return this.plugins.get(pluginId);
  }

  getHostContext(pluginId: string): HostContext | null {
    return this.plugins.get(pluginId)?.ctx ?? null;
  }

  getViews(): RegisteredPluginView[] {
    return Array.from(this.views.values());
  }

  getPluginView(pluginId: string, viewId?: string): RegisteredPluginView | undefined {
    if (viewId) {
      const exact = this.views.get(`${pluginId}:${viewId}`);
      if (exact) return exact;
    }
    for (const v of this.views.values()) {
      if (v.pluginId === pluginId) return v;
    }
    return undefined;
  }

  getCommands(): RegisteredCommand[] {
    return Array.from(this.commands.values());
  }

  async executeCommand(fullIdOrId: string): Promise<boolean> {
    const exact = this.commands.get(fullIdOrId);
    if (exact) {
      await exact.handler();
      return true;
    }
    for (const cmd of this.commands.values()) {
      if (cmd.id === fullIdOrId) {
        await cmd.handler();
        return true;
      }
    }
    return false;
  }

  getTools(): RegisteredPluginTool[] {
    return Array.from(this.tools.values());
  }

  getTool(fullNameOrShortName: string): RegisteredPluginTool | undefined {
    const exact = this.tools.get(fullNameOrShortName);
    if (exact) return exact;
    // Match suffix e.g. "notes.read_current" or "read_current"
    for (const t of this.tools.values()) {
      if (
        t.tool.name === fullNameOrShortName ||
        t.fullName.endsWith(`.${fullNameOrShortName}`) ||
        t.fullName.replace(/^com\.uoffice\./, "") === fullNameOrShortName
      ) {
        return t;
      }
    }
    return undefined;
  }

  setDisabledSkillKeys(keys: string[]): void {
    this.disabledSkillKeys = new Set(
      keys.filter((k) => typeof k === "string" && k.trim().length > 0)
    );
    this.notify();
  }

  getDisabledSkillKeys(): string[] {
    return Array.from(this.disabledSkillKeys);
  }

  isSkillEnabled(pluginId: string, skillId: string): boolean {
    return !this.disabledSkillKeys.has(`${pluginId}:${skillId}`);
  }

  getAllSkills(): RegisteredSkill[] {
    return Array.from(this.skills.values());
  }

  getSkills(): RegisteredSkill[] {
    return Array.from(this.skills.values()).filter(
      (s) => !this.disabledSkillKeys.has(`${s.pluginId}:${s.skillId}`)
    );
  }

  getSkill(skillIdOrPluginId: string): RegisteredSkill | undefined {
    const enabled = this.getSkills();
    for (const s of enabled) {
      if (
        `${s.pluginId}:${s.skillId}` === skillIdOrPluginId ||
        s.skillId === skillIdOrPluginId ||
        s.pluginId === skillIdOrPluginId ||
        s.name === skillIdOrPluginId
      ) {
        return s;
      }
    }
    return undefined;
  }

  getSkillAny(pluginId: string, skillId: string): RegisteredSkill | undefined {
    const exact = this.skills.get(`${pluginId}:${skillId}`);
    if (exact) return exact;
    for (const s of this.skills.values()) {
      if (s.pluginId === pluginId && s.skillId === skillId) return s;
    }
    for (const s of this.skills.values()) {
      if (s.pluginId === pluginId) return s;
    }
    return undefined;
  }

  async getActiveContext(activePluginId?: string | null): Promise<ActiveContextSummary | null> {
    if (!activePluginId) return null;
    const entries = Array.from(this.contextProviders.values()).filter(
      (e) => e.pluginId === activePluginId
    );

    for (const item of entries) {
      try {
        const summary = await item.provider.getSummary();
        if (summary) {
          return {
            pluginId: item.pluginId,
            ...summary,
          };
        }
      } catch (err) {
        console.warn(`[pluginRuntime] contextProvider error (${item.pluginId}):`, err);
      }
    }
    return null;
  }

  async bootstrap(options?: {
    skipActivatePluginIds?: Iterable<string>;
  }): Promise<void> {
    if (this.bootstrapped) return;
    this.bootstrapped = true;

    const skipActivateSet = new Set<string>(options?.skipActivatePluginIds ?? []);

    const browserState = tauriBridge.getBrowserPluginState();
    const backendRecords = await tauriBridge.pluginList();
    const backendEnabledMap = new Map<string, boolean>();
    for (const rec of backendRecords) {
      backendEnabledMap.set(rec.pluginId, rec.enabled);
    }

    const resolveInstalled = (pluginId: string, isBuiltin: boolean): boolean => {
      if (isBuiltin) return true;
      const meta = browserState[pluginId] as { enabled?: boolean; installed?: boolean } | undefined;
      if (meta && typeof meta.installed === "boolean") return meta.installed;
      if (backendEnabledMap.has(pluginId)) return true;
      return false;
    };

    const resolveEnabled = (pluginId: string, defaultVal = true): boolean => {
      if (backendEnabledMap.has(pluginId)) return Boolean(backendEnabledMap.get(pluginId));
      if (pluginId in browserState) return Boolean(browserState[pluginId].enabled);
      return defaultVal;
    };

    // Register installed workspace-bundled plugins:
    // core builtins default to installed; optional bundled apps stay offline-installable in Marketplace until installed
    for (const desc of Object.values(BUNDLED_PLUGIN_CATALOG)) {
      if (!resolveInstalled(desc.manifest.id, desc.builtin)) continue;
      this.registerPlugin({
        manifest: desc.manifest,
        module: desc.module,
        builtin: desc.builtin,
        enabled: resolveEnabled(desc.manifest.id, true),
        bundledSkillMd: desc.bundledSkillMd,
      });
    }

    // Activate all enabled workspace plugins (skip those already running in detached windows)
    for (const entry of this.plugins.values()) {
      if (entry.enabled && !skipActivateSet.has(entry.manifest.id)) {
        try {
          await this.activatePlugin(entry.manifest.id);
        } catch (err) {
          console.error(`[pluginRuntime] Bootstrap activate failed for ${entry.manifest.id}:`, err);
        }
      }
    }

    // Load any externally installed .uop plugins registered in Tauri backend
    if (isTauriRuntime()) {
      for (const rec of backendRecords) {
        if (this.plugins.has(rec.pluginId)) continue;
        try {
          const scopedManifest: PluginManifest = {
            ...rec.manifest,
            permissions: Array.isArray(rec.grantedPermissions)
              ? rec.grantedPermissions
              : rec.manifest.permissions ?? [],
          };
          const mod = await this.loadExternalPluginModule(scopedManifest);
          this.registerPlugin({
            manifest: scopedManifest,
            module: mod,
            builtin: rec.isBuiltin,
            enabled: rec.enabled,
          });
          if (rec.enabled && !skipActivateSet.has(rec.pluginId)) {
            await this.activatePlugin(rec.pluginId);
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          this.pluginLoadErrors.set(rec.pluginId, msg);
          console.warn(`[pluginRuntime] Skipped external plugin ${rec.pluginId}:`, err);
        }
      }

      // Restore any active local dev directory mounts (e.g. after WebView reload)
      try {
        const devMounts = await tauriBridge.pluginDevListMounts();
        for (const mount of devMounts) {
          try {
            const manifest = validateAndNormalizeManifest(mount.manifest, mount.dirPath);
            if (this.plugins.has(manifest.id)) {
              await this.deactivatePlugin(manifest.id, { keepEnabled: true });
            }
            const mod = await this.loadExternalPluginModule(manifest, true);
            this.registerPlugin({
              manifest,
              module: mod,
              builtin: false,
              enabled: true,
              devDir: mount.dirPath,
              devAutoReload: mount.autoReload,
            });
            const registered = this.plugins.get(manifest.id);
            if (registered) {
              registered.enabled = true;
            }
            if (!skipActivateSet.has(manifest.id)) {
              await this.activatePlugin(manifest.id);
            }
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            this.pluginLoadErrors.set(mount.pluginId, msg);
            console.warn(`[pluginRuntime] Failed to restore dev mount ${mount.pluginId}:`, err);
          }
        }
      } catch {
        // Ignore if backend dev mount listing is unavailable
      }
    }
  }
}

export const pluginRuntime = new PluginRuntime();
