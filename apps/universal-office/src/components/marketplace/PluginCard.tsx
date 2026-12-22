import {
  AlertCircle,
  BadgeCheck,
  Download,
  Loader2,
  Power,
  Sparkles,
  Star,
  Trash2,
} from "lucide-react";
import {
  formatCompactCount,
  normalizeCategory,
} from "@/components/marketplace/marketplaceConstants";
import { PluginIcon } from "@/components/shell/PluginIcon";
import { type ResolvedLocale, useT } from "@/i18n";
import type { CatalogPluginItem } from "@/stores/pluginStore";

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
};

export function getCategoryLabel(category: string, locale: ResolvedLocale): string {
  const normalized = normalizeCategory(category);
  if (locale === "en-US") {
    return CATEGORY_EN_MAP[normalized] ?? normalized;
  }
  return normalized;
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
}

function resolveActionButtonMeta(
  plugin: CatalogPluginItem,
  isDownloading: boolean,
  locale: ResolvedLocale,
  t: (k: any) => string
): { label: string; cls: string; title: string } {
  const isSkill = plugin.kind === "skill";
  if (isDownloading) {
    return {
      label: t("marketplace.downloadingBtn"),
      cls: "bg-office-blue border-office-blue text-white opacity-80",
      title: t("marketplace.downloadingBtn"),
    };
  }
  if (plugin.hasUpdate) {
    return {
      label: `${t("marketplace.updateBtn")} v${plugin.latestVersion}`,
      cls: "bg-office-blue border-office-blue text-white hover:opacity-90",
      title: `${t("marketplace.updateBtn")} v${plugin.latestVersion}`,
    };
  }
  if (!plugin.installed) {
    const label = isSkill ? t("marketplace.skillAddBtn") : t("marketplace.installBtn");
    return {
      label,
      cls: "bg-light-surface dark:bg-dark-surface border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface hover:border-office-blue hover:bg-office-blue hover:text-white",
      title: label,
    };
  }
  if (!plugin.enabled) {
    return {
      label: t("marketplace.enableBtn"),
      cls: "bg-office-blue/10 dark:bg-dark-primary/15 border-office-blue/30 dark:border-dark-primary/30 text-office-blue dark:text-dark-primary hover:bg-office-blue/18",
      title: t("marketplace.enablePluginBtn"),
    };
  }
  const label = isSkill
    ? t("marketplace.skillAddedBtn")
    : locale === "en-US"
    ? "Installed"
    : "已安装";
  return {
    label,
    cls: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25 hover:bg-emerald-500/18",
    title: isSkill ? t("marketplace.trySkillBtn") : t("marketplace.openInWorkspace"),
  };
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
  const isSkill = p.kind === "skill";
  const displayName = locale === "en-US" && p.nameEn ? p.nameEn : p.name;
  const authorOrTrust =
    p.trustTier === "official"
      ? t("marketplace.trustOfficial")
      : p.author?.name || t("marketplace.trustCommunity");
  const catLabel = getCategoryLabel(p.category, locale);
  const actionMeta = resolveActionButtonMeta(p, isDownloading, locale, t);
  const health = getHealthInfo(p, t);
  const warningText = resolveWarningText(p, t);
  const descriptionText = p.description?.trim() || p.tagline?.trim() || "";
  const isYanked = p.status === "yanked" || p.healthStatus === "yanked";

  return (
    <article
      onClick={() => onSelect(p.id)}
      className={`p-3.5 rounded-xl bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant hover:border-office-blue/70 hover:shadow-[0_2px_10px_rgba(15,23,42,0.05)] dark:hover:shadow-[0_2px_10px_rgba(0,0,0,0.28)] transition-all cursor-pointer flex flex-col justify-between ${
        isYanked ? "opacity-85" : ""
      }`}
    >
      <div>
        {/* Row 1: Horizontal Header Lockup */}
        <div className="flex items-center gap-2.5">
          <div
            className={`w-9 h-9 rounded-[10px] border flex items-center justify-center shrink-0 ${
              isSkill
                ? "bg-office-blue/[0.07] dark:bg-dark-primary/15 border-office-blue/15 dark:border-dark-primary/25 text-office-blue dark:text-dark-primary"
                : "bg-light-surface-container-low dark:bg-dark-surface-container-low border-light-outline-variant/70 dark:border-dark-outline-variant/70 text-office-blue dark:text-dark-primary"
            }`}
          >
            <PluginIcon
              name={p.icon}
              iconUrl={p.iconUrl}
              pluginId={p.id}
              className="w-[18px] h-[18px]"
            />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1 min-w-0">
              <h3 className="text-[13.5px] leading-[19px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                {displayName}
              </h3>
              {p.trustTier === "official" && (
                <BadgeCheck
                  className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0"
                  aria-label={t("marketplace.trustOfficial")}
                />
              )}
            </div>
            <div className="text-[11.5px] leading-[16px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate mt-0.5 flex items-center gap-1">
              <span className="truncate">{authorOrTrust}</span>
              <span className="opacity-45 shrink-0">·</span>
              <span className="shrink-0">{catLabel}</span>
            </div>
          </div>

          <button
            type="button"
            disabled={isDownloading}
            title={actionMeta.title}
            onClick={(e) => onPrimaryAction(e, p)}
            className={`h-[27px] px-2.5 rounded-full text-[12px] font-medium border whitespace-nowrap shrink-0 inline-flex items-center gap-1 transition-colors disabled:opacity-55 ${actionMeta.cls}`}
          >
            {isDownloading && <Loader2 className="w-3 h-3 animate-spin shrink-0" />}
            <span>{actionMeta.label}</span>
          </button>
        </div>

        {/* Row 2: Generous Full-Width 3-Line Description */}
        <p className="mt-2.5 text-[12.5px] leading-[18.5px] text-light-on-surface/80 dark:text-dark-on-surface/80 line-clamp-3 min-h-[55.5px]">
          {descriptionText}
        </p>

        {warningText && (
          <div
            className={`mt-2 px-2 py-1 rounded-md text-[11px] leading-[15px] flex items-center gap-1.5 min-w-0 ${
              p.loadError || isYanked || p.healthStatus === "broken"
                ? "bg-red-500/10 text-red-600 dark:text-red-400 border border-red-500/20"
                : "bg-amber-500/10 text-amber-700 dark:text-amber-300 border border-amber-500/20"
            }`}
          >
            <AlertCircle className="w-3 h-3 shrink-0" />
            <span className="truncate">{warningText}</span>
          </div>
        )}
      </div>

      {/* Row 3: Clean Metadata Footer */}
      <div className="mt-2.5 pt-2 border-t border-light-outline-variant/60 dark:border-dark-outline-variant/60 flex items-center justify-between gap-2 text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 tabular-nums">
            <Star className="w-3 h-3 fill-amber-400 text-amber-400 shrink-0" />
            <span className={p.ratingAvg != null && p.ratingCount > 0 ? "tabular-nums font-medium text-light-on-surface/85 dark:text-dark-on-surface/85" : ""}>
              {p.ratingAvg != null && p.ratingCount > 0
                ? p.ratingAvg.toFixed(1)
                : t("marketplace.noRatingYet")}
            </span>
          </span>

          <span className="inline-flex items-center gap-1 whitespace-nowrap shrink-0 tabular-nums">
            <Download className="w-3 h-3 opacity-70 shrink-0" />
            <span>{formatCompactCount(p.downloads)}</span>
          </span>

          {health.isAlert && (
            <span className={`inline-flex items-center gap-1 whitespace-nowrap shrink-0 font-medium ${health.textClass}`}>
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${health.dotClass}`} />
              <span>{health.label}</span>
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {isSkill ? (
            <span className="px-1.5 py-0.5 rounded bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary text-[11px] leading-[15px] font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-0.5">
              <Sparkles className="w-2.5 h-2.5 shrink-0" />
              <span>{t("marketplace.skillBadge")}</span>
            </span>
          ) : (
            <>
              <span className="px-1.5 py-0.5 rounded bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant text-[11px] leading-[15px] font-medium whitespace-nowrap shrink-0">
                {t("marketplace.pluginBadge")}
              </span>
              {(p.hasAiSkill || p.hasAiTools) && (
                <span className="px-1.5 py-0.5 rounded bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary text-[11px] leading-[15px] font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-0.5">
                  <Sparkles className="w-2.5 h-2.5 shrink-0" />
                  <span>AI</span>
                </span>
              )}
            </>
          )}
        </div>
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
}: PluginListRowProps) {
  const { t, locale } = useT();
  const isSkill = p.kind === "skill";
  const displayName = locale === "en-US" && p.nameEn ? p.nameEn : p.name;
  const catLabel = getCategoryLabel(p.category, locale);
  const actionMeta = resolveActionButtonMeta(p, isDownloading, locale, t);
  const health = getHealthInfo(p, t);
  const descriptionText = p.description?.trim() || p.tagline?.trim() || "";
  const isYanked = p.status === "yanked" || p.healthStatus === "yanked";

  return (
    <article
      onClick={() => onSelect(p.id)}
      className={`px-3.5 py-3 rounded-xl bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant hover:border-office-blue/70 hover:shadow-[0_2px_8px_rgba(15,23,42,0.04)] dark:hover:shadow-[0_2px_8px_rgba(0,0,0,0.22)] transition-all flex items-center gap-3.5 cursor-pointer ${
        isYanked ? "opacity-85" : ""
      }`}
    >
      {/* Icon */}
      <div
        className={`w-9 h-9 rounded-[10px] border flex items-center justify-center shrink-0 ${
          isSkill
            ? "bg-office-blue/[0.07] dark:bg-dark-primary/15 border-office-blue/15 dark:border-dark-primary/25 text-office-blue dark:text-dark-primary"
            : "bg-light-surface-container-low dark:bg-dark-surface-container-low border-light-outline-variant/70 dark:border-dark-outline-variant/70 text-office-blue dark:text-dark-primary"
        }`}
      >
        <PluginIcon
          name={p.icon}
          iconUrl={p.iconUrl}
          pluginId={p.id}
          className="w-[18px] h-[18px]"
        />
      </div>

      {/* Main Content */}
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
          <h3 className="text-[13.5px] leading-[19px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate max-w-[220px]">
            {displayName}
          </h3>
          {p.trustTier === "official" && (
            <BadgeCheck
              className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0"
              aria-label={t("marketplace.trustOfficial")}
            />
          )}
          <span className="text-[11.5px] leading-[16px] text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
            {catLabel}
          </span>
          {isSkill ? (
            <span className="px-1.5 py-0.5 rounded bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary text-[11px] leading-[15px] font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-0.5">
              <Sparkles className="w-2.5 h-2.5 shrink-0" />
              <span>{t("marketplace.skillBadge")}</span>
            </span>
          ) : (
            <>
              <span className="px-1.5 py-0.5 rounded bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant text-[11px] leading-[15px] font-medium whitespace-nowrap shrink-0">
                {t("marketplace.pluginBadge")}
              </span>
              {(p.hasAiSkill || p.hasAiTools) && (
                <span className="px-1.5 py-0.5 rounded bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary text-[11px] leading-[15px] font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-0.5">
                  <Sparkles className="w-2.5 h-2.5 shrink-0" />
                  <span>AI</span>
                </span>
              )}
            </>
          )}
          {p.installed && !p.enabled && (
            <span className="px-1.5 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[11px] leading-[15px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
              {t("common.disabled")}
            </span>
          )}
          {(health.isAlert || p.loadError) && (
            <span
              className={`px-1.5 py-0.5 rounded-full text-[11px] leading-[15px] font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1 ${
                p.loadError || isYanked || p.healthStatus === "broken"
                  ? "bg-red-500/10 text-red-600 dark:text-red-400"
                  : "bg-amber-500/10 text-amber-700 dark:text-amber-300"
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${p.loadError ? "bg-red-500" : health.dotClass}`} />
              <span>{p.loadError ? t("marketplace.loadErrorTitle") : health.label}</span>
            </span>
          )}
        </div>
        <p className="mt-0.5 text-[12px] leading-[17px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate sm:line-clamp-2 sm:whitespace-normal">
          {descriptionText}
        </p>
      </div>

      {/* Right Stats */}
      <div className="hidden md:flex items-center gap-3.5 text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0 tabular-nums">
        <span className="inline-flex items-center gap-1 w-11 justify-end whitespace-nowrap">
          <Star className="w-3 h-3 fill-amber-400 text-amber-400 shrink-0" />
          <span>
            {p.ratingAvg != null && p.ratingCount > 0 ? p.ratingAvg.toFixed(1) : "—"}
          </span>
        </span>
        <span className="inline-flex items-center gap-1 w-14 justify-end whitespace-nowrap">
          <Download className="w-3 h-3 opacity-70 shrink-0" />
          <span>{formatCompactCount(p.downloads)}</span>
        </span>
        <span className="font-mono text-[11px] w-14 text-right truncate whitespace-nowrap">
          v{p.version}
        </span>
      </div>

      {/* Actions */}
      <div className="flex items-center gap-1.5 shrink-0">
        {showInstalledControls && p.installed ? (
          <>
            {p.hasUpdate && (
              <button
                type="button"
                disabled={isDownloading}
                onClick={(e) => onPrimaryAction(e, p)}
                className="h-[27px] px-2.5 rounded-full bg-office-blue border border-office-blue text-white text-[12px] font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-1 hover:opacity-90 disabled:opacity-55"
              >
                {isDownloading && <Loader2 className="w-3 h-3 animate-spin" />}
                <span>
                  {t("marketplace.updateBtn")} v{p.latestVersion}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={(e) => onToggleEnabled?.(e, p)}
              title={p.enabled ? t("marketplace.disablePluginBtn") : t("marketplace.enablePluginBtn")}
              className={`h-[27px] px-2.5 rounded-full text-[12px] font-medium border whitespace-nowrap shrink-0 inline-flex items-center gap-1 transition-colors ${
                p.enabled
                  ? "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25 hover:bg-emerald-500/18"
                  : "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant border-light-outline-variant dark:border-dark-outline-variant hover:border-office-blue hover:text-office-blue"
              }`}
            >
              <Power className="w-3 h-3 shrink-0" />
              <span>{p.enabled ? t("marketplace.disableBtn") : t("marketplace.enableBtn")}</span>
            </button>
            <button
              type="button"
              onClick={(e) => onUninstall?.(e, p)}
              aria-label={t("marketplace.uninstallBtn")}
              title={t("marketplace.uninstallBtn")}
              className="w-[27px] h-[27px] rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-red-500/50 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 flex items-center justify-center shrink-0 transition-colors"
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
            className={`h-[27px] px-3 rounded-full text-[12px] font-medium border whitespace-nowrap shrink-0 inline-flex items-center gap-1 transition-colors disabled:opacity-55 ${actionMeta.cls}`}
          >
            {isDownloading && <Loader2 className="w-3 h-3 animate-spin shrink-0" />}
            <span>{actionMeta.label}</span>
          </button>
        )}
      </div>
    </article>
  );
}
