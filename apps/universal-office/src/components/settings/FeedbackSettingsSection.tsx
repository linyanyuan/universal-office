import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { createPortal } from "react-dom";
import {
  Check,
  CheckCircle2,
  ClipboardList,
  Copy,
  Download,
  ExternalLink,
  Eye,
  ImagePlus,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  X,
} from "lucide-react";
import { MARKETPLACE_API_BASE_URL } from "@/components/marketplace/marketplaceConstants";
import { useLayoutMode } from "@/hooks/useLayoutMode";
import { useT, type I18nKey } from "@/i18n";
import { getSanitizedFrontendErrorLines } from "@/runtime/errorBuffer";
import {
  tauriBridge,
  type DiagnosticLogsBundle,
  type FeedbackCategory,
  type FeedbackEnvironmentInput,
  type FeedbackScreenshotInput,
  type SubmitFeedbackResult,
} from "@/services/tauriBridge";
import { usePluginStore } from "@/stores/pluginStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useUpdaterStore } from "@/stores/updaterStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";
import {
  SettingsDisclosure,
  SettingsGroupHeading,
  SettingsPageHeader,
  SettingsPillButton,
  SettingsPillSelect,
  SettingsRow,
  SettingsToggle,
} from "./SettingsPrimitives";

const GITHUB_ISSUES_URL = "https://github.com/linyanyuan/universal-office/issues";
const FEEDBACK_HISTORY_LS_KEY = "uoffice:feedback_history_v1";
const FEEDBACK_DEVICE_HASH_LS_KEY = "uoffice:feedback_device_hash_v1";
const MAX_HISTORY_ITEMS = 15;
const MAX_SCREENSHOTS = 3;
const MAX_SCREENSHOT_EDGE = 1440;
const MAX_SCREENSHOT_DATAURL_BYTES = 280 * 1024;
const DIAGNOSTIC_LOG_LINES = 200;

const LOG_RECOMMENDED_CATEGORIES = new Set<FeedbackCategory>([
  "bug",
  "plugin",
  "ai_sync",
]);

interface FeedbackHistoryItem {
  ticketId: string;
  category: FeedbackCategory;
  title: string;
  issueNumber?: number | null;
  issueUrl?: string | null;
  githubSynced: boolean;
  createdAt: number;
}

const CATEGORY_OPTIONS: Array<{ value: FeedbackCategory; labelKey: I18nKey }> = [
  { value: "bug", labelKey: "settings.feedback.catBug" },
  { value: "feature", labelKey: "settings.feedback.catFeature" },
  { value: "plugin", labelKey: "settings.feedback.catPlugin" },
  { value: "ai_sync", labelKey: "settings.feedback.catAiSync" },
  { value: "developer", labelKey: "settings.feedback.catDeveloper" },
];

function extractErrorMessage(err: unknown, fallback: string): string {
  if (!err) return fallback;
  if (typeof err === "string") return err.trim() || fallback;
  if (err instanceof Error) return err.message || String(err);
  if (typeof err === "object") {
    const obj = err as Record<string, unknown>;
    if (typeof obj.detail === "string" && obj.detail.trim()) return obj.detail.trim();
    if (typeof obj.message === "string" && obj.message.trim()) return obj.message.trim();
    if (typeof obj.error === "string" && obj.error.trim()) return obj.error.trim();
  }
  return String(err);
}

function getOrCreateFeedbackDeviceHash(): string {
  if (typeof window !== "undefined") {
    try {
      const existing = window.localStorage.getItem(FEEDBACK_DEVICE_HASH_LS_KEY);
      if (existing && /^[a-f0-9]{16,128}$/i.test(existing.trim())) {
        return existing.trim();
      }
    } catch {
      // Fall through to generation
    }
  }

  let hash = "";
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    const bytes = new Uint8Array(32);
    globalThis.crypto.getRandomValues(bytes);
    hash = Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  } else {
    const parts: string[] = [];
    for (let i = 0; i < 8; i += 1) {
      parts.push(Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, "0"));
    }
    hash = parts.join("");
  }

  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(FEEDBACK_DEVICE_HASH_LS_KEY, hash);
    } catch {
      // Ignore storage quota errors
    }
  }
  return hash;
}

function loadFeedbackHistory(): FeedbackHistoryItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(FEEDBACK_HISTORY_LS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const items: FeedbackHistoryItem[] = [];
    for (const entry of parsed) {
      if (!entry || typeof entry !== "object") continue;
      const obj = entry as Record<string, unknown>;
      if (
        typeof obj.ticketId !== "string" ||
        !obj.ticketId.trim() ||
        typeof obj.category !== "string" ||
        typeof obj.title !== "string"
      ) {
        continue;
      }
      items.push({
        ticketId: obj.ticketId,
        category: obj.category as FeedbackCategory,
        title: obj.title,
        issueNumber: typeof obj.issueNumber === "number" ? obj.issueNumber : null,
        issueUrl: typeof obj.issueUrl === "string" ? obj.issueUrl : null,
        githubSynced: Boolean(obj.githubSynced),
        createdAt: typeof obj.createdAt === "number" ? obj.createdAt : Date.now(),
      });
      if (items.length >= MAX_HISTORY_ITEMS) break;
    }
    return items;
  } catch {
    return [];
  }
}

function persistFeedbackHistory(items: FeedbackHistoryItem[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(
      FEEDBACK_HISTORY_LS_KEY,
      JSON.stringify(items.slice(0, MAX_HISTORY_ITEMS))
    );
  } catch {
    // Ignore storage quota errors
  }
}

function formatHistoryTime(ts: number, locale: string): string {
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) {
    return locale === "en-US" ? "Just now" : "刚刚";
  }
  if (diffSec < 3600) {
    const mins = Math.floor(diffSec / 60);
    return locale === "en-US" ? `${mins}m ago` : `${mins} 分钟前`;
  }
  if (diffSec < 86400) {
    const hrs = Math.floor(diffSec / 3600);
    return locale === "en-US" ? `${hrs}h ago` : `${hrs} 小时前`;
  }
  const d = new Date(ts);
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${mm}-${dd} ${hh}:${min}`;
}

function measureUtf8Bytes(text: string): number {
  if (typeof TextEncoder !== "undefined") {
    return new TextEncoder().encode(text).length;
  }
  return text.length;
}

function formatKb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0.0";
  return Math.max(0.1, bytes / 1024).toFixed(1);
}

function estimateBase64Bytes(dataUrl: string): number {
  const commaIdx = dataUrl.indexOf(",");
  if (commaIdx < 0) return dataUrl.length;
  const b64 = dataUrl.slice(commaIdx + 1);
  const padding = b64.endsWith("==") ? 2 : b64.endsWith("=") ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

async function loadImageElement(file: File): Promise<HTMLImageElement> {
  const objectUrl = URL.createObjectURL(file);
  try {
    return await new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("Unsupported or corrupted image file"));
      img.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function compressScreenshotFile(file: File): Promise<FeedbackScreenshotInput> {
  const img = await loadImageElement(file);
  const srcW = img.naturalWidth || img.width;
  const srcH = img.naturalHeight || img.height;
  if (!srcW || !srcH) {
    throw new Error("Empty image dimensions");
  }

  let scale = Math.min(1, MAX_SCREENSHOT_EDGE / Math.max(srcW, srcH));
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas 2D context unavailable");
  }

  const qualities = [0.8, 0.68, 0.56, 0.44];
  let bestDataUrl = "";
  let bestMime = "image/jpeg";

  for (let pass = 0; pass < 3; pass += 1) {
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));
    canvas.width = targetW;
    canvas.height = targetH;
    ctx.clearRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    for (const quality of qualities) {
      const webpUrl = canvas.toDataURL("image/webp", quality);
      const jpegUrl = canvas.toDataURL("image/jpeg", quality);
      const webpSupported = webpUrl.startsWith("data:image/webp");
      const candidate =
        webpSupported && webpUrl.length <= jpegUrl.length
          ? { url: webpUrl, mime: "image/webp" }
          : { url: jpegUrl, mime: "image/jpeg" };

      bestDataUrl = candidate.url;
      bestMime = candidate.mime;

      if (candidate.url.length <= MAX_SCREENSHOT_DATAURL_BYTES) {
        return {
          name: file.name,
          mimeType: bestMime,
          dataUrl: bestDataUrl,
          sizeBytes: estimateBase64Bytes(bestDataUrl),
        };
      }
    }

    scale *= 0.72;
  }

  if (bestDataUrl.length > MAX_SCREENSHOT_DATAURL_BYTES) {
    throw new Error("Image exceeds 280 KB after compression");
  }

  return {
    name: file.name,
    mimeType: bestMime,
    dataUrl: bestDataUrl,
    sizeBytes: estimateBase64Bytes(bestDataUrl),
  };
}

function getReproTemplate(category: FeedbackCategory, locale: string): string {
  if (locale === "en-US") {
    if (category === "plugin") {
      return [
        "### Steps to Reproduce",
        "1. ",
        "2. ",
        "",
        "### Expected Behavior",
        "- ",
        "",
        "### Actual Behavior / Error",
        "- ",
      ].join("\n");
    }
    if (category === "ai_sync") {
      return [
        "### Provider / Sync Backend",
        "- ",
        "",
        "### Steps & Error Details",
        "1. ",
        "2. ",
        "",
        "### Expected Behavior",
        "- ",
      ].join("\n");
    }
    return [
      "### Steps to Reproduce",
      "1. ",
      "2. ",
      "",
      "### Expected Behavior",
      "- ",
      "",
      "### Actual Behavior",
      "- ",
    ].join("\n");
  }

  if (category === "plugin") {
    return [
      "### 复现步骤",
      "1. ",
      "2. ",
      "",
      "### 预期结果",
      "- ",
      "",
      "### 实际现象 / 报错信息",
      "- ",
    ].join("\n");
  }
  if (category === "ai_sync") {
    return [
      "### 使用的模型供应商 / 同步方式",
      "- ",
      "",
      "### 操作步骤与报错现象",
      "1. ",
      "2. ",
      "",
      "### 预期表现",
      "- ",
    ].join("\n");
  }
  return [
    "### 复现步骤",
    "1. ",
    "2. ",
    "",
    "### 预期行为",
    "- ",
    "",
    "### 实际结果",
    "- ",
  ].join("\n");
}

function buildEnvironmentHeaderText(env: FeedbackEnvironmentInput): string {
  const pluginsList =
    env.enabledPlugins.length > 0 ? env.enabledPlugins.join(", ") : "(none)";
  return [
    "=== Environment ===",
    `App Version: v${env.appVersion}`,
    `OS / Arch: ${env.os} (${env.arch})`,
    `Install Kind: ${env.installKind}`,
    `Layout Mode: ${env.layoutMode}`,
    `Locale: ${env.locale}`,
    `Theme: ${env.theme}`,
    `Enabled Plugins (${env.enabledPlugins.length}): ${pluginsList}`,
  ].join("\n");
}

export function FeedbackSettingsSection() {
  const { t, locale } = useT();
  const layoutMode = useLayoutMode();

  const systemInfo = useSettingsStore((s) => s.systemInfo);
  const theme = useSettingsStore((s) => s.theme);
  const lightPalette = useSettingsStore((s) => s.preferences.lightPalette);
  const activeThemeRef = useSettingsStore((s) => s.preferences.activeThemeRef);

  const installKind = useUpdaterStore((s) => {
    const fromCheck = s.checkResult?.installKind;
    return fromCheck && fromCheck !== "unknown" ? fromCheck : s.installKind;
  });

  const plugins = usePluginStore((s) => s.plugins);
  const addToast = useWorkspaceStore((s) => s.addToast);

  const [category, setCategory] = useState<FeedbackCategory>("bug");
  const [pluginTarget, setPluginTarget] = useState<string>("marketplace");
  const [sdkRef, setSdkRef] = useState("");
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [contact, setContact] = useState("");
  const [screenshots, setScreenshots] = useState<FeedbackScreenshotInput[]>([]);
  const [processingImages, setProcessingImages] = useState(false);

  const [attachEnvironment, setAttachEnvironment] = useState(true);
  const [attachLogs, setAttachLogs] = useState(true);

  const [rustLogs, setRustLogs] = useState<DiagnosticLogsBundle | null>(null);
  const [loadingLogs, setLoadingLogs] = useState(true);
  const [frontendSnapshot, setFrontendSnapshot] = useState<{
    lines: string[];
    redactionCount: number;
  }>(() => getSanitizedFrontendErrorLines());

  const [submitting, setSubmitting] = useState(false);
  const [validationError, setValidationError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<SubmitFeedbackResult | null>(null);
  const [copiedTicketId, setCopiedTicketId] = useState<string | null>(null);

  const [history, setHistory] = useState<FeedbackHistoryItem[]>(() =>
    loadFeedbackHistory()
  );
  const [historyOpen, setHistoryOpen] = useState(false);
  const [logPreviewOpen, setLogPreviewOpen] = useState(false);
  const [exportingDiag, setExportingDiag] = useState(false);

  const screenshotInputRef = useRef<HTMLInputElement | null>(null);

  const installedPlugins = useMemo(
    () => plugins.filter((p) => p.installed),
    [plugins]
  );

  const enabledPlugins = useMemo(
    () => plugins.filter((p) => p.installed && p.enabled),
    [plugins]
  );

  const pluginTargetOptions = useMemo(() => {
    const installedOpts = installedPlugins.map((p) => ({
      value: p.id,
      label: `${p.name} (v${p.version})`,
    }));
    return [
      {
        value: "marketplace",
        label: t("settings.feedback.pluginMarketplaceOption"),
      },
      ...installedOpts,
    ];
  }, [installedPlugins, t]);

  const effectiveThemeLabel = useMemo(() => {
    if (activeThemeRef?.pluginId) {
      return `${theme}:${activeThemeRef.pluginId}`;
    }
    return theme === "light" ? `light:${lightPalette}` : "dark";
  }, [activeThemeRef, lightPalette, theme]);

  const environmentPayload = useMemo<FeedbackEnvironmentInput>(
    () => ({
      appVersion: systemInfo.appVersion || "0.3.4",
      os: systemInfo.platform || "unknown",
      arch: systemInfo.arch || "unknown",
      installKind: installKind || "unknown",
      layoutMode,
      locale,
      theme: effectiveThemeLabel,
      enabledPlugins: enabledPlugins.map((p) => `${p.id}@${p.version}`),
    }),
    [
      effectiveThemeLabel,
      enabledPlugins,
      installKind,
      layoutMode,
      locale,
      systemInfo.appVersion,
      systemInfo.arch,
      systemInfo.platform,
    ]
  );

  const loadDiagnosticLogs = useCallback(async () => {
    setLoadingLogs(true);
    try {
      const bundle = await tauriBridge.systemCollectDiagnosticLogs(DIAGNOSTIC_LOG_LINES);
      setRustLogs(bundle);
    } catch {
      setRustLogs({
        lines: [],
        text: "",
        lineCount: 0,
        byteSize: 0,
        redactionCount: 0,
        logDir: "",
      });
    } finally {
      setFrontendSnapshot(getSanitizedFrontendErrorLines());
      setLoadingLogs(false);
    }
  }, []);

  useEffect(() => {
    void loadDiagnosticLogs();
  }, [loadDiagnosticLogs]);

  // Escape key & Android hardware back discipline for Log Preview Modal
  useEffect(() => {
    if (!logPreviewOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setLogPreviewOpen(false);
      }
    };
    const handleMobileBack = (e: Event) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      setLogPreviewOpen(false);
    };
    window.addEventListener("keydown", handleKeyDown);
    window.addEventListener("uoffice:mobile-settings-back", handleMobileBack, true);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("uoffice:mobile-settings-back", handleMobileBack, true);
    };
  }, [logPreviewOpen]);

  const mergedDiagnostics = useMemo(() => {
    const rustLines = rustLogs?.lines ?? [];
    const feLines = frontendSnapshot.lines;
    const totalLogLines = rustLines.length + feLines.length;
    const totalRedactions =
      (rustLogs?.redactionCount ?? 0) + frontendSnapshot.redactionCount;

    const sections: string[] = [buildEnvironmentHeaderText(environmentPayload)];

    if (rustLines.length > 0) {
      sections.push("", "=== Rust Core Logs ===", rustLines.join("\n"));
    }
    if (feLines.length > 0) {
      sections.push("", "=== Frontend UI Error Buffer ===", feLines.join("\n"));
    }
    if (rustLines.length === 0 && feLines.length === 0) {
      sections.push("", t("settings.feedback.modalEmptyLogs"));
    }

    const previewText = sections.join("\n");
    const submitLogsParts: string[] = [];
    if (rustLines.length > 0) {
      submitLogsParts.push("=== Rust Core Logs ===", rustLines.join("\n"));
    }
    if (feLines.length > 0) {
      if (submitLogsParts.length > 0) submitLogsParts.push("");
      submitLogsParts.push("=== Frontend UI Error Buffer ===", feLines.join("\n"));
    }
    const submitLogsText = submitLogsParts.join("\n");
    const byteSize = measureUtf8Bytes(submitLogsText || previewText);

    return {
      totalLogLines,
      totalRedactions,
      byteSize,
      previewText,
      submitLogsText,
    };
  }, [environmentPayload, frontendSnapshot, rustLogs, t]);

  const isLogsRecommended = LOG_RECOMMENDED_CATEGORIES.has(category);

  const handleSelectCategory = (next: FeedbackCategory) => {
    setCategory(next);
    setAttachLogs(LOG_RECOMMENDED_CATEGORIES.has(next));
    setValidationError(null);
  };

  const handleInsertTemplate = () => {
    const tpl = getReproTemplate(category, locale);
    setDescription((prev) => {
      const trimmed = prev.trim();
      if (!trimmed) return tpl;
      const combined = `${prev.trimEnd()}\n\n${tpl}`;
      return combined.slice(0, 4000);
    });
  };

  const handleScreenshotChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = "";
    if (files.length === 0) return;

    const remainingSlots = MAX_SCREENSHOTS - screenshots.length;
    if (remainingSlots <= 0) {
      addToast(t("settings.feedback.screenshotsLimitToast"), "warning");
      return;
    }

    const toProcess = files.slice(0, remainingSlots);
    if (files.length > remainingSlots) {
      addToast(t("settings.feedback.screenshotsLimitToast"), "warning");
    }

    setProcessingImages(true);
    try {
      const processed: FeedbackScreenshotInput[] = [];
      for (const file of toProcess) {
        try {
          const item = await compressScreenshotFile(file);
          processed.push(item);
        } catch (err) {
          addToast(
            t("settings.feedback.screenshotsFailedToast", {
              reason: extractErrorMessage(err, t("common.unknownError")),
            }),
            "error"
          );
        }
      }
      if (processed.length > 0) {
        setScreenshots((prev) => [...prev, ...processed].slice(0, MAX_SCREENSHOTS));
      }
    } finally {
      setProcessingImages(false);
    }
  };

  const handleRemoveScreenshot = (index: number) => {
    setScreenshots((prev) => prev.filter((_, idx) => idx !== index));
  };

  const getCategoryLabel = useCallback(
    (cat: FeedbackCategory): string => {
      const match = CATEGORY_OPTIONS.find((item) => item.value === cat);
      return match ? t(match.labelKey) : cat;
    },
    [t]
  );

  const handleOpenExternalUrl = (url: string) => {
    void tauriBridge.systemOpenExternalUrl(url).catch((err) => {
      addToast(extractErrorMessage(err, t("common.unknownError")), "error");
    });
  };

  const handleCopyMarkdownReport = async () => {
    const lines: string[] = [
      `## [${getCategoryLabel(category)}] ${title.trim() || "(Untitled)"}`,
      "",
      description.trim() || "(No description provided)",
    ];
    if (category === "plugin" && pluginTarget) {
      lines.push("", `- **Plugin**: \`${pluginTarget}\``);
    }
    if (category === "developer" && sdkRef.trim()) {
      lines.push("", `- **SDK / Plugin Ref**: \`${sdkRef.trim()}\``);
    }
    if (attachEnvironment) {
      lines.push("", "```text", buildEnvironmentHeaderText(environmentPayload), "```");
    }
    if (attachLogs && mergedDiagnostics.submitLogsText) {
      lines.push("", "### Sanitized Diagnostic Logs", "```text", mergedDiagnostics.submitLogsText, "```");
    }

    try {
      await navigator.clipboard.writeText(lines.join("\n"));
      addToast(t("settings.feedback.copyReportSuccess"), "success");
    } catch {
      addToast(t("settings.feedback.copyFailed"), "info");
    }
  };

  const handleCopyTicket = async (ticketId: string) => {
    try {
      await navigator.clipboard.writeText(ticketId);
      setCopiedTicketId(ticketId);
      addToast(t("settings.feedback.ticketCopiedToast", { ticketId }), "info");
      setTimeout(() => {
        setCopiedTicketId((cur) => (cur === ticketId ? null : cur));
      }, 1800);
    } catch {
      addToast(t("settings.feedback.copyFailed"), "info");
    }
  };

  const handleExportDiagnostics = async () => {
    if (exportingDiag) return;
    setExportingDiag(true);
    try {
      const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
      const filename = `universal-office-diagnostics-${stamp}.txt`;
      const bytes = new TextEncoder().encode(mergedDiagnostics.previewText);
      const saved = await tauriBridge.fileSaveAs("com.uoffice.host", filename, bytes);
      if (saved) {
        addToast(t("settings.feedback.exportDiagSuccess"), "success");
      }
    } catch (err) {
      addToast(
        t("settings.feedback.exportDiagFailed", {
          reason: extractErrorMessage(err, t("common.unknownError")),
        }),
        "error"
      );
    } finally {
      setExportingDiag(false);
    }
  };

  const handleSubmit = async () => {
    if (submitting) return;
    const trimmedTitle = title.trim();
    const trimmedDesc = description.trim();

    if (!trimmedTitle) {
      const msg = t("settings.feedback.validationTitleRequired");
      setValidationError(msg);
      addToast(msg, "warning");
      return;
    }
    if (!trimmedDesc) {
      const msg = t("settings.feedback.validationDescRequired");
      setValidationError(msg);
      addToast(msg, "warning");
      return;
    }

    setValidationError(null);
    setSubmitting(true);
    try {
      const deviceHash = getOrCreateFeedbackDeviceHash();
      const result = await tauriBridge.systemSubmitFeedback({
        gatewayUrl: MARKETPLACE_API_BASE_URL,
        category,
        title: trimmedTitle,
        description: trimmedDesc,
        pluginId: category === "plugin" ? pluginTarget : undefined,
        sdkRef:
          category === "developer" && sdkRef.trim() ? sdkRef.trim() : undefined,
        contact: contact.trim() || undefined,
        deviceHash,
        environment: attachEnvironment ? environmentPayload : undefined,
        diagnosticLogs:
          attachLogs && mergedDiagnostics.submitLogsText
            ? mergedDiagnostics.submitLogsText
            : undefined,
        screenshots: screenshots.length > 0 ? screenshots : undefined,
      });

      const nextHistoryItem: FeedbackHistoryItem = {
        ticketId: result.ticketId,
        category,
        title: trimmedTitle,
        issueNumber: result.issueNumber ?? null,
        issueUrl: result.issueUrl ?? null,
        githubSynced: result.githubSynced,
        createdAt: result.createdAt || Date.now(),
      };
      setHistory((prev) => {
        const next = [
          nextHistoryItem,
          ...prev.filter((item) => item.ticketId !== nextHistoryItem.ticketId),
        ].slice(0, MAX_HISTORY_ITEMS);
        persistFeedbackHistory(next);
        return next;
      });

      setReceipt(result);
      setTitle("");
      setDescription("");
      setSdkRef("");
      setScreenshots([]);
      addToast(
        t("settings.feedback.submitSuccessToast", { ticketId: result.ticketId }),
        "success"
      );
    } catch (err) {
      const reason = extractErrorMessage(err, t("common.unknownError"));
      addToast(t("settings.feedback.submitFailedToast", { reason }), "error");
    } finally {
      setSubmitting(false);
    }
  };

  const handleResetAfterReceipt = () => {
    setReceipt(null);
    setValidationError(null);
  };

  const envMonoSummary = `v${environmentPayload.appVersion} · ${environmentPayload.os} · ${environmentPayload.layoutMode} · ${t(
    "settings.feedback.envPluginsCount",
    { count: enabledPlugins.length }
  )}`;

  const logStatsLabel = loadingLogs
    ? t("settings.feedback.logsLoading")
    : mergedDiagnostics.totalLogLines > 0
    ? t("settings.feedback.logsStatsBadge", {
        lines: mergedDiagnostics.totalLogLines,
        kb: formatKb(mergedDiagnostics.byteSize),
      })
    : t("settings.feedback.logsEmpty");

  const pillInputClass =
    "h-[36px] sm:h-[34px] w-full sm:w-[260px] max-w-full px-3.5 rounded-full bg-light-surface dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[13.5px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none focus:border-office-blue dark:focus:border-dark-primary transition-colors";

  return (
    <div className="flex flex-col">
      <SettingsPageHeader
        title={t("settings.feedback.title")}
        subtitle={t("settings.feedback.subtitle")}
        action={
          <SettingsPillButton
            onClick={() => handleOpenExternalUrl(GITHUB_ISSUES_URL)}
          >
            <span>{t("settings.feedback.githubIssuesBtn")}</span>
            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
          </SettingsPillButton>
        }
      />

      {receipt ? (
        /* Understated Hairline Confirmation Receipt */
        <div className="mt-7 py-6 border-y border-light-outline-variant dark:border-dark-outline-variant flex flex-col gap-4 animate-fade-slide">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="w-5 h-5 text-light-success dark:text-dark-success shrink-0 mt-0.5" />
            <div className="min-w-0 flex-1">
              <h2 className="text-[16px] leading-[22px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                {t("settings.feedback.receiptTitle")}
              </h2>
              <p className="mt-1 text-[13.5px] leading-[20px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {receipt.githubSynced
                  ? t("settings.feedback.receiptSubtitle")
                  : t("settings.feedback.receiptPendingSyncNote")}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pl-8">
            <span className="text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {t("settings.feedback.receiptTicketLabel")}
            </span>
            <code className="px-2.5 py-1 rounded-full bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant font-mono text-[13px] text-light-on-surface dark:text-dark-on-surface selectable-text">
              #{receipt.ticketId}
            </code>
            {typeof receipt.issueNumber === "number" && (
              <span className="px-2.5 py-0.5 rounded-full bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary font-mono text-[12px] font-medium">
                Issue #{receipt.issueNumber}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 pl-8 pt-1">
            <SettingsPillButton
              onClick={() => void handleCopyTicket(receipt.ticketId)}
            >
              {copiedTicketId === receipt.ticketId ? (
                <Check className="w-3.5 h-3.5 text-light-success dark:text-dark-success shrink-0" />
              ) : (
                <Copy className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{t("settings.feedback.copyTicketBtn")}</span>
            </SettingsPillButton>

            {receipt.issueUrl && /^https?:\/\//i.test(receipt.issueUrl) && (
              <SettingsPillButton
                onClick={() => handleOpenExternalUrl(receipt.issueUrl!)}
              >
                <span>{t("settings.feedback.viewIssueBtn")}</span>
                <ExternalLink className="w-3.5 h-3.5 shrink-0" />
              </SettingsPillButton>
            )}

            <SettingsPillButton
              variant="primary"
              onClick={handleResetAfterReceipt}
            >
              <span>{t("settings.feedback.submitAnotherBtn")}</span>
            </SettingsPillButton>
          </div>
        </div>
      ) : (
        <>
          {/* Group 1: Feedback Content */}
          <SettingsGroupHeading
            title={t("settings.feedback.groupContent")}
            first
          />

          <div>
            {/* Category Pills */}
            <SettingsRow
              align="start"
              title={t("settings.feedback.categoryLabel")}
              description={t("settings.feedback.categoryDesc")}
            >
              <div
                role="radiogroup"
                aria-label={t("settings.feedback.categoryLabel")}
                className="flex flex-wrap items-center gap-1.5"
              >
                {CATEGORY_OPTIONS.map((opt) => {
                  const active = category === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      role="radio"
                      aria-checked={active}
                      onClick={() => handleSelectCategory(opt.value)}
                      className={`h-[32px] px-3.5 rounded-full border text-[13px] font-medium whitespace-nowrap transition-colors ${
                        active
                          ? "bg-office-blue border-transparent text-white"
                          : "bg-light-surface dark:bg-dark-surface-container-low border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                      }`}
                    >
                      {t(opt.labelKey)}
                    </button>
                  );
                })}
              </div>
            </SettingsRow>

            {/* Conditional Plugin Picker */}
            {category === "plugin" && (
              <SettingsRow
                title={t("settings.feedback.pluginTargetLabel")}
                description={t("settings.feedback.pluginTargetDesc")}
              >
                <SettingsPillSelect
                  value={pluginTarget}
                  onChange={setPluginTarget}
                  options={pluginTargetOptions}
                  ariaLabel={t("settings.feedback.pluginTargetLabel")}
                  minWidth={220}
                />
              </SettingsRow>
            )}

            {/* Conditional Developer SDK Ref Input */}
            {category === "developer" && (
              <SettingsRow
                title={t("settings.feedback.sdkRefLabel")}
                description={t("settings.feedback.sdkRefDesc")}
              >
                <div className="w-[min(100vw-32px,320px)] sm:w-auto">
                  <input
                    type="text"
                    maxLength={120}
                    value={sdkRef}
                    onChange={(e) => setSdkRef(e.target.value)}
                    placeholder={t("settings.feedback.sdkRefPlaceholder")}
                    className={pillInputClass}
                  />
                </div>
              </SettingsRow>
            )}

            {/* Editorial Composer Block */}
            <div className="py-[18px] border-b border-light-outline-variant/85 dark:border-dark-outline-variant/80 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-3">
                <label
                  htmlFor="uo-feedback-title"
                  className="text-[14px] leading-[20px] font-medium text-light-on-surface dark:text-dark-on-surface"
                >
                  {t("settings.feedback.descriptionLabel")}
                </label>
                {isLogsRecommended && (
                  <button
                    type="button"
                    onClick={handleInsertTemplate}
                    className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-office-blue dark:text-dark-primary hover:opacity-80 transition-opacity"
                  >
                    <ClipboardList className="w-3.5 h-3.5 shrink-0" />
                    <span>{t("settings.feedback.insertTemplateBtn")}</span>
                  </button>
                )}
              </div>

              <input
                id="uo-feedback-title"
                type="text"
                maxLength={140}
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  if (validationError) setValidationError(null);
                }}
                placeholder={t("settings.feedback.titlePlaceholder")}
                className="h-[38px] w-full px-3.5 rounded-lg bg-light-surface dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[14px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none focus:border-office-blue dark:focus:border-dark-primary transition-colors"
              />

              <div className="relative">
                <textarea
                  rows={6}
                  maxLength={4000}
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    if (validationError) setValidationError(null);
                  }}
                  placeholder={t("settings.feedback.descPlaceholder")}
                  className="w-full px-3.5 py-2.5 pb-7 rounded-lg bg-light-surface dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[13.5px] leading-[21px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none focus:border-office-blue dark:focus:border-dark-primary transition-colors resize-y min-h-[132px]"
                />
                <span className="pointer-events-none absolute right-3 bottom-2 text-[11.5px] font-mono tabular-nums text-light-outline dark:text-dark-outline">
                  {description.length} / 4000
                </span>
              </div>

              {validationError && (
                <p className="text-[12.5px] text-light-error dark:text-dark-error">
                  {validationError}
                </p>
              )}

              {/* Optional Screenshot Attachment Strip */}
              <div className="flex flex-wrap items-center gap-2 pt-0.5">
                <input
                  ref={screenshotInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  multiple
                  onChange={(e) => void handleScreenshotChange(e)}
                  className="hidden"
                />
                <SettingsPillButton
                  disabled={
                    processingImages || screenshots.length >= MAX_SCREENSHOTS
                  }
                  onClick={() => screenshotInputRef.current?.click()}
                >
                  {processingImages ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <ImagePlus className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>
                    {t("settings.feedback.screenshotsAddBtn", {
                      count: screenshots.length,
                    })}
                  </span>
                </SettingsPillButton>

                {screenshots.length === 0 ? (
                  <span className="text-[12px] text-light-outline dark:text-dark-outline">
                    {t("settings.feedback.screenshotsHint")}
                  </span>
                ) : (
                  screenshots.map((shot, idx) => (
                    <span
                      key={`${shot.name}-${idx}`}
                      className="h-[30px] max-w-[220px] pl-3 pr-1.5 rounded-full bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant inline-flex items-center gap-1.5 text-[12px] text-light-on-surface dark:text-dark-on-surface"
                    >
                      <span className="truncate">{shot.name}</span>
                      <span className="font-mono tabular-nums text-[11px] text-light-outline dark:text-dark-outline shrink-0">
                        {Math.max(1, Math.round(shot.sizeBytes / 1024))} KB
                      </span>
                      <button
                        type="button"
                        onClick={() => handleRemoveScreenshot(idx)}
                        aria-label={t("settings.feedback.screenshotsRemoveAria", {
                          name: shot.name,
                        })}
                        className="w-5 h-5 rounded-full inline-flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container transition-colors shrink-0"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))
                )}
              </div>
            </div>

            {/* Optional Contact */}
            <SettingsRow
              borderless
              title={t("settings.feedback.contactLabel")}
              description={t("settings.feedback.contactDesc")}
            >
              <div className="w-[min(100vw-32px,320px)] sm:w-auto">
                <input
                  type="text"
                  maxLength={120}
                  value={contact}
                  onChange={(e) => setContact(e.target.value)}
                  placeholder={t("settings.feedback.contactPlaceholder")}
                  className={pillInputClass}
                />
              </div>
            </SettingsRow>
          </div>

          {/* Group 2: Diagnostics & Logs */}
          <SettingsGroupHeading
            title={t("settings.feedback.groupDiagnostics")}
          />

          <div>
            <SettingsRow
              title={t("settings.feedback.envLabel")}
              description={
                <span className="font-mono text-[12.5px] break-words">
                  {envMonoSummary}
                </span>
              }
            >
              <SettingsToggle
                checked={attachEnvironment}
                onChange={setAttachEnvironment}
                ariaLabel={t("settings.feedback.envLabel")}
              />
            </SettingsRow>

            <SettingsRow
              borderless
              title={t("settings.feedback.logsLabel")}
              badge={
                <span className="inline-flex items-center gap-1.5 flex-wrap">
                  <span className="px-2 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container font-mono text-[11px] tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap">
                    {logStatsLabel}
                  </span>
                  {isLogsRecommended && (
                    <span className="px-2 py-0.5 rounded-full bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary text-[11px] font-medium whitespace-nowrap">
                      {t("settings.feedback.logsRecommendedBadge")}
                    </span>
                  )}
                </span>
              }
              description={t("settings.feedback.logsDesc")}
            >
              <SettingsPillButton
                onClick={() => {
                  setFrontendSnapshot(getSanitizedFrontendErrorLines());
                  setLogPreviewOpen(true);
                }}
              >
                <Eye className="w-3.5 h-3.5 shrink-0" />
                <span>{t("settings.feedback.previewLogsBtn")}</span>
              </SettingsPillButton>
              <SettingsToggle
                checked={attachLogs}
                onChange={setAttachLogs}
                ariaLabel={t("settings.feedback.logsLabel")}
              />
            </SettingsRow>
          </div>

          {/* Clean Bottom Action Strip */}
          <div className="mt-5 pt-5 border-t border-light-outline-variant dark:border-dark-outline-variant flex flex-wrap items-center justify-between gap-3">
            <span className="text-[12.5px] text-light-outline dark:text-dark-outline">
              {t("settings.feedback.rateLimitNote")}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <SettingsPillButton
                onClick={() => void handleCopyMarkdownReport()}
              >
                <Copy className="w-3.5 h-3.5 shrink-0" />
                <span>{t("settings.feedback.copyReportBtn")}</span>
              </SettingsPillButton>
              <SettingsPillButton
                variant="primary"
                disabled={submitting}
                onClick={() => void handleSubmit()}
              >
                {submitting ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <Send className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>
                  {submitting
                    ? t("settings.feedback.submittingBtn")
                    : t("settings.feedback.submitBtn")}
                </span>
              </SettingsPillButton>
            </div>
          </div>
        </>
      )}

      {/* Disclosure: Submission History & Offline Diagnostics */}
      <SettingsDisclosure
        label={t("settings.feedback.disclosureTitle")}
        open={historyOpen}
        onToggle={() => setHistoryOpen((v) => !v)}
      >
        <div>
          {history.length === 0 ? (
            <div className="py-4 border-b border-light-outline-variant/85 dark:border-dark-outline-variant/80 text-[13px] text-light-outline dark:text-dark-outline">
              {t("settings.feedback.historyEmpty")}
            </div>
          ) : (
            <div className="divide-y divide-light-outline-variant/85 dark:divide-dark-outline-variant/80 border-b border-light-outline-variant/85 dark:border-dark-outline-variant/80">
              {history.map((item) => (
                <div
                  key={`${item.ticketId}-${item.createdAt}`}
                  className="py-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2"
                >
                  <div className="min-w-0 flex-1 flex items-center gap-2 flex-wrap">
                    <code className="font-mono text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0">
                      #{item.ticketId}
                    </code>
                    <span className="px-2 py-0.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[11px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                      {getCategoryLabel(item.category)}
                    </span>
                    <span className="text-[13.5px] text-light-on-surface dark:text-dark-on-surface truncate max-w-[340px]">
                      {item.title}
                    </span>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span className="text-[12px] tabular-nums text-light-outline dark:text-dark-outline whitespace-nowrap">
                      {formatHistoryTime(item.createdAt, locale)}
                    </span>
                    {item.issueUrl && /^https?:\/\//i.test(item.issueUrl) && (
                      <button
                        type="button"
                        onClick={() => handleOpenExternalUrl(item.issueUrl!)}
                        className="h-[26px] px-2 rounded-full border border-light-outline-variant dark:border-dark-outline-variant text-[11.5px] font-mono text-office-blue dark:text-dark-primary hover:bg-light-surface-container dark:hover:bg-dark-surface-container inline-flex items-center gap-1 transition-colors"
                      >
                        <span>
                          {item.issueNumber ? `#${item.issueNumber}` : "Issue"}
                        </span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleCopyTicket(item.ticketId)}
                      title={t("settings.feedback.copyTicketBtn")}
                      className="w-7 h-7 rounded-full inline-flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container transition-colors"
                    >
                      {copiedTicketId === item.ticketId ? (
                        <Check className="w-3.5 h-3.5 text-light-success dark:text-dark-success" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}

          {/* Export Offline Diagnostic Bundle */}
          <SettingsRow
            borderless
            title={t("settings.feedback.exportDiagTitle")}
            description={t("settings.feedback.exportDiagDesc")}
          >
            <SettingsPillButton
              disabled={exportingDiag}
              onClick={() => void handleExportDiagnostics()}
            >
              {exportingDiag ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <Download className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>{t("settings.feedback.exportDiagBtn")}</span>
            </SettingsPillButton>
          </SettingsRow>
        </div>
      </SettingsDisclosure>

      {/* Sanitized Log Preview Modal */}
      {logPreviewOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t("settings.feedback.modalTitle")}
            onClick={() => setLogPreviewOpen(false)}
            className="fixed inset-0 z-[90] bg-black/40 flex items-end sm:items-center justify-center sm:p-4"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{ backgroundColor: "var(--uo-bg-surface)" }}
              className="w-full sm:max-w-[740px] max-h-[86vh] sm:max-h-[82vh] rounded-t-2xl sm:rounded-2xl border-t sm:border border-light-outline-variant dark:border-dark-outline-variant shadow-xl flex flex-col overflow-hidden pb-[env(safe-area-inset-bottom,0px)] animate-fade-slide"
            >
              {/* Mobile Sheet Handle */}
              <div className="sm:hidden pt-2.5 pb-0.5 flex justify-center shrink-0">
                <span
                  aria-hidden="true"
                  className="w-9 h-1 rounded-full bg-light-outline-variant dark:bg-dark-outline-variant"
                />
              </div>
              {/* Modal Header */}
              <div className="px-5 py-4 border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-3 shrink-0">
                <div className="min-w-0 flex flex-col gap-1">
                  <div className="flex items-center flex-wrap gap-2">
                    <h3 className="text-[16px] leading-[22px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                      {t("settings.feedback.modalTitle")}
                    </h3>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-light-success/10 dark:bg-dark-success/15 text-light-success dark:text-dark-success text-[11.5px] font-medium whitespace-nowrap">
                      <ShieldCheck className="w-3 h-3 shrink-0" />
                      <span>
                        {t("settings.feedback.modalRedactedBadge", {
                          count: mergedDiagnostics.totalRedactions,
                        })}
                      </span>
                    </span>
                  </div>
                  <span className="text-[12px] font-mono tabular-nums text-light-on-surface-variant dark:text-dark-on-surface-variant">
                    {t("settings.feedback.modalStats", {
                      lines: mergedDiagnostics.totalLogLines,
                      kb: formatKb(mergedDiagnostics.byteSize),
                    })}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <SettingsPillButton
                    disabled={loadingLogs}
                    onClick={() => void loadDiagnosticLogs()}
                    title={t("settings.feedback.modalRefreshBtn")}
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 shrink-0 ${
                        loadingLogs ? "animate-spin" : ""
                      }`}
                    />
                    <span className="hidden sm:inline">{t("settings.feedback.modalRefreshBtn")}</span>
                  </SettingsPillButton>
                  <button
                    type="button"
                    onClick={() => setLogPreviewOpen(false)}
                    aria-label={t("common.cancel")}
                    className="w-8 h-8 rounded-full inline-flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Scrollable Log Body */}
              <div className="flex-1 min-h-0 overflow-y-auto px-5 py-4 bg-light-surface-container-low/60 dark:bg-dark-surface-container-low/60">
                <pre className="m-0 font-mono text-[12px] leading-[19px] text-light-on-surface dark:text-dark-on-surface whitespace-pre-wrap break-all selectable-text">
                  {mergedDiagnostics.previewText}
                </pre>
              </div>

              {/* Modal Footer */}
              <div className="px-5 py-3.5 border-t border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-3 shrink-0">
                <SettingsPillButton
                  disabled={exportingDiag}
                  onClick={() => void handleExportDiagnostics()}
                >
                  {exportingDiag ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                  ) : (
                    <Download className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{t("settings.feedback.modalExportBtn")}</span>
                </SettingsPillButton>

                <SettingsPillButton
                  variant="primary"
                  onClick={() => setLogPreviewOpen(false)}
                >
                  <span>{t("settings.feedback.modalDoneBtn")}</span>
                </SettingsPillButton>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
}
