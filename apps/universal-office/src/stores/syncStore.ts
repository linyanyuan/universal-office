import { create } from "zustand";
import { BUNDLED_PLUGIN_CATALOG, pluginRuntime } from "@/runtime/pluginRuntime";
import {
  tauriBridge,
  type SyncConfigInput,
  type SyncConfigView,
  type SyncPluginStorageStat,
  type SyncReconcileSummary,
  type SyncRunResult,
  type SyncScopeConfig,
  type SyncStatusView,
  type SyncTestResult,
} from "@/services/tauriBridge";
import {
  usePluginStore,
  OFFICIAL_REGISTRY_SOURCE,
  type RegistrySource,
} from "@/stores/pluginStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

export const DEFAULT_SYNC_SCOPE: SyncScopeConfig = {
  workspaceExtensions: true,
  workspaceAppearance: true,
  workspaceShortcuts: true,
  aiProviders: true,
  aiSecretsE2ee: true,
  enabledPluginDataIds: ["com.uoffice.notes", "com.uoffice.ledger", "com.uoffice.todo"],
  disabledPluginDataIds: [],
};

export function isPluginDataSyncEnabled(
  scope: SyncScopeConfig,
  pluginId: string
): boolean {
  if (scope.disabledPluginDataIds.includes(pluginId)) return false;
  if (scope.enabledPluginDataIds.includes(pluginId)) return true;
  if (pluginId.endsWith(".todo")) return true;
  return false;
}

const DEFAULT_SYNC_STATUS: SyncStatusView = {
  syncing: false,
  lastSyncAt: null,
  lastResult: null,
  history: [],
};

const HOST_PLUGIN_ID = "com.uoffice.host";
const SOURCES_KV_KEY = "marketplace.sources.v1";
const DISABLED_SKILLS_KV_KEY = "marketplace.disabled_skills.v1";
const DISABLED_SKILLS_LS_KEY = "uoffice:marketplace:disabled_skills_v1";

const DEBOUNCE_SYNC_MS = 15_000;
const FOREGROUND_PULL_MAX_COOLDOWN_MS = 5 * 60_000;
const STARTUP_PULL_DELAY_MS = 4_000;
const POST_SYNC_SUPPRESS_MS = 2_000;
const BACKOFF_BASE_MS = 30_000;
const BACKOFF_MAX_MS = 10 * 60_000;

let autoSyncTimer: ReturnType<typeof setInterval> | null = null;
let debouncedSyncTimer: ReturnType<typeof setTimeout> | null = null;
let startupPullTimer: ReturnType<typeof setTimeout> | null = null;
let initInFlight: Promise<void> | null = null;
let syncInFlight = false;
let isRehydratingAfterSync = false;
let pendingLocalMutation = false;
let suppressMutatedUntil = 0;
let lastForegroundPullAt = 0;
let consecutiveRateLimitErrors = 0;
let backoffUntil = 0;

function extractErrorMessage(err: unknown): string {
  if (!err) return "未知错误";
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message || String(err);
  if (typeof err === "object") {
    const obj = err as Record<string, unknown>;
    if (typeof obj.detail === "string" && obj.detail.trim()) return obj.detail.trim();
    if (typeof obj.message === "string" && obj.message.trim()) return obj.message.trim();
    if (typeof obj.error === "string" && obj.error.trim()) return obj.error.trim();
  }
  return String(err);
}

function isRateLimitOrUnavailable(message: string): boolean {
  return /\b(429|503)\b|rate\s*limit|too\s*many\s*requests|service\s*unavailable/i.test(
    message
  );
}

function recordSyncFailureBackoff(message: string): void {
  if (!isRateLimitOrUnavailable(message)) return;
  consecutiveRateLimitErrors = Math.min(consecutiveRateLimitErrors + 1, 6);
  const delay = Math.min(
    BACKOFF_MAX_MS,
    BACKOFF_BASE_MS * Math.pow(2, consecutiveRateLimitErrors - 1)
  );
  backoffUntil = Date.now() + delay;
}

function resetSyncBackoff(): void {
  consecutiveRateLimitErrors = 0;
  backoffUntil = 0;
}

function normalizeStringList(items: unknown, fallback: string[]): string[] {
  if (!Array.isArray(items)) return [...fallback];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    if (typeof item !== "string") continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

function normalizeSyncScope(scope?: Partial<SyncScopeConfig> | null): SyncScopeConfig {
  if (!scope || typeof scope !== "object") {
    return {
      ...DEFAULT_SYNC_SCOPE,
      enabledPluginDataIds: [...DEFAULT_SYNC_SCOPE.enabledPluginDataIds],
      disabledPluginDataIds: [...DEFAULT_SYNC_SCOPE.disabledPluginDataIds],
    };
  }
  return {
    workspaceExtensions:
      typeof scope.workspaceExtensions === "boolean"
        ? scope.workspaceExtensions
        : DEFAULT_SYNC_SCOPE.workspaceExtensions,
    workspaceAppearance:
      typeof scope.workspaceAppearance === "boolean"
        ? scope.workspaceAppearance
        : DEFAULT_SYNC_SCOPE.workspaceAppearance,
    workspaceShortcuts:
      typeof scope.workspaceShortcuts === "boolean"
        ? scope.workspaceShortcuts
        : DEFAULT_SYNC_SCOPE.workspaceShortcuts,
    aiProviders:
      typeof scope.aiProviders === "boolean"
        ? scope.aiProviders
        : DEFAULT_SYNC_SCOPE.aiProviders,
    aiSecretsE2ee:
      typeof scope.aiSecretsE2ee === "boolean"
        ? scope.aiSecretsE2ee
        : DEFAULT_SYNC_SCOPE.aiSecretsE2ee,
    enabledPluginDataIds: normalizeStringList(
      scope.enabledPluginDataIds,
      DEFAULT_SYNC_SCOPE.enabledPluginDataIds
    ),
    disabledPluginDataIds: normalizeStringList(
      scope.disabledPluginDataIds,
      DEFAULT_SYNC_SCOPE.disabledPluginDataIds
    ),
  };
}

function normalizeSyncConfig(config: SyncConfigView): SyncConfigView {
  return {
    ...config,
    syncOnChange:
      typeof config.syncOnChange === "boolean" ? config.syncOnChange : true,
    scope: normalizeSyncScope(config.scope),
  };
}

function isTransientSyncKey(key?: string): boolean {
  if (!key) return false;
  return (
    key.includes(".ui.") ||
    key.includes(".snapshots.") ||
    key.includes(".cache.") ||
    key.includes(".tmp.") ||
    key.includes(".legacy_") ||
    key.includes(".sync-conflict-") ||
    key.endsWith(".ui") ||
    key.endsWith(".cache") ||
    key.endsWith(".tmp")
  );
}

function clearAutoSyncTimer(): void {
  if (autoSyncTimer !== null) {
    clearInterval(autoSyncTimer);
    autoSyncTimer = null;
  }
}

function clearDebouncedSyncTimer(): void {
  if (debouncedSyncTimer !== null) {
    clearTimeout(debouncedSyncTimer);
    debouncedSyncTimer = null;
  }
}

function clearStartupPullTimer(): void {
  if (startupPullTimer !== null) {
    clearTimeout(startupPullTimer);
    startupPullTimer = null;
  }
}

function scheduleStartupPull(config: SyncConfigView | null): void {
  clearStartupPullTimer();
  if (
    typeof window === "undefined" ||
    !config ||
    !config.enabled ||
    config.provider === "none" ||
    !config.autoSync
  ) {
    return;
  }
  startupPullTimer = setTimeout(() => {
    startupPullTimer = null;
    const latest = useSyncStore.getState().config;
    if (
      !latest ||
      !latest.enabled ||
      latest.provider === "none" ||
      !latest.autoSync ||
      syncInFlight ||
      Date.now() < backoffUntil
    ) {
      return;
    }
    void useSyncStore.getState().syncNow(true);
  }, STARTUP_PULL_DELAY_MS);
}

function configureAutoSyncTimer(config: SyncConfigView | null): void {
  clearAutoSyncTimer();
  if (
    typeof window === "undefined" ||
    !config ||
    !config.enabled ||
    config.provider === "none" ||
    !config.autoSync
  ) {
    return;
  }
  const intervalMs = Math.max(1, Math.round(config.intervalMins || 1)) * 60_000;
  autoSyncTimer = setInterval(() => {
    if (Date.now() < backoffUntil) return;
    void useSyncStore.getState().syncNow(true);
  }, intervalMs);
}

async function ensureMarketplaceLoaded(): Promise<void> {
  const ps = usePluginStore.getState();
  if (!ps.marketplaceInitialized) {
    await ps.initMarketplace();
  } else if (ps.remotePlugins.length === 0) {
    await ps.refreshMarketplace();
  }
}

async function installExtensionById(
  pluginId: string,
  desiredEnabled = true
): Promise<"installed" | "already_installed"> {
  const existing = pluginRuntime.getPlugin(pluginId);
  if (existing) {
    if (existing.enabled !== desiredEnabled) {
      await usePluginStore.getState().togglePluginEnabled(pluginId);
    }
    return "already_installed";
  }

  if (pluginId in BUNDLED_PLUGIN_CATALOG) {
    await usePluginStore.getState().installCatalogPlugin(pluginId);
    if (!desiredEnabled) {
      const cur = pluginRuntime.getPlugin(pluginId);
      if (cur?.enabled) {
        await usePluginStore.getState().togglePluginEnabled(pluginId);
      }
    }
    return "installed";
  }

  const ps = usePluginStore.getState();
  const catalogItem = ps.plugins.find((p) => p.id === pluginId);
  const remoteItem = ps.remotePlugins.find((p) => p.id === pluginId);
  const downloadUrl = catalogItem?.downloadUrl || remoteItem?.downloadUrl;
  if (!downloadUrl) {
    throw new Error(`未在扩展市场中找到可下载的安装包：${pluginId}`);
  }

  const sha256 = catalogItem?.sha256 ?? remoteItem?.sha256 ?? null;
  const sourceLabel =
    catalogItem?.sourceName ??
    remoteItem?.sourceName ??
    catalogItem?.sourceId ??
    remoteItem?.sourceId ??
    "sync-reconcile";

  const preview = await tauriBridge.pluginDownloadAndPreview(
    downloadUrl,
    sha256,
    sourceLabel
  );
  const grantedPermissions =
    preview.permissions ?? preview.manifest.permissions ?? [];
  try {
    await tauriBridge.pluginConfirmInstall(preview.stagingId, grantedPermissions);
  } catch (err) {
    void tauriBridge.pluginCancelStaging(preview.stagingId);
    throw err;
  }

  await usePluginStore.getState().registerImportedPlugin(preview.manifest);
  if (!desiredEnabled) {
    const cur = pluginRuntime.getPlugin(preview.manifest.id);
    if (cur?.enabled) {
      await usePluginStore.getState().togglePluginEnabled(preview.manifest.id);
    }
  }
  usePluginStore.getState().syncFromRuntime();
  return "installed";
}

async function rehydrateProfileAfterSync(): Promise<void> {
  isRehydratingAfterSync = true;
  suppressMutatedUntil = Date.now() + POST_SYNC_SUPPRESS_MS;

  // 1. Re-hydrate settingsStore (preferences, theme, locale, shortcuts, action ring, providers)
  try {
    await useSettingsStore.getState().init();
    const nextPrefs = useSettingsStore.getState().preferences;
    // If synced profile selected a custom theme whose local boot cache wasn't transferred,
    // recompile & apply it when the theme extension is installed locally.
    if (nextPrefs.activeThemeRef && !nextPrefs.bootThemeVars) {
      const themeEntry = pluginRuntime.getPlugin(nextPrefs.activeThemeRef.pluginId);
      if (themeEntry) {
        await usePluginStore
          .getState()
          .applyThemeExtension(
            nextPrefs.activeThemeRef.pluginId,
            nextPrefs.activeThemeRef.themeId
          )
          .catch(() => {});
      }
    }
  } catch {
    // Keep existing UI preferences on transient reload failure
  }

  // 2. Re-hydrate pluginStore (rail order, registry sources, disabled skills)
  try {
    const ps = usePluginStore.getState();
    await ps.hydrateRailOrder();

    const [savedSources, savedDisabledSkills] = await Promise.all([
      tauriBridge
        .storageKvGet<RegistrySource[]>(HOST_PLUGIN_ID, SOURCES_KV_KEY)
        .catch(() => null),
      tauriBridge
        .storageKvGet<string[]>(HOST_PLUGIN_ID, DISABLED_SKILLS_KV_KEY)
        .catch(() => null),
    ]);

    const patch: Partial<{
      sources: RegistrySource[];
      disabledSkillKeys: string[];
    }> = {};

    if (Array.isArray(savedSources) && savedSources.length > 0) {
      const normalizedSources: RegistrySource[] = savedSources.map((s) =>
        s.id === OFFICIAL_REGISTRY_SOURCE.id
          ? { ...OFFICIAL_REGISTRY_SOURCE, enabled: s.enabled }
          : s
      );
      if (!normalizedSources.some((s) => s.id === OFFICIAL_REGISTRY_SOURCE.id)) {
        normalizedSources.unshift(OFFICIAL_REGISTRY_SOURCE);
      }
      patch.sources = normalizedSources;
    }

    if (Array.isArray(savedDisabledSkills)) {
      const cleaned = savedDisabledSkills.filter(
        (k): k is string => typeof k === "string" && k.trim().length > 0
      );
      pluginRuntime.setDisabledSkillKeys(cleaned);
      if (typeof window !== "undefined") {
        try {
          window.localStorage.setItem(DISABLED_SKILLS_LS_KEY, JSON.stringify(cleaned));
        } catch {
          // Ignore mirror write errors
        }
      }
      patch.disabledSkillKeys = cleaned;
    }

    if (Object.keys(patch).length > 0) {
      usePluginStore.setState(patch);
    }
    usePluginStore.getState().syncFromRuntime();
  } catch {
    // Ignore transient plugin store reload error
  } finally {
    isRehydratingAfterSync = false;
    suppressMutatedUntil = Date.now() + POST_SYNC_SUPPRESS_MS;
  }
}

interface SyncStoreState {
  config: SyncConfigView | null;
  status: SyncStatusView;
  pluginStorageStats: SyncPluginStorageStat[];
  reconcileSummary: SyncReconcileSummary | null;
  reconciling: boolean;
  loading: boolean;
  testing: boolean;
  initialized: boolean;
  lastError: string | null;

  init: () => Promise<void>;
  refresh: () => Promise<void>;
  saveConfig: (input: SyncConfigInput) => Promise<SyncConfigView>;
  testConnection: (input?: SyncConfigInput) => Promise<SyncTestResult>;
  syncNow: (silent?: boolean) => Promise<SyncRunResult | null>;
  refreshPluginStorageStats: () => Promise<void>;
  refreshReconcileSummary: () => Promise<void>;
  dismissReconcile: () => Promise<void>;
  scheduleDebouncedSync: (
    detail?: string | { namespace?: string; key?: string }
  ) => void;
  flushPendingSync: () => void;
  pullOnForeground: () => void;
  togglePluginDataSync: (pluginId: string, enabled: boolean) => Promise<void>;
  reconcileMissingExtensions: (
    isMobile: boolean
  ) => Promise<{ installed: number; skipped: number; failed: string[] }>;
  installAndSyncRemotePlugin: (pluginId: string) => Promise<void>;
}

export const useSyncStore = create<SyncStoreState>((set, get) => ({
  config: null,
  status: { ...DEFAULT_SYNC_STATUS },
  pluginStorageStats: [],
  reconcileSummary: null,
  reconciling: false,
  loading: false,
  testing: false,
  initialized: false,
  lastError: null,

  async init() {
    if (get().initialized) return;
    if (initInFlight) return initInFlight;

    initInFlight = (async () => {
      set({ loading: true, lastError: null });
      try {
        const [rawConfig, status, stats, reconcile] = await Promise.all([
          tauriBridge.syncGetConfig(),
          tauriBridge.syncGetStatus(),
          tauriBridge.syncListPluginStorageStats().catch(() => [] as SyncPluginStorageStat[]),
          tauriBridge.syncGetReconcileSummary().catch(() => null),
        ]);
        const config = normalizeSyncConfig(rawConfig);
        configureAutoSyncTimer(config);
        set({
          config,
          status: status ?? { ...DEFAULT_SYNC_STATUS },
          pluginStorageStats: Array.isArray(stats) ? stats : [],
          reconcileSummary: reconcile ?? null,
          initialized: true,
          loading: false,
          lastError: null,
        });
        scheduleStartupPull(config);
      } catch (err) {
        const msg = extractErrorMessage(err);
        set({
          initialized: true,
          loading: false,
          lastError: msg,
        });
      } finally {
        initInFlight = null;
      }
    })();

    return initInFlight;
  },

  async refresh() {
    set({ loading: true, lastError: null });
    try {
      const [rawConfig, status, stats, reconcile] = await Promise.all([
        tauriBridge.syncGetConfig(),
        tauriBridge.syncGetStatus(),
        tauriBridge.syncListPluginStorageStats().catch(() => get().pluginStorageStats),
        tauriBridge.syncGetReconcileSummary().catch(() => get().reconcileSummary),
      ]);
      const config = normalizeSyncConfig(rawConfig);
      configureAutoSyncTimer(config);
      set({
        config,
        status: status ?? { ...DEFAULT_SYNC_STATUS },
        pluginStorageStats: Array.isArray(stats) ? stats : [],
        reconcileSummary: reconcile ?? null,
        initialized: true,
        loading: false,
        lastError: null,
      });
    } catch (err) {
      const msg = extractErrorMessage(err);
      set({ loading: false, lastError: msg });
    }
  },

  async saveConfig(input) {
    set({ loading: true, lastError: null });
    try {
      const normalizedInput: SyncConfigInput = {
        ...input,
        scope: input.scope ? normalizeSyncScope(input.scope) : undefined,
      };
      const rawSaved = await tauriBridge.syncSaveConfig(normalizedInput);
      const saved = normalizeSyncConfig(rawSaved);
      configureAutoSyncTimer(saved);
      if (
        !saved.enabled ||
        !saved.autoSync ||
        !saved.syncOnChange ||
        saved.provider === "none"
      ) {
        clearDebouncedSyncTimer();
        pendingLocalMutation = false;
      }
      if (!saved.enabled || !saved.autoSync || saved.provider === "none") {
        clearStartupPullTimer();
      }
      set({
        config: saved,
        initialized: true,
        loading: false,
        lastError: null,
      });
      return saved;
    } catch (err) {
      const msg = extractErrorMessage(err);
      set({ loading: false, lastError: msg });
      throw err;
    }
  },

  async testConnection(input) {
    set({ testing: true, lastError: null });
    try {
      const result = await tauriBridge.syncTestConnection(input);
      set({
        testing: false,
        lastError: result.ok ? null : result.message,
      });
      return result;
    } catch (err) {
      const msg = extractErrorMessage(err);
      set({ testing: false, lastError: msg });
      return {
        ok: false,
        latencyMs: 0,
        message: msg,
      };
    }
  },

  async refreshPluginStorageStats() {
    try {
      const stats = await tauriBridge.syncListPluginStorageStats();
      set({ pluginStorageStats: Array.isArray(stats) ? stats : [] });
    } catch {
      // Non-fatal stats refresh failure
    }
  },

  async refreshReconcileSummary() {
    try {
      const summary = await tauriBridge.syncGetReconcileSummary();
      set({ reconcileSummary: summary ?? null });
    } catch {
      // Non-fatal reconcile refresh failure
    }
  },

  async dismissReconcile() {
    try {
      await tauriBridge.syncDismissReconcile();
    } finally {
      set({ reconcileSummary: null });
    }
  },

  scheduleDebouncedSync(detail?: string | { namespace?: string; key?: string }) {
    if (typeof window === "undefined") return;
    const cfg = get().config;
    if (
      !cfg ||
      !cfg.enabled ||
      !cfg.autoSync ||
      !cfg.syncOnChange ||
      cfg.provider === "none"
    ) {
      return;
    }

    if (detail && typeof detail === "object") {
      const ns = detail.namespace?.trim();
      const key = detail.key?.trim();
      if (isTransientSyncKey(key)) {
        return;
      }
      if (ns === HOST_PLUGIN_ID) {
        if (key === "profile.ai_providers" && !cfg.scope.aiProviders) {
          return;
        }
        if (key === "profile.extensions" && !cfg.scope.workspaceExtensions) {
          return;
        }
      } else if (ns && !isPluginDataSyncEnabled(cfg.scope, ns)) {
        return;
      }
    }

    if (isRehydratingAfterSync) {
      return;
    }

    const now = Date.now();
    if (syncInFlight) {
      pendingLocalMutation = true;
      return;
    }
    if (now < suppressMutatedUntil) {
      return;
    }
    clearDebouncedSyncTimer();
    const delayMs =
      now < backoffUntil
        ? Math.max(DEBOUNCE_SYNC_MS, backoffUntil - now)
        : DEBOUNCE_SYNC_MS;
    debouncedSyncTimer = setTimeout(() => {
      debouncedSyncTimer = null;
      const latestCfg = get().config;
      if (
        !latestCfg ||
        !latestCfg.enabled ||
        !latestCfg.autoSync ||
        !latestCfg.syncOnChange ||
        latestCfg.provider === "none"
      ) {
        return;
      }
      void get().syncNow(true);
    }, delayMs);
  },

  flushPendingSync() {
    if (debouncedSyncTimer === null && !pendingLocalMutation) {
      return;
    }
    const cfg = get().config;
    if (
      !cfg ||
      !cfg.enabled ||
      !cfg.autoSync ||
      !cfg.syncOnChange ||
      cfg.provider === "none"
    ) {
      clearDebouncedSyncTimer();
      pendingLocalMutation = false;
      return;
    }
    if (syncInFlight || get().status.syncing || Date.now() < backoffUntil) {
      return;
    }
    clearDebouncedSyncTimer();
    pendingLocalMutation = false;
    void get().syncNow(true);
  },

  pullOnForeground() {
    const cfg = get().config;
    if (
      !cfg ||
      !cfg.enabled ||
      !cfg.autoSync ||
      cfg.provider === "none"
    ) {
      return;
    }
    if (syncInFlight || get().status.syncing) {
      return;
    }
    const now = Date.now();
    if (now < backoffUntil) {
      return;
    }
    const cooldownMs = Math.min(
      FOREGROUND_PULL_MAX_COOLDOWN_MS,
      Math.max(1, Math.round(cfg.intervalMins || 5)) * 60_000
    );
    if (now - lastForegroundPullAt < cooldownMs) {
      return;
    }
    const lastSyncAt = get().status.lastSyncAt;
    if (
      typeof lastSyncAt === "number" &&
      Number.isFinite(lastSyncAt) &&
      now - lastSyncAt < cooldownMs
    ) {
      return;
    }
    lastForegroundPullAt = now;
    void get().syncNow(true);
  },

  async togglePluginDataSync(pluginId, enabled) {
    const trimmed = pluginId.trim();
    if (!trimmed) return;
    let cfg = get().config;
    if (!cfg) {
      await get().init();
      cfg = get().config;
    }
    if (!cfg) {
      throw new Error("同步配置尚未初始化");
    }

    const currentScope = normalizeSyncScope(cfg.scope);
    const enabledSet = new Set(currentScope.enabledPluginDataIds);
    const disabledSet = new Set(currentScope.disabledPluginDataIds);
    if (enabled) {
      enabledSet.add(trimmed);
      disabledSet.delete(trimmed);
    } else {
      enabledSet.delete(trimmed);
      disabledSet.add(trimmed);
    }

    const nextScope: SyncScopeConfig = {
      ...currentScope,
      enabledPluginDataIds: Array.from(enabledSet),
      disabledPluginDataIds: Array.from(disabledSet),
    };

    const input: SyncConfigInput = {
      enabled: cfg.enabled,
      provider: cfg.provider,
      autoSync: cfg.autoSync,
      syncOnChange: cfg.syncOnChange,
      intervalMins: cfg.intervalMins,
      e2eeEnabled: cfg.e2eeEnabled,
      deviceName: cfg.deviceName,
      webdav: { ...cfg.webdav },
      s3: { ...cfg.s3 },
      localFolder: { ...cfg.localFolder },
      scope: nextScope,
    };
    await get().saveConfig(input);
  },

  async reconcileMissingExtensions(isMobile) {
    if (get().reconciling) {
      return { installed: 0, skipped: 0, failed: [] };
    }
    set({ reconciling: true });
    let installed = 0;
    let skipped = 0;
    const failed: string[] = [];

    try {
      const summary =
        get().reconcileSummary ??
        (await tauriBridge.syncGetReconcileSummary().catch(() => null));
      const missing = summary?.missingExtensions ?? [];
      if (missing.length === 0) {
        return { installed: 0, skipped: 0, failed: [] };
      }

      await ensureMarketplaceLoaded();
      const ps = usePluginStore.getState();
      const catalogById = new Map(ps.plugins.map((p) => [p.id, p]));
      const remoteById = new Map(ps.remotePlugins.map((p) => [p.id, p]));

      for (const entry of missing) {
        const catalog = catalogById.get(entry.id);
        const remote = remoteById.get(entry.id);
        if (pluginRuntime.getPlugin(entry.id) || catalog?.installed) {
          skipped += 1;
          continue;
        }
        const foundInCatalog =
          Boolean(catalog && (catalog.downloadUrl || catalog.builtin)) ||
          Boolean(remote?.downloadUrl) ||
          entry.id in BUNDLED_PLUGIN_CATALOG;
        if (entry.localOnly && !foundInCatalog) {
          skipped += 1;
          continue;
        }
        if (
          isMobile &&
          Array.isArray(entry.platforms) &&
          entry.platforms.length > 0 &&
          !entry.platforms.includes("android")
        ) {
          skipped += 1;
          continue;
        }
        try {
          const outcome = await installExtensionById(entry.id, entry.enabled);
          if (outcome === "installed") {
            installed += 1;
          } else {
            skipped += 1;
          }
        } catch {
          failed.push(entry.id);
        }
      }

      usePluginStore.getState().syncFromRuntime();
      await get().refreshReconcileSummary();

      if (installed > 0) {
        // Re-apply active custom theme if it was among the newly installed extensions
        const activeThemeRef = useSettingsStore.getState().preferences.activeThemeRef;
        if (
          activeThemeRef &&
          !useSettingsStore.getState().preferences.bootThemeVars &&
          pluginRuntime.getPlugin(activeThemeRef.pluginId)
        ) {
          await usePluginStore
            .getState()
            .applyThemeExtension(activeThemeRef.pluginId, activeThemeRef.themeId)
            .catch(() => {});
        }
        await get().syncNow(true);
      }

      return { installed, skipped, failed };
    } finally {
      set({ reconciling: false });
    }
  },

  async installAndSyncRemotePlugin(pluginId) {
    const trimmed = pluginId.trim();
    if (!trimmed) return;
    set({ reconciling: true });
    try {
      await ensureMarketplaceLoaded();
      await installExtensionById(trimmed, true);
      await get().togglePluginDataSync(trimmed, true);
      await get().syncNow(true);
      await Promise.all([
        get().refreshReconcileSummary(),
        get().refreshPluginStorageStats(),
      ]);
    } finally {
      set({ reconciling: false });
    }
  },

  async syncNow(silent = false) {
    if (syncInFlight || get().status.syncing) {
      return null;
    }
    clearDebouncedSyncTimer();
    clearStartupPullTimer();
    pendingLocalMutation = false;
    syncInFlight = true;
    suppressMutatedUntil = Date.now() + POST_SYNC_SUPPRESS_MS;
    set((s) => ({
      status: { ...s.status, syncing: true },
      lastError: null,
    }));

    try {
      const result = await tauriBridge.syncRunNow();
      let latestStatus: SyncStatusView;
      try {
        latestStatus = await tauriBridge.syncGetStatus();
      } catch {
        const prev = get().status;
        latestStatus = {
          syncing: false,
          lastSyncAt: result.timestamp,
          lastResult: result,
          history: [result, ...prev.history].slice(0, 20),
        };
      }

      set({
        status: {
          ...latestStatus,
          syncing: false,
          lastSyncAt: latestStatus.lastSyncAt ?? result.timestamp,
          lastResult: latestStatus.lastResult ?? result,
        },
        lastError: result.ok ? null : result.message,
      });

      if (result.ok) {
        resetSyncBackoff();
        suppressMutatedUntil = Date.now() + POST_SYNC_SUPPRESS_MS;

        if (result.reconcile !== undefined) {
          set({ reconcileSummary: result.reconcile ?? null });
        } else {
          void get().refreshReconcileSummary();
        }
        void get().refreshPluginStorageStats();

        if (result.profileChanged) {
          await rehydrateProfileAfterSync();
        }
        if (result.aiProvidersChanged && !result.profileChanged) {
          await useSettingsStore
            .getState()
            .loadProviders()
            .catch(() => {});
        }

        const hasPluginChanges = Boolean(
          result.changedPluginIds && result.changedPluginIds.length > 0
        );
        if (
          result.localChanged ||
          hasPluginChanges ||
          result.downloaded > 0 ||
          result.deleted > 0 ||
          result.conflicts > 0
        ) {
          pluginRuntime.emitEvent("sync:completed", result);
        }
      } else {
        recordSyncFailureBackoff(result.message || "");
      }

      const hasChanges =
        result.uploaded > 0 ||
        result.downloaded > 0 ||
        result.deleted > 0 ||
        result.conflicts > 0;
      const toast = useWorkspaceStore.getState().addToast;

      if (!result.ok) {
        if (!silent) {
          toast(`同步失败：${result.message}`, "error");
        }
      } else if (result.conflicts > 0) {
        toast(`同步完成，发现 ${result.conflicts} 处冲突已保留副本`, "warning");
      } else if (!silent) {
        if (hasChanges) {
          const parts: string[] = [];
          if (result.uploaded > 0) parts.push(`上传 ${result.uploaded}`);
          if (result.downloaded > 0) parts.push(`下载 ${result.downloaded}`);
          if (result.deleted > 0) parts.push(`删除 ${result.deleted}`);
          toast(`同步完成：${parts.join(" · ")}`, "success");
        } else {
          toast(result.message || "同步完成，数据已是最新", "success");
        }
      }

      return result;
    } catch (err) {
      const msg = extractErrorMessage(err);
      recordSyncFailureBackoff(msg);
      set((s) => ({
        status: { ...s.status, syncing: false },
        lastError: msg,
      }));
      if (!silent) {
        useWorkspaceStore.getState().addToast(`同步异常：${msg}`, "error");
      }
      return null;
    } finally {
      suppressMutatedUntil = Date.now() + POST_SYNC_SUPPRESS_MS;
      syncInFlight = false;
      if (pendingLocalMutation) {
        pendingLocalMutation = false;
        setTimeout(() => {
          useSyncStore.getState().scheduleDebouncedSync();
        }, POST_SYNC_SUPPRESS_MS + 100);
      }
    }
  },
}));
