import { getCurrentLocale, translate } from "@/i18n";
import { pluginRuntime } from "@/runtime/pluginRuntime";
import { isNativeTauriRuntime, tauriBridge } from "@/services/tauriBridge";
import { usePluginStore } from "@/stores/pluginStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

const inFlightDetach = new Map<string, Promise<void>>();

function resolveDetachBackgroundColor(): string {
  const { theme, preferences } = useSettingsStore.getState();
  if (theme === "dark") return "#141518";
  if (preferences.lightPalette === "eyecare") return "#FAF6EC";
  return "#FFFFFF";
}

function extractErrorDetail(err: unknown): string {
  if (!err) return "Unknown error";
  if (typeof err === "string") return err.trim() || "Unknown error";
  if (err instanceof Error) return err.message || String(err);
  if (typeof err === "object") {
    const obj = err as Record<string, unknown>;
    if (typeof obj.detail === "string" && obj.detail.trim()) return obj.detail.trim();
    if (typeof obj.message === "string" && obj.message.trim()) return obj.message.trim();
  }
  return String(err);
}

/**
 * Detach an app plugin into an exclusive native window (Scheme A).
 * Unmounts the main-window instance and flushes deactivate() before opening
 * the detached WebView so SQLite state is never overwritten by a dual mount.
 */
export async function detachPluginToWindow(
  pluginId: string,
  options?: {
    viewId?: string;
    title?: string;
    icon?: string;
    params?: Record<string, unknown>;
  }
): Promise<void> {
  if (!isNativeTauriRuntime()) {
    useWorkspaceStore
      .getState()
      .addToast(
        translate(getCurrentLocale(), "titlebar.tabMenu.desktopOnlyToast"),
        "info"
      );
    return;
  }

  const existingFlight = inFlightDetach.get(pluginId);
  if (existingFlight) {
    await existingFlight;
    return;
  }

  if (useWorkspaceStore.getState().detachedPlugins[pluginId]) {
    await focusDetachedPluginWindow(pluginId);
    return;
  }

  const entry = pluginRuntime.getPlugin(pluginId);
  if (!entry || !entry.enabled) return;
  if (entry.manifest.kind === "skill" || entry.manifest.kind === "theme") return;

  const firstView = entry.manifest.contributes?.views?.[0];
  const existingTab = useWorkspaceStore
    .getState()
    .openTabs.find((tab) => tab.kind === "plugin" && tab.pluginId === pluginId);

  const viewId = options?.viewId ?? existingTab?.viewId ?? firstView?.id;
  const title =
    options?.title ?? existingTab?.title ?? entry.manifest.name ?? pluginId;
  const icon =
    options?.icon ?? existingTab?.icon ?? firstView?.icon ?? "puzzle";
  const params = options?.params ?? existingTab?.params;
  const backgroundColor = resolveDetachBackgroundColor();

  const flight = (async () => {
    try {
      // 1. Immediately mark detached so React unmounts main window's PluginWorkspaceSlot
      useWorkspaceStore.getState().markPluginDetached({
        label: "__pending__",
        pluginId,
        viewId,
        title,
        icon,
      });

      // 2. Yield microtask so React commits unmount, then deactivate & flush persistence
      await Promise.resolve();
      await pluginRuntime.deactivatePlugin(pluginId, { keepEnabled: true });
      // Brief settle window so fire-and-forget IPC writes (e.g. notes flushPersistence) land in SQLite
      await new Promise<void>((resolve) => window.setTimeout(resolve, 80));

      // 3. Open native detached window
      const meta = await tauriBridge.pluginWindowOpen({
        pluginId,
        viewId,
        title,
        icon,
        params,
        backgroundColor,
      });

      // 4. Commit real native window label while preserving wasPinned
      const pendingInfo = useWorkspaceStore.getState().detachedPlugins[pluginId];
      useWorkspaceStore.getState().markPluginDetached({
        label: meta.label,
        pluginId,
        viewId: meta.viewId || viewId,
        title: meta.title || title,
        icon: meta.icon ?? icon,
        wasPinned: pendingInfo?.wasPinned,
      });
    } catch (err) {
      // Roll back cleanly so the plugin remains usable in the main window
      useWorkspaceStore.getState().markPluginAttached(pluginId, {
        restoreTab: true,
        focusTab: true,
      });
      await pluginRuntime.activatePlugin(pluginId).catch(() => {});
      useWorkspaceStore.getState().addToast(
        translate(getCurrentLocale(), "titlebar.tabMenu.detachFailedToast", {
          name: title,
          message: extractErrorDetail(err),
        }),
        "error"
      );
    } finally {
      inFlightDetach.delete(pluginId);
    }
  })();

  inFlightDetach.set(pluginId, flight);
  await flight;
}

/**
 * Focus an already detached plugin window. If the native window no longer exists
 * (stale entry), cleans up detached state and reactivates the plugin in main.
 */
export async function focusDetachedPluginWindow(
  pluginId: string
): Promise<boolean> {
  if (!isNativeTauriRuntime()) return false;
  const pendingFlight = inFlightDetach.get(pluginId);
  if (pendingFlight) {
    await pendingFlight;
  }
  const detachedInfo = useWorkspaceStore.getState().detachedPlugins[pluginId];
  if (!detachedInfo || detachedInfo.label === "__pending__") {
    return false;
  }

  const focused = await tauriBridge
    .pluginWindowFocus(pluginId)
    .catch(() => false);
  if (focused) return true;

  // Stale detached state: restore in main window cleanly
  const entry = pluginRuntime.getPlugin(pluginId);
  if (entry && entry.enabled) {
    if (!entry.active) {
      await pluginRuntime.activatePlugin(pluginId).catch(() => {});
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
  }
  useWorkspaceStore.getState().markPluginAttached(pluginId, {
    restoreTab: true,
    focusTab: true,
  });
  return false;
}

/**
 * Ask the detached window to flush deactivate() and close itself with dockBack=true.
 * Falls back to forcing pluginWindowClose(pluginId, true) if the window is unresponsive.
 */
export async function dockBackPluginWindow(pluginId: string): Promise<void> {
  if (!isNativeTauriRuntime()) return;
  const pendingFlight = inFlightDetach.get(pluginId);
  if (pendingFlight) {
    await pendingFlight;
  }
  const detachedInfo = useWorkspaceStore.getState().detachedPlugins[pluginId];
  if (!detachedInfo || detachedInfo.label === "__pending__") return;

  await tauriBridge
    .pluginWindowBroadcastEvent(
      "host:plugin-window-request-dock",
      { pluginId },
      "main",
      pluginId
    )
    .catch(() => {});

  window.setTimeout(() => {
    if (useWorkspaceStore.getState().detachedPlugins[pluginId]) {
      void tauriBridge.pluginWindowClose(pluginId, true).catch(() => {});
    }
  }, 1500);
}

/**
 * Forward a host-to-plugin event to the plugin's detached window when detached.
 * Returns true if forwarded to a detached window, or false if the caller should
 * dispatch locally in the main window.
 */
export async function dispatchPluginEventOrForward(
  pluginId: string,
  event: string,
  payload?: unknown,
  options?: { focusIfDetached?: boolean }
): Promise<boolean> {
  if (!isNativeTauriRuntime()) return false;
  const pendingFlight = inFlightDetach.get(pluginId);
  if (pendingFlight) {
    await pendingFlight;
  }
  const detachedInfo = useWorkspaceStore.getState().detachedPlugins[pluginId];
  if (!detachedInfo || detachedInfo.label === "__pending__") {
    return false;
  }

  await tauriBridge
    .pluginWindowBroadcastEvent(event, payload ?? {}, "main", pluginId)
    .catch(() => {});

  if (options?.focusIfDetached) {
    await focusDetachedPluginWindow(pluginId);
  }
  return true;
}

/**
 * Reload a plugin whether it currently lives in the main window or in a detached window.
 */
export async function reloadPluginEverywhere(pluginId: string): Promise<void> {
  const entry = pluginRuntime.getPlugin(pluginId);
  const detached = useWorkspaceStore.getState().detachedPlugins[pluginId];
  const displayName = entry?.manifest.name ?? detached?.title ?? pluginId;

  if (detached && isNativeTauriRuntime()) {
    try {
      await tauriBridge.pluginWindowBroadcastEvent(
        "host:plugin-window-reload",
        { pluginId },
        "main",
        pluginId
      );
      useWorkspaceStore.getState().addToast(
        translate(getCurrentLocale(), "titlebar.tabMenu.reloadedToast", {
          name: displayName,
        }),
        "success"
      );
    } catch (err) {
      useWorkspaceStore.getState().addToast(
        translate(getCurrentLocale(), "titlebar.tabMenu.reloadFailedToast", {
          name: displayName,
          message: extractErrorDetail(err),
        }),
        "error"
      );
    }
    return;
  }

  try {
    await usePluginStore.getState().reloadPlugin(pluginId);
    useWorkspaceStore.getState().addToast(
      translate(getCurrentLocale(), "titlebar.tabMenu.reloadedToast", {
        name: displayName,
      }),
      "success"
    );
  } catch (err) {
    useWorkspaceStore.getState().addToast(
      translate(getCurrentLocale(), "titlebar.tabMenu.reloadFailedToast", {
        name: displayName,
        message: extractErrorDetail(err),
      }),
      "error"
    );
  }
}
