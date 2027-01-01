import { useEffect, useState } from "react";
import { Cloud, CloudOff, RefreshCw } from "lucide-react";
import { useT, type I18nKey } from "@/i18n";
import { isCompatShellRuntime } from "@/services/tauriBridge";
import { useAiStore } from "@/stores/aiStore";
import { usePluginStore } from "@/stores/pluginStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useSyncStore } from "@/stores/syncStore";
import { isUpdateUnskipped, useUpdaterStore } from "@/stores/updaterStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

type TranslateFn = (key: I18nKey, vars?: Record<string, string | number>) => string;

function formatCompactRelativeTime(
  ts: number | null | undefined,
  t: TranslateFn
): string | null {
  if (!ts) return null;
  const diffMs = Date.now() - ts;
  if (diffMs < 0) return t("statusbar.justNow");
  const sec = Math.floor(diffMs / 1000);
  if (sec < 60) return t("statusbar.justNow");
  const min = Math.floor(sec / 60);
  if (min < 60) return t("statusbar.minsAgo", { count: min });
  const hr = Math.floor(min / 60);
  if (hr < 24) return t("statusbar.hoursAgo", { count: hr });
  const days = Math.floor(hr / 24);
  return t("statusbar.daysAgo", { count: days });
}

function formatTooltipTime(ts: number | null | undefined, t: TranslateFn): string {
  if (!ts) return t("statusbar.notSynced");
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
}

export function StatusBar() {
  const { t, locale } = useT();
  const enabledCount = usePluginStore((s) => s.enabledCount);
  const skillsCount = usePluginStore((s) => s.skillsCount);
  const systemInfo = useSettingsStore((s) => s.systemInfo);
  const activeView = useWorkspaceStore((s) => s.activeView);
  const activePluginId = useWorkspaceStore((s) => s.activePluginId);
  const openSystemView = useWorkspaceStore((s) => s.openSystemView);
  const setCommandPaletteOpen = useWorkspaceStore((s) => s.setCommandPaletteOpen);
  const activeContext = useAiStore((s) => s.activeContext);

  const syncConfig = useSyncStore((s) => s.config);
  const syncStatus = useSyncStore((s) => s.status);
  const syncNow = useSyncStore((s) => s.syncNow);

  const skippedUpdateVersion = useSettingsStore(
    (s) => s.preferences.skippedUpdateVersion
  );
  const updaterStatus = useUpdaterStore((s) => s.status);
  const updateCheckResult = useUpdaterStore((s) => s.checkResult);
  const updateProgress = useUpdaterStore((s) => s.progress);
  const updateError = useUpdaterStore((s) => s.error);
  const openUpdateModal = useUpdaterStore((s) => s.openModal);

  const [, setTick] = useState(0);
  useEffect(() => {
    const timer = setInterval(() => setTick((t) => t + 1), 60_000);
    return () => clearInterval(timer);
  }, []);

  const openSyncSettings = () => {
    if (typeof window !== "undefined") {
      const win = window as Window & { __uofficePendingSettingsSection?: string };
      win.__uofficePendingSettingsSection = "sync";
    }
    openSystemView("settings");
    if (typeof window !== "undefined") {
      window.dispatchEvent(
        new CustomEvent("uoffice:open-settings-section", { detail: "sync" })
      );
    }
  };

  const syncEnabled = Boolean(syncConfig?.enabled && syncConfig.provider !== "none");
  const syncError = Boolean(
    syncEnabled && syncStatus.lastResult && !syncStatus.lastResult.ok
  );
  const lastSyncTs = syncStatus.lastSyncAt ?? syncStatus.lastResult?.timestamp ?? null;
  const compactRelative = formatCompactRelativeTime(lastSyncTs, t);

  const isUpdateTransferring =
    updaterStatus === "downloading" || updaterStatus === "verifying";
  const isUpdateReady =
    updaterStatus === "ready" && Boolean(updateCheckResult?.latestVersion);
  const isUpdateError =
    updaterStatus === "error" && Boolean(updateCheckResult?.hasUpdate);
  const isUpdateAvailable =
    updaterStatus !== "error" &&
    isUpdateUnskipped(updateCheckResult, skippedUpdateVersion);
  const showUpdatePill =
    isUpdateTransferring || isUpdateReady || isUpdateError || isUpdateAvailable;
  const updatePercent =
    updateProgress && updateProgress.totalBytes > 0
      ? Math.min(
          100,
          Math.round((updateProgress.downloadedBytes / updateProgress.totalBytes) * 100)
        )
      : null;

  const contextLabel = (() => {
    if (activeView === "marketplace") return t("statusbar.marketplace");
    if (activeView === "settings") return t("statusbar.settings");
    if (activeContext?.metadata) {
      const meta = activeContext.metadata;
      if (typeof meta.wordCount === "number") {
        return t("statusbar.wordCount", { count: meta.wordCount });
      }
      if (typeof meta.totalCount === "number") {
        return t("statusbar.recordCount", { count: meta.totalCount });
      }
      if (typeof meta.recordCount === "number") {
        return t("statusbar.recordCount", { count: meta.recordCount });
      }
      if (typeof meta.standard === "string") return meta.standard;
    }
    if (activePluginId === "com.uoffice.official-doc") return "GB/T 9704";
    if (activePluginId === "com.uoffice.ledger") return t("statusbar.localLedger");
    return activeContext?.title ? activeContext.title.slice(0, 18) : "UTF-8";
  })();

  return (
    <footer className="h-[24px] shrink-0 px-gutter-md border-t border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-lowest flex items-center justify-between text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant select-none">
      <div className="flex items-center gap-3 min-w-0">
        <span className="flex items-center gap-1.5 whitespace-nowrap shrink-0">
          <span className="w-1.5 h-1.5 rounded-full bg-success" />
          <span>
            {isCompatShellRuntime()
              ? locale === "en-US"
                ? "Compat Desktop Shell"
                : "兼容桌面壳"
              : systemInfo.runtime === "tauri"
              ? t("statusbar.tauriReady")
              : t("statusbar.localReady")}
          </span>
        </span>
        <span className="opacity-50">·</span>
        <span className="whitespace-nowrap shrink-0">
          {t("statusbar.enabledPlugins", { count: enabledCount })}
        </span>
        <span className="opacity-50">·</span>
        <span className="whitespace-nowrap shrink-0">
          {t("statusbar.mountedSkills", { count: skillsCount })}
        </span>
      </div>

      <div className="flex items-center gap-2.5 font-mono tabular-nums shrink-0">
        {showUpdatePill && (
          <>
            <button
              type="button"
              onClick={openUpdateModal}
              title={
                isUpdateError
                  ? updateError
                    ? locale === "en-US"
                      ? `Update failed: ${updateError} (click to retry)`
                      : `更新失败：${updateError}（点击重试）`
                    : locale === "en-US"
                    ? "Update failed — click to retry"
                    : "更新失败，点击重试"
                  : t("statusbar.updateTooltip")
              }
              className={`h-[18px] px-1.5 rounded-xs inline-flex items-center gap-1 transition-colors font-sans whitespace-nowrap shrink-0 hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high ${
                isUpdateError
                  ? "text-light-error dark:text-dark-error font-medium"
                  : isUpdateReady
                  ? "text-success font-medium"
                  : "text-office-blue dark:text-dark-primary font-medium"
              }`}
            >
              {isUpdateError && (
                <span className="w-1.5 h-1.5 rounded-full bg-light-error dark:bg-dark-error shrink-0" />
              )}
              <span>
                {isUpdateError
                  ? locale === "en-US"
                    ? "Update failed · Retry"
                    : "更新失败 · 点击重试"
                  : updaterStatus === "verifying"
                  ? t("statusbar.updateVerifying")
                  : isUpdateTransferring
                  ? updatePercent !== null
                    ? t("statusbar.updateDownloadingPct", { percent: updatePercent })
                    : t("statusbar.updateDownloading")
                  : isUpdateReady && updateCheckResult
                  ? t("statusbar.updateReady", { version: updateCheckResult.latestVersion })
                  : updateCheckResult
                  ? t("statusbar.updateAvailable", {
                      version: updateCheckResult.latestVersion,
                    })
                  : ""}
              </span>
            </button>
            <span className="opacity-40">·</span>
          </>
        )}

        {syncStatus.syncing ? (
          <span className="h-[18px] px-1.5 rounded-xs inline-flex items-center gap-1 text-office-blue dark:text-dark-primary font-sans whitespace-nowrap shrink-0">
            <RefreshCw className="w-3 h-3 animate-spin" />
            <span>{t("statusbar.syncing")}</span>
          </span>
        ) : syncEnabled ? (
          syncError ? (
            <button
              type="button"
              onClick={openSyncSettings}
              title={t("statusbar.syncErrorTooltip", {
                message: syncStatus.lastResult?.message ?? t("common.unknownError"),
              })}
              className="h-[18px] px-1.5 rounded-xs inline-flex items-center gap-1 text-light-warning dark:text-dark-warning hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high transition-colors font-sans whitespace-nowrap shrink-0"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-light-warning dark:bg-dark-warning shrink-0" />
              <span>{t("statusbar.syncError")}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => void syncNow(false)}
              onContextMenu={(e) => {
                e.preventDefault();
                openSyncSettings();
              }}
              title={t("statusbar.syncTooltip", {
                time: formatTooltipTime(lastSyncTs, t),
              })}
              className="h-[18px] px-1.5 rounded-xs inline-flex items-center gap-1 hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high hover:text-office-blue dark:hover:text-dark-primary transition-colors font-sans whitespace-nowrap shrink-0"
            >
              <Cloud className="w-3 h-3 text-success shrink-0" />
              <span>
                {compactRelative
                  ? t("statusbar.syncedAgo", { time: compactRelative })
                  : t("statusbar.synced")}
              </span>
            </button>
          )
        ) : (
          <button
            type="button"
            onClick={openSyncSettings}
            title={t("statusbar.syncConfigTooltip")}
            className="h-[18px] px-1.5 rounded-xs inline-flex items-center gap-1 opacity-75 hover:opacity-100 hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high hover:text-office-blue dark:hover:text-dark-primary transition-colors font-sans whitespace-nowrap shrink-0"
          >
            <CloudOff className="w-3 h-3 shrink-0" />
            <span>{t("statusbar.multiDeviceSync")}</span>
          </button>
        )}

        <span className="opacity-40">·</span>
        <span className="truncate max-w-[160px]">{contextLabel}</span>
        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          className="hidden sm:inline whitespace-nowrap shrink-0 hover:text-office-blue dark:hover:text-dark-primary transition-colors"
        >
          {t("statusbar.commandPalette")}
        </button>
      </div>
    </footer>
  );
}
