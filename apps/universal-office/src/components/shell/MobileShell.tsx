import { useEffect, type ReactNode } from "react";
import { ChevronLeft, LayoutGrid, MessageSquare, Search, User } from "lucide-react";
import { AiSidebar } from "@/components/ai/AiSidebar";
import { PluginIcon } from "@/components/shell/PluginIcon";
import { useIsAndroid } from "@/hooks/useLayoutMode";
import { useT } from "@/i18n";
import { pluginRuntime } from "@/runtime/pluginRuntime";
import { tauriBridge } from "@/services/tauriBridge";
import { useAiStore } from "@/stores/aiStore";
import { usePluginStore, type CatalogPluginItem } from "@/stores/pluginStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { isUpdateUnskipped, useUpdaterStore } from "@/stores/updaterStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

function cssColorToHex(raw: string, fallback: string): string {
  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) return trimmed.toUpperCase();
  if (/^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    const [, r, g, b] = trimmed;
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  const rgbMatch = trimmed.match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
  if (rgbMatch) {
    const toHex = (n: string) =>
      Math.max(0, Math.min(255, Number(n) || 0))
        .toString(16)
        .padStart(2, "0");
    return `#${toHex(rgbMatch[1])}${toHex(rgbMatch[2])}${toHex(rgbMatch[3])}`.toUpperCase();
  }
  return fallback;
}

interface MobileShellProps {
  children: ReactNode;
}

const V3_NATIVE_HEADER_PLUGINS = new Set([
  "com.uoffice.notes",
  "com.uoffice.ledger",
  "com.uoffice.official-doc",
]);

export function MobileShell({ children }: MobileShellProps) {
  const { t, locale } = useT();
  const isAndroid = useIsAndroid();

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

  const theme = useSettingsStore((s) => s.theme);
  const lightPalette = useSettingsStore((s) => s.preferences.lightPalette);
  const activeThemeRef = useSettingsStore((s) => s.preferences.activeThemeRef);
  const skippedUpdateVersion = useSettingsStore(
    (s) => s.preferences.skippedUpdateVersion
  );
  const updaterStatus = useUpdaterStore((s) => s.status);
  const updateCheckResult = useUpdaterStore((s) => s.checkResult);
  const hasUpdateBadge =
    updaterStatus === "ready" ||
    isUpdateUnskipped(updateCheckResult, skippedUpdateVersion);

  // Sync Android system status/navigation bar canvas color with active mobile theme
  useEffect(() => {
    if (!isAndroid || typeof window === "undefined") return;
    const raf = window.requestAnimationFrame(() => {
      const root = document.documentElement;
      const isDark = root.classList.contains("dark");
      const styles = window.getComputedStyle(root);
      const rawCanvas =
        styles.getPropertyValue("--uo-mobile-canvas").trim() ||
        styles.getPropertyValue("--uo-bg-app").trim();
      const fallback = isDark ? "#0D0E11" : "#F5F5F7";
      const hex = cssColorToHex(rawCanvas, fallback);
      void tauriBridge.systemSetAndroidBars(hex, isDark);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isAndroid, theme, lightPalette, activeThemeRef?.pluginId, activeThemeRef?.themeId]);

  // Fallback soft-keyboard detector for WebViews / mobile browsers (native Android IME listener takes precedence)
  useEffect(() => {
    if (typeof window === "undefined") return;
    let nativeControlled = false;
    const onNativeKeyboard = () => {
      nativeControlled = true;
    };
    window.addEventListener("uoffice:keyboard-change", onNativeKeyboard);

    const vv = window.visualViewport;
    let baselineHeight = vv?.height ?? window.innerHeight;
    const syncViewportKeyboard = () => {
      if (nativeControlled || !vv) return;
      if (vv.height > baselineHeight) {
        baselineHeight = vv.height;
      }
      const delta = baselineHeight - vv.height;
      const activeEl = document.activeElement as HTMLElement | null;
      const isEditable = Boolean(
        activeEl &&
          (activeEl.tagName === "INPUT" ||
            activeEl.tagName === "TEXTAREA" ||
            activeEl.isContentEditable)
      );
      const open = delta > 140 && isEditable;
      document.documentElement.dataset.uoKeyboardOpen = open ? "true" : "false";
    };

    const onFocusOut = () => {
      if (nativeControlled) return;
      window.setTimeout(syncViewportKeyboard, 120);
    };

    const onOrientationChange = () => {
      if (nativeControlled) return;
      window.setTimeout(() => {
        baselineHeight = window.visualViewport?.height ?? window.innerHeight;
        syncViewportKeyboard();
      }, 250);
    };

    vv?.addEventListener("resize", syncViewportKeyboard);
    window.addEventListener("focusout", onFocusOut);
    window.addEventListener("orientationchange", onOrientationChange);
    return () => {
      window.removeEventListener("uoffice:keyboard-change", onNativeKeyboard);
      vv?.removeEventListener("resize", syncViewportKeyboard);
      window.removeEventListener("focusout", onFocusOut);
      window.removeEventListener("orientationchange", onOrientationChange);
      delete document.documentElement.dataset.uoKeyboardOpen;
    };
  }, []);

  void plugins;
  void railOrder;
  const railPlugins = getRailPlugins();

  // Scheme B: <= 3 apps keep 3+1 dock; >= 4 apps use spacious 4-slot dock:
  // [Pinned 1] [Pinned 2] [Workspace (All Apps)] [Me]
  const mobileTabCandidates = railPlugins.filter(
    (p) => p.manifest?.contributes?.views?.[0]?.mobileTab !== false
  );
  const candidatePool =
    mobileTabCandidates.length > 0 ? mobileTabCandidates : railPlugins;
  const hasWorkspaceTab = railPlugins.length >= 4;
  const primaryPlugins: CatalogPluginItem[] = candidatePool.slice(
    0,
    hasWorkspaceTab ? 2 : 3
  );
  const primaryIds = new Set(primaryPlugins.map((p) => p.id));

  // Prevent being stranded on the Workspace view if plugins are uninstalled/disabled below 4
  useEffect(() => {
    if (activeView === "workspace" && !hasWorkspaceTab) {
      const first = primaryPlugins[0];
      if (first) {
        openPluginView(
          first.id,
          first.manifest?.contributes?.views?.[0]?.id,
          undefined,
          { title: first.name, icon: first.icon }
        );
      } else {
        openSystemView("settings");
      }
    }
  }, [activeView, hasWorkspaceTab, primaryPlugins, openPluginView, openSystemView]);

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
    activeView === "workspace" ||
    (activeView === "plugin" &&
      targetPluginReady &&
      V3_NATIVE_HEADER_PLUGINS.has(targetPluginId));

  const activePlugin = railPlugins.find((p) => p.id === targetPluginId) ?? null;
  const fallbackTitle =
    (locale === "en-US" && activePlugin?.nameEn
      ? activePlugin.nameEn
      : activePlugin?.name) ?? t("app.name");

  const getTabLabel = (item: CatalogPluginItem): string => {
    if (item.id === "com.uoffice.notes") return t("mobile.tabNotes");
    if (item.id === "com.uoffice.ledger") return t("mobile.tabLedger");
    if (item.id === "com.uoffice.official-doc") return t("mobile.tabOfficialDoc");
    if (locale === "en-US" && item.nameEn) return item.nameEn;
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

  const handleSelectWorkspaceTab = () => {
    openSystemView("workspace");
  };

  const handleSelectMyTab = () => {
    setMobileSettingsSection(null);
    openSystemView("settings");
  };

  const isOverflowPluginActive =
    hasWorkspaceTab &&
    activeView === "plugin" &&
    targetPluginId !== null &&
    !primaryIds.has(targetPluginId);

  const isWorkspaceTabActive =
    hasWorkspaceTab &&
    (activeView === "workspace" || isOverflowPluginActive);

  const isMyTabActive =
    activeView === "settings" ||
    activeView === "marketplace" ||
    (!hasWorkspaceTab &&
      activeView === "plugin" &&
      targetPluginId !== null &&
      !primaryIds.has(targetPluginId));

  const dockSlotCount = primaryPlugins.length + (hasWorkspaceTab ? 2 : 1);

  return (
    <div className="h-full w-full flex flex-col overflow-hidden bg-[var(--uo-mobile-canvas)] text-light-on-surface dark:text-dark-on-surface relative">
      {/* Fallback Tonal Glass 48px Top Bar (only for external plugins without native V3 header) */}
      {!hasNativeHeader && (
        <header className="shrink-0 bg-[var(--uo-mobile-glass-bg)] backdrop-blur-md border-b border-light-outline-variant dark:border-dark-outline-variant pt-[env(safe-area-inset-top,0px)] select-none">
          <div className="h-12 px-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              {isOverflowPluginActive && (
                <button
                  type="button"
                  onClick={handleSelectWorkspaceTab}
                  aria-label={t("mobile.workspaceBackBtn")}
                  className="w-8 h-8 -ml-1.5 rounded-full flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container dark:active:bg-dark-surface-container transition-colors shrink-0"
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}
              <span className="w-7 h-7 rounded-lg bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0">
                <PluginIcon
                  name={activePlugin?.icon ?? "file-text"}
                  pluginId={activePlugin?.id}
                  iconUrl={activePlugin?.iconUrl}
                  className="w-4 h-4"
                />
              </span>
              <h1 className="uo-m-nav font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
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

      {/* Main Content Area (full-bleed behind floating glass dock to eliminate hard bottom bands) */}
      <main className="flex-1 min-h-0 min-w-0 flex overflow-hidden bg-transparent">
        {children}
      </main>

      {/* Symmetrical Floating Liquid-Glass Dock (hidden during mobile immersive or soft keyboard open) */}
      {!mobileImmersive && (
        <div
          className="uo-mobile-floating-dock pointer-events-none absolute inset-x-4 z-30 select-none"
          style={{ bottom: "max(12px, env(safe-area-inset-bottom, 0px))" }}
        >
          <nav
            aria-label={t("rail.ariaLabel")}
            className="pointer-events-auto uo-mobile-glass-pill w-full h-[56px] rounded-[28px] px-1.5 grid items-center"
            style={{
              gridTemplateColumns: `repeat(${dockSlotCount}, minmax(0, 1fr))`,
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
                    className={`uo-m-dock truncate max-w-full ${
                      active ? "font-semibold" : "font-normal"
                    }`}
                  >
                    {getTabLabel(item)}
                  </span>
                </button>
              );
            })}

            {/* 3rd Tab (Scheme B when >=4 plugins installed): 工作台 */}
            {hasWorkspaceTab && (
              <button
                type="button"
                onClick={handleSelectWorkspaceTab}
                aria-current={isWorkspaceTabActive ? "page" : undefined}
                className={`h-[44px] rounded-[22px] min-w-0 flex flex-col items-center justify-center gap-0.5 px-1 transition-all ${
                  isWorkspaceTabActive
                    ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-semibold"
                    : "text-light-outline dark:text-dark-outline active:bg-light-surface-container/70 dark:active:bg-dark-surface-container/70"
                }`}
              >
                <LayoutGrid
                  className={`w-[19px] h-[19px] ${
                    isWorkspaceTabActive ? "stroke-[2.1]" : "stroke-[1.75]"
                  }`}
                />
                <span
                  className={`uo-m-dock truncate max-w-full ${
                    isWorkspaceTabActive ? "font-semibold" : "font-normal"
                  }`}
                >
                  {t("mobile.tabWorkspace")}
                </span>
              </button>
            )}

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
                className={`uo-m-dock truncate max-w-full ${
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
