import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  AtSign,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  Download,
  FilePlus2,
  FileText,
  Folder,
  FolderOpen,
  FolderPlus,
  History,
  KeyRound,
  Loader2,
  MessageSquare,
  MessageSquarePlus,
  Minimize2,
  MoreHorizontal,
  PanelRightClose,
  Paperclip,
  Pencil,
  Plus,
  Puzzle,
  RotateCcw,
  Search,
  Settings2,
  Sparkles,
  Square,
  Terminal,
  Trash2,
  Upload,
  X,
  Zap,
} from "lucide-react";
import { AiMarkdown } from "@/components/ai/AiMarkdown";
import { ToolConfirmCard } from "@/components/ai/ToolConfirmCard";
import { useLayoutMode } from "@/hooks/useLayoutMode";
import { useT, type I18nKey, type ResolvedLocale } from "@/i18n";
import { agentRuntime } from "@/runtime/agentRuntime";
import { pluginRuntime, type RegisteredSkill } from "@/runtime/pluginRuntime";
import { dispatchPluginEventOrForward } from "@/runtime/pluginWindowActions";
import {
  isTauriRuntime,
  tauriBridge,
  type LocalContextAttachment,
  type SearchHit,
} from "@/services/tauriBridge";
import {
  useAiStore,
  type AiSession,
  type AttachedContextKind,
  type AttachedContextRef,
  type ChatMessage,
} from "@/stores/aiStore";
import { usePluginStore } from "@/stores/pluginStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

type TranslateFn = (key: I18nKey, vars?: Record<string, string | number>) => string;

interface NoteFolderItem {
  id: string;
  name: string;
  parentId: string | null;
  pathLabel: string;
  noteCount: number;
}

interface DynamicQuickAction {
  id: string;
  label: string;
  prompt: string;
  keywords: string[];
}

type MentionCategoryFilter = "all" | "skill" | "doc" | "folder" | "plugin";

interface MentionPickerOption {
  id: string;
  group: "skill" | "doc" | "folder" | "plugin";
  title: string;
  subtitle?: string;
  badge?: string;
  contextRef: AttachedContextRef;
}

type SlashCommandOption =
  | {
      id: string;
      kind: "skill";
      title: string;
      subtitle: string;
      badge: string;
      skill: RegisteredSkill;
    }
  | {
      id: string;
      kind: "action";
      title: string;
      subtitle: string;
      badge: string;
      action: DynamicQuickAction;
    };

interface NativeFileDragPayload {
  kind: "enter" | "over" | "leave" | "drop";
  paths: string[];
  x: number;
  y: number;
}

const MAX_DROPPED_FILE_BYTES = 5 * 1024 * 1024;
const MAX_DROPPED_TEXT_CHARS = 24_000;

const BINARY_FILE_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".bmp",
  ".ico",
  ".tif",
  ".tiff",
  ".pdf",
  ".zip",
  ".7z",
  ".rar",
  ".tar",
  ".gz",
  ".bz2",
  ".xz",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".bin",
  ".mp3",
  ".mp4",
  ".wav",
  ".flac",
  ".mov",
  ".avi",
  ".mkv",
  ".woff",
  ".woff2",
  ".ttf",
  ".otf",
  ".sqlite",
  ".db",
  ".xlsx",
  ".xls",
  ".pptx",
  ".ppt",
  ".doc",
  ".uop",
]);

function formatFileSizeLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  return `${mb.toFixed(1)} MB`;
}

function getFileExtension(name: string): string {
  const idx = name.lastIndexOf(".");
  return idx >= 0 ? name.slice(idx).toLowerCase() : "";
}

function isLockedSearchHit(hit: SearchHit): boolean {
  if (hit.title.includes("已锁定私密笔记")) return true;
  if (hit.snippet && hit.snippet.includes("私密笔记已锁定")) return true;
  if (Array.isArray(hit.tags) && hit.tags.includes("__locked__")) return true;
  return false;
}

function localAttachmentToContextRef(
  item: LocalContextAttachment,
  t: TranslateFn
): AttachedContextRef {
  return {
    id: `${item.kind}:${item.path || item.name}`,
    kind: item.kind,
    label: item.name,
    pluginId: "local",
    path: item.path,
    sizeLabel: item.sizeLabel,
    fileCount: item.fileCount ?? undefined,
    content: item.content,
    truncated: item.truncated,
    snippet:
      item.kind === "local_folder"
        ? `${t("ai.fileCountBadge", { count: item.fileCount ?? 0 })} · ${item.sizeLabel}`
        : item.path || item.sizeLabel,
  };
}

function getDynamicQuickActions(
  activeView: "plugin" | "marketplace" | "settings" | "workspace",
  activePluginId: string | null,
  t: TranslateFn,
  locale: ResolvedLocale
): { contextLabel: string; actions: DynamicQuickAction[] } {
  const isEn = locale === "en-US";

  if (activeView === "plugin" && activePluginId === "com.uoffice.notes") {
    return {
      contextLabel: t("ai.quickNotesGroup"),
      actions: [
        {
          id: "notes-polish",
          label: isEn ? "Polish Current Note" : "润色当前笔记",
          prompt: isEn
            ? "Polish the wording and paragraph structure of the current note while preserving its meaning."
            : "请润色当前笔记的语言表达与段落结构，保持原意并使其更加专业流畅。",
          keywords: ["笔记", "润色", "改写", "polish", "notes"],
        },
        {
          id: "notes-summary",
          label: isEn ? "Extract Key Summary" : "提炼核心摘要",
          prompt: isEn
            ? "Summarize the key takeaways and conclusions of the current note as concise bullet points."
            : "请提炼当前笔记的核心摘要与关键结论，并以简洁要点列出。",
          keywords: ["笔记", "摘要", "总结", "summary", "notes"],
        },
        {
          id: "notes-todos",
          label: isEn ? "Extract To-Do Items" : "提取待办事项",
          prompt: isEn
            ? "Extract all actionable to-do items from the current note as a standard Markdown checklist."
            : "请从当前笔记中提取所有可执行待办事项，整理为标准 Markdown 任务清单。",
          keywords: ["笔记", "待办", "任务", "todo", "notes"],
        },
        {
          id: "notes-reimburse",
          label: isEn ? "Extract Travel Expenses" : "提取差旅报销",
          prompt: isEn
            ? "Read the travel expense items from the current note, parse them, and record them into the Ledger plugin."
            : "请读取当前笔记中的待入账差旅费用明细，解析并同步录入到记账本插件。",
          keywords: ["笔记", "报销", "差旅", "记账", "ledger", "expense"],
        },
      ],
    };
  }

  if (activeView === "plugin" && activePluginId === "com.uoffice.official-doc") {
    return {
      contextLabel: t("ai.quickDocGroup"),
      actions: [
        {
          id: "doc-gbt",
          label: isEn ? "GB/T 9704 Format Proofread" : "GB/T 9704 格式校对",
          prompt: isEn
            ? "Proofread the current official document's header, serial number, title, recipient, body hierarchy, and sign-off against GB/T 9704 standards and suggest revisions."
            : "请按照 GB/T 9704 公文格式规范，核对当前公文的版头、发文字号、标题、主送机关、正文层次及落款并给出修改建议。",
          keywords: ["公文", "格式", "校对", "gbt", "9704", "doc", "proofread"],
        },
        {
          id: "doc-polish",
          label: isEn ? "Polish Formal Wording" : "润色公文措辞",
          prompt: isEn
            ? "Refine the formal tone and rigor of the current official document, removing colloquialisms to match official document standards."
            : "请优化当前公文的书面表达与严谨度，去除口语化表述，符合党政机关公文规范。",
          keywords: ["公文", "润色", "措辞", "规范", "polish"],
        },
        {
          id: "doc-summary",
          label: isEn ? "Summarize Request Key Points" : "提炼请示要点",
          prompt: isEn
            ? "Extract the core request items and handling recommendations from the current document into 3 concise bullet points."
            : "请提炼当前公文的核心请示事项与办理建议，形成 3 条精炼摘要。",
          keywords: ["公文", "请示", "摘要", "要点", "summary"],
        },
      ],
    };
  }

  if (activeView === "plugin" && activePluginId === "com.uoffice.ledger") {
    return {
      contextLabel: t("ai.quickLedgerGroup"),
      actions: [
        {
          id: "ledger-structure",
          label: isEn ? "Analyze Income & Expense" : "分析收支结构",
          prompt: isEn
            ? "Analyze income and expense category proportions and unusual large expenses in the current ledger, and provide optimization tips."
            : "请统计并分析当前账本的收入、支出分类占比及异常大额支出，给出优化建议。",
          keywords: ["记账", "账本", "收支", "分析", "ledger", "analyze"],
        },
        {
          id: "ledger-reimburse",
          label: isEn ? "Summarize Reimbursable Items" : "汇总待报销项目",
          prompt: isEn
            ? "Filter and summarize recent travel and office expenses into a ready-to-submit reimbursement table."
            : "请筛选并汇总近期差旅与办公类支出，整理为可直接提交的报销明细表。",
          keywords: ["记账", "报销", "汇总", "差旅", "ledger", "reimburse"],
        },
      ],
    };
  }

  return {
    contextLabel: t("ai.quickWorkspaceGroup"),
    actions: [
      {
        id: "global-search",
        label: isEn ? "Search Vault Notes" : "检索知识库笔记",
        prompt: isEn
          ? "Search recently updated key notes in the local knowledge base and summarize core progress and action items."
          : "请在本地知识库中检索近期更新的重点笔记，并梳理核心进展与待办。",
        keywords: ["检索", "知识库", "笔记", "search", "rag"],
      },
      {
        id: "global-analyze",
        label: isEn ? "Analyze Active Context" : "分析当前上下文",
        prompt: isEn
          ? "Analyze the active workspace and attached context, extract key information, and suggest next steps."
          : "请分析当前工作区与已挂载的上下文内容，提炼关键信息并给出行动建议。",
        keywords: ["分析", "上下文", "context", "analyze"],
      },
      {
        id: "global-capabilities",
        label: isEn ? "List Available Skills & Plugins" : "列出可用技能与插件",
        prompt: isEn
          ? "List all currently enabled plugin capabilities and AI skills (SKILL.md), and explain when to use each."
          : "请列出当前已启用的插件能力与 AI 技能（SKILL.md），并说明各自适用场景。",
        keywords: ["技能", "插件", "skill", "plugin", "help"],
      },
    ],
  };
}

function getChipStyle(kind: AttachedContextKind): string {
  switch (kind) {
    case "skill":
      return "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25";
    case "doc":
      return "bg-office-blue/10 text-office-blue dark:text-dark-primary border-office-blue/25";
    case "folder":
      return "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25";
    case "local_file":
    case "local_folder":
      return "bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/25";
    case "plugin":
    default:
      return "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant border-light-outline-variant dark:border-dark-outline-variant";
  }
}

function getChipTooltip(ref: AttachedContextRef, t: TranslateFn): string {
  const kindLabel: Record<AttachedContextKind, string> = {
    skill: t("ai.chipKindSkill"),
    doc: t("ai.chipKindDoc"),
    folder: t("ai.chipKindFolder"),
    local_file: t("ai.chipKindLocalFile"),
    local_folder: t("ai.chipKindLocalFolder"),
    plugin: t("ai.chipKindPlugin"),
  };
  const parts = [`[${kindLabel[ref.kind]}] ${ref.label}`];
  if (ref.path) parts.push(t("ai.chipPath", { path: ref.path }));
  if (ref.sizeLabel) parts.push(t("ai.chipSize", { size: ref.sizeLabel }));
  if (typeof ref.fileCount === "number") {
    parts.push(t("ai.chipFileCount", { count: ref.fileCount }));
  }
  if (ref.snippet && ref.snippet !== ref.path) parts.push(ref.snippet);
  if (ref.truncated) parts.push(t("ai.chipTruncated"));
  return parts.join("\n");
}

function formatLatency(ms?: number): string {
  if (!ms || ms <= 0) return "";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}

function deriveNoteTitleFromMarkdown(
  content: string,
  fallbackTitle: string
): string {
  const firstLine = content
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!firstLine) return fallbackTitle;
  const cleaned = firstLine.replace(/^#+\s*/, "").replace(/[*_`~]/g, "").trim();
  return (cleaned || fallbackTitle).slice(0, 32);
}

type HistoryGroupKey = "today" | "yesterday" | "week" | "earlier";

function getHistoryGroupKey(timestamp: number, now: Date): HistoryGroupKey {
  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime();
  const startOfYesterday = startOfToday - 86_400_000;
  const startOfWeek = startOfToday - 7 * 86_400_000;

  if (timestamp >= startOfToday) return "today";
  if (timestamp >= startOfYesterday) return "yesterday";
  if (timestamp >= startOfWeek) return "week";
  return "earlier";
}

function formatCompactRelativeTime(timestamp: number, locale: ResolvedLocale): string {
  const diffMs = Math.max(0, Date.now() - timestamp);
  const mins = Math.floor(diffMs / 60_000);
  if (mins < 1) return locale === "en-US" ? "Just now" : "刚刚";
  if (mins < 60) return locale === "en-US" ? `${mins}m ago` : `${mins}分钟前`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return locale === "en-US" ? `${hours}h ago` : `${hours}小时前`;
  const days = Math.floor(hours / 24);
  if (days < 7) return locale === "en-US" ? `${days}d ago` : `${days}天前`;
  const d = new Date(timestamp);
  const now = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  if (d.getFullYear() === now.getFullYear()) {
    return `${mm}/${dd}`;
  }
  return `${d.getFullYear()}/${mm}/${dd}`;
}

function buildSessionMarkdown(session: AiSession, locale: ResolvedLocale): string {
  const isEn = locale === "en-US";
  const title = session.title || (isEn ? "New Chat" : "新对话");
  const userLabel = isEn ? "You" : "你";
  const lines: string[] = [`# ${title}`, ""];

  for (const msg of session.messages) {
    const roleLabel =
      msg.role === "user" ? userLabel : isEn ? "AI Assistant" : "AI 助手";
    lines.push(`**${roleLabel}:**`, "", msg.content.trim(), "", "---", "");
  }

  return lines.join("\n").trimEnd() + "\n";
}

interface MessageItemProps {
  msg: ChatMessage;
  isMobile: boolean;
  isStreamingGlobal: boolean;
  onOpenSettings: () => void;
  onInsertToNote: (content: string) => void;
  onSaveAsNewNote: (content: string) => void;
  onRegenerate: (msgId: string) => void;
}

function MessageItem({
  msg,
  isMobile,
  isStreamingGlobal,
  onOpenSettings,
  onInsertToNote,
  onSaveAsNewNote,
  onRegenerate,
}: MessageItemProps) {
  const { t } = useT();
  const [timelineOpen, setTimelineOpen] = useState(true);
  const [thinkingOpen, setThinkingOpen] = useState(false);
  const [expandedSkillId, setExpandedSkillId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  if (msg.role === "user") {
    return (
      <div
        style={{
          fontFamily: "var(--uo-font-reply)",
          fontSize: "var(--uo-font-reply-size)",
        }}
        className={
          isMobile
            ? "self-end max-w-[88%] rounded-xl rounded-br-sm px-3.5 py-2.5 bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface border border-light-outline-variant dark:border-dark-outline-variant leading-[1.6] whitespace-pre-wrap break-words"
            : "self-end max-w-[88%] rounded-2xl rounded-tr-sm px-3.5 py-2.5 bg-light-secondary-container dark:bg-dark-secondary-container text-light-on-surface dark:text-dark-on-surface leading-[1.6] whitespace-pre-wrap break-words"
        }
      >
        {msg.content}
      </div>
    );
  }

  const toolSteps = msg.toolSteps ?? [];
  const totalMs = toolSteps.reduce((acc, s) => acc + (s.durationMs ?? 0), 0);
  const skills = msg.skills ?? [];
  const needsApiKey = msg.errorMessage === "NEEDS_API_KEY";
  const canShowFooter = !msg.isStreaming && Boolean(msg.content.trim()) && !needsApiKey;

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(msg.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <div className="group flex flex-col gap-2">
      {/* 1. Activated Skill Pills */}
      {skills.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <div className="flex flex-wrap gap-1.5">
            {skills.map((skill) => {
              const isExpanded = expandedSkillId === `${skill.pluginId}:${skill.skillId}`;
              return (
                <button
                  key={`${skill.pluginId}:${skill.skillId}`}
                  type="button"
                  onClick={() =>
                    setExpandedSkillId(
                      isExpanded ? null : `${skill.pluginId}:${skill.skillId}`
                    )
                  }
                  title={t("ai.skillPreviewTooltip")}
                  className="inline-flex self-start items-center gap-1.5 px-2.5 py-1 rounded-full bg-light-secondary-container dark:bg-dark-secondary-container border border-office-blue/20 dark:border-dark-primary/30 hover:border-office-blue/50 text-[11.5px] text-office-blue dark:text-dark-primary font-medium whitespace-nowrap shrink-0 transition-colors"
                >
                  <Zap className="w-3 h-3 shrink-0" />
                  <span>{t("ai.skillLoaded", { name: skill.name })}</span>
                </button>
              );
            })}
          </div>
          {expandedSkillId &&
            (() => {
              const matched = skills.find(
                (s) => `${s.pluginId}:${s.skillId}` === expandedSkillId
              );
              const full =
                matched?.content ||
                (matched &&
                  (pluginRuntime.getSkillAny(matched.pluginId, matched.skillId)?.content ??
                    pluginRuntime.getSkill(matched.skillId)?.content ??
                    pluginRuntime.getSkill(matched.pluginId)?.content));
              if (!full) return null;
              return (
                <pre className="p-2.5 rounded-lg bg-light-surface-container-low/70 dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant font-mono text-[11px] leading-relaxed text-light-on-surface-variant dark:text-dark-on-surface-variant max-h-40 overflow-y-auto whitespace-pre-wrap">
                  {full}
                </pre>
              );
            })()}
        </div>
      )}

      {/* 2. Collapsible Tool Execution Timeline */}
      {toolSteps.length > 0 && (
        <div className="rounded-lg bg-light-surface-container-low/70 dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant overflow-hidden">
          <button
            type="button"
            onClick={() => setTimelineOpen((o) => !o)}
            className="w-full px-2.5 py-1.5 flex items-center justify-between text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container/70 dark:hover:bg-dark-surface-container/70 transition-colors"
          >
            <span className="flex items-center gap-1.5 font-medium min-w-0 truncate">
              <Terminal className="w-3.5 h-3.5 text-light-success dark:text-dark-success shrink-0" />
              <span className="truncate">
                {t("ai.toolsExecuted", { count: toolSteps.length })}
                {totalMs > 0 ? ` (${totalMs}ms)` : ""}
              </span>
            </span>
            {timelineOpen ? (
              <ChevronUp className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 shrink-0" />
            )}
          </button>
          {timelineOpen && (
            <div className="px-2.5 pb-2 pt-1.5 border-t border-light-outline-variant/70 dark:border-dark-outline-variant flex flex-col gap-1 font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {toolSteps.map((step) => (
                <div key={step.id} className="flex items-center justify-between gap-2">
                  <span
                    className={
                      step.status === "error" || step.status === "blocked"
                        ? "text-light-error dark:text-dark-error truncate"
                        : step.status === "running"
                        ? "text-office-blue dark:text-dark-primary flex items-center gap-1 truncate"
                        : "text-light-success dark:text-dark-success truncate"
                    }
                  >
                    {step.status === "running" ? (
                      <>
                        <Loader2 className="w-3 h-3 animate-spin inline shrink-0" />
                        <span>{step.displayName}</span>
                      </>
                    ) : step.status === "error" ? (
                      `✗ ${step.displayName}`
                    ) : step.status === "blocked" ? (
                      `⊘ ${step.displayName}`
                    ) : (
                      `✓ ${step.displayName}`
                    )}
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {step.durationMs !== undefined ? `${step.durationMs}ms` : "..."}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 3. Optional Thinking Block */}
      {msg.thinking && (
        <div className="rounded-lg bg-light-surface-container-low/70 dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant overflow-hidden">
          <button
            type="button"
            onClick={() => setThinkingOpen((o) => !o)}
            className="w-full px-2.5 py-1.5 flex items-center justify-between text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container/70 dark:hover:bg-dark-surface-container/70 transition-colors"
          >
            <span>{t("ai.thinkingProcess", { count: msg.thinking.length })}</span>
            {thinkingOpen ? (
              <ChevronUp className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <ChevronDown className="w-3.5 h-3.5 shrink-0" />
            )}
          </button>
          {thinkingOpen && (
            <div className="px-2.5 pb-2 pt-1.5 border-t border-light-outline-variant/70 dark:border-dark-outline-variant text-[12px] leading-relaxed text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-pre-wrap max-h-60 overflow-y-auto">
              {msg.thinking}
            </div>
          )}
        </div>
      )}

      {/* 4. Missing API Key Setup Card OR Rich Markdown Content */}
      {needsApiKey ? (
        <div className="p-3 rounded-xl bg-light-surface-container-low/60 dark:bg-dark-surface-container-low border border-office-blue/25 dark:border-dark-primary/35 flex flex-col gap-2">
          <div className="flex items-center gap-1.5 text-label-sm font-medium text-light-on-surface dark:text-dark-on-surface">
            <KeyRound className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0" />
            <span>{t("ai.missingKeyTitle")}</span>
          </div>
          <p className="text-[12px] leading-relaxed text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {msg.content || t("ai.missingKeyFallback")}
          </p>
          <div className="flex items-center gap-2 pt-0.5">
            <button
              type="button"
              onClick={onOpenSettings}
              className="h-7 px-3 rounded-lg bg-office-blue text-white text-[12px] font-medium inline-flex items-center gap-1.5 hover:bg-office-blue-soft transition-colors whitespace-nowrap shrink-0"
            >
              <Settings2 className="w-3.5 h-3.5" />
              <span>{t("ai.goConfigAiBtn")}</span>
            </button>
          </div>
        </div>
      ) : (
        (msg.content || msg.isStreaming) && (
          <AiMarkdown content={msg.content} isStreaming={msg.isStreaming} />
        )
      )}

      {/* 5. Write-Action Safety Confirmation Card */}
      {msg.confirmationCard && <ToolConfirmCard card={msg.confirmationCard} />}

      {/* 6. Message Footer Actions + Token Usage */}
      {canShowFooter && (
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex flex-wrap items-center gap-1 opacity-80 group-hover:opacity-100 transition-opacity">
            <button
              type="button"
              onClick={() => void handleCopy()}
              title={t("ai.copyReply")}
              className="h-6 px-2 rounded-md text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
            >
              {copied ? (
                <>
                  <Check className="w-3 h-3 text-light-success dark:text-dark-success" />
                  <span>{t("common.copied")}</span>
                </>
              ) : (
                <>
                  <Copy className="w-3 h-3" />
                  <span>{t("common.copy")}</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => onInsertToNote(msg.content)}
              title={t("ai.insertToNoteTooltip")}
              className="h-6 px-2 rounded-md text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-office-blue dark:hover:text-dark-primary transition-colors"
            >
              <FileText className="w-3 h-3" />
              <span>{t("ai.insertToNote")}</span>
            </button>
            <button
              type="button"
              onClick={() => onSaveAsNewNote(msg.content)}
              title={t("ai.saveAsNewNoteTooltip")}
              className="h-6 px-2 rounded-md text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-office-blue dark:hover:text-dark-primary transition-colors"
            >
              <FilePlus2 className="w-3 h-3" />
              <span>{t("ai.saveAsNewNote")}</span>
            </button>
            <button
              type="button"
              disabled={isStreamingGlobal}
              onClick={() => onRegenerate(msg.id)}
              title={t("ai.regenerateTooltip")}
              className="h-6 px-2 rounded-md text-[11px] inline-flex items-center gap-1 whitespace-nowrap shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface disabled:opacity-40 transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              <span>{t("common.retry")}</span>
            </button>
          </div>

          {msg.usage &&
            (msg.usage.totalTokens > 0 || (msg.usage.latencyMs ?? 0) > 0) && (
              <span className="font-mono text-[10px] tabular-nums text-light-outline dark:text-dark-outline whitespace-nowrap shrink-0">
                {msg.usage.totalTokens > 0
                  ? `↑${msg.usage.inputTokens} ↓${msg.usage.outputTokens}`
                  : ""}
                {msg.usage.totalTokens > 0 && msg.usage.latencyMs ? " · " : ""}
                {formatLatency(msg.usage.latencyMs)}
              </span>
            )}
        </div>
      )}
    </div>
  );
}

export function AiSidebar() {
  const { t, locale } = useT();
  const layoutMode = useLayoutMode();
  const isMobile = layoutMode === "mobile";
  const copilotOpen = useWorkspaceStore((s) => s.copilotOpen);
  const copilotWidth = useWorkspaceStore((s) => s.copilotWidth);
  const setCopilotOpen = useWorkspaceStore((s) => s.setCopilotOpen);
  const setCopilotWidth = useWorkspaceStore((s) => s.setCopilotWidth);
  const activeView = useWorkspaceStore((s) => s.activeView);
  const activePluginId = useWorkspaceStore((s) => s.activePluginId);
  const openSystemView = useWorkspaceStore((s) => s.openSystemView);
  const addToast = useWorkspaceStore((s) => s.addToast);

  const sessions = useAiStore((s) => s.sessions);
  const activeSessionId = useAiStore((s) => s.activeSessionId);
  const attachActiveContext = useAiStore((s) => s.attachActiveContext);
  const forceVaultSearch = useAiStore((s) => s.forceVaultSearch);
  const selectedModelValue = useAiStore((s) => s.selectedModelValue);
  const isStreaming = useAiStore((s) => s.isStreaming);
  const activeContext = useAiStore((s) => s.activeContext);
  const draftPrompt = useAiStore((s) => s.draftPrompt);
  const composerFocusRequestId = useAiStore((s) => s.composerFocusRequestId);
  const attachedContexts = useAiStore((s) => s.attachedContexts);
  const chatSettings = useAiStore((s) => s.chatSettings);

  const setAttachActiveContext = useAiStore((s) => s.setAttachActiveContext);
  const setForceVaultSearch = useAiStore((s) => s.setForceVaultSearch);
  const setSelectedModelValue = useAiStore((s) => s.setSelectedModelValue);
  const setDraftPrompt = useAiStore((s) => s.setDraftPrompt);
  const consumeComposerFocusRequest = useAiStore(
    (s) => s.consumeComposerFocusRequest
  );
  const createNewSession = useAiStore((s) => s.createNewSession);
  const switchSession = useAiStore((s) => s.switchSession);
  const deleteSession = useAiStore((s) => s.deleteSession);
  const clearSessionMessages = useAiStore((s) => s.clearSessionMessages);
  const clearAllSessions = useAiStore((s) => s.clearAllSessions);
  const renameSession = useAiStore((s) => s.renameSession);
  const addAttachedContext = useAiStore((s) => s.addAttachedContext);
  const removeAttachedContext = useAiStore((s) => s.removeAttachedContext);
  const clearAttachedContexts = useAiStore((s) => s.clearAttachedContexts);
  const updateChatSettings = useAiStore((s) => s.updateChatSettings);

  const providers = useSettingsStore((s) => s.providers);
  const allowOfflineDemoMode = useSettingsStore((s) => s.allowOfflineDemoMode);
  const aiSendShortcut = useSettingsStore((s) => s.preferences.aiSendShortcut);
  const getModelOptions = useSettingsStore((s) => s.getModelOptions);
  const plugins = usePluginStore((s) => s.plugins);

  const [historyOpen, setHistoryOpen] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);
  const [compacting, setCompacting] = useState(false);
  const [historySearch, setHistorySearch] = useState("");
  const [renamingSessionId, setRenamingSessionId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  // @ Mention Picker state (4 grouped categories + keyboard navigation)
  const [mentionOpen, setMentionOpen] = useState(false);
  const [mentionQuery, setMentionQuery] = useState("");
  const [mentionCategory, setMentionCategory] = useState<MentionCategoryFilter>("all");
  const [mentionTriggerMode, setMentionTriggerMode] = useState<"button" | "typing">("button");
  const [mentionActiveIndex, setMentionActiveIndex] = useState(0);
  const [mentionDocs, setMentionDocs] = useState<SearchHit[]>([]);
  const [mentionFolders, setMentionFolders] = useState<NoteFolderItem[]>([]);
  const [foldersLoading, setFoldersLoading] = useState(false);

  // / Slash Command Trigger state
  const [slashDismissed, setSlashDismissed] = useState(false);
  const [slashActiveIndex, setSlashActiveIndex] = useState(0);

  // + Add Local Context Menu, Model Picker Popover & Drag-and-Drop state
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [modelPickerOpen, setModelPickerOpen] = useState(false);
  const [pickingLocal, setPickingLocal] = useState(false);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [quickStripOpen, setQuickStripOpen] = useState(false);
  const [runtimeVersion, setRuntimeVersion] = useState(0);

  const asideRef = useRef<HTMLElement | null>(null);
  const headerRef = useRef<HTMLDivElement | null>(null);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const historySearchRef = useRef<HTMLInputElement | null>(null);
  const mentionSearchRef = useRef<HTMLInputElement | null>(null);
  const composerContainerRef = useRef<HTMLDivElement | null>(null);
  const dragDepthRef = useRef(0);
  const mentionItemRefs = useRef<Array<HTMLButtonElement | null>>([]);
  const slashItemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const activeSession =
    sessions.find((s) => s.id === activeSessionId) ?? sessions[0];

  const savedSessions = useMemo(
    () =>
      sessions
        .filter((s) => s.messages.length > 0)
        .sort((a, b) => b.updatedAt - a.updatedAt),
    [sessions]
  );

  const groupedHistorySections = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    const filtered = q
      ? savedSessions.filter(
          (s) =>
            s.title.toLowerCase().includes(q) ||
            s.messages.some((m) => m.content.toLowerCase().includes(q))
        )
      : savedSessions;

    const now = new Date();
    const buckets: Record<HistoryGroupKey, AiSession[]> = {
      today: [],
      yesterday: [],
      week: [],
      earlier: [],
    };

    for (const s of filtered) {
      buckets[getHistoryGroupKey(s.updatedAt, now)].push(s);
    }

    const sections: Array<{
      key: HistoryGroupKey;
      label: string;
      items: AiSession[];
    }> = [
      { key: "today", label: t("ai.historyGroupToday"), items: buckets.today },
      {
        key: "yesterday",
        label: t("ai.historyGroupYesterday"),
        items: buckets.yesterday,
      },
      { key: "week", label: t("ai.historyGroupWeek"), items: buckets.week },
      {
        key: "earlier",
        label: t("ai.historyGroupEarlier"),
        items: buckets.earlier,
      },
    ];

    return {
      totalFiltered: filtered.length,
      sections: sections.filter((sec) => sec.items.length > 0),
    };
  }, [savedSessions, historySearch, t]);

  const modelOptions = useMemo(() => {
    void providers;
    return getModelOptions();
  }, [providers, getModelOptions]);

  const groupedModels = useMemo(() => {
    const groups = new Map<
      string,
      {
        providerId: string;
        providerName: string;
        mode: "cloud" | "local" | "cli";
        isCli: boolean;
        items: typeof modelOptions;
      }
    >();
    for (const opt of modelOptions) {
      const existing = groups.get(opt.providerId);
      if (existing) {
        existing.items.push(opt);
      } else {
        groups.set(opt.providerId, {
          providerId: opt.providerId,
          providerName: opt.providerName,
          mode: opt.mode,
          isCli: opt.mode === "cli" || opt.protocol.startsWith("cli_"),
          items: [opt],
        });
      }
    }
    return Array.from(groups.values());
  }, [modelOptions]);

  const currentModelOption =
    modelOptions.find((m) => m.value === selectedModelValue) ?? modelOptions[0];

  const dynamicQuickGroup = useMemo(
    () => getDynamicQuickActions(activeView, activePluginId, t, locale),
    [activeView, activePluginId, t, locale]
  );

  // Subscribe to pluginRuntime changes so skills list stays up to date
  useEffect(() => {
    return pluginRuntime.subscribe(() => {
      setRuntimeVersion((v) => v + 1);
    });
  }, []);

  const installedSkills = useMemo(() => {
    void runtimeVersion;
    void plugins;
    return pluginRuntime.getSkills();
  }, [runtimeVersion, plugins]);

  // Refresh active context whenever active plugin/view changes
  useEffect(() => {
    void agentRuntime.refreshActiveContext();
  }, [activeView, activePluginId]);

  // Auto-scroll conversation stream on new messages
  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [activeSession?.messages.length, isStreaming]);

  // Auto-grow composer textarea smoothly between 54px and 160px
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    const nextHeight = Math.min(Math.max(el.scrollHeight, 54), 160);
    el.style.height = `${nextHeight}px`;
  }, [draftPrompt, copilotOpen]);

  // Focus composer and move cursor to the end when a plugin pre-fills a draft
  useEffect(() => {
    if (!copilotOpen || composerFocusRequestId === 0) return;
    const rafId = requestAnimationFrame(() => {
      consumeComposerFocusRequest();
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      const len = el.value.length;
      el.setSelectionRange(len, len);
      el.scrollTop = el.scrollHeight;
    });
    return () => cancelAnimationFrame(rafId);
  }, [copilotOpen, composerFocusRequestId, consumeComposerFocusRequest]);

  // Close composer popovers on outside click
  useEffect(() => {
    if (!mentionOpen && !addMenuOpen && !modelPickerOpen) return;
    const handleMouseDown = (ev: MouseEvent) => {
      const container = composerContainerRef.current;
      if (container && !container.contains(ev.target as Node)) {
        setMentionOpen(false);
        setAddMenuOpen(false);
        setModelPickerOpen(false);
      }
    };
    window.addEventListener("mousedown", handleMouseDown);
    return () => window.removeEventListener("mousedown", handleMouseDown);
  }, [mentionOpen, addMenuOpen, modelPickerOpen]);

  // Close custom model picker on Escape
  useEffect(() => {
    if (!modelPickerOpen) return;
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        setModelPickerOpen(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [modelPickerOpen]);

  // Close history & more dropdowns on outside click or Escape
  useEffect(() => {
    if (!historyOpen && !moreOpen) return;
    const handleMouseDown = (ev: MouseEvent) => {
      const header = headerRef.current;
      if (header && !header.contains(ev.target as Node)) {
        setHistoryOpen(false);
        setMoreOpen(false);
      }
    };
    const handleKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        setHistoryOpen(false);
        setMoreOpen(false);
      }
    };
    document.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [historyOpen, moreOpen]);

  // Reset search & focus history search input on desktop when popover opens
  useEffect(() => {
    if (!historyOpen) {
      setHistorySearch("");
      setRenamingSessionId(null);
      setRenameDraft("");
      return;
    }
    if (!isMobile) {
      const id = window.setTimeout(() => historySearchRef.current?.focus(), 0);
      return () => window.clearTimeout(id);
    }
  }, [historyOpen, isMobile]);

  // Global Ctrl+Shift+N / Cmd+Shift+N shortcut for New Chat when Copilot is open
  useEffect(() => {
    if (!copilotOpen) return;
    const handleNewChatShortcut = (ev: KeyboardEvent) => {
      if (
        ev.isComposing ||
        document.body.getAttribute("data-shortcut-recording") === "true"
      ) {
        return;
      }
      if ((ev.ctrlKey || ev.metaKey) && ev.shiftKey && ev.key.toLowerCase() === "n") {
        ev.preventDefault();
        setHistoryOpen(false);
        setMoreOpen(false);
        setAddMenuOpen(false);
        setMentionOpen(false);
        setModelPickerOpen(false);
        const current = useAiStore.getState().getActiveSession();
        if (!current || current.messages.length === 0) {
          addToast(t("ai.alreadyNewChatToast"), "info");
          inputRef.current?.focus();
          return;
        }
        createNewSession();
        window.setTimeout(() => inputRef.current?.focus(), 0);
      }
    };
    window.addEventListener("keydown", handleNewChatShortcut);
    return () => window.removeEventListener("keydown", handleNewChatShortcut);
  }, [copilotOpen, createNewSession, addToast, t]);

  // Subscribe to Tauri native file drag-drop events emitted by host
  useEffect(() => {
    if (!copilotOpen) return;

    const isInsideAside = (x: number, y: number): boolean => {
      const rect = asideRef.current?.getBoundingClientRect();
      if (!rect) return false;
      return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    };

    const disposable = pluginRuntime.onEvent("host:native-file-drag", (raw) => {
      const payload = raw as Partial<NativeFileDragPayload> | null | undefined;
      if (!payload || typeof payload.kind !== "string") return;

      const x = typeof payload.x === "number" ? payload.x : -1;
      const y = typeof payload.y === "number" ? payload.y : -1;

      if (payload.kind === "enter" || payload.kind === "over") {
        setIsDraggingFiles(isInsideAside(x, y));
        return;
      }

      if (payload.kind === "leave") {
        setIsDraggingFiles(false);
        return;
      }

      if (payload.kind === "drop") {
        setIsDraggingFiles(false);
        const paths = Array.isArray(payload.paths)
          ? payload.paths.filter((p): p is string => typeof p === "string" && p.length > 0)
          : [];
        if (!isInsideAside(x, y) || paths.length === 0) return;

        void (async () => {
          let addedCount = 0;
          let firstLabel = "";
          const failedLabels: string[] = [];

          for (const filePath of paths) {
            try {
              const item = await tauriBridge.aiReadContextPath(
                filePath,
                MAX_DROPPED_TEXT_CHARS
              );
              addAttachedContext(localAttachmentToContextRef(item, t));
              if (!firstLabel) firstLabel = item.name;
              addedCount += 1;
            } catch {
              const baseName = filePath.split(/[\\/]/).pop() || filePath;
              failedLabels.push(baseName);
            }
          }

          if (addedCount > 0) {
            addToast(
              locale === "en-US"
                ? addedCount === 1
                  ? `Attached local context "${firstLabel}"`
                  : `Attached ${addedCount} local files/folders`
                : addedCount === 1
                ? `已添加本地上下文「${firstLabel}」`
                : `已添加 ${addedCount} 个本地文件/目录上下文`,
              "success"
            );
            inputRef.current?.focus();
          }
          if (failedLabels.length > 0) {
            addToast(
              locale === "en-US"
                ? `Unable to read ${failedLabels.slice(0, 2).join(", ")}`
                : `无法读取 ${failedLabels.slice(0, 2).join("、")}`,
              "warning"
            );
          }
        })();
      }
    });

    return () => {
      disposable.dispose();
    };
  }, [copilotOpen, addAttachedContext, addToast, locale, t]);

  // Listen for "Try this Skill in AI Copilot" events emitted from the marketplace
  useEffect(() => {
    const timers: number[] = [];
    const disposable = pluginRuntime.onEvent("host:try-skill", (raw) => {
      const payload = raw as {
        pluginId?: string;
        skillId?: string;
        skillName?: string;
        prompt?: string;
      } | null;
      if (!payload?.pluginId || !payload?.skillId || !payload?.skillName) return;

      useAiStore.getState().addAttachedContext({
        id: `skill:${payload.pluginId}:${payload.skillId}`,
        kind: "skill",
        label: payload.skillName,
        pluginId: payload.pluginId,
        skillId: payload.skillId,
      });
      if (typeof payload.prompt === "string" && payload.prompt.trim()) {
        setDraftPrompt(payload.prompt);
      }
      window.requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
      const timerId = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 80);
      timers.push(timerId);
    });

    return () => {
      disposable.dispose();
      timers.forEach((id) => window.clearTimeout(id));
    };
  }, [setDraftPrompt]);

  // Live vault search for @ mention document picker (with locked private-note protection)
  useEffect(() => {
    if (!mentionOpen) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      void tauriBridge
        .searchQuery(mentionQuery.trim(), undefined, 8)
        .then((hits) => {
          if (!cancelled) {
            setMentionDocs(hits.filter((h) => !isLockedSearchHit(h)));
          }
        })
        .catch(() => {
          if (!cancelled) setMentionDocs([]);
        });
    }, 100);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [mentionOpen, mentionQuery]);

  // Dynamically load Notes folders via crossPlugin RPC whenever @ mention menu opens
  useEffect(() => {
    if (!mentionOpen) return;
    let cancelled = false;
    const notesCtx =
      pluginRuntime.getHostContext("com.uoffice.notes") ??
      pluginRuntime.getPlugins().find((p) => p.ctx)?.ctx ??
      null;
    if (!notesCtx) {
      setMentionFolders([]);
      setFoldersLoading(false);
      return;
    }
    setFoldersLoading(true);
    void notesCtx.crossPlugin
      .call<void, NoteFolderItem[]>("com.uoffice.notes", "listFolders")
      .then((res) => {
        if (!cancelled) {
          setMentionFolders(Array.isArray(res) ? res : []);
        }
      })
      .catch(() => {
        if (!cancelled) setMentionFolders([]);
      })
      .finally(() => {
        if (!cancelled) setFoldersLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [mentionOpen]);

  // Compute filtered 4-category @ mention items
  const normalizedMentionQuery = mentionQuery.trim().toLowerCase();

  const filteredSkills = useMemo(() => {
    if (mentionCategory !== "all" && mentionCategory !== "skill") return [];
    if (!normalizedMentionQuery) return installedSkills;
    return installedSkills.filter(
      (s) =>
        s.name.toLowerCase().includes(normalizedMentionQuery) ||
        s.skillId.toLowerCase().includes(normalizedMentionQuery) ||
        s.description.toLowerCase().includes(normalizedMentionQuery) ||
        s.pluginName.toLowerCase().includes(normalizedMentionQuery)
    );
  }, [installedSkills, mentionCategory, normalizedMentionQuery]);

  const filteredDocs = useMemo(() => {
    if (mentionCategory !== "all" && mentionCategory !== "doc") return [];
    return mentionDocs;
  }, [mentionDocs, mentionCategory]);

  const filteredFolders = useMemo(() => {
    if (mentionCategory !== "all" && mentionCategory !== "folder") return [];
    if (!normalizedMentionQuery) return mentionFolders;
    return mentionFolders.filter(
      (f) =>
        f.name.toLowerCase().includes(normalizedMentionQuery) ||
        (f.pathLabel && f.pathLabel.toLowerCase().includes(normalizedMentionQuery))
    );
  }, [mentionFolders, mentionCategory, normalizedMentionQuery]);

  const filteredPlugins = useMemo(() => {
    if (mentionCategory !== "all" && mentionCategory !== "plugin") return [];
    return plugins.filter(
      (p) =>
        p.installed &&
        p.enabled &&
        (!normalizedMentionQuery ||
          p.name.toLowerCase().includes(normalizedMentionQuery) ||
          p.id.toLowerCase().includes(normalizedMentionQuery) ||
          (p.description && p.description.toLowerCase().includes(normalizedMentionQuery)))
    );
  }, [plugins, mentionCategory, normalizedMentionQuery]);

  const flatMentionItems = useMemo<MentionPickerOption[]>(() => {
    const items: MentionPickerOption[] = [];
    for (const s of filteredSkills) {
      items.push({
        id: `skill:${s.pluginId}:${s.skillId}`,
        group: "skill",
        title: s.name,
        subtitle: s.description || s.pluginName,
        badge: s.skillId,
        contextRef: {
          id: `skill:${s.pluginId}:${s.skillId}`,
          kind: "skill",
          label: s.name,
          pluginId: s.pluginId,
          skillId: s.skillId,
          snippet: s.description,
        },
      });
    }
    for (const hit of filteredDocs) {
      items.push({
        id: `doc:${hit.pluginId}:${hit.docId}`,
        group: "doc",
        title: hit.title,
        subtitle: hit.snippet,
        badge: locale === "en-US" ? "Note" : "文档",
        contextRef: {
          id: `doc:${hit.pluginId}:${hit.docId}`,
          kind: "doc",
          label: hit.title,
          pluginId: hit.pluginId,
          docId: hit.docId,
          snippet: hit.snippet,
        },
      });
    }
    for (const f of filteredFolders) {
      const label = f.pathLabel || f.name;
      items.push({
        id: `folder:${f.id}`,
        group: "folder",
        title: label,
        subtitle: f.pathLabel && f.pathLabel !== f.name ? f.name : undefined,
        badge: locale === "en-US" ? `${f.noteCount} notes` : `${f.noteCount} 篇`,
        contextRef: {
          id: `folder:${f.id}`,
          kind: "folder",
          label,
          pluginId: "com.uoffice.notes",
          folderId: f.id,
          snippet: locale === "en-US" ? `${f.noteCount} notes` : `${f.noteCount} 篇笔记`,
        },
      });
    }
    for (const p of filteredPlugins) {
      items.push({
        id: `plugin:${p.id}`,
        group: "plugin",
        title: `@${p.name}`,
        subtitle: p.description,
        badge: p.id.replace(/^com\.uoffice\./, ""),
        contextRef: {
          id: `plugin:${p.id}`,
          kind: "plugin",
          label: p.name,
          pluginId: p.id,
          snippet: p.description,
        },
      });
    }
    return items;
  }, [filteredSkills, filteredDocs, filteredFolders, filteredPlugins, locale]);

  // Keep mentionActiveIndex clamped & scrolled into view
  useEffect(() => {
    setMentionActiveIndex(0);
  }, [mentionOpen, mentionQuery, mentionCategory]);

  useEffect(() => {
    if (mentionActiveIndex >= flatMentionItems.length && flatMentionItems.length > 0) {
      setMentionActiveIndex(flatMentionItems.length - 1);
    }
  }, [mentionActiveIndex, flatMentionItems.length]);

  useEffect(() => {
    if (!mentionOpen) return;
    mentionItemRefs.current[mentionActiveIndex]?.scrollIntoView({ block: "nearest" });
  }, [mentionOpen, mentionActiveIndex]);

  // / Slash Command matching & keyboard index
  const slashMatch = useMemo(() => {
    if (mentionOpen || slashDismissed) return null;
    const match = draftPrompt.match(/^\/([^\s]*)$/);
    return match ? (match[1] ?? "").toLowerCase() : null;
  }, [draftPrompt, mentionOpen, slashDismissed]);

  const slashOpen = slashMatch !== null;

  const flatSlashItems = useMemo<SlashCommandOption[]>(() => {
    if (slashMatch === null) return [];
    const q = slashMatch.trim();
    const isGenericSkillQuery =
      q === "" || "skill".includes(q) || "技能".includes(q) || "skills".includes(q);
    const items: SlashCommandOption[] = [];

    for (const s of installedSkills) {
      const matched =
        isGenericSkillQuery ||
        s.name.toLowerCase().includes(q) ||
        s.skillId.toLowerCase().includes(q) ||
        s.pluginName.toLowerCase().includes(q) ||
        s.description.toLowerCase().includes(q);
      if (matched) {
        items.push({
          id: `slash-skill:${s.pluginId}:${s.skillId}`,
          kind: "skill",
          title: `/${s.name}`,
          subtitle:
            s.description ||
            (locale === "en-US"
              ? `Mount ${s.pluginName} skill guidelines`
              : `挂载 ${s.pluginName} 技能规范`),
          badge: locale === "en-US" ? "Mount Skill" : "挂载技能",
          skill: s,
        });
      }
    }

    for (const action of dynamicQuickGroup.actions) {
      const matched =
        !q ||
        action.label.toLowerCase().includes(q) ||
        action.prompt.toLowerCase().includes(q) ||
        action.keywords.some((kw) => kw.toLowerCase().includes(q));
      if (matched) {
        items.push({
          id: `slash-action:${action.id}`,
          kind: "action",
          title: `/${action.label}`,
          subtitle: action.prompt,
          badge: locale === "en-US" ? "Quick Action" : "快捷指令",
          action,
        });
      }
    }

    return items;
  }, [slashMatch, installedSkills, dynamicQuickGroup, locale]);

  useEffect(() => {
    setSlashActiveIndex(0);
  }, [slashMatch, slashOpen]);

  useEffect(() => {
    if (!slashOpen) return;
    slashItemRefs.current[slashActiveIndex]?.scrollIntoView({ block: "nearest" });
  }, [slashOpen, slashActiveIndex]);

  // Drag resize handler for left edge
  const handleResizeStart = (e: React.MouseEvent) => {
    e.preventDefault();
    const startX = e.clientX;
    const startW = copilotWidth;

    const onMove = (ev: MouseEvent) => {
      const delta = startX - ev.clientX;
      setCopilotWidth(startW + delta);
    };
    const onUp = () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  if (!copilotOpen) return null;

  const attachedIdSet = new Set(attachedContexts.map((c) => c.id));
  const rawSecondaryNote = activeContext?.metadata?.secondaryNote as
    | { id: string; title: string; snippet?: string; locked?: boolean }
    | undefined;
  const secondaryNote =
    rawSecondaryNote &&
    typeof rawSecondaryNote.id === "string" &&
    rawSecondaryNote.id.trim() &&
    typeof rawSecondaryNote.title === "string"
      ? rawSecondaryNote
      : undefined;
  const isSecondaryNoteAttached = Boolean(
    secondaryNote &&
      attachedContexts.some(
        (c) =>
          c.id === secondaryNote.id ||
          c.id === `doc:com.uoffice.notes:${secondaryNote.id}` ||
          c.docId === secondaryNote.id
      )
  );

  const handleSend = () => {
    const text = draftPrompt.trim();
    if (!text) return;
    setDraftPrompt("");
    setMentionOpen(false);
    setMentionQuery("");
    setAddMenuOpen(false);
    setModelPickerOpen(false);
    setSlashDismissed(false);
    void agentRuntime.sendMessage(text);
  };

  const openMentionPicker = (
    category: MentionCategoryFilter = "all",
    mode: "button" | "typing" = "button"
  ) => {
    setAddMenuOpen(false);
    setModelPickerOpen(false);
    setMentionCategory(category);
    setMentionTriggerMode(mode);
    if (mode === "button") {
      setMentionQuery("");
    }
    setMentionOpen(true);
    if (mode === "button") {
      setTimeout(() => mentionSearchRef.current?.focus(), 0);
    }
  };

  const attachContextItem = (item: AttachedContextRef) => {
    addAttachedContext(item);
    // Strip trailing `@query` trigger text if user typed it
    const cleaned = draftPrompt.replace(/@[^\s@]*$/, "").trimEnd();
    setDraftPrompt(cleaned ? `${cleaned} ` : "");
    setMentionOpen(false);
    setMentionQuery("");
    setMentionCategory("all");
    inputRef.current?.focus();
  };

  const handleSelectSlashItem = (item: SlashCommandOption) => {
    if (item.kind === "skill") {
      addAttachedContext({
        id: `skill:${item.skill.pluginId}:${item.skill.skillId}`,
        kind: "skill",
        label: item.skill.name,
        pluginId: item.skill.pluginId,
        skillId: item.skill.skillId,
        snippet: item.skill.description,
      });
      setDraftPrompt("");
      setSlashDismissed(false);
      addToast(
        locale === "en-US"
          ? `Mounted AI skill "${item.skill.name}"`
          : `已挂载 AI 技能「${item.skill.name}」`,
        "success"
      );
      inputRef.current?.focus();
      return;
    }

    setSlashDismissed(false);
    if (isStreaming) {
      setDraftPrompt(item.action.prompt);
      inputRef.current?.focus();
      return;
    }
    setDraftPrompt("");
    void agentRuntime.sendMessage(item.action.prompt);
  };

  const handlePickLocalFiles = async () => {
    if (pickingLocal) return;
    setAddMenuOpen(false);
    setPickingLocal(true);
    try {
      const items = await tauriBridge.aiPickContextFiles(MAX_DROPPED_TEXT_CHARS);
      if (items.length === 0) return;
      for (const item of items) {
        addAttachedContext(localAttachmentToContextRef(item, t));
      }
      addToast(
        locale === "en-US"
          ? items.length === 1
            ? `Attached local file "${items[0].name}"`
            : `Attached ${items.length} local files`
          : items.length === 1
          ? `已添加本地文件「${items[0].name}」`
          : `已添加 ${items.length} 个本地文件上下文`,
        "success"
      );
      inputRef.current?.focus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      addToast(
        locale === "en-US"
          ? `Failed to attach local file: ${msg}`
          : `添加本地文件失败：${msg}`,
        "error"
      );
    } finally {
      setPickingLocal(false);
    }
  };

  const handlePickLocalFolder = async () => {
    if (pickingLocal) return;
    setAddMenuOpen(false);
    setPickingLocal(true);
    try {
      const folder = await tauriBridge.aiPickContextFolder(30, MAX_DROPPED_TEXT_CHARS);
      if (!folder) return;
      addAttachedContext(localAttachmentToContextRef(folder, t));
      addToast(
        locale === "en-US"
          ? `Attached local folder "${folder.name}" (${folder.fileCount ?? 0} files)`
          : `已添加本地目录「${folder.name}」（${folder.fileCount ?? 0} 个文件）`,
        "success"
      );
      inputRef.current?.focus();
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      addToast(
        locale === "en-US"
          ? `Failed to attach local folder: ${msg}`
          : `添加本地文件夹失败：${msg}`,
        "error"
      );
    } finally {
      setPickingLocal(false);
    }
  };

  const handleComposerDragEnter = (e: React.DragEvent<HTMLElement>) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current += 1;
    setIsDraggingFiles(true);
  };

  const handleComposerDragOver = (e: React.DragEvent<HTMLElement>) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    e.stopPropagation();
    e.dataTransfer.dropEffect = "copy";
    if (!isDraggingFiles) setIsDraggingFiles(true);
  };

  const handleComposerDragLeave = (e: React.DragEvent<HTMLElement>) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = Math.max(0, dragDepthRef.current - 1);
    if (dragDepthRef.current === 0) {
      setIsDraggingFiles(false);
    }
  };

  const handleComposerDrop = async (e: React.DragEvent<HTMLElement>) => {
    e.preventDefault();
    e.stopPropagation();
    dragDepthRef.current = 0;
    setIsDraggingFiles(false);

    const files = Array.from(e.dataTransfer?.files ?? []);
    if (files.length === 0) return;

    let addedCount = 0;
    const skippedReasons: string[] = [];

    for (const file of files) {
      const ext = getFileExtension(file.name);
      const nativePath = (file as File & { path?: string }).path;

      if (file.size > MAX_DROPPED_FILE_BYTES) {
        skippedReasons.push(
          locale === "en-US" ? `${file.name} (exceeds 5 MB)` : `${file.name}（超过 5 MB）`
        );
        continue;
      }

      // If running inside Tauri and a native path is exposed for .docx, delegate parsing to Rust
      if (isTauriRuntime() && nativePath && ext === ".docx") {
        try {
          const parsed = await tauriBridge.aiReadContextPath(
            nativePath,
            MAX_DROPPED_TEXT_CHARS
          );
          addAttachedContext(localAttachmentToContextRef(parsed, t));
          addedCount += 1;
          continue;
        } catch {
          skippedReasons.push(
            locale === "en-US"
              ? `${file.name} (DOCX parse failed)`
              : `${file.name}（DOCX 解析失败）`
          );
          continue;
        }
      }

      if (BINARY_FILE_EXTENSIONS.has(ext) || ext === ".docx") {
        skippedReasons.push(
          locale === "en-US"
            ? `${file.name} (binary file not supported via drag & drop)`
            : `${file.name}（二进制文件，暂不支持直接拖放读取）`
        );
        continue;
      }

      try {
        const rawText = await file.text();
        if (rawText.includes("\u0000")) {
          skippedReasons.push(
            locale === "en-US"
              ? `${file.name} (binary content detected)`
              : `${file.name}（检测到二进制内容）`
          );
          continue;
        }
        const truncated = rawText.length > MAX_DROPPED_TEXT_CHARS;
        const content = truncated ? rawText.slice(0, MAX_DROPPED_TEXT_CHARS) : rawText;
        const sizeLabel = formatFileSizeLabel(file.size || rawText.length);
        addAttachedContext({
          id: `local_file:${nativePath || `${file.name}:${file.size}:${file.lastModified}`}`,
          kind: "local_file",
          label: file.name,
          pluginId: "local",
          path: nativePath || file.name,
          sizeLabel,
          content,
          truncated,
          snippet: truncated
            ? locale === "en-US"
              ? `${sizeLabel} · truncated to first 24,000 chars`
              : `${sizeLabel} · 已截断前 24,000 字`
            : sizeLabel,
        });
        addedCount += 1;
      } catch {
        skippedReasons.push(
          locale === "en-US" ? `${file.name} (read failed)` : `${file.name}（读取失败）`
        );
      }
    }

    if (addedCount > 0) {
      addToast(
        locale === "en-US"
          ? `Attached ${addedCount} local file(s)`
          : `已添加 ${addedCount} 个本地文件上下文`,
        "success"
      );
      inputRef.current?.focus();
    }
    if (skippedReasons.length > 0) {
      addToast(
        locale === "en-US"
          ? `Skipped ${skippedReasons.slice(0, 2).join(", ")}`
          : `已跳过 ${skippedReasons.slice(0, 2).join("、")}`,
        "warning"
      );
    }
  };

  const handleMentionKeyDown = (e: React.KeyboardEvent) => {
    if (!mentionOpen) return false;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (flatMentionItems.length > 0) {
        setMentionActiveIndex((idx) => (idx + 1) % flatMentionItems.length);
      }
      return true;
    }
    if (e.key === "ArrowUp") {
      e.preventDefault();
      if (flatMentionItems.length > 0) {
        setMentionActiveIndex(
          (idx) => (idx - 1 + flatMentionItems.length) % flatMentionItems.length
        );
      }
      return true;
    }
    if ((e.key === "Enter" && !e.shiftKey) || (e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey)) {
      if (flatMentionItems.length > 0) {
        e.preventDefault();
        const chosen = flatMentionItems[mentionActiveIndex] ?? flatMentionItems[0];
        if (chosen) attachContextItem(chosen.contextRef);
        return true;
      }
    }
    if (e.key === "Escape") {
      e.preventDefault();
      setMentionOpen(false);
      inputRef.current?.focus();
      return true;
    }
    return false;
  };

  const handleInsertToNote = (content: string) => {
    void (async () => {
      const forwarded = await dispatchPluginEventOrForward(
        "com.uoffice.notes",
        "notes:append",
        { markdown: content }
      );
      if (!forwarded) {
        pluginRuntime.emitEvent("notes:append", { markdown: content });
      }
    })();
  };

  const handleSaveAsNewNote = (content: string) => {
    const title = deriveNoteTitleFromMarkdown(content, t("ai.generatedNoteTitle"));
    void (async () => {
      const forwarded = await dispatchPluginEventOrForward(
        "com.uoffice.notes",
        "notes:create",
        { title, content }
      );
      if (!forwarded) {
        pluginRuntime.emitEvent("notes:create", { title, content });
      }
      addToast(t("ai.savedAsNoteToast", { title }), "success");
    })();
  };

  const activeMessageCount = activeSession?.messages.length ?? 0;
  const userTurns =
    activeSession?.messages.filter((m) => m.role === "user").length ?? 0;

  const isDefaultSessionTitle =
    !activeSession ||
    activeMessageCount === 0 ||
    activeSession.title === "新对话" ||
    activeSession.title === "New Chat";

  const displaySessionTitle = isDefaultSessionTitle
    ? t("ai.defaultSessionTitle")
    : activeSession.title;

  const handleNewChat = () => {
    setHistoryOpen(false);
    setMoreOpen(false);
    setAddMenuOpen(false);
    setMentionOpen(false);
    setModelPickerOpen(false);

    if (activeMessageCount === 0) {
      addToast(t("ai.alreadyNewChatToast"), "info");
      inputRef.current?.focus();
      return;
    }

    createNewSession();
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const handleCompactToNew = async () => {
    if (isStreaming || compacting) return;
    setMoreOpen(false);
    setHistoryOpen(false);
    if (activeMessageCount < 2) {
      addToast(t("ai.compactTooShortToast"), "info");
      return;
    }
    setCompacting(true);
    try {
      const res = await agentRuntime.compactSessionToNew(activeSession?.id);
      if (res.ok) {
        addToast(t("ai.compactSuccessToast"), "success");
        window.setTimeout(() => inputRef.current?.focus(), 0);
      } else if (res.reason === "too_short") {
        addToast(t("ai.compactTooShortToast"), "info");
      }
    } finally {
      setCompacting(false);
    }
  };

  const handleExportMarkdown = async () => {
    if (!activeSession || activeMessageCount === 0) return;
    setMoreOpen(false);
    const md = buildSessionMarkdown(activeSession, locale);
    const safeTitle =
      (activeSession.title || "chat")
        .replace(/[\\/:*?"<>|]+/g, "_")
        .trim()
        .slice(0, 60) || "chat";
    try {
      const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${safeTitle}.md`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      addToast(t("ai.exportedToast"), "success");
    } catch {
      try {
        await navigator.clipboard.writeText(md);
        addToast(t("ai.exportedToast"), "success");
      } catch {
        // Ignore export failures
      }
    }
  };

  const handleClearCurrentChat = async () => {
    if (!activeSession || isStreaming || activeMessageCount === 0) return;
    setMoreOpen(false);
    const confirmed = await useWorkspaceStore.getState().requestConfirm({
      title: t("ai.clearCurrentConfirmTitle"),
      description: t("ai.clearCurrentConfirmDesc"),
      destructive: true,
    });
    if (!confirmed) return;
    await clearSessionMessages(activeSession.id);
    addToast(t("ai.clearedCurrentToast"), "success");
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const handleClearAllHistory = async () => {
    if (savedSessions.length === 0 || isStreaming) return;
    const confirmed = await useWorkspaceStore.getState().requestConfirm({
      title: t("ai.clearAllConfirmTitle"),
      description: t("ai.clearAllConfirmDesc"),
      destructive: true,
    });
    if (!confirmed) return;
    await clearAllSessions();
    setHistoryOpen(false);
    addToast(t("ai.clearedAllToast"), "success");
    window.setTimeout(() => inputRef.current?.focus(), 0);
  };

  const handleCommitSessionRename = (sessionId: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed) {
      void renameSession(sessionId, trimmed);
    }
    setRenamingSessionId(null);
    setRenameDraft("");
  };

  const compactComposerLabels = !isMobile && copilotWidth < 316;
  const shortComposerLabels = !isMobile && copilotWidth < 410;
  const vaultBtnLabel = shortComposerLabels
    ? locale === "en-US"
      ? "Vault"
      : "全库"
    : t("ai.vaultSearchLabel");
  const thinkBtnLabel = shortComposerLabels
    ? locale === "en-US"
      ? "Think"
      : "思考"
    : t("ai.deepThinking");

  const sendShortcutLabel =
    aiSendShortcut === "ctrl_enter" ? t("ai.sendTipCtrlEnter") : t("ai.sendTipEnter");
  const composerPlaceholderText = `${t("ai.composerPlaceholder")} (${
    aiSendShortcut === "ctrl_enter" ? "Ctrl+Enter" : "Enter"
  })`;

  const needsApiKeyConfig = Boolean(
    !currentModelOption ||
      (currentModelOption.mode === "cloud" &&
        !currentModelOption.protocol.startsWith("cli_") &&
        !currentModelOption.hasApiKey)
  );

  const handleOpenSettingsFromAi = () => {
    useWorkspaceStore.getState().setMobileSettingsSection("ai");
    openSystemView("settings");
    if (isMobile) {
      setCopilotOpen(false);
    }
  };

  return (
    <aside
      ref={asideRef}
      style={isMobile ? undefined : { width: `${copilotWidth}px` }}
      onDragEnter={handleComposerDragEnter}
      onDragOver={handleComposerDragOver}
      onDragLeave={handleComposerDragLeave}
      onDrop={(e) => void handleComposerDrop(e)}
      className={
        isMobile
          ? "relative w-full h-full flex-1 min-h-0 flex flex-col border-l-0 bg-light-surface dark:bg-dark-surface"
          : "relative shrink-0 flex flex-col border-l border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface"
      }
    >
      {/* Left Drag-to-Resize Handle (Desktop only) */}
      {!isMobile && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={t("ai.resizeAria")}
          onMouseDown={handleResizeStart}
          className="absolute inset-y-0 -left-1 w-2 cursor-col-resize z-10 hover:bg-office-blue/25 transition-colors"
        />
      )}

      {/* Full-Panel Drag-and-Drop Overlay Ring (supports both Tauri native drag & browser HTML5 drop) */}
      {isDraggingFiles && (
        <div className="absolute inset-2 z-50 rounded-2xl border-2 border-dashed border-office-blue bg-light-surface/90 dark:bg-dark-surface/90 backdrop-blur-[2px] flex flex-col items-center justify-center gap-2 pointer-events-none">
          <div className="w-10 h-10 rounded-xl bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary flex items-center justify-center">
            <Upload className="w-5 h-5" />
          </div>
          <span className="text-[12.5px] font-medium text-office-blue dark:text-dark-primary">
            {t("ai.dropOverlay")}
          </span>
        </div>
      )}

      {/* Top Header */}
      <div
        ref={headerRef}
        className={
          isMobile
            ? "shrink-0 h-12 px-3 bg-light-surface dark:bg-dark-surface border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-2 relative"
            : "h-[46px] shrink-0 px-3 bg-light-surface dark:bg-dark-surface border-b border-light-outline-variant/80 dark:border-dark-outline-variant flex items-center justify-between gap-2 relative"
        }
      >
        {/* Left: Clickable Session Title Switcher + Optional API Key Status Badge */}
        <div className="flex items-center gap-1.5 min-w-0 flex-1">
          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              setHistoryOpen((o) => !o);
            }}
            aria-label={t("ai.sessionMenuAria")}
            aria-expanded={historyOpen}
            title={displaySessionTitle}
            className="flex items-center gap-2 min-w-0 max-w-full px-1.5 py-1 -ml-1.5 rounded-lg hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container transition-colors text-left"
          >
            <span className="w-6 h-6 rounded-md bg-office-blue text-white flex items-center justify-center shrink-0 shadow-[0_1px_2px_rgba(37,99,235,0.28)]">
              <Sparkles className="w-3.5 h-3.5" />
            </span>
            <span className="font-headline text-[13.5px] font-semibold tracking-[-0.01em] text-light-on-surface dark:text-dark-on-surface truncate">
              {displaySessionTitle}
            </span>
            <ChevronDown
              className={`w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant opacity-75 transition-transform ${
                historyOpen ? "rotate-180" : ""
              }`}
            />
          </button>

          {needsApiKeyConfig && (
            <button
              type="button"
              onClick={handleOpenSettingsFromAi}
              title={
                allowOfflineDemoMode
                  ? t("ai.offlineDemoTooltip")
                  : t("ai.configKeyTooltip")
              }
              className="px-1.5 py-0.5 rounded-md bg-light-secondary-container dark:bg-dark-secondary-container border border-office-blue/20 dark:border-dark-primary/30 hover:border-office-blue text-[10px] font-mono text-office-blue dark:text-dark-primary whitespace-nowrap shrink-0 transition-colors"
            >
              {allowOfflineDemoMode ? t("ai.offlineDemoBadge") : t("ai.configKeyBadge")}
            </button>
          )}
        </div>

        {/* Right: Crisp Icon Action Bar */}
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={handleNewChat}
            title={`${t("ai.newChat")} (Ctrl+Shift+N)`}
            aria-label={t("ai.newChat")}
            className={
              isMobile
                ? "w-8 h-8 rounded-full flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container transition-colors"
                : "w-7 h-7 rounded-md flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
            }
          >
            <MessageSquarePlus className={isMobile ? "w-4 h-4" : "w-3.5 h-3.5"} />
          </button>

          <button
            type="button"
            onClick={() => {
              setMoreOpen(false);
              setHistoryOpen((o) => !o);
            }}
            title={t("ai.history")}
            aria-label={t("ai.history")}
            aria-expanded={historyOpen}
            className={
              isMobile
                ? `w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                    historyOpen
                      ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                      : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                  }`
                : `w-7 h-7 rounded-md flex items-center justify-center transition-colors ${
                    historyOpen
                      ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                      : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  }`
            }
          >
            <History className={isMobile ? "w-4 h-4" : "w-3.5 h-3.5"} />
          </button>

          <button
            type="button"
            onClick={() => {
              setHistoryOpen(false);
              setMoreOpen((o) => !o);
            }}
            title={t("ai.moreActions")}
            aria-label={t("ai.moreActions")}
            aria-expanded={moreOpen}
            className={
              isMobile
                ? `w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                    moreOpen
                      ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                      : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                  }`
                : `w-7 h-7 rounded-md flex items-center justify-center transition-colors ${
                    moreOpen
                      ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                      : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  }`
            }
          >
            <MoreHorizontal className={isMobile ? "w-4 h-4" : "w-3.5 h-3.5"} />
          </button>

          <button
            type="button"
            onClick={() => setCopilotOpen(false)}
            title={isMobile ? t("mobile.closeSheet") : t("ai.collapsePanel")}
            aria-label={isMobile ? t("mobile.closeSheet") : t("ai.collapsePanel")}
            className={
              isMobile
                ? "w-8 h-8 rounded-full bg-light-surface-container dark:bg-dark-surface-container flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant active:opacity-80 transition-opacity"
                : "w-7 h-7 rounded-md flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
            }
          >
            {isMobile ? (
              <X className="w-4 h-4" />
            ) : (
              <PanelRightClose className="w-3.5 h-3.5" />
            )}
          </button>
        </div>

        {/* More Session Actions Dropdown */}
        {moreOpen && (
          <div
            role="menu"
            style={{ backgroundColor: "var(--uo-bg-surface)" }}
            className="absolute right-3 top-12 z-30 w-52 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant shadow-xl p-1 flex flex-col gap-0.5 animate-fade-slide"
          >
            <button
              type="button"
              role="menuitem"
              disabled={isStreaming || compacting || activeMessageCount < 2}
              onClick={() => void handleCompactToNew()}
              className="w-full px-2.5 py-2 rounded-lg text-left text-[12px] flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low disabled:opacity-40 disabled:pointer-events-none transition-colors"
            >
              {compacting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-office-blue dark:text-dark-primary shrink-0" />
              ) : (
                <Minimize2 className="w-3.5 h-3.5 text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0" />
              )}
              <span className="truncate">
                {compacting ? t("ai.compacting") : t("ai.compactAndNew")}
              </span>
            </button>

            <button
              type="button"
              role="menuitem"
              disabled={activeMessageCount === 0}
              onClick={() => void handleExportMarkdown()}
              className="w-full px-2.5 py-2 rounded-lg text-left text-[12px] flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low disabled:opacity-40 disabled:pointer-events-none transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0" />
              <span className="truncate">{t("ai.exportMarkdown")}</span>
            </button>

            <div className="my-0.5 border-t border-light-outline-variant/80 dark:border-dark-outline-variant" />

            <button
              type="button"
              role="menuitem"
              disabled={isStreaming || activeMessageCount === 0}
              onClick={() => void handleClearCurrentChat()}
              className="w-full px-2.5 py-2 rounded-lg text-left text-[12px] flex items-center gap-2 text-light-error dark:text-dark-error hover:bg-light-error/10 dark:hover:bg-dark-error/15 disabled:opacity-40 disabled:pointer-events-none transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{t("ai.clearCurrentChat")}</span>
            </button>
          </div>
        )}

        {/* Upgraded Searchable & Chronologically Grouped History Panel */}
        {historyOpen && (
          <div
            style={{ backgroundColor: "var(--uo-bg-surface)" }}
            className="absolute left-3 right-3 top-12 z-30 max-h-[440px] flex flex-col overflow-hidden rounded-xl border border-light-outline-variant dark:border-dark-outline-variant shadow-xl animate-fade-slide"
          >
            {/* Top Search Row */}
            <div className="p-2.5 pb-2 border-b border-light-outline-variant/75 dark:border-dark-outline-variant flex items-center gap-1.5 shrink-0">
              <div className="flex-1 min-w-0 relative flex items-center">
                <Search className="w-3.5 h-3.5 text-light-outline dark:text-dark-outline absolute left-2.5 pointer-events-none" />
                <input
                  ref={historySearchRef}
                  type="text"
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  placeholder={t("ai.historySearchPlaceholder")}
                  className="w-full h-7 pl-7 pr-6 rounded-full bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/80 dark:border-dark-outline-variant text-[12px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none focus:border-office-blue"
                />
                {historySearch && (
                  <button
                    type="button"
                    onClick={() => setHistorySearch("")}
                    aria-label={t("common.clear")}
                    className="absolute right-1.5 w-4 h-4 rounded-full flex items-center justify-center text-light-outline hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={handleNewChat}
                className="h-7 px-2.5 rounded-full bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary border border-office-blue/20 dark:border-dark-primary/30 hover:border-office-blue/50 text-[11.5px] font-medium whitespace-nowrap shrink-0 transition-colors"
              >
                {t("ai.newShort")}
              </button>
            </div>

            {/* Middle Scrollable Grouped Session List */}
            <div className="flex-1 min-h-0 overflow-y-auto p-1.5 flex flex-col gap-1.5">
              {savedSessions.length === 0 ? (
                <div className="py-8 px-3 text-center text-[12px] text-light-outline dark:text-dark-outline">
                  {t("ai.historyEmpty")}
                </div>
              ) : groupedHistorySections.totalFiltered === 0 ? (
                <div className="py-8 px-3 text-center text-[12px] text-light-outline dark:text-dark-outline">
                  {t("ai.historyNoMatch")}
                </div>
              ) : (
                groupedHistorySections.sections.map((section) => (
                  <div key={section.key} className="flex flex-col gap-0.5">
                    <div className="px-2 pt-1 pb-0.5 text-[10.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant">
                      {section.label}
                    </div>
                    {section.items.map((s) => {
                      const isRenaming = renamingSessionId === s.id;
                      const isCurrent = s.id === activeSessionId;
                      return (
                        <div
                          key={s.id}
                          className={`group flex items-center gap-1.5 px-2 py-1.5 rounded-lg transition-colors ${
                            isCurrent
                              ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                              : "text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low"
                          }`}
                        >
                          {isRenaming ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                handleCommitSessionRename(s.id);
                              }}
                              className="flex-1 min-w-0"
                            >
                              <input
                                autoFocus
                                type="text"
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                onBlur={() => handleCommitSessionRename(s.id)}
                                onKeyDown={(e) => {
                                  if (e.key === "Escape") {
                                    e.stopPropagation();
                                    setRenamingSessionId(null);
                                    setRenameDraft("");
                                  }
                                }}
                                className="w-full h-6 px-2 rounded-md bg-light-surface dark:bg-dark-surface border border-office-blue text-[12px] text-light-on-surface dark:text-dark-on-surface focus:outline-none"
                              />
                            </form>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  switchSession(s.id);
                                  setHistoryOpen(false);
                                }}
                                className="flex-1 min-w-0 text-left flex flex-col gap-0.5"
                              >
                                <span
                                  className={`text-[12.5px] leading-snug truncate ${
                                    isCurrent ? "font-semibold" : "font-normal"
                                  }`}
                                >
                                  {s.title}
                                </span>
                                <span className="text-[10.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                                  {t("ai.historyMsgCount", { count: s.messages.length })} ·{" "}
                                  {formatCompactRelativeTime(s.updatedAt, locale)}
                                </span>
                              </button>
                              <div className="flex items-center gap-0.5 shrink-0 opacity-55 group-hover:opacity-100 focus-within:opacity-100 transition-opacity">
                                <button
                                  type="button"
                                  title={t("ai.renameSession")}
                                  aria-label={t("ai.renameSession")}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setRenamingSessionId(s.id);
                                    setRenameDraft(s.title);
                                  }}
                                  className={`${
                                    isMobile ? "w-7 h-7" : "w-6 h-6"
                                  } rounded-md flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface dark:hover:bg-dark-surface hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors`}
                                >
                                  <Pencil className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  title={t("ai.deleteSession")}
                                  aria-label={t("ai.deleteSession")}
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    void deleteSession(s.id);
                                  }}
                                  className={`${
                                    isMobile ? "w-7 h-7" : "w-6 h-6"
                                  } rounded-md flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface dark:hover:bg-dark-surface hover:text-light-error dark:hover:text-dark-error transition-colors`}
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>
                            </>
                          )}
                        </div>
                      );
                    })}
                  </div>
                ))
              )}
            </div>

            {/* Bottom Footer */}
            <div className="px-3 py-2 border-t border-light-outline-variant/75 dark:border-dark-outline-variant flex items-center justify-between gap-2 shrink-0 text-[11px]">
              <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant">
                {t("ai.historyTotalCount", { count: savedSessions.length })}
              </span>
              <button
                type="button"
                disabled={savedSessions.length === 0 || isStreaming}
                onClick={() => void handleClearAllHistory()}
                className="text-light-error dark:text-dark-error hover:underline disabled:opacity-40 disabled:no-underline whitespace-nowrap shrink-0 transition-opacity"
              >
                {t("ai.clearAllHistory")}
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Conversation Stream */}
      <div
        ref={scrollRef}
        className="flex-1 overflow-y-auto px-3.5 py-3.5 flex flex-col gap-4 selectable-text bg-light-surface dark:bg-dark-surface"
      >
        {!activeSession || activeSession.messages.length === 0 ? (
          <div className="my-auto py-6 px-2 flex flex-col items-center text-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-light-secondary-container dark:bg-dark-secondary-container border border-office-blue/15 dark:border-dark-primary/25 text-office-blue dark:text-dark-primary flex items-center justify-center">
              <Bot className="w-5 h-5" />
            </div>
            <div className="text-body-sm font-semibold text-light-on-surface dark:text-dark-on-surface">
              {t("ai.emptyTitle")}
            </div>
            <p className="text-[12px] leading-relaxed text-light-on-surface-variant dark:text-dark-on-surface-variant">
              {t("ai.emptyHintUnified")}
            </p>

            {needsApiKeyConfig && !allowOfflineDemoMode && (
              <div className="w-full p-3 rounded-xl bg-light-surface-container-low/60 dark:bg-dark-surface-container-low border border-office-blue/25 dark:border-dark-primary/35 flex flex-col items-center gap-2 text-center">
                <span className="text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {currentModelOption
                    ? t("ai.emptyModelNoKey", { model: currentModelOption.modelId })
                    : t("ai.emptyNoProvider")}
                </span>
                <button
                  type="button"
                  onClick={handleOpenSettingsFromAi}
                  className="h-7 px-3 rounded-lg bg-office-blue text-white text-[12px] font-medium inline-flex items-center gap-1.5 hover:bg-office-blue-soft transition-colors whitespace-nowrap shrink-0"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  <span>{t("ai.goConfigProvider")}</span>
                </button>
              </div>
            )}

            <div className="w-full flex flex-col gap-2 mt-1 text-left">
              <div className="flex items-center justify-between px-0.5 text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                <span className="font-medium">{dynamicQuickGroup.contextLabel}</span>
                <span className="font-mono text-[10px] text-light-outline dark:text-dark-outline whitespace-nowrap shrink-0">
                  {t("ai.slashHint")}
                </span>
              </div>
              {dynamicQuickGroup.actions.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  disabled={isStreaming}
                  onClick={() => void agentRuntime.sendMessage(action.prompt)}
                  className="w-full px-3 py-2.5 rounded-xl text-left bg-light-surface dark:bg-dark-surface border border-light-outline-variant/85 dark:border-dark-outline-variant hover:border-office-blue/50 hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low shadow-[0_1px_2px_rgba(15,23,42,0.03)] disabled:opacity-50 transition-all flex flex-col gap-0.5"
                >
                  <span className="text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface">
                    {action.label}
                  </span>
                  <span className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant line-clamp-1">
                    {action.prompt}
                  </span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          activeSession.messages.map((msg) => (
            <MessageItem
              key={msg.id}
              msg={msg}
              isMobile={isMobile}
              isStreamingGlobal={isStreaming}
              onOpenSettings={handleOpenSettingsFromAi}
              onInsertToNote={handleInsertToNote}
              onSaveAsNewNote={handleSaveAsNewNote}
              onRegenerate={(id) => void agentRuntime.regenerateMessage(id)}
            />
          ))
        )}
      </div>

      {/* Gentle Long-Conversation Compaction Banner */}
      {userTurns >= 8 && !isStreaming && (
        <div className="mx-3 mb-1.5 px-3 py-1.5 rounded-[10px] bg-light-surface-container-low dark:bg-dark-surface-container border border-light-outline-variant/80 dark:border-dark-outline-variant flex items-center justify-between gap-2 text-[11.5px] shrink-0">
          <span className="text-light-on-surface-variant dark:text-dark-on-surface-variant truncate min-w-0">
            {t("ai.longSessionHint", {
              turns: userTurns,
              window: chatSettings.historyTurns,
            })}
          </span>
          <button
            type="button"
            disabled={compacting}
            onClick={() => void handleCompactToNew()}
            className="text-office-blue dark:text-dark-primary font-medium hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0 disabled:opacity-50"
          >
            {compacting && <Loader2 className="w-3 h-3 animate-spin shrink-0" />}
            <span>{compacting ? t("ai.compacting") : t("ai.compactAndNew")}</span>
          </button>
        </div>
      )}

      {/* Redesigned Floating Composer Area */}
      <div
        ref={composerContainerRef}
        className="px-3 pb-3 pt-1.5 relative bg-light-surface dark:bg-dark-surface"
      >
        {/* Collapsible Context-Aware Quick Actions Strip (accessible anytime) */}
        {activeSession && activeSession.messages.length > 0 && (
          <div className="mb-2 flex flex-col gap-1.5">
            <button
              type="button"
              onClick={() => setQuickStripOpen((o) => !o)}
              className="self-start inline-flex items-center gap-1 px-1 py-0.5 rounded-md text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-office-blue dark:hover:text-dark-primary transition-colors"
            >
              <Zap className="w-3 h-3 text-amber-600 dark:text-amber-400 shrink-0" />
              <span>{dynamicQuickGroup.contextLabel}</span>
              {quickStripOpen ? (
                <ChevronDown className="w-3 h-3 shrink-0" />
              ) : (
                <ChevronUp className="w-3 h-3 shrink-0" />
              )}
            </button>
            {quickStripOpen && (
              <div className="flex flex-wrap gap-1.5">
                {dynamicQuickGroup.actions.map((action) => (
                  <button
                    key={action.id}
                    type="button"
                    disabled={isStreaming}
                    title={action.prompt}
                    onClick={() => {
                      setQuickStripOpen(false);
                      void agentRuntime.sendMessage(action.prompt);
                    }}
                    className="px-2.5 py-1 rounded-full text-[11px] whitespace-nowrap shrink-0 bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant/85 dark:border-dark-outline-variant hover:border-office-blue/50 hover:text-office-blue dark:hover:text-dark-primary text-light-on-surface dark:text-dark-on-surface disabled:opacity-45 transition-colors"
                  >
                    {action.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* + Add Local Context Popover Menu */}
        {addMenuOpen && (
          <div
            style={{ backgroundColor: "var(--uo-bg-surface)" }}
            className="absolute left-3 bottom-full mb-2 z-30 w-72 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant shadow-xl p-1.5 flex flex-col gap-0.5 animate-fade-slide"
          >
            <button
              type="button"
              disabled={pickingLocal}
              onClick={() => void handlePickLocalFiles()}
              className="w-full px-2.5 py-2 rounded-lg text-left flex items-start gap-2.5 hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low disabled:opacity-50 transition-colors"
            >
              <FileText className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <div className="text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface">
                  {t("ai.addLocalFile")}
                </div>
                <div className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {t("ai.addLocalFileDesc")}
                </div>
              </div>
            </button>
            <button
              type="button"
              disabled={pickingLocal}
              onClick={() => void handlePickLocalFolder()}
              className="w-full px-2.5 py-2 rounded-lg text-left flex items-start gap-2.5 hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low disabled:opacity-50 transition-colors"
            >
              <FolderPlus className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <div className="text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface">
                  {t("ai.addLocalFolder")}
                </div>
                <div className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {t("ai.addLocalFolderDesc")}
                </div>
              </div>
            </button>
            <div className="my-0.5 border-t border-light-outline-variant/80 dark:border-dark-outline-variant" />
            <button
              type="button"
              onClick={() => openMentionPicker("skill", "button")}
              className="w-full px-2.5 py-2 rounded-lg text-left flex items-start gap-2.5 hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low transition-colors"
            >
              <Zap className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <div className="text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface">
                  {t("ai.attachSkill")}
                </div>
                <div className="text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {t("ai.attachSkillDesc")}
                </div>
              </div>
            </button>
          </div>
        )}

        {/* / Slash Command Popover (Skills + Contextual Quick Actions) */}
        {slashOpen && (
          <div
            style={{ backgroundColor: "var(--uo-bg-surface)" }}
            className="absolute left-3 right-3 bottom-full mb-2 z-30 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant shadow-xl p-2 flex flex-col gap-1.5 animate-fade-slide"
          >
            <div className="flex items-center justify-between px-1 text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
              <span className="font-medium truncate">
                {t("ai.slashTitle")} {slashMatch ? `· /${slashMatch}` : ""}
              </span>
              <span className="font-mono text-[10px] text-light-outline dark:text-dark-outline whitespace-nowrap shrink-0">
                {t("ai.slashNavHint")}
              </span>
            </div>

            <div className="max-h-56 overflow-y-auto flex flex-col gap-1">
              {(() => {
                slashItemRefs.current = [];
                const skillOptions = flatSlashItems.filter((i) => i.kind === "skill");
                const actionOptions = flatSlashItems.filter((i) => i.kind === "action");
                let runningIdx = 0;

                if (flatSlashItems.length === 0) {
                  return (
                    <div className="px-2 py-3 text-center text-[11px] text-light-outline">
                      {t("ai.slashEmpty")}
                    </div>
                  );
                }

                return (
                  <>
                    {skillOptions.length > 0 && (
                      <div className="flex flex-col gap-0.5">
                        <div className="px-1.5 text-[10px] font-medium text-amber-700 dark:text-amber-300">
                          {t("ai.slashSkillsHeader")}
                        </div>
                        {skillOptions.map((item) => {
                          const idx = runningIdx++;
                          const active = idx === slashActiveIndex;
                          const isAttached = attachedIdSet.has(
                            `skill:${item.skill.pluginId}:${item.skill.skillId}`
                          );
                          return (
                            <button
                              key={item.id}
                              ref={(el) => {
                                slashItemRefs.current[idx] = el;
                              }}
                              type="button"
                              onMouseEnter={() => setSlashActiveIndex(idx)}
                              onClick={() => handleSelectSlashItem(item)}
                              className={`w-full px-2 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 transition-colors ${
                                active
                                  ? "bg-light-secondary-container dark:bg-dark-secondary-container"
                                  : "hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low"
                              }`}
                            >
                              <span className="flex items-center gap-1.5 min-w-0">
                                <Zap className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                                <span className="min-w-0 flex flex-col">
                                  <span className="text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface truncate">
                                    {item.title}
                                  </span>
                                  <span className="text-[10px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                                    {item.subtitle}
                                  </span>
                                </span>
                              </span>
                              <span className="text-[10px] font-mono whitespace-nowrap shrink-0 text-amber-700 dark:text-amber-300">
                                {isAttached ? t("ai.attachedBadge") : item.badge}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {actionOptions.length > 0 && (
                      <div className="flex flex-col gap-0.5">
                        <div className="px-1.5 text-[10px] font-medium text-office-blue dark:text-dark-primary">
                          {dynamicQuickGroup.contextLabel}
                        </div>
                        {actionOptions.map((item) => {
                          const idx = runningIdx++;
                          const active = idx === slashActiveIndex;
                          return (
                            <button
                              key={item.id}
                              ref={(el) => {
                                slashItemRefs.current[idx] = el;
                              }}
                              type="button"
                              onMouseEnter={() => setSlashActiveIndex(idx)}
                              onClick={() => handleSelectSlashItem(item)}
                              className={`w-full px-2 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 transition-colors ${
                                active
                                  ? "bg-light-secondary-container dark:bg-dark-secondary-container"
                                  : "hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low"
                              }`}
                            >
                              <span className="flex items-center gap-1.5 min-w-0">
                                {isMobile ? (
                                  <MessageSquare className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0" />
                                ) : (
                                  <Sparkles className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0" />
                                )}
                                <span className="min-w-0 flex flex-col">
                                  <span className="text-[12px] font-medium text-light-on-surface dark:text-dark-on-surface truncate">
                                    {item.title}
                                  </span>
                                  <span className="text-[10px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                                    {item.subtitle}
                                  </span>
                                </span>
                              </span>
                              <span
                                className={`text-[10px] font-mono whitespace-nowrap shrink-0 ${
                                  active
                                    ? "text-light-on-secondary-container dark:text-dark-on-secondary-container"
                                    : "text-light-outline dark:text-dark-outline"
                                }`}
                              >
                                {item.badge}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </>
                );
              })()}
            </div>
          </div>
        )}

        {/* Upgraded @ Mention Picker (4 Grouped Searchable Categories + Keyboard Nav) */}
        {mentionOpen && (
          <div
            style={{ backgroundColor: "var(--uo-bg-surface)" }}
            className="absolute left-3 right-3 bottom-full mb-2 z-30 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant shadow-xl p-2 flex flex-col gap-2 animate-fade-slide"
          >
            <div className="flex items-center justify-between gap-1.5">
              <input
                ref={mentionSearchRef}
                type="text"
                value={mentionQuery}
                onChange={(e) => setMentionQuery(e.target.value)}
                onKeyDown={(e) => {
                  handleMentionKeyDown(e);
                }}
                placeholder={t("ai.mentionSearchPlaceholder")}
                className="flex-1 h-7 px-2.5 rounded-lg bg-light-surface-container-low dark:bg-dark-surface-container-low border border-light-outline-variant dark:border-dark-outline-variant text-[12px] text-light-on-surface dark:text-dark-on-surface focus:outline-none focus:border-office-blue"
              />
              <button
                type="button"
                aria-label={t("ai.mentionCloseAria")}
                onClick={() => setMentionOpen(false)}
                className="w-6 h-6 rounded-md flex items-center justify-center text-light-outline hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface shrink-0 transition-colors"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Category Filter Pills */}
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
              {(
                [
                  { id: "all", label: t("ai.mentionTabAll") },
                  {
                    id: "skill",
                    label: t("ai.mentionTabSkill", { count: installedSkills.length }),
                  },
                  { id: "doc", label: t("ai.mentionTabDoc") },
                  {
                    id: "folder",
                    label: t("ai.mentionTabFolder", { count: mentionFolders.length }),
                  },
                  { id: "plugin", label: t("ai.mentionTabPlugin") },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setMentionCategory(tab.id)}
                  className={`px-2.5 py-0.5 rounded-full text-[11px] whitespace-nowrap shrink-0 transition-colors ${
                    mentionCategory === tab.id
                      ? "bg-office-blue text-white font-medium"
                      : "bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="max-h-60 overflow-y-auto flex flex-col gap-2">
              {(() => {
                mentionItemRefs.current = [];
                const sections: Array<{
                  key: MentionPickerOption["group"];
                  heading: string;
                  headingClass: string;
                  items: MentionPickerOption[];
                  loadingText?: string;
                }> = [
                  {
                    key: "skill",
                    heading: t("ai.mentionGroupSkills"),
                    headingClass: "text-amber-700 dark:text-amber-300",
                    items: flatMentionItems.filter((i) => i.group === "skill"),
                  },
                  {
                    key: "doc",
                    heading: t("ai.mentionGroupDocs"),
                    headingClass: "text-office-blue dark:text-dark-primary",
                    items: flatMentionItems.filter((i) => i.group === "doc"),
                  },
                  {
                    key: "folder",
                    heading: t("ai.mentionGroupFolders"),
                    headingClass: "text-sky-700 dark:text-sky-300",
                    items: flatMentionItems.filter((i) => i.group === "folder"),
                    loadingText: foldersLoading
                      ? t("ai.mentionLoadingFolders")
                      : undefined,
                  },
                  {
                    key: "plugin",
                    heading: t("ai.mentionGroupPlugins"),
                    headingClass:
                      "text-light-on-surface-variant dark:text-dark-on-surface-variant",
                    items: flatMentionItems.filter((i) => i.group === "plugin"),
                  },
                ];

                let runningIdx = 0;

                if (flatMentionItems.length === 0 && !foldersLoading) {
                  return (
                    <div className="px-2 py-3 text-center text-[11px] text-light-outline">
                      {t("ai.mentionEmpty")}
                    </div>
                  );
                }

                return sections.map((sec) => {
                  if (sec.items.length === 0 && !sec.loadingText) return null;
                  return (
                    <div key={sec.key} className="flex flex-col gap-0.5">
                      <div className={`px-1.5 text-[10px] font-medium ${sec.headingClass}`}>
                        {sec.heading}
                      </div>
                      {sec.loadingText && sec.items.length === 0 && (
                        <div className="px-2 py-1 text-[11px] text-light-outline flex items-center gap-1.5">
                          <Loader2 className="w-3 h-3 animate-spin" />
                          <span>{sec.loadingText}</span>
                        </div>
                      )}
                      {sec.items.map((item) => {
                        const idx = runningIdx++;
                        const isActive = idx === mentionActiveIndex;
                        const isAttached = attachedIdSet.has(item.id);
                        return (
                          <button
                            key={item.id}
                            ref={(el) => {
                              mentionItemRefs.current[idx] = el;
                            }}
                            type="button"
                            onMouseEnter={() => setMentionActiveIndex(idx)}
                            onClick={() => attachContextItem(item.contextRef)}
                            className={`w-full px-2 py-1.5 rounded-lg text-left text-[12px] flex items-center justify-between gap-2 transition-colors ${
                              isActive
                                ? "bg-light-secondary-container dark:bg-dark-secondary-container"
                                : "hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low"
                            }`}
                          >
                            <span className="flex items-center gap-1.5 min-w-0">
                              {item.group === "skill" ? (
                                <Zap className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                              ) : item.group === "doc" ? (
                                <FileText className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0" />
                              ) : item.group === "folder" ? (
                                <Folder className="w-3.5 h-3.5 text-sky-600 dark:text-sky-400 shrink-0" />
                              ) : (
                                <Puzzle className="w-3.5 h-3.5 text-light-on-surface-variant dark:text-dark-on-surface-variant shrink-0" />
                              )}
                              <span className="min-w-0 flex flex-col">
                                <span className="truncate font-medium text-light-on-surface dark:text-dark-on-surface">
                                  {item.title}
                                </span>
                                {item.subtitle && (
                                  <span className="truncate text-[10px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                                    {item.subtitle}
                                  </span>
                                )}
                              </span>
                            </span>
                            <span
                              className={`flex items-center gap-1 font-mono text-[10px] whitespace-nowrap shrink-0 ${
                                isActive
                                  ? "text-light-on-secondary-container dark:text-dark-on-secondary-container"
                                  : "text-light-outline dark:text-dark-outline"
                              }`}
                            >
                              {isAttached && (
                                <Check className="w-3 h-3 text-emerald-600 dark:text-emerald-400" />
                              )}
                              {item.badge && <span>{item.badge}</span>}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  );
                });
              })()}
            </div>

            <div className="pt-1 border-t border-light-outline-variant/80 dark:border-dark-outline-variant flex items-center justify-between text-[10px] text-light-outline dark:text-dark-outline px-1">
              <span>{t("ai.mentionNavHint")}</span>
              <span>{t("ai.mentionEscClose")}</span>
            </div>
          </div>
        )}

        {/* Floating Composer Card */}
        <div
          className={
            isMobile
              ? "rounded-2xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low focus-within:border-office-blue dark:focus-within:border-dark-primary focus-within:ring-2 focus-within:ring-office-blue/15 dark:focus-within:ring-dark-primary/15 transition-all flex flex-col"
              : "rounded-2xl border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface-container-low shadow-[0_2px_12px_rgba(15,23,42,0.05)] focus-within:border-office-blue focus-within:ring-2 focus-within:ring-office-blue/15 transition-all flex flex-col"
          }
        >
          {/* Active-Page & Manual Attached Context Chips inside TOP of floating card */}
          {(activeContext || attachedContexts.length > 0) && (
            <div className="px-3 pt-2.5 pb-0.5 max-h-24 overflow-y-auto flex flex-wrap items-center gap-1.5">
              {activeContext &&
                (attachActiveContext ? (
                  <span
                    title={t("ai.contextCurrent", { title: activeContext.title })}
                    className="inline-flex items-center gap-1 max-w-full px-2 py-0.5 rounded-full border text-[11px] whitespace-nowrap shrink-0 bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary border-office-blue/25 dark:border-dark-primary/35"
                  >
                    <FileText className="w-3 h-3 shrink-0" />
                    <span className="truncate max-w-[180px] font-medium">
                      {t("ai.contextCurrent", { title: activeContext.title })}
                    </span>
                    <button
                      type="button"
                      title={t("ai.detachActivePageTip")}
                      aria-label={t("ai.detachActivePageTip")}
                      onClick={() => setAttachActiveContext(false)}
                      className="hover:opacity-70 shrink-0 ml-0.5"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </span>
                ) : (
                  <div className="inline-flex items-center gap-1.5 max-w-full">
                    <button
                      type="button"
                      onClick={() => setAttachActiveContext(true)}
                      title={t("ai.reattachActivePage", {
                        title: activeContext.title,
                      })}
                      className="inline-flex items-center gap-1 max-w-[205px] px-2 py-0.5 rounded-full border border-dashed border-light-outline-variant dark:border-dark-outline-variant text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/50 hover:text-office-blue dark:hover:text-dark-primary transition-colors"
                    >
                      <span className="truncate">
                        {t("ai.reattachActivePage", {
                          title: activeContext.title,
                        })}
                      </span>
                    </button>
                    <span className="text-[10.5px] text-light-outline dark:text-dark-outline whitespace-nowrap shrink-0">
                      {t("ai.freeChatInlineHint")}
                    </span>
                  </div>
                ))}
              {activeContext && secondaryNote && !isSecondaryNoteAttached && (
                <button
                  type="button"
                  onClick={() => {
                    const nextRef: AttachedContextRef & { locked?: boolean } = {
                      id: `doc:com.uoffice.notes:${secondaryNote.id}`,
                      kind: "doc",
                      label: secondaryNote.title,
                      pluginId: "com.uoffice.notes",
                      docId: secondaryNote.id,
                      snippet: secondaryNote.snippet,
                      locked: Boolean(secondaryNote.locked),
                    };
                    addAttachedContext(nextRef);
                  }}
                  title={t("ai.attachSecondaryNote", { title: secondaryNote.title })}
                  className="inline-flex items-center gap-1 max-w-[205px] px-2 py-0.5 rounded-full border border-dashed border-office-blue/35 dark:border-dark-primary/40 text-[11px] text-office-blue/90 dark:text-dark-primary/90 hover:border-office-blue hover:bg-office-blue/5 dark:hover:bg-dark-primary/10 whitespace-nowrap shrink-0 transition-colors cursor-pointer"
                >
                  <Plus className="w-3 h-3 shrink-0" />
                  <span className="truncate">
                    {t("ai.attachSecondaryNote", { title: secondaryNote.title })}
                  </span>
                </button>
              )}
              {attachedContexts.map((ref) => (
                <span
                  key={ref.id}
                  title={getChipTooltip(ref, t)}
                  className={`inline-flex items-center gap-1 max-w-full px-2 py-0.5 rounded-full border text-[11px] whitespace-nowrap shrink-0 ${getChipStyle(
                    ref.kind
                  )}`}
                >
                  {ref.kind === "skill" ? (
                    <Zap className="w-3 h-3 shrink-0" />
                  ) : ref.kind === "doc" ? (
                    <FileText className="w-3 h-3 shrink-0" />
                  ) : ref.kind === "folder" ? (
                    <Folder className="w-3 h-3 shrink-0" />
                  ) : ref.kind === "local_file" ? (
                    <Paperclip className="w-3 h-3 shrink-0" />
                  ) : ref.kind === "local_folder" ? (
                    <FolderOpen className="w-3 h-3 shrink-0" />
                  ) : (
                    <Puzzle className="w-3 h-3 shrink-0" />
                  )}
                  <span className="truncate max-w-[135px] font-medium">{ref.label}</span>
                  {ref.kind === "local_file" && ref.sizeLabel && (
                    <span className="font-mono text-[10px] opacity-75 whitespace-nowrap shrink-0">
                      {ref.sizeLabel}
                    </span>
                  )}
                  {ref.kind === "local_folder" && typeof ref.fileCount === "number" && (
                    <span className="font-mono text-[10px] opacity-75 whitespace-nowrap shrink-0">
                      {t("ai.fileCountBadge", { count: ref.fileCount })}
                    </span>
                  )}
                  <button
                    type="button"
                    aria-label={t("ai.removeRefAria", { label: ref.label })}
                    onClick={() => removeAttachedContext(ref.id)}
                    className="hover:opacity-70 shrink-0 ml-0.5"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </span>
              ))}
              {attachedContexts.length > 1 && (
                <button
                  type="button"
                  onClick={clearAttachedContexts}
                  className="text-[10.5px] text-light-outline hover:text-light-error px-1.5 py-0.5 rounded-full whitespace-nowrap shrink-0 transition-colors"
                >
                  {t("common.clear")}
                </button>
              )}
            </div>
          )}

          {/* Spacious Auto-Growing Multi-Line Textarea */}
          <textarea
            ref={inputRef}
            rows={2}
            value={draftPrompt}
            onChange={(e) => {
              const val = e.target.value;
              setDraftPrompt(val);
              setSlashDismissed(false);
              const match = val.match(/@([^\s@]*)$/);
              if (match) {
                setAddMenuOpen(false);
                setModelPickerOpen(false);
                setMentionOpen(true);
                setMentionTriggerMode("typing");
                setMentionCategory("all");
                setMentionQuery(match[1] ?? "");
              } else if (mentionOpen && mentionTriggerMode === "typing") {
                setMentionOpen(false);
              }
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;

              if (mentionOpen) {
                if (handleMentionKeyDown(e)) return;
              }

              if (slashOpen) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  if (flatSlashItems.length > 0) {
                    setSlashActiveIndex((idx) => (idx + 1) % flatSlashItems.length);
                  }
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  if (flatSlashItems.length > 0) {
                    setSlashActiveIndex(
                      (idx) => (idx - 1 + flatSlashItems.length) % flatSlashItems.length
                    );
                  }
                  return;
                }
                if ((e.key === "Enter" && !e.shiftKey) || (e.key === "Tab" && !e.ctrlKey && !e.metaKey && !e.altKey)) {
                  if (flatSlashItems.length > 0) {
                    e.preventDefault();
                    const chosen = flatSlashItems[slashActiveIndex] ?? flatSlashItems[0];
                    if (chosen) handleSelectSlashItem(chosen);
                    return;
                  }
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setSlashDismissed(true);
                  return;
                }
              }

              const isSendShortcut =
                aiSendShortcut === "ctrl_enter"
                  ? (e.ctrlKey || e.metaKey) && e.key === "Enter"
                  : e.key === "Enter" && !e.shiftKey;

              if (isSendShortcut) {
                e.preventDefault();
                handleSend();
              } else if (e.key === "Escape") {
                setMentionOpen(false);
                setAddMenuOpen(false);
                setModelPickerOpen(false);
              }
            }}
            placeholder={composerPlaceholderText}
            className="w-full px-3.5 pt-2.5 pb-1.5 min-h-[54px] max-h-[160px] bg-transparent border-0 text-body-sm leading-[20px] resize-none overflow-y-auto focus:outline-none focus:ring-0 text-light-on-surface dark:text-dark-on-surface placeholder:text-light-on-surface-variant/75 dark:placeholder:text-dark-on-surface-variant/75"
          />

          {/* Bottom Action Bar Inside Floating Card */}
          <div className="px-2 pb-2 pt-1 flex items-center justify-between gap-1.5">
            {/* Left: + (Add Local Context) | @ (Mention) | Vault Search | Deep Thinking */}
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                disabled={pickingLocal}
                onClick={() => {
                  setMentionOpen(false);
                  setModelPickerOpen(false);
                  setAddMenuOpen((o) => !o);
                }}
                title={t("ai.addContextTooltip")}
                aria-label={t("ai.addContextAria")}
                className={`w-[26px] h-7 rounded-lg flex items-center justify-center transition-colors shrink-0 ${
                  addMenuOpen
                    ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                    : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface"
                }`}
              >
                {pickingLocal ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Plus className="w-4 h-4" />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  setModelPickerOpen(false);
                  if (mentionOpen) {
                    setMentionOpen(false);
                  } else {
                    openMentionPicker("all", "button");
                  }
                }}
                title={t("ai.mentionTooltip")}
                aria-label={t("ai.mentionAria")}
                className={`w-[26px] h-7 rounded-lg flex items-center justify-center transition-colors shrink-0 ${
                  mentionOpen
                    ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                    : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface"
                }`}
              >
                <AtSign className="w-3.5 h-3.5" />
              </button>

              <button
                type="button"
                onClick={() => setForceVaultSearch(!forceVaultSearch)}
                title={
                  forceVaultSearch
                    ? t("ai.vaultSearchOnTip")
                    : t("ai.vaultSearchOffTip")
                }
                aria-label={t("ai.vaultSearchLabel")}
                aria-pressed={forceVaultSearch}
                className={`h-7 ${
                  compactComposerLabels ? "px-1.5" : "px-2"
                } rounded-lg text-[11px] font-medium inline-flex items-center gap-1 transition-colors shrink-0 whitespace-nowrap border ${
                  forceVaultSearch
                    ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary border-office-blue/20 dark:border-dark-primary/30"
                    : "border-transparent text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface"
                }`}
              >
                <Database className="w-3 h-3 shrink-0" />
                {!compactComposerLabels && <span>{vaultBtnLabel}</span>}
              </button>

              <button
                type="button"
                onClick={() =>
                  updateChatSettings({ enableThinking: !chatSettings.enableThinking })
                }
                title={
                  chatSettings.enableThinking
                    ? t("ai.deepThinkingOn")
                    : t("ai.deepThinkingOff")
                }
                aria-label={t("ai.deepThinkingAria")}
                aria-pressed={chatSettings.enableThinking}
                className={`h-7 ${
                  compactComposerLabels ? "px-1.5" : "px-2"
                } rounded-lg text-[11px] font-medium inline-flex items-center gap-1 transition-colors shrink-0 whitespace-nowrap border ${
                  chatSettings.enableThinking
                    ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary border-office-blue/20 dark:border-dark-primary/30"
                    : "border-transparent text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface"
                }`}
              >
                {isMobile ? (
                  <MessageSquare className="w-3 h-3 shrink-0" />
                ) : (
                  <Sparkles className="w-3 h-3 shrink-0" />
                )}
                {!compactComposerLabels && <span>{thinkBtnLabel}</span>}
              </button>
            </div>

            {/* Right: Custom Borderless Ghost Model Selector Popover | Primary Send / Stop */}
            <div className="flex items-center justify-end gap-1 min-w-0 flex-1">
              <div className="relative min-w-0 max-w-full">
                <button
                  type="button"
                  aria-label={t("ai.selectModelAria")}
                  aria-haspopup="listbox"
                  aria-expanded={modelPickerOpen}
                  title={
                    currentModelOption
                      ? `${currentModelOption.providerName} · ${currentModelOption.modelId}`
                      : t("ai.selectModelAria")
                  }
                  onClick={() => {
                    setMentionOpen(false);
                    setAddMenuOpen(false);
                    setModelPickerOpen((o) => !o);
                  }}
                  className={`h-7 px-1.5 rounded-lg text-[11px] inline-flex items-center gap-0.5 max-w-[136px] min-w-0 w-full transition-colors ${
                    modelPickerOpen
                      ? "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface"
                      : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  }`}
                >
                  <span className="truncate min-w-0">
                    {currentModelOption?.modelId || t("ai.selectModel")}
                  </span>
                  {currentModelOption &&
                    (currentModelOption.mode === "cli" ||
                      currentModelOption.protocol.startsWith("cli_")) && (
                      <span className="px-1 py-0.5 rounded text-[9px] leading-none font-mono bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary whitespace-nowrap shrink-0">
                        {t("ai.modelBadgeCli")}
                      </span>
                    )}
                  {currentModelOption && currentModelOption.mode === "local" && (
                    <span className="px-1 py-0.5 rounded text-[9px] leading-none font-medium bg-light-surface-container-high dark:bg-dark-surface-container-high text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                      {t("ai.modelBadgeLocal")}
                    </span>
                  )}
                  <ChevronDown
                    className={`w-3 h-3 shrink-0 opacity-70 transition-transform ${
                      modelPickerOpen ? "rotate-180" : ""
                    }`}
                  />
                </button>

                {modelPickerOpen && (
                  <div
                    role="listbox"
                    aria-label={t("ai.modelListAria")}
                    style={{ backgroundColor: "var(--uo-bg-surface)" }}
                    className="absolute bottom-full right-0 mb-2 w-60 rounded-xl border border-light-outline-variant dark:border-dark-outline-variant bg-[var(--uo-bg-surface)] shadow-xl p-1.5 z-40 max-h-64 overflow-y-auto flex flex-col gap-1 animate-fade-slide"
                  >
                    {groupedModels.length === 0 ? (
                      <div className="p-2.5 text-center flex flex-col items-center gap-2">
                        <span className="text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant">
                          {t("ai.noConfiguredModel")}
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setModelPickerOpen(false);
                            handleOpenSettingsFromAi();
                          }}
                          className="h-6 px-2.5 rounded-md bg-office-blue text-white text-[11px] font-medium hover:bg-office-blue-soft transition-colors whitespace-nowrap shrink-0"
                        >
                          {t("ai.goConfigModel")}
                        </button>
                      </div>
                    ) : (
                      groupedModels.map((group) => (
                        <div key={group.providerId} className="flex flex-col gap-0.5">
                          <div className="px-2 pt-1 pb-0.5 flex items-center justify-between gap-2">
                            <span className="text-[10.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
                              {group.providerName}
                            </span>
                            {group.isCli ? (
                              <span className="px-1.5 py-0.5 rounded text-[9.5px] leading-none font-mono bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary whitespace-nowrap shrink-0">
                                {t("ai.modelBadgeCli")}
                              </span>
                            ) : group.mode === "local" ? (
                              <span className="px-1.5 py-0.5 rounded text-[9.5px] leading-none font-medium bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap shrink-0">
                                {t("ai.modelBadgeLocal")}
                              </span>
                            ) : null}
                          </div>
                          {group.items.map((m) => {
                            const isSelected = m.value === currentModelOption?.value;
                            const isCliItem = m.mode === "cli" || m.protocol.startsWith("cli_");
                            return (
                              <button
                                key={m.value}
                                type="button"
                                role="option"
                                aria-selected={isSelected}
                                onClick={() => {
                                  setSelectedModelValue(m.value);
                                  setModelPickerOpen(false);
                                  inputRef.current?.focus();
                                }}
                                className={`w-full px-2 py-1.5 rounded-lg text-left text-[12px] flex items-center justify-between gap-2 transition-colors ${
                                  isSelected
                                    ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium"
                                    : "text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-low dark:hover:bg-dark-surface-container-low"
                                }`}
                              >
                                <span className="truncate min-w-0">{m.modelId}</span>
                                <span className="flex items-center gap-1 shrink-0">
                                  {m.mode === "cloud" && !isCliItem && !m.hasApiKey && (
                                    <span className="px-1.5 py-0.5 rounded text-[9.5px] font-mono bg-light-surface-container dark:bg-dark-surface-container text-light-outline dark:text-dark-outline whitespace-nowrap shrink-0">
                                      {t("ai.noKeyShort")}
                                    </span>
                                  )}
                                  {isSelected && (
                                    <Check className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0" />
                                  )}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      ))
                    )}
                  </div>
                )}
              </div>

              {isStreaming ? (
                <button
                  type="button"
                  onClick={() => agentRuntime.abort()}
                  aria-label={t("ai.stopGenerating")}
                  title={t("ai.stopGenerating")}
                  className="w-7 h-7 rounded-lg bg-light-error text-white flex items-center justify-center hover:opacity-90 shrink-0 transition-opacity"
                >
                  <Square className="w-3 h-3 fill-current" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handleSend}
                  disabled={!draftPrompt.trim()}
                  aria-label={t("ai.send")}
                  title={sendShortcutLabel}
                  className={
                    isMobile
                      ? "w-7 h-7 rounded-lg bg-office-blue text-white flex items-center justify-center hover:opacity-90 disabled:opacity-35 shrink-0 transition-all"
                      : "w-7 h-7 rounded-lg bg-office-blue text-white flex items-center justify-center shadow-[0_1px_3px_rgba(37,99,235,0.3)] hover:bg-office-blue-soft disabled:opacity-35 disabled:shadow-none shrink-0 transition-all"
                  }
                >
                  <ArrowUp className="w-4 h-4" />
                </button>
              )}
            </div>
          </div>
        </div>
      </div>
    </aside>
  );
}
