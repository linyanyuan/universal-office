import { detectClientPlatform, isCompatShellRuntime } from "@/services/tauriBridge";

function usesLocalhostUpluginScheme(): boolean {
  if (typeof navigator !== "undefined") {
    const ua = navigator.userAgent;
    if (/android|windows/i.test(ua)) return true;
    if (/macintosh|mac os|linux/i.test(ua)) return false;
  }
  const platform = detectClientPlatform();
  return platform === "android" || platform === "windows";
}

/**
 * Resolve a custom `uplugin://` asset/module URL safely across Tauri 2 WebViews.
 * On Android WebView & Windows WebView2, custom schemes are mapped to
 * `{protocol}//uplugin.localhost/{pluginId}/{relPath}`.
 */
export function resolveUpluginUrl(pluginId: string, relPath: string): string {
  const clean = relPath.replace(/^\/+/, "");
  if (isCompatShellRuntime()) {
    return `/uplugin/${pluginId}/${clean}`;
  }
  if (usesLocalhostUpluginScheme()) {
    const protocol =
      typeof window !== "undefined" && window.location.protocol === "https:"
        ? "https:"
        : "http:";
    return `${protocol}//uplugin.localhost/${pluginId}/${clean}`;
  }
  return `uplugin://${pluginId}/${clean}`;
}
