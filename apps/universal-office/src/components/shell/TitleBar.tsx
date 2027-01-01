import { useEffect, useMemo, useState } from "react";
import {
  AppWindow,
  ArrowRightToLine,
  Copy,
  CornerDownLeft,
  ExternalLink,
  Minus,
  Moon,
  PanelRight,
  Pin,
  PinOff,
  Plus,
  RotateCw,
  Square,
  Sun,
  X,
  XCircle,
} from "lucide-react";
import { PluginIcon } from "@/components/shell/PluginIcon";
import {
  ShellContextMenu,
  type ShellContextMenuSection,
} from "@/components/shell/ShellContextMenu";
import { ThemeBrandBadge } from "@/components/shell/ThemeArtworkHost";
import { useT } from "@/i18n";
import { pluginRuntime } from "@/runtime/pluginRuntime";
import {
  detachPluginToWindow,
  dispatchPluginEventOrForward,
  dockBackPluginWindow,
  focusDetachedPluginWindow,
  reloadPluginEverywhere,
} from "@/runtime/pluginWindowActions";
import { isNativeTauriRuntime, tauriBridge } from "@/services/tauriBridge";
import { usePluginStore } from "@/stores/pluginStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

export function TitleBar() {
  const { t } = useT();
  const openTabs = useWorkspaceStore((s) => s.openTabs);
  const activeTabId = useWorkspaceStore((s) => s.activeTabId);
  const copilotOpen = useWorkspaceStore((s) => s.copilotOpen);
  const detachedPlugins = useWorkspaceStore((s) => s.detachedPlugins);
  const selectTab = useWorkspaceStore((s) => s.selectTab);
  const togglePinTab = useWorkspaceStore((s) => s.togglePinTab);
  const closeTab = useWorkspaceStore((s) => s.closeTab);
  const closeOtherTabs = useWorkspaceStore((s) => s.closeOtherTabs);
  const closeTabsToRight = useWorkspaceStore((s) => s.closeTabsToRight);
  const openPluginView = useWorkspaceStore((s) => s.openPluginView);
  const toggleCopilot = useWorkspaceStore((s) => s.toggleCopilot);

  const plugins = usePluginStore((s) => s.plugins);
  const theme = useSettingsStore((s) => s.theme);
  const toggleTheme = useSettingsStore((s) => s.toggleTheme);

  const [maximized, setMaximized] = useState(false);
  const [contextMenu, setContextMenu] = useState<{
    tabId: string;
    x: number;
    y: number;
  } | null>(null);

  const showNativeWindowControls = isNativeTauriRuntime();

  useEffect(() => {
    if (!showNativeWindowControls) return;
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
  }, [showNativeWindowControls]);

  const handleToggleMaximize = async () => {
    const next = await tauriBridge.windowToggleMaximize();
    setMaximized(next);
  };

  const menuTab = useMemo(
    () =>
      contextMenu
        ? openTabs.find((tab) => tab.id === contextMenu.tabId) ?? null
        : null,
    [contextMenu, openTabs]
  );

  const menuSections = useMemo<ShellContextMenuSection[]>(() => {
    if (!menuTab) return [];

    const isPlugin = menuTab.kind === "plugin" && Boolean(menuTab.pluginId);
    const pluginId = menuTab.pluginId;
    const isDetached = isPlugin && Boolean(pluginId && detachedPlugins[pluginId]);
    const canCloseSelf = !menuTab.pinned && openTabs.length > 1;
    const hasClosableOthers = openTabs.some(
      (tab) => tab.id !== menuTab.id && !tab.pinned
    );
    const tabIndex = openTabs.findIndex((tab) => tab.id === menuTab.id);
    const hasClosableRight =
      tabIndex >= 0 && openTabs.slice(tabIndex + 1).some((tab) => !tab.pinned);

    const sections: ShellContextMenuSection[] = [];

    if (isPlugin && pluginId && showNativeWindowControls) {
      sections.push({
        id: "window-actions",
        items: isDetached
          ? [
              {
                id: "focus-detached-window",
                label: t("titlebar.tabMenu.focusDetachedWindow"),
                icon: <AppWindow className="w-3.5 h-3.5" />,
                onSelect: () => {
                  void focusDetachedPluginWindow(pluginId);
                },
              },
              {
                id: "dock-back-to-main",
                label: t("titlebar.tabMenu.dockBackToMain"),
                icon: <CornerDownLeft className="w-3.5 h-3.5" />,
                onSelect: () => {
                  void dockBackPluginWindow(pluginId);
                },
              },
            ]
          : [
              {
                id: "open-in-new-window",
                label: t("titlebar.tabMenu.openInNewWindow"),
                icon: <ExternalLink className="w-3.5 h-3.5" />,
                onSelect: () => {
                  void detachPluginToWindow(pluginId, {
                    viewId: menuTab.viewId,
                    title: menuTab.title,
                    icon: menuTab.icon,
                    params: menuTab.params,
                  });
                },
              },
            ],
      });
    }

    sections.push({
      id: "tab-actions",
      items: [
        {
          id: "pin-tab",
          label: menuTab.pinned
            ? t("titlebar.tabMenu.unpinTab")
            : t("titlebar.tabMenu.pinTab"),
          icon: menuTab.pinned ? (
            <PinOff className="w-3.5 h-3.5" />
          ) : (
            <Pin className="w-3.5 h-3.5" />
          ),
          onSelect: () => togglePinTab(menuTab.id),
        },
        {
          id: "close-tab",
          label: t("titlebar.tabMenu.closeTab"),
          icon: <X className="w-3.5 h-3.5" />,
          shortcut: "Ctrl+W",
          disabled: !canCloseSelf,
          onSelect: () => closeTab(menuTab.id),
        },
        {
          id: "close-other-tabs",
          label: t("titlebar.tabMenu.closeOtherTabs"),
          icon: <XCircle className="w-3.5 h-3.5" />,
          disabled: !hasClosableOthers,
          onSelect: () => closeOtherTabs(menuTab.id),
        },
        {
          id: "close-tabs-to-right",
          label: t("titlebar.tabMenu.closeTabsToRight"),
          icon: <ArrowRightToLine className="w-3.5 h-3.5" />,
          disabled: !hasClosableRight,
          onSelect: () => closeTabsToRight(menuTab.id),
        },
      ],
    });

    if (isPlugin && pluginId) {
      sections.push({
        id: "plugin-actions",
        items: [
          {
            id: "reload-app",
            label: t("titlebar.tabMenu.reloadApp"),
            icon: <RotateCw className="w-3.5 h-3.5" />,
            onSelect: () => {
              void reloadPluginEverywhere(pluginId);
            },
          },
        ],
      });
    }

    return sections;
  }, [
    menuTab,
    detachedPlugins,
    openTabs,
    showNativeWindowControls,
    t,
    togglePinTab,
    closeTab,
    closeOtherTabs,
    closeTabsToRight,
  ]);

  return (
    <header
      data-tauri-drag-region
      className="h-[44px] shrink-0 flex items-center justify-between px-2.5 border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container/75 dark:bg-dark-surface-container-lowest select-none"
    >
      {/* Left: Minimal Brand Mark + Multi-Tab Bar */}
      <div data-tauri-drag-region className="flex items-center gap-2.5 min-w-0 flex-1">
        <div
          data-tauri-drag-region
          className="flex items-center gap-2 px-1 shrink-0"
        >
          <div className="relative shrink-0">
            <img
              src="/app-icon.svg"
              alt=""
              draggable={false}
              className="w-5 h-5 shrink-0 select-none pointer-events-none"
            />
            <ThemeBrandBadge />
          </div>
          <span className="font-headline text-label-lg font-semibold tracking-tight text-light-on-surface dark:text-dark-on-surface hidden sm:inline">
            {t("app.name")}
          </span>
        </div>

        <div className="h-4 w-px bg-light-outline-variant dark:bg-dark-outline-variant shrink-0" />

        {/* Multi-Tab Bar */}
        <div
          role="tablist"
          aria-label={t("titlebar.workspaceTabs")}
          className="flex items-center gap-1.5 overflow-x-auto no-scrollbar py-1"
        >
          {openTabs.map((tab) => {
            const isActive = tab.id === activeTabId;
            const isDetached =
              tab.kind === "plugin" &&
              Boolean(tab.pluginId && detachedPlugins[tab.pluginId]);
            return (
              <div
                key={tab.id}
                role="tab"
                tabIndex={0}
                aria-selected={isActive}
                onClick={() => selectTab(tab.id)}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  setContextMenu({
                    tabId: tab.id,
                    x: e.clientX,
                    y: e.clientY,
                  });
                }}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    selectTab(tab.id);
                  }
                }}
                className={`group flex items-center gap-2 h-[32px] px-3 rounded-[8px] cursor-pointer transition-all duration-state-change text-label-lg shrink-0 border ${
                  isActive
                    ? "bg-light-surface dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface border-black/[0.08] dark:border-white/[0.1] font-medium shadow-[0_1px_3px_rgba(15,23,42,0.08)] dark:shadow-[0_1px_4px_rgba(0,0,0,0.38)]"
                    : "bg-transparent text-light-on-surface-variant dark:text-dark-on-surface-variant border-transparent hover:bg-black/[0.045] dark:hover:bg-white/[0.06] hover:text-light-on-surface dark:hover:text-dark-on-surface"
                }`}
              >
                <PluginIcon
                  name={tab.icon}
                  pluginId={tab.pluginId}
                  iconUrl={plugins.find((p) => p.id === tab.pluginId)?.iconUrl}
                  className={`w-3.5 h-3.5 shrink-0 ${
                    isActive
                      ? "text-office-blue dark:text-dark-primary"
                      : "grayscale opacity-75 group-hover:grayscale-0 group-hover:opacity-100"
                  }`}
                />
                <span className="max-w-[168px] truncate">{tab.title}</span>
                {isDetached && (
                  <ExternalLink
                    aria-hidden="true"
                    className="w-3 h-3 shrink-0 text-office-blue dark:text-dark-primary opacity-80"
                  />
                )}
                {tab.pinned ? (
                  <Pin
                    aria-hidden="true"
                    className="ml-0.5 w-3 h-3 shrink-0 opacity-65 text-light-on-surface-variant dark:text-dark-on-surface-variant"
                  />
                ) : (
                  openTabs.length > 1 && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        closeTab(tab.id);
                      }}
                      aria-label={t("titlebar.closeTab", { title: tab.title })}
                      className="ml-0.5 w-4 h-4 flex items-center justify-center rounded-xs opacity-0 group-hover:opacity-100 hover:bg-black/[0.08] dark:hover:bg-white/[0.12] transition-opacity"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )
                )}
              </div>
            );
          })}

          <button
            type="button"
            onClick={() => {
              const payload = { title: t("commandPalette.newNote") };
              void (async () => {
                const forwarded = await dispatchPluginEventOrForward(
                  "com.uoffice.notes",
                  "notes:create",
                  payload,
                  { focusIfDetached: true }
                );
                if (forwarded) return;
                const notesEntry = pluginRuntime.getPlugin("com.uoffice.notes");
                const viewMeta = notesEntry?.manifest.contributes?.views?.[0];
                openPluginView(
                  "com.uoffice.notes",
                  viewMeta?.id ?? "notes.workspace"
                );
                pluginRuntime.emitEvent("notes:create", payload);
              })();
            }}
            title={t("titlebar.newNoteTab")}
            aria-label={t("titlebar.newNoteTab")}
            className="w-[32px] h-[32px] flex items-center justify-center rounded-[8px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/[0.045] dark:hover:bg-white/[0.06] hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors shrink-0"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Right: AI Assistant Toggle, Theme Toggle, Desktop Window Controls */}
      <div className="flex items-center gap-1.5 pl-2 shrink-0">
        <button
          type="button"
          onClick={toggleCopilot}
          title={
            copilotOpen ? t("titlebar.collapseCopilot") : t("titlebar.expandCopilot")
          }
          className={`h-[32px] px-3 rounded-[8px] flex items-center gap-1.5 text-label-sm whitespace-nowrap shrink-0 transition-colors ${
            copilotOpen
              ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium ring-1 ring-inset ring-office-blue/25 dark:ring-dark-primary/35"
              : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/[0.045] dark:hover:bg-white/[0.06] hover:text-light-on-surface dark:hover:text-dark-on-surface"
          }`}
        >
          <PanelRight className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden lg:inline whitespace-nowrap">{t("ai.title")}</span>
        </button>

        <button
          type="button"
          onClick={toggleTheme}
          title={
            theme === "light" ? t("titlebar.switchToDark") : t("titlebar.switchToLight")
          }
          aria-label={t("titlebar.switchTheme")}
          className="w-[32px] h-[32px] rounded-[8px] flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/[0.045] dark:hover:bg-white/[0.06] hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors shrink-0"
        >
          {theme === "light" ? (
            <Moon className="w-4 h-4" />
          ) : (
            <Sun className="w-4 h-4" />
          )}
        </button>

        {showNativeWindowControls && (
          <>
            <div className="h-4 w-px bg-light-outline-variant dark:bg-dark-outline-variant mx-0.5 shrink-0" />

            {/* Desktop Window Controls */}
            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={() => void tauriBridge.windowMinimize()}
                aria-label={t("titlebar.minimize")}
                title={t("titlebar.minimize")}
                className="w-8 h-8 flex items-center justify-center rounded-[6px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => void handleToggleMaximize()}
                aria-label={maximized ? t("titlebar.restore") : t("titlebar.maximize")}
                title={maximized ? t("titlebar.restore") : t("titlebar.maximize")}
                className="w-8 h-8 flex items-center justify-center rounded-[6px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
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
                className="w-8 h-8 flex items-center justify-center rounded-[6px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-error hover:text-white transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </>
        )}
      </div>

      <ShellContextMenu
        open={Boolean(contextMenu && menuTab)}
        x={contextMenu?.x ?? 0}
        y={contextMenu?.y ?? 0}
        sections={menuSections}
        onClose={() => setContextMenu(null)}
      />
    </header>
  );
}
