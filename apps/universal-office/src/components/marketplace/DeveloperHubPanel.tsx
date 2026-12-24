import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpDown,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Eye,
  FolderOpen,
  GitPullRequest,
  KeyRound,
  Layers,
  LayoutGrid,
  List,
  Loader2,
  Lock,
  MoreHorizontal,
  PackagePlus,
  Palette,
  Pause,
  PenLine,
  Plus,
  Radio,
  RefreshCw,
  Rocket,
  RotateCcw,
  Search,
  ShieldAlert,
  Sparkles,
  Trash2,
  Undo2,
  Unplug,
  Upload,
  X,
} from "lucide-react";
import {
  buildAiIconDesignPrompt,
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
import { MarketplaceIcon } from "@/components/marketplace/PluginCard";
import { ThemeCreatorStudio } from "@/components/marketplace/ThemeCreatorStudio";
import { useT } from "@/i18n";
import { agentRuntime } from "@/runtime/agentRuntime";
import { isSafeColorLiteral } from "@/runtime/themeLoader";
import {
  isTauriRuntime,
  tauriBridge,
  type AdminQueueItem,
  type ManagedPublishedPlugin,
  type PreparedPublishPackage,
} from "@/services/tauriBridge";
import {
  extractErrorMessage,
  formatBytesCompact,
  OFFICIAL_REGISTRY_REPO_URL,
  usePluginStore,
  type CatalogPluginItem,
  type DevTestedUopRecord,
} from "@/stores/pluginStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

export type DevMode = "plugin" | "skill" | "theme" | "published";

type WorksStatusFilter =
  | "all"
  | "attention"
  | "pending_review"
  | "published"
  | "withdrawn";
type WorksKindFilter = "all" | "plugin" | "skill" | "theme";
type WorksSortBy = "status" | "newest" | "name";
type WorksViewMode = "list" | "grid";

const WORKS_PAGE_SIZE = 10;

const DEV_CREATOR_MODES: Array<{
  id: DevMode;
  labelKey?:
    | "marketplace.devModePlugin"
    | "marketplace.devModeSkill"
    | "marketplace.devModeTheme";
  fallbackLabel?: { zh: string; en: string };
  Icon: typeof Code2;
}> = [
  { id: "plugin", labelKey: "marketplace.devModePlugin", Icon: Code2 },
  { id: "skill", labelKey: "marketplace.devModeSkill", Icon: Sparkles },
  { id: "theme", labelKey: "marketplace.devModeTheme", Icon: Palette },
  {
    id: "published",
    fallbackLabel: { zh: "我的作品", en: "My Works" },
    Icon: Layers,
  },
];

function normalizeManagedKind(kind?: string): "plugin" | "skill" | "theme" {
  if (kind === "skill") return "skill";
  if (kind === "theme") return "theme";
  return "plugin";
}

function getStatusSortRank(status: string | undefined): number {
  if (status === "changes_requested" || status === "yanked") return 0;
  if (status === "pending_review") return 1;
  if (status === "published" || !status) return 2;
  if (status === "withdrawn") return 3;
  return 4;
}

function computeClampedMenuPos(
  rect: DOMRect,
  menuWidth: number,
  menuHeight: number,
  align: "left" | "right" = "right"
): { top: number; left: number } {
  const margin = 8;
  const rawLeft = align === "right" ? rect.right - menuWidth : rect.left;
  const left = Math.max(
    margin,
    Math.min(rawLeft, window.innerWidth - menuWidth - margin)
  );
  let top = rect.bottom + 4;
  if (top + menuHeight > window.innerHeight - margin) {
    top = rect.top - menuHeight - 4;
  }
  top = Math.max(margin, Math.min(top, window.innerHeight - menuHeight - margin));
  return { top, left };
}

const CAPABILITY_OPTIONS: Array<{
  id: AiPluginCapabilityId;
  labelKey:
    | "marketplace.aiCapStorage"
    | "marketplace.aiCapAi"
    | "marketplace.aiCapNotes"
    | "marketplace.aiCapFiles"
    | "marketplace.aiCapNet"
    | "marketplace.aiCapOverlay";
}> = [
  { id: "storage", labelKey: "marketplace.aiCapStorage" },
  { id: "ai", labelKey: "marketplace.aiCapAi" },
  { id: "notesRead", labelKey: "marketplace.aiCapNotes" },
  { id: "files", labelKey: "marketplace.aiCapFiles" },
  { id: "network", labelKey: "marketplace.aiCapNet" },
  { id: "overlay", labelKey: "marketplace.aiCapOverlay" },
];

const MAX_PERSISTED_SKILL_SVG_BYTES = 16 * 1024;
const MAX_UPLOAD_SKILL_SVG_BYTES = 64 * 1024;

type SkillSvgValidationResult =
  | { ok: true; svg: string; bytes: number }
  | { ok: false; reasonZh: string; reasonEn: string };

function getUtf8ByteLength(text: string): number {
  return new TextEncoder().encode(text).length;
}

function ensureSvgXmlns(svg: string): string {
  const trimmed = svg.trim();
  const openTagEnd = trimmed.indexOf(">");
  if (openTagEnd > 0 && /\bxmlns\s*=/i.test(trimmed.slice(0, openTagEnd + 1))) {
    return trimmed;
  }
  return trimmed.replace(
    /^<svg\b/i,
    '<svg xmlns="http://www.w3.org/2000/svg"'
  );
}

function validateSkillSvg(
  raw: string,
  maxBytes = MAX_UPLOAD_SKILL_SVG_BYTES
): SkillSvgValidationResult {
  const trimmed = raw
    .trim()
    .replace(/^<\?xml\b[\s\S]*?\?>\s*/i, "")
    .trim();
  if (!trimmed) {
    return {
      ok: false,
      reasonZh: "SVG 内容为空",
      reasonEn: "SVG content is empty",
    };
  }
  if (!/^<svg\b/i.test(trimmed) || !/<\/svg>\s*$/i.test(trimmed)) {
    return {
      ok: false,
      reasonZh: "必须是完整的 <svg>...</svg> 源码",
      reasonEn: "Must be a complete <svg>...</svg> document",
    };
  }
  const normalized = ensureSvgXmlns(trimmed);
  const bytes = getUtf8ByteLength(normalized);
  if (bytes > maxBytes) {
    const limitKb = Math.round(maxBytes / 1024);
    return {
      ok: false,
      reasonZh: `SVG 体积超过 ${limitKb} KB 上限`,
      reasonEn: `SVG exceeds the ${limitKb} KB size limit`,
    };
  }
  if (/<script\b/i.test(normalized)) {
    return {
      ok: false,
      reasonZh: "禁止包含 <script> 标签",
      reasonEn: "<script> tags are not allowed",
    };
  }
  if (/<foreignObject\b/i.test(normalized)) {
    return {
      ok: false,
      reasonZh: "禁止包含 <foreignObject> 标签",
      reasonEn: "<foreignObject> tags are not allowed",
    };
  }
  if (/<(?:animate|set)\b/i.test(normalized)) {
    return {
      ok: false,
      reasonZh: "仅支持静态 SVG，禁止 <animate>/<set>",
      reasonEn: "Only static SVG is allowed (<animate>/<set> forbidden)",
    };
  }
  if (/(?:^|[\s<>/"'])on[a-z]+\s*=/i.test(normalized)) {
    return {
      ok: false,
      reasonZh: "禁止包含内联事件属性 (on*=)",
      reasonEn: "Inline event attributes (on*=) are not allowed",
    };
  }
  if (/\bxlink:href\s*=/i.test(normalized)) {
    return {
      ok: false,
      reasonZh: "禁止包含 xlink:href 引用",
      reasonEn: "xlink:href attributes are not allowed",
    };
  }
  if (/javascript:|vbscript:|data\s*:\s*text\/html/i.test(normalized)) {
    return {
      ok: false,
      reasonZh: "禁止包含不安全协议 (javascript:/vbscript:/data:text/html)",
      reasonEn: "Unsafe URI protocols are not allowed",
    };
  }
  if (/<!DOCTYPE\b|<!ENTITY\b/i.test(normalized)) {
    return {
      ok: false,
      reasonZh: "禁止包含 DOCTYPE 或 ENTITY 声明",
      reasonEn: "DOCTYPE and ENTITY declarations are not allowed",
    };
  }
  if (/@import\b/i.test(normalized)) {
    return {
      ok: false,
      reasonZh: "禁止包含 @import 外部样式导入",
      reasonEn: "@import directives are not allowed",
    };
  }
  const withoutStandardXmlns = normalized.replace(
    /\bxmlns(?::(?:svg|xlink))?\s*=\s*(['"])https?:\/\/www\.w3\.org\/(?:2000\/svg|1999\/xlink)\1/gi,
    ""
  );
  if (/url\s*\(\s*['"]?(?!#)/i.test(withoutStandardXmlns)) {
    return {
      ok: false,
      reasonZh: "禁止引用外部 url() 资源（仅允许本地 #id 渐变/裁切）",
      reasonEn: "External url() references are not allowed (local #id only)",
    };
  }
  if (/https?:\/\//i.test(withoutStandardXmlns)) {
    return {
      ok: false,
      reasonZh: "禁止包含 http(s):// 外链地址",
      reasonEn: "External http(s):// links are not allowed",
    };
  }
  return { ok: true, svg: normalized, bytes };
}

function extractSvgFromAiText(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^```(?:svg|xml|html)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  const match = cleaned.match(/<svg\b[\s\S]*?<\/svg>/i);
  return match ? match[0].trim() : null;
}

function encodeSvgUtf8DataUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(ensureSvgXmlns(svg))}`;
}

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

const DEV_HUB_DRAFT_LS_KEY = "uoffice:dev_hub_draft_v1";

const DEFAULT_PLUGIN_DRAFT = {
  pluginName: "番茄专注钟",
  customPluginId: "",
  pluginDesc:
    "提供 25/5 分钟番茄钟倒计时、自定义专注任务标签、本地持久化专注历史与今日统计，支持 AI 副驾查询和补录专注记录。",
  category: "思维创意" as PluginCategory,
  capabilities: ["storage", "ai"] as AiPluginCapabilityId[],
  networkDomain: "",
};

const DEFAULT_SKILL_DRAFT = {
  skillName: "周报结构化提炼助手",
  customSkillId: "",
  skillVersion: "1.0.0",
  skillCategory: "写作润色" as (typeof SKILL_CATEGORIES)[number],
  skillDescription:
    "将零散的工作记录、聊天消息与待办事项快速提炼为结构化周报、风险卡点与下周行动清单。",
  skillIcon: "sparkles",
  skillIconSvg: "",
  skillMarkdown: DEFAULT_SKILL_MARKDOWN_TEMPLATE,
};

interface PersistedDevHubDraft {
  mode: DevMode;
  pluginName: string;
  customPluginId: string;
  pluginDesc: string;
  category: PluginCategory;
  capabilities: AiPluginCapabilityId[];
  networkDomain: string;
  skillName: string;
  customSkillId: string;
  skillVersion: string;
  skillCategory: (typeof SKILL_CATEGORIES)[number];
  skillDescription: string;
  skillIcon: string;
  skillIconSvg: string;
  skillMarkdown: string;
}

const VALID_CAPABILITY_IDS = new Set<AiPluginCapabilityId>([
  "storage",
  "ai",
  "notesRead",
  "files",
  "network",
  "overlay",
]);

function loadDevHubDraft(): PersistedDevHubDraft {
  const defaults: PersistedDevHubDraft = {
    mode: "plugin",
    ...DEFAULT_PLUGIN_DRAFT,
    ...DEFAULT_SKILL_DRAFT,
  };
  if (typeof window === "undefined") return defaults;
  try {
    const raw = window.localStorage.getItem(DEV_HUB_DRAFT_LS_KEY);
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<PersistedDevHubDraft>;
    if (!parsed || typeof parsed !== "object") return defaults;
    const validCaps = Array.isArray(parsed.capabilities)
      ? parsed.capabilities.filter((c): c is AiPluginCapabilityId =>
          VALID_CAPABILITY_IDS.has(c as AiPluginCapabilityId)
        )
      : defaults.capabilities;
    return {
      mode:
        parsed.mode === "skill"
          ? "skill"
          : parsed.mode === "theme"
          ? "theme"
          : parsed.mode === "published"
          ? "published"
          : "plugin",
      pluginName:
        typeof parsed.pluginName === "string"
          ? parsed.pluginName
          : defaults.pluginName,
      customPluginId:
        typeof parsed.customPluginId === "string"
          ? parsed.customPluginId
          : defaults.customPluginId,
      pluginDesc:
        typeof parsed.pluginDesc === "string"
          ? parsed.pluginDesc
          : defaults.pluginDesc,
      category: PLUGIN_CATEGORIES.includes(parsed.category as PluginCategory)
        ? (parsed.category as PluginCategory)
        : defaults.category,
      capabilities: validCaps,
      networkDomain:
        typeof parsed.networkDomain === "string"
          ? parsed.networkDomain
          : defaults.networkDomain,
      skillName:
        typeof parsed.skillName === "string"
          ? parsed.skillName
          : defaults.skillName,
      customSkillId:
        typeof parsed.customSkillId === "string"
          ? parsed.customSkillId
          : defaults.customSkillId,
      skillVersion:
        typeof parsed.skillVersion === "string"
          ? parsed.skillVersion
          : defaults.skillVersion,
      skillCategory: SKILL_CATEGORIES.includes(
        parsed.skillCategory as (typeof SKILL_CATEGORIES)[number]
      )
        ? (parsed.skillCategory as (typeof SKILL_CATEGORIES)[number])
        : defaults.skillCategory,
      skillDescription:
        typeof parsed.skillDescription === "string"
          ? parsed.skillDescription
          : defaults.skillDescription,
      skillIcon:
        typeof parsed.skillIcon === "string"
          ? parsed.skillIcon
          : defaults.skillIcon,
      skillIconSvg:
        typeof parsed.skillIconSvg === "string" &&
        parsed.skillIconSvg.trim().length > 0 &&
        getUtf8ByteLength(parsed.skillIconSvg) <= MAX_PERSISTED_SKILL_SVG_BYTES &&
        validateSkillSvg(parsed.skillIconSvg, MAX_PERSISTED_SKILL_SVG_BYTES).ok
          ? parsed.skillIconSvg
          : defaults.skillIconSvg,
      skillMarkdown:
        typeof parsed.skillMarkdown === "string"
          ? parsed.skillMarkdown
          : defaults.skillMarkdown,
    };
  } catch {
    return defaults;
  }
}

export interface DeveloperHubPanelProps {
  isActive?: boolean;
  devPlugins: CatalogPluginItem[];
  reloadingId: string | null;
  onSelectPlugin: (pluginId: string) => void;
  onOpenPluginWorkspace: (plugin: CatalogPluginItem) => void;
  onReloadPlugin: (plugin: CatalogPluginItem) => void;
  onUninstallPlugin: (plugin: CatalogPluginItem) => void;
  onOpenPublishModal: (initialPrepared?: PreparedPublishPackage) => void;
  testSubTab?: "dir" | "uop";
  onChangeTestSubTab?: (tab: "dir" | "uop") => void;
  testingUop?: boolean;
  onTestLocalUop?: (filePath?: string) => void;
  requestedMode?: { mode: DevMode; nonce: number } | null;
  onConsumeRequestedMode?: () => void;
}

export function DeveloperHubPanel({
  isActive = true,
  devPlugins,
  reloadingId,
  onSelectPlugin,
  onOpenPluginWorkspace,
  onReloadPlugin,
  onUninstallPlugin,
  onOpenPublishModal,
  testSubTab,
  onChangeTestSubTab,
  testingUop = false,
  onTestLocalUop,
  requestedMode = null,
  onConsumeRequestedMode,
}: DeveloperHubPanelProps) {
  const { t, locale } = useT();
  const isEn = locale === "en-US";
  const isDesktop = isTauriRuntime();

  const plugins = usePluginStore((s) => s.plugins);
  const devTestedPackages = usePluginStore((s) => s.devTestedPackages);
  const removeDevTestedPackage = usePluginStore((s) => s.removeDevTestedPackage);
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

  const [initialDraft] = useState<PersistedDevHubDraft>(loadDevHubDraft);

  // Top mode switcher (respects deep-link requestedMode on cold mount & live updates)
  const [mode, setMode] = useState<DevMode>(
    () => requestedMode?.mode ?? initialDraft.mode
  );
  const lastModeNonceRef = useRef<number | null>(requestedMode?.nonce ?? null);

  useEffect(() => {
    if (!requestedMode) return;
    if (lastModeNonceRef.current !== requestedMode.nonce) {
      lastModeNonceRef.current = requestedMode.nonce;
      setMode(requestedMode.mode);
    }
    onConsumeRequestedMode?.();
  }, [requestedMode, onConsumeRequestedMode]);

  // AI Prompt Generator state (plugin mode — auto-persisted across tab switches & restarts)
  const [pluginName, setPluginName] = useState(initialDraft.pluginName);
  const [customPluginId, setCustomPluginId] = useState(initialDraft.customPluginId);
  const [pluginDesc, setPluginDesc] = useState(initialDraft.pluginDesc);
  const [category, setCategory] = useState<PluginCategory>(initialDraft.category);
  const [capabilities, setCapabilities] = useState<AiPluginCapabilityId[]>(
    initialDraft.capabilities
  );
  const [networkDomain, setNetworkDomain] = useState(initialDraft.networkDomain);
  const [showPromptPreview, setShowPromptPreview] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);

  // Zero-Code AI Skill Creator state (skill mode — auto-persisted across tab switches & restarts)
  const [skillName, setSkillName] = useState(initialDraft.skillName);
  const [customSkillId, setCustomSkillId] = useState(initialDraft.customSkillId);
  const [skillVersion, setSkillVersion] = useState(initialDraft.skillVersion);
  const [skillCategory, setSkillCategory] =
    useState<(typeof SKILL_CATEGORIES)[number]>(initialDraft.skillCategory);
  const [skillDescription, setSkillDescription] = useState(
    initialDraft.skillDescription
  );
  const [skillIcon] = useState<string>(initialDraft.skillIcon);
  const [skillIconSvg, setSkillIconSvg] = useState<string>(
    initialDraft.skillIconSvg
  );
  const [generatingSkillIcon, setGeneratingSkillIcon] = useState(false);
  const [copiedSkillIconPrompt, setCopiedSkillIconPrompt] = useState(false);
  const [showSkillIconPrompt, setShowSkillIconPrompt] = useState(false);
  const [showSkillSvgEditor, setShowSkillSvgEditor] = useState(false);
  const skillSvgFileInputRef = useRef<HTMLInputElement | null>(null);
  const skillIconAbortRef = useRef<AbortController | null>(null);
  const [skillMarkdown, setSkillMarkdown] = useState(initialDraft.skillMarkdown);
  const [showSkillPreview, setShowSkillPreview] = useState(false);
  const [packingSkill, setPackingSkill] = useState<"publish" | "export" | null>(
    null
  );

  useEffect(() => {
    return () => {
      skillIconAbortRef.current?.abort();
    };
  }, []);

  // Persist plugin prompt & skill authoring drafts locally so closing/reopening tab never loses work
  useEffect(() => {
    if (typeof window === "undefined") return;
    const trimmedSvg = skillIconSvg.trim();
    const persistedSvg =
      trimmedSvg &&
      getUtf8ByteLength(trimmedSvg) <= MAX_PERSISTED_SKILL_SVG_BYTES &&
      validateSkillSvg(trimmedSvg, MAX_PERSISTED_SKILL_SVG_BYTES).ok
        ? trimmedSvg
        : "";
    const payload: PersistedDevHubDraft = {
      mode,
      pluginName,
      customPluginId,
      pluginDesc,
      category,
      capabilities,
      networkDomain,
      skillName,
      customSkillId,
      skillVersion,
      skillCategory,
      skillDescription,
      skillIcon,
      skillIconSvg: persistedSvg,
      skillMarkdown,
    };
    try {
      window.localStorage.setItem(DEV_HUB_DRAFT_LS_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [
    mode,
    pluginName,
    customPluginId,
    pluginDesc,
    category,
    capabilities,
    networkDomain,
    skillName,
    customSkillId,
    skillVersion,
    skillCategory,
    skillDescription,
    skillIcon,
    skillIconSvg,
    skillMarkdown,
  ]);

  const isPluginDraftCustomized =
    pluginName !== DEFAULT_PLUGIN_DRAFT.pluginName ||
    customPluginId !== DEFAULT_PLUGIN_DRAFT.customPluginId ||
    pluginDesc !== DEFAULT_PLUGIN_DRAFT.pluginDesc ||
    category !== DEFAULT_PLUGIN_DRAFT.category ||
    networkDomain !== DEFAULT_PLUGIN_DRAFT.networkDomain ||
    capabilities.length !== DEFAULT_PLUGIN_DRAFT.capabilities.length ||
    DEFAULT_PLUGIN_DRAFT.capabilities.some((c) => !capabilities.includes(c));

  const handleResetPluginDraft = () => {
    setPluginName(DEFAULT_PLUGIN_DRAFT.pluginName);
    setCustomPluginId(DEFAULT_PLUGIN_DRAFT.customPluginId);
    setPluginDesc(DEFAULT_PLUGIN_DRAFT.pluginDesc);
    setCategory(DEFAULT_PLUGIN_DRAFT.category);
    setCapabilities([...DEFAULT_PLUGIN_DRAFT.capabilities]);
    setNetworkDomain(DEFAULT_PLUGIN_DRAFT.networkDomain);
    addToast(isEn ? "Reset to starter example" : "已恢复默认示例", "info");
  };

  // Local hot-reload & .uop acceptance testing state
  const [internalTestTab, setInternalTestTab] = useState<"dir" | "uop">("dir");
  const activeTestTab = testSubTab ?? internalTestTab;
  const handleChangeTestTab = (next: "dir" | "uop") => {
    setInternalTestTab(next);
    onChangeTestSubTab?.(next);
  };
  const [devUrlInput, setDevUrlInput] = useState("");
  const [loadingDev, setLoadingDev] = useState(false);
  const [mountingDir, setMountingDir] = useState(false);
  const [preparingDevDirId, setPreparingDevDirId] = useState<string | null>(null);
  const [preparingTestedUopId, setPreparingTestedUopId] = useState<string | null>(
    null
  );
  const [showUrlAdvanced, setShowUrlAdvanced] = useState(!isDesktop);

  // Managed publications / "My Works" workbench & self-unpublish state
  const [unpublishTarget, setUnpublishTarget] =
    useState<ManagedPublishedPlugin | null>(null);
  const [unpublishReason, setUnpublishReason] = useState("");
  const [submittingUnpublish, setSubmittingUnpublish] = useState(false);
  const [withdrawingId, setWithdrawingId] = useState<string | null>(null);
  const [lastUnpublishNotice, setLastUnpublishNotice] = useState<{
    pluginId: string;
    message: string;
    prUrl?: string;
  } | null>(null);
  const [worksStatusFilter, setWorksStatusFilter] =
    useState<WorksStatusFilter>("all");
  const [worksKindFilter, setWorksKindFilter] =
    useState<WorksKindFilter>("all");
  const [worksSearchQuery, setWorksSearchQuery] = useState("");
  const [worksSortBy, setWorksSortBy] = useState<WorksSortBy>("status");
  const [worksViewMode, setWorksViewMode] = useState<WorksViewMode>("list");
  const [worksPage, setWorksPage] = useState(1);
  const [openOverflowMenu, setOpenOverflowMenu] = useState<{
    pluginId: string;
    top: number;
    left: number;
  } | null>(null);
  const [openSortMenu, setOpenSortMenu] = useState<{
    top: number;
    left: number;
  } | null>(null);
  const overflowMenuRef = useRef<HTMLDivElement | null>(null);
  const sortMenuRef = useRef<HTMLDivElement | null>(null);
  const sortButtonRef = useRef<HTMLButtonElement | null>(null);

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

  // Refresh My Works & review statuses whenever entering the "My Works" tab while active
  useEffect(() => {
    if (!isActive || mode !== "published") return;
    void Promise.all([refreshManagedPlugins(), fetchSubmissionStatuses()]);
  }, [isActive, mode, refreshManagedPlugins, fetchSubmissionStatuses]);

  // Close transient portals/modals when switching tabs or leaving "My Works" mode
  useEffect(() => {
    if (isActive && mode === "published") return;
    setOpenSortMenu(null);
    setOpenOverflowMenu(null);
    if (!submittingUnpublish) {
      setUnpublishTarget(null);
      setUnpublishReason("");
    }
  }, [isActive, mode, submittingUnpublish]);

  // Reset pagination whenever filters, search, or sort criteria change
  useEffect(() => {
    setWorksPage(1);
  }, [worksStatusFilter, worksKindFilter, worksSearchQuery, worksSortBy]);

  // Close Portal popovers on outside click, scroll, or resize
  useEffect(() => {
    if (!openOverflowMenu && !openSortMenu) return;
    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        openOverflowMenu &&
        !overflowMenuRef.current?.contains(target) &&
        !target?.closest('[data-works-overflow-trigger="true"]')
      ) {
        setOpenOverflowMenu(null);
      }
      if (
        openSortMenu &&
        !sortMenuRef.current?.contains(target) &&
        !sortButtonRef.current?.contains(target)
      ) {
        setOpenSortMenu(null);
      }
    };
    const handleDismiss = () => {
      setOpenOverflowMenu(null);
      setOpenSortMenu(null);
    };
    document.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("resize", handleDismiss);
    window.addEventListener("scroll", handleDismiss, true);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("resize", handleDismiss);
      window.removeEventListener("scroll", handleDismiss, true);
    };
  }, [openOverflowMenu, openSortMenu]);

  useEffect(() => {
    if (
      !isActive ||
      (!openOverflowMenu &&
        !openSortMenu &&
        !unpublishTarget &&
        !rejectTarget &&
        !deleteTarget)
    ) {
      return;
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (document.querySelector('[data-shortcut-recording="true"]')) return;
      const ws = useWorkspaceStore.getState();
      if (ws.commandPaletteOpen || ws.confirmDialog !== null) return;
      e.preventDefault();
      e.stopPropagation();
      if (openOverflowMenu) {
        setOpenOverflowMenu(null);
        return;
      }
      if (openSortMenu) {
        setOpenSortMenu(null);
        return;
      }
      if (unpublishTarget) {
        if (!submittingUnpublish) {
          setUnpublishTarget(null);
          setUnpublishReason("");
        }
        return;
      }
      if (moderatingKey !== null) return;
      if (deleteTarget) {
        setDeleteTarget(null);
      } else if (rejectTarget) {
        setRejectTarget(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    isActive,
    openOverflowMenu,
    openSortMenu,
    unpublishTarget,
    submittingUnpublish,
    rejectTarget,
    deleteTarget,
    moderatingKey,
  ]);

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

  const skillIconPrompt = useMemo(
    () =>
      buildAiIconDesignPrompt({
        name: skillName,
        description: skillDescription,
        kind: "skill",
        locale,
      }),
    [skillName, skillDescription, locale]
  );

  const skillIconValidation = useMemo<SkillSvgValidationResult | null>(
    () => (skillIconSvg.trim() ? validateSkillSvg(skillIconSvg) : null),
    [skillIconSvg]
  );

  const skillIconDataUrl = useMemo(
    () =>
      skillIconValidation?.ok
        ? encodeSvgUtf8DataUrl(skillIconValidation.svg)
        : null,
    [skillIconValidation]
  );

  const handleCopySkillIconPrompt = async () => {
    try {
      await navigator.clipboard.writeText(skillIconPrompt);
      setCopiedSkillIconPrompt(true);
      addToast(
        isEn
          ? "AI icon design prompt copied! Paste it into any AI to generate an exclusive SVG."
          : "已复制 AI 图标设计提示词，粘贴给任意 AI 即可生成专属 SVG",
        "success"
      );
      setTimeout(() => setCopiedSkillIconPrompt(false), 1800);
    } catch {
      addToast(
        isEn ? "Failed to copy prompt." : "复制失败，请手动展开提示词复制",
        "error"
      );
    }
  };

  const handleAiGenerateSkillIcon = async () => {
    if (generatingSkillIcon) return;
    skillIconAbortRef.current?.abort();
    const controller = new AbortController();
    skillIconAbortRef.current = controller;
    setGeneratingSkillIcon(true);

    try {
      const res = await agentRuntime.inlineGenerate({
        kind: "text",
        instruction: skillIconPrompt,
        content: [
          `Skill Name: ${skillName.trim() || "AI Skill"}`,
          `Category: ${skillCategory}`,
          `Description: ${skillDescription.trim() || "General AI workflow skill"}`,
        ].join("\n"),
        signal: controller.signal,
      });

      if (controller.signal.aborted || res.aborted) return;

      const extracted = extractSvgFromAiText(res.text);
      if (!extracted) {
        addToast(
          isEn
            ? "AI did not return a valid <svg> snippet. Try again or copy the prompt to an external AI."
            : "AI 未返回有效的 <svg> 源码，请重试或点击「复制 AI 图标提示词」到外部 AI 生成",
          "warning"
        );
        return;
      }

      const check = validateSkillSvg(extracted);
      if (!check.ok) {
        addToast(
          isEn
            ? `Generated SVG failed security check (${check.reasonEn}). Try again or copy the prompt to an external AI.`
            : `生成的 SVG 未通过安全校验（${check.reasonZh}），请重试或复制提示词到外部 AI 生成`,
          "warning"
        );
        return;
      }

      setSkillIconSvg(check.svg);
      addToast(
        isEn
          ? "Exclusive SVG icon generated and applied!"
          : "已生成并应用专属 SVG 图标",
        "success"
      );
    } catch (err) {
      if (!controller.signal.aborted) {
        const reason = extractErrorMessage(err);
        addToast(
          isEn
            ? `AI icon generation failed: ${reason}. You can click "Copy AI Icon Prompt" to generate one with any external AI.`
            : `AI 生成图标失败：${reason}。可点击「复制 AI 图标提示词」交由外部 AI 生成后粘贴或上传`,
          "warning"
        );
      }
    } finally {
      if (skillIconAbortRef.current === controller) {
        skillIconAbortRef.current = null;
        setGeneratingSkillIcon(false);
      }
    }
  };

  const handleUploadSkillSvgFile = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    if (file.size > MAX_UPLOAD_SKILL_SVG_BYTES) {
      addToast(
        isEn
          ? "SVG file exceeds the 64 KB limit."
          : "SVG 文件超过 64 KB 上限，请精简后再上传",
        "warning"
      );
      return;
    }

    try {
      const text = await file.text();
      const extracted = extractSvgFromAiText(text) ?? text.trim();
      const check = validateSkillSvg(extracted);
      if (!check.ok) {
        addToast(
          isEn
            ? `Uploaded SVG failed validation: ${check.reasonEn}`
            : `上传的 SVG 未通过安全校验：${check.reasonZh}`,
          "warning"
        );
        return;
      }
      setSkillIconSvg(check.svg);
      addToast(
        isEn ? "Custom SVG icon uploaded!" : "已导入自定义 SVG 图标",
        "success"
      );
    } catch (err) {
      addToast(extractErrorMessage(err), "error");
    }
  };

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

  const activeTestedItems = useMemo(
    () =>
      [...devTestedPackages]
        .sort((a, b) => b.testedAt - a.testedAt)
        .map((record) => ({
          record,
          catalogItem: plugins.find((p) => p.id === record.pluginId) ?? null,
        })),
    [devTestedPackages, plugins]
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

  const handlePublishFromTestedUop = async (record: DevTestedUopRecord) => {
    if (!isDesktop) {
      addToast(t("marketplace.publishDesktopOnly"), "warning");
      return;
    }
    try {
      setPreparingTestedUopId(record.pluginId);
      const pkg = await tauriBridge.pluginPublishPrepare(record.filePath, false);
      onOpenPublishModal(pkg);
    } catch (err) {
      const msg = extractErrorMessage(err);
      const isMissing =
        /not found|no such file|cannot find|os error 2|os error 3|不存在|找不到/i.test(
          msg
        );
      addToast(
        isMissing ? t("marketplace.devUopFileMissingToast") : msg,
        "warning"
      );
      onOpenPublishModal();
    } finally {
      setPreparingTestedUopId(null);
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
    if (skillIconSvg.trim() && !skillIconValidation?.ok) {
      addToast(
        isEn
          ? `Custom SVG icon failed security check: ${skillIconValidation?.reasonEn ?? "Invalid SVG"}`
          : `自定义 SVG 图标未通过安全校验：${skillIconValidation?.reasonZh ?? "格式无效"}`,
        "warning"
      );
      return;
    }

    const resolvedIcon =
      skillIconValidation?.ok &&
      skillIconValidation.svg.trim().toLowerCase().startsWith("<svg")
        ? skillIconValidation.svg.trim()
        : skillIcon || "sparkles";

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
        icon: resolvedIcon,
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
      setUnpublishTarget(null);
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

  const pluginsById = useMemo(() => {
    const map = new Map<string, CatalogPluginItem>();
    for (const p of plugins) {
      map.set(p.id, p);
    }
    return map;
  }, [plugins]);

  const managedPluginsById = useMemo(() => {
    const map = new Map<string, ManagedPublishedPlugin>();
    for (const p of managedPlugins) {
      map.set(p.pluginId, p);
    }
    return map;
  }, [managedPlugins]);

  const activeOverflowItem = openOverflowMenu
    ? managedPluginsById.get(openOverflowMenu.pluginId) ?? null
    : null;

  const activeUnpublishTarget = useMemo(() => {
    if (!unpublishTarget) return null;
    return (
      managedPluginsById.get(unpublishTarget.pluginId) ??
      (submittingUnpublish ? unpublishTarget : null)
    );
  }, [unpublishTarget, managedPluginsById, submittingUnpublish]);

  // Auto-close overflow menu / unpublish modal if the underlying item disappears
  useEffect(() => {
    if (
      openOverflowMenu &&
      !managedPluginsById.has(openOverflowMenu.pluginId)
    ) {
      setOpenOverflowMenu(null);
    }
    if (
      unpublishTarget &&
      !submittingUnpublish &&
      !managedPluginsById.has(unpublishTarget.pluginId)
    ) {
      setUnpublishTarget(null);
      setUnpublishReason("");
    }
  }, [
    managedPluginsById,
    openOverflowMenu,
    unpublishTarget,
    submittingUnpublish,
  ]);

  const worksStatusCounts = useMemo(() => {
    let attention = 0;
    let pending_review = 0;
    let published = 0;
    let withdrawn = 0;
    for (const item of managedPlugins) {
      const st = submissionStatuses[item.pluginId]?.status;
      if (st === "changes_requested" || st === "yanked") attention += 1;
      else if (st === "pending_review") pending_review += 1;
      else if (!st || st === "published") published += 1;
      else if (st === "withdrawn") withdrawn += 1;
    }
    return {
      all: managedPlugins.length,
      attention,
      pending_review,
      published,
      withdrawn,
    };
  }, [managedPlugins, submissionStatuses]);

  const filteredSortedWorks = useMemo(() => {
    const q = worksSearchQuery.trim().toLowerCase();
    const list = managedPlugins.filter((item) => {
      const rawStatus = submissionStatuses[item.pluginId]?.status;
      if (worksStatusFilter === "attention") {
        if (rawStatus !== "changes_requested" && rawStatus !== "yanked") {
          return false;
        }
      } else if (worksStatusFilter === "published") {
        if (rawStatus && rawStatus !== "published") return false;
      } else if (worksStatusFilter !== "all") {
        if (rawStatus !== worksStatusFilter) return false;
      }

      if (worksKindFilter !== "all") {
        if (normalizeManagedKind(item.kind) !== worksKindFilter) return false;
      }

      if (q) {
        const nameLower = (item.name || "").toLowerCase();
        const idLower = item.pluginId.toLowerCase();
        if (!nameLower.includes(q) && !idLower.includes(q)) return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (worksSortBy === "status") {
        const ra = getStatusSortRank(submissionStatuses[a.pluginId]?.status);
        const rb = getStatusSortRank(submissionStatuses[b.pluginId]?.status);
        if (ra !== rb) return ra - rb;
        const dt = (b.publishedAt || 0) - (a.publishedAt || 0);
        if (dt !== 0) return dt;
        return a.pluginId.localeCompare(b.pluginId);
      }
      if (worksSortBy === "newest") {
        const dt = (b.publishedAt || 0) - (a.publishedAt || 0);
        if (dt !== 0) return dt;
        return a.pluginId.localeCompare(b.pluginId);
      }
      const na = a.name || a.pluginId;
      const nb = b.name || b.pluginId;
      return na.localeCompare(nb, isEn ? "en" : "zh-CN");
    });

    return list;
  }, [
    managedPlugins,
    submissionStatuses,
    worksStatusFilter,
    worksKindFilter,
    worksSearchQuery,
    worksSortBy,
    isEn,
  ]);

  const worksTotalPages = Math.max(
    1,
    Math.ceil(filteredSortedWorks.length / WORKS_PAGE_SIZE)
  );
  const clampedWorksPage = Math.min(worksPage, worksTotalPages);

  // Keep worksPage synced whenever shrinking results reduce total pages
  useEffect(() => {
    if (worksPage > worksTotalPages) {
      setWorksPage(worksTotalPages);
    }
  }, [worksPage, worksTotalPages]);
  const paginatedWorks = useMemo(() => {
    const start = (clampedWorksPage - 1) * WORKS_PAGE_SIZE;
    return filteredSortedWorks.slice(start, start + WORKS_PAGE_SIZE);
  }, [filteredSortedWorks, clampedWorksPage]);

  const hasActiveWorksFilters =
    worksStatusFilter !== "all" ||
    worksKindFilter !== "all" ||
    worksSearchQuery.trim().length > 0;

  const handleCopyWorkId = async (pluginId: string) => {
    try {
      await navigator.clipboard.writeText(pluginId);
      addToast(
        isEn ? `Copied ID: ${pluginId}` : `已复制作品 ID：${pluginId}`,
        "success"
      );
    } catch {
      addToast(isEn ? "Failed to copy ID" : "复制作品 ID 失败", "error");
    }
  };

  const activeQueueItems =
    adminTab === "pending" ? adminQueue.pending : adminQueue.yanked;

  return (
    <div className="w-full flex flex-col gap-6 pb-6">
      {/* Top Mode Switcher Pill Bar — 1:1 parity with Extensions Marketplace kinds + My Works */}
      <div className="flex flex-col items-center gap-3">
        <div
          role="tablist"
          aria-label={isEn ? "Creator mode" : "创作模式"}
          className="inline-flex items-center p-1 rounded-full bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant overflow-x-auto max-w-full"
        >
          {DEV_CREATOR_MODES.map(({ id, labelKey, fallbackLabel, Icon }) => {
            const selected = mode === id;
            const label = labelKey
              ? t(labelKey)
              : isEn
              ? fallbackLabel?.en ?? ""
              : fallbackLabel?.zh ?? "";
            const isPublishedTab = id === "published";
            return (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={selected}
                onClick={() => setMode(id)}
                className={`h-8 px-4 rounded-full text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-all whitespace-nowrap shrink-0 ${
                  selected
                    ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary shadow-sm border border-light-outline-variant/60 dark:border-dark-outline-variant/60"
                    : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{label}</span>
                {isPublishedTab && managedPlugins.length > 0 && (
                  <span
                    className={`px-1.5 py-0 rounded-full text-[10.5px] leading-[16px] tabular-nums font-medium ${
                      selected
                        ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                        : "bg-light-surface-container-high dark:bg-dark-surface-container-high text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    }`}
                  >
                    {managedPlugins.length}
                  </span>
                )}
                {isPublishedTab && worksStatusCounts.attention > 0 && (
                  <span
                    title={
                      isEn
                        ? `${worksStatusCounts.attention} work(s) need attention`
                        : `${worksStatusCounts.attention} 个作品需要处理`
                    }
                    className="w-1.5 h-1.5 rounded-full bg-light-error dark:bg-dark-error shrink-0"
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* Subtle 1-line attention banner inside creator studios ONLY when items need action */}
        {mode !== "published" && worksStatusCounts.attention > 0 && (
          <div className="w-full px-3.5 py-2 rounded-xl border border-red-500/25 bg-red-500/[0.06] flex items-center justify-between gap-3 text-[12px]">
            <div className="flex items-center gap-2 min-w-0 text-red-700 dark:text-red-300">
              <span className="w-1.5 h-1.5 rounded-full bg-light-error dark:bg-dark-error shrink-0" />
              <span className="truncate">
                {isEn
                  ? `${worksStatusCounts.attention} published work${worksStatusCounts.attention > 1 ? "s" : ""} require changes or review follow-up.`
                  : `你有 ${worksStatusCounts.attention} 个已提交作品需要修改或处理审核反馈。`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setWorksStatusFilter("attention");
                setWorksKindFilter("all");
                setWorksSearchQuery("");
                setMode("published");
              }}
              className="inline-flex items-center gap-1 font-medium text-red-700 dark:text-red-300 hover:underline whitespace-nowrap shrink-0"
            >
              <span>{isEn ? "Open My Works" : "前往处理"}</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}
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
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant text-office-blue dark:text-dark-primary tabular-nums shrink-0">
                      01
                    </span>
                    <h3 className="text-[15px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                      {t("marketplace.aiBuilderTitle")}
                    </h3>
                  </div>
                  <p className="text-[12.5px] leading-[19px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                    {t("marketplace.aiBuilderDesc")}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {isPluginDraftCustomized && (
                  <button
                    type="button"
                    onClick={handleResetPluginDraft}
                    title={isEn ? "Reset to starter example" : "恢复默认示例"}
                    className="h-6 px-2 rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>{isEn ? "Reset" : "恢复示例"}</span>
                  </button>
                )}
                <span className="px-2 py-0.5 rounded-full bg-office-blue/10 dark:bg-dark-primary/20 text-office-blue dark:text-dark-primary text-[11px] font-medium whitespace-nowrap shrink-0">
                  AI Prompt Kit
                </span>
              </div>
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
                <div className="flex flex-col gap-1">
                  <input
                    type="text"
                    value={networkDomain}
                    onChange={(e) => setNetworkDomain(e.target.value)}
                    placeholder="允许访问的 API 域名，例如 api.github.com"
                    className="h-8 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[12px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
                  />
                  {!networkDomain.trim() && (
                    <span className="text-[11.5px] text-amber-700 dark:text-amber-300">
                      {t("marketplace.aiNetDomainEmptyHint")}
                    </span>
                  )}
                </div>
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

          {/* Section 2: Dual-Mode Local Debug & .uop Acceptance Testing Workbench */}
          <section className="p-5 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface flex flex-col gap-3.5">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div
                  className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 ${
                    activeTestTab === "uop"
                      ? "bg-office-blue/10 dark:bg-dark-primary/20 text-office-blue dark:text-dark-primary"
                      : "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                  }`}
                >
                  {activeTestTab === "uop" ? (
                    <PackagePlus className="w-4 h-4" />
                  ) : (
                    <FolderOpen className="w-4 h-4" />
                  )}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant text-office-blue dark:text-dark-primary tabular-nums shrink-0">
                      02
                    </span>
                    <h3 className="text-[15px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                      {t("marketplace.devCardTitle")}
                    </h3>
                  </div>
                  <p className="text-[12.5px] leading-[19px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                    {t("marketplace.devCardDesc")}
                  </p>
                </div>
              </div>

              <div
                role="tablist"
                aria-label={t("marketplace.devCardTitle")}
                className="inline-flex items-center p-0.5 rounded-lg bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant shrink-0 self-start"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTestTab === "dir"}
                  onClick={() => handleChangeTestTab("dir")}
                  className={`h-7 px-2.5 rounded-md text-[12px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                    activeTestTab === "dir"
                      ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary font-medium shadow-xs"
                      : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  }`}
                >
                  <span>{t("marketplace.devTabDir")}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTestTab === "uop"}
                  onClick={() => handleChangeTestTab("uop")}
                  className={`h-7 px-2.5 rounded-md text-[12px] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                    activeTestTab === "uop"
                      ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary font-medium shadow-xs"
                      : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  }`}
                >
                  <span>{t("marketplace.devTabUop")}</span>
                  <span className="px-1.5 py-0.2 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-medium whitespace-nowrap shrink-0">
                    {t("marketplace.devTabNewBadge")}
                  </span>
                </button>
              </div>
            </div>

            {/* Compact 1-line mode comparison strip */}
            <div className="px-3 py-1.5 rounded-lg bg-light-surface-container-low/80 dark:bg-dark-surface-container-low/80 border border-light-outline-variant/60 dark:border-dark-outline-variant/60 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11.5px] leading-[17px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <span
                className={
                  activeTestTab === "dir"
                    ? "text-light-on-surface dark:text-dark-on-surface font-medium"
                    : ""
                }
              >
                {t("marketplace.devModeCompareDir")}
              </span>
              <span className="opacity-35 hidden sm:inline">|</span>
              <span
                className={
                  activeTestTab === "uop"
                    ? "text-light-on-surface dark:text-dark-on-surface font-medium"
                    : ""
                }
              >
                {t("marketplace.devModeCompareUop")}
              </span>
            </div>

            {activeTestTab === "dir" ? (
              <>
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
              </>
            ) : (
              <>
                {/* .uop Test Dropzone Card */}
                <div className="p-5 rounded-xl border-2 border-dashed border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low/60 dark:bg-dark-surface-container-low/60 flex flex-col items-center text-center gap-2.5">
                  <div className="w-10 h-10 rounded-xl bg-office-blue/[0.09] dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary flex items-center justify-center">
                    <PackagePlus className="w-5 h-5" />
                  </div>
                  <h4 className="text-[14px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                    {t("marketplace.devUopDropTitle")}
                  </h4>
                  <p className="text-[12.5px] leading-[19px] text-light-on-surface-variant dark:text-dark-on-surface-variant max-w-lg">
                    {t("marketplace.devUopDropDesc")}
                  </p>
                  <button
                    type="button"
                    disabled={testingUop || !isDesktop}
                    onClick={() => onTestLocalUop?.()}
                    className="mt-1 h-9 px-4 rounded-lg bg-office-blue text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 hover:opacity-90 disabled:opacity-50"
                  >
                    {testingUop ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <PackagePlus className="w-3.5 h-3.5" />
                    )}
                    <span>
                      {testingUop
                        ? t("marketplace.devUopTesting")
                        : t("marketplace.devUopPickBtn")}
                    </span>
                  </button>
                  {!isDesktop && (
                    <div className="text-[11.5px] text-amber-700 dark:text-amber-300 flex items-center gap-1.5 mt-0.5">
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>{t("marketplace.devDesktopOnlyNotice")}</span>
                    </div>
                  )}
                </div>

                {/* Tested .uop Packages List */}
                <div className="flex flex-col gap-2">
                  <div className="text-[12.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {t("marketplace.devUopTestedList", {
                      count: activeTestedItems.length,
                    })}
                  </div>

                  {activeTestedItems.length === 0 ? (
                    <div className="py-6 px-4 rounded-lg border border-dashed border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low/40 dark:bg-dark-surface-container-low/40 text-center text-[12px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {t("marketplace.devUopEmptyHint")}
                    </div>
                  ) : (
                    <div className="flex flex-col gap-2">
                      {activeTestedItems.map(({ record, catalogItem }) => {
                        const passedCount = record.checks.filter(
                          (c) => c.status === "pass"
                        ).length;
                        const allChecksPass =
                          record.ready &&
                          record.checks.length > 0 &&
                          passedCount === record.checks.length;
                        const isPreparingPublish =
                          preparingTestedUopId === record.pluginId;
                        const sizeLabel =
                          formatBytesCompact(record.sizeBytes) || "—";

                        return (
                          <div
                            key={record.pluginId}
                            className="px-3.5 py-2.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-2"
                          >
                            <div className="flex items-start justify-between gap-3">
                              <button
                                type="button"
                                disabled={!catalogItem}
                                onClick={() => {
                                  if (catalogItem) onSelectPlugin(record.pluginId);
                                }}
                                className={`min-w-0 flex-1 text-left ${
                                  catalogItem ? "cursor-pointer" : "cursor-default"
                                }`}
                              >
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <span className="text-[13px] font-medium text-light-on-surface dark:text-dark-on-surface truncate">
                                    {record.name}
                                  </span>
                                  <span className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                                    v{record.version}
                                  </span>
                                  <span className="px-1.5 py-0.5 rounded-full bg-office-blue/10 dark:bg-dark-primary/20 text-office-blue dark:text-dark-primary text-[10px] font-medium whitespace-nowrap shrink-0">
                                    {t("marketplace.devUopBadge")}
                                  </span>
                                  {record.checks.length > 0 && (
                                    <span
                                      className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium whitespace-nowrap shrink-0 ${
                                        allChecksPass
                                          ? "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300"
                                          : "bg-amber-500/12 text-amber-700 dark:text-amber-300"
                                      }`}
                                    >
                                      {allChecksPass
                                        ? t("marketplace.devUopPreflightPass", {
                                            passed: passedCount,
                                            total: record.checks.length,
                                          })
                                        : t("marketplace.devUopPreflightWarn", {
                                            passed: passedCount,
                                            total: record.checks.length,
                                          })}
                                    </span>
                                  )}
                                </div>
                                <div
                                  title={record.filePath}
                                  className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate mt-0.5"
                                >
                                  {`${record.fileName} · ${sizeLabel} · SHA-256: ${record.sha256.slice(0, 12)}…`}
                                </div>
                              </button>

                              {catalogItem &&
                                catalogItem.installed &&
                                catalogItem.enabled &&
                                catalogItem.kind === "plugin" && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenPluginWorkspace(catalogItem)
                                  }
                                  className="h-7 px-2.5 rounded-full bg-office-blue text-white text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 hover:opacity-90"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>
                                    {t("marketplace.devUopOpenTestBtn")}
                                  </span>
                                </button>
                              )}
                            </div>

                            {record.checks.length > 0 && (
                              <div className="flex flex-wrap items-center gap-1.5">
                                {record.checks.slice(0, 6).map((check) => {
                                  const chipCls =
                                    check.status === "pass"
                                      ? "bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300"
                                      : check.status === "warn"
                                      ? "bg-amber-500/10 border-amber-500/25 text-amber-700 dark:text-amber-300"
                                      : "bg-red-500/10 border-red-500/25 text-red-700 dark:text-red-300";
                                  const glyph =
                                    check.status === "pass"
                                      ? "✓"
                                      : check.status === "warn"
                                      ? "⚠"
                                      : "✕";
                                  return (
                                    <span
                                      key={check.id}
                                      title={check.detail}
                                      className={`px-2 py-0.5 rounded-md border text-[10.5px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 ${chipCls}`}
                                    >
                                      <span>{glyph}</span>
                                      <span>{check.label}</span>
                                    </span>
                                  );
                                })}
                              </div>
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-1.5 pt-1 border-t border-light-outline-variant/60 dark:border-dark-outline-variant/60">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  disabled={testingUop || !isDesktop}
                                  onClick={() => onTestLocalUop?.()}
                                  className="h-7 px-2.5 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 hover:border-office-blue hover:text-office-blue dark:hover:text-dark-primary disabled:opacity-50"
                                >
                                  <RefreshCw className="w-3 h-3" />
                                  <span>
                                    {t("marketplace.devUopReinstallBtn")}
                                  </span>
                                </button>

                                <button
                                  type="button"
                                  disabled={isPreparingPublish || !isDesktop}
                                  onClick={() =>
                                    void handlePublishFromTestedUop(record)
                                  }
                                  className="h-7 px-2.5 rounded-full border border-office-blue/50 bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 hover:opacity-90 disabled:opacity-50"
                                >
                                  {isPreparingPublish ? (
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                  ) : (
                                    <Rocket className="w-3 h-3" />
                                  )}
                                  <span>
                                    {t("marketplace.devUopPublishBtn")}
                                  </span>
                                </button>
                              </div>

                              <button
                                type="button"
                                onClick={() => {
                                  if (catalogItem?.installed) {
                                    onUninstallPlugin(catalogItem);
                                  } else {
                                    removeDevTestedPackage(record.pluginId);
                                  }
                                }}
                                className="h-7 px-2.5 rounded-full border border-light-error/40 text-light-error dark:text-dark-error text-[11.5px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 hover:bg-light-error-container/40"
                              >
                                <Trash2 className="w-3 h-3" />
                                <span>
                                  {t("marketplace.devUopUninstallBtn")}
                                </span>
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              </>
            )}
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
                    <span className="font-mono text-[11px] font-semibold px-1.5 py-0.5 rounded bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant text-office-blue dark:text-dark-primary tabular-nums shrink-0">
                      03
                    </span>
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
      ) : mode === "skill" ? (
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

          <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-start">
            <div className="sm:col-span-4 flex flex-col gap-1">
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

            <div className="sm:col-span-8 flex flex-col gap-1.5">
              <label className="text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface">
                {t("marketplace.skillCreatorCategory")}
              </label>
              <div className="flex flex-wrap items-center gap-1.5 min-h-[36px]">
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
            </div>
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
                  ? "1-2 sentences describing what this skill does and when to trigger it (shown on the marketplace row)"
                  : "1~2 句话说明此技能解决什么问题、何时触发（将直接展示在扩展市场列表行上）"
              }
              className="p-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[13px] leading-[19px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue resize-y"
            />
          </div>

          {/* Open 3-in-1 Skill Icon Studio + Live Kettu Frameless Marketplace Row Preview */}
          <div className="p-3.5 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low/70 dark:bg-dark-surface-container-low/70 flex flex-col gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <span className="text-[12.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                  {isEn
                    ? "Exclusive Skill Icon & Live Marketplace Preview"
                    : "专属图标设计与扩展市场实时预览"}
                </span>
                {skillIconValidation?.ok ? (
                  <span className="px-2 py-0.5 rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25 text-[10.5px] font-medium whitespace-nowrap">
                    {isEn
                      ? `Custom SVG · ${formatBytesCompact(skillIconValidation.bytes)}`
                      : `自定义 SVG · ${formatBytesCompact(skillIconValidation.bytes)}`}
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant text-[10.5px] whitespace-nowrap">
                    {isEn ? "Default placeholder" : "默认占位符号"}
                  </span>
                )}
              </div>
              <span className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {isEn
                  ? "48×48 static safe SVG · auto-packaged as assets/icon.svg"
                  : "48×48 纯静态安全 SVG · 打包自动写入 assets/icon.svg"}
              </span>
            </div>

            {/* Live Kettu Frameless List-Row Preview */}
            <div className="px-3.5 py-3 rounded-xl bg-light-surface dark:bg-dark-surface border border-light-outline-variant/65 dark:border-dark-outline-variant/65 flex items-center gap-3">
              {skillIconDataUrl ? (
                <div className="w-12 h-12 rounded-[13px] overflow-hidden shrink-0 flex items-center justify-center bg-light-surface-container-low/90 dark:bg-dark-surface-container-low/90 border border-light-outline-variant/65 dark:border-dark-outline-variant/65 shadow-[0_1px_2px_rgba(15,23,42,0.04)]">
                  <img
                    src={skillIconDataUrl}
                    alt=""
                    draggable={false}
                    className="w-full h-full object-contain"
                  />
                </div>
              ) : (
                <MarketplaceIcon
                  plugin={{
                    id: effectiveSkillId,
                    icon: skillIcon || "sparkles",
                    kind: "skill",
                  }}
                  size="md"
                />
              )}

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="text-[14px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                    {skillName.trim() ||
                      (isEn ? "Untitled AI Skill" : "未命名 AI 技能")}
                  </span>
                  <span className="font-mono text-[10.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                    v{skillVersion.trim() || "1.0.0"}
                  </span>
                </div>
                <p className="text-[12.5px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate mt-0.5">
                  {skillDescription.trim() ||
                    (isEn
                      ? "One-line summary displayed in the Extensions Marketplace list"
                      : "一句话简介，将在扩展市场列表中展示")}
                </p>
                <div className="text-[11px] text-light-on-surface-variant/80 dark:text-dark-on-surface-variant/80 truncate mt-1">
                  {isEn
                    ? `@Community · ${skillCategory} · AI Skill`
                    : `@社区开发者 · ${skillCategory} · AI 技能`}
                </div>
              </div>

              <span className="h-7 px-3 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface inline-flex items-center justify-center shrink-0 whitespace-nowrap select-none">
                {t("marketplace.skillAddBtn")}
              </span>
            </div>

            {/* Action Buttons: AI Generate + Copy Prompt + Upload SVG + Paste/Edit SVG + Clear */}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={generatingSkillIcon}
                onClick={() => void handleAiGenerateSkillIcon()}
                className="h-8 px-3 rounded-lg bg-office-blue text-white text-[12px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:opacity-90 disabled:opacity-55"
              >
                {generatingSkillIcon ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>
                  {generatingSkillIcon
                    ? isEn
                      ? "Generating SVG..."
                      : "AI 设计图标中..."
                    : isEn
                    ? "Generate Exclusive Icon with AI"
                    : "AI 生成专属图标"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => void handleCopySkillIconPrompt()}
                className="h-8 px-3 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface hover:border-office-blue inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                {copiedSkillIconPrompt ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                ) : (
                  <Copy className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>
                  {isEn ? "Copy AI Icon Prompt" : "复制 AI 图标提示词"}
                </span>
              </button>

              <input
                ref={skillSvgFileInputRef}
                type="file"
                accept=".svg,image/svg+xml"
                className="hidden"
                onChange={(e) => void handleUploadSkillSvgFile(e)}
              />
              <button
                type="button"
                onClick={() => skillSvgFileInputRef.current?.click()}
                className="h-8 px-3 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface hover:border-office-blue inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5 shrink-0" />
                <span>{isEn ? "Upload SVG" : "上传 SVG"}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowSkillSvgEditor((v) => !v)}
                className={`h-8 px-2.5 rounded-lg border text-[12px] font-medium inline-flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors ${
                  showSkillSvgEditor
                    ? "bg-light-secondary-container dark:bg-dark-secondary-container border-office-blue text-office-blue dark:text-dark-primary"
                    : "border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue"
                }`}
              >
                <Code2 className="w-3.5 h-3.5 shrink-0" />
                <span>
                  {isEn ? "Paste / Edit SVG" : "粘贴 / 编辑 SVG 源码"}
                </span>
              </button>

              <button
                type="button"
                onClick={() => setShowSkillIconPrompt((v) => !v)}
                className="h-8 px-2.5 rounded-lg text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-office-blue dark:hover:text-dark-primary inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                {showSkillIconPrompt ? (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>{isEn ? "Prompt Preview" : "查看提示词"}</span>
              </button>

              {skillIconSvg.trim().length > 0 && (
                <button
                  type="button"
                  onClick={() => setSkillIconSvg("")}
                  className="h-8 px-2.5 rounded-lg text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-red-600 dark:hover:text-red-400 inline-flex items-center gap-1 whitespace-nowrap shrink-0 ml-auto"
                >
                  <Trash2 className="w-3.5 h-3.5 shrink-0" />
                  <span>{isEn ? "Clear Custom Icon" : "清空自定义图标"}</span>
                </button>
              )}
            </div>

            {/* Collapsible Semantic AI Icon Prompt Preview */}
            {showSkillIconPrompt && (
              <div className="rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface overflow-hidden">
                <div className="px-3 py-1.5 border-b border-light-outline-variant/70 dark:border-dark-outline-variant/70 bg-light-surface-container/50 dark:bg-dark-surface-container/50 flex items-center justify-between text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  <span>
                    {isEn
                      ? "Live semantic icon design prompt (auto-synced with skill name & description)"
                      : "实时语义化图标设计提示词（随技能名称与简介自动联动）"}
                  </span>
                </div>
                <pre className="p-3 font-mono text-[11.5px] leading-[18px] text-light-on-surface dark:text-dark-on-surface whitespace-pre-wrap max-h-48 overflow-y-auto selectable-text">
                  {skillIconPrompt}
                </pre>
              </div>
            )}

            {/* Collapsible Direct SVG Source Editor */}
            {showSkillSvgEditor && (
              <div className="flex flex-col gap-1.5">
                <textarea
                  rows={5}
                  value={skillIconSvg}
                  onChange={(e) => {
                    const nextVal = e.target.value;
                    if (/```/.test(nextVal)) {
                      const extracted = extractSvgFromAiText(nextVal);
                      if (extracted) {
                        setSkillIconSvg(extracted);
                        return;
                      }
                    }
                    setSkillIconSvg(nextVal);
                  }}
                  placeholder={
                    isEn
                      ? '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">...</svg>'
                      : '粘贴 <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48">...</svg> 源码，实时联动上方预览'
                  }
                  className="p-2.5 rounded-lg bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[11.5px] leading-[17px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue resize-y"
                />
                {skillIconSvg.trim() && skillIconValidation && !skillIconValidation.ok && (
                  <div className="px-2.5 py-1.5 rounded-lg bg-red-500/10 border border-red-500/25 text-red-700 dark:text-red-300 text-[11.5px] flex items-center gap-1.5">
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {isEn
                        ? skillIconValidation.reasonEn
                        : skillIconValidation.reasonZh}
                    </span>
                  </div>
                )}
              </div>
            )}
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
      ) : mode === "theme" ? (
        <ThemeCreatorStudio
          isActive={isActive && mode === "theme"}
          onOpenPublishModal={onOpenPublishModal}
        />
      ) : (
        /* 4th Tab: High-Density "My Published Works" Workbench */
        <section className="p-5 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface flex flex-col gap-4">
          {/* Header Bar */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-light-surface-container dark:bg-dark-surface-container text-office-blue dark:text-dark-primary flex items-center justify-center shrink-0">
                <KeyRound className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2 flex-wrap">
                  <h3 className="text-[15px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                    {t("marketplace.myPublishedTitle")}
                  </h3>
                  <span className="px-2 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[11px] font-medium tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {managedPlugins.length}
                  </span>
                </div>
                <p className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                  {isEn
                    ? "Track review status, manage versions, and handle feedback across your published extensions."
                    : "统一追踪审核进度、版本更新与下架治理，高效管理你发布的所有作品。"}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={loadingSubmissionStatuses}
                onClick={() => {
                  void Promise.all([
                    refreshManagedPlugins(),
                    fetchSubmissionStatuses(),
                  ]);
                }}
                className="h-8 px-3 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant text-[12px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue hover:text-office-blue dark:hover:text-dark-primary inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 disabled:opacity-55 transition-colors"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${
                    loadingSubmissionStatuses ? "animate-spin" : ""
                  }`}
                />
                <span>{t("marketplace.gov.refreshStatuses")}</span>
              </button>
              <button
                type="button"
                onClick={() => onOpenPublishModal()}
                className="h-8 px-3.5 rounded-lg bg-office-blue text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 hover:opacity-90 transition-opacity"
              >
                <Plus className="w-3.5 h-3.5 stroke-[2]" />
                <span>{isEn ? "Publish New" : "发布新作品"}</span>
              </button>
            </div>
          </div>

          {lastUnpublishNotice && (
            <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/25 text-emerald-700 dark:text-emerald-300 text-[12px] flex items-start justify-between gap-2">
              <div className="flex items-start gap-2 min-w-0">
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                <div className="space-y-1 min-w-0">
                  <div className="break-words">
                    {lastUnpublishNotice.message}
                  </div>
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
            <div className="py-10 px-4 rounded-xl border border-dashed border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low/60 dark:bg-dark-surface-container-low/60 flex flex-col items-center text-center gap-3">
              <div className="w-10 h-10 rounded-xl bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant flex items-center justify-center">
                <Layers className="w-5 h-5 stroke-[1.6]" />
              </div>
              <div className="max-w-md space-y-1">
                <p className="text-[13.5px] font-medium text-light-on-surface dark:text-dark-on-surface">
                  {isEn ? "No published works yet" : "还没有已发布的作品"}
                </p>
                <p className="text-[12px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {t("marketplace.myPublishedEmpty")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onOpenPublishModal()}
                className="h-8 px-4 rounded-lg bg-office-blue text-white text-[12.5px] font-medium inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{isEn ? "Publish First Work" : "发布首个作品"}</span>
              </button>
            </div>
          ) : (
            <>
              {/* Responsive Single-Row Filter, Search, Sort & View Toolbar */}
              <div className="flex flex-col gap-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  {/* Status Filter Pills */}
                  <div
                    role="group"
                    aria-label={isEn ? "Filter by status" : "按状态筛选"}
                    className="flex flex-wrap items-center gap-1"
                  >
                    {(
                      [
                        {
                          id: "all" as const,
                          label: isEn ? "All" : "全部",
                          count: worksStatusCounts.all,
                          isAttention: false,
                        },
                        {
                          id: "attention" as const,
                          label: isEn ? "Attention" : "需处理",
                          count: worksStatusCounts.attention,
                          isAttention: true,
                        },
                        {
                          id: "pending_review" as const,
                          label: isEn ? "Pending" : "审核中",
                          count: worksStatusCounts.pending_review,
                          isAttention: false,
                        },
                        {
                          id: "published" as const,
                          label: isEn ? "Published" : "已上架",
                          count: worksStatusCounts.published,
                          isAttention: false,
                        },
                        {
                          id: "withdrawn" as const,
                          label: isEn ? "Withdrawn" : "已撤回",
                          count: worksStatusCounts.withdrawn,
                          isAttention: false,
                        },
                      ] as const
                    ).map((pill) => {
                      const active = worksStatusFilter === pill.id;
                      return (
                        <button
                          key={pill.id}
                          type="button"
                          onClick={() => setWorksStatusFilter(pill.id)}
                          className={`h-7 px-2.5 rounded-full text-[11.5px] font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors border ${
                            active
                              ? "bg-light-secondary-container dark:bg-dark-secondary-container border-office-blue/35 text-office-blue dark:text-dark-primary"
                              : "bg-light-surface-container-low dark:bg-dark-surface-container-low border-light-outline-variant/75 dark:border-dark-outline-variant/75 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:border-light-outline-variant"
                          }`}
                        >
                          {pill.isAttention && pill.count > 0 && (
                            <span className="w-1.5 h-1.5 rounded-full bg-light-error dark:bg-dark-error shrink-0" />
                          )}
                          <span>{pill.label}</span>
                          <span className="text-[10.5px] tabular-nums opacity-70">
                            {pill.count}
                          </span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Right Controls: Kind Strip + Search + Sort + View Toggle */}
                  <div className="flex flex-wrap items-center gap-1.5">
                    {/* Kind Filter Segmented Strip */}
                    <div
                      role="group"
                      aria-label={isEn ? "Filter by kind" : "按类型筛选"}
                      className="inline-flex items-center p-0.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant/80"
                    >
                      {(
                        [
                          { id: "all" as const, label: isEn ? "All" : "全部" },
                          {
                            id: "plugin" as const,
                            label: isEn ? "Apps" : "应用",
                          },
                          {
                            id: "skill" as const,
                            label: isEn ? "Skills" : "技能",
                          },
                          {
                            id: "theme" as const,
                            label: isEn ? "Themes" : "主题",
                          },
                        ] as const
                      ).map((k) => {
                        const active = worksKindFilter === k.id;
                        return (
                          <button
                            key={k.id}
                            type="button"
                            onClick={() => setWorksKindFilter(k.id)}
                            className={`h-6 px-2 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
                              active
                                ? "bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface shadow-xs"
                                : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                            }`}
                          >
                            {k.label}
                          </button>
                        );
                      })}
                    </div>

                    {/* Compact Search Input */}
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-light-outline dark:text-dark-outline pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={worksSearchQuery}
                        onChange={(e) => setWorksSearchQuery(e.target.value)}
                        placeholder={
                          isEn ? "Search name or ID..." : "搜索名称或 ID..."
                        }
                        aria-label={
                          isEn ? "Search published works" : "搜索已发布作品"
                        }
                        className="w-[168px] sm:w-[190px] h-7 pl-7 pr-6 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/85 dark:border-dark-outline-variant/85 text-[12px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none focus:border-office-blue dark:focus:border-dark-primary transition-colors"
                      />
                      {worksSearchQuery && (
                        <button
                          type="button"
                          onClick={() => setWorksSearchQuery("")}
                          aria-label={t("common.cancel")}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 w-4 h-4 rounded-full flex items-center justify-center text-light-outline dark:text-dark-outline hover:text-light-on-surface dark:hover:text-dark-on-surface"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      )}
                    </div>

                    {/* Sort Portal Menu Trigger */}
                    <button
                      ref={sortButtonRef}
                      type="button"
                      aria-haspopup="menu"
                      aria-expanded={openSortMenu !== null}
                      onClick={(e) => {
                        if (openSortMenu) {
                          setOpenSortMenu(null);
                          return;
                        }
                        const rect = e.currentTarget.getBoundingClientRect();
                        setOpenOverflowMenu(null);
                        setOpenSortMenu(
                          computeClampedMenuPos(rect, 152, 118, "right")
                        );
                      }}
                      className="h-7 px-2.5 rounded-lg border border-light-outline-variant/85 dark:border-dark-outline-variant/85 bg-light-surface-container-low dark:bg-dark-surface-container-low text-[11.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:border-office-blue/50 inline-flex items-center gap-1 whitespace-nowrap transition-colors"
                    >
                      <ArrowUpDown className="w-3 h-3 shrink-0" />
                      <span>
                        {worksSortBy === "status"
                          ? isEn
                            ? "Status First"
                            : "状态优先"
                          : worksSortBy === "newest"
                          ? isEn
                            ? "Newest"
                            : "最近发布"
                          : isEn
                          ? "Name"
                          : "名称"}
                      </span>
                      <ChevronDown className="w-3 h-3 opacity-65 shrink-0" />
                    </button>

                    {/* List vs Grid View Mode Toggle */}
                    <div
                      role="group"
                      aria-label={isEn ? "View mode" : "视图切换"}
                      className="inline-flex items-center p-0.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant/80"
                    >
                      <button
                        type="button"
                        onClick={() => setWorksViewMode("list")}
                        title={isEn ? "List view" : "列表视图"}
                        aria-label={isEn ? "List view" : "列表视图"}
                        aria-pressed={worksViewMode === "list"}
                        className={`w-6 h-6 rounded-md inline-flex items-center justify-center transition-colors ${
                          worksViewMode === "list"
                            ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary shadow-xs"
                            : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                        }`}
                      >
                        <List className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setWorksViewMode("grid")}
                        title={isEn ? "Grid view" : "网格视图"}
                        aria-label={isEn ? "Grid view" : "网格视图"}
                        aria-pressed={worksViewMode === "grid"}
                        className={`w-6 h-6 rounded-md inline-flex items-center justify-center transition-colors ${
                          worksViewMode === "grid"
                            ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary shadow-xs"
                            : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                        }`}
                      >
                        <LayoutGrid className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Filtered Empty State vs Works List / Grid */}
              {filteredSortedWorks.length === 0 ? (
                <div className="py-8 px-4 rounded-xl border border-dashed border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low/50 dark:bg-dark-surface-container-low/50 flex flex-col items-center text-center gap-2.5">
                  <p className="text-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {isEn
                      ? "No published works match your current filters."
                      : "没有符合当前筛选条件的作品。"}
                  </p>
                  {hasActiveWorksFilters && (
                    <button
                      type="button"
                      onClick={() => {
                        setWorksStatusFilter("all");
                        setWorksKindFilter("all");
                        setWorksSearchQuery("");
                      }}
                      className="h-7 px-3 rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-[12px] font-medium text-office-blue dark:text-dark-primary hover:border-office-blue transition-colors"
                    >
                      {isEn ? "Reset filters" : "重置筛选"}
                    </button>
                  )}
                </div>
              ) : (
                <div
                  className={
                    worksViewMode === "grid"
                      ? "grid grid-cols-1 sm:grid-cols-2 gap-3"
                      : "flex flex-col divide-y divide-light-outline-variant/75 dark:divide-dark-outline-variant/75 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low/55 dark:bg-dark-surface-container-low/55 overflow-hidden"
                  }
                >
                  {paginatedWorks.map((item) => {
                    const displayName = item.name || item.pluginId;
                    const kind = normalizeManagedKind(item.kind);
                    const isSkill = kind === "skill";
                    const isThemeItem = kind === "theme";
                    const dateLabel = formatPublishedAt(item.publishedAt, isEn);
                    const statusInfo = submissionStatuses[item.pluginId];
                    const rawStatus = statusInfo?.status;
                    const statusBadge = getGovernanceStatusBadge(rawStatus, t);
                    const hasFeedback = Boolean(
                      (rawStatus === "changes_requested" ||
                        rawStatus === "yanked") &&
                        statusInfo?.feedback?.trim()
                    );
                    const isWithdrawing = withdrawingId === item.pluginId;
                    const isGithubChannelOnly =
                      item.channel === "github" && !item.hasManageToken;

                    const catalogItem = pluginsById.get(item.pluginId);
                    const rawSwatches =
                      catalogItem?.manifest?.contributes?.themes?.[0]
                        ?.previewSwatches ?? catalogItem?.previewSwatches;
                    const safeSwatches =
                      isThemeItem && Array.isArray(rawSwatches)
                        ? rawSwatches
                            .filter((hex) => isSafeColorLiteral(hex))
                            .slice(0, 4)
                        : [];

                    const KindIcon = isSkill
                      ? Sparkles
                      : isThemeItem
                      ? Palette
                      : Code2;
                    const kindLabel = isSkill
                      ? isEn
                        ? "Skill"
                        : "技能"
                      : isThemeItem
                      ? isEn
                        ? "Theme"
                        : "主题"
                      : isEn
                      ? "App"
                      : "应用";
                    const kindBadgeCls = isSkill
                      ? "bg-indigo-500/12 text-indigo-700 dark:text-indigo-300"
                      : isThemeItem
                      ? "bg-rose-500/12 text-rose-700 dark:text-rose-300"
                      : "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant";

                    // Single primary contextual action per row/card
                    let primaryActionNode: React.ReactNode;
                    if (
                      rawStatus === "changes_requested" ||
                      rawStatus === "yanked"
                    ) {
                      primaryActionNode = (
                        <button
                          type="button"
                          onClick={() => onOpenPublishModal()}
                          className="h-7 px-3 rounded-full border border-amber-500/50 bg-amber-500/12 text-amber-800 dark:text-amber-300 text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap hover:bg-amber-500/20 transition-colors"
                        >
                          <Rocket className="w-3 h-3 shrink-0" />
                          <span>{isEn ? "Fix & Resubmit" : "修复并重提"}</span>
                        </button>
                      );
                    } else if (rawStatus === "pending_review") {
                      primaryActionNode = (
                        <button
                          type="button"
                          disabled={!item.hasManageToken || isWithdrawing}
                          title={
                            !item.hasManageToken
                              ? isEn
                                ? "No management token stored in OS keyring"
                                : "本机钥匙串中未保存该作品的管理凭证"
                              : undefined
                          }
                          onClick={() => void handleWithdrawSubmission(item)}
                          className="h-7 px-3 rounded-full border border-amber-500/45 bg-amber-500/10 text-amber-800 dark:text-amber-300 text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap hover:bg-amber-500/20 disabled:opacity-45 disabled:cursor-not-allowed transition-colors"
                        >
                          {isWithdrawing ? (
                            <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                          ) : (
                            <Undo2 className="w-3 h-3 shrink-0" />
                          )}
                          <span>{t("marketplace.gov.withdrawBtn")}</span>
                        </button>
                      );
                    } else if (rawStatus === "withdrawn") {
                      primaryActionNode = (
                        <button
                          type="button"
                          onClick={() => onOpenPublishModal()}
                          className="h-7 px-3 rounded-full border border-office-blue/45 bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap hover:opacity-90 transition-opacity"
                        >
                          <Rocket className="w-3 h-3 shrink-0" />
                          <span>{isEn ? "Resubmit" : "重新提交"}</span>
                        </button>
                      );
                    } else {
                      primaryActionNode = (
                        <button
                          type="button"
                          onClick={() => onOpenPublishModal()}
                          className="h-7 px-3 rounded-full border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap hover:border-office-blue hover:text-office-blue dark:hover:text-dark-primary transition-colors"
                        >
                          <Upload className="w-3 h-3 shrink-0" />
                          <span>{isEn ? "Publish Update" : "发布更新"}</span>
                        </button>
                      );
                    }

                    const isOverflowOpen =
                      openOverflowMenu?.pluginId === item.pluginId;

                    const overflowTriggerBtn = (
                      <button
                        type="button"
                        data-works-overflow-trigger="true"
                        aria-haspopup="menu"
                        aria-expanded={isOverflowOpen}
                        aria-label={isEn ? "More actions" : "更多操作"}
                        onClick={(e) => {
                          if (isOverflowOpen) {
                            setOpenOverflowMenu(null);
                            return;
                          }
                          const rect = e.currentTarget.getBoundingClientRect();
                          const rawPrUrl = statusInfo?.prUrl || item.prUrl;
                          const hasPrLink = Boolean(
                            rawPrUrl && /^https?:\/\//i.test(rawPrUrl)
                          );
                          const hasUnpublishOption =
                            rawStatus !== "pending_review" &&
                            rawStatus !== "withdrawn";
                          const itemCount =
                            1 +
                            (hasPrLink ? 1 : 0) +
                            (hasUnpublishOption ? 1 : 0);
                          const estimatedMenuHeight = itemCount * 34 + 12;
                          setOpenSortMenu(null);
                          setOpenOverflowMenu({
                            pluginId: item.pluginId,
                            ...computeClampedMenuPos(
                              rect,
                              168,
                              estimatedMenuHeight,
                              "right"
                            ),
                          });
                        }}
                        className={`w-7 h-7 rounded-lg inline-flex items-center justify-center transition-colors shrink-0 ${
                          isOverflowOpen
                            ? "bg-light-surface-container-high dark:bg-dark-surface-container-high text-light-on-surface dark:text-dark-on-surface"
                            : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface"
                        }`}
                      >
                        <MoreHorizontal className="w-4 h-4" />
                      </button>
                    );

                    const tokenBadge = item.hasManageToken ? (
                      <span
                        title={
                          isEn
                            ? "Management token saved in OS keyring"
                            : "本机钥匙串已保存管理凭证"
                        }
                        className="px-1.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[10px] font-medium inline-flex items-center gap-0.5 whitespace-nowrap"
                      >
                        <Check className="w-2.5 h-2.5 shrink-0" />
                        <span>{isEn ? "Token" : "凭证"}</span>
                      </span>
                    ) : isGithubChannelOnly ? (
                      <span className="px-1.5 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant text-[10px] font-medium inline-flex items-center gap-0.5 whitespace-nowrap">
                        <GitPullRequest className="w-2.5 h-2.5 shrink-0" />
                        <span>GitHub PR</span>
                      </span>
                    ) : (
                      <span className="px-1.5 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant/80 dark:text-dark-on-surface-variant/80 text-[10px] whitespace-nowrap">
                        {isEn ? "No token" : "无凭证"}
                      </span>
                    );

                    if (worksViewMode === "grid") {
                      return (
                        <div
                          key={item.pluginId}
                          className="p-3.5 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low/65 dark:bg-dark-surface-container-low/65 flex flex-col justify-between gap-3"
                        >
                          <div className="flex flex-col gap-2 min-w-0">
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <div
                                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${kindBadgeCls}`}
                                >
                                  <KindIcon className="w-4 h-4 stroke-[1.7]" />
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className="text-[13px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate max-w-[180px]">
                                      {displayName}
                                    </span>
                                    {item.version && (
                                      <span className="font-mono text-[10.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                        v{item.version}
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1.5 text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                                    <span className="font-mono truncate max-w-[160px]">
                                      {item.pluginId}
                                    </span>
                                    {dateLabel && (
                                      <>
                                        <span className="opacity-40">·</span>
                                        <span className="whitespace-nowrap">
                                          {dateLabel}
                                        </span>
                                      </>
                                    )}
                                  </div>
                                </div>
                              </div>
                              {overflowTriggerBtn}
                            </div>

                            <div className="flex items-center gap-1.5 flex-wrap">
                              <span
                                className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium whitespace-nowrap ${kindBadgeCls}`}
                              >
                                {kindLabel}
                              </span>
                              {statusBadge && (
                                <span
                                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium whitespace-nowrap ${statusBadge.cls}`}
                                >
                                  {statusBadge.label}
                                </span>
                              )}
                              {tokenBadge}
                              {safeSwatches.length > 0 && (
                                <span
                                  aria-label={
                                    isEn ? "Theme swatches" : "主题色板"
                                  }
                                  className="inline-flex items-center gap-1 ml-0.5"
                                >
                                  {safeSwatches.map((hex, idx) => (
                                    <span
                                      key={`${item.pluginId}-sw-${idx}`}
                                      style={{ backgroundColor: hex }}
                                      className="w-2.5 h-2.5 rounded-full border border-black/15 dark:border-white/20 shrink-0"
                                    />
                                  ))}
                                </span>
                              )}
                            </div>

                            {hasFeedback && (
                              <div
                                className={`px-2.5 py-1.5 rounded-lg border text-[11.5px] leading-[16.5px] flex items-start gap-1.5 ${
                                  rawStatus === "yanked"
                                    ? "bg-orange-500/[0.08] border-orange-500/25 text-orange-800 dark:text-orange-300"
                                    : "bg-red-500/[0.08] border-red-500/25 text-red-700 dark:text-red-300"
                                }`}
                              >
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                                <span className="min-w-0 line-clamp-2 break-words">
                                  <strong className="font-semibold">
                                    {t("marketplace.gov.feedbackLabel")}
                                    {isEn ? ": " : "："}
                                  </strong>
                                  {statusInfo?.feedback}
                                </span>
                              </div>
                            )}
                          </div>

                          <div className="pt-2 border-t border-light-outline-variant/60 dark:border-dark-outline-variant/60 flex items-center justify-end gap-1.5">
                            {primaryActionNode}
                          </div>
                        </div>
                      );
                    }

                    /* Compact 52px List Row */
                    return (
                      <div
                        key={item.pluginId}
                        className="flex flex-col hover:bg-light-surface-container/45 dark:hover:bg-dark-surface-container/45 transition-colors"
                      >
                        <div className="min-h-[52px] px-3.5 py-2 flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0 flex-1">
                            <div
                              className={`w-7 h-7 rounded-lg flex items-center justify-center shrink-0 ${kindBadgeCls}`}
                            >
                              <KindIcon className="w-3.5 h-3.5 stroke-[1.75]" />
                            </div>
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-[13px] font-medium text-light-on-surface dark:text-dark-on-surface truncate max-w-[220px]">
                                  {displayName}
                                </span>
                                {item.version && (
                                  <span className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                    v{item.version}
                                  </span>
                                )}
                                <span
                                  className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium whitespace-nowrap ${kindBadgeCls}`}
                                >
                                  {kindLabel}
                                </span>
                                {safeSwatches.length > 0 && (
                                  <span
                                    aria-label={
                                      isEn ? "Theme swatches" : "主题色板"
                                    }
                                    className="inline-flex items-center gap-1"
                                  >
                                    {safeSwatches.map((hex, idx) => (
                                      <span
                                        key={`${item.pluginId}-sw-${idx}`}
                                        style={{ backgroundColor: hex }}
                                        className="w-2.5 h-2.5 rounded-full border border-black/15 dark:border-white/20 shrink-0"
                                      />
                                    ))}
                                  </span>
                                )}
                                {statusBadge && (
                                  <span
                                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium whitespace-nowrap ${statusBadge.cls}`}
                                  >
                                    {statusBadge.label}
                                  </span>
                                )}
                                {tokenBadge}
                              </div>
                              <div className="flex items-center gap-1.5 text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant mt-0.5">
                                <span className="font-mono truncate max-w-[260px]">
                                  {item.pluginId}
                                </span>
                                {dateLabel && (
                                  <>
                                    <span className="opacity-40">·</span>
                                    <span className="whitespace-nowrap">
                                      {dateLabel}
                                    </span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {primaryActionNode}
                            {overflowTriggerBtn}
                          </div>
                        </div>

                        {hasFeedback && (
                          <div
                            className={`mx-3.5 mb-2.5 px-2.5 py-1.5 rounded-lg border text-[11.5px] leading-[17px] flex items-center gap-1.5 ${
                              rawStatus === "yanked"
                                ? "bg-orange-500/[0.08] border-orange-500/25 text-orange-800 dark:text-orange-300"
                                : "bg-red-500/[0.08] border-red-500/25 text-red-700 dark:text-red-300"
                            }`}
                          >
                            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                            <div className="min-w-0 truncate">
                              <span className="font-semibold">
                                {t("marketplace.gov.feedbackLabel")}
                                {isEn ? ": " : "："}
                              </span>
                              <span title={statusInfo?.feedback ?? undefined}>
                                {statusInfo?.feedback}
                              </span>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Pagination Controls (shown when > 10 matching items) */}
              {filteredSortedWorks.length > WORKS_PAGE_SIZE && (
                <div className="pt-1 flex items-center justify-between gap-2 text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  <span className="tabular-nums">
                    {isEn
                      ? `Showing ${(clampedWorksPage - 1) * WORKS_PAGE_SIZE + 1}–${Math.min(
                          clampedWorksPage * WORKS_PAGE_SIZE,
                          filteredSortedWorks.length
                        )} of ${filteredSortedWorks.length}`
                      : `显示第 ${(clampedWorksPage - 1) * WORKS_PAGE_SIZE + 1}–${Math.min(
                          clampedWorksPage * WORKS_PAGE_SIZE,
                          filteredSortedWorks.length
                        )} 项，共 ${filteredSortedWorks.length} 项`}
                  </span>
                  <div className="inline-flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={clampedWorksPage <= 1}
                      onClick={() =>
                        setWorksPage(Math.max(1, clampedWorksPage - 1))
                      }
                      className="h-7 px-2.5 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low inline-flex items-center gap-1 text-[12px] text-light-on-surface dark:text-dark-on-surface hover:border-office-blue disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      <span>{isEn ? "Prev" : "上一页"}</span>
                    </button>
                    <span className="px-2 tabular-nums font-medium text-light-on-surface dark:text-dark-on-surface">
                      {clampedWorksPage} / {worksTotalPages}
                    </span>
                    <button
                      type="button"
                      disabled={clampedWorksPage >= worksTotalPages}
                      onClick={() =>
                        setWorksPage(
                          Math.min(worksTotalPages, clampedWorksPage + 1)
                        )
                      }
                      className="h-7 px-2.5 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low inline-flex items-center gap-1 text-[12px] text-light-on-surface dark:text-dark-on-surface hover:border-office-blue disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
                    >
                      <span>{isEn ? "Next" : "下一页"}</span>
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      )}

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
                                {t("marketplace.gov.feedbackLabel")}
                                {isEn ? ": " : "："}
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

      {/* Portal: Sort Menu for "My Works" */}
      {isActive &&
        mode === "published" &&
        openSortMenu &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={sortMenuRef}
            role="menu"
            style={{
              position: "fixed",
              top: openSortMenu.top,
              left: openSortMenu.left,
              backgroundColor: "var(--uo-bg-surface)",
            }}
            className="z-50 w-[152px] p-1 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant shadow-lg flex flex-col gap-0.5"
          >
            {(
              [
                {
                  id: "status" as const,
                  label: isEn ? "Status First" : "状态优先",
                },
                {
                  id: "newest" as const,
                  label: isEn ? "Newest" : "最近发布",
                },
                {
                  id: "name" as const,
                  label: isEn ? "Name" : "名称",
                },
              ] as const
            ).map((opt) => {
              const selected = worksSortBy === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={selected}
                  onClick={() => {
                    setWorksSortBy(opt.id);
                    setOpenSortMenu(null);
                  }}
                  className={`h-8 px-2.5 rounded-lg text-[12px] flex items-center justify-between gap-2 transition-colors ${
                    selected
                      ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium"
                      : "text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                  }`}
                >
                  <span>{opt.label}</span>
                  {selected && <Check className="w-3.5 h-3.5 shrink-0" />}
                </button>
              );
            })}
          </div>,
          document.body
        )}

      {/* Portal: Overflow Actions Menu (`⋯`) for a Published Work */}
      {isActive &&
        mode === "published" &&
        openOverflowMenu &&
        activeOverflowItem &&
        typeof document !== "undefined" &&
        (() => {
          const item = activeOverflowItem;
          const statusInfo = submissionStatuses[item.pluginId];
          const rawStatus = statusInfo?.status;
          const rawPrUrl = statusInfo?.prUrl || item.prUrl;
          const safePrUrl =
            rawPrUrl && /^https?:\/\//i.test(rawPrUrl) ? rawPrUrl : undefined;
          const isGithubChannelOnly =
            item.channel === "github" && !item.hasManageToken;
          const showUnpublishOption =
            rawStatus !== "pending_review" && rawStatus !== "withdrawn";
          const canSelfUnpublish =
            showUnpublishOption && item.hasManageToken && !isGithubChannelOnly;

          return createPortal(
            <div
              ref={overflowMenuRef}
              role="menu"
              style={{
                position: "fixed",
                top: openOverflowMenu.top,
                left: openOverflowMenu.left,
                backgroundColor: "var(--uo-bg-surface)",
              }}
              className="z-50 w-[168px] p-1 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant shadow-lg flex flex-col gap-0.5"
            >
              {safePrUrl && (
                <a
                  href={safePrUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  role="menuitem"
                  onClick={() => setOpenOverflowMenu(null)}
                  className="h-8 px-2.5 rounded-lg text-[12px] text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container flex items-center gap-2 transition-colors"
                >
                  <GitPullRequest className="w-3.5 h-3.5 text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0" />
                  <span className="truncate">
                    {isEn ? "View Review PR" : "查看审核 PR"}
                  </span>
                </a>
              )}
              <button
                type="button"
                role="menuitem"
                onClick={() => {
                  setOpenOverflowMenu(null);
                  void handleCopyWorkId(item.pluginId);
                }}
                className="h-8 px-2.5 rounded-lg text-[12px] text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container flex items-center gap-2 transition-colors text-left"
              >
                <Copy className="w-3.5 h-3.5 text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0" />
                <span className="truncate">{isEn ? "Copy ID" : "复制 ID"}</span>
              </button>
              {showUnpublishOption && (
                <>
                  <div className="my-0.5 h-px bg-light-outline-variant/70 dark:bg-dark-outline-variant/70" />
                  <button
                    type="button"
                    role="menuitem"
                    disabled={!canSelfUnpublish || submittingUnpublish}
                    title={
                      isGithubChannelOnly
                        ? isEn
                          ? "Submitted via GitHub PR; unpublish via repository PR"
                          : "通过 GitHub PR 渠道发布，请在仓库 PR 中下架"
                        : !item.hasManageToken
                        ? isEn
                          ? "No management token stored in OS keyring"
                          : "本机钥匙串中未保存该作品的管理凭证"
                        : undefined
                    }
                    onClick={() => {
                      setOpenOverflowMenu(null);
                      setUnpublishTarget(item);
                      setUnpublishReason("");
                    }}
                    className="h-8 px-2.5 rounded-lg text-[12px] text-light-error dark:text-dark-error hover:bg-light-error-container/40 flex items-center gap-2 transition-colors text-left disabled:opacity-45 disabled:cursor-not-allowed"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {t("marketplace.unpublishBtn")}
                    </span>
                  </button>
                </>
              )}
            </div>,
            document.body
          );
        })()}

      {/* Portal: Self-Unpublish Confirmation Modal */}
      {isActive &&
        activeUnpublishTarget &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            onClick={() => {
              if (!submittingUnpublish) {
                setUnpublishTarget(null);
                setUnpublishReason("");
              }
            }}
            className="fixed inset-0 z-50 bg-black/40 flex items-center justify-center px-4"
          >
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!submittingUnpublish) {
                  void handleConfirmUnpublish(activeUnpublishTarget);
                }
              }}
              onClick={(e) => e.stopPropagation()}
              style={{ backgroundColor: "var(--uo-bg-surface)" }}
              className="w-full max-w-md p-5 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant shadow-xl flex flex-col gap-3.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <h3 className="text-[15px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                    {t("marketplace.unpublishConfirmTitle", {
                      name:
                        activeUnpublishTarget.name ||
                        activeUnpublishTarget.pluginId,
                    })}
                  </h3>
                  <p className="mt-1 text-[12px] leading-[18px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {t("marketplace.unpublishConfirmDesc")}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={submittingUnpublish}
                  onClick={() => {
                    setUnpublishTarget(null);
                    setUnpublishReason("");
                  }}
                  aria-label={t("common.close")}
                  className="w-7 h-7 rounded-md flex items-center justify-center hover:bg-light-surface-container dark:hover:bg-dark-surface-container shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <input
                type="text"
                autoFocus
                value={unpublishReason}
                onChange={(e) => setUnpublishReason(e.target.value)}
                placeholder={t("marketplace.unpublishReasonPlaceholder")}
                className="h-9 px-3 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-light-error"
              />

              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  disabled={submittingUnpublish}
                  onClick={() => {
                    setUnpublishTarget(null);
                    setUnpublishReason("");
                  }}
                  className="h-8 px-3.5 rounded-lg border border-light-outline-variant dark:border-dark-outline-variant text-[12.5px] text-light-on-surface dark:text-dark-on-surface disabled:opacity-50"
                >
                  {t("common.cancel")}
                </button>
                <button
                  type="submit"
                  disabled={submittingUnpublish}
                  className="h-8 px-4 rounded-lg bg-light-error dark:bg-dark-error text-white dark:text-black text-[12.5px] font-medium inline-flex items-center gap-1.5 hover:opacity-90 disabled:opacity-50"
                >
                  {submittingUnpublish && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  )}
                  <span>{t("marketplace.unpublishBtn")}</span>
                </button>
              </div>
            </form>
          </div>,
          document.body
        )}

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
