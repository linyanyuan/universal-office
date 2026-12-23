import type {
  ThemeArtworkConfig,
  ThemeArtworkDecoration,
  ThemeArtworkDecorationSlot,
  ThemeArtworkFit,
  ThemeMode,
  ThemePaletteColors,
  ThemePaletteFile,
} from "@uoffice/plugin-sdk";

const REQUIRED_COLOR_KEYS: Array<keyof ThemePaletteColors> = [
  "bgApp",
  "bgSurface",
  "bgSubtle",
  "bgMuted",
  "border",
  "textPrimary",
  "textSecondary",
  "textMuted",
  "accent",
];

const ALLOWED_COLOR_KEYS = new Set<string>([
  ...REQUIRED_COLOR_KEYS,
  "bgHigh",
  "bgHighest",
  "accentSoft",
  "accentContainer",
  "onAccentContainer",
  "success",
  "warning",
  "error",
]);

const ACCENT_VAR_NAMES = new Set<string>([
  "--uo-accent",
  "--uo-accent-soft",
  "--color-office-blue",
  "--color-office-blue-soft",
  "--color-light-primary",
  "--color-light-primary-container",
  "--color-light-secondary-container",
  "--color-light-on-secondary-container",
  "--color-dark-primary",
  "--color-dark-primary-container",
  "--color-dark-secondary-container",
  "--color-dark-on-secondary-container",
]);

export const ACTIVE_THEME_STYLE_ID = "uo-active-theme-style";
export const BOOT_THEME_STYLE_ID = "uo-boot-theme-style";

export interface ActiveThemeRef {
  pluginId: string;
  themeId: string;
}

export interface CompiledThemeVars {
  light?: Record<string, string>;
  dark?: Record<string, string>;
}

export interface CompiledThemeArtwork {
  pluginId: string;
  cacheBust?: number;
  light?: ThemeArtworkConfig;
  dark?: ThemeArtworkConfig;
}

const VALID_ARTWORK_FITS = new Set<ThemeArtworkFit>(["cover", "contain", "tile"]);
const VALID_ARTWORK_SLOTS = new Set<ThemeArtworkDecorationSlot>([
  "top-left",
  "top-center",
  "top-right",
  "bottom-left",
  "bottom-center",
  "bottom-right",
  "brand-badge",
]);
const ALLOWED_ARTWORK_KEYS = new Set<string>([
  "backgroundImage",
  "backgroundFit",
  "backgroundOpacity",
  "surfaceGlassOpacity",
  "surfaceBlurPx",
  "decorations",
]);
const MAX_ARTWORK_DECORATIONS = 6;

export function isSafeThemeAssetPath(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  if (raw.length < 1 || raw.length > 160) return false;
  if (raw.trim() !== raw) return false;
  if (!raw.startsWith("assets/")) return false;
  if (
    raw.includes("..") ||
    raw.includes("\\") ||
    raw.includes(":") ||
    raw.includes("?") ||
    raw.includes("#") ||
    raw.includes("//")
  ) {
    return false;
  }
  const segments = raw.split("/");
  if (segments.length < 2) return false;
  for (const seg of segments) {
    if (!seg || !/^[a-zA-Z0-9._-]+$/.test(seg)) return false;
  }
  const filename = segments[segments.length - 1];
  if (!filename || filename.startsWith(".")) return false;
  return /\.(svg|png|webp|jpe?g)$/i.test(filename);
}

function clampNumber(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

export function sanitizeThemeArtwork(raw: unknown): ThemeArtworkConfig | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const obj = raw as Record<string, unknown>;
  const out: ThemeArtworkConfig = {};
  let hasAny = false;

  if (isSafeThemeAssetPath(obj.backgroundImage)) {
    out.backgroundImage = obj.backgroundImage;
    hasAny = true;
  }
  if (
    typeof obj.backgroundFit === "string" &&
    VALID_ARTWORK_FITS.has(obj.backgroundFit as ThemeArtworkFit)
  ) {
    out.backgroundFit = obj.backgroundFit as ThemeArtworkFit;
    hasAny = true;
  }
  if (typeof obj.backgroundOpacity === "number" && Number.isFinite(obj.backgroundOpacity)) {
    out.backgroundOpacity = Number(clampNumber(obj.backgroundOpacity, 0, 1).toFixed(3));
    hasAny = true;
  }
  if (
    typeof obj.surfaceGlassOpacity === "number" &&
    Number.isFinite(obj.surfaceGlassOpacity)
  ) {
    out.surfaceGlassOpacity = Number(
      clampNumber(obj.surfaceGlassOpacity, 0.5, 1).toFixed(3)
    );
    hasAny = true;
  }
  if (typeof obj.surfaceBlurPx === "number" && Number.isFinite(obj.surfaceBlurPx)) {
    out.surfaceBlurPx = Number(clampNumber(obj.surfaceBlurPx, 0, 24).toFixed(1));
    hasAny = true;
  }
  if (Array.isArray(obj.decorations)) {
    const cleanDecos: ThemeArtworkDecoration[] = [];
    for (const item of obj.decorations) {
      if (cleanDecos.length >= MAX_ARTWORK_DECORATIONS) break;
      if (!item || typeof item !== "object" || Array.isArray(item)) continue;
      const d = item as Record<string, unknown>;
      if (
        typeof d.slot !== "string" ||
        !VALID_ARTWORK_SLOTS.has(d.slot as ThemeArtworkDecorationSlot)
      ) {
        continue;
      }
      if (!isSafeThemeAssetPath(d.image)) continue;
      const clean: ThemeArtworkDecoration = {
        slot: d.slot as ThemeArtworkDecorationSlot,
        image: d.image,
      };
      if (typeof d.widthPx === "number" && Number.isFinite(d.widthPx)) {
        clean.widthPx = Math.round(clampNumber(d.widthPx, 16, 420));
      }
      if (typeof d.opacity === "number" && Number.isFinite(d.opacity)) {
        clean.opacity = Number(clampNumber(d.opacity, 0.05, 1).toFixed(3));
      }
      if (typeof d.offsetX === "number" && Number.isFinite(d.offsetX)) {
        clean.offsetX = Math.round(clampNumber(d.offsetX, -64, 64));
      }
      if (typeof d.offsetY === "number" && Number.isFinite(d.offsetY)) {
        clean.offsetY = Math.round(clampNumber(d.offsetY, -64, 64));
      }
      cleanDecos.push(clean);
    }
    if (cleanDecos.length > 0) {
      out.decorations = cleanDecos;
      hasAny = true;
    }
  }

  return hasAny ? out : undefined;
}

export function sanitizeCompiledThemeArtwork(raw: unknown): CompiledThemeArtwork | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  if (typeof obj.pluginId !== "string") return null;
  const pluginId = obj.pluginId.trim();
  if (!pluginId || pluginId.length > 128) return null;

  const light = sanitizeThemeArtwork(obj.light);
  const dark = sanitizeThemeArtwork(obj.dark);
  if (!light && !dark) return null;

  const out: CompiledThemeArtwork = { pluginId };
  if (typeof obj.cacheBust === "number" && Number.isFinite(obj.cacheBust) && obj.cacheBust > 0) {
    out.cacheBust = Math.floor(obj.cacheBust);
  }
  if (light) out.light = light;
  if (dark) out.dark = dark;
  return out;
}

function validateThemeArtworkStrict(raw: unknown): ThemeArtworkConfig | undefined {
  if (raw === undefined || raw === null) return undefined;
  if (typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("Theme palette artwork must be a JSON object");
  }
  const obj = raw as Record<string, unknown>;
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_ARTWORK_KEYS.has(key)) {
      throw new Error(`Unsupported theme artwork field "${key}"`);
    }
  }

  const out: ThemeArtworkConfig = {};
  let hasAny = false;

  if (obj.backgroundImage !== undefined) {
    if (!isSafeThemeAssetPath(obj.backgroundImage)) {
      throw new Error(
        `Invalid theme artwork backgroundImage path "${String(obj.backgroundImage)}" (must be assets/*.(svg|png|webp|jpg|jpeg))`
      );
    }
    out.backgroundImage = obj.backgroundImage;
    hasAny = true;
  }

  if (obj.backgroundFit !== undefined) {
    if (
      typeof obj.backgroundFit !== "string" ||
      !VALID_ARTWORK_FITS.has(obj.backgroundFit as ThemeArtworkFit)
    ) {
      throw new Error(
        `Invalid theme artwork backgroundFit "${String(obj.backgroundFit)}" (expected "cover", "contain", or "tile")`
      );
    }
    out.backgroundFit = obj.backgroundFit as ThemeArtworkFit;
    hasAny = true;
  }

  if (obj.backgroundOpacity !== undefined) {
    if (
      typeof obj.backgroundOpacity !== "number" ||
      !Number.isFinite(obj.backgroundOpacity) ||
      obj.backgroundOpacity < 0 ||
      obj.backgroundOpacity > 1
    ) {
      throw new Error("Invalid theme artwork backgroundOpacity (expected number in 0..1)");
    }
    out.backgroundOpacity = Number(obj.backgroundOpacity.toFixed(3));
    hasAny = true;
  }

  if (obj.surfaceGlassOpacity !== undefined) {
    if (
      typeof obj.surfaceGlassOpacity !== "number" ||
      !Number.isFinite(obj.surfaceGlassOpacity) ||
      obj.surfaceGlassOpacity < 0.5 ||
      obj.surfaceGlassOpacity > 1
    ) {
      throw new Error("Invalid theme artwork surfaceGlassOpacity (expected number in 0.5..1)");
    }
    out.surfaceGlassOpacity = Number(obj.surfaceGlassOpacity.toFixed(3));
    hasAny = true;
  }

  if (obj.surfaceBlurPx !== undefined) {
    if (
      typeof obj.surfaceBlurPx !== "number" ||
      !Number.isFinite(obj.surfaceBlurPx) ||
      obj.surfaceBlurPx < 0 ||
      obj.surfaceBlurPx > 24
    ) {
      throw new Error("Invalid theme artwork surfaceBlurPx (expected number in 0..24)");
    }
    out.surfaceBlurPx = Number(obj.surfaceBlurPx.toFixed(1));
    hasAny = true;
  }

  if (obj.decorations !== undefined) {
    if (!Array.isArray(obj.decorations)) {
      throw new Error("Theme artwork decorations must be an array");
    }
    if (obj.decorations.length > MAX_ARTWORK_DECORATIONS) {
      throw new Error(
        `Theme artwork decorations supports at most ${MAX_ARTWORK_DECORATIONS} items`
      );
    }
    const cleanDecos: ThemeArtworkDecoration[] = [];
    for (let i = 0; i < obj.decorations.length; i += 1) {
      const item = obj.decorations[i];
      if (!item || typeof item !== "object" || Array.isArray(item)) {
        throw new Error(`Theme artwork decoration at index ${i} must be an object`);
      }
      const d = item as Record<string, unknown>;
      if (
        typeof d.slot !== "string" ||
        !VALID_ARTWORK_SLOTS.has(d.slot as ThemeArtworkDecorationSlot)
      ) {
        throw new Error(
          `Invalid theme artwork decoration slot "${String(d.slot)}" at index ${i}`
        );
      }
      if (!isSafeThemeAssetPath(d.image)) {
        throw new Error(
          `Invalid theme artwork decoration image "${String(d.image)}" at index ${i}`
        );
      }
      const clean: ThemeArtworkDecoration = {
        slot: d.slot as ThemeArtworkDecorationSlot,
        image: d.image,
      };
      if (d.widthPx !== undefined) {
        if (
          typeof d.widthPx !== "number" ||
          !Number.isFinite(d.widthPx) ||
          d.widthPx < 16 ||
          d.widthPx > 420
        ) {
          throw new Error(
            `Invalid theme artwork decoration widthPx at index ${i} (expected 16..420)`
          );
        }
        clean.widthPx = Math.round(d.widthPx);
      }
      if (d.opacity !== undefined) {
        if (
          typeof d.opacity !== "number" ||
          !Number.isFinite(d.opacity) ||
          d.opacity < 0.05 ||
          d.opacity > 1
        ) {
          throw new Error(
            `Invalid theme artwork decoration opacity at index ${i} (expected 0.05..1)`
          );
        }
        clean.opacity = Number(d.opacity.toFixed(3));
      }
      if (d.offsetX !== undefined) {
        if (
          typeof d.offsetX !== "number" ||
          !Number.isFinite(d.offsetX) ||
          d.offsetX < -64 ||
          d.offsetX > 64
        ) {
          throw new Error(
            `Invalid theme artwork decoration offsetX at index ${i} (expected -64..64)`
          );
        }
        clean.offsetX = Math.round(d.offsetX);
      }
      if (d.offsetY !== undefined) {
        if (
          typeof d.offsetY !== "number" ||
          !Number.isFinite(d.offsetY) ||
          d.offsetY < -64 ||
          d.offsetY > 64
        ) {
          throw new Error(
            `Invalid theme artwork decoration offsetY at index ${i} (expected -64..64)`
          );
        }
        clean.offsetY = Math.round(d.offsetY);
      }
      cleanDecos.push(clean);
    }
    if (cleanDecos.length > 0) {
      out.decorations = cleanDecos;
      hasAny = true;
    }
  }

  return hasAny ? out : undefined;
}

function toTranslucentColor(raw: string, alpha: number): string {
  const rgb = parseColorToRgb(raw);
  if (!rgb) return raw;
  const clamped = Number(clampNumber(alpha, 0, 1).toFixed(2));
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${clamped})`;
}

export function isSafeColorLiteral(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  const s = raw.trim();
  if (s.startsWith("#")) {
    const hex = s.slice(1);
    return (hex.length === 3 || hex.length === 4 || hex.length === 6 || hex.length === 8) && /^[0-9a-fA-F]+$/.test(hex);
  }
  const lower = s.toLowerCase();
  const funcs: Array<[string, boolean]> = [
    ["rgb(", false],
    ["rgba(", false],
    ["hsl(", true],
    ["hsla(", true],
    ["oklch(", true],
  ];
  for (const [prefix, allowAngle] of funcs) {
    if (lower.startsWith(prefix) && lower.endsWith(")")) {
      const inner = lower.slice(prefix.length, -1).trim();
      if (!inner || inner.includes("//") || inner.includes(",,") || inner.includes("..") || !/[0-9]/.test(inner)) {
        return false;
      }
      const cleaned = allowAngle
        ? inner
            .replaceAll("grad", "")
            .replaceAll("turn", "")
            .replaceAll("deg", "")
            .replaceAll("rad", "")
            .replaceAll("none", "0")
        : inner.replaceAll("none", "0");
      if (!/[0-9]/.test(cleaned)) return false;
      return /^[0-9.%,/\s]+$/.test(cleaned);
    }
  }
  return false;
}

function isSafeColor(raw: unknown): raw is string {
  return isSafeColorLiteral(raw);
}

function parseColorToRgb(raw: string): [number, number, number] | null {
  const s = raw.trim();
  const hexMatch = s.match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/);
  if (hexMatch) {
    const rawHex = hexMatch[1];
    const h =
      rawHex.length === 3 || rawHex.length === 4
        ? rawHex
            .slice(0, 3)
            .split("")
            .map((c) => c + c)
            .join("")
        : rawHex.slice(0, 6);
    return [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16),
    ];
  }
  const rgbMatch = s.match(/^rgba?\(\s*([0-9.]+)(%?)\s*[,\s]\s*([0-9.]+)(%?)\s*[,\s]\s*([0-9.]+)(%?)(?:\s*[,/]\s*[0-9.%a-z]+)?\s*\)$/i);
  if (rgbMatch) {
    const toByte = (num: string, pct: string) => {
      const v = Number.parseFloat(num);
      if (!Number.isFinite(v)) return 0;
      const scaled = pct === "%" ? (v / 100) * 255 : v;
      return Math.max(0, Math.min(255, Math.round(scaled)));
    };
    return [
      toByte(rgbMatch[1], rgbMatch[2]),
      toByte(rgbMatch[3], rgbMatch[4]),
      toByte(rgbMatch[5], rgbMatch[6]),
    ];
  }
  return null;
}

function shiftHexLightness(base: string, target: string, ratio: number): string {
  const a = parseColorToRgb(base);
  const b = parseColorToRgb(target);
  if (!a || !b) return base;
  const mix = (x: number, y: number) =>
    Math.max(0, Math.min(255, Math.round(x + (y - x) * ratio)));
  const hex = (n: number) => n.toString(16).padStart(2, "0");
  return `#${hex(mix(a[0], b[0]))}${hex(mix(a[1], b[1]))}${hex(mix(a[2], b[2]))}`;
}

export function parseAndValidateThemePalette(
  rawJson: string,
  expectedMode: ThemeMode
): ThemePaletteFile {
  const parsed: unknown = JSON.parse(rawJson);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Theme palette root must be a JSON object");
  }
  const obj = parsed as { mode?: unknown; colors?: unknown; artwork?: unknown };
  if (obj.mode !== expectedMode) {
    throw new Error(`Theme palette mode "${String(obj.mode)}" does not match "${expectedMode}"`);
  }
  if (!obj.colors || typeof obj.colors !== "object" || Array.isArray(obj.colors)) {
    throw new Error("Theme palette is missing colors object");
  }
  const colors = obj.colors as Record<string, unknown>;
  for (const key of REQUIRED_COLOR_KEYS) {
    if (!isSafeColor(colors[key])) {
      throw new Error(`Invalid or missing required theme color "${key}"`);
    }
  }
  const sanitizedColors: Record<string, string> = {};
  for (const [k, v] of Object.entries(colors)) {
    if (!ALLOWED_COLOR_KEYS.has(k)) {
      throw new Error(`Unsupported theme color token "${k}"`);
    }
    if (!isSafeColor(v)) {
      throw new Error(`Unsafe color literal for "${k}"`);
    }
    sanitizedColors[k] = v.trim();
  }
  const artwork = validateThemeArtworkStrict(obj.artwork);
  return {
    mode: expectedMode,
    colors: sanitizedColors as unknown as ThemePaletteColors,
    ...(artwork ? { artwork } : {}),
  };
}

export function compilePaletteToCssVars(palette: ThemePaletteFile): Record<string, string> {
  const c = palette.colors;
  const mode = palette.mode;
  const bgHigh =
    c.bgHigh ?? shiftHexLightness(c.bgMuted, c.textPrimary, mode === "dark" ? 0.08 : 0.05);
  const bgHighest =
    c.bgHighest ?? shiftHexLightness(c.bgMuted, c.textPrimary, mode === "dark" ? 0.14 : 0.1);
  const accentSoft = c.accentSoft ?? c.accent;
  const accentContainer =
    c.accentContainer ??
    shiftHexLightness(c.bgSurface, c.accent, mode === "dark" ? 0.24 : 0.12);
  const onAccentContainer =
    c.onAccentContainer ?? (mode === "dark" ? "#F4F4F5" : c.accent);

  const hasBackgroundArtwork = Boolean(palette.artwork?.backgroundImage);
  const rawGlass = palette.artwork?.surfaceGlassOpacity;
  const glass =
    typeof rawGlass === "number" && Number.isFinite(rawGlass)
      ? clampNumber(rawGlass, 0.5, 1)
      : 0.82;

  const appAlpha = Math.max(0.18, Number((glass - 0.52).toFixed(2)));
  const surfaceAlpha = Number(glass.toFixed(2));
  const subtleAlpha = Math.min(0.92, Number((glass + 0.04).toFixed(2)));
  const elevatedAlpha = Math.min(0.96, Number((glass + 0.14).toFixed(2)));

  const bgAppOut = hasBackgroundArtwork ? toTranslucentColor(c.bgApp, appAlpha) : c.bgApp;
  const bgSurfaceOut = hasBackgroundArtwork
    ? toTranslucentColor(c.bgSurface, surfaceAlpha)
    : c.bgSurface;
  const bgSubtleOut = hasBackgroundArtwork
    ? toTranslucentColor(c.bgSubtle, subtleAlpha)
    : c.bgSubtle;
  const bgMutedOut = hasBackgroundArtwork
    ? toTranslucentColor(c.bgMuted, subtleAlpha)
    : c.bgMuted;
  const bgElevatedOut = hasBackgroundArtwork
    ? toTranslucentColor(c.bgSurface, elevatedAlpha)
    : c.bgSurface;
  const bgHighOut = hasBackgroundArtwork
    ? toTranslucentColor(bgHigh, elevatedAlpha)
    : bgHigh;
  const bgHighestOut = hasBackgroundArtwork
    ? toTranslucentColor(bgHighest, elevatedAlpha)
    : bgHighest;

  const vars: Record<string, string> = {
    // Solid base fallback for zero-flash boot & behind Layer 0 artwork
    "--uo-bg-app-solid": c.bgApp,

    // Semantic @uoffice/ui-tokens layer
    "--uo-bg-app": bgAppOut,
    "--uo-bg-surface": bgSurfaceOut,
    "--uo-bg-subtle": bgSubtleOut,
    "--uo-bg-muted": bgMutedOut,
    "--uo-bg-elevated": bgElevatedOut,
    "--uo-border": c.border,
    "--uo-text-primary": c.textPrimary,
    "--uo-text-secondary": c.textSecondary,
    "--uo-text-muted": c.textMuted,
    "--uo-accent": c.accent,
    "--uo-accent-soft": accentSoft,

    // Tailwind @theme layer for current mode
    [`--color-${mode}-background`]: bgAppOut,
    [`--color-${mode}-surface`]: bgSurfaceOut,
    [`--color-${mode}-surface-container-lowest`]: bgSurfaceOut,
    [`--color-${mode}-surface-container-low`]: bgSubtleOut,
    [`--color-${mode}-surface-container`]: bgMutedOut,
    [`--color-${mode}-surface-container-high`]: bgHighOut,
    [`--color-${mode}-surface-container-highest`]: bgHighestOut,
    [`--color-${mode}-outline-variant`]: c.border,
    [`--color-${mode}-on-background`]: c.textPrimary,
    [`--color-${mode}-on-surface`]: c.textPrimary,
    [`--color-${mode}-on-surface-variant`]: c.textSecondary,
    [`--color-${mode}-outline`]: c.textMuted,
    "--color-office-blue": c.accent,
    "--color-office-blue-soft": accentSoft,
    [`--color-${mode}-primary`]: c.accent,
    [`--color-${mode}-primary-container`]: c.accent,
    [`--color-${mode}-secondary-container`]: accentContainer,
    [`--color-${mode}-on-secondary-container`]: onAccentContainer,
  };

  if (c.success) {
    vars["--uo-success"] = c.success;
    vars[`--color-${mode}-success`] = c.success;
  }
  if (c.warning) {
    vars["--uo-warning"] = c.warning;
    vars[`--color-${mode}-warning`] = c.warning;
  }
  if (c.error) {
    vars["--uo-error"] = c.error;
    vars[`--color-${mode}-error`] = c.error;
  }

  return vars;
}

export function sanitizeCompiledThemeVars(raw: unknown): CompiledThemeVars | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const obj = raw as { light?: unknown; dark?: unknown };
  const out: CompiledThemeVars = {};
  for (const mode of ["light", "dark"] as const) {
    const bucket = obj[mode];
    if (!bucket || typeof bucket !== "object" || Array.isArray(bucket)) continue;
    const clean: Record<string, string> = {};
    let count = 0;
    for (const [k, v] of Object.entries(bucket as Record<string, unknown>)) {
      if (!/^--(?:uo|color)-[a-z0-9-]+$/.test(k)) continue;
      if (k.startsWith("--uo-font-") || k === "--uo-official-red") continue;
      if (!isSafeColor(v)) continue;
      clean[k] = v.trim();
      count += 1;
    }
    if (count > 0) out[mode] = clean;
  }
  return out.light || out.dark ? out : null;
}

function toOpaqueColor(val: string): string {
  const rgb = parseColorToRgb(val);
  if (!rgb) return val;
  return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
}

export function buildThemeCssText(
  vars: CompiledThemeVars | null,
  keepCustomAccent: boolean,
  forceOpaqueSurfaces = false
): string {
  if (!vars) return "";
  const blocks: string[] = [];

  const emitBlock = (selector: string, bucket?: Record<string, string>) => {
    if (!bucket) return;
    const decls: string[] = [];
    for (const [key, val] of Object.entries(bucket)) {
      if (keepCustomAccent && ACCENT_VAR_NAMES.has(key)) continue;
      if (!/^--(?:uo|color)-[a-z0-9-]+$/.test(key)) continue;
      if (key.startsWith("--uo-font-") || key === "--uo-official-red") continue;
      if (!isSafeColor(val)) continue;
      const outVal =
        forceOpaqueSurfaces && val.toLowerCase().startsWith("rgba(")
          ? toOpaqueColor(val)
          : val;
      decls.push(`  ${key}: ${outVal};`);
    }
    if (decls.length > 0) {
      blocks.push(`${selector} {\n${decls.join("\n")}\n}`);
    }
  };

  // Strictly higher specificity (0,3,1) than html[data-uo-light-palette="..."] / html.dark[data-uo-accent="..."] (0,2,1)
  emitBlock('html:root:not(.dark)[data-uo-custom-theme="light"]', vars.light);
  emitBlock('html:root.dark[data-uo-custom-theme="dark"]', vars.dark);
  return blocks.join("\n");
}

export function applyCompiledThemeToDom(
  vars: CompiledThemeVars | null,
  resolvedMode: ThemeMode,
  keepCustomAccent: boolean,
  hasActiveArtwork?: boolean
): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  const bootStyle = document.getElementById(BOOT_THEME_STYLE_ID);
  if (bootStyle) {
    bootStyle.remove();
  }

  const isOverlayRoot = root.classList.contains("uo-overlay-mode");
  const css = buildThemeCssText(vars, keepCustomAccent, !hasActiveArtwork || isOverlayRoot);
  let styleEl = document.getElementById(ACTIVE_THEME_STYLE_ID) as HTMLStyleElement | null;

  if (!vars || !css) {
    root.removeAttribute("data-uo-custom-theme");
    root.removeAttribute("data-uo-has-artwork");
    if (!isOverlayRoot) {
      root.style.backgroundColor = "";
    } else {
      root.style.backgroundColor = "transparent";
    }
    styleEl?.remove();
    return;
  }

  if (!styleEl) {
    styleEl = document.createElement("style");
    styleEl.id = ACTIVE_THEME_STYLE_ID;
    document.head.appendChild(styleEl);
  }
  styleEl.textContent = css;

  const currentBucket = vars[resolvedMode];
  const hasCurrentMode = Boolean(currentBucket);
  if (hasCurrentMode) {
    root.setAttribute("data-uo-custom-theme", resolvedMode);
    if (isOverlayRoot) {
      root.removeAttribute("data-uo-has-artwork");
      root.style.backgroundColor = "transparent";
    } else if (hasActiveArtwork) {
      root.setAttribute("data-uo-has-artwork", "true");
      const solidBg = currentBucket?.["--uo-bg-app-solid"] || currentBucket?.["--uo-bg-app"];
      root.style.backgroundColor = solidBg && isSafeColor(solidBg) ? solidBg : "";
    } else {
      root.removeAttribute("data-uo-has-artwork");
      const bg = currentBucket?.["--uo-bg-app-solid"] || currentBucket?.["--uo-bg-app"];
      root.style.backgroundColor = bg && isSafeColor(bg) ? bg : "";
    }
  } else {
    root.removeAttribute("data-uo-custom-theme");
    root.removeAttribute("data-uo-has-artwork");
    root.style.backgroundColor = isOverlayRoot ? "transparent" : "";
  }
}
