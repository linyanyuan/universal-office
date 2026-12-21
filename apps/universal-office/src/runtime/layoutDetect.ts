import type { LayoutMode } from "@uoffice/plugin-sdk";

/**
 * Pure platform & layout detection helpers (zero store/bridge imports to avoid circular deps).
 */
export function detectIsAndroid(platformOverride?: string | null): boolean {
  if (platformOverride === "android") return true;
  if (typeof navigator !== "undefined" && /android/i.test(navigator.userAgent)) {
    return true;
  }
  return false;
}

export function detectLayoutMode(platformOverride?: string | null): LayoutMode {
  if (typeof window === "undefined") return "desktop";
  try {
    const params = new URLSearchParams(window.location.search);
    const forced = params.get("layout");
    if (forced === "mobile") return "mobile";
    if (forced === "desktop") return "desktop";
  } catch {
    // Ignore malformed query string
  }

  const isAndroid = detectIsAndroid(platformOverride);
  const threshold = isAndroid ? 1024 : 768;
  return window.innerWidth < threshold ? "mobile" : "desktop";
}

export function detectIsMobileLayout(platformOverride?: string | null): boolean {
  return detectLayoutMode(platformOverride) === "mobile";
}
