import { useEffect, useMemo, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  AlertCircle,
  ArrowUpCircle,
  BadgeCheck,
  ChevronDown,
  ChevronLeft,
  ChevronUp,
  Code2,
  Copy,
  ExternalLink,
  Flag,
  Loader2,
  MoreHorizontal,
  Palette,
  Power,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Star,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import {
  MarketplaceIcon,
  PluginCard,
  getCategoryLabel,
  getHealthInfo,
} from "@/components/marketplace/PluginCard";
import {
  RATING_TAG_OPTIONS,
  REPORT_REASON_OPTIONS,
  formatCompactCount,
} from "@/components/marketplace/marketplaceConstants";
import { useT } from "@/i18n";
import { pluginRuntime } from "@/runtime/pluginRuntime";
import { isSafeColorLiteral } from "@/runtime/themeLoader";
import {
  extractErrorMessage,
  usePluginStore,
  type CatalogPluginItem,
  type PluginTrustTier,
} from "@/stores/pluginStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import {
  describePermission,
  getPermissionBadgeClasses,
} from "@/utils/permissionLabels";

type DetailTab = "overview" | "reviews" | "changelog";

const PLATFORM_LABELS: Record<string, string> = {
  windows: "Windows",
  macos: "macOS",
  android: "Android",
};

function trustBadgeInfo(
  tier: PluginTrustTier,
  t: (k: any) => string
): { label: string; cls: string } {
  switch (tier) {
    case "official":
      return {
        label: t("marketplace.trustOfficial"),
        cls: "bg-office-blue/10 dark:bg-dark-primary/20 text-office-blue dark:text-dark-primary border-office-blue/25",
      };
    case "community":
      return {
        label: t("marketplace.trustCommunity"),
        cls: "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25",
      };
    case "dev":
      return {
        label: t("marketplace.trustDev"),
        cls: "bg-amber-500/12 text-amber-700 dark:text-amber-300 border-amber-500/25",
      };
    default:
      return {
        label: t("marketplace.trustLocal"),
        cls: "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant border-light-outline-variant dark:border-dark-outline-variant",
      };
  }
}

export interface PluginDetailDrawerProps {
  isActive?: boolean;
  plugin: CatalogPluginItem | null;
  isDownloading?: boolean;
  downloadingPluginId?: string | null;
  reloadingId?: string | null;
  sourceLabel?: string;
  relatedPlugins?: CatalogPluginItem[];
  onSelectRelated?: (pluginId: string) => void;
  onCustomizeAppearance?: () => void;
  onResetTheme?: () => void;
  onClose: () => void;
  onPrimaryAction: (e: React.MouseEvent, plugin: CatalogPluginItem) => void;
  onToggleEnabled: (e: React.MouseEvent, plugin: CatalogPluginItem) => void;
  onReloadPlugin: (plugin: CatalogPluginItem) => void;
  onUninstall: (plugin: CatalogPluginItem, purgeData: boolean) => void;
}

export function PluginDetailDrawer({
  isActive = true,
  plugin,
  isDownloading = false,
  downloadingPluginId = null,
  reloadingId = null,
  sourceLabel,
  relatedPlugins = [],
  onSelectRelated,
  onCustomizeAppearance,
  onResetTheme,
  onClose,
  onPrimaryAction,
  onToggleEnabled,
  onReloadPlugin,
  onUninstall,
}: PluginDetailDrawerProps) {
  const { t, locale } = useT();
  const addToast = useWorkspaceStore((s) => s.addToast);
  const openPluginView = useWorkspaceStore((s) => s.openPluginView);

  const disabledSkillKeys = usePluginStore((s) => s.disabledSkillKeys);
  const toggleSkillEnabled = usePluginStore((s) => s.toggleSkillEnabled);
  const submitRating = usePluginStore((s) => s.submitRating);
  const reportPluginIssue = usePluginStore((s) => s.reportPluginIssue);
  const trySkillInCopilot = usePluginStore((s) => s.trySkillInCopilot);
  const adminUnlocked = usePluginStore((s) => s.adminUnlocked);
  const submissionStatuses = usePluginStore((s) => s.submissionStatuses);
  const moderateMarketplacePlugin = usePluginStore(
    (s) => s.moderateMarketplacePlugin
  );

  const [activeTab, setActiveTab] = useState<DetailTab>("overview");
  const [showTechCodes, setShowTechCodes] = useState(false);
  const [expandedSkillIds, setExpandedSkillIds] = useState<Record<string, boolean>>({});
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement | null>(null);

  // Interactive rating state
  const [draftScore, setDraftScore] = useState<number>(0);
  const [hoverScore, setHoverScore] = useState<number>(0);
  const [draftTags, setDraftTags] = useState<string[]>([]);
  const [submittingRating, setSubmittingRating] = useState(false);

  // Report issue modal state
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState<string>(REPORT_REASON_OPTIONS[0].id);
  const [reportDetail, setReportDetail] = useState("");
  const [submittingReport, setSubmittingReport] = useState(false);

  // Admin inline moderation modal state
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState("");
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");
  const [moderatingAction, setModeratingAction] = useState<
    "request_changes" | "restore" | "delete" | null
  >(null);
  const currentPluginIdRef = useRef<string | null>(null);
  currentPluginIdRef.current = plugin?.id ?? null;

  // Reset per-plugin state whenever target changes
  useEffect(() => {
    setActiveTab("overview");
    setMoreMenuOpen(false);
    setReportOpen(false);
    setReportDetail("");
    setReportReason(REPORT_REASON_OPTIONS[0].id);
    setRejectOpen(false);
    setRejectReason("");
    setDeleteOpen(false);
    setDeleteConfirmText("");
    setModeratingAction(null);
    if (plugin?.myRating) {
      setDraftScore(plugin.myRating.score);
      setDraftTags(plugin.myRating.tags.slice(0, 3));
    } else {
      setDraftScore(0);
      setDraftTags([]);
    }
    setHoverScore(0);
    setExpandedSkillIds({});
  }, [plugin?.id]);

  // Keep draft synced when myRating updates after submission
  useEffect(() => {
    if (!plugin) return;
    if (plugin.myRating) {
      setDraftScore(plugin.myRating.score);
      setDraftTags(plugin.myRating.tags.slice(0, 3));
    }
  }, [plugin?.myRating?.score, plugin?.myRating?.tags.join(",")]);

  // Close overflow menu on click outside
  useEffect(() => {
    if (!moreMenuOpen || !isActive) return;
    const onPointerDown = (e: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(e.target as Node)) {
        setMoreMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, [moreMenuOpen, isActive]);

  // Layered Escape key handling (bubble phase so capture-phase overlays like ActionRing run first)
  useEffect(() => {
    if (!isActive || !plugin) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector('[data-shortcut-recording="true"]')) return;
      const ws = useWorkspaceStore.getState();
      if (ws.commandPaletteOpen || ws.confirmDialog !== null) return;

      e.preventDefault();
      e.stopPropagation();
      if (moderatingAction !== null) {
        return;
      }
      if (deleteOpen) {
        setDeleteOpen(false);
      } else if (rejectOpen) {
        setRejectOpen(false);
      } else if (reportOpen) {
        setReportOpen(false);
      } else if (moreMenuOpen) {
        setMoreMenuOpen(false);
      } else {
        onClose();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isActive, plugin, reportOpen, rejectOpen, deleteOpen, moreMenuOpen, moderatingAction, onClose]);

  const drawerTools = useMemo(
    () =>
      plugin
        ? pluginRuntime.getTools().filter((item) => item.pluginId === plugin.id)
        : [],
    [plugin?.id, plugin?.enabled, plugin?.installed]
  );

  const drawerSkills = useMemo(() => {
    if (!plugin) return [];
    const runtimeSkills = pluginRuntime
      .getAllSkills()
      .filter((s) => s.pluginId === plugin.id);
    if (runtimeSkills.length > 0) {
      return runtimeSkills.map((s) => ({
        skillId: s.skillId,
        name: s.name,
        description: s.description,
        content: s.content,
        fromRuntime: true,
      }));
    }
    const declared = plugin.manifest?.contributes?.skills ?? [];
    return declared.map((s) => {
      const resolved = pluginRuntime.getSkillAny(plugin.id, s.id);
      return {
        skillId: s.id,
        name: s.name || s.id,
        description: s.description || plugin.tagline || plugin.description,
        content: resolved?.content ?? "",
        fromRuntime: Boolean(resolved),
      };
    });
  }, [plugin?.id, plugin?.enabled, plugin?.installed, disabledSkillKeys]);

  const handleToggleTag = (tagId: string) => {
    setDraftTags((prev) => {
      if (prev.includes(tagId)) return prev.filter((item) => item !== tagId);
      if (prev.length >= 3) return prev;
      return [...prev, tagId];
    });
  };

  const handleSubmitRating = async () => {
    if (!plugin || draftScore < 1) return;
    try {
      setSubmittingRating(true);
      await submitRating(plugin.id, plugin.version, draftScore, draftTags);
      addToast(t("marketplace.ratingSubmittedToast"), "success");
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    } finally {
      setSubmittingRating(false);
    }
  };

  const handleSubmitReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!plugin) return;
    try {
      setSubmittingReport(true);
      await reportPluginIssue(plugin.id, plugin.version, reportReason, reportDetail);
      addToast(t("marketplace.reportSuccessToast"), "success");
      setReportOpen(false);
      setReportDetail("");
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    } finally {
      setSubmittingReport(false);
    }
  };

  const handleCopyPluginId = async () => {
    if (!plugin) return;
    try {
      await navigator.clipboard.writeText(plugin.id);
      addToast(t("marketplace.detailCopiedIdToast", { id: plugin.id }), "success");
    } catch {
      addToast(plugin.id, "info");
    } finally {
      setMoreMenuOpen(false);
    }
  };

  const rejectPresets = [
    t("marketplace.gov.rejectPresetUi"),
    t("marketplace.gov.rejectPresetBug"),
    t("marketplace.gov.rejectPresetTest"),
    t("marketplace.gov.rejectPresetTheme"),
    t("marketplace.gov.rejectPresetPerm"),
  ];

  const handleToggleRejectPreset = (preset: string) => {
    setRejectReason((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return preset;
      if (trimmed.includes(preset)) return prev;
      return `${trimmed}；${preset}`;
    });
  };

  const handleAdminRejectSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!plugin || !rejectReason.trim()) return;
    try {
      setModeratingAction("request_changes");
      const prNumber = submissionStatuses[plugin.id]?.prNumber ?? undefined;
      const res = await moderateMarketplacePlugin(plugin.id, "request_changes", {
        reason: rejectReason.trim(),
        ...(prNumber ? { prNumber } : {}),
      });
      setRejectOpen(false);
      setRejectReason("");
      addToast(t("marketplace.gov.actionSuccess", { message: res.message }), "success");
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    } finally {
      setModeratingAction(null);
    }
  };

  const handleAdminRestore = async () => {
    if (!plugin) return;
    try {
      setModeratingAction("restore");
      const res = await moderateMarketplacePlugin(plugin.id, "restore");
      addToast(t("marketplace.gov.actionSuccess", { message: res.message }), "success");
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    } finally {
      setModeratingAction(null);
    }
  };

  const handleAdminDeleteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!plugin || deleteConfirmText.trim() !== plugin.id) return;
    const targetPluginId = plugin.id;
    try {
      setModeratingAction("delete");
      const res = await moderateMarketplacePlugin(targetPluginId, "delete");
      if (currentPluginIdRef.current === targetPluginId) {
        setDeleteOpen(false);
        setDeleteConfirmText("");
      }
      addToast(t("marketplace.gov.actionSuccess", { message: res.message }), "success");
      if (currentPluginIdRef.current === targetPluginId) {
        onClose();
      }
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    } finally {
      if (currentPluginIdRef.current === targetPluginId) {
        setModeratingAction(null);
      }
    }
  };

  const isSkill = plugin?.kind === "skill";
  const isTheme = plugin?.kind === "theme";
  const isEn = locale === "en-US";
  const activeThemePluginId = useSettingsStore(
    (s) => s.preferences.activeThemeRef?.pluginId ?? null
  );
  const isActiveTheme = Boolean(isTheme && plugin && activeThemePluginId === plugin.id);

  const themeSwatches = useMemo(() => {
    if (!isTheme || !plugin) return [];
    const raw =
      plugin.manifest?.contributes?.themes?.[0]?.previewSwatches ??
      plugin.previewSwatches;
    return Array.isArray(raw) ? raw.filter((color) => isSafeColorLiteral(color)) : [];
  }, [isTheme, plugin]);

  const topTagEntries = useMemo(() => {
    if (!plugin?.topTags) return [];
    return Object.entries(plugin.topTags)
      .filter(([, count]) => count > 0)
      .sort((a, b) => b[1] - a[1]);
  }, [plugin?.topTags]);

  if (!plugin) return null;

  const displayName = locale === "en-US" && plugin.nameEn ? plugin.nameEn : plugin.name;
  const isYanked = plugin.status === "yanked" || plugin.healthStatus === "yanked";
  const isBroken = plugin.healthStatus === "broken";
  const health = getHealthInfo(plugin, t);
  const ratingDist = plugin.ratingDist ?? [0, 0, 0, 0, 0];
  const ratingTotal = Math.max(
    plugin.ratingCount ?? 0,
    ratingDist.reduce((acc, n) => acc + n, 0)
  );
  const activeStarPreview = hoverScore || draftScore;
  const canHotReload = Boolean(
    !isSkill &&
      !isTheme &&
      plugin.installed &&
      plugin.enabled &&
      (plugin.devUrl || plugin.devDir || !plugin.builtin)
  );
  const showAdminGovernance = Boolean(
    adminUnlocked &&
      plugin.trustTier === "community" &&
      !plugin.devUrl &&
      !plugin.devDir &&
      plugin.sourceId
  );

  const sizeDisplay =
    plugin.sizeLabel === "内置" || plugin.sizeLabel === "内置官方"
      ? t("rail.builtinTag")
      : plugin.sizeLabel || "—";

  const runtimeLabel = isSkill
    ? t("marketplace.detailRuntimeSkill")
    : isTheme
    ? t("marketplace.detailRuntimeTheme")
    : t("marketplace.detailRuntimeSandbox");

  const kindLabel = isSkill
    ? t("marketplace.skillBadge")
    : isTheme
    ? t("marketplace.themeBadge")
    : t("marketplace.pluginBadge");

  const backTargetLabel = sourceLabel || t("marketplace.navDiscover");

  return (
    <>
      <motion.div
        key={plugin.id}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
        className="w-full max-w-[840px] mx-auto pb-12 flex flex-col gap-6"
      >
        {/* Top Breadcrumb Back Bar */}
        <nav
          aria-label="Breadcrumb"
          className="flex items-center gap-1.5 text-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant min-w-0"
        >
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 -ml-1.5 px-1.5 py-1 rounded-lg hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors whitespace-nowrap shrink-0 font-medium"
          >
            <ChevronLeft className="w-4 h-4 shrink-0" />
            <span>
              {t("marketplace.detailBack")} {backTargetLabel}
            </span>
          </button>
          <span className="opacity-40 select-none shrink-0">/</span>
          <span className="text-light-on-surface dark:text-dark-on-surface font-medium truncate">
            {displayName}
          </span>
        </nav>

        {/* Hero Header */}
        <header className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="flex items-start gap-4 min-w-0 flex-1">
            <MarketplaceIcon plugin={plugin} size="lg" />

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <h1 className="text-[22px] leading-[28px] font-semibold tracking-[-0.02em] text-light-on-surface dark:text-dark-on-surface truncate">
                  {displayName}
                </h1>
                {plugin.trustTier === "official" ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-office-blue/10 dark:bg-dark-primary/18 text-office-blue dark:text-dark-primary text-[11px] font-medium whitespace-nowrap shrink-0">
                    <BadgeCheck className="w-3 h-3 shrink-0" />
                    <span>{t("marketplace.trustOfficial")}</span>
                  </span>
                ) : (
                  <span
                    className={`px-2 py-0.5 rounded-full border text-[11px] font-medium whitespace-nowrap shrink-0 ${
                      trustBadgeInfo(plugin.trustTier, t).cls
                    }`}
                  >
                    {trustBadgeInfo(plugin.trustTier, t).label}
                  </span>
                )}
              </div>

              <div className="mt-1 flex items-center gap-1.5 flex-wrap text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                <span>
                  {plugin.author?.url ? (
                    <a
                      href={plugin.author.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="hover:text-office-blue dark:hover:text-dark-primary hover:underline"
                    >
                      {plugin.author.name}
                    </a>
                  ) : (
                    plugin.author?.name || t("marketplace.trustCommunity")
                  )}
                </span>
                <span className="opacity-45">·</span>
                <span>{kindLabel}</span>
                <span className="opacity-45">·</span>
                <span>{getCategoryLabel(plugin.category, locale)}</span>
              </div>

              {(plugin.tagline?.trim() || plugin.description?.trim()) && (
                <p className="mt-2 text-[13.5px] leading-[20px] text-light-on-surface/85 dark:text-dark-on-surface/85 line-clamp-2">
                  {plugin.tagline?.trim() || plugin.description?.trim()}
                </p>
              )}
            </div>
          </div>

          {/* Right Hero Actions: Primary Capsule + Secondary `⋯` Menu */}
          <div className="flex items-center gap-2 shrink-0 sm:pt-1">
            {plugin.hasUpdate ? (
              <button
                type="button"
                disabled={isDownloading}
                onClick={(e) => onPrimaryAction(e, plugin)}
                className="h-9 px-5 rounded-full bg-office-blue text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:opacity-90 disabled:opacity-55 transition-opacity"
              >
                {isDownloading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <ArrowUpCircle className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>
                  {isDownloading
                    ? t("marketplace.downloadingBtn")
                    : `${t("marketplace.updateBtn")} v${plugin.latestVersion}`}
                </span>
              </button>
            ) : isSkill && plugin.installed && plugin.enabled ? (
              <button
                type="button"
                onClick={() => {
                  const first = drawerSkills[0];
                  trySkillInCopilot(
                    plugin,
                    first
                      ? {
                          skillId: first.skillId,
                          name: first.name,
                          description: first.description,
                        }
                      : undefined
                  );
                }}
                className="h-9 px-5 rounded-full bg-office-blue text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:opacity-90 transition-opacity"
              >
                <Sparkles className="w-3.5 h-3.5 shrink-0" />
                <span>{t("marketplace.trySkillBtn")}</span>
              </button>
            ) : isTheme && plugin.installed && plugin.enabled ? (
              <button
                type="button"
                onClick={(e) => onPrimaryAction(e, plugin)}
                className={`h-9 px-5 rounded-full text-[13px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                  isActiveTheme
                    ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 hover:bg-emerald-500/20"
                    : "bg-office-blue text-white hover:opacity-90"
                }`}
              >
                <span>
                  {isActiveTheme
                    ? t("marketplace.themeActiveBtn")
                    : t("marketplace.themeApplyBtn")}
                </span>
              </button>
            ) : !isSkill && !isTheme && plugin.installed && plugin.enabled ? (
              <button
                type="button"
                onClick={() =>
                  openPluginView(
                    plugin.id,
                    plugin.manifest?.contributes?.views?.[0]?.id,
                    undefined,
                    { title: displayName, icon: plugin.icon }
                  )
                }
                className="h-9 px-5 rounded-full bg-office-blue text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:opacity-90 transition-opacity"
              >
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                <span>{t("marketplace.openInWorkspace")}</span>
              </button>
            ) : !plugin.installed ? (
              <button
                type="button"
                disabled={isDownloading}
                onClick={(e) => onPrimaryAction(e, plugin)}
                className="h-9 px-5 rounded-full bg-office-blue text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:opacity-90 disabled:opacity-55 transition-opacity"
              >
                {isDownloading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                <span>
                  {isDownloading
                    ? t("marketplace.downloadingBtn")
                    : isSkill
                    ? t("marketplace.skillAddBtn")
                    : isTheme
                    ? t("marketplace.themeInstallBtn")
                    : t("marketplace.installPluginBtn")}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={(e) => onToggleEnabled(e, plugin)}
                className="h-9 px-5 rounded-full bg-office-blue text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:opacity-90 transition-opacity"
              >
                <span>{t("marketplace.enablePluginBtn")}</span>
              </button>
            )}

            {/* Overflow `⋯` Action Menu */}
            <div ref={moreMenuRef} className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={moreMenuOpen}
                aria-label={t("marketplace.detailMoreActions")}
                title={t("marketplace.detailMoreActions")}
                onClick={() => setMoreMenuOpen((v) => !v)}
                className="w-9 h-9 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low flex items-center justify-center transition-colors shrink-0"
              >
                <MoreHorizontal className="w-4 h-4" />
              </button>

              {moreMenuOpen && (
                <div
                  role="menu"
                  style={{ backgroundColor: "var(--uo-bg-surface)" }}
                  className="absolute left-0 sm:left-auto sm:right-0 mt-1.5 w-52 py-1.5 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant shadow-xl z-30 flex flex-col"
                >
                  {canHotReload && (
                    <button
                      type="button"
                      role="menuitem"
                      disabled={reloadingId === plugin.id}
                      onClick={() => {
                        setMoreMenuOpen(false);
                        onReloadPlugin(plugin);
                      }}
                      className="w-full px-3 py-2 text-left text-[12.5px] text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low flex items-center gap-2 disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 shrink-0 ${
                          reloadingId === plugin.id ? "animate-spin" : ""
                        }`}
                      />
                      <span>{t("marketplace.hotReloadBtn")}</span>
                    </button>
                  )}

                  {isActiveTheme && onCustomizeAppearance && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        onCustomizeAppearance();
                      }}
                      className="w-full px-3 py-2 text-left text-[12.5px] text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low flex items-center gap-2"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                      <span>{t("marketplace.customizeAppearanceBtn")}</span>
                    </button>
                  )}

                  {isActiveTheme && onResetTheme && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setMoreMenuOpen(false);
                        onResetTheme();
                      }}
                      className="w-full px-3 py-2 text-left text-[12.5px] text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low flex items-center gap-2"
                    >
                      <RotateCcw className="w-3.5 h-3.5 shrink-0" />
                      <span>{t("settings.appearance.customThemeResetBtn")}</span>
                    </button>
                  )}

                  {plugin.installed && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={(e) => {
                        setMoreMenuOpen(false);
                        onToggleEnabled(e, plugin);
                      }}
                      className="w-full px-3 py-2 text-left text-[12.5px] text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low flex items-center gap-2"
                    >
                      <Power className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {plugin.enabled
                          ? t("marketplace.disablePluginBtn")
                          : t("marketplace.enablePluginBtn")}
                      </span>
                    </button>
                  )}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => void handleCopyPluginId()}
                    className="w-full px-3 py-2 text-left text-[12.5px] text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low flex items-center gap-2"
                  >
                    <Copy className="w-3.5 h-3.5 shrink-0" />
                    <span>{t("marketplace.detailCopyId")}</span>
                  </button>

                  {plugin.repoUrl && (
                    <a
                      href={plugin.repoUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      role="menuitem"
                      onClick={() => setMoreMenuOpen(false)}
                      className="w-full px-3 py-2 text-left text-[12.5px] text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low flex items-center gap-2"
                    >
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      <span>{t("marketplace.sourceRepoLink")}</span>
                    </a>
                  )}

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreMenuOpen(false);
                      setReportOpen(true);
                    }}
                    className="w-full px-3 py-2 text-left text-[12.5px] text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low flex items-center gap-2"
                  >
                    <Flag className="w-3.5 h-3.5 shrink-0" />
                    <span>{t("marketplace.reportBtn")}</span>
                  </button>

                  {plugin.installed && (
                    <>
                      <div className="my-1 mx-2 h-px bg-light-outline-variant/75 dark:bg-dark-outline-variant/75" />
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setMoreMenuOpen(false);
                          onUninstall(plugin, false);
                        }}
                        className="w-full px-3 py-2 text-left text-[12.5px] text-red-600 dark:text-red-400 hover:bg-red-500/10 flex items-center gap-2"
                      >
                        <Trash2 className="w-3.5 h-3.5 shrink-0" />
                        <span>{t("marketplace.uninstallBtn")}</span>
                      </button>
                      {!plugin.builtin && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setMoreMenuOpen(false);
                            onUninstall(plugin, true);
                          }}
                          className="w-full px-3 py-2 text-left text-[12px] text-red-600/85 dark:text-red-400/85 hover:bg-red-500/10 flex items-center gap-2"
                        >
                          <Trash2 className="w-3.5 h-3.5 shrink-0 opacity-75" />
                          <span>{t("marketplace.uninstallPurgeBtn")}</span>
                        </button>
                      )}
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </header>

        {/* Alert Banner (Yanked / Broken / LoadError) */}
        {(isYanked || isBroken || plugin.loadError) && (
          <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/25 text-[12.5px] text-red-700 dark:text-red-300 flex flex-col gap-1.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-center gap-1.5 font-semibold min-w-0">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span className="truncate">
                  {isYanked
                    ? t("marketplace.yankedAlertTitle")
                    : plugin.loadError
                    ? t("marketplace.loadErrorTitle")
                    : t("marketplace.brokenBadge")}
                </span>
              </div>
              {plugin.installed && (
                <button
                  type="button"
                  onClick={() => onUninstall(plugin, false)}
                  className="px-2.5 py-0.5 rounded-full bg-red-600 text-white text-[11px] font-medium whitespace-nowrap shrink-0 hover:bg-red-700"
                >
                  {isEn ? "Uninstall" : "一键卸载"}
                </button>
              )}
            </div>
            <p className="text-[12px] leading-[18px] opacity-90 break-words">
              {isYanked
                ? t("marketplace.yankedAlertDesc", {
                    reason:
                      plugin.yankedReason ||
                      (isEn ? "No reason provided" : "维护者已标记下架"),
                  })
                : plugin.loadError ||
                  (isEn
                    ? "Multiple users reported issues with this item."
                    : "近期收到较多用户异常反馈，请谨慎使用。")}
            </p>
          </div>
        )}

        {/* 4-Column Minimal Metadata Hairline Strip */}
        <section className="py-3.5 border-y border-light-outline-variant/75 dark:border-dark-outline-variant/75 grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="min-w-0">
            <div className="text-[11px] text-light-on-surface-variant/80 dark:text-dark-on-surface-variant/80">
              {t("marketplace.detailMetaVersion")}
            </div>
            <div className="mt-0.5 text-[13.5px] font-semibold font-mono text-light-on-surface dark:text-dark-on-surface tabular-nums truncate">
              v{plugin.version}
            </div>
            {(plugin.license || plugin.minHostVersion) && (
              <div className="mt-0.5 text-[11px] text-light-on-surface-variant/75 dark:text-dark-on-surface-variant/75 truncate">
                {plugin.license || `Host >= v${plugin.minHostVersion}`}
              </div>
            )}
          </div>

          <div className="min-w-0">
            <div className="text-[11px] text-light-on-surface-variant/80 dark:text-dark-on-surface-variant/80">
              {t("marketplace.detailMetaUpdatedSize")}
            </div>
            <div className="mt-0.5 text-[13.5px] font-semibold text-light-on-surface dark:text-dark-on-surface tabular-nums truncate">
              {plugin.releasedAt ? plugin.releasedAt.slice(0, 10) : sizeDisplay}
            </div>
            <div className="mt-0.5 text-[11px] text-light-on-surface-variant/75 dark:text-dark-on-surface-variant/75 truncate">
              {plugin.releasedAt ? sizeDisplay : plugin.platforms.map((pl) => PLATFORM_LABELS[pl] ?? pl).join(" / ")}
            </div>
          </div>

          <div className="min-w-0">
            <div className="text-[11px] text-light-on-surface-variant/80 dark:text-dark-on-surface-variant/80">
              {t("marketplace.detailMetaStats")}
            </div>
            <div className="mt-0.5 text-[13.5px] font-semibold text-light-on-surface dark:text-dark-on-surface tabular-nums flex items-center gap-2 truncate">
              <span>{formatCompactCount(plugin.downloads)}</span>
              {plugin.ratingAvg != null && plugin.ratingCount > 0 && (
                <span className="inline-flex items-center gap-0.5 text-[12.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  <Star className="w-3 h-3 fill-amber-400 text-amber-400 shrink-0" />
                  <span>{plugin.ratingAvg.toFixed(1)}</span>
                </span>
              )}
            </div>
            <div className="mt-0.5 text-[11px] text-light-on-surface-variant/75 dark:text-dark-on-surface-variant/75 truncate">
              {plugin.ratingCount > 0
                ? t("marketplace.metricRatingCount", { count: plugin.ratingCount })
                : t("marketplace.noRatingYet")}
            </div>
          </div>

          <div className="min-w-0">
            <div className="text-[11px] text-light-on-surface-variant/80 dark:text-dark-on-surface-variant/80">
              {t("marketplace.detailMetaRuntime")}
            </div>
            <div className="mt-0.5 text-[13.5px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
              {runtimeLabel}
            </div>
            <div className={`mt-0.5 text-[11px] inline-flex items-center gap-1 truncate ${health.textClass}`}>
              <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${health.dotClass}`} />
              <span className="truncate">{health.label}</span>
            </div>
          </div>
        </section>

        {/* Clean Underline Sub-Navigation */}
        <div className="flex items-center gap-6 border-b border-light-outline-variant/75 dark:border-dark-outline-variant/75 -mt-2">
          {(
            [
              { id: "overview", label: t("marketplace.tabOverview") },
              {
                id: "reviews",
                label:
                  plugin.ratingCount > 0
                    ? `${t("marketplace.tabReviews")} (${plugin.ratingCount})`
                    : t("marketplace.tabReviews"),
              },
              { id: "changelog", label: t("marketplace.tabChangelog") },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`pb-2.5 text-[13px] whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                  active
                    ? "border-light-on-surface dark:border-dark-on-surface text-light-on-surface dark:text-dark-on-surface font-semibold"
                    : "border-transparent text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        {/* Tab Body */}
        {activeTab === "overview" && (
          <div className="flex flex-col gap-6">
            {/* Theme Palette Preview */}
            {isTheme && themeSwatches.length >= 2 && (
              <div className="p-4 rounded-2xl bg-light-surface-container-low/75 dark:bg-dark-surface-container-low/75 border border-light-outline-variant/75 dark:border-dark-outline-variant/75 flex flex-col gap-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[12.5px] font-semibold text-light-on-surface dark:text-dark-on-surface inline-flex items-center gap-1.5">
                    <Palette className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0" />
                    <span>{isEn ? "Theme Palette Preview" : "主题色板预览"}</span>
                  </span>
                  <span className="text-[11px] font-mono tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {themeSwatches.length} {isEn ? "colors" : "色"}
                  </span>
                </div>

                <div
                  className="h-12 w-full rounded-xl overflow-hidden flex border border-black/10 dark:border-white/15"
                  role="img"
                  aria-label={isEn ? "Theme Palette Preview" : "主题色板预览"}
                >
                  {themeSwatches.map((color, idx) => (
                    <div
                      key={`${plugin.id}-ribbon-${idx}`}
                      title={color}
                      className="flex-1 h-full"
                      style={{ backgroundColor: color }}
                    />
                  ))}
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {themeSwatches.map((color, idx) => (
                    <div
                      key={`${plugin.id}-swatch-chip-${idx}`}
                      title={color}
                      className="px-2 py-1 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant/75 dark:border-dark-outline-variant/75 inline-flex items-center gap-1.5"
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0 ring-1 ring-black/15 dark:ring-white/20"
                        style={{ backgroundColor: color }}
                      />
                      <span className="font-mono text-[10.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant uppercase">
                        {color}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Description & Tags */}
            <section className="flex flex-col gap-2.5">
              <p className="text-[13.5px] leading-[22px] text-light-on-surface/90 dark:text-dark-on-surface/90 whitespace-pre-line">
                {plugin.description || plugin.tagline}
              </p>

              {(plugin.tags?.length ?? 0) > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                  {(plugin.tags ?? []).slice(0, 8).map((tag) => (
                    <span
                      key={tag}
                      className="px-2.5 py-0.5 rounded-full bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/70 dark:border-dark-outline-variant/70 text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              )}

              {plugin.devDir && (
                <div className="px-3 py-2 rounded-xl bg-emerald-500/[0.08] dark:bg-emerald-400/12 border border-emerald-500/25 font-mono text-[11.5px] text-emerald-800 dark:text-emerald-300 break-all">
                  Local Dev Dir: {plugin.devDir}
                </div>
              )}

              {plugin.devUrl && (
                <div className="px-3 py-2 rounded-xl bg-office-blue/[0.06] dark:bg-dark-primary/15 border border-office-blue/25 font-mono text-[11.5px] text-office-blue dark:text-dark-primary break-all">
                  Dev URL: {plugin.devUrl}
                </div>
              )}
            </section>

            {/* Screenshots Strip */}
            {plugin.screenshots && plugin.screenshots.length > 0 && (
              <section className="flex flex-col gap-2.5">
                <h2 className="text-[13.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                  {t("marketplace.screenshotsTitle")}
                </h2>
                <div className="flex gap-3 overflow-x-auto pb-1">
                  {plugin.screenshots.map((shot, idx) => (
                    <a
                      key={shot}
                      href={shot}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 w-64 h-40 rounded-xl overflow-hidden border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low"
                    >
                      <img
                        src={shot}
                        alt={`${displayName} ${idx + 1}`}
                        loading="lazy"
                        className="w-full h-full object-cover"
                      />
                    </a>
                  ))}
                </div>
              </section>
            )}

            {/* Plain-Language "What happens when installed" Permissions Card */}
            <section className="p-4 sm:p-5 rounded-2xl bg-light-surface-container-low/70 dark:bg-dark-surface-container-low/65 border border-light-outline-variant/75 dark:border-dark-outline-variant/75 flex flex-col gap-3.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 className="text-[14px] font-semibold text-light-on-surface dark:text-dark-on-surface flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                    <span>{t("marketplace.detailWhatHappensTitle")}</span>
                  </h2>
                  <p className="mt-0.5 text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {t("marketplace.detailManifestAutoNote")}
                  </p>
                </div>

                {plugin.permissions.length > 0 && (
                  <button
                    type="button"
                    aria-pressed={showTechCodes}
                    onClick={() => setShowTechCodes((v) => !v)}
                    className={`h-7 px-2.5 rounded-full border text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                      showTechCodes
                        ? "bg-office-blue/10 dark:bg-dark-primary/20 border-office-blue/40 text-office-blue dark:text-dark-primary font-medium"
                        : "bg-light-surface dark:bg-dark-surface border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/60"
                    }`}
                  >
                    <Code2 className="w-3 h-3" />
                    <span>{t("marketplace.techCodesBtn")}</span>
                  </button>
                )}
              </div>

              {isSkill && (
                <div className="px-3.5 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-[12px] text-emerald-800 dark:text-emerald-200 flex flex-col gap-0.5">
                  <span className="font-semibold">
                    {isEn
                      ? "Pure Markdown Skill · Zero Executable Code"
                      : "纯 Markdown 技能规范 · 零可执行代码"}
                  </span>
                  <span className="leading-[18px] opacity-90">
                    {isEn
                      ? "This package only contains prompt guidelines injected into AI Copilot when enabled. It cannot run JS, access local files, or make network calls."
                      : "该技能包仅包含向 AI 助手注入的提示词规范文本，不含任何可执行脚本，无法读写本地文件或发起网络请求。"}
                  </span>
                </div>
              )}

              {isTheme && (
                <div className="px-3.5 py-2.5 rounded-xl bg-emerald-500/10 border border-emerald-500/20 text-[12px] text-emerald-800 dark:text-emerald-200 flex flex-col gap-0.5">
                  <span className="font-semibold">
                    {t("marketplace.detailZeroCodeThemeTitle")}
                  </span>
                  <span className="leading-[18px] opacity-90">
                    {t("marketplace.detailZeroCodeThemeDesc")}
                  </span>
                </div>
              )}

              {plugin.permissions.length === 0 ? (
                !isSkill &&
                !isTheme && (
                  <div className="px-3 py-2.5 rounded-xl bg-light-surface dark:bg-dark-surface border border-light-outline-variant/60 dark:border-dark-outline-variant/60 text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {t("marketplace.noExtraPermissions")}
                  </div>
                )
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {plugin.permissions.map((perm) => {
                    const info = describePermission(perm, locale);
                    return (
                      <div
                        key={perm}
                        className="px-3 py-2.5 rounded-xl bg-light-surface dark:bg-dark-surface border border-light-outline-variant/70 dark:border-dark-outline-variant/70 flex items-start gap-2.5"
                      >
                        <span
                          className={`mt-0.5 px-1.5 py-0.5 rounded border text-[10px] font-medium whitespace-nowrap shrink-0 ${getPermissionBadgeClasses(
                            info
                          )}`}
                        >
                          {info.riskLabel}
                        </span>
                        <div className="min-w-0 flex-1 flex flex-col gap-0.5">
                          <div className="flex items-center flex-wrap gap-1.5">
                            <span className="text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface">
                              {info.title}
                            </span>
                            {showTechCodes && (
                              <code className="px-1 py-0.2 rounded bg-light-surface-container dark:bg-dark-surface-container font-mono text-[10px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                {info.raw}
                              </code>
                            )}
                          </div>
                          <p className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant leading-relaxed">
                            {info.detail}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Compact Technical Identity Footer */}
              <div className="pt-2.5 border-t border-light-outline-variant/60 dark:border-dark-outline-variant/60 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                <span className="inline-flex items-center gap-1.5 min-w-0">
                  <span className="opacity-70">ID:</span>
                  <code className="font-mono text-light-on-surface/85 dark:text-dark-on-surface/85 truncate">
                    {plugin.id}
                  </code>
                </span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="opacity-70">{isEn ? "Platforms:" : "平台:"}</span>
                  <span>
                    {plugin.platforms
                      .map((pl) => PLATFORM_LABELS[pl] ?? pl)
                      .join(" / ")}
                  </span>
                </span>
                {plugin.sha256 && (
                  <span className="inline-flex items-center gap-1.5 min-w-0">
                    <span className="opacity-70">SHA-256:</span>
                    <code className="font-mono text-[10.5px] truncate max-w-[180px]" title={plugin.sha256}>
                      {plugin.sha256.slice(0, 16)}…
                    </code>
                  </span>
                )}
              </div>
            </section>

            {/* Mounted Skills + Independent Toggle + SKILL.md Preview */}
            {drawerSkills.length > 0 && (
              <section className="flex flex-col gap-2.5">
                <h2 className="text-[14px] font-semibold text-light-on-surface dark:text-dark-on-surface flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-office-blue dark:text-dark-primary shrink-0" />
                  <span>
                    {t("marketplace.mountedSkillsTitle", {
                      count: drawerSkills.length,
                    })}
                  </span>
                </h2>

                <div className="flex flex-col gap-2.5">
                  {drawerSkills.map((skill, idx) => {
                    const skillEnabled = !disabledSkillKeys.includes(
                      `${plugin.id}:${skill.skillId}`
                    );
                    const rawContent =
                      skill.content ||
                      pluginRuntime.getSkillAny(plugin.id, skill.skillId)?.content ||
                      "";
                    const isExpanded =
                      expandedSkillIds[skill.skillId] ?? (isSkill && idx === 0);

                    return (
                      <div
                        key={skill.skillId}
                        className="rounded-xl bg-light-surface-container-low/75 dark:bg-dark-surface-container-low/75 border border-light-outline-variant/75 dark:border-dark-outline-variant/75 overflow-hidden"
                      >
                        <div className="p-3.5 flex flex-col gap-2">
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="text-[13px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                                {skill.name}
                              </div>
                              {skill.description && (
                                <p className="mt-0.5 text-[12px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                  {skill.description}
                                </p>
                              )}
                            </div>

                            {plugin.installed && (
                              <button
                                type="button"
                                role="switch"
                                aria-checked={skillEnabled}
                                aria-label={t("marketplace.skillToggleLabel")}
                                onClick={() =>
                                  void toggleSkillEnabled(plugin.id, skill.skillId)
                                }
                                className={`relative inline-flex h-5 w-9 shrink-0 rounded-full border-2 border-transparent transition-colors cursor-pointer ${
                                  skillEnabled
                                    ? "bg-office-blue"
                                    : "bg-light-outline/40 dark:bg-dark-outline/50"
                                }`}
                              >
                                <span
                                  className={`pointer-events-none inline-block h-4 w-4 rounded-full bg-white shadow transform transition-transform ${
                                    skillEnabled ? "translate-x-4" : "translate-x-0"
                                  }`}
                                />
                              </button>
                            )}
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            {rawContent ? (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedSkillIds((prev) => ({
                                    ...prev,
                                    [skill.skillId]: !isExpanded,
                                  }))
                                }
                                className="text-[11.5px] font-medium text-office-blue dark:text-dark-primary inline-flex items-center gap-1 hover:underline"
                              >
                                {isExpanded ? (
                                  <ChevronUp className="w-3.5 h-3.5" />
                                ) : (
                                  <ChevronDown className="w-3.5 h-3.5" />
                                )}
                                <span>{t("marketplace.skillPreviewTitle")}</span>
                              </button>
                            ) : (
                              <span className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                {plugin.installed
                                  ? skillEnabled
                                    ? isEn
                                      ? "Active in Copilot"
                                      : "已在 AI 助手生效"
                                    : t("common.disabled")
                                  : isEn
                                  ? "Add to inspect SKILL.md"
                                  : "添加后可预览完整 SKILL.md"}
                              </span>
                            )}

                            {plugin.installed && plugin.enabled && skillEnabled && (
                              <button
                                type="button"
                                onClick={() =>
                                  trySkillInCopilot(plugin, {
                                    skillId: skill.skillId,
                                    name: skill.name,
                                    description: skill.description,
                                  })
                                }
                                className="px-2.5 py-0.5 rounded-full bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary text-[11px] font-medium inline-flex items-center gap-1 hover:bg-office-blue/20 whitespace-nowrap shrink-0"
                              >
                                <Sparkles className="w-2.5 h-2.5" />
                                <span>{isEn ? "Try" : "试玩"}</span>
                              </button>
                            )}
                          </div>
                        </div>

                        {isExpanded && rawContent && (
                          <pre className="px-3.5 py-3 border-t border-light-outline-variant/70 dark:border-dark-outline-variant/70 bg-light-surface dark:bg-dark-surface font-mono text-[11.5px] leading-[18px] text-light-on-surface/85 dark:text-dark-on-surface/85 whitespace-pre-wrap break-words max-h-72 overflow-y-auto">
                            {rawContent}
                          </pre>
                        )}
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Registered AI Tools */}
            {drawerTools.length > 0 && (
              <section className="flex flex-col gap-2">
                <h2 className="text-[14px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                  {t("marketplace.registeredToolsTitle", {
                    count: drawerTools.length,
                  })}
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {drawerTools.map((toolEntry) => (
                    <div
                      key={toolEntry.fullName}
                      className="px-3 py-2 rounded-xl bg-light-surface-container-low/75 dark:bg-dark-surface-container-low/75 border border-light-outline-variant/75 dark:border-dark-outline-variant/75 flex items-center justify-between gap-2"
                    >
                      <span className="flex items-center gap-1.5 font-mono text-[11.5px] truncate">
                        <Wrench className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0" />
                        <span className="truncate">{toolEntry.tool.name}</span>
                      </span>
                      <span className="text-[10.5px] font-mono px-1.5 py-0.5 rounded bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                        {toolEntry.tool.riskLevel}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* External Links */}
            {(plugin.repoUrl || plugin.issuesUrl) && (
              <div className="flex items-center gap-5 text-[12.5px]">
                {plugin.repoUrl && (
                  <a
                    href={plugin.repoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-office-blue dark:text-dark-primary inline-flex items-center gap-1 hover:underline"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>{t("marketplace.sourceRepoLink")}</span>
                  </a>
                )}
                {plugin.issuesUrl && (
                  <a
                    href={plugin.issuesUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-light-on-surface-variant dark:text-dark-on-surface-variant inline-flex items-center gap-1 hover:underline"
                  >
                    <span>{t("marketplace.reportIssueLink")}</span>
                  </a>
                )}
              </div>
            )}
          </div>
        )}

        {activeTab === "reviews" && (
          <div className="flex flex-col gap-5">
            {/* Rating Summary Card */}
            <div className="p-5 rounded-2xl bg-light-surface-container-low/75 dark:bg-dark-surface-container-low/75 border border-light-outline-variant/75 dark:border-dark-outline-variant/75 flex flex-col sm:flex-row sm:items-center gap-6">
              <div className="flex flex-col items-center shrink-0 min-w-[96px]">
                <div className="text-[34px] leading-[38px] font-bold text-light-on-surface dark:text-dark-on-surface tabular-nums">
                  {plugin.ratingAvg != null && plugin.ratingCount > 0
                    ? plugin.ratingAvg.toFixed(1)
                    : "—"}
                </div>
                <div className="mt-1.5 flex items-center gap-0.5">
                  {[1, 2, 3, 4, 5].map((n) => (
                    <Star
                      key={n}
                      className={`w-3.5 h-3.5 ${
                        plugin.ratingAvg != null &&
                        plugin.ratingCount > 0 &&
                        n <= Math.round(plugin.ratingAvg)
                          ? "fill-amber-400 text-amber-400"
                          : "text-light-outline/40 dark:text-dark-outline/40"
                      }`}
                    />
                  ))}
                </div>
                <div className="mt-1 text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
                  {t("marketplace.metricRatingCount", {
                    count: plugin.ratingCount,
                  })}
                </div>
              </div>

              <div className="flex-1 flex flex-col gap-1.5 min-w-0">
                {[5, 4, 3, 2, 1].map((star) => {
                  const count = ratingDist[star - 1] ?? 0;
                  const pct = ratingTotal > 0 ? (count / ratingTotal) * 100 : 0;
                  return (
                    <div
                      key={star}
                      className="flex items-center gap-2.5 text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    >
                      <span className="w-3 text-right tabular-nums shrink-0">
                        {star}
                      </span>
                      <div className="flex-1 h-1.5 rounded-full bg-light-outline-variant dark:bg-dark-outline-variant overflow-hidden">
                        <div
                          className="h-full rounded-full bg-amber-400 transition-all"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                      <span className="w-7 text-right tabular-nums shrink-0 opacity-75">
                        {count}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Top Experience Tags */}
            {topTagEntries.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {topTagEntries.map(([tagId, count]) => {
                  const opt = RATING_TAG_OPTIONS.find((o) => o.id === tagId);
                  const label = opt ? (isEn ? opt.en : opt.zh) : tagId;
                  return (
                    <span
                      key={tagId}
                      className="px-3 py-1 rounded-full bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant/80 text-[12px] text-light-on-surface/85 dark:text-dark-on-surface/85 inline-flex items-center gap-1.5"
                    >
                      <span>{label}</span>
                      <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
                        {count}
                      </span>
                    </span>
                  );
                })}
              </div>
            )}

            {/* Interactive My Rating Card */}
            <div className="p-5 rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-outline-variant/80 dark:border-dark-outline-variant/80 flex flex-col gap-3.5">
              <div>
                <h3 className="text-[14px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                  {t("marketplace.myRatingTitle")}
                </h3>
                <p className="mt-0.5 text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {plugin.installed
                    ? t("marketplace.myRatingInstalledHint")
                    : t("marketplace.myRatingInstallFirstHint")}
                </p>
              </div>

              {plugin.installed && (
                <>
                  <div
                    className="flex items-center gap-1.5"
                    onMouseLeave={() => setHoverScore(0)}
                  >
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onMouseEnter={() => setHoverScore(star)}
                        onClick={() => setDraftScore(star)}
                        aria-label={`${star} star`}
                        className="p-0.5 transition-transform hover:scale-110"
                      >
                        <Star
                          className={`w-6 h-6 transition-colors ${
                            star <= activeStarPreview
                              ? "fill-amber-400 text-amber-400"
                              : "text-light-outline/45 dark:text-dark-outline/45"
                          }`}
                        />
                      </button>
                    ))}
                    {draftScore > 0 && (
                      <span className="ml-1.5 text-[12.5px] font-medium text-light-on-surface-variant tabular-nums">
                        {draftScore}.0
                      </span>
                    )}
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {RATING_TAG_OPTIONS.map((opt) => {
                      const selected = draftTags.includes(opt.id);
                      const disabledAdd = !selected && draftTags.length >= 3;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          disabled={disabledAdd}
                          onClick={() => handleToggleTag(opt.id)}
                          className={`px-3 py-1 rounded-full border text-[12px] transition-colors disabled:opacity-40 ${
                            selected
                              ? "bg-office-blue/10 dark:bg-dark-primary/20 border-office-blue text-office-blue dark:text-dark-primary font-medium"
                              : "border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/60"
                          }`}
                        >
                          {isEn ? opt.en : opt.zh}
                        </button>
                      );
                    })}
                  </div>

                  <button
                    type="button"
                    disabled={draftScore < 1 || submittingRating}
                    onClick={() => void handleSubmitRating()}
                    className="h-8 px-4 rounded-full bg-office-blue text-white text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5 self-start hover:opacity-90 disabled:opacity-45"
                  >
                    {submittingRating && (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    )}
                    <span>
                      {plugin.myRating
                        ? t("marketplace.updateRatingBtn")
                        : t("marketplace.submitRatingBtn")}
                    </span>
                  </button>
                </>
              )}
            </div>

            {/* Direct Issue Report Strip */}
            <div className="px-4 py-3 rounded-xl border border-light-outline-variant/75 dark:border-dark-outline-variant/75 flex items-center justify-between gap-3">
              <span className="text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {isEn
                  ? "Encountered a bug, layout issue, or suspicious behavior?"
                  : "遇到加载异常、界面错乱或可疑行为？"}
              </span>
              <button
                type="button"
                onClick={() => setReportOpen(true)}
                className="h-8 px-3 rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface hover:border-red-500/45 hover:text-red-600 dark:hover:text-red-400 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <Flag className="w-3.5 h-3.5 shrink-0" />
                <span>{t("marketplace.reportBtn")}</span>
              </button>
            </div>
          </div>
        )}

        {activeTab === "changelog" && (
          <div className="flex flex-col gap-4">
            <div className="p-4 rounded-2xl bg-light-surface-container-low/75 dark:bg-dark-surface-container-low/75 border border-light-outline-variant/75 dark:border-dark-outline-variant/75 grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px]">
              <div>
                <div className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {isEn ? "Current Version" : "当前版本"}
                </div>
                <div className="mt-0.5 font-mono font-medium text-light-on-surface dark:text-dark-on-surface">
                  v{plugin.version}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {isEn ? "Released" : "发布日期"}
                </div>
                <div className="mt-0.5 text-light-on-surface dark:text-dark-on-surface tabular-nums">
                  {plugin.releasedAt ? plugin.releasedAt.slice(0, 10) : "—"}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {isEn ? "Min Host Version" : "最低宿主版本"}
                </div>
                <div className="mt-0.5 font-mono text-light-on-surface dark:text-dark-on-surface">
                  {plugin.minHostVersion ? `v${plugin.minHostVersion}` : "—"}
                </div>
              </div>
              <div>
                <div className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {isEn ? "License" : "开源协议"}
                </div>
                <div className="mt-0.5 font-mono text-light-on-surface dark:text-dark-on-surface">
                  {plugin.license || "—"}
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <h2 className="text-[13.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                {t("marketplace.changelogTitle")}
              </h2>
              <div className="p-4 rounded-2xl bg-light-surface-container-low/70 dark:bg-dark-surface-container-low/70 border border-light-outline-variant/75 dark:border-dark-outline-variant/75 text-[13px] leading-[21px] text-light-on-surface/85 dark:text-dark-on-surface/85 whitespace-pre-line">
                {plugin.changelog?.trim() ||
                  (isEn
                    ? "No release notes provided for this version."
                    : "当前版本暂未附带更新说明。")}
              </div>
            </div>
          </div>
        )}

        {/* Inline Admin Governance Zone (remote community plugins only) */}
        {showAdminGovernance && (
          <section className="p-4 rounded-2xl border border-dashed border-red-500/45 bg-red-500/[0.05] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <h3 className="text-[13px] font-semibold text-red-700 dark:text-red-300">
                  {t("marketplace.gov.adminZoneTitle")}
                </h3>
                <p className="mt-0.5 text-[11.5px] leading-[17px] text-red-700/85 dark:text-red-300/85">
                  {t("marketplace.gov.adminZoneDesc")}
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isYanked ? (
                <button
                  type="button"
                  disabled={moderatingAction !== null}
                  onClick={() => void handleAdminRestore()}
                  className="h-8 px-3.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[12px] font-medium inline-flex items-center gap-1.5 hover:bg-emerald-500/20 disabled:opacity-50 whitespace-nowrap"
                >
                  {moderatingAction === "restore" ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <RotateCcw className="w-3.5 h-3.5" />
                  )}
                  <span>{t("marketplace.gov.adminRestoreBtn")}</span>
                </button>
              ) : (
                <button
                  type="button"
                  disabled={moderatingAction !== null}
                  onClick={() => {
                    setRejectReason("");
                    setRejectOpen(true);
                  }}
                  className="h-8 px-3.5 rounded-full border border-amber-500/45 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-[12px] font-medium inline-flex items-center gap-1.5 hover:bg-amber-500/20 disabled:opacity-50 whitespace-nowrap"
                >
                  <AlertCircle className="w-3.5 h-3.5" />
                  <span>{t("marketplace.gov.adminRejectBtn")}</span>
                </button>
              )}
              <button
                type="button"
                disabled={moderatingAction !== null}
                onClick={() => {
                  setDeleteConfirmText("");
                  setDeleteOpen(true);
                }}
                className="h-8 px-3.5 rounded-full border border-red-500/45 bg-red-500/10 text-red-700 dark:text-red-300 text-[12px] font-medium inline-flex items-center gap-1.5 hover:bg-red-500/20 disabled:opacity-50 whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>{t("marketplace.gov.adminDeleteBtn")}</span>
              </button>
            </div>
          </section>
        )}

        {/* Bottom "More like this" Recommendations */}
        {relatedPlugins.length > 0 && onSelectRelated && (
          <section className="pt-5 border-t border-light-outline-variant/75 dark:border-dark-outline-variant/75 flex flex-col gap-3">
            <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-light-on-surface dark:text-dark-on-surface">
              {t("marketplace.detailMoreLikeThis")}
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-1.5">
              {relatedPlugins.slice(0, 4).map((item) => (
                <PluginCard
                  key={item.id}
                  plugin={item}
                  isDownloading={downloadingPluginId === item.id}
                  onSelect={onSelectRelated}
                  onPrimaryAction={onPrimaryAction}
                />
              ))}
            </div>
          </section>
        )}
      </motion.div>

      {/* Report Issue Modal */}
      {reportOpen && (
        <div
          onClick={() => setReportOpen(false)}
          className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center px-4"
        >
          <form
            onSubmit={(e) => void handleSubmitReport(e)}
            onClick={(e) => e.stopPropagation()}
            style={{ backgroundColor: "var(--uo-bg-surface)" }}
            className="w-full max-w-sm p-5 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant shadow-xl flex flex-col gap-3.5"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[15px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                {t("marketplace.reportModalTitle")}
              </h3>
              <button
                type="button"
                onClick={() => setReportOpen(false)}
                className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-col gap-1.5">
              <span className="text-[12px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {t("marketplace.reportReasonLabel")}
              </span>
              <div className="flex flex-col gap-1">
                {REPORT_REASON_OPTIONS.map((opt) => {
                  const active = reportReason === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setReportReason(opt.id)}
                      className={`px-3 py-2 rounded-lg border text-left text-[12.5px] transition-colors ${
                        active
                          ? "border-office-blue bg-office-blue/[0.08] dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary font-medium"
                          : "border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface hover:border-office-blue/50"
                      }`}
                    >
                      {isEn ? opt.en : opt.zh}
                    </button>
                  );
                })}
              </div>
            </div>

            <textarea
              rows={3}
              maxLength={300}
              value={reportDetail}
              onChange={(e) => setReportDetail(e.target.value)}
              placeholder={t("marketplace.reportDetailPlaceholder")}
              className="w-full p-2.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue resize-none"
            />

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setReportOpen(false)}
                className="h-8 px-3.5 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px]"
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                disabled={submittingReport}
                className="h-8 px-4 rounded-lg bg-red-600 text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 hover:bg-red-700 disabled:opacity-50"
              >
                {submittingReport && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>{t("marketplace.reportSubmitBtn")}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Admin Reject / Request Changes Modal */}
      {rejectOpen && (
        <div
          onClick={() => {
            if (moderatingAction === null) setRejectOpen(false);
          }}
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center px-4"
        >
          <form
            onSubmit={(e) => void handleAdminRejectSubmit(e)}
            onClick={(e) => e.stopPropagation()}
            style={{ backgroundColor: "var(--uo-bg-surface)" }}
            className="w-full max-w-md p-5 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant shadow-xl flex flex-col gap-3.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-[15px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                  {t("marketplace.gov.rejectModalTitle", { name: displayName })}
                </h3>
                <p className="mt-1 text-[12px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {t("marketplace.gov.rejectModalDesc")}
                </p>
              </div>
              <button
                type="button"
                disabled={moderatingAction !== null}
                onClick={() => setRejectOpen(false)}
                aria-label={t("common.close")}
                className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-light-surface-container dark:hover:bg-dark-surface-container shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {rejectPresets.map((preset) => {
                const selected = rejectReason.includes(preset);
                return (
                  <button
                    key={preset}
                    type="button"
                    onClick={() => handleToggleRejectPreset(preset)}
                    className={`px-2.5 py-1 rounded-full border text-[11.5px] transition-colors ${
                      selected
                        ? "border-amber-500/60 bg-amber-500/15 text-amber-800 dark:text-amber-300 font-medium"
                        : "border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-amber-500/50"
                    }`}
                  >
                    {preset}
                  </button>
                );
              })}
            </div>

            <textarea
              rows={4}
              maxLength={600}
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              placeholder={t("marketplace.gov.rejectReasonPlaceholder")}
              className="w-full p-2.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] leading-[19px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-amber-500 resize-y"
            />

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={moderatingAction !== null}
                onClick={() => setRejectOpen(false)}
                className="h-8 px-3.5 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] text-light-on-surface dark:text-dark-on-surface disabled:opacity-50"
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                disabled={!rejectReason.trim() || moderatingAction !== null}
                className="h-8 px-4 rounded-lg bg-amber-600 text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 hover:bg-amber-700 disabled:opacity-50"
              >
                {moderatingAction === "request_changes" && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>{t("marketplace.gov.rejectSubmitBtn")}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Admin Hard Delete Confirmation Modal */}
      {deleteOpen && (
        <div
          onClick={() => {
            if (moderatingAction === null) setDeleteOpen(false);
          }}
          className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center px-4"
        >
          <form
            onSubmit={(e) => void handleAdminDeleteSubmit(e)}
            onClick={(e) => e.stopPropagation()}
            style={{ backgroundColor: "var(--uo-bg-surface)" }}
            className="w-full max-w-md p-5 rounded-xl border border-red-500/40 shadow-xl flex flex-col gap-3.5"
          >
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-[15px] font-semibold text-red-700 dark:text-red-300">
                  {t("marketplace.gov.deleteModalTitle", { name: displayName })}
                </h3>
                <p className="mt-1 text-[12px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant break-words">
                  {t("marketplace.gov.deleteModalDesc", { id: plugin.id })}
                </p>
              </div>
              <button
                type="button"
                disabled={moderatingAction !== null}
                onClick={() => setDeleteOpen(false)}
                aria-label={t("common.close")}
                className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-light-surface-container dark:hover:bg-dark-surface-container shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <input
              type="text"
              autoFocus
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              placeholder={t("marketplace.gov.deleteConfirmPlaceholder", { id: plugin.id })}
              className="h-9 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[12px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-red-500"
            />

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={moderatingAction !== null}
                onClick={() => setDeleteOpen(false)}
                className="h-8 px-3.5 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] text-light-on-surface dark:text-dark-on-surface disabled:opacity-50"
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                disabled={
                  deleteConfirmText.trim() !== plugin.id || moderatingAction !== null
                }
                className="h-8 px-4 rounded-lg bg-light-error dark:bg-dark-error text-white dark:text-black text-[12.5px] font-medium inline-flex items-center gap-1.5 hover:opacity-90 disabled:opacity-45"
              >
                {moderatingAction === "delete" && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>{t("marketplace.gov.deleteSubmitBtn")}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
