import { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BarChart3,
  Bot,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FileCheck2,
  FileText,
  FolderOpen,
  GitPullRequest,
  KeyRound,
  Loader2,
  Lock,
  NotebookPen,
  Pause,
  PenLine,
  PenTool,
  Radio,
  RefreshCw,
  Rocket,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Trash2,
  Undo2,
  Unplug,
  X,
} from "lucide-react";
import {
  buildAiPluginPrompt,
  buildStandaloneStarterZip,
  DEFAULT_SKILL_MARKDOWN_TEMPLATE,
  resolvePermissionsFromCapabilities,
  suggestPluginId,
  suggestSkillPluginId,
  type AiPluginCapabilityId,
  type PluginCategory,
} from "@/components/marketplace/aiPluginPromptBuilder";
import {
  PLUGIN_CATEGORIES,
  SKILL_CATEGORIES,
} from "@/components/marketplace/marketplaceConstants";
import { useT } from "@/i18n";
import {
  isTauriRuntime,
  tauriBridge,
  type AdminQueueItem,
  type ManagedPublishedPlugin,
  type PreparedPublishPackage,
} from "@/services/tauriBridge";
import {
  extractErrorMessage,
  OFFICIAL_REGISTRY_REPO_URL,
  usePluginStore,
  type CatalogPluginItem,
} from "@/stores/pluginStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

type DevMode = "plugin" | "skill";

const CAPABILITY_OPTIONS: Array<{
  id: AiPluginCapabilityId;
  labelKey:
    | "marketplace.aiCapStorage"
    | "marketplace.aiCapAi"
    | "marketplace.aiCapNotes"
    | "marketplace.aiCapFiles"
    | "marketplace.aiCapNet";
}> = [
  { id: "storage", labelKey: "marketplace.aiCapStorage" },
  { id: "ai", labelKey: "marketplace.aiCapAi" },
  { id: "notesRead", labelKey: "marketplace.aiCapNotes" },
  { id: "files", labelKey: "marketplace.aiCapFiles" },
  { id: "network", labelKey: "marketplace.aiCapNet" },
];

const CURATED_SKILL_ICONS = [
  { id: "sparkles", label: "Sparkles", Icon: Sparkles },
  { id: "file-text", label: "File Text", Icon: FileText },
  { id: "file-check-2", label: "Checklist", Icon: FileCheck2 },
  { id: "notebook-pen", label: "Notebook", Icon: NotebookPen },
  { id: "pen-tool", label: "Writing", Icon: PenTool },
  { id: "bar-chart-3", label: "Analytics", Icon: BarChart3 },
  { id: "code-2", label: "Code", Icon: Code2 },
  { id: "bot", label: "Assistant", Icon: Bot },
] as const;

const FRONTMATTER_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n([\s\S]*))?$/;

function escapeYamlDoubleQuoted(val: string): string {
  return val.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\r?\n/g, " ");
}

function buildRenderedSkillPreview(
  skillName: string,
  skillDescription: string,
  rawMarkdown: string
): { frontmatter: string; body: string; hasInlineFrontmatter: boolean } {
  const trimmed = rawMarkdown.trim();
  const match = trimmed.match(FRONTMATTER_RE);
  if (match) {
    return {
      frontmatter: match[1].trim(),
      body: (match[2] ?? "").trim(),
      hasInlineFrontmatter: true,
    };
  }
  const fmLines = [
    `name: "${escapeYamlDoubleQuoted(skillName.trim() || "AI Skill")}"`,
    `description: "${escapeYamlDoubleQuoted(skillDescription.trim() || "通用 AI 辅助技能")}"`,
  ];
  return {
    frontmatter: fmLines.join("\n"),
    body: trimmed,
    hasInlineFrontmatter: false,
  };
}

function formatPublishedAt(ts: number, isEn: boolean): string {
  if (!Number.isFinite(ts) || ts <= 0) return "";
  const ms = ts < 1_000_000_000_000 ? ts * 1000 : ts;
  try {
    return new Date(ms).toLocaleDateString(isEn ? "en-US" : "zh-CN", {
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
  } catch {
    return "";
  }
}

function getGovernanceStatusBadge(
  status: string | undefined,
  t: (k: any) => string
): { label: string; cls: string } | null {
  switch (status) {
    case "pending_review":
      return {
        label: t("marketplace.gov.statusPending"),
        cls: "bg-amber-500/12 text-amber-700 dark:text-amber-300 border border-amber-500/25",
      };
    case "changes_requested":
      return {
        label: t("marketplace.gov.statusChangesRequested"),
        cls: "bg-red-500/12 text-red-700 dark:text-red-300 border border-red-500/25",
      };
    case "published":
      return {
        label: t("marketplace.gov.statusPublished"),
        cls: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25",
      };
    case "yanked":
      return {
        label: t("marketplace.gov.statusYanked"),
        cls: "bg-orange-500/12 text-orange-700 dark:text-orange-300 border border-orange-500/25",
      };
    case "withdrawn":
      return {
        label: t("marketplace.gov.statusWithdrawn"),
        cls: "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant border border-light-outline-variant dark:border-dark-outline-variant",
      };
    default:
      return null;
  }
}

export interface DeveloperHubPanelProps {
  devPlugins: CatalogPluginItem[];
  reloadingId: string | null;
  onSelectPlugin: (pluginId: string) => void;
  onOpenPluginWorkspace: (plugin: CatalogPluginItem) => void;
  onReloadPlugin: (plugin: CatalogPluginItem) => void;
  onUninstallPlugin: (plugin: CatalogPluginItem) => void;
  onOpenPublishModal: (initialPrepared?: PreparedPublishPackage) => void;
}

export function DeveloperHubPanel({
  devPlugins,
  reloadingId,
  onSelectPlugin,
  onOpenPluginWorkspace,
  onReloadPlugin,
  onUninstallPlugin,
  onOpenPublishModal,
}: DeveloperHubPanelProps) {
  const { t, locale } = useT();
  const isEn = locale === "en-US";
  const isDesktop = isTauriRuntime();

  const loadDevPluginFromUrl = usePluginStore((s) => s.loadDevPluginFromUrl);
  const devHistoryUrls = usePluginStore((s) => s.devHistoryUrls);
  const removeDevHistoryUrl = usePluginStore((s) => s.removeDevHistoryUrl);
  const mountDevPluginDir = usePluginStore((s) => s.mountDevPluginDir);
  const unmountDevPluginDir = usePluginStore((s) => s.unmountDevPluginDir);
  const toggleDevAutoReload = usePluginStore((s) => s.toggleDevAutoReload);
  const devHistoryDirs = usePluginStore((s) => s.devHistoryDirs);
  const removeDevHistoryDir = usePluginStore((s) => s.removeDevHistoryDir);
  const managedPlugins = usePluginStore((s) => s.managedPlugins);
  const refreshManagedPlugins = usePluginStore((s) => s.refreshManagedPlugins);
  const submissionStatuses = usePluginStore((s) => s.submissionStatuses);
  const loadingSubmissionStatuses = usePluginStore(
    (s) => s.loadingSubmissionStatuses
  );
  const fetchSubmissionStatuses = usePluginStore(
    (s) => s.fetchSubmissionStatuses
  );
  const withdrawManagedSubmission = usePluginStore(
    (s) => s.withdrawManagedSubmission
  );
  const adminUnlocked = usePluginStore((s) => s.adminUnlocked);
  const adminQueue = usePluginStore((s) => s.adminQueue);
  const loadingAdminQueue = usePluginStore((s) => s.loadingAdminQueue);
  const refreshAdminStatus = usePluginStore((s) => s.refreshAdminStatus);
  const unlockAdminMode = usePluginStore((s) => s.unlockAdminMode);
  const lockAdminMode = usePluginStore((s) => s.lockAdminMode);
  const fetchAdminQueue = usePluginStore((s) => s.fetchAdminQueue);
  const moderateMarketplacePlugin = usePluginStore(
    (s) => s.moderateMarketplacePlugin
  );
  const addToast = useWorkspaceStore((s) => s.addToast);
  const requestConfirm = useWorkspaceStore((s) => s.requestConfirm);

  // Top mode switcher
  const [mode, setMode] = useState<DevMode>("plugin");

  // AI Prompt Generator state (plugin mode)
  const [pluginName, setPluginName] = useState("番茄专注钟");
  const [customPluginId, setCustomPluginId] = useState("");
  const [pluginDesc, setPluginDesc] = useState(
    "提供 25/5 分钟番茄钟倒计时、自定义专注任务标签、本地持久化专注历史与今日统计，支持 AI 副驾查询和补录专注记录。"
  );
  const [category, setCategory] = useState<PluginCategory>("思维创意");
  const [capabilities, setCapabilities] = useState<AiPluginCapabilityId[]>([
    "storage",
    "ai",
  ]);
  const [networkDomain, setNetworkDomain] = useState("");
  const [showPromptPreview, setShowPromptPreview] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  // Zero-Code AI Skill Creator state (skill mode)
  const [skillName, setSkillName] = useState("周报结构化提炼助手");
  const [customSkillId, setCustomSkillId] = useState("");
  const [skillVersion, setSkillVersion] = useState("1.0.0");
  const [skillCategory, setSkillCategory] =
    useState<(typeof SKILL_CATEGORIES)[number]>("写作润色");
  const [skillDescription, setSkillDescription] = useState(
    "将零散的工作记录、聊天消息与待办事项快速提炼为结构化周报、风险卡点与下周行动清单。"
  );
  const [skillIcon, setSkillIcon] = useState<string>("sparkles");
  const [skillMarkdown, setSkillMarkdown] = useState(
    DEFAULT_SKILL_MARKDOWN_TEMPLATE
  );
  const [showSkillPreview, setShowSkillPreview] = useState(false);
  const [packingSkill, setPackingSkill] = useState<"publish" | "export" | null>(
    null
  );

  // Local hot-reload state
  const [devUrlInput, setDevUrlInput] = useState("");
  const [loadingDev, setLoadingDev] = useState(false);
  const [mountingDir, setMountingDir] = useState(false);
  const [preparingDevDirId, setPreparingDevDirId] = useState<string | null>(null);
  const [showUrlAdvanced, setShowUrlAdvanced] = useState(!isDesktop);

  // Managed publications / self-unpublish state
  const [unpublishingId, setUnpublishingId] = useState<string | null>(null);
  const [unpublishReason, setUnpublishReason] = useState("");
  const [submittingUnpublish, setSubmittingUnpublish] = useState(false);
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null);
  const [lastUnpublishNotice, setLastUnpublishNotice] = useState<{
    pluginId: string;
    message: string;
    prUrl?: string;
  } | null>(null);

  // Admin governance panel state (collapsed by default)
  const [adminExpanded, setAdminExpanded] = useState(false);
  const [adminTokenInput, setAdminTokenInput] = useState("");
  const [unlockingAdmin, setUnlockingAdmin] = useState(false);
  const [lockingAdmin, setLockingAdmin] = useState(false);
  const [adminTab, setAdminTab] = useState<"pending" | "yanked">("pending");
  const [moderatingKey, setModeratingKey] = useState<string | null>(null);
  const [rejectTarget, setRejectTarget] = useState<AdminQueueItem | null>(null);
  const [rejectReason, setRejectReason] = useState("");
  const [deleteTarget, setDeleteTarget] = useState<AdminQueueItem | null>(null);
  const [deleteConfirmText, setDeleteConfirmText] = useState("");

  useEffect(() => {
    void refreshManagedPlugins();
    void fetchSubmissionStatuses();
    void refreshAdminStatus().then((unlocked) => {
      if (unlocked) {
        void fetchAdminQueue().catch(() => {});
      }
    });
  }, [
    refreshManagedPlugins,
    fetchSubmissionStatuses,
    refreshAdminStatus,
    fetchAdminQueue,
  ]);

  useEffect(() => {
    if (!rejectTarget && !deleteTarget) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || moderatingKey !== null) return;
      e.stopPropagation();
      if (deleteTarget) {
        setDeleteTarget(null);
      } else if (rejectTarget) {
        setRejectTarget(null);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [rejectTarget, deleteTarget, moderatingKey]);

  const effectivePluginId = useMemo(
    () => customPluginId.trim() || suggestPluginId(pluginName),
    [customPluginId, pluginName]
  );

  const effectiveSkillId = useMemo(
    () => customSkillId.trim() || suggestSkillPluginId(skillName),
    [customSkillId, skillName]
  );

  const renderedSkillPreview = useMemo(
    () => buildRenderedSkillPreview(skillName, skillDescription, skillMarkdown),
    [skillName, skillDescription, skillMarkdown]
  );

  const generatedPrompt = useMemo(
    () =>
      buildAiPluginPrompt({
        name: pluginName,
        pluginId: effectivePluginId,
        description: pluginDesc,
        category,
        capabilities,
        networkDomain,
      }),
    [pluginName, effectivePluginId, pluginDesc, category, capabilities, networkDomain]
  );

  const resolvedPerms = useMemo(
    () => resolvePermissionsFromCapabilities(capabilities, networkDomain),
    [capabilities, networkDomain]
  );

  const toggleCapability = (id: AiPluginCapabilityId) => {
    setCapabilities((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleCopyPrompt = async () => {
    try {
      await navigator.clipboard.writeText(generatedPrompt);
      setCopiedPrompt(true);
      addToast(t("marketplace.aiPromptCopiedToast"), "success");
      setTimeout(() => setCopiedPrompt(false), 1800);
    } catch {
      addToast(t("marketplace.aiPromptCopyFailedToast"), "error");
    }
  };

  const handleDownloadStarterZip = () => {
    const { fileName, bytes } = buildStandaloneStarterZip({
      name: pluginName,
      pluginId: effectivePluginId,
      description: pluginDesc,
      category,
      capabilities,
      networkDomain,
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
      t("marketplace.starterDownloadedToast", { file: fileName }),
      "success"
    );
  };

  const handleMountLocalDir = async (explicitDir?: string) => {
    if (!isDesktop) {
      addToast(t("marketplace.devDesktopOnlyNotice"), "warning");
      return;
    }
    try {
      setMountingDir(true);
      const targetDir = explicitDir ?? (await tauriBridge.pluginPickDir());
      if (!targetDir) return;
      const manifest = await mountDevPluginDir(targetDir);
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

  const handleUnmountLocalDir = async (dp: CatalogPluginItem) => {
    try {
      await unmountDevPluginDir(dp.id);
      addToast(
        t("marketplace.toastDevDirUnmounted", { name: dp.name }),
        "info"
      );
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    }
  };

  const handleToggleAutoReload = async (dp: CatalogPluginItem) => {
    const nextEnabled = !(dp.devAutoReload ?? true);
    try {
      await toggleDevAutoReload(dp.id, nextEnabled);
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

  const handlePackPublishFromDevDir = async (dp: CatalogPluginItem) => {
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

  const handleLoadDev = async (e: React.FormEvent, overrideUrl?: string) => {
    e.preventDefault();
    const targetUrl = (overrideUrl ?? devUrlInput).trim();
    if (!targetUrl) {
      addToast(t("marketplace.toastDevUrlRequired"), "warning");
      return;
    }
    try {
      setLoadingDev(true);
      const manifest = await loadDevPluginFromUrl(targetUrl);
      setDevUrlInput(targetUrl);
      addToast(
        t("marketplace.toastDevLoaded", {
          name: manifest.name,
          version: manifest.version,
        }),
        "success"
      );
    } catch (err) {
      addToast(
        t("marketplace.toastDevLoadFailed", {
          reason: extractErrorMessage(err),
        }),
        "error"
      );
    } finally {
      setLoadingDev(false);
    }
  };

  const prepareSkillPackage = async (action: "publish" | "export") => {
    if (!isDesktop) {
      addToast(t("marketplace.publishDesktopOnly"), "warning");
      return;
    }
    const cleanName = skillName.trim();
    const cleanDesc = skillDescription.trim();
    const cleanMarkdown = skillMarkdown.trim();
    const cleanVersion = skillVersion.trim() || "1.0.0";

    if (!cleanName) {
      addToast(
        isEn ? "Please enter a skill name." : "请填写技能展示名",
        "warning"
      );
      return;
    }
    if (!cleanDesc) {
      addToast(
        isEn
          ? "Please enter a short functional description."
          : "请填写技能功能简介",
        "warning"
      );
      return;
    }
    if (!cleanMarkdown) {
      addToast(
        isEn
          ? "SKILL.md content cannot be empty."
          : "SKILL.md 指令规范正文不能为空",
        "warning"
      );
      return;
    }

    try {
      setPackingSkill(action);
      const pkg = await tauriBridge.pluginPublishPrepareSkill({
        id: effectiveSkillId,
        name: cleanName,
        version: cleanVersion,
        description: cleanDesc,
        category: skillCategory,
        skillName: cleanName,
        skillDescription: cleanDesc,
        skillMarkdown: cleanMarkdown,
        icon: skillIcon,
      });

      if (action === "export") {
        if (!pkg.ready) {
          addToast(t("marketplace.publishCheckFailedToast"), "warning");
          onOpenPublishModal(pkg);
          return;
        }
        const saved = await tauriBridge.pluginPublishExportUop(pkg.stagingId);
        if (saved) {
          addToast(
            t("marketplace.publishExportedToast", { path: saved }),
            "success"
          );
        }
        return;
      }

      if (pkg.ready) {
        onOpenPublishModal(pkg);
      } else {
        addToast(t("marketplace.publishCheckFailedToast"), "warning");
        onOpenPublishModal(pkg);
      }
    } catch (err) {
      addToast(
        t("marketplace.publishPrepareFailedToast", {
          reason: extractErrorMessage(err),
        }),
        "error"
      );
    } finally {
      setPackingSkill(null);
    }
  };

  const handleConfirmUnpublish = async (item: ManagedPublishedPlugin) => {
    const label = item.name || item.pluginId;
    try {
      setSubmittingUnpublish(true);
      const res = await usePluginStore
        .getState()
        .unpublishManagedPlugin(
          item.pluginId,
          unpublishReason.trim(),
          item.gatewayUrl
        );
      setLastUnpublishNotice({
        pluginId: item.pluginId,
        message: res.message,
        prUrl: res.prUrl,
      });
      setUnpublishingId(null);
      setUnpublishReason("");
      addToast(
        t("marketplace.unpublishSuccessToast", { name: label }),
        "success"
      );
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    } finally {
      setSubmittingUnpublish(false);
    }
  };

  const handleWithdrawSubmission = async (item: ManagedPublishedPlugin) => {
    const label = item.name || item.pluginId;
    const confirmed = await requestConfirm({
      title: t("marketplace.gov.withdrawConfirmTitle"),
      description: t("marketplace.gov.withdrawConfirmDesc", { name: label }),
      destructive: true,
    });
    if (!confirmed) return;
    try {
      setWithdrawingId(item.pluginId);
      await withdrawManagedSubmission(item.pluginId, item.gatewayUrl);
      addToast(
        t("marketplace.gov.withdrawSuccess", { name: label }),
        "success"
      );
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    } finally {
      setWithdrawingId(null);
    }
  };

  const handleUnlockAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    const token = adminTokenInput.trim();
    if (!token) return;
    try {
      setUnlockingAdmin(true);
      const unlocked = await unlockAdminMode(token);
      if (unlocked) {
        setAdminTokenInput("");
        setAdminTab("pending");
        addToast(
          t("marketplace.gov.actionSuccess", {
            message: t("marketplace.gov.adminUnlockedBadge"),
          }),
          "success"
        );
      }
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    } finally {
      setUnlockingAdmin(false);
    }
  };

  const handleLockAdmin = async () => {
    try {
      setLockingAdmin(true);
      await lockAdminMode();
      setRejectTarget(null);
      setDeleteTarget(null);
      addToast(t("marketplace.gov.adminLockBtn"), "info");
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    } finally {
      setLockingAdmin(false);
    }
  };

  const handleRefreshAdminQueue = async () => {
    try {
      await fetchAdminQueue();
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    }
  };

  const handleAdminApprove = async (item: AdminQueueItem) => {
    try {
      setModeratingKey(`${item.pluginId}:approve`);
      const res = await moderateMarketplacePlugin(item.pluginId, "approve", {
        prNumber: item.prNumber ?? undefined,
      });
      addToast(
        t("marketplace.gov.actionSuccess", { message: res.message }),
        "success"
      );
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    } finally {
      setModeratingKey(null);
    }
  };

  const handleAdminRestore = async (item: AdminQueueItem) => {
    try {
      setModeratingKey(`${item.pluginId}:restore`);
      const res = await moderateMarketplacePlugin(item.pluginId, "restore");
      addToast(
        t("marketplace.gov.actionSuccess", { message: res.message }),
        "success"
      );
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    } finally {
      setModeratingKey(null);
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
    if (!rejectTarget || !rejectReason.trim()) return;
    try {
      setModeratingKey(`${rejectTarget.pluginId}:request_changes`);
      const res = await moderateMarketplacePlugin(
        rejectTarget.pluginId,
        "request_changes",
        {
          reason: rejectReason.trim(),
          prNumber: rejectTarget.prNumber ?? undefined,
        }
      );
      setRejectTarget(null);
      setRejectReason("");
      addToast(
        t("marketplace.gov.actionSuccess", { message: res.message }),
        "success"
      );
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    } finally {
      setModeratingKey(null);
    }
  };

  const handleAdminDeleteSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!deleteTarget || deleteConfirmText.trim() !== deleteTarget.pluginId) {
      return;
    }
    try {
      setModeratingKey(`${deleteTarget.pluginId}:delete`);
      const res = await moderateMarketplacePlugin(
        deleteTarget.pluginId,
        "delete",
        { prNumber: deleteTarget.prNumber ?? undefined }
      );
      setDeleteTarget(null);
      setDeleteConfirmText("");
      addToast(
        t("marketplace.gov.actionSuccess", { message: res.message }),
        "success"
      );
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    } finally {
      setModeratingKey(null);
    }
  };

  const activeQueueItems =
    adminTab === "pending" ? adminQueue.pending : adminQueue.yanked;

  return (
    <div className="max-w-3xl mx-auto flex flex-col gap-6 pb-6">
      {/* Top Mode Switcher Pill Bar */}
      <div className="flex items-center justify-center">
        <div
          role="tablist"
          aria-label={isEn ? "Creator mode" : "创作模式"}
          className="inline-flex items-center p-1 rounded-full bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "plugin"}
            onClick={() => setMode("plugin")}
            className={`h-8 px-4 rounded-full text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-all whitespace-nowrap ${
              mode === "plugin"
                ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary shadow-sm border border-light-outline-variant/60 dark:border-dark-outline-variant/60"
                : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
            }`}
          >
            <Code2 className="w-3.5 h-3.5" />
            <span>{t("marketplace.devModePlugin")}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "skill"}
            onClick={() => setMode("skill")}
            className={`h-8 px-4 rounded-full text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-all whitespace-nowrap ${
              mode === "skill"
                ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary shadow-sm border border-light-outline-variant/60 dark:border-dark-outline-variant/60"
                : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{t("marketplace.devModeSkill")}</span>
          </button>
        </div>
      </div>

      {mode === "plugin" ? (
        <>
          {/* Section 1: AI Plugin Prompt Builder & Standalone Template Export */}
          <section className="p-5 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface flex flex-col gap-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0">
                  <Sparkles className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-[15px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                    {t("marketplace.aiBuilderTitle")}
                  </h3>
                  <p className="text-[12.5px] leading-[19px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                    {t("marketplace.aiBuilderDesc")}
                  </p>
                </div>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-office-blue/10 dark:bg-dark-primary/20 text-office-blue dark:text-dark-primary text-[11px] font-medium whitespace-nowrap shrink-0">
                AI Prompt Kit
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="flex flex-col gap-1">
                <label className="text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface">
                  {t("marketplace.aiPluginNameLabel")}
                </label>
                <input
                  type="text"
                  value={pluginName}
                  onChange={(e) => setPluginName(e.target.value)}
                  placeholder="例如：番茄专注钟 / 合同条款比对"
                  className="h-9 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[13px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label className="text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface">
                  {t("marketplace.aiPluginIdLabel")}
                </label>
                <input
                  type="text"
                  value={customPluginId}
                  onChange={(e) => setCustomPluginId(e.target.value)}
                  placeholder={effectivePluginId}
                  className="h-9 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[12px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                />
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface">
                {t("marketplace.aiPluginDescLabel")}
              </label>
              <textarea
                rows={3}
                value={pluginDesc}
                onChange={(e) => setPluginDesc(e.target.value)}
                placeholder={t("marketplace.aiPluginDescPlaceholder")}
                className="p-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[13px] leading-[19px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue resize-y"
              />
            </div>

            {/* Category + Capability Checkboxes */}
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant mr-1">
                  {t("marketplace.aiCategoryLabel")}
                </span>
                {PLUGIN_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategory(cat)}
                    className={`h-7 px-2.5 rounded-full border text-[12px] transition-colors ${
                      category === cat
                        ? "bg-light-secondary-container dark:bg-dark-secondary-container border-office-blue text-office-blue dark:text-dark-primary font-medium"
                        : "border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/60"
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant mr-1">
                  {t("marketplace.aiCapabilitiesLabel")}
                </span>
                {CAPABILITY_OPTIONS.map((cap) => {
                  const active = capabilities.includes(cap.id);
                  return (
                    <button
                      key={cap.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => toggleCapability(cap.id)}
                      className={`h-7 px-2.5 rounded-full border text-[12px] inline-flex items-center gap-1 transition-colors ${
                        active
                          ? "bg-office-blue/10 dark:bg-dark-primary/20 border-office-blue text-office-blue dark:text-dark-primary font-medium"
                          : "border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/60"
                      }`}
                    >
                      {active && <Check className="w-3 h-3" />}
                      <span>{t(cap.labelKey)}</span>
                    </button>
                  );
                })}
              </div>

              {capabilities.includes("network") && (
                <input
                  type="text"
                  value={networkDomain}
                  onChange={(e) => setNetworkDomain(e.target.value)}
                  placeholder="允许访问的 API 域名，例如 api.github.com"
                  className="h-8 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[12px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                />
              )}

              <div className="text-[11.5px] font-mono text-light-on-surface-variant dark:text-dark-on-surface-variant">
                permissions: {JSON.stringify(resolvedPerms)}
              </div>
            </div>

            {/* Actions */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-light-outline-variant dark:border-dark-outline-variant">
              <button
                type="button"
                onClick={() => setShowPromptPreview((v) => !v)}
                className="text-[12.5px] text-office-blue dark:text-dark-primary hover:underline"
              >
                {showPromptPreview
                  ? t("marketplace.hidePromptPreview")
                  : t("marketplace.showPromptPreview")}
              </button>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleDownloadStarterZip}
                  className="h-8 px-3.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface text-[12.5px] font-medium inline-flex items-center gap-1.5 hover:border-office-blue"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>{t("marketplace.downloadStarterBtn")}</span>
                </button>

                <button
                  type="button"
                  onClick={() => void handleCopyPrompt()}
                  className="h-8 px-3.5 rounded-full bg-office-blue text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 hover:opacity-90"
                >
                  {copiedPrompt ? (
                    <Check className="w-3.5 h-3.5" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {copiedPrompt
                      ? t("marketplace.copiedPromptBtn")
                      : t("marketplace.copyPromptBtn")}
                  </span>
                </button>
              </div>
            </div>

            {showPromptPreview && (
              <pre className="p-3.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[11.5px] leading-[18px] font-mono text-light-on-surface dark:text-dark-on-surface overflow-x-auto max-h-72 overflow-y-auto whitespace-pre-wrap selectable-text">
                {generatedPrompt}
              </pre>
            )}
          </section>

          {/* Section 2: Local Directory Hot-Reload (Primary) + Dev Server URL (Advanced) */}
          <section className="p-5 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface flex flex-col gap-3.5">
            <div className="flex items-start justify-between gap-2">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
                  <FolderOpen className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-[15px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                    {t("marketplace.devCardTitle")}
                  </h3>
                  <p className="text-[12.5px] leading-[19px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                    {t("marketplace.devCardDesc")}
                  </p>
                </div>
              </div>
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[10.5px] font-medium whitespace-nowrap shrink-0">
                {t("marketplace.devLocalDirBadge")}
              </span>
            </div>

            {/* Primary: Local Directory Direct Mount */}
            <div className="p-3.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant/80 flex flex-col gap-2.5">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <p className="text-[12px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {t("marketplace.devLocalDirHint")}
                </p>
                <button
                  type="button"
                  disabled={mountingDir || !isDesktop}
                  onClick={() => void handleMountLocalDir()}
                  className="h-9 px-4 rounded-lg bg-office-blue text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 hover:opacity-90 disabled:opacity-50"
                >
                  {mountingDir ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <FolderOpen className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {mountingDir
                      ? t("marketplace.devMountingDir")
                      : t("marketplace.devPickDirBtn")}
                  </span>
                </button>
              </div>

              {!isDesktop && (
                <div className="text-[11.5px] text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                  <span>{t("marketplace.devDesktopOnlyNotice")}</span>
                </div>
              )}

              {devHistoryDirs.length > 0 && isDesktop && (
                <div className="flex flex-wrap items-center gap-1.5 pt-1 border-t border-light-outline-variant/60 dark:border-dark-outline-variant/60">
                  <span className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {t("marketplace.recentDevDirs")}
                  </span>
                  {devHistoryDirs.map((dir) => {
                    const folderLabel =
                      dir.split(/[\\/]/).filter(Boolean).pop() || dir;
                    return (
                      <span
                        key={dir}
                        title={dir}
                        className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-0.5 rounded-full bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[11px] text-light-on-surface dark:text-dark-on-surface"
                      >
                        <button
                          type="button"
                          disabled={mountingDir}
                          onClick={() => void handleMountLocalDir(dir)}
                          className="hover:text-office-blue dark:hover:text-dark-primary max-w-[220px] truncate"
                        >
                          {folderLabel}
                        </button>
                        <button
                          type="button"
                          onClick={() => void removeDevHistoryDir(dir)}
                          className="opacity-60 hover:opacity-100"
                          aria-label={t("common.delete")}
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Loaded Dev Plugins List */}
            {devPlugins.length > 0 && (
              <div className="flex flex-col gap-2">
                <div className="text-[12.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {t("marketplace.loadedDevPlugins", {
                    count: devPlugins.length,
                  })}
                </div>
                <div className="flex flex-col gap-2">
                  {devPlugins.map((dp) => {
                    const isReloading = reloadingId === dp.id;
                    const isLocalDir = Boolean(dp.devDir);
                    const autoReloadOn = dp.devAutoReload ?? true;
                    const isPreparingPublish = preparingDevDirId === dp.id;

                    return (
                      <div
                        key={dp.id}
                        className="px-3.5 py-2.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-2"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <button
                            type="button"
                            onClick={() => onSelectPlugin(dp.id)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span className="text-[13px] font-medium text-light-on-surface dark:text-dark-on-surface truncate">
                                {dp.name}
                              </span>
                              <span className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                                v{dp.version}
                              </span>
                              <span
                                className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium whitespace-nowrap shrink-0 ${
                                  isLocalDir
                                    ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                                    : "bg-office-blue/10 dark:bg-dark-primary/20 text-office-blue dark:text-dark-primary"
                                }`}
                              >
                                {isLocalDir
                                  ? t("marketplace.devSourceLocalDir")
                                  : t("marketplace.devSourceUrl")}
                              </span>
                            </div>
                            <div
                              title={dp.devDir ?? dp.devUrl}
                              className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate mt-0.5"
                            >
                              {dp.devDir ?? dp.devUrl}
                            </div>
                          </button>

                          {dp.kind !== "skill" && (
                            <button
                              type="button"
                              onClick={() => onOpenPluginWorkspace(dp)}
                              className="h-7 px-2.5 rounded-full bg-office-blue text-white text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 hover:opacity-90"
                            >
                              <ExternalLink className="w-3 h-3" />
                              <span>{t("marketplace.devOpenInWorkspaceBtn")}</span>
                            </button>
                          )}
                        </div>

                        {dp.loadError && (
                          <div className="px-2.5 py-1.5 rounded bg-light-error-container/50 dark:bg-dark-error-container/30 text-[11.5px] text-light-error dark:text-dark-error break-all">
                            {dp.loadError}
                          </div>
                        )}

                        <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-light-outline-variant/60 dark:border-dark-outline-variant/60">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {isLocalDir && (
                              <button
                                type="button"
                                onClick={() => void handleToggleAutoReload(dp)}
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
                            )}

                            <button
                              type="button"
                              disabled={isReloading}
                              onClick={() => onReloadPlugin(dp)}
                              className="h-7 px-2.5 rounded-full border border-office-blue/50 bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap hover:opacity-90 disabled:opacity-50"
                            >
                              <RefreshCw
                                className={`w-3 h-3 ${isReloading ? "animate-spin" : ""}`}
                              />
                              <span>{t("marketplace.hotReloadBtn")}</span>
                            </button>

                            {isLocalDir && (
                              <button
                                type="button"
                                disabled={isPreparingPublish}
                                onClick={() => void handlePackPublishFromDevDir(dp)}
                                className="h-7 px-2.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap hover:border-office-blue hover:text-office-blue dark:hover:text-dark-primary disabled:opacity-50"
                              >
                                {isPreparingPublish ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Rocket className="w-3 h-3" />
                                )}
                                <span>{t("marketplace.devPackPublishBtn")}</span>
                              </button>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              isLocalDir
                                ? void handleUnmountLocalDir(dp)
                                : onUninstallPlugin(dp)
                            }
                            className="h-7 px-2.5 rounded-full border border-light-error/40 text-light-error dark:text-dark-error text-[11.5px] inline-flex items-center gap-1 whitespace-nowrap hover:bg-light-error-container/40"
                          >
                            {isLocalDir ? (
                              <Unplug className="w-3 h-3" />
                            ) : (
                              <Trash2 className="w-3 h-3" />
                            )}
                            <span>
                              {isLocalDir
                                ? t("marketplace.devUnmountBtn")
                                : t("marketplace.uninstallBtn")}
                            </span>
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Secondary Collapsible: Advanced Dev Server URL Mode */}
            <div className="pt-2 border-t border-light-outline-variant/80 dark:border-dark-outline-variant/80 flex flex-col gap-2.5">
              <button
                type="button"
                onClick={() => setShowUrlAdvanced((v) => !v)}
                className="self-start inline-flex items-center gap-1.5 text-[12px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-office-blue dark:hover:text-dark-primary"
              >
                {showUrlAdvanced ? (
                  <ChevronDown className="w-3.5 h-3.5" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5" />
                )}
                <span>{t("marketplace.devUrlAdvancedToggle")}</span>
              </button>

              {showUrlAdvanced && (
                <div className="flex flex-col gap-2.5">
                  <form
                    onSubmit={(e) => void handleLoadDev(e)}
                    className="flex flex-col sm:flex-row gap-2"
                  >
                    <input
                      type="url"
                      value={devUrlInput}
                      onChange={(e) => setDevUrlInput(e.target.value)}
                      placeholder={t("marketplace.devUrlPlaceholder")}
                      className="flex-1 h-9 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[12px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                    />
                    <button
                      type="submit"
                      disabled={loadingDev}
                      className="h-9 px-4 rounded-lg border border-office-blue text-office-blue dark:text-dark-primary text-[13px] font-medium whitespace-nowrap hover:bg-office-blue/10 disabled:opacity-50 shrink-0"
                    >
                      {loadingDev
                        ? t("marketplace.loadingDev")
                        : t("marketplace.loadDevBtn")}
                    </button>
                  </form>

                  {devHistoryUrls.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                        {t("marketplace.recentDevUrls")}
                      </span>
                      {devHistoryUrls.map((url) => (
                        <span
                          key={url}
                          className="inline-flex items-center gap-1 pl-2.5 pr-1.5 py-0.5 rounded-full bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[11px] text-light-on-surface dark:text-dark-on-surface"
                        >
                          <button
                            type="button"
                            onClick={() => setDevUrlInput(url)}
                            className="hover:text-office-blue dark:hover:text-dark-primary max-w-[220px] truncate"
                          >
                            {url}
                          </button>
                          <button
                            type="button"
                            onClick={() => void removeDevHistoryUrl(url)}
                            className="opacity-60 hover:opacity-100"
                            aria-label={t("common.delete")}
                          >
                            <X className="w-3 h-3" />
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>

          {/* Section 3: One-Click Pack & Publish + Preserved Manual Developer Guide */}
          <section className="p-5 rounded-xl border border-office-blue/30 dark:border-dark-primary/35 bg-light-surface dark:bg-dark-surface flex flex-col gap-4">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="flex items-start gap-3">
                <div className="w-9 h-9 rounded-lg bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0">
                  <Rocket className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-[15px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                      {t("marketplace.publishCardTitle")}
                    </h3>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[11px] font-medium whitespace-nowrap">
                      {t("marketplace.publishCardBadge")}
                    </span>
                  </div>
                  <p className="text-[12.5px] leading-[19px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-1">
                    {t("marketplace.publishCardDesc")}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onOpenPublishModal()}
                className="h-9 px-4 rounded-lg bg-office-blue text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 hover:opacity-90 transition-opacity"
              >
                <Rocket className="w-3.5 h-3.5" />
                <span>{t("marketplace.publishStartBtn")}</span>
              </button>
            </div>

            {/* 3 Mini Visual Steps */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="p-2.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low flex items-center gap-2.5">
                <span className="w-5 h-5 rounded-full bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-[11px] font-semibold flex items-center justify-center shrink-0">
                  1
                </span>
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface truncate">
                    {t("marketplace.publishMiniStep1Title")}
                  </div>
                  <div className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                    {t("marketplace.publishMiniStep1Sub")}
                  </div>
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low flex items-center gap-2.5">
                <span className="w-5 h-5 rounded-full bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-[11px] font-semibold flex items-center justify-center shrink-0">
                  2
                </span>
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface truncate">
                    {t("marketplace.publishMiniStep2Title")}
                  </div>
                  <div className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                    {t("marketplace.publishMiniStep2Sub")}
                  </div>
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low flex items-center gap-2.5">
                <span className="w-5 h-5 rounded-full bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-[11px] font-semibold flex items-center justify-center shrink-0">
                  3
                </span>
                <div className="min-w-0">
                  <div className="text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface truncate">
                    {t("marketplace.publishMiniStep3Title")}
                  </div>
                  <div className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                    {t("marketplace.publishMiniStep3Sub")}
                  </div>
                </div>
              </div>
            </div>

            {/* Preserved Manual CLI / PR Developer Guide */}
            <div className="pt-3.5 border-t border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  <GitPullRequest className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0" />
                  <span>{t("marketplace.publishManualGuideLabel")}</span>
                </div>
                <a
                  href={OFFICIAL_REGISTRY_REPO_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-[12px] text-office-blue dark:text-dark-primary inline-flex items-center gap-1 hover:underline shrink-0"
                >
                  <span>universal-office-registry</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
              <ol className="list-decimal pl-5 space-y-1 text-[12px] leading-[19px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                <li>{t("marketplace.publishStep1")}</li>
                <li>{t("marketplace.publishStep2")}</li>
                <li>{t("marketplace.publishStep3")}</li>
              </ol>
            </div>
          </section>
        </>
      ) : (
        /* Zero-Code AI Skill Creator (SKILL.md Studio) */
        <section className="p-5 rounded-xl border border-indigo-500/30 dark:border-indigo-400/30 bg-light-surface dark:bg-dark-surface flex flex-col gap-4">
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 flex items-center justify-center shrink-0">
                <Sparkles className="w-4 h-4" />
              </div>
              <div>
                <h3 className="text-[15px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                  {t("marketplace.skillCreatorTitle")}
                </h3>
                <p className="text-[12.5px] leading-[19px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                  {t("marketplace.skillCreatorDesc")}
                </p>
              </div>
            </div>
            <span className="px-2 py-0.5 rounded-full bg-indigo-500/12 text-indigo-700 dark:text-indigo-300 text-[11px] font-medium whitespace-nowrap shrink-0">
              {isEn ? "No-code · SKILL.md" : "免代码 · SKILL.md"}
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="flex flex-col gap-1">
              <label className="text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface">
                {t("marketplace.skillCreatorName")}
              </label>
              <input
                type="text"
                value={skillName}
                onChange={(e) => setSkillName(e.target.value)}
                placeholder={
                  isEn
                    ? "e.g. Weekly Report Structuring Assistant"
                    : "例如：周报结构化提炼助手"
                }
                className="h-9 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[13px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
              />
            </div>

            <div className="flex flex-col gap-1">
              <label className="text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface">
                {t("marketplace.skillCreatorId")}
              </label>
              <input
                type="text"
                value={customSkillId}
                onChange={(e) => setCustomSkillId(e.target.value)}
                placeholder={effectiveSkillId}
                className="h-9 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[12px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
            <div className="sm:col-span-3 flex flex-col gap-1">
              <label className="text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface">
                {isEn ? "Version" : "版本号"}
              </label>
              <input
                type="text"
                value={skillVersion}
                onChange={(e) => setSkillVersion(e.target.value)}
                placeholder="1.0.0"
                className="h-9 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[12px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
              />
            </div>

            <div className="sm:col-span-9 flex flex-col gap-1">
              <label className="text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface">
                {isEn ? "Skill Icon" : "技能图标"}
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                {CURATED_SKILL_ICONS.map(({ id, label, Icon }) => {
                  const selected = skillIcon === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      title={label}
                      aria-label={label}
                      aria-pressed={selected}
                      onClick={() => setSkillIcon(id)}
                      className={`w-9 h-9 rounded-lg border flex items-center justify-center transition-colors ${
                        selected
                          ? "bg-light-secondary-container dark:bg-dark-secondary-container border-office-blue text-office-blue dark:text-dark-primary"
                          : "bg-light-surface-container-low dark:bg-dark-surface-container-low border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/60"
                      }`}
                    >
                      <Icon className="w-4 h-4" />
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant mr-1">
              {t("marketplace.skillCreatorCategory")}：
            </span>
            {SKILL_CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSkillCategory(cat)}
                className={`h-7 px-2.5 rounded-full border text-[12px] transition-colors ${
                  skillCategory === cat
                    ? "bg-light-secondary-container dark:bg-dark-secondary-container border-office-blue text-office-blue dark:text-dark-primary font-medium"
                    : "border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/60"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="flex flex-col gap-1">
            <label className="text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface">
              {t("marketplace.skillCreatorTrigger")}
            </label>
            <textarea
              rows={2}
              value={skillDescription}
              onChange={(e) => setSkillDescription(e.target.value)}
              placeholder={
                isEn
                  ? "1-2 sentences describing what this skill does and when to trigger it (shown on the marketplace card)"
                  : "1~2 句话说明此技能解决什么问题、何时触发（将直接展示在市场卡片上）"
              }
              className="p-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[13px] leading-[19px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue resize-y"
            />
          </div>

          {/* Full SKILL.md Editor with Live Char Count & Preview Toggle */}
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <label className="text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface">
                  {t("marketplace.skillCreatorMarkdown")}
                </label>
                <span className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {skillMarkdown.length} {isEn ? "chars" : "字符"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowSkillPreview((v) => !v)}
                className="h-7 px-2.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-[11.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue hover:text-office-blue dark:hover:text-dark-primary inline-flex items-center gap-1"
              >
                {showSkillPreview ? (
                  <>
                    <PenLine className="w-3 h-3" />
                    <span>{isEn ? "Edit" : "返回编辑"}</span>
                  </>
                ) : (
                  <>
                    <Eye className="w-3 h-3" />
                    <span>{t("marketplace.skillCreatorPreview")}</span>
                  </>
                )}
              </button>
            </div>

            {showSkillPreview ? (
              <div className="rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low overflow-hidden">
                <div className="px-3.5 py-2 border-b border-light-outline-variant/80 dark:border-dark-outline-variant/80 bg-light-surface-container/60 dark:bg-dark-surface-container/60">
                  <div className="text-[10.5px] font-mono uppercase tracking-wide text-light-on-surface-variant dark:text-dark-on-surface-variant mb-1">
                    YAML Frontmatter
                    {renderedSkillPreview.hasInlineFrontmatter
                      ? isEn
                        ? " (inline)"
                        : "（自定义）"
                      : isEn
                        ? " (auto-generated)"
                        : "（打包自动注入）"}
                  </div>
                  <pre className="font-mono text-[11.5px] leading-[18px] text-indigo-700 dark:text-indigo-300 whitespace-pre-wrap selectable-text">
                    {`---\n${renderedSkillPreview.frontmatter}\n---`}
                  </pre>
                </div>
                <pre className="p-3.5 font-mono text-[12px] leading-[20px] text-light-on-surface dark:text-dark-on-surface whitespace-pre-wrap max-h-80 overflow-y-auto selectable-text">
                  {renderedSkillPreview.body ||
                    (isEn ? "(Empty body)" : "（正文为空）")}
                </pre>
              </div>
            ) : (
              <textarea
                rows={12}
                value={skillMarkdown}
                onChange={(e) => setSkillMarkdown(e.target.value)}
                placeholder={DEFAULT_SKILL_MARKDOWN_TEMPLATE}
                className="p-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[12px] leading-[19px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue resize-y min-h-[220px]"
              />
            )}
          </div>

          {!isDesktop && (
            <div className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/25 text-amber-800 dark:text-amber-300 text-[12px] flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
              <span>{t("marketplace.publishDesktopOnly")}</span>
            </div>
          )}

          {/* Primary Action Bar */}
          <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-light-outline-variant dark:border-dark-outline-variant">
            <button
              type="button"
              disabled={packingSkill !== null}
              onClick={() => void prepareSkillPackage("export")}
              className="h-9 px-3.5 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low text-light-on-surface dark:text-dark-on-surface text-[12.5px] font-medium inline-flex items-center gap-1.5 hover:border-office-blue disabled:opacity-50"
            >
              {packingSkill === "export" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Download className="w-3.5 h-3.5" />
              )}
              <span>{isEn ? "Export Local .uop" : "导出本地 .uop"}</span>
            </button>

            <button
              type="button"
              disabled={packingSkill !== null}
              onClick={() => void prepareSkillPackage("publish")}
              className="h-9 px-4 rounded-lg bg-office-blue text-white text-[13px] font-medium inline-flex items-center gap-1.5 hover:opacity-90 disabled:opacity-50"
            >
              {packingSkill === "publish" ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Rocket className="w-3.5 h-3.5" />
              )}
              <span>{t("marketplace.skillCreatorPublishBtn")}</span>
            </button>
          </div>
        </section>
      )}

      {/* Bottom Section (visible in both modes): Developer Submissions & Lifecycle Console */}
      <section className="p-5 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface flex flex-col gap-3.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-light-surface-container dark:bg-dark-surface-container text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0">
              <KeyRound className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-[14.5px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                {t("marketplace.myPublishedTitle")}
              </h3>
            </div>
          </div>
          <button
            type="button"
            disabled={loadingSubmissionStatuses}
            onClick={() => {
              void Promise.all([
                refreshManagedPlugins(),
                fetchSubmissionStatuses(),
              ]);
            }}
            className="h-7 px-2.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue hover:text-office-blue dark:hover:text-dark-primary inline-flex items-center gap-1 shrink-0 disabled:opacity-55"
          >
            <RefreshCw
              className={`w-3 h-3 ${
                loadingSubmissionStatuses ? "animate-spin" : ""
              }`}
            />
            <span>{t("marketplace.gov.refreshStatuses")}</span>
          </button>
        </div>

        {lastUnpublishNotice && (
          <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-[12px] flex items-start justify-between gap-2">
            <div className="flex items-start gap-2 min-w-0">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-1 min-w-0">
                <div className="break-words">{lastUnpublishNotice.message}</div>
                {lastUnpublishNotice.prUrl && (
                  <a
                    href={lastUnpublishNotice.prUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 font-medium underline hover:opacity-80"
                  >
                    <span>
                      {isEn ? "View unpublish PR" : "查看下架审核 PR"}
                    </span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setLastUnpublishNotice(null)}
              aria-label={t("common.close")}
              className="opacity-70 hover:opacity-100 shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {managedPlugins.length === 0 ? (
          <p className="text-[12.5px] leading-[19px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {t("marketplace.myPublishedEmpty")}
          </p>
        ) : (
          <div className="flex flex-col gap-2">
            {managedPlugins.map((item) => {
              const displayName = item.name || item.pluginId;
              const isSkill = item.kind === "skill";
              const dateLabel = formatPublishedAt(item.publishedAt, isEn);
              const isConfirming = unpublishingId === item.pluginId;
              const statusInfo = submissionStatuses[item.pluginId];
              const rawStatus = statusInfo?.status;
              const statusBadge = getGovernanceStatusBadge(rawStatus, t);
              const hasFeedback = Boolean(
                (rawStatus === "changes_requested" || rawStatus === "yanked") &&
                  statusInfo?.feedback?.trim()
              );
              const isWithdrawing = withdrawingId === item.pluginId;

              return (
                <div
                  key={item.pluginId}
                  className="rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low overflow-hidden"
                >
                  <div className="px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="text-[13px] font-medium text-light-on-surface dark:text-dark-on-surface truncate">
                          {displayName}
                        </span>
                        {item.version && (
                          <span className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                            v{item.version}
                          </span>
                        )}
                        <span
                          className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium whitespace-nowrap ${
                            isSkill
                              ? "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300"
                              : "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant"
                          }`}
                        >
                          {isSkill
                            ? isEn
                              ? "AI Skill"
                              : "AI 技能"
                            : isEn
                              ? "Plugin"
                              : "插件"}
                        </span>
                        {statusBadge && (
                          <span
                            className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium whitespace-nowrap ${statusBadge.cls}`}
                          >
                            {statusBadge.label}
                          </span>
                        )}
                        {item.hasManageToken ? (
                          <span className="px-1.5 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 text-[10px] font-medium inline-flex items-center gap-1 whitespace-nowrap">
                            <Check className="w-2.5 h-2.5" />
                            <span>
                              {isEn ? "Token saved" : "已保存管理凭证"}
                            </span>
                          </span>
                        ) : (
                          <span className="px-1.5 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant text-[10px] whitespace-nowrap">
                            {isEn ? "No token" : "无管理凭证"}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-2 mt-0.5 text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant flex-wrap">
                        <span className="font-mono truncate">
                          {item.pluginId}
                        </span>
                        {dateLabel && (
                          <>
                            <span className="opacity-40">·</span>
                            <span>{dateLabel}</span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {rawStatus === "pending_review" ? (
                        <>
                          {statusInfo?.prUrl && (
                            <a
                              href={statusInfo.prUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="h-7 px-2.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-[11.5px] font-medium text-office-blue dark:text-dark-primary inline-flex items-center gap-1 whitespace-nowrap hover:border-office-blue"
                            >
                              <GitPullRequest className="w-3 h-3" />
                              <span>{isEn ? "View PR" : "查看审核 PR"}</span>
                            </a>
                          )}
                          <button
                            type="button"
                            disabled={!item.hasManageToken || isWithdrawing}
                            onClick={() => void handleWithdrawSubmission(item)}
                            className="h-7 px-3 rounded-full border border-amber-500/45 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-[12px] font-medium inline-flex items-center gap-1 whitespace-nowrap hover:bg-amber-500/20 disabled:opacity-45 disabled:cursor-not-allowed"
                          >
                            {isWithdrawing ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Undo2 className="w-3 h-3" />
                            )}
                            <span>{t("marketplace.gov.withdrawBtn")}</span>
                          </button>
                        </>
                      ) : rawStatus === "changes_requested" ||
                        rawStatus === "yanked" ||
                        rawStatus === "withdrawn" ? (
                        <button
                          type="button"
                          onClick={() => onOpenPublishModal()}
                          className="h-7 px-3 rounded-full border border-office-blue/50 bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-[12px] font-medium inline-flex items-center gap-1 whitespace-nowrap hover:opacity-90"
                        >
                          <Rocket className="w-3 h-3" />
                          <span>{t("marketplace.gov.resubmitBtn")}</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={!item.hasManageToken || submittingUnpublish}
                          title={
                            !item.hasManageToken
                              ? isEn
                                ? "No management token stored in OS keyring"
                                : "本机钥匙串中未保存该作品的管理凭证"
                              : undefined
                          }
                          onClick={() => {
                            if (isConfirming) {
                              setUnpublishingId(null);
                              setUnpublishReason("");
                            } else {
                              setUnpublishingId(item.pluginId);
                              setUnpublishReason("");
                            }
                          }}
                          className="h-7 px-3 rounded-full border border-light-error/40 text-light-error dark:text-dark-error text-[12px] font-medium whitespace-nowrap hover:bg-light-error-container/40 disabled:opacity-45 disabled:cursor-not-allowed shrink-0"
                        >
                          {t("marketplace.unpublishBtn")}
                        </button>
                      )}
                    </div>
                  </div>

                  {hasFeedback && (
                    <div
                      className={`mx-3.5 mb-2.5 p-2.5 rounded-lg border text-[12px] leading-[18px] flex items-start gap-2 ${
                        rawStatus === "yanked"
                          ? "bg-orange-500/[0.08] border-orange-500/25 text-orange-800 dark:text-orange-300"
                          : "bg-red-500/[0.08] border-red-500/25 text-red-700 dark:text-red-300"
                      }`}
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                      <div className="min-w-0 break-words">
                        <span className="font-semibold">
                          {t("marketplace.gov.feedbackLabel")}：
                        </span>
                        <span>{statusInfo?.feedback}</span>
                      </div>
                    </div>
                  )}

                  {isConfirming && (
                    <div className="px-3.5 py-3 border-t border-light-outline-variant/80 dark:border-dark-outline-variant/80 bg-light-surface dark:bg-dark-surface flex flex-col gap-2.5">
                      <div className="space-y-0.5">
                        <div className="text-[12.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                          {t("marketplace.unpublishConfirmTitle", {
                            name: displayName,
                          })}
                        </div>
                        <p className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {t("marketplace.unpublishConfirmDesc")}
                        </p>
                      </div>
                      <input
                        type="text"
                        value={unpublishReason}
                        onChange={(e) => setUnpublishReason(e.target.value)}
                        placeholder={t("marketplace.unpublishReasonPlaceholder")}
                        className="h-8 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-light-error"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          disabled={submittingUnpublish}
                          onClick={() => {
                            setUnpublishingId(null);
                            setUnpublishReason("");
                          }}
                          className="h-7 px-3 rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface disabled:opacity-50"
                        >
                          {t("common.cancel")}
                        </button>
                        <button
                          type="button"
                          disabled={submittingUnpublish}
                          onClick={() => void handleConfirmUnpublish(item)}
                          className="h-7 px-3.5 rounded-full bg-light-error dark:bg-dark-error text-white dark:text-black text-[12px] font-medium inline-flex items-center gap-1 hover:opacity-90 disabled:opacity-50"
                        >
                          {submittingUnpublish && (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          )}
                          <span>{t("marketplace.unpublishBtn")}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Collapsible Marketplace Admin Governance Section (collapsed by default) */}
      <section className="rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface overflow-hidden">
        <button
          type="button"
          onClick={() => {
            const next = !adminExpanded;
            setAdminExpanded(next);
            if (next && adminUnlocked) {
              void handleRefreshAdminQueue();
            }
          }}
          aria-expanded={adminExpanded}
          className="w-full px-5 py-3.5 flex items-center justify-between gap-3 text-left hover:bg-light-surface-container-low/70 dark:hover:bg-dark-surface-container-low/70 transition-colors"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                adminUnlocked
                  ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                  : "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant"
              }`}
            >
              <ShieldAlert className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[14px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                  {t("marketplace.gov.adminSectionTitle")}
                </span>
                {adminUnlocked && (
                  <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-800 dark:text-amber-300 text-[10.5px] font-medium whitespace-nowrap">
                    {t("marketplace.gov.adminUnlockedBadge")}
                  </span>
                )}
              </div>
              <p className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate mt-0.5">
                {t("marketplace.gov.adminSectionDesc")}
              </p>
            </div>
          </div>
          {adminExpanded ? (
            <ChevronDown className="w-4 h-4 text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0" />
          ) : (
            <ChevronRight className="w-4 h-4 text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0" />
          )}
        </button>

        {adminExpanded && (
          <div className="px-5 pb-5 pt-3 border-t border-light-outline-variant/80 dark:border-dark-outline-variant/80 flex flex-col gap-3.5">
            {!adminUnlocked ? (
              <form
                onSubmit={(e) => void handleUnlockAdmin(e)}
                className="flex flex-col sm:flex-row gap-2"
              >
                <input
                  type="password"
                  value={adminTokenInput}
                  onChange={(e) => setAdminTokenInput(e.target.value)}
                  placeholder={t("marketplace.gov.adminTokenPlaceholder")}
                  className="flex-1 h-9 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[12px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                />
                <button
                  type="submit"
                  disabled={unlockingAdmin || !adminTokenInput.trim()}
                  className="h-9 px-4 rounded-lg bg-office-blue text-white text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 hover:opacity-90 disabled:opacity-50"
                >
                  {unlockingAdmin ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <KeyRound className="w-3.5 h-3.5" />
                  )}
                  <span>{t("marketplace.gov.adminUnlockBtn")}</span>
                </button>
              </form>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div
                    role="tablist"
                    className="inline-flex items-center p-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={adminTab === "pending"}
                      onClick={() => setAdminTab("pending")}
                      className={`h-7 px-3 rounded-full text-[12px] font-medium transition-colors whitespace-nowrap ${
                        adminTab === "pending"
                          ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary shadow-sm"
                          : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                      }`}
                    >
                      {t("marketplace.gov.adminPendingTab", {
                        count: adminQueue.pending.length,
                      })}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={adminTab === "yanked"}
                      onClick={() => setAdminTab("yanked")}
                      className={`h-7 px-3 rounded-full text-[12px] font-medium transition-colors whitespace-nowrap ${
                        adminTab === "yanked"
                          ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary shadow-sm"
                          : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                      }`}
                    >
                      {t("marketplace.gov.adminYankedTab", {
                        count: adminQueue.yanked.length,
                      })}
                    </button>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={loadingAdminQueue}
                      onClick={() => void handleRefreshAdminQueue()}
                      aria-label={t("common.refresh")}
                      className="h-7 px-2.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue hover:text-office-blue dark:hover:text-dark-primary inline-flex items-center gap-1 disabled:opacity-55"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${
                          loadingAdminQueue ? "animate-spin" : ""
                        }`}
                      />
                      <span>{t("common.refresh")}</span>
                    </button>
                    <button
                      type="button"
                      disabled={lockingAdmin}
                      onClick={() => void handleLockAdmin()}
                      className="h-7 px-2.5 rounded-full border border-light-error/40 text-light-error dark:text-dark-error text-[11.5px] font-medium inline-flex items-center gap-1 hover:bg-light-error-container/40 disabled:opacity-50"
                    >
                      <Lock className="w-3 h-3" />
                      <span>{t("marketplace.gov.adminLockBtn")}</span>
                    </button>
                  </div>
                </div>

                {activeQueueItems.length === 0 ? (
                  <p className="py-4 text-center text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-dashed border-light-outline-variant dark:border-dark-outline-variant">
                    {loadingAdminQueue
                      ? isEn
                        ? "Loading queue..."
                        : "正在拉取治理队列..."
                      : t("marketplace.gov.adminQueueEmpty")}
                  </p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {activeQueueItems.map((item) => {
                      const displayName = item.name || item.pluginId;
                      const statusBadge = getGovernanceStatusBadge(
                        item.status,
                        t
                      );
                      const isSkill = item.kind === "skill";
                      const dateLabel = item.updatedAt
                        ? formatPublishedAt(item.updatedAt, isEn)
                        : "";
                      const isBusy = moderatingKey !== null;
                      const isApproving =
                        moderatingKey === `${item.pluginId}:approve`;
                      const isRestoring =
                        moderatingKey === `${item.pluginId}:restore`;

                      return (
                        <div
                          key={`${adminTab}:${item.pluginId}:${item.prNumber ?? "none"}`}
                          className="p-3.5 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low flex flex-col gap-2"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2.5">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-[13px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                                  {displayName}
                                </span>
                                {item.version && (
                                  <span className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                    v{item.version}
                                  </span>
                                )}
                                <span
                                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium whitespace-nowrap ${
                                    isSkill
                                      ? "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300"
                                      : "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant"
                                  }`}
                                >
                                  {isSkill
                                    ? isEn
                                      ? "AI Skill"
                                      : "AI 技能"
                                    : isEn
                                      ? "Plugin"
                                      : "插件"}
                                </span>
                                {statusBadge && (
                                  <span
                                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium whitespace-nowrap ${statusBadge.cls}`}
                                  >
                                    {statusBadge.label}
                                  </span>
                                )}
                              </div>
                              <div className="mt-1 flex items-center gap-2 flex-wrap text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                <span className="font-mono truncate">
                                  {item.pluginId}
                                </span>
                                {item.author && (
                                  <>
                                    <span className="opacity-40">·</span>
                                    <span>{item.author}</span>
                                  </>
                                )}
                                {dateLabel && (
                                  <>
                                    <span className="opacity-40">·</span>
                                    <span>{dateLabel}</span>
                                  </>
                                )}
                                {item.prUrl && (
                                  <>
                                    <span className="opacity-40">·</span>
                                    <a
                                      href={item.prUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-0.5 text-office-blue dark:text-dark-primary hover:underline font-mono"
                                    >
                                      <GitPullRequest className="w-3 h-3" />
                                      <span>
                                        {item.prNumber ? `#${item.prNumber}` : "PR"}
                                      </span>
                                    </a>
                                  </>
                                )}
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                              {adminTab === "pending" ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleAdminApprove(item)}
                                    className="h-7 px-2.5 rounded-full bg-emerald-600 text-white text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap hover:bg-emerald-700 disabled:opacity-50"
                                  >
                                    {isApproving ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <Check className="w-3 h-3" />
                                    )}
                                    <span>
                                      {t("marketplace.gov.adminApproveBtn")}
                                    </span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => {
                                      setRejectTarget(item);
                                      setRejectReason(item.feedback ?? "");
                                    }}
                                    className="h-7 px-2.5 rounded-full border border-amber-500/45 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap hover:bg-amber-500/20 disabled:opacity-50"
                                  >
                                    <AlertTriangle className="w-3 h-3" />
                                    <span>
                                      {t("marketplace.gov.adminRejectBtn")}
                                    </span>
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleAdminRestore(item)}
                                  className="h-7 px-2.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap hover:bg-emerald-500/20 disabled:opacity-50"
                                >
                                  {isRestoring ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <RotateCcw className="w-3 h-3" />
                                  )}
                                  <span>
                                    {t("marketplace.gov.adminRestoreBtn")}
                                  </span>
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={isBusy}
                                onClick={() => {
                                  setDeleteTarget(item);
                                  setDeleteConfirmText("");
                                }}
                                className="h-7 px-2.5 rounded-full border border-red-500/45 bg-red-500/10 text-red-700 dark:text-red-300 text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap hover:bg-red-500/20 disabled:opacity-50"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>
                                  {t("marketplace.gov.adminDeleteBtn")}
                                </span>
                              </button>
                            </div>
                          </div>

                          {item.feedback && (
                            <div className="px-2.5 py-1.5 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant/70 dark:border-dark-outline-variant/70 text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant break-words">
                              <span className="font-medium text-light-on-surface dark:text-dark-on-surface">
                                {t("marketplace.gov.feedbackLabel")}：
                              </span>
                              <span>{item.feedback}</span>
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </section>

      {/* Admin Reject / Request Changes Modal */}
      {rejectTarget && (
        <div
          onClick={() => {
            if (moderatingKey === null) setRejectTarget(null);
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
                  {t("marketplace.gov.rejectModalTitle", {
                    name: rejectTarget.name || rejectTarget.pluginId,
                  })}
                </h3>
                <p className="mt-1 text-[12px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {t("marketplace.gov.rejectModalDesc")}
                </p>
              </div>
              <button
                type="button"
                disabled={moderatingKey !== null}
                onClick={() => setRejectTarget(null)}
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
                disabled={moderatingKey !== null}
                onClick={() => setRejectTarget(null)}
                className="h-8 px-3.5 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] text-light-on-surface dark:text-dark-on-surface disabled:opacity-50"
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                disabled={!rejectReason.trim() || moderatingKey !== null}
                className="h-8 px-4 rounded-lg bg-amber-600 text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 hover:bg-amber-700 disabled:opacity-50"
              >
                {moderatingKey ===
                  `${rejectTarget.pluginId}:request_changes` && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>{t("marketplace.gov.rejectSubmitBtn")}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Admin Hard Delete Confirmation Modal */}
      {deleteTarget && (
        <div
          onClick={() => {
            if (moderatingKey === null) setDeleteTarget(null);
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
                  {t("marketplace.gov.deleteModalTitle", {
                    name: deleteTarget.name || deleteTarget.pluginId,
                  })}
                </h3>
                <p className="mt-1 text-[12px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant break-words">
                  {t("marketplace.gov.deleteModalDesc", {
                    id: deleteTarget.pluginId,
                  })}
                </p>
              </div>
              <button
                type="button"
                disabled={moderatingKey !== null}
                onClick={() => setDeleteTarget(null)}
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
              placeholder={t("marketplace.gov.deleteConfirmPlaceholder", {
                id: deleteTarget.pluginId,
              })}
              className="h-9 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[12px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-red-500"
            />

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={moderatingKey !== null}
                onClick={() => setDeleteTarget(null)}
                className="h-8 px-3.5 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] text-light-on-surface dark:text-dark-on-surface disabled:opacity-50"
              >
                {t("common.cancel")}
              </button>
              <button
                type="submit"
                disabled={
                  deleteConfirmText.trim() !== deleteTarget.pluginId ||
                  moderatingKey !== null
                }
                className="h-8 px-4 rounded-lg bg-light-error dark:bg-dark-error text-white dark:text-black text-[12.5px] font-medium inline-flex items-center gap-1.5 hover:opacity-90 disabled:opacity-45"
              >
                {moderatingKey === `${deleteTarget.pluginId}:delete` && (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                )}
                <span>{t("marketplace.gov.deleteSubmitBtn")}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
