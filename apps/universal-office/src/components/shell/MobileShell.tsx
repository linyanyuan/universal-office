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

  const activePlugin = railPlugins.find((p) => p.id === activePluginId) ?? null;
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
      activePluginId !== null &&
      !primaryIds.has(activePluginId));

  return (
    <div className="h-full w-full flex flex-col overflow-hidden bg-white dark:bg-[#0D0E10] text-[#111315] dark:text-[#F5F6F8]">
      {/* Fallback Pure-White 48px Top Bar (only for 4th/external plugins or disabled-plugin fallback) */}
      {!hasNativeHeader && (
        <header className="shrink-0 bg-white dark:bg-[#0D0E10] border-b border-black/[0.08] dark:border-white/[0.08] pt-[env(safe-area-inset-top,0px)] select-none">
          <div className="h-12 px-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0 flex-1">
              <span className="w-7 h-7 rounded-lg bg-[#F3F5F8] dark:bg-[#1D2026] text-[#1A56DB] dark:text-[#60A5FA] flex items-center justify-center shrink-0">
                <PluginIcon
                  name={activePlugin?.icon ?? "file-text"}
                  pluginId={activePlugin?.id}
                  iconUrl={activePlugin?.iconUrl}
                  className="w-4 h-4"
                />
              </span>
              <h1 className="text-[16px] font-semibold tracking-[-0.01em] text-[#111315] dark:text-[#F5F6F8] truncate">
                {fallbackTitle}
              </h1>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={toggleCopilot}
                aria-label={t("mobile.openCopilot")}
                title={t("mobile.aiTitle")}
                className={`relative w-9 h-9 rounded-full flex items-center justify-center transition-colors ${
                  copilotOpen || isStreaming
                    ? "bg-[#EEF4FF] dark:bg-[#1A2942] text-[#1A56DB] dark:text-[#60A5FA]"
                    : "text-[#525866] dark:text-[#A1A7B3] hover:bg-[#F3F5F8] dark:hover:bg-[#1D2026]"
                }`}
              >
                <MessageSquare className="w-[18px] h-[18px]" />
                {isStreaming && (
                  <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-[#1A56DB] dark:bg-[#60A5FA] animate-pulse" />
                )}
              </button>

              <button
                type="button"
                onClick={() => setCommandPaletteOpen(true)}
                aria-label={t("mobile.openSearch")}
                title={t("mobile.openSearch")}
                className="w-9 h-9 rounded-full flex items-center justify-center text-[#525866] dark:text-[#A1A7B3] hover:bg-[#F3F5F8] dark:hover:bg-[#1D2026] transition-colors"
              >
                <Search className="w-[18px] h-[18px]" />
              </button>
            </div>
          </div>
        </header>
      )}

      {/* Main Content Area */}
      <main className="flex-1 min-h-0 min-w-0 flex overflow-hidden bg-white dark:bg-[#0D0E10]">
        {children}
      </main>

      {/* Bottom Navigation Bar (hidden during mobile immersive reading/editing) */}
      {!mobileImmersive && (
        <nav
          aria-label={t("rail.ariaLabel")}
          className="shrink-0 bg-white/90 dark:bg-[#0D0E10]/90 backdrop-blur-md border-t border-black/[0.08] dark:border-white/[0.08] pb-[env(safe-area-inset-bottom,0px)] select-none"
        >
          <div className="h-[54px] px-2 flex items-center justify-around">
            {primaryPlugins.map((item) => {
              const active =
                activeView === "plugin" && activePluginId === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectPlugin(item)}
                  aria-current={active ? "page" : undefined}
                  className={`flex-1 min-w-0 h-full flex flex-col items-center justify-center gap-1 px-1 transition-colors ${
                    active
                      ? "text-[#1A56DB] dark:text-[#60A5FA]"
                      : "text-[#8D94A2] dark:text-[#707786]"
                  }`}
                >
                  <PluginIcon
                    name={item.icon}
                    pluginId={item.id}
                    iconUrl={item.iconUrl}
                    className={`w-[20px] h-[20px] ${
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
              className={`flex-1 min-w-0 h-full flex flex-col items-center justify-center gap-1 px-1 transition-colors ${
                isMyTabActive
                  ? "text-[#1A56DB] dark:text-[#60A5FA]"
                  : "text-[#8D94A2] dark:text-[#707786]"
              }`}
            >
              <span className="relative inline-flex items-center justify-center">
                <User
                  className={`w-[20px] h-[20px] ${
                    isMyTabActive ? "stroke-[2.1]" : "stroke-[1.75]"
                  }`}
                />
                {hasUpdateBadge && (
                  <span
                    aria-hidden="true"
                    className="absolute -top-0.5 -right-1 w-2 h-2 rounded-full bg-office-blue dark:bg-dark-primary ring-2 ring-white dark:ring-[#0D0E10] pointer-events-none"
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
          </div>
        </nav>
      )}

      {/* AI Copilot Soft Top-Rounded Bottom Sheet */}
      {copilotOpen && (
        <div
          onClick={() => setCopilotOpen(false)}
          className="fixed inset-0 z-40 bg-black/25 backdrop-blur-[2px] flex items-end justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full h-[84%] rounded-t-[24px] bg-white dark:bg-[#0D0E10] border-t border-black/[0.08] dark:border-white/[0.08] shadow-[0_-16px_40px_rgba(17,19,21,0.12)] pb-[env(safe-area-inset-bottom,0px)] flex flex-col overflow-hidden animate-fade-slide"
          >
            <div className="w-9 h-1 rounded-full bg-black/[0.14] dark:bg-white/[0.18] mx-auto mt-2.5 mb-1 shrink-0" />
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
              <AiSidebar />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
