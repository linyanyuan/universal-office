import { useCallback, useEffect, useState } from "react";
import type { LayoutMode } from "@uoffice/plugin-sdk";
import {
  AlertTriangle,
  Blocks,
  CornerDownLeft,
  ExternalLink,
  Loader2,
  RotateCcw,
} from "lucide-react";
import { AiSidebar } from "@/components/ai/AiSidebar";
import { PluginCenter } from "@/components/marketplace/PluginCenter";
import { SettingsView } from "@/components/settings/SettingsView";
import { ActionRingOverlay } from "@/components/shell/ActionRingOverlay";
import { ActivityRail } from "@/components/shell/ActivityRail";
import { CommandPalette } from "@/components/shell/CommandPalette";
import { ConfirmModal } from "@/components/shell/ConfirmModal";
import { MobileShell } from "@/components/shell/MobileShell";
import { MobileWorkspaceView } from "@/components/shell/MobileWorkspaceView";
import { PluginErrorBoundary } from "@/components/shell/PluginErrorBoundary";
import { StatusBar } from "@/components/shell/StatusBar";
import { ThemeArtworkHost } from "@/components/shell/ThemeArtworkHost";
import { TitleBar } from "@/components/shell/TitleBar";
import { ToastHost } from "@/components/shell/ToastHost";
import { UpdateModal } from "@/components/shell/UpdateModal";
import {
  detectIsMobileLayout,
  useIsAndroid,
  useLayoutMode,
} from "@/hooks/useLayoutMode";
import { useT } from "@/i18n";
import { agentRuntime } from "@/runtime/agentRuntime";
import { pluginRuntime } from "@/runtime/pluginRuntime";
import {
  dockBackPluginWindow,
  focusDetachedPluginWindow,
} from "@/runtime/pluginWindowActions";
import {
  getAllShortcutDescriptors,
  matchesShortcut,
  resolveEffectiveActionRingTrigger,
  resolveEffectiveShortcut,
} from "@/runtime/shortcutRegistry";
import {
  ensureCompatAuth,
  listenHostEvent,
} from "@/services/compatTransport";
import {
  isCompatShellRuntime,
  isNativeTauriRuntime,
  isTauriRuntime,
  tauriBridge,
} from "@/services/tauriBridge";
import { useAiStore } from "@/stores/aiStore";
import { usePluginStore } from "@/stores/pluginStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useSyncStore } from "@/stores/syncStore";
import { useUpdaterStore } from "@/stores/updaterStore";
import {
  registerDetachedFocusHandler,
  useWorkspaceStore,
} from "@/stores/workspaceStore";

function PluginWorkspaceSlot({
  pluginId,
  viewId,
  params,
  layoutMode,
}: {
  pluginId: string;
  viewId?: string | null;
  params?: Record<string, unknown>;
  layoutMode: LayoutMode;
}) {
  const { t } = useT();
  const openSystemView = useWorkspaceStore((s) => s.openSystemView);
  const openPluginView = useWorkspaceStore((s) => s.openPluginView);
  const detachedInfo = useWorkspaceStore((s) => s.detachedPlugins[pluginId]);

  // Subscribe to pluginStore so enabling/disabling re-renders slot cleanly
  const plugins = usePluginStore((s) => s.plugins);
  void plugins;

  const enabledPluginIds = pluginRuntime.getEnabledPluginIds();
  const fallbackPluginId =
    enabledPluginIds.find((id) => id !== pluginId) ??
    enabledPluginIds[0] ??
    null;

  const targetPluginId = pluginId;
  const pluginEntry = pluginRuntime.getPlugin(targetPluginId);

  if (detachedInfo) {
    const displayName =
      detachedInfo.title || pluginEntry?.manifest.name || targetPluginId;
    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 bg-light-background dark:bg-dark-background text-center gap-3">
        <div className="w-11 h-11 rounded bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary flex items-center justify-center">
          <ExternalLink className="w-5 h-5" />
        </div>
        <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
          {t("detachedWindow.placeholderTitle")}
        </h2>
        <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant max-w-md break-words">
          {t("detachedWindow.placeholderDesc", { name: displayName })}
        </p>
        <div className="flex items-center gap-2 mt-1">
          <button
            type="button"
            onClick={() => void focusDetachedPluginWindow(targetPluginId)}
            className="h-8 px-4 rounded-sm bg-office-blue text-white text-label-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:opacity-90"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>{t("detachedWindow.focusWindow")}</span>
          </button>
          <button
            type="button"
            onClick={() => void dockBackPluginWindow(targetPluginId)}
            className="h-8 px-3 rounded-sm border border-light-outline-variant dark:border-dark-outline-variant text-label-sm inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:border-office-blue"
          >
            <CornerDownLeft className="w-3.5 h-3.5" />
            <span>{t("detachedWindow.dockBack")}</span>
          </button>
        </div>
      </div>
    );
  }

  const registeredView = pluginRuntime.getPluginView(
    targetPluginId,
    viewId ?? undefined
  );
  const ctx = pluginRuntime.getHostContext(targetPluginId);
  const loadError = pluginRuntime.getPluginLoadErrors()[targetPluginId];

  if (!pluginEntry || !pluginEntry.enabled || !registeredView || !ctx) {
    const fallbackEntry = fallbackPluginId
      ? pluginRuntime.getPlugin(fallbackPluginId)
      : undefined;
    const fallbackView = fallbackEntry?.manifest.contributes?.views?.[0];
    const hasLoadError = Boolean(loadError);

    return (
      <div className="flex-1 flex flex-col items-center justify-center p-8 bg-light-background dark:bg-dark-background text-center gap-3">
        <div
          className={`w-11 h-11 rounded flex items-center justify-center ${
            hasLoadError
              ? "bg-light-error-container dark:bg-dark-error-container text-light-error dark:text-dark-error"
              : "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant"
          }`}
        >
          {hasLoadError ? (
            <AlertTriangle className="w-5 h-5" />
          ) : (
            <Blocks className="w-5 h-5" />
          )}
        </div>
        <h2 className="font-headline text-headline-md text-light-on-surface dark:text-dark-on-surface">
          {hasLoadError
            ? t("app.pluginLoadErrorTitle")
            : t("app.pluginDisabledTitle")}
        </h2>
        <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant max-w-md break-words selectable-text">
          {hasLoadError
            ? t("app.pluginLoadErrorDesc", {
                pluginId: targetPluginId,
                message: loadError,
              })
            : t("app.pluginDisabledDesc", { pluginId: targetPluginId })}
        </p>
        <div className="flex items-center gap-2 mt-1">
          {hasLoadError && pluginEntry && (
            <button
              type="button"
              onClick={() => {
                void usePluginStore
                  .getState()
                  .reloadPlugin(targetPluginId)
                  .catch(() => {});
              }}
              className="h-8 px-3 rounded-sm border border-light-outline-variant dark:border-dark-outline-variant text-label-sm inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:border-office-blue"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{t("app.reloadPlugin")}</span>
            </button>
          )}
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
    <PluginErrorBoundary
      key={`${targetPluginId}:${pluginEntry.reloadCount}`}
      pluginId={targetPluginId}
    >
      <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
        <PluginComponent
          ctx={ctx}
          layoutMode={layoutMode}
          params={params}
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
  const openTabs = useWorkspaceStore((s) => s.openTabs);
  const activeTabId = useWorkspaceStore((s) => s.activeTabId);
  const activeView = useWorkspaceStore((s) => s.activeView);
  const activePluginId = useWorkspaceStore((s) => s.activePluginId);
  const activeViewId = useWorkspaceStore((s) => s.activeViewId);
  const activeViewParams = useWorkspaceStore((s) => s.activeViewParams);
  const openSystemView = useWorkspaceStore((s) => s.openSystemView);
  const toggleCommandPalette = useWorkspaceStore((s) => s.toggleCommandPalette);
  const setCommandPaletteOpen = useWorkspaceStore((s) => s.setCommandPaletteOpen);
  const preferences = useSettingsStore((s) => s.preferences);
  const installedPlugins = usePluginStore((s) => s.plugins);
  void installedPlugins;

  const [booting, setBooting] = useState(true);
  const [actionRingOpen, setActionRingOpen] = useState(false);
  const [actionRingOpenedByMiddleClick, setActionRingOpenedByMiddleClick] =
    useState(false);
  const [actionRingAnchor, setActionRingAnchor] = useState<{
    x: number;
    y: number;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    if (isCompatShellRuntime()) {
      void ensureCompatAuth().catch((err) => {
        console.error("[App] Compat auth handshake error:", err);
      });
    }

    // 1. Bind HostContext callbacks to Zustand stores & runtimes
    registerDetachedFocusHandler((pluginId) =>
      focusDetachedPluginWindow(pluginId)
    );
    pluginRuntime.setHostCallbacks({
      getTheme: () => useSettingsStore.getState().theme,
      onThemeChange: (cb) => useSettingsStore.getState().subscribeTheme(cb),
      getLocale: () => useSettingsStore.getState().resolvedLocale,
      onLocaleChange: (cb) => useSettingsStore.getState().subscribeLocale(cb),
      toast: (message, variant) =>
        useWorkspaceStore.getState().addToast(message, variant),
      confirm: (options) =>
        useWorkspaceStore.getState().requestConfirm(options),
      openAiSidebar: (initialPrompt, options) => {
        useWorkspaceStore.getState().setCopilotOpen(true);
        const trimmed = initialPrompt?.trim();
        if (!trimmed) {
          if (options?.autoSend === false) {
            useAiStore.getState().requestComposerFocus();
          }
          return;
        }
        if (options?.autoSend === false) {
          const aiState = useAiStore.getState();
          aiState.setAttachActiveContext(true);
          aiState.prefillDraftPrompt(initialPrompt!);
          void agentRuntime.refreshActiveContext();
          return;
        }
        void agentRuntime.sendMessage(trimmed);
      },
      openView: (pluginId, viewId, params) => {
        if (useWorkspaceStore.getState().detachedPlugins[pluginId]) {
          void focusDetachedPluginWindow(pluginId);
          return;
        }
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
      useUpdaterStore.getState().setFocusModeActive(enabled);
      const ws = useWorkspaceStore.getState();
      if (enabled) {
        if (copilotBeforeFocus === null) {
          copilotBeforeFocus = ws.copilotOpen;
        }
        ws.setCopilotOpen(false);
      } else if (copilotBeforeFocus !== null) {
        ws.setCopilotOpen(copilotBeforeFocus, { preserveSession: true });
        copilotBeforeFocus = null;
      }
    });
    const disposeUpdater = useUpdaterStore.getState().init();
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
    const syncCompletedForwardSub = pluginRuntime.onEvent(
      "sync:completed",
      (payload) => {
        if (!isTauriRuntime()) return;
        if (
          payload &&
          typeof payload === "object" &&
          (payload as { __internalDockBack?: boolean }).__internalDockBack
        ) {
          return;
        }
        if (Object.keys(useWorkspaceStore.getState().detachedPlugins).length === 0) {
          return;
        }
        void tauriBridge
          .pluginWindowBroadcastEvent("sync:completed", payload ?? {}, "main", null)
          .catch(() => {});
      }
    );
    const syncReloadedForwardSub = pluginRuntime.onEvent(
      "host:sync-reloaded",
      (payload) => {
        if (!isTauriRuntime()) return;
        if (
          payload &&
          typeof payload === "object" &&
          (payload as { __internalDockBack?: boolean }).__internalDockBack
        ) {
          return;
        }
        if (Object.keys(useWorkspaceStore.getState().detachedPlugins).length === 0) {
          return;
        }
        void tauriBridge
          .pluginWindowBroadcastEvent(
            "host:sync-reloaded",
            payload ?? {},
            "main",
            null
          )
          .catch(() => {});
      }
    );

    let unlistenOverlayEvt: (() => void) | null = null;
    let unlistenOverlayClosed: (() => void) | null = null;
    let unlistenPluginWindowClosed: (() => void) | null = null;
    let unlistenPluginWindowEvt: (() => void) | null = null;
    if (isTauriRuntime()) {
      void Promise.all([
        listenHostEvent<{
          event: string;
          payload: unknown;
          sourceWindow: string;
          pluginId?: string | null;
        }>("uoffice:overlay-event", (evtPayload) => {
          const { event, payload, sourceWindow } = evtPayload;
          if (sourceWindow === "main") return;
          if (event === "host:overlay-toast") {
            const msg = String((payload as { message?: string } | null)?.message ?? "");
            if (msg) useWorkspaceStore.getState().addToast(msg, "info");
            return;
          }
          if (event === "host:overlay-open-ai") {
            const prompt = (payload as { prompt?: string } | null)?.prompt;
            const ws = useWorkspaceStore.getState();
            ws.setCopilotOpen(true);
            if (prompt && prompt.trim()) {
              ws.addToast(prompt.trim().slice(0, 120), "info");
            }
            return;
          }
          if (event === "host:overlay-open-view") {
            const p = payload as {
              pluginId?: string;
              viewId?: string;
              params?: Record<string, unknown>;
            } | null;
            if (p?.pluginId) {
              if (useWorkspaceStore.getState().detachedPlugins[p.pluginId]) {
                void focusDetachedPluginWindow(p.pluginId);
              } else {
                useWorkspaceStore
                  .getState()
                  .openPluginView(p.pluginId, p.viewId, p.params);
              }
            }
            return;
          }
          pluginRuntime.emitEvent(event, payload);
        }),
        listenHostEvent<{
          label: string;
          pluginId: string;
          overlayId: string;
        }>("uoffice:overlay-closed", (evtPayload) => {
          pluginRuntime.emitEvent("overlay:closed", evtPayload);
        }),
        listenHostEvent<{
          label: string;
          pluginId: string;
          dockBack: boolean;
        }>("uoffice:plugin-window-closed", async (evtPayload) => {
          const { pluginId, dockBack } = evtPayload;
          if (!pluginId) return;
          const ws = useWorkspaceStore.getState();
          const hasPlaceholderTab = ws.openTabs.some(
            (tab) => tab.kind === "plugin" && tab.pluginId === pluginId
          );
          const entry = pluginRuntime.getPlugin(pluginId);
          if (entry && entry.enabled) {
            try {
              if (!entry.active) {
                await pluginRuntime.activatePlugin(pluginId);
              }
              pluginRuntime.emitEvent("sync:completed", {
                changedPluginIds: [pluginId],
                localChanged: true,
                __internalDockBack: true,
              });
              pluginRuntime.emitEvent("host:sync-reloaded", {
                pluginId,
                __internalDockBack: true,
              });
            } catch (err) {
              console.error(
                `[App] Failed to reactivate plugin "${pluginId}" after detached window closed:`,
                err
              );
            }
          }
          useWorkspaceStore.getState().markPluginAttached(pluginId, {
            restoreTab: Boolean(dockBack || hasPlaceholderTab),
            focusTab: Boolean(dockBack),
          });
          if (dockBack) {
            void tauriBridge.systemFocusMainWindow();
          }
        }),
        listenHostEvent<{
          event: string;
          payload: unknown;
          sourceWindow: string;
          pluginId?: string | null;
        }>("uoffice:plugin-window-event", (evtPayload) => {
          const { event, payload, sourceWindow, pluginId: sourcePluginId } =
            evtPayload;
          if (sourceWindow === "main") return;
          if (event === "host:plugin-window-open-ai") {
            const p = payload as {
              prompt?: string;
              options?: { autoSend?: boolean };
              pluginId?: string;
            } | null;
            void tauriBridge.systemFocusMainWindow();
            useWorkspaceStore.getState().setCopilotOpen(true);
            const trimmed = p?.prompt?.trim();
            if (!trimmed) {
              if (p?.options?.autoSend === false) {
                useAiStore.getState().requestComposerFocus();
              }
              return;
            }
            if (p?.options?.autoSend === false) {
              const aiState = useAiStore.getState();
              aiState.setAttachActiveContext(true);
              aiState.prefillDraftPrompt(p.prompt!);
              void agentRuntime.refreshActiveContext();
              return;
            }
            void agentRuntime.sendMessage(trimmed);
            return;
          }
          if (event === "host:plugin-window-open-view") {
            const p = payload as {
              pluginId?: string;
              viewId?: string;
              params?: Record<string, unknown>;
            } | null;
            if (!p?.pluginId) return;
            if (useWorkspaceStore.getState().detachedPlugins[p.pluginId]) {
              void focusDetachedPluginWindow(p.pluginId);
              return;
            }
            void tauriBridge.systemFocusMainWindow();
            useWorkspaceStore
              .getState()
              .openPluginView(p.pluginId, p.viewId, p.params);
            return;
          }
          if (event === "host:plugin-window-kv-mutated") {
            const detail = payload as
              | { namespace?: string; key?: string }
              | null
              | undefined;
            if (!sourcePluginId) return;
            useSyncStore.getState().scheduleDebouncedSync({
              namespace: sourcePluginId,
              key: detail?.key,
            });
            return;
          }
        }),
      ]).then(([u1, u2, u3, u4]) => {
        if (cancelled) {
          u1();
          u2();
          u3();
          u4();
        } else {
          unlistenOverlayEvt = u1;
          unlistenOverlayClosed = u2;
          unlistenPluginWindowClosed = u3;
          unlistenPluginWindowEvt = u4;
        }
      });
    }

    let bootReady = false;
    let launchCheckInFlight = false;
    const consumePendingNotificationLaunch = async () => {
      if (cancelled || !bootReady || launchCheckInFlight || !isNativeTauriRuntime()) return;
      launchCheckInFlight = true;
      try {
        const target = await tauriBridge
          .notificationConsumeLaunchTarget()
          .catch(() => null);
        if (cancelled) return;
        if (target?.pluginId && pluginRuntime.getPlugin(target.pluginId)?.enabled) {
          if (useWorkspaceStore.getState().detachedPlugins[target.pluginId]) {
            void focusDetachedPluginWindow(target.pluginId);
          } else {
            useWorkspaceStore.getState().openPluginView(
              target.pluginId,
              target.viewId ?? undefined,
              target.params ? { ...target.params } : undefined
            );
          }
        }
      } finally {
        launchCheckInFlight = false;
      }
    };

    // 3. Bootstrap settings, AI sessions & plugins
    const boot = async () => {
      try {
        if (isCompatShellRuntime()) {
          await ensureCompatAuth();
        }
        await Promise.all([
          useSettingsStore.getState().init(),
          useAiStore.getState().hydrateSessions(),
          useSyncStore.getState().init(),
        ]);
        const existingDetached = isTauriRuntime()
          ? await tauriBridge.pluginWindowList().catch(() => [])
          : [];
        await pluginRuntime.bootstrap({
          skipActivatePluginIds: existingDetached.map((w) => w.pluginId),
        });
        useWorkspaceStore.getState().setDetachedPluginsSnapshot(
          existingDetached.map((item) => ({
            label: item.label,
            pluginId: item.pluginId,
            viewId: item.viewId,
            title: item.title,
            icon: item.icon ?? null,
          }))
        );
        await usePluginStore.getState().hydrateRailOrder();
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
        bootReady = true;
        await consumePendingNotificationLaunch();
        await agentRuntime.refreshActiveContext();
      } catch (err) {
        console.error("[App] Bootstrap error:", err);
      } finally {
        if (!cancelled) setBooting(false);
      }
    };

    const handleNotificationResume = () => {
      if (document.visibilityState !== "visible") return;
      void consumePendingNotificationLaunch();
    };
    const handleNotificationEvent = () => {
      void consumePendingNotificationLaunch();
    };
    document.addEventListener("visibilitychange", handleNotificationResume);
    window.addEventListener("focus", handleNotificationEvent);
    window.addEventListener("uoffice:notification-launch", handleNotificationEvent);

    void boot();

    return () => {
      cancelled = true;
      registerDetachedFocusHandler(null);
      document.removeEventListener("visibilitychange", handleNotificationResume);
      window.removeEventListener("focus", handleNotificationEvent);
      window.removeEventListener("uoffice:notification-launch", handleNotificationEvent);
      unsubscribeRuntime();
      contextChangedSub.dispose();
      focusModeSub.dispose();
      disposeUpdater();
      mobileImmersiveSub.dispose();
      openCommandPaletteSub.dispose();
      syncCompletedForwardSub.dispose();
      syncReloadedForwardSub.dispose();
      unlistenOverlayEvt?.();
      unlistenOverlayClosed?.();
      unlistenPluginWindowClosed?.();
      unlistenPluginWindowEvt?.();
    };
  }, []);

  // Reveal the native desktop window only after the initial themed frame has painted
  useEffect(() => {
    if (!isNativeTauriRuntime()) return;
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
      if (!document.documentElement.hasAttribute("data-uo-has-artwork")) {
        document.documentElement.style.backgroundColor = "";
      }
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

  // Route external http(s) links (<a target="_blank"> or cross-origin anchors) to the OS default browser in Tauri desktop
  useEffect(() => {
    if (!isTauriRuntime() || isAndroid) return;
    const onDocumentClick = (e: MouseEvent) => {
      if (e.defaultPrevented || e.button !== 0) return;
      const target = e.target as Element | null;
      const anchor = target?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor) return;
      const rawHref = anchor.getAttribute("href")?.trim() ?? "";
      if (!/^https?:\/\//i.test(rawHref)) return;
      const isBlank = anchor.target === "_blank";
      const isExternalOrigin = (() => {
        try {
          return new URL(rawHref).origin !== window.location.origin;
        } catch {
          return false;
        }
      })();
      if (!isBlank && !isExternalOrigin) return;
      e.preventDefault();
      void tauriBridge.systemOpenExternalUrl(rawHref).catch((err) => {
        const msg =
          err && typeof err === "object" && "detail" in err
            ? String((err as { detail?: unknown }).detail || "")
            : err instanceof Error
              ? err.message
              : String(err);
        useWorkspaceStore
          .getState()
          .addToast(msg || "无法打开外部链接", "error");
      });
    };
    document.addEventListener("click", onDocumentClick);
    return () => {
      document.removeEventListener("click", onDocumentClick);
    };
  }, [isAndroid]);

  // Bridge Tauri 2 native drag-and-drop events to plugins in logical CSS viewport pixels
  useEffect(() => {
    if (!isNativeTauriRuntime() || isAndroid) return;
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

  // Scheduled silent update check after app boot (8s delay + 24h interval)
  useEffect(() => {
    if (booting || !isTauriRuntime() || !preferences.updateAutoCheck) {
      return;
    }
    const initialTimer = window.setTimeout(() => {
      void useUpdaterStore
        .getState()
        .checkForUpdates({ manual: false, silent: true });
    }, 8_000);
    const periodicTimer = window.setInterval(() => {
      void useUpdaterStore
        .getState()
        .checkForUpdates({ manual: false, silent: true });
    }, 24 * 60 * 60 * 1000);

    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(periodicTimer);
    };
  }, [booting, preferences.updateAutoCheck]);

  // Foreground pull (up to 5m cooldown), background/unload flush & debounced silent sync (15s) on KV/profile mutations
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        useSyncStore.getState().pullOnForeground();
      } else if (document.visibilityState === "hidden") {
        useSyncStore.getState().flushPendingSync();
      }
    };
    const onWindowFocus = () => {
      useSyncStore.getState().pullOnForeground();
    };
    const onBeforeUnload = () => {
      useSyncStore.getState().flushPendingSync();
    };
    const onWindowKvMutated = (event: Event) => {
      const detail = (
        event as CustomEvent<{ namespace?: string; key?: string } | null>
      ).detail;
      useSyncStore.getState().scheduleDebouncedSync({
        namespace: detail?.namespace,
        key: detail?.key,
      });
    };
    const pluginKvMutatedSub = pluginRuntime.onEvent("host:kv-mutated", (payload) => {
      const detail = payload as { namespace?: string; key?: string } | null | undefined;
      useSyncStore.getState().scheduleDebouncedSync({
        namespace: detail?.namespace,
        key: detail?.key,
      });
    });

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("focus", onWindowFocus);
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("host:kv-mutated", onWindowKvMutated);
    return () => {
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("focus", onWindowFocus);
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("host:kv-mutated", onWindowKvMutated);
      pluginKvMutatedSub.dispose();
    };
  }, []);

  // Listen for native system tray "Settings" & dev plugin hot-reload events
  useEffect(() => {
    if (!isTauriRuntime() || isAndroid) return;
    let disposed = false;
    let unlistenFn: (() => void) | null = null;

    void (async () => {
      try {
        const [unlisten, unlistenDev] = await Promise.all([
          listenHostEvent("uoffice:tray-open-settings", () => {
            if (!disposed) {
              useWorkspaceStore.getState().openSystemView("settings");
            }
          }),
          listenHostEvent<{
            pluginId: string;
            dirPath: string;
            timestamp: number;
          }>("uoffice:plugin-dev-changed", (payload) => {
            if (!disposed && payload?.pluginId) {
              void usePluginStore
                .getState()
                .handleDevDirChanged(payload.pluginId);
            }
          }),
        ]);
        const combinedUnlisten = () => {
          unlisten();
          unlistenDev();
        };
        if (disposed) {
          combinedUnlisten();
        } else {
          unlistenFn = combinedUnlisten;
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

  // Listen for compat shell single-instance focus event
  useEffect(() => {
    if (!isCompatShellRuntime()) return;
    let disposed = false;
    let unlistenFn: (() => void) | null = null;

    void (async () => {
      try {
        const unlisten = await listenHostEvent("uoffice:compat-focus", () => {
          if (!disposed) {
            window.focus();
          }
        });
        if (disposed) {
          unlisten();
        } else {
          unlistenFn = unlisten;
        }
      } catch (err) {
        console.warn("[App] Failed to bind compat focus listener:", err);
      }
    })();

    return () => {
      disposed = true;
      if (unlistenFn) {
        unlistenFn();
        unlistenFn = null;
      }
    };
  }, []);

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
      const rawSection =
        typeof detail === "string"
          ? detail
          : detail &&
              typeof detail === "object" &&
              typeof (detail as { section?: unknown }).section === "string"
            ? (detail as { section: string }).section
            : "";
      if (rawSection.trim()) {
        const sec = rawSection.trim();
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
      const updater = useUpdaterStore.getState();
      if (updater.modalOpen) {
        if (updater.status === "downloading" || updater.status === "verifying") {
          updater.dismissModalToBackground();
        } else if (!updater.applying) {
          updater.closeModal();
        }
        return true;
      }
      const ws = useWorkspaceStore.getState();
      if (actionRingOpen) {
        setActionRingOpen(false);
        setActionRingOpenedByMiddleClick(false);
        setActionRingAnchor(null);
        return true;
      }
      if (ws.commandPaletteOpen) {
        ws.setCommandPaletteOpen(false);
        return true;
      }
      if (layoutMode === "mobile" && ws.copilotOpen) {
        ws.setCopilotOpen(false);
        return true;
      }
      if (layoutMode === "mobile" && ws.activeView === "workspace") {
        const backEvent = new CustomEvent("uoffice:mobile-workspace-back", {
          cancelable: true,
        });
        const notHandled = window.dispatchEvent(backEvent);
        if (!notHandled) {
          return true;
        }
      }
      if (layoutMode === "mobile" && ws.activeView === "marketplace") {
        const backEvent = new CustomEvent("uoffice:mobile-marketplace-back", {
          cancelable: true,
        });
        const notHandled = window.dispatchEvent(backEvent);
        if (notHandled) {
          ws.setMobileSettingsSection(null);
          ws.openSystemView(ws.mobileMarketplaceReturnView ?? "settings");
        }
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
      if (layoutMode === "mobile" && (ws.mobileImmersive || ws.activeView === "plugin")) {
        const resolvedPluginId =
          ws.activeView === "plugin"
            ? ws.activePluginId ??
              pluginRuntime.getEnabledPluginIds()[0] ??
              "com.uoffice.notes"
            : null;
        const backPayload = {
          handled: false,
          activePluginId: resolvedPluginId,
        };
        pluginRuntime.emitEvent("host:mobile-back", backPayload);
        if (backPayload.handled) {
          return true;
        }
        if (ws.mobileImmersive) {
          ws.setMobileImmersive(false);
          return true;
        }
        // In Scheme B (>=4 plugins), pressing Back from a non-pinned overflow app returns to Workspace
        const railList = usePluginStore.getState().getRailPlugins();
        if (railList.length >= 4 && resolvedPluginId) {
          const mobileCands = railList.filter(
            (p) => p.manifest?.contributes?.views?.[0]?.mobileTab !== false
          );
          const pinnedSet = new Set(
            (mobileCands.length > 0 ? mobileCands : railList)
              .slice(0, 2)
              .map((p) => p.id)
          );
          if (!pinnedSet.has(resolvedPluginId)) {
            ws.openSystemView("workspace");
            return true;
          }
        }
      }
      return false;
    };

    return () => {
      delete win.__uofficeHandleBack;
    };
  }, [layoutMode, actionRingOpen]);

  const executeCommandById = useCallback(
    (commandId: string) => {
      if (commandId === "host.commandPalette") {
        toggleCommandPalette();
        return;
      }
      if (commandId === "host.toggleCopilot") {
        useWorkspaceStore.getState().toggleCopilot();
        return;
      }
      if (commandId === "host.openSettings") {
        openSystemView("settings");
        return;
      }
      if (commandId === "host.toggleActionRing") {
        if (layoutMode === "mobile") return;
        setActionRingAnchor(null);
        setActionRingOpenedByMiddleClick(false);
        setActionRingOpen((prev) => !prev);
        return;
      }
      if (commandId === "host.nextPluginTab" || commandId === "host.prevPluginTab") {
        const delta = commandId === "host.nextPluginTab" ? 1 : -1;
        const ws = useWorkspaceStore.getState();
        if (ws.openTabs.length > 1) {
          const curIdx = ws.openTabs.findIndex((t) => t.id === ws.activeTabId);
          const baseIdx = curIdx >= 0 ? curIdx : 0;
          const nextTab =
            ws.openTabs[(baseIdx + delta + ws.openTabs.length) % ws.openTabs.length];
          if (nextTab) {
            ws.selectTab(nextTab.id);
          }
          return;
        }
        const enabledIds = pluginRuntime
          .getEnabledPluginIds()
          .filter((id) => !ws.detachedPlugins[id]);
        if (enabledIds.length > 1) {
          const curPluginIdx = ws.activePluginId
            ? enabledIds.indexOf(ws.activePluginId)
            : -1;
          const baseIdx = curPluginIdx >= 0 ? curPluginIdx : 0;
          const targetId =
            enabledIds[(baseIdx + delta + enabledIds.length) % enabledIds.length];
          if (targetId) {
            const entry = pluginRuntime.getPlugin(targetId);
            const firstView = entry?.manifest.contributes?.views?.[0];
            ws.openPluginView(
              targetId,
              firstView?.id,
              undefined,
              entry
                ? { title: entry.manifest.name, icon: firstView?.icon }
                : undefined
            );
          }
        }
        return;
      }
      if (commandId === "host.closePluginTab") {
        if (layoutMode === "mobile") return;
        const ws = useWorkspaceStore.getState();
        if (ws.openTabs.length > 1 && ws.activeTabId) {
          ws.closeTab(ws.activeTabId);
        }
        return;
      }
      if (commandId.startsWith("host.switchPlugin.")) {
        const slot = Number.parseInt(commandId.slice("host.switchPlugin.".length), 10);
        if (Number.isFinite(slot) && slot >= 1 && slot <= 9) {
          const enabledIds = pluginRuntime.getEnabledPluginIds();
          const targetId = enabledIds[slot - 1];
          if (targetId) {
            if (useWorkspaceStore.getState().detachedPlugins[targetId]) {
              void focusDetachedPluginWindow(targetId);
              return;
            }
            const entry = pluginRuntime.getPlugin(targetId);
            const firstView = entry?.manifest.contributes?.views?.[0];
            useWorkspaceStore
              .getState()
              .openPluginView(
                targetId,
                firstView?.id,
                undefined,
                entry
                  ? { title: entry.manifest.name, icon: firstView?.icon }
                  : undefined
              );
          }
        }
        return;
      }

      const matchedCmd = pluginRuntime
        .getCommands()
        .find((cmd) => cmd.id === commandId || cmd.fullId === commandId);
      if (!matchedCmd) return;

      const ws = useWorkspaceStore.getState();
      const entry = pluginRuntime.getPlugin(matchedCmd.pluginId);
      if (
        entry &&
        entry.enabled &&
        (ws.activeView !== "plugin" || ws.activePluginId !== matchedCmd.pluginId)
      ) {
        const firstView = entry.manifest.contributes?.views?.[0];
        ws.openPluginView(
          matchedCmd.pluginId,
          firstView?.id,
          undefined,
          { title: entry.manifest.name, icon: firstView?.icon }
        );
      }
      void matchedCmd.handler();
    },
    [toggleCommandPalette, openSystemView, layoutMode]
  );

  // Route custom command dispatch events (e.g. from CommandPalette) through executeCommandById
  useEffect(() => {
    const onExecuteCommand = (event: Event) => {
      const detail = (event as CustomEvent<{ commandId?: unknown } | null>).detail;
      const commandId = typeof detail?.commandId === "string" ? detail.commandId.trim() : "";
      if (!commandId) return;
      executeCommandById(commandId);
    };
    window.addEventListener("uoffice:execute-command", onExecuteCommand);
    return () => {
      window.removeEventListener("uoffice:execute-command", onExecuteCommand);
    };
  }, [executeCommandById]);

  // Unified global & plugin keyboard shortcut dispatcher
  useEffect(() => {
    const keybindings = preferences.keybindings ?? {};
    const onKeyDown = (e: KeyboardEvent) => {
      const hasAnyModifier = e.ctrlKey || e.metaKey || e.altKey;
      const isFunctionKey =
        /^F([1-9]|1[0-2])$/i.test(e.key) || /^F([1-9]|1[0-2])$/i.test(e.code);
      if (document.querySelector('[data-shortcut-recording="true"]')) return;

      const closeTabDesc = getAllShortcutDescriptors().find(
        (d) => d.id === "host.closePluginTab"
      );
      const closeTabCombo = closeTabDesc
        ? resolveEffectiveShortcut(closeTabDesc, keybindings)
        : "Mod+W";
      const matchesCloseTabShortcut = Boolean(
        (closeTabCombo && matchesShortcut(e, closeTabCombo)) ||
          matchesShortcut(e, "Mod+W")
      );

      if (e.isComposing) {
        if (matchesCloseTabShortcut) {
          e.preventDefault();
          return;
        }
        if (!hasAnyModifier && !isFunctionKey) return;
      }

      if (e.key === "Escape") {
        if (e.defaultPrevented) return;
        setCommandPaletteOpen(false);
        setActionRingOpen(false);
        setActionRingOpenedByMiddleClick(false);
        setActionRingAnchor(null);
        return;
      }

      const ws = useWorkspaceStore.getState();
      if (
        ws.confirmDialog !== null ||
        ws.commandPaletteOpen ||
        useUpdaterStore.getState().modalOpen
      ) {
        if (matchesCloseTabShortcut) {
          e.preventDefault();
          return;
        }
        if (ws.commandPaletteOpen && ws.confirmDialog === null) {
          const paletteDesc = getAllShortcutDescriptors().find(
            (d) => d.id === "host.commandPalette"
          );
          const paletteCombo = paletteDesc
            ? resolveEffectiveShortcut(paletteDesc, keybindings)
            : "Mod+K";
          if (paletteCombo && matchesShortcut(e, paletteCombo)) {
            e.preventDefault();
            setCommandPaletteOpen(false);
          }
        }
        return;
      }

      const ringTrigger = resolveEffectiveActionRingTrigger(
        keybindings,
        preferences.actionRingTrigger
      );

      if (
        layoutMode !== "mobile" &&
        preferences.actionRingEnabled &&
        ringTrigger &&
        matchesShortcut(e, ringTrigger)
      ) {
        e.preventDefault();
        setActionRingAnchor(null);
        setActionRingOpenedByMiddleClick(false);
        setActionRingOpen((prev) => !prev);
        return;
      }

      if (e.defaultPrevented) return;

      const target = e.target as HTMLElement | null;
      const isEditableTarget = Boolean(
        target &&
          (target.tagName === "INPUT" ||
            target.tagName === "TEXTAREA" ||
            target.isContentEditable)
      );

      const isNotesActive =
        ws.activeView === "plugin" && ws.activePluginId === "com.uoffice.notes";

      for (const desc of getAllShortcutDescriptors()) {
        if (desc.id === "host.toggleActionRing") continue;
        if (desc.id.startsWith("notes.") && !isNotesActive) continue;
        if (isEditableTarget) {
          if (desc.id.startsWith("host.switchPlugin.")) continue;
          if (!hasAnyModifier && !isFunctionKey) continue;
        }
        const effective = resolveEffectiveShortcut(desc, keybindings);
        if (!effective || !matchesShortcut(e, effective)) continue;
        e.preventDefault();
        if (e.isComposing && desc.id === "host.closePluginTab") return;
        executeCommandById(desc.id);
        return;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    preferences.keybindings,
    preferences.actionRingEnabled,
    preferences.actionRingTrigger,
    layoutMode,
    setCommandPaletteOpen,
    executeCommandById,
  ]);

  // Desktop middle-click long-press (220ms) to open Action Ring at cursor
  useEffect(() => {
    if (
      layoutMode === "mobile" ||
      !preferences.actionRingEnabled ||
      !preferences.actionRingMiddleClick
    ) {
      return;
    }

    let holdTimer: ReturnType<typeof setTimeout> | null = null;
    let startX = 0;
    let startY = 0;

    const clearHold = () => {
      if (holdTimer !== null) {
        clearTimeout(holdTimer);
        holdTimer = null;
      }
    };

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 1) return;
      const target = e.target as Element | null;
      if (target?.closest?.("[data-middle-click-tab], a, button, input, textarea")) return;
      e.preventDefault();
      clearHold();
      startX = e.clientX;
      startY = e.clientY;
      holdTimer = setTimeout(() => {
        holdTimer = null;
        setActionRingAnchor({ x: startX, y: startY });
        setActionRingOpenedByMiddleClick(true);
        setActionRingOpen(true);
      }, 220);
    };

    const onMouseMove = (e: MouseEvent) => {
      if (holdTimer === null) return;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) >= 12) {
        clearHold();
      }
    };

    const onMouseUp = () => clearHold();
    const onBlur = () => clearHold();

    window.addEventListener("mousedown", onMouseDown);
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    window.addEventListener("blur", onBlur);

    return () => {
      clearHold();
      window.removeEventListener("mousedown", onMouseDown);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      window.removeEventListener("blur", onBlur);
    };
  }, [
    layoutMode,
    preferences.actionRingEnabled,
    preferences.actionRingMiddleClick,
  ]);

  const activeTargetPluginId =
    activeView === "plugin"
      ? activePluginId ??
        pluginRuntime.getEnabledPluginIds()[0] ??
        "com.uoffice.notes"
      : null;

  // Blur focus inside a hidden keep-alive tab so keystrokes never leak into background inputs,
  // and notify keep-alive plugins once mounted so portals dismiss and active/immersive state syncs.
  useEffect(() => {
    if (booting) return;
    const activeEl = document.activeElement;
    if (
      activeEl instanceof HTMLElement &&
      activeEl.closest('[data-tab-inactive="true"]')
    ) {
      activeEl.blur();
    }
    pluginRuntime.emitEvent("host:active-view-changed", {
      activeView,
      activePluginId: activeTargetPluginId,
      activeTabId,
    });
  }, [booting, activeTabId, activeView, activeTargetPluginId]);

  const hasMarketplaceMounted =
    openTabs.some((t) => t.kind === "marketplace") || activeView === "marketplace";
  const hasSettingsMounted =
    openTabs.some((t) => t.kind === "settings") || activeView === "settings";

  const mountedPluginSlots: Array<{
    pluginId: string;
    viewId?: string | null;
    params?: Record<string, unknown>;
  }> = [];
  const seenMountedPlugins = new Set<string>();
  for (const tab of openTabs) {
    if (tab.kind !== "plugin" || !tab.pluginId) continue;
    if (seenMountedPlugins.has(tab.pluginId)) continue;
    seenMountedPlugins.add(tab.pluginId);
    const isCurrent =
      activeView === "plugin" && activeTargetPluginId === tab.pluginId;
    mountedPluginSlots.push({
      pluginId: tab.pluginId,
      viewId: isCurrent ? activeViewId ?? tab.viewId : tab.viewId,
      params: isCurrent ? activeViewParams ?? tab.params : tab.params,
    });
  }
  if (
    activeView === "plugin" &&
    activeTargetPluginId &&
    !seenMountedPlugins.has(activeTargetPluginId)
  ) {
    seenMountedPlugins.add(activeTargetPluginId);
    mountedPluginSlots.push({
      pluginId: activeTargetPluginId,
      viewId: activeViewId,
      params: activeViewParams,
    });
  }

  const workspaceContent = booting ? (
    <div className="flex-1 flex flex-col items-center justify-center gap-2 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
      <Loader2 className="w-5 h-5 animate-spin text-office-blue" />
      <span>{t("app.booting")}</span>
    </div>
  ) : (
    <>
      {layoutMode === "mobile" && activeView === "workspace" && (
        <div
          key="slot-mobile-workspace"
          className="flex-1 min-w-0 min-h-0 flex overflow-hidden"
        >
          <MobileWorkspaceView />
        </div>
      )}
      {hasMarketplaceMounted && (
        <div
          key="slot-marketplace"
          data-tab-inactive={activeView === "marketplace" ? undefined : "true"}
          className={
            activeView === "marketplace"
              ? "flex-1 min-w-0 min-h-0 flex overflow-hidden"
              : "hidden"
          }
        >
          <PluginCenter isActive={activeView === "marketplace"} />
        </div>
      )}
      {hasSettingsMounted && (
        <div
          key="slot-settings"
          data-tab-inactive={activeView === "settings" ? undefined : "true"}
          className={
            activeView === "settings"
              ? "flex-1 min-w-0 min-h-0 flex overflow-hidden"
              : "hidden"
          }
        >
          <SettingsView isActive={activeView === "settings"} />
        </div>
      )}
      {mountedPluginSlots.map((slot) => {
        const isSlotActive =
          activeView === "plugin" && activeTargetPluginId === slot.pluginId;
        return (
          <div
            key={`slot-plugin:${slot.pluginId}`}
            data-tab-inactive={isSlotActive ? undefined : "true"}
            className={
              isSlotActive
                ? "flex-1 min-w-0 min-h-0 flex overflow-hidden"
                : "hidden"
            }
          >
            <PluginWorkspaceSlot
              pluginId={slot.pluginId}
              viewId={slot.viewId}
              params={slot.params}
              layoutMode={layoutMode}
            />
          </div>
        );
      })}
    </>
  );

  if (layoutMode === "mobile") {
    return (
      <>
        <ThemeArtworkHost />
        <div className="uo-app-shell relative z-[1] h-full w-full flex flex-col overflow-hidden bg-light-background dark:bg-dark-background text-light-on-background dark:text-dark-on-background">
          <MobileShell>{workspaceContent}</MobileShell>
        </div>
        <CommandPalette />
        <ToastHost />
        <ConfirmModal />
        <UpdateModal />
      </>
    );
  }

  return (
    <>
      <ThemeArtworkHost />
      <div className="uo-app-shell relative z-[1] h-full w-full flex flex-col overflow-hidden bg-light-background dark:bg-dark-background text-light-on-background dark:text-dark-on-background">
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
      </div>

      {/* ZONE 6: Global Overlays */}
      <CommandPalette />
      <ToastHost />
      <ConfirmModal />
      <UpdateModal />
      <ActionRingOverlay
        open={actionRingOpen}
        anchor={actionRingAnchor}
        activePluginId={activeView === "plugin" ? activePluginId : null}
        openedByMiddleClick={actionRingOpenedByMiddleClick}
        onClose={() => {
          setActionRingOpen(false);
          setActionRingOpenedByMiddleClick(false);
          setActionRingAnchor(null);
        }}
        onExecuteCommand={executeCommandById}
        onOpenCustomize={() => {
          setActionRingOpen(false);
          setActionRingOpenedByMiddleClick(false);
          setActionRingAnchor(null);
          if (typeof window !== "undefined") {
            (
              window as Window & { __uofficePendingSettingsSection?: string }
            ).__uofficePendingSettingsSection = "shortcuts";
          }
          openSystemView("settings");
          if (typeof window !== "undefined") {
            window.dispatchEvent(
              new CustomEvent("uoffice:open-settings-section", {
                detail: { section: "shortcuts" },
              })
            );
          }
        }}
      />
    </>
  );
}

export default App;
