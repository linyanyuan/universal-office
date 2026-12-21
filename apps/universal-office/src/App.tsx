import { useEffect, useState } from "react";
import type { LayoutMode } from "@uoffice/plugin-sdk";
import { Blocks, Loader2 } from "lucide-react";
import { AiSidebar } from "@/components/ai/AiSidebar";
import { PluginCenter } from "@/components/marketplace/PluginCenter";
import { SettingsView } from "@/components/settings/SettingsView";
import { ActivityRail } from "@/components/shell/ActivityRail";
import { CommandPalette } from "@/components/shell/CommandPalette";
import { ConfirmModal } from "@/components/shell/ConfirmModal";
import { MobileShell } from "@/components/shell/MobileShell";
import { PluginErrorBoundary } from "@/components/shell/PluginErrorBoundary";
import { StatusBar } from "@/components/shell/StatusBar";
import { TitleBar } from "@/components/shell/TitleBar";
import { ToastHost } from "@/components/shell/ToastHost";
import {
  detectIsMobileLayout,
  useIsAndroid,
  useLayoutMode,
} from "@/hooks/useLayoutMode";
import { useT } from "@/i18n";
import { agentRuntime } from "@/runtime/agentRuntime";
import { pluginRuntime } from "@/runtime/pluginRuntime";
import { isTauriRuntime, tauriBridge } from "@/services/tauriBridge";
import { useAiStore } from "@/stores/aiStore";
import { usePluginStore } from "@/stores/pluginStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useSyncStore } from "@/stores/syncStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

function PluginWorkspaceSlot({ layoutMode }: { layoutMode: LayoutMode }) {
  const { t } = useT();
  const activePluginId = useWorkspaceStore((s) => s.activePluginId);
  const activeViewId = useWorkspaceStore((s) => s.activeViewId);
  const activeViewParams = useWorkspaceStore((s) => s.activeViewParams);
  const openSystemView = useWorkspaceStore((s) => s.openSystemView);
  const openPluginView = useWorkspaceStore((s) => s.openPluginView);

  // Subscribe to pluginStore so enabling/disabling re-renders slot cleanly
  const plugins = usePluginStore((s) => s.plugins);
  void plugins;

  const enabledPluginIds = pluginRuntime.getEnabledPluginIds();
  const fallbackPluginId =
    enabledPluginIds.find((id) => id !== activePluginId) ??
    enabledPluginIds[0] ??
    null;

  const targetPluginId = activePluginId ?? fallbackPluginId ?? "com.uoffice.notes";
  const pluginEntry = pluginRuntime.getPlugin(targetPluginId);
  const registeredView = pluginRuntime.getPluginView(
    targetPluginId,
    activeViewId ?? undefined
  );
  const ctx = pluginRuntime.getHostContext(targetPluginId);

  if (!pluginEntry || !pluginEntry.enabled || !registeredView || !ctx) {
    const fallbackEntry = fallbackPluginId
      ? pluginRuntime.getPlugin(fallbackPluginId)
      : undefined;
    const fallbackView = fallbackEntry?.manifest.contributes?.views?.[0];

    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 bg-light-background dark:bg-dark-background text-center gap-3">
        <div className="w-11 h-11 rounded bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant flex items-center justify-center">
          <Blocks className="w-5 h-5" />
        </div>
        <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
          {t("app.pluginDisabledTitle")}
        </h2>
        <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant max-w-sm">
          {t("app.pluginDisabledDesc", { pluginId: targetPluginId })}
        </p>
        <div className="flex items-center gap-2 mt-1">
          {fallbackPluginId && fallbackPluginId !== targetPluginId && (
            <button
              type="button"
              onClick={() =>
                openPluginView(
                  fallbackPluginId,
                  fallbackView?.id,
                  undefined,
                  fallbackEntry
                    ? {
                        title: fallbackEntry.manifest.name,
                        icon: fallbackView?.icon,
                      }
                    : undefined
                )
              }
              className="h-8 px-3 rounded-sm border border-light-outline-variant dark:border-dark-outline-variant text-label-sm whitespace-nowrap shrink-0 hover:border-office-blue"
            >
              {t("app.backToDefaultPlugin")}
            </button>
          )}
          <button
            type="button"
            onClick={() => openSystemView("marketplace")}
            className="h-8 px-4 rounded-sm bg-office-blue text-white text-label-sm font-medium whitespace-nowrap shrink-0 hover:opacity-90"
          >
            {t("app.goToMarketplace")}
          </button>
        </div>
      </div>
    );
  }

  const PluginComponent = registeredView.component;

  return (
    <PluginErrorBoundary pluginId={targetPluginId}>
      <div className="flex-1 min-w-0 min-h-0 flex overflow-hidden">
        <PluginComponent
          ctx={ctx}
          layoutMode={layoutMode}
          params={activeViewParams}
        />
      </div>
    </PluginErrorBoundary>
  );
}

export function App() {
  const { t } = useT();
  const layoutMode = useLayoutMode();
  const isAndroid = useIsAndroid();
  const resolvedLocale = useSettingsStore((s) => s.resolvedLocale);
  const activeView = useWorkspaceStore((s) => s.activeView);
  const toggleCommandPalette = useWorkspaceStore((s) => s.toggleCommandPalette);
  const setCommandPaletteOpen = useWorkspaceStore((s) => s.setCommandPaletteOpen);

  const [booting, setBooting] = useState(true);

  useEffect(() => {
    let cancelled = false;

    // 1. Bind HostContext callbacks to Zustand stores & runtimes
    pluginRuntime.setHostCallbacks({
      getTheme: () => useSettingsStore.getState().theme,
      onThemeChange: (cb) => useSettingsStore.getState().subscribeTheme(cb),
      getLocale: () => useSettingsStore.getState().resolvedLocale,
      onLocaleChange: (cb) => useSettingsStore.getState().subscribeLocale(cb),
      toast: (message, variant) =>
        useWorkspaceStore.getState().addToast(message, variant),
      confirm: (options) =>
        useWorkspaceStore.getState().requestConfirm(options),
      openAiSidebar: (initialPrompt) => {
        useWorkspaceStore.getState().setCopilotOpen(true);
        if (initialPrompt && initialPrompt.trim()) {
          void agentRuntime.sendMessage(initialPrompt.trim());
        }
      },
      openView: (pluginId, viewId, params) => {
        useWorkspaceStore.getState().openPluginView(pluginId, viewId, params);
      },
      inlineGenerate: (_pluginId, request) => agentRuntime.inlineGenerate(request),
    });

    // 2. Keep pluginStore & active AI/StatusBar context in sync with pluginRuntime changes
    const unsubscribeRuntime = pluginRuntime.subscribe(() => {
      usePluginStore.getState().syncFromRuntime();
    });
    const contextChangedSub = pluginRuntime.onEvent("context:changed", () => {
      void agentRuntime.refreshActiveContext();
    });
    let copilotBeforeFocus: boolean | null = null;
    const focusModeSub = pluginRuntime.onEvent("host:focus-mode", (payload) => {
      const enabled = Boolean((payload as { enabled?: boolean } | null)?.enabled);
      const ws = useWorkspaceStore.getState();
      if (enabled) {
        if (copilotBeforeFocus === null) {
          copilotBeforeFocus = ws.copilotOpen;
        }
        ws.setCopilotOpen(false);
      } else if (copilotBeforeFocus !== null) {
        ws.setCopilotOpen(copilotBeforeFocus);
        copilotBeforeFocus = null;
      }
    });
    const mobileImmersiveSub = pluginRuntime.onEvent(
      "host:mobile-immersive",
      (payload) => {
        const immersive = Boolean(
          (payload as { immersive?: boolean } | null)?.immersive
        );
        useWorkspaceStore.getState().setMobileImmersive(immersive);
      }
    );
    const openCommandPaletteSub = pluginRuntime.onEvent(
      "host:open-command-palette",
      () => {
        useWorkspaceStore.getState().setCommandPaletteOpen(true);
      }
    );

    // 3. Bootstrap settings, AI sessions & plugins
    const boot = async () => {
      try {
        await Promise.all([
          useSettingsStore.getState().init(),
          useAiStore.getState().hydrateSessions(),
          useSyncStore.getState().init(),
        ]);
        await pluginRuntime.bootstrap();
        usePluginStore.getState().syncFromRuntime();
        const { startupBehavior, startupPluginId, copilotStartup } =
          useSettingsStore.getState().preferences;
        useWorkspaceStore.getState().applyStartupWorkspace(
          { startupBehavior, startupPluginId, copilotStartup },
          pluginRuntime.getEnabledPluginIds(),
          {
            isMobile: detectIsMobileLayout(
              useSettingsStore.getState().systemInfo.platform
            ),
          }
        );
        await agentRuntime.refreshActiveContext();
      } catch (err) {
        console.error("[App] Bootstrap error:", err);
      } finally {
        if (!cancelled) setBooting(false);
      }
    };

    void boot();

    return () => {
      cancelled = true;
      unsubscribeRuntime();
      contextChangedSub.dispose();
      focusModeSub.dispose();
      mobileImmersiveSub.dispose();
      openCommandPaletteSub.dispose();
    };
  }, []);

  // Reveal the native desktop window only after the initial themed frame has painted
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let revealed = false;
    let raf1 = 0;
    let raf2 = 0;
    let fallbackTimer: ReturnType<typeof setTimeout> | null = null;

    const reveal = () => {
      if (revealed) return;
      revealed = true;
      if (fallbackTimer !== null) {
        clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      document.documentElement.style.backgroundColor = "";
      void tauriBridge.systemShowMainWindow();
    };

    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        reveal();
      });
    });

    // Safety fallback if WebView2 throttles rAF while the native window is hidden
    fallbackTimer = setTimeout(reveal, 350);

    return () => {
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
      if (fallbackTimer !== null) clearTimeout(fallbackTimer);
    };
  }, []);

  // Bridge Tauri 2 native drag-and-drop events to plugins in logical CSS viewport pixels
  useEffect(() => {
    if (!isTauriRuntime() || isAndroid) return;
    let disposed = false;
    let unlistenFn: (() => void) | null = null;
    let activePaths: string[] = [];

    void (async () => {
      try {
        const { getCurrentWebview } = await import("@tauri-apps/api/webview");
        if (disposed) return;
        const unlisten = await getCurrentWebview().onDragDropEvent((event) => {
          if (disposed) return;
          const payload = event.payload;
          const dpr = window.devicePixelRatio || 1;
          if (payload.type === "enter") {
            activePaths = payload.paths ?? [];
            pluginRuntime.emitEvent("host:native-file-drag", {
              kind: "enter",
              paths: activePaths,
              x: payload.position.x / dpr,
              y: payload.position.y / dpr,
            });
          } else if (payload.type === "over") {
            pluginRuntime.emitEvent("host:native-file-drag", {
              kind: "over",
              paths: activePaths,
              x: payload.position.x / dpr,
              y: payload.position.y / dpr,
            });
          } else if (payload.type === "drop") {
            const droppedPaths = payload.paths ?? activePaths;
            activePaths = [];
            pluginRuntime.emitEvent("host:native-file-drag", {
              kind: "drop",
              paths: droppedPaths,
              x: payload.position.x / dpr,
              y: payload.position.y / dpr,
            });
          } else if (payload.type === "leave") {
            activePaths = [];
            pluginRuntime.emitEvent("host:native-file-drag", {
              kind: "leave",
              paths: [],
              x: -1,
              y: -1,
            });
          }
        });
        if (disposed) {
          unlisten();
        } else {
          unlistenFn = unlisten;
        }
      } catch (err) {
        console.warn("[App] Failed to bind Tauri native drag-drop listener:", err);
      }
    })();

    return () => {
      disposed = true;
      activePaths = [];
      if (unlistenFn) {
        unlistenFn();
        unlistenFn = null;
      }
    };
  }, [isAndroid]);

  // Sync system tab titles (Marketplace / Settings) whenever locale changes
  useEffect(() => {
    useWorkspaceStore.getState().syncSystemTabTitles();
  }, [resolvedLocale]);

  // Listen for native system tray "Settings" menu event
  useEffect(() => {
    if (!isTauriRuntime() || isAndroid) return;
    let disposed = false;
    let unlistenFn: (() => void) | null = null;

    void (async () => {
      try {
        const { listen } = await import("@tauri-apps/api/event");
        if (disposed) return;
        const unlisten = await listen("uoffice:tray-open-settings", () => {
          if (!disposed) {
            useWorkspaceStore.getState().openSystemView("settings");
          }
        });
        if (disposed) {
          unlisten();
        } else {
          unlistenFn = unlisten;
        }
      } catch (err) {
        console.warn("[App] Failed to bind tray open-settings listener:", err);
      }
    })();

    return () => {
      disposed = true;
      if (unlistenFn) {
        unlistenFn();
        unlistenFn = null;
      }
    };
  }, [isAndroid]);

  // Sync layout mode attribute onto <html> for scoped mobile CSS tokens
  useEffect(() => {
    document.documentElement.dataset.uoLayout = layoutMode;
  }, [layoutMode]);

  // Listen for settings section deep-links at host level & consume any pending section
  useEffect(() => {
    const win = window as Window & { __uofficePendingSettingsSection?: string };
    const pending = win.__uofficePendingSettingsSection;
    if (typeof pending === "string" && pending.trim()) {
      const sec = pending.trim();
      useWorkspaceStore.getState().setMobileSettingsSection(sec);
      useWorkspaceStore.getState().openSystemView("settings");
      if (layoutMode === "mobile") {
        delete win.__uofficePendingSettingsSection;
      }
    }

    const onOpenSettingsSection = (event: Event) => {
      const detail = (event as CustomEvent<unknown>).detail;
      if (typeof detail === "string" && detail.trim()) {
        const sec = detail.trim();
        useWorkspaceStore.getState().setMobileSettingsSection(sec);
        useWorkspaceStore.getState().openSystemView("settings");
        if (layoutMode === "mobile") {
          delete win.__uofficePendingSettingsSection;
        }
      }
    };

    window.addEventListener("uoffice:open-settings-section", onOpenSettingsSection);
    return () => {
      window.removeEventListener(
        "uoffice:open-settings-section",
        onOpenSettingsSection
      );
    };
  }, [layoutMode]);

  // Register Android / mobile hardware back navigation handler
  useEffect(() => {
    const win = window as Window & { __uofficeHandleBack?: () => boolean };
    win.__uofficeHandleBack = () => {
      const ws = useWorkspaceStore.getState();
      if (ws.commandPaletteOpen) {
        ws.setCommandPaletteOpen(false);
        return true;
      }
      if (layoutMode === "mobile" && ws.copilotOpen) {
        ws.setCopilotOpen(false);
        return true;
      }
      if (layoutMode === "mobile" && ws.activeView === "marketplace") {
        ws.setMobileSettingsSection(null);
        ws.openSystemView("settings");
        return true;
      }
      if (
        layoutMode === "mobile" &&
        ws.activeView === "settings" &&
        ws.mobileSettingsSection !== null
      ) {
        const backEvent = new CustomEvent("uoffice:mobile-settings-back", {
          cancelable: true,
        });
        const notHandled = window.dispatchEvent(backEvent);
        if (notHandled) {
          ws.setMobileSettingsSection(null);
        }
        return true;
      }
      if (ws.mobileImmersive) {
        pluginRuntime.emitEvent("host:mobile-back", {});
        return true;
      }
      return false;
    };

    return () => {
      delete win.__uofficeHandleBack;
    };
  }, [layoutMode]);

  // Global keyboard shortcuts (Ctrl+K / Cmd+K, Escape)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        toggleCommandPalette();
      } else if (e.key === "Escape") {
        setCommandPaletteOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [toggleCommandPalette, setCommandPaletteOpen]);

  const workspaceContent = booting ? (
    <div className="flex-1 flex flex-col items-center justify-center gap-2 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
      <Loader2 className="w-5 h-5 animate-spin text-office-blue" />
      <span>{t("app.booting")}</span>
    </div>
  ) : activeView === "marketplace" ? (
    <PluginCenter />
  ) : activeView === "settings" ? (
    <SettingsView />
  ) : (
    <PluginWorkspaceSlot layoutMode={layoutMode} />
  );

  if (layoutMode === "mobile") {
    return (
      <div className="h-full w-full flex flex-col overflow-hidden bg-light-background dark:bg-dark-background text-light-on-background dark:text-dark-on-background">
        <MobileShell>{workspaceContent}</MobileShell>
        <CommandPalette />
        <ToastHost />
        <ConfirmModal />
      </div>
    );
  }

  return (
    <div className="h-full w-full flex flex-col overflow-hidden bg-light-background dark:bg-dark-background text-light-on-background dark:text-dark-on-background">
      {/* ZONE 1: Top Custom Window Titlebar (44px) */}
      <TitleBar />

      {/* MAIN BODY: Activity Rail + Center Dynamic Workspace + AI Copilot */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* ZONE 2: Leftmost Plugin Activity Rail (48px) */}
        <ActivityRail />

        {/* ZONE 3: Center Dynamic Workspace */}
        <main className="flex-1 min-w-0 flex overflow-hidden bg-light-surface dark:bg-dark-surface">
          {workspaceContent}
        </main>

        {/* ZONE 4: Right Collapsible AI Copilot Panel */}
        <AiSidebar />
      </div>

      {/* ZONE 5: Bottom Minimal Status Bar (24px) */}
      <StatusBar />

      {/* ZONE 6: Global Overlays */}
      <CommandPalette />
      <ToastHost />
      <ConfirmModal />
    </div>
  );
}

export default App;
