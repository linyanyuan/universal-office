import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Check,
  ChevronRight,
  Download,
  Globe,
  Info,
  Layers,
  Loader2,
  RefreshCw,
  RotateCcw,
  Upload,
  X,
} from "lucide-react";
import { PluginIcon } from "@/components/shell/PluginIcon";
import { useIsAndroid, useLayoutMode } from "@/hooks/useLayoutMode";
import { useT, type I18nKey, type LocalePreference } from "@/i18n";
import {
  isCompatShellRuntime,
  isNativeTauriRuntime,
  type CloseBehavior,
  type InstallKind,
  type UpdateChannel,
  type UpdateNotifyMode,
} from "@/services/tauriBridge";
import { usePluginStore } from "@/stores/pluginStore";
import {
  useSettingsStore,
  type AiSendShortcut,
  type CopilotStartupMode,
  type StartupBehavior,
} from "@/stores/settingsStore";
import { useUpdaterStore } from "@/stores/updaterStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import {
  SettingsDisclosure,
  SettingsGroupHeading,
  SettingsPageHeader,
  SettingsPillButton,
  SettingsPillSelect,
  SettingsRow,
  SettingsToggle,
} from "./SettingsPrimitives";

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

export function GeneralSettingsSection({ isActive = true }: { isActive?: boolean }) {
  const { t, locale } = useT();
  const isAndroid = useIsAndroid();
  const isMobile = useLayoutMode() === "mobile";

  const preferences = useSettingsStore((s) => s.preferences);
  const localePreference = useSettingsStore((s) => s.localePreference);
  const autostart = useSettingsStore((s) => s.autostart);
  const systemInfo = useSettingsStore((s) => s.systemInfo);

  const setLocalePreference = useSettingsStore((s) => s.setLocalePreference);
  const updatePreferences = useSettingsStore((s) => s.updatePreferences);
  const setAutostart = useSettingsStore((s) => s.setAutostart);
  const refreshAutostart = useSettingsStore((s) => s.refreshAutostart);
  const resetWindowState = useSettingsStore((s) => s.resetWindowState);
  const exportPreferencesJson = useSettingsStore((s) => s.exportPreferencesJson);
  const importPreferencesJson = useSettingsStore((s) => s.importPreferencesJson);
  const resetGeneralPreferences = useSettingsStore((s) => s.resetGeneralPreferences);

  const plugins = usePluginStore((s) => s.plugins);
  const addToast = useWorkspaceStore((s) => s.addToast);

  const updaterStatus = useUpdaterStore((s) => s.status);
  const updateCheckResult = useUpdaterStore((s) => s.checkResult);
  const updateProgress = useUpdaterStore((s) => s.progress);
  const updateError = useUpdaterStore((s) => s.error);
  const lastCheckedAt = useUpdaterStore((s) => s.lastCheckedAt);
  const updaterApplying = useUpdaterStore((s) => s.applying);
  const updaterInstallKind = useUpdaterStore((s) => s.installKind);
  const checkForUpdates = useUpdaterStore((s) => s.checkForUpdates);
  const openUpdateModal = useUpdaterStore((s) => s.openModal);

  const [togglingAutostart, setTogglingAutostart] = useState(false);
  const [resettingWindow, setResettingWindow] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [appPickerOpen, setAppPickerOpen] = useState(false);
  const [sendSheetOpen, setSendSheetOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isAndroid) {
      void refreshAutostart();
    }
  }, [refreshAutostart, isAndroid]);

  useEffect(() => {
    if (!isActive || !isMobile) {
      setAppPickerOpen(false);
      setSendSheetOpen(false);
    }
  }, [isActive, isMobile]);

  useEffect(() => {
    if (!isMobile || (!appPickerOpen && !sendSheetOpen)) return;

    const handleMobileBack = (e: Event) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      setAppPickerOpen(false);
      setSendSheetOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key !== "Escape") return;
      if (document.querySelector('[data-shortcut-recording="true"]')) return;
      const ws = useWorkspaceStore.getState();
      if (
        ws.commandPaletteOpen ||
        ws.confirmDialog !== null ||
        useUpdaterStore.getState().modalOpen
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      setAppPickerOpen(false);
      setSendSheetOpen(false);
    };

    window.addEventListener("uoffice:mobile-settings-back", handleMobileBack, true);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("uoffice:mobile-settings-back", handleMobileBack, true);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isMobile, appPickerOpen, sendSheetOpen]);

  const enabledPlugins = useMemo(
    () => plugins.filter((p) => p.installed && p.enabled),
    [plugins]
  );

  const selectedStartupPluginId = useMemo(() => {
    if (enabledPlugins.some((p) => p.id === preferences.startupPluginId)) {
      return preferences.startupPluginId;
    }
    return enabledPlugins[0]?.id ?? "";
  }, [enabledPlugins, preferences.startupPluginId]);

  const selectedStartupPlugin = useMemo(
    () => enabledPlugins.find((p) => p.id === selectedStartupPluginId) ?? null,
    [enabledPlugins, selectedStartupPluginId]
  );

  const handleSelectLocale = (pref: LocalePreference) => {
    setLocalePreference(pref);
    useWorkspaceStore.getState().syncSystemTabTitles();
  };

  const handleToggleAutostart = async () => {
    if (!autostart.supported || togglingAutostart) return;
    setTogglingAutostart(true);
    try {
      const next = await setAutostart(!autostart.enabled, autostart.minimized);
      addToast(
        next.enabled
          ? locale === "en-US"
            ? "Launch at system login enabled"
            : "已开启开机自动启动"
          : locale === "en-US"
          ? "Launch at system login disabled"
          : "已关闭开机自动启动",
        "success"
      );
    } catch (err) {
      const reason = extractErrorMessage(err, t("common.unknownError"));
      addToast(
        locale === "en-US"
          ? `Failed to update autostart: ${reason}`
          : `更新开机自启失败：${reason}`,
        "error"
      );
    } finally {
      setTogglingAutostart(false);
    }
  };

  const handleToggleAutostartMinimized = async () => {
    if (!autostart.supported || !autostart.enabled || togglingAutostart) return;
    setTogglingAutostart(true);
    try {
      const next = await setAutostart(autostart.enabled, !autostart.minimized);
      addToast(
        next.minimized
          ? locale === "en-US"
            ? "Will start minimized to tray at login"
            : "已开启启动时最小化到托盘"
          : locale === "en-US"
          ? "Will open main window normally at login"
          : "已关闭启动时最小化到托盘",
        "info"
      );
    } catch (err) {
      const reason = extractErrorMessage(err, t("common.unknownError"));
      addToast(
        locale === "en-US"
          ? `Failed to update autostart option: ${reason}`
          : `更新自启选项失败：${reason}`,
        "error"
      );
    } finally {
      setTogglingAutostart(false);
    }
  };

  const handleResetWindow = async () => {
    if (resettingWindow) return;
    setResettingWindow(true);
    try {
      await resetWindowState();
      addToast(t("settings.general.resetWindowDone"), "success");
    } catch (err) {
      const reason = extractErrorMessage(err, t("common.unknownError"));
      addToast(
        locale === "en-US"
          ? `Failed to reset window state: ${reason}`
          : `重置窗口状态失败：${reason}`,
        "error"
      );
    } finally {
      setResettingWindow(false);
    }
  };

  const handleExportPreferences = () => {
    try {
      const json = exportPreferencesJson();
      const blob = new Blob([json], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = "universal-office-preferences.json";
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      URL.revokeObjectURL(url);
      addToast(t("settings.general.exportSuccess"), "success");
    } catch (err) {
      const reason = extractErrorMessage(err, t("common.unknownError"));
      addToast(
        locale === "en-US"
          ? `Failed to export preferences: ${reason}`
          : `导出偏好配置失败：${reason}`,
        "error"
      );
    }
  };

  const handleImportFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    try {
      const text = await file.text();
      const prevChannel = useSettingsStore.getState().preferences.updateChannel;
      const res = importPreferencesJson(text);
      if (res.ok) {
        if (useSettingsStore.getState().preferences.updateChannel !== prevChannel) {
          void useUpdaterStore.getState().handleChannelChange();
        }
        useWorkspaceStore.getState().syncSystemTabTitles();
        addToast(t("settings.general.importSuccess"), "success");
      } else {
        addToast(
          t("settings.general.importError", {
            reason: res.error || t("common.unknownError"),
          }),
          "error"
        );
      }
    } catch (err) {
      addToast(
        t("settings.general.importError", {
          reason: extractErrorMessage(err, t("common.unknownError")),
        }),
        "error"
      );
    }
  };

  const handleResetGeneral = () => {
    const prevChannel = useSettingsStore.getState().preferences.updateChannel;
    resetGeneralPreferences();
    if (prevChannel !== useSettingsStore.getState().preferences.updateChannel) {
      void useUpdaterStore.getState().handleChannelChange();
    }
    useWorkspaceStore.getState().syncSystemTabTitles();
    addToast(t("settings.general.resetGeneralDone"), "info");
  };

  const localeOptions = useMemo(
    () => [
      { value: "system" as LocalePreference, label: t("settings.general.langSystem") },
      { value: "zh-CN" as LocalePreference, label: t("settings.general.langZhCN") },
      { value: "en-US" as LocalePreference, label: t("settings.general.langEnUS") },
    ],
    [t]
  );

  const closeBehaviorOptions = useMemo(
    () => [
      { value: "exit" as CloseBehavior, label: t("settings.general.closeExit") },
      { value: "tray" as CloseBehavior, label: t("settings.general.closeTray") },
    ],
    [t]
  );

  const startupBehaviorOptions = useMemo(
    () => [
      { value: "restore" as StartupBehavior, label: t("settings.general.startupRestore") },
      { value: "plugin" as StartupBehavior, label: t("settings.general.startupPlugin") },
    ],
    [t]
  );

  const pluginOptions = useMemo(() => {
    if (enabledPlugins.length === 0) {
      return [
        {
          value: "",
          label: locale === "en-US" ? "No enabled plugins" : "暂无已启用插件",
        },
      ];
    }
    return enabledPlugins.map((plugin) => ({
      value: plugin.id,
      label: plugin.name,
    }));
  }, [enabledPlugins, locale]);

  const copilotStartupOptions = useMemo(
    () => [
      { value: "auto" as CopilotStartupMode, label: t("settings.general.copilotAuto") },
      { value: "open" as CopilotStartupMode, label: t("settings.general.copilotOpen") },
      { value: "closed" as CopilotStartupMode, label: t("settings.general.copilotClosed") },
    ],
    [t]
  );

  const sendShortcutOptions = useMemo(
    () => [
      { value: "enter" as AiSendShortcut, label: t("settings.general.sendEnter") },
      { value: "ctrl_enter" as AiSendShortcut, label: t("settings.general.sendCtrlEnter") },
    ],
    [t]
  );

  const updateNotifyOptions = useMemo(
    () => [
      { value: "modal" as UpdateNotifyMode, label: t("settings.general.updateNotifyModal") },
      { value: "badge" as UpdateNotifyMode, label: t("settings.general.updateNotifyBadge") },
    ],
    [t]
  );

  const updateChannelOptions = useMemo(
    () => [
      { value: "stable" as UpdateChannel, label: t("settings.general.updateChannelStable") },
      {
        value: "prerelease" as UpdateChannel,
        label: t("settings.general.updateChannelPrerelease"),
      },
    ],
    [t]
  );

  const effectiveInstallKind: InstallKind =
    updateCheckResult?.installKind && updateCheckResult.installKind !== "unknown"
      ? updateCheckResult.installKind
      : updaterInstallKind;

  const installKindLabel = useMemo(() => {
    const keyMap: Record<InstallKind, I18nKey> = {
      windows_portable: "updater.installKind.windows_portable",
      windows_win7_portable: "updater.installKind.windows_win7_portable",
      windows_installer: "updater.installKind.windows_installer",
      macos_dmg: "updater.installKind.macos_dmg",
      linux_app_image: "updater.installKind.linux_app_image",
      linux_package: "updater.installKind.linux_package",
      linux_compat_portable: "updater.installKind.linux_compat_portable",
      android_apk: "updater.installKind.android_apk",
      unknown: "updater.installKind.unknown",
    };
    if (effectiveInstallKind === "unknown") {
      return systemInfo.platform;
    }
    return t(keyMap[effectiveInstallKind] ?? "updater.installKind.unknown");
  }, [effectiveInstallKind, systemInfo.platform, t]);

  const lastCheckedLabel = useMemo(() => {
    if (!lastCheckedAt) return null;
    const d = new Date(lastCheckedAt);
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${d.getMonth() + 1}/${d.getDate()} ${hh}:${mm}`;
  }, [lastCheckedAt]);

  const downloadPercent =
    updateProgress && updateProgress.totalBytes > 0
      ? Math.min(
          100,
          Math.round((updateProgress.downloadedBytes / updateProgress.totalBytes) * 100)
        )
      : 0;

  const hasAvailableUpdate = Boolean(
    updateCheckResult?.hasUpdate &&
      (updaterStatus === "available" ||
        updaterStatus === "downloading" ||
        updaterStatus === "verifying" ||
        updaterStatus === "ready")
  );

  const updateStatusBadge = (() => {
    if (updaterStatus === "ready" && updateCheckResult?.latestVersion) {
      return (
        <span className="px-2 py-0.5 rounded-full bg-success/12 text-success text-[11px] font-medium whitespace-nowrap">
          {t("settings.general.updateReadyBadge", {
            version: updateCheckResult.latestVersion,
          })}
        </span>
      );
    }
    if (updaterStatus === "downloading") {
      return (
        <span className="px-2 py-0.5 rounded-full bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary text-[11px] font-medium font-mono tabular-nums whitespace-nowrap">
          {t("settings.general.updateDownloadingBadge", { percent: downloadPercent })}
        </span>
      );
    }
    if (updaterStatus === "verifying") {
      return (
        <span className="px-2 py-0.5 rounded-full bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary text-[11px] font-medium whitespace-nowrap">
          {t("settings.general.updateVerifyingBadge")}
        </span>
      );
    }
    if (updaterStatus === "available" && updateCheckResult?.latestVersion) {
      return (
        <span className="px-2 py-0.5 rounded-full bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary text-[11px] font-medium whitespace-nowrap">
          {t("settings.general.newVersionBadge", {
            version: updateCheckResult.latestVersion,
          })}
        </span>
      );
    }
    if (updaterStatus === "up_to_date") {
      return (
        <span className="px-2 py-0.5 rounded-full bg-success/12 text-success text-[11px] font-medium whitespace-nowrap">
          {t("settings.general.upToDateBadge")}
        </span>
      );
    }
    return undefined;
  })();

  const resetDefaultsButton = (
    <button
      type="button"
      onClick={handleResetGeneral}
      className="py-1.5 text-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
    >
      {t("settings.common.resetToDefaults")}
    </button>
  );

  const isCompatShell = isCompatShellRuntime();
  const isNativeDesktop = isNativeTauriRuntime();

  const runtimeLabel = isCompatShell
    ? locale === "en-US"
      ? "Compat Desktop Shell"
      : "兼容桌面壳"
    : systemInfo.runtime === "tauri"
    ? locale === "en-US"
      ? "Tauri 2 Native"
      : "Tauri 2 原生"
    : locale === "en-US"
    ? "Web Preview"
    : "浏览器预览";

  const updaterChannelDisabled =
    updaterStatus === "downloading" ||
    updaterStatus === "verifying" ||
    updaterApplying;

  const handleSelectUpdateChannel = (updateChannel: UpdateChannel) => {
    if (updateChannel === preferences.updateChannel || updaterChannelDisabled) return;
    updatePreferences({ updateChannel });
    void useUpdaterStore.getState().handleChannelChange();
  };

  if (isMobile) {
    const mobileSendShortLabel =
      preferences.aiSendShortcut === "ctrl_enter" ? "Ctrl+Enter" : "Enter";

    return (
      <div className="flex flex-col gap-5 pb-4">
        {/* Card 1: Brand Identity & Software Update Hero Card */}
        <section className="uo-mobile-inset-card rounded-[18px] overflow-hidden divide-y divide-light-outline-variant/80 dark:divide-dark-outline-variant/80">
          {/* Top Hero Row */}
          <div className="p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-[180px] flex-1">
              <div className="w-12 h-12 rounded-[14px] shrink-0 bg-gradient-to-br from-office-blue-soft to-light-primary dark:from-dark-primary dark:to-dark-primary-container flex items-center justify-center text-white shadow-sm">
                <Layers className="w-6 h-6" strokeWidth={2} />
              </div>
              <div className="min-w-0 flex-1 flex flex-col gap-1">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="uo-m-sec font-bold text-light-on-surface dark:text-dark-on-surface truncate">
                    {t("app.name")}
                  </span>
                  <span className="uo-m-meta font-mono tabular-nums px-1.5 py-0.5 rounded-md bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap">
                    v{systemInfo.appVersion}
                  </span>
                  {updateStatusBadge}
                </div>
                <p className="uo-m-meta text-light-on-surface-variant dark:text-dark-on-surface-variant leading-snug">
                  {installKindLabel} · {runtimeLabel}
                  {lastCheckedLabel
                    ? ` · ${t("settings.general.lastCheckedAt", { time: lastCheckedLabel })}`
                    : ""}
                </p>
                {updaterStatus === "error" && updateError && (
                  <p className="uo-m-meta text-light-error dark:text-dark-error break-words leading-snug">
                    {updateError}
                  </p>
                )}
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0 ml-auto">
              {hasAvailableUpdate && updateCheckResult ? (
                <>
                  <button
                    type="button"
                    onClick={openUpdateModal}
                    className="h-9 px-3.5 rounded-full uo-m-sub font-semibold shrink-0 bg-office-blue dark:bg-dark-primary text-light-on-primary dark:text-dark-on-primary active:opacity-85 transition-opacity inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                  >
                    <span>
                      {t("settings.general.viewUpdateBtn", {
                        version: updateCheckResult.latestVersion,
                      })}
                    </span>
                  </button>
                  {updaterStatus !== "downloading" && updaterStatus !== "verifying" && (
                    <button
                      type="button"
                      onClick={() => void checkForUpdates({ manual: true })}
                      aria-label={t("settings.general.checkUpdatesBtn")}
                      title={t("settings.general.checkUpdatesBtn")}
                      className="w-9 h-9 rounded-full shrink-0 border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container dark:active:bg-dark-surface-container-high transition-colors inline-flex items-center justify-center"
                    >
                      <RefreshCw className="w-4 h-4" />
                    </button>
                  )}
                </>
              ) : (
                <button
                  type="button"
                  disabled={updaterStatus === "checking"}
                  onClick={() => void checkForUpdates({ manual: true })}
                  className="h-9 px-3.5 rounded-full uo-m-sub font-semibold shrink-0 bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary active:opacity-80 disabled:opacity-55 transition-opacity inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  {updaterStatus === "checking" ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <RefreshCw className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>
                    {updaterStatus === "checking"
                      ? t("settings.general.checkingUpdatesBtn")
                      : t("settings.general.checkUpdatesBtn")}
                  </span>
                </button>
              )}
            </div>
          </div>

          {/* Row 2: Auto Check Updates */}
          <div className="px-4 py-3.5 flex items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="uo-m-title font-medium text-light-on-surface dark:text-dark-on-surface">
                {t("settings.general.updateAutoCheckLabel")}
              </div>
              <p className="uo-m-meta text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5 leading-snug">
                {t("settings.general.updateAutoCheckDesc")}
              </p>
            </div>
            <SettingsToggle
              checked={preferences.updateAutoCheck}
              onChange={(updateAutoCheck) => updatePreferences({ updateAutoCheck })}
              ariaLabel={t("settings.general.updateAutoCheckLabel")}
            />
          </div>

          {/* Row 3: Update Channel 2-way Segmented Control */}
          <div className="p-4 flex flex-col gap-2.5">
            <div className="min-w-0">
              <div className="uo-m-title font-medium text-light-on-surface dark:text-dark-on-surface">
                {t("settings.general.updateChannelLabel")}
              </div>
              <p className="uo-m-meta text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5 leading-snug">
                {t("settings.general.updateChannelDesc")}
              </p>
            </div>
            <div
              role="radiogroup"
              aria-label={t("settings.general.updateChannelLabel")}
              className="grid grid-cols-2 p-1 rounded-xl gap-1 bg-light-surface-container dark:bg-dark-surface-container"
            >
              {updateChannelOptions.map((opt) => {
                const active = preferences.updateChannel === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    disabled={updaterChannelDisabled}
                    onClick={() => handleSelectUpdateChannel(opt.value)}
                    className={`min-h-[36px] min-w-0 px-2 py-1.5 rounded-[10px] uo-m-sub transition-all truncate disabled:opacity-45 ${
                      active
                        ? "bg-[var(--uo-mobile-surface)] text-light-on-surface dark:text-dark-on-surface font-semibold shadow-xs ring-1 ring-light-outline-variant/60 dark:ring-dark-outline-variant/60"
                        : "text-light-on-surface-variant dark:text-dark-on-surface-variant font-medium active:text-light-on-surface dark:active:text-dark-on-surface"
                    }`}
                  >
                    {opt.value === "stable"
                      ? locale === "en-US"
                        ? "Stable"
                        : "稳定版"
                      : locale === "en-US"
                      ? "Prerelease"
                      : "抢先体验版"}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Section 2: Language & Region */}
        <section className="flex flex-col gap-2">
          <h2 className="px-1 uo-m-meta font-semibold uppercase tracking-[0.04em] text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {t("settings.general.mobileLangRegionSection")}
          </h2>
          <div className="uo-mobile-inset-card rounded-[18px] p-4 flex flex-col gap-3">
            <div className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl shrink-0 bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary flex items-center justify-center">
                <Globe className="w-[18px] h-[18px]" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="uo-m-title font-semibold text-light-on-surface dark:text-dark-on-surface">
                  {t("settings.general.languageLabel")}
                </div>
                <p className="uo-m-meta text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5 leading-snug">
                  {t("settings.general.languageDesc")}
                </p>
              </div>
            </div>
            <div
              role="radiogroup"
              aria-label={t("settings.general.languageLabel")}
              className="grid grid-cols-3 p-1 rounded-xl gap-1 bg-light-surface-container dark:bg-dark-surface-container"
            >
              {localeOptions.map((opt) => {
                const active = localePreference === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={active}
                    onClick={() => handleSelectLocale(opt.value)}
                    className={`min-h-[36px] min-w-0 px-1.5 py-1.5 rounded-[10px] uo-m-sub transition-all truncate ${
                      active
                        ? "bg-[var(--uo-mobile-surface)] text-light-on-surface dark:text-dark-on-surface font-semibold shadow-xs ring-1 ring-light-outline-variant/60 dark:ring-dark-outline-variant/60"
                        : "text-light-on-surface-variant dark:text-dark-on-surface-variant font-medium active:text-light-on-surface dark:active:text-dark-on-surface"
                    }`}
                  >
                    {opt.value === "system"
                      ? locale === "en-US"
                        ? "System"
                        : "跟随系统"
                      : opt.value === "zh-CN"
                      ? "简体中文"
                      : "English"}
                  </button>
                );
              })}
            </div>
          </div>
        </section>

        {/* Section 3: Startup & Workspace */}
        <section className="flex flex-col gap-2">
          <h2 className="px-1 uo-m-meta font-semibold uppercase tracking-[0.04em] text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {t("settings.general.mobileStartupSection")}
          </h2>
          <div className="uo-mobile-inset-card rounded-[18px] overflow-hidden divide-y divide-light-outline-variant/80 dark:divide-dark-outline-variant/80">
            {/* Startup Behavior */}
            <div className="p-4 flex flex-col gap-2.5">
              <div className="min-w-0">
                <div className="uo-m-title font-medium text-light-on-surface dark:text-dark-on-surface">
                  {t("settings.general.startupBehaviorLabel")}
                </div>
                <p className="uo-m-meta text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5 leading-snug">
                  {t("settings.general.startupBehaviorDesc")}
                </p>
              </div>
              <div
                role="radiogroup"
                aria-label={t("settings.general.startupBehaviorLabel")}
                className="grid grid-cols-2 p-1 rounded-xl gap-1 bg-light-surface-container dark:bg-dark-surface-container"
              >
                {(
                  [
                    {
                      value: "restore" as StartupBehavior,
                      label: t("settings.general.mobileStartupRestoreShort"),
                    },
                    {
                      value: "plugin" as StartupBehavior,
                      label: t("settings.general.mobileStartupPluginShort"),
                    },
                  ] as const
                ).map((opt) => {
                  const active = preferences.startupBehavior === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => updatePreferences({ startupBehavior: opt.value })}
                      className={`min-h-[36px] px-2.5 py-1.5 rounded-[10px] uo-m-sub transition-all truncate ${
                        active
                          ? "bg-[var(--uo-mobile-surface)] text-light-on-surface dark:text-dark-on-surface font-semibold shadow-xs ring-1 ring-light-outline-variant/60 dark:ring-dark-outline-variant/60"
                          : "text-light-on-surface-variant dark:text-dark-on-surface-variant font-medium active:text-light-on-surface dark:active:text-dark-on-surface"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Conditional Default Startup App */}
            {preferences.startupBehavior === "plugin" && (
              <button
                type="button"
                disabled={enabledPlugins.length === 0}
                onClick={() => setAppPickerOpen(true)}
                className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left active:bg-light-surface-container/70 dark:active:bg-dark-surface-container/70 transition-colors disabled:opacity-50"
              >
                <div className="min-w-0 flex-1">
                  <div className="uo-m-title font-medium text-light-on-surface dark:text-dark-on-surface">
                    {t("settings.general.defaultPluginLabel")}
                  </div>
                  <p className="uo-m-meta text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5 leading-snug line-clamp-2">
                    {t("settings.general.defaultPluginDesc")}
                  </p>
                </div>
                <div className="flex items-center gap-2 shrink-0 max-w-[46%]">
                  {selectedStartupPlugin ? (
                    <>
                      <span className="w-7 h-7 rounded-lg bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant/70 dark:border-dark-outline-variant/70 flex items-center justify-center shrink-0">
                        <PluginIcon
                          name={selectedStartupPlugin.icon}
                          iconUrl={selectedStartupPlugin.iconUrl}
                          pluginId={selectedStartupPlugin.id}
                          className="w-4 h-4"
                        />
                      </span>
                      <span className="uo-m-sub font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                        {selectedStartupPlugin.name}
                      </span>
                    </>
                  ) : (
                    <span className="uo-m-sub text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                      {locale === "en-US" ? "No enabled plugins" : "暂无已启用插件"}
                    </span>
                  )}
                  <ChevronRight className="w-4 h-4 shrink-0 text-light-on-surface-variant/70 dark:text-dark-on-surface-variant/70" />
                </div>
              </button>
            )}

            {/* Update Notify Mode */}
            <div className="px-4 py-3.5 flex items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="uo-m-title font-medium text-light-on-surface dark:text-dark-on-surface">
                  {t("settings.general.updateNotifyModeLabel")}
                </div>
                <p className="uo-m-meta text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5 leading-snug">
                  {t("settings.general.updateNotifyModeDesc")}
                </p>
              </div>
              <div
                role="radiogroup"
                aria-label={t("settings.general.updateNotifyModeLabel")}
                className="inline-grid grid-cols-2 p-1 rounded-xl gap-1 bg-light-surface-container dark:bg-dark-surface-container shrink-0"
              >
                {(
                  [
                    {
                      value: "modal" as UpdateNotifyMode,
                      label: t("settings.general.mobileNotifyModalShort"),
                    },
                    {
                      value: "badge" as UpdateNotifyMode,
                      label: t("settings.general.mobileNotifyBadgeShort"),
                    },
                  ] as const
                ).map((opt) => {
                  const active = preferences.updateNotifyMode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => updatePreferences({ updateNotifyMode: opt.value })}
                      className={`min-h-[32px] px-2.5 py-1 rounded-[9px] uo-m-sub transition-all whitespace-nowrap ${
                        active
                          ? "bg-[var(--uo-mobile-surface)] text-light-on-surface dark:text-dark-on-surface font-semibold shadow-xs ring-1 ring-light-outline-variant/60 dark:ring-dark-outline-variant/60"
                          : "text-light-on-surface-variant dark:text-dark-on-surface-variant font-medium active:text-light-on-surface dark:active:text-dark-on-surface"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* AI Send Shortcut */}
            <button
              type="button"
              onClick={() => setSendSheetOpen(true)}
              className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-left active:bg-light-surface-container/70 dark:active:bg-dark-surface-container/70 transition-colors"
            >
              <div className="min-w-0 flex-1">
                <div className="uo-m-title font-medium text-light-on-surface dark:text-dark-on-surface">
                  {t("settings.general.aiSendShortcutLabel")}
                </div>
                <p className="uo-m-meta text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5 leading-snug">
                  {t("settings.general.mobileSendKeyboardHint")}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <span className="uo-m-sub font-mono font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap">
                  {mobileSendShortLabel}
                </span>
                <ChevronRight className="w-4 h-4 shrink-0 text-light-on-surface-variant/70 dark:text-dark-on-surface-variant/70" />
              </div>
            </button>
          </div>
        </section>

        {/* Desktop-only controls preserved when viewing narrow desktop viewport */}
        {!isAndroid && (
          <section className="flex flex-col gap-2">
            <h2 className="px-1 uo-m-meta font-semibold uppercase tracking-[0.04em] text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {t("settings.general.startupSection")}
            </h2>
            <div className="uo-mobile-inset-card rounded-[18px] overflow-hidden divide-y divide-light-outline-variant/80 dark:divide-dark-outline-variant/80">
              {/* Launch at System Login */}
              <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="uo-m-title font-medium text-light-on-surface dark:text-dark-on-surface">
                      {t("settings.general.autostartLabel")}
                    </span>
                    {!autostart.supported && (
                      <span className="px-2 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container uo-m-meta text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap">
                        {locale === "en-US" ? "Desktop Only" : "仅桌面端"}
                      </span>
                    )}
                  </div>
                  <p className="uo-m-meta text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5 leading-snug">
                    {autostart.supported
                      ? t("settings.general.autostartDesc")
                      : t("settings.general.autostartUnsupported")}
                  </p>
                  {autostart.supported && autostart.repaired && (
                    <span className="mt-1 inline-flex items-center gap-1 uo-m-meta text-office-blue dark:text-dark-primary">
                      <Info className="w-3.5 h-3.5 shrink-0" />
                      <span>{t("settings.general.autostartRepairedNote")}</span>
                    </span>
                  )}
                </div>
                <SettingsToggle
                  checked={autostart.supported ? autostart.enabled : false}
                  disabled={!autostart.supported || togglingAutostart}
                  onChange={() => void handleToggleAutostart()}
                  ariaLabel={t("settings.general.autostartLabel")}
                />
              </div>

              {/* Start Minimized to Tray */}
              <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="uo-m-title font-medium text-light-on-surface dark:text-dark-on-surface">
                    {t("settings.general.autostartMinimizedLabel")}
                  </div>
                  <p className="uo-m-meta text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5 leading-snug">
                    {t("settings.general.autostartMinimizedDesc")}
                  </p>
                </div>
                <SettingsToggle
                  checked={autostart.supported && autostart.enabled ? autostart.minimized : false}
                  disabled={!autostart.supported || !autostart.enabled || togglingAutostart}
                  onChange={() => void handleToggleAutostartMinimized()}
                  ariaLabel={t("settings.general.autostartMinimizedLabel")}
                />
              </div>

              {/* Close Main Window Behavior */}
              {isNativeDesktop && (
                <div className="p-4 flex flex-col gap-2.5">
                  <div className="min-w-0">
                    <div className="uo-m-title font-medium text-light-on-surface dark:text-dark-on-surface">
                      {t("settings.general.closeBehaviorLabel")}
                    </div>
                    <p className="uo-m-meta text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5 leading-snug">
                      {t("settings.general.closeBehaviorDesc")}
                    </p>
                  </div>
                  <div
                    role="radiogroup"
                    aria-label={t("settings.general.closeBehaviorLabel")}
                    className="grid grid-cols-2 p-1 rounded-xl gap-1 bg-light-surface-container dark:bg-dark-surface-container"
                  >
                    {closeBehaviorOptions.map((opt) => {
                      const active = preferences.closeBehavior === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => updatePreferences({ closeBehavior: opt.value })}
                          className={`min-h-[36px] px-2.5 py-1.5 rounded-[10px] uo-m-sub transition-all truncate ${
                            active
                              ? "bg-[var(--uo-mobile-surface)] text-light-on-surface dark:text-dark-on-surface font-semibold shadow-xs ring-1 ring-light-outline-variant/60 dark:ring-dark-outline-variant/60"
                              : "text-light-on-surface-variant dark:text-dark-on-surface-variant font-medium active:text-light-on-surface dark:active:text-dark-on-surface"
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Reset Window Size & Position */}
              {isNativeDesktop && (
                <div className="px-4 py-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="uo-m-title font-medium text-light-on-surface dark:text-dark-on-surface">
                      {t("settings.general.resetWindowLabel")}
                    </div>
                    <p className="uo-m-meta text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5 leading-snug">
                      {t("settings.general.resetWindowDesc")}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={resettingWindow}
                    onClick={() => void handleResetWindow()}
                    className="h-9 px-3 rounded-xl uo-m-sub font-medium shrink-0 border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface active:bg-light-surface-container dark:active:bg-dark-surface-container-high disabled:opacity-45 transition-colors inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    {resettingWindow ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    ) : (
                      <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                    )}
                    <span>{t("settings.general.resetWindowBtn")}</span>
                  </button>
                </div>
              )}
            </div>
          </section>
        )}

        {/* Section 4: Preferences Backup & Reset */}
        <section className="flex flex-col gap-2">
          <h2 className="px-1 uo-m-meta font-semibold uppercase tracking-[0.04em] text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {t("settings.general.mobileBackupSection")}
          </h2>
          <div className="uo-mobile-inset-card rounded-[18px] p-4 flex flex-col gap-3">
            <p className="uo-m-meta text-light-on-surface-variant dark:text-dark-on-surface-variant leading-relaxed">
              {locale === "en-US"
                ? "Export or import general and appearance preferences as JSON (excludes secrets)"
                : "以 JSON 格式导出或导入通用与外观偏好设置（不含密钥或口令）"}
            </p>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={handleExportPreferences}
                className="min-h-[40px] py-1.5 px-2.5 rounded-xl uo-m-sub font-medium border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface active:bg-light-surface-container dark:active:bg-dark-surface-container-high transition-colors inline-flex items-center justify-center gap-1.5 min-w-0"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  {locale === "en-US" ? "Export JSON" : "导出 JSON"}
                </span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[40px] py-1.5 px-2.5 rounded-xl uo-m-sub font-medium border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface active:bg-light-surface-container dark:active:bg-dark-surface-container-high transition-colors inline-flex items-center justify-center gap-1.5 min-w-0"
              >
                <Upload className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  {locale === "en-US" ? "Import JSON" : "导入 JSON"}
                </span>
              </button>
            </div>
            <input
              ref={fileInputRef}
              type="file"
              accept={isAndroid ? "*/*" : ".json,application/json"}
              onChange={(e) => void handleImportFileChange(e)}
              className="hidden"
            />
          </div>

          <div className="flex justify-center pt-1">
            <button
              type="button"
              onClick={handleResetGeneral}
              className="px-4 py-2 rounded-full uo-m-sub font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container dark:active:bg-dark-surface-container transition-colors"
            >
              {t("settings.common.resetToDefaults")}
            </button>
          </div>
        </section>

        {/* Portal Bottom Sheet: Default Startup App Picker */}
        {appPickerOpen &&
          typeof document !== "undefined" &&
          createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t("settings.general.mobileAppSheetTitle")}
              onClick={(e) => {
                if (e.target === e.currentTarget) {
                  setAppPickerOpen(false);
                }
              }}
              className="fixed inset-0 z-[75] bg-black/40 backdrop-blur-[1px] flex items-end justify-center"
            >
              <div className="w-full max-w-[540px] max-h-[82dvh] rounded-t-[22px] bg-[var(--uo-mobile-surface)] border-t border-light-outline-variant dark:border-dark-outline-variant shadow-[0_-12px_36px_rgba(0,0,0,0.22)] flex flex-col overflow-hidden pb-[max(20px,env(safe-area-inset-bottom,0px))]">
                {/* Drag Handle */}
                <div className="w-9 h-1 rounded-full bg-light-outline/35 dark:bg-dark-outline/45 mx-auto mt-2.5 mb-1 shrink-0" />

                {/* Sheet Header */}
                <div className="px-4 pt-1 pb-3 flex items-center justify-between gap-2 border-b border-light-outline-variant/80 dark:border-dark-outline-variant/80 shrink-0">
                  <h3 className="uo-m-sec font-semibold text-light-on-surface dark:text-dark-on-surface">
                    {t("settings.general.mobileAppSheetTitle")}
                  </h3>
                  <button
                    type="button"
                    onClick={() => setAppPickerOpen(false)}
                    aria-label={t("common.close")}
                    className="w-8 h-8 rounded-full flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container dark:active:bg-dark-surface-container transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Plugin List */}
                <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2 flex flex-col gap-1">
                  {enabledPlugins.map((plugin) => {
                    const selected = plugin.id === selectedStartupPluginId;
                    return (
                      <button
                        key={plugin.id}
                        type="button"
                        onClick={() => {
                          updatePreferences({ startupPluginId: plugin.id });
                          setAppPickerOpen(false);
                        }}
                        className={`w-full px-3 py-2.5 rounded-2xl flex items-center gap-3 text-left transition-colors ${
                          selected
                            ? "bg-light-secondary-container/75 dark:bg-dark-secondary-container/85"
                            : "active:bg-light-surface-container dark:active:bg-dark-surface-container"
                        }`}
                      >
                        <span className="w-10 h-10 rounded-xl bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant/70 dark:border-dark-outline-variant/70 flex items-center justify-center shrink-0">
                          <PluginIcon
                            name={plugin.icon}
                            iconUrl={plugin.iconUrl}
                            pluginId={plugin.id}
                            className="w-5 h-5"
                          />
                        </span>
                        <div className="min-w-0 flex-1">
                          <div
                            className={`uo-m-title truncate ${
                              selected
                                ? "font-semibold text-office-blue dark:text-dark-primary"
                                : "font-medium text-light-on-surface dark:text-dark-on-surface"
                            }`}
                          >
                            {plugin.name}
                          </div>
                          {plugin.description && (
                            <p className="uo-m-meta text-light-on-surface-variant dark:text-dark-on-surface-variant truncate mt-0.5">
                              {plugin.description}
                            </p>
                          )}
                        </div>
                        {selected && (
                          <Check className="w-4 h-4 shrink-0 text-office-blue dark:text-dark-primary" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>,
            document.body
          )}

        {/* Portal Bottom Sheet: AI Send Shortcut */}
        {sendSheetOpen &&
          typeof document !== "undefined" &&
          createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t("settings.general.mobileSendSheetTitle")}
              onClick={(e) => {
                if (e.target === e.currentTarget) {
                  setSendSheetOpen(false);
                }
              }}
              className="fixed inset-0 z-[75] bg-black/40 backdrop-blur-[1px] flex items-end justify-center"
            >
              <div className="w-full max-w-[540px] rounded-t-[22px] bg-[var(--uo-mobile-surface)] border-t border-light-outline-variant dark:border-dark-outline-variant shadow-[0_-12px_36px_rgba(0,0,0,0.22)] flex flex-col overflow-hidden pb-[max(20px,env(safe-area-inset-bottom,0px))]">
                {/* Drag Handle */}
                <div className="w-9 h-1 rounded-full bg-light-outline/35 dark:bg-dark-outline/45 mx-auto mt-2.5 mb-1 shrink-0" />

                {/* Sheet Header */}
                <div className="px-4 pt-1 pb-3 flex items-center justify-between gap-2 border-b border-light-outline-variant/80 dark:border-dark-outline-variant/80 shrink-0">
                  <div>
                    <h3 className="uo-m-sec font-semibold text-light-on-surface dark:text-dark-on-surface">
                      {t("settings.general.mobileSendSheetTitle")}
                    </h3>
                    <p className="uo-m-meta text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                      {t("settings.general.aiSendShortcutDesc")}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSendSheetOpen(false)}
                    aria-label={t("common.close")}
                    className="w-8 h-8 rounded-full shrink-0 flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container dark:active:bg-dark-surface-container transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Options */}
                <div className="px-3 py-2.5 flex flex-col gap-1.5">
                  {sendShortcutOptions.map((opt) => {
                    const selected = preferences.aiSendShortcut === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() => {
                          updatePreferences({ aiSendShortcut: opt.value });
                          setSendSheetOpen(false);
                        }}
                        className={`w-full px-3.5 py-3 rounded-2xl flex items-center justify-between gap-3 text-left transition-colors ${
                          selected
                            ? "bg-light-secondary-container/75 dark:bg-dark-secondary-container/85"
                            : "active:bg-light-surface-container dark:active:bg-dark-surface-container"
                        }`}
                      >
                        <span
                          className={`uo-m-body ${
                            selected
                              ? "font-semibold text-office-blue dark:text-dark-primary"
                              : "font-medium text-light-on-surface dark:text-dark-on-surface"
                          }`}
                        >
                          {opt.label}
                        </span>
                        {selected && (
                          <Check className="w-4 h-4 shrink-0 text-office-blue dark:text-dark-primary" />
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>,
            document.body
          )}
      </div>
    );
  }

  return (
    <div className="flex flex-col">
      <SettingsPageHeader
        title={t("settings.general.title")}
        subtitle={t("settings.general.subtitle")}
      />

      {/* 1. Language & Startup */}
      <SettingsGroupHeading title={t("settings.general.langStartupSection")} first />
      <div>
        {/* Display Language */}
        <SettingsRow
          title={t("settings.general.languageLabel")}
          description={t("settings.general.languageDesc")}
        >
          <SettingsPillSelect<LocalePreference>
            value={localePreference}
            onChange={handleSelectLocale}
            options={localeOptions}
            ariaLabel={t("settings.general.languageLabel")}
            minWidth={152}
          />
        </SettingsRow>

        {/* Desktop-only startup & tray controls */}
        {!isAndroid && (
          <>
            {/* Launch at System Login */}
            <SettingsRow
              title={t("settings.general.autostartLabel")}
              badge={
                !autostart.supported ? (
                  <span className="px-2 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[11px] font-normal text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap">
                    {locale === "en-US" ? "Desktop Only" : "仅桌面端"}
                  </span>
                ) : undefined
              }
              description={
                <div className="flex flex-col gap-1">
                  <span>
                    {autostart.supported
                      ? t("settings.general.autostartDesc")
                      : t("settings.general.autostartUnsupported")}
                  </span>
                  {autostart.supported && autostart.repaired && (
                    <span className="inline-flex items-center gap-1 text-[12px] text-office-blue dark:text-dark-primary">
                      <Info className="w-3.5 h-3.5 shrink-0" />
                      <span>{t("settings.general.autostartRepairedNote")}</span>
                    </span>
                  )}
                </div>
              }
            >
              <SettingsToggle
                checked={autostart.supported ? autostart.enabled : false}
                disabled={!autostart.supported || togglingAutostart}
                onChange={() => void handleToggleAutostart()}
                ariaLabel={t("settings.general.autostartLabel")}
              />
            </SettingsRow>

            {/* Start Minimized to Tray */}
            <SettingsRow
              title={t("settings.general.autostartMinimizedLabel")}
              description={t("settings.general.autostartMinimizedDesc")}
            >
              <SettingsToggle
                checked={autostart.supported && autostart.enabled ? autostart.minimized : false}
                disabled={!autostart.supported || !autostart.enabled || togglingAutostart}
                onChange={() => void handleToggleAutostartMinimized()}
                ariaLabel={t("settings.general.autostartMinimizedLabel")}
              />
            </SettingsRow>

            {/* When Closing Main Window */}
            {isNativeDesktop && (
              <SettingsRow
                title={t("settings.general.closeBehaviorLabel")}
                description={t("settings.general.closeBehaviorDesc")}
              >
                <SettingsPillSelect<CloseBehavior>
                  value={preferences.closeBehavior}
                  onChange={(closeBehavior) => updatePreferences({ closeBehavior })}
                  options={closeBehaviorOptions}
                  ariaLabel={t("settings.general.closeBehaviorLabel")}
                  minWidth={168}
                />
              </SettingsRow>
            )}
          </>
        )}
      </div>

      {/* 2. Workspace & Interaction */}
      <SettingsGroupHeading title={t("settings.general.workspaceInteractionSection")} />
      <div>
        {/* On Startup */}
        <SettingsRow
          title={t("settings.general.startupBehaviorLabel")}
          description={t("settings.general.startupBehaviorDesc")}
        >
          <SettingsPillSelect<StartupBehavior>
            value={preferences.startupBehavior}
            onChange={(startupBehavior) => updatePreferences({ startupBehavior })}
            options={startupBehaviorOptions}
            ariaLabel={t("settings.general.startupBehaviorLabel")}
            minWidth={184}
          />
        </SettingsRow>

        {/* Conditional: Default Startup Plugin */}
        {preferences.startupBehavior === "plugin" && (
          <SettingsRow
            title={t("settings.general.defaultPluginLabel")}
            description={t("settings.general.defaultPluginDesc")}
          >
            <SettingsPillSelect
              value={selectedStartupPluginId}
              onChange={(startupPluginId) => updatePreferences({ startupPluginId })}
              options={pluginOptions}
              disabled={enabledPlugins.length === 0}
              ariaLabel={t("settings.general.defaultPluginLabel")}
              minWidth={184}
            />
          </SettingsRow>
        )}

        {/* AI Copilot on Startup (Desktop split-pane only) */}
        {!isMobile && (
          <SettingsRow
            title={t("settings.general.copilotStartupLabel")}
            description={t("settings.general.copilotStartupDesc")}
          >
            <SettingsPillSelect<CopilotStartupMode>
              value={preferences.copilotStartup}
              onChange={(copilotStartup) => updatePreferences({ copilotStartup })}
              options={copilotStartupOptions}
              ariaLabel={t("settings.general.copilotStartupLabel")}
              minWidth={172}
            />
          </SettingsRow>
        )}

        {/* AI Message Send Shortcut */}
        <SettingsRow
          title={t("settings.general.aiSendShortcutLabel")}
          description={t("settings.general.aiSendShortcutDesc")}
        >
          <SettingsPillSelect<AiSendShortcut>
            value={preferences.aiSendShortcut}
            onChange={(aiSendShortcut) => updatePreferences({ aiSendShortcut })}
            options={sendShortcutOptions}
            ariaLabel={t("settings.general.aiSendShortcutLabel")}
            minWidth={210}
          />
        </SettingsRow>
      </div>

      {/* 3. About & Updates */}
      <SettingsGroupHeading title={t("settings.general.aboutUpdatesSection")} />
      <div>
        <SettingsRow
          title={
            <span className="inline-flex items-center gap-2">
              <span>{t("app.name")}</span>
              <span className="font-mono text-[13px] tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                v{systemInfo.appVersion}
              </span>
            </span>
          }
          badge={updateStatusBadge}
          description={
            <div className="flex flex-col gap-0.5">
              <span>
                {installKindLabel} · {runtimeLabel}
                {lastCheckedLabel
                  ? ` · ${t("settings.general.lastCheckedAt", { time: lastCheckedLabel })}`
                  : ""}
              </span>
              {updaterStatus === "error" && updateError && (
                <span className="text-[12px] text-light-error dark:text-dark-error break-words">
                  {updateError}
                </span>
              )}
            </div>
          }
        >
          {hasAvailableUpdate && updateCheckResult ? (
            <>
              <SettingsPillButton variant="primary" onClick={openUpdateModal}>
                <span>
                  {t("settings.general.viewUpdateBtn", {
                    version: updateCheckResult.latestVersion,
                  })}
                </span>
              </SettingsPillButton>
              {updaterStatus !== "downloading" && updaterStatus !== "verifying" && (
                <SettingsPillButton
                  onClick={() => void checkForUpdates({ manual: true })}
                  title={t("settings.general.checkUpdatesBtn")}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </SettingsPillButton>
              )}
            </>
          ) : (
            <SettingsPillButton
              disabled={updaterStatus === "checking"}
              onClick={() => void checkForUpdates({ manual: true })}
            >
              {updaterStatus === "checking" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>
                {updaterStatus === "checking"
                  ? t("settings.general.checkingUpdatesBtn")
                  : t("settings.general.checkUpdatesBtn")}
              </span>
            </SettingsPillButton>
          )}
        </SettingsRow>

        <SettingsRow
          title={t("settings.general.updateAutoCheckLabel")}
          description={t("settings.general.updateAutoCheckDesc")}
        >
          <SettingsToggle
            checked={preferences.updateAutoCheck}
            onChange={(updateAutoCheck) => updatePreferences({ updateAutoCheck })}
            ariaLabel={t("settings.general.updateAutoCheckLabel")}
          />
        </SettingsRow>

        <SettingsRow
          title={t("settings.general.updateNotifyModeLabel")}
          description={t("settings.general.updateNotifyModeDesc")}
        >
          <SettingsPillSelect<UpdateNotifyMode>
            value={preferences.updateNotifyMode}
            onChange={(updateNotifyMode) => updatePreferences({ updateNotifyMode })}
            options={updateNotifyOptions}
            ariaLabel={t("settings.general.updateNotifyModeLabel")}
            minWidth={184}
          />
        </SettingsRow>

        <SettingsRow
          title={t("settings.general.updateChannelLabel")}
          description={t("settings.general.updateChannelDesc")}
        >
          <SettingsPillSelect<UpdateChannel>
            value={preferences.updateChannel}
            disabled={
              updaterStatus === "downloading" ||
              updaterStatus === "verifying" ||
              updaterApplying
            }
            onChange={(updateChannel) => {
              if (updateChannel === preferences.updateChannel) return;
              updatePreferences({ updateChannel });
              void useUpdaterStore.getState().handleChannelChange();
            }}
            options={updateChannelOptions}
            ariaLabel={t("settings.general.updateChannelLabel")}
            minWidth={184}
          />
        </SettingsRow>
      </div>

      {/* 4. Advanced Disclosure */}
      <SettingsDisclosure
        label={t("settings.common.advanced")}
        open={advancedOpen}
        onToggle={() => setAdvancedOpen((v) => !v)}
        rightAction={resetDefaultsButton}
      >
        <div>
          {/* Reset Window Size & Position (Native Desktop only) */}
          {!isAndroid && isNativeDesktop && (
            <SettingsRow
              title={t("settings.general.resetWindowLabel")}
              description={t("settings.general.resetWindowDesc")}
            >
              <SettingsPillButton
                disabled={resettingWindow}
                onClick={() => void handleResetWindow()}
              >
                {resettingWindow ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="w-3.5 h-3.5" />
                )}
                <span>{t("settings.general.resetWindowBtn")}</span>
              </SettingsPillButton>
            </SettingsRow>
          )}

          {/* Preferences Backup */}
          <SettingsRow
            title={t("settings.general.preferencesSection")}
            description={
              locale === "en-US"
                ? "Export or import general and appearance preferences as JSON (excludes secrets)"
                : "以 JSON 格式导出或导入通用与外观偏好设置（不含密钥或口令）"
            }
          >
            <SettingsPillButton onClick={handleExportPreferences}>
              <Download className="w-3.5 h-3.5" />
              <span>{t("settings.general.exportPrefsBtn")}</span>
            </SettingsPillButton>
            <SettingsPillButton onClick={() => fileInputRef.current?.click()}>
              <Upload className="w-3.5 h-3.5" />
              <span>{t("settings.general.importPrefsBtn")}</span>
            </SettingsPillButton>
            <input
              ref={fileInputRef}
              type="file"
              accept={isAndroid ? "*/*" : ".json,application/json"}
              onChange={(e) => void handleImportFileChange(e)}
              className="hidden"
            />
          </SettingsRow>
        </div>
      </SettingsDisclosure>
    </div>
  );
}
