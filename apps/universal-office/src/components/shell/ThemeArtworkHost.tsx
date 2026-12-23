import { useMemo, type CSSProperties } from "react";
import type {
  ThemeArtworkDecorationSlot,
  ThemeArtworkFit,
} from "@uoffice/plugin-sdk";
import { isSafeThemeAssetPath } from "@/runtime/themeLoader";
import { resolveUpluginUrl } from "@/runtime/upluginUrl";
import { useSettingsStore } from "@/stores/settingsStore";

interface ResolvedDecoration {
  slot: ThemeArtworkDecorationSlot;
  url: string;
  widthPx: number;
  opacity: number;
  offsetX: number;
  offsetY: number;
}

interface ResolvedThemeArtwork {
  backgroundUrl?: string;
  backgroundFit: ThemeArtworkFit;
  backgroundOpacity: number;
  decorations: ResolvedDecoration[];
}

function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function isSafePreviewUrl(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  return (
    lower.startsWith("blob:") ||
    lower.startsWith("data:image/") ||
    lower.startsWith("uplugin://") ||
    lower.startsWith("http://uplugin.localhost/") ||
    lower.startsWith("https://uplugin.localhost/") ||
    trimmed.startsWith("/")
  );
}

function isOverlayWindowRoot(): boolean {
  return (
    typeof document !== "undefined" &&
    document.documentElement.classList.contains("uo-overlay-mode")
  );
}

function useResolvedThemeArtwork(): ResolvedThemeArtwork | null {
  const theme = useSettingsStore((s) => s.theme);
  const activeThemeRef = useSettingsStore((s) => s.preferences.activeThemeRef);
  const showThemeArtwork = useSettingsStore((s) => s.preferences.showThemeArtwork);
  const bootThemeArtwork = useSettingsStore((s) => s.preferences.bootThemeArtwork);
  const previewArtworkOverride = useSettingsStore((s) => s.previewArtworkOverride);

  return useMemo(() => {
    if (isOverlayWindowRoot()) return null;

    if (previewArtworkOverride) {
      const bgUrl = isSafePreviewUrl(previewArtworkOverride.backgroundUrl)
        ? previewArtworkOverride.backgroundUrl.trim()
        : undefined;
      const fit: ThemeArtworkFit =
        previewArtworkOverride.backgroundFit === "contain" ||
        previewArtworkOverride.backgroundFit === "tile"
          ? previewArtworkOverride.backgroundFit
          : "cover";
      const bgOpacity =
        typeof previewArtworkOverride.backgroundOpacity === "number" &&
        Number.isFinite(previewArtworkOverride.backgroundOpacity)
          ? clamp(previewArtworkOverride.backgroundOpacity, 0, 1)
          : 0.9;

      const decos: ResolvedDecoration[] = [];
      for (const item of (previewArtworkOverride.decorations ?? []).slice(0, 6)) {
        if (!isSafePreviewUrl(item.url)) continue;
        const defaultWidth = item.slot === "brand-badge" ? 24 : 120;
        decos.push({
          slot: item.slot,
          url: item.url.trim(),
          widthPx:
            typeof item.widthPx === "number" && Number.isFinite(item.widthPx)
              ? Math.round(clamp(item.widthPx, 16, 420))
              : defaultWidth,
          opacity:
            typeof item.opacity === "number" && Number.isFinite(item.opacity)
              ? clamp(item.opacity, 0.05, 1)
              : 1,
          offsetX:
            typeof item.offsetX === "number" && Number.isFinite(item.offsetX)
              ? Math.round(clamp(item.offsetX, -64, 64))
              : 0,
          offsetY:
            typeof item.offsetY === "number" && Number.isFinite(item.offsetY)
              ? Math.round(clamp(item.offsetY, -64, 64))
              : 0,
        });
      }

      if (!bgUrl && decos.length === 0) return null;
      return {
        backgroundUrl: bgUrl,
        backgroundFit: fit,
        backgroundOpacity: bgOpacity,
        decorations: decos,
      };
    }

    if (!activeThemeRef || !showThemeArtwork || !bootThemeArtwork) {
      return null;
    }

    const modeCfg = bootThemeArtwork[theme];
    if (!modeCfg) return null;

    const resolveAsset = (relPath: string): string => {
      const base = resolveUpluginUrl(bootThemeArtwork.pluginId, relPath);
      return bootThemeArtwork.cacheBust ? `${base}?v=${bootThemeArtwork.cacheBust}` : base;
    };

    const bgUrl = isSafeThemeAssetPath(modeCfg.backgroundImage)
      ? resolveAsset(modeCfg.backgroundImage)
      : undefined;
    const fit: ThemeArtworkFit =
      modeCfg.backgroundFit === "contain" || modeCfg.backgroundFit === "tile"
        ? modeCfg.backgroundFit
        : "cover";
    const bgOpacity =
      typeof modeCfg.backgroundOpacity === "number" &&
      Number.isFinite(modeCfg.backgroundOpacity)
        ? clamp(modeCfg.backgroundOpacity, 0, 1)
        : 0.9;

    const decos: ResolvedDecoration[] = [];
    for (const item of (modeCfg.decorations ?? []).slice(0, 6)) {
      if (!isSafeThemeAssetPath(item.image)) continue;
      const defaultWidth = item.slot === "brand-badge" ? 24 : 120;
      decos.push({
        slot: item.slot,
        url: resolveAsset(item.image),
        widthPx:
          typeof item.widthPx === "number" && Number.isFinite(item.widthPx)
            ? Math.round(clamp(item.widthPx, 16, 420))
            : defaultWidth,
        opacity:
          typeof item.opacity === "number" && Number.isFinite(item.opacity)
            ? clamp(item.opacity, 0.05, 1)
            : 1,
        offsetX:
          typeof item.offsetX === "number" && Number.isFinite(item.offsetX)
            ? Math.round(clamp(item.offsetX, -64, 64))
            : 0,
        offsetY:
          typeof item.offsetY === "number" && Number.isFinite(item.offsetY)
            ? Math.round(clamp(item.offsetY, -64, 64))
            : 0,
      });
    }

    if (!bgUrl && decos.length === 0) return null;
    return {
      backgroundUrl: bgUrl,
      backgroundFit: fit,
      backgroundOpacity: bgOpacity,
      decorations: decos,
    };
  }, [activeThemeRef, bootThemeArtwork, previewArtworkOverride, showThemeArtwork, theme]);
}

function getDecorationAnchorStyle(d: ResolvedDecoration): CSSProperties {
  const base: CSSProperties = {
    position: "absolute",
    width: `${d.widthPx}px`,
    maxWidth: "min(100%, 36vw)",
    height: "auto",
    opacity: d.opacity,
    pointerEvents: "none",
    userSelect: "none",
  };

  switch (d.slot) {
    case "top-left":
      return { ...base, top: `${d.offsetY}px`, left: `${d.offsetX}px` };
    case "top-center":
      return {
        ...base,
        top: `${d.offsetY}px`,
        left: "50%",
        transform: `translateX(calc(-50% + ${d.offsetX}px))`,
      };
    case "top-right":
      return {
        ...base,
        top: `${d.offsetY}px`,
        right: `${d.offsetX}px`,
        opacity: Math.min(d.opacity, 0.85),
      };
    case "bottom-left":
      return { ...base, bottom: `${d.offsetY}px`, left: `${d.offsetX}px` };
    case "bottom-center":
      return {
        ...base,
        bottom: `${d.offsetY}px`,
        left: "50%",
        transform: `translateX(calc(-50% + ${d.offsetX}px))`,
      };
    case "bottom-right":
      return { ...base, bottom: `${d.offsetY}px`, right: `${d.offsetX}px` };
    default:
      return base;
  }
}

export function ThemeArtworkHost() {
  const resolved = useResolvedThemeArtwork();
  if (!resolved) return null;

  const cornerDecorations = resolved.decorations.filter((d) => d.slot !== "brand-badge");
  if (!resolved.backgroundUrl && cornerDecorations.length === 0) {
    return null;
  }

  return (
    <>
      {resolved.backgroundUrl && (
        <div
          className="uo-theme-artwork-bg fixed inset-0 z-0 pointer-events-none overflow-hidden select-none"
          aria-hidden="true"
        >
          {resolved.backgroundFit === "tile" ? (
            <div
              className="w-full h-full"
              style={{
                backgroundImage: `url("${resolved.backgroundUrl.replace(/"/g, "%22")}")`,
                backgroundRepeat: "repeat",
                backgroundPosition: "top left",
                opacity: resolved.backgroundOpacity,
              }}
            />
          ) : (
            <img
              key={resolved.backgroundUrl}
              src={resolved.backgroundUrl}
              alt=""
              draggable={false}
              onError={(e) => {
                e.currentTarget.style.display = "none";
              }}
              className="w-full h-full block"
              style={{
                objectFit: resolved.backgroundFit === "contain" ? "contain" : "cover",
                opacity: resolved.backgroundOpacity,
              }}
            />
          )}
        </div>
      )}

      {cornerDecorations.length > 0 && (
        <div
          className="uo-theme-artwork-decos fixed inset-0 z-[35] pointer-events-none overflow-hidden select-none"
          aria-hidden="true"
        >
          {cornerDecorations.map((deco, idx) => (
            <img
              key={`${deco.slot}-${idx}-${deco.url}`}
              src={deco.url}
              alt=""
              draggable={false}
              onError={(e) => {
                e.currentTarget.style.display = "none";
              }}
              style={getDecorationAnchorStyle(deco)}
            />
          ))}
        </div>
      )}
    </>
  );
}

export function ThemeBrandBadge() {
  const resolved = useResolvedThemeArtwork();
  if (!resolved) return null;

  const badge = resolved.decorations.find((d) => d.slot === "brand-badge");
  if (!badge) return null;

  const width = Math.round(clamp(badge.widthPx, 16, 64));
  const translate =
    badge.offsetX !== 0 || badge.offsetY !== 0
      ? `translate(${badge.offsetX}px, ${badge.offsetY}px)`
      : undefined;

  return (
    <img
      key={badge.url}
      src={badge.url}
      alt=""
      aria-hidden="true"
      draggable={false}
      onError={(e) => {
        e.currentTarget.style.display = "none";
      }}
      className="uo-theme-brand-badge absolute -top-2 -left-1.5 pointer-events-none z-10 select-none"
      style={{
        width: `${width}px`,
        height: "auto",
        opacity: badge.opacity,
        transform: translate,
      }}
    />
  );
}
