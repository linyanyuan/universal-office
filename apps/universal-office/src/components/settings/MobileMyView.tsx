import type { ReactNode } from "react";
import {
  ArrowUpCircle,
  Blocks,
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
import { useSettingsStore } from "@/stores/settingsStore";
import { useSyncStore } from "@/stores/syncStore";
import { isUpdateUnskipped, useUpdaterStore } from "@/stores/updaterStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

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
      className="w-full px-5 py-3.5 flex items-center justify-between gap-3 border-b border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#0D0E10] active:bg-[#F3F5F8] dark:active:bg-[#1D2026] disabled:opacity-65 transition-colors text-left"
    >
      <div className="flex items-center gap-3 min-w-0 flex-1">
        <span className="w-8 h-8 rounded-lg bg-[#F3F5F8] dark:bg-[#1D2026] text-[#525866] dark:text-[#A1A7B3] flex items-center justify-center shrink-0">
          {icon}
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-[14.5px] leading-[20px] font-medium text-[#111315] dark:text-[#F5F6F8] truncate">
            {title}
          </div>
          {subtitle && (
            <div className="text-[12px] leading-[17px] text-[#8D94A2] dark:text-[#707786] truncate mt-0.5">
              {subtitle}
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {typeof value === "string" ? (
          <span className="text-[12.5px] text-[#8D94A2] dark:text-[#707786] whitespace-nowrap uo-tabular">
            {value}
          </span>
        ) : (
          value
        )}
        <ChevronRight className="w-4 h-4 text-[#8D94A2] dark:text-[#707786] shrink-0" />
      </div>
    </button>
  );
}

export function MobileMyView() {
  const { t, locale } = useT();
  const isAndroid = useIsAndroid();

  const theme = useSettingsStore((s) => s.theme);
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

  const localeShortLabel = locale === "en-US" ? "English" : "简体中文";
  const appVersion = systemInfo.appVersion || "0.3.2";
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
    <span className="px-2 py-0.5 rounded-full bg-[#EEF4FF] dark:bg-[#1A2942] text-[#1A56DB] dark:text-[#60A5FA] text-[11.5px] font-medium whitespace-nowrap">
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
    <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden bg-white dark:bg-[#0D0E10] text-[#111315] dark:text-[#F5F6F8]">
      <div className="flex-1 min-h-0 overflow-y-auto pt-[env(safe-area-inset-top,0px)] pb-8">
        {/* Top Header */}
        <header className="px-5 pt-4 pb-3 flex items-center justify-between gap-3">
          <h1 className="text-[26px] leading-[32px] font-bold tracking-[-0.02em] text-[#111315] dark:text-[#F5F6F8]">
            {t("mobile.myTitle")}
          </h1>
          <div className="flex items-center gap-2 shrink-0">
            <span className="text-[12px] text-[#8D94A2] dark:text-[#707786] uo-tabular">
              Universal Office {systemInfo.appVersion || "0.3.2"}
            </span>
            <button
              type="button"
              onClick={() => setCommandPaletteOpen(true)}
              aria-label={t("mobile.openSearch")}
              className="w-9 h-9 rounded-full flex items-center justify-center text-[#525866] dark:text-[#A1A7B3] hover:bg-[#F3F5F8] dark:hover:bg-[#1D2026] active:bg-[#E9EDF3] dark:active:bg-[#252932] transition-colors"
            >
              <Search className="w-[18px] h-[18px]" />
            </button>
          </div>
        </header>

        {/* Pure-White Sync Strip */}
        <div className="px-5 mt-1">
          <div className="rounded-2xl bg-white dark:bg-[#121417] border border-black/[0.12] dark:border-white/[0.14] p-4 flex items-center justify-between gap-3">
            <button
              type="button"
              onClick={() => setMobileSettingsSection("sync")}
              className="flex items-center gap-3 min-w-0 flex-1 text-left"
            >
              <span className="w-10 h-10 rounded-xl bg-[#EEF4FF] dark:bg-[#1A2942] text-[#1A56DB] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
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
                        ? "bg-[#12883E] dark:bg-[#4ADE80]"
                        : "bg-[#D97706] dark:bg-[#FBBF24]"
                    }`}
                  />
                  <span className="text-[14px] leading-[20px] font-semibold text-[#111315] dark:text-[#F5F6F8] truncate">
                    {syncTitle}
                  </span>
                </div>
                <div className="text-[12px] leading-[17px] text-[#525866] dark:text-[#A1A7B3] truncate mt-0.5">
                  {syncSubtitle}
                </div>
              </div>
            </button>

            <button
              type="button"
              disabled={syncStatus.syncing}
              onClick={handleSyncStripAction}
              className="h-8 px-3.5 rounded-full bg-[#EEF4FF] dark:bg-[#1A2942] text-[#1A56DB] dark:text-[#60A5FA] border border-[#1A56DB]/15 dark:border-[#60A5FA]/25 text-[13px] font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 active:opacity-80 disabled:opacity-60 transition-opacity"
            >
              {syncStatus.syncing ? (
                <span>{t("mobile.syncBtnSyncing")}</span>
              ) : (
                <span>{t("mobile.syncBtn")}</span>
              )}
            </button>
          </div>
        </div>

        {/* Inline Reading & Appearance Quick Controls */}
        <div className="mt-5 border-t border-black/[0.08] dark:border-white/[0.08]">
          {/* Surface Theme */}
          <div className="px-5 py-3.5 border-b border-black/[0.08] dark:border-white/[0.08] flex items-center justify-between gap-3">
            <span className="text-[14.5px] font-medium text-[#111315] dark:text-[#F5F6F8]">
              {t("mobile.mySurfaceTheme")}
            </span>
            <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F3F5F8] dark:bg-[#1D2026]">
              <button
                type="button"
                aria-pressed={theme === "light"}
                onClick={() =>
                  updatePreferences({
                    themePreference: "light",
                    lightPalette: "paper",
                  })
                }
                className={`h-7 px-3 rounded-md text-[12.5px] whitespace-nowrap transition-all ${
                  theme === "light"
                    ? "bg-white dark:bg-[#2A2F3A] text-[#111315] dark:text-[#F5F6F8] font-medium shadow-[0_1px_2px_rgba(17,19,21,0.08)]"
                    : "text-[#525866] dark:text-[#8D94A2]"
                }`}
              >
                {t("mobile.myThemeLight")}
              </button>
              <button
                type="button"
                aria-pressed={theme === "dark"}
                onClick={() =>
                  updatePreferences({
                    themePreference: "dark",
                  })
                }
                className={`h-7 px-3 rounded-md text-[12.5px] whitespace-nowrap transition-all ${
                  theme === "dark"
                    ? "bg-white dark:bg-[#2A2F3A] text-[#111315] dark:text-[#F5F6F8] font-medium shadow-[0_1px_2px_rgba(17,19,21,0.08)]"
                    : "text-[#525866] dark:text-[#8D94A2]"
                }`}
              >
                {t("mobile.myThemeDark")}
              </button>
            </div>
          </div>

          {/* Reading Font */}
          <div className="px-5 py-3.5 border-b border-black/[0.08] dark:border-white/[0.08] flex items-center justify-between gap-3">
            <span className="text-[14.5px] font-medium text-[#111315] dark:text-[#F5F6F8]">
              {t("mobile.myReadingFont")}
            </span>
            <div className="inline-flex items-center p-0.5 rounded-lg bg-[#F3F5F8] dark:bg-[#1D2026]">
              <button
                type="button"
                aria-pressed={mobileReadingFont === "sans"}
                onClick={() => setMobileReadingFont("sans")}
                className={`h-7 px-3 rounded-md text-[12.5px] whitespace-nowrap transition-all ${
                  mobileReadingFont === "sans"
                    ? "bg-white dark:bg-[#2A2F3A] text-[#111315] dark:text-[#F5F6F8] font-medium shadow-[0_1px_2px_rgba(17,19,21,0.08)]"
                    : "text-[#525866] dark:text-[#8D94A2]"
                }`}
              >
                {t("mobile.myFontSans")}
              </button>
              <button
                type="button"
                aria-pressed={mobileReadingFont === "serif"}
                onClick={() => setMobileReadingFont("serif")}
                className={`h-7 px-3 rounded-md text-[12.5px] whitespace-nowrap transition-all ${
                  mobileReadingFont === "serif"
                    ? "bg-white dark:bg-[#2A2F3A] text-[#111315] dark:text-[#F5F6F8] font-medium shadow-[0_1px_2px_rgba(17,19,21,0.08)]"
                    : "text-[#525866] dark:text-[#8D94A2]"
                }`}
              >
                {t("mobile.myFontSerif")}
              </button>
            </div>
          </div>
        </div>

        {/* Optional Overflow Plugins Section (4th+ enabled plugins) */}
        {overflowPlugins.length > 0 && (
          <section className="mt-6">
            <div className="px-5 pb-2 text-[12px] font-medium text-[#8D94A2] dark:text-[#707786]">
              {t("mobile.mySectionExtensions")}
            </div>
            <div className="border-t border-black/[0.08] dark:border-white/[0.08]">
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
        <section className="mt-6">
          <div className="px-5 pb-2 text-[12px] font-medium text-[#8D94A2] dark:text-[#707786]">
            {t("mobile.mySectionCapabilities")}
          </div>
          <div className="border-t border-black/[0.08] dark:border-white/[0.08]">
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
        <section className="mt-6">
          <div className="px-5 pb-2 text-[12px] font-medium text-[#8D94A2] dark:text-[#707786]">
            {t("mobile.mySectionData")}
          </div>
          <div className="border-t border-black/[0.08] dark:border-white/[0.08]">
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
