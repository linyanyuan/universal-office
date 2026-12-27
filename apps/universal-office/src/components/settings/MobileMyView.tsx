import type { ReactNode } from "react";
import {
  ArrowUpCircle,
  Blocks,
  Check,
  ChevronRight,
  Cloud,
  CloudOff,
  Cpu,
  Database,
  Globe,
  Loader2,
  MessageSquarePlus,
  RefreshCw,
  Search,
  Shield,
} from "lucide-react";
import { PluginIcon } from "@/components/shell/PluginIcon";
import { useIsAndroid } from "@/hooks/useLayoutMode";
import { useT } from "@/i18n";
import { usePluginStore, type CatalogPluginItem } from "@/stores/pluginStore";
import { useSettingsStore, type AccentColor } from "@/stores/settingsStore";
import { useSyncStore } from "@/stores/syncStore";
import { isUpdateUnskipped, useUpdaterStore } from "@/stores/updaterStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

const ACCENT_SWATCHES: {
  value: AccentColor;
  swatchHex: string;
  labelKey:
    | "settings.appearance.accentBlue"
    | "settings.appearance.accentEmerald"
    | "settings.appearance.accentIndigo"
    | "settings.appearance.accentAmber"
    | "settings.appearance.accentSlate";
}[] = [
  { value: "blue", swatchHex: "#2563EB", labelKey: "settings.appearance.accentBlue" },
  { value: "emerald", swatchHex: "#0F766E", labelKey: "settings.appearance.accentEmerald" },
  { value: "indigo", swatchHex: "#4338CA", labelKey: "settings.appearance.accentIndigo" },
  { value: "amber", swatchHex: "#B45309", labelKey: "settings.appearance.accentAmber" },
  { value: "slate", swatchHex: "#334155", labelKey: "settings.appearance.accentSlate" },
];

interface HubRowProps {
  icon: ReactNode;
  title: string;
  subtitle?: string;
  value?: ReactNode;
  disabled?: boolean;
  onClick: () => void;
}

function HubRow({ icon, title, subtitle, value, disabled, onClick }: HubRowProps) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="relative w-full px-4 py-3.5 flex items-center justify-between gap-3 bg-transparent active:bg-light-surface-container/70 dark:active:bg-dark-surface-container/70 disabled:opacity-65 transition-colors text-left after:content-[''] after:absolute after:bottom-0 after:left-[56px] after:right-4 after:h-px after:bg-light-outline-variant dark:after:bg-dark-outline-variant last:after:hidden"
    >
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <span className="w-8 h-8 rounded-lg bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant flex items-center justify-center shrink-0">
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[14.5px] leading-[20px] font-medium text-light-on-surface dark:text-dark-on-surface truncate">
            {title}
          </div>
          {subtitle && (
            <div className="text-[12px] leading-[17px] text-light-outline dark:text-dark-outline truncate mt-0.5">
              {subtitle}
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {typeof value === "string" ? (
          <span className="text-[12.5px] text-light-outline dark:text-dark-outline whitespace-nowrap uo-tabular">
            {value}
          </span>
        ) : (
          value
        )}
        <ChevronRight className="w-4 h-4 text-light-outline dark:text-dark-outline shrink-0" />
      </div>
    </button>
  );
}

export function MobileMyView() {
  const { t, locale } = useT();
  const isAndroid = useIsAndroid();

  const theme = useSettingsStore((s) => s.theme);
  const lightPalette = useSettingsStore((s) => s.preferences.lightPalette);
  const accentColor = useSettingsStore((s) => s.preferences.accentColor);
  const activeThemeRef = useSettingsStore((s) => s.preferences.activeThemeRef);
  const keepCustomAccent = useSettingsStore((s) => s.preferences.keepCustomAccent);
  const mobileReadingFont = useSettingsStore(
    (s) => s.preferences.mobileReadingFont
  );
  const updatePreferences = useSettingsStore((s) => s.updatePreferences);
  const setMobileReadingFont = useSettingsStore((s) => s.setMobileReadingFont);
  const providers = useSettingsStore((s) => s.providers);
  const systemInfo = useSettingsStore((s) => s.systemInfo);
  const skippedUpdateVersion = useSettingsStore(
    (s) => s.preferences.skippedUpdateVersion
  );

  const updaterStatus = useUpdaterStore((s) => s.status);
  const updateCheckResult = useUpdaterStore((s) => s.checkResult);
  const checkForUpdates = useUpdaterStore((s) => s.checkForUpdates);
  const openUpdateModal = useUpdaterStore((s) => s.openModal);

  const plugins = usePluginStore((s) => s.plugins);
  const railOrder = usePluginStore((s) => s.railOrder);
  const enabledCount = usePluginStore((s) => s.enabledCount);
  const getRailPlugins = usePluginStore((s) => s.getRailPlugins);

  const syncConfig = useSyncStore((s) => s.config);
  const syncStatus = useSyncStore((s) => s.status);
  const syncNow = useSyncStore((s) => s.syncNow);

  const setMobileSettingsSection = useWorkspaceStore(
    (s) => s.setMobileSettingsSection
  );
  const openSystemView = useWorkspaceStore((s) => s.openSystemView);
  const openPluginView = useWorkspaceStore((s) => s.openPluginView);
  const setCommandPaletteOpen = useWorkspaceStore(
    (s) => s.setCommandPaletteOpen
  );

  void plugins;
  void railOrder;
  const railPlugins = getRailPlugins();
  const mobileTabCandidates = railPlugins.filter(
    (p) => p.manifest?.contributes?.views?.[0]?.mobileTab !== false
  );
  const primaryPlugins: CatalogPluginItem[] = (
    mobileTabCandidates.length > 0 ? mobileTabCandidates : railPlugins
  ).slice(0, 3);
  const primaryIds = new Set(primaryPlugins.map((p) => p.id));
  const overflowPlugins = railPlugins.filter((p) => !primaryIds.has(p.id));

  const readyProvidersCount = providers.filter((p) => {
    const isLocal =
      p.mode === "local" ||
      p.id === "ollama" ||
      p.baseUrl.includes("localhost") ||
      p.baseUrl.includes("127.0.0.1");
    return p.enabled && (p.hasApiKey || isLocal);
  }).length;

  const syncEnabled = Boolean(
    syncConfig?.enabled && syncConfig.provider !== "none"
  );
  const syncError = Boolean(
    syncEnabled && syncStatus.lastResult && !syncStatus.lastResult.ok
  );

  const syncProviderLabel = (() => {
    if (!syncConfig || syncConfig.provider === "none") return "";
    if (syncConfig.provider === "webdav") return t("mobile.syncProviderWebdav");
    if (syncConfig.provider === "s3") return t("mobile.syncProviderS3");
    return t("mobile.syncProviderLocal");
  })();

  const syncTitle = syncStatus.syncing
    ? t("mobile.syncStripSyncing")
    : syncError
    ? t("mobile.syncStripError")
    : syncEnabled
    ? t("mobile.syncStripReady")
    : t("mobile.syncStripUnconfigured");

  const syncSubtitle = syncEnabled
    ? `${syncProviderLabel} · ${
        syncConfig?.e2eeEnabled
          ? t("mobile.syncStripE2eeOn")
          : t("mobile.syncStripE2eeOff")
      }`
    : t("mobile.syncStripUnconfiguredDesc");

  const handleSyncStripAction = () => {
    if (syncStatus.syncing) return;
    if (syncEnabled && !syncError) {
      void syncNow(false);
    } else {
      setMobileSettingsSection("sync");
    }
  };

  const handleOpenOverflowPlugin = (item: CatalogPluginItem) => {
    openPluginView(
      item.id,
      item.manifest?.contributes?.views?.[0]?.id,
      undefined,
      { title: item.name, icon: item.icon }
    );
  };

  const hasCustomTheme = Boolean(activeThemeRef);
  const isPureWhiteActive =
    !hasCustomTheme && theme === "light" && lightPalette !== "eyecare";
  const isEyecareActive =
    !hasCustomTheme && theme === "light" && lightPalette === "eyecare";
  const isDarkActive = !hasCustomTheme && theme === "dark";

  const handleSelectSurface = (mode: "paper" | "eyecare" | "dark") => {
    if (
      !hasCustomTheme &&
      ((mode === "paper" && isPureWhiteActive) ||
        (mode === "eyecare" && isEyecareActive) ||
        (mode === "dark" && isDarkActive))
    ) {
      return;
    }
    const clearCustom = hasCustomTheme
      ? {
          activeThemeRef: null,
          bootThemeVars: null,
          bootThemeArtwork: null,
          keepCustomAccent: false,
        }
      : {};
    if (mode === "paper") {
      updatePreferences({
        ...clearCustom,
        themePreference: "light",
        lightPalette: "paper",
      });
    } else if (mode === "eyecare") {
      updatePreferences({
        ...clearCustom,
        themePreference: "light",
        lightPalette: "eyecare",
      });
    } else {
      updatePreferences({
        ...clearCustom,
        themePreference: "dark",
      });
    }
  };

  const handleSelectAccent = (nextAccent: AccentColor) => {
    if (hasCustomTheme && keepCustomAccent && accentColor === nextAccent) {
      updatePreferences({ keepCustomAccent: false });
      return;
    }
    updatePreferences(
      hasCustomTheme
        ? { accentColor: nextAccent, keepCustomAccent: true }
        : { accentColor: nextAccent }
    );
  };

  const localeShortLabel = locale === "en-US" ? "English" : "简体中文";
  const appVersion = systemInfo.appVersion || "0.3.5";
  const hasUpdateBadge =
    updaterStatus === "ready" ||
    isUpdateUnskipped(updateCheckResult, skippedUpdateVersion);
  const isCheckingUpdates = updaterStatus === "checking";
  const isTransferringUpdate =
    updaterStatus === "downloading" || updaterStatus === "verifying";

  const updateRowSubtitle = (() => {
    if (hasUpdateBadge && updateCheckResult?.latestVersion) {
      return updaterStatus === "ready"
        ? t("mobile.myRowUpdateReadyDesc", {
            version: updateCheckResult.latestVersion,
          })
        : t("mobile.myRowUpdateAvailableDesc", {
            version: updateCheckResult.latestVersion,
          });
    }
    if (isCheckingUpdates) {
      return t("mobile.myRowUpdateCheckingDesc");
    }
    return t("mobile.myRowUpdateCurrentDesc", { version: appVersion });
  })();

  const updateRowValue: ReactNode = hasUpdateBadge ? (
    <span className="px-2 py-0.5 rounded-full bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-[11.5px] font-medium whitespace-nowrap">
      {t("mobile.myRowUpdateNewBadge")}
    </span>
  ) : isCheckingUpdates ? (
    t("settings.general.checkingUpdatesBtn")
  ) : (
    t("mobile.myRowUpdateCheckValue")
  );

  const handleUpdateRowClick = () => {
    if (isCheckingUpdates) return;
    if (hasUpdateBadge || isTransferringUpdate) {
      openUpdateModal();
      return;
    }
    void checkForUpdates({ manual: true });
  };

  return (
    <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden bg-transparent text-light-on-surface dark:text-dark-on-surface">
      <div className="flex-1 min-h-0 overflow-y-auto pt-[env(safe-area-inset-top,0px)] uo-mobile-dock-pad">
        {/* Editorial Top Header */}
        <header className="px-4 pt-4 pb-3 flex items-center justify-between gap-3">
          <h1 className="text-[26px] leading-[32px] font-bold tracking-[-0.02em] text-light-on-surface dark:text-dark-on-surface">
            {t("mobile.myTitle")}
          </h1>
          <div className="flex items-center gap-2 shrink-0">
            <span className="px-2.5 py-1 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[11.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant uo-tabular">
              v{appVersion}
            </span>
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              aria-label={t("mobile.openSearch")}
              className="uo-mobile-glass-pill w-9 h-9 rounded-full flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant active:scale-95 transition-transform"
            >
              <Search className="w-[17px] h-[17px]" />
            </button>
          </div>
        </header>

        {/* Sync Status Inset Card */}
        <div className="uo-mobile-inset-card mx-3.5 p-3.5 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setMobileSettingsSection("sync")}
            className="flex items-center gap-3 min-w-0 flex-1 text-left"
          >
            <span className="w-10 h-10 rounded-xl bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0">
              {syncStatus.syncing ? (
                <RefreshCw className="w-[18px] h-[18px] animate-spin" />
              ) : syncEnabled ? (
                <Cloud className="w-[18px] h-[18px]" />
              ) : (
                <CloudOff className="w-[18px] h-[18px]" />
              )}
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <span
                  className={`w-2 h-2 rounded-full shrink-0 ${
                    syncEnabled && !syncError
                      ? "bg-light-success dark:bg-dark-success"
                      : "bg-light-warning dark:bg-dark-warning"
                  }`}
                />
                <span className="text-[14px] leading-[20px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                  {syncTitle}
                </span>
              </div>
              <div className="text-[12px] leading-[17px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate mt-0.5">
                {syncSubtitle}
              </div>
            </div>
          </button>

          <button
            type="button"
            disabled={syncStatus.syncing}
            onClick={handleSyncStripAction}
            className="h-8 px-3.5 rounded-full bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary border border-office-blue/15 dark:border-dark-primary/25 text-[13px] font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 active:opacity-80 disabled:opacity-60 transition-opacity"
          >
            {syncStatus.syncing ? (
              <span>{t("mobile.syncBtnSyncing")}</span>
            ) : (
              <span>{t("mobile.syncBtn")}</span>
            )}
          </button>
        </div>

        {/* Quick Appearance Inset Card (3-Way Surface + 5 Accents + Reading Font) */}
        <div className="uo-mobile-inset-card mx-3.5 mt-4 divide-y divide-light-outline-variant dark:divide-dark-outline-variant overflow-hidden">
          {/* Row 1: Surface Theme 3-way segmented control */}
          <div className="px-4 py-3 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2 min-w-0">
              <span className="text-[14px] font-medium text-light-on-surface dark:text-dark-on-surface whitespace-nowrap">
                {t("mobile.mySurfaceTheme")}
              </span>
              <button
                type="button"
                onClick={() => setMobileSettingsSection("appearance")}
                className={`inline-flex items-center gap-0.5 text-[12px] font-medium whitespace-nowrap shrink-0 transition-opacity active:opacity-75 ${
                  hasCustomTheme
                    ? "px-2 py-0.5 rounded-full bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-[11px]"
                    : "text-office-blue dark:text-dark-primary"
                }`}
              >
                <span>
                  {hasCustomTheme
                    ? t("mobile.myCustomThemeActive")
                    : t("mobile.myMoreAppearance")}
                </span>
                <ChevronRight className="w-3.5 h-3.5 shrink-0" />
              </button>
            </div>
            <div
              role="group"
              aria-label={t("mobile.mySurfaceTheme")}
              className="grid grid-cols-3 w-full p-0.5 rounded-lg bg-light-surface-container dark:bg-dark-surface-container"
            >
              <button
                type="button"
                aria-pressed={isPureWhiteActive}
                onClick={() => handleSelectSurface("paper")}
                className={`h-8 px-2 rounded-md text-[12.5px] whitespace-nowrap transition-all ${
                  isPureWhiteActive
                    ? "bg-[var(--uo-mobile-surface)] text-light-on-surface dark:text-dark-on-surface font-medium shadow-xs"
                    : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                }`}
              >
                {t("mobile.myThemeLight")}
              </button>
              <button
                type="button"
                aria-pressed={isEyecareActive}
                onClick={() => handleSelectSurface("eyecare")}
                className={`h-8 px-2 rounded-md text-[12.5px] whitespace-nowrap transition-all ${
                  isEyecareActive
                    ? "bg-[var(--uo-mobile-surface)] text-light-on-surface dark:text-dark-on-surface font-medium shadow-xs"
                    : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                }`}
              >
                {t("mobile.myThemeEyecare")}
              </button>
              <button
                type="button"
                aria-pressed={isDarkActive}
                onClick={() => handleSelectSurface("dark")}
                className={`h-8 px-2 rounded-md text-[12.5px] whitespace-nowrap transition-all ${
                  isDarkActive
                    ? "bg-[var(--uo-mobile-surface)] text-light-on-surface dark:text-dark-on-surface font-medium shadow-xs"
                    : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                }`}
              >
                {t("mobile.myThemeDark")}
              </button>
            </div>
          </div>

          {/* Row 2: Accent Color 5 dots */}
          <div className="px-4 py-2 flex items-center justify-between gap-2">
            <span className="text-[14px] font-medium text-light-on-surface dark:text-dark-on-surface whitespace-nowrap">
              {t("mobile.myAccentColor")}
            </span>
            <div
              role="group"
              aria-label={t("mobile.myAccentColor")}
              className="flex items-center gap-0.5 -mr-1.5 shrink-0"
            >
              {ACCENT_SWATCHES.map((opt) => {
                const active =
                  (!hasCustomTheme || keepCustomAccent) &&
                  accentColor === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    aria-label={t(opt.labelKey)}
                    aria-pressed={active}
                    title={t(opt.labelKey)}
                    onClick={() => handleSelectAccent(opt.value)}
                    className="w-9 h-9 rounded-full flex items-center justify-center active:scale-90 transition-transform"
                  >
                    <span
                      style={{ backgroundColor: opt.swatchHex }}
                      className={`w-6 h-6 rounded-full flex items-center justify-center ${
                        active
                          ? "ring-2 ring-offset-2 ring-office-blue dark:ring-dark-primary ring-offset-[var(--uo-mobile-surface)]"
                          : "opacity-85 hover:opacity-100"
                      }`}
                    >
                      {active && <Check className="w-3.5 h-3.5 text-white stroke-[2.5]" />}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Row 3: Reading Font 2-way segmented control */}
          <div className="px-4 py-3 flex items-center justify-between gap-3">
            <span className="text-[14px] font-medium text-light-on-surface dark:text-dark-on-surface whitespace-nowrap">
              {t("mobile.myReadingFont")}
            </span>
            <div
              role="group"
              aria-label={t("mobile.myReadingFont")}
              className="inline-flex items-center p-0.5 rounded-lg bg-light-surface-container dark:bg-dark-surface-container shrink-0"
            >
              <button
                type="button"
                aria-pressed={mobileReadingFont === "sans"}
                onClick={() => setMobileReadingFont("sans")}
                className={`h-7 px-3 rounded-md text-[12px] whitespace-nowrap transition-all ${
                  mobileReadingFont === "sans"
                    ? "bg-[var(--uo-mobile-surface)] text-light-on-surface dark:text-dark-on-surface font-medium shadow-xs"
                    : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                }`}
              >
                {t("mobile.myFontSans")}
              </button>
              <button
                type="button"
                aria-pressed={mobileReadingFont === "serif"}
                onClick={() => setMobileReadingFont("serif")}
                className={`h-7 px-3 rounded-md text-[12px] whitespace-nowrap transition-all ${
                  mobileReadingFont === "serif"
                    ? "bg-[var(--uo-mobile-surface)] text-light-on-surface dark:text-dark-on-surface font-medium shadow-xs"
                    : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                }`}
              >
                {t("mobile.myFontSerif")}
              </button>
            </div>
          </div>
        </div>

        {/* Optional Overflow Plugins Section (4th+ enabled plugins) */}
        {overflowPlugins.length > 0 && (
          <section className="mt-5">
            <div className="px-5 pb-2 text-[12px] font-medium text-light-outline dark:text-dark-outline">
              {t("mobile.mySectionExtensions")}
            </div>
            <div className="uo-mobile-inset-card mx-3.5 overflow-hidden">
              {overflowPlugins.map((item) => (
                <HubRow
                  key={item.id}
                  icon={
                    <PluginIcon
                      name={item.icon}
                      iconUrl={item.iconUrl}
                      pluginId={item.id}
                      className="w-4 h-4"
                    />
                  }
                  title={item.name}
                  subtitle={item.description}
                  value={`v${item.version}`}
                  onClick={() => handleOpenOverflowPlugin(item)}
                />
              ))}
            </div>
          </section>
        )}

        {/* Section: Capabilities & Extensions */}
        <section className="mt-5">
          <div className="px-5 pb-2 text-[12px] font-medium text-light-outline dark:text-dark-outline">
            {t("mobile.mySectionCapabilities")}
          </div>
          <div className="uo-mobile-inset-card mx-3.5 overflow-hidden">
            <HubRow
              icon={<Cpu className="w-4 h-4" />}
              title={t("mobile.myRowAiTitle")}
              subtitle={t("mobile.myRowAiDesc")}
              value={
                readyProvidersCount > 0
                  ? t("mobile.myRowAiReady", { count: readyProvidersCount })
                  : t("mobile.myRowAiNone")
              }
              onClick={() => setMobileSettingsSection("ai")}
            />
            <HubRow
              icon={<Blocks className="w-4 h-4" />}
              title={t("mobile.myRowMarketTitle")}
              subtitle={t("mobile.myRowMarketDesc")}
              value={t("mobile.myRowMarketValue", { count: enabledCount })}
              onClick={() => openSystemView("marketplace")}
            />
            <HubRow
              icon={<Globe className="w-4 h-4" />}
              title={t("mobile.myRowGeneralTitle")}
              subtitle={t("mobile.myRowGeneralDesc")}
              value={localeShortLabel}
              onClick={() => setMobileSettingsSection("general")}
            />
            <HubRow
              icon={
                isCheckingUpdates ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <ArrowUpCircle className="w-4 h-4" />
                )
              }
              title={t("mobile.myRowUpdateTitle")}
              subtitle={updateRowSubtitle}
              value={updateRowValue}
              disabled={isCheckingUpdates}
              onClick={handleUpdateRowClick}
            />
            <HubRow
              icon={<Cloud className="w-4 h-4" />}
              title={t("mobile.myRowSyncTitle")}
              subtitle={t("mobile.myRowSyncDesc")}
              value={
                syncEnabled
                  ? t("mobile.myRowSyncEnabled")
                  : t("mobile.myRowSyncOff")
              }
              onClick={() => setMobileSettingsSection("sync")}
            />
          </div>
        </section>

        {/* Section: Data & Security */}
        <section className="mt-5">
          <div className="px-5 pb-2 text-[12px] font-medium text-light-outline dark:text-dark-outline">
            {t("mobile.mySectionData")}
          </div>
          <div className="uo-mobile-inset-card mx-3.5 overflow-hidden">
            <HubRow
              icon={<Shield className="w-4 h-4" />}
              title={t("mobile.myRowPrivacyTitle")}
              subtitle={t("mobile.myRowPrivacyDesc")}
              onClick={() => setMobileSettingsSection("plugins")}
            />
            <HubRow
              icon={<Database className="w-4 h-4" />}
              title={t("mobile.myRowStorageTitle")}
              subtitle={
                isAndroid
                  ? t("mobile.myRowStorageAndroidDesc")
                  : t("mobile.myRowStorageDefaultDesc")
              }
              onClick={() => setMobileSettingsSection("storage")}
            />
            <HubRow
              icon={<MessageSquarePlus className="w-4 h-4" />}
              title={t("mobile.myRowFeedbackTitle")}
              subtitle={t("mobile.myRowFeedbackDesc")}
              onClick={() => setMobileSettingsSection("feedback")}
            />
          </div>
        </section>
      </div>
    </div>
  );
}
