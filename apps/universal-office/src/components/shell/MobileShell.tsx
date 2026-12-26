import type { ReactNode } from "react";
import { MessageSquare, Search, User } from "lucide-react";
import { AiSidebar } from "@/components/ai/AiSidebar";
import { PluginIcon } from "@/components/shell/PluginIcon";
import { useT } from "@/i18n";
import { pluginRuntime } from "@/runtime/pluginRuntime";
import { useAiStore } from "@/stores/aiStore";
import { usePluginStore, type CatalogPluginItem } from "@/stores/pluginStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { isUpdateUnskipped, useUpdaterStore } from "@/stores/updaterStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

interface MobileShellProps {
  children: ReactNode;
}

const V3_NATIVE_HEADER_PLUGINS = new Set([
  "com.uoffice.notes",
  "com.uoffice.ledger",
  "com.uoffice.official-doc",
]);

export function MobileShell({ children }: MobileShellProps) {
  const { t } = useT();

  const plugins = usePluginStore((s) => s.plugins);
  const railOrder = usePluginStore((s) => s.railOrder);
  const getRailPlugins = usePluginStore((s) => s.getRailPlugins);

  const activeView = useWorkspaceStore((s) => s.activeView);
  const activePluginId = useWorkspaceStore((s) => s.activePluginId);
  const activeViewId = useWorkspaceStore((s) => s.activeViewId);
  const copilotOpen = useWorkspaceStore((s) => s.copilotOpen);
  const mobileImmersive = useWorkspaceStore((s) => s.mobileImmersive);
  const openPluginView = useWorkspaceStore((s) => s.openPluginView);
  const openSystemView = useWorkspaceStore((s) => s.openSystemView);
  const setMobileSettingsSection = useWorkspaceStore(
    (s) => s.setMobileSettingsSection
  );
  const toggleCopilot = useWorkspaceStore((s) => s.toggleCopilot);
  const setCopilotOpen = useWorkspaceStore((s) => s.setCopilotOpen);
  const setCommandPaletteOpen = useWorkspaceStore(
    (s) => s.setCommandPaletteOpen
  );

  const isStreaming = useAiStore((s) => s.isStreaming);

  const skippedUpdateVersion = useSettingsStore(
    (s) => s.preferences.skippedUpdateVersion
  );
  const updaterStatus = useUpdaterStore((s) => s.status);
  const updateCheckResult = useUpdaterStore((s) => s.checkResult);
  const hasUpdateBadge =
    updaterStatus === "ready" ||
    isUpdateUnskipped(updateCheckResult, skippedUpdateVersion);

  void plugins;
  void railOrder;
  const railPlugins = getRailPlugins();

  // Up to 3 primary enabled plugins with mobileTab !== false (fallback to first 3 enabled)
  const mobileTabCandidates = railPlugins.filter(
    (p) => p.manifest?.contributes?.views?.[0]?.mobileTab !== false
  );
  const primaryPlugins: CatalogPluginItem[] = (
    mobileTabCandidates.length > 0 ? mobileTabCandidates : railPlugins
  ).slice(0, 3);
  const primaryIds = new Set(primaryPlugins.map((p) => p.id));

  // Determine whether the current screen provides its own V3 header
  const enabledPluginIds = pluginRuntime.getEnabledPluginIds();
  const fallbackPluginId =
    enabledPluginIds.find((id) => id !== activePluginId) ??
    enabledPluginIds[0] ??
    null;
  const targetPluginId =
    activePluginId ?? fallbackPluginId ?? "com.uoffice.notes";
  const targetEntry = pluginRuntime.getPlugin(targetPluginId);
  const targetView = pluginRuntime.getPluginView(
    targetPluginId,
    activeViewId ?? undefined
  );
  const targetPluginReady = Boolean(targetEntry?.enabled && targetView);

  const hasNativeHeader =
    activeView === "settings" ||
    activeView === "marketplace" ||
    (activeView === "plugin" &&
      targetPluginReady &&
      V3_NATIVE_HEADER_PLUGINS.has(targetPluginId));

  const activePlugin = railPlugins.find((p) => p.id === targetPluginId) ?? null;
  const fallbackTitle = activePlugin?.name ?? "Universal Office";

  const getTabLabel = (item: CatalogPluginItem): string => {
    if (item.id === "com.uoffice.notes") return t("mobile.tabNotes");
    if (item.id === "com.uoffice.ledger") return t("mobile.tabLedger");
    if (item.id === "com.uoffice.official-doc") return t("mobile.tabOfficialDoc");
    return item.manifest?.contributes?.views?.[0]?.title || item.name;
  };

  const handleSelectPlugin = (item: CatalogPluginItem) => {
    openPluginView(
      item.id,
      item.manifest?.contributes?.views?.[0]?.id,
      undefined,
      { title: item.name, icon: item.icon }
    );
  };

  const handleSelectMyTab = () => {
    setMobileSettingsSection(null);
    openSystemView("settings");
  };

  const isMyTabActive =
    activeView === "settings" ||
    activeView === "marketplace" ||
    (activeView === "plugin" &&
      targetPluginId !== null &&
      !primaryIds.has(targetPluginId));

  return (
    <div className="h-full w-full flex flex-col overflow-hidden bg-[var(--uo-mobile-canvas)] text-light-on-surface dark:text-dark-on-surface relative">
      {/* Fallback Tonal Glass 48px Top Bar (only for 4th/external plugins or disabled-plugin fallback) */}
      {!hasNativeHeader && (
        <header className="shrink-0 bg-[var(--uo-mobile-glass-bg)] backdrop-blur-md border-b border-light-outline-variant dark:border-dark-outline-variant pt-[env(safe-area-inset-top,0px)] select-none">
          <div className="h-12 px-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <span className="w-7 h-7 rounded-lg bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0">
                <PluginIcon
                  name={activePlugin?.icon ?? "file-text"}
                  pluginId={activePlugin?.id}
                  iconUrl={activePlugin?.iconUrl}
                  className="w-4 h-4"
                />
              </span>
              <h1 className="text-[16px] font-semibold tracking-[-0.01em] text-light-on-surface dark:text-dark-on-surface truncate">
                {fallbackTitle}
              </h1>
            </div>

            <div className="uo-mobile-glass-pill h-9 px-1 rounded-full flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={toggleCopilot}
                aria-label={t("mobile.openCopilot")}
                title={t("mobile.aiTitle")}
                className={`relative w-7 h-7 rounded-full flex items-center justify-center transition-colors ${
                  copilotOpen || isStreaming
                    ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                    : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                }`}
              >
                <MessageSquare className="w-[16px] h-[16px]" />
                {isStreaming && (
                  <span className="absolute top-1 right-1 w-1.5 h-1.5 rounded-full bg-office-blue dark:bg-dark-primary animate-pulse" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setCommandPaletteOpen(true)}
                aria-label={t("mobile.openSearch")}
                title={t("mobile.openSearch")}
                className="w-7 h-7 rounded-full flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container transition-colors"
              >
                <Search className="w-[16px] h-[16px]" />
              </button>
            </div>
          </div>
        </header>
      )}

      {/* Main Content Area */}
      <main
        className={`flex-1 min-h-0 min-w-0 flex overflow-hidden bg-transparent ${
          !hasNativeHeader && !mobileImmersive
            ? "pb-[var(--uo-mobile-dock-clearance)]"
            : ""
        }`}
      >
        {children}
      </main>

      {/* Symmetrical Floating Liquid-Glass Dock (hidden during mobile immersive reading/editing) */}
      {!mobileImmersive && (
        <div
          className="pointer-events-none absolute inset-x-4 z-30 select-none"
          style={{ bottom: "max(12px, env(safe-area-inset-bottom, 0px))" }}
        >
          <nav
            aria-label={t("rail.ariaLabel")}
            className="pointer-events-auto uo-mobile-glass-pill w-full h-[56px] rounded-[28px] px-1.5 grid items-center"
            style={{
              gridTemplateColumns: `repeat(${primaryPlugins.length + 1}, minmax(0, 1fr))`,
            }}
          >
            {primaryPlugins.map((item) => {
              const active =
                activeView === "plugin" && targetPluginId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectPlugin(item)}
                  aria-current={active ? "page" : undefined}
                  className={`h-[44px] rounded-[22px] min-w-0 flex flex-col items-center justify-center gap-0.5 px-1 transition-all ${
                    active
                      ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-semibold"
                      : "text-light-outline dark:text-dark-outline active:bg-light-surface-container/70 dark:active:bg-dark-surface-container/70"
                  }`}
                >
                  <PluginIcon
                    name={item.icon}
                    pluginId={item.id}
                    iconUrl={item.iconUrl}
                    className={`w-[19px] h-[19px] ${
                      active ? "stroke-[2.1]" : "stroke-[1.75]"
                    }`}
                  />
                  <span
                    className={`text-[10.5px] leading-none truncate max-w-full ${
                      active ? "font-semibold" : "font-normal"
                    }`}
                  >
                    {getTabLabel(item)}
                  </span>
                </button>
              );
            })}

            {/* 4th Tab: 我的 */}
            <button
              type="button"
              onClick={handleSelectMyTab}
              aria-current={isMyTabActive ? "page" : undefined}
              className={`h-[44px] rounded-[22px] min-w-0 flex flex-col items-center justify-center gap-0.5 px-1 transition-all ${
                isMyTabActive
                  ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-semibold"
                  : "text-light-outline dark:text-dark-outline active:bg-light-surface-container/70 dark:active:bg-dark-surface-container/70"
              }`}
            >
              <span className="relative inline-flex items-center justify-center">
                <User
                  className={`w-[19px] h-[19px] ${
                    isMyTabActive ? "stroke-[2.1]" : "stroke-[1.75]"
                  }`}
                />
                {hasUpdateBadge && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-office-blue dark:bg-dark-primary ring-2 ring-[var(--uo-mobile-surface)] pointer-events-none"
                  />
                )}
              </span>
              <span
                className={`text-[10.5px] leading-none truncate max-w-full ${
                  isMyTabActive ? "font-semibold" : "font-normal"
                }`}
              >
                {t("mobile.tabMe")}
              </span>
            </button>
          </nav>
        </div>
      )}

      {/* AI Copilot Soft Top-Rounded Bottom Sheet */}
      {copilotOpen && (
        <div
          onClick={() => setCopilotOpen(false)}
          className="fixed inset-0 z-40 bg-black/25 backdrop-blur-[2px] flex items-end justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full h-[84%] rounded-t-[24px] bg-light-surface dark:bg-dark-surface border-t border-light-outline-variant dark:border-dark-outline-variant shadow-[0_-16px_40px_rgba(17,19,21,0.12)] pb-[env(safe-area-inset-bottom,0px)] flex flex-col overflow-hidden animate-fade-slide"
          >
            <div className="w-9 h-1 rounded-full bg-light-outline/30 dark:bg-dark-outline/40 mx-auto mt-2.5 mb-1 shrink-0" />
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <AiSidebar />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
