import { create } from "zustand";
import type { Platform, PluginManifest, PluginModule } from "@uoffice/plugin-sdk";
import { BUNDLED_PLUGIN_CATALOG, pluginRuntime } from "@/runtime/pluginRuntime";
import {
  isTauriRuntime,
  tauriBridge,
  type PluginInstallPreview,
  type RemoteRegistryAuthor,
  type RemoteRegistryPlugin,
} from "@/services/tauriBridge";

export interface RegistrySource {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  official?: boolean;
}

export type PluginTrustTier = "official" | "community" | "local" | "dev";

export interface CatalogPluginItem {
  id: string;
  name: string;
  nameEn?: string;
  version: string;
  latestVersion?: string;
  hasUpdate?: boolean;
  tagline?: string;
  description: string;
  category: string;
  tags?: string[];
  sizeLabel: string;
  sizeBytes?: number;
  platforms: Platform[];
  permissions: string[];
  icon: string;
  iconUrl?: string;
  screenshots?: string[];
  author?: RemoteRegistryAuthor;
  trustTier: PluginTrustTier;
  builtin: boolean;
  installed: boolean;
  enabled: boolean;
  hasAiSkill: boolean;
  hasAiTools: boolean;
  aiToolsCount: number;
  aiSkillsCount: number;
  changelog?: string;
  releasedAt?: string;
  minHostVersion?: string;
  downloadUrl?: string;
  sha256?: string;
  repoUrl?: string;
  issuesUrl?: string;
  license?: string;
  sourceId?: string;
  sourceName?: string;
  devUrl?: string;
  loadError?: string;
  manifest?: PluginManifest;
}

const HOST_PLUGIN_ID = "com.uoffice.host";
const SOURCES_KV_KEY = "marketplace.sources.v1";
const DEV_URLS_KV_KEY = "marketplace.dev_urls.v1";

export const OFFICIAL_REGISTRY_REPO_URL =
  "https://github.com/linyanyuan/universal-office-registry";

export const OFFICIAL_REGISTRY_SOURCE: RegistrySource = {
  id: "official-github",
  name: "Universal Office 官方市场",
  url: "https://market.moyanlin.cn/mirror/dist/registry.json",
  enabled: true,
  official: true,
};

function persistPluginMeta(
  pluginId: string,
  patch: { installed?: boolean; enabled?: boolean; sortOrder?: number }
): void {
  if (typeof window === "undefined") return;
  try {
    const raw = window.localStorage.getItem("uoffice:plugin_state_v1");
    const state = raw
      ? (JSON.parse(raw) as Record<
          string,
          { installed?: boolean; enabled: boolean; sortOrder: number }
        >)
      : {};
    const prev = state[pluginId] ?? { installed: true, enabled: true, sortOrder: 100 };
    state[pluginId] = {
      installed: patch.installed ?? prev.installed ?? true,
      enabled: patch.enabled ?? prev.enabled,
      sortOrder: patch.sortOrder ?? prev.sortOrder,
    };
    window.localStorage.setItem("uoffice:plugin_state_v1", JSON.stringify(state));
  } catch {
    // Ignore storage error
  }
}

export function extractErrorMessage(err: unknown, fallback = "未知错误"): string {
  if (!err) return fallback;
  if (typeof err === "string") return err.trim() || fallback;
  if (err instanceof Error) return err.message || String(err);
  if (typeof err === "object") {
    const obj = err as Record<string, unknown>;
    if (typeof obj.detail === "string" && obj.detail.trim()) return obj.detail.trim();
    if (typeof obj.message === "string" && obj.message.trim()) return obj.message.trim();
    if (typeof obj.error === "string" && obj.error.trim()) return obj.error.trim();
  }
  return String(err);
}

export function formatBytesCompact(bytes?: number): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function compareSemver(a: string, b: string): number {
  const clean = (v: string) =>
    v
      .trim()
      .replace(/^v/i, "")
      .split("-")[0]
      .split(".")
      .map((n) => Number.parseInt(n, 10) || 0);
  const pa = clean(a);
  const pb = clean(b);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i += 1) {
    const da = pa[i] ?? 0;
    const db = pb[i] ?? 0;
    if (da > db) return 1;
    if (da < db) return -1;
  }
  return 0;
}

const DEFAULT_RAIL_ORDER = [
  "com.uoffice.notes",
  "com.uoffice.ledger",
  "com.uoffice.official-doc",
];

function loadSavedRailOrder(): string[] {
  const browserState = tauriBridge.getBrowserPluginState();
  const entries = Object.entries(browserState)
    .filter(([, meta]) => typeof meta.sortOrder === "number")
    .sort((a, b) => a[1].sortOrder - b[1].sortOrder)
    .map(([id]) => id);
  if (entries.length > 0) {
    const merged = [...entries];
    for (const id of DEFAULT_RAIL_ORDER) {
      if (!merged.includes(id)) merged.push(id);
    }
    return merged;
  }
  return [...DEFAULT_RAIL_ORDER];
}

interface PluginStoreState {
  plugins: CatalogPluginItem[];
  railOrder: string[];
  enabledCount: number;
  skillsCount: number;
  toolsCount: number;

  sources: RegistrySource[];
  remotePlugins: RemoteRegistryPlugin[];
  marketplaceInitialized: boolean;
  registryLoading: boolean;
  registryLastSyncAt: number | null;
  registryFromCache: boolean;
  registryErrors: Record<string, string>;
  devHistoryUrls: string[];

  syncFromRuntime: () => void;
  initMarketplace: () => Promise<void>;
  refreshMarketplace: (forceFresh?: boolean) => Promise<void>;
  addRegistrySource: (name: string, url: string) => Promise<void>;
  removeRegistrySource: (sourceId: string) => Promise<void>;
  toggleRegistrySource: (sourceId: string) => Promise<void>;
  prepareRemoteInstall: (plugin: CatalogPluginItem) => Promise<PluginInstallPreview>;

  togglePluginEnabled: (pluginId: string) => Promise<boolean>;
  installCatalogPlugin: (pluginId: string) => Promise<void>;
  registerImportedPlugin: (manifest: PluginManifest) => Promise<void>;
  loadDevPluginFromUrl: (baseOrModuleUrl: string) => Promise<PluginManifest>;
  removeDevHistoryUrl: (url: string) => Promise<void>;
  reloadPlugin: (pluginId: string) => Promise<void>;
  uninstallPlugin: (pluginId: string, purgeData?: boolean) => Promise<void>;
  reorderRail: (fromIndex: number, toIndex: number) => Promise<void>;
  getRailPlugins: () => CatalogPluginItem[];
}

export const usePluginStore = create<PluginStoreState>((set, get) => ({
  plugins: [],
  railOrder: loadSavedRailOrder(),
  enabledCount: 0,
  skillsCount: 0,
  toolsCount: 0,

  sources: [OFFICIAL_REGISTRY_SOURCE],
  remotePlugins: [],
  marketplaceInitialized: false,
  registryLoading: false,
  registryLastSyncAt: null,
  registryFromCache: false,
  registryErrors: {},
  devHistoryUrls: [],

  syncFromRuntime() {
    const runtimeEntries = pluginRuntime.getPlugins();
    const allTools = pluginRuntime.getTools();
    const allSkills = pluginRuntime.getSkills();
    const loadErrors = pluginRuntime.getPluginLoadErrors();
    const remoteList = get().remotePlugins;
    const remoteById = new Map<string, RemoteRegistryPlugin>();
    for (const rp of remoteList) {
      if (rp && typeof rp.id === "string" && !remoteById.has(rp.id)) {
        remoteById.set(rp.id, rp);
      }
    }

    const map = new Map<string, CatalogPluginItem>();

    // 1. Active / installed runtime plugins
    for (const entry of runtimeEntries) {
      const m = entry.manifest;
      const pTools = allTools.filter((t) => t.pluginId === m.id);
      const pSkills = allSkills.filter((s) => s.pluginId === m.id);
      const declaredSkills = m.contributes?.skills?.length ?? 0;
      const remote = remoteById.get(m.id);
      const isBundled = m.id in BUNDLED_PLUGIN_CATALOG;
      const latestVersion = remote?.latestVersion;
      const hasUpdate = Boolean(
        !isBundled && !entry.devUrl && latestVersion && compareSemver(latestVersion, m.version) > 0
      );

      const trustTier: PluginTrustTier = entry.devUrl
        ? "dev"
        : isBundled || entry.builtin || remote?.trustTier === "official"
        ? "official"
        : remote?.trustTier === "community"
        ? "community"
        : "local";

      map.set(m.id, {
        id: m.id,
        name: m.name,
        nameEn: remote?.nameEn,
        version: m.version,
        latestVersion,
        hasUpdate,
        tagline: remote?.tagline,
        description: m.description || remote?.description || "",
        category: m.category ?? remote?.category ?? "文档办公",
        tags: remote?.tags,
        sizeLabel:
          m.sizeLabel ??
          remote?.sizeLabel ??
          (formatBytesCompact(remote?.sizeBytes) || (isBundled ? "内置" : "本地安装")),
        sizeBytes: remote?.sizeBytes,
        platforms: m.platforms ?? remote?.platforms ?? ["windows", "macos"],
        permissions: m.permissions ?? [],
        icon: m.icon ?? m.contributes?.views?.[0]?.icon ?? remote?.icon ?? "puzzle",
        iconUrl: remote?.iconUrl,
        screenshots: remote?.screenshots,
        author:
          remote?.author ??
          (m.author
            ? { name: m.author.name, url: m.author.url }
            : isBundled
            ? { name: "Universal Office", verified: true }
            : undefined),
        trustTier,
        builtin: entry.builtin,
        installed: true,
        enabled: entry.enabled,
        hasAiSkill: pSkills.length > 0 || declaredSkills > 0 || Boolean(entry.bundledSkillMd),
        hasAiTools: pTools.length > 0 || m.permissions.includes("ai:register-tools"),
        aiToolsCount: pTools.length,
        aiSkillsCount: Math.max(pSkills.length, declaredSkills),
        changelog: remote?.changelog,
        releasedAt: remote?.releasedAt,
        minHostVersion: m.minHostVersion ?? remote?.minHostVersion,
        downloadUrl: remote?.downloadUrl,
        sha256: remote?.sha256,
        repoUrl: remote?.repoUrl,
        issuesUrl: remote?.issuesUrl,
        license: remote?.license,
        sourceId: remote?.sourceId,
        sourceName: remote?.sourceName,
        devUrl: entry.devUrl,
        loadError: loadErrors[m.id],
        manifest: m,
      });
    }

    // 2. Uninstalled official bundled plugins (can always be reinstalled)
    for (const [id, desc] of Object.entries(BUNDLED_PLUGIN_CATALOG)) {
      if (map.has(id)) continue;
      const m = desc.manifest;
      const remote = remoteById.get(id);
      map.set(id, {
        id: m.id,
        name: m.name,
        nameEn: remote?.nameEn,
        version: m.version,
        tagline: remote?.tagline,
        description: m.description,
        category: m.category ?? "文档办公",
        tags: remote?.tags,
        sizeLabel: m.sizeLabel ?? (desc.builtin ? "内置官方" : "官方预装"),
        platforms: m.platforms ?? ["windows", "macos"],
        permissions: m.permissions ?? [],
        icon: m.icon ?? m.contributes?.views?.[0]?.icon ?? "puzzle",
        iconUrl: remote?.iconUrl,
        screenshots: remote?.screenshots,
        author: { name: "Universal Office", verified: true },
        trustTier: "official",
        builtin: desc.builtin,
        installed: false,
        enabled: false,
        hasAiSkill: Boolean(m.contributes?.skills?.length || desc.bundledSkillMd),
        hasAiTools: m.permissions.includes("ai:register-tools"),
        aiToolsCount: m.permissions.includes("ai:register-tools") ? 2 : 0,
        aiSkillsCount: m.contributes?.skills?.length ?? (desc.bundledSkillMd ? 1 : 0),
        minHostVersion: m.minHostVersion,
        repoUrl: remote?.repoUrl,
        license: remote?.license ?? "MIT",
        manifest: m,
      });
    }

    // 3. Real remote marketplace plugins from enabled registry sources
    for (const rp of remoteList) {
      if (!rp?.id || map.has(rp.id)) continue;
      const perms = Array.isArray(rp.permissions) ? rp.permissions : [];
      map.set(rp.id, {
        id: rp.id,
        name: rp.name || rp.id,
        nameEn: rp.nameEn,
        version: rp.latestVersion || "0.1.0",
        latestVersion: rp.latestVersion,
        hasUpdate: false,
        tagline: rp.tagline,
        description: rp.description || rp.tagline || "",
        category: rp.category ?? "其他",
        tags: rp.tags,
        sizeLabel:
          rp.sizeLabel ?? (formatBytesCompact(rp.sizeBytes) || "在线安装包"),
        sizeBytes: rp.sizeBytes,
        platforms:
          Array.isArray(rp.platforms) && rp.platforms.length > 0
            ? rp.platforms
            : ["windows", "macos", "android"],
        permissions: perms,
        icon: rp.icon ?? "puzzle",
        iconUrl: rp.iconUrl,
        screenshots: rp.screenshots,
        author: rp.author,
        trustTier: rp.trustTier === "official" ? "official" : "community",
        builtin: false,
        installed: false,
        enabled: false,
        hasAiSkill: Boolean(rp.hasAiSkills),
        hasAiTools: Boolean(rp.hasAiTools || perms.includes("ai:register-tools")),
        aiToolsCount: rp.hasAiTools ? 1 : 0,
        aiSkillsCount: rp.hasAiSkills ? 1 : 0,
        changelog: rp.changelog,
        releasedAt: rp.releasedAt,
        minHostVersion: rp.minHostVersion ?? "0.1.0",
        downloadUrl: rp.downloadUrl,
        sha256: rp.sha256,
        repoUrl: rp.repoUrl,
        issuesUrl: rp.issuesUrl,
        license: rp.license,
        sourceId: rp.sourceId,
        sourceName: rp.sourceName,
      });
    }

    const plugins = Array.from(map.values());
    const currentOrder = [...get().railOrder];
    for (const p of plugins) {
      if (p.installed && !currentOrder.includes(p.id)) {
        currentOrder.push(p.id);
      }
    }

    set({
      plugins,
      railOrder: currentOrder,
      enabledCount: plugins.filter((p) => p.installed && p.enabled).length,
      skillsCount: allSkills.length,
      toolsCount: allTools.length,
    });
  },

  async initMarketplace() {
    if (get().marketplaceInitialized) return;
    set({ marketplaceInitialized: true });
    try {
      const [savedSources, savedDevUrls] = await Promise.all([
        tauriBridge.storageKvGet<RegistrySource[]>(HOST_PLUGIN_ID, SOURCES_KV_KEY),
        tauriBridge.storageKvGet<string[]>(HOST_PLUGIN_ID, DEV_URLS_KV_KEY),
      ]);
      const normalizedSources: RegistrySource[] =
        Array.isArray(savedSources) && savedSources.length > 0
          ? savedSources.map((s) =>
              s.id === OFFICIAL_REGISTRY_SOURCE.id
                ? { ...OFFICIAL_REGISTRY_SOURCE, enabled: s.enabled }
                : s
            )
          : [OFFICIAL_REGISTRY_SOURCE];
      if (!normalizedSources.some((s) => s.id === OFFICIAL_REGISTRY_SOURCE.id)) {
        normalizedSources.unshift(OFFICIAL_REGISTRY_SOURCE);
      }
      set({
        sources: normalizedSources,
        devHistoryUrls: Array.isArray(savedDevUrls) ? savedDevUrls.slice(0, 8) : [],
      });
    } catch {
      // Keep default official source
    }
    await get().refreshMarketplace();
  },

  async refreshMarketplace(forceFresh = false) {
    const enabledSources = get().sources.filter((s) => s.enabled);
    if (enabledSources.length === 0) {
      set({
        remotePlugins: [],
        registryLoading: false,
        registryErrors: {},
        registryFromCache: false,
      });
      get().syncFromRuntime();
      return;
    }

    set({ registryLoading: true });
    const errors: Record<string, string> = {};
    const merged: RemoteRegistryPlugin[] = [];
    const seen = new Set<string>();
    let anyCache = false;
    let latestFetchedAt: number | null = get().registryLastSyncAt;

    await Promise.all(
      enabledSources.map(async (source) => {
        try {
          let fetchUrl = source.url;
          if (forceFresh) {
            const sep = fetchUrl.includes("?") ? "&" : "?";
            fetchUrl = `${fetchUrl}${sep}fresh=1&_t=${Date.now()}`;
          }
          const res = await tauriBridge.pluginFetchRegistry(fetchUrl);
          if (res.fromCache) anyCache = true;
          if (res.error) errors[source.id] = res.error;
          if (res.fetchedAt && (!latestFetchedAt || res.fetchedAt > latestFetchedAt)) {
            latestFetchedAt = res.fetchedAt;
          }
          for (const raw of res.plugins ?? []) {
            if (!raw || typeof raw.id !== "string" || seen.has(raw.id)) continue;
            seen.add(raw.id);
            merged.push({
              ...raw,
              trustTier:
                source.official && raw.trustTier === "official"
                  ? "official"
                  : source.official
                  ? raw.trustTier ?? "community"
                  : "local",
              sourceId: source.id,
              sourceName: res.registryName || source.name,
            });
          }
        } catch (err) {
          errors[source.id] = extractErrorMessage(err, "无法连接插件市场源");
        }
      })
    );

    set({
      remotePlugins: merged,
      registryLoading: false,
      registryLastSyncAt: latestFetchedAt ?? Date.now(),
      registryFromCache: anyCache,
      registryErrors: errors,
    });
    get().syncFromRuntime();
  },

  async addRegistrySource(name, url) {
    const trimmedUrl = url.trim();
    const trimmedName = name.trim() || new URL(trimmedUrl).host;
    let parsed: URL;
    try {
      parsed = new URL(trimmedUrl);
    } catch {
      throw new Error("请输入有效的 http:// 或 https:// 市场源地址");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("市场源仅支持 http:// 或 https:// 协议");
    }

    const current = get().sources;
    if (current.some((s) => s.url === trimmedUrl)) {
      throw new Error("该市场源地址已存在");
    }
    const next: RegistrySource[] = [
      ...current,
      {
        id: `custom-${Date.now()}`,
        name: trimmedName,
        url: trimmedUrl,
        enabled: true,
        official: false,
      },
    ];
    set({ sources: next });
    await tauriBridge.storageKvSet(HOST_PLUGIN_ID, SOURCES_KV_KEY, next);
    await get().refreshMarketplace();
  },

  async removeRegistrySource(sourceId) {
    const target = get().sources.find((s) => s.id === sourceId);
    if (!target || target.official) return;
    const next = get().sources.filter((s) => s.id !== sourceId);
    set({ sources: next });
    await tauriBridge.storageKvSet(HOST_PLUGIN_ID, SOURCES_KV_KEY, next);
    await get().refreshMarketplace();
  },

  async toggleRegistrySource(sourceId) {
    const next = get().sources.map((s) =>
      s.id === sourceId ? { ...s, enabled: !s.enabled } : s
    );
    set({ sources: next });
    await tauriBridge.storageKvSet(HOST_PLUGIN_ID, SOURCES_KV_KEY, next);
    await get().refreshMarketplace();
  },

  async prepareRemoteInstall(plugin) {
    if (!plugin.downloadUrl) {
      throw new Error("该插件未提供有效的 .uop 下载链接");
    }
    return tauriBridge.pluginDownloadAndPreview(
      plugin.downloadUrl,
      plugin.sha256 ?? null,
      plugin.sourceName ?? plugin.sourceId ?? "marketplace"
    );
  },

  async togglePluginEnabled(pluginId) {
    const target = get().plugins.find((p) => p.id === pluginId);
    if (!target) return true;

    if (!target.installed) {
      await get().installCatalogPlugin(pluginId);
      return true;
    }

    const nextEnabled = !target.enabled;
    if (nextEnabled) {
      await pluginRuntime.activatePlugin(pluginId);
    } else {
      await pluginRuntime.deactivatePlugin(pluginId);
    }
    try {
      await tauriBridge.pluginSetEnabled(pluginId, nextEnabled);
    } catch {
      // Bundled workspace plugins may not exist in SQLite installed_plugins yet
    }
    persistPluginMeta(pluginId, { installed: true, enabled: nextEnabled });
    get().syncFromRuntime();
    return nextEnabled;
  },

  async installCatalogPlugin(pluginId) {
    const bundled = BUNDLED_PLUGIN_CATALOG[pluginId];
    if (!bundled) {
      throw new Error("非内置插件请通过在线下载校验或本地 .uop 导入安装");
    }
    pluginRuntime.registerPlugin({
      manifest: bundled.manifest,
      module: bundled.module,
      builtin: bundled.builtin,
      enabled: true,
      bundledSkillMd: bundled.bundledSkillMd,
    });
    await pluginRuntime.activatePlugin(pluginId);
    try {
      await tauriBridge.pluginSetEnabled(pluginId, true);
    } catch {
      // Bundled plugin uses local metadata mirror
    }
    persistPluginMeta(pluginId, { installed: true, enabled: true });
    get().syncFromRuntime();
  },

  async registerImportedPlugin(manifest) {
    let mod: PluginModule;
    if (isTauriRuntime()) {
      // Never swallow real load errors into a fake stub module
      mod = await pluginRuntime.loadExternalPluginModule(manifest, true);
    } else if (manifest.id in BUNDLED_PLUGIN_CATALOG) {
      mod = BUNDLED_PLUGIN_CATALOG[manifest.id].module;
    } else {
      throw new Error("浏览器预览模式无法执行本地 .uop 模块，请在桌面客户端中导入验证。");
    }

    if (pluginRuntime.getPlugin(manifest.id)) {
      await pluginRuntime.deactivatePlugin(manifest.id);
    }
    pluginRuntime.registerPlugin({
      manifest,
      module: mod,
      builtin: false,
      enabled: true,
    });
    await pluginRuntime.activatePlugin(manifest.id);
    try {
      await tauriBridge.pluginSetEnabled(manifest.id, true);
    } catch {
      // Confirm install already sets enabled=1 in SQLite
    }
    persistPluginMeta(manifest.id, { installed: true, enabled: true });
    get().syncFromRuntime();
  },

  async loadDevPluginFromUrl(baseOrModuleUrl) {
    const raw = baseOrModuleUrl.trim();
    if (!raw) {
      throw new Error("请输入开发插件 URL，例如 http://localhost:5174/ui/index.js");
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(raw);
    } catch {
      throw new Error(`无效的插件 URL：${raw}`);
    }
    if (parsedUrl.protocol !== "http:" && parsedUrl.protocol !== "https:") {
      throw new Error("仅支持 http:// 或 https:// 协议的本地开发插件地址。");
    }

    const isDirectModule = /\.(?:[cm]?js|tsx?)$/i.test(parsedUrl.pathname);
    let resolvedModuleUrl: string;
    let manifestFromServer: PluginManifest | undefined;

    if (isDirectModule) {
      resolvedModuleUrl = raw;
    } else {
      const normalizedBase = `${parsedUrl.origin}${parsedUrl.pathname.replace(/\/+$/, "")}`;
      try {
        const manifestRes = await fetch(
          `${normalizedBase}/manifest.json?_t=${Date.now()}`,
          { cache: "no-store" }
        );
        if (manifestRes.ok) {
          manifestFromServer = (await manifestRes.json()) as PluginManifest;
        }
      } catch {
        // Fallback to module-exported manifest
      }
      const entryModule = (manifestFromServer?.entry?.module ?? "ui/index.js").replace(
        /^\/+/,
        ""
      );
      resolvedModuleUrl = `${normalizedBase}/${entryModule}`;
    }

    let loaded: { manifest: PluginManifest; module: PluginModule };
    try {
      loaded = await pluginRuntime.loadExternalPluginFromUrl(
        resolvedModuleUrl,
        manifestFromServer
      );
    } catch (err) {
      if (isDirectModule && !manifestFromServer) {
        try {
          const siblingManifestUrl = new URL("../manifest.json", parsedUrl).href;
          const res = await fetch(`${siblingManifestUrl}?_t=${Date.now()}`, {
            cache: "no-store",
          });
          if (res.ok) {
            const fallbackManifest = (await res.json()) as PluginManifest;
            loaded = await pluginRuntime.loadExternalPluginFromUrl(
              resolvedModuleUrl,
              fallbackManifest
            );
          } else {
            throw err;
          }
        } catch {
          throw err;
        }
      } else {
        throw err;
      }
    }

    if (pluginRuntime.getPlugin(loaded.manifest.id)) {
      await pluginRuntime.deactivatePlugin(loaded.manifest.id);
    }
    pluginRuntime.registerPlugin({
      manifest: loaded.manifest,
      module: loaded.module,
      builtin: false,
      enabled: true,
      devUrl: resolvedModuleUrl,
    });
    await pluginRuntime.activatePlugin(loaded.manifest.id);

    const nextHistory = [raw, ...get().devHistoryUrls.filter((u) => u !== raw)].slice(0, 8);
    set({ devHistoryUrls: nextHistory });
    void tauriBridge.storageKvSet(HOST_PLUGIN_ID, DEV_URLS_KV_KEY, nextHistory).catch(() => {});

    get().syncFromRuntime();
    return loaded.manifest;
  },

  async removeDevHistoryUrl(url) {
    const next = get().devHistoryUrls.filter((u) => u !== url);
    set({ devHistoryUrls: next });
    await tauriBridge.storageKvSet(HOST_PLUGIN_ID, DEV_URLS_KV_KEY, next);
  },

  async reloadPlugin(pluginId) {
    await pluginRuntime.reloadPlugin(pluginId);
    get().syncFromRuntime();
  },

  async uninstallPlugin(pluginId, purgeData = false) {
    const target = get().plugins.find((p) => p.id === pluginId);
    if (!target || !target.installed) return;
    await pluginRuntime.unregisterPlugin(pluginId);
    try {
      await tauriBridge.pluginUninstall(pluginId, purgeData);
    } catch {
      // Bundled or dev-URL plugins may not be present in SQLite installed_plugins
    }
    persistPluginMeta(pluginId, { installed: false, enabled: false });
    set((s) => ({
      railOrder: s.railOrder.filter((id) => id !== pluginId),
    }));
    get().syncFromRuntime();
  },

  async reorderRail(fromIndex, toIndex) {
    const railPlugins = get().getRailPlugins();
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= railPlugins.length ||
      toIndex >= railPlugins.length ||
      fromIndex === toIndex
    ) {
      return;
    }
    const ids = railPlugins.map((p) => p.id);
    const [moved] = ids.splice(fromIndex, 1);
    ids.splice(toIndex, 0, moved);
    set({ railOrder: ids });
    try {
      await tauriBridge.pluginReorder(ids);
    } catch {
      // Ignore if bundled plugins are not in SQLite yet
    }
  },

  getRailPlugins() {
    const { plugins, railOrder } = get();
    const enabledInstalled = plugins.filter((p) => p.installed && p.enabled);
    return enabledInstalled.sort((a, b) => {
      const ia = railOrder.indexOf(a.id);
      const ib = railOrder.indexOf(b.id);
      const orderA = ia === -1 ? 999 : ia;
      const orderB = ib === -1 ? 999 : ib;
      return orderA - orderB;
    });
  },
}));
