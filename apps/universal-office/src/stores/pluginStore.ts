import { create } from "zustand";
import type {
  Platform,
  PluginManifest,
  PluginModule,
  ThemeArtworkConfig,
} from "@uoffice/plugin-sdk";
import {
  MARKETPLACE_API_BASE_URL,
  computeDeviceHash,
  normalizeCategory,
} from "@/components/marketplace/marketplaceConstants";
import { BUNDLED_PLUGIN_CATALOG, pluginRuntime } from "@/runtime/pluginRuntime";
import {
  compilePaletteToCssVars,
  parseAndValidateThemePalette,
  type CompiledThemeArtwork,
  type CompiledThemeVars,
} from "@/runtime/themeLoader";
import { useSettingsStore } from "@/stores/settingsStore";
import {
  isTauriRuntime,
  tauriBridge,
  type AdminModerateResult,
  type AdminModerationQueue,
  type ManagedPublishedPlugin,
  type PluginInstallPreview,
  type PluginRecord,
  type PublishPreflightCheck,
  type RemoteRegistryAuthor,
  type RemoteRegistryPlugin,
  type SubmissionStatusItem,
  type UnpublishResult,
  type WithdrawSubmissionResult,
} from "@/services/tauriBridge";
import { useWorkspaceStore } from "@/stores/workspaceStore";

export type AdminModerationAction =
  | "approve"
  | "request_changes"
  | "yank"
  | "restore"
  | "delete";

export interface RegistrySource {
  id: string;
  name: string;
  url: string;
  enabled: boolean;
  official?: boolean;
}

export type PluginTrustTier = "official" | "community" | "local" | "dev";

export interface YankedPluginInfo {
  reason?: string;
  updatedAt?: number;
}

export interface MyPluginRating {
  score: number;
  tags: string[];
}

export interface DevTestedUopRecord {
  pluginId: string;
  name: string;
  version: string;
  filePath: string;
  fileName: string;
  sizeBytes: number;
  sha256: string;
  ready: boolean;
  checks: PublishPreflightCheck[];
  testedAt: number;
}

export type PluginStatsOverride = Partial<
  Pick<
    CatalogPluginItem,
    | "downloads"
    | "ratingAvg"
    | "ratingCount"
    | "ratingDist"
    | "topTags"
    | "healthStatus"
    | "yankedReason"
  >
>;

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
  kind: "plugin" | "skill" | "theme";
  status?: "active" | "deprecated" | "yanked";
  yankedReason?: string;
  deprecatedReason?: string;
  sizeLabel: string;
  sizeBytes?: number;
  platforms: Platform[];
  permissions: string[];
  icon: string;
  iconUrl?: string;
  previewSwatches?: string[];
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
  devDir?: string;
  devAutoReload?: boolean;
  loadError?: string;
  downloads: number;
  ratingAvg: number | null;
  ratingCount: number;
  ratingDist?: [number, number, number, number, number];
  topTags?: Record<string, number>;
  githubStars?: number;
  healthStatus?: "healthy" | "degraded" | "broken" | "yanked";
  myRating?: MyPluginRating | null;
  manifest?: PluginManifest;
}

const HOST_PLUGIN_ID = "com.uoffice.host";
const SOURCES_KV_KEY = "marketplace.sources.v1";
const DEV_URLS_KV_KEY = "marketplace.dev_urls.v1";
const DEV_DIRS_KV_KEY = "marketplace.dev_dirs.v1";
const DISABLED_SKILLS_KV_KEY = "marketplace.disabled_skills.v1";
const DISABLED_SKILLS_LS_KEY = "uoffice:marketplace:disabled_skills_v1";
const MY_RATINGS_KV_KEY = "marketplace.my_ratings.v1";
const CLIENT_UID_KV_KEY = "marketplace.client_uid.v1";
const CLIENT_UID_LS_KEY = "uoffice:marketplace:client_uid_v1";
const RAIL_ORDER_KV_KEY = "rail.order.v1";
const RAIL_ORDER_LS_KEY = "uoffice:rail_order_v1";
const DEV_TESTED_UOP_LS_KEY = "uoffice:dev_tested_uop_v1";
const MAX_DEV_TESTED_UOP = 10;

function loadDevTestedPackages(): DevTestedUopRecord[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(DEV_TESTED_UOP_LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const valid: DevTestedUopRecord[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue;
      const item = entry as Record<string, unknown>;
      if (
        typeof item.pluginId !== "string" ||
        item.pluginId.trim().length === 0 ||
        typeof item.name !== "string" ||
        typeof item.version !== "string" ||
        typeof item.filePath !== "string" ||
        typeof item.fileName !== "string" ||
        typeof item.sha256 !== "string" ||
        typeof item.sizeBytes !== "number" ||
        !Number.isFinite(item.sizeBytes) ||
        typeof item.testedAt !== "number" ||
        !Number.isFinite(item.testedAt) ||
        typeof item.ready !== "boolean" ||
        !Array.isArray(item.checks)
      ) {
        continue;
      }
      if (seen.has(item.pluginId)) continue;
      seen.add(item.pluginId);
      valid.push({
        pluginId: item.pluginId,
        name: item.name,
        version: item.version,
        filePath: item.filePath,
        fileName: item.fileName,
        sizeBytes: item.sizeBytes,
        sha256: item.sha256,
        ready: item.ready,
        checks: item.checks as PublishPreflightCheck[],
        testedAt: item.testedAt,
      });
      if (valid.length >= MAX_DEV_TESTED_UOP) break;
    }
    return valid;
  } catch {
    return [];
  }
}

function persistDevTestedPackages(items: DevTestedUopRecord[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      DEV_TESTED_UOP_LS_KEY,
      JSON.stringify(items.slice(0, MAX_DEV_TESTED_UOP))
    );
  } catch {
    // Ignore storage error
  }
}

function isSkillManifest(manifest: PluginManifest | undefined): boolean {
  return manifest?.kind === "skill";
}

function isThemeManifest(manifest: PluginManifest | undefined): boolean {
  return manifest?.kind === "theme";
}

function isDeclarativeManifest(manifest: PluginManifest | undefined): boolean {
  return isSkillManifest(manifest) || isThemeManifest(manifest);
}

function loadDisabledSkillsMirror(): string[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(DISABLED_SKILLS_LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((k): k is string => typeof k === "string" && k.trim().length > 0)
      : [];
  } catch {
    return [];
  }
}

function saveDisabledSkillsMirror(keys: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(DISABLED_SKILLS_LS_KEY, JSON.stringify(keys));
  } catch {
    // Ignore storage error
  }
}

function generateClientUid(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `uo-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

const INITIAL_DISABLED_SKILL_KEYS = loadDisabledSkillsMirror();
if (INITIAL_DISABLED_SKILL_KEYS.length > 0) {
  pluginRuntime.setDisabledSkillKeys(INITIAL_DISABLED_SKILL_KEYS);
}

export const OFFICIAL_REGISTRY_REPO_URL =
  "https://github.com/linyanyuan/universal-office-registry";

export const OFFICIAL_REGISTRY_SOURCE: RegistrySource = {
  id: "official-github",
  name: "Universal Office 官方市场",
  url: "https://market.universaloffice.cc/mirror/dist/registry.json",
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
    const existing = state[pluginId];
    let fallbackSortOrder = existing?.sortOrder;
    if (typeof fallbackSortOrder !== "number" || !Number.isFinite(fallbackSortOrder)) {
      let maxOrder = 99;
      for (const meta of Object.values(state)) {
        if (typeof meta?.sortOrder === "number" && Number.isFinite(meta.sortOrder)) {
          maxOrder = Math.max(maxOrder, meta.sortOrder);
        }
      }
      fallbackSortOrder = maxOrder + 1;
    }
    state[pluginId] = {
      installed: patch.installed ?? existing?.installed ?? true,
      enabled: patch.enabled ?? existing?.enabled ?? true,
      sortOrder: patch.sortOrder ?? fallbackSortOrder,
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

function normalizeRailOrderIds(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const item of input) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

function saveRailOrderMirror(ids: string[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      RAIL_ORDER_LS_KEY,
      JSON.stringify(normalizeRailOrderIds(ids))
    );
  } catch {
    // Ignore storage error
  }
}

async function persistRailOrder(ids: string[]): Promise<void> {
  const normalized = normalizeRailOrderIds(ids);
  saveRailOrderMirror(normalized);
  try {
    await tauriBridge.storageKvSet(HOST_PLUGIN_ID, RAIL_ORDER_KV_KEY, normalized);
  } catch {
    // Mirror already persisted
  }
  try {
    await tauriBridge.pluginReorder(normalized);
  } catch {
    // Bundled or dev-URL plugins may not exist in SQLite installed_plugins yet
  }
}

function loadSavedRailOrder(): string[] {
  if (typeof window !== "undefined") {
    try {
      const raw = window.localStorage.getItem(RAIL_ORDER_LS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as unknown;
        const normalized = normalizeRailOrderIds(parsed);
        if (normalized.length > 0) return normalized;
      }
    } catch {
      // Fall through to legacy plugin state migration
    }
  }

  const browserState = tauriBridge.getBrowserPluginState();
  const isInstalledInBrowserState = (id: string): boolean => {
    const meta = browserState[id] as { installed?: boolean } | undefined;
    const bundled = BUNDLED_PLUGIN_CATALOG[id];
    if (bundled?.builtin) return meta?.installed !== false;
    if (bundled) return meta?.installed === true;
    return meta?.installed !== false;
  };

  const defaultEntries = DEFAULT_RAIL_ORDER.map((id) => ({
    id,
    meta: browserState[id] as { installed?: boolean; sortOrder?: number } | undefined,
  }));
  const allDefaultsHaveDistinctSortOrder =
    defaultEntries.every(
      (entry) =>
        isInstalledInBrowserState(entry.id) &&
        entry.meta &&
        typeof entry.meta.sortOrder === "number" &&
        Number.isFinite(entry.meta.sortOrder)
    ) &&
    new Set(defaultEntries.map((entry) => entry.meta!.sortOrder)).size ===
      DEFAULT_RAIL_ORDER.length;

  const baseline = allDefaultsHaveDistinctSortOrder
    ? [...defaultEntries]
        .sort((a, b) => a.meta!.sortOrder! - b.meta!.sortOrder!)
        .map((entry) => entry.id)
    : DEFAULT_RAIL_ORDER.filter(isInstalledInBrowserState);

  const defaultSet = new Set(DEFAULT_RAIL_ORDER);
  const extras = Object.entries(browserState)
    .filter(([id, meta]) => {
      if (defaultSet.has(id)) return false;
      return (meta as { installed?: boolean }).installed !== false;
    })
    .sort((a, b) => {
      const sa =
        typeof a[1].sortOrder === "number" && Number.isFinite(a[1].sortOrder)
          ? a[1].sortOrder
          : Number.MAX_SAFE_INTEGER;
      const sb =
        typeof b[1].sortOrder === "number" && Number.isFinite(b[1].sortOrder)
          ? b[1].sortOrder
          : Number.MAX_SAFE_INTEGER;
      return sa - sb;
    })
    .map(([id]) => id);

  return normalizeRailOrderIds([...baseline, ...extras]);
}

interface PluginStoreState {
  plugins: CatalogPluginItem[];
  railOrder: string[];
  enabledCount: number;
  skillsCount: number;
  toolsCount: number;

  sources: RegistrySource[];
  remotePlugins: RemoteRegistryPlugin[];
  yankedPlugins: Record<string, YankedPluginInfo>;
  disabledSkillKeys: string[];
  myRatings: Record<string, MyPluginRating>;
  localStatsOverrides: Record<string, PluginStatsOverride>;
  managedPlugins: ManagedPublishedPlugin[];
  submissionStatuses: Record<string, SubmissionStatusItem>;
  loadingSubmissionStatuses: boolean;
  adminUnlocked: boolean;
  adminQueue: AdminModerationQueue;
  loadingAdminQueue: boolean;
  deletedPluginTombstones: Record<string, number>;
  marketplaceInitialized: boolean;
  registryLoading: boolean;
  registryLastSyncAt: number | null;
  registryFromCache: boolean;
  registryErrors: Record<string, string>;
  devHistoryUrls: string[];
  devHistoryDirs: string[];
  devTestedPackages: DevTestedUopRecord[];

  hydrateRailOrder: () => Promise<void>;
  syncFromRuntime: () => void;
  initMarketplace: () => Promise<void>;
  refreshMarketplace: (forceFresh?: boolean) => Promise<void>;
  addRegistrySource: (name: string, url: string) => Promise<void>;
  removeRegistrySource: (sourceId: string) => Promise<void>;
  toggleRegistrySource: (sourceId: string) => Promise<void>;
  prepareRemoteInstall: (plugin: CatalogPluginItem) => Promise<PluginInstallPreview>;

  toggleSkillEnabled: (pluginId: string, skillId: string) => Promise<boolean>;
  getClientUid: () => Promise<string>;
  recordInstallMetric: (pluginId: string, version: string, isUpgrade?: boolean) => Promise<void>;
  submitRating: (
    pluginId: string,
    version: string,
    score: number,
    tags: string[]
  ) => Promise<void>;
  reportPluginIssue: (
    pluginId: string,
    version: string,
    reason: string,
    detail?: string
  ) => Promise<{ healthStatus?: string }>;
  refreshManagedPlugins: () => Promise<void>;
  fetchSubmissionStatuses: (gatewayUrl?: string) => Promise<void>;
  withdrawManagedSubmission: (
    pluginId: string,
    gatewayUrl?: string
  ) => Promise<WithdrawSubmissionResult>;
  refreshAdminStatus: () => Promise<boolean>;
  unlockAdminMode: (token: string, gatewayUrl?: string) => Promise<boolean>;
  lockAdminMode: () => Promise<void>;
  fetchAdminQueue: (gatewayUrl?: string) => Promise<void>;
  moderateMarketplacePlugin: (
    pluginId: string,
    action: AdminModerationAction,
    options?: { reason?: string; prNumber?: number; gatewayUrl?: string }
  ) => Promise<AdminModerateResult>;
  unpublishManagedPlugin: (
    pluginId: string,
    reason: string,
    gatewayUrl?: string
  ) => Promise<UnpublishResult>;
  trySkillInCopilot: (
    plugin: CatalogPluginItem,
    skill?: { skillId: string; name: string; description?: string }
  ) => void;
  applyThemeExtension: (pluginId: string, themeId?: string) => Promise<void>;

  togglePluginEnabled: (pluginId: string) => Promise<boolean>;
  installCatalogPlugin: (pluginId: string) => Promise<void>;
  registerImportedPlugin: (manifest: PluginManifest) => Promise<void>;
  loadDevPluginFromUrl: (baseOrModuleUrl: string) => Promise<PluginManifest>;
  removeDevHistoryUrl: (url: string) => Promise<void>;
  mountDevPluginDir: (dirPath: string) => Promise<PluginManifest>;
  unmountDevPluginDir: (pluginId: string) => Promise<void>;
  toggleDevAutoReload: (pluginId: string, enabled: boolean) => Promise<void>;
  removeDevHistoryDir: (dirPath: string) => Promise<void>;
  recordDevTestedPackage: (record: DevTestedUopRecord) => void;
  removeDevTestedPackage: (pluginId: string) => void;
  handleDevDirChanged: (pluginId: string) => Promise<void>;
  reloadPlugin: (pluginId: string) => Promise<void>;
  uninstallPlugin: (pluginId: string, purgeData?: boolean) => Promise<void>;
  reorderRail: (fromIndex: number, toIndex: number) => Promise<void>;
  setPinnedRailPlugins: (pinnedIds: string[]) => Promise<void>;
  getRailPlugins: () => CatalogPluginItem[];
}

let cachedClientUid: string | null = null;
const reloadingDevPluginIds = new Set<string>();
const DELETE_TOMBSTONE_TTL_MS = 60_000;
const restoredPluginTimestamps = new Map<string, number>();

function pruneDeletedTombstones(
  tombstones: Record<string, number>,
  now = Date.now()
): Record<string, number> {
  const next: Record<string, number> = {};
  for (const [id, deletedAt] of Object.entries(tombstones)) {
    if (typeof deletedAt === "number" && now - deletedAt < DELETE_TOMBSTONE_TTL_MS) {
      next[id] = deletedAt;
    }
  }
  return next;
}

export const usePluginStore = create<PluginStoreState>((set, get) => {
  const appendNewPluginToRailEnd = (pluginId: string): void => {
    const nextOrder = [...get().railOrder.filter((id) => id !== pluginId), pluginId];
    set({ railOrder: nextOrder });
    void persistRailOrder(nextOrder);
  };

  return {
  plugins: [],
  railOrder: loadSavedRailOrder(),
  enabledCount: 0,
  skillsCount: 0,
  toolsCount: 0,

  sources: [OFFICIAL_REGISTRY_SOURCE],
  remotePlugins: [],
  yankedPlugins: {},
  disabledSkillKeys: INITIAL_DISABLED_SKILL_KEYS,
  myRatings: {},
  localStatsOverrides: {},
  managedPlugins: [],
  submissionStatuses: {},
  loadingSubmissionStatuses: false,
  adminUnlocked: false,
  adminQueue: { pending: [], yanked: [] },
  loadingAdminQueue: false,
  deletedPluginTombstones: {},
  marketplaceInitialized: false,
  registryLoading: false,
  registryLastSyncAt: null,
  registryFromCache: false,
  registryErrors: {},
  devHistoryUrls: [],
  devHistoryDirs: [],
  devTestedPackages: loadDevTestedPackages(),

  async hydrateRailOrder() {
    let kvOrder: string[] = [];
    try {
      const saved = await tauriBridge.storageKvGet<string[]>(
        HOST_PLUGIN_ID,
        RAIL_ORDER_KV_KEY
      );
      if (Array.isArray(saved)) {
        kvOrder = normalizeRailOrderIds(saved);
      }
    } catch {
      // Fall back to local railOrder mirror
    }

    let backendRecords: PluginRecord[] = [];
    try {
      const list = await tauriBridge.pluginList();
      if (Array.isArray(list)) {
        backendRecords = list;
      }
    } catch {
      // Ignore backend listing error
    }

    const sortedBackend = [...backendRecords].sort((a, b) => {
      const sa =
        typeof a.sortOrder === "number" && Number.isFinite(a.sortOrder)
          ? a.sortOrder
          : Number.MAX_SAFE_INTEGER;
      const sb =
        typeof b.sortOrder === "number" && Number.isFinite(b.sortOrder)
          ? b.sortOrder
          : Number.MAX_SAFE_INTEGER;
      if (sa !== sb) return sa - sb;
      const ia =
        typeof a.installedAt === "number" && Number.isFinite(a.installedAt)
          ? a.installedAt
          : 0;
      const ib =
        typeof b.installedAt === "number" && Number.isFinite(b.installedAt)
          ? b.installedAt
          : 0;
      return ia - ib;
    });

    const runtimeNonSkillIds = pluginRuntime
      .getPlugins()
      .filter((entry) => !isDeclarativeManifest(entry.manifest))
      .map((entry) => entry.manifest.id);

    let nextOrder =
      kvOrder.length > 0 ? [...kvOrder] : normalizeRailOrderIds(get().railOrder);

    const hasAnyBundled = DEFAULT_RAIL_ORDER.some((id) => nextOrder.includes(id));
    if (!hasAnyBundled) {
      const missingBundled = DEFAULT_RAIL_ORDER.filter(
        (id) => runtimeNonSkillIds.includes(id) && !nextOrder.includes(id)
      );
      if (missingBundled.length > 0) {
        nextOrder = [...missingBundled, ...nextOrder];
      }
    }

    for (const rec of sortedBackend) {
      if (isDeclarativeManifest(rec.manifest)) continue;
      if (rec.pluginId && !nextOrder.includes(rec.pluginId)) {
        nextOrder.push(rec.pluginId);
      }
    }

    for (const id of runtimeNonSkillIds) {
      if (!nextOrder.includes(id)) {
        nextOrder.push(id);
      }
    }

    nextOrder = normalizeRailOrderIds(nextOrder);
    set({ railOrder: nextOrder });
    saveRailOrderMirror(nextOrder);

    if (kvOrder.length === 0 && nextOrder.length > 0) {
      try {
        await tauriBridge.storageKvSet(HOST_PLUGIN_ID, RAIL_ORDER_KV_KEY, nextOrder);
      } catch {
        // Mirror already persisted
      }
    }
  },

  syncFromRuntime() {
    const runtimeEntries = pluginRuntime.getPlugins();
    const allTools = pluginRuntime.getTools();
    const allRegisteredSkills = pluginRuntime.getAllSkills();
    const enabledSkills = pluginRuntime.getSkills();
    const loadErrors = pluginRuntime.getPluginLoadErrors();
    const {
      remotePlugins: remoteList,
      yankedPlugins,
      localStatsOverrides,
      myRatings,
      deletedPluginTombstones,
    } = get();
    const nowTs = Date.now();
    const remoteById = new Map<string, RemoteRegistryPlugin>();
    for (const rp of remoteList) {
      if (rp && typeof rp.id === "string" && !remoteById.has(rp.id)) {
        const deletedAt = deletedPluginTombstones[rp.id];
        if (deletedAt && nowTs - deletedAt < DELETE_TOMBSTONE_TTL_MS) continue;
        remoteById.set(rp.id, rp);
      }
    }

    const resolveStats = (id: string, remote?: RemoteRegistryPlugin) => {
      const yanked = yankedPlugins[id];
      const override = localStatsOverrides[id];
      const yankedReason = override?.yankedReason ?? yanked?.reason ?? remote?.yankedReason;
      const isYanked = Boolean(
        yanked ||
          override?.yankedReason ||
          override?.healthStatus === "yanked" ||
          remote?.status === "yanked"
      );
      const status: "active" | "deprecated" | "yanked" = isYanked
        ? "yanked"
        : remote?.status === "deprecated"
        ? "deprecated"
        : "active";
      const healthStatus: CatalogPluginItem["healthStatus"] = isYanked
        ? "yanked"
        : override?.healthStatus ?? remote?.healthStatus;
      return {
        status,
        yankedReason,
        deprecatedReason: remote?.deprecatedReason,
        downloads: override?.downloads ?? (typeof remote?.downloads === "number" ? remote.downloads : 0),
        ratingAvg:
          override?.ratingAvg !== undefined
            ? override.ratingAvg
            : typeof remote?.ratingAvg === "number"
            ? remote.ratingAvg
            : null,
        ratingCount:
          override?.ratingCount ?? (typeof remote?.ratingCount === "number" ? remote.ratingCount : 0),
        ratingDist: override?.ratingDist ?? remote?.ratingDist,
        topTags: override?.topTags ?? remote?.topTags,
        githubStars: remote?.githubStars,
        healthStatus,
        myRating: myRatings[id] ?? null,
      };
    };

    const map = new Map<string, CatalogPluginItem>();

    // 1. Active / installed runtime plugins
    for (const entry of runtimeEntries) {
      const m = entry.manifest;
      const pTools = allTools.filter((t) => t.pluginId === m.id);
      const pSkills = allRegisteredSkills.filter((s) => s.pluginId === m.id);
      const declaredSkills = m.contributes?.skills?.length ?? 0;
      const remote = remoteById.get(m.id);
      const isBundled = m.id in BUNDLED_PLUGIN_CATALOG;
      const latestVersion = remote?.latestVersion;
      const hasUpdate = Boolean(
        !isBundled &&
          !entry.devUrl &&
          !entry.devDir &&
          latestVersion &&
          compareSemver(latestVersion, m.version) > 0
      );
      const kind: "plugin" | "skill" | "theme" =
        isThemeManifest(m) || remote?.kind === "theme"
          ? "theme"
          : isSkillManifest(m) || remote?.kind === "skill"
          ? "skill"
          : "plugin";

      const trustTier: PluginTrustTier =
        entry.devUrl || entry.devDir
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
        category: normalizeCategory(m.category ?? remote?.category, kind),
        tags: remote?.tags,
        kind,
        sizeLabel:
          m.sizeLabel ??
          remote?.sizeLabel ??
          (formatBytesCompact(remote?.sizeBytes) ||
            (isBundled ? "内置" : kind === "skill" ? "AI Skill" : kind === "theme" ? "Theme" : "本地安装")),
        sizeBytes: remote?.sizeBytes,
        platforms: m.platforms ?? remote?.platforms ?? ["windows", "macos"],
        permissions: m.permissions ?? [],
        icon:
          m.icon ??
          m.contributes?.views?.[0]?.icon ??
          remote?.icon ??
          (kind === "skill" ? "sparkles" : kind === "theme" ? "palette" : "puzzle"),
        iconUrl: remote?.iconUrl,
        previewSwatches: remote?.previewSwatches,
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
        hasAiSkill:
          kind === "skill" ||
          pSkills.length > 0 ||
          declaredSkills > 0 ||
          Boolean(entry.bundledSkillMd),
        hasAiTools: pTools.length > 0 || m.permissions.includes("ai:register-tools"),
        aiToolsCount: pTools.length,
        aiSkillsCount: Math.max(pSkills.length, declaredSkills, kind === "skill" ? 1 : 0),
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
        devDir: entry.devDir,
        devAutoReload: entry.devAutoReload,
        loadError: loadErrors[m.id],
        ...resolveStats(m.id, remote),
        manifest: m,
      });
    }

    // 2. Uninstalled official bundled plugins (can always be reinstalled)
    for (const [id, desc] of Object.entries(BUNDLED_PLUGIN_CATALOG)) {
      if (map.has(id)) continue;
      const m = desc.manifest;
      const remote = remoteById.get(id);
      const kind: "plugin" | "skill" | "theme" = isThemeManifest(m)
        ? "theme"
        : isSkillManifest(m)
        ? "skill"
        : "plugin";
      map.set(id, {
        id: m.id,
        name: m.name,
        nameEn: remote?.nameEn,
        version: m.version,
        tagline: remote?.tagline,
        description: m.description,
        category: normalizeCategory(m.category ?? remote?.category, kind),
        tags: remote?.tags,
        kind,
        sizeLabel: m.sizeLabel ?? (desc.builtin ? "内置官方" : "官方离线包"),
        platforms: m.platforms ?? ["windows", "macos"],
        permissions: m.permissions ?? [],
        icon: m.icon ?? m.contributes?.views?.[0]?.icon ?? "puzzle",
        iconUrl: remote?.iconUrl,
        previewSwatches: remote?.previewSwatches,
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
        ...resolveStats(m.id, remote),
        manifest: m,
      });
    }

    // 3. Real remote marketplace plugins from enabled registry sources
    for (const rp of remoteList) {
      if (!rp?.id || map.has(rp.id)) continue;
      const deletedAt = deletedPluginTombstones[rp.id];
      if (deletedAt && nowTs - deletedAt < DELETE_TOMBSTONE_TTL_MS) continue;
      const perms = Array.isArray(rp.permissions) ? rp.permissions : [];
      const kind: "plugin" | "skill" | "theme" =
        rp.kind === "theme" ? "theme" : rp.kind === "skill" ? "skill" : "plugin";
      map.set(rp.id, {
        id: rp.id,
        name: rp.name || rp.id,
        nameEn: rp.nameEn,
        version: rp.latestVersion || "0.1.0",
        latestVersion: rp.latestVersion,
        hasUpdate: false,
        tagline: rp.tagline,
        description: rp.description || rp.tagline || "",
        category: normalizeCategory(rp.category, kind),
        tags: rp.tags,
        kind,
        sizeLabel:
          rp.sizeLabel ??
          (formatBytesCompact(rp.sizeBytes) ||
            (kind === "skill" ? "AI Skill" : kind === "theme" ? "Theme" : "在线安装包")),
        sizeBytes: rp.sizeBytes,
        platforms:
          Array.isArray(rp.platforms) && rp.platforms.length > 0
            ? rp.platforms
            : ["windows", "macos", "android"],
        permissions: perms,
        icon: rp.icon ?? (kind === "skill" ? "sparkles" : kind === "theme" ? "palette" : "puzzle"),
        iconUrl: rp.iconUrl,
        previewSwatches: rp.previewSwatches,
        screenshots: rp.screenshots,
        author: rp.author,
        trustTier: rp.trustTier === "official" ? "official" : "community",
        builtin: false,
        installed: false,
        enabled: false,
        hasAiSkill: kind === "skill" || Boolean(rp.hasAiSkills),
        hasAiTools: Boolean(rp.hasAiTools || perms.includes("ai:register-tools")),
        aiToolsCount: rp.hasAiTools ? 1 : 0,
        aiSkillsCount: rp.hasAiSkills || kind === "skill" ? 1 : 0,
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
        ...resolveStats(rp.id, rp),
      });
    }

    const plugins = Array.from(map.values());
    const currentOrder = [...get().railOrder];
    for (const p of plugins) {
      if (p.installed && p.kind === "plugin" && !currentOrder.includes(p.id)) {
        currentOrder.push(p.id);
      }
    }

    set({
      plugins,
      railOrder: currentOrder,
      enabledCount: plugins.filter((p) => p.installed && p.enabled).length,
      skillsCount: enabledSkills.length,
      toolsCount: allTools.length,
    });
  },

  async initMarketplace() {
    if (get().marketplaceInitialized) return;
    set({ marketplaceInitialized: true });
    try {
      const [savedSources, savedDevUrls, savedDevDirs, savedDisabledSkills, savedRatings] =
        await Promise.all([
          tauriBridge.storageKvGet<RegistrySource[]>(HOST_PLUGIN_ID, SOURCES_KV_KEY),
          tauriBridge.storageKvGet<string[]>(HOST_PLUGIN_ID, DEV_URLS_KV_KEY),
          tauriBridge.storageKvGet<string[]>(HOST_PLUGIN_ID, DEV_DIRS_KV_KEY),
          tauriBridge.storageKvGet<string[]>(HOST_PLUGIN_ID, DISABLED_SKILLS_KV_KEY),
          tauriBridge.storageKvGet<Record<string, MyPluginRating>>(
            HOST_PLUGIN_ID,
            MY_RATINGS_KV_KEY
          ),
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
      const nextDisabledSkills = Array.isArray(savedDisabledSkills)
        ? savedDisabledSkills.filter((k): k is string => typeof k === "string" && k.trim().length > 0)
        : get().disabledSkillKeys;
      pluginRuntime.setDisabledSkillKeys(nextDisabledSkills);
      saveDisabledSkillsMirror(nextDisabledSkills);
      set({
        sources: normalizedSources,
        devHistoryUrls: Array.isArray(savedDevUrls) ? savedDevUrls.slice(0, 8) : [],
        devHistoryDirs: Array.isArray(savedDevDirs) ? savedDevDirs.slice(0, 8) : [],
        disabledSkillKeys: nextDisabledSkills,
        myRatings:
          savedRatings && typeof savedRatings === "object" && !Array.isArray(savedRatings)
            ? savedRatings
            : {},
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
        yankedPlugins: {},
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
    const mergedYanked: Record<string, YankedPluginInfo> = {};
    const seen = new Set<string>();
    let anyCache = false;
    let latestFetchedAt: number | null = get().registryLastSyncAt;

    const activeTombstones = pruneDeletedTombstones(get().deletedPluginTombstones);
    const refreshNow = Date.now();
    for (const [id, restoredAt] of restoredPluginTimestamps) {
      if (refreshNow - restoredAt >= DELETE_TOMBSTONE_TTL_MS) {
        restoredPluginTimestamps.delete(id);
      }
    }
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
          if (res.yankedPlugins && typeof res.yankedPlugins === "object") {
            for (const [pluginId, info] of Object.entries(res.yankedPlugins)) {
              if (activeTombstones[pluginId]) continue;
              if (restoredPluginTimestamps.has(pluginId)) continue;
              if (!mergedYanked[pluginId]) {
                mergedYanked[pluginId] = info;
              }
            }
          }
          for (const raw of res.plugins ?? []) {
            if (!raw || typeof raw.id !== "string" || seen.has(raw.id)) continue;
            if (activeTombstones[raw.id]) continue;
            seen.add(raw.id);
            const recentlyRestored =
              restoredPluginTimestamps.has(raw.id) && raw.status === "yanked";
            merged.push({
              ...raw,
              ...(recentlyRestored
                ? { status: "active", yankedReason: undefined, healthStatus: "healthy" }
                : {}),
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
          errors[source.id] = extractErrorMessage(err, "无法连接扩展市场源");
        }
      })
    );

    set({
      remotePlugins: merged,
      yankedPlugins: mergedYanked,
      deletedPluginTombstones: activeTombstones,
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
      if (isTauriRuntime()) {
        await tauriBridge.pluginWindowClose(pluginId, false).catch(() => {});
      }
      useWorkspaceStore.getState().markPluginAttached(pluginId, { restoreTab: false });
      if (useSettingsStore.getState().preferences.activeThemeRef?.pluginId === pluginId) {
        useSettingsStore.getState().clearCustomTheme();
      }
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
    const wasAlreadyInstalled = Boolean(pluginRuntime.getPlugin(pluginId));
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
    if (!isDeclarativeManifest(bundled.manifest) && !wasAlreadyInstalled) {
      appendNewPluginToRailEnd(pluginId);
    }
    get().syncFromRuntime();
  },

  async toggleSkillEnabled(pluginId, skillId) {
    const key = `${pluginId}:${skillId}`;
    const current = get().disabledSkillKeys;
    const isCurrentlyDisabled = current.includes(key);
    const nextDisabled = isCurrentlyDisabled
      ? current.filter((k) => k !== key)
      : [...current, key];
    pluginRuntime.setDisabledSkillKeys(nextDisabled);
    saveDisabledSkillsMirror(nextDisabled);
    set({ disabledSkillKeys: nextDisabled });
    try {
      await tauriBridge.storageKvSet(HOST_PLUGIN_ID, DISABLED_SKILLS_KV_KEY, nextDisabled);
    } catch {
      // Mirror already persisted
    }
    get().syncFromRuntime();
    return isCurrentlyDisabled;
  },

  async getClientUid() {
    if (cachedClientUid) return cachedClientUid;
    try {
      const fromKv = await tauriBridge.storageKvGet<string>(HOST_PLUGIN_ID, CLIENT_UID_KV_KEY);
      if (typeof fromKv === "string" && fromKv.trim()) {
        cachedClientUid = fromKv.trim();
        if (typeof window !== "undefined") {
          window.localStorage.setItem(CLIENT_UID_LS_KEY, cachedClientUid);
        }
        return cachedClientUid;
      }
    } catch {
      // Fall through to localStorage mirror
    }
    if (typeof window !== "undefined") {
      try {
        const fromLs = window.localStorage.getItem(CLIENT_UID_LS_KEY);
        if (fromLs && fromLs.trim()) {
          cachedClientUid = fromLs.trim();
          void tauriBridge
            .storageKvSet(HOST_PLUGIN_ID, CLIENT_UID_KV_KEY, cachedClientUid)
            .catch(() => {});
          return cachedClientUid;
        }
      } catch {
        // Generate fresh UID below
      }
    }
    const fresh = generateClientUid();
    cachedClientUid = fresh;
    if (typeof window !== "undefined") {
      try {
        window.localStorage.setItem(CLIENT_UID_LS_KEY, fresh);
      } catch {
        // Ignore storage error
      }
    }
    void tauriBridge.storageKvSet(HOST_PLUGIN_ID, CLIENT_UID_KV_KEY, fresh).catch(() => {});
    return fresh;
  },

  async recordInstallMetric(pluginId, version, isUpgrade = false) {
    try {
      const uid = await get().getClientUid();
      const deviceHash = await computeDeviceHash(uid, pluginId);
      const res = await tauriBridge.pluginMarketApi<{
        downloads?: number;
        stats?: { downloads?: number };
      }>(MARKETPLACE_API_BASE_URL, "/v1/install", "POST", {
        pluginId,
        version,
        isUpgrade,
        deviceHash,
      });
      const nextDownloads =
        typeof res?.downloads === "number"
          ? res.downloads
          : typeof res?.stats?.downloads === "number"
          ? res.stats.downloads
          : undefined;
      if (typeof nextDownloads === "number") {
        set((s) => ({
          localStatsOverrides: {
            ...s.localStatsOverrides,
            [pluginId]: {
              ...s.localStatsOverrides[pluginId],
              downloads: nextDownloads,
            },
          },
        }));
        get().syncFromRuntime();
      }
    } catch {
      // Fire-and-forget telemetry must never block install UX
    }
  },

  async submitRating(pluginId, version, score, tags) {
    const clampedScore = Math.max(1, Math.min(5, Math.round(score)));
    const normalizedTags = Array.from(new Set(tags.filter((t) => typeof t === "string" && t.trim())));
    try {
      const uid = await get().getClientUid();
      const deviceHash = await computeDeviceHash(uid, pluginId);
      const res = await tauriBridge.pluginMarketApi<{
        ratingAvg?: number | null;
        ratingCount?: number;
        ratingDist?: [number, number, number, number, number];
        topTags?: Record<string, number>;
        stats?: {
          ratingAvg?: number | null;
          ratingCount?: number;
          ratingDist?: [number, number, number, number, number];
          topTags?: Record<string, number>;
        };
      }>(MARKETPLACE_API_BASE_URL, "/v1/ratings", "POST", {
        pluginId,
        version,
        score: clampedScore,
        tags: normalizedTags,
        deviceHash,
      });

      const prevRating = get().myRatings[pluginId];
      const nextMyRatings = {
        ...get().myRatings,
        [pluginId]: { score: clampedScore, tags: normalizedTags },
      };

      const existingPlugin = get().plugins.find((p) => p.id === pluginId);
      const statsSrc = res?.stats ?? res;
      let nextOverride: PluginStatsOverride = { ...get().localStatsOverrides[pluginId] };
      if (typeof statsSrc?.ratingAvg === "number" || statsSrc?.ratingAvg === null) {
        nextOverride.ratingAvg = statsSrc.ratingAvg;
      } else if (existingPlugin) {
        const prevCount = existingPlugin.ratingCount;
        const prevSum = (existingPlugin.ratingAvg ?? 0) * prevCount;
        const nextCount = prevRating ? prevCount : prevCount + 1;
        const nextSum = prevRating ? prevSum - prevRating.score + clampedScore : prevSum + clampedScore;
        nextOverride.ratingCount = nextCount;
        nextOverride.ratingAvg = nextCount > 0 ? Number((nextSum / nextCount).toFixed(2)) : null;
      }
      if (typeof statsSrc?.ratingCount === "number") {
        nextOverride.ratingCount = statsSrc.ratingCount;
      }
      if (Array.isArray(statsSrc?.ratingDist) && statsSrc.ratingDist.length === 5) {
        nextOverride.ratingDist = statsSrc.ratingDist;
      }
      if (statsSrc?.topTags && typeof statsSrc.topTags === "object") {
        nextOverride.topTags = statsSrc.topTags;
      }

      set((s) => ({
        myRatings: nextMyRatings,
        localStatsOverrides: {
          ...s.localStatsOverrides,
          [pluginId]: nextOverride,
        },
      }));
      await tauriBridge.storageKvSet(HOST_PLUGIN_ID, MY_RATINGS_KV_KEY, nextMyRatings);
      get().syncFromRuntime();
    } catch (err) {
      throw new Error(extractErrorMessage(err, "提交评分失败"));
    }
  },

  async reportPluginIssue(pluginId, version, reason, detail) {
    const uid = await get().getClientUid();
    const deviceHash = await computeDeviceHash(uid, pluginId);
    const res = await tauriBridge.pluginMarketApi<{
      healthStatus?: string;
      stats?: { healthStatus?: string };
    }>(MARKETPLACE_API_BASE_URL, "/v1/report", "POST", {
      pluginId,
      version,
      reason,
      detail: detail?.trim() || undefined,
      deviceHash,
    });
    const healthStatus = res?.healthStatus ?? res?.stats?.healthStatus;
    if (
      healthStatus === "healthy" ||
      healthStatus === "degraded" ||
      healthStatus === "broken" ||
      healthStatus === "yanked"
    ) {
      set((s) => ({
        localStatsOverrides: {
          ...s.localStatsOverrides,
          [pluginId]: {
            ...s.localStatsOverrides[pluginId],
            healthStatus,
          },
        },
      }));
      get().syncFromRuntime();
    }
    return { healthStatus };
  },

  async refreshManagedPlugins() {
    try {
      const list = await tauriBridge.pluginPublishListManaged();
      set({ managedPlugins: Array.isArray(list) ? list : [] });
    } catch {
      // Keep previous list if unavailable
    }
  },

  async fetchSubmissionStatuses(gatewayUrl) {
    if (!isTauriRuntime()) return;
    set({ loadingSubmissionStatuses: true });
    try {
      const targetGateway = gatewayUrl?.trim() || MARKETPLACE_API_BASE_URL;
      const items = await tauriBridge.pluginPublishFetchStatuses(targetGateway);
      const nextMap: Record<string, SubmissionStatusItem> = {};
      for (const item of Array.isArray(items) ? items : []) {
        if (item && typeof item.pluginId === "string" && item.pluginId.trim()) {
          nextMap[item.pluginId] = item;
        }
      }
      set({ submissionStatuses: nextMap });
    } catch {
      // Keep previous statuses when gateway is temporarily unreachable
    } finally {
      set({ loadingSubmissionStatuses: false });
    }
  },

  async withdrawManagedSubmission(pluginId, gatewayUrl) {
    const fallbackGateway = get().managedPlugins.find(
      (item) => item.pluginId === pluginId
    )?.gatewayUrl;
    const targetGateway =
      gatewayUrl?.trim() || fallbackGateway?.trim() || MARKETPLACE_API_BASE_URL;
    const result = await tauriBridge.pluginPublishWithdraw(targetGateway, pluginId);
    set((s) => ({
      submissionStatuses: {
        ...s.submissionStatuses,
        [pluginId]: {
          ...s.submissionStatuses[pluginId],
          pluginId,
          status: result.status || "withdrawn",
          updatedAt: Date.now(),
        },
      },
    }));
    void get().refreshManagedPlugins();
    void get().fetchSubmissionStatuses(targetGateway).catch(() => {});
    void get().refreshMarketplace(true).catch(() => {});
    return result;
  },

  async refreshAdminStatus() {
    if (!isTauriRuntime()) {
      set({ adminUnlocked: false, adminQueue: { pending: [], yanked: [] } });
      return false;
    }
    try {
      const status = await tauriBridge.pluginAdminStatus();
      const unlocked = Boolean(status?.configured);
      set(
        unlocked
          ? { adminUnlocked: true }
          : { adminUnlocked: false, adminQueue: { pending: [], yanked: [] } }
      );
      return unlocked;
    } catch {
      return get().adminUnlocked;
    }
  },

  async unlockAdminMode(token, gatewayUrl) {
    const targetGateway = gatewayUrl?.trim() || MARKETPLACE_API_BASE_URL;
    const status = await tauriBridge.pluginAdminSetToken(
      targetGateway,
      token.trim()
    );
    const unlocked = Boolean(status?.configured);
    if (!unlocked) {
      set({ adminUnlocked: false });
      return false;
    }
    set({ adminUnlocked: true });
    try {
      await get().fetchAdminQueue(targetGateway);
    } catch (err) {
      useWorkspaceStore
        .getState()
        .addToast(
          `管理员模式已解锁，但审核队列暂时拉取失败：${extractErrorMessage(err)}`,
          "warning"
        );
    }
    return true;
  },

  async lockAdminMode() {
    await tauriBridge.pluginAdminClearToken();
    set({ adminUnlocked: false, adminQueue: { pending: [], yanked: [] } });
  },

  async fetchAdminQueue(gatewayUrl) {
    if (!get().adminUnlocked || !isTauriRuntime()) return;
    set({ loadingAdminQueue: true });
    try {
      const targetGateway = gatewayUrl?.trim() || MARKETPLACE_API_BASE_URL;
      const queue = await tauriBridge.pluginAdminListQueue(targetGateway);
      set({
        adminQueue: {
          pending: Array.isArray(queue?.pending) ? queue.pending : [],
          yanked: Array.isArray(queue?.yanked) ? queue.yanked : [],
        },
      });
    } finally {
      set({ loadingAdminQueue: false });
    }
  },

  async moderateMarketplacePlugin(pluginId, action, options) {
    const targetGateway = options?.gatewayUrl?.trim() || MARKETPLACE_API_BASE_URL;
    const result = await tauriBridge.pluginAdminModerate(
      targetGateway,
      pluginId,
      action,
      options?.reason,
      options?.prNumber
    );
    set((s) => {
      const now = Date.now();
      const nextYanked = { ...s.yankedPlugins };
      const nextOverrides = { ...s.localStatsOverrides };
      const nextTombstones = pruneDeletedTombstones(s.deletedPluginTombstones, now);
      const nextStatuses = { ...s.submissionStatuses };
      const prevStatus = nextStatuses[pluginId];
      let nextPending = s.adminQueue.pending;
      let nextAdminYanked = s.adminQueue.yanked;
      let nextRemote = s.remotePlugins;

      if (action === "delete" || result.status === "deleted") {
        restoredPluginTimestamps.delete(pluginId);
        nextTombstones[pluginId] = now;
        delete nextYanked[pluginId];
        delete nextOverrides[pluginId];
        nextRemote = s.remotePlugins.filter((rp) => rp.id !== pluginId);
        nextPending = s.adminQueue.pending.filter((item) => item.pluginId !== pluginId);
        nextAdminYanked = s.adminQueue.yanked.filter((item) => item.pluginId !== pluginId);
        nextStatuses[pluginId] = {
          ...prevStatus,
          pluginId,
          status: "deleted",
          updatedAt: now,
        };
      } else if (action === "restore" || result.status === "published") {
        delete nextTombstones[pluginId];
        restoredPluginTimestamps.set(pluginId, now);
        delete nextYanked[pluginId];
        const prev = nextOverrides[pluginId];
        if (prev) {
          const { yankedReason: _unusedReason, ...rest } = prev;
          nextOverrides[pluginId] =
            rest.healthStatus === "yanked"
              ? { ...rest, healthStatus: "healthy" }
              : rest;
        }
        nextRemote = s.remotePlugins.map((rp) =>
          rp.id === pluginId && rp.status === "yanked"
            ? { ...rp, status: "active", yankedReason: undefined, healthStatus: "healthy" }
            : rp
        );
        nextPending = s.adminQueue.pending.filter((item) => item.pluginId !== pluginId);
        nextAdminYanked = s.adminQueue.yanked.filter((item) => item.pluginId !== pluginId);
        nextStatuses[pluginId] = {
          ...prevStatus,
          pluginId,
          status: "published",
          healthStatus: "healthy",
          updatedAt: now,
        };
      } else if (action === "yank" || result.status === "yanked") {
        restoredPluginTimestamps.delete(pluginId);
        const reason = options?.reason?.trim() || undefined;
        nextYanked[pluginId] = { reason, updatedAt: now };
        nextOverrides[pluginId] = {
          ...nextOverrides[pluginId],
          healthStatus: "yanked",
          yankedReason: reason,
        };
        nextRemote = s.remotePlugins.map((rp) =>
          rp.id === pluginId
            ? { ...rp, status: "yanked", yankedReason: reason, healthStatus: "yanked" }
            : rp
        );
        const existingPending = s.adminQueue.pending.find(
          (item) => item.pluginId === pluginId
        );
        nextPending = s.adminQueue.pending.filter((item) => item.pluginId !== pluginId);
        const existingAdminYanked = s.adminQueue.yanked.find(
          (item) => item.pluginId === pluginId
        );
        const yankedItem = {
          ...(existingAdminYanked ?? existingPending ?? { pluginId }),
          pluginId,
          status: "yanked",
          feedback: reason ?? existingAdminYanked?.feedback ?? existingPending?.feedback,
          updatedAt: now,
        };
        nextAdminYanked = [
          yankedItem,
          ...s.adminQueue.yanked.filter((item) => item.pluginId !== pluginId),
        ];
        nextStatuses[pluginId] = {
          ...prevStatus,
          pluginId,
          status: "yanked",
          feedback: reason ?? prevStatus?.feedback,
          healthStatus: "yanked",
          updatedAt: now,
        };
      } else if (action === "request_changes" || result.status === "changes_requested") {
        const reason = options?.reason?.trim() || undefined;
        nextPending = s.adminQueue.pending.map((item) =>
          item.pluginId === pluginId
            ? {
                ...item,
                status: "changes_requested",
                feedback: reason ?? item.feedback,
                prNumber: options?.prNumber ?? item.prNumber,
                updatedAt: now,
              }
            : item
        );
        nextStatuses[pluginId] = {
          ...prevStatus,
          pluginId,
          status: "changes_requested",
          feedback: reason ?? prevStatus?.feedback,
          prNumber: options?.prNumber ?? prevStatus?.prNumber,
          updatedAt: now,
        };
      }

      return {
        yankedPlugins: nextYanked,
        localStatsOverrides: nextOverrides,
        deletedPluginTombstones: nextTombstones,
        remotePlugins: nextRemote,
        adminQueue: {
          pending: nextPending,
          yanked: nextAdminYanked,
        },
        submissionStatuses: nextStatuses,
      };
    });
    get().syncFromRuntime();
    void get().fetchAdminQueue(targetGateway).catch(() => {});
    void get().fetchSubmissionStatuses(targetGateway).catch(() => {});
    void get().refreshMarketplace(true).catch(() => {});
    return result;
  },

  async unpublishManagedPlugin(pluginId, reason, gatewayUrl = MARKETPLACE_API_BASE_URL) {
    const result = await tauriBridge.pluginPublishUnpublish(
      gatewayUrl.trim() || MARKETPLACE_API_BASE_URL,
      pluginId,
      reason
    );
    set((s) => ({
      yankedPlugins: {
        ...s.yankedPlugins,
        [pluginId]: { reason, updatedAt: Date.now() },
      },
      localStatsOverrides: {
        ...s.localStatsOverrides,
        [pluginId]: {
          ...s.localStatsOverrides[pluginId],
          healthStatus: "yanked",
          yankedReason: reason,
        },
      },
    }));
    get().syncFromRuntime();
    void get().refreshManagedPlugins();
    void get().fetchSubmissionStatuses(gatewayUrl).catch(() => {});
    void get().refreshMarketplace(true).catch(() => {});
    return result;
  },

  trySkillInCopilot(plugin, skill) {
    const fallbackSkill = plugin.manifest?.contributes?.skills?.[0];
    const skillId =
      skill?.skillId ||
      fallbackSkill?.id ||
      `${plugin.id.split(".").pop() ?? "default"}-skill`;
    const skillName = skill?.name || fallbackSkill?.name || plugin.name;
    const hint = (skill?.description || plugin.tagline || plugin.description || "").trim();
    const prompt = hint
      ? `请使用「${skillName}」技能帮我完成一次演示任务（参考能力：${hint.slice(0, 60)}）。`
      : `请使用「${skillName}」技能帮我完成一次演示任务。`;
    const payload = { pluginId: plugin.id, skillId, skillName, prompt };

    const ws = useWorkspaceStore.getState();
    const wasOpen = ws.copilotOpen;
    if (!wasOpen) {
      ws.setCopilotOpen(true);
    }
    pluginRuntime.emitEvent("host:try-skill", payload);
    if (!wasOpen && typeof window !== "undefined") {
      window.requestAnimationFrame(() => {
        pluginRuntime.emitEvent("host:try-skill", payload);
      });
      window.setTimeout(() => {
        pluginRuntime.emitEvent("host:try-skill", payload);
      }, 60);
    }
  },

  async registerImportedPlugin(manifest) {
    const existingEntry = pluginRuntime.getPlugin(manifest.id);
    if (existingEntry?.devDir && isTauriRuntime()) {
      // Unmount any active local dev directory mount before loading so uplugin://
      // serves the newly extracted .uop package instead of the dev directory.
      await tauriBridge.pluginDevUnmountDir(manifest.id).catch(() => {});
    }

    let mod: PluginModule;
    if (isDeclarativeManifest(manifest)) {
      mod = { manifest, activate: () => {} };
    } else if (isTauriRuntime()) {
      // Never swallow real load errors into a fake stub module
      mod = await pluginRuntime.loadExternalPluginModule(manifest, true);
    } else if (manifest.id in BUNDLED_PLUGIN_CATALOG) {
      mod = BUNDLED_PLUGIN_CATALOG[manifest.id].module;
    } else {
      throw new Error("浏览器预览模式无法执行本地 .uop 模块，请在桌面客户端中导入验证。");
    }

    const currentEntry = pluginRuntime.getPlugin(manifest.id);
    const wasAlreadyInstalled = Boolean(currentEntry);
    if (currentEntry) {
      if (
        currentEntry.devDir ||
        currentEntry.devUrl ||
        currentEntry.devAutoReload !== undefined
      ) {
        // pluginRuntime.registerPlugin ignores undefined dev* fields on existing
        // entries, so unregister first to prevent stale devDir/devUrl/devAutoReload
        // from leaking onto the imported .uop entry.
        await pluginRuntime.unregisterPlugin(manifest.id);
      } else {
        await pluginRuntime.deactivatePlugin(manifest.id);
      }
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
    if (!isDeclarativeManifest(manifest) && (!wasAlreadyInstalled || !get().railOrder.includes(manifest.id))) {
      appendNewPluginToRailEnd(manifest.id);
    }
    get().syncFromRuntime();
    const activeThemeRef = useSettingsStore.getState().preferences.activeThemeRef;
    if (activeThemeRef?.pluginId === manifest.id) {
      if (
        isThemeManifest(manifest) &&
        manifest.contributes?.themes?.some((th) => th.id === activeThemeRef.themeId)
      ) {
        await get()
          .applyThemeExtension(manifest.id, activeThemeRef.themeId)
          .catch(() => useSettingsStore.getState().clearCustomTheme());
      } else {
        useSettingsStore.getState().clearCustomTheme();
      }
    }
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

    const wasAlreadyInstalled = Boolean(pluginRuntime.getPlugin(loaded.manifest.id));
    if (wasAlreadyInstalled) {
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

    if (
      !isDeclarativeManifest(loaded.manifest) &&
      (!wasAlreadyInstalled || !get().railOrder.includes(loaded.manifest.id))
    ) {
      appendNewPluginToRailEnd(loaded.manifest.id);
    }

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

  async mountDevPluginDir(dirPath) {
    const raw = dirPath.trim();
    if (!raw) {
      throw new Error("请选择有效的本地插件项目目录");
    }
    const mount = await tauriBridge.pluginDevMountDir(raw);
    const manifest = mount.manifest;

    let mod: PluginModule;
    try {
      mod = await pluginRuntime.loadExternalPluginModule(manifest, true);
    } catch (err) {
      await tauriBridge.pluginDevUnmountDir(manifest.id).catch(() => {});
      throw err;
    }

    const wasAlreadyInstalled = Boolean(pluginRuntime.getPlugin(manifest.id));
    if (wasAlreadyInstalled) {
      await pluginRuntime.deactivatePlugin(manifest.id);
    }
    pluginRuntime.registerPlugin({
      manifest,
      module: mod,
      builtin: false,
      enabled: true,
      devUrl: undefined,
      devDir: mount.dirPath,
      devAutoReload: mount.autoReload,
    });
    await pluginRuntime.activatePlugin(manifest.id);

    if (
      !isDeclarativeManifest(manifest) &&
      (!wasAlreadyInstalled || !get().railOrder.includes(manifest.id))
    ) {
      appendNewPluginToRailEnd(manifest.id);
    }

    if (get().devTestedPackages.some((item) => item.pluginId === manifest.id)) {
      get().removeDevTestedPackage(manifest.id);
    }

    const normalizedDir = mount.dirPath || raw;
    const nextHistory = [
      normalizedDir,
      ...get().devHistoryDirs.filter((d) => d !== normalizedDir),
    ].slice(0, 8);
    set({ devHistoryDirs: nextHistory });
    void tauriBridge.storageKvSet(HOST_PLUGIN_ID, DEV_DIRS_KV_KEY, nextHistory).catch(() => {});

    get().syncFromRuntime();
    const activeThemeRef = useSettingsStore.getState().preferences.activeThemeRef;
    if (activeThemeRef?.pluginId === manifest.id) {
      if (
        isThemeManifest(manifest) &&
        manifest.contributes?.themes?.some((th) => th.id === activeThemeRef.themeId)
      ) {
        await get()
          .applyThemeExtension(manifest.id, activeThemeRef.themeId)
          .catch(() => useSettingsStore.getState().clearCustomTheme());
      } else {
        useSettingsStore.getState().clearCustomTheme();
      }
    }
    return manifest;
  },

  async unmountDevPluginDir(pluginId) {
    await pluginRuntime.unregisterPlugin(pluginId);
    if (isTauriRuntime()) {
      await tauriBridge.pluginWindowClose(pluginId, false).catch(() => {});
    }
    useWorkspaceStore.getState().markPluginAttached(pluginId, { restoreTab: false });
    await tauriBridge.overlayCloseAllForPlugin(pluginId).catch(() => {});
    await tauriBridge.pluginDevUnmountDir(pluginId).catch(() => {});
    const nextOrder = get().railOrder.filter((id) => id !== pluginId);
    set({ railOrder: nextOrder });
    void persistRailOrder(nextOrder);
    get().syncFromRuntime();
  },

  async toggleDevAutoReload(pluginId, enabled) {
    const updated = await tauriBridge.pluginDevSetAutoReload(pluginId, enabled);
    pluginRuntime.setDevAutoReload(pluginId, updated.autoReload);
    get().syncFromRuntime();
  },

  async removeDevHistoryDir(dirPath) {
    const next = get().devHistoryDirs.filter((d) => d !== dirPath);
    set({ devHistoryDirs: next });
    await tauriBridge.storageKvSet(HOST_PLUGIN_ID, DEV_DIRS_KV_KEY, next);
  },

  recordDevTestedPackage(record) {
    const next = [
      record,
      ...get().devTestedPackages.filter((item) => item.pluginId !== record.pluginId),
    ].slice(0, MAX_DEV_TESTED_UOP);
    set({ devTestedPackages: next });
    persistDevTestedPackages(next);
  },

  removeDevTestedPackage(pluginId) {
    const current = get().devTestedPackages;
    const next = current.filter((item) => item.pluginId !== pluginId);
    if (next.length === current.length) return;
    set({ devTestedPackages: next });
    persistDevTestedPackages(next);
  },

  async handleDevDirChanged(pluginId) {
    const entry = pluginRuntime.getPlugin(pluginId);
    if (!entry || !entry.devDir || entry.devAutoReload === false) return;
    if (reloadingDevPluginIds.has(pluginId)) return;
    reloadingDevPluginIds.add(pluginId);
    try {
      if (useWorkspaceStore.getState().detachedPlugins[pluginId] && isTauriRuntime()) {
        await tauriBridge.pluginWindowBroadcastEvent(
          "host:plugin-window-reload",
          { pluginId },
          "main",
          pluginId
        );
        useWorkspaceStore
          .getState()
          .addToast(`已自动热重载本地插件：${entry.manifest.name}`, "success");
        return;
      }
      await pluginRuntime.reloadPlugin(pluginId);
      get().syncFromRuntime();
      const updated = pluginRuntime.getPlugin(pluginId);
      const activeThemeRef = useSettingsStore.getState().preferences.activeThemeRef;
      if (activeThemeRef?.pluginId === pluginId) {
        if (
          isThemeManifest(updated?.manifest) &&
          updated?.manifest.contributes?.themes?.some((th) => th.id === activeThemeRef.themeId)
        ) {
          await get()
            .applyThemeExtension(pluginId, activeThemeRef.themeId)
            .catch(() => useSettingsStore.getState().clearCustomTheme());
        } else {
          useSettingsStore.getState().clearCustomTheme();
        }
      }
      const displayName = updated?.manifest.name ?? entry.manifest.name;
      useWorkspaceStore
        .getState()
        .addToast(`已自动热重载本地插件：${displayName}`, "success");
    } catch (err) {
      get().syncFromRuntime();
      useWorkspaceStore
        .getState()
        .addToast(
          `本地插件自动热重载失败（${entry.manifest.name}）：${extractErrorMessage(err)}`,
          "error"
        );
    } finally {
      reloadingDevPluginIds.delete(pluginId);
    }
  },

  async reloadPlugin(pluginId) {
    if (isTauriRuntime() && useWorkspaceStore.getState().detachedPlugins[pluginId]) {
      await tauriBridge.pluginWindowBroadcastEvent(
        "host:plugin-window-reload",
        { pluginId },
        "main",
        pluginId
      );
      return;
    }
    await pluginRuntime.reloadPlugin(pluginId);
    get().syncFromRuntime();
    const updated = pluginRuntime.getPlugin(pluginId);
    const activeThemeRef = useSettingsStore.getState().preferences.activeThemeRef;
    if (activeThemeRef?.pluginId === pluginId) {
      if (
        isThemeManifest(updated?.manifest) &&
        updated?.manifest.contributes?.themes?.some((th) => th.id === activeThemeRef.themeId)
      ) {
        await get()
          .applyThemeExtension(pluginId, activeThemeRef.themeId)
          .catch(() => useSettingsStore.getState().clearCustomTheme());
      } else {
        useSettingsStore.getState().clearCustomTheme();
      }
    }
  },

  async applyThemeExtension(pluginId, themeId) {
    const entry = pluginRuntime.getPlugin(pluginId);
    const manifest = entry?.manifest;
    if (!manifest || !isThemeManifest(manifest)) {
      throw new Error("未找到已安装的外观主题包");
    }
    if (!entry.enabled) {
      await pluginRuntime.activatePlugin(pluginId);
      try {
        await tauriBridge.pluginSetEnabled(pluginId, true);
      } catch {
        // ignore
      }
      persistPluginMeta(pluginId, { installed: true, enabled: true });
      get().syncFromRuntime();
    }
    const themes = manifest.contributes?.themes ?? [];
    const target = themeId ? themes.find((t) => t.id === themeId) : themes[0];
    if (!target) {
      throw new Error("主题包未声明有效的 themes 条目");
    }
    const compiled: CompiledThemeVars = {};
    const artworkByMode: { light?: ThemeArtworkConfig; dark?: ThemeArtworkConfig } = {};
    for (const mode of ["light", "dark"] as const) {
      const relPath = target.modes?.[mode];
      if (!relPath) continue;
      const rawJson = await tauriBridge.pluginReadThemePalette(pluginId, relPath);
      if (!rawJson) {
        throw new Error(`无法读取主题色板文件：${relPath}`);
      }
      const palette = parseAndValidateThemePalette(rawJson, mode);
      compiled[mode] = compilePaletteToCssVars(palette);
      if (palette.artwork) {
        artworkByMode[mode] = palette.artwork;
      }
    }
    if (!compiled.light && !compiled.dark) {
      throw new Error("主题包未包含可用的浅色或深色色板");
    }
    const compiledArtwork: CompiledThemeArtwork | null =
      artworkByMode.light || artworkByMode.dark
        ? {
            pluginId,
            cacheBust: Date.now(),
            ...(artworkByMode.light ? { light: artworkByMode.light } : {}),
            ...(artworkByMode.dark ? { dark: artworkByMode.dark } : {}),
          }
        : null;
    useSettingsStore
      .getState()
      .applyCustomTheme({ pluginId, themeId: target.id }, compiled, compiledArtwork);
  },

  async uninstallPlugin(pluginId, purgeData = false) {
    const target = get().plugins.find((p) => p.id === pluginId);
    if (!target || !target.installed) return;
    await pluginRuntime.unregisterPlugin(pluginId);
    if (isTauriRuntime()) {
      await tauriBridge.pluginWindowClose(pluginId, false).catch(() => {});
    }
    useWorkspaceStore.getState().markPluginAttached(pluginId, { restoreTab: false });
    if (useSettingsStore.getState().preferences.activeThemeRef?.pluginId === pluginId) {
      useSettingsStore.getState().clearCustomTheme();
    }
    if (target.devDir) {
      await tauriBridge.pluginDevUnmountDir(pluginId).catch(() => {});
    }
    try {
      await tauriBridge.pluginUninstall(pluginId, purgeData);
    } catch {
      // Bundled or dev-URL plugins may not be present in SQLite installed_plugins
    }
    persistPluginMeta(pluginId, { installed: false, enabled: false });
    get().removeDevTestedPackage(pluginId);
    const nextOrder = get().railOrder.filter((id) => id !== pluginId);
    set({ railOrder: nextOrder });
    void persistRailOrder(nextOrder);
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
    const visibleIds = railPlugins.map((p) => p.id);
    const visibleSet = new Set(visibleIds);
    const [moved] = visibleIds.splice(fromIndex, 1);
    visibleIds.splice(toIndex, 0, moved);

    const baseOrder = normalizeRailOrderIds(get().railOrder);
    for (const id of visibleIds) {
      if (!baseOrder.includes(id)) baseOrder.push(id);
    }

    let cursor = 0;
    const nextOrder = baseOrder.map((id) =>
      visibleSet.has(id) ? visibleIds[cursor++] : id
    );
    set({ railOrder: nextOrder });
    await persistRailOrder(nextOrder);
  },

  async setPinnedRailPlugins(pinnedIds) {
    const uniquePinned: string[] = [];
    const seen = new Set<string>();
    for (const raw of pinnedIds) {
      const id = raw.trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      uniquePinned.push(id);
    }
    if (uniquePinned.length === 0) return;

    const current = normalizeRailOrderIds(get().railOrder);
    const installedIds = get()
      .getRailPlugins()
      .map((p) => p.id);
    const mergedTail: string[] = [];
    for (const id of [...current, ...installedIds]) {
      if (!seen.has(id)) {
        seen.add(id);
        mergedTail.push(id);
      }
    }
    const nextOrder = [...uniquePinned, ...mergedTail];
    set({ railOrder: nextOrder });
    await persistRailOrder(nextOrder);
  },

  getRailPlugins() {
    const { plugins, railOrder } = get();
    const enabledInstalled = plugins.filter(
      (p) => p.installed && p.enabled && p.kind === "plugin"
    );
    return enabledInstalled.sort((a, b) => {
      const ia = railOrder.indexOf(a.id);
      const ib = railOrder.indexOf(b.id);
      const orderA = ia === -1 ? 999 : ia;
      const orderB = ib === -1 ? 999 : ib;
      return orderA - orderB;
    });
  },
  };
});
