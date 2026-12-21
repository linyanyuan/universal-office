import { useEffect, useMemo, useRef, useState } from "react";
import { Download, Info, Loader2, RotateCcw, Upload } from "lucide-react";
import { useIsAndroid } from "@/hooks/useLayoutMode";
import { useT, type LocalePreference } from "@/i18n";
import type { CloseBehavior } from "@/services/tauriBridge";
import { usePluginStore } from "@/stores/pluginStore";
import {
  useSettingsStore,
  type AiSendShortcut,
  type CopilotStartupMode,
  type StartupBehavior,
} from "@/stores/settingsStore";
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

export function GeneralSettingsSection() {
  const { t, locale } = useT();
  const isAndroid = useIsAndroid();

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

  const [togglingAutostart, setTogglingAutostart] = useState(false);
  const [resettingWindow, setResettingWindow] = useState(false);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isAndroid) {
      void refreshAutostart();
    }
  }, [refreshAutostart, isAndroid]);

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
      const res = importPreferencesJson(text);
      if (res.ok) {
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
    resetGeneralPreferences();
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

  const resetDefaultsButton = (
    <button
      type="button"
      onClick={handleResetGeneral}
      className="py-1.5 text-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
    >
      {t("settings.common.resetToDefaults")}
    </button>
  );

  const runtimeLabel = systemInfo.runtime === "tauri" ? "Tauri 2 Native" : "Web Preview";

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

        {/* AI Copilot on Startup */}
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

      {/* 3. Advanced Disclosure */}
      <SettingsDisclosure
        label={t("settings.common.advanced")}
        open={advancedOpen}
        onToggle={() => setAdvancedOpen((v) => !v)}
        rightAction={resetDefaultsButton}
      >
        <div>
          {/* Reset Window Size & Position (Desktop only) */}
          {!isAndroid && (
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
              accept=".json,application/json"
              onChange={(e) => void handleImportFileChange(e)}
              className="hidden"
            />
          </SettingsRow>

          {/* About Universal Office */}
          <SettingsRow
            title={t("settings.general.aboutSection")}
            description="Universal Office"
          >
            <span className="font-mono text-[12.5px] tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
              v{systemInfo.appVersion} · {systemInfo.platform} · {runtimeLabel}
            </span>
          </SettingsRow>
        </div>
      </SettingsDisclosure>
    </div>
  );
}
