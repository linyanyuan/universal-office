import { useEffect, useState } from "react";
import {
  AlertCircle,
  BadgeCheck,
  ExternalLink,
  Info,
  Loader2,
  Power,
  SlidersHorizontal,
  Star,
  Trash2,
} from "lucide-react";
import {
  formatCompactCount,
  normalizeCategory,
} from "@/components/marketplace/marketplaceConstants";
import { parseColorToRgbTuple } from "@/components/marketplace/themePresets";
import { PluginIcon, resolveImageCandidates } from "@/components/shell/PluginIcon";
import { useLayoutMode } from "@/hooks/useLayoutMode";
import { type ResolvedLocale, useT } from "@/i18n";
import { isSafeColorLiteral } from "@/runtime/themeLoader";
import type { CatalogPluginItem } from "@/stores/pluginStore";
import { useSettingsStore } from "@/stores/settingsStore";

const CATEGORY_EN_MAP: Record<string, string> = {
  文档办公: "Documents",
  财务效率: "Finance",
  效率工具: "Productivity",
  思维创意: "Mind & Ideas",
  开发辅助: "Developer",
  其他: "Other",
  写作润色: "Writing",
  公文与合同: "Docs & Legal",
  数据分析: "Data Analysis",
  会议复盘: "Meetings",
  代码辅助: "Coding",
  通用效率: "General",
  极简中性: "Minimal",
  浅色护眼: "Eye-Care Light",
  深色极客: "Dark",
  品牌配色: "Brand",
  高对比度: "High Contrast",
  季节插画: "Seasonal",
};

const CATEGORY_DOT_CLASS_MAP: Record<string, string> = {
  文档办公: "bg-blue-500",
  财务效率: "bg-emerald-500",
  效率工具: "bg-amber-500",
  思维创意: "bg-violet-500",
  开发辅助: "bg-cyan-500",
  其他: "bg-slate-400",
  写作润色: "bg-indigo-500",
  公文与合同: "bg-rose-500",
  数据分析: "bg-teal-500",
  会议复盘: "bg-orange-500",
  代码辅助: "bg-sky-500",
  通用效率: "bg-emerald-500",
  极简中性: "bg-zinc-400",
  浅色护眼: "bg-emerald-500",
  深色极客: "bg-indigo-500",
  品牌配色: "bg-blue-500",
  高对比度: "bg-amber-500",
  季节插画: "bg-rose-500",
};

export function getCategoryLabel(category: string, locale: ResolvedLocale): string {
  const normalized = normalizeCategory(category);
  if (locale === "en-US") {
    return CATEGORY_EN_MAP[normalized] ?? normalized;
  }
  return normalized;
}

export function getCategoryDotClass(category: string): string {
  const normalized = normalizeCategory(category);
  return CATEGORY_DOT_CLASS_MAP[normalized] ?? "bg-office-blue";
}

export function getHealthInfo(
  plugin: CatalogPluginItem,
  t: (k: any) => string
): {
  label: string;
  dotClass: string;
  textClass: string;
  isAlert: boolean;
} {
  if (plugin.status === "yanked" || plugin.healthStatus === "yanked") {
    return {
      label: t("marketplace.healthYanked"),
      dotClass: "bg-red-500",
      textClass: "text-red-600 dark:text-red-400",
      isAlert: true,
    };
  }
  if (plugin.healthStatus === "broken") {
    return {
      label: t("marketplace.healthBroken"),
      dotClass: "bg-red-500",
      textClass: "text-red-600 dark:text-red-400",
      isAlert: true,
    };
  }
  if (plugin.healthStatus === "degraded") {
    return {
      label: t("marketplace.healthDegraded"),
      dotClass: "bg-amber-500",
      textClass: "text-amber-600 dark:text-amber-400",
      isAlert: true,
    };
  }
  return {
    label: t("marketplace.healthHealthy"),
    dotClass: "bg-emerald-500",
    textClass: "text-emerald-600 dark:text-emerald-400",
    isAlert: false,
  };
}

const KNOWN_PLUGIN_GRADIENTS: Record<string, string> = {
  "com.uoffice.notes": "linear-gradient(145deg, #3B82F6 0%, #1D4ED8 100%)",
  "com.uoffice.ledger": "linear-gradient(145deg, #10B981 0%, #047857 100%)",
  "com.uoffice.official-doc": "linear-gradient(145deg, #E11D48 0%, #9F1239 100%)",
  "com.uoffice.pomodoro": "linear-gradient(145deg, #F97316 0%, #C2410C 100%)",
};

const CURATED_GRADIENTS: readonly string[] = [
  "linear-gradient(145deg, #2563EB 0%, #1E40AF 100%)", // Cobalt
  "linear-gradient(145deg, #0D9488 0%, #115E59 100%)", // Deep Teal
  "linear-gradient(145deg, #4F46E5 0%, #3730A3 100%)", // Indigo
  "linear-gradient(145deg, #059669 0%, #065F46 100%)", // Emerald
  "linear-gradient(145deg, #EA580C 0%, #9A3412 100%)", // Warm Terracotta
  "linear-gradient(145deg, #DB2777 0%, #9D174D 100%)", // Rose
  "linear-gradient(145deg, #7C3AED 0%, #5B21B6 100%)", // Violet
  "linear-gradient(145deg, #0284C7 0%, #075985 100%)", // Cerulean
  "linear-gradient(145deg, #D97706 0%, #92400E 100%)", // Amber
  "linear-gradient(145deg, #334155 0%, #0F172A 100%)", // Slate Ink
];

function hashPluginId(id: string): number {
  let hash = 2166136261;
  for (let i = 0; i < id.length; i += 1) {
    hash ^= id.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function resolveBrandGradient(pluginId: string): string {
  if (KNOWN_PLUGIN_GRADIENTS[pluginId]) {
    return KNOWN_PLUGIN_GRADIENTS[pluginId];
  }
  const idx = hashPluginId(pluginId) % CURATED_GRADIENTS.length;
  return CURATED_GRADIENTS[idx];
}

function isAssetPathCandidate(raw?: string): boolean {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return false;
  if (/^(https?:|data:image\/|blob:|uplugin:)/i.test(trimmed)) return true;
  return trimmed.includes("/") || /\.(svg|png|jpe?g|webp)$/i.test(trimmed);
}

function deriveThemeMiniWindowColors(swatches: string[]): {
  lightBg: string;
  darkBg: string;
  accent: string;
  secondaryLight: string;
  secondaryDark: string;
} {
  const analyzed = swatches.map((hex) => {
    const rgb = parseColorToRgbTuple(hex);
    if (!rgb) {
      return { hex, lum: 128, chroma: 0 };
    }
    const [r, g, b] = rgb;
    const lum = 0.299 * r + 0.587 * g + 0.114 * b;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    return { hex, lum, chroma };
  });

  const byLumDesc = [...analyzed].sort((a, b) => b.lum - a.lum);
  const byLumAsc = [...analyzed].sort((a, b) => a.lum - b.lum);

  const lightBg = byLumDesc[0]?.hex ?? "#F8F9FA";
  const darkest = byLumAsc[0];
  const darkBg =
    darkest && darkest.hex !== lightBg && darkest.lum < 145
      ? darkest.hex
      : "#1A1D24";

  const accentPool = analyzed.filter(
    (c) => c.hex !== lightBg && c.hex !== darkBg
  );
  const accentSorted = [...(accentPool.length > 0 ? accentPool : analyzed)].sort(
    (a, b) => b.chroma - a.chroma
  );
  const accent = accentSorted[0]?.hex ?? "#2563EB";
  const secondaryCandidate = accentSorted[1]?.hex;

  return {
    lightBg,
    darkBg,
    accent,
    secondaryLight:
      secondaryCandidate && secondaryCandidate !== lightBg
        ? secondaryCandidate
        : "rgba(15, 23, 42, 0.16)",
    secondaryDark:
      secondaryCandidate && secondaryCandidate !== darkBg
        ? secondaryCandidate
        : "rgba(255, 255, 255, 0.24)",
  };
}

export interface MarketplaceIconProps {
  plugin: Pick<
    CatalogPluginItem,
    "id" | "icon" | "iconUrl" | "kind" | "previewSwatches" | "manifest"
  >;
  size?: "sm" | "md" | "lg";
  className?: string;
}

const SIZE_CLASSES: Record<
  NonNullable<MarketplaceIconProps["size"]>,
  { box: string; icon: string; pad: string }
> = {
  sm: {
    box: "w-10 h-10 rounded-[11px]",
    icon: "w-[19px] h-[19px]",
    pad: "p-[5px]",
  },
  md: {
    box: "w-12 h-12 rounded-[13px]",
    icon: "w-[22px] h-[22px]",
    pad: "p-[6px]",
  },
  lg: {
    box: "w-16 h-16 rounded-[16px]",
    icon: "w-[28px] h-[28px]",
    pad: "p-[8px]",
  },
};

export function MarketplaceIcon({
  plugin,
  size = "md",
  className = "",
}: MarketplaceIconProps) {
  const { box, icon: iconSizeClass, pad } = SIZE_CLASSES[size];
  const hasImageCandidates =
    resolveImageCandidates(plugin.icon, plugin.iconUrl, plugin.id).length > 0;
  const [imageFailed, setImageFailed] = useState(false);

  useEffect(() => {
    setImageFailed(false);
  }, [plugin.id, plugin.icon, plugin.iconUrl]);

  // 1. Theme pack: dual-mode split mini-window Squircle thumbnail
  if (plugin.kind === "theme") {
    const rawSwatches =
      plugin.manifest?.contributes?.themes?.[0]?.previewSwatches ??
      plugin.previewSwatches;
    const themeSwatches = Array.isArray(rawSwatches)
      ? rawSwatches.filter((hex) => isSafeColorLiteral(hex))
      : [];

    if (themeSwatches.length >= 2) {
      const palette = deriveThemeMiniWindowColors(themeSwatches);
      const isLg = size === "lg";
      return (
        <div
          aria-hidden="true"
          className={`${box} relative overflow-hidden shrink-0 flex ring-1 ring-inset ring-black/10 dark:ring-white/14 shadow-[0_1px_2px_rgba(15,23,42,0.06),inset_0_1px_0_rgba(255,255,255,0.35)] ${className}`}
        >
          {/* Left half: Light mode mini-window */}
          <div
            className={`w-1/2 h-full flex flex-col justify-between ${pad}`}
            style={{ backgroundColor: palette.lightBg }}
          >
            <div className="flex items-center gap-[2px]">
              <span
                className={`${isLg ? "w-1.5 h-1.5" : "w-1 h-1"} rounded-full`}
                style={{ backgroundColor: palette.accent }}
              />
              <span
                className={`${isLg ? "h-[3px]" : "h-[2px]"} flex-1 rounded-full`}
                style={{ backgroundColor: "rgba(15, 23, 42, 0.14)" }}
              />
            </div>
            <div className="flex flex-col gap-[3px]">
              <span
                className={`${isLg ? "h-[6px]" : "h-[4.5px]"} w-full rounded-[2px]`}
                style={{ backgroundColor: palette.accent }}
              />
              <span
                className={`${isLg ? "h-[3.5px]" : "h-[2.5px]"} w-4/5 rounded-full`}
                style={{ backgroundColor: palette.secondaryLight }}
              />
            </div>
          </div>

          {/* Hairline split */}
          <div className="w-px h-full bg-black/10 dark:bg-white/10 shrink-0" />

          {/* Right half: Dark mode mini-window */}
          <div
            className={`w-1/2 h-full flex flex-col justify-between ${pad}`}
            style={{ backgroundColor: palette.darkBg }}
          >
            <div className="flex items-center gap-[2px]">
              <span
                className={`${isLg ? "w-1.5 h-1.5" : "w-1 h-1"} rounded-full`}
                style={{ backgroundColor: palette.accent }}
              />
              <span
                className={`${isLg ? "h-[3px]" : "h-[2px]"} flex-1 rounded-full`}
                style={{ backgroundColor: "rgba(255, 255, 255, 0.2)" }}
              />
            </div>
            <div className="flex flex-col gap-[3px]">
              <span
                className={`${isLg ? "h-[6px]" : "h-[4.5px]"} w-full rounded-[2px]`}
                style={{ backgroundColor: palette.accent }}
              />
              <span
                className={`${isLg ? "h-[3.5px]" : "h-[2.5px]"} w-4/5 rounded-full`}
                style={{ backgroundColor: palette.secondaryDark }}
              />
            </div>
          </div>
        </div>
      );
    }
  }

  // 2. Custom SVG/PNG icon (local assets/icon.svg or remote iconUrl)
  if (hasImageCandidates && !imageFailed) {
    return (
      <div
        className={`${box} overflow-hidden shrink-0 flex items-center justify-center bg-light-surface-container-low/90 dark:bg-dark-surface-container-low/90 border border-light-outline-variant/65 dark:border-dark-outline-variant/65 shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${className}`}
      >
        <PluginIcon
          name={plugin.icon}
          iconUrl={plugin.iconUrl}
          pluginId={plugin.id}
          onAllImagesFailed={() => setImageFailed(true)}
          className="w-full h-full object-contain !rounded-none"
        />
      </div>
    );
  }

  // 3. Built-in Lucide icon on curated high-saturation brand gradient Squircle
  const safeLucideName = isAssetPathCandidate(plugin.icon)
    ? plugin.kind === "skill"
      ? "sparkles"
      : plugin.kind === "theme"
      ? "palette"
      : "puzzle"
    : plugin.icon || (plugin.kind === "skill" ? "sparkles" : plugin.kind === "theme" ? "palette" : "puzzle");

  return (
    <div
      style={{ background: resolveBrandGradient(plugin.id) }}
      className={`${box} shrink-0 flex items-center justify-center text-white ring-1 ring-inset ring-black/[0.08] dark:ring-white/[0.12] shadow-[0_1px_3px_rgba(15,23,42,0.12),inset_0_1px_0_rgba(255,255,255,0.28)] ${className}`}
    >
      <PluginIcon
        name={safeLucideName}
        className={`${iconSizeClass} text-white drop-shadow-[0_1px_1px_rgba(0,0,0,0.15)]`}
        strokeWidth={1.85}
      />
    </div>
  );
}

export interface PluginCardProps {
  plugin: CatalogPluginItem;
  isDownloading?: boolean;
  onSelect: (pluginId: string) => void;
  onPrimaryAction: (e: React.MouseEvent, plugin: CatalogPluginItem) => void;
}

export interface PluginListRowProps extends PluginCardProps {
  showInstalledControls?: boolean;
  onToggleEnabled?: (e: React.MouseEvent, plugin: CatalogPluginItem) => void;
  onUninstall?: (e: React.MouseEvent, plugin: CatalogPluginItem) => void;
  onCustomizeAppearance?: () => void;
}

function resolveActionButtonMeta(
  plugin: CatalogPluginItem,
  isDownloading: boolean,
  activeThemePluginId: string | null,
  locale: ResolvedLocale,
  t: (k: any) => string
): { label: string; cls: string; title: string } {
  const isSkill = plugin.kind === "skill";
  const isTheme = plugin.kind === "theme";
  const isActiveTheme = isTheme && activeThemePluginId === plugin.id;

  if (isDownloading) {
    return {
      label: t("marketplace.downloadingBtn"),
      cls: "bg-office-blue/12 dark:bg-dark-primary/20 text-office-blue dark:text-dark-primary",
      title: t("marketplace.downloadingBtn"),
    };
  }
  if (plugin.hasUpdate) {
    return {
      label: `${t("marketplace.updateBtn")} v${plugin.latestVersion}`,
      cls: "bg-office-blue text-white hover:opacity-90",
      title: `${t("marketplace.updateBtn")} v${plugin.latestVersion}`,
    };
  }
  if (!plugin.installed) {
    const label = isSkill
      ? t("marketplace.skillAddBtn")
      : isTheme
      ? t("marketplace.themeInstallBtn")
      : t("marketplace.installBtn");
    return {
      label,
      cls: "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:bg-office-blue hover:text-white dark:hover:bg-dark-primary dark:hover:text-dark-on-primary",
      title: label,
    };
  }
  if (!plugin.enabled) {
    return {
      label: isTheme ? t("marketplace.themeApplyBtn") : t("marketplace.enableBtn"),
      cls: "bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary hover:bg-office-blue/18",
      title: isTheme ? t("marketplace.themeApplyBtn") : t("marketplace.enablePluginBtn"),
    };
  }
  if (isTheme) {
    return isActiveTheme
      ? {
          label: t("marketplace.themeActiveBtn"),
          cls: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20",
          title: t("marketplace.themeActiveBtn"),
        }
      : {
          label: t("marketplace.themeApplyBtn"),
          cls: "bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary hover:bg-office-blue/18",
          title: t("marketplace.themeApplyBtn"),
        };
  }
  const label = isSkill
    ? t("marketplace.skillAddedBtn")
    : t("marketplace.openAppBtn");
  return {
    label,
    cls: isSkill
      ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/18"
      : "bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary hover:bg-office-blue/18",
    title: isSkill ? t("marketplace.trySkillBtn") : t("marketplace.openInWorkspace"),
  };
}

function resolveKindLabel(
  plugin: CatalogPluginItem,
  t: (k: any) => string
): string {
  if (plugin.kind === "skill") return t("marketplace.skillBadge");
  if (plugin.kind === "theme") return t("marketplace.themeBadge");
  return t("marketplace.pluginBadge");
}

function resolveWarningText(
  plugin: CatalogPluginItem,
  t: (k: any) => string
): string | null {
  if (plugin.loadError) return plugin.loadError;
  if (plugin.status === "yanked" || plugin.healthStatus === "yanked") {
    return plugin.yankedReason
      ? `${t("marketplace.yankedBadge")} · ${plugin.yankedReason}`
      : t("marketplace.yankedBadge");
  }
  if (plugin.healthStatus === "broken") {
    return t("marketplace.brokenBadge");
  }
  return null;
}

export function PluginCard({
  plugin: p,
  isDownloading = false,
  onSelect,
  onPrimaryAction,
}: PluginCardProps) {
  const { t, locale } = useT();
  const isMobile = useLayoutMode() === "mobile";
  const activeThemePluginId = useSettingsStore(
    (s) => s.preferences.activeThemeRef?.pluginId ?? null
  );
  const displayName = locale === "en-US" && p.nameEn ? p.nameEn : p.name;
  const authorOrTrust =
    p.trustTier === "official"
      ? t("marketplace.trustOfficial")
      : p.author?.name || t("marketplace.trustCommunity");
  const kindLabel = resolveKindLabel(p, t);
  const actionMeta = resolveActionButtonMeta(
    p,
    isDownloading,
    activeThemePluginId,
    locale,
    t
  );
  const health = getHealthInfo(p, t);
  const warningText = resolveWarningText(p, t);
  const summaryText = p.tagline?.trim() || p.description?.trim() || "";
  const isYanked = p.status === "yanked" || p.healthStatus === "yanked";
  const hasRating = p.ratingAvg != null && p.ratingCount > 0;
  const hasDownloads = (p.downloads ?? 0) > 0;

  const isDirectLaunchable =
    isMobile && p.installed && p.enabled && p.kind === "plugin" && !p.hasUpdate;

  return (
    <article
      onClick={(e) => {
        if (isDirectLaunchable) {
          onPrimaryAction(e, p);
        } else {
          onSelect(p.id);
        }
      }}
      className={`group flex items-center gap-3.5 px-2.5 py-2.5 -mx-2.5 rounded-[14px] hover:bg-light-surface-container-low/80 dark:hover:bg-dark-surface-container-low/80 transition-colors cursor-pointer ${
        isYanked ? "opacity-75" : ""
      }`}
    >
      {/* Left: 48x48 Squircle Icon */}
      <MarketplaceIcon plugin={p} size="md" />

      {/* Middle: 3-line App-Store hierarchy */}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 min-w-0">
          <h3
            className={`${
              isMobile ? "uo-m-title" : "text-[14px] leading-[19px]"
            } font-semibold text-light-on-surface dark:text-dark-on-surface truncate`}
          >
            {displayName}
          </h3>
          {p.trustTier === "official" && (
            <BadgeCheck
              className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0"
              aria-label={t("marketplace.trustOfficial")}
            />
          )}
          {(health.isAlert || p.loadError) && (
            <span
              title={warningText ?? health.label}
              className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                p.loadError ? "bg-red-500" : health.dotClass
              }`}
            />
          )}
        </div>

        <p
          className={`mt-0.5 ${
            isMobile ? "uo-m-sub" : "text-[12.5px] leading-[17.5px]"
          } text-light-on-surface-variant dark:text-dark-on-surface-variant truncate`}
        >
          {summaryText}
        </p>

        <div
          className={`mt-1 flex items-center gap-1.5 ${
            isMobile ? "uo-m-meta" : "text-[11.5px] leading-[15px]"
          } text-light-on-surface-variant/75 dark:text-dark-on-surface-variant/75 truncate tabular-nums`}
        >
          <span className="truncate">{authorOrTrust}</span>
          <span className="opacity-45 shrink-0">·</span>
          <span className="shrink-0">{kindLabel}</span>
          {hasRating && (
            <>
              <span className="opacity-45 shrink-0">·</span>
              <span className="inline-flex items-center gap-0.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant">
                <Star className="w-2.5 h-2.5 fill-amber-400 text-amber-400 shrink-0" />
                <span>{p.ratingAvg!.toFixed(1)}</span>
              </span>
            </>
          )}
          {hasDownloads && (
            <>
              <span className="opacity-45 shrink-0">·</span>
              <span className="shrink-0">{formatCompactCount(p.downloads)}</span>
            </>
          )}
        </div>

        {warningText && (
          <div
            className={`mt-1 flex items-center gap-1 ${
              isMobile ? "uo-m-meta" : "text-[11px] leading-[15px]"
            } truncate ${
              p.loadError || isYanked || p.healthStatus === "broken"
                ? "text-red-600 dark:text-red-400"
                : "text-amber-600 dark:text-amber-400"
            }`}
          >
            <AlertCircle className="w-3 h-3 shrink-0" />
            <span className="truncate">{warningText}</span>
          </div>
        )}
      </div>

      {/* Right: Restrained neutral/semantic capsule (+ detail button for installed launchable apps on mobile) */}
      <div className="flex items-center gap-1.5 shrink-0">
        {isDirectLaunchable && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onSelect(p.id);
            }}
            aria-label={t("marketplace.detailsBtn")}
            title={t("marketplace.detailsBtn")}
            className="w-8 h-8 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant flex items-center justify-center active:opacity-75 transition-opacity shrink-0"
          >
            <Info className="w-4 h-4" />
          </button>
        )}
        <button
          type="button"
          disabled={isDownloading}
          title={actionMeta.title}
          onClick={(e) => onPrimaryAction(e, p)}
          className={`${
            isMobile ? "h-8 px-3.5 uo-m-sub" : "h-[28px] px-3.5 text-[12px]"
          } rounded-full font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1 transition-colors disabled:opacity-55 ${actionMeta.cls}`}
        >
          {isDownloading && <Loader2 className="w-3 h-3 animate-spin shrink-0" />}
          <span>{actionMeta.label}</span>
        </button>
      </div>
    </article>
  );
}

export function PluginListRow({
  plugin: p,
  isDownloading = false,
  showInstalledControls = false,
  onSelect,
  onPrimaryAction,
  onToggleEnabled,
  onUninstall,
  onCustomizeAppearance,
}: PluginListRowProps) {
  const { t, locale } = useT();
  const isMobile = useLayoutMode() === "mobile";
  const activeThemePluginId = useSettingsStore(
    (s) => s.preferences.activeThemeRef?.pluginId ?? null
  );
  const isTheme = p.kind === "theme";
  const isActiveTheme = isTheme && activeThemePluginId === p.id;
  const displayName = locale === "en-US" && p.nameEn ? p.nameEn : p.name;
  const catLabel = getCategoryLabel(p.category, locale);
  const kindLabel = resolveKindLabel(p, t);
  const actionMeta = resolveActionButtonMeta(
    p,
    isDownloading,
    activeThemePluginId,
    locale,
    t
  );
  const health = getHealthInfo(p, t);
  const warningText = resolveWarningText(p, t);
  const summaryText = p.tagline?.trim() || p.description?.trim() || "";
  const isYanked = p.status === "yanked" || p.healthStatus === "yanked";

  if (isMobile && showInstalledControls && p.installed) {
    const rawThemeSwatches = isTheme
      ? p.manifest?.contributes?.themes?.[0]?.previewSwatches ??
        p.previewSwatches
      : undefined;
    const themeSwatches = Array.isArray(rawThemeSwatches)
      ? rawThemeSwatches.filter((hex) => isSafeColorLiteral(hex)).slice(0, 3)
      : [];

    const isLaunchableApp = p.enabled && p.kind === "plugin" && !p.hasUpdate;

    return (
      <article
        onClick={(e) => {
          if (isLaunchableApp) {
            onPrimaryAction(e, p);
          } else {
            onSelect(p.id);
          }
        }}
        className={`uo-mobile-inset-card overflow-hidden transition-colors cursor-pointer ${
          isYanked ? "opacity-75" : ""
        }`}
      >
        {/* Top Tier: Icon + Full-width Info Hierarchy */}
        <div className="p-3.5 flex items-start gap-3">
          <MarketplaceIcon plugin={p} size="md" />

          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <h3 className="uo-m-title font-semibold text-light-on-surface dark:text-dark-on-surface line-clamp-1">
                  {displayName}
                </h3>
                {p.trustTier === "official" && (
                  <BadgeCheck
                    className="w-4 h-4 text-office-blue dark:text-dark-primary shrink-0"
                    aria-label={t("marketplace.trustOfficial")}
                  />
                )}
              </div>

              {(isActiveTheme || !p.enabled || health.isAlert || p.loadError) && (
                <div className="flex items-center gap-1 shrink-0">
                  {isActiveTheme && (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 uo-m-meta font-medium whitespace-nowrap shrink-0">
                      {t("marketplace.themeActiveBtn")}
                    </span>
                  )}
                  {!p.enabled && (
                    <span className="px-2 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container uo-m-meta font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                      {t("common.disabled")}
                    </span>
                  )}
                  {(health.isAlert || p.loadError) && (
                    <span
                      title={warningText ?? health.label}
                      className={`px-2 py-0.5 rounded-full uo-m-meta font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
                        p.loadError || isYanked || p.healthStatus === "broken"
                          ? "bg-red-500/10 text-red-600 dark:text-red-400"
                          : "bg-amber-500/10 text-amber-700 dark:text-amber-300"
                      }`}
                    >
                      <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                          p.loadError ? "bg-red-500" : health.dotClass
                        }`}
                      />
                      <span>
                        {p.loadError
                          ? t("marketplace.loadErrorTitle")
                          : health.label}
                      </span>
                    </span>
                  )}
                </div>
              )}
            </div>

            {summaryText && (
              <p className="mt-1 uo-m-sub text-light-on-surface-variant dark:text-dark-on-surface-variant line-clamp-2">
                {summaryText}
              </p>
            )}

            <div className="mt-2 flex items-center flex-wrap gap-x-2 gap-y-1 uo-m-meta text-light-outline dark:text-dark-outline tabular-nums">
              {isTheme && themeSwatches.length > 0 && (
                <span
                  className="inline-flex items-center -space-x-1 shrink-0"
                  aria-hidden="true"
                >
                  {themeSwatches.map((hex, idx) => (
                    <span
                      key={`${p.id}-m-sw-${idx}`}
                      className="w-3 h-3 rounded-full ring-1 ring-black/15 dark:ring-white/20"
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </span>
              )}
              <span>
                {kindLabel} · {catLabel} · v{p.version}
              </span>
            </div>
          </div>
        </div>

        {/* Bottom Tier: Dedicated Action Bar */}
        <div className="px-3.5 py-2.5 border-t border-light-outline-variant/75 dark:border-dark-outline-variant/75 bg-light-surface-container-low/55 dark:bg-dark-surface-container-low/55 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-wrap">
            {isLaunchableApp && !p.hasUpdate && (
              <button
                type="button"
                onClick={(e) => onPrimaryAction(e, p)}
                className="h-9 px-3.5 rounded-full bg-office-blue text-white uo-m-sub font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 active:opacity-90 transition-opacity max-w-full"
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{t("marketplace.openAppBtn")}</span>
              </button>
            )}
            {p.hasUpdate && (
              <button
                type="button"
                disabled={isDownloading}
                onClick={(e) => onPrimaryAction(e, p)}
                className="h-9 px-3.5 rounded-full bg-office-blue text-white uo-m-sub font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 hover:opacity-90 disabled:opacity-55 max-w-full"
              >
                {isDownloading && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                )}
                <span className="truncate">
                  {t("marketplace.updateBtn")} v{p.latestVersion}
                </span>
              </button>
            )}
            {isTheme && p.enabled && !isActiveTheme && (
              <button
                type="button"
                onClick={(e) => onPrimaryAction(e, p)}
                className="h-9 px-4 rounded-full bg-office-blue text-white uo-m-sub font-semibold whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity max-w-full"
              >
                <span className="truncate">{t("marketplace.themeApplyBtn")}</span>
              </button>
            )}
            {isActiveTheme && onCustomizeAppearance && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCustomizeAppearance();
                }}
                className="h-9 px-3.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface active:bg-light-surface-container dark:active:bg-dark-surface-container uo-m-sub font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors max-w-full"
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  {locale === "en-US"
                    ? "Customize"
                    : t("marketplace.customizeAppearanceBtn")}
                </span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0 ml-auto">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onSelect(p.id);
              }}
              className="h-9 px-3 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant active:text-light-on-surface dark:active:text-dark-on-surface uo-m-sub font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors"
            >
              <Info className="w-3.5 h-3.5 shrink-0" />
              <span>{t("marketplace.detailsBtn")}</span>
            </button>
            <button
              type="button"
              onClick={(e) => onToggleEnabled?.(e, p)}
              title={
                p.enabled
                  ? t("marketplace.disablePluginBtn")
                  : t("marketplace.enablePluginBtn")
              }
              className={`h-9 px-3.5 rounded-full uo-m-sub font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                p.enabled
                  ? "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  : "bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary hover:bg-office-blue/18"
              }`}
            >
              <Power className="w-3.5 h-3.5 shrink-0" />
              <span>
                {p.enabled
                  ? t("marketplace.disableBtn")
                  : t("marketplace.enableBtn")}
              </span>
            </button>
            <button
              type="button"
              onClick={(e) => onUninstall?.(e, p)}
              aria-label={t("marketplace.uninstallBtn")}
              title={t("marketplace.uninstallBtn")}
              className="w-9 h-9 rounded-full text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 flex items-center justify-center shrink-0 transition-colors"
            >
              <Trash2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      </article>
    );
  }

  return (
    <article
      onClick={() => onSelect(p.id)}
      className={`px-3 py-3 border-b border-light-outline-variant/60 dark:border-dark-outline-variant/60 last:border-b-0 hover:bg-light-surface-container-low/75 dark:hover:bg-dark-surface-container-low/75 rounded-xl transition-colors flex items-center gap-3.5 cursor-pointer ${
        isYanked ? "opacity-75" : ""
      }`}
    >
      {/* 40x40 Compact Squircle Icon */}
      <MarketplaceIcon plugin={p} size="sm" />

      {/* Main Content */}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          <h3 className="text-[13.5px] leading-[19px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate max-w-[240px]">
            {displayName}
          </h3>
          {p.trustTier === "official" && (
            <BadgeCheck
              className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0"
              aria-label={t("marketplace.trustOfficial")}
            />
          )}
          <span className="text-[11.5px] leading-[16px] text-light-on-surface-variant/80 dark:text-dark-on-surface-variant/80 whitespace-nowrap shrink-0">
            {kindLabel} · {catLabel}
          </span>
          {isActiveTheme && (
            <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[10.5px] leading-[14px] font-medium whitespace-nowrap shrink-0">
              {t("marketplace.themeActiveBtn")}
            </span>
          )}
          {p.installed && !p.enabled && (
            <span className="px-1.5 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[10.5px] leading-[14px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
              {t("common.disabled")}
            </span>
          )}
          {(health.isAlert || p.loadError) && (
            <span
              title={warningText ?? health.label}
              className={`px-1.5 py-0.5 rounded-full text-[10.5px] leading-[14px] font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
                p.loadError || isYanked || p.healthStatus === "broken"
                  ? "bg-red-500/10 text-red-600 dark:text-red-400"
                  : "bg-amber-500/10 text-amber-700 dark:text-amber-300"
              }`}
            >
              <span
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  p.loadError ? "bg-red-500" : health.dotClass
                }`}
              />
              <span>
                {p.loadError ? t("marketplace.loadErrorTitle") : health.label}
              </span>
            </span>
          )}
        </div>
        <p className="mt-0.5 text-[12px] leading-[17px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
          {summaryText}
        </p>
      </div>

      {/* Subtle Version */}
      <span className="hidden sm:inline-block font-mono text-[11px] text-light-on-surface-variant/75 dark:text-dark-on-surface-variant/75 shrink-0 tabular-nums">
        v{p.version}
      </span>

      {/* Actions */}
      <div className="flex items-center gap-1.5 shrink-0">
        {showInstalledControls && p.installed ? (
          <>
            {p.hasUpdate && (
              <button
                type="button"
                disabled={isDownloading}
                onClick={(e) => onPrimaryAction(e, p)}
                className="h-[28px] px-3 rounded-full bg-office-blue text-white text-[12px] font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1 hover:opacity-90 disabled:opacity-55"
              >
                {isDownloading && <Loader2 className="w-3 h-3 animate-spin" />}
                <span>
                  {t("marketplace.updateBtn")} v{p.latestVersion}
                </span>
              </button>
            )}
            {isTheme && p.enabled && !isActiveTheme && (
              <button
                type="button"
                onClick={(e) => onPrimaryAction(e, p)}
                className="h-[28px] px-3 rounded-full bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary hover:bg-office-blue/18 text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors"
              >
                {t("marketplace.themeApplyBtn")}
              </button>
            )}
            {isActiveTheme && onCustomizeAppearance && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onCustomizeAppearance();
                }}
                className="h-[28px] px-2.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface hover:text-office-blue dark:hover:text-dark-primary text-[12px] font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1 transition-colors"
              >
                <SlidersHorizontal className="w-3 h-3 shrink-0" />
                <span className="hidden sm:inline">
                  {t("marketplace.customizeAppearanceBtn")}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={(e) => onToggleEnabled?.(e, p)}
              title={
                p.enabled
                  ? t("marketplace.disablePluginBtn")
                  : t("marketplace.enablePluginBtn")
              }
              className={`h-[28px] px-3 rounded-full text-[12px] font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1 transition-colors ${
                p.enabled
                  ? "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  : "bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary hover:bg-office-blue/18"
              }`}
            >
              <Power className="w-3 h-3 shrink-0" />
              <span>
                {p.enabled ? t("marketplace.disableBtn") : t("marketplace.enableBtn")}
              </span>
            </button>
            <button
              type="button"
              onClick={(e) => onUninstall?.(e, p)}
              aria-label={t("marketplace.uninstallBtn")}
              title={t("marketplace.uninstallBtn")}
              className="w-[28px] h-[28px] rounded-full text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 flex items-center justify-center shrink-0 transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </>
        ) : (
          <button
            type="button"
            disabled={isDownloading}
            title={actionMeta.title}
            onClick={(e) => onPrimaryAction(e, p)}
            className={`h-[28px] px-3.5 rounded-full text-[12px] font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1 transition-colors disabled:opacity-55 ${actionMeta.cls}`}
          >
            {isDownloading && <Loader2 className="w-3 h-3 animate-spin shrink-0" />}
            <span>{actionMeta.label}</span>
          </button>
        )}
      </div>
    </article>
  );
}
