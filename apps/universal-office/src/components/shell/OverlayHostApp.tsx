import { Component, useEffect, useState, type ErrorInfo, type ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import type { Disposable, HostContext, PluginManifest, PluginModule } from "@uoffice/plugin-sdk";
import { createHostContext } from "@/runtime/hostContextFactory";
import { pluginRuntime } from "@/runtime/pluginRuntime";
import { applyCompiledThemeToDom, sanitizeCompiledThemeVars } from "@/runtime/themeLoader";
import { resolveUpluginUrl } from "@/runtime/upluginUrl";
import { tauriBridge, type OverlayWindowMeta } from "@/services/tauriBridge";

class OverlayErrorBoundary extends Component<
  { onClose?: () => void; isEn: boolean; children: ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error): { error: Error } {
    return { error };
  }

  componentDidCatch(_err: Error, _info: ErrorInfo) {
    // Error is rendered inside the compact transparent fallback pill
  }

  render() {
    if (this.state.error) {
      return (
        <div className="w-screen h-screen bg-transparent flex items-center justify-center p-2">
          <div className="px-3.5 py-2 rounded-xl bg-light-surface/95 dark:bg-dark-surface/95 border border-light-outline-variant dark:border-dark-outline-variant shadow-lg text-[12px] text-light-on-surface dark:text-dark-on-surface flex items-center gap-2">
            <span className="truncate max-w-[300px]">
              {this.state.error.message || (this.props.isEn ? "Overlay render error" : "浮窗渲染异常")}
            </span>
            {this.props.onClose && (
              <button
                type="button"
                onClick={this.props.onClose}
                className="px-2 py-0.5 rounded bg-light-surface-container dark:bg-dark-surface-container text-[11px] shrink-0"
              >
                {this.props.isEn ? "Close" : "关闭"}
              </button>
            )}
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

function resolveMirrorLocale(localePref: unknown): "zh-CN" | "en-US" {
  if (localePref === "en-US" || localePref === "zh-CN") return localePref;
  if (typeof navigator !== "undefined" && typeof navigator.language === "string") {
    return navigator.language.toLowerCase().startsWith("en") ? "en-US" : "zh-CN";
  }
  return "zh-CN";
}

function syncOverlayThemeFromMirror(): { theme: "light" | "dark"; locale: "zh-CN" | "en-US" } {
  let themePref = "system";
  let lightPalette = "paper";
  let accentColor = "blue";
  let keepCustomAccent = false;
  let bootThemeVars = null;
  let locale: "zh-CN" | "en-US" = resolveMirrorLocale("system");

  try {
    const raw = window.localStorage.getItem("uoffice:preferences_mirror_v1");
    if (raw) {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (
        parsed.themePreference === "light" ||
        parsed.themePreference === "dark" ||
        parsed.themePreference === "system"
      ) {
        themePref = parsed.themePreference;
      }
      if (parsed.lightPalette === "eyecare" || parsed.lightPalette === "paper") {
        lightPalette = parsed.lightPalette;
      }
      if (
        parsed.accentColor === "blue" ||
        parsed.accentColor === "emerald" ||
        parsed.accentColor === "indigo" ||
        parsed.accentColor === "amber" ||
        parsed.accentColor === "slate"
      ) {
        accentColor = parsed.accentColor;
      }
      keepCustomAccent = Boolean(parsed.keepCustomAccent);
      locale = resolveMirrorLocale(parsed.locale);
      if (parsed.activeThemeRef && parsed.bootThemeVars) {
        bootThemeVars = sanitizeCompiledThemeVars(parsed.bootThemeVars);
      }
    }
  } catch {
    // ignore
  }

  const isDark =
    themePref === "dark" ||
    (themePref === "system" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-color-scheme: dark)").matches);
  const resolved: "light" | "dark" = isDark ? "dark" : "light";

  const root = document.documentElement;
  root.classList.add("uo-overlay-mode");
  root.classList.toggle("dark", isDark);
  root.setAttribute("data-uo-light-palette", lightPalette);
  root.setAttribute("data-uo-accent", accentColor);
  root.lang = locale;
  root.style.backgroundColor = "transparent";
  applyCompiledThemeToDom(bootThemeVars, resolved, keepCustomAccent);
  return { theme: resolved, locale };
}

export function OverlayHostApp() {
  const [meta, setMeta] = useState<OverlayWindowMeta | null>(null);
  const [params, setParams] = useState<Record<string, unknown>>({});
  const [viewMod, setViewMod] = useState<PluginModule | null>(null);
  const [hostCtx, setHostCtx] = useState<HostContext | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [locale, setLocale] = useState<"zh-CN" | "en-US">(() => syncOverlayThemeFromMirror().locale);

  useEffect(() => {
    const label = new URLSearchParams(window.location.search).get("label")?.trim() ?? "";
    const initial = syncOverlayThemeFromMirror();
    setLocale(initial.locale);
    const isEn = initial.locale === "en-US";
    if (!label) {
      setError(isEn ? "Missing overlay window label parameter" : "缺少浮窗标识参数 (label)");
      return;
    }

    let disposed = false;
    const disposables: Disposable[] = [];
    const track = (d: Disposable): Disposable => {
      disposables.push(d);
      return d;
    };
    const localListeners = new Map<string, Set<(payload: unknown) => void>>();
    const emitLocal = (event: string, payload?: unknown) => {
      const set = localListeners.get(event);
      if (!set) return;
      set.forEach((fn) => {
        try {
          fn(payload);
        } catch {
          // ignore listener errors
        }
      });
    };

    const themeListeners = new Set<(theme: "light" | "dark") => void>();
    const localeListeners = new Set<(next: "zh-CN" | "en-US") => void>();
    const onMirrorChange = () => {
      const next = syncOverlayThemeFromMirror();
      setLocale(next.locale);
      themeListeners.forEach((cb) => cb(next.theme));
      localeListeners.forEach((cb) => cb(next.locale));
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === "uoffice:preferences_mirror_v1") {
        onMirrorChange();
      }
    };
    window.addEventListener("storage", onStorage);
    track({ dispose: () => window.removeEventListener("storage", onStorage) });

    if (typeof window.matchMedia === "function") {
      const mq = window.matchMedia("(prefers-color-scheme: dark)");
      const onMediaChange = () => onMirrorChange();
      if (typeof mq.addEventListener === "function") {
        mq.addEventListener("change", onMediaChange);
        track({ dispose: () => mq.removeEventListener("change", onMediaChange) });
      }
    }

    const unlistenFns: Array<() => void> = [];
    let styleEl: HTMLLinkElement | null = null;
    let activeMod: PluginModule | null = null;

    void (async () => {
      try {
        const fetchedMeta = await tauriBridge.overlayGetMeta(label);
        if (disposed) return;
        if (!fetchedMeta) {
          setError(isEn ? `Overlay metadata not found: ${label}` : `未找到浮窗元数据：${label}`);
          return;
        }
        setMeta(fetchedMeta);
        document.title = fetchedMeta.title || fetchedMeta.overlayId || "Universal Office Overlay";
        setParams(
          fetchedMeta.params && typeof fetchedMeta.params === "object"
            ? fetchedMeta.params
            : {}
        );

        const [devMounts, installedPlugins] = await Promise.all([
          tauriBridge.pluginDevListMounts().catch(() => []),
          tauriBridge.pluginList().catch(() => []),
        ]);
        if (disposed) return;

        const devMatch = devMounts.find((d) => d.pluginId === fetchedMeta.pluginId);
        const recMatch = installedPlugins.find((p) => p.pluginId === fetchedMeta.pluginId);
        const manifest = (devMatch?.manifest ?? recMatch?.manifest) as PluginManifest | undefined;
        if (!manifest) {
          setError(
            isEn
              ? `Plugin manifest not found: ${fetchedMeta.pluginId}`
              : `未找到插件清单：${fetchedMeta.pluginId}`
          );
          return;
        }

        const relStyle = manifest.entry?.style?.trim();
        if (relStyle) {
          const cleanStyle = relStyle.replace(/^\/+/, "");
          styleEl = document.createElement("link");
          styleEl.rel = "stylesheet";
          styleEl.dataset.pluginId = manifest.id;
          styleEl.href = `${resolveUpluginUrl(manifest.id, cleanStyle)}?t=${Date.now()}`;
          document.head.appendChild(styleEl);
        }

        const unlistenEvt = await listen<{
          event: string;
          payload: unknown;
          sourceWindow: string;
          pluginId?: string | null;
        }>("uoffice:overlay-event", (evt) => {
          if (evt.payload.sourceWindow === label) return;
          if (evt.payload.pluginId && evt.payload.pluginId !== manifest.id) return;
          emitLocal(evt.payload.event, evt.payload.payload);
        });
        if (disposed) {
          unlistenEvt();
          return;
        }
        unlistenFns.push(unlistenEvt);

        const unlistenParams = await listen<{
          label: string;
          params: Record<string, unknown>;
        }>("uoffice:overlay-params-updated", (evt) => {
          if (evt.payload.label !== label) return;
          setParams(evt.payload.params ?? {});
        });
        if (disposed) {
          unlistenParams();
          return;
        }
        unlistenFns.push(unlistenParams);

        // Only grant user-approved permissions from SQLite (never fall back to unapproved manifest permissions)
        const scopedManifest: PluginManifest = {
          ...manifest,
          permissions: devMatch
            ? manifest.permissions ?? []
            : recMatch
            ? recMatch.grantedPermissions ?? []
            : [],
        };

        const ctx = createHostContext(
          scopedManifest,
          {
            getTheme: () => (document.documentElement.classList.contains("dark") ? "dark" : "light"),
            onThemeChange: (cb) => {
              themeListeners.add(cb);
              return { dispose: () => themeListeners.delete(cb) };
            },
            getLocale: () => (document.documentElement.lang === "en-US" ? "en-US" : "zh-CN"),
            onLocaleChange: (cb) => {
              localeListeners.add(cb);
              return { dispose: () => localeListeners.delete(cb) };
            },
            toast: (msg) => {
              void tauriBridge.overlayBroadcastEvent(
                "host:overlay-toast",
                { message: msg, pluginId: manifest.id },
                label
              );
            },
            confirm: async () => false,
            openAiSidebar: (prompt) => {
              void tauriBridge.overlayBroadcastEvent(
                "host:overlay-open-ai",
                { prompt, pluginId: manifest.id },
                label
              );
            },
            openView: (targetPluginId, viewId, viewParams) => {
              void tauriBridge.overlayBroadcastEvent(
                "host:overlay-open-view",
                { pluginId: targetPluginId, viewId, params: viewParams },
                label
              );
            },
            registerCommand: () => ({ dispose() {} }),
            registerTool: () => ({ dispose() {} }),
            registerContextProvider: () => ({ dispose() {} }),
            registerSkill: () => ({ dispose() {} }),
            inlineGenerate: async () => {
              throw new Error("Inline AI is only available in the main workspace window.");
            },
            emitEvent: (event, payload) => emitLocal(event, payload),
            onEvent: (event, listener) => {
              let set = localListeners.get(event);
              if (!set) {
                set = new Set();
                localListeners.set(event, set);
              }
              set.add(listener);
              return { dispose: () => set?.delete(listener) };
            },
            callCrossPlugin: async () => {
              throw new Error("Cross-plugin RPC is only available in the main workspace window.");
            },
            exposeCrossPlugin: () => ({ dispose() {} }),
          },
          track,
          { windowLabel: label }
        );

        const mod = await pluginRuntime.loadExternalPluginModule(scopedManifest, true);
        if (disposed) return;

        activeMod = mod;
        if (typeof mod.activate === "function") {
          await mod.activate(ctx);
        }
        if (disposed) {
          await mod.deactivate?.();
          return;
        }

        const targetView = mod.views?.[fetchedMeta.viewId];
        if (!targetView) {
          setError(
            isEn
              ? `Plugin "${manifest.id}" does not export overlay view "${fetchedMeta.viewId}"`
              : `插件 "${manifest.id}" 未导出浮窗视图 "${fetchedMeta.viewId}"`
          );
          return;
        }

        setHostCtx(ctx);
        setViewMod(mod);
      } catch (err) {
        if (!disposed) {
          setError(err instanceof Error ? err.message : String(err));
        }
      }
    })();

    return () => {
      disposed = true;
      unlistenFns.forEach((fn) => fn());
      disposables.forEach((d) => {
        try {
          d.dispose();
        } catch {
          // ignore
        }
      });
      styleEl?.remove();
      void activeMod?.deactivate?.();
    };
  }, []);

  const isEn = locale === "en-US";
  const closeSelf = meta
    ? () => void tauriBridge.overlayClose(meta.pluginId, meta.overlayId)
    : undefined;

  if (error) {
    return (
      <div className="w-screen h-screen bg-transparent flex items-center justify-center p-2">
        <div className="px-3.5 py-2 rounded-xl bg-light-surface/95 dark:bg-dark-surface/95 border border-light-outline-variant dark:border-dark-outline-variant shadow-lg text-[12px] text-light-on-surface dark:text-dark-on-surface flex items-center gap-2">
          <span className="truncate max-w-[300px]">{error}</span>
          {closeSelf && (
            <button
              type="button"
              onClick={closeSelf}
              className="px-2 py-0.5 rounded bg-light-surface-container dark:bg-dark-surface-container text-[11px] shrink-0"
            >
              {isEn ? "Close" : "关闭"}
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!meta || !viewMod || !hostCtx) {
    return <div className="w-screen h-screen bg-transparent" />;
  }

  const OverlayView = viewMod.views?.[meta.viewId];
  if (!OverlayView) {
    return (
      <div className="w-screen h-screen bg-transparent flex items-center justify-center p-2">
        <div className="px-3.5 py-2 rounded-xl bg-light-surface/95 dark:bg-dark-surface/95 border border-light-outline-variant dark:border-dark-outline-variant shadow-lg text-[12px] text-light-on-surface dark:text-dark-on-surface flex items-center gap-2">
          <span className="truncate max-w-[300px]">
            {isEn ? `Missing view: ${meta.viewId}` : `未找到浮窗视图：${meta.viewId}`}
          </span>
          {closeSelf && (
            <button
              type="button"
              onClick={closeSelf}
              className="px-2 py-0.5 rounded bg-light-surface-container dark:bg-dark-surface-container text-[11px] shrink-0"
            >
              {isEn ? "Close" : "关闭"}
            </button>
          )}
        </div>
      </div>
    );
  }

  return (
    <OverlayErrorBoundary onClose={closeSelf} isEn={isEn}>
      <div className="w-screen h-screen bg-transparent overflow-hidden">
        <OverlayView ctx={hostCtx} layoutMode="desktop" params={params} />
      </div>
    </OverlayErrorBoundary>
  );
}
