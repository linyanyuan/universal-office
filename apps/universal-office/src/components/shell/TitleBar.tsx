import { useEffect, useState } from "react";
import {
  Copy,
  Layers,
  Minus,
  Moon,
  PanelRight,
  Plus,
  Search,
  Square,
  Sun,
  X,
} from "lucide-react";
import { PluginIcon } from "@/components/shell/PluginIcon";
import { useT } from "@/i18n";
import { pluginRuntime } from "@/runtime/pluginRuntime";
import { tauriBridge } from "@/services/tauriBridge";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

export function TitleBar() {
  const { t } = useT();
  const openTabs = useWorkspaceStore((s) => s.openTabs);
  const activeTabId = useWorkspaceStore((s) => s.activeTabId);
  const copilotOpen = useWorkspaceStore((s) => s.copilotOpen);
  const selectTab = useWorkspaceStore((s) => s.selectTab);
  const closeTab = useWorkspaceStore((s) => s.closeTab);
  const addNewNoteTab = useWorkspaceStore((s) => s.addNewNoteTab);
  const toggleCopilot = useWorkspaceStore((s) => s.toggleCopilot);
  const setCommandPaletteOpen = useWorkspaceStore((s) => s.setCommandPaletteOpen);

  const theme = useSettingsStore((s) => s.theme);
  const toggleTheme = useSettingsStore((s) => s.toggleTheme);

  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    let active = true;
    const syncMaximized = () => {
      void tauriBridge.windowIsMaximized().then((value) => {
        if (active) setMaximized(value);
      });
    };
    syncMaximized();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const onResize = () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(syncMaximized, 120);
    };
    window.addEventListener("resize", onResize);
    return () => {
      active = false;
      if (timer) clearTimeout(timer);
      window.removeEventListener("resize", onResize);
    };
  }, []);

  const handleToggleMaximize = async () => {
    const next = await tauriBridge.windowToggleMaximize();
    setMaximized(next);
  };

  return (
    <header
      data-tauri-drag-region
      className="h-[38px] shrink-0 flex items-center justify-between px-gutter-sm border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low select-none"
    >
      {/* Left: Minimal Brand Mark + Multi-Tab Bar */}
      <div data-tauri-drag-region className="flex items-center gap-gutter-sm min-w-0 flex-1">
        <div
          data-tauri-drag-region
          className="flex items-center gap-2 px-2 shrink-0"
        >
          <div className="w-5 h-5 rounded-xs bg-office-blue flex items-center justify-center text-white">
            <Layers className="w-3.5 h-3.5" strokeWidth={2} />
          </div>
          <span className="font-headline text-label-lg font-semibold tracking-tight text-light-on-surface dark:text-dark-on-surface hidden sm:inline">
            Universal Office
          </span>
        </div>

        <div className="h-4 w-px bg-light-outline-variant dark:bg-dark-outline-variant shrink-0" />

        {/* Multi-Tab Bar */}
        <div
          role="tablist"
          aria-label={t("titlebar.workspaceTabs")}
          className="flex items-center gap-1 overflow-x-auto no-scrollbar py-1"
        >
          {openTabs.map((tab) => {
            const isActive = tab.id === activeTabId;
            return (
              <div
                key={tab.id}
                role="tab"
                tabIndex={0}
                aria-selected={isActive}
                onClick={() => selectTab(tab.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    selectTab(tab.id);
                  }
                }}
                className={`group flex items-center gap-1.5 h-[26px] px-2.5 rounded-sm cursor-pointer transition-colors duration-state-change text-label-sm shrink-0 border ${
                  isActive
                    ? "bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface border-light-outline-variant dark:border-dark-outline-variant font-medium"
                    : "bg-transparent text-light-on-surface-variant dark:text-dark-on-surface-variant border-transparent hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high"
                }`}
              >
                <PluginIcon
                  name={tab.icon}
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isActive ? "text-office-blue dark:text-dark-primary" : ""
                  }`}
                />
                <span className="max-w-[160px] truncate">{tab.title}</span>
                {openTabs.length > 1 && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(tab.id);
                    }}
                    aria-label={t("titlebar.closeTab", { title: tab.title })}
                    className="ml-0.5 p-0.5 rounded-xs opacity-0 group-hover:opacity-100 hover:bg-light-surface-container-highest dark:hover:bg-dark-surface-container-highest transition-opacity"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            );
          })}

          <button
            type="button"
            onClick={() => {
              addNewNoteTab();
              pluginRuntime.emitEvent("notes:create", {
                title: t("commandPalette.newNote"),
              });
            }}
            title={t("titlebar.newNoteTab")}
            aria-label={t("titlebar.newNoteTab")}
            className="w-[26px] h-[26px] flex items-center justify-center rounded-sm text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high transition-colors shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Center-Right: Quick Command Search Trigger */}
      <div className="flex items-center justify-center px-gutter-md shrink-0">
        <button
          type="button"
          onClick={() => setCommandPaletteOpen(true)}
          className="flex items-center justify-between gap-gutter-lg w-[220px] md:w-[260px] h-[26px] px-2.5 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue transition-colors text-label-sm"
        >
          <span className="flex items-center gap-1.5 min-w-0 truncate">
            <Search className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{t("titlebar.searchPlaceholder")}</span>
          </span>
          <kbd className="font-mono text-[11px] px-1.5 py-0.2 rounded-xs bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant whitespace-nowrap shrink-0">
            Ctrl K
          </kbd>
        </button>
      </div>

      {/* Right: Copilot Toggle, Theme Toggle, Desktop Window Controls */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={toggleCopilot}
          title={
            copilotOpen ? t("titlebar.collapseCopilot") : t("titlebar.expandCopilot")
          }
          className={`h-[26px] px-2 rounded-sm flex items-center gap-1.5 text-label-sm whitespace-nowrap shrink-0 transition-colors ${
            copilotOpen
              ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium"
              : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high"
          }`}
        >
          <PanelRight className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden lg:inline whitespace-nowrap">Pi Agent</span>
        </button>

        <button
          type="button"
          onClick={toggleTheme}
          title={
            theme === "light" ? t("titlebar.switchToDark") : t("titlebar.switchToLight")
          }
          aria-label={t("titlebar.switchTheme")}
          className="w-[26px] h-[26px] rounded-sm flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high transition-colors shrink-0"
        >
          {theme === "light" ? (
            <Moon className="w-3.5 h-3.5" />
          ) : (
            <Sun className="w-3.5 h-3.5" />
          )}
        </button>

        <div className="h-4 w-px bg-light-outline-variant dark:bg-dark-outline-variant mx-1 shrink-0" />

        {/* Desktop Window Controls */}
        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={() => void tauriBridge.windowMinimize()}
            aria-label={t("titlebar.minimize")}
            title={t("titlebar.minimize")}
            className="w-7 h-[26px] flex items-center justify-center rounded-xs text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high transition-colors"
          >
            <Minus className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => void handleToggleMaximize()}
            aria-label={maximized ? t("titlebar.restore") : t("titlebar.maximize")}
            title={maximized ? t("titlebar.restore") : t("titlebar.maximize")}
            className="w-7 h-[26px] flex items-center justify-center rounded-xs text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high transition-colors"
          >
            {maximized ? (
              <Copy className="w-3 h-3" />
            ) : (
              <Square className="w-3 h-3" />
            )}
          </button>
          <button
            type="button"
            onClick={() => void tauriBridge.windowClose()}
            aria-label={t("titlebar.closeWindow")}
            title={t("titlebar.closeWindow")}
            className="w-7 h-[26px] flex items-center justify-center rounded-xs text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-error hover:text-white transition-colors"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
}
