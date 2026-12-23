import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type {
  ThemeArtworkConfig,
  ThemeArtworkDecoration,
  ThemeArtworkDecorationSlot,
  ThemeArtworkFit,
  ThemeCategory,
  ThemeMode,
  ThemePaletteColors,
} from "@uoffice/plugin-sdk";
import {
  AlertTriangle,
  BadgeCheck,
  Check,
  ChevronDown,
  ChevronRight,
  Code2,
  Columns2,
  Copy,
  Dices,
  Download,
  Eye,
  FileCode2,
  FolderOpen,
  Image as ImageIcon,
  ImagePlus,
  Loader2,
  Moon,
  Palette,
  Pause,
  Plus,
  Radio,
  RefreshCw,
  Rocket,
  RotateCcw,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Trash2,
  Unlink,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import {
  buildStandaloneThemeStarterZip,
  buildThemeAiPrompt,
} from "@/components/marketplace/aiPluginPromptBuilder";
import { THEME_CATEGORIES } from "@/components/marketplace/marketplaceConstants";
import {
  BLANK_DARK_PALETTE,
  BLANK_LIGHT_PALETTE,
  OPTIONAL_THEME_COLOR_KEYS,
  REQUIRED_THEME_COLOR_KEYS,
  buildAutoThemeIconSvg,
  cleanPaletteForExport,
  computeWcagContrast,
  deriveOppositePalette,
  extractSeedColorFromRgba,
  generatePalettesFromSeed,
  generateRandomCreativeSeed,
  isSafeSvgSnippet,
  mixHexColors,
  normalizeToHexPickerValue,
  parseColorToRgbTuple,
  parseExternalThemeInput,
  suggestThemePluginId,
  type SeedContrastLevel,
} from "@/components/marketplace/themePresets";
import { useT } from "@/i18n";
import { agentRuntime } from "@/runtime/agentRuntime";
import {
  applyCompiledThemeToDom,
  compilePaletteToCssVars,
  isSafeColorLiteral,
  type CompiledThemeVars,
} from "@/runtime/themeLoader";
import {
  isTauriRuntime,
  tauriBridge,
  type PreparedPublishPackage,
} from "@/services/tauriBridge";
import {
  extractErrorMessage,
  usePluginStore,
  type CatalogPluginItem,
} from "@/stores/pluginStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

const THEME_DRAFT_LS_KEY = "uoffice:dev_theme_draft_v2";

const THEME_CATEGORY_EN: Record<ThemeCategory, string> = {
  极简中性: "Minimal Neutral",
  浅色护眼: "Soft Eyecare",
  深色极客: "Dark Geek",
  品牌配色: "Brand Accent",
  高对比度: "High Contrast",
  季节插画: "Seasonal",
};

function getThemeCategoryLabel(cat: ThemeCategory, isEn: boolean): string {
  return isEn ? THEME_CATEGORY_EN[cat] ?? cat : cat;
}

type StudioSubMode = "visual" | "code";
type ToolkitTab = "seed" | "image" | "ai" | "import";

interface PersistedThemeDraft {
  editMode: ThemeMode;
  enableLight: boolean;
  enableDark: boolean;
  name: string;
  nameEn: string;
  customId: string;
  version: string;
  category: ThemeCategory;
  description: string;
  light: ThemePaletteColors;
  dark: ThemePaletteColors;
  customIconSvg: string | null;
  seedColor: string;
  tintPercent: number;
  contrastLevel: SeedContrastLevel;
}

function buildBlankThemeDraft(): PersistedThemeDraft {
  return {
    editMode: "light",
    enableLight: true,
    enableDark: true,
    name: "",
    nameEn: "",
    customId: "",
    version: "1.0.0",
    category: "极简中性",
    description: "",
    light: { ...BLANK_LIGHT_PALETTE },
    dark: { ...BLANK_DARK_PALETTE },
    customIconSvg: null,
    seedColor: "#2563EB",
    tintPercent: 25,
    contrastLevel: "balanced",
  };
}

function sanitizeColorBucket(
  raw: unknown,
  fallback: ThemePaletteColors
): ThemePaletteColors {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return { ...fallback };
  }
  const src = raw as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const key of REQUIRED_THEME_COLOR_KEYS) {
    const val = src[key];
    out[key] =
      typeof val === "string" && isSafeColorLiteral(val.trim())
        ? val.trim()
        : (fallback[key] ?? "#000000");
  }
  for (const key of OPTIONAL_THEME_COLOR_KEYS) {
    const val = src[key];
    if (typeof val === "string" && val.trim() && isSafeColorLiteral(val.trim())) {
      out[key] = val.trim();
    } else if (fallback[key]) {
      out[key] = fallback[key] as string;
    }
  }
  return out as unknown as ThemePaletteColors;
}

function loadThemeDraft(): PersistedThemeDraft {
  const defaults = buildBlankThemeDraft();
  if (typeof window === "undefined") return defaults;
  try {
    const raw = window.localStorage.getItem(THEME_DRAFT_LS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PersistedThemeDraft>;
    if (!parsed || typeof parsed !== "object") return defaults;
    const enableLight =
      typeof parsed.enableLight === "boolean" ? parsed.enableLight : defaults.enableLight;
    const enableDark =
      typeof parsed.enableDark === "boolean" ? parsed.enableDark : defaults.enableDark;
    const safeLight = enableLight || !enableDark;
    const contrastLevel: SeedContrastLevel =
      parsed.contrastLevel === "soft" ||
      parsed.contrastLevel === "balanced" ||
      parsed.contrastLevel === "high"
        ? parsed.contrastLevel
        : defaults.contrastLevel;
    return {
      editMode: parsed.editMode === "dark" ? "dark" : "light",
      enableLight: safeLight,
      enableDark,
      name: typeof parsed.name === "string" ? parsed.name : defaults.name,
      nameEn: typeof parsed.nameEn === "string" ? parsed.nameEn : defaults.nameEn,
      customId: typeof parsed.customId === "string" ? parsed.customId : "",
      version: typeof parsed.version === "string" ? parsed.version : defaults.version,
      category: THEME_CATEGORIES.includes(parsed.category as ThemeCategory)
        ? (parsed.category as ThemeCategory)
        : defaults.category,
      description:
        typeof parsed.description === "string" ? parsed.description : defaults.description,
      light: sanitizeColorBucket(parsed.light, defaults.light),
      dark: sanitizeColorBucket(parsed.dark, defaults.dark),
      customIconSvg:
        typeof parsed.customIconSvg === "string" && isSafeSvgSnippet(parsed.customIconSvg)
          ? parsed.customIconSvg
          : null,
      seedColor:
        typeof parsed.seedColor === "string" && parseColorToRgbTuple(parsed.seedColor)
          ? normalizeToHexPickerValue(parsed.seedColor, defaults.seedColor)
          : defaults.seedColor,
      tintPercent:
        typeof parsed.tintPercent === "number" && Number.isFinite(parsed.tintPercent)
          ? Math.max(0, Math.min(100, Math.round(parsed.tintPercent)))
          : defaults.tintPercent,
      contrastLevel,
    };
  } catch {
    return defaults;
  }
}

function encodeSvgDataUrl(svg: string): string {
  try {
    const bytes = new TextEncoder().encode(svg);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 1) {
      bin += String.fromCharCode(bytes[i]);
    }
    return `data:image/svg+xml;base64,${btoa(bin)}`;
  } catch {
    return "";
  }
}

interface TokenFieldDef {
  key: keyof ThemePaletteColors;
  labelZh: string;
  labelEn: string;
}

const SURFACE_FIELDS: TokenFieldDef[] = [
  { key: "bgApp", labelZh: "画布底色", labelEn: "App Canvas" },
  { key: "bgSurface", labelZh: "卡片表面", labelEn: "Surface" },
  { key: "bgSubtle", labelZh: "浅底输入区", labelEn: "Subtle Input" },
  { key: "bgMuted", labelZh: "弱化容器", labelEn: "Muted Fill" },
];

const TEXT_BORDER_FIELDS: TokenFieldDef[] = [
  { key: "border", labelZh: "边框分割线", labelEn: "Border" },
  { key: "textPrimary", labelZh: "主文字", labelEn: "Primary Text" },
  { key: "textSecondary", labelZh: "次级文字", labelEn: "Secondary Text" },
  { key: "textMuted", labelZh: "弱提示文字", labelEn: "Muted Text" },
];

const ACCENT_FIELDS: TokenFieldDef[] = [
  { key: "accent", labelZh: "主强调色", labelEn: "Primary Accent" },
];

const ADVANCED_FIELDS: TokenFieldDef[] = [
  { key: "bgHigh", labelZh: "高层容器", labelEn: "Surface High" },
  { key: "bgHighest", labelZh: "最高层容器", labelEn: "Surface Highest" },
  { key: "accentSoft", labelZh: "柔和强调色", labelEn: "Accent Soft" },
  { key: "accentContainer", labelZh: "强调浅底", labelEn: "Accent Container" },
  { key: "onAccentContainer", labelZh: "强调浅底字", labelEn: "On Accent Container" },
  { key: "success", labelZh: "成功状态色", labelEn: "Success" },
  { key: "warning", labelZh: "警告状态色", labelEn: "Warning" },
  { key: "error", labelZh: "错误状态色", labelEn: "Error" },
];

const MAX_ARTWORK_FILE_BYTES = 4 * 1024 * 1024;
const MAX_ARTWORK_DECORATIONS = 6;
const ALLOWED_ARTWORK_EXTS = new Set(["png", "webp", "jpg", "jpeg", "svg"]);

interface ArtworkSlotOption {
  value: ThemeArtworkDecorationSlot;
  labelZh: string;
  labelEn: string;
}

const ARTWORK_SLOT_OPTIONS: ArtworkSlotOption[] = [
  { value: "top-right", labelZh: "右上角", labelEn: "Top Right" },
  { value: "top-center", labelZh: "顶部居中", labelEn: "Top Center" },
  { value: "top-left", labelZh: "左上角", labelEn: "Top Left" },
  { value: "bottom-left", labelZh: "左下角", labelEn: "Bottom Left" },
  { value: "bottom-center", labelZh: "底部居中", labelEn: "Bottom Center" },
  { value: "bottom-right", labelZh: "右下角", labelEn: "Bottom Right" },
  { value: "brand-badge", labelZh: "品牌徽章", labelEn: "Brand Badge" },
];

const ARTWORK_FIT_OPTIONS: Array<{
  value: ThemeArtworkFit;
  labelZh: string;
  labelEn: string;
}> = [
  { value: "cover", labelZh: "铺满", labelEn: "Cover" },
  { value: "contain", labelZh: "适应", labelEn: "Contain" },
  { value: "tile", labelZh: "平铺", labelEn: "Tile" },
];

interface ArtworkDecorationDraft {
  uid: string;
  slot: ThemeArtworkDecorationSlot;
  fileName: string;
  ext: string;
  dataUrl: string;
  widthPx: number;
  opacity: number;
  offsetX: number;
  offsetY: number;
}

interface ModeArtworkDraft {
  backgroundFileName: string | null;
  backgroundExt: string | null;
  backgroundDataUrl: string | null;
  backgroundFit: ThemeArtworkFit;
  backgroundOpacity: number;
  surfaceGlassOpacity: number;
  surfaceBlurPx: number;
  decorations: ArtworkDecorationDraft[];
}

function buildEmptyModeArtwork(): ModeArtworkDraft {
  return {
    backgroundFileName: null,
    backgroundExt: null,
    backgroundDataUrl: null,
    backgroundFit: "cover",
    backgroundOpacity: 0.9,
    surfaceGlassOpacity: 0.8,
    surfaceBlurPx: 8,
    decorations: [],
  };
}

function roundTwoDecimals(n: number): number {
  return Math.round(n * 100) / 100;
}

function extractBase64FromDataUrl(dataUrl: string): string {
  const marker = ";base64,";
  const idx = dataUrl.indexOf(marker);
  return idx >= 0 ? dataUrl.slice(idx + marker.length) : "";
}

function inferArtworkExtension(file: File): string | null {
  const nameMatch = file.name.toLowerCase().match(/\.([a-z0-9]+)$/);
  if (nameMatch && ALLOWED_ARTWORK_EXTS.has(nameMatch[1])) {
    return nameMatch[1];
  }
  const mime = file.type.toLowerCase();
  if (mime === "image/png") return "png";
  if (mime === "image/webp") return "webp";
  if (mime === "image/jpeg" || mime === "image/jpg") return "jpg";
  if (mime === "image/svg+xml") return "svg";
  return null;
}

async function readSafeArtworkImageFile(
  file: File,
  isEn: boolean
): Promise<{ ext: string; dataUrl: string; fileName: string }> {
  if (file.size <= 0) {
    throw new Error(isEn ? "Selected image file is empty." : "所选图片文件为空");
  }
  if (file.size > MAX_ARTWORK_FILE_BYTES) {
    throw new Error(
      isEn
        ? "Artwork image exceeds the 4 MB limit."
        : "图片体积超过 4 MB 上限，请压缩后再上传"
    );
  }
  const ext = inferArtworkExtension(file);
  if (!ext) {
    throw new Error(
      isEn
        ? "Unsupported image format. Use PNG, WebP, JPG, or SVG."
        : "不支持的图片格式，请上传 PNG / WebP / JPG / SVG"
    );
  }

  if (ext === "svg") {
    const text = await file.text();
    if (!isSafeSvgSnippet(text)) {
      throw new Error(
        isEn
          ? "SVG failed security check (scripts, animations, event handlers, or external URLs are disallowed)."
          : "SVG 未通过安全校验（禁止脚本、动画标签、事件属性或外链引用）"
      );
    }
    const dataUrl = encodeSvgDataUrl(text.trim());
    if (!dataUrl) {
      throw new Error(isEn ? "Failed to encode SVG." : "SVG 编码失败");
    }
    return { ext: "svg", dataUrl, fileName: file.name };
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string" && reader.result.includes(";base64,")) {
        resolve(reader.result);
      } else {
        reject(new Error(isEn ? "Failed to read image file." : "图片读取失败"));
      }
    };
    reader.onerror = () => {
      reject(new Error(isEn ? "Failed to read image file." : "图片读取失败"));
    };
    reader.readAsDataURL(file);
  });

  return { ext, dataUrl, fileName: file.name };
}

function buildModeArtworkExport(
  mode: ThemeMode,
  draft: ModeArtworkDraft
): {
  artworkConfig: ThemeArtworkConfig | undefined;
  assets: Array<{ path: string; contentBase64: string }>;
} {
  const assets: Array<{ path: string; contentBase64: string }> = [];
  const config: ThemeArtworkConfig = {};
  let hasAny = false;

  if (draft.backgroundDataUrl && draft.backgroundExt) {
    const bgPath = `assets/bg-${mode}.${draft.backgroundExt}`;
    const base64 = extractBase64FromDataUrl(draft.backgroundDataUrl);
    if (base64) {
      assets.push({ path: bgPath, contentBase64: base64 });
      config.backgroundImage = bgPath;
      config.backgroundFit = draft.backgroundFit;
      config.backgroundOpacity = roundTwoDecimals(
        Math.max(0.1, Math.min(1, draft.backgroundOpacity))
      );
      config.surfaceGlassOpacity = roundTwoDecimals(
        Math.max(0.55, Math.min(0.96, draft.surfaceGlassOpacity))
      );
      config.surfaceBlurPx = Math.max(0, Math.min(20, Math.round(draft.surfaceBlurPx)));
      hasAny = true;
    }
  }

  const exportedDecos: ThemeArtworkDecoration[] = [];
  for (const [idx, deco] of draft.decorations.slice(0, MAX_ARTWORK_DECORATIONS).entries()) {
    const base64 = extractBase64FromDataUrl(deco.dataUrl);
    if (!base64) continue;
    const decoPath = `assets/deco-${mode}-${idx}.${deco.ext}`;
    assets.push({ path: decoPath, contentBase64: base64 });
    exportedDecos.push({
      slot: deco.slot,
      image: decoPath,
      widthPx: Math.max(16, Math.min(360, Math.round(deco.widthPx))),
      opacity: roundTwoDecimals(Math.max(0.1, Math.min(1, deco.opacity))),
      ...(deco.offsetX !== 0
        ? { offsetX: Math.max(-64, Math.min(64, Math.round(deco.offsetX))) }
        : {}),
      ...(deco.offsetY !== 0
        ? { offsetY: Math.max(-64, Math.min(64, Math.round(deco.offsetY))) }
        : {}),
    });
  }

  if (exportedDecos.length > 0) {
    config.decorations = exportedDecos;
    hasAny = true;
  }

  return {
    artworkConfig: hasAny ? config : undefined,
    assets,
  };
}

function toTranslucentColor(rawColor: string, alpha: number): string {
  const rgb = parseColorToRgbTuple(rawColor);
  if (!rgb) return rawColor;
  const clamped = Math.max(0, Math.min(1, alpha));
  return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${roundTwoDecimals(clamped)})`;
}

function getMiniDecorationPositionClass(slot: ThemeArtworkDecorationSlot): string {
  switch (slot) {
    case "top-left":
      return "top-1 left-1";
    case "top-center":
      return "top-1 left-1/2 -translate-x-1/2";
    case "top-right":
      return "top-1 right-1";
    case "bottom-left":
      return "bottom-1 left-1";
    case "bottom-center":
      return "bottom-1 left-1/2 -translate-x-1/2";
    case "bottom-right":
    default:
      return "bottom-1 right-1";
  }
}

function MiniWorkspaceCard({
  modeKey,
  palette,
  artwork,
  isEn,
}: {
  modeKey: ThemeMode;
  palette: ThemePaletteColors;
  artwork?: ModeArtworkDraft;
  isEn: boolean;
}) {
  const c = palette;
  const accentBg =
    c.accentContainer ||
    mixHexColors(c.bgSurface, c.accent, modeKey === "dark" ? 0.24 : 0.12);
  const onAccent = c.onAccentContainer || (modeKey === "dark" ? "#F4F4F5" : c.accent);
  const ok = c.success || (modeKey === "dark" ? "#4ADE80" : "#177A44");
  const warn = c.warning || (modeKey === "dark" ? "#FBBF24" : "#A55E08");
  const err = c.error || (modeKey === "dark" ? "#F87171" : "#B3261E");

  const hasBg = Boolean(artwork?.backgroundDataUrl);
  const glassAlpha = artwork?.surfaceGlassOpacity ?? 0.8;
  const glassBlur = artwork?.surfaceBlurPx ?? 8;
  const glassBackdrop =
    hasBg && glassBlur > 0
      ? {
          backdropFilter: `blur(${Math.round(glassBlur * 0.75)}px)`,
          WebkitBackdropFilter: `blur(${Math.round(glassBlur * 0.75)}px)`,
        }
      : {};
  const panelColor = (color: string, boost = 0) =>
    hasBg ? toTranslucentColor(color, Math.min(0.98, glassAlpha + boost)) : color;

  const cornerDecorations = (artwork?.decorations ?? []).filter(
    (d) => d.slot !== "brand-badge"
  );
  const brandBadges = (artwork?.decorations ?? []).filter(
    (d) => d.slot === "brand-badge"
  );

  return (
    <div
      style={{
        backgroundColor: c.bgApp,
        borderColor: c.border,
        color: c.textPrimary,
      }}
      className="relative rounded-xl border overflow-hidden shadow-xs text-[11px] select-none transition-colors"
    >
      {/* Background Artwork Layer */}
      {hasBg && artwork?.backgroundDataUrl && (
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none z-0"
          style={{
            backgroundImage: `url("${artwork.backgroundDataUrl}")`,
            backgroundSize:
              artwork.backgroundFit === "tile" ? "auto" : artwork.backgroundFit,
            backgroundRepeat: artwork.backgroundFit === "tile" ? "repeat" : "no-repeat",
            backgroundPosition: "center",
            opacity: artwork.backgroundOpacity,
          }}
        />
      )}

      {/* Miniature Window Titlebar */}
      <div
        style={{
          backgroundColor: panelColor(c.bgSubtle, 0.04),
          borderBottomColor: c.border,
          ...glassBackdrop,
        }}
        className="relative z-[1] px-2.5 py-1.5 border-b flex items-center justify-between gap-2"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: err, opacity: 0.78 }}
          />
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: warn, opacity: 0.78 }}
          />
          <span
            className="w-2 h-2 rounded-full shrink-0"
            style={{ backgroundColor: ok, opacity: 0.78 }}
          />
          {brandBadges.map((badge) => (
            <img
              key={badge.uid}
              src={badge.dataUrl}
              alt=""
              className="pointer-events-none object-contain shrink-0 ml-0.5"
              style={{
                width: `${Math.max(12, Math.min(20, Math.round(badge.widthPx * 0.75)))}px`,
                height: `${Math.max(12, Math.min(20, Math.round(badge.widthPx * 0.75)))}px`,
                opacity: badge.opacity,
              }}
            />
          ))}
          <span
            style={{ color: c.textSecondary }}
            className="ml-1 font-medium truncate text-[10.5px]"
          >
            Universal Office ·{" "}
            {modeKey === "light" ? (isEn ? "Light" : "浅色") : isEn ? "Dark" : "深色"}
          </span>
        </div>
        <div
          style={{
            backgroundColor: panelColor(c.bgSurface, 0.06),
            borderColor: c.border,
            color: c.textMuted,
          }}
          className="px-2 py-0.5 rounded border text-[9.5px] whitespace-nowrap shrink-0"
        >
          {isEn ? "Ctrl+K Search..." : "Ctrl+K 搜索文档与命令"}
        </div>
      </div>

      {/* Miniature 4-Pane Layout */}
      <div className="relative z-[1] grid grid-cols-12 min-h-[192px]">
        {/* Activity Rail */}
        <div
          style={{
            backgroundColor: panelColor(c.bgSubtle),
            borderRightColor: c.border,
            ...glassBackdrop,
          }}
          className="col-span-1 py-2 border-r flex flex-col items-center gap-1.5"
        >
          <div
            style={{ backgroundColor: accentBg, color: onAccent }}
            className="w-5 h-5 rounded-md flex items-center justify-center font-semibold text-[9.5px]"
          >
            {isEn ? "N" : "笔"}
          </div>
          <div
            style={{ color: c.textMuted }}
            className="w-5 h-5 rounded-md flex items-center justify-center text-[9.5px]"
          >
            {isEn ? "D" : "公"}
          </div>
          <div
            style={{ color: c.textMuted }}
            className="w-5 h-5 rounded-md flex items-center justify-center text-[9.5px]"
          >
            {isEn ? "L" : "账"}
          </div>
        </div>

        {/* Sidebar Notes List */}
        <div
          style={{
            backgroundColor: panelColor(c.bgApp, -0.04),
            borderRightColor: c.border,
            ...glassBackdrop,
          }}
          className="col-span-3 p-2 border-r flex flex-col gap-1"
        >
          <div
            style={{ color: c.textMuted }}
            className="text-[9.5px] font-medium px-1 truncate"
          >
            {isEn ? "Workspace" : "工作区笔记"}
          </div>
          <div
            style={{ backgroundColor: accentBg, color: onAccent }}
            className="px-1.5 py-1 rounded-md font-medium truncate text-[10px]"
          >
            {isEn ? "Q4 Review Notes" : "Q4 产品复盘纪要"}
          </div>
          <div
            style={{ backgroundColor: panelColor(c.bgMuted), color: c.textPrimary }}
            className="px-1.5 py-1 rounded-md truncate text-[10px]"
          >
            {isEn ? "Annual Budget" : "年度预算执行表"}
          </div>
          <div
            style={{ color: c.textSecondary }}
            className="px-1.5 py-1 rounded-md truncate text-[10px]"
          >
            {isEn ? "Weekly Todos" : "周会待办清单"}
          </div>
        </div>

        {/* Center Document Surface */}
        <div
          style={{
            backgroundColor: panelColor(c.bgSurface, 0.04),
            borderRightColor: c.border,
            ...glassBackdrop,
          }}
          className="col-span-5 p-2.5 border-r flex flex-col justify-between gap-2"
        >
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-1">
              <span
                className="font-semibold text-[11.5px] truncate"
                style={{ color: c.textPrimary }}
              >
                {isEn ? "Q4 Review Notes" : "Q4 产品复盘纪要"}
              </span>
              <span
                style={{ backgroundColor: panelColor(c.bgMuted), color: c.textSecondary }}
                className="px-1.5 py-0.2 rounded text-[9px] shrink-0"
              >
                {isEn ? "Synced" : "已同步"}
              </span>
            </div>
            <p style={{ color: c.textSecondary }} className="text-[10px] leading-[15px]">
              {isEn
                ? "Declarative semantic tokens compile cleanly into light and dark layers with zero-flash boot."
                : "纯声明式语义色板自动编译双层变量，兼顾久看护眼清晰度与首帧零闪烁启动。"}
            </p>
            <div className="flex flex-wrap items-center gap-1 pt-0.5">
              <span
                style={{ backgroundColor: `${ok}1f`, color: ok }}
                className="px-1.5 py-0.2 rounded-full text-[9px] font-medium"
              >
                ✓ {isEn ? "Pass" : "通过"}
              </span>
              <span
                style={{ backgroundColor: `${warn}1f`, color: warn }}
                className="px-1.5 py-0.2 rounded-full text-[9px] font-medium"
              >
                ⚠ {isEn ? "Review" : "待复核"}
              </span>
              <span
                style={{ backgroundColor: `${err}1f`, color: err }}
                className="px-1.5 py-0.2 rounded-full text-[9px] font-medium"
              >
                ✕ {isEn ? "Alert" : "异常"}
              </span>
            </div>
          </div>

          <div
            className="flex items-center gap-1.5 pt-1.5 border-t"
            style={{ borderTopColor: c.border }}
          >
            <span
              style={{ backgroundColor: c.accent, color: "#FFFFFF" }}
              className="px-2 py-0.5 rounded text-[9.5px] font-medium whitespace-nowrap"
            >
              {isEn ? "Export" : "导出文档"}
            </span>
            <span
              style={{
                backgroundColor: panelColor(c.bgSubtle),
                borderColor: c.border,
                color: c.textPrimary,
              }}
              className="px-2 py-0.5 rounded border text-[9.5px] whitespace-nowrap"
            >
              {isEn ? "Polish" : "AI 润色"}
            </span>
          </div>
        </div>

        {/* Right AI Copilot */}
        <div
          style={{
            backgroundColor: panelColor(c.bgSubtle),
            ...glassBackdrop,
          }}
          className="col-span-3 p-2 flex flex-col justify-between gap-1.5"
        >
          <div className="space-y-1">
            <div style={{ color: c.textSecondary }} className="text-[9.5px] font-semibold">
              {isEn ? "AI Copilot" : "AI 副驾"}
            </div>
            <div
              style={{
                backgroundColor: panelColor(c.bgSurface, 0.04),
                borderColor: c.border,
                color: c.textPrimary,
              }}
              className="p-1.5 rounded border text-[9.5px] leading-[13.5px]"
            >
              {isEn
                ? "Extracted 3 key decisions and next action items."
                : "已提炼 3 条核心结论与下一步行动清单。"}
            </div>
          </div>
          <div
            style={{
              backgroundColor: panelColor(c.bgSurface, 0.04),
              borderColor: c.border,
              color: c.textMuted,
            }}
            className="px-1.5 py-1 rounded border text-[9px] truncate"
          >
            {isEn ? "Ask AI..." : "输入指令..."}
          </div>
        </div>
      </div>

      {/* Corner & Edge Decorations Overlay (Strictly Non-Interactive) */}
      {cornerDecorations.length > 0 && (
        <div
          aria-hidden="true"
          className="absolute inset-0 pointer-events-none overflow-hidden z-[2]"
        >
          {cornerDecorations.map((deco) => (
            <img
              key={deco.uid}
              src={deco.dataUrl}
              alt=""
              className={`absolute pointer-events-none object-contain max-w-[44%] max-h-[46%] ${getMiniDecorationPositionClass(
                deco.slot
              )}`}
              style={{
                width: `${Math.max(16, Math.round(deco.widthPx * 0.34))}px`,
                opacity: deco.opacity,
              }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

export interface ThemeCreatorStudioProps {
  isActive: boolean;
  onOpenPublishModal: (initialPrepared?: PreparedPublishPackage) => void;
}

export function ThemeCreatorStudio({
  isActive,
  onOpenPublishModal,
}: ThemeCreatorStudioProps) {
  const { t, locale } = useT();
  const isEn = locale === "en-US";
  const isDesktop = isTauriRuntime();
  const addToast = useWorkspaceStore((s) => s.addToast);
  const plugins = usePluginStore((s) => s.plugins);

  const [initial] = useState<PersistedThemeDraft>(loadThemeDraft);
  const [subMode, setSubMode] = useState<StudioSubMode>("visual");
  const [toolkitTab, setToolkitTab] = useState<ToolkitTab>("seed");

  const [editMode, setEditMode] = useState<ThemeMode>(initial.editMode);
  const [enableLight, setEnableLight] = useState(initial.enableLight);
  const [enableDark, setEnableDark] = useState(initial.enableDark);
  const [name, setName] = useState(initial.name);
  const [nameEn, setNameEn] = useState(initial.nameEn);
  const [customId, setCustomId] = useState(initial.customId);
  const [version, setVersion] = useState(initial.version);
  const [category, setCategory] = useState<ThemeCategory>(initial.category);
  const [description, setDescription] = useState(initial.description);
  const [lightPalette, setLightPalette] = useState<ThemePaletteColors>(initial.light);
  const [darkPalette, setDarkPalette] = useState<ThemePaletteColors>(initial.dark);
  const [customIconSvg, setCustomIconSvg] = useState<string | null>(initial.customIconSvg);

  // Seed generator controls
  const [seedColor, setSeedColor] = useState(initial.seedColor);
  const [seedHexInput, setSeedHexInput] = useState(initial.seedColor);
  const [tintPercent, setTintPercent] = useState(initial.tintPercent);
  const [contrastLevel, setContrastLevel] = useState<SeedContrastLevel>(initial.contrastLevel);

  // Image color extractor state
  const [imageThumbUrl, setImageThumbUrl] = useState<string | null>(null);
  const [imageExtractedHex, setImageExtractedHex] = useState<string | null>(null);
  const [imageDragging, setImageDragging] = useState(false);
  const imageThumbRef = useRef<string | null>(null);

  // AI freeform state
  const [aiMoodInput, setAiMoodInput] = useState("");
  const [aiGenerating, setAiGenerating] = useState(false);
  const aiAbortRef = useRef<AbortController | null>(null);

  // External JSON / CSS import state
  const [externalPasteText, setExternalPasteText] = useState("");

  // In-memory per-mode artwork state (strictly excluded from localStorage to avoid 5MB quota limits)
  const [artworkByMode, setArtworkByMode] = useState<Record<ThemeMode, ModeArtworkDraft>>(
    () => ({
      light: buildEmptyModeArtwork(),
      dark: buildEmptyModeArtwork(),
    })
  );
  const [showArtworkSection, setShowArtworkSection] = useState(false);

  // Interactive UI controls
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [compareSplit, setCompareSplit] = useState(false);
  const [tryOnActive, setTryOnActive] = useState(false);
  const [showJson, setShowJson] = useState(false);
  const [jsonTab, setJsonTab] = useState<"manifest" | "light" | "dark">("manifest");
  const [copiedJson, setCopiedJson] = useState(false);
  const [packingAction, setPackingAction] = useState<"export" | "publish" | null>(null);

  // Code mode (local project + AI prompt) state
  const [showPromptPreview, setShowPromptPreview] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [mountingDir, setMountingDir] = useState(false);
  const [reloadingId, setReloadingId] = useState<string | null>(null);
  const [preparingDevDirId, setPreparingDevDirId] = useState<string | null>(null);

  const importFileInputRef = useRef<HTMLInputElement | null>(null);
  const imageFileInputRef = useRef<HTMLInputElement | null>(null);
  const svgFileInputRef = useRef<HTMLInputElement | null>(null);
  const artworkBgInputRef = useRef<HTMLInputElement | null>(null);
  const artworkDecoInputRef = useRef<HTMLInputElement | null>(null);

  // Clean up object URLs on unmount
  useEffect(() => {
    return () => {
      if (imageThumbRef.current) {
        URL.revokeObjectURL(imageThumbRef.current);
        imageThumbRef.current = null;
      }
    };
  }, []);

  // Persist draft cleanly to localStorage (v2 blank-first key)
  useEffect(() => {
    if (typeof window === "undefined") return;
    const payload: PersistedThemeDraft = {
      editMode,
      enableLight,
      enableDark,
      name,
      nameEn,
      customId,
      version,
      category,
      description,
      light: lightPalette,
      dark: darkPalette,
      customIconSvg,
      seedColor,
      tintPercent,
      contrastLevel,
    };
    try {
      window.localStorage.setItem(THEME_DRAFT_LS_KEY, JSON.stringify(payload));
    } catch {
      // Ignore quota errors
    }
  }, [
    editMode,
    enableLight,
    enableDark,
    name,
    nameEn,
    customId,
    version,
    category,
    description,
    lightPalette,
    darkPalette,
    customIconSvg,
    seedColor,
    tintPercent,
    contrastLevel,
  ]);

  const effectivePluginId = useMemo(
    () => customId.trim() || suggestThemePluginId(name, nameEn),
    [customId, name, nameEn]
  );

  const activePalette = editMode === "light" ? lightPalette : darkPalette;
  const activeArtwork = artworkByMode[editMode];
  const activeModeEnabled = editMode === "light" ? enableLight : enableDark;

  const previewSwatches = useMemo(() => {
    const primary = enableLight ? lightPalette : darkPalette;
    return [primary.bgApp, primary.bgSurface, primary.accent, primary.textPrimary].filter(
      (hex) => typeof hex === "string" && isSafeColorLiteral(hex)
    );
  }, [enableLight, lightPalette, darkPalette]);

  const effectiveIconSvg = useMemo(() => {
    if (customIconSvg && isSafeSvgSnippet(customIconSvg)) {
      return customIconSvg;
    }
    return buildAutoThemeIconSvg(lightPalette, darkPalette, enableLight, enableDark);
  }, [customIconSvg, lightPalette, darkPalette, enableLight, enableDark]);

  const iconPreviewUrl = useMemo(
    () => encodeSvgDataUrl(effectiveIconSvg),
    [effectiveIconSvg]
  );

  // Mounted local theme dev directories from pluginStore
  const devThemePlugins = useMemo(
    () => plugins.filter((p) => p.kind === "theme" && Boolean(p.devDir)),
    [plugins]
  );

  // Theme AI Prompt for Code mode
  const generatedThemePrompt = useMemo(
    () =>
      buildThemeAiPrompt({
        name: name.trim() || undefined,
        nameEn: nameEn.trim() || undefined,
        pluginId: customId.trim() || undefined,
        description: description.trim() || undefined,
        category,
      }),
    [name, nameEn, customId, description, category]
  );

  // Compiled live CSS vars for real-app Try-On
  const compiledDraftVars = useMemo<CompiledThemeVars>(() => {
    const vars: CompiledThemeVars = {};
    if (enableLight) {
      vars.light = compilePaletteToCssVars({
        mode: "light",
        colors: cleanPaletteForExport(lightPalette),
      });
    }
    if (enableDark) {
      vars.dark = compilePaletteToCssVars({
        mode: "dark",
        colors: cleanPaletteForExport(darkPalette),
      });
    }
    return vars;
  }, [enableLight, enableDark, lightPalette, darkPalette]);

  // Apply / restore temporary live app Try-On safely without mutating persisted preferences
  const tryOnWasAppliedRef = useRef(false);
  useEffect(() => {
    if (tryOnActive && isActive && subMode === "visual") {
      const targetMode: ThemeMode = activeModeEnabled
        ? editMode
        : enableLight
        ? "light"
        : "dark";
      const targetArtwork = artworkByMode[targetMode];
      const hasBg = Boolean(targetArtwork?.backgroundDataUrl);
      const hasDecos = (targetArtwork?.decorations.length ?? 0) > 0;
      if (typeof document !== "undefined") {
        document.documentElement.classList.toggle("dark", targetMode === "dark");
      }
      applyCompiledThemeToDom(compiledDraftVars, targetMode, false, hasBg);
      useSettingsStore.getState().setPreviewArtworkOverride(
        hasBg || hasDecos
          ? {
              mode: targetMode,
              ...(hasBg
                ? {
                    backgroundUrl: targetArtwork.backgroundDataUrl ?? undefined,
                    backgroundFit: targetArtwork.backgroundFit,
                    backgroundOpacity: targetArtwork.backgroundOpacity,
                    surfaceGlassOpacity: targetArtwork.surfaceGlassOpacity,
                    surfaceBlurPx: targetArtwork.surfaceBlurPx,
                  }
                : {}),
              ...(hasDecos
                ? {
                    decorations: targetArtwork.decorations.map((d) => ({
                      slot: d.slot,
                      url: d.dataUrl,
                      widthPx: d.widthPx,
                      opacity: d.opacity,
                      offsetX: d.offsetX,
                      offsetY: d.offsetY,
                    })),
                  }
                : {}),
            }
          : null
      );
      tryOnWasAppliedRef.current = true;
    } else if (tryOnWasAppliedRef.current) {
      tryOnWasAppliedRef.current = false;
      useSettingsStore.getState().setPreviewArtworkOverride(null);
      useSettingsStore.getState().restoreThemeDom();
    }
  }, [
    tryOnActive,
    isActive,
    subMode,
    editMode,
    activeModeEnabled,
    enableLight,
    compiledDraftVars,
    artworkByMode,
  ]);

  // Auto-exit try-on if tab becomes inactive or user switches to code mode
  useEffect(() => {
    if ((!isActive || subMode !== "visual") && tryOnActive) {
      setTryOnActive(false);
    }
  }, [isActive, subMode, tryOnActive]);

  useEffect(() => {
    return () => {
      aiAbortRef.current?.abort();
      if (tryOnWasAppliedRef.current) {
        tryOnWasAppliedRef.current = false;
        useSettingsStore.getState().setPreviewArtworkOverride(null);
        useSettingsStore.getState().restoreThemeDom();
      }
    };
  }, []);

  // Live WCAG contrast ratios for currently edited palette
  const wcagMetrics = useMemo(() => {
    const primaryRatio = computeWcagContrast(
      activePalette.textPrimary,
      activePalette.bgSurface
    );
    const secondaryRatio = computeWcagContrast(
      activePalette.textSecondary,
      activePalette.bgSurface
    );
    const buttonRatio = computeWcagContrast("#FFFFFF", activePalette.accent);
    return { primaryRatio, secondaryRatio, buttonRatio };
  }, [activePalette]);

  // Generated JSON files for inspection & export
  const generatedFiles = useMemo(() => {
    const slug = effectivePluginId.split(".").pop() || "custom-theme";
    const modes: { light?: string; dark?: string } = {};
    if (enableLight) modes.light = "theme/light.json";
    if (enableDark) modes.dark = "theme/dark.json";

    const manifestObj = {
      schemaVersion: 1,
      kind: "theme",
      id: effectivePluginId,
      name: name.trim() || (isEn ? "Custom Theme" : "自定义主题"),
      version: version.trim() || "1.0.0",
      minHostVersion: "0.2.22",
      description: description.trim(),
      icon: "assets/icon.svg",
      category,
      platforms: ["windows", "macos", "android"],
      contributes: {
        themes: [
          {
            id: slug,
            label: name.trim() || (isEn ? "Custom Theme" : "自定义主题"),
            ...(nameEn.trim() ? { labelEn: nameEn.trim() } : {}),
            modes,
            previewSwatches,
          },
        ],
      },
      permissions: [],
    };

    const lightArtworkExport = enableLight
      ? buildModeArtworkExport("light", artworkByMode.light)
      : { artworkConfig: undefined, assets: [] };
    const darkArtworkExport = enableDark
      ? buildModeArtworkExport("dark", artworkByMode.dark)
      : { artworkConfig: undefined, assets: [] };

    const lightJson = enableLight
      ? JSON.stringify(
          {
            mode: "light",
            colors: cleanPaletteForExport(lightPalette),
            ...(lightArtworkExport.artworkConfig
              ? { artwork: lightArtworkExport.artworkConfig }
              : {}),
          },
          null,
          2
        )
      : null;
    const darkJson = enableDark
      ? JSON.stringify(
          {
            mode: "dark",
            colors: cleanPaletteForExport(darkPalette),
            ...(darkArtworkExport.artworkConfig
              ? { artwork: darkArtworkExport.artworkConfig }
              : {}),
          },
          null,
          2
        )
      : null;

    return {
      manifestJson: JSON.stringify(manifestObj, null, 2),
      lightJson,
      darkJson,
      artworkAssets: [...lightArtworkExport.assets, ...darkArtworkExport.assets],
    };
  }, [
    effectivePluginId,
    enableLight,
    enableDark,
    name,
    nameEn,
    version,
    description,
    category,
    previewSwatches,
    lightPalette,
    darkPalette,
    artworkByMode,
    isEn,
  ]);

  // Apply seed derivation to both Light & Dark palettes immediately
  const applySeedDerivation = (
    nextSeed: string,
    nextTint: number,
    nextContrast: SeedContrastLevel
  ) => {
    const normalized = normalizeToHexPickerValue(nextSeed, "#2563EB");
    setSeedColor(normalized);
    setSeedHexInput(normalized);
    setTintPercent(nextTint);
    setContrastLevel(nextContrast);
    const derived = generatePalettesFromSeed(normalized, nextTint, nextContrast);
    setLightPalette(derived.light);
    setDarkPalette(derived.dark);
  };

  const handleSeedHexTextChange = (raw: string) => {
    setSeedHexInput(raw);
    const trimmed = raw.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
      applySeedDerivation(trimmed.toUpperCase(), tintPercent, contrastLevel);
    }
  };

  const handleRandomSeed = () => {
    const randomHex = generateRandomCreativeSeed();
    applySeedDerivation(randomHex, tintPercent, contrastLevel);
  };

  const handleResetBlankCanvas = () => {
    const blank = buildBlankThemeDraft();
    setEditMode(blank.editMode);
    setEnableLight(blank.enableLight);
    setEnableDark(blank.enableDark);
    setName(blank.name);
    setNameEn(blank.nameEn);
    setCustomId(blank.customId);
    setVersion(blank.version);
    setCategory(blank.category);
    setDescription(blank.description);
    setLightPalette({ ...blank.light });
    setDarkPalette({ ...blank.dark });
    setCustomIconSvg(null);
    setSeedColor(blank.seedColor);
    setSeedHexInput(blank.seedColor);
    setTintPercent(blank.tintPercent);
    setContrastLevel(blank.contrastLevel);
    if (imageThumbRef.current) {
      URL.revokeObjectURL(imageThumbRef.current);
      imageThumbRef.current = null;
    }
    setImageThumbUrl(null);
    setImageExtractedHex(null);
    setExternalPasteText("");
    setArtworkByMode({
      light: buildEmptyModeArtwork(),
      dark: buildEmptyModeArtwork(),
    });
    addToast(
      isEn ? "Reset to blank neutral canvas" : "已重置为空白中性画布",
      "info"
    );
  };

  const updateActiveArtwork = (
    updater: (prev: ModeArtworkDraft) => ModeArtworkDraft
  ) => {
    setArtworkByMode((prev) => ({
      ...prev,
      [editMode]: updater(prev[editMode]),
    }));
  };

  const handleUploadArtworkBackground = async (file: File) => {
    try {
      const uploaded = await readSafeArtworkImageFile(file, isEn);
      updateActiveArtwork((prev) => ({
        ...prev,
        backgroundFileName: uploaded.fileName,
        backgroundExt: uploaded.ext,
        backgroundDataUrl: uploaded.dataUrl,
      }));
      addToast(
        isEn
          ? `Uploaded ${editMode} background image`
          : `已上传${editMode === "light" ? "浅色" : "深色"}模式底图`,
        "success"
      );
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    }
  };

  const handleRemoveArtworkBackground = () => {
    updateActiveArtwork((prev) => ({
      ...prev,
      backgroundFileName: null,
      backgroundExt: null,
      backgroundDataUrl: null,
    }));
  };

  const handleAddArtworkDecoration = async (file: File) => {
    if (activeArtwork.decorations.length >= MAX_ARTWORK_DECORATIONS) {
      addToast(
        isEn
          ? `Maximum ${MAX_ARTWORK_DECORATIONS} decorations per mode.`
          : `每个模式最多支持 ${MAX_ARTWORK_DECORATIONS} 个挂饰`,
        "warning"
      );
      return;
    }
    try {
      const uploaded = await readSafeArtworkImageFile(file, isEn);
      const usedSlots = new Set(activeArtwork.decorations.map((d) => d.slot));
      const defaultOrder: ThemeArtworkDecorationSlot[] = [
        "top-right",
        "bottom-right",
        "bottom-left",
        "top-left",
        "top-center",
        "bottom-center",
        "brand-badge",
      ];
      const nextSlot =
        defaultOrder.find((s) => !usedSlots.has(s)) ?? "top-right";
      const nextDeco: ArtworkDecorationDraft = {
        uid: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        slot: nextSlot,
        fileName: uploaded.fileName,
        ext: uploaded.ext,
        dataUrl: uploaded.dataUrl,
        widthPx: nextSlot === "brand-badge" ? 22 : 180,
        opacity: 0.9,
        offsetX: 0,
        offsetY: 0,
      };
      updateActiveArtwork((prev) => ({
        ...prev,
        decorations: [...prev.decorations.slice(0, MAX_ARTWORK_DECORATIONS - 1), nextDeco],
      }));
      addToast(
        isEn ? "Added decoration overlay" : "已添加边角挂饰",
        "success"
      );
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    }
  };

  const handleUpdateArtworkDecoration = (
    uid: string,
    patch: Partial<ArtworkDecorationDraft>
  ) => {
    updateActiveArtwork((prev) => ({
      ...prev,
      decorations: prev.decorations.map((d) => {
        if (d.uid !== uid) return d;
        const next = { ...d, ...patch };
        if (patch.slot && patch.slot !== d.slot) {
          if (patch.slot === "brand-badge" && d.widthPx > 48) {
            next.widthPx = 22;
          } else if (d.slot === "brand-badge" && patch.slot !== "brand-badge" && d.widthPx <= 32) {
            next.widthPx = 180;
          }
        }
        return next;
      }),
    }));
  };

  const handleRemoveArtworkDecoration = (uid: string) => {
    updateActiveArtwork((prev) => ({
      ...prev,
      decorations: prev.decorations.filter((d) => d.uid !== uid),
    }));
  };

  const handleExtractFromImageFile = (file: File) => {
    if (!file.type.startsWith("image/")) {
      addToast(
        isEn ? "Please select an image file." : "请选择图片文件（PNG / JPG / WebP 等）",
        "warning"
      );
      return;
    }
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement("canvas");
        canvas.width = 48;
        canvas.height = 48;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          throw new Error(isEn ? "Canvas unavailable" : "无法初始化离屏画布");
        }
        ctx.drawImage(img, 0, 0, 48, 48);
        const { data } = ctx.getImageData(0, 0, 48, 48);
        const extracted = extractSeedColorFromRgba(data);

        if (imageThumbRef.current) {
          URL.revokeObjectURL(imageThumbRef.current);
        }
        imageThumbRef.current = objectUrl;
        setImageThumbUrl(objectUrl);
        setImageExtractedHex(extracted);

        const nextTint = Math.max(tintPercent, 28);
        applySeedDerivation(extracted, nextTint, contrastLevel);
        setEnableLight(true);
        setEnableDark(true);
        addToast(
          isEn
            ? `Extracted seed ${extracted} and generated Light + Dark palettes`
            : `已从图片提取主色 ${extracted} 并派生双模色板`,
          "success"
        );
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        addToast(extractErrorMessage(err), "error");
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      addToast(
        isEn ? "Failed to decode image file." : "图片读取失败，请换一张本地图片重试",
        "error"
      );
    };
    img.src = objectUrl;
  };

  const handleToggleCurrentMode = (checked: boolean) => {
    if (editMode === "light") {
      if (!checked && !enableDark) {
        addToast(t("marketplace.themeCreatorNeedOneMode"), "warning");
        return;
      }
      setEnableLight(checked);
    } else {
      if (!checked && !enableLight) {
        addToast(t("marketplace.themeCreatorNeedOneMode"), "warning");
        return;
      }
      setEnableDark(checked);
    }
  };

  const handleDeriveOpposite = () => {
    if (editMode === "light") {
      setDarkPalette(deriveOppositePalette(lightPalette, "dark"));
      setEnableDark(true);
      setEditMode("dark");
      addToast(t("marketplace.themeCreatorDerivedDarkToast"), "success");
    } else {
      setLightPalette(deriveOppositePalette(darkPalette, "light"));
      setEnableLight(true);
      setEditMode("light");
      addToast(t("marketplace.themeCreatorDerivedLightToast"), "success");
    }
  };

  const handleColorChange = (key: keyof ThemePaletteColors, nextVal: string) => {
    if (editMode === "light") {
      setLightPalette((prev) => ({ ...prev, [key]: nextVal }));
    } else {
      setDarkPalette((prev) => ({ ...prev, [key]: nextVal }));
    }
  };

  const handleAiGeneratePalette = async () => {
    const mood = aiMoodInput.trim();
    if (!mood || aiGenerating) return;
    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;
    setAiGenerating(true);

    try {
      const res = await agentRuntime.inlineGenerate({
        kind: "text",
        content: mood,
        signal: controller.signal,
        instruction: [
          "你是顶级的桌面软件色彩与 UI 设计总监，请根据用户描述的视觉氛围，为 Universal Office 设计一套克制、高级、久看护眼的浅色 + 深色双模式语义色板。",
          "要求：",
          "1. 浅色与深色模式的主文字(textPrimary)与卡片表面(bgSurface) WCAG 对比度均 >= 8:1，次级文字(textSecondary)与表面 >= 4.5:1。",
          "2. 所有色值必须使用标准 6 位大写十六进制 #RRGGBB。",
          `3. category 必须从 [${THEME_CATEGORIES.join("、")}] 中选一个。`,
          "4. 严格只输出纯 JSON 对象，严禁添加任何解释或 Markdown 代码块围栏，字段结构如下：",
          '{"name":"4字中文雅致主题名","nameEn":"English Name","category":"极简中性","description":"1~2句优雅中文简介","light":{"bgApp":"#...","bgSurface":"#...","bgSubtle":"#...","bgMuted":"#...","bgHigh":"#...","bgHighest":"#...","border":"#...","textPrimary":"#...","textSecondary":"#...","textMuted":"#...","accent":"#...","accentSoft":"#...","accentContainer":"#...","onAccentContainer":"#...","success":"#...","warning":"#...","error":"#..."},"dark":{"bgApp":"#...","bgSurface":"#...","bgSubtle":"#...","bgMuted":"#...","bgHigh":"#...","bgHighest":"#...","border":"#...","textPrimary":"#...","textSecondary":"#...","textMuted":"#...","accent":"#...","accentSoft":"#...","accentContainer":"#...","onAccentContainer":"#...","success":"#...","warning":"#...","error":"#..."}}',
        ].join("\n"),
      });

      if (controller.signal.aborted || res.aborted) return;

      const stripped = res.text
        .trim()
        .replace(/^```(?:json)?\s*/i, "")
        .replace(/\s*```$/i, "")
        .trim();
      const firstBrace = stripped.indexOf("{");
      const lastBrace = stripped.lastIndexOf("}");
      if (firstBrace < 0 || lastBrace <= firstBrace) {
        throw new Error(
          isEn
            ? "AI did not return a valid palette JSON."
            : "AI 未返回有效的色板 JSON，请重试或换一个描述。"
        );
      }

      const parsed = JSON.parse(stripped.slice(firstBrace, lastBrace + 1)) as Record<
        string,
        unknown
      >;
      const nextLight = sanitizeColorBucket(parsed.light, lightPalette);
      const nextDark = sanitizeColorBucket(parsed.dark, darkPalette);

      setLightPalette(nextLight);
      setDarkPalette(nextDark);
      setEnableLight(true);
      setEnableDark(true);
      setCustomIconSvg(null);
      if (nextLight.accent) {
        const norm = normalizeToHexPickerValue(nextLight.accent, seedColor);
        setSeedColor(norm);
        setSeedHexInput(norm);
      }
      if (typeof parsed.name === "string" && parsed.name.trim()) {
        setName(parsed.name.trim().slice(0, 32));
      }
      if (typeof parsed.nameEn === "string" && parsed.nameEn.trim()) {
        setNameEn(parsed.nameEn.trim().slice(0, 40));
      }
      if (
        typeof parsed.category === "string" &&
        THEME_CATEGORIES.includes(parsed.category as ThemeCategory)
      ) {
        setCategory(parsed.category as ThemeCategory);
      }
      if (typeof parsed.description === "string" && parsed.description.trim()) {
        setDescription(parsed.description.trim().slice(0, 180));
      }
      setCustomId("");
      addToast(t("marketplace.themeCreatorAiDoneToast"), "success");
    } catch (err) {
      if (!controller.signal.aborted) {
        addToast(extractErrorMessage(err), "error");
      }
    } finally {
      if (aiAbortRef.current === controller) {
        aiAbortRef.current = null;
      }
      setAiGenerating(false);
    }
  };

  const applyParsedExternalInput = (rawText: string) => {
    try {
      const result = parseExternalThemeInput(rawText, lightPalette, darkPalette);
      if (result.light) {
        setLightPalette(result.light);
        setEnableLight(true);
      }
      if (result.dark) {
        setDarkPalette(result.dark);
        setEnableDark(true);
      }
      if (result.detectedMode) {
        setEditMode(result.detectedMode);
      }
      if (result.seedHex) {
        setSeedColor(result.seedHex);
        setSeedHexInput(result.seedHex);
      }

      if (result.format === "uoffice-single") {
        addToast(
          isEn
            ? `Imported ${result.detectedMode} palette JSON (${result.matchedTokens} tokens)`
            : `已导入${result.detectedMode === "light" ? "浅色" : "深色"}色板 JSON（${result.matchedTokens} 项）`,
          "success"
        );
      } else if (result.format === "uoffice-dual") {
        addToast(
          isEn
            ? `Imported dual palette JSON (${result.matchedTokens} tokens)`
            : `已导入双模色板 JSON（共 ${result.matchedTokens} 项）`,
          "success"
        );
      } else if (result.format === "css-vars") {
        addToast(
          isEn
            ? `Mapped ${result.matchedTokens} CSS variables and derived companion mode`
            : `已映射 ${result.matchedTokens} 个 CSS 变量并自动派生配套模式`,
          "success"
        );
      } else {
        addToast(
          isEn
            ? `Extracted seed ${result.seedHex} from CSS and generated balanced palettes`
            : `已从 CSS 提取主色 ${result.seedHex} 并派生双模色板`,
          "success"
        );
      }
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    }
  };

  const handleImportExternalFile = async (file: File) => {
    try {
      const text = await file.text();
      setExternalPasteText(text.slice(0, 24000));
      applyParsedExternalInput(text);
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    }
  };

  const handleUploadCustomSvg = async (file: File) => {
    try {
      const text = await file.text();
      if (text.length > 512 * 1024) {
        throw new Error(isEn ? "SVG exceeds 512 KB limit." : "SVG 文件超过 512 KB 上限");
      }
      if (!isSafeSvgSnippet(text)) {
        throw new Error(
          isEn
            ? "SVG failed security check (scripts, event handlers, or external URLs are disallowed)."
            : "SVG 未通过安全校验（禁止包含脚本、事件属性或外链引用）"
        );
      }
      setCustomIconSvg(text.trim());
      addToast(
        isEn ? "Applied custom SVG theme icon" : "已应用自定义 SVG 主题图标",
        "success"
      );
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    }
  };

  const handlePrepareThemePackage = async (action: "export" | "publish") => {
    if (!isDesktop) {
      addToast(t("marketplace.publishDesktopOnly"), "warning");
      return;
    }
    const cleanName = name.trim();
    const cleanDesc = description.trim();
    const cleanVersion = version.trim() || "1.0.0";

    if (!cleanName) {
      addToast(isEn ? "Please enter a theme name." : "请填写主题名称", "warning");
      return;
    }
    if (!cleanDesc) {
      addToast(isEn ? "Please enter a theme description." : "请填写主题简介", "warning");
      return;
    }
    if (!enableLight && !enableDark) {
      addToast(t("marketplace.themeCreatorNeedOneMode"), "warning");
      return;
    }

    try {
      setPackingAction(action);
      const pkg = await tauriBridge.pluginPublishPrepareTheme({
        id: effectivePluginId,
        name: cleanName,
        nameEn: nameEn.trim() || undefined,
        version: cleanVersion,
        description: cleanDesc,
        category,
        lightPaletteJson: generatedFiles.lightJson ?? undefined,
        darkPaletteJson: generatedFiles.darkJson ?? undefined,
        previewSwatches,
        iconSvg: effectiveIconSvg,
        assets:
          generatedFiles.artworkAssets.length > 0
            ? generatedFiles.artworkAssets
            : undefined,
      });

      if (action === "export") {
        if (!pkg.ready) {
          addToast(t("marketplace.publishCheckFailedToast"), "warning");
          onOpenPublishModal(pkg);
          return;
        }
        const saved = await tauriBridge.pluginPublishExportUop(pkg.stagingId);
        if (saved) {
          addToast(t("marketplace.publishExportedToast", { path: saved }), "success");
        }
        return;
      }

      if (!pkg.ready) {
        addToast(t("marketplace.publishCheckFailedToast"), "warning");
      }
      onOpenPublishModal(pkg);
    } catch (err) {
      addToast(
        t("marketplace.publishPrepareFailedToast", {
          reason: extractErrorMessage(err),
        }),
        "error"
      );
    } finally {
      setPackingAction(null);
    }
  };

  // Code Mode handlers
  const handleDownloadThemeStarterZip = () => {
    try {
      const { fileName, bytes } = buildStandaloneThemeStarterZip({
        name: name.trim() || undefined,
        nameEn: nameEn.trim() || undefined,
        pluginId: customId.trim() || undefined,
        description: description.trim() || undefined,
        category,
      });
      const buffer = bytes.buffer.slice(
        bytes.byteOffset,
        bytes.byteOffset + bytes.byteLength
      ) as ArrayBuffer;
      const blob = new Blob([buffer], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      addToast(
        isEn
          ? `Downloaded blank theme starter: ${fileName}`
          : `已下载空白主题模板：${fileName}`,
        "success"
      );
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    }
  };

  const handleCopyThemePrompt = async () => {
    try {
      await navigator.clipboard.writeText(generatedThemePrompt);
      setCopiedPrompt(true);
      setTimeout(() => setCopiedPrompt(false), 1800);
      addToast(
        isEn ? "Copied theme AI prompt to clipboard" : "已复制主题 AI 提示词",
        "success"
      );
    } catch {
      addToast(t("marketplace.aiPromptCopyFailedToast"), "error");
    }
  };

  const handleMountLocalThemeDir = async () => {
    if (!isDesktop) {
      addToast(t("marketplace.devDesktopOnlyNotice"), "warning");
      return;
    }
    try {
      setMountingDir(true);
      const targetDir = await tauriBridge.pluginPickDir();
      if (!targetDir) return;
      const manifest = await usePluginStore.getState().mountDevPluginDir(targetDir);
      addToast(
        t("marketplace.toastDevDirMounted", {
          name: manifest.name,
          version: manifest.version,
        }),
        "success"
      );
    } catch (err) {
      addToast(
        t("marketplace.toastDevDirMountFailed", {
          reason: extractErrorMessage(err),
        }),
        "error"
      );
    } finally {
      setMountingDir(false);
    }
  };

  const handleApplyDevTheme = async (dp: CatalogPluginItem) => {
    try {
      await usePluginStore.getState().applyThemeExtension(dp.id);
      addToast(
        isEn ? `Applied theme "${dp.name}"` : `已应用并预览主题「${dp.name}」`,
        "success"
      );
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    }
  };

  const handleToggleDevAutoReload = async (dp: CatalogPluginItem) => {
    const nextEnabled = !(dp.devAutoReload ?? true);
    try {
      await usePluginStore.getState().toggleDevAutoReload(dp.id, nextEnabled);
      addToast(
        t(
          nextEnabled
            ? "marketplace.toastDevAutoReloadToggledOn"
            : "marketplace.toastDevAutoReloadToggledOff",
          { name: dp.name }
        ),
        "info"
      );
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    }
  };

  const handleReloadDevTheme = async (dp: CatalogPluginItem) => {
    try {
      setReloadingId(dp.id);
      await usePluginStore.getState().reloadPlugin(dp.id);
      addToast(
        isEn ? `Reloaded "${dp.name}"` : `已重新加载「${dp.name}」`,
        "success"
      );
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    } finally {
      setReloadingId(null);
    }
  };

  const handlePackPublishDevDir = async (dp: CatalogPluginItem) => {
    if (!dp.devDir) return;
    try {
      setPreparingDevDirId(dp.id);
      const pkg = await tauriBridge.pluginPublishPrepare(dp.devDir, true);
      onOpenPublishModal(pkg);
    } catch (err) {
      addToast(
        t("marketplace.publishPrepareFailedToast", {
          reason: extractErrorMessage(err),
        }),
        "error"
      );
    } finally {
      setPreparingDevDirId(null);
    }
  };

  const handleUnmountDevDir = async (dp: CatalogPluginItem) => {
    try {
      await usePluginStore.getState().unmountDevPluginDir(dp.id);
      addToast(
        t("marketplace.toastDevDirUnmounted", { name: dp.name }),
        "info"
      );
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    }
  };

  const currentJsonText =
    jsonTab === "manifest"
      ? generatedFiles.manifestJson
      : jsonTab === "light"
      ? generatedFiles.lightJson ??
        (isEn
          ? "// Light mode disabled; theme/light.json will be omitted."
          : "// 浅色模式已关闭，打包时不会生成 theme/light.json")
      : generatedFiles.darkJson ??
        (isEn
          ? "// Dark mode disabled; theme/dark.json will be omitted."
          : "// 深色模式已关闭，打包时不会生成 theme/dark.json");

  const handleCopyJson = async () => {
    try {
      await navigator.clipboard.writeText(currentJsonText);
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 1600);
      addToast(isEn ? "Copied JSON" : "已复制 JSON", "success");
    } catch {
      addToast(isEn ? "Copy failed" : "复制失败", "error");
    }
  };

  const renderTokenControl = (field: TokenFieldDef) => {
    const rawVal = activePalette[field.key] ?? "";
    const pickerHex = normalizeToHexPickerValue(
      rawVal,
      editMode === "dark" ? "#1E293B" : "#F8F9FA"
    );
    const isValid = !rawVal || isSafeColorLiteral(rawVal);

    return (
      <div
        key={field.key}
        className={`flex items-center gap-2 px-2 py-1.5 rounded-lg border bg-light-surface dark:bg-dark-surface transition-colors ${
          isValid
            ? "border-light-outline-variant dark:border-dark-outline-variant focus-within:border-office-blue"
            : "border-red-500/70"
        }`}
      >
        <label className="relative w-6 h-6 rounded-md overflow-hidden border border-black/15 dark:border-white/15 shrink-0 cursor-pointer">
          <span
            className="block w-full h-full"
            style={{ backgroundColor: rawVal || pickerHex }}
          />
          <input
            type="color"
            value={pickerHex}
            aria-label={isEn ? field.labelEn : field.labelZh}
            onChange={(e) => handleColorChange(field.key, e.target.value.toUpperCase())}
            className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
          />
        </label>
        <div className="min-w-0 flex-1">
          <div className="text-[11.5px] font-medium text-light-on-surface dark:text-dark-on-surface truncate leading-tight">
            {isEn ? field.labelEn : field.labelZh}
          </div>
          <input
            type="text"
            value={rawVal}
            placeholder={isEn ? "Auto" : "自动派生"}
            onChange={(e) => handleColorChange(field.key, e.target.value)}
            className="w-full bg-transparent font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant focus:outline-none focus:text-light-on-surface dark:focus:text-dark-on-surface"
          />
        </div>
      </div>
    );
  };

  const renderWcagBadge = (
    label: string,
    ratio: number | null,
    minPass: number,
    aaaThreshold: number
  ) => {
    if (ratio === null) {
      return (
        <span className="px-2 py-0.5 rounded-md border border-light-outline-variant dark:border-dark-outline-variant text-[11px] font-mono text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap">
          {label} —
        </span>
      );
    }
    const pass = ratio >= minPass;
    const tier = ratio >= aaaThreshold ? "AAA" : pass ? "AA" : isEn ? "Low" : "偏低";
    return (
      <span
        className={`px-2 py-0.5 rounded-md border text-[11px] font-mono whitespace-nowrap ${
          pass
            ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300"
            : "bg-amber-500/10 border-amber-500/30 text-amber-700 dark:text-amber-300"
        }`}
      >
        {pass ? "✓" : "⚠"} {label} {ratio.toFixed(1)}:1 ({tier})
      </span>
    );
  };

  const modeCoverageTag =
    enableLight && enableDark
      ? isEn
        ? "Light + Dark"
        : "浅色 + 深色"
      : enableLight
      ? isEn
        ? "Light Only"
        : "仅浅色"
      : isEn
      ? "Dark Only"
      : "仅深色";

  const tryOnBanner =
    tryOnActive && isActive && subMode === "visual" && typeof document !== "undefined"
      ? createPortal(
          <div className="fixed top-3 left-1/2 -translate-x-1/2 z-[1200] max-w-[92vw] px-4 py-2 rounded-full border border-office-blue/40 bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface shadow-lg flex flex-wrap items-center gap-2.5 text-[12px]">
            <span className="w-2 h-2 rounded-full bg-office-blue animate-pulse shrink-0" />
            <span className="font-medium truncate max-w-[260px]">
              {t("marketplace.themeCreatorTryOnBanner", {
                name: name.trim() || (isEn ? "Draft Theme" : "草稿主题"),
              })}
            </span>
            {enableLight && enableDark && (
              <button
                type="button"
                onClick={() => setEditMode((m) => (m === "light" ? "dark" : "light"))}
                className="h-6 px-2.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-[11.5px] font-medium hover:border-office-blue whitespace-nowrap"
              >
                {editMode === "light"
                  ? isEn
                    ? "Preview Dark"
                    : "切到深色试穿"
                  : isEn
                  ? "Preview Light"
                  : "切到浅色试穿"}
              </button>
            )}
            <button
              type="button"
              onClick={() => setTryOnActive(false)}
              className="h-6 px-2.5 rounded-full bg-office-blue text-white text-[11.5px] font-medium inline-flex items-center gap-1 hover:opacity-90 whitespace-nowrap"
            >
              <X className="w-3 h-3" />
              <span>{t("marketplace.themeCreatorTryOnExit")}</span>
            </button>
          </div>,
          document.body
        )
      : null;

  return (
    <>
      {tryOnBanner}

      <section className="p-5 rounded-xl border border-emerald-500/30 dark:border-emerald-400/30 bg-light-surface dark:bg-dark-surface flex flex-col gap-4">
        {/* Studio Header + Visual / Code Sub-Mode Switcher */}
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
              <Palette className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h3 className="text-[15px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                  {isEn ? "Open Theme Workbench" : "外观主题自由工坊"}
                </h3>
                <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[11px] font-medium whitespace-nowrap">
                  {t("marketplace.themeCreatorBadge")}
                </span>
              </div>
              <p className="text-[12.5px] leading-[19px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                {isEn
                  ? "Start from a blank neutral canvas with seed derivation, image color extraction, AI ideation, CSS/JSON import, or local hot-reload projects."
                  : "零预设束缚的空白画布：支持种子色派生、图片吸色、AI 自由构思、CSS/JSON 导入，或切换本地源码目录热重载开发。"}
              </p>
            </div>
          </div>

          {/* Top Sub-Mode Switcher */}
          <div className="inline-flex items-center p-0.5 rounded-lg bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant shrink-0">
            <button
              type="button"
              onClick={() => setSubMode("visual")}
              className={`h-8 px-3 rounded-md text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                subMode === "visual"
                  ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary shadow-xs"
                  : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
              }`}
            >
              <Palette className="w-3.5 h-3.5" />
              <span>{isEn ? "Visual Creative Studio" : "可视化自由工坊"}</span>
            </button>
            <button
              type="button"
              onClick={() => setSubMode("code")}
              className={`h-8 px-3 rounded-md text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                subMode === "code"
                  ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary shadow-xs"
                  : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
              }`}
            >
              <Code2 className="w-3.5 h-3.5" />
              <span>{isEn ? "Local Project / AI Prompt" : "本地工程 / AI 提示词"}</span>
            </button>
          </div>
        </div>

        {subMode === "visual" ? (
          <>
            {/* Open Inspiration Toolkit Bar (4 Unconstrained Starting Modes) */}
            <div className="rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant/80 overflow-hidden">
              <div className="px-3 py-2 border-b border-light-outline-variant/60 dark:border-dark-outline-variant/60 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  {(
                    [
                      {
                        id: "seed" as const,
                        icon: SlidersHorizontal,
                        zh: "种子色派生",
                        en: "Seed Generator",
                      },
                      {
                        id: "image" as const,
                        icon: ImagePlus,
                        zh: "灵感图吸色",
                        en: "Image Extractor",
                      },
                      {
                        id: "ai" as const,
                        icon: Sparkles,
                        zh: "AI 自由构思",
                        en: "AI Ideation",
                      },
                      {
                        id: "import" as const,
                        icon: Upload,
                        zh: "导入 JSON / CSS",
                        en: "Import JSON / CSS",
                      },
                    ] as const
                  ).map((item) => {
                    const Icon = item.icon;
                    const active = toolkitTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setToolkitTab(item.id)}
                        className={`h-7 px-2.5 rounded-full border text-[11.5px] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                          active
                            ? "bg-light-secondary-container dark:bg-dark-secondary-container border-office-blue text-office-blue dark:text-dark-primary font-medium"
                            : "bg-light-surface dark:bg-dark-surface border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:border-office-blue/60"
                        }`}
                      >
                        <Icon className="w-3 h-3" />
                        <span>{isEn ? item.en : item.zh}</span>
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={handleResetBlankCanvas}
                  className="h-7 px-2.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:border-office-blue/60 inline-flex items-center gap-1 whitespace-nowrap shrink-0"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>{isEn ? "Reset to Blank Canvas" : "重置为空白画布"}</span>
                </button>
              </div>

              <div className="p-3">
                {/* Tab 1: Seed Color Derivation */}
                {toolkitTab === "seed" && (
                  <div className="flex flex-wrap items-center gap-3">
                    {/* Color Picker + Hex Input */}
                    <div className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface">
                      <label className="relative w-6 h-6 rounded-md overflow-hidden border border-black/15 dark:border-white/15 shrink-0 cursor-pointer">
                        <span
                          className="block w-full h-full"
                          style={{ backgroundColor: seedColor }}
                        />
                        <input
                          type="color"
                          value={normalizeToHexPickerValue(seedColor, "#2563EB")}
                          aria-label={isEn ? "Seed Color" : "灵感种子色"}
                          onChange={(e) =>
                            applySeedDerivation(
                              e.target.value.toUpperCase(),
                              tintPercent,
                              contrastLevel
                            )
                          }
                          className="absolute inset-0 opacity-0 cursor-pointer w-full h-full"
                        />
                      </label>
                      <input
                        type="text"
                        value={seedHexInput}
                        onChange={(e) => handleSeedHexTextChange(e.target.value)}
                        onBlur={() => setSeedHexInput(seedColor)}
                        placeholder="#2563EB"
                        className="w-[74px] bg-transparent font-mono text-[12px] text-light-on-surface dark:text-dark-on-surface focus:outline-none uppercase"
                      />
                    </div>

                    {/* Random Creative Seed Button */}
                    <button
                      type="button"
                      onClick={handleRandomSeed}
                      className="h-9 px-3 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface hover:border-office-blue hover:text-office-blue dark:hover:text-dark-primary inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                    >
                      <Dices className="w-3.5 h-3.5" />
                      <span>{isEn ? "Random Seed" : "随机灵感色"}</span>
                    </button>

                    {/* Surface Tint Slider 0% - 100% */}
                    <div className="flex items-center gap-2.5 flex-1 min-w-[180px] px-3 py-1.5 rounded-lg border border-light-outline-variant/80 dark:border-dark-outline-variant/80 bg-light-surface dark:bg-dark-surface">
                      <span className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap">
                        {isEn ? "Surface Tint" : "底色染味"}
                      </span>
                      <input
                        type="range"
                        min={0}
                        max={100}
                        step={1}
                        value={tintPercent}
                        onChange={(e) =>
                          applySeedDerivation(
                            seedColor,
                            Number.parseInt(e.target.value, 10) || 0,
                            contrastLevel
                          )
                        }
                        className="flex-1 accent-office-blue cursor-pointer min-w-[80px]"
                      />
                      <span className="font-mono text-[11.5px] text-light-on-surface dark:text-dark-on-surface w-9 text-right shrink-0">
                        {tintPercent}%
                      </span>
                    </div>

                    {/* Contrast Level Segmented Switch */}
                    <div className="inline-flex items-center p-0.5 rounded-lg bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant shrink-0">
                      {(
                        [
                          { id: "soft" as const, zh: "柔和", en: "Soft" },
                          { id: "balanced" as const, zh: "标准", en: "Balanced" },
                          { id: "high" as const, zh: "高对比", en: "High" },
                        ] as const
                      ).map((lvl) => (
                        <button
                          key={lvl.id}
                          type="button"
                          onClick={() =>
                            applySeedDerivation(seedColor, tintPercent, lvl.id)
                          }
                          className={`h-7 px-2.5 rounded-md text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                            contrastLevel === lvl.id
                              ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary shadow-xs"
                              : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                          }`}
                        >
                          {isEn ? lvl.en : lvl.zh}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Tab 2: Offline Canvas Image Color Extractor */}
                {toolkitTab === "image" && (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3">
                    <div
                      role="button"
                      tabIndex={0}
                      onClick={() => imageFileInputRef.current?.click()}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          imageFileInputRef.current?.click();
                        }
                      }}
                      onDragOver={(e) => {
                        e.preventDefault();
                        setImageDragging(true);
                      }}
                      onDragLeave={() => setImageDragging(false)}
                      onDrop={(e) => {
                        e.preventDefault();
                        setImageDragging(false);
                        const file = e.dataTransfer.files?.[0];
                        if (file) handleExtractFromImageFile(file);
                      }}
                      className={`flex-1 px-3.5 py-2.5 rounded-lg border border-dashed cursor-pointer flex items-center justify-between gap-3 transition-colors ${
                        imageDragging
                          ? "border-office-blue bg-office-blue/5"
                          : "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface hover:border-office-blue/70"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <ImagePlus className="w-4 h-4 text-office-blue dark:text-dark-primary shrink-0" />
                        <div className="min-w-0">
                          <div className="text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface truncate">
                            {isEn
                              ? "Click or drop any inspiration image (100% offline)"
                              : "点击或拖入任意摄影、插画或设计稿（本地离线吸色）"}
                          </div>
                          <div className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                            {isEn
                              ? "Samples colors locally via Canvas and derives balanced Light + Dark palettes"
                              : "通过离屏画布智能聚类主色，自动避开纯黑白与灰噪点，派生协调双模色板"}
                          </div>
                        </div>
                      </div>
                      <span className="h-7 px-2.5 rounded-md border border-light-outline-variant dark:border-dark-outline-variant text-[11.5px] font-medium text-light-on-surface dark:text-dark-on-surface inline-flex items-center shrink-0">
                        {isEn ? "Choose Image" : "选择图片"}
                      </span>
                    </div>

                    <input
                      ref={imageFileInputRef}
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (file) handleExtractFromImageFile(file);
                      }}
                    />

                    {imageThumbUrl && imageExtractedHex && (
                      <div className="px-2.5 py-1.5 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface flex items-center gap-2.5 shrink-0">
                        <img
                          src={imageThumbUrl}
                          alt=""
                          className="w-10 h-10 rounded-md object-cover border border-black/10 dark:border-white/10 shrink-0"
                        />
                        <div className="flex flex-col gap-0.5">
                          <span className="text-[10.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            {isEn ? "Extracted Seed" : "提取主色"}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <span
                              className="w-3.5 h-3.5 rounded-full ring-1 ring-black/15 shrink-0"
                              style={{ backgroundColor: imageExtractedHex }}
                            />
                            <span className="font-mono text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface">
                              {imageExtractedHex}
                            </span>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Tab 3: AI Freeform Ideation */}
                {toolkitTab === "ai" && (
                  <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                    <input
                      type="text"
                      value={aiMoodInput}
                      onChange={(e) => setAiMoodInput(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !aiGenerating) {
                          e.preventDefault();
                          void handleAiGeneratePalette();
                        }
                      }}
                      placeholder={
                        isEn
                          ? "Describe any mood, material, or lighting (e.g. misty pine forest, warm parchment, deep cobalt terminal)..."
                          : "描述任意视觉氛围、材质或情绪（例如：雨后松林、暖调羊皮纸、深海钴蓝暗色...）"
                      }
                      className="h-9 flex-1 px-3 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                    />
                    <button
                      type="button"
                      disabled={aiGenerating || !aiMoodInput.trim()}
                      onClick={() => void handleAiGeneratePalette()}
                      className="h-9 px-3.5 rounded-lg bg-office-blue text-white text-[12px] font-medium inline-flex items-center justify-center gap-1.5 hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0"
                    >
                      {aiGenerating ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Wand2 className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {aiGenerating
                          ? isEn
                            ? "Generating..."
                            : "生成中..."
                          : t("marketplace.themeCreatorAiRunBtn")}
                      </span>
                    </button>
                  </div>
                )}

                {/* Tab 4: External JSON / CSS Import */}
                {toolkitTab === "import" && (
                  <div className="flex flex-col gap-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {isEn
                          ? 'Supports Universal Office JSON ({ mode, colors } or { light, dark }) and CSS :root { --bg: ...; --primary: ...; }'
                          : "支持 Universal Office 单/双模色板 JSON，或直接粘贴任意 CSS :root { --bg: #...; --primary: #...; } 变量"}
                      </span>
                      <button
                        type="button"
                        onClick={() => importFileInputRef.current?.click()}
                        className="h-7 px-2.5 rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-[11.5px] font-medium text-light-on-surface dark:text-dark-on-surface hover:border-office-blue inline-flex items-center gap-1 whitespace-nowrap"
                      >
                        <Upload className="w-3 h-3" />
                        <span>{isEn ? "Upload .json / .css" : "选择本地 .json / .css"}</span>
                      </button>
                      <input
                        ref={importFileInputRef}
                        type="file"
                        accept=".json,.css,.txt,application/json,text/css,text/plain"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (file) void handleImportExternalFile(file);
                        }}
                      />
                    </div>
                    <div className="flex flex-col sm:flex-row items-stretch gap-2">
                      <textarea
                        rows={3}
                        value={externalPasteText}
                        onChange={(e) => setExternalPasteText(e.target.value)}
                        placeholder={
                          isEn
                            ? ':root {\n  --bg: #F7F8FA;\n  --surface: #FFFFFF;\n  --primary: #0F766E;\n}'
                            : ':root {\n  --bg: #F7F8FA;\n  --surface: #FFFFFF;\n  --primary: #0F766E;\n}'
                        }
                        className="flex-1 p-2.5 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[11.5px] leading-[17px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue resize-y"
                      />
                      <button
                        type="button"
                        disabled={!externalPasteText.trim()}
                        onClick={() => applyParsedExternalInput(externalPasteText)}
                        className="sm:self-end h-9 px-3.5 rounded-lg bg-office-blue text-white text-[12px] font-medium inline-flex items-center justify-center gap-1.5 hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{isEn ? "Parse & Apply" : "解析并应用"}</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Main 2-Column Studio Workspace */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
              {/* LEFT COLUMN (5 cols): Mode Switcher + Grouped Semantic Token Pickers */}
              <div className="lg:col-span-5 flex flex-col gap-3 min-w-0">
                {/* Light / Dark Mode Switch & Derivation Bar */}
                <div className="p-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="inline-flex items-center p-0.5 rounded-lg bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant">
                      <button
                        type="button"
                        onClick={() => setEditMode("light")}
                        className={`h-7 px-2.5 rounded-md text-[12px] font-medium inline-flex items-center gap-1 transition-colors ${
                          editMode === "light"
                            ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary shadow-xs"
                            : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                        }`}
                      >
                        <Sun className="w-3.5 h-3.5" />
                        <span>{isEn ? "Light" : "浅色"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditMode("dark")}
                        className={`h-7 px-2.5 rounded-md text-[12px] font-medium inline-flex items-center gap-1 transition-colors ${
                          editMode === "dark"
                            ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary shadow-xs"
                            : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                        }`}
                      >
                        <Moon className="w-3.5 h-3.5" />
                        <span>{isEn ? "Dark" : "深色"}</span>
                      </button>
                    </div>

                    <label className="inline-flex items-center gap-1.5 text-[12px] text-light-on-surface dark:text-dark-on-surface cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={activeModeEnabled}
                        onChange={(e) => handleToggleCurrentMode(e.target.checked)}
                        className="rounded accent-office-blue"
                      />
                      <span>
                        {editMode === "light"
                          ? isEn
                            ? "Include Light"
                            : "包含浅色"
                          : isEn
                          ? "Include Dark"
                          : "包含深色"}
                      </span>
                    </label>
                  </div>

                  <div className="flex items-center justify-between gap-2 pt-2 border-t border-light-outline-variant/60 dark:border-dark-outline-variant/60 text-[11.5px]">
                    <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {modeCoverageTag}
                    </span>
                    <button
                      type="button"
                      onClick={handleDeriveOpposite}
                      className="text-office-blue dark:text-dark-primary font-medium hover:underline whitespace-nowrap"
                    >
                      {editMode === "light"
                        ? t("marketplace.themeCreatorDeriveDark")
                        : t("marketplace.themeCreatorDeriveLight")}
                    </button>
                  </div>
                </div>

                {!activeModeEnabled && (
                  <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-800 dark:text-amber-300 text-[11.5px] leading-[17px]">
                    {t("marketplace.themeCreatorModeDisabledHint")}
                  </div>
                )}

                <div
                  className={`flex flex-col gap-3 transition-opacity ${
                    activeModeEnabled ? "" : "opacity-45 pointer-events-none"
                  }`}
                >
                  {/* Group 1: Surfaces */}
                  <div className="p-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant/80 flex flex-col gap-2">
                    <div className="flex items-center justify-between text-[12px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                      <span>{isEn ? "1. Surfaces (4)" : "1. 画布与层级表面（4）"}</span>
                      <span className="text-[11px] font-normal text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {isEn ? "Required" : "必填"}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {SURFACE_FIELDS.map(renderTokenControl)}
                    </div>
                  </div>

                  {/* Group 2: Text & Border */}
                  <div className="p-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant/80 flex flex-col gap-2">
                    <div className="flex items-center justify-between text-[12px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                      <span>{isEn ? "2. Text & Borders (4)" : "2. 文字与边框（4）"}</span>
                      <span className="text-[11px] font-normal text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {isEn ? "Required" : "必填"}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {TEXT_BORDER_FIELDS.map(renderTokenControl)}
                    </div>
                  </div>

                  {/* Group 3: Accent */}
                  <div className="p-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant/80 flex flex-col gap-2">
                    <div className="flex items-center justify-between text-[12px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                      <span>{isEn ? "3. Primary Accent (1)" : "3. 主题强调色（1）"}</span>
                      <span className="text-[11px] font-normal text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {isEn ? "Required" : "必填"}
                      </span>
                    </div>
                    <div className="grid grid-cols-1 gap-2">
                      {ACCENT_FIELDS.map(renderTokenControl)}
                    </div>
                  </div>

                  {/* Collapsible Group 4: Optional 8 Advanced Tokens */}
                  <div className="rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant/80 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setShowAdvanced((v) => !v)}
                      className="w-full px-3 py-2.5 flex items-center justify-between text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface hover:text-office-blue dark:hover:text-dark-primary"
                    >
                      <span>
                        {isEn
                          ? "Advanced Optional Tokens (8 · Auto-derived)"
                          : "高级可选色板（8 项 · 留空自动派生）"}
                      </span>
                      {showAdvanced ? (
                        <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                      )}
                    </button>
                    {showAdvanced && (
                      <div className="p-3 pt-1 border-t border-light-outline-variant/60 dark:border-dark-outline-variant/60 grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {ADVANCED_FIELDS.map(renderTokenControl)}
                      </div>
                    )}
                  </div>

                  {/* Collapsible Group 5: Optional Background & Corner Artwork (Per-Mode, Memory-Only) */}
                  <div className="rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant/80 overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setShowArtworkSection((v) => !v)}
                      className="w-full px-3 py-2.5 flex items-center justify-between gap-2 text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface hover:text-office-blue dark:hover:text-dark-primary"
                    >
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <ImageIcon className="w-3.5 h-3.5 shrink-0 text-office-blue dark:text-dark-primary" />
                        <span className="truncate">
                          {isEn
                            ? "Background & Corner Artwork (Optional)"
                            : "底图与边角挂饰（Artwork，可选）"}
                        </span>
                      </span>
                      <span className="inline-flex items-center gap-1.5 shrink-0">
                        {(activeArtwork.backgroundDataUrl ||
                          activeArtwork.decorations.length > 0) && (
                          <span className="px-1.5 py-0.5 rounded-full bg-office-blue/12 text-office-blue dark:text-dark-primary text-[10px] font-medium">
                            {[
                              activeArtwork.backgroundDataUrl
                                ? isEn
                                  ? "BG"
                                  : "底图"
                                : null,
                              activeArtwork.decorations.length > 0
                                ? isEn
                                  ? `${activeArtwork.decorations.length} Deco`
                                  : `${activeArtwork.decorations.length} 挂饰`
                                : null,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </span>
                        )}
                        {showArtworkSection ? (
                          <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                        )}
                      </span>
                    </button>

                    {showArtworkSection && (
                      <div className="p-3 pt-2.5 border-t border-light-outline-variant/60 dark:border-dark-outline-variant/60 flex flex-col gap-3">
                        <div className="text-[11px] leading-[16px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {isEn
                            ? `Configured independently for ${
                                editMode === "light" ? "Light" : "Dark"
                              } mode. PNG / WebP / JPG / safe SVG (≤ 4 MB). Stored in memory only until packed into .uop.`
                            : `独立作用于当前「${
                                editMode === "light" ? "浅色" : "深色"
                              }模式」。支持 PNG / WebP / JPG / 安全 SVG（≤ 4 MB），图片仅驻留内存并在导出 .uop 时打入 assets/。`}
                        </div>

                        {/* Background Image Upload & Controls */}
                        <div className="p-2.5 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant/80 dark:border-dark-outline-variant/80 flex flex-col gap-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                              {isEn ? "Background Image" : "画布底图"}
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => artworkBgInputRef.current?.click()}
                                className="h-6 px-2 rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-[11px] font-medium text-light-on-surface dark:text-dark-on-surface hover:border-office-blue hover:text-office-blue dark:hover:text-dark-primary inline-flex items-center gap-1"
                              >
                                <Upload className="w-3 h-3" />
                                <span>
                                  {activeArtwork.backgroundDataUrl
                                    ? isEn
                                      ? "Replace"
                                      : "更换底图"
                                    : isEn
                                    ? "Upload Image"
                                    : "上传底图"}
                                </span>
                              </button>
                              {activeArtwork.backgroundDataUrl && (
                                <button
                                  type="button"
                                  onClick={handleRemoveArtworkBackground}
                                  className="h-6 px-2 rounded-md border border-light-outline-variant dark:border-dark-outline-variant text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-red-500/50 hover:text-red-600 dark:hover:text-red-400 inline-flex items-center gap-1"
                                >
                                  <Trash2 className="w-3 h-3" />
                                  <span>{isEn ? "Remove" : "移除"}</span>
                                </button>
                              )}
                            </div>
                            <input
                              ref={artworkBgInputRef}
                              type="file"
                              accept=".png,.webp,.jpg,.jpeg,.svg,image/png,image/webp,image/jpeg,image/svg+xml"
                              className="hidden"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                e.target.value = "";
                                if (file) void handleUploadArtworkBackground(file);
                              }}
                            />
                          </div>

                          {activeArtwork.backgroundDataUrl && (
                            <>
                              <div className="flex items-center gap-2.5 p-1.5 rounded-md bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/60 dark:border-dark-outline-variant/60">
                                <img
                                  src={activeArtwork.backgroundDataUrl}
                                  alt=""
                                  className="w-12 h-9 rounded object-cover border border-black/10 dark:border-white/10 shrink-0"
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="text-[11px] font-medium text-light-on-surface dark:text-dark-on-surface truncate">
                                    {activeArtwork.backgroundFileName}
                                  </div>
                                  <div className="font-mono text-[10px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                                    assets/bg-{editMode}.{activeArtwork.backgroundExt}
                                  </div>
                                </div>
                              </div>

                              {/* Background Fit */}
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                  {isEn ? "Fit Mode" : "填充方式"}
                                </span>
                                <div className="inline-flex items-center p-0.5 rounded-md bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant">
                                  {ARTWORK_FIT_OPTIONS.map((opt) => (
                                    <button
                                      key={opt.value}
                                      type="button"
                                      onClick={() =>
                                        updateActiveArtwork((prev) => ({
                                          ...prev,
                                          backgroundFit: opt.value,
                                        }))
                                      }
                                      className={`h-6 px-2 rounded text-[11px] font-medium transition-colors ${
                                        activeArtwork.backgroundFit === opt.value
                                          ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary shadow-xs"
                                          : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                                      }`}
                                    >
                                      {isEn ? opt.labelEn : opt.labelZh}
                                    </button>
                                  ))}
                                </div>
                              </div>

                              {/* Background Opacity */}
                              <div className="flex items-center gap-2">
                                <span className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant w-20 shrink-0">
                                  {isEn ? "BG Opacity" : "底图透明度"}
                                </span>
                                <input
                                  type="range"
                                  min={10}
                                  max={100}
                                  step={1}
                                  value={Math.round(activeArtwork.backgroundOpacity * 100)}
                                  onChange={(e) =>
                                    updateActiveArtwork((prev) => ({
                                      ...prev,
                                      backgroundOpacity:
                                        (Number.parseInt(e.target.value, 10) || 90) / 100,
                                    }))
                                  }
                                  className="flex-1 accent-office-blue cursor-pointer"
                                />
                                <span className="font-mono text-[11px] w-9 text-right shrink-0">
                                  {Math.round(activeArtwork.backgroundOpacity * 100)}%
                                </span>
                              </div>

                              {/* Surface Glass Opacity */}
                              <div className="flex items-center gap-2">
                                <span className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant w-20 shrink-0">
                                  {isEn ? "Panel Glass" : "面板透度"}
                                </span>
                                <input
                                  type="range"
                                  min={55}
                                  max={96}
                                  step={1}
                                  value={Math.round(activeArtwork.surfaceGlassOpacity * 100)}
                                  onChange={(e) =>
                                    updateActiveArtwork((prev) => ({
                                      ...prev,
                                      surfaceGlassOpacity:
                                        (Number.parseInt(e.target.value, 10) || 80) / 100,
                                    }))
                                  }
                                  className="flex-1 accent-office-blue cursor-pointer"
                                />
                                <span className="font-mono text-[11px] w-9 text-right shrink-0">
                                  {Math.round(activeArtwork.surfaceGlassOpacity * 100)}%
                                </span>
                              </div>

                              {/* Surface Blur */}
                              <div className="flex items-center gap-2">
                                <span className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant w-20 shrink-0">
                                  {isEn ? "Glass Blur" : "毛玻璃模糊"}
                                </span>
                                <input
                                  type="range"
                                  min={0}
                                  max={20}
                                  step={1}
                                  value={Math.round(activeArtwork.surfaceBlurPx)}
                                  onChange={(e) =>
                                    updateActiveArtwork((prev) => ({
                                      ...prev,
                                      surfaceBlurPx: Number.parseInt(e.target.value, 10) || 0,
                                    }))
                                  }
                                  className="flex-1 accent-office-blue cursor-pointer"
                                />
                                <span className="font-mono text-[11px] w-9 text-right shrink-0">
                                  {Math.round(activeArtwork.surfaceBlurPx)}px
                                </span>
                              </div>
                            </>
                          )}
                        </div>

                        {/* Corner & Brand-Badge Decorations */}
                        <div className="p-2.5 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant/80 dark:border-dark-outline-variant/80 flex flex-col gap-2">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                              {isEn
                                ? `Decorations (${activeArtwork.decorations.length}/${MAX_ARTWORK_DECORATIONS})`
                                : `边角挂饰 / 品牌徽章（${activeArtwork.decorations.length}/${MAX_ARTWORK_DECORATIONS}）`}
                            </span>
                            <button
                              type="button"
                              disabled={
                                activeArtwork.decorations.length >= MAX_ARTWORK_DECORATIONS
                              }
                              onClick={() => artworkDecoInputRef.current?.click()}
                              className="h-6 px-2 rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-[11px] font-medium text-light-on-surface dark:text-dark-on-surface hover:border-office-blue hover:text-office-blue dark:hover:text-dark-primary disabled:opacity-45 inline-flex items-center gap-1"
                            >
                              <Plus className="w-3 h-3" />
                              <span>{isEn ? "Add Decoration" : "添加挂饰"}</span>
                            </button>
                            <input
                              ref={artworkDecoInputRef}
                              type="file"
                              accept=".png,.webp,.jpg,.jpeg,.svg,image/png,image/webp,image/jpeg,image/svg+xml"
                              className="hidden"
                              onChange={(e) => {
                                const file = e.target.files?.[0];
                                e.target.value = "";
                                if (file) void handleAddArtworkDecoration(file);
                              }}
                            />
                          </div>

                          {activeArtwork.decorations.length === 0 ? (
                            <div className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                              {isEn
                                ? "Optional corner overlays or titlebar brand badge (strictly non-interactive, pointer-events: none)."
                                : "可上传边角插画、水墨印章或标题栏品牌徽章（穿透点击，不遮挡操作）。"}
                            </div>
                          ) : (
                            <div className="flex flex-col gap-2">
                              {activeArtwork.decorations.map((deco, idx) => (
                                <div
                                  key={deco.uid}
                                  className="p-2 rounded-md bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/70 dark:border-dark-outline-variant/70 flex flex-col gap-2"
                                >
                                  <div className="flex items-center gap-2">
                                    <img
                                      src={deco.dataUrl}
                                      alt=""
                                      className="w-8 h-8 rounded object-contain bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10 shrink-0"
                                    />
                                    <div className="min-w-0 flex-1">
                                      <div className="text-[11px] font-medium text-light-on-surface dark:text-dark-on-surface truncate">
                                        {deco.fileName}
                                      </div>
                                      <div className="font-mono text-[10px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                                        assets/deco-{editMode}-{idx}.{deco.ext}
                                      </div>
                                    </div>
                                    <select
                                      value={deco.slot}
                                      aria-label={isEn ? "Decoration slot" : "挂饰位置"}
                                      onChange={(e) =>
                                        handleUpdateArtworkDecoration(deco.uid, {
                                          slot: e.target
                                            .value as ThemeArtworkDecorationSlot,
                                        })
                                      }
                                      className="h-6 px-1.5 rounded border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-[11px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                                    >
                                      {ARTWORK_SLOT_OPTIONS.map((opt) => (
                                        <option key={opt.value} value={opt.value}>
                                          {isEn ? opt.labelEn : opt.labelZh}
                                        </option>
                                      ))}
                                    </select>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        handleRemoveArtworkDecoration(deco.uid)
                                      }
                                      aria-label={isEn ? "Remove decoration" : "删除挂饰"}
                                      className="h-6 w-6 rounded border border-light-outline-variant dark:border-dark-outline-variant inline-flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-red-500/50 hover:text-red-600 dark:hover:text-red-400 shrink-0"
                                    >
                                      <Trash2 className="w-3 h-3" />
                                    </button>
                                  </div>

                                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    <div className="flex items-center gap-1.5">
                                      <span className="text-[10.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                                        {isEn ? "Width" : "宽度"}
                                      </span>
                                      <input
                                        type="range"
                                        min={16}
                                        max={360}
                                        step={2}
                                        value={Math.round(deco.widthPx)}
                                        onChange={(e) =>
                                          handleUpdateArtworkDecoration(deco.uid, {
                                            widthPx:
                                              Number.parseInt(e.target.value, 10) || 180,
                                          })
                                        }
                                        className="flex-1 accent-office-blue cursor-pointer min-w-[50px]"
                                      />
                                      <span className="font-mono text-[10.5px] w-10 text-right shrink-0">
                                        {Math.round(deco.widthPx)}px
                                      </span>
                                    </div>

                                    <div className="flex items-center gap-1.5">
                                      <span className="text-[10.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                                        {isEn ? "Opacity" : "透明"}
                                      </span>
                                      <input
                                        type="range"
                                        min={10}
                                        max={100}
                                        step={1}
                                        value={Math.round(deco.opacity * 100)}
                                        onChange={(e) =>
                                          handleUpdateArtworkDecoration(deco.uid, {
                                            opacity:
                                              (Number.parseInt(e.target.value, 10) || 90) /
                                              100,
                                          })
                                        }
                                        className="flex-1 accent-office-blue cursor-pointer min-w-[50px]"
                                      />
                                      <span className="font-mono text-[10.5px] w-9 text-right shrink-0">
                                        {Math.round(deco.opacity * 100)}%
                                      </span>
                                    </div>
                                  </div>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>

              {/* RIGHT COLUMN (7 cols, sticky): Live Workspace Preview + WCAG + Market Card + Meta */}
              <div className="lg:col-span-7 flex flex-col gap-3.5 lg:sticky lg:top-4 min-w-0">
                {/* Live Miniature Workspace Preview */}
                <div className="p-3.5 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      <span className="text-[12.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                        {t("marketplace.themeCreatorPreviewTitle")}
                      </span>
                      <span className="px-2 py-0.5 rounded-full bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-[10.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {compareSplit && enableLight && enableDark
                          ? isEn
                            ? "Light + Dark Split"
                            : "双模并排"
                          : editMode === "light"
                          ? isEn
                            ? "Light View"
                            : "浅色视图"
                          : isEn
                          ? "Dark View"
                          : "深色视图"}
                      </span>
                    </div>

                    <div className="flex items-center gap-1.5">
                      {enableLight && enableDark && (
                        <button
                          type="button"
                          onClick={() => setCompareSplit((v) => !v)}
                          className={`h-6 px-2.5 rounded-full border text-[11px] font-medium inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                            compareSplit
                              ? "bg-light-secondary-container dark:bg-dark-secondary-container border-office-blue text-office-blue dark:text-dark-primary"
                              : "bg-light-surface dark:bg-dark-surface border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/60"
                          }`}
                        >
                          <Columns2 className="w-3 h-3" />
                          <span>{t("marketplace.themeCreatorSplitBtn")}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setTryOnActive((v) => !v)}
                        className={`h-6 px-2.5 rounded-full border text-[11px] font-medium inline-flex items-center gap-1 transition-colors whitespace-nowrap ${
                          tryOnActive
                            ? "bg-office-blue border-office-blue text-white"
                            : "border-emerald-500/40 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 hover:opacity-90"
                        }`}
                      >
                        <Eye className="w-3 h-3" />
                        <span>
                          {tryOnActive
                            ? t("marketplace.themeCreatorTryOnExit")
                            : t("marketplace.themeCreatorTryOnBtn")}
                        </span>
                      </button>
                    </div>
                  </div>

                  {compareSplit && enableLight && enableDark ? (
                    <div className="flex flex-col gap-2.5">
                      <MiniWorkspaceCard
                        modeKey="light"
                        palette={lightPalette}
                        artwork={artworkByMode.light}
                        isEn={isEn}
                      />
                      <MiniWorkspaceCard
                        modeKey="dark"
                        palette={darkPalette}
                        artwork={artworkByMode.dark}
                        isEn={isEn}
                      />
                    </div>
                  ) : (
                    <MiniWorkspaceCard
                      modeKey={
                        activeModeEnabled ? editMode : enableLight ? "light" : "dark"
                      }
                      palette={
                        activeModeEnabled
                          ? activePalette
                          : enableLight
                          ? lightPalette
                          : darkPalette
                      }
                      artwork={
                        activeModeEnabled
                          ? activeArtwork
                          : enableLight
                          ? artworkByMode.light
                          : artworkByMode.dark
                      }
                      isEn={isEn}
                    />
                  )}
                </div>

                {/* Live WCAG Accessibility & Safety Check */}
                <div className="p-3 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant/80 flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                      {t("marketplace.themeCreatorWcagTitle")}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-300 font-medium">
                      <ShieldCheck className="w-3.5 h-3.5" />
                      <span>{t("marketplace.themeCreatorSafetyChip")}</span>
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {renderWcagBadge(
                      isEn ? "Primary/Card" : "主文字/卡片",
                      wcagMetrics.primaryRatio,
                      4.5,
                      7.0
                    )}
                    {renderWcagBadge(
                      isEn ? "Secondary/Card" : "次文字/卡片",
                      wcagMetrics.secondaryRatio,
                      3.0,
                      4.5
                    )}
                    {renderWcagBadge(
                      isEn ? "White/Accent" : "白字/主按钮",
                      wcagMetrics.buttonRatio,
                      3.0,
                      4.5
                    )}
                  </div>
                </div>

                {/* Marketplace Card & Auto SVG Icon Preview */}
                <div className="p-3.5 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant/80 flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                      {t("marketplace.themeCreatorCardPreviewTitle")}
                    </span>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => svgFileInputRef.current?.click()}
                        className="text-[11px] text-office-blue dark:text-dark-primary hover:underline"
                      >
                        {isEn ? "Upload SVG Icon" : "上传自定义 SVG"}
                      </button>
                      {customIconSvg && (
                        <>
                          <span className="opacity-35 text-[11px]">|</span>
                          <button
                            type="button"
                            onClick={() => setCustomIconSvg(null)}
                            className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:underline"
                          >
                            {isEn ? "Use Auto Icon" : "恢复自动图标"}
                          </button>
                        </>
                      )}
                      <input
                        ref={svgFileInputRef}
                        type="file"
                        accept=".svg,image/svg+xml"
                        className="hidden"
                        onChange={(e) => {
                          const file = e.target.files?.[0];
                          e.target.value = "";
                          if (file) void handleUploadCustomSvg(file);
                        }}
                      />
                    </div>
                  </div>

                  <div className="p-3 rounded-xl bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant flex items-start justify-between gap-3">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <div className="w-9 h-9 rounded-[10px] border border-light-outline-variant/80 dark:border-dark-outline-variant/80 bg-light-surface-container-low dark:bg-dark-surface-container-low flex items-center justify-center shrink-0">
                        {iconPreviewUrl ? (
                          <img
                            src={iconPreviewUrl}
                            alt=""
                            className="w-6 h-6 object-contain"
                          />
                        ) : (
                          <Palette className="w-4 h-4 text-office-blue dark:text-dark-primary" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span className="text-[13px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                            {isEn && nameEn.trim()
                              ? nameEn.trim()
                              : name.trim() || (isEn ? "Untitled Theme" : "未命名主题")}
                          </span>
                          <BadgeCheck className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0" />
                          <span className="px-1.5 py-0.2 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[10px] font-medium">
                            {t("marketplace.themeBadge")}
                          </span>
                          <span className="px-1.5 py-0.2 rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-[10px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            {modeCoverageTag}
                          </span>
                        </div>
                        <p className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant line-clamp-1 mt-0.5">
                          {description.trim() ||
                            (isEn ? "Declarative semantic theme pack" : "纯声明式语义主题包")}
                        </p>
                        <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                          {previewSwatches.map((hex, idx) => (
                            <span
                              key={`sw-${idx}`}
                              title={hex}
                              className="w-5 h-3 rounded-full ring-1 ring-black/10 dark:ring-white/15 shrink-0"
                              style={{ backgroundColor: hex }}
                            />
                          ))}
                          <span className="text-[10.5px] font-mono text-light-on-surface-variant dark:text-dark-on-surface-variant ml-1">
                            {getThemeCategoryLabel(category, isEn)}
                          </span>
                        </div>
                      </div>
                    </div>
                    <span className="h-[26px] px-2.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-[11.5px] font-medium text-light-on-surface dark:text-dark-on-surface inline-flex items-center shrink-0">
                      {t("marketplace.themeInstallBtn")}
                    </span>
                  </div>
                </div>

                {/* Metadata Form */}
                <div className="p-3.5 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant/80 flex flex-col gap-2.5">
                  <div className="text-[12px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                    {t("marketplace.themeCreatorMetaTitle")}
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <div className="sm:col-span-5 flex flex-col gap-1">
                      <label className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {isEn ? "Theme Name" : "主题名称"}
                      </label>
                      <input
                        type="text"
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        placeholder={isEn ? "Enter your theme name" : "输入自定义主题名称"}
                        className="h-8 px-2.5 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                      />
                    </div>
                    <div className="sm:col-span-4 flex flex-col gap-1">
                      <label className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {isEn ? "English Label" : "英文名（labelEn）"}
                      </label>
                      <input
                        type="text"
                        value={nameEn}
                        onChange={(e) => setNameEn(e.target.value)}
                        placeholder={isEn ? "Optional English label" : "可选英文名称"}
                        className="h-8 px-2.5 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                      />
                    </div>
                    <div className="sm:col-span-3 flex flex-col gap-1">
                      <label className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {isEn ? "Version" : "版本号"}
                      </label>
                      <input
                        type="text"
                        value={version}
                        onChange={(e) => setVersion(e.target.value)}
                        placeholder="1.0.0"
                        className="h-8 px-2.5 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[12px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                    <div className="sm:col-span-5 flex flex-col gap-1">
                      <label className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {isEn ? "Package ID" : "主题包 ID"}
                      </label>
                      <input
                        type="text"
                        value={customId}
                        onChange={(e) => setCustomId(e.target.value)}
                        placeholder={effectivePluginId}
                        className="h-8 px-2.5 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[11.5px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                      />
                    </div>
                    <div className="sm:col-span-7 flex flex-col gap-1">
                      <label className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {isEn ? "Description" : "主题简介"}
                      </label>
                      <input
                        type="text"
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder={
                          isEn
                            ? "1-2 sentences describing your theme's visual feel"
                            : "1~2 句话描述主题视觉风格与适用场景"
                        }
                        className="h-8 px-2.5 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant mr-1">
                      {isEn ? "Category:" : "主题分类："}
                    </span>
                    {THEME_CATEGORIES.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setCategory(cat)}
                        className={`h-6 px-2.5 rounded-full border text-[11.5px] transition-colors ${
                          category === cat
                            ? "bg-light-secondary-container dark:bg-dark-secondary-container border-office-blue text-office-blue dark:text-dark-primary font-medium"
                            : "bg-light-surface dark:bg-dark-surface border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/60"
                        }`}
                      >
                        {getThemeCategoryLabel(cat, isEn)}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </div>

            {!isDesktop && (
              <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-800 dark:text-amber-300 text-[12px] flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>{t("marketplace.publishDesktopOnly")}</span>
              </div>
            )}

            {/* Primary Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-light-outline-variant dark:border-dark-outline-variant">
              <button
                type="button"
                onClick={() => setShowJson((v) => !v)}
                className="text-[12.5px] text-office-blue dark:text-dark-primary hover:underline inline-flex items-center gap-1"
              >
                {showJson ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
                <span>
                  {showJson
                    ? t("marketplace.themeCreatorHideJson")
                    : t("marketplace.themeCreatorShowJson")}
                </span>
              </button>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setTryOnActive((v) => !v)}
                  className={`h-9 px-3.5 rounded-lg border text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors ${
                    tryOnActive
                      ? "bg-emerald-600 border-emerald-600 text-white"
                      : "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface hover:border-office-blue"
                  }`}
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>
                    {tryOnActive
                      ? t("marketplace.themeCreatorTryOnExit")
                      : t("marketplace.themeCreatorTryOnBtn")}
                  </span>
                </button>

                <button
                  type="button"
                  disabled={packingAction !== null}
                  onClick={() => void handlePrepareThemePackage("export")}
                  className="h-9 px-3.5 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface text-[12.5px] font-medium inline-flex items-center gap-1.5 hover:border-office-blue disabled:opacity-50"
                >
                  {packingAction === "export" ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Download className="w-3.5 h-3.5" />
                  )}
                  <span>{isEn ? "Export Local .uop" : "导出本地 .uop"}</span>
                </button>

                <button
                  type="button"
                  disabled={packingAction !== null}
                  onClick={() => void handlePrepareThemePackage("publish")}
                  className="h-9 px-4 rounded-lg bg-office-blue text-white text-[13px] font-medium inline-flex items-center gap-1.5 hover:opacity-90 disabled:opacity-50"
                >
                  {packingAction === "publish" ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Rocket className="w-3.5 h-3.5" />
                  )}
                  <span>{t("marketplace.themeCreatorPublishBtn")}</span>
                </button>
              </div>
            </div>

            {/* Collapsible Generated JSON Inspector */}
            {showJson && (
              <div className="rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low overflow-hidden">
                <div className="px-3 py-1.5 border-b border-light-outline-variant/80 dark:border-dark-outline-variant/80 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1">
                    {(["manifest", "light", "dark"] as const).map((tab) => (
                      <button
                        key={tab}
                        type="button"
                        onClick={() => setJsonTab(tab)}
                        className={`px-2.5 py-1 rounded-md font-mono text-[11.5px] transition-colors ${
                          jsonTab === tab
                            ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary font-semibold border border-light-outline-variant dark:border-dark-outline-variant"
                            : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                        }`}
                      >
                        {tab === "manifest"
                          ? "manifest.json"
                          : tab === "light"
                          ? "theme/light.json"
                          : "theme/dark.json"}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleCopyJson()}
                    className="h-6 px-2 rounded-md border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-office-blue inline-flex items-center gap-1"
                  >
                    {copiedJson ? (
                      <Check className="w-3 h-3" />
                    ) : (
                      <Copy className="w-3 h-3" />
                    )}
                    <span>
                      {copiedJson ? (isEn ? "Copied" : "已复制") : isEn ? "Copy" : "复制"}
                    </span>
                  </button>
                </div>
                <pre className="p-3.5 font-mono text-[11.5px] leading-[18px] text-light-on-surface dark:text-dark-on-surface overflow-x-auto max-h-64 overflow-y-auto whitespace-pre selectable-text">
                  {currentJsonText}
                </pre>
              </div>
            )}
          </>
        ) : (
          /* CODE MODE: Local Theme Project + AI Prompt 3-Step Developer Workbench */
          <div className="flex flex-col gap-4">
            {/* Step 01: Blank Theme Starter & AI Prompt */}
            <div className="p-4 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant/80 flex flex-col gap-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="text-[13.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                    {isEn
                      ? "01 · Blank Theme Starter & AI Prompt"
                      : "01 · 空白主题模板与 AI 提示词"}
                  </div>
                  <p className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                    {isEn
                      ? "Download a zero-dependency theme starter (.zip) or copy the structured AI prompt to design themes in Cursor / Claude Code / Antigravity."
                      : "下载零依赖空白主题工程模板（含 manifest.json、light/dark.json、icon.svg 与 AI_PROMPT.md），或直接复制提示词交由 AI 编程助手设计。"}
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5">
                <div className="sm:col-span-4 flex flex-col gap-1">
                  <label className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {isEn ? "Theme Name (Optional)" : "主题名称（可选）"}
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder={isEn ? "Leave blank for custom starter" : "留空则使用中性占位符"}
                    className="h-8 px-2.5 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                  />
                </div>
                <div className="sm:col-span-4 flex flex-col gap-1">
                  <label className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {isEn ? "Package ID (Optional)" : "主题包 ID（可选）"}
                  </label>
                  <input
                    type="text"
                    value={customId}
                    onChange={(e) => setCustomId(e.target.value)}
                    placeholder={effectivePluginId}
                    className="h-8 px-2.5 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[11.5px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                  />
                </div>
                <div className="sm:col-span-4 flex flex-col gap-1">
                  <label className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {isEn ? "Description (Optional)" : "主题简介（可选）"}
                  </label>
                  <input
                    type="text"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    placeholder={isEn ? "Describe visual direction..." : "描述你想要的视觉方向..."}
                    className="h-8 px-2.5 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleDownloadThemeStarterZip}
                    className="h-8 px-3.5 rounded-lg bg-office-blue text-white text-[12px] font-medium inline-flex items-center gap-1.5 hover:opacity-90 whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>
                      {isEn ? "Download Blank Starter (.zip)" : "下载空白模板 (.zip)"}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleCopyThemePrompt()}
                    className="h-8 px-3.5 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface text-[12px] font-medium inline-flex items-center gap-1.5 hover:border-office-blue hover:text-office-blue dark:hover:text-dark-primary whitespace-nowrap"
                  >
                    {copiedPrompt ? (
                      <Check className="w-3.5 h-3.5" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {copiedPrompt
                        ? isEn
                          ? "Prompt Copied"
                          : "已复制提示词"
                        : isEn
                        ? "Copy Theme AI Prompt"
                        : "复制主题 AI 提示词"}
                    </span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => setShowPromptPreview((v) => !v)}
                  className="text-[12px] text-office-blue dark:text-dark-primary hover:underline inline-flex items-center gap-1 whitespace-nowrap"
                >
                  {showPromptPreview ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronRight className="w-3.5 h-3.5" />
                  )}
                  <FileCode2 className="w-3.5 h-3.5" />
                  <span>
                    {showPromptPreview
                      ? isEn
                        ? "Hide Prompt Preview"
                        : "收起提示词预览"
                      : isEn
                      ? "Preview AI Prompt"
                      : "展开提示词预览"}
                  </span>
                </button>
              </div>

              {showPromptPreview && (
                <div className="rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface overflow-hidden">
                  <pre className="p-3.5 font-mono text-[11.5px] leading-[18px] text-light-on-surface dark:text-dark-on-surface overflow-x-auto max-h-72 overflow-y-auto whitespace-pre-wrap selectable-text">
                    {generatedThemePrompt}
                  </pre>
                </div>
              )}
            </div>

            {/* Step 02: Local Theme Directory Hot Reload */}
            <div className="p-4 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant/80 flex flex-col gap-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[13.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                    {isEn
                      ? "02 · Local Theme Directory Hot Reload"
                      : "02 · 本地源码目录热重载"}
                  </div>
                  <p className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                    {isEn
                      ? "Mount a local theme folder containing manifest.json & theme/*.json. Edits saved in your editor hot-reload live into Universal Office."
                      : "挂载包含 manifest.json 与 theme/*.json 的本地主题目录；在外部编辑器修改色板并保存后，宿主将自动实时热刷新主题样式。"}
                  </p>
                </div>

                <button
                  type="button"
                  disabled={mountingDir || !isDesktop}
                  onClick={() => void handleMountLocalThemeDir()}
                  className="h-8 px-3.5 rounded-lg border border-office-blue/50 bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-[12px] font-medium inline-flex items-center gap-1.5 hover:opacity-90 disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  {mountingDir ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FolderOpen className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isEn ? "Mount Local Theme Directory" : "挂载本地主题目录"}
                  </span>
                </button>
              </div>

              {!isDesktop && (
                <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-800 dark:text-amber-300 text-[12px] flex items-center gap-2">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{t("marketplace.devDesktopOnlyNotice")}</span>
                </div>
              )}

              {devThemePlugins.length === 0 ? (
                <div className="p-4 rounded-lg border border-dashed border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-center text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {isEn
                    ? "No local theme directories mounted yet. Click \"Mount Local Theme Directory\" above to start live editing."
                    : "尚未挂载本地主题目录。点击上方「挂载本地主题目录」选择包含 manifest.json 的文件夹即可实时调试。"}
                </div>
              ) : (
                <div className="flex flex-col gap-2.5">
                  {devThemePlugins.map((dp) => {
                    const autoReloadOn = dp.devAutoReload ?? true;
                    const isReloading = reloadingId === dp.id;
                    const isPreparing = preparingDevDirId === dp.id;
                    const safeSwatches = (dp.previewSwatches ?? []).filter(
                      (hex) => typeof hex === "string" && isSafeColorLiteral(hex)
                    );

                    return (
                      <div
                        key={dp.id}
                        className="p-3 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-2"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[13px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                                {isEn && dp.nameEn ? dp.nameEn : dp.name}
                              </span>
                              <span className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                v{dp.version}
                              </span>
                              <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[10px] font-medium whitespace-nowrap">
                                {t("marketplace.devSourceLocalDir")}
                              </span>
                              {safeSwatches.length > 0 && (
                                <span className="inline-flex items-center gap-1 ml-1">
                                  {safeSwatches.slice(0, 5).map((hex, idx) => (
                                    <span
                                      key={`${dp.id}-sw-${idx}`}
                                      title={hex}
                                      className="w-3.5 h-2.5 rounded-full ring-1 ring-black/15 dark:ring-white/15"
                                      style={{ backgroundColor: hex }}
                                    />
                                  ))}
                                </span>
                              )}
                            </div>
                            <div
                              title={dp.devDir}
                              className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate mt-0.5"
                            >
                              {dp.devDir}
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => void handleApplyDevTheme(dp)}
                            className="h-7 px-3 rounded-full bg-office-blue text-white text-[11.5px] font-medium inline-flex items-center gap-1 hover:opacity-90 whitespace-nowrap shrink-0"
                          >
                            <Eye className="w-3 h-3" />
                            <span>{isEn ? "Apply / Preview Theme" : "应用/预览此主题"}</span>
                          </button>
                        </div>

                        {dp.loadError && (
                          <div className="px-2.5 py-1.5 rounded bg-light-error-container/50 dark:bg-dark-error-container/30 text-[11.5px] text-light-error dark:text-dark-error break-all">
                            {dp.loadError}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-1.5 pt-2 border-t border-light-outline-variant/60 dark:border-dark-outline-variant/60">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => void handleToggleDevAutoReload(dp)}
                              className={`h-7 px-2.5 rounded-full border text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
                                autoReloadOn
                                  ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                                  : "border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant"
                              }`}
                            >
                              {autoReloadOn ? (
                                <Radio className="w-3 h-3" />
                              ) : (
                                <Pause className="w-3 h-3" />
                              )}
                              <span>
                                {autoReloadOn
                                  ? t("marketplace.devAutoReloadOn")
                                  : t("marketplace.devAutoReloadOff")}
                              </span>
                            </button>

                            <button
                              type="button"
                              disabled={isReloading}
                              onClick={() => void handleReloadDevTheme(dp)}
                              className="h-7 px-2.5 rounded-full border border-office-blue/50 bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap hover:opacity-90 disabled:opacity-50"
                            >
                              <RefreshCw
                                className={`w-3 h-3 ${isReloading ? "animate-spin" : ""}`}
                              />
                              <span>{isEn ? "Reload Now" : "立即重载"}</span>
                            </button>

                            <button
                              type="button"
                              disabled={isPreparing}
                              onClick={() => void handlePackPublishDevDir(dp)}
                              className="h-7 px-2.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap hover:border-office-blue hover:text-office-blue dark:hover:text-dark-primary disabled:opacity-50"
                            >
                              {isPreparing ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Rocket className="w-3 h-3" />
                              )}
                              <span>{isEn ? "Pack & Publish" : "直接打包发布"}</span>
                            </button>
                          </div>

                          <button
                            type="button"
                            onClick={() => void handleUnmountDevDir(dp)}
                            className="h-7 px-2.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-red-500/50 hover:text-red-600 dark:hover:text-red-400 inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <Unlink className="w-3 h-3" />
                            <span>{isEn ? "Unmount" : "断开挂载"}</span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Step 03: Direct Publish .uop or Directory */}
            <div className="p-4 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant/80 flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-[13.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                  {isEn
                    ? "03 · Publish .uop Package or Directory"
                    : "03 · 直接发布 .uop 或目录"}
                </div>
                <p className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                  {isEn
                    ? "Already packed a .uop theme package or prepared a local theme folder? Launch the standard preflight & publishing wizard directly."
                    : "如果已经通过命令行打好 .uop 主题包或准备好本地主题目录，可直接打开标准发布向导进行合规体检与提交。"}
                </p>
              </div>

              <button
                type="button"
                onClick={() => onOpenPublishModal()}
                className="h-9 px-4 rounded-lg bg-office-blue text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 hover:opacity-90 whitespace-nowrap shrink-0"
              >
                <Rocket className="w-3.5 h-3.5" />
                <span>
                  {isEn ? "Open Publish Wizard" : "打开标准发布向导"}
                </span>
              </button>
            </div>
          </div>
        )}
      </section>
    </>
  );
}
