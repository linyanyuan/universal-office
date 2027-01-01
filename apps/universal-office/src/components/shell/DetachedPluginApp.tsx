import { useCallback, useEffect, useRef, useState } from "react";
import type {
  Disposable,
  HostContext,
  OpenAiSidebarOptions,
  PluginManifest,
  PluginModule,
} from "@uoffice/plugin-sdk";
import {
  AlertTriangle,
  Copy,
  CornerDownLeft,
  Loader2,
  Minus,
  Pin,
  PinOff,
  RotateCw,
  Square,
  X,
} from "lucide-react";
import { ConfirmModal } from "@/components/shell/ConfirmModal";
import { PluginErrorBoundary } from "@/components/shell/PluginErrorBoundary";
import { PluginIcon } from "@/components/shell/PluginIcon";
import { ThemeArtworkHost } from "@/components/shell/ThemeArtworkHost";
import { ToastHost } from "@/components/shell/ToastHost";
import { useT } from "@/i18n";
import { agentRuntime } from "@/runtime/agentRuntime";
import { createHostContext } from "@/runtime/hostContextFactory";
import { BUNDLED_PLUGIN_CATALOG, pluginRuntime } from "@/runtime/pluginRuntime";
import {
  getAllShortcutDescriptors,
  matchesShortcut,
  resolveEffectiveShortcut,
  type ShortcutDescriptor,
} from "@/runtime/shortcutRegistry";
import { resolveUpluginUrl } from "@/runtime/upluginUrl";
import {
  ensureCompatAuth,
  listenHostEvent,
} from "@/services/compatTransport";
import {
  isCompatShellRuntime,
  isNativeTauriRuntime,
  isTauriRuntime,
  tauriBridge,
  type PluginWindowMeta,
} from "@/services/tauriBridge";
import { useAiStore } from "@/stores/aiStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

const PREFS_MIRROR_LS_KEY = "uoffice:preferences_mirror_v1";
const SELECTED_MODEL_LS_KEY = "uoffice:selected_model_v1";

interface ResolvedDetachedPlugin {
  manifest: PluginManifest;
  module: PluginModule;
  isBundled: boolean;
}

async function resolvePluginForWindow(
  pluginId: string,
  cacheBust: boolean
): Promise<ResolvedDetachedPlugin | null> {
  const bundled = BUNDLED_PLUGIN_CATALOG[pluginId];
  if (bundled) {
    return {
      manifest: bundled.manifest,
      module: bundled.module,
      isBundled: true,
    };
  }

  const [devMounts, installedPlugins] = await Promise.all([
    tauriBridge.pluginDevListMounts().catch(() => []),
    tauriBridge.pluginList().catch(() => []),
  ]);

  const devMatch = devMounts.find((d) => d.pluginId === pluginId);
  const recMatch = installedPlugins.find((p) => p.pluginId === pluginId);
  if (!devMatch && !recMatch) {
    return null;
  }

  let baseManifest: PluginManifest;
  if (devMatch) {
    if (cacheBust && isTauriRuntime()) {
      const refreshed = await tauriBridge
        .pluginDevRefreshManifest(pluginId)
        .catch(() => devMatch);
      baseManifest = (refreshed.manifest ?? devMatch.manifest) as PluginManifest;
    } else {
      baseManifest = devMatch.manifest as PluginManifest;
    }
  } else {
    baseManifest = recMatch!.manifest as PluginManifest;
  }

  // Strictly respect user-approved permissions for installed external plugins;
  // dev mounts use manifest permissions directly.
  const scopedManifest: PluginManifest = {
    ...baseManifest,
    permissions: devMatch
      ? Array.isArray(baseManifest.permissions)
        ? baseManifest.permissions
        : []
      : Array.isArray(recMatch?.grantedPermissions)
      ? recMatch.grantedPermissions
      : [],
  };

  const mod = await pluginRuntime.loadExternalPluginModule(
    scopedManifest,
    cacheBust
  );
  return {
    manifest: scopedManifest,
    module: mod,
    isBundled: false,
  };
}

async function injectDeclaredFonts(
  manifest: PluginManifest,
  loadedFonts: Set<string>
): Promise<void> {
  if (typeof document === "undefined" || typeof FontFace === "undefined") return;
  const fonts = manifest.contributes?.fonts ?? [];
  for (const font of fonts) {
    const key = `${manifest.id}:${font.family}:${font.src}`;
    if (loadedFonts.has(key)) continue;
    loadedFonts.add(key);
    try {
      const clean = font.src.replace(/^\/+/, "");
      const url = /^(https?:|uplugin:|data:|blob:)/i.test(clean)
        ? clean
        : isTauriRuntime()
        ? resolveUpluginUrl(manifest.id, clean)
        : `/plugins/${manifest.id}/${clean}`;
      const face = new FontFace(font.family, `url("${url}")`, {
        weight: font.weight ?? "400",
      });
      const loaded = await face.load();
      document.fonts.add(loaded);
    } catch {
      // Ignore font load errors
    }
  }
}

function injectExternalStyle(
  manifest: PluginManifest,
  track: (d: Disposable) => Disposable
): void {
  const relStyle = manifest.entry?.style?.trim();
  if (typeof document === "undefined" || !relStyle || !isTauriRuntime()) return;
  const clean = relStyle.replace(/^\/+/, "");
  const href = /^(https?:|uplugin:|data:|blob:)/i.test(clean)
    ? clean
    : resolveUpluginUrl(manifest.id, clean);
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.dataset.pluginId = manifest.id;
  link.href = `${href}${href.includes("?") ? "&" : "?"}_v=${Date.now()}`;
  document.head.appendChild(link);
  track({
    dispose: () => {
      link.remove();
    },
  });
}

function DetachedTitleBar({
  label,
  pluginId,
  title,
  icon,
  alwaysOnTop,
  maximized,
  reloading,
  onReload,
  onToggleAlwaysOnTop,
  onDockBack,
  onMinimize,
  onToggleMaximize,
  onClose,
}: {
  label: string;
  pluginId: string;
  title: string;
  icon: string;
  alwaysOnTop: boolean;
  maximized: boolean;
  reloading: boolean;
  onReload: () => void;
  onToggleAlwaysOnTop: () => void;
  onDockBack: () => void;
  onMinimize: () => void;
  onToggleMaximize: () => void;
  onClose: () => void;
}) {
  const { t } = useT();
  const showNativeWindowControls = isNativeTauriRuntime();
  void label;

  return (
    <header
      data-tauri-drag-region
      className="h-[40px] shrink-0 flex items-center justify-between px-2.5 border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container/75 dark:bg-dark-surface-container-lowest select-none"
    >
      {/* Left: Plugin Icon + Title */}
      <div
        data-tauri-drag-region
        className="flex items-center gap-2 min-w-0 flex-1 pr-2"
      >
        <PluginIcon
          name={icon}
          pluginId={pluginId || undefined}
          className="w-4 h-4 shrink-0 text-office-blue dark:text-dark-primary pointer-events-none"
        />
        <span
          data-tauri-drag-region
          className="font-headline text-label-lg font-medium text-light-on-surface dark:text-dark-on-surface truncate"
        >
          {title}
        </span>
      </div>

      {/* Right: Actions + Window Controls */}
      <div className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={onReload}
          disabled={reloading}
          title={t("detachedWindow.reloadApp")}
          aria-label={t("detachedWindow.reloadApp")}
          className="w-7 h-7 flex items-center justify-center rounded-[6px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/[0.05] dark:hover:bg-white/[0.08] hover:text-light-on-surface dark:hover:text-dark-on-surface disabled:opacity-50 transition-colors"
        >
          <RotateCw className={`w-3.5 h-3.5 ${reloading ? "animate-spin" : ""}`} />
        </button>

        {showNativeWindowControls && (
          <button
            type="button"
            onClick={onToggleAlwaysOnTop}
            title={
              alwaysOnTop
                ? t("detachedWindow.cancelAlwaysOnTop")
                : t("detachedWindow.alwaysOnTop")
            }
            aria-label={
              alwaysOnTop
                ? t("detachedWindow.cancelAlwaysOnTop")
                : t("detachedWindow.alwaysOnTop")
            }
            className={`w-7 h-7 flex items-center justify-center rounded-[6px] transition-colors ${
              alwaysOnTop
                ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary ring-1 ring-inset ring-office-blue/25 dark:ring-dark-primary/35"
                : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/[0.05] dark:hover:bg-white/[0.08] hover:text-light-on-surface dark:hover:text-dark-on-surface"
            }`}
          >
            {alwaysOnTop ? (
              <PinOff className="w-3.5 h-3.5" />
            ) : (
              <Pin className="w-3.5 h-3.5" />
            )}
          </button>
        )}

        <button
          type="button"
          onClick={onDockBack}
          title={t("detachedWindow.dockBack")}
          aria-label={t("detachedWindow.dockBack")}
          className="h-7 px-2.5 rounded-[6px] inline-flex items-center gap-1.5 text-label-sm whitespace-nowrap shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/[0.05] dark:hover:bg-white/[0.08] hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
        >
          <CornerDownLeft className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden sm:inline">{t("detachedWindow.dockBack")}</span>
        </button>

        {showNativeWindowControls && (
          <>
            <div className="h-4 w-px bg-light-outline-variant dark:bg-dark-outline-variant mx-0.5 shrink-0" />

            <div className="flex items-center gap-0.5 shrink-0">
              <button
                type="button"
                onClick={onMinimize}
                title={t("titlebar.minimize")}
                aria-label={t("titlebar.minimize")}
                className="w-7 h-7 flex items-center justify-center rounded-[6px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
              >
                <Minus className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={onToggleMaximize}
                title={maximized ? t("titlebar.restore") : t("titlebar.maximize")}
                aria-label={maximized ? t("titlebar.restore") : t("titlebar.maximize")}
                className="w-7 h-7 flex items-center justify-center rounded-[6px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition-colors"
              >
                {maximized ? (
                  <Copy className="w-3 h-3" />
                ) : (
                  <Square className="w-3 h-3" />
                )}
              </button>
              <button
                type="button"
                onClick={onClose}
                title={t("titlebar.closeWindow")}
                aria-label={t("titlebar.closeWindow")}
                className="w-7 h-7 flex items-center justify-center rounded-[6px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-error hover:text-white transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </>
        )}
      </div>
    </header>
  );
}

export function DetachedPluginApp() {
  const { t } = useT();
  const searchParams =
    typeof window !== "undefined"
      ? new URLSearchParams(window.location.search)
      : null;
  const label = searchParams?.get("label")?.trim() ?? "";
  const queryPluginId = searchParams?.get("pluginId")?.trim() ?? "";

  const [meta, setMeta] = useState<PluginWindowMeta | null>(null);
  const [manifest, setManifest] = useState<PluginManifest | null>(null);
  const [pluginMod, setPluginMod] = useState<PluginModule | null>(null);
  const [hostCtx, setHostCtx] = useState<HostContext | null>(null);
  const [activeViewId, setActiveViewId] = useState<string>("");
  const [viewParams, setViewParams] = useState<Record<string, unknown> | undefined>(
    undefined
  );
  const [windowTitle, setWindowTitle] = useState<string>(queryPluginId || "Universal Office");
  const [windowIcon, setWindowIcon] = useState<string>("puzzle");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [reloading, setReloading] = useState<boolean>(false);
  const [reloadKey, setReloadKey] = useState<number>(0);
  const [alwaysOnTop, setAlwaysOnTop] = useState<boolean>(false);
  const [maximized, setMaximized] = useState<boolean>(false);

  const metaRef = useRef<PluginWindowMeta | null>(null);
  const activeModRef = useRef<PluginModule | null>(null);
  const disposablesRef = useRef<Disposable[]>([]);
  const commandsRef = useRef<
    Map<
      string,
      { fullId: string; id: string; handler: () => void | Promise<void> }
    >
  >(new Map());
  const localListenersRef = useRef<Map<string, Set<(payload: unknown) => void>>>(
    new Map()
  );
  const loadedFontsRef = useRef<Set<string>>(new Set());
  const closingRef = useRef<boolean>(false);
  const pendingDockBackRef = useRef<boolean>(false);
  const reloadingRef = useRef<boolean>(false);
  const reloadingPromiseRef = useRef<Promise<void> | null>(null);
  const reloadCancelledRef = useRef<boolean>(false);
  const keybindings = useSettingsStore((s) => s.preferences.keybindings);

  const emitLocal = useCallback((event: string, payload?: unknown) => {
    const set = localListenersRef.current.get(event);
    if (!set) return;
    set.forEach((fn) => {
      try {
        fn(payload);
      } catch (err) {
        console.error(`[DetachedPluginApp] event "${event}" listener error:`, err);
      }
    });
  }, []);

  const disposePluginResources = useCallback(async () => {
    const mod = activeModRef.current;
    activeModRef.current = null;
    commandsRef.current.clear();
    if (mod?.deactivate) {
      try {
        await Promise.race([
          Promise.resolve(mod.deactivate()).catch(() => {}),
          new Promise<void>((resolve) => window.setTimeout(resolve, 1500)),
        ]);
      } catch {
        // Ignore deactivate errors during cleanup
      }
    }
    const items = disposablesRef.current.splice(0, disposablesRef.current.length);
    for (const d of items) {
      try {
        d.dispose();
      } catch {
        // Ignore disposal errors
      }
    }
  }, []);

  const handleGracefulClose = useCallback(
    async (dockBack: boolean) => {
      if (closingRef.current) return;
      closingRef.current = true;
      pendingDockBackRef.current = dockBack;
      reloadCancelledRef.current = true;
      let closed = false;
      try {
        if (reloadingPromiseRef.current) {
          await Promise.race([
            reloadingPromiseRef.current.catch(() => {}),
            new Promise<void>((resolve) => window.setTimeout(resolve, 800)),
          ]);
        }
        await disposePluginResources();
        // Brief settle delay so fire-and-forget flushPersistence() IPC calls finish in SQLite
        await new Promise<void>((resolve) => window.setTimeout(resolve, 80));
      } finally {
        const targetPluginId = metaRef.current?.pluginId ?? queryPluginId;
        if (targetPluginId && isTauriRuntime()) {
          closed = await tauriBridge
            .pluginWindowClose(targetPluginId, dockBack)
            .catch(() => false);
        }
        if (!closed && isCompatShellRuntime() && typeof window !== "undefined") {
          window.close();
        }
        if (!closed) {
          closingRef.current = false;
        }
      }
    },
    [disposePluginResources, queryPluginId]
  );

  const activateResolvedPlugin = useCallback(
    async (
      fetchedMeta: PluginWindowMeta,
      cacheBust: boolean,
      isCancelled: () => boolean
    ): Promise<boolean> => {
      const resolved = await resolvePluginForWindow(fetchedMeta.pluginId, cacheBust);
      if (isCancelled()) return false;
      if (!resolved) {
        setError(
          t("detachedWindow.missingPlugin", { pluginId: fetchedMeta.pluginId })
        );
        return false;
      }

      const { manifest: scopedManifest, module: mod, isBundled } = resolved;
      const localDisposables: Disposable[] = [];
      const localCommands = new Map<
        string,
        { fullId: string; id: string; handler: () => void | Promise<void> }
      >();
      let committed = false;

      const localTrack = (d: Disposable): Disposable => {
        localDisposables.push(d);
        return d;
      };

      const cleanupLocal = (modToDeactivate?: PluginModule) => {
        if (modToDeactivate?.deactivate) {
          void Promise.resolve(modToDeactivate.deactivate()).catch(() => {});
        }
        for (const d of localDisposables.splice(0, localDisposables.length)) {
          try {
            d.dispose();
          } catch {
            // Ignore disposal errors
          }
        }
        localCommands.clear();
      };

      await injectDeclaredFonts(scopedManifest, loadedFontsRef.current);
      if (isCancelled()) return false;

      if (!isBundled) {
        injectExternalStyle(scopedManifest, localTrack);
      }

      const ctx = createHostContext(
        scopedManifest,
        {
          getTheme: () => useSettingsStore.getState().theme,
          onThemeChange: (cb) => useSettingsStore.getState().subscribeTheme(cb),
          getLocale: () => useSettingsStore.getState().resolvedLocale,
          onLocaleChange: (cb) => useSettingsStore.getState().subscribeLocale(cb),
          toast: (message, variant) =>
            useWorkspaceStore.getState().addToast(message, variant),
          confirm: (options) =>
            useWorkspaceStore.getState().requestConfirm(options),
          openAiSidebar: (prompt?: string, options?: OpenAiSidebarOptions) => {
            void tauriBridge
              .pluginWindowBroadcastEvent(
                "host:plugin-window-open-ai",
                { prompt, options, pluginId: fetchedMeta.pluginId },
                label,
                fetchedMeta.pluginId
              )
              .catch(() => {});
          },
          openView: (targetPluginId, nextViewId, nextParams) => {
            if (targetPluginId === fetchedMeta.pluginId) {
              if (nextViewId) setActiveViewId(nextViewId);
              if (nextParams !== undefined) setViewParams(nextParams);
              return;
            }
            void tauriBridge
              .pluginWindowBroadcastEvent(
                "host:plugin-window-open-view",
                {
                  pluginId: targetPluginId,
                  viewId: nextViewId,
                  params: nextParams,
                },
                label,
                targetPluginId
              )
              .catch(() => {});
          },
          registerCommand: (cmdPluginId, id, handler) => {
            const fullId = id.startsWith(`${cmdPluginId}.`)
              ? id
              : `${cmdPluginId}.${id}`;
            const record = { fullId, id, handler };
            localCommands.set(fullId, record);
            if (committed) {
              commandsRef.current.set(fullId, record);
            }
            return {
              dispose: () => {
                if (localCommands.get(fullId) === record) {
                  localCommands.delete(fullId);
                }
                if (commandsRef.current.get(fullId) === record) {
                  commandsRef.current.delete(fullId);
                }
              },
            };
          },
          registerTool: () => ({ dispose() {} }),
          registerContextProvider: () => ({ dispose() {} }),
          registerSkill: () => ({ dispose() {} }),
          inlineGenerate: (_pluginId, request) =>
            agentRuntime.inlineGenerate(request),
          emitEvent: (event, payload) => emitLocal(event, payload),
          onEvent: (event, listener) => {
            let set = localListenersRef.current.get(event);
            if (!set) {
              set = new Set();
              localListenersRef.current.set(event, set);
            }
            set.add(listener);
            return {
              dispose: () => {
                set?.delete(listener);
              },
            };
          },
          callCrossPlugin: async () => {
            throw new Error(
              "Cross-plugin RPC is only available in the main workspace window."
            );
          },
          exposeCrossPlugin: () => ({ dispose() {} }),
        },
        localTrack,
        { windowLabel: label }
      );

      if (typeof mod.activate === "function") {
        try {
          await mod.activate(ctx);
        } catch (err) {
          cleanupLocal();
          throw err;
        }
      }

      if (isCancelled()) {
        cleanupLocal(mod);
        return false;
      }

      const firstManifestView = scopedManifest.contributes?.views?.[0];
      const fallbackModuleViewId = Object.keys(mod.views ?? {})[0] ?? "";
      const resolvedViewId =
        (fetchedMeta.viewId && mod.views?.[fetchedMeta.viewId]
          ? fetchedMeta.viewId
          : undefined) ??
        (firstManifestView?.id && mod.views?.[firstManifestView.id]
          ? firstManifestView.id
          : undefined) ??
        fallbackModuleViewId;

      if (!resolvedViewId || !mod.views?.[resolvedViewId]) {
        cleanupLocal(mod);
        if (!isCancelled()) {
          setError(
            t("detachedWindow.missingView", {
              viewId: fetchedMeta.viewId || firstManifestView?.id || "(default)",
            })
          );
        }
        return false;
      }

      const resolvedTitle =
        fetchedMeta.title?.trim() ||
        scopedManifest.name ||
        fetchedMeta.pluginId;
      const resolvedIcon =
        fetchedMeta.icon?.trim() || firstManifestView?.icon || "puzzle";

      committed = true;
      activeModRef.current = mod;
      disposablesRef.current.push(...localDisposables);
      commandsRef.current = new Map(localCommands);

      document.title = resolvedTitle;
      setManifest(scopedManifest);
      setPluginMod(mod);
      setHostCtx(ctx);
      setActiveViewId(resolvedViewId);
      setWindowTitle(resolvedTitle);
      setWindowIcon(resolvedIcon);
      setError(null);

      emitLocal("host:active-view-changed", {
        activeView: "plugin",
        activePluginId: fetchedMeta.pluginId,
        activeTabId: fetchedMeta.label,
      });
      return true;
    },
    [emitLocal, label, t]
  );

  const handleReload = useCallback(async () => {
    const currentMeta = metaRef.current;
    if (!currentMeta || reloadingRef.current || closingRef.current) return;
    reloadCancelledRef.current = false;
    reloadingRef.current = true;
    setReloading(true);
    const runReload = (async () => {
      try {
        await disposePluginResources();
        if (reloadCancelledRef.current || closingRef.current) return;
        await new Promise<void>((resolve) => window.setTimeout(resolve, 60));
        if (reloadCancelledRef.current || closingRef.current) return;
        const ok = await activateResolvedPlugin(
          currentMeta,
          true,
          () => reloadCancelledRef.current || closingRef.current
        );
        if (ok && !reloadCancelledRef.current && !closingRef.current) {
          emitLocal("sync:completed", {
            changedPluginIds: [currentMeta.pluginId],
            localChanged: true,
          });
          emitLocal("host:sync-reloaded", { pluginId: currentMeta.pluginId });
          setReloadKey((k) => k + 1);
        }
      } catch (err) {
        if (!reloadCancelledRef.current && !closingRef.current) {
          setError(err instanceof Error ? err.message : String(err));
        }
      } finally {
        reloadingPromiseRef.current = null;
        reloadingRef.current = false;
        setReloading(false);
      }
    })();
    reloadingPromiseRef.current = runReload;
    await runReload;
  }, [activateResolvedPlugin, disposePluginResources, emitLocal]);

  // Zero-flash reveal once first frame paints
  useEffect(() => {
    if (!isNativeTauriRuntime() || !label) return;
    let revealed = false;
    let raf1 = 0;
    let raf2 = 0;
    let fallbackTimer: number | null = null;

    const reveal = () => {
      if (revealed) return;
      revealed = true;
      if (fallbackTimer !== null) {
        window.clearTimeout(fallbackTimer);
        fallbackTimer = null;
      }
      if (!document.documentElement.hasAttribute("data-uo-has-artwork")) {
        document.documentElement.style.backgroundColor = "";
      }
      void tauriBridge.pluginWindowShow(label).catch(() => {});
    };

    raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        reveal();
      });
    });
    fallbackTimer = window.setTimeout(reveal, 350);

    return () => {
      if (raf1) window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
      if (fallbackTimer !== null) window.clearTimeout(fallbackTimer);
    };
  }, [label]);

  // Sync live theme / palette / accent / custom theme / fonts / locale / AI model with main window
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === PREFS_MIRROR_LS_KEY) {
        useSettingsStore.getState().syncFromMirror();
      } else if (e.key === SELECTED_MODEL_LS_KEY) {
        const nextVal =
          typeof e.newValue === "string" && e.newValue.includes("::")
            ? e.newValue
            : "";
        useAiStore.setState({ selectedModelValue: nextVal });
      }
    };
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  // Dispatch plugin command keyboard shortcuts inside the detached window
  useEffect(() => {
    const bindings = keybindings ?? {};
    const findRegisteredCommand = (commandId: string) => {
      const exact = commandsRef.current.get(commandId);
      if (exact) return exact;
      for (const cmd of commandsRef.current.values()) {
        if (cmd.id === commandId || cmd.fullId === commandId) {
          return cmd;
        }
      }
      return undefined;
    };

    const buildCandidateDescriptors = (): ShortcutDescriptor[] => {
      const seen = new Set<string>();
      const result: ShortcutDescriptor[] = [];

      const manifestCommands = manifest?.contributes?.commands ?? [];
      for (const cmd of manifestCommands) {
        if (!cmd.id || seen.has(cmd.id)) continue;
        seen.add(cmd.id);
        result.push({
          id: cmd.id,
          pluginId: manifest?.id,
          category: "plugin",
          titleZh: cmd.title ?? cmd.id,
          titleEn: cmd.title ?? cmd.id,
          defaultShortcut: cmd.shortcut?.trim() ?? "",
          icon: cmd.icon,
        });
      }

      for (const desc of getAllShortcutDescriptors()) {
        if (seen.has(desc.id) || desc.id.startsWith("host.")) continue;
        seen.add(desc.id);
        result.push(desc);
      }

      for (const cmd of commandsRef.current.values()) {
        if (seen.has(cmd.id) || seen.has(cmd.fullId)) continue;
        seen.add(cmd.id);
        result.push({
          id: cmd.id,
          pluginId: manifest?.id,
          category: "plugin",
          titleZh: cmd.id,
          titleEn: cmd.id,
          defaultShortcut: "",
        });
      }

      return result;
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const hasAnyModifier = e.ctrlKey || e.metaKey || e.altKey;
      const isFunctionKey =
        /^F([1-9]|1[0-2])$/i.test(e.key) || /^F([1-9]|1[0-2])$/i.test(e.code);
      if (document.querySelector('[data-shortcut-recording="true"]')) return;

      const closeTabDesc = getAllShortcutDescriptors().find(
        (d) => d.id === "host.closePluginTab"
      );
      const closeTabCombo = closeTabDesc
        ? resolveEffectiveShortcut(closeTabDesc, bindings)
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

      if (useWorkspaceStore.getState().confirmDialog !== null) {
        if (matchesCloseTabShortcut) {
          e.preventDefault();
        }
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

      const candidates = buildCandidateDescriptors();
      for (const desc of candidates) {
        const registered = findRegisteredCommand(desc.id);
        if (!registered) continue;
        if (isEditableTarget && !hasAnyModifier && !isFunctionKey) continue;
        const effective = resolveEffectiveShortcut(desc, bindings);
        if (!effective || !matchesShortcut(e, effective)) continue;
        e.preventDefault();
        void registered.handler();
        return;
      }

      if (matchesCloseTabShortcut) {
        e.preventDefault();
        if (e.isComposing) return;
        const closeNoteTabCmd = findRegisteredCommand("notes.closeTab");
        if (closeNoteTabCmd) {
          void closeNoteTabCmd.handler();
        }
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [keybindings, manifest]);

  // Refresh AI providers lazily on focus so inlineGenerate picks up newly saved keys/models
  useEffect(() => {
    let lastRefresh = Date.now();
    const onFocus = () => {
      const now = Date.now();
      if (now - lastRefresh < 10_000) return;
      lastRefresh = now;
      void useSettingsStore.getState().loadProviders().catch(() => {});
    };
    window.addEventListener("focus", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
    };
  }, []);

  // Forward KV mutations to main window so debounced cloud sync stays active
  useEffect(() => {
    if (!isTauriRuntime() || !label) return;
    const onKvMutated = (event: Event) => {
      const detail = (
        event as CustomEvent<{ namespace?: string; key?: string } | null>
      ).detail;
      void tauriBridge
        .pluginWindowBroadcastEvent(
          "host:plugin-window-kv-mutated",
          detail ?? {},
          label,
          metaRef.current?.pluginId ?? queryPluginId ?? null
        )
        .catch(() => {});
    };
    window.addEventListener("host:kv-mutated", onKvMutated);
    return () => {
      window.removeEventListener("host:kv-mutated", onKvMutated);
    };
  }, [label, queryPluginId]);

  // Track window maximized state
  useEffect(() => {
    if (!isNativeTauriRuntime()) return;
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

  // Route external http(s) links to OS default browser
  useEffect(() => {
    if (!isTauriRuntime()) return;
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
  }, []);

  // Forward Tauri 2 native file drag-and-drop events to local plugin bus
  useEffect(() => {
    if (!isNativeTauriRuntime()) return;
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
            emitLocal("host:native-file-drag", {
              kind: "enter",
              paths: activePaths,
              x: payload.position.x / dpr,
              y: payload.position.y / dpr,
            });
          } else if (payload.type === "over") {
            emitLocal("host:native-file-drag", {
              kind: "over",
              paths: activePaths,
              x: payload.position.x / dpr,
              y: payload.position.y / dpr,
            });
          } else if (payload.type === "drop") {
            const droppedPaths = payload.paths ?? activePaths;
            activePaths = [];
            emitLocal("host:native-file-drag", {
              kind: "drop",
              paths: droppedPaths,
              x: payload.position.x / dpr,
              y: payload.position.y / dpr,
            });
          } else if (payload.type === "leave") {
            activePaths = [];
            emitLocal("host:native-file-drag", {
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
        console.warn("[DetachedPluginApp] Failed to bind drag-drop listener:", err);
      }
    })();

    return () => {
      disposed = true;
      activePaths = [];
      unlistenFn?.();
    };
  }, [emitLocal]);

  // Graceful close-request hook (intercepts OS close / Alt+F4 to flush deactivate before destroy)
  useEffect(() => {
    if (!isNativeTauriRuntime()) return;
    let disposed = false;
    let unlistenClose: (() => void) | null = null;

    void (async () => {
      try {
        const { getCurrentWindow } = await import("@tauri-apps/api/window");
        if (disposed) return;
        const unlisten = await getCurrentWindow().onCloseRequested(async (event) => {
          if (closingRef.current) return;
          event.preventDefault();
          await handleGracefulClose(pendingDockBackRef.current);
        });
        if (disposed) {
          unlisten();
        } else {
          unlistenClose = unlisten;
        }
      } catch (err) {
        console.warn("[DetachedPluginApp] Failed to bind onCloseRequested:", err);
      }
    })();

    return () => {
      disposed = true;
      unlistenClose?.();
    };
  }, [handleGracefulClose]);

  // Bootstrap settings, metadata, plugin activation & cross-window event listeners
  useEffect(() => {
    if (!label) {
      setError(t("detachedWindow.missingParams"));
      setLoading(false);
      return;
    }

    let disposed = false;
    const unlistenFns: Array<() => void> = [];

    void (async () => {
      try {
        if (isCompatShellRuntime()) {
          await ensureCompatAuth();
        }
        await useSettingsStore.getState().init({ secondaryWindow: true });
        if (disposed) return;

        const fetchedMeta = await tauriBridge.pluginWindowGetMeta(label);
        if (disposed) return;
        if (!fetchedMeta) {
          setError(t("detachedWindow.missingMeta", { label }));
          setLoading(false);
          return;
        }

        metaRef.current = fetchedMeta;
        setMeta(fetchedMeta);
        setViewParams(
          fetchedMeta.params && typeof fetchedMeta.params === "object"
            ? fetchedMeta.params
            : undefined
        );
        if (fetchedMeta.title) {
          setWindowTitle(fetchedMeta.title);
        }
        if (fetchedMeta.icon) {
          setWindowIcon(fetchedMeta.icon);
        }

        const unlistenWindowEvt = await listenHostEvent<{
          event: string;
          payload: unknown;
          sourceWindow: string;
          pluginId?: string | null;
        }>("uoffice:plugin-window-event", (evtPayload) => {
          if (disposed) return;
          const { event, payload, sourceWindow, pluginId: targetPid } = evtPayload;
          if (sourceWindow === label) return;
          if (targetPid && targetPid !== fetchedMeta.pluginId) return;

          if (event === "host:plugin-window-request-dock") {
            if (sourceWindow !== "main") return;
            void handleGracefulClose(true);
            return;
          }
          if (event === "host:plugin-window-reload") {
            if (sourceWindow !== "main") return;
            void handleReload();
            return;
          }
          if (event === "sync:completed") {
            if (sourceWindow !== "main") return;
            emitLocal("sync:completed", payload);
            emitLocal("host:sync-reloaded", payload);
            return;
          }
          if (event === "host:sync-reloaded") {
            if (sourceWindow !== "main") return;
            emitLocal("sync:completed", {
              changedPluginIds: [fetchedMeta.pluginId],
              localChanged: true,
            });
            emitLocal("host:sync-reloaded", payload);
            return;
          }
          if (
            event === "notes:create" ||
            event === "notes:open" ||
            event === "notes:append"
          ) {
            if (sourceWindow !== "main" || targetPid !== fetchedMeta.pluginId) {
              return;
            }
            emitLocal(event, payload);
            return;
          }
          emitLocal(event, payload);
        });
        if (disposed) {
          unlistenWindowEvt();
          return;
        }
        unlistenFns.push(unlistenWindowEvt);

        const unlistenOverlayEvt = await listenHostEvent<{
          event: string;
          payload: unknown;
          sourceWindow: string;
          pluginId?: string | null;
        }>("uoffice:overlay-event", (evtPayload) => {
          if (disposed) return;
          const { event, payload, sourceWindow, pluginId: targetPid } = evtPayload;
          if (sourceWindow === label) return;
          if (targetPid && targetPid !== fetchedMeta.pluginId) return;
          emitLocal(event, payload);
        });
        if (disposed) {
          unlistenOverlayEvt();
          return;
        }
        unlistenFns.push(unlistenOverlayEvt);

        const unlistenOverlayClosed = await listenHostEvent<{
          label: string;
          pluginId: string;
          overlayId: string;
        }>("uoffice:overlay-closed", (evtPayload) => {
          if (disposed) return;
          emitLocal("overlay:closed", evtPayload);
        });
        if (disposed) {
          unlistenOverlayClosed();
          return;
        }
        unlistenFns.push(unlistenOverlayClosed);

        await activateResolvedPlugin(
          fetchedMeta,
          false,
          () => disposed || closingRef.current
        );
        if (!disposed) {
          setLoading(false);
        }
      } catch (err) {
        if (!disposed) {
          setError(err instanceof Error ? err.message : String(err));
          setLoading(false);
        }
      }
    })();

    return () => {
      disposed = true;
      unlistenFns.forEach((fn) => fn());
      void disposePluginResources();
    };
    // Run once on mount for this window label
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [label]);

  const handleToggleAlwaysOnTop = async () => {
    if (!label || !isNativeTauriRuntime()) return;
    const next = !alwaysOnTop;
    const applied = await tauriBridge
      .pluginWindowSetAlwaysOnTop(label, next)
      .catch(() => alwaysOnTop);
    setAlwaysOnTop(applied);
  };

  const handleMinimize = async () => {
    if (!isNativeTauriRuntime()) return;
    try {
      const { getCurrentWindow } = await import("@tauri-apps/api/window");
      await getCurrentWindow().minimize();
    } catch {
      // Ignore
    }
  };

  const handleToggleMaximize = async () => {
    if (!label || !isNativeTauriRuntime()) return;
    const next = await tauriBridge
      .pluginWindowToggleMaximize(label)
      .catch(() => maximized);
    setMaximized(next);
  };

  const PluginComponent =
    pluginMod && activeViewId ? pluginMod.views?.[activeViewId] : undefined;
  const resolvedPluginId = meta?.pluginId ?? queryPluginId;

  return (
    <>
      <ThemeArtworkHost />
      <div className="uo-app-shell relative z-[1] h-full w-full flex flex-col overflow-hidden bg-light-background dark:bg-dark-background text-light-on-background dark:text-dark-on-background">
        <DetachedTitleBar
          label={label}
          pluginId={resolvedPluginId}
          title={windowTitle || manifest?.name || resolvedPluginId || "Universal Office"}
          icon={windowIcon}
          alwaysOnTop={alwaysOnTop}
          maximized={maximized}
          reloading={reloading}
          onReload={() => void handleReload()}
          onToggleAlwaysOnTop={() => void handleToggleAlwaysOnTop()}
          onDockBack={() => void handleGracefulClose(true)}
          onMinimize={() => void handleMinimize()}
          onToggleMaximize={() => void handleToggleMaximize()}
          onClose={() => void handleGracefulClose(false)}
        />

        <main className="flex-1 min-w-0 min-h-0 flex overflow-hidden bg-light-surface dark:bg-dark-surface">
          {loading ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-2 text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <Loader2 className="w-5 h-5 animate-spin text-office-blue" />
              <span>{t("detachedWindow.loading")}</span>
            </div>
          ) : error || !PluginComponent || !hostCtx ? (
            <div className="flex-1 flex flex-col items-center justify-center p-8 bg-light-background dark:bg-dark-background text-center gap-3">
              <div className="w-11 h-11 rounded bg-light-error-container dark:bg-dark-error-container text-light-error dark:text-dark-error flex items-center justify-center">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant max-w-md break-words selectable-text">
                {error ||
                  t("detachedWindow.missingView", {
                    viewId: activeViewId || "(default)",
                  })}
              </p>
              <div className="flex items-center gap-2 mt-1">
                {meta && (
                  <button
                    type="button"
                    onClick={() => void handleReload()}
                    className="h-8 px-3 rounded-sm border border-light-outline-variant dark:border-dark-outline-variant text-label-sm inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:border-office-blue"
                  >
                    <RotateCw className="w-3.5 h-3.5" />
                    <span>{t("detachedWindow.reloadApp")}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void handleGracefulClose(true)}
                  className="h-8 px-4 rounded-sm bg-office-blue text-white text-label-sm font-medium whitespace-nowrap shrink-0 hover:opacity-90"
                >
                  {t("detachedWindow.dockBack")}
                </button>
              </div>
            </div>
          ) : (
            <PluginErrorBoundary
              key={`${resolvedPluginId}:${reloadKey}`}
              pluginId={resolvedPluginId}
            >
              <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden">
                <PluginComponent
                  ctx={hostCtx}
                  layoutMode="desktop"
                  params={viewParams}
                />
              </div>
            </PluginErrorBoundary>
          )}
        </main>
      </div>

      <ToastHost />
      <ConfirmModal />
    </>
  );
}

export default DetachedPluginApp;
