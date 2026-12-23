import type { ThemePaletteColors } from "@uoffice/plugin-sdk";
import { isSafeColorLiteral } from "@/runtime/themeLoader";

export const REQUIRED_THEME_COLOR_KEYS: Array<keyof ThemePaletteColors> = [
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

export const OPTIONAL_THEME_COLOR_KEYS: Array<keyof ThemePaletteColors> = [
  "bgHigh",
  "bgHighest",
  "accentSoft",
  "accentContainer",
  "onAccentContainer",
  "success",
  "warning",
  "error",
];

export const BLANK_LIGHT_PALETTE: Required<ThemePaletteColors> = {
  bgApp: "#F8F9FA",
  bgSurface: "#FFFFFF",
  bgSubtle: "#F3F4F6",
  bgMuted: "#E9ECEF",
  bgHigh: "#DEE2E6",
  bgHighest: "#D2D7DC",
  border: "#E2E6EA",
  textPrimary: "#18181B",
  textSecondary: "#52525B",
  textMuted: "#8E8E93",
  accent: "#2563EB",
  accentSoft: "#3B82F6",
  accentContainer: "#EFF6FF",
  onAccentContainer: "#1D4ED8",
  success: "#12883E",
  warning: "#B36205",
  error: "#BA1A1A",
};

export const BLANK_DARK_PALETTE: Required<ThemePaletteColors> = {
  bgApp: "#141518",
  bgSurface: "#191B1F",
  bgSubtle: "#1F2228",
  bgMuted: "#272A32",
  bgHigh: "#30343E",
  bgHighest: "#393E4A",
  border: "#2F333D",
  textPrimary: "#F4F4F5",
  textSecondary: "#A1A1AA",
  textMuted: "#71717A",
  accent: "#3B82F6",
  accentSoft: "#60A5FA",
  accentContainer: "#1D2C49",
  onAccentContainer: "#DBEAFE",
  success: "#4ADE80",
  warning: "#FBBF24",
  error: "#F87171",
};

export type SeedContrastLevel = "soft" | "balanced" | "high";

export interface ParsedExternalThemeResult {
  format: "uoffice-single" | "uoffice-dual" | "css-vars" | "css-seed";
  light?: Required<ThemePaletteColors>;
  dark?: Required<ThemePaletteColors>;
  detectedMode?: "light" | "dark";
  seedHex?: string;
  matchedTokens: number;
}

export function suggestThemePluginId(name: string, nameEn?: string): string {
  const source = (nameEn?.trim() || name.trim()).toLowerCase();
  const slug = source
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 28);
  return `com.community.theme.${slug || "custom-theme"}`;
}

export function parseColorToRgbTuple(raw: string): [number, number, number] | null {
  const s = (raw || "").trim();
  const hex = s.match(/^#([0-9a-fA-F]{3}|[0-9a-fA-F]{4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/);
  if (hex) {
    const h = hex[1];
    const full =
      h.length === 3 || h.length === 4
        ? h
            .slice(0, 3)
            .split("")
            .map((ch) => ch + ch)
            .join("")
        : h.slice(0, 6);
    return [
      parseInt(full.slice(0, 2), 16),
      parseInt(full.slice(2, 4), 16),
      parseInt(full.slice(4, 6), 16),
    ];
  }
  const rgb = s.match(
    /^rgba?\(\s*([0-9.]+)(%?)\s*[,\s]\s*([0-9.]+)(%?)\s*[,\s]\s*([0-9.]+)(%?)/i
  );
  if (rgb) {
    const toByte = (v: string, pct: string) => {
      const n = Number.parseFloat(v);
      if (!Number.isFinite(n)) return 0;
      return Math.max(0, Math.min(255, Math.round(pct === "%" ? (n / 100) * 255 : n)));
    };
    return [
      toByte(rgb[1], rgb[2]),
      toByte(rgb[3], rgb[4]),
      toByte(rgb[5], rgb[6]),
    ];
  }
  return null;
}

export function rgbToHexColor(r: number, g: number, b: number): string {
  const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n)));
  return (
    "#" +
    [clamp(r), clamp(g), clamp(b)]
      .map((n) => n.toString(16).padStart(2, "0"))
      .join("")
      .toUpperCase()
  );
}

export function mixHexColors(a: string, b: string, ratio: number): string {
  const ra = parseColorToRgbTuple(a);
  const rb = parseColorToRgbTuple(b);
  if (!ra || !rb) return a;
  const clamped = Math.max(0, Math.min(1, ratio));
  return rgbToHexColor(
    ra[0] + (rb[0] - ra[0]) * clamped,
    ra[1] + (rb[1] - ra[1]) * clamped,
    ra[2] + (rb[2] - ra[2]) * clamped
  );
}

export function normalizeToHexPickerValue(raw: string, fallback = "#2563EB"): string {
  const rgb = parseColorToRgbTuple(raw);
  if (!rgb) return fallback;
  return rgbToHexColor(rgb[0], rgb[1], rgb[2]);
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const delta = max - min;
  const l = (max + min) / 2;

  if (delta === 0) {
    return [0, 0, l];
  }

  const s = delta / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (max === rn) {
    h = 60 * (((gn - bn) / delta) % 6);
  } else if (max === gn) {
    h = 60 * ((bn - rn) / delta + 2);
  } else {
    h = 60 * ((rn - gn) / delta + 4);
  }
  if (h < 0) h += 360;
  return [h, s, l];
}

function hslToRgb(h: number, s: number, l: number): [number, number, number] {
  const hn = ((h % 360) + 360) % 360;
  const sn = Math.max(0, Math.min(1, s));
  const ln = Math.max(0, Math.min(1, l));

  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((hn / 60) % 2) - 1));
  const m = ln - c / 2;

  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hn < 60) {
    [r1, g1, b1] = [c, x, 0];
  } else if (hn < 120) {
    [r1, g1, b1] = [x, c, 0];
  } else if (hn < 180) {
    [r1, g1, b1] = [0, c, x];
  } else if (hn < 240) {
    [r1, g1, b1] = [0, x, c];
  } else if (hn < 300) {
    [r1, g1, b1] = [x, 0, c];
  } else {
    [r1, g1, b1] = [c, 0, x];
  }

  return [
    Math.round((r1 + m) * 255),
    Math.round((g1 + m) * 255),
    Math.round((b1 + m) * 255),
  ];
}

function hslToHex(h: number, s: number, l: number): string {
  const [r, g, b] = hslToRgb(h, s, l);
  return rgbToHexColor(r, g, b);
}

function relativeLuminance([r, g, b]: [number, number, number]): number {
  const [rs, gs, bs] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * rs + 0.7152 * gs + 0.0722 * bs;
}

export function computeWcagContrast(fg: string, bg: string): number | null {
  const r1 = parseColorToRgbTuple(fg);
  const r2 = parseColorToRgbTuple(bg);
  if (!r1 || !r2) return null;
  const l1 = relativeLuminance(r1);
  const l2 = relativeLuminance(r2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

/**
 * Generates cohesive, WCAG-calibrated Light & Dark 17-token palettes from any seed color,
 * surface tint intensity (0..100%), and contrast level ("soft" | "balanced" | "high").
 */
export function generatePalettesFromSeed(
  seedHex: string,
  tintPercent: number,
  contrastLevel: SeedContrastLevel
): { light: Required<ThemePaletteColors>; dark: Required<ThemePaletteColors> } {
  const seedRgb = parseColorToRgbTuple(seedHex) ?? [37, 99, 235];
  const [h, s, l] = rgbToHsl(seedRgb[0], seedRgb[1], seedRgb[2]);
  const tint = Math.max(0, Math.min(100, Number.isFinite(tintPercent) ? tintPercent : 0)) / 100;
  const isAchromatic = s < 0.06;

  // Yellow-green band (45deg..165deg) has high luminous efficiency; nudge slightly darker on light bg
  const isBrightHueBand = h >= 42 && h <= 165;
  const lightAccentS = isAchromatic ? s : Math.min(0.88, Math.max(0.42, s));
  const rawLightAccentL =
    contrastLevel === "high"
      ? Math.min(0.34, Math.max(0.2, l * 0.72))
      : contrastLevel === "soft"
      ? Math.min(0.48, Math.max(0.32, l))
      : Math.min(0.45, Math.max(0.28, l));
  let lightAccent = hslToHex(
    h,
    lightAccentS,
    Math.max(0.2, rawLightAccentL - (isBrightHueBand ? 0.05 : 0))
  );

  // Ensure crisp white text contrast on primary accent buttons
  const targetBtnContrast = contrastLevel === "high" ? 5.2 : contrastLevel === "balanced" ? 3.8 : 3.3;
  for (let step = 0; step < 8; step += 1) {
    const ratio = computeWcagContrast("#FFFFFF", lightAccent) ?? 4.5;
    if (ratio >= targetBtnContrast) break;
    lightAccent = mixHexColors(lightAccent, "#000000", 0.12);
  }

  // Luminous dark-mode accent derived from the same hue
  const darkAccentS = isAchromatic ? s : Math.min(0.92, Math.max(0.55, s * 1.05));
  const darkAccentL =
    contrastLevel === "high"
      ? isBrightHueBand
        ? 0.68
        : 0.74
      : contrastLevel === "soft"
      ? isBrightHueBand
        ? 0.6
        : 0.65
      : isBrightHueBand
      ? 0.63
      : 0.68;
  const darkAccent = hslToHex(h, darkAccentS, darkAccentL);

  // Controlled tint anchors so 100% tint stays refined rather than neon
  const lightSurfaceTint = isAchromatic
    ? "#6B7280"
    : hslToHex(h, Math.min(0.58, Math.max(0.22, s * 0.78)), 0.56);
  const lightTextTint = isAchromatic ? "#27272A" : hslToHex(h, Math.min(0.48, s * 0.7), 0.2);
  const darkSurfaceTint = isAchromatic
    ? "#4B5563"
    : hslToHex(h, Math.min(0.62, Math.max(0.24, s * 0.82)), 0.34);
  const darkTextTint = isAchromatic ? "#D4D4D8" : hslToHex(h, Math.min(0.45, s * 0.65), 0.8);

  // Neutral surface ladders per contrast level
  const lightNeutral =
    contrastLevel === "soft"
      ? {
          bgApp: "#F3F4F6",
          bgSurface: "#FAFBFB",
          bgSubtle: "#ECEFF2",
          bgMuted: "#E2E6EB",
          bgHigh: "#D6DCE3",
          bgHighest: "#C9D1DA",
          border: "#D4DBE2",
          textPrimary: "#23262B",
          textSecondary: "#505761",
          textMuted: "#727A86",
        }
      : contrastLevel === "high"
      ? {
          bgApp: "#FFFFFF",
          bgSurface: "#FAFAFA",
          bgSubtle: "#F2F3F5",
          bgMuted: "#E4E6EB",
          bgHigh: "#D4D8E0",
          bgHighest: "#C2C8D4",
          border: "#59606C",
          textPrimary: "#0A0A0C",
          textSecondary: "#24272D",
          textMuted: "#474C57",
        }
      : {
          bgApp: "#F8F9FA",
          bgSurface: "#FFFFFF",
          bgSubtle: "#F2F4F7",
          bgMuted: "#E8ECF0",
          bgHigh: "#DCE1E7",
          bgHighest: "#CFD6DE",
          border: "#DFE4EA",
          textPrimary: "#18181B",
          textSecondary: "#4F5661",
          textMuted: "#767F8C",
        };

  const lightTintScale = contrastLevel === "high" ? 0.6 : 1;
  const lightBgApp = mixHexColors(lightNeutral.bgApp, lightSurfaceTint, tint * 0.14 * lightTintScale);
  const lightBgSurface = mixHexColors(
    lightNeutral.bgSurface,
    lightSurfaceTint,
    tint * (contrastLevel === "high" ? 0.02 : 0.045)
  );
  const lightBgSubtle = mixHexColors(
    lightNeutral.bgSubtle,
    lightSurfaceTint,
    tint * 0.17 * lightTintScale
  );
  const lightBgMuted = mixHexColors(
    lightNeutral.bgMuted,
    lightSurfaceTint,
    tint * 0.21 * lightTintScale
  );
  const lightBgHigh = mixHexColors(
    lightNeutral.bgHigh,
    lightSurfaceTint,
    tint * 0.24 * lightTintScale
  );
  const lightBgHighest = mixHexColors(
    lightNeutral.bgHighest,
    lightSurfaceTint,
    tint * 0.27 * lightTintScale
  );
  const lightBorder = mixHexColors(
    lightNeutral.border,
    lightSurfaceTint,
    tint * (contrastLevel === "high" ? 0.22 : 0.24)
  );

  const light: Required<ThemePaletteColors> = {
    bgApp: lightBgApp,
    bgSurface: lightBgSurface,
    bgSubtle: lightBgSubtle,
    bgMuted: lightBgMuted,
    bgHigh: lightBgHigh,
    bgHighest: lightBgHighest,
    border: lightBorder,
    textPrimary:
      contrastLevel === "high"
        ? lightNeutral.textPrimary
        : mixHexColors(lightNeutral.textPrimary, lightTextTint, tint * 0.22),
    textSecondary:
      contrastLevel === "high"
        ? lightNeutral.textSecondary
        : mixHexColors(lightNeutral.textSecondary, lightTextTint, tint * 0.24),
    textMuted:
      contrastLevel === "high"
        ? lightNeutral.textMuted
        : mixHexColors(lightNeutral.textMuted, lightTextTint, tint * 0.2),
    accent: lightAccent,
    accentSoft: mixHexColors(lightAccent, "#FFFFFF", 0.16),
    accentContainer: mixHexColors(
      lightBgSurface,
      lightAccent,
      contrastLevel === "high" ? 0.16 : 0.13
    ),
    onAccentContainer: mixHexColors(
      lightAccent,
      "#000000",
      contrastLevel === "high" ? 0.44 : 0.3
    ),
    success: contrastLevel === "high" ? "#0B6623" : "#12883E",
    warning: contrastLevel === "high" ? "#854800" : "#B36205",
    error: contrastLevel === "high" ? "#A60000" : "#BA1A1A",
  };

  const darkNeutral =
    contrastLevel === "soft"
      ? {
          bgApp: "#16181C",
          bgSurface: "#1C1F25",
          bgSubtle: "#22262D",
          bgMuted: "#2A2F38",
          bgHigh: "#333944",
          bgHighest: "#3D4451",
          border: "#343A46",
          textPrimary: "#E7EAEF",
          textSecondary: "#A3ACB8",
          textMuted: "#747E8C",
        }
      : contrastLevel === "high"
      ? {
          bgApp: "#060709",
          bgSurface: "#0F1115",
          bgSubtle: "#171A20",
          bgMuted: "#22262E",
          bgHigh: "#2D323D",
          bgHighest: "#3A404D",
          border: "#7E8694",
          textPrimary: "#FFFFFF",
          textSecondary: "#E4E6EB",
          textMuted: "#B4B9C4",
        }
      : {
          bgApp: "#121418",
          bgSurface: "#181B20",
          bgSubtle: "#1E2229",
          bgMuted: "#262B34",
          bgHigh: "#2F3540",
          bgHighest: "#39404D",
          border: "#2F3541",
          textPrimary: "#F2F4F7",
          textSecondary: "#A4ADBA",
          textMuted: "#737C8A",
        };

  const darkTintScale = contrastLevel === "high" ? 0.5 : 1;
  const darkBgApp = mixHexColors(darkNeutral.bgApp, darkSurfaceTint, tint * 0.18 * darkTintScale);
  const darkBgSurface = mixHexColors(
    darkNeutral.bgSurface,
    darkSurfaceTint,
    tint * 0.2 * darkTintScale
  );
  const darkBgSubtle = mixHexColors(
    darkNeutral.bgSubtle,
    darkSurfaceTint,
    tint * 0.22 * darkTintScale
  );
  const darkBgMuted = mixHexColors(
    darkNeutral.bgMuted,
    darkSurfaceTint,
    tint * 0.24 * darkTintScale
  );
  const darkBgHigh = mixHexColors(
    darkNeutral.bgHigh,
    darkSurfaceTint,
    tint * 0.26 * darkTintScale
  );
  const darkBgHighest = mixHexColors(
    darkNeutral.bgHighest,
    darkSurfaceTint,
    tint * 0.28 * darkTintScale
  );
  const darkBorder = mixHexColors(
    darkNeutral.border,
    darkSurfaceTint,
    tint * (contrastLevel === "high" ? 0.22 : 0.28)
  );

  const dark: Required<ThemePaletteColors> = {
    bgApp: darkBgApp,
    bgSurface: darkBgSurface,
    bgSubtle: darkBgSubtle,
    bgMuted: darkBgMuted,
    bgHigh: darkBgHigh,
    bgHighest: darkBgHighest,
    border: darkBorder,
    textPrimary:
      contrastLevel === "high"
        ? darkNeutral.textPrimary
        : mixHexColors(darkNeutral.textPrimary, darkTextTint, tint * 0.14),
    textSecondary:
      contrastLevel === "high"
        ? darkNeutral.textSecondary
        : mixHexColors(darkNeutral.textSecondary, darkTextTint, tint * 0.18),
    textMuted:
      contrastLevel === "high"
        ? darkNeutral.textMuted
        : mixHexColors(darkNeutral.textMuted, darkTextTint, tint * 0.16),
    accent: darkAccent,
    accentSoft: mixHexColors(darkAccent, "#FFFFFF", 0.2),
    accentContainer: mixHexColors(darkBgSurface, darkAccent, 0.25),
    onAccentContainer:
      contrastLevel === "high" ? "#FFFFFF" : mixHexColors(darkAccent, "#FFFFFF", 0.74),
    success: "#4ADE80",
    warning: contrastLevel === "high" ? "#FDE047" : "#FBBF24",
    error: contrastLevel === "high" ? "#FCA5A5" : "#F87171",
  };

  return { light, dark };
}

/**
 * Generates a balanced, pleasant random creative seed color (S: 50-80%, L: 36-52%).
 */
export function generateRandomCreativeSeed(): string {
  const hue = Math.random() * 360;
  const sat = 0.5 + Math.random() * 0.3;
  const light = 0.36 + Math.random() * 0.16;
  return hslToHex(hue, sat, light);
}

/**
 * Smart hue-bucket + saturation/lightness-weighted clustering over sampled RGBA image pixels.
 * Skips transparent, near-black (L < 0.16), near-white (L > 0.84), and dull gray (S < 0.15) pixels.
 */
export function extractSeedColorFromRgba(rgba: Uint8ClampedArray): string {
  const BUCKET_COUNT = 24;
  const buckets = Array.from({ length: BUCKET_COUNT }, () => ({
    r: 0,
    g: 0,
    b: 0,
    weight: 0,
  }));

  let fbR = 0;
  let fbG = 0;
  let fbB = 0;
  let fbWeight = 0;

  for (let i = 0; i + 3 < rgba.length; i += 4) {
    const a = rgba[i + 3];
    if (a < 128) continue;

    const r = rgba[i];
    const g = rgba[i + 1];
    const b = rgba[i + 2];
    const [h, s, l] = rgbToHsl(r, g, b);

    if (s >= 0.08 && l >= 0.08 && l <= 0.92) {
      const wFallback = 0.25 + s;
      fbR += r * wFallback;
      fbG += g * wFallback;
      fbB += b * wFallback;
      fbWeight += wFallback;
    }

    if (l < 0.16 || l > 0.84 || s < 0.15) continue;

    const lightnessScore = 1 - Math.abs(l - 0.5) * 1.15;
    const weight = (0.35 + s * 1.45) * Math.max(0.2, lightnessScore);
    const idx = Math.floor((((h % 360) + 360) % 360) / (360 / BUCKET_COUNT)) % BUCKET_COUNT;

    buckets[idx].r += r * weight;
    buckets[idx].g += g * weight;
    buckets[idx].b += b * weight;
    buckets[idx].weight += weight;
  }

  // Pick dominant cluster using circular 3-bucket neighborhood smoothing
  let bestIdx = -1;
  let bestClusterWeight = 0;
  for (let i = 0; i < BUCKET_COUNT; i += 1) {
    const prev = buckets[(i - 1 + BUCKET_COUNT) % BUCKET_COUNT].weight;
    const curr = buckets[i].weight;
    const next = buckets[(i + 1) % BUCKET_COUNT].weight;
    const score = curr + prev * 0.45 + next * 0.45;
    if (curr > 0 && score > bestClusterWeight) {
      bestClusterWeight = score;
      bestIdx = i;
    }
  }

  if (bestIdx >= 0 && buckets[bestIdx].weight > 0) {
    const prevIdx = (bestIdx - 1 + BUCKET_COUNT) % BUCKET_COUNT;
    const nextIdx = (bestIdx + 1) % BUCKET_COUNT;
    const totalW =
      buckets[bestIdx].weight +
      buckets[prevIdx].weight * 0.35 +
      buckets[nextIdx].weight * 0.35;
    const avgR =
      (buckets[bestIdx].r + buckets[prevIdx].r * 0.35 + buckets[nextIdx].r * 0.35) /
      totalW;
    const avgG =
      (buckets[bestIdx].g + buckets[prevIdx].g * 0.35 + buckets[nextIdx].g * 0.35) /
      totalW;
    const avgB =
      (buckets[bestIdx].b + buckets[prevIdx].b * 0.35 + buckets[nextIdx].b * 0.35) /
      totalW;
    return rgbToHexColor(avgR, avgG, avgB);
  }

  if (fbWeight > 0) {
    return rgbToHexColor(fbR / fbWeight, fbG / fbWeight, fbB / fbWeight);
  }

  return "#2563EB";
}

function mergeSafeColorObject(
  raw: unknown,
  fallback: ThemePaletteColors
): { palette: Required<ThemePaletteColors>; matched: number } {
  const base = {
    ...BLANK_LIGHT_PALETTE,
    ...fallback,
  } as Required<ThemePaletteColors>;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { palette: base, matched: 0 };
  }
  const src = raw as Record<string, unknown>;
  const out: Record<string, string> = { ...base };
  let matched = 0;

  for (const key of [...REQUIRED_THEME_COLOR_KEYS, ...OPTIONAL_THEME_COLOR_KEYS]) {
    const val = src[key];
    if (typeof val === "string") {
      const trimmed = val.trim();
      if (trimmed && isSafeColorLiteral(trimmed)) {
        out[key] = trimmed;
        matched += 1;
      }
    }
  }
  return { palette: out as unknown as Required<ThemePaletteColors>, matched };
}

function mapCssVarNameToToken(varName: string): keyof ThemePaletteColors | null {
  const n = varName.toLowerCase().replace(/^uo-/, "");

  // Exact camelCase or kebab matches first
  const exactMap: Record<string, keyof ThemePaletteColors> = {
    "bg-app": "bgApp",
    bgapp: "bgApp",
    "bg-surface": "bgSurface",
    bgsurface: "bgSurface",
    "bg-subtle": "bgSubtle",
    bgsubtle: "bgSubtle",
    "bg-muted": "bgMuted",
    bgmuted: "bgMuted",
    "bg-high": "bgHigh",
    bghigh: "bgHigh",
    "bg-highest": "bgHighest",
    bghighest: "bgHighest",
    border: "border",
    "text-primary": "textPrimary",
    textprimary: "textPrimary",
    "text-secondary": "textSecondary",
    textsecondary: "textSecondary",
    "text-muted": "textMuted",
    textmuted: "textMuted",
    accent: "accent",
    "accent-soft": "accentSoft",
    accentsoft: "accentSoft",
    "accent-container": "accentContainer",
    accentcontainer: "accentContainer",
    "on-accent-container": "onAccentContainer",
    onaccentcontainer: "onAccentContainer",
    success: "success",
    warning: "warning",
    error: "error",
  };
  if (exactMap[n]) return exactMap[n];

  // Semantic heuristics for arbitrary CSS :root themes (Tailwind/shadcn/Material/custom)
  if (/(?:on-accent|on-primary)-container/.test(n)) return "onAccentContainer";
  if (/(?:accent|primary)-container/.test(n)) return "accentContainer";
  if (/(?:accent|primary)-(?:soft|hover|light)/.test(n)) return "accentSoft";
  if (/(?:^|-)(?:success|positive|ok)(?:-|$)/.test(n)) return "success";
  if (/(?:^|-)(?:warning|warn|caution)(?:-|$)/.test(n)) return "warning";
  if (/(?:^|-)(?:error|danger|destructive)(?:-|$)/.test(n)) return "error";

  if (/(?:^|-)(?:text|fg|foreground|ink)(?:-|$)/.test(n) || /^on-surface/.test(n)) {
    if (/(?:muted|tertiary|subtle|disabled|placeholder)/.test(n)) return "textMuted";
    if (/(?:secondary|variant|dim|soft)/.test(n)) return "textSecondary";
    return "textPrimary";
  }

  if (/(?:border|outline|divider|stroke)/.test(n)) return "border";

  if (/(?:accent|primary|brand|tint|link|ring)/.test(n) && !/(?:bg|surface|canvas)/.test(n)) {
    return "accent";
  }

  if (/(?:bg|background|surface|canvas|card|panel|paper)/.test(n)) {
    if (/highest/.test(n)) return "bgHighest";
    if (/high/.test(n)) return "bgHigh";
    if (/muted/.test(n)) return "bgMuted";
    if (/(?:subtle|input|low|soft)/.test(n)) return "bgSubtle";
    if (/(?:surface|card|panel|popover)/.test(n)) return "bgSurface";
    return "bgApp";
  }

  return null;
}

/**
 * Parses external theme input in 3 supported formats (all colors filtered via `isSafeColorLiteral`):
 * 1. Standard Universal Office single palette JSON: `{ mode: "light"|"dark", colors: { ... } }`
 * 2. Dual palette JSON: `{ light: { ... }, dark: { ... } }`
 * 3. CSS `:root { --bg: #...; --primary: #...; }` variables (or chromatic hex seed fallback)
 */
export function parseExternalThemeInput(
  rawText: string,
  fallbackLight: ThemePaletteColors,
  fallbackDark: ThemePaletteColors
): ParsedExternalThemeResult {
  const trimmed = rawText.trim();
  if (!trimmed) {
    throw new Error("Input is empty / 输入内容为空");
  }

  // Attempt JSON parsing first (Formats 1 & 2)
  if (trimmed.startsWith("{")) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      throw new Error("Invalid JSON syntax / JSON 语法格式不正确");
    }

    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      const obj = parsed as Record<string, unknown>;

      // Format 1: { mode: "light" | "dark", colors: { ... } }
      if (
        (obj.mode === "light" || obj.mode === "dark") &&
        obj.colors &&
        typeof obj.colors === "object"
      ) {
        const mode = obj.mode;
        const { palette, matched } = mergeSafeColorObject(
          obj.colors,
          mode === "light" ? fallbackLight : fallbackDark
        );
        if (matched === 0) {
          throw new Error("No valid safe colors found in JSON / JSON 中未找到合法色值");
        }
        return {
          format: "uoffice-single",
          detectedMode: mode,
          ...(mode === "light" ? { light: palette } : { dark: palette }),
          seedHex: normalizeToHexPickerValue(palette.accent),
          matchedTokens: matched,
        };
      }

      // Format 2: { light?: { ... }, dark?: { ... } }
      const unwrapBucket = (candidate: unknown): unknown => {
        if (
          candidate &&
          typeof candidate === "object" &&
          !Array.isArray(candidate) &&
          "colors" in candidate &&
          typeof (candidate as Record<string, unknown>).colors === "object"
        ) {
          return (candidate as Record<string, unknown>).colors;
        }
        return candidate;
      };

      const hasLightKey = obj.light && typeof obj.light === "object";
      const hasDarkKey = obj.dark && typeof obj.dark === "object";
      if (hasLightKey || hasDarkKey) {
        const lightRes = hasLightKey
          ? mergeSafeColorObject(unwrapBucket(obj.light), fallbackLight)
          : null;
        const darkRes = hasDarkKey
          ? mergeSafeColorObject(unwrapBucket(obj.dark), fallbackDark)
          : null;
        const totalMatched = (lightRes?.matched ?? 0) + (darkRes?.matched ?? 0);
        if (totalMatched === 0) {
          throw new Error("No valid safe colors found in light/dark objects / 未找到合法色值");
        }
        const seedSource =
          (lightRes && lightRes.matched > 0 ? lightRes.palette.accent : undefined) ||
          (darkRes && darkRes.matched > 0 ? darkRes.palette.accent : undefined);
        return {
          format: "uoffice-dual",
          ...(lightRes && lightRes.matched > 0 ? { light: lightRes.palette } : {}),
          ...(darkRes && darkRes.matched > 0 ? { dark: darkRes.palette } : {}),
          detectedMode:
            lightRes && lightRes.matched > 0
              ? "light"
              : darkRes && darkRes.matched > 0
              ? "dark"
              : undefined,
          seedHex: seedSource ? normalizeToHexPickerValue(seedSource) : undefined,
          matchedTokens: totalMatched,
        };
      }
    }
  }

  // Format 3: CSS :root { --var: value; } variables
  const extracted: Partial<Record<keyof ThemePaletteColors, string>> = {};
  const allSafeColors: string[] = [];
  const cssVarRegex = /--([a-zA-Z0-9_-]+)\s*:\s*([^;}\r\n]+)/g;
  let match: RegExpExecArray | null;

  while ((match = cssVarRegex.exec(trimmed)) !== null) {
    const varName = match[1].trim();
    const rawVal = match[2].replace(/\s*!important\s*$/i, "").trim();
    if (!rawVal || !isSafeColorLiteral(rawVal)) continue;

    allSafeColors.push(rawVal);
    const tokenKey = mapCssVarNameToToken(varName);
    if (tokenKey && !extracted[tokenKey]) {
      extracted[tokenKey] = rawVal;
    }
  }

  const matchedKeys = Object.keys(extracted) as Array<keyof ThemePaletteColors>;
  if (matchedKeys.length >= 2) {
    // Infer light vs dark mode from surface or text luminance
    let detectedMode: "light" | "dark" = "light";
    const bgSample = extracted.bgApp || extracted.bgSurface || extracted.bgSubtle;
    const textSample = extracted.textPrimary;
    if (bgSample) {
      const rgb = parseColorToRgbTuple(bgSample);
      if (rgb && relativeLuminance(rgb) < 0.32) {
        detectedMode = "dark";
      }
    } else if (textSample) {
      const rgb = parseColorToRgbTuple(textSample);
      if (rgb && relativeLuminance(rgb) > 0.55) {
        detectedMode = "dark";
      }
    }

    const baseFallback = detectedMode === "dark" ? fallbackDark : fallbackLight;
    const primaryPalette: Required<ThemePaletteColors> = {
      ...(detectedMode === "dark" ? BLANK_DARK_PALETTE : BLANK_LIGHT_PALETTE),
      ...baseFallback,
      ...extracted,
    };

    // Derive missing accent companion tokens cleanly when accent was provided
    if (extracted.accent) {
      if (!extracted.accentSoft) {
        primaryPalette.accentSoft = mixHexColors(primaryPalette.accent, "#FFFFFF", 0.16);
      }
      if (!extracted.accentContainer) {
        primaryPalette.accentContainer = mixHexColors(
          primaryPalette.bgSurface,
          primaryPalette.accent,
          detectedMode === "dark" ? 0.24 : 0.13
        );
      }
      if (!extracted.onAccentContainer) {
        primaryPalette.onAccentContainer =
          detectedMode === "dark"
            ? mixHexColors(primaryPalette.accent, "#FFFFFF", 0.72)
            : mixHexColors(primaryPalette.accent, "#000000", 0.32);
      }
    }

    const oppositeMode: "light" | "dark" = detectedMode === "light" ? "dark" : "light";
    const oppositePalette = deriveOppositePalette(primaryPalette, oppositeMode);

    return {
      format: "css-vars",
      detectedMode,
      light: detectedMode === "light" ? primaryPalette : oppositePalette,
      dark: detectedMode === "dark" ? primaryPalette : oppositePalette,
      seedHex: normalizeToHexPickerValue(primaryPalette.accent),
      matchedTokens: matchedKeys.length,
    };
  }

  // Fallback: extract hex/rgb literals from CSS/text and pick the most chromatic color as seed
  const colorLiteralRegex =
    /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})\b|rgba?\(\s*[0-9.]+%?\s*[,\s]\s*[0-9.]+%?\s*[,\s]\s*[0-9.]+%?(?:\s*[,/]\s*[0-9.]+%?)?\s*\)/gi;
  let litMatch: RegExpExecArray | null;
  while ((litMatch = colorLiteralRegex.exec(trimmed)) !== null) {
    const val = litMatch[0].trim();
    if (isSafeColorLiteral(val)) {
      allSafeColors.push(val);
    }
  }

  let bestSeedHex: string | null = null;
  let bestScore = -1;
  for (const col of allSafeColors) {
    const rgb = parseColorToRgbTuple(col);
    if (!rgb) continue;
    const [, s, l] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
    const score = s * (1 - Math.abs(l - 0.5) * 1.1);
    if (score > bestScore) {
      bestScore = score;
      bestSeedHex = rgbToHexColor(rgb[0], rgb[1], rgb[2]);
    }
  }

  if (bestSeedHex) {
    const derived = generatePalettesFromSeed(bestSeedHex, 32, "balanced");
    return {
      format: "css-seed",
      light: derived.light,
      dark: derived.dark,
      seedHex: bestSeedHex,
      matchedTokens: 1,
    };
  }

  throw new Error(
    "Unrecognized theme format: provide Universal Office JSON or CSS :root variables with valid hex/rgb colors. / 未识别到有效主题 JSON 或 CSS 色值变量。"
  );
}

export function deriveOppositePalette(
  source: ThemePaletteColors,
  targetMode: "light" | "dark"
): Required<ThemePaletteColors> {
  const accentSrc = source.accent || "#2563EB";
  if (targetMode === "dark") {
    const bgApp = mixHexColors("#111418", accentSrc, 0.08);
    const bgSurface = mixHexColors("#181D23", accentSrc, 0.09);
    const bgSubtle = mixHexColors("#1F262E", accentSrc, 0.1);
    const bgMuted = mixHexColors("#27303A", accentSrc, 0.11);
    const accent = mixHexColors(accentSrc, "#FFFFFF", 0.34);
    return {
      bgApp,
      bgSurface,
      bgSubtle,
      bgMuted,
      bgHigh: mixHexColors(bgMuted, "#FFFFFF", 0.07),
      bgHighest: mixHexColors(bgMuted, "#FFFFFF", 0.13),
      border: mixHexColors("#333E4A", accentSrc, 0.14),
      textPrimary: "#ECEFF3",
      textSecondary: "#B0BCC8",
      textMuted: "#7E8E9E",
      accent,
      accentSoft: mixHexColors(accent, "#FFFFFF", 0.16),
      accentContainer: mixHexColors(bgSurface, accent, 0.23),
      onAccentContainer: "#EEF5FF",
      success: "#4CCB83",
      warning: "#E6A94D",
      error: "#F28B82",
    };
  }
  const bgApp = mixHexColors("#F5F6F8", accentSrc, 0.06);
  const bgSurface = mixHexColors("#FFFFFF", accentSrc, 0.02);
  const bgSubtle = mixHexColors("#EEF1F5", accentSrc, 0.07);
  const bgMuted = mixHexColors("#E4E8EF", accentSrc, 0.08);
  const accent = mixHexColors(accentSrc, "#000000", 0.24);
  return {
    bgApp,
    bgSurface,
    bgSubtle,
    bgMuted,
    bgHigh: mixHexColors(bgMuted, "#000000", 0.05),
    bgHighest: mixHexColors(bgMuted, "#000000", 0.1),
    border: mixHexColors("#D4DCE4", accentSrc, 0.1),
    textPrimary: "#182028",
    textSecondary: "#4C5966",
    textMuted: "#72808F",
    accent,
    accentSoft: mixHexColors(accent, "#FFFFFF", 0.14),
    accentContainer: mixHexColors(bgSurface, accent, 0.14),
    onAccentContainer: mixHexColors(accent, "#000000", 0.34),
    success: "#177A44",
    warning: "#A55E08",
    error: "#B3261E",
  };
}

/**
 * Generates a strictly safe, minimalist 48x48 transparent SVG icon reflecting the theme's colors.
 * Passes Rust `validate_safe_svg`, CLI, and registry security checks.
 */
export function buildAutoThemeIconSvg(
  light: ThemePaletteColors,
  dark: ThemePaletteColors,
  enableLight: boolean,
  enableDark: boolean
): string {
  const safeHex = (raw: string | undefined, fb: string) =>
    raw && isSafeColorLiteral(raw) ? normalizeToHexPickerValue(raw, fb) : fb;
  const primary = enableLight ? light : dark;
  const secondary = enableDark ? dark : light;
  const accentA = safeHex(primary.accent, "#2563EB");
  const accentB = safeHex(secondary.accent, "#3B82F6");
  const fillA = safeHex(primary.bgApp, "#F8F9FA");
  const fillB = safeHex(secondary.bgApp, "#141518");

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="none">
  <circle cx="24" cy="24" r="16.5" stroke="${accentA}" stroke-width="3.2"/>
  <path d="M24 7.5A16.5 16.5 0 0 0 24 40.5Z" fill="${fillA}" stroke="${accentA}" stroke-width="2"/>
  <path d="M24 7.5A16.5 16.5 0 0 1 24 40.5Z" fill="${fillB}" stroke="${accentB}" stroke-width="2"/>
  <circle cx="24" cy="24" r="5.5" fill="${accentA}"/>
</svg>
`;
}

export function cleanPaletteForExport(palette: ThemePaletteColors): ThemePaletteColors {
  const out: Record<string, string> = {};
  for (const k of [...REQUIRED_THEME_COLOR_KEYS, ...OPTIONAL_THEME_COLOR_KEYS]) {
    const val = palette[k];
    if (typeof val === "string" && val.trim() && isSafeColorLiteral(val.trim())) {
      out[k] = val.trim();
    }
  }
  return out as unknown as ThemePaletteColors;
}

export function isSafeSvgSnippet(svg: string): boolean {
  const s = svg.trim();
  if (!s || !/^<svg\b/i.test(s)) return false;
  return !(
    /<script\b/i.test(s) ||
    /<foreignObject\b/i.test(s) ||
    /<(?:animate|set)\b/i.test(s) ||
    /\bon[a-z]+\s*=/i.test(s) ||
    /\bxlink:href\s*=/i.test(s) ||
    /javascript:/i.test(s) ||
    /vbscript:/i.test(s) ||
    /data\s*:\s*text\/html/i.test(s) ||
    /<!DOCTYPE\b/i.test(s) ||
    /<!ENTITY\b/i.test(s) ||
    /@import\b/i.test(s) ||
    /url\s*\(\s*['"]?(?!#)/i.test(s)
  );
}
