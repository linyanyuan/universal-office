import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  AlertCircle,
  ArrowUpCircle,
  BadgeCheck,
  ChevronDown,
  ChevronUp,
  Code2,
  ExternalLink,
  Flag,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Star,
  Trash2,
  Wrench,
  X,
} from "lucide-react";
import { getCategoryLabel, getHealthInfo } from "@/components/marketplace/PluginCard";
import {
  RATING_TAG_OPTIONS,
  REPORT_REASON_OPTIONS,
  formatCompactCount,
} from "@/components/marketplace/marketplaceConstants";
import { PluginIcon } from "@/components/shell/PluginIcon";
import { useT } from "@/i18n";
import { pluginRuntime } from "@/runtime/pluginRuntime";
import {
  extractErrorMessage,
  usePluginStore,
  type CatalogPluginItem,
  type PluginTrustTier,
} from "@/stores/pluginStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import {
  describePermission,
  getPermissionBadgeClasses,
} from "@/utils/permissionLabels";

type DrawerTab = "overview" | "reviews" | "security" | "changelog";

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
  plugin: CatalogPluginItem | null;
  isDownloading?: boolean;
  reloadingId?: string | null;
  onClose: () => void;
  onPrimaryAction: (e: React.MouseEvent, plugin: CatalogPluginItem) => void;
  onToggleEnabled: (e: React.MouseEvent, plugin: CatalogPluginItem) => void;
  onReloadPlugin: (plugin: CatalogPluginItem) => void;
  onUninstall: (plugin: CatalogPluginItem, purgeData: boolean) => void;
}

export function PluginDetailDrawer({
  plugin,
  isDownloading = false,
  reloadingId = null,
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

  const [activeTab, setActiveTab] = useState<DrawerTab>("overview");
  const [showTechCodes, setShowTechCodes] = useState(false);
  const [expandedSkillIds, setExpandedSkillIds] = useState<Record<string, boolean>>({});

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

  // Reset per-plugin view state whenever target changes
  useEffect(() => {
    setActiveTab("overview");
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

  // Close active modal before drawer on Escape
  useEffect(() => {
    if (!reportOpen && !rejectOpen && !deleteOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (moderatingAction !== null) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      e.stopPropagation();
      if (deleteOpen) {
        setDeleteOpen(false);
      } else if (rejectOpen) {
        setRejectOpen(false);
      } else if (reportOpen) {
        setReportOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [reportOpen, rejectOpen, deleteOpen, moderatingAction]);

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
  const displayName = plugin
    ? locale === "en-US" && plugin.nameEn
      ? plugin.nameEn
      : plugin.name
    : "";
  const isYanked =
    plugin?.status === "yanked" || plugin?.healthStatus === "yanked";
  const isBroken = plugin?.healthStatus === "broken";
  const health = plugin ? getHealthInfo(plugin, t) : null;
  const ratingDist = plugin?.ratingDist ?? [0, 0, 0, 0, 0];
  const ratingTotal = Math.max(
    plugin?.ratingCount ?? 0,
    ratingDist.reduce((acc, n) => acc + n, 0)
  );
  const topTagEntries = useMemo(() => {
    if (!plugin?.topTags) return [];
    return Object.entries(plugin.topTags)
      .filter(([, count]) => count > 0)
      .sort((a, b) => b[1] - a[1]);
  }, [plugin?.topTags]);

  const activeStarPreview = hoverScore || draftScore;

  return (
    <>
    <AnimatePresence>
      {plugin && (
        <motion.div
          key="plugin-detail-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          onClick={onClose}
          aria-hidden="true"
          className="absolute inset-0 z-20 bg-black/15 dark:bg-black/35"
        />
      )}
      {plugin && (
        <motion.aside
          key="plugin-detail-panel"
          role="dialog"
          aria-label={displayName}
          initial={{ x: 440 }}
          animate={{ x: 0 }}
          exit={{ x: 440 }}
          transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
          style={{ backgroundColor: "var(--uo-bg-surface)" }}
          className="absolute inset-y-0 right-0 w-full sm:w-[440px] max-w-full border-l border-light-outline-variant dark:border-dark-outline-variant shadow-xl flex flex-col z-30"
        >
          {/* Header */}
          <div className="px-5 pt-4 pb-3 border-b border-light-outline-variant/80 dark:border-dark-outline-variant/80 shrink-0">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={`w-11 h-11 rounded-xl border flex items-center justify-center shrink-0 ${
                    isSkill
                      ? "bg-office-blue/[0.08] dark:bg-dark-primary/15 border-office-blue/20 dark:border-dark-primary/30 text-office-blue dark:text-dark-primary"
                      : "bg-light-surface-container-low dark:bg-dark-surface-container-low border-light-outline-variant dark:border-dark-outline-variant text-office-blue dark:text-dark-primary"
                  }`}
                >
                  <PluginIcon
                    name={plugin.icon}
                    iconUrl={plugin.iconUrl}
                    pluginId={plugin.id}
                    className="w-[22px] h-[22px]"
                  />
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <h2 className="text-[16px] leading-[22px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                      {displayName}
                    </h2>
                    <span
                      className={`px-1.5 py-0.5 rounded-full border text-[10px] font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-0.5 ${
                        trustBadgeInfo(plugin.trustTier, t).cls
                      }`}
                    >
                      {plugin.trustTier === "official" && (
                        <BadgeCheck className="w-2.5 h-2.5 shrink-0" />
                      )}
                      <span>{trustBadgeInfo(plugin.trustTier, t).label}</span>
                    </span>
                    {isSkill && (
                      <span className="px-1.5 py-0.5 rounded-full bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary border border-office-blue/20 text-[10px] font-medium whitespace-nowrap shrink-0 inline-flex items-center gap-0.5">
                        <Sparkles className="w-2.5 h-2.5 shrink-0" />
                        <span>
                          {locale === "en-US" ? "AI Skill · No-code" : "AI 技能 · 零代码"}
                        </span>
                      </span>
                    )}
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 flex-wrap text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    <span>
                      by{" "}
                      {plugin.author?.url ? (
                        <a
                          href={plugin.author.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-office-blue dark:text-dark-primary hover:underline"
                        >
                          {plugin.author.name}
                        </a>
                      ) : (
                        plugin.author?.name || t("marketplace.trustCommunity")
                      )}
                    </span>
                    <span className="opacity-45">·</span>
                    <span className="font-mono">v{plugin.version}</span>
                    <span className="opacity-45">·</span>
                    <span>
                      {plugin.sizeLabel === "内置" || plugin.sizeLabel === "内置官方"
                        ? t("rail.builtinTag")
                        : plugin.sizeLabel}
                    </span>
                    {isSkill && (
                      <span className="px-1.5 py-0.2 rounded bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[10px] font-medium whitespace-nowrap shrink-0">
                        {locale === "en-US" ? "Zero Risk" : "零安全风险"}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              <button
                type="button"
                onClick={onClose}
                aria-label={t("marketplace.closeDetail")}
                className="w-7 h-7 rounded-md flex items-center justify-center text-light-on-surface-variant hover:text-light-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Alert Banner (Yanked / Broken / LoadError) */}
            {(isYanked || isBroken || plugin.loadError) && (
              <div className="mt-3 p-3 rounded-xl bg-red-500/10 border border-red-500/25 text-[12px] text-red-700 dark:text-red-300 flex flex-col gap-1.5">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5 font-semibold min-w-0">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0" />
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
                      className="px-2 py-0.5 rounded-full bg-red-600 text-white text-[10.5px] font-medium whitespace-nowrap shrink-0 hover:bg-red-700"
                    >
                      {locale === "en-US" ? "Uninstall" : "一键卸载"}
                    </button>
                  )}
                </div>
                <p className="text-[11.5px] leading-[17px] opacity-90 break-words">
                  {isYanked
                    ? t("marketplace.yankedAlertDesc", {
                        reason:
                          plugin.yankedReason ||
                          (locale === "en-US" ? "No reason provided" : "维护者已标记下架"),
                      })
                    : plugin.loadError ||
                      (locale === "en-US"
                        ? "Multiple users reported issues with this item."
                        : "近期收到较多用户异常反馈，请谨慎使用。")}
                </p>
              </div>
            )}

            {/* 4-Column Key Metrics Strip */}
            <div className="mt-3.5 grid grid-cols-4 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/70 dark:border-dark-outline-variant/70 divide-x divide-light-outline-variant/60 dark:divide-dark-outline-variant/60 overflow-hidden">
              <div className="py-2 px-2 text-center min-w-0">
                <div className="text-[13px] font-semibold text-light-on-surface dark:text-dark-on-surface inline-flex items-center gap-0.5 tabular-nums">
                  <span>
                    {plugin.ratingAvg != null && plugin.ratingCount > 0
                      ? plugin.ratingAvg.toFixed(1)
                      : "—"}
                  </span>
                  {plugin.ratingAvg != null && plugin.ratingCount > 0 && (
                    <Star className="w-3 h-3 fill-amber-400 text-amber-400 shrink-0" />
                  )}
                </div>
                <div className="text-[10.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                  {t("marketplace.metricRatingCount", { count: plugin.ratingCount })}
                </div>
              </div>

              <div className="py-2 px-2 text-center min-w-0">
                <div className="text-[13px] font-semibold text-light-on-surface dark:text-dark-on-surface tabular-nums truncate">
                  {formatCompactCount(plugin.downloads)}
                </div>
                <div className="text-[10.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                  {isSkill
                    ? locale === "en-US"
                      ? "Total adds"
                      : "累计添加"
                    : locale === "en-US"
                    ? "Total installs"
                    : "累计装机"}
                </div>
              </div>

              <div className="py-2 px-2 text-center min-w-0">
                <div className="text-[13px] font-semibold text-light-on-surface dark:text-dark-on-surface tabular-nums truncate">
                  {plugin.githubStars && plugin.githubStars > 0
                    ? `★ ${formatCompactCount(plugin.githubStars)}`
                    : `v${plugin.version}`}
                </div>
                <div className="text-[10.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                  {plugin.githubStars && plugin.githubStars > 0
                    ? "GitHub"
                    : locale === "en-US"
                    ? "Version"
                    : "当前版本"}
                </div>
              </div>

              <div className="py-2 px-2 text-center min-w-0">
                <div className={`text-[12px] font-semibold inline-flex items-center gap-1 justify-center whitespace-nowrap ${health?.textClass ?? ""}`}>
                  <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${health?.dotClass ?? "bg-emerald-500"}`} />
                  <span className="truncate">{health?.label}</span>
                </div>
                <div className="text-[10.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                  {t("marketplace.metricHealth")}
                </div>
              </div>
            </div>

            {/* Primary Action Row */}
            <div className="mt-3 flex items-center gap-2">
              {plugin.hasUpdate ? (
                <button
                  type="button"
                  disabled={isDownloading}
                  onClick={(e) => onPrimaryAction(e, plugin)}
                  className="flex-1 h-9 px-3 rounded-lg bg-office-blue text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:opacity-90 disabled:opacity-55"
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
                  className="flex-1 h-9 px-3 rounded-lg bg-office-blue text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:opacity-90"
                >
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                  <span>{t("marketplace.trySkillBtn")}</span>
                </button>
              ) : !isSkill && plugin.installed && plugin.enabled ? (
                <>
                  <button
                    type="button"
                    onClick={() =>
                      openPluginView(
                        plugin.id,
                        plugin.manifest?.contributes?.views?.[0]?.id,
                        undefined,
                        { title: plugin.name, icon: plugin.icon }
                      )
                    }
                    className="flex-1 h-9 px-3 rounded-lg bg-office-blue text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:opacity-90"
                  >
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                    <span>{t("marketplace.openInWorkspace")}</span>
                  </button>
                  {(plugin.devUrl || plugin.devDir || !plugin.builtin) && (
                    <button
                      type="button"
                      disabled={reloadingId === plugin.id}
                      onClick={() => onReloadPlugin(plugin)}
                      title={t("marketplace.reloadTooltip")}
                      className="h-9 px-3 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface text-[12.5px] font-medium inline-flex items-center justify-center gap-1 whitespace-nowrap hover:border-office-blue disabled:opacity-50 shrink-0"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${
                          reloadingId === plugin.id ? "animate-spin" : ""
                        }`}
                      />
                      <span>{t("marketplace.hotReloadBtn")}</span>
                    </button>
                  )}
                </>
              ) : !plugin.installed ? (
                <button
                  type="button"
                  disabled={isDownloading}
                  onClick={(e) => onPrimaryAction(e, plugin)}
                  className="flex-1 h-9 px-3 rounded-lg bg-office-blue text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:opacity-90 disabled:opacity-55"
                >
                  {isDownloading && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>
                    {isDownloading
                      ? t("marketplace.downloadingBtn")
                      : isSkill
                      ? t("marketplace.skillAddBtn")
                      : t("marketplace.installPluginBtn")}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={(e) => onToggleEnabled(e, plugin)}
                  className="flex-1 h-9 px-3 rounded-lg bg-office-blue text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap hover:opacity-90"
                >
                  <span>{t("marketplace.enablePluginBtn")}</span>
                </button>
              )}
            </div>

            {/* 4-Tab Underline Navigation */}
            <div className="mt-3 -mb-3 flex items-center gap-4 overflow-x-auto no-scrollbar">
              {(
                [
                  { id: "overview", label: t("marketplace.tabOverview") },
                  { id: "reviews", label: t("marketplace.tabReviews") },
                  { id: "security", label: t("marketplace.tabSecurity") },
                  { id: "changelog", label: t("marketplace.tabChangelog") },
                ] as const
              ).map((tab) => {
                const active = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`pb-2.5 text-[12.5px] whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                      active
                        ? "border-office-blue text-office-blue dark:text-dark-primary font-semibold"
                        : "border-transparent text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Tab Body */}
          <div className="flex-1 overflow-y-auto px-5 py-4 flex flex-col gap-4">
            {activeTab === "overview" && (
              <>
                <div className="flex flex-col gap-2">
                  <p className="text-[13px] leading-[21px] text-light-on-surface/90 dark:text-dark-on-surface/90 whitespace-pre-line">
                    {plugin.description || plugin.tagline}
                  </p>
                  <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                    <span className="px-2 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {getCategoryLabel(plugin.category, locale)}
                    </span>
                    {(plugin.tags ?? []).slice(0, 6).map((tag) => (
                      <span
                        key={tag}
                        className="px-2 py-0.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-[10.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      >
                        #{tag}
                      </span>
                    ))}
                  </div>
                </div>

                {plugin.devDir && (
                  <div className="px-2.5 py-1.5 rounded-lg bg-emerald-500/[0.08] dark:bg-emerald-400/15 border border-emerald-500/25 font-mono text-[11px] text-emerald-800 dark:text-emerald-300 break-all">
                    Local Dev Dir: {plugin.devDir}
                  </div>
                )}

                {plugin.devUrl && (
                  <div className="px-2.5 py-1.5 rounded-lg bg-office-blue/[0.06] dark:bg-dark-primary/15 border border-office-blue/25 font-mono text-[11px] text-office-blue dark:text-dark-primary break-all">
                    Dev URL: {plugin.devUrl}
                  </div>
                )}

                {/* Screenshots Strip */}
                {plugin.screenshots && plugin.screenshots.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <h3 className="text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface">
                      {t("marketplace.screenshotsTitle")}
                    </h3>
                    <div className="flex gap-2 overflow-x-auto pb-1">
                      {plugin.screenshots.map((shot, idx) => (
                        <a
                          key={shot}
                          href={shot}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="shrink-0 w-44 h-28 rounded-lg overflow-hidden border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low"
                        >
                          <img
                            src={shot}
                            alt={`${plugin.name} ${idx + 1}`}
                            loading="lazy"
                            className="w-full h-full object-cover"
                          />
                        </a>
                      ))}
                    </div>
                  </div>
                )}

                {/* Mounted Skills + Independent Toggle + SKILL.md Preview */}
                {drawerSkills.length > 0 && (
                  <div className="flex flex-col gap-2">
                    <h3 className="text-[12.5px] font-semibold text-light-on-surface dark:text-dark-on-surface flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0" />
                      <span>
                        {t("marketplace.mountedSkillsTitle", {
                          count: drawerSkills.length,
                        })}
                      </span>
                    </h3>

                    <div className="flex flex-col gap-2">
                      {drawerSkills.map((skill, idx) => {
                        const skillEnabled = !disabledSkillKeys.includes(
                          `${plugin.id}:${skill.skillId}`
                        );
                        const rawContent =
                          skill.content ||
                          pluginRuntime.getSkillAny(plugin.id, skill.skillId)?.content ||
                          "";
                        const isExpanded =
                          expandedSkillIds[skill.skillId] ??
                          (isSkill && idx === 0);

                        return (
                          <div
                            key={skill.skillId}
                            className="rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant overflow-hidden"
                          >
                            <div className="p-3 flex flex-col gap-2">
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0 flex-1">
                                  <div className="text-[12.5px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                                    {skill.name}
                                  </div>
                                  {skill.description && (
                                    <p className="mt-0.5 text-[11.5px] leading-[17px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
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
                                    className="text-[11px] font-medium text-office-blue dark:text-dark-primary inline-flex items-center gap-1 hover:underline"
                                  >
                                    {isExpanded ? (
                                      <ChevronUp className="w-3 h-3" />
                                    ) : (
                                      <ChevronDown className="w-3 h-3" />
                                    )}
                                    <span>{t("marketplace.skillPreviewTitle")}</span>
                                  </button>
                                ) : (
                                  <span className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                    {plugin.installed
                                      ? skillEnabled
                                        ? locale === "en-US"
                                          ? "Active in Copilot"
                                          : "已在 AI 助手生效"
                                        : t("common.disabled")
                                      : locale === "en-US"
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
                                    className="px-2 py-0.5 rounded-full bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary text-[10.5px] font-medium inline-flex items-center gap-1 hover:bg-office-blue/20 whitespace-nowrap shrink-0"
                                  >
                                    <Sparkles className="w-2.5 h-2.5" />
                                    <span>
                                      {locale === "en-US" ? "Try" : "试玩"}
                                    </span>
                                  </button>
                                )}
                              </div>
                            </div>

                            {isExpanded && rawContent && (
                              <pre className="px-3 py-2.5 border-t border-light-outline-variant/70 dark:border-dark-outline-variant/70 bg-light-surface dark:bg-dark-surface font-mono text-[11px] leading-[17px] text-light-on-surface/85 dark:text-dark-on-surface/85 whitespace-pre-wrap break-words max-h-60 overflow-y-auto">
                                {rawContent}
                              </pre>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Registered AI Tools */}
                {drawerTools.length > 0 && (
                  <div className="flex flex-col gap-1.5">
                    <h3 className="text-[12.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                      {t("marketplace.registeredToolsTitle", {
                        count: drawerTools.length,
                      })}
                    </h3>
                    <div className="flex flex-col gap-1.5">
                      {drawerTools.map((toolEntry) => (
                        <div
                          key={toolEntry.fullName}
                          className="px-2.5 py-1.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-2"
                        >
                          <span className="flex items-center gap-1.5 font-mono text-[11px] truncate">
                            <Wrench className="w-3 h-3 text-office-blue dark:text-dark-primary shrink-0" />
                            <span className="truncate">{toolEntry.tool.name}</span>
                          </span>
                          <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                            {toolEntry.tool.riskLevel}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Repo / Issues Links */}
                {(plugin.repoUrl || plugin.issuesUrl) && (
                  <div className="flex items-center gap-4 text-[12px] pt-1">
                    {plugin.repoUrl && (
                      <a
                        href={plugin.repoUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-office-blue dark:text-dark-primary inline-flex items-center gap-1 hover:underline"
                      >
                        <ExternalLink className="w-3 h-3" />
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
              </>
            )}

            {activeTab === "reviews" && (
              <>
                {/* Rating Summary Card */}
                <div className="p-4 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex items-center gap-4">
                  <div className="flex flex-col items-center shrink-0 min-w-[74px]">
                    <div className="text-[28px] leading-[32px] font-bold text-light-on-surface dark:text-dark-on-surface tabular-nums">
                      {plugin.ratingAvg != null && plugin.ratingCount > 0
                        ? plugin.ratingAvg.toFixed(1)
                        : "—"}
                    </div>
                    <div className="mt-1 flex items-center gap-0.5">
                      {[1, 2, 3, 4, 5].map((n) => (
                        <Star
                          key={n}
                          className={`w-3 h-3 ${
                            plugin.ratingAvg != null &&
                            plugin.ratingCount > 0 &&
                            n <= Math.round(plugin.ratingAvg)
                              ? "fill-amber-400 text-amber-400"
                              : "text-light-outline/40 dark:text-dark-outline/40"
                          }`}
                        />
                      ))}
                    </div>
                    <div className="mt-1 text-[10.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant tabular-nums">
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
                          className="flex items-center gap-2 text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant"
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
                          <span className="w-6 text-right tabular-nums shrink-0 opacity-75">
                            {count}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Top Experience Tags */}
                {topTagEntries.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {topTagEntries.map(([tagId, count]) => {
                      const opt = RATING_TAG_OPTIONS.find((o) => o.id === tagId);
                      const label = opt
                        ? locale === "en-US"
                          ? opt.en
                          : opt.zh
                        : tagId;
                      return (
                        <span
                          key={tagId}
                          className="px-2.5 py-1 rounded-full bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[11.5px] text-light-on-surface/85 dark:text-dark-on-surface/85 inline-flex items-center gap-1"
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
                <div className="p-4 rounded-xl bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-3">
                  <div>
                    <h3 className="text-[13px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                      {t("marketplace.myRatingTitle")}
                    </h3>
                    <p className="mt-0.5 text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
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
                          <span className="ml-1.5 text-[12px] font-medium text-light-on-surface-variant tabular-nums">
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
                              className={`px-2.5 py-1 rounded-full border text-[11.5px] transition-colors disabled:opacity-40 ${
                                selected
                                  ? "bg-office-blue/10 dark:bg-dark-primary/20 border-office-blue text-office-blue dark:text-dark-primary font-medium"
                                  : "border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/60"
                              }`}
                            >
                              {locale === "en-US" ? opt.en : opt.zh}
                            </button>
                          );
                        })}
                      </div>

                      <button
                        type="button"
                        disabled={draftScore < 1 || submittingRating}
                        onClick={() => void handleSubmitRating()}
                        className="h-8 px-4 rounded-lg bg-office-blue text-white text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5 self-start hover:opacity-90 disabled:opacity-45"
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
              </>
            )}

            {activeTab === "security" && (
              <>
                {isSkill && (
                  <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex items-start gap-2.5 text-[12px] text-emerald-800 dark:text-emerald-200">
                    <ShieldCheck className="w-4 h-4 shrink-0 mt-0.5" />
                    <div className="flex flex-col gap-0.5">
                      <span className="font-semibold">
                        {locale === "en-US"
                          ? "Pure Markdown Skill · Zero Executable Code"
                          : "纯 Markdown 技能规范 · 零可执行代码"}
                      </span>
                      <span className="leading-[18px] opacity-90">
                        {locale === "en-US"
                          ? "This package only contains prompt guidelines injected into AI Copilot when enabled. It cannot run JS, access local files, or make network calls."
                          : "该技能包仅包含向 AI 助手注入的提示词规范文本，不含任何可执行脚本，无法读写本地文件或发起网络请求。"}
                      </span>
                    </div>
                  </div>
                )}

                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-[12.5px] font-semibold text-light-on-surface dark:text-dark-on-surface flex items-center gap-1.5">
                      <ShieldCheck className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span>{t("marketplace.permissionsTitle")}</span>
                    </h3>
                    <button
                      type="button"
                      aria-pressed={showTechCodes}
                      onClick={() => setShowTechCodes((v) => !v)}
                      className={`h-6 px-2 rounded-full border text-[10.5px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                        showTechCodes
                          ? "bg-office-blue/10 dark:bg-dark-primary/20 border-office-blue/40 text-office-blue dark:text-dark-primary font-medium"
                          : "bg-light-surface-container-low dark:bg-dark-surface-container-low border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue"
                      }`}
                    >
                      <Code2 className="w-3 h-3" />
                      <span>{t("marketplace.techCodesBtn")}</span>
                    </button>
                  </div>

                  <div className="flex flex-col gap-1.5">
                    {plugin.permissions.length === 0 ? (
                      <div className="px-3 py-2.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {t("marketplace.noExtraPermissions")}
                      </div>
                    ) : (
                      plugin.permissions.map((perm) => {
                        const info = describePermission(perm, locale);
                        return (
                          <div
                            key={perm}
                            className="px-2.5 py-2 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex items-start gap-2"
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
                                <span className="text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface">
                                  {info.title}
                                </span>
                                {showTechCodes && (
                                  <code className="px-1 py-0.2 rounded bg-light-surface dark:bg-dark-surface font-mono text-[10px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                    {info.raw}
                                  </code>
                                )}
                              </div>
                              <p className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant leading-relaxed">
                                {info.detail}
                              </p>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                <div className="p-3.5 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-2 text-[11.5px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      ID
                    </span>
                    <code className="font-mono text-light-on-surface dark:text-dark-on-surface truncate">
                      {plugin.id}
                    </code>
                  </div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {locale === "en-US" ? "Platforms" : "支持平台"}
                    </span>
                    <span className="text-light-on-surface dark:text-dark-on-surface">
                      {plugin.platforms
                        .map((pl) => PLATFORM_LABELS[pl] ?? pl)
                        .join(" / ")}
                    </span>
                  </div>
                  {plugin.sha256 && (
                    <div className="flex flex-col gap-0.5 pt-1 border-t border-light-outline-variant/60 dark:border-dark-outline-variant/60">
                      <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        SHA-256
                      </span>
                      <code className="font-mono text-[10.5px] text-light-on-surface/85 dark:text-dark-on-surface/85 break-all">
                        {plugin.sha256}
                      </code>
                    </div>
                  )}
                </div>
              </>
            )}

            {activeTab === "changelog" && (
              <>
                <div className="p-3.5 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-2 text-[12px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {locale === "en-US" ? "Current Version" : "当前版本"}
                    </span>
                    <span className="font-mono font-medium text-light-on-surface dark:text-dark-on-surface">
                      v{plugin.version}
                    </span>
                  </div>
                  {plugin.releasedAt && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {locale === "en-US" ? "Released" : "发布日期"}
                      </span>
                      <span className="text-light-on-surface dark:text-dark-on-surface tabular-nums">
                        {plugin.releasedAt.slice(0, 10)}
                      </span>
                    </div>
                  )}
                  {plugin.minHostVersion && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {locale === "en-US" ? "Min Host Version" : "最低宿主版本"}
                      </span>
                      <span className="font-mono text-light-on-surface dark:text-dark-on-surface">
                        v{plugin.minHostVersion}
                      </span>
                    </div>
                  )}
                  {plugin.license && (
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {locale === "en-US" ? "License" : "开源协议"}
                      </span>
                      <span className="font-mono text-light-on-surface dark:text-dark-on-surface">
                        {plugin.license}
                      </span>
                    </div>
                  )}
                </div>

                <div className="flex flex-col gap-1.5">
                  <h3 className="text-[12.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                    {t("marketplace.changelogTitle")}
                  </h3>
                  <div className="p-3.5 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] leading-[20px] text-light-on-surface/85 dark:text-dark-on-surface/85 whitespace-pre-line">
                    {plugin.changelog?.trim() ||
                      (locale === "en-US"
                        ? "No release notes provided for this version."
                        : "当前版本暂未附带更新说明。")}
                  </div>
                </div>
              </>
            )}

            {/* Inline Admin Governance Zone (remote community plugins only) */}
            {adminUnlocked &&
              plugin.trustTier === "community" &&
              !plugin.devUrl &&
              !plugin.devDir &&
              Boolean(plugin.sourceId) && (
              <div className="mt-2 p-3.5 rounded-xl border border-dashed border-red-500/45 bg-red-500/[0.06] flex flex-col gap-2.5">
                <div className="flex items-start gap-2">
                  <ShieldAlert className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <h3 className="text-[12.5px] font-semibold text-red-700 dark:text-red-300">
                      {t("marketplace.gov.adminZoneTitle")}
                    </h3>
                    <p className="mt-0.5 text-[11.5px] leading-[17px] text-red-700/85 dark:text-red-300/85">
                      {t("marketplace.gov.adminZoneDesc")}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {isYanked ? (
                    <button
                      type="button"
                      disabled={moderatingAction !== null}
                      onClick={() => void handleAdminRestore()}
                      className="h-8 px-3 rounded-lg border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[12px] font-medium inline-flex items-center gap-1.5 hover:bg-emerald-500/20 disabled:opacity-50"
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
                      className="h-8 px-3 rounded-lg border border-amber-500/45 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-[12px] font-medium inline-flex items-center gap-1.5 hover:bg-amber-500/20 disabled:opacity-50"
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
                    className="h-8 px-3 rounded-lg border border-red-500/45 bg-red-500/10 text-red-700 dark:text-red-300 text-[12px] font-medium inline-flex items-center gap-1.5 hover:bg-red-500/20 disabled:opacity-50"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>{t("marketplace.gov.adminDeleteBtn")}</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Sticky Drawer Footer */}
          <div className="px-5 py-3 border-t border-light-outline-variant dark:border-dark-outline-variant shrink-0 flex flex-col gap-1.5">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setReportOpen(true)}
                className="h-8 px-2.5 rounded-lg text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <Flag className="w-3.5 h-3.5 shrink-0" />
                <span>{t("marketplace.reportBtn")}</span>
              </button>

              {plugin.installed && (
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={(e) => onToggleEnabled(e, plugin)}
                    className="h-8 px-3 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface hover:border-office-blue whitespace-nowrap shrink-0"
                  >
                    {plugin.enabled
                      ? t("marketplace.disableBtn")
                      : t("marketplace.enableBtn")}
                  </button>
                  <button
                    type="button"
                    onClick={() => onUninstall(plugin, false)}
                    className="h-8 px-3 rounded-lg border border-red-500/35 text-red-600 dark:text-red-400 text-[12px] font-medium inline-flex items-center gap-1 hover:bg-red-500/10 whitespace-nowrap shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span>{t("marketplace.uninstallBtn")}</span>
                  </button>
                </div>
              )}
            </div>

            {plugin.installed && !plugin.builtin && (
              <button
                type="button"
                onClick={() => onUninstall(plugin, true)}
                className="self-end text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-red-600 dark:hover:text-red-400"
              >
                {t("marketplace.uninstallPurgeBtn")}
              </button>
            )}
          </div>

        </motion.aside>
      )}
    </AnimatePresence>

    {/* Report Issue Modal (outside transformed drawer so fixed overlay covers viewport) */}
    {plugin && reportOpen && (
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
                    {locale === "en-US" ? opt.en : opt.zh}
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
    {plugin && rejectOpen && (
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
    {plugin && deleteOpen && (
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
