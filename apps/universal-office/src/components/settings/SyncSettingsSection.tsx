import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  FolderOpen,
  Info,
  KeyRound,
  Laptop,
  Loader2,
  Lock,
  PlugZap,
  RefreshCw,
  Save,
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
import { useIsAndroid } from "@/hooks/useLayoutMode";
import { useT, type I18nKey } from "@/i18n";
import {
  tauriBridge,
  type LocalFolderSyncConfig,
  type S3SyncConfig,
  type SyncConfigInput,
  type SyncConfigView,
  type SyncProviderKind,
  type SyncRunResult,
  type SyncTestResult,
  type WebDavSyncConfig,
} from "@/services/tauriBridge";
import { useSettingsStore } from "@/stores/settingsStore";
import { useSyncStore } from "@/stores/syncStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

type TranslateFn = (key: I18nKey, vars?: Record<string, string | number>) => string;
type S3PresetKind = "r2" | "minio" | "oss" | "aws";

interface SyncDraft {
  enabled: boolean;
  provider: SyncProviderKind;
  autoSync: boolean;
  intervalMins: number;
  e2eeEnabled: boolean;
  deviceName: string;
  webdav: WebDavSyncConfig;
  s3: S3SyncConfig;
  localFolder: LocalFolderSyncConfig;
  webdavPassword: string;
  clearWebdavPassword: boolean;
  s3SecretKey: string;
  clearS3SecretKey: boolean;
  e2eePassphrase: string;
  clearE2eePassphrase: boolean;
}

const DEFAULT_WEBDAV: WebDavSyncConfig = {
  url: "",
  username: "",
  remotePath: "/UniversalOffice/",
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

function stripLeadingStepNumber(label: string): string {
  return label.replace(/^\d+\.\s*/, "");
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
  if (!cfg) {
    return {
      enabled: false,
      provider: "none",
      autoSync: true,
      intervalMins: 15,
      e2eeEnabled: false,
      deviceName: defaultDeviceName,
      webdav: { ...DEFAULT_WEBDAV },
      s3: { ...DEFAULT_S3 },
      localFolder: { ...DEFAULT_LOCAL_FOLDER },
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
    provider: cfg.provider ?? "none",
    autoSync: Boolean(cfg.autoSync),
    intervalMins: cfg.intervalMins || 15,
    e2eeEnabled: Boolean(cfg.e2eeEnabled),
    deviceName: cfg.deviceName || defaultDeviceName,
    webdav: {
      url: cfg.webdav?.url ?? "",
      username: cfg.webdav?.username ?? "",
      remotePath: cfg.webdav?.remotePath || "/UniversalOffice/",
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
    webdavPassword: "",
    clearWebdavPassword: false,
    s3SecretKey: "",
    clearS3SecretKey: false,
    e2eePassphrase: "",
    clearE2eePassphrase: false,
  };
}

function providerShortLabel(provider: string | undefined, t: TranslateFn): string {
  switch (provider) {
    case "webdav":
      return t("settings.sync.providerWebdav");
    case "s3":
      return t("settings.sync.providerS3");
    case "local_folder":
      return t("settings.sync.providerLocal");
    default:
      return t("settings.sync.providerNone");
  }
}

function providerDescription(
  provider: SyncProviderKind,
  isAndroid: boolean,
  t: TranslateFn
): string {
  switch (provider) {
    case "webdav":
      return t("settings.sync.cardWebdavDesc");
    case "s3":
      return t("settings.sync.cardS3Desc");
    case "local_folder":
      return isAndroid
        ? t("settings.sync.localFolderAndroidHint")
        : t("settings.sync.cardLocalDesc");
    default:
      return t("settings.sync.selectProviderPrompt");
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
  const parts = [
    t("settings.sync.runUploaded", { count: run.uploaded }),
    t("settings.sync.runDownloaded", { count: run.downloaded }),
    ...(run.deleted > 0 ? [t("settings.sync.runDeleted", { count: run.deleted })] : []),
    ...(run.conflicts > 0 ? [t("settings.sync.runConflicts", { count: run.conflicts })] : []),
    t("settings.sync.runSkipped", { count: run.skipped }),
  ];
  return parts.join(" · ");
}

export function SyncSettingsSection() {
  const { t } = useT();
  const isAndroid = useIsAndroid();
  const config = useSyncStore((s) => s.config);
  const status = useSyncStore((s) => s.status);
  const loading = useSyncStore((s) => s.loading);
  const testing = useSyncStore((s) => s.testing);
  const initialized = useSyncStore((s) => s.initialized);
  const lastError = useSyncStore((s) => s.lastError);
  const init = useSyncStore((s) => s.init);
  const saveConfig = useSyncStore((s) => s.saveConfig);
  const testConnection = useSyncStore((s) => s.testConnection);
  const syncNow = useSyncStore((s) => s.syncNow);

  const systemInfo = useSettingsStore((s) => s.systemInfo);
  const addToast = useWorkspaceStore((s) => s.addToast);

  const defaultDeviceName = t("settings.sync.defaultDeviceName");

  const [draft, setDraft] = useState<SyncDraft>(() =>
    buildDraftFromConfig(config, defaultDeviceName)
  );
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  const [showWebdavPassword, setShowWebdavPassword] = useState(false);
  const [showS3Secret, setShowS3Secret] = useState(false);
  const [showE2eePassphrase, setShowE2eePassphrase] = useState(false);

  const [webdavPresetHint, setWebdavPresetHint] = useState<string | null>(null);
  const [s3PresetHint, setS3PresetHint] = useState<S3PresetKind | null>(null);
  const [testResult, setTestResult] = useState<SyncTestResult | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);

  useEffect(() => {
    if (!initialized) {
      void init();
    }
  }, [initialized, init]);

  useEffect(() => {
    if (config && !dirty) {
      setDraft(buildDraftFromConfig(config, defaultDeviceName));
    }
  }, [config, dirty, defaultDeviceName]);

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

  const buildConfigInput = (): SyncConfigInput => ({
    enabled: draft.enabled && draft.provider !== "none",
    provider: draft.provider,
    autoSync: draft.autoSync,
    intervalMins: Math.max(1, Math.round(draft.intervalMins || 15)),
    e2eeEnabled: draft.e2eeEnabled,
    deviceName: draft.deviceName.trim() || null,
    webdav: {
      url: draft.webdav.url.trim(),
      username: draft.webdav.username.trim(),
      remotePath: draft.webdav.remotePath.trim() || "/UniversalOffice/",
      concurrency: Math.max(1, Math.min(8, Math.round(draft.webdav.concurrency || 2))),
    },
    s3: {
      endpoint: draft.s3.endpoint.trim(),
      region: draft.s3.region.trim() || "auto",
      bucket: draft.s3.bucket.trim(),
      accessKeyId: draft.s3.accessKeyId.trim(),
      prefix: draft.s3.prefix.trim() || "universal-office/",
      forcePathStyle: draft.s3.forcePathStyle,
    },
    localFolder: {
      path: draft.localFolder.path.trim(),
      exportReadableMarkdown: draft.localFolder.exportReadableMarkdown,
    },
    webdavPassword: draft.clearWebdavPassword
      ? undefined
      : draft.webdavPassword.trim() || undefined,
    clearWebdavPassword: draft.clearWebdavPassword ? true : undefined,
    s3SecretKey: draft.clearS3SecretKey
      ? undefined
      : draft.s3SecretKey.trim() || undefined,
    clearS3SecretKey: draft.clearS3SecretKey ? true : undefined,
    e2eePassphrase: draft.clearE2eePassphrase
      ? undefined
      : draft.e2eePassphrase.trim() || undefined,
    clearE2eePassphrase: draft.clearE2eePassphrase ? true : undefined,
  });

  const handleSelectProvider = (provider: SyncProviderKind) => {
    setDraft((prev) => ({
      ...prev,
      provider,
      enabled: provider === "none" ? false : prev.provider === "none" ? true : prev.enabled,
    }));
    setDirty(true);
    setTestResult(null);
  };

  const handleToggleMasterEnabled = (nextEnabled: boolean) => {
    setDraft((prev) => ({
      ...prev,
      enabled: nextEnabled,
      provider: nextEnabled && prev.provider === "none" ? "webdav" : prev.provider,
    }));
    setDirty(true);
    setTestResult(null);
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

  const handleTestConnection = async () => {
    setTestResult(null);
    const res = await testConnection(buildConfigInput());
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

  const handleSave = async (e?: React.FormEvent) => {
    e?.preventDefault();
    const input = buildConfigInput();

    if (input.enabled) {
      if (input.provider === "webdav" && !input.webdav.url) {
        addToast(t("settings.sync.toastNeedWebdavUrl"), "error");
        return;
      }
      if (input.provider === "s3" && (!input.s3.endpoint || !input.s3.bucket)) {
        addToast(t("settings.sync.toastNeedS3Fields"), "error");
        return;
      }
      if (input.provider === "local_folder" && !input.localFolder.path) {
        addToast(t("settings.sync.toastNeedLocalPath"), "error");
        return;
      }
      const hasE2ee =
        (!draft.clearE2eePassphrase && Boolean(config?.hasE2eePassphrase)) ||
        Boolean(draft.e2eePassphrase.trim());
      if (input.e2eeEnabled && !hasE2ee) {
        addToast(t("settings.sync.toastNeedE2eePass"), "error");
        return;
      }
    }

    setSaving(true);
    try {
      const saved = await saveConfig(input);
      setDraft(buildDraftFromConfig(saved, defaultDeviceName));
      setDirty(false);
      addToast(
        saved.enabled && saved.provider !== "none"
          ? t("settings.sync.toastSavedEnabled", {
              provider: providerShortLabel(saved.provider, t),
            })
          : t("settings.sync.toastSavedDisabled"),
        "success"
      );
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

  const handleSyncNow = async () => {
    if (dirty) {
      const input = buildConfigInput();
      setSaving(true);
      try {
        const saved = await saveConfig(input);
        setDraft(buildDraftFromConfig(saved, defaultDeviceName));
        setDirty(false);
      } catch (err) {
        addToast(
          t("settings.sync.toastSaveBeforeSyncFailed", {
            reason: extractErrorMessage(err, t("common.unknownError")),
          }),
          "error"
        );
        setSaving(false);
        return;
      } finally {
        setSaving(false);
      }
    }
    await syncNow(false);
  };

  const isSavedActive = Boolean(config?.enabled && config.provider !== "none");
  const isDraftActive = Boolean(draft.enabled && draft.provider !== "none");
  const latestRun = status.lastResult ?? status.history[0] ?? null;
  const lastSyncFailed = Boolean(latestRun && !latestRun.ok);
  const recentHistory = useMemo(() => status.history.slice(0, 8), [status.history]);

  const showJianguoyunHint =
    draft.webdav.url.toLowerCase().includes("jianguoyun.com") ||
    webdavPresetHint === "jianguoyun";

  const statusBadgeText = isSavedActive
    ? t("settings.sync.statusEnabled", {
        provider: providerShortLabel(config?.provider, t),
      })
    : t("settings.sync.statusDisabled");

  const hasSavedWebdavPwd = Boolean(config?.hasWebdavPassword) && !draft.clearWebdavPassword;
  const hasSavedS3Secret = Boolean(config?.hasS3Secret) && !draft.clearS3SecretKey;
  const hasSavedE2eePass = Boolean(config?.hasE2eePassphrase) && !draft.clearE2eePassphrase;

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

  const providerOptions = useMemo<Array<PillSelectOption<SyncProviderKind>>>(() => {
    const opts: Array<PillSelectOption<SyncProviderKind>> = [
      { value: "none", label: t("settings.sync.providerNone") },
      { value: "webdav", label: t("settings.sync.providerWebdav") },
      { value: "s3", label: t("settings.sync.providerS3") },
    ];
    if (!isAndroid || draft.provider === "local_folder") {
      opts.push({
        value: "local_folder",
        label: isAndroid
          ? `${t("settings.sync.providerLocal")} (${t("settings.sync.desktopOnlyBadge")})`
          : t("settings.sync.providerLocal"),
      });
    }
    return opts;
  }, [isAndroid, draft.provider, t]);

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

  const syncNowTitle =
    !isSavedActive && !isDraftActive
      ? t("settings.sync.syncNowDisabledTip")
      : dirty
      ? t("settings.sync.syncNowDirtyTip")
      : t("settings.sync.syncNowReadyTip");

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

  return (
    <form onSubmit={(e) => void handleSave(e)} className="flex flex-col">
      {/* Page Header */}
      <SettingsPageHeader
        title={t("settings.sync.title")}
        subtitle={t("settings.sync.subtitle")}
        action={
          <div className="flex items-center gap-2">
            <SettingsPillButton
              disabled={status.syncing || saving || loading || (!isSavedActive && !isDraftActive)}
              onClick={() => void handleSyncNow()}
              title={syncNowTitle}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${status.syncing ? "animate-spin" : ""}`} />
              <span>
                {status.syncing ? t("settings.sync.syncing") : t("settings.sync.syncNowBtn")}
              </span>
            </SettingsPillButton>
            <SettingsPillButton
              type="submit"
              variant="primary"
              disabled={saving || loading}
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>{saving ? t("common.saving") : t("settings.sync.saveBtn")}</span>
            </SettingsPillButton>
          </div>
        }
      />

      {/* Quiet Live Status Strip (Card-Free) */}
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

          {latestRun && (
            <span className="text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {latestRun.ok ? (
                <span className="font-mono tabular-nums text-[12px]">
                  · {formatRunSummary(latestRun, t)}
                  {latestRun.durationMs > 0 &&
                    t("settings.sync.runDuration", {
                      duration: formatDuration(latestRun.durationMs),
                    })}
                </span>
              ) : (
                <span className="text-light-error dark:text-dark-error">
                  · {t("settings.sync.lastFailed", { message: latestRun.message })}
                </span>
              )}
            </span>
          )}
        </div>

        {(config?.deviceName || draft.deviceName) && (
          <span
            title={
              config?.deviceId
                ? t("settings.sync.deviceIdTooltip", { id: config.deviceId })
                : undefined
            }
            className="h-[26px] px-2.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
          >
            <Laptop className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0" />
            <span className="max-w-[160px] truncate">
              {config?.deviceName || draft.deviceName}
            </span>
          </span>
        )}
      </div>

      {/* Group 1: Sync Mode / Provider & Policy */}
      <SettingsGroupHeading
        first
        title={stripLeadingStepNumber(t("settings.sync.step1Title"))}
      />

      <div>
        <SettingsRow
          title={t("settings.sync.masterToggle")}
          description={
            draft.provider !== "none" && !draft.enabled
              ? t("settings.sync.disabledKeepParamsHint")
              : t("settings.sync.step1Desc")
          }
        >
          <SettingsToggle
            checked={draft.enabled && draft.provider !== "none"}
            onChange={handleToggleMasterEnabled}
            ariaLabel={t("settings.sync.masterToggle")}
          />
        </SettingsRow>

        <SettingsRow
          title={providerShortLabel(draft.provider, t)}
          description={providerDescription(draft.provider, isAndroid, t)}
        >
          <SettingsPillSelect<SyncProviderKind>
            value={draft.provider}
            onChange={handleSelectProvider}
            options={providerOptions}
            ariaLabel={stripLeadingStepNumber(t("settings.sync.step1Title"))}
            minWidth={172}
          />
        </SettingsRow>

        <SettingsRow
          title={t("settings.sync.autoSyncLabel")}
          description={
            draft.autoSync
              ? t("settings.sync.intervalMinutes", { mins: draft.intervalMins })
              : t("settings.sync.autoSyncOff")
          }
        >
          <SettingsToggle
            checked={draft.autoSync}
            onChange={(next) => updateDraft({ autoSync: next })}
            ariaLabel={t("settings.sync.autoSyncLabel")}
          />
        </SettingsRow>

        <SettingsRow title={t("settings.sync.intervalLabel")}>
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
            className={`${FIELD_INPUT_BASE} w-full sm:w-[240px]`}
          />
        </SettingsRow>
      </div>

      {/* Group 2: Adapter Configuration (only when provider !== "none") */}
      {draft.provider !== "none" && (
        <>
          <SettingsGroupHeading
            title={stripLeadingStepNumber(t("settings.sync.step2Title"))}
            action={
              <div className="flex items-center gap-3">
                <span className="text-[12.5px] font-medium text-office-blue dark:text-dark-primary">
                  {providerShortLabel(draft.provider, t)}
                </span>
                <button
                  type="button"
                  onClick={() => handleSelectProvider("none")}
                  className="text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-error dark:hover:text-dark-error whitespace-nowrap shrink-0 transition-colors"
                >
                  {t("settings.sync.disableSyncBtn")}
                </button>
              </div>
            }
          />

          {/* WebDAV Adapter Form */}
          {draft.provider === "webdav" && (
            <div className="pt-5 flex flex-col gap-4">
              {/* Quick Presets */}
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant mr-0.5">
                  {t("settings.sync.quickPresets")}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    updateWebdav({
                      url: "https://dav.jianguoyun.com/dav/",
                      remotePath: "/UniversalOffice/",
                      concurrency: 2,
                    });
                    setWebdavPresetHint("jianguoyun");
                  }}
                  className={`${PRESET_PILL_BASE} ${
                    showJianguoyunHint
                      ? "border-office-blue/60 bg-light-secondary-container/45 dark:bg-dark-secondary-container/45 text-office-blue dark:text-dark-primary"
                      : "border-[#E2E2E2] dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/50 hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  }`}
                >
                  {t("settings.sync.presetJianguoyun")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    updateWebdav({
                      url: "http://192.168.1.100:5005/",
                      remotePath: "/UniversalOffice/",
                      concurrency: 4,
                    });
                    setWebdavPresetHint("nas");
                  }}
                  className={`${PRESET_PILL_BASE} ${
                    !showJianguoyunHint && webdavPresetHint === "nas"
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
                      remotePath: "/UniversalOffice/",
                      concurrency: 4,
                    });
                    setWebdavPresetHint("alist");
                  }}
                  className={`${PRESET_PILL_BASE} ${
                    !showJianguoyunHint && webdavPresetHint === "alist"
                      ? "border-office-blue/60 bg-light-secondary-container/45 dark:bg-dark-secondary-container/45 text-office-blue dark:text-dark-primary"
                      : "border-[#E2E2E2] dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/50 hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  }`}
                >
                  {t("settings.sync.presetAlist")}
                </button>
              </div>

              {showJianguoyunHint && (
                <div className="px-3.5 py-2.5 rounded-lg bg-light-secondary-container/40 dark:bg-dark-secondary-container/35 text-[13px] leading-[20px] text-light-on-surface dark:text-dark-on-surface flex items-start gap-2">
                  <Info className="w-4 h-4 text-office-blue dark:text-dark-primary shrink-0 mt-0.5" />
                  <span>{t("settings.sync.hintJianguoyun")}</span>
                </div>
              )}
              {!showJianguoyunHint && webdavPresetHint === "nas" && (
                <div className="px-3.5 py-2.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low text-[13px] leading-[20px] text-light-on-surface-variant dark:text-dark-on-surface-variant flex items-start gap-2">
                  <Info className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{t("settings.sync.hintNas")}</span>
                </div>
              )}
              {!showJianguoyunHint && webdavPresetHint === "alist" && (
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
                  placeholder="https://dav.jianguoyun.com/dav/"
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
                    {hasSavedWebdavPwd && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-light-success/12 dark:bg-dark-success/15 text-light-success dark:text-dark-success inline-flex items-center gap-1 whitespace-nowrap shrink-0">
                        <KeyRound className="w-2.5 h-2.5 shrink-0" />
                        <span>{t("settings.sync.keychainSaved")}</span>
                      </span>
                    )}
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
                    placeholder="/UniversalOffice/"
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

          {/* S3 Adapter Form */}
          {draft.provider === "s3" && (
            <div className="pt-5 flex flex-col gap-4">
              {/* Quick Presets */}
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
                    {hasSavedS3Secret && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-light-success/12 dark:bg-dark-success/15 text-light-success dark:text-dark-success inline-flex items-center gap-1 whitespace-nowrap shrink-0">
                        <KeyRound className="w-2.5 h-2.5 shrink-0" />
                        <span>{t("settings.sync.keychainSaved")}</span>
                      </span>
                    )}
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

          {/* Local Folder Mirror Adapter Form */}
          {draft.provider === "local_folder" && isAndroid && (
            <div className="mt-4 px-3.5 py-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low text-[13px] leading-[20px] text-light-on-surface-variant dark:text-dark-on-surface-variant flex items-start gap-2">
              <Info className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{t("settings.sync.localFolderAndroidHint")}</span>
            </div>
          )}

          {draft.provider === "local_folder" && !isAndroid && (
            <div className="pt-5 flex flex-col gap-4">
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

              <div className="border-t border-light-outline-variant/85 dark:border-dark-outline-variant/80">
                <SettingsRow
                  title={t("settings.sync.exportMdLabel")}
                  description={t("settings.sync.exportMdDesc")}
                  borderless
                >
                  <SettingsToggle
                    checked={draft.localFolder.exportReadableMarkdown}
                    onChange={(next) =>
                      updateLocalFolder({ exportReadableMarkdown: next })
                    }
                    ariaLabel={t("settings.sync.exportMdLabel")}
                  />
                </SettingsRow>
              </div>
            </div>
          )}
        </>
      )}

      {/* Group 3: End-to-End Encryption (E2EE) */}
      <SettingsGroupHeading title={t("settings.sync.e2eeBadge")} />

      <div>
        <SettingsRow
          title={t("settings.sync.e2eeTitle")}
          description={t("settings.sync.e2eeDesc")}
          align="start"
          borderless={!draft.e2eeEnabled}
        >
          <SettingsToggle
            checked={draft.e2eeEnabled}
            onChange={(next) => updateDraft({ e2eeEnabled: next })}
            ariaLabel={t("settings.sync.e2eeTitle")}
          />
        </SettingsRow>

        {draft.e2eeEnabled && (
          <div className="py-4 flex flex-col gap-3">
            <div className="flex flex-col gap-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className={FIELD_LABEL_CLS}>{t("settings.sync.e2eePassLabel")}</label>
                {hasSavedE2eePass && (
                  <span className="text-[11px] px-2 py-0.5 rounded-full bg-light-success/12 dark:bg-dark-success/15 text-light-success dark:text-dark-success inline-flex items-center gap-1 whitespace-nowrap shrink-0">
                    <KeyRound className="w-2.5 h-2.5 shrink-0" />
                    <span>{t("settings.sync.e2eeKeychainSaved")}</span>
                  </span>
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

            {draft.provider === "local_folder" && (
              <div className="px-3.5 py-2.5 rounded-lg bg-light-warning/10 dark:bg-dark-warning/15 text-[13px] leading-[20px] text-light-warning dark:text-dark-warning flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{t("settings.sync.e2eeLocalWarning")}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Actions & Feedback */}
      <div className="mt-7 pt-5 border-t border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant inline-flex items-center gap-2">
            {dirty ? (
              <>
                <span className="w-1.5 h-1.5 rounded-full bg-light-warning dark:bg-dark-warning shrink-0" />
                <span>{t("settings.ai.unsavedChanges")}</span>
              </>
            ) : (
              <span>{t("settings.sync.savedState")}</span>
            )}
          </span>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <SettingsPillButton
              disabled={testing || draft.provider === "none"}
              onClick={() => void handleTestConnection()}
            >
              {testing ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <PlugZap className="w-3.5 h-3.5" />
              )}
              <span>{testing ? t("settings.sync.testing") : t("settings.sync.testBtn")}</span>
            </SettingsPillButton>

            <SettingsPillButton
              disabled={status.syncing || saving || loading || (!isSavedActive && !isDraftActive)}
              onClick={() => void handleSyncNow()}
              title={syncNowTitle}
            >
              <RefreshCw className={`w-3.5 h-3.5 ${status.syncing ? "animate-spin" : ""}`} />
              <span>
                {status.syncing ? t("settings.sync.syncing") : t("settings.sync.syncNowBtn")}
              </span>
            </SettingsPillButton>

            <SettingsPillButton
              type="submit"
              variant="primary"
              disabled={saving || loading}
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Save className="w-3.5 h-3.5" />
              )}
              <span>{saving ? t("common.saving") : t("settings.sync.saveBtn")}</span>
            </SettingsPillButton>
          </div>
        </div>

        {/* Inline Test Result Banner */}
        {testResult && (
          <div
            className={`px-3.5 py-2.5 rounded-lg border text-[13px] leading-[20px] flex items-start justify-between gap-2 ${
              testResult.ok
                ? "bg-light-success/10 dark:bg-dark-success/15 border-light-success/30 text-light-success dark:text-dark-success"
                : "bg-light-error/10 dark:bg-dark-error/15 border-light-error/30 text-light-error dark:text-dark-error"
            }`}
          >
            <div className="flex items-start gap-2 min-w-0">
              {testResult.ok ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0 break-words">
                <span className="font-medium">
                  {testResult.ok ? t("settings.sync.testOk") : t("settings.sync.testFail")}
                </span>
                {testResult.latencyMs > 0 && (
                  <span className="ml-1.5 font-mono text-[12px] opacity-85">
                    ({formatDuration(testResult.latencyMs)})
                  </span>
                )}
                <span className="ml-1.5">{testResult.message}</span>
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

        {/* Store-level error banner if distinct from testResult */}
        {!testResult && lastError && (
          <div className="px-3.5 py-2.5 rounded-lg border border-light-error/30 bg-light-error/10 dark:bg-dark-error/15 text-[13px] leading-[20px] text-light-error dark:text-dark-error flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="break-words">{lastError}</span>
          </div>
        )}
      </div>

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
              <div
                key={`${item.timestamp}-${idx}`}
                className="py-3 flex flex-col gap-1"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-[13px]">
                  <div className="flex items-center gap-2 min-w-0">
                    {item.ok ? (
                      <CheckCircle2 className="w-3.5 h-3.5 text-light-success dark:text-dark-success shrink-0" />
                    ) : (
                      <AlertCircle className="w-3.5 h-3.5 text-light-error dark:text-dark-error shrink-0" />
                    )}
                    <span className="px-2 py-0.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-[11px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                      {providerShortLabel(item.provider, t)}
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
