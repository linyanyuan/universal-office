import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Cloud,
  Download,
  Eye,
  EyeOff,
  FolderOpen,
  Info,
  KeyRound,
  Loader2,
  Lock,
  PlugZap,
  RefreshCw,
  Server,
  ShieldCheck,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import {
  SettingsDisclosure,
  SettingsGroupHeading,
  SettingsPageHeader,
  SettingsPillButton,
  SettingsPillSelect,
  SettingsRow,
  SettingsToggle,
  type PillSelectOption,
} from "@/components/settings/SettingsPrimitives";
import { SyncReconcileBanner } from "@/components/settings/SyncReconcileBanner";
import { PluginIcon } from "@/components/shell/PluginIcon";
import { useIsAndroid, useLayoutMode } from "@/hooks/useLayoutMode";
import { useT, type I18nKey } from "@/i18n";
import {
  tauriBridge,
  type LocalFolderSyncConfig,
  type S3SyncConfig,
  type SyncConfigInput,
  type SyncConfigView,
  type SyncPluginStorageStat,
  type SyncProviderKind,
  type SyncRunResult,
  type SyncScopeConfig,
  type SyncTestResult,
  type WebDavSyncConfig,
} from "@/services/tauriBridge";
import { usePluginStore } from "@/stores/pluginStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { isPluginDataSyncEnabled, useSyncStore } from "@/stores/syncStore";
import { useUpdaterStore } from "@/stores/updaterStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

type TranslateFn = (key: I18nKey, vars?: Record<string, string | number>) => string;
type SyncMode = "jianguoyun" | "local_folder" | "advanced";
type AdvancedKind = "webdav" | "s3";
type S3PresetKind = "r2" | "minio" | "oss" | "aws";

interface SyncDraft {
  enabled: boolean;
  provider: SyncProviderKind;
  autoSync: boolean;
  syncOnChange: boolean;
  intervalMins: number;
  e2eeEnabled: boolean;
  deviceName: string;
  webdav: WebDavSyncConfig;
  s3: S3SyncConfig;
  localFolder: LocalFolderSyncConfig;
  scope: SyncScopeConfig;
  webdavPassword: string;
  clearWebdavPassword: boolean;
  s3SecretKey: string;
  clearS3SecretKey: boolean;
  e2eePassphrase: string;
  clearE2eePassphrase: boolean;
}

const JIANGUOYUN_DEFAULT_URL = "https://dav.jianguoyun.com/dav/";
const DEFAULT_REMOTE_PATH = "/UniversalOffice/";

const DEFAULT_WEBDAV: WebDavSyncConfig = {
  url: JIANGUOYUN_DEFAULT_URL,
  username: "",
  remotePath: DEFAULT_REMOTE_PATH,
  concurrency: 2,
};

const DEFAULT_S3: S3SyncConfig = {
  endpoint: "",
  region: "auto",
  bucket: "",
  accessKeyId: "",
  prefix: "universal-office/",
  forcePathStyle: true,
};

const DEFAULT_LOCAL_FOLDER: LocalFolderSyncConfig = {
  path: "",
  exportReadableMarkdown: true,
};

const DEFAULT_CORE_PLUGIN_IDS = [
  "com.uoffice.notes",
  "com.uoffice.ledger",
  "com.uoffice.todo",
] as const;

const DEFAULT_SYNC_SCOPE: SyncScopeConfig = {
  workspaceExtensions: true,
  workspaceAppearance: true,
  workspaceShortcuts: true,
  aiProviders: true,
  aiSecretsE2ee: true,
  enabledPluginDataIds: [...DEFAULT_CORE_PLUGIN_IDS],
  disabledPluginDataIds: [],
};

function normalizeSyncScope(scope?: Partial<SyncScopeConfig> | null): SyncScopeConfig {
  return {
    workspaceExtensions: scope?.workspaceExtensions ?? DEFAULT_SYNC_SCOPE.workspaceExtensions,
    workspaceAppearance: scope?.workspaceAppearance ?? DEFAULT_SYNC_SCOPE.workspaceAppearance,
    workspaceShortcuts: scope?.workspaceShortcuts ?? DEFAULT_SYNC_SCOPE.workspaceShortcuts,
    aiProviders: scope?.aiProviders ?? DEFAULT_SYNC_SCOPE.aiProviders,
    aiSecretsE2ee: scope?.aiSecretsE2ee ?? DEFAULT_SYNC_SCOPE.aiSecretsE2ee,
    enabledPluginDataIds: Array.isArray(scope?.enabledPluginDataIds)
      ? [...scope.enabledPluginDataIds]
      : [...DEFAULT_SYNC_SCOPE.enabledPluginDataIds],
    disabledPluginDataIds: Array.isArray(scope?.disabledPluginDataIds)
      ? [...scope.disabledPluginDataIds]
      : [],
  };
}

function togglePluginInScope(
  scope: SyncScopeConfig,
  pluginId: string,
  enabled: boolean
): SyncScopeConfig {
  const nextEnabled = new Set(scope.enabledPluginDataIds);
  const nextDisabled = new Set(scope.disabledPluginDataIds);
  if (enabled) {
    nextEnabled.add(pluginId);
    nextDisabled.delete(pluginId);
  } else {
    nextEnabled.delete(pluginId);
    nextDisabled.add(pluginId);
  }
  return {
    ...scope,
    enabledPluginDataIds: Array.from(nextEnabled),
    disabledPluginDataIds: Array.from(nextDisabled),
  };
}

function formatBytes(bytes: number | undefined | null): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) {
    const kb = bytes / 1024;
    return `${kb >= 100 ? Math.round(kb) : Number(kb.toFixed(1))} KB`;
  }
  const mb = bytes / (1024 * 1024);
  return `${mb >= 100 ? Math.round(mb) : Number(mb.toFixed(2))} MB`;
}

const INTERVAL_OPTIONS = [5, 15, 30, 60] as const;

const FIELD_LABEL_CLS =
  "text-[13.5px] leading-[20px] font-medium text-light-on-surface dark:text-dark-on-surface";

const FIELD_INPUT_BASE =
  "h-[38px] px-3 rounded-lg bg-light-surface dark:bg-dark-surface-container-low border border-[#E2E2E2] dark:border-dark-outline-variant hover:border-[#C8C8CC] dark:hover:border-[#4B4F5C] focus:outline-none focus:border-office-blue dark:focus:border-dark-primary transition-colors text-[13.5px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant/65 dark:placeholder:text-dark-on-surface-variant/65";

const FIELD_INPUT_MONO = `${FIELD_INPUT_BASE} font-mono text-[13px]`;

const PRESET_PILL_BASE =
  "h-[28px] px-3 rounded-full border text-[12.5px] font-medium whitespace-nowrap shrink-0 transition-colors";

const ICON_BTN_CLS =
  "h-[38px] w-[38px] rounded-lg border border-[#E2E2E2] dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-light-error/50 hover:text-light-error dark:hover:text-dark-error inline-flex items-center justify-center shrink-0 transition-colors";

function isJianguoyunUrl(url: string | undefined): boolean {
  return (url ?? "").toLowerCase().includes("jianguoyun.com");
}

function inferModeFromConfig(cfg: SyncConfigView | null): {
  mode: SyncMode;
  advancedKind: AdvancedKind;
} {
  if (!cfg || cfg.provider === "none") {
    return { mode: "jianguoyun", advancedKind: "webdav" };
  }
  if (cfg.provider === "local_folder") {
    return { mode: "local_folder", advancedKind: "webdav" };
  }
  if (cfg.provider === "s3") {
    return { mode: "advanced", advancedKind: "s3" };
  }
  if (!cfg.webdav?.url.trim() || isJianguoyunUrl(cfg.webdav.url)) {
    return { mode: "jianguoyun", advancedKind: "webdav" };
  }
  return { mode: "advanced", advancedKind: "webdav" };
}

function extractErrorMessage(err: unknown, fallback: string): string {
  if (!err) return fallback;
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

function buildDraftFromConfig(cfg: SyncConfigView | null, defaultDeviceName: string): SyncDraft {
  if (!cfg || cfg.provider === "none") {
    return {
      enabled: false,
      provider: "webdav",
      autoSync: cfg?.autoSync ?? true,
      syncOnChange: cfg?.syncOnChange ?? true,
      intervalMins: cfg?.intervalMins || 15,
      e2eeEnabled: Boolean(cfg?.e2eeEnabled),
      deviceName: cfg?.deviceName || defaultDeviceName,
      webdav: {
        url: cfg?.webdav?.url?.trim() || JIANGUOYUN_DEFAULT_URL,
        username: cfg?.webdav?.username ?? "",
        remotePath: cfg?.webdav?.remotePath || DEFAULT_REMOTE_PATH,
        concurrency: cfg?.webdav?.concurrency || 2,
      },
      s3: {
        endpoint: cfg?.s3?.endpoint ?? DEFAULT_S3.endpoint,
        region: cfg?.s3?.region || DEFAULT_S3.region,
        bucket: cfg?.s3?.bucket ?? "",
        accessKeyId: cfg?.s3?.accessKeyId ?? "",
        prefix: cfg?.s3?.prefix || DEFAULT_S3.prefix,
        forcePathStyle: cfg?.s3?.forcePathStyle ?? true,
      },
      localFolder: {
        path: cfg?.localFolder?.path ?? "",
        exportReadableMarkdown: cfg?.localFolder?.exportReadableMarkdown ?? true,
      },
      scope: normalizeSyncScope(cfg?.scope),
      webdavPassword: "",
      clearWebdavPassword: false,
      s3SecretKey: "",
      clearS3SecretKey: false,
      e2eePassphrase: "",
      clearE2eePassphrase: false,
    };
  }
  return {
    enabled: Boolean(cfg.enabled),
    provider: cfg.provider,
    autoSync: Boolean(cfg.autoSync),
    syncOnChange: typeof cfg.syncOnChange === "boolean" ? cfg.syncOnChange : true,
    intervalMins: cfg.intervalMins || 15,
    e2eeEnabled: Boolean(cfg.e2eeEnabled),
    deviceName: cfg.deviceName || defaultDeviceName,
    webdav: {
      url: cfg.webdav?.url ?? "",
      username: cfg.webdav?.username ?? "",
      remotePath: cfg.webdav?.remotePath || DEFAULT_REMOTE_PATH,
      concurrency: cfg.webdav?.concurrency || 2,
    },
    s3: {
      endpoint: cfg.s3?.endpoint ?? "",
      region: cfg.s3?.region || "auto",
      bucket: cfg.s3?.bucket ?? "",
      accessKeyId: cfg.s3?.accessKeyId ?? "",
      prefix: cfg.s3?.prefix || "universal-office/",
      forcePathStyle: cfg.s3?.forcePathStyle ?? true,
    },
    localFolder: {
      path: cfg.localFolder?.path ?? "",
      exportReadableMarkdown: cfg.localFolder?.exportReadableMarkdown ?? true,
    },
    scope: normalizeSyncScope(cfg.scope),
    webdavPassword: "",
    clearWebdavPassword: false,
    s3SecretKey: "",
    clearS3SecretKey: false,
    e2eePassphrase: "",
    clearE2eePassphrase: false,
  };
}

function providerShortLabel(
  provider: string | undefined,
  url: string | undefined,
  t: TranslateFn
): string {
  switch (provider) {
    case "webdav":
      return isJianguoyunUrl(url)
        ? t("settings.sync.modeJianguoyunTitle")
        : t("settings.sync.providerWebdav");
    case "s3":
      return t("settings.sync.providerS3");
    case "local_folder":
      return t("settings.sync.providerLocal");
    default:
      return t("settings.sync.providerNone");
  }
}

function formatRelativeTime(ts: number | null | undefined, t: TranslateFn): string {
  if (!ts) return t("statusbar.notSynced");
  const diffMs = Date.now() - ts;
  if (diffMs < 0) return t("statusbar.justNow");
  const sec = Math.floor(diffMs / 1000);
  if (sec < 45) return t("statusbar.justNow");
  const min = Math.floor(sec / 60);
  if (min < 60) return t("settings.sync.relMinsAgo", { count: min });
  const hr = Math.floor(min / 60);
  if (hr < 24) return t("settings.sync.relHoursAgo", { count: hr });
  const date = new Date(ts);
  const mm = String(date.getMonth() + 1).padStart(2, "0");
  const dd = String(date.getDate()).padStart(2, "0");
  const hh = String(date.getHours()).padStart(2, "0");
  const mi = String(date.getMinutes()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${mi}`;
}

function formatAbsoluteTime(ts?: number | null): string {
  if (!ts) return "";
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${y}-${m}-${day} ${hh}:${mm}:${ss}`;
}

function formatDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return "<1ms";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function formatRunSummary(run: SyncRunResult, t: TranslateFn): string {
  const changedAppsCount = run.changedPluginIds?.length ?? 0;
  const parts = [
    t("settings.sync.runUploaded", { count: run.uploaded }),
    t("settings.sync.runDownloaded", { count: run.downloaded }),
    ...(run.deleted > 0 ? [t("settings.sync.runDeleted", { count: run.deleted })] : []),
    ...(run.conflicts > 0 ? [t("settings.sync.runConflicts", { count: run.conflicts })] : []),
    ...(run.profileChanged ? [t("settings.sync.runProfileUpdated")] : []),
    ...(changedAppsCount > 0
      ? [t("settings.sync.runAppsUpdated", { count: changedAppsCount })]
      : []),
    t("settings.sync.runSkipped", { count: run.skipped }),
  ];
  return parts.join(" · ");
}

function formatCompactRunSummary(run: SyncRunResult): string {
  const parts = [`↑ ${run.uploaded}`, `↓ ${run.downloaded}`];
  if (run.deleted > 0) parts.push(`-${run.deleted}`);
  if (run.conflicts > 0) parts.push(`!${run.conflicts}`);
  if (run.durationMs > 0) parts.push(formatDuration(run.durationMs));
  return parts.join(" · ");
}

const MOBILE_INPUT_BASE =
  "w-full min-w-0 h-[42px] px-3 rounded-[11px] bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant focus:outline-none focus:border-office-blue dark:focus:border-dark-primary focus:bg-[var(--uo-mobile-surface)] transition-colors text-[14px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant/65 dark:placeholder:text-dark-on-surface-variant/65";

const MOBILE_INPUT_MONO = `${MOBILE_INPUT_BASE} font-mono text-[13px]`;

const MOBILE_ICON_BTN_CLS =
  "h-[42px] w-[42px] rounded-[11px] border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container dark:active:bg-dark-surface-container inline-flex items-center justify-center shrink-0 transition-colors";

const MOBILE_FIELD_LABEL_CLS =
  "text-[12.5px] leading-[18px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant";

function SavedBadge({ label }: { label: string }) {
  return (
    <span className="text-[11px] px-2 py-0.5 rounded-full bg-light-success/12 dark:bg-dark-success/15 text-light-success dark:text-dark-success inline-flex items-center gap-1 whitespace-nowrap shrink-0">
      <KeyRound className="w-2.5 h-2.5 shrink-0" />
      <span>{label}</span>
    </span>
  );
}

function JianguoyunChecklist({ t }: { t: TranslateFn }) {
  return (
    <div className="mt-2 pt-2 border-t border-light-error/20 dark:border-dark-error/25 text-[12.5px] leading-[19px] text-light-on-surface dark:text-dark-on-surface">
      <div className="font-medium mb-1">{t("settings.sync.jianguoyun401TipTitle")}</div>
      <ul className="list-disc pl-4 space-y-0.5 text-light-on-surface-variant dark:text-dark-on-surface-variant">
        <li>{t("settings.sync.jianguoyun401Tip1")}</li>
        <li>{t("settings.sync.jianguoyun401Tip2")}</li>
        <li>{t("settings.sync.jianguoyun401Tip3")}</li>
      </ul>
    </div>
  );
}

export function SyncSettingsSection({ isActive = true }: { isActive?: boolean }) {
  const { t, locale } = useT();
  const isAndroid = useIsAndroid();
  const isMobile = useLayoutMode() === "mobile";
  const mobileSettingsSection = useWorkspaceStore((s) => s.mobileSettingsSection);
  const config = useSyncStore((s) => s.config);
  const status = useSyncStore((s) => s.status);
  const pluginStorageStats = useSyncStore((s) => s.pluginStorageStats);
  const reconcileSummary = useSyncStore((s) => s.reconcileSummary);
  const reconciling = useSyncStore((s) => s.reconciling);
  const loading = useSyncStore((s) => s.loading);
  const testing = useSyncStore((s) => s.testing);
  const initialized = useSyncStore((s) => s.initialized);
  const lastError = useSyncStore((s) => s.lastError);
  const init = useSyncStore((s) => s.init);
  const saveConfig = useSyncStore((s) => s.saveConfig);
  const testConnection = useSyncStore((s) => s.testConnection);
  const syncNow = useSyncStore((s) => s.syncNow);
  const refreshPluginStorageStats = useSyncStore((s) => s.refreshPluginStorageStats);
  const refreshReconcileSummary = useSyncStore((s) => s.refreshReconcileSummary);
  const installAndSyncRemotePlugin = useSyncStore((s) => s.installAndSyncRemotePlugin);

  const plugins = usePluginStore((s) => s.plugins);
  const systemInfo = useSettingsStore((s) => s.systemInfo);
  const addToast = useWorkspaceStore((s) => s.addToast);

  const defaultDeviceName = t("settings.sync.defaultDeviceName");

  const initialChoice = inferModeFromConfig(config);
  const [mode, setMode] = useState<SyncMode>(initialChoice.mode);
  const [advancedKind, setAdvancedKind] = useState<AdvancedKind>(initialChoice.advancedKind);
  const [draft, setDraft] = useState<SyncDraft>(() =>
    buildDraftFromConfig(config, defaultDeviceName)
  );
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [scopeSaving, setScopeSaving] = useState(false);
  const [policySaving, setPolicySaving] = useState(false);
  const [installingRemoteId, setInstallingRemoteId] = useState<string | null>(null);
  const scopeSaveSeqRef = useRef(0);
  const policySaveSeqRef = useRef(0);
  const verifyAttemptRef = useRef(0);
  const latestDraftRef = useRef<SyncDraft>(draft);
  latestDraftRef.current = draft;
  const latestScopeRef = useRef<SyncScopeConfig>(draft.scope);
  latestScopeRef.current = draft.scope;

  const [showWebdavPassword, setShowWebdavPassword] = useState(false);
  const [showS3Secret, setShowS3Secret] = useState(false);
  const [showE2eePassphrase, setShowE2eePassphrase] = useState(false);

  const [webdavPresetHint, setWebdavPresetHint] = useState<string | null>(null);
  const [s3PresetHint, setS3PresetHint] = useState<S3PresetKind | null>(null);
  const [testResult, setTestResult] = useState<SyncTestResult | null>(null);
  const [advancedOpen, setAdvancedOpen] = useState(Boolean(config?.e2eeEnabled));
  const [historyOpen, setHistoryOpen] = useState(false);
  const [mobileGuideOpen, setMobileGuideOpen] = useState(false);
  const [connectionSheetOpen, setConnectionSheetOpen] = useState(false);
  const sheetSnapshotRef = useRef<{
    mode: SyncMode;
    advancedKind: AdvancedKind;
    draft: SyncDraft;
    dirty: boolean;
    testResult: SyncTestResult | null;
  } | null>(null);

  useEffect(() => {
    if (!initialized) {
      void init();
    }
  }, [initialized, init]);

  useEffect(() => {
    void refreshPluginStorageStats();
    void refreshReconcileSummary();
  }, [refreshPluginStorageStats, refreshReconcileSummary, status.lastSyncAt]);

  useEffect(() => {
    if (config && !dirty && !scopeSaving && !policySaving && !connectionSheetOpen) {
      const inferred = inferModeFromConfig(config);
      setMode(inferred.mode);
      setAdvancedKind(inferred.advancedKind);
      setDraft(buildDraftFromConfig(config, defaultDeviceName));
      if (config.e2eeEnabled) {
        setAdvancedOpen(true);
      }
    }
  }, [config, dirty, scopeSaving, policySaving, connectionSheetOpen, defaultDeviceName]);

  const openConnectionSheet = useCallback(() => {
    verifyAttemptRef.current += 1;
    sheetSnapshotRef.current = {
      mode,
      advancedKind,
      draft: latestDraftRef.current,
      dirty,
      testResult,
    };
    setTestResult(null);
    setConnectionSheetOpen(true);
  }, [mode, advancedKind, dirty, testResult]);

  const cancelConnectionSheet = useCallback(
    (force = false) => {
      if (saving && !force) return;
      verifyAttemptRef.current += 1;
      const snap = sheetSnapshotRef.current;
      if (snap) {
        setMode(snap.mode);
        setAdvancedKind(snap.advancedKind);
        latestDraftRef.current = snap.draft;
        latestScopeRef.current = snap.draft.scope;
        setDraft(snap.draft);
        setDirty(snap.dirty);
        setTestResult(snap.testResult);
        sheetSnapshotRef.current = null;
      }
      setConnectionSheetOpen(false);
    },
    [saving]
  );

  useEffect(() => {
    if (
      connectionSheetOpen &&
      (!isActive || !isMobile || mobileSettingsSection !== "sync")
    ) {
      cancelConnectionSheet(true);
    }
  }, [connectionSheetOpen, isActive, isMobile, mobileSettingsSection, cancelConnectionSheet]);

  useEffect(() => {
    if (!isMobile || !connectionSheetOpen) return;
    const handleMobileBack = (e: Event) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!saving) {
        cancelConnectionSheet();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key !== "Escape") return;
      if (document.querySelector('[data-shortcut-recording="true"]')) return;
      const ws = useWorkspaceStore.getState();
      if (
        ws.confirmDialog ||
        ws.commandPaletteOpen ||
        useUpdaterStore.getState().modalOpen
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (!saving) {
        cancelConnectionSheet();
      }
    };
    window.addEventListener("uoffice:mobile-settings-back", handleMobileBack, true);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("uoffice:mobile-settings-back", handleMobileBack, true);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isMobile, connectionSheetOpen, saving, cancelConnectionSheet]);

  const effectiveProvider: SyncProviderKind =
    mode === "local_folder"
      ? "local_folder"
      : mode === "advanced" && advancedKind === "s3"
      ? "s3"
      : "webdav";

  const updateDraft = (patch: Partial<SyncDraft>) => {
    setDraft((prev) => ({ ...prev, ...patch }));
    setDirty(true);
    setTestResult(null);
  };

  const updateWebdav = (patch: Partial<WebDavSyncConfig>) => {
    setDraft((prev) => ({ ...prev, webdav: { ...prev.webdav, ...patch } }));
    setDirty(true);
    setTestResult(null);
  };

  const updateS3 = (patch: Partial<S3SyncConfig>) => {
    setDraft((prev) => ({ ...prev, s3: { ...prev.s3, ...patch } }));
    setDirty(true);
    setTestResult(null);
  };

  const updateLocalFolder = (patch: Partial<LocalFolderSyncConfig>) => {
    setDraft((prev) => ({ ...prev, localFolder: { ...prev.localFolder, ...patch } }));
    setDirty(true);
    setTestResult(null);
  };

  const handleChooseMode = (nextMode: SyncMode) => {
    setMode(nextMode);
    setTestResult(null);
    if (nextMode === "jianguoyun") {
      setWebdavPresetHint("jianguoyun");
      setDraft((prev) => ({
        ...prev,
        provider: "webdav",
        webdav: {
          ...prev.webdav,
          url: isJianguoyunUrl(prev.webdav.url)
            ? prev.webdav.url
            : JIANGUOYUN_DEFAULT_URL,
          remotePath: prev.webdav.remotePath.trim() || DEFAULT_REMOTE_PATH,
          concurrency: prev.webdav.concurrency || 2,
        },
      }));
    } else if (nextMode === "local_folder") {
      setDraft((prev) => ({ ...prev, provider: "local_folder" }));
    } else {
      setDraft((prev) => ({
        ...prev,
        provider: advancedKind === "s3" ? "s3" : "webdav",
      }));
    }
    setDirty(true);
  };

  const handleChooseAdvancedKind = (nextKind: AdvancedKind) => {
    setAdvancedKind(nextKind);
    setTestResult(null);
    setDraft((prev) => ({
      ...prev,
      provider: nextKind === "s3" ? "s3" : "webdav",
      webdav:
        nextKind === "webdav" && isJianguoyunUrl(prev.webdav.url)
          ? { ...prev.webdav, url: "" }
          : prev.webdav,
    }));
    setDirty(true);
  };

  const buildConfigInputFrom = (
    srcDraft: SyncDraft,
    srcMode: SyncMode,
    srcAdvancedKind: AdvancedKind,
    forceEnabled?: boolean
  ): SyncConfigInput => {
    const srcProvider: SyncProviderKind =
      srcMode === "local_folder"
        ? "local_folder"
        : srcMode === "advanced" && srcAdvancedKind === "s3"
        ? "s3"
        : "webdav";
    const webdavUrl =
      srcMode === "jianguoyun"
        ? srcDraft.webdav.url.trim() || JIANGUOYUN_DEFAULT_URL
        : srcDraft.webdav.url.trim();
    const remotePath = srcDraft.webdav.remotePath.trim() || DEFAULT_REMOTE_PATH;
    const concurrency = Math.max(1, Math.min(8, Math.round(srcDraft.webdav.concurrency || 2)));

    return {
      enabled: forceEnabled ?? srcDraft.enabled,
      provider: srcProvider,
      autoSync: srcDraft.autoSync,
      syncOnChange: srcDraft.syncOnChange,
      intervalMins: Math.max(1, Math.round(srcDraft.intervalMins || 15)),
      e2eeEnabled: srcDraft.e2eeEnabled,
      deviceName: srcDraft.deviceName.trim() || null,
      webdav: {
        url: webdavUrl,
        username: srcDraft.webdav.username.trim(),
        remotePath,
        concurrency,
      },
      s3: {
        endpoint: srcDraft.s3.endpoint.trim(),
        region: srcDraft.s3.region.trim() || "auto",
        bucket: srcDraft.s3.bucket.trim(),
        accessKeyId: srcDraft.s3.accessKeyId.trim(),
        prefix: srcDraft.s3.prefix.trim() || "universal-office/",
        forcePathStyle: srcDraft.s3.forcePathStyle,
      },
      localFolder: {
        path: srcDraft.localFolder.path.trim(),
        exportReadableMarkdown: srcDraft.localFolder.exportReadableMarkdown,
      },
      scope: srcDraft.scope,
      webdavPassword: srcDraft.clearWebdavPassword
        ? undefined
        : srcDraft.webdavPassword.trim() || undefined,
      clearWebdavPassword: srcDraft.clearWebdavPassword ? true : undefined,
      s3SecretKey: srcDraft.clearS3SecretKey
        ? undefined
        : srcDraft.s3SecretKey.trim() || undefined,
      clearS3SecretKey: srcDraft.clearS3SecretKey ? true : undefined,
      e2eePassphrase: srcDraft.clearE2eePassphrase
        ? undefined
        : srcDraft.e2eePassphrase.trim() || undefined,
      clearE2eePassphrase: srcDraft.clearE2eePassphrase ? true : undefined,
    };
  };

  const buildConfigInput = (
    forceEnabled?: boolean,
    scopeOverride?: SyncScopeConfig,
    policyOverride?: Partial<Pick<SyncDraft, "autoSync" | "syncOnChange" | "intervalMins">>
  ): SyncConfigInput => {
    const base = latestDraftRef.current;
    const merged: SyncDraft = {
      ...base,
      ...(policyOverride ?? {}),
      scope: scopeOverride ?? base.scope,
    };
    return buildConfigInputFrom(merged, mode, advancedKind, forceEnabled);
  };

  const hasSavedWebdavPwd = Boolean(config?.hasWebdavPassword) && !draft.clearWebdavPassword;
  const hasSavedS3Secret = Boolean(config?.hasS3Secret) && !draft.clearS3SecretKey;
  const hasSavedE2eePass = Boolean(config?.hasE2eePassphrase) && !draft.clearE2eePassphrase;

  const validateRequiredFields = (input: SyncConfigInput): string | null => {
    if (effectiveProvider === "webdav") {
      if (mode === "jianguoyun") {
        if (!input.webdav.username) return t("settings.sync.toastNeedJianguoyunEmail");
        if (!hasSavedWebdavPwd && !input.webdavPassword) {
          return t("settings.sync.toastNeedJianguoyunPass");
        }
      } else if (!input.webdav.url) {
        return t("settings.sync.toastNeedWebdavUrl");
      }
    } else if (effectiveProvider === "s3") {
      if (!input.s3.endpoint || !input.s3.bucket) {
        return t("settings.sync.toastNeedS3Fields");
      }
    } else if (effectiveProvider === "local_folder") {
      if (!input.localFolder.path) {
        return t("settings.sync.toastNeedLocalPath");
      }
    }

    if (input.e2eeEnabled && !hasSavedE2eePass && !input.e2eePassphrase) {
      return t("settings.sync.toastNeedE2eePass");
    }
    return null;
  };

  const handlePickLocalFolder = async () => {
    if (systemInfo.runtime === "browser") {
      addToast(t("settings.sync.toastBrowserPickUnsupported"), "info");
      return;
    }
    try {
      const picked = await tauriBridge.systemPickDirectory();
      if (picked) {
        updateLocalFolder({ path: picked });
      }
    } catch (err) {
      addToast(
        t("settings.sync.toastPickFailed", {
          reason: extractErrorMessage(err, t("common.unknownError")),
        }),
        "error"
      );
    }
  };

  const handleTestOnly = async () => {
    const input = buildConfigInput(true);
    const errMsg = validateRequiredFields(input);
    if (errMsg) {
      addToast(errMsg, "error");
      return;
    }
    setTestResult(null);
    const res = await testConnection(input);
    setTestResult(res);
    if (res.ok) {
      addToast(
        t("settings.sync.toastTestOk", { duration: formatDuration(res.latencyMs) }),
        "success"
      );
    } else {
      addToast(t("settings.sync.toastTestFail", { message: res.message }), "error");
    }
  };

  const handleVerifyAndSave = async (e?: React.FormEvent): Promise<boolean> => {
    e?.preventDefault();
    const input = buildConfigInput(true);
    const errMsg = validateRequiredFields(input);
    if (errMsg) {
      addToast(errMsg, "error");
      return false;
    }

    const attemptId = ++verifyAttemptRef.current;
    const wasEnabled = Boolean(config?.enabled && config.provider !== "none");
    setTestResult(null);
    const res = await testConnection(input);
    if (verifyAttemptRef.current !== attemptId) {
      return false;
    }
    setTestResult(res);
    if (!res.ok) {
      addToast(t("settings.sync.toastTestFail", { message: res.message }), "error");
      return false;
    }

    setSaving(true);
    try {
      const saved = await saveConfig(input);
      const nextDraft = buildDraftFromConfig(saved, defaultDeviceName);
      latestDraftRef.current = nextDraft;
      latestScopeRef.current = nextDraft.scope;
      setDraft(nextDraft);
      setDirty(false);
      sheetSnapshotRef.current = null;
      setConnectionSheetOpen(false);
      addToast(
        wasEnabled
          ? t("settings.sync.toastVerifyOkSaved")
          : t("settings.sync.toastVerifyOkEnabled"),
        "success"
      );
    } catch (err) {
      addToast(
        t("settings.sync.toastSaveFailed", {
          reason: extractErrorMessage(err, t("common.unknownError")),
        }),
        "error"
      );
      setSaving(false);
      return false;
    } finally {
      setSaving(false);
    }

    await syncNow(false);
    return true;
  };

  const handlePauseSync = async () => {
    const savedConfig = useSyncStore.getState().config ?? config;
    const savedInferred = inferModeFromConfig(savedConfig);
    const savedDraft = buildDraftFromConfig(savedConfig, defaultDeviceName);
    const pauseInput = buildConfigInputFrom(
      savedDraft,
      savedInferred.mode,
      savedInferred.advancedKind,
      false
    );
    setSaving(true);
    try {
      const saved = await saveConfig(pauseInput);
      const nextInferred = inferModeFromConfig(saved);
      const nextDraft = buildDraftFromConfig(saved, defaultDeviceName);
      latestDraftRef.current = nextDraft;
      latestScopeRef.current = nextDraft.scope;
      setMode(nextInferred.mode);
      setAdvancedKind(nextInferred.advancedKind);
      setDraft(nextDraft);
      setDirty(false);
      setTestResult(null);
      addToast(t("settings.sync.toastPaused"), "info");
    } catch (err) {
      addToast(
        t("settings.sync.toastSaveFailed", {
          reason: extractErrorMessage(err, t("common.unknownError")),
        }),
        "error"
      );
    } finally {
      setSaving(false);
    }
  };

  const isSavedActive = Boolean(config?.enabled && config.provider !== "none");
  const latestRun = status.lastResult ?? status.history[0] ?? null;
  const lastSyncFailed = Boolean(latestRun && !latestRun.ok);
  const recentHistory = useMemo(() => status.history.slice(0, 8), [status.history]);
  const needsVerifySave = !isSavedActive || dirty;
  const busy = testing || saving || loading || status.syncing;

  const installedBusinessApps = useMemo(
    () => plugins.filter((p) => p.installed && p.kind === "plugin"),
    [plugins]
  );

  const catalogById = useMemo(() => {
    const map = new Map<string, (typeof plugins)[number]>();
    for (const p of plugins) {
      map.set(p.id, p);
    }
    return map;
  }, [plugins]);

  const statsByPluginId = useMemo(() => {
    const map = new Map<string, SyncPluginStorageStat>();
    for (const stat of pluginStorageStats) {
      map.set(stat.pluginId, stat);
    }
    return map;
  }, [pluginStorageStats]);

  const totalSelectedAppBytes = useMemo(() => {
    let total = 0;
    for (const app of installedBusinessApps) {
      if (!isPluginDataSyncEnabled(draft.scope, app.id)) continue;
      total += statsByPluginId.get(app.id)?.totalBytes ?? 0;
    }
    return total;
  }, [installedBusinessApps, draft.scope, statsByPluginId]);

  const remoteOnlyPluginData = useMemo(() => {
    const installedIds = new Set(installedBusinessApps.map((p) => p.id));
    return (reconcileSummary?.remoteOnlyPluginData ?? []).filter(
      (item) => !installedIds.has(item.pluginId)
    );
  }, [reconcileSummary?.remoteOnlyPluginData, installedBusinessApps]);

  const updateScope = (updater: (prev: SyncScopeConfig) => SyncScopeConfig) => {
    const nextScope = updater(latestDraftRef.current.scope);
    const nextDraft: SyncDraft = { ...latestDraftRef.current, scope: nextScope };
    latestDraftRef.current = nextDraft;
    latestScopeRef.current = nextScope;
    setDraft(nextDraft);

    if (isSavedActive && !dirty && !connectionSheetOpen && config) {
      const seq = ++scopeSaveSeqRef.current;
      setScopeSaving(true);
      void saveConfig(buildConfigInputFrom(nextDraft, mode, advancedKind, true))
        .then(() => {
          if (scopeSaveSeqRef.current === seq) {
            setScopeSaving(false);
          }
        })
        .catch((err) => {
          if (scopeSaveSeqRef.current === seq) {
            setScopeSaving(false);
            const rollback = buildDraftFromConfig(
              useSyncStore.getState().config,
              defaultDeviceName
            );
            latestDraftRef.current = rollback;
            latestScopeRef.current = rollback.scope;
            setDraft(rollback);
          }
          addToast(
            t("settings.sync.toastSaveFailed", {
              reason: extractErrorMessage(err, t("common.unknownError")),
            }),
            "error"
          );
        });
    } else {
      setDirty(true);
    }
  };

  const handleSelectPresetApps = (preset: "cross" | "default") => {
    updateScope((prev) => {
      if (preset === "cross") {
        const nextEnabled = new Set<string>(prev.enabledPluginDataIds);
        const nextDisabled = new Set<string>(prev.disabledPluginDataIds);
        for (const app of installedBusinessApps) {
          const isLocalOnly = statsByPluginId.get(app.id)?.syncMode === "local_only";
          const isCross =
            !isLocalOnly &&
            (app.platforms.length === 0 || app.platforms.includes("android"));
          if (isCross) {
            nextEnabled.add(app.id);
            nextDisabled.delete(app.id);
          } else {
            nextEnabled.delete(app.id);
            nextDisabled.add(app.id);
          }
        }
        return {
          ...prev,
          enabledPluginDataIds: Array.from(nextEnabled),
          disabledPluginDataIds: Array.from(nextDisabled),
        };
      }

      const nextEnabled = new Set<string>(DEFAULT_CORE_PLUGIN_IDS);
      const nextDisabled = new Set<string>();
      for (const app of installedBusinessApps) {
        if (!isPluginDataSyncEnabled(DEFAULT_SYNC_SCOPE, app.id)) {
          nextDisabled.add(app.id);
        }
      }
      return {
        ...prev,
        enabledPluginDataIds: Array.from(nextEnabled),
        disabledPluginDataIds: Array.from(nextDisabled),
      };
    });
  };

  const handleInstallRemotePlugin = async (pluginId: string, displayName: string) => {
    if (installingRemoteId || reconciling) return;
    setInstallingRemoteId(pluginId);
    try {
      await installAndSyncRemotePlugin(pluginId);
      addToast(
        t("settings.sync.scopeInstallSuccessToast", { name: displayName }),
        "success"
      );
    } catch (err) {
      addToast(
        t("settings.sync.scopeInstallFailToast", {
          name: displayName,
          reason: extractErrorMessage(err, t("common.unknownError")),
        }),
        "error"
      );
    } finally {
      setInstallingRemoteId(null);
    }
  };

  const statusBadgeText = isSavedActive
    ? t("settings.sync.statusEnabled", {
        provider: providerShortLabel(config?.provider, config?.webdav?.url, t),
      })
    : t("settings.sync.statusDisabled");

  const statusToneClasses = status.syncing
    ? "bg-light-secondary-container/70 dark:bg-dark-secondary-container/70 border-office-blue/30 text-office-blue dark:text-dark-primary"
    : isSavedActive
    ? lastSyncFailed
      ? "bg-light-warning/10 dark:bg-dark-warning/15 border-light-warning/30 text-light-warning dark:text-dark-warning"
      : "bg-light-success/10 dark:bg-dark-success/15 border-light-success/30 text-light-success dark:text-dark-success"
    : "bg-light-surface-container-low dark:bg-dark-surface-container-low border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant";

  const statusDotClasses = status.syncing
    ? "bg-office-blue animate-pulse"
    : isSavedActive
    ? lastSyncFailed
      ? "bg-light-warning dark:bg-dark-warning"
      : "bg-light-success dark:bg-dark-success"
    : "bg-light-outline-variant dark:bg-dark-outline-variant";

  const intervalOptions = useMemo<Array<PillSelectOption<string>>>(() => {
    const list: Array<PillSelectOption<string>> = [];
    if (!INTERVAL_OPTIONS.includes(draft.intervalMins as (typeof INTERVAL_OPTIONS)[number])) {
      list.push({
        value: String(draft.intervalMins),
        label: t("settings.sync.intervalMinutes", { mins: draft.intervalMins }),
      });
    }
    for (const mins of INTERVAL_OPTIONS) {
      list.push({
        value: String(mins),
        label: t("settings.sync.intervalMinutes", { mins }),
      });
    }
    return list;
  }, [draft.intervalMins, t]);

  const s3HintText =
    s3PresetHint === "r2"
      ? t("settings.sync.hintR2")
      : s3PresetHint === "minio"
      ? t("settings.sync.hintMinio")
      : s3PresetHint === "oss"
      ? t("settings.sync.hintOss")
      : s3PresetHint === "aws"
      ? t("settings.sync.hintAws")
      : null;

  const is401ErrorMessage = (msg: string | null | undefined): boolean =>
    Boolean(msg && (msg.includes("401") || msg.toLowerCase().includes("unauthorized")));

  const showJianguoyunChecklist =
    mode === "jianguoyun" &&
    ((testResult && !testResult.ok && is401ErrorMessage(testResult.message)) ||
      (!testResult && is401ErrorMessage(lastError)));

  const advancedSummaryLabel = draft.e2eeEnabled
    ? `${t("settings.sync.advancedSectionTitle")} · ${t("settings.sync.advancedSectionBadgeE2ee")}`
    : t("settings.sync.advancedSectionTitle");

  const modeCardCls = (active: boolean, disabled = false) =>
    `p-3.5 rounded-xl border text-left transition-colors flex flex-col gap-1.5 ${
      disabled
        ? "opacity-55 cursor-not-allowed border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low/50 dark:bg-dark-surface-container-low/50"
        : active
        ? "border-office-blue bg-light-secondary-container/35 dark:bg-dark-secondary-container/30 dark:border-dark-primary"
        : "border-[#E2E2E2] dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low hover:border-office-blue/50 dark:hover:border-dark-primary/60"
    }`;

  const updateMobilePolicy = (
    patch: Partial<Pick<SyncDraft, "autoSync" | "syncOnChange" | "intervalMins">>
  ) => {
    const nextDraft: SyncDraft = { ...latestDraftRef.current, ...patch };
    latestDraftRef.current = nextDraft;
    setDraft(nextDraft);

    if (isSavedActive && !dirty && !connectionSheetOpen && config) {
      const seq = ++policySaveSeqRef.current;
      setPolicySaving(true);
      void saveConfig(buildConfigInputFrom(nextDraft, mode, advancedKind, true))
        .then(() => {
          if (policySaveSeqRef.current === seq) {
            setPolicySaving(false);
          }
        })
        .catch((err) => {
          if (policySaveSeqRef.current === seq) {
            setPolicySaving(false);
            const rollback = buildDraftFromConfig(
              useSyncStore.getState().config,
              defaultDeviceName
            );
            latestDraftRef.current = rollback;
            latestScopeRef.current = rollback.scope;
            setDraft(rollback);
          }
          addToast(
            t("settings.sync.toastSaveFailed", {
              reason: extractErrorMessage(err, t("common.unknownError")),
            }),
            "error"
          );
        });
    } else {
      setDirty(true);
      setTestResult(null);
    }
  };

  const handleRevertDraft = () => {
    if (!config) return;
    const inferred = inferModeFromConfig(config);
    setMode(inferred.mode);
    setAdvancedKind(inferred.advancedKind);
    setDraft(buildDraftFromConfig(config, defaultDeviceName));
    setDirty(false);
    setTestResult(null);
  };

  const heroProviderLabel = providerShortLabel(config?.provider, config?.webdav?.url, t);
  const heroErrorMsg = lastSyncFailed
    ? latestRun?.message || lastError
    : lastError;
  const heroHasError = Boolean(heroErrorMsg);
  const heroShow401Checklist =
    (mode === "jianguoyun" || isJianguoyunUrl(config?.webdav?.url)) &&
    is401ErrorMessage(heroErrorMsg);

  const heroSubtitle = useMemo(() => {
    if (!config) return "";
    if (config.provider === "webdav") {
      const acct = config.webdav.username.trim() || config.webdav.url.trim();
      const remote = config.webdav.remotePath.trim() || DEFAULT_REMOTE_PATH;
      return acct ? `${acct} · ${remote}` : remote;
    }
    if (config.provider === "s3") {
      const host = config.s3.endpoint.trim().replace(/^https?:\/\//, "");
      return [config.s3.bucket.trim(), host].filter(Boolean).join(" · ");
    }
    if (config.provider === "local_folder") {
      return config.localFolder.path.trim();
    }
    return "";
  }, [config]);

  const activeAppPreset = useMemo<"cross" | "default" | null>(() => {
    if (installedBusinessApps.length === 0) return null;
    const matchesCross = installedBusinessApps.every((app) => {
      const isCross = app.platforms.length === 0 || app.platforms.includes("android");
      return isPluginDataSyncEnabled(draft.scope, app.id) === isCross;
    });
    if (matchesCross) return "cross";
    const matchesDefault = installedBusinessApps.every(
      (app) =>
        isPluginDataSyncEnabled(draft.scope, app.id) ===
        isPluginDataSyncEnabled(DEFAULT_SYNC_SCOPE, app.id)
    );
    if (matchesDefault) return "default";
    return null;
  }, [installedBusinessApps, draft.scope]);

  const renderMobileConnectionFields = (inSheet: boolean) => {
    const showLocalFallback = !isAndroid && mode === "local_folder";

    return (
      <div className="flex flex-col gap-3">
        {/* 2-Way Segmented Control */}
        <div className="grid grid-cols-2 gap-1 p-1 rounded-[12px] bg-light-surface-container dark:bg-dark-surface-container">
          <button
            type="button"
            aria-pressed={mode === "jianguoyun"}
            onClick={() => handleChooseMode("jianguoyun")}
            className={`h-9 px-2 rounded-[9px] text-[13px] inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-all ${
              mode === "jianguoyun"
                ? "bg-[var(--uo-mobile-surface)] text-light-on-surface dark:text-dark-on-surface font-semibold shadow-[0_1px_3px_rgba(15,23,42,0.08)]"
                : "text-light-on-surface-variant dark:text-dark-on-surface-variant font-medium"
            }`}
          >
            <span>{t("settings.sync.mobileSegJianguoyun")}</span>
            <span className="text-[10px] leading-[14px] px-1.5 py-0.5 rounded-full bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-semibold">
              {t("settings.sync.modeRecommended")}
            </span>
          </button>
          <button
            type="button"
            aria-pressed={mode === "advanced"}
            onClick={() => handleChooseMode("advanced")}
            className={`h-9 px-2 rounded-[9px] text-[13px] inline-flex items-center justify-center whitespace-nowrap transition-all ${
              mode === "advanced"
                ? "bg-[var(--uo-mobile-surface)] text-light-on-surface dark:text-dark-on-surface font-semibold shadow-[0_1px_3px_rgba(15,23,42,0.08)]"
                : "text-light-on-surface-variant dark:text-dark-on-surface-variant font-medium"
            }`}
          >
            {t("settings.sync.mobileSegCustom")}
          </button>
        </div>

        {/* Jianguoyun Mode */}
        {mode === "jianguoyun" && (
          <div className="flex flex-col gap-3">
            {!inSheet && (
              <div className="flex flex-col gap-2">
                <button
                  type="button"
                  aria-expanded={mobileGuideOpen}
                  onClick={() => setMobileGuideOpen((v) => !v)}
                  className="w-full px-3 py-2.5 rounded-[10px] bg-light-secondary-container/80 dark:bg-dark-secondary-container/75 text-office-blue dark:text-dark-primary text-[12.5px] leading-[18px] font-medium flex items-center justify-between gap-2 text-left"
                >
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <Info className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{t("settings.sync.jianguoyunGuideTitle")}</span>
                  </span>
                  <ChevronRight
                    className={`w-3.5 h-3.5 shrink-0 transition-transform duration-150 ${
                      mobileGuideOpen ? "rotate-90" : ""
                    }`}
                  />
                </button>
                {mobileGuideOpen && (
                  <ol className="px-3 py-2.5 pl-7 rounded-[10px] bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[12px] leading-[19px] text-light-on-surface-variant dark:text-dark-on-surface-variant list-decimal space-y-1">
                    <li>{t("settings.sync.jianguoyunGuideStep1")}</li>
                    <li>{t("settings.sync.jianguoyunGuideStep2")}</li>
                    <li>{t("settings.sync.jianguoyunGuideStep3")}</li>
                  </ol>
                )}
              </div>
            )}

            <div className="flex flex-col gap-1.5">
              <label className={MOBILE_FIELD_LABEL_CLS}>
                {t("settings.sync.jianguoyunEmailLabel")}
              </label>
              <input
                type="email"
                autoComplete="username"
                value={draft.webdav.username}
                onChange={(e) => updateWebdav({ username: e.target.value })}
                placeholder="name@example.com"
                className={MOBILE_INPUT_BASE}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className={MOBILE_FIELD_LABEL_CLS}>
                  {t("settings.sync.jianguoyunAppPassLabel")}
                </label>
                {hasSavedWebdavPwd && <SavedBadge label={t("settings.sync.keychainSaved")} />}
                {draft.clearWebdavPassword && (
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-light-warning/15 text-light-warning dark:text-dark-warning whitespace-nowrap shrink-0">
                    {t("settings.sync.willClearOnSave")}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <div className="relative flex-1 min-w-0">
                  <input
                    type={showWebdavPassword ? "text" : "password"}
                    autoComplete="current-password"
                    value={draft.webdavPassword}
                    onChange={(e) =>
                      updateDraft({
                        webdavPassword: e.target.value,
                        clearWebdavPassword: false,
                      })
                    }
                    placeholder={
                      hasSavedWebdavPwd
                        ? t("settings.sync.passPlaceholderSaved")
                        : t("settings.sync.jianguoyunAppPassPlaceholder")
                    }
                    className={`${MOBILE_INPUT_MONO} pr-10`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowWebdavPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    aria-label={
                      showWebdavPassword
                        ? t("settings.sync.hidePassword")
                        : t("settings.sync.showPassword")
                    }
                  >
                    {showWebdavPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
                {config?.hasWebdavPassword && (
                  <button
                    type="button"
                    title={
                      draft.clearWebdavPassword
                        ? t("settings.sync.undoClearPass")
                        : t("settings.sync.clearPass")
                    }
                    onClick={() =>
                      updateDraft({
                        clearWebdavPassword: !draft.clearWebdavPassword,
                        webdavPassword: "",
                      })
                    }
                    className={MOBILE_ICON_BTN_CLS}
                  >
                    {draft.clearWebdavPassword ? (
                      <Undo2 className="w-4 h-4" />
                    ) : (
                      <Trash2 className="w-4 h-4" />
                    )}
                  </button>
                )}
              </div>
            </div>

            {inSheet && (
              <div className="flex flex-col gap-1.5">
                <label className={MOBILE_FIELD_LABEL_CLS}>
                  {t("settings.sync.remotePathLabel")}
                </label>
                <input
                  type="text"
                  value={draft.webdav.remotePath}
                  onChange={(e) => updateWebdav({ remotePath: e.target.value })}
                  placeholder={DEFAULT_REMOTE_PATH}
                  className={MOBILE_INPUT_MONO}
                />
              </div>
            )}
          </div>
        )}

        {/* Custom WebDAV / S3 Mode */}
        {mode === "advanced" && (
          <div className="flex flex-col gap-3">
            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                aria-pressed={advancedKind === "webdav"}
                onClick={() => handleChooseAdvancedKind("webdav")}
                className={`h-8 px-2.5 rounded-[9px] border text-[12.5px] font-medium whitespace-nowrap transition-colors ${
                  advancedKind === "webdav"
                    ? "border-office-blue/35 dark:border-dark-primary/40 bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-semibold"
                    : "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant"
                }`}
              >
                {t("settings.sync.mobileSubTabWebdav")}
              </button>
              <button
                type="button"
                aria-pressed={advancedKind === "s3"}
                onClick={() => handleChooseAdvancedKind("s3")}
                className={`h-8 px-2.5 rounded-[9px] border text-[12.5px] font-medium whitespace-nowrap transition-colors ${
                  advancedKind === "s3"
                    ? "border-office-blue/35 dark:border-dark-primary/40 bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-semibold"
                    : "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant"
                }`}
              >
                {t("settings.sync.mobileSubTabS3")}
              </button>
            </div>

            {advancedKind === "webdav" && (
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      updateWebdav({
                        url: "http://192.168.1.100:5005/",
                        remotePath: DEFAULT_REMOTE_PATH,
                        concurrency: 4,
                      });
                      setWebdavPresetHint("nas");
                    }}
                    className={`h-7 px-2.5 rounded-full border text-[11.5px] font-medium whitespace-nowrap transition-colors ${
                      webdavPresetHint === "nas"
                        ? "border-office-blue/40 dark:border-dark-primary/45 bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                        : "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    }`}
                  >
                    {t("settings.sync.presetNas")}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      updateWebdav({
                        url: "https://your-host/dav/",
                        remotePath: DEFAULT_REMOTE_PATH,
                        concurrency: 4,
                      });
                      setWebdavPresetHint("alist");
                    }}
                    className={`h-7 px-2.5 rounded-full border text-[11.5px] font-medium whitespace-nowrap transition-colors ${
                      webdavPresetHint === "alist"
                        ? "border-office-blue/40 dark:border-dark-primary/45 bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                        : "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    }`}
                  >
                    {t("settings.sync.presetAlist")}
                  </button>
                </div>

                {webdavPresetHint === "nas" && (
                  <div className="px-3 py-2 rounded-[10px] bg-light-surface-container-low dark:bg-dark-surface-container-low text-[12px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant flex items-start gap-1.5">
                    <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{t("settings.sync.hintNas")}</span>
                  </div>
                )}
                {webdavPresetHint === "alist" && (
                  <div className="px-3 py-2 rounded-[10px] bg-light-surface-container-low dark:bg-dark-surface-container-low text-[12px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant flex items-start gap-1.5">
                    <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{t("settings.sync.hintAlist")}</span>
                  </div>
                )}

                <div className="flex flex-col gap-1.5">
                  <label className={MOBILE_FIELD_LABEL_CLS}>
                    {t("settings.sync.webdavUrlLabel")}
                  </label>
                  <input
                    type="text"
                    value={draft.webdav.url}
                    onChange={(e) => updateWebdav({ url: e.target.value })}
                    placeholder="https://your-host/dav/"
                    className={MOBILE_INPUT_MONO}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className={MOBILE_FIELD_LABEL_CLS}>
                    {t("settings.sync.webdavUserLabel")}
                  </label>
                  <input
                    type="text"
                    value={draft.webdav.username}
                    onChange={(e) => updateWebdav({ username: e.target.value })}
                    placeholder="name@example.com"
                    className={MOBILE_INPUT_BASE}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className={MOBILE_FIELD_LABEL_CLS}>
                      {t("settings.sync.webdavPassLabel")}
                    </label>
                    {hasSavedWebdavPwd && <SavedBadge label={t("settings.sync.keychainSaved")} />}
                    {draft.clearWebdavPassword && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-light-warning/15 text-light-warning dark:text-dark-warning whitespace-nowrap shrink-0">
                        {t("settings.sync.willClearOnSave")}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1 min-w-0">
                      <input
                        type={showWebdavPassword ? "text" : "password"}
                        value={draft.webdavPassword}
                        onChange={(e) =>
                          updateDraft({
                            webdavPassword: e.target.value,
                            clearWebdavPassword: false,
                          })
                        }
                        placeholder={
                          hasSavedWebdavPwd
                            ? t("settings.sync.passPlaceholderSaved")
                            : t("settings.sync.passPlaceholderNew")
                        }
                        className={`${MOBILE_INPUT_MONO} pr-10`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowWebdavPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-light-on-surface-variant dark:text-dark-on-surface-variant"
                        aria-label={
                          showWebdavPassword
                            ? t("settings.sync.hidePassword")
                            : t("settings.sync.showPassword")
                        }
                      >
                        {showWebdavPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    {config?.hasWebdavPassword && (
                      <button
                        type="button"
                        title={
                          draft.clearWebdavPassword
                            ? t("settings.sync.undoClearPass")
                            : t("settings.sync.clearPass")
                        }
                        onClick={() =>
                          updateDraft({
                            clearWebdavPassword: !draft.clearWebdavPassword,
                            webdavPassword: "",
                          })
                        }
                        className={MOBILE_ICON_BTN_CLS}
                      >
                        {draft.clearWebdavPassword ? (
                          <Undo2 className="w-4 h-4" />
                        ) : (
                          <Trash2 className="w-4 h-4" />
                        )}
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-[minmax(0,1fr)_88px] gap-2.5">
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <label className={MOBILE_FIELD_LABEL_CLS}>
                      {t("settings.sync.remotePathLabel")}
                    </label>
                    <input
                      type="text"
                      value={draft.webdav.remotePath}
                      onChange={(e) => updateWebdav({ remotePath: e.target.value })}
                      placeholder={DEFAULT_REMOTE_PATH}
                      className={MOBILE_INPUT_MONO}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5">
                    <label className={`${MOBILE_FIELD_LABEL_CLS} truncate`}>
                      {t("settings.sync.concurrencyLabel")}
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={8}
                      value={draft.webdav.concurrency}
                      onChange={(e) => {
                        const num = Number.parseInt(e.target.value, 10);
                        updateWebdav({
                          concurrency: Number.isFinite(num)
                            ? Math.max(1, Math.min(8, num))
                            : 2,
                        });
                      }}
                      className={MOBILE_INPUT_MONO}
                    />
                  </div>
                </div>
              </div>
            )}

            {advancedKind === "s3" && (
              <div className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      {
                        id: "r2",
                        label: t("settings.sync.presetR2"),
                        patch: {
                          endpoint: "https://<ACCOUNT_ID>.r2.cloudflarestorage.com",
                          region: "auto",
                          forcePathStyle: true,
                        },
                      },
                      {
                        id: "minio",
                        label: t("settings.sync.presetMinio"),
                        patch: {
                          endpoint: "http://127.0.0.1:9000",
                          region: "us-east-1",
                          forcePathStyle: true,
                        },
                      },
                      {
                        id: "oss",
                        label: t("settings.sync.presetOss"),
                        patch: {
                          endpoint: "https://oss-cn-hangzhou.aliyuncs.com",
                          region: "cn-hangzhou",
                          forcePathStyle: false,
                        },
                      },
                      {
                        id: "aws",
                        label: t("settings.sync.presetAws"),
                        patch: {
                          endpoint: "https://s3.amazonaws.com",
                          region: "us-east-1",
                          forcePathStyle: false,
                        },
                      },
                    ] as const
                  ).map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => {
                        updateS3(preset.patch);
                        setS3PresetHint(preset.id);
                      }}
                      className={`h-7 px-2.5 rounded-full border text-[11.5px] font-medium whitespace-nowrap transition-colors ${
                        s3PresetHint === preset.id
                          ? "border-office-blue/40 dark:border-dark-primary/45 bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                          : "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                {s3HintText && (
                  <div className="px-3 py-2 rounded-[10px] bg-light-secondary-container/60 dark:bg-dark-secondary-container/50 text-[12px] leading-[18px] text-light-on-surface dark:text-dark-on-surface flex items-start gap-1.5">
                    <Info className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0 mt-0.5" />
                    <span>{s3HintText}</span>
                  </div>
                )}

                <div className="flex flex-col gap-1.5">
                  <label className={MOBILE_FIELD_LABEL_CLS}>
                    {t("settings.sync.s3EndpointLabel")}
                  </label>
                  <input
                    type="text"
                    value={draft.s3.endpoint}
                    onChange={(e) => updateS3({ endpoint: e.target.value })}
                    placeholder="https://<ACCOUNT_ID>.r2.cloudflarestorage.com"
                    className={MOBILE_INPUT_MONO}
                  />
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <label className={MOBILE_FIELD_LABEL_CLS}>
                      {t("settings.sync.s3BucketLabel")}
                    </label>
                    <input
                      type="text"
                      value={draft.s3.bucket}
                      onChange={(e) => updateS3({ bucket: e.target.value })}
                      placeholder="my-office-sync"
                      className={MOBILE_INPUT_MONO}
                    />
                  </div>
                  <div className="flex flex-col gap-1.5 min-w-0">
                    <label className={MOBILE_FIELD_LABEL_CLS}>
                      {t("settings.sync.s3RegionLabel")}
                    </label>
                    <input
                      type="text"
                      value={draft.s3.region}
                      onChange={(e) => updateS3({ region: e.target.value })}
                      placeholder="auto"
                      className={MOBILE_INPUT_MONO}
                    />
                  </div>
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className={MOBILE_FIELD_LABEL_CLS}>
                    {t("settings.sync.s3PrefixLabel")}
                  </label>
                  <input
                    type="text"
                    value={draft.s3.prefix}
                    onChange={(e) => updateS3({ prefix: e.target.value })}
                    placeholder="universal-office/"
                    className={MOBILE_INPUT_MONO}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <label className={MOBILE_FIELD_LABEL_CLS}>
                    {t("settings.sync.s3AccessKeyLabel")}
                  </label>
                  <input
                    type="text"
                    value={draft.s3.accessKeyId}
                    onChange={(e) => updateS3({ accessKeyId: e.target.value })}
                    placeholder="AKIA..."
                    className={MOBILE_INPUT_MONO}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className={MOBILE_FIELD_LABEL_CLS}>
                      {t("settings.sync.s3SecretLabel")}
                    </label>
                    {hasSavedS3Secret && <SavedBadge label={t("settings.sync.keychainSaved")} />}
                    {draft.clearS3SecretKey && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-light-warning/15 text-light-warning dark:text-dark-warning whitespace-nowrap shrink-0">
                        {t("settings.sync.willClearOnSave")}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1 min-w-0">
                      <input
                        type={showS3Secret ? "text" : "password"}
                        value={draft.s3SecretKey}
                        onChange={(e) =>
                          updateDraft({
                            s3SecretKey: e.target.value,
                            clearS3SecretKey: false,
                          })
                        }
                        placeholder={
                          hasSavedS3Secret
                            ? t("settings.sync.passPlaceholderSaved")
                            : t("settings.sync.s3SecretPlaceholderNew")
                        }
                        className={`${MOBILE_INPUT_MONO} pr-10`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowS3Secret((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-light-on-surface-variant dark:text-dark-on-surface-variant"
                        aria-label={
                          showS3Secret
                            ? t("settings.sync.hideSecret")
                            : t("settings.sync.showSecret")
                        }
                      >
                        {showS3Secret ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    {config?.hasS3Secret && (
                      <button
                        type="button"
                        title={
                          draft.clearS3SecretKey
                            ? t("settings.sync.undoClearSecret")
                            : t("settings.sync.clearSecret")
                        }
                        onClick={() =>
                          updateDraft({
                            clearS3SecretKey: !draft.clearS3SecretKey,
                            s3SecretKey: "",
                          })
                        }
                        className={MOBILE_ICON_BTN_CLS}
                      >
                        {draft.clearS3SecretKey ? (
                          <Undo2 className="w-4 h-4" />
                        ) : (
                          <Trash2 className="w-4 h-4" />
                        )}
                      </button>
                    )}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3 pt-1">
                  <span className="text-[12.5px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {t("settings.sync.s3PathStyleLabel")}
                  </span>
                  <SettingsToggle
                    checked={draft.s3.forcePathStyle}
                    onChange={(next) => updateS3({ forcePathStyle: next })}
                    ariaLabel={t("settings.sync.s3PathStyleLabel")}
                  />
                </div>
              </div>
            )}
          </div>
        )}

        {/* Narrow-desktop fallback when local_folder was already active */}
        {showLocalFallback && (
          <div className="flex flex-col gap-2.5">
            <div className="flex flex-col gap-1.5">
              <label className={MOBILE_FIELD_LABEL_CLS}>{t("settings.sync.localPathLabel")}</label>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={draft.localFolder.path}
                  onChange={(e) => updateLocalFolder({ path: e.target.value })}
                  placeholder={t("settings.sync.localPathPlaceholder")}
                  className={`${MOBILE_INPUT_MONO} flex-1 min-w-0`}
                />
                <button
                  type="button"
                  onClick={() => void handlePickLocalFolder()}
                  className="h-[42px] px-3 rounded-[11px] border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface text-[12.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  <FolderOpen className="w-3.5 h-3.5" />
                  <span>{t("settings.sync.pickFolderBtn")}</span>
                </button>
              </div>
            </div>
            <div className="flex items-center justify-between gap-3">
              <span className="text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {t("settings.sync.exportMdLabel")}
              </span>
              <SettingsToggle
                checked={draft.localFolder.exportReadableMarkdown}
                onChange={(next) => updateLocalFolder({ exportReadableMarkdown: next })}
                ariaLabel={t("settings.sync.exportMdLabel")}
              />
            </div>
          </div>
        )}

        {isAndroid && mode === "local_folder" && (
          <div className="px-3 py-2.5 rounded-[10px] bg-light-surface-container-low dark:bg-dark-surface-container-low text-[12px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant flex items-start gap-2">
            <Info className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <span>{t("settings.sync.localFolderAndroidHint")}</span>
          </div>
        )}
      </div>
    );
  };

  const renderMobileInlineTestResult = () => {
    if (!testResult) return null;
    return (
      <div
        className={`px-3 py-2.5 rounded-[12px] border text-[12.5px] leading-[18px] flex items-start justify-between gap-2 ${
          testResult.ok
            ? "bg-light-success/10 dark:bg-dark-success/15 border-light-success/30 text-light-success dark:text-dark-success"
            : "bg-light-error/10 dark:bg-dark-error/15 border-light-error/30 text-light-error dark:text-dark-error"
        }`}
      >
        <div className="flex items-start gap-2 min-w-0 flex-1">
          {testResult.ok ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <div className="min-w-0 flex-1 break-words">
            <span className="font-semibold">
              {testResult.ok ? t("settings.sync.testOk") : t("settings.sync.testFail")}
            </span>
            {testResult.latencyMs > 0 && (
              <span className="ml-1.5 font-mono text-[11.5px] opacity-85">
                ({formatDuration(testResult.latencyMs)})
              </span>
            )}
            <span className="ml-1">{testResult.message}</span>
            {showJianguoyunChecklist && <JianguoyunChecklist t={t} />}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setTestResult(null)}
          className="opacity-70 hover:opacity-100 shrink-0 mt-0.5"
          aria-label={t("settings.sync.closeTestResultAria")}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>
    );
  };

  if (isMobile) {
    return (
      <div className="bg-transparent -mx-1.5 -mt-2.5 flex flex-col">
        {/* ========== TOP CARD: ACTIVE HERO vs FIRST-TIME SETUP ========== */}
        {isSavedActive ? (
          <>
            <div className="uo-mobile-inset-card p-4 flex flex-col gap-3.5">
              {/* Hero Header */}
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`w-11 h-11 rounded-[14px] flex items-center justify-center shrink-0 ${
                    heroHasError
                      ? "bg-light-error/10 dark:bg-dark-error/15 text-light-error dark:text-dark-error"
                      : "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                  }`}
                >
                  {config?.provider === "s3" ? (
                    <Server className="w-5 h-5" />
                  ) : config?.provider === "local_folder" ? (
                    <FolderOpen className="w-5 h-5" />
                  ) : (
                    <Cloud className="w-5 h-5" />
                  )}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span
                      className={`w-2 h-2 rounded-full shrink-0 ${
                        status.syncing
                          ? "bg-office-blue dark:bg-dark-primary animate-pulse"
                          : heroHasError
                          ? "bg-light-error dark:bg-dark-error"
                          : "bg-light-success dark:bg-dark-success"
                      }`}
                    />
                    <span className="text-[15.5px] leading-[21px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                      {status.syncing
                        ? t("settings.sync.mobileHeroSyncing", {
                            provider: heroProviderLabel,
                          })
                        : heroHasError
                        ? t("settings.sync.mobileHeroError", {
                            provider: heroProviderLabel,
                          })
                        : t("settings.sync.mobileHeroOk", {
                            provider: heroProviderLabel,
                          })}
                    </span>
                    {config?.e2eeEnabled && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-semibold bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary whitespace-nowrap shrink-0">
                        <Lock className="w-2.5 h-2.5 shrink-0" />
                        <span>{t("settings.sync.e2eeBadge")}</span>
                      </span>
                    )}
                  </div>
                  {heroSubtitle && (
                    <div className="mt-0.5 text-[12.5px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                      {heroSubtitle}
                    </div>
                  )}
                </div>
              </div>

              {/* Inline Error Alert + 401 Checklist */}
              {heroHasError && (
                <div className="rounded-[12px] px-3 py-2.5 bg-light-error/10 dark:bg-dark-error/15 border border-light-error/25 dark:border-dark-error/30 text-light-error dark:text-dark-error text-[12.5px] leading-[18px] break-words">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span className="min-w-0 flex-1 font-medium">{heroErrorMsg}</span>
                  </div>
                  {heroShow401Checklist && <JianguoyunChecklist t={t} />}
                </div>
              )}

              {/* Compact Stats Strip */}
              {!heroHasError && (
                <div className="rounded-[11px] px-3 py-2 bg-light-surface-container-low dark:bg-dark-surface-container-low flex items-center justify-between gap-2 text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
                  <span
                    title={formatAbsoluteTime(status.lastSyncAt ?? latestRun?.timestamp)}
                    className="truncate"
                  >
                    {t("settings.sync.lastSyncLabel", {
                      time: formatRelativeTime(status.lastSyncAt ?? latestRun?.timestamp, t),
                    })}
                  </span>
                  {latestRun && latestRun.ok && (
                    <span className="font-mono text-[11.5px] text-light-on-surface dark:text-dark-on-surface shrink-0 whitespace-nowrap">
                      {formatCompactRunSummary(latestRun)}
                    </span>
                  )}
                </div>
              )}

              {/* Primary Action Row */}
              <div className="grid grid-cols-[minmax(0,1fr)_auto] gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void syncNow(false)}
                  className="h-10 px-3.5 rounded-[12px] bg-office-blue text-white text-[13.5px] font-semibold inline-flex items-center justify-center gap-1.5 whitespace-nowrap active:scale-[0.98] transition disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-4 h-4 shrink-0 ${status.syncing ? "animate-spin" : ""}`}
                  />
                  <span className="truncate">
                    {status.syncing
                      ? t("settings.sync.syncing")
                      : heroHasError
                      ? t("settings.sync.mobileRetrySyncBtn")
                      : t("settings.sync.syncNowBtn")}
                  </span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={openConnectionSheet}
                  className="h-10 px-3.5 rounded-[12px] border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface text-[13px] font-medium inline-flex items-center justify-center whitespace-nowrap shrink-0 active:bg-light-surface-container dark:active:bg-dark-surface-container transition-colors disabled:opacity-50"
                >
                  {t("settings.sync.mobileEditConnBtn")}
                </button>
              </div>

              {/* Quiet Device Name + Pause Sync Footer */}
              <div className="flex items-center justify-between gap-2 pt-0.5 border-t border-light-outline-variant/80 dark:border-dark-outline-variant/80 text-[12px]">
                <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                  {config?.deviceName || defaultDeviceName}
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handlePauseSync()}
                  className="py-0.5 text-[12px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-error dark:hover:text-dark-error active:text-light-error whitespace-nowrap shrink-0 transition-colors disabled:opacity-45"
                >
                  {t("settings.sync.pauseSyncBtn")}
                </button>
              </div>
            </div>

            {/* Compact Mobile Reconcile Banner */}
            <SyncReconcileBanner />
          </>
        ) : (
          <form
            onSubmit={(e) => {
              void handleVerifyAndSave(e);
            }}
            className="uo-mobile-inset-card p-3.5 flex flex-col gap-3"
          >
            <div>
              <div className="text-[15px] leading-[21px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                {t("settings.sync.mobileSetupTitle")}
              </div>
              <div className="mt-0.5 text-[12px] leading-[17px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {t("settings.sync.mobileSetupDesc")}
              </div>
            </div>

            {renderMobileConnectionFields(false)}

            <button
              type="submit"
              disabled={busy || (isAndroid && mode === "local_folder")}
              className="mt-0.5 h-[42px] w-full px-4 rounded-[12px] bg-office-blue text-white text-[14px] font-semibold inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition disabled:opacity-50"
            >
              {testing || saving ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <PlugZap className="w-4 h-4 shrink-0" />
              )}
              <span>
                {testing || saving
                  ? t("settings.sync.verifying")
                  : t("settings.sync.verifyAndEnableBtn")}
              </span>
            </button>

            {renderMobileInlineTestResult()}

            {!testResult && lastError && (
              <div className="px-3 py-2.5 rounded-[12px] border border-light-error/30 bg-light-error/10 dark:bg-dark-error/15 text-[12.5px] leading-[18px] text-light-error dark:text-dark-error flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="min-w-0 flex-1 break-words">
                  <div>{lastError}</div>
                  {showJianguoyunChecklist && <JianguoyunChecklist t={t} />}
                </div>
              </div>
            )}

            <div className="text-[11.5px] leading-[16px] text-light-on-surface-variant/80 dark:text-dark-on-surface-variant/80 text-center pt-0.5">
              {t("settings.sync.mobileDesktopOnlyLocalNote")}
            </div>
          </form>
        )}

        {/* ========== SECTION 1: WORKSPACE ENVIRONMENT ========== */}
        <div className="flex items-center justify-between gap-2 px-1.5 pt-5 pb-2">
          <span className="text-[12px] font-semibold text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {t("settings.sync.mobileEnvHeading")}
          </span>
          <span className="text-[11.5px] text-light-on-surface-variant/80 dark:text-dark-on-surface-variant/80 inline-flex items-center gap-1">
            {scopeSaving ? (
              <>
                <Loader2 className="w-3 h-3 animate-spin" />
                <span>{t("settings.sync.scopeSaving")}</span>
              </>
            ) : (
              <span>{t("settings.sync.mobileEnvMeta")}</span>
            )}
          </span>
        </div>

        <div className="uo-mobile-inset-card overflow-hidden divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
          <div className="px-3.5 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-[14px] leading-[20px] font-medium text-light-on-surface dark:text-dark-on-surface">
                {t("settings.sync.scopeExtTitle")}
              </div>
              <div className="mt-0.5 text-[12px] leading-[17px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {t("settings.sync.scopeExtDesc")}
              </div>
            </div>
            <SettingsToggle
              checked={draft.scope.workspaceExtensions}
              onChange={(next) =>
                updateScope((s) => ({ ...s, workspaceExtensions: next }))
              }
              ariaLabel={t("settings.sync.scopeExtTitle")}
            />
          </div>

          <div className="px-3.5 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-[14px] leading-[20px] font-medium text-light-on-surface dark:text-dark-on-surface">
                {t("settings.sync.scopeAppearanceTitle")}
              </div>
              <div className="mt-0.5 text-[12px] leading-[17px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {t("settings.sync.scopeAppearanceDesc")}
              </div>
            </div>
            <SettingsToggle
              checked={draft.scope.workspaceAppearance}
              onChange={(next) =>
                updateScope((s) => ({ ...s, workspaceAppearance: next }))
              }
              ariaLabel={t("settings.sync.scopeAppearanceTitle")}
            />
          </div>

          <div className="px-3.5 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-[14px] leading-[20px] font-medium text-light-on-surface dark:text-dark-on-surface">
                {t("settings.sync.scopeShortcutsTitle")}
              </div>
              <div className="mt-0.5 text-[12px] leading-[17px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {t("settings.sync.scopeShortcutsDesc")}
              </div>
            </div>
            <SettingsToggle
              checked={draft.scope.workspaceShortcuts}
              onChange={(next) =>
                updateScope((s) => ({ ...s, workspaceShortcuts: next }))
              }
              ariaLabel={t("settings.sync.scopeShortcutsTitle")}
            />
          </div>

          {/* AI Providers + Indented E2EE-Gated API Key Sub-box */}
          <div className="flex flex-col">
            <div className="px-3.5 py-3 flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-[14px] leading-[20px] font-medium text-light-on-surface dark:text-dark-on-surface">
                  {t("settings.sync.scopeAiProvidersTitle")}
                </div>
                <div className="mt-0.5 text-[12px] leading-[17px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {t("settings.sync.scopeAiProvidersDesc")}
                </div>
              </div>
              <SettingsToggle
                checked={draft.scope.aiProviders}
                onChange={(next) =>
                  updateScope((s) => ({ ...s, aiProviders: next }))
                }
                ariaLabel={t("settings.sync.scopeAiProvidersTitle")}
              />
            </div>

            <div className="mx-3.5 mb-3 px-3 py-2.5 rounded-[12px] bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[13px] leading-[18px] font-medium text-light-on-surface dark:text-dark-on-surface">
                    {t("settings.sync.scopeAiSecretsTitle")}
                  </span>
                  {draft.e2eeEnabled ? (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-semibold bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary inline-flex items-center gap-0.5 whitespace-nowrap shrink-0">
                      <ShieldCheck className="w-2.5 h-2.5 shrink-0" />
                      <span>{t("settings.sync.scopeAiSecretsE2eeReady")}</span>
                    </span>
                  ) : (
                    <span className="px-1.5 py-0.5 rounded-full text-[10px] font-medium bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant inline-flex items-center gap-0.5 whitespace-nowrap shrink-0">
                      <Lock className="w-2.5 h-2.5 shrink-0" />
                      <span>{t("settings.sync.scopeAiSecretsNeedE2ee")}</span>
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-[11.5px] leading-[16px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {draft.e2eeEnabled
                    ? t("settings.sync.scopeAiSecretsActiveDesc")
                    : draft.scope.aiSecretsE2ee
                    ? t("settings.sync.scopeAiSecretsLockedPresetDesc")
                    : t("settings.sync.scopeAiSecretsLockedOffDesc")}
                </div>
              </div>
              <SettingsToggle
                checked={
                  draft.e2eeEnabled &&
                  draft.scope.aiProviders &&
                  draft.scope.aiSecretsE2ee
                }
                disabled={!draft.e2eeEnabled}
                onChange={(next) =>
                  updateScope((s) => ({
                    ...s,
                    aiSecretsE2ee: next,
                    aiProviders: next ? true : s.aiProviders,
                  }))
                }
                ariaLabel={t("settings.sync.scopeAiSecretsTitle")}
              />
            </div>
          </div>
        </div>

        {/* ========== SECTION 2: PER-APP DATA SYNC ========== */}
        <div className="flex items-center justify-between gap-2 px-1.5 pt-5 pb-2">
          <span className="text-[12px] font-semibold text-light-on-surface-variant dark:text-dark-on-surface-variant truncate tabular-nums">
            {t("settings.sync.mobileAppsHeading")} · {formatBytes(totalSelectedAppBytes)}
          </span>
          <div className="inline-flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => handleSelectPresetApps("cross")}
              className={`px-2.5 py-1 rounded-full border text-[11px] font-medium whitespace-nowrap transition-colors ${
                activeAppPreset === "cross"
                  ? "border-office-blue/35 dark:border-dark-primary/40 bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-semibold"
                  : "border-light-outline-variant dark:border-dark-outline-variant bg-[var(--uo-mobile-surface)] text-light-on-surface-variant dark:text-dark-on-surface-variant"
              }`}
            >
              {t("settings.sync.mobilePresetCrossShort")}
            </button>
            <button
              type="button"
              onClick={() => handleSelectPresetApps("default")}
              className={`px-2.5 py-1 rounded-full border text-[11px] font-medium whitespace-nowrap transition-colors ${
                activeAppPreset === "default"
                  ? "border-office-blue/35 dark:border-dark-primary/40 bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-semibold"
                  : "border-light-outline-variant dark:border-dark-outline-variant bg-[var(--uo-mobile-surface)] text-light-on-surface-variant dark:text-dark-on-surface-variant"
              }`}
            >
              {t("settings.sync.mobilePresetDefaultShort")}
            </button>
          </div>
        </div>

        <div className="uo-mobile-inset-card overflow-hidden divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
          {installedBusinessApps.length === 0 ? (
            <div className="px-3.5 py-4 text-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {t("settings.sync.scopeEmptyApps")}
            </div>
          ) : (
            installedBusinessApps.map((app) => {
              const stat = statsByPluginId.get(app.id);
              const isLocalOnly = stat?.syncMode === "local_only";
              const enabled = !isLocalOnly && isPluginDataSyncEnabled(draft.scope, app.id);
              const isDesktopOnly =
                app.platforms.length > 0 && !app.platforms.includes("android");
              const isFineGrained = stat
                ? stat.syncMode === "fine_grained"
                : app.id === "com.uoffice.notes" ||
                  app.id === "com.uoffice.ledger" ||
                  app.id === "com.uoffice.official-doc";
              const displayName =
                locale === "en-US" && app.nameEn ? app.nameEn : app.name;
              const modeLabel = isLocalOnly
                ? t("settings.sync.scopeModeLocalOnly")
                : isFineGrained
                ? t("settings.sync.scopeModeFine")
                : t("settings.sync.scopeModeGeneric");

              return (
                <div
                  key={app.id}
                  className={`px-3.5 py-3 flex items-center justify-between gap-3 ${
                    isAndroid && isDesktopOnly ? "opacity-65" : ""
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="w-[34px] h-[34px] rounded-[10px] bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-center shrink-0">
                      <PluginIcon
                        name={app.icon}
                        pluginId={app.id}
                        iconUrl={app.iconUrl}
                        className="w-[17px] h-[17px] text-light-on-surface dark:text-dark-on-surface"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[14px] leading-[19px] font-medium text-light-on-surface dark:text-dark-on-surface truncate">
                          {displayName}
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[10px] leading-[13px] whitespace-nowrap shrink-0 ${
                            isDesktopOnly
                              ? "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant font-medium"
                              : "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-semibold"
                          }`}
                        >
                          {isDesktopOnly
                            ? t("settings.sync.mobilePlatformDesktopShort")
                            : t("settings.sync.mobilePlatformCrossShort")}
                        </span>
                        {stat?.oversizedWarning && (
                          <span className="px-1.5 py-0.5 rounded-full text-[10px] leading-[13px] font-semibold bg-light-warning/12 dark:bg-dark-warning/18 text-light-warning dark:text-dark-warning inline-flex items-center gap-0.5 whitespace-nowrap shrink-0">
                            <AlertTriangle className="w-2.5 h-2.5 shrink-0" />
                            <span>{t("settings.sync.scopeOversizedBadge")}</span>
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[12px] leading-[16px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate tabular-nums">
                        {formatBytes(stat?.totalBytes ?? 0)} · {modeLabel}
                      </div>
                    </div>
                  </div>
                  <div className="shrink-0">
                    <SettingsToggle
                      checked={enabled}
                      disabled={isLocalOnly}
                      onChange={(next) =>
                        updateScope((s) => togglePluginInScope(s, app.id, next))
                      }
                      ariaLabel={displayName}
                    />
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Remote-only Plugin Data Rows */}
        {remoteOnlyPluginData.length > 0 && (
          <div className="mt-2 flex flex-col gap-2">
            {remoteOnlyPluginData.map((remote) => {
              const catalog = catalogById.get(remote.pluginId);
              const displayName =
                (locale === "en-US" && catalog?.nameEn
                  ? catalog.nameEn
                  : catalog?.name) || remote.pluginId;
              const installingThis = installingRemoteId === remote.pluginId;

              return (
                <div
                  key={remote.pluginId}
                  className="rounded-[14px] border border-dashed border-light-outline-variant dark:border-dark-outline-variant bg-[var(--uo-mobile-surface)] px-3 py-2.5 flex items-center justify-between gap-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div className="w-[30px] h-[30px] rounded-[9px] bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-center shrink-0">
                      <PluginIcon
                        name={catalog?.icon ?? "puzzle"}
                        pluginId={remote.pluginId}
                        iconUrl={catalog?.iconUrl}
                        className="w-4 h-4 text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[13px] leading-[18px] font-medium text-light-on-surface dark:text-dark-on-surface truncate">
                          {displayName}
                        </span>
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] leading-[13px] bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant font-mono tabular-nums whitespace-nowrap shrink-0">
                          {t("settings.sync.mobileRemoteCloudSize", {
                            size: formatBytes(remote.totalBytes),
                          })}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[11.5px] leading-[15px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                        {t("settings.sync.mobileRemoteShortDesc")}
                      </div>
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={installingThis || reconciling || busy}
                    onClick={() =>
                      void handleInstallRemotePlugin(remote.pluginId, displayName)
                    }
                    className="h-[30px] px-2.5 rounded-full bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-[12px] font-semibold inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-45"
                  >
                    {installingThis ? (
                      <Loader2 className="w-3 h-3 animate-spin" />
                    ) : (
                      <Download className="w-3 h-3" />
                    )}
                    <span>
                      {installingThis
                        ? t("settings.sync.scopeInstallingBtn")
                        : t("settings.sync.scopeInstallAndSyncBtn")}
                    </span>
                  </button>
                </div>
              );
            })}
          </div>
        )}

        {/* ========== SECTION 3: POLICY & E2EE ========== */}
        <div className="flex items-center justify-between gap-2 px-1.5 pt-5 pb-2">
          <span className="text-[12px] font-semibold text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {t("settings.sync.mobilePolicyHeading")}
          </span>
          {policySaving && (
            <span className="text-[11.5px] text-light-on-surface-variant/80 dark:text-dark-on-surface-variant/80 inline-flex items-center gap-1">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>{t("settings.sync.scopeSaving")}</span>
            </span>
          )}
        </div>

        <div className="uo-mobile-inset-card overflow-hidden divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
          <div className="px-3.5 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-[14px] leading-[20px] font-medium text-light-on-surface dark:text-dark-on-surface">
                {t("settings.sync.autoSyncLabel")}
              </div>
              <div className="mt-0.5 text-[12px] leading-[17px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {draft.autoSync
                  ? draft.syncOnChange
                    ? t("settings.sync.autoSyncSummaryRealtime", {
                        mins: draft.intervalMins,
                      })
                    : t("settings.sync.autoSyncSummaryScheduled", {
                        mins: draft.intervalMins,
                      })
                  : t("settings.sync.autoSyncOff")}
              </div>
            </div>
            <SettingsToggle
              checked={draft.autoSync}
              onChange={(next) => updateMobilePolicy({ autoSync: next })}
              ariaLabel={t("settings.sync.autoSyncLabel")}
            />
          </div>

          <div className="px-3.5 py-3 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="text-[14px] leading-[20px] font-medium text-light-on-surface dark:text-dark-on-surface">
                {t("settings.sync.syncOnChangeLabel")}
              </div>
              <div className="mt-0.5 text-[12px] leading-[17px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {t("settings.sync.syncOnChangeDesc")}
              </div>
            </div>
            <SettingsToggle
              checked={draft.syncOnChange}
              disabled={!draft.autoSync}
              onChange={(next) => updateMobilePolicy({ syncOnChange: next })}
              ariaLabel={t("settings.sync.syncOnChangeLabel")}
            />
          </div>

          {/* 4 Direct-Tap Frequency Pills */}
          <div className={`px-3.5 py-3 flex flex-col gap-2.5 ${!draft.autoSync ? "opacity-50" : ""}`}>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[14px] leading-[20px] font-medium text-light-on-surface dark:text-dark-on-surface">
                {t("settings.sync.intervalLabel")}
              </span>
              <span className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
                {t("settings.sync.mobileIntervalEvery", { mins: draft.intervalMins })}
              </span>
            </div>
            <div className="grid grid-cols-4 gap-1.5">
              {INTERVAL_OPTIONS.map((mins) => {
                const active = draft.intervalMins === mins;
                return (
                  <button
                    key={mins}
                    type="button"
                    disabled={!draft.autoSync}
                    aria-pressed={active}
                    onClick={() => updateMobilePolicy({ intervalMins: mins })}
                    className={`h-8 rounded-[9px] border text-[12px] font-medium whitespace-nowrap transition-colors disabled:cursor-not-allowed ${
                      active
                        ? "bg-light-secondary-container dark:bg-dark-secondary-container border-office-blue/35 dark:border-dark-primary/40 text-office-blue dark:text-dark-primary font-semibold"
                        : "bg-light-surface-container-low dark:bg-dark-surface-container-low border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    }`}
                  >
                    {t("settings.sync.intervalMinutes", { mins })}
                  </button>
                );
              })}
            </div>
          </div>

          {/* E2EE Toggle + Inline Passphrase */}
          <div className="flex flex-col">
            <div className="px-3.5 py-3 flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-[14px] leading-[20px] font-medium text-light-on-surface dark:text-dark-on-surface">
                  {t("settings.sync.mobileE2eeTitle")}
                </div>
                <div className="mt-0.5 text-[12px] leading-[17px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {t("settings.sync.mobileE2eeDesc")}
                </div>
              </div>
              <SettingsToggle
                checked={draft.e2eeEnabled}
                onChange={(next) => updateDraft({ e2eeEnabled: next })}
                ariaLabel={t("settings.sync.mobileE2eeTitle")}
              />
            </div>

            {draft.e2eeEnabled && (
              <div className="px-3.5 pb-3.5 flex flex-col gap-2">
                <div className="flex items-center justify-between gap-2">
                  <label className={MOBILE_FIELD_LABEL_CLS}>
                    {t("settings.sync.e2eePassLabel")}
                  </label>
                  {hasSavedE2eePass && (
                    <SavedBadge label={t("settings.sync.e2eeKeychainSaved")} />
                  )}
                  {draft.clearE2eePassphrase && (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-light-warning/15 text-light-warning dark:text-dark-warning whitespace-nowrap shrink-0">
                      {t("settings.sync.willClearOnSave")}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative flex-1 min-w-0">
                    <input
                      type={showE2eePassphrase ? "text" : "password"}
                      value={draft.e2eePassphrase}
                      onChange={(e) =>
                        updateDraft({
                          e2eePassphrase: e.target.value,
                          clearE2eePassphrase: false,
                        })
                      }
                      placeholder={
                        hasSavedE2eePass
                          ? t("settings.sync.e2eePassPlaceholderSaved")
                          : t("settings.sync.e2eePassPlaceholderNew")
                      }
                      className={`${MOBILE_INPUT_MONO} pr-10`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowE2eePassphrase((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      aria-label={
                        showE2eePassphrase
                          ? t("settings.sync.hidePassphrase")
                          : t("settings.sync.showPassphrase")
                      }
                    >
                      {showE2eePassphrase ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>
                  {config?.hasE2eePassphrase && (
                    <button
                      type="button"
                      title={
                        draft.clearE2eePassphrase
                          ? t("settings.sync.undoClearPassphrase")
                          : t("settings.sync.clearPassphrase")
                      }
                      onClick={() =>
                        updateDraft({
                          clearE2eePassphrase: !draft.clearE2eePassphrase,
                          e2eePassphrase: "",
                        })
                      }
                      className={MOBILE_ICON_BTN_CLS}
                    >
                      {draft.clearE2eePassphrase ? (
                        <Undo2 className="w-4 h-4" />
                      ) : (
                        <Trash2 className="w-4 h-4" />
                      )}
                    </button>
                  )}
                </div>

                {effectiveProvider === "local_folder" && (
                  <div className="px-3 py-2 rounded-[10px] bg-light-warning/10 dark:bg-dark-warning/15 text-[12px] leading-[17px] text-light-warning dark:text-dark-warning flex items-start gap-1.5">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{t("settings.sync.e2eeLocalWarning")}</span>
                  </div>
                )}
              </div>
            )}

            {/* Inline Save Trigger if Policy / E2EE is Dirty in Active State */}
            {isSavedActive && dirty && !connectionSheetOpen && (
              <div className="px-3.5 py-2.5 bg-light-surface-container-low dark:bg-dark-surface-container-low border-t border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-2">
                <span className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant inline-flex items-center gap-1.5 min-w-0">
                  <span className="w-1.5 h-1.5 rounded-full bg-light-warning dark:bg-dark-warning shrink-0" />
                  <span className="truncate">{t("settings.sync.mobileUnsavedPolicyHint")}</span>
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleRevertDraft}
                    className="h-8 px-2.5 rounded-[9px] border border-light-outline-variant dark:border-dark-outline-variant bg-[var(--uo-mobile-surface)] text-light-on-surface-variant dark:text-dark-on-surface-variant text-[12px] font-medium whitespace-nowrap"
                  >
                    {t("settings.sync.mobileRevertBtn")}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleVerifyAndSave()}
                    className="h-8 px-3 rounded-[9px] bg-office-blue text-white text-[12px] font-semibold inline-flex items-center gap-1 whitespace-nowrap disabled:opacity-50"
                  >
                    {(testing || saving) && <Loader2 className="w-3 h-3 animate-spin" />}
                    <span>
                      {testing || saving
                        ? t("settings.sync.verifying")
                        : t("settings.sync.mobileSaveChangesBtn")}
                    </span>
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* ========== SECTION 4: RECENT SYNC HISTORY (COLLAPSIBLE) ========== */}
        <div className="uo-mobile-inset-card mt-4 overflow-hidden">
          <button
            type="button"
            aria-expanded={historyOpen}
            onClick={() => setHistoryOpen((v) => !v)}
            className="w-full px-3.5 py-3.5 flex items-center justify-between gap-2 text-left"
          >
            <span className="text-[14px] font-medium text-light-on-surface dark:text-dark-on-surface">
              {t("settings.sync.historyTitle")}{" "}
              <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant font-normal tabular-nums">
                ({recentHistory.length})
              </span>
            </span>
            <ChevronRight
              className={`w-4 h-4 text-light-on-surface-variant dark:text-dark-on-surface-variant transition-transform duration-150 shrink-0 ${
                historyOpen ? "rotate-90" : ""
              }`}
            />
          </button>

          {historyOpen && (
            <div className="border-t border-light-outline-variant dark:border-dark-outline-variant divide-y divide-light-outline-variant dark:divide-dark-outline-variant">
              {recentHistory.length === 0 ? (
                <div className="px-3.5 py-3.5 text-[12.5px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {t("settings.sync.historyEmpty")}
                </div>
              ) : (
                recentHistory.map((item, idx) => {
                  const providerName = providerShortLabel(
                    item.provider,
                    config?.webdav?.url,
                    t
                  );
                  return (
                    <div
                      key={`${item.timestamp}-${idx}`}
                      className="px-3.5 py-2.5 flex flex-col gap-1"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span
                            className={`w-2 h-2 rounded-full shrink-0 ${
                              item.ok
                                ? "bg-light-success dark:bg-dark-success"
                                : "bg-light-error dark:bg-dark-error"
                            }`}
                          />
                          <span className="text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface truncate">
                            {item.ok
                              ? t("settings.sync.mobileHistoryOk", {
                                  provider: providerName,
                                })
                              : t("settings.sync.mobileHistoryFail", {
                                  provider: providerName,
                                })}
                          </span>
                        </div>
                        <span
                          title={formatAbsoluteTime(item.timestamp)}
                          className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0 tabular-nums"
                        >
                          {formatRelativeTime(item.timestamp, t)}
                        </span>
                      </div>

                      <div className="pl-3.5 font-mono text-[11.5px] leading-[16px] text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums truncate">
                        {formatRunSummary(item, t)}
                        {item.durationMs > 0 ? ` · ${formatDuration(item.durationMs)}` : ""}
                      </div>

                      {!item.ok && item.message && (
                        <div className="pl-3.5 text-[11.5px] leading-[16px] text-light-error dark:text-dark-error break-words">
                          {item.message}
                        </div>
                      )}

                      {item.conflictTitles && item.conflictTitles.length > 0 && (
                        <div className="pl-3.5 pt-0.5 text-[11.5px] text-light-warning dark:text-dark-warning flex flex-wrap items-center gap-1">
                          <span className="font-medium">
                            {t("settings.sync.conflictCopies")}
                          </span>
                          {item.conflictTitles.map((title, cIdx) => (
                            <span
                              key={`${title}-${cIdx}`}
                              className="px-2 py-0.5 rounded-full bg-light-warning/15 border border-light-warning/30 text-[11px]"
                            >
                              {title}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* ========== EDIT CONNECTION PORTAL BOTTOM SHEET ========== */}
        {connectionSheetOpen &&
          typeof document !== "undefined" &&
          createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t("settings.sync.mobileEditConnTitle")}
              onClick={(e) => {
                if (e.target === e.currentTarget && !saving) {
                  cancelConnectionSheet();
                }
              }}
              className="fixed inset-0 z-[45] bg-black/40 backdrop-blur-[2px] flex items-end justify-center"
            >
              <form
                onSubmit={(e) => {
                  void handleVerifyAndSave(e);
                }}
                className="w-full max-w-[540px] max-h-[86dvh] rounded-t-[22px] bg-[var(--uo-mobile-surface)] border-t border-light-outline-variant dark:border-dark-outline-variant shadow-[0_-12px_36px_rgba(0,0,0,0.22)] flex flex-col overflow-hidden pb-[env(safe-area-inset-bottom,0px)]"
              >
                {/* Drag Handle */}
                <div className="w-9 h-1 rounded-full bg-light-outline/35 dark:bg-dark-outline/45 mx-auto mt-2.5 mb-1 shrink-0" />

                {/* Sheet Header */}
                <div className="px-4 pt-1 pb-3 flex items-center justify-between gap-2 border-b border-light-outline-variant dark:border-dark-outline-variant shrink-0">
                  <h3 className="text-[15.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                    {t("settings.sync.mobileEditConnTitle")}
                  </h3>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => cancelConnectionSheet()}
                    className="h-8 px-2.5 rounded-full text-[13px] font-medium text-office-blue dark:text-dark-primary active:bg-light-surface-container dark:active:bg-dark-surface-container disabled:opacity-45"
                  >
                    {t("common.close")}
                  </button>
                </div>

                {/* Sheet Scrollable Form Body */}
                <div className="flex-1 min-h-0 overflow-y-auto px-4 py-3.5 flex flex-col gap-3.5">
                  {renderMobileConnectionFields(true)}

                  {/* Device Name */}
                  <div className="flex flex-col gap-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <label className={MOBILE_FIELD_LABEL_CLS}>
                        {t("settings.sync.deviceNameLabel")}
                      </label>
                      {config?.deviceId && (
                        <span className="text-[11px] font-mono text-light-on-surface-variant/75 dark:text-dark-on-surface-variant/75 truncate max-w-[160px]">
                          {config.deviceId}
                        </span>
                      )}
                    </div>
                    <input
                      type="text"
                      value={draft.deviceName}
                      onChange={(e) => updateDraft({ deviceName: e.target.value })}
                      placeholder={t("settings.sync.deviceNamePlaceholder")}
                      className={MOBILE_INPUT_BASE}
                    />
                  </div>

                  {/* E2EE Passphrase if E2EE is Enabled */}
                  {draft.e2eeEnabled && (
                    <div className="flex flex-col gap-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <label className={MOBILE_FIELD_LABEL_CLS}>
                          {t("settings.sync.e2eePassLabel")}
                        </label>
                        {hasSavedE2eePass && (
                          <SavedBadge label={t("settings.sync.e2eeKeychainSaved")} />
                        )}
                        {draft.clearE2eePassphrase && (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-light-warning/15 text-light-warning dark:text-dark-warning whitespace-nowrap shrink-0">
                            {t("settings.sync.willClearOnSave")}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <div className="relative flex-1 min-w-0">
                          <input
                            type={showE2eePassphrase ? "text" : "password"}
                            value={draft.e2eePassphrase}
                            onChange={(e) =>
                              updateDraft({
                                e2eePassphrase: e.target.value,
                                clearE2eePassphrase: false,
                              })
                            }
                            placeholder={
                              hasSavedE2eePass
                                ? t("settings.sync.e2eePassPlaceholderSaved")
                                : t("settings.sync.e2eePassPlaceholderNew")
                            }
                            className={`${MOBILE_INPUT_MONO} pr-10`}
                          />
                          <button
                            type="button"
                            onClick={() => setShowE2eePassphrase((v) => !v)}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-light-on-surface-variant dark:text-dark-on-surface-variant"
                            aria-label={
                              showE2eePassphrase
                                ? t("settings.sync.hidePassphrase")
                                : t("settings.sync.showPassphrase")
                            }
                          >
                            {showE2eePassphrase ? (
                              <EyeOff className="w-4 h-4" />
                            ) : (
                              <Eye className="w-4 h-4" />
                            )}
                          </button>
                        </div>
                        {config?.hasE2eePassphrase && (
                          <button
                            type="button"
                            title={
                              draft.clearE2eePassphrase
                                ? t("settings.sync.undoClearPassphrase")
                                : t("settings.sync.clearPassphrase")
                            }
                            onClick={() =>
                              updateDraft({
                                clearE2eePassphrase: !draft.clearE2eePassphrase,
                                e2eePassphrase: "",
                              })
                            }
                            className={MOBILE_ICON_BTN_CLS}
                          >
                            {draft.clearE2eePassphrase ? (
                              <Undo2 className="w-4 h-4" />
                            ) : (
                              <Trash2 className="w-4 h-4" />
                            )}
                          </button>
                        )}
                      </div>
                    </div>
                  )}

                  {renderMobileInlineTestResult()}
                </div>

                {/* Sheet Sticky Footer */}
                <div className="px-4 pt-2.5 pb-3.5 border-t border-light-outline-variant dark:border-dark-outline-variant shrink-0">
                  <button
                    type="submit"
                    disabled={busy || (isAndroid && mode === "local_folder")}
                    className="h-[42px] w-full px-4 rounded-[12px] bg-office-blue text-white text-[14px] font-semibold inline-flex items-center justify-center gap-1.5 active:scale-[0.98] transition disabled:opacity-50"
                  >
                    {testing || saving ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    ) : (
                      <PlugZap className="w-4 h-4 shrink-0" />
                    )}
                    <span>
                      {testing || saving
                        ? t("settings.sync.verifying")
                        : t("settings.sync.verifyAndSaveBtn")}
                    </span>
                  </button>
                </div>
              </form>
            </div>,
            document.body
          )}
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        if (needsVerifySave) {
          void handleVerifyAndSave(e);
        } else {
          e.preventDefault();
          void syncNow(false);
        }
      }}
      className="flex flex-col"
    >
      {/* Page Header (no duplicate action buttons) */}
      <SettingsPageHeader
        title={t("settings.sync.title")}
        subtitle={t("settings.sync.subtitle")}
        action={
          isSavedActive && !dirty ? (
            <SettingsPillButton
              variant="primary"
              disabled={busy}
              onClick={() => void syncNow(false)}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${status.syncing ? "animate-spin" : ""}`} />
              <span>
                {status.syncing ? t("settings.sync.syncing") : t("settings.sync.syncNowBtn")}
              </span>
            </SettingsPillButton>
          ) : undefined
        }
      />

      {/* Quiet Live Status Strip */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-[13px]">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <span
            className={`h-[26px] px-2.5 rounded-full border text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 ${statusToneClasses}`}
          >
            <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${statusDotClasses}`} />
            <span>{status.syncing ? t("settings.sync.statusSyncing") : statusBadgeText}</span>
          </span>

          {config?.e2eeEnabled && isSavedActive && (
            <span className="h-[26px] px-2.5 rounded-full bg-light-secondary-container/60 dark:bg-dark-secondary-container/60 text-[12px] font-medium text-office-blue dark:text-dark-primary inline-flex items-center gap-1 whitespace-nowrap shrink-0">
              <Lock className="w-3 h-3 shrink-0" />
              <span>{t("settings.sync.e2eeBadge")}</span>
            </span>
          )}

          <span
            title={formatAbsoluteTime(status.lastSyncAt ?? latestRun?.timestamp)}
            className="text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            {t("settings.sync.lastSyncLabel", {
              time: formatRelativeTime(status.lastSyncAt ?? latestRun?.timestamp, t),
            })}
          </span>

          {latestRun && latestRun.ok && (
            <span className="font-mono tabular-nums text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
              · {formatRunSummary(latestRun, t)}
              {latestRun.durationMs > 0 &&
                t("settings.sync.runDuration", {
                  duration: formatDuration(latestRun.durationMs),
                })}
            </span>
          )}
        </div>

        {isSavedActive && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void handlePauseSync()}
            className="text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-error dark:hover:text-dark-error whitespace-nowrap shrink-0 transition-colors disabled:opacity-45"
          >
            {t("settings.sync.pauseSyncBtn")}
          </button>
        )}
      </div>

      {/* Remote Workspace Reconcile Banner */}
      {isSavedActive && <SyncReconcileBanner />}

      {/* Step 1: Plain-language Sync Mode Picker */}
      <SettingsGroupHeading
        first
        title={t("settings.sync.step1Title").replace(/^\d+\.\s*/, "")}
      />

      <div className="mt-4 grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <button
          type="button"
          onClick={() => handleChooseMode("jianguoyun")}
          aria-pressed={mode === "jianguoyun"}
          className={modeCardCls(mode === "jianguoyun")}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-light-on-surface dark:text-dark-on-surface">
              <Cloud className="w-4 h-4 text-office-blue dark:text-dark-primary shrink-0" />
              <span>{t("settings.sync.modeJianguoyunTitle")}</span>
            </span>
            <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-office-blue/12 dark:bg-dark-primary/20 text-office-blue dark:text-dark-primary font-medium whitespace-nowrap shrink-0">
              {t("settings.sync.modeRecommended")}
            </span>
          </div>
          <span className="text-[12.5px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {t("settings.sync.modeJianguoyunDesc")}
          </span>
        </button>

        <button
          type="button"
          disabled={isAndroid && mode !== "local_folder"}
          onClick={() => handleChooseMode("local_folder")}
          aria-pressed={mode === "local_folder"}
          className={modeCardCls(mode === "local_folder", isAndroid && mode !== "local_folder")}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-light-on-surface dark:text-dark-on-surface">
              <FolderOpen className="w-4 h-4 text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0" />
              <span>{t("settings.sync.modeLocalTitle")}</span>
            </span>
            {isAndroid && (
              <span className="text-[10.5px] px-1.5 py-0.5 rounded-full bg-light-surface-container-high dark:bg-dark-surface-container-high text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                {t("settings.sync.desktopOnlyBadge")}
              </span>
            )}
          </div>
          <span className="text-[12.5px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {t("settings.sync.modeLocalDesc")}
          </span>
        </button>

        <button
          type="button"
          onClick={() => handleChooseMode("advanced")}
          aria-pressed={mode === "advanced"}
          className={modeCardCls(mode === "advanced")}
        >
          <span className="inline-flex items-center gap-1.5 text-[14px] font-semibold text-light-on-surface dark:text-dark-on-surface">
            <Server className="w-4 h-4 text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0" />
            <span>{t("settings.sync.modeAdvancedTitle")}</span>
          </span>
          <span className="text-[12.5px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {t("settings.sync.modeAdvancedDesc")}
          </span>
        </button>
      </div>

      {/* Step 2: Focused Form per Selected Mode */}
      {mode === "jianguoyun" && (
        <div className="mt-5 flex flex-col gap-4">
          {/* Concise 3-step App Password Guide */}
          <div className="px-4 py-3 rounded-lg bg-light-secondary-container/40 dark:bg-dark-secondary-container/30 text-[13px] leading-[20px] text-light-on-surface dark:text-dark-on-surface">
            <div className="flex items-center gap-1.5 font-medium text-office-blue dark:text-dark-primary mb-1.5">
              <Info className="w-4 h-4 shrink-0" />
              <span>{t("settings.sync.jianguoyunGuideTitle")}</span>
            </div>
            <ol className="list-decimal pl-5 space-y-0.5 text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <li>{t("settings.sync.jianguoyunGuideStep1")}</li>
              <li>{t("settings.sync.jianguoyunGuideStep2")}</li>
              <li>{t("settings.sync.jianguoyunGuideStep3")}</li>
            </ol>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="flex flex-col gap-1.5">
              <label className={FIELD_LABEL_CLS}>{t("settings.sync.jianguoyunEmailLabel")}</label>
              <input
                type="email"
                autoComplete="username"
                value={draft.webdav.username}
                onChange={(e) => updateWebdav({ username: e.target.value })}
                placeholder="name@example.com"
                className={FIELD_INPUT_BASE}
              />
            </div>

            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className={FIELD_LABEL_CLS}>
                  {t("settings.sync.jianguoyunAppPassLabel")}
                </label>
                {hasSavedWebdavPwd && <SavedBadge label={t("settings.sync.keychainSaved")} />}
                {draft.clearWebdavPassword && (
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-light-warning/15 text-light-warning dark:text-dark-warning whitespace-nowrap shrink-0">
                    {t("settings.sync.willClearOnSave")}
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2">
                <div className="relative flex-1">
                  <input
                    type={showWebdavPassword ? "text" : "password"}
                    autoComplete="current-password"
                    value={draft.webdavPassword}
                    onChange={(e) =>
                      updateDraft({
                        webdavPassword: e.target.value,
                        clearWebdavPassword: false,
                      })
                    }
                    placeholder={
                      hasSavedWebdavPwd
                        ? t("settings.sync.passPlaceholderSaved")
                        : t("settings.sync.jianguoyunAppPassPlaceholder")
                    }
                    className={`${FIELD_INPUT_MONO} w-full pr-9`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowWebdavPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
                    aria-label={
                      showWebdavPassword
                        ? t("settings.sync.hidePassword")
                        : t("settings.sync.showPassword")
                    }
                  >
                    {showWebdavPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
                {config?.hasWebdavPassword && (
                  <button
                    type="button"
                    title={
                      draft.clearWebdavPassword
                        ? t("settings.sync.undoClearPass")
                        : t("settings.sync.clearPass")
                    }
                    onClick={() =>
                      updateDraft({
                        clearWebdavPassword: !draft.clearWebdavPassword,
                        webdavPassword: "",
                      })
                    }
                    className={ICON_BTN_CLS}
                  >
                    {draft.clearWebdavPassword ? (
                      <Undo2 className="w-4 h-4" />
                    ) : (
                      <Trash2 className="w-4 h-4" />
                    )}
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {mode === "local_folder" && (
        <div className="mt-5 flex flex-col gap-4">
          {isAndroid ? (
            <div className="px-3.5 py-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low text-[13px] leading-[20px] text-light-on-surface-variant dark:text-dark-on-surface-variant flex items-start gap-2">
              <Info className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{t("settings.sync.localFolderAndroidHint")}</span>
            </div>
          ) : (
            <>
              <div className="px-3.5 py-2.5 rounded-lg bg-light-success/10 dark:bg-dark-success/15 text-[13px] leading-[20px] text-light-on-surface dark:text-dark-on-surface flex items-start gap-2">
                <ShieldCheck className="w-4 h-4 text-light-success dark:text-dark-success shrink-0 mt-0.5" />
                <span>{t("settings.sync.localSafeHint")}</span>
              </div>

              <div className="flex flex-col gap-1.5">
                <label className={FIELD_LABEL_CLS}>{t("settings.sync.localPathLabel")}</label>
                <div className="flex items-center gap-2.5">
                  <input
                    type="text"
                    value={draft.localFolder.path}
                    onChange={(e) => updateLocalFolder({ path: e.target.value })}
                    placeholder={t("settings.sync.localPathPlaceholder")}
                    className={`${FIELD_INPUT_MONO} flex-1 min-w-0`}
                  />
                  <SettingsPillButton onClick={() => void handlePickLocalFolder()}>
                    <FolderOpen className="w-3.5 h-3.5" />
                    <span>{t("settings.sync.pickFolderBtn")}</span>
                  </SettingsPillButton>
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {mode === "advanced" && (
        <div className="mt-5 flex flex-col gap-4">
          {/* Sub-tabs: Self-hosted WebDAV vs S3 */}
          <div className="inline-flex self-start items-center p-0.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/60 dark:border-dark-outline-variant/60">
            <button
              type="button"
              aria-pressed={advancedKind === "webdav"}
              onClick={() => handleChooseAdvancedKind("webdav")}
              className={`h-8 px-3 rounded-md text-[12.5px] whitespace-nowrap transition-colors ${
                advancedKind === "webdav"
                  ? "bg-light-surface dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface font-medium shadow-[0_1px_2px_rgba(17,19,21,0.08)]"
                  : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
              }`}
            >
              {t("settings.sync.advancedWebdavTab")}
            </button>
            <button
              type="button"
              aria-pressed={advancedKind === "s3"}
              onClick={() => handleChooseAdvancedKind("s3")}
              className={`h-8 px-3 rounded-md text-[12.5px] whitespace-nowrap transition-colors ${
                advancedKind === "s3"
                  ? "bg-light-surface dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface font-medium shadow-[0_1px_2px_rgba(17,19,21,0.08)]"
                  : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
              }`}
            >
              {t("settings.sync.advancedS3Tab")}
            </button>
          </div>

          {advancedKind === "webdav" && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant mr-0.5">
                  {t("settings.sync.quickPresets")}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    updateWebdav({
                      url: "http://192.168.1.100:5005/",
                      remotePath: DEFAULT_REMOTE_PATH,
                      concurrency: 4,
                    });
                    setWebdavPresetHint("nas");
                  }}
                  className={`${PRESET_PILL_BASE} ${
                    webdavPresetHint === "nas"
                      ? "border-office-blue/60 bg-light-secondary-container/45 dark:bg-dark-secondary-container/45 text-office-blue dark:text-dark-primary"
                      : "border-[#E2E2E2] dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/50 hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  }`}
                >
                  {t("settings.sync.presetNas")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    updateWebdav({
                      url: "https://your-host/dav/",
                      remotePath: DEFAULT_REMOTE_PATH,
                      concurrency: 4,
                    });
                    setWebdavPresetHint("alist");
                  }}
                  className={`${PRESET_PILL_BASE} ${
                    webdavPresetHint === "alist"
                      ? "border-office-blue/60 bg-light-secondary-container/45 dark:bg-dark-secondary-container/45 text-office-blue dark:text-dark-primary"
                      : "border-[#E2E2E2] dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/50 hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  }`}
                >
                  {t("settings.sync.presetAlist")}
                </button>
              </div>

              {webdavPresetHint === "nas" && (
                <div className="px-3.5 py-2.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low text-[13px] leading-[20px] text-light-on-surface-variant dark:text-dark-on-surface-variant flex items-start gap-2">
                  <Info className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{t("settings.sync.hintNas")}</span>
                </div>
              )}
              {webdavPresetHint === "alist" && (
                <div className="px-3.5 py-2.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low text-[13px] leading-[20px] text-light-on-surface-variant dark:text-dark-on-surface-variant flex items-start gap-2">
                  <Info className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{t("settings.sync.hintAlist")}</span>
                </div>
              )}

              <div className="flex flex-col gap-1.5">
                <label className={FIELD_LABEL_CLS}>{t("settings.sync.webdavUrlLabel")}</label>
                <input
                  type="text"
                  value={draft.webdav.url}
                  onChange={(e) => updateWebdav({ url: e.target.value })}
                  placeholder="https://your-host/dav/"
                  className={FIELD_INPUT_MONO}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className={FIELD_LABEL_CLS}>{t("settings.sync.webdavUserLabel")}</label>
                  <input
                    type="text"
                    value={draft.webdav.username}
                    onChange={(e) => updateWebdav({ username: e.target.value })}
                    placeholder="name@example.com"
                    className={FIELD_INPUT_BASE}
                  />
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className={FIELD_LABEL_CLS}>{t("settings.sync.webdavPassLabel")}</label>
                    {hasSavedWebdavPwd && <SavedBadge label={t("settings.sync.keychainSaved")} />}
                    {draft.clearWebdavPassword && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-light-warning/15 text-light-warning dark:text-dark-warning whitespace-nowrap shrink-0">
                        {t("settings.sync.willClearOnSave")}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <input
                        type={showWebdavPassword ? "text" : "password"}
                        value={draft.webdavPassword}
                        onChange={(e) =>
                          updateDraft({
                            webdavPassword: e.target.value,
                            clearWebdavPassword: false,
                          })
                        }
                        placeholder={
                          hasSavedWebdavPwd
                            ? t("settings.sync.passPlaceholderSaved")
                            : t("settings.sync.passPlaceholderNew")
                        }
                        className={`${FIELD_INPUT_MONO} w-full pr-9`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowWebdavPassword((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
                        aria-label={
                          showWebdavPassword
                            ? t("settings.sync.hidePassword")
                            : t("settings.sync.showPassword")
                        }
                      >
                        {showWebdavPassword ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    {config?.hasWebdavPassword && (
                      <button
                        type="button"
                        title={
                          draft.clearWebdavPassword
                            ? t("settings.sync.undoClearPass")
                            : t("settings.sync.clearPass")
                        }
                        onClick={() =>
                          updateDraft({
                            clearWebdavPassword: !draft.clearWebdavPassword,
                            webdavPassword: "",
                          })
                        }
                        className={ICON_BTN_CLS}
                      >
                        {draft.clearWebdavPassword ? (
                          <Undo2 className="w-4 h-4" />
                        ) : (
                          <Trash2 className="w-4 h-4" />
                        )}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2 flex flex-col gap-1.5">
                  <label className={FIELD_LABEL_CLS}>{t("settings.sync.remotePathLabel")}</label>
                  <input
                    type="text"
                    value={draft.webdav.remotePath}
                    onChange={(e) => updateWebdav({ remotePath: e.target.value })}
                    placeholder={DEFAULT_REMOTE_PATH}
                    className={FIELD_INPUT_MONO}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className={FIELD_LABEL_CLS}>{t("settings.sync.concurrencyLabel")}</label>
                  <input
                    type="number"
                    min={1}
                    max={8}
                    value={draft.webdav.concurrency}
                    onChange={(e) => {
                      const num = Number.parseInt(e.target.value, 10);
                      updateWebdav({
                        concurrency: Number.isFinite(num) ? Math.max(1, Math.min(8, num)) : 2,
                      });
                    }}
                    className={FIELD_INPUT_MONO}
                  />
                </div>
              </div>
            </div>
          )}

          {advancedKind === "s3" && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant mr-0.5">
                  {t("settings.sync.quickPresets")}
                </span>
                {(
                  [
                    {
                      id: "r2",
                      label: t("settings.sync.presetR2"),
                      patch: {
                        endpoint: "https://<ACCOUNT_ID>.r2.cloudflarestorage.com",
                        region: "auto",
                        forcePathStyle: true,
                      },
                    },
                    {
                      id: "minio",
                      label: t("settings.sync.presetMinio"),
                      patch: {
                        endpoint: "http://127.0.0.1:9000",
                        region: "us-east-1",
                        forcePathStyle: true,
                      },
                    },
                    {
                      id: "oss",
                      label: t("settings.sync.presetOss"),
                      patch: {
                        endpoint: "https://oss-cn-hangzhou.aliyuncs.com",
                        region: "cn-hangzhou",
                        forcePathStyle: false,
                      },
                    },
                    {
                      id: "aws",
                      label: t("settings.sync.presetAws"),
                      patch: {
                        endpoint: "https://s3.amazonaws.com",
                        region: "us-east-1",
                        forcePathStyle: false,
                      },
                    },
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      updateS3(preset.patch);
                      setS3PresetHint(preset.id);
                    }}
                    className={`${PRESET_PILL_BASE} ${
                      s3PresetHint === preset.id
                        ? "border-office-blue/60 bg-light-secondary-container/45 dark:bg-dark-secondary-container/45 text-office-blue dark:text-dark-primary"
                        : "border-[#E2E2E2] dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/50 hover:text-light-on-surface dark:hover:text-dark-on-surface"
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}
              </div>

              {s3HintText && (
                <div className="px-3.5 py-2.5 rounded-lg bg-light-secondary-container/40 dark:bg-dark-secondary-container/35 text-[13px] leading-[20px] text-light-on-surface dark:text-dark-on-surface flex items-start gap-2">
                  <Info className="w-4 h-4 text-office-blue dark:text-dark-primary shrink-0 mt-0.5" />
                  <span>{s3HintText}</span>
                </div>
              )}

              <div className="flex flex-col gap-1.5">
                <label className={FIELD_LABEL_CLS}>{t("settings.sync.s3EndpointLabel")}</label>
                <input
                  type="text"
                  value={draft.s3.endpoint}
                  onChange={(e) => updateS3({ endpoint: e.target.value })}
                  placeholder="https://<ACCOUNT_ID>.r2.cloudflarestorage.com"
                  className={FIELD_INPUT_MONO}
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className={FIELD_LABEL_CLS}>{t("settings.sync.s3BucketLabel")}</label>
                  <input
                    type="text"
                    value={draft.s3.bucket}
                    onChange={(e) => updateS3({ bucket: e.target.value })}
                    placeholder="my-office-sync"
                    className={FIELD_INPUT_MONO}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className={FIELD_LABEL_CLS}>{t("settings.sync.s3RegionLabel")}</label>
                  <input
                    type="text"
                    value={draft.s3.region}
                    onChange={(e) => updateS3({ region: e.target.value })}
                    placeholder="auto"
                    className={FIELD_INPUT_MONO}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className={FIELD_LABEL_CLS}>{t("settings.sync.s3PrefixLabel")}</label>
                  <input
                    type="text"
                    value={draft.s3.prefix}
                    onChange={(e) => updateS3({ prefix: e.target.value })}
                    placeholder="universal-office/"
                    className={FIELD_INPUT_MONO}
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div className="flex flex-col gap-1.5">
                  <label className={FIELD_LABEL_CLS}>{t("settings.sync.s3AccessKeyLabel")}</label>
                  <input
                    type="text"
                    value={draft.s3.accessKeyId}
                    onChange={(e) => updateS3({ accessKeyId: e.target.value })}
                    placeholder="AKIA..."
                    className={FIELD_INPUT_MONO}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <label className={FIELD_LABEL_CLS}>{t("settings.sync.s3SecretLabel")}</label>
                    {hasSavedS3Secret && <SavedBadge label={t("settings.sync.keychainSaved")} />}
                    {draft.clearS3SecretKey && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-light-warning/15 text-light-warning dark:text-dark-warning whitespace-nowrap shrink-0">
                        {t("settings.sync.willClearOnSave")}
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <div className="relative flex-1">
                      <input
                        type={showS3Secret ? "text" : "password"}
                        value={draft.s3SecretKey}
                        onChange={(e) =>
                          updateDraft({
                            s3SecretKey: e.target.value,
                            clearS3SecretKey: false,
                          })
                        }
                        placeholder={
                          hasSavedS3Secret
                            ? t("settings.sync.passPlaceholderSaved")
                            : t("settings.sync.s3SecretPlaceholderNew")
                        }
                        className={`${FIELD_INPUT_MONO} w-full pr-9`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowS3Secret((v) => !v)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
                        aria-label={
                          showS3Secret
                            ? t("settings.sync.hideSecret")
                            : t("settings.sync.showSecret")
                        }
                      >
                        {showS3Secret ? (
                          <EyeOff className="w-4 h-4" />
                        ) : (
                          <Eye className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                    {config?.hasS3Secret && (
                      <button
                        type="button"
                        title={
                          draft.clearS3SecretKey
                            ? t("settings.sync.undoClearSecret")
                            : t("settings.sync.clearSecret")
                        }
                        onClick={() =>
                          updateDraft({
                            clearS3SecretKey: !draft.clearS3SecretKey,
                            s3SecretKey: "",
                          })
                        }
                        className={ICON_BTN_CLS}
                      >
                        {draft.clearS3SecretKey ? (
                          <Undo2 className="w-4 h-4" />
                        ) : (
                          <Trash2 className="w-4 h-4" />
                        )}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="border-t border-light-outline-variant/85 dark:border-dark-outline-variant/80">
                <SettingsRow title={t("settings.sync.s3PathStyleLabel")} borderless>
                  <SettingsToggle
                    checked={draft.s3.forcePathStyle}
                    onChange={(next) => updateS3({ forcePathStyle: next })}
                    ariaLabel={t("settings.sync.s3PathStyleLabel")}
                  />
                </SettingsRow>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Single Primary Action Bar */}
      <div className="mt-6 pt-5 border-t border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant inline-flex items-center gap-2">
            {needsVerifySave ? (
              <>
                {dirty && (
                  <span className="w-1.5 h-1.5 rounded-full bg-light-warning dark:bg-dark-warning shrink-0" />
                )}
                <span>{t("settings.sync.verifyAndSyncHint")}</span>
              </>
            ) : (
              <span>{t("settings.sync.savedState")}</span>
            )}
          </span>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {needsVerifySave ? (
              <SettingsPillButton
                type="submit"
                variant="primary"
                disabled={busy || (isAndroid && mode === "local_folder")}
              >
                {testing || saving ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <PlugZap className="w-3.5 h-3.5" />
                )}
                <span>
                  {testing || saving
                    ? t("settings.sync.verifying")
                    : isSavedActive
                    ? t("settings.sync.verifyAndSaveBtn")
                    : t("settings.sync.verifyAndEnableBtn")}
                </span>
              </SettingsPillButton>
            ) : (
              <>
                <SettingsPillButton disabled={busy} onClick={() => void handleTestOnly()}>
                  {testing ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <PlugZap className="w-3.5 h-3.5" />
                  )}
                  <span>{testing ? t("settings.sync.testing") : t("settings.sync.testBtn")}</span>
                </SettingsPillButton>

                <SettingsPillButton
                  variant="primary"
                  disabled={busy}
                  onClick={() => void syncNow(false)}
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${status.syncing ? "animate-spin" : ""}`} />
                  <span>
                    {status.syncing ? t("settings.sync.syncing") : t("settings.sync.syncNowBtn")}
                  </span>
                </SettingsPillButton>
              </>
            )}
          </div>
        </div>

        {/* Inline Test / Sync Result Banner */}
        {testResult && (
          <div
            className={`px-3.5 py-2.5 rounded-lg border text-[13px] leading-[20px] flex items-start justify-between gap-2 ${
              testResult.ok
                ? "bg-light-success/10 dark:bg-dark-success/15 border-light-success/30 text-light-success dark:text-dark-success"
                : "bg-light-error/10 dark:bg-dark-error/15 border-light-error/30 text-light-error dark:text-dark-error"
            }`}
          >
            <div className="flex items-start gap-2 min-w-0 flex-1">
              {testResult.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0 flex-1 break-words">
                <span className="font-medium">
                  {testResult.ok ? t("settings.sync.testOk") : t("settings.sync.testFail")}
                </span>
                {testResult.latencyMs > 0 && (
                  <span className="ml-1.5 font-mono text-[12px] opacity-85">
                    ({formatDuration(testResult.latencyMs)})
                  </span>
                )}
                <span className="ml-1.5">{testResult.message}</span>
                {showJianguoyunChecklist && <JianguoyunChecklist t={t} />}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setTestResult(null)}
              className="opacity-70 hover:opacity-100 shrink-0 mt-0.5"
              aria-label={t("settings.sync.closeTestResultAria")}
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {!testResult && lastError && (
          <div className="px-3.5 py-2.5 rounded-lg border border-light-error/30 bg-light-error/10 dark:bg-dark-error/15 text-[13px] leading-[20px] text-light-error dark:text-dark-error flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1 break-words">
              <div>{lastError}</div>
              {showJianguoyunChecklist && <JianguoyunChecklist t={t} />}
            </div>
          </div>
        )}
      </div>

      {/* Modular What-to-Sync Scope Section */}
      <SettingsGroupHeading
        title={t("settings.sync.scopeSectionTitle")}
        action={
          scopeSaving ? (
            <span className="inline-flex items-center gap-1.5 text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <Loader2 className="w-3 h-3 animate-spin" />
              <span>{t("settings.sync.scopeSaving")}</span>
            </span>
          ) : isSavedActive && !dirty ? (
            <span className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {t("settings.sync.scopeAutoSaveHint")}
            </span>
          ) : undefined
        }
      />

      {/* Sub-group A: Workspace Environment (Lightweight Manifest) */}
      <div className="mt-4">
        <div className="flex flex-wrap items-center justify-between gap-2 pb-2">
          <span className="text-[12px] font-semibold tracking-[0.02em] text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {t("settings.sync.scopeEnvHeading")}
          </span>
          <span className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {t("settings.sync.scopeEnvMeta")}
          </span>
        </div>

        <div className="border-t border-b border-light-outline-variant/85 dark:border-dark-outline-variant/80">
          <SettingsRow
            title={t("settings.sync.scopeExtTitle")}
            description={t("settings.sync.scopeExtDesc")}
          >
            <SettingsToggle
              checked={draft.scope.workspaceExtensions}
              onChange={(next) =>
                updateScope((s) => ({ ...s, workspaceExtensions: next }))
              }
              ariaLabel={t("settings.sync.scopeExtTitle")}
            />
          </SettingsRow>

          <SettingsRow
            title={t("settings.sync.scopeAppearanceTitle")}
            description={t("settings.sync.scopeAppearanceDesc")}
          >
            <SettingsToggle
              checked={draft.scope.workspaceAppearance}
              onChange={(next) =>
                updateScope((s) => ({ ...s, workspaceAppearance: next }))
              }
              ariaLabel={t("settings.sync.scopeAppearanceTitle")}
            />
          </SettingsRow>

          <SettingsRow
            title={t("settings.sync.scopeShortcutsTitle")}
            description={t("settings.sync.scopeShortcutsDesc")}
          >
            <SettingsToggle
              checked={draft.scope.workspaceShortcuts}
              onChange={(next) =>
                updateScope((s) => ({ ...s, workspaceShortcuts: next }))
              }
              ariaLabel={t("settings.sync.scopeShortcutsTitle")}
            />
          </SettingsRow>

          {/* AI Providers + E2EE-gated API Key sub-row */}
          <div className="py-[18px] space-y-3">
            <div className="flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-6 gap-y-3">
              <div className="min-w-[180px] sm:min-w-0 flex-1">
                <div className="text-[14px] leading-[20px] font-medium text-light-on-surface dark:text-dark-on-surface">
                  {t("settings.sync.scopeAiProvidersTitle")}
                </div>
                <div className="mt-0.5 text-[13px] leading-[20px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {t("settings.sync.scopeAiProvidersDesc")}
                </div>
              </div>
              <div className="shrink-0">
                <SettingsToggle
                  checked={draft.scope.aiProviders}
                  onChange={(next) =>
                    updateScope((s) => ({ ...s, aiProviders: next }))
                  }
                  ariaLabel={t("settings.sync.scopeAiProvidersTitle")}
                />
              </div>
            </div>

            <div className="ml-3 pl-3.5 border-l-2 border-light-outline-variant dark:border-dark-outline-variant flex flex-wrap sm:flex-nowrap items-center justify-between gap-x-6 gap-y-2.5">
              <div className="min-w-[180px] sm:min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[13px] leading-[19px] font-medium text-light-on-surface dark:text-dark-on-surface">
                    {t("settings.sync.scopeAiSecretsTitle")}
                  </span>
                  {draft.e2eeEnabled ? (
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-office-blue/12 dark:bg-dark-primary/20 text-office-blue dark:text-dark-primary inline-flex items-center gap-1 whitespace-nowrap shrink-0">
                      <ShieldCheck className="w-2.5 h-2.5 shrink-0" />
                      <span>{t("settings.sync.scopeAiSecretsE2eeReady")}</span>
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-medium border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant inline-flex items-center gap-1 whitespace-nowrap shrink-0">
                      <Lock className="w-2.5 h-2.5 shrink-0" />
                      <span>{t("settings.sync.scopeAiSecretsNeedE2ee")}</span>
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-[12.5px] leading-[19px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {draft.e2eeEnabled
                    ? t("settings.sync.scopeAiSecretsActiveDesc")
                    : draft.scope.aiSecretsE2ee
                    ? t("settings.sync.scopeAiSecretsLockedPresetDesc")
                    : t("settings.sync.scopeAiSecretsLockedOffDesc")}
                </div>
              </div>
              <div className="shrink-0">
                <SettingsToggle
                  checked={
                    draft.e2eeEnabled &&
                    draft.scope.aiProviders &&
                    draft.scope.aiSecretsE2ee
                  }
                  disabled={!draft.e2eeEnabled}
                  onChange={(next) =>
                    updateScope((s) => ({
                      ...s,
                      aiSecretsE2ee: next,
                      aiProviders: next ? true : s.aiProviders,
                    }))
                  }
                  ariaLabel={t("settings.sync.scopeAiSecretsTitle")}
                />
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Sub-group B: Per-App Data Sync */}
      <div className="mt-6">
        <div className="flex flex-wrap items-end justify-between gap-3 pb-2.5">
          <div className="min-w-0">
            <div className="text-[12px] font-semibold tracking-[0.02em] text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {t("settings.sync.scopeAppsHeading")}
            </div>
            <p className="mt-0.5 text-[12.5px] leading-[19px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {t("settings.sync.scopeAppsDesc")}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-[12px] shrink-0">
            <span className="font-mono tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {t("settings.sync.scopeEstimatedSize", {
                size: formatBytes(totalSelectedAppBytes),
              })}
            </span>
            <button
              type="button"
              onClick={() => handleSelectPresetApps("cross")}
              className={`${PRESET_PILL_BASE} border-[#E2E2E2] dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/50 hover:text-light-on-surface dark:hover:text-dark-on-surface`}
            >
              {t("settings.sync.scopePresetCross")}
            </button>
            <button
              type="button"
              onClick={() => handleSelectPresetApps("default")}
              className={`${PRESET_PILL_BASE} border-[#E2E2E2] dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/50 hover:text-light-on-surface dark:hover:text-dark-on-surface`}
            >
              {t("settings.sync.scopePresetDefault")}
            </button>
          </div>
        </div>

        <div className="border-t border-b border-light-outline-variant/85 dark:border-dark-outline-variant/80 divide-y divide-light-outline-variant/85 dark:divide-dark-outline-variant/80">
          {installedBusinessApps.length === 0 ? (
            <div className="py-4 text-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {t("settings.sync.scopeEmptyApps")}
            </div>
          ) : (
            installedBusinessApps.map((app) => {
              const stat = statsByPluginId.get(app.id);
              const isLocalOnly = stat?.syncMode === "local_only";
              const enabled = !isLocalOnly && isPluginDataSyncEnabled(draft.scope, app.id);
              const isDesktopOnly =
                app.platforms.length > 0 && !app.platforms.includes("android");
              const isFineGrained = stat
                ? stat.syncMode === "fine_grained"
                : app.id === "com.uoffice.notes" ||
                  app.id === "com.uoffice.ledger" ||
                  app.id === "com.uoffice.official-doc";
              const displayName =
                locale === "en-US" && app.nameEn ? app.nameEn : app.name;
              const modeHint = isLocalOnly
                ? t("settings.sync.scopeModeLocalOnlyHint")
                : isFineGrained
                ? t("settings.sync.scopeModeFineHint")
                : t("settings.sync.scopeModeGenericHint");

              return (
                <div
                  key={app.id}
                  className={`py-3.5 flex items-center justify-between gap-4 ${
                    isAndroid && isDesktopOnly ? "opacity-60" : ""
                  }`}
                >
                  <div className="flex items-start gap-3 min-w-0 flex-1">
                    <div className="w-9 h-9 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant/80 flex items-center justify-center shrink-0 mt-0.5">
                      <PluginIcon
                        name={app.icon}
                        pluginId={app.id}
                        iconUrl={app.iconUrl}
                        className="w-[18px] h-[18px] text-light-on-surface dark:text-dark-on-surface"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[14px] leading-[20px] font-medium text-light-on-surface dark:text-dark-on-surface">
                          {displayName}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[11px] border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                          {isLocalOnly
                            ? t("settings.sync.scopeModeLocalOnly")
                            : isFineGrained
                            ? t("settings.sync.scopeModeFine")
                            : t("settings.sync.scopeModeGeneric")}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] whitespace-nowrap shrink-0 ${
                            isDesktopOnly
                              ? "border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant"
                              : "bg-office-blue/10 dark:bg-dark-primary/18 text-office-blue dark:text-dark-primary font-medium"
                          }`}
                        >
                          {isDesktopOnly
                            ? t("settings.sync.scopePlatformDesktopOnly")
                            : t("settings.sync.scopePlatformCross")}
                        </span>
                        <span className="font-mono tabular-nums text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {formatBytes(stat?.totalBytes ?? 0)}
                        </span>
                        {stat?.oversizedWarning && (
                          <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-light-warning/12 dark:bg-dark-warning/18 border border-light-warning/30 text-light-warning dark:text-dark-warning inline-flex items-center gap-1 whitespace-nowrap shrink-0">
                            <AlertTriangle className="w-3 h-3 shrink-0" />
                            <span>{t("settings.sync.scopeOversizedBadge")}</span>
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[12.5px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {modeHint}
                        {stat && stat.keyCount > 0
                          ? t("settings.sync.scopeKeyCountSuffix", {
                              count: stat.keyCount,
                            })
                          : ""}
                      </div>
                    </div>
                  </div>
                  <div className="shrink-0">
                    <SettingsToggle
                      checked={enabled}
                      disabled={isLocalOnly}
                      onChange={(next) =>
                        updateScope((s) => togglePluginInScope(s, app.id, next))
                      }
                      ariaLabel={displayName}
                    />
                  </div>
                </div>
              );
            })
          )}
        </div>

        {/* Remote-only plugin data rows */}
        {remoteOnlyPluginData.length > 0 && (
          <div className="mt-2.5 flex flex-col gap-2">
            {remoteOnlyPluginData.map((remote) => {
              const catalog = catalogById.get(remote.pluginId);
              const displayName =
                (locale === "en-US" && catalog?.nameEn
                  ? catalog.nameEn
                  : catalog?.name) || remote.pluginId;
              const installingThis = installingRemoteId === remote.pluginId;

              return (
                <div
                  key={remote.pluginId}
                  className="rounded-xl border border-dashed border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low/50 dark:bg-dark-surface-container-low/50 px-3.5 py-3 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3 min-w-0 flex-1">
                    <div className="w-8 h-8 rounded-lg bg-light-surface dark:bg-dark-surface-container border border-light-outline-variant/80 dark:border-dark-outline-variant/80 flex items-center justify-center shrink-0">
                      <PluginIcon
                        name={catalog?.icon ?? "puzzle"}
                        pluginId={remote.pluginId}
                        iconUrl={catalog?.iconUrl}
                        className="w-4 h-4 text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[13px] font-medium text-light-on-surface dark:text-dark-on-surface">
                          {displayName}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[11px] bg-office-blue/10 dark:bg-dark-primary/18 text-office-blue dark:text-dark-primary font-medium whitespace-nowrap shrink-0">
                          {t("settings.sync.scopeRemoteOnlyBadge")}
                        </span>
                        <span className="px-2 py-0.5 rounded-full text-[11px] border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant font-mono tabular-nums whitespace-nowrap shrink-0">
                          {t("settings.sync.scopeRemoteOnlyMeta", {
                            size: formatBytes(remote.totalBytes),
                          })}
                        </span>
                      </div>
                      <div className="mt-0.5 text-[12px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {t("settings.sync.scopeRemoteOnlyDesc")}
                      </div>
                    </div>
                  </div>
                  <SettingsPillButton
                    disabled={installingThis || reconciling || busy}
                    onClick={() =>
                      void handleInstallRemotePlugin(remote.pluginId, displayName)
                    }
                  >
                    {installingThis ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {installingThis
                        ? t("settings.sync.scopeInstallingBtn")
                        : t("settings.sync.scopeInstallAndSyncBtn")}
                    </span>
                  </SettingsPillButton>
                </div>
              );
            })}
          </div>
        )}

        <div className="mt-2.5 text-[12px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant flex flex-wrap items-center justify-between gap-2">
          <span>{t("settings.sync.scopeSafetyHint")}</span>
          <span className="text-office-blue dark:text-dark-primary">
            {t("settings.sync.scopeConflictHint")}
          </span>
        </div>
      </div>

      {/* Collapsible Advanced Settings */}
      <SettingsDisclosure
        label={advancedSummaryLabel}
        open={advancedOpen}
        onToggle={() => setAdvancedOpen((v) => !v)}
      >
        <div>
          <SettingsRow
            title={t("settings.sync.autoSyncLabel")}
            description={
              draft.autoSync
                ? draft.syncOnChange
                  ? t("settings.sync.autoSyncSummaryRealtime", { mins: draft.intervalMins })
                  : t("settings.sync.autoSyncSummaryScheduled", { mins: draft.intervalMins })
                : t("settings.sync.autoSyncOff")
            }
          >
            <SettingsToggle
              checked={draft.autoSync}
              onChange={(next) => updateDraft({ autoSync: next })}
              ariaLabel={t("settings.sync.autoSyncLabel")}
            />
          </SettingsRow>

          <SettingsRow
            title={t("settings.sync.syncOnChangeLabel")}
            description={t("settings.sync.syncOnChangeDesc")}
          >
            <SettingsToggle
              checked={draft.syncOnChange}
              disabled={!draft.autoSync}
              onChange={(next) => updateDraft({ syncOnChange: next })}
              ariaLabel={t("settings.sync.syncOnChangeLabel")}
            />
          </SettingsRow>

          <SettingsRow
            title={t("settings.sync.intervalLabel")}
            description={t("settings.sync.intervalDesc")}
          >
            <SettingsPillSelect<string>
              value={String(draft.intervalMins)}
              onChange={(val) =>
                updateDraft({ intervalMins: Number.parseInt(val, 10) || 15 })
              }
              options={intervalOptions}
              disabled={!draft.autoSync}
              ariaLabel={t("settings.sync.intervalLabel")}
              minWidth={128}
            />
          </SettingsRow>

          <SettingsRow
            title={t("settings.sync.deviceNameLabel")}
            description={
              config?.deviceId
                ? t("settings.sync.deviceIdTooltip", { id: config.deviceId })
                : undefined
            }
          >
            <input
              type="text"
              value={draft.deviceName}
              onChange={(e) => updateDraft({ deviceName: e.target.value })}
              placeholder={t("settings.sync.deviceNamePlaceholder")}
              aria-label={t("settings.sync.deviceNameLabel")}
              className={`${FIELD_INPUT_BASE} w-full sm:w-[220px]`}
            />
          </SettingsRow>

          {mode === "jianguoyun" && (
            <div className="py-4 border-b border-light-outline-variant/85 dark:border-dark-outline-variant/80 flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <label className={FIELD_LABEL_CLS}>{t("settings.sync.webdavUrlLabel")}</label>
                <input
                  type="text"
                  value={draft.webdav.url}
                  onChange={(e) => updateWebdav({ url: e.target.value })}
                  placeholder={JIANGUOYUN_DEFAULT_URL}
                  className={FIELD_INPUT_MONO}
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div className="sm:col-span-2 flex flex-col gap-1.5">
                  <label className={FIELD_LABEL_CLS}>{t("settings.sync.remotePathLabel")}</label>
                  <input
                    type="text"
                    value={draft.webdav.remotePath}
                    onChange={(e) => updateWebdav({ remotePath: e.target.value })}
                    placeholder={DEFAULT_REMOTE_PATH}
                    className={FIELD_INPUT_MONO}
                  />
                </div>
                <div className="flex flex-col gap-1.5">
                  <label className={FIELD_LABEL_CLS}>{t("settings.sync.concurrencyLabel")}</label>
                  <input
                    type="number"
                    min={1}
                    max={8}
                    value={draft.webdav.concurrency}
                    onChange={(e) => {
                      const num = Number.parseInt(e.target.value, 10);
                      updateWebdav({
                        concurrency: Number.isFinite(num) ? Math.max(1, Math.min(8, num)) : 2,
                      });
                    }}
                    className={FIELD_INPUT_MONO}
                  />
                </div>
              </div>
            </div>
          )}

          {mode === "local_folder" && !isAndroid && (
            <SettingsRow
              title={t("settings.sync.exportMdLabel")}
              description={t("settings.sync.exportMdDesc")}
            >
              <SettingsToggle
                checked={draft.localFolder.exportReadableMarkdown}
                onChange={(next) =>
                  updateLocalFolder({ exportReadableMarkdown: next })
                }
                ariaLabel={t("settings.sync.exportMdLabel")}
              />
            </SettingsRow>
          )}

          <SettingsRow
            title={t("settings.sync.e2eeSimpleTitle")}
            description={t("settings.sync.e2eeSimpleDesc")}
            align="start"
            borderless={!draft.e2eeEnabled}
          >
            <SettingsToggle
              checked={draft.e2eeEnabled}
              onChange={(next) => updateDraft({ e2eeEnabled: next })}
              ariaLabel={t("settings.sync.e2eeSimpleTitle")}
            />
          </SettingsRow>

          {draft.e2eeEnabled && (
            <div className="pb-4 flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className={FIELD_LABEL_CLS}>{t("settings.sync.e2eePassLabel")}</label>
                  {hasSavedE2eePass && (
                    <SavedBadge label={t("settings.sync.e2eeKeychainSaved")} />
                  )}
                  {draft.clearE2eePassphrase && (
                    <span className="text-[11px] px-2 py-0.5 rounded-full bg-light-warning/15 text-light-warning dark:text-dark-warning whitespace-nowrap shrink-0">
                      {t("settings.sync.willClearOnSave")}
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <input
                      type={showE2eePassphrase ? "text" : "password"}
                      value={draft.e2eePassphrase}
                      onChange={(e) =>
                        updateDraft({
                          e2eePassphrase: e.target.value,
                          clearE2eePassphrase: false,
                        })
                      }
                      placeholder={
                        hasSavedE2eePass
                          ? t("settings.sync.e2eePassPlaceholderSaved")
                          : t("settings.sync.e2eePassPlaceholderNew")
                      }
                      className={`${FIELD_INPUT_MONO} w-full pr-9`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowE2eePassphrase((v) => !v)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
                      aria-label={
                        showE2eePassphrase
                          ? t("settings.sync.hidePassphrase")
                          : t("settings.sync.showPassphrase")
                      }
                    >
                      {showE2eePassphrase ? (
                        <EyeOff className="w-4 h-4" />
                      ) : (
                        <Eye className="w-4 h-4" />
                      )}
                    </button>
                  </div>

                  {config?.hasE2eePassphrase && (
                    <button
                      type="button"
                      title={
                        draft.clearE2eePassphrase
                          ? t("settings.sync.undoClearPassphrase")
                          : t("settings.sync.clearPassphrase")
                      }
                      onClick={() =>
                        updateDraft({
                          clearE2eePassphrase: !draft.clearE2eePassphrase,
                          e2eePassphrase: "",
                        })
                      }
                      className={ICON_BTN_CLS}
                    >
                      {draft.clearE2eePassphrase ? (
                        <Undo2 className="w-4 h-4" />
                      ) : (
                        <Trash2 className="w-4 h-4" />
                      )}
                    </button>
                  )}
                </div>
              </div>

              {effectiveProvider === "local_folder" && (
                <div className="px-3.5 py-2.5 rounded-lg bg-light-warning/10 dark:bg-dark-warning/15 text-[13px] leading-[20px] text-light-warning dark:text-dark-warning flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{t("settings.sync.e2eeLocalWarning")}</span>
                </div>
              )}
            </div>
          )}
        </div>
      </SettingsDisclosure>

      {/* Collapsible Recent Sync History */}
      <SettingsDisclosure
        label={`${t("settings.sync.historyTitle")} (${recentHistory.length})`}
        open={historyOpen}
        onToggle={() => setHistoryOpen((v) => !v)}
      >
        {recentHistory.length === 0 ? (
          <div className="py-4 text-[13px] leading-[20px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {t("settings.sync.historyEmpty")}
          </div>
        ) : (
          <div className="divide-y divide-light-outline-variant/75 dark:divide-dark-outline-variant/70">
            {recentHistory.map((item, idx) => (
              <div key={`${item.timestamp}-${idx}`} className="py-3 flex flex-col gap-1">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                  <div className="flex items-center gap-2 min-w-0">
                    {item.ok ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-light-success dark:text-dark-success shrink-0" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 text-light-error dark:text-dark-error shrink-0" />
                    )}
                    <span className="px-2 py-0.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-[11px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                      {providerShortLabel(item.provider, config?.webdav?.url, t)}
                    </span>
                    <span className="font-mono text-[12px] tabular-nums text-light-on-surface dark:text-dark-on-surface truncate">
                      {formatRunSummary(item, t)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5 font-mono text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                    <span>{formatDuration(item.durationMs)}</span>
                    <span title={formatAbsoluteTime(item.timestamp)}>
                      {formatRelativeTime(item.timestamp, t)}
                    </span>
                  </div>
                </div>

                {!item.ok && item.message && (
                  <div className="text-[12px] text-light-error dark:text-dark-error pl-5 break-words">
                    {item.message}
                  </div>
                )}

                {item.conflictTitles && item.conflictTitles.length > 0 && (
                  <div className="pl-5 pt-0.5 text-[12px] text-light-warning dark:text-dark-warning flex flex-wrap items-center gap-1.5">
                    <span className="font-medium">{t("settings.sync.conflictCopies")}</span>
                    {item.conflictTitles.map((title, cIdx) => (
                      <span
                        key={`${title}-${cIdx}`}
                        className="px-2 py-0.5 rounded-full bg-light-warning/15 border border-light-warning/30 text-[11.5px]"
                      >
                        {title}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </SettingsDisclosure>
    </form>
  );
}
