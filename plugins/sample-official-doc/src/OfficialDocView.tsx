import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import type { PluginViewProps } from "@uoffice/plugin-sdk";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  CircleAlert,
  Clock3,
  Copy,
  Ellipsis,
  Feather,
  FilePlus2,
  FileText,
  FileUp,
  LoaderCircle,
  Maximize2,
  MessageSquare,
  Minimize2,
  NotebookPen,
  PanelRightClose,
  PanelRightOpen,
  Paperclip,
  Redo2,
  RefreshCw,
  ScanText,
  SlidersHorizontal,
  Sparkles,
  Stamp,
  Trash2,
  Undo2,
  Wand2,
} from "lucide-react";
import {
  COMPOSE_LENGTH_OPTIONS,
  DOC_KIND_GUIDES,
} from "./ai/docGuide";
import { findPlaceholdersInText, type PlaceholderOccurrence } from "./ai/textDiff";
import {
  buildComposePrompt,
  buildFollowUpPrompt,
  buildRewritePrompt,
  buildSummaryPrompt,
  buildTitlesPrompt,
  cleanContinueOutput,
  cleanDraftOutput,
  cleanRewriteOutput,
  parseTitleCandidates,
  resolveParagraphRangeAtCaret,
  stripAiWrapping,
} from "./ai/writingAssist";
import { AiWritePanel } from "./components/AiWritePanel";
import { Landscape } from "./components/Landscape";
import { ProofreadPanel } from "./components/ProofreadPanel";
import { RedHeaderForm } from "./components/RedHeaderForm";
import {
  importDocumentFromHandle,
  importDocumentViaPicker,
  parseDocxBytes,
  parseTextFileBytes,
  parseTextFileContent,
} from "./docxImport";
import { exportOfficialDocumentToDocx } from "./exportDocx";
import { useOfficialDocI18n } from "./i18n";
import {
  mergeAndFilterIssues,
  resolveBodyHighlightSegments,
  runAiDeepProofread,
  runLocalProofread,
} from "./proofread";
import { officialDocStore } from "./store";
import {
  OFFICIAL_DOC_KINDS,
  countBodyCharacters,
  type AiProofreadProgress,
  type AiRewriteActionId,
  type ComposeLengthKey,
  type OfficialDocKind,
  type OfficialDocMeta,
  type ParsedImportedDocument,
  type ProofreadIssue,
  type ProofreadPresetId,
  type TextRange,
} from "./types";

type HomeMode = "draft" | "proofread";
type PanelTab = "write" | "proofread";

interface CandidateRevision {
  id: number;
  draftId: string;
  action: AiRewriteActionId;
  note: string;
  sourceRange: TextRange;
  range: TextRange;
  original: string;
  output: string;
  isContinue: boolean;
}

interface NativeFileDragPayload {
  kind: "enter" | "over" | "drop" | "leave";
  paths: string[];
  x: number;
  y: number;
}

interface FloatAnchor {
  left: number;
  top: number;
}

const ACTION_LABELS_ZH: Record<AiRewriteActionId, string> = {
  polish: "润色",
  rewrite: "重写",
  revise: "修改",
  expand: "扩写",
  shorten: "缩写",
  continue: "续写",
};

const ACTION_LABELS_EN: Record<AiRewriteActionId, string> = {
  polish: "Polish",
  rewrite: "Rewrite",
  revise: "Revision",
  expand: "Expansion",
  shorten: "Shortening",
  continue: "Continuation",
};

function extractErrorMessage(err: unknown): string {
  if (!err) return "未知错误";
  if (typeof err === "string") return err;
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "object") {
    const obj = err as { detail?: string; message?: string; error?: string };
    if (typeof obj.detail === "string" && obj.detail.trim()) return obj.detail.trim();
    if (typeof obj.message === "string" && obj.message.trim()) return obj.message.trim();
    if (typeof obj.error === "string" && obj.error.trim()) return obj.error.trim();
  }
  return String(err);
}

function isNativeFileDragPayload(raw: unknown): raw is NativeFileDragPayload {
  if (!raw || typeof raw !== "object") return false;
  const obj = raw as Record<string, unknown>;
  return (
    (obj.kind === "enter" ||
      obj.kind === "over" ||
      obj.kind === "drop" ||
      obj.kind === "leave") &&
    Array.isArray(obj.paths) &&
    typeof obj.x === "number" &&
    typeof obj.y === "number"
  );
}

function getFileExtension(pathOrName: string): string {
  const clean = pathOrName.split(/[\\/]/).pop() ?? pathOrName;
  const dot = clean.lastIndexOf(".");
  return dot > 0 ? clean.slice(dot + 1).toLowerCase() : "";
}

function buildSelectionPreview(text: string, range: TextRange | null): string {
  if (!range || range.end <= range.start) return "";
  const raw = text.slice(range.start, range.end).replace(/\s+/g, " ").trim();
  if (!raw) return "";
  return raw.length > 64 ? `${raw.slice(0, 64)}…` : raw;
}

// Keep lightweight home composer & proofread config across view tab switches
const homeUiCache: {
  mode: HomeMode;
  kind: OfficialDocKind;
  length: ComposeLengthKey;
  input: string;
  reference: string;
  panelTab: PanelTab;
  proofreadPreset: ProofreadPresetId;
  consistencyCheck: boolean;
} = {
  mode: "draft",
  kind: "通知",
  length: "medium",
  input: "",
  reference: "",
  panelTab: "proofread",
  proofreadPreset: "strict",
  consistencyCheck: false,
};

export const OfficialDocView: React.FC<PluginViewProps> = ({
  ctx,
  layoutMode,
  openedFile,
}) => {
  const isMobile = layoutMode === "mobile";
  const { locale, isEn, t, kindLabel } = useOfficialDocI18n(ctx);
  const tr = useCallback((zh: string, en: string) => (isEn ? en : zh), [isEn]);

  const state = useSyncExternalStore(
    officialDocStore.subscribe,
    officialDocStore.getSnapshot
  );

  const activeDraft = state.activeDraft;

  // Home state
  const [homeMode, setHomeMode] = useState<HomeMode>(homeUiCache.mode);
  const [homeKind, setHomeKind] = useState<OfficialDocKind>(homeUiCache.kind);
  const [homeLength, setHomeLength] = useState<ComposeLengthKey>(homeUiCache.length);
  const [homeInput, setHomeInput] = useState<string>(homeUiCache.input);
  const [homeReference, setHomeReference] = useState<string>(homeUiCache.reference);
  const [homeRefOpen, setHomeRefOpen] = useState<boolean>(
    Boolean(homeUiCache.reference.trim())
  );

  // Editor state
  const [panelTab, setPanelTab] = useState<PanelTab>(homeUiCache.panelTab);
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [redHeaderFormOpen, setRedHeaderFormOpen] = useState(false);
  const [openMenuId, setOpenMenuId] = useState<string>("");
  const [selection, setSelection] = useState<TextRange | null>(null);
  const [caretPos, setCaretPos] = useState<number>(0);
  const [preferParagraphScope, setPreferParagraphScope] = useState<boolean>(false);
  const [floatAnchor, setFloatAnchor] = useState<FloatAnchor | null>(null);
  const [polishingRange, setPolishingRange] = useState<TextRange | null>(null);
  const [flashRange, setFlashRange] = useState<TextRange | null>(null);

  // AI Writing state
  const [writeAction, setWriteAction] = useState<AiRewriteActionId>("polish");
  const [writeNote, setWriteNote] = useState("");
  const [writeBusy, setWriteBusy] = useState(false);
  const [followUpBusy, setFollowUpBusy] = useState(false);
  const [toolBusy, setToolBusy] = useState<"titles" | "summary" | null>(null);
  const [streamingText, setStreamingText] = useState("");
  const [candidate, setCandidate] = useState<CandidateRevision | null>(null);
  const [titleCandidates, setTitleCandidates] = useState<string[]>([]);
  const [summaryText, setSummaryText] = useState<string | null>(null);

  // AI Proofread & Export/Import state
  const [proofreadPreset, setProofreadPreset] = useState<ProofreadPresetId>(
    homeUiCache.proofreadPreset
  );
  const [consistencyCheck, setConsistencyCheck] = useState<boolean>(
    homeUiCache.consistencyCheck
  );
  const [aiProofreadBusy, setAiProofreadBusy] = useState(false);
  const [aiProofreadProgress, setAiProofreadProgress] =
    useState<AiProofreadProgress | null>(null);
  const [lastRejectedCount, setLastRejectedCount] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);

  // Refs
  const rootRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const writeAbortRef = useRef<AbortController | null>(null);
  const proofreadAbortRef = useRef<AbortController | null>(null);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handledOpenedFileIdRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const privacyPromptInFlightRef = useRef(false);
  const userStoppedProofreadRef = useRef(false);
  const programmaticLocateRef = useRef(false);
  const bodyDragActiveRef = useRef(false);
  const candidateIdSeqRef = useRef(0);
  const busyRef = useRef(false);

  const anyWriteBusy = writeBusy || followUpBusy || toolBusy !== null;
  busyRef.current = anyWriteBusy || aiProofreadBusy;

  useLayoutEffect(() => {
    homeUiCache.mode = homeMode;
    homeUiCache.kind = homeKind;
    homeUiCache.length = homeLength;
    homeUiCache.input = homeInput;
    homeUiCache.reference = homeReference;
    homeUiCache.panelTab = panelTab;
    homeUiCache.proofreadPreset = proofreadPreset;
    homeUiCache.consistencyCheck = consistencyCheck;
  }, [
    homeMode,
    homeKind,
    homeLength,
    homeInput,
    homeReference,
    panelTab,
    proofreadPreset,
    consistencyCheck,
  ]);

  const triggerBodyFlash = useCallback((range: TextRange | null) => {
    if (flashTimerRef.current) {
      clearTimeout(flashTimerRef.current);
      flashTimerRef.current = null;
    }
    if (!range || range.end <= range.start) {
      setFlashRange(null);
      return;
    }
    setFlashRange(range);
    flashTimerRef.current = setTimeout(() => {
      flashTimerRef.current = null;
      if (mountedRef.current) {
        setFlashRange(null);
      }
    }, 2400);
  }, []);

  // Initialize store & lifecycle cleanup
  useEffect(() => {
    mountedRef.current = true;
    void officialDocStore.init(ctx);
    if (officialDocStore.consumeOpenProofreadTab()) {
      setPanelTab("proofread");
      setPanelCollapsed(false);
    }

    const handlePageHide = () => {
      void officialDocStore.flush();
    };
    const handleOutsideClick = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target?.closest?.(".od-menu")) {
        setOpenMenuId("");
      }
      if (!target?.closest?.(".od-float-bar") && target !== bodyRef.current) {
        setFloatAnchor(null);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpenMenuId("");
        setFloatAnchor(null);
      }
    };
    const handleResize = () => {
      setFloatAnchor(null);
    };
    const handleWindowMouseUp = (e: MouseEvent) => {
      if (!bodyDragActiveRef.current) return;
      bodyDragActiveRef.current = false;
      const el = bodyRef.current;
      const draft = officialDocStore.getSnapshot().activeDraft;
      if (!el || !draft || isMobile || busyRef.current) return;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      if (end > start && draft.text.slice(start, end).trim()) {
        const barWidth = isEn ? 385 : 316;
        const left = Math.max(
          10,
          Math.min(e.clientX - barWidth / 2, window.innerWidth - barWidth - 10)
        );
        const top =
          e.clientY - 46 > 12
            ? e.clientY - 46
            : Math.min(e.clientY + 14, window.innerHeight - 44);
        setFloatAnchor({ left, top });
      } else {
        setFloatAnchor(null);
      }
    };

    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("resize", handleResize);
    window.addEventListener("mouseup", handleWindowMouseUp);
    document.addEventListener("pointerdown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);

    const proofreadEvt = ctx.events.on("official-doc:open-proofread", () => {
      officialDocStore.consumeOpenProofreadTab();
      setPanelTab("proofread");
      setPanelCollapsed(false);
    });

    return () => {
      mountedRef.current = false;
      if (flashTimerRef.current) {
        clearTimeout(flashTimerRef.current);
        flashTimerRef.current = null;
      }
      userStoppedProofreadRef.current = false;
      writeAbortRef.current?.abort();
      proofreadAbortRef.current?.abort();
      writeAbortRef.current = null;
      proofreadAbortRef.current = null;
      proofreadEvt.dispose();
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("mouseup", handleWindowMouseUp);
      document.removeEventListener("pointerdown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
      void officialDocStore.flush();
    };
  }, [ctx, isEn, isMobile]);

  // Reset transient editor UI when switching active draft
  useEffect(() => {
    userStoppedProofreadRef.current = false;
    writeAbortRef.current?.abort();
    proofreadAbortRef.current?.abort();
    writeAbortRef.current = null;
    proofreadAbortRef.current = null;
    if (flashTimerRef.current) {
      clearTimeout(flashTimerRef.current);
      flashTimerRef.current = null;
    }
    setWriteBusy(false);
    setFollowUpBusy(false);
    setToolBusy(null);
    setWriteNote("");
    setWriteAction("polish");
    setPreferParagraphScope(false);
    setAiProofreadBusy(false);
    setAiProofreadProgress(null);
    setLastRejectedCount(0);
    setStreamingText("");
    setCandidate(null);
    setTitleCandidates([]);
    setSummaryText(null);
    setSelection(null);
    setCaretPos(0);
    setFloatAnchor(null);
    setPolishingRange(null);
    setFlashRange(null);
    setOpenMenuId("");
    setRedHeaderFormOpen(false);
  }, [activeDraft?.id]);

  // Auto-resize title textarea
  useLayoutEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    const resize = () => {
      el.style.height = "auto";
      el.style.height = `${el.scrollHeight}px`;
    };
    resize();
    const observer = new ResizeObserver(resize);
    if (el.parentElement) observer.observe(el.parentElement);
    return () => {
      observer.disconnect();
      el.style.height = "";
    };
  }, [activeDraft?.title, activeDraft?.id, activeDraft?.meta.redHeaderEnabled]);

  // Keep mirror scrollTop synced with textarea
  useLayoutEffect(() => {
    if (mirrorRef.current && bodyRef.current) {
      mirrorRef.current.scrollTop = bodyRef.current.scrollTop;
    }
  }, [panelTab, activeDraft?.text, selection, polishingRange, flashRange]);

  const applyImportedDocument = useCallback(
    (parsed: ParsedImportedDocument) => {
      const created = officialDocStore.createDraft({
        title: parsed.title,
        text: parsed.text,
        kind: parsed.kind,
        meta: parsed.meta,
        open: true,
      });
      setPanelTab("proofread");
      setPanelCollapsed(false);
      ctx.ui.toast(
        t("toast.importSuccess", { title: created.title || parsed.sourceFileName }),
        "success"
      );
    },
    [ctx, t]
  );

  // Handle host fileHandlers openedFile (.docx)
  useEffect(() => {
    if (!openedFile || handledOpenedFileIdRef.current === openedFile.handleId) {
      return;
    }
    handledOpenedFileIdRef.current = openedFile.handleId;
    void (async () => {
      try {
        await officialDocStore.init(ctx);
        const parsed = await importDocumentFromHandle(ctx, openedFile);
        if (!mountedRef.current) return;
        applyImportedDocument(parsed);
      } catch (err) {
        ctx.ui.toast(
          t("toast.importFailed", { message: extractErrorMessage(err) }),
          "error"
        );
      }
    })();
  }, [openedFile, ctx, applyImportedDocument, t]);

  // Subscribe to Tauri native OS file drag-and-drop events
  useEffect(() => {
    const sub = ctx.events.on("host:native-file-drag", (rawPayload) => {
      if (!isNativeFileDragPayload(rawPayload)) return;
      const { kind, paths, x, y } = rawPayload;
      if (kind === "leave") {
        setIsDragOver(false);
        return;
      }

      const rect = rootRef.current?.getBoundingClientRect();
      const inside = Boolean(
        rect && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom
      );
      if (!inside) {
        setIsDragOver(false);
        return;
      }

      const supportedPaths = paths.filter((p) => {
        const ext = getFileExtension(p);
        return ext === "txt" || ext === "md" || ext === "docx";
      });

      if (kind === "enter" || kind === "over") {
        setIsDragOver(supportedPaths.length > 0);
        return;
      }

      setIsDragOver(false);
      if (supportedPaths.length === 0) return;

      const targetPath = supportedPaths[0];
      const ext = getFileExtension(targetPath);

      if (ext === "docx") {
        ctx.ui.toast(
          tr(
            "桌面端请点击「导入文稿」按钮选择 .docx 文件（支持直接拖入 .txt / .md 文本）",
            'Please click "Import Document" to open .docx files on desktop (.txt / .md support direct drop).'
          ),
          "info"
        );
        return;
      }

      if (!ctx.files.readDroppedTextFile) {
        ctx.ui.toast(
          tr(
            "当前宿主版本不支持读取拖入文本文件，请点击「导入文稿」",
            "Direct file drop is unavailable; use Import Document."
          ),
          "warning"
        );
        return;
      }

      void (async () => {
        try {
          const fileData = await ctx.files.readDroppedTextFile!(targetPath, {
            extensions: [".txt", ".md"],
          });
          if (!mountedRef.current) return;
          const parsed = parseTextFileContent(fileData.content, fileData.name);
          applyImportedDocument(parsed);
        } catch (err) {
          ctx.ui.toast(
            t("toast.importFailed", { message: extractErrorMessage(err) }),
            "error"
          );
        }
      })();
    });

    return () => sub.dispose();
  }, [ctx, applyImportedDocument, t, tr]);

  // Keyboard shortcuts scoped to official-doc editor (never hijack AI Copilot or right-panel inputs)
  useEffect(() => {
    if (!activeDraft) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.altKey) return;
      const root = rootRef.current;
      const targetEl = e.target instanceof Element ? e.target : null;
      const isDocumentFocus =
        !targetEl ||
        targetEl === document.body ||
        targetEl === document.documentElement;
      if (!root) return;
      if (!isDocumentFocus && !root.contains(targetEl)) return;
      if (isDocumentFocus && document.querySelector('[role="dialog"]')) return;

      const key = e.key.toLowerCase();
      if (key === "s") {
        e.preventDefault();
        void officialDocStore.flush().then(() => {
          if (officialDocStore.getSnapshot().saveStatus !== "error") {
            ctx.ui.toast(t("toast.saved"), "success");
          }
        });
        return;
      }

      if (targetEl?.closest(".od-panel")) return;
      if (busyRef.current) return;

      if (key === "z" && !e.shiftKey) {
        if (officialDocStore.getSnapshot().canUndo) {
          e.preventDefault();
          officialDocStore.undo();
          setSelection(null);
          setCandidate(null);
          setFloatAnchor(null);
          triggerBodyFlash(null);
        }
        return;
      }
      if ((key === "z" && e.shiftKey) || key === "y") {
        if (officialDocStore.getSnapshot().canRedo) {
          e.preventDefault();
          officialDocStore.redo();
          setSelection(null);
          setCandidate(null);
          setFloatAnchor(null);
          triggerBodyFlash(null);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeDraft?.id, ctx, t]);

  // Dual-engine proofread computation
  const localIssues = useMemo(
    () => (activeDraft ? runLocalProofread(activeDraft, locale) : []),
    [activeDraft, locale]
  );

  const visibleIssues = useMemo(
    () =>
      activeDraft
        ? mergeAndFilterIssues(
            localIssues,
            activeDraft.aiIssues,
            activeDraft.ignoredFingerprints
          )
        : [],
    [activeDraft, localIssues]
  );

  const placeholders = useMemo<PlaceholderOccurrence[]>(
    () => (activeDraft ? findPlaceholdersInText(activeDraft.text) : []),
    [activeDraft?.text]
  );

  const localIssueCount = useMemo(
    () => visibleIssues.filter((i) => i.source === "local").length,
    [visibleIssues]
  );
  const aiIssueCount = useMemo(
    () => visibleIssues.filter((i) => i.source === "ai").length,
    [visibleIssues]
  );

  // Active paragraph range at caret
  const paragraphRange = useMemo(
    () =>
      activeDraft
        ? resolveParagraphRangeAtCaret(activeDraft.text, caretPos)
        : null,
    [activeDraft?.text, caretPos]
  );

  const effectiveWriteScope = useMemo<{
    kind: "selection" | "paragraph" | "full";
    range: TextRange;
  }>(() => {
    const bodyLen = activeDraft?.text.length ?? 0;
    if (selection && selection.end > selection.start && selection.end <= bodyLen) {
      return { kind: "selection", range: selection };
    }
    if (preferParagraphScope && paragraphRange && paragraphRange.end <= bodyLen) {
      return { kind: "paragraph", range: paragraphRange };
    }
    return { kind: "full", range: { start: 0, end: bodyLen } };
  }, [activeDraft?.text.length, selection, preferParagraphScope, paragraphRange]);

  const effectiveScopeCharCount = useMemo(() => {
    if (!activeDraft) return 0;
    return countBodyCharacters(
      activeDraft.text.slice(
        effectiveWriteScope.range.start,
        effectiveWriteScope.range.end
      )
    );
  }, [activeDraft?.text, effectiveWriteScope]);

  // Mirror highlight segments (overlap-safe, with polishing shimmer + accepted flash!)
  const highlightSegments = useMemo(() => {
    if (!activeDraft) return [];
    const issuesForMirror = panelTab === "proofread" ? visibleIssues : [];
    const selForMirror =
      panelTab === "write" && effectiveWriteScope.kind !== "full"
        ? effectiveWriteScope.range
        : null;
    return resolveBodyHighlightSegments(
      activeDraft.text,
      issuesForMirror,
      selForMirror,
      polishingRange,
      flashRange
    );
  }, [
    activeDraft?.text,
    panelTab,
    visibleIssues,
    effectiveWriteScope,
    polishingRange,
    flashRange,
  ]);

  // One-time privacy confirmation before first AI invocation (re-entrancy guarded)
  const ensurePrivacyConfirmed = useCallback(async (): Promise<boolean> => {
    if (officialDocStore.getSnapshot().privacyAcknowledged) {
      return true;
    }
    if (privacyPromptInFlightRef.current) {
      return false;
    }
    privacyPromptInFlightRef.current = true;
    try {
      const ok = await ctx.ui.confirm({
        title: tr("使用宿主 AI 模型？", "Use host AI model?"),
        description: tr(
          "仅在你主动点击 AI 起草、润色或深度校对时，才会将相关正文发送给当前配置的模型（可能为远程服务）。请勿提交涉密材料。确认后本次及后续不再重复弹窗。",
          "Text is sent to your configured model only when you trigger AI Draft, Rewrite, or Deep Proofread. Do not submit confidential material. You will not be asked again."
        ),
      });
      if (ok) {
        officialDocStore.acknowledgePrivacy();
      }
      return ok;
    } finally {
      privacyPromptInFlightRef.current = false;
    }
  }, [ctx, tr]);

  const assertRealModelOutput = useCallback(
    (modelLabel?: string) => {
      if (/离线演示/.test(modelLabel ?? "")) {
        throw new Error(
          tr(
            "请先在「系统设置 → AI 模型配置」启用真实模型，已拦截离线演示文案。",
            "Please configure a real AI model in Settings first; offline demo text was discarded."
          )
        );
      }
    },
    [tr]
  );

  // Home: AI Draft from key points (with doc-kind skeleton, length tier & optional reference)
  const handleHomeAiDraft = async () => {
    const prompt = homeInput.trim();
    if (!prompt || anyWriteBusy) return;
    if (!ctx.ai.inlineGenerate) {
      ctx.ui.toast(t("ai.unavailable"), "warning");
      return;
    }
    if (!(await ensurePrivacyConfirmed())) return;
    if (!mountedRef.current || officialDocStore.getSnapshot().activeDraftId !== null) {
      return;
    }

    const controller = new AbortController();
    writeAbortRef.current = controller;
    setWriteBusy(true);
    setStreamingText("");

    try {
      const built = buildComposePrompt({
        kind: homeKind,
        topic: prompt,
        length: homeLength,
        reference: homeReference,
      });

      const result = await ctx.ai.inlineGenerate({
        kind: "text",
        content: built.content,
        instruction: built.instruction,
        signal: controller.signal,
        onDelta: (_delta, full) => {
          if (
            mountedRef.current &&
            writeAbortRef.current === controller &&
            !controller.signal.aborted
          ) {
            setStreamingText(cleanDraftOutput(full));
          }
        },
      });

      if (
        controller.signal.aborted ||
        result.aborted ||
        !mountedRef.current ||
        writeAbortRef.current !== controller ||
        officialDocStore.getSnapshot().activeDraftId !== null
      ) {
        return;
      }
      assertRealModelOutput(result.modelLabel);

      const cleaned = cleanDraftOutput(result.text);
      if (!cleaned) {
        throw new Error(t("ai.emptyResult"));
      }

      const lines = cleaned.split(/\r?\n/);
      const firstLine = lines[0]?.trim() ?? "";
      const rest = lines.slice(1).join("\n").trim();
      const title = rest ? firstLine.replace(/^#+\s*/, "") : "";
      const body = rest || cleaned;

      officialDocStore.createDraft({
        title,
        text: body,
        kind: homeKind,
        open: true,
      });
      setHomeInput("");
      setHomeReference("");
      setHomeRefOpen(false);
      setPanelTab("proofread");
      setPanelCollapsed(false);
    } catch (err) {
      if (!controller.signal.aborted && writeAbortRef.current === controller) {
        ctx.ui.toast(extractErrorMessage(err), "error");
      }
    } finally {
      if (writeAbortRef.current === controller) {
        writeAbortRef.current = null;
        if (mountedRef.current) {
          setWriteBusy(false);
          setStreamingText("");
        }
      }
    }
  };

  // Editor: AI Rewrite / Polish / Expand / Shorten / Continue (context-aware + shimmer)
  const handleEditorAiWrite = async (
    overrideAction?: AiRewriteActionId,
    overrideRange?: TextRange,
    overrideNote?: string
  ) => {
    if (!activeDraft || anyWriteBusy || aiProofreadBusy) return;
    const actionToRun = overrideAction ?? writeAction;
    const noteToUse = overrideNote ?? writeNote;
    const range: TextRange = overrideRange ?? effectiveWriteScope.range;
    const source = activeDraft.text.slice(range.start, range.end).trim();

    if (!source) {
      ctx.ui.toast(t("error.emptyContent"), "warning");
      return;
    }
    if (actionToRun === "revise" && !noteToUse.trim()) {
      ctx.ui.toast(
        tr("请先输入修改要求或点击上方风格胶囊。", "Enter revision instructions or select a preset chip."),
        "info"
      );
      return;
    }
    if (!ctx.ai.inlineGenerate) {
      ctx.ui.toast(t("ai.unavailable"), "warning");
      return;
    }
    const baseDraftId = activeDraft.id;
    const baseTextSnapshot = activeDraft.text;
    if (!(await ensurePrivacyConfirmed())) return;
    if (
      !mountedRef.current ||
      officialDocStore.getSnapshot().activeDraftId !== baseDraftId ||
      officialDocStore.getSnapshot().activeDraft?.text !== baseTextSnapshot
    ) {
      return;
    }

    const controller = new AbortController();
    writeAbortRef.current = controller;
    const isContinue = actionToRun === "continue";
    const originalSlice = baseTextSnapshot.slice(range.start, range.end);

    setFloatAnchor(null);
    setWriteBusy(true);
    setStreamingText("");
    setCandidate(null);
    if (!isContinue) {
      setPolishingRange(range);
    }

    try {
      const built = buildRewritePrompt({
        action: actionToRun,
        draft: activeDraft,
        range,
        instruction: noteToUse,
      });

      const result = await ctx.ai.inlineGenerate({
        kind: "text",
        docTitle: activeDraft.title,
        content: built.content,
        instruction: built.instruction,
        signal: controller.signal,
        onDelta: (_delta, full) => {
          if (
            mountedRef.current &&
            writeAbortRef.current === controller &&
            !controller.signal.aborted
          ) {
            setStreamingText(stripAiWrapping(full));
          }
        },
      });

      if (
        controller.signal.aborted ||
        result.aborted ||
        !mountedRef.current ||
        writeAbortRef.current !== controller ||
        officialDocStore.getSnapshot().activeDraftId !== baseDraftId
      ) {
        return;
      }
      assertRealModelOutput(result.modelLabel);

      const cleaned = isContinue
        ? cleanContinueOutput(result.text, baseTextSnapshot.slice(0, range.end))
        : cleanRewriteOutput(actionToRun, result.text, originalSlice);

      if (!cleaned) {
        throw new Error(t("ai.emptyResult"));
      }

      if (!isContinue && cleaned === originalSlice) {
        ctx.ui.toast(
          tr("AI 认为该段表述已较规范，未作改动。", "AI found no changes needed for this passage."),
          "info"
        );
        return;
      }

      const targetRange: TextRange = isContinue
        ? { start: range.end, end: range.end }
        : range;

      candidateIdSeqRef.current += 1;
      setCandidate({
        id: candidateIdSeqRef.current,
        draftId: baseDraftId,
        action: actionToRun,
        note: noteToUse,
        sourceRange: range,
        range: targetRange,
        original: isContinue ? "" : originalSlice,
        output: isContinue ? `\n${cleaned}` : cleaned,
        isContinue,
      });
    } catch (err) {
      if (!controller.signal.aborted && writeAbortRef.current === controller) {
        ctx.ui.toast(extractErrorMessage(err), "error");
      }
    } finally {
      if (writeAbortRef.current === controller) {
        writeAbortRef.current = null;
        if (mountedRef.current) {
          setWriteBusy(false);
          setPolishingRange(null);
          setStreamingText("");
        }
      }
    }
  };

  // Follow-up refinement inside candidate review card ("追改一句")
  const handleFollowUpCandidate = async (
    followUpInstruction: string
  ): Promise<boolean> => {
    if (!activeDraft || !candidate || anyWriteBusy || aiProofreadBusy) return false;
    if (!ctx.ai.inlineGenerate) {
      ctx.ui.toast(t("ai.unavailable"), "warning");
      return false;
    }

    const startedDraftId = activeDraft.id;
    const startedCandidateId = candidate.id;
    const controller = new AbortController();
    writeAbortRef.current = controller;
    setFollowUpBusy(true);

    try {
      const built = buildFollowUpPrompt({
        draft: activeDraft,
        range: candidate.sourceRange,
        original: candidate.original,
        candidate: candidate.output.trim(),
        followUpInstruction,
        isContinue: candidate.isContinue,
      });

      const result = await ctx.ai.inlineGenerate({
        kind: "text",
        docTitle: activeDraft.title,
        content: built.content,
        instruction: built.instruction,
        signal: controller.signal,
      });

      if (
        controller.signal.aborted ||
        result.aborted ||
        !mountedRef.current ||
        writeAbortRef.current !== controller ||
        officialDocStore.getSnapshot().activeDraftId !== startedDraftId
      ) {
        return false;
      }
      assertRealModelOutput(result.modelLabel);

      const cleaned = candidate.isContinue
        ? cleanContinueOutput(
            result.text,
            activeDraft.text.slice(0, candidate.sourceRange.end)
          )
        : cleanRewriteOutput("revise", result.text, candidate.original);

      if (!cleaned) {
        throw new Error(t("ai.emptyResult"));
      }

      let updatedExisting = false;
      setCandidate((prev) => {
        if (!prev || prev.id !== startedCandidateId) return prev;
        updatedExisting = true;
        return {
          ...prev,
          output: prev.isContinue ? `\n${cleaned}` : cleaned,
        };
      });
      if (updatedExisting) {
        ctx.ui.toast(tr("已按追改要求更新建议。", "Updated suggestion."), "success");
      }
      return updatedExisting;
    } catch (err) {
      if (!controller.signal.aborted && writeAbortRef.current === controller) {
        ctx.ui.toast(extractErrorMessage(err), "error");
      }
      return false;
    } finally {
      if (writeAbortRef.current === controller) {
        writeAbortRef.current = null;
        if (mountedRef.current) {
          setFollowUpBusy(false);
        }
      }
    }
  };

  // Quick tools: 3 titles & executive summary
  const handleGenerateTitles = async () => {
    if (!activeDraft || !activeDraft.text.trim() || anyWriteBusy || aiProofreadBusy) return;
    if (!ctx.ai.inlineGenerate) {
      ctx.ui.toast(t("ai.unavailable"), "warning");
      return;
    }
    const startedDraftId = activeDraft.id;
    if (!(await ensurePrivacyConfirmed())) return;
    if (
      !mountedRef.current ||
      officialDocStore.getSnapshot().activeDraftId !== startedDraftId
    ) {
      return;
    }

    const controller = new AbortController();
    writeAbortRef.current = controller;
    setToolBusy("titles");
    setTitleCandidates([]);

    try {
      const built = buildTitlesPrompt(activeDraft);
      const result = await ctx.ai.inlineGenerate({
        kind: "text",
        docTitle: activeDraft.title,
        content: built.content,
        instruction: built.instruction,
        signal: controller.signal,
      });
      if (
        controller.signal.aborted ||
        result.aborted ||
        !mountedRef.current ||
        writeAbortRef.current !== controller ||
        officialDocStore.getSnapshot().activeDraftId !== startedDraftId
      ) {
        return;
      }
      assertRealModelOutput(result.modelLabel);

      const titles = parseTitleCandidates(result.text);
      if (titles.length === 0) {
        throw new Error(t("ai.emptyResult"));
      }
      setTitleCandidates(titles);
    } catch (err) {
      if (!controller.signal.aborted && writeAbortRef.current === controller) {
        ctx.ui.toast(extractErrorMessage(err), "error");
      }
    } finally {
      if (writeAbortRef.current === controller) {
        writeAbortRef.current = null;
        if (mountedRef.current) setToolBusy(null);
      }
    }
  };

  const handleGenerateSummary = async () => {
    if (!activeDraft || !activeDraft.text.trim() || anyWriteBusy || aiProofreadBusy) return;
    if (!ctx.ai.inlineGenerate) {
      ctx.ui.toast(t("ai.unavailable"), "warning");
      return;
    }
    const startedDraftId = activeDraft.id;
    if (!(await ensurePrivacyConfirmed())) return;
    if (
      !mountedRef.current ||
      officialDocStore.getSnapshot().activeDraftId !== startedDraftId
    ) {
      return;
    }

    const controller = new AbortController();
    writeAbortRef.current = controller;
    setToolBusy("summary");
    setSummaryText(null);

    try {
      const built = buildSummaryPrompt(activeDraft);
      const result = await ctx.ai.inlineGenerate({
        kind: "text",
        docTitle: activeDraft.title,
        content: built.content,
        instruction: built.instruction,
        signal: controller.signal,
      });
      if (
        controller.signal.aborted ||
        result.aborted ||
        !mountedRef.current ||
        writeAbortRef.current !== controller ||
        officialDocStore.getSnapshot().activeDraftId !== startedDraftId
      ) {
        return;
      }
      assertRealModelOutput(result.modelLabel);

      const cleaned = cleanDraftOutput(result.text);
      if (!cleaned) {
        throw new Error(t("ai.emptyResult"));
      }
      setSummaryText(cleaned);
    } catch (err) {
      if (!controller.signal.aborted && writeAbortRef.current === controller) {
        ctx.ui.toast(extractErrorMessage(err), "error");
      }
    } finally {
      if (writeAbortRef.current === controller) {
        writeAbortRef.current = null;
        if (mountedRef.current) setToolBusy(null);
      }
    }
  };

  // Editor: Multi-stage AI Deep Proofread (default counter-verification ON!)
  const handleRunAiProofread = async () => {
    if (!activeDraft || aiProofreadBusy || anyWriteBusy) return;
    if (!activeDraft.text.trim()) {
      ctx.ui.toast(t("error.emptyContent"), "warning");
      return;
    }
    if (!ctx.ai.inlineGenerate) {
      ctx.ui.toast(t("ai.unavailable"), "warning");
      return;
    }

    const startedDraftId = activeDraft.id;
    const startedText = activeDraft.text;
    if (!(await ensurePrivacyConfirmed())) return;
    const postConfirmDraft = officialDocStore.getSnapshot().activeDraft;
    if (
      !mountedRef.current ||
      !postConfirmDraft ||
      postConfirmDraft.id !== startedDraftId ||
      postConfirmDraft.text !== startedText
    ) {
      return;
    }

    const controller = new AbortController();
    proofreadAbortRef.current = controller;
    userStoppedProofreadRef.current = false;
    setFloatAnchor(null);
    setAiProofreadBusy(true);
    setLastRejectedCount(0);
    setAiProofreadProgress({
      stage: "discovery",
      label: tr("正在准备分片审校…", "Preparing AI proofread…"),
      completedChunks: 0,
      totalChunks: 1,
      foundCount: 0,
      verifiedCount: 0,
      rejectedCount: 0,
      consistencyEnabled: consistencyCheck,
      verifyEnabled: true,
      startedAt: Date.now(),
    });

    try {
      const res = await runAiDeepProofread(ctx, postConfirmDraft, locale, {
        preset: proofreadPreset,
        verifyDiscoveries: true,
        consistencyCheck,
        localIssues,
        signal: controller.signal,
        onProgress: (progress) => {
          if (
            mountedRef.current &&
            proofreadAbortRef.current === controller &&
            !controller.signal.aborted
          ) {
            setAiProofreadProgress(progress);
          }
        },
      });
      if (!mountedRef.current || proofreadAbortRef.current !== controller) return;

      const currentDraft = officialDocStore.getSnapshot().activeDraft;
      const stillSameDraftAndText = Boolean(
        currentDraft &&
          currentDraft.id === startedDraftId &&
          currentDraft.text === startedText
      );
      if (!stillSameDraftAndText) return;

      if (res.aborted) {
        if (userStoppedProofreadRef.current && res.partial && res.issues.length > 0) {
          officialDocStore.setAiIssues(res.issues);
          setLastRejectedCount(res.rejectedCount ?? 0);
          ctx.ui.toast(
            tr(
              `已停止校对，保留已完成分段的 ${res.issues.length} 条建议。`,
              `Stopped; kept ${res.issues.length} findings from completed chunks.`
            ),
            "info"
          );
        }
        return;
      }

      officialDocStore.setAiIssues(res.issues);
      setLastRejectedCount(res.rejectedCount ?? 0);

      if (res.issues.length > 0) {
        const filteredNote =
          (res.rejectedCount ?? 0) > 0
            ? tr(
                `（反证复核滤除 ${res.rejectedCount} 条误报）`,
                ` (${res.rejectedCount} false positives filtered)`
              )
            : "";
        ctx.ui.toast(
          `${t("toast.aiCheckDone", { count: res.issues.length })}${filteredNote}`,
          "info"
        );
      } else {
        ctx.ui.toast(t("toast.aiCheckPassed"), "success");
      }
    } catch (err) {
      if (!controller.signal.aborted && proofreadAbortRef.current === controller) {
        ctx.ui.toast(
          t("toast.aiCheckFailed", { message: extractErrorMessage(err) }),
          "error"
        );
      }
    } finally {
      if (proofreadAbortRef.current === controller) {
        proofreadAbortRef.current = null;
        userStoppedProofreadRef.current = false;
        if (mountedRef.current) {
          setAiProofreadBusy(false);
          setAiProofreadProgress(null);
        }
      }
    }
  };

  // Locate body span smoothly inside textarea + mirror
  const handleLocateBodySpan = useCallback(
    (span: { start: number; end: number }, issueId?: string) => {
      const el = bodyRef.current;
      const latestText =
        officialDocStore.getSnapshot().activeDraft?.text ??
        activeDraft?.text ??
        "";
      if (!el) return;
      const safeStart = Math.max(0, Math.min(span.start, latestText.length));
      const safeEnd = Math.max(safeStart, Math.min(span.end, latestText.length));
      programmaticLocateRef.current = true;
      el.focus();
      el.setSelectionRange(safeStart, safeEnd);

      const mirror = mirrorRef.current;
      if (mirror) {
        const selector = issueId
          ? `[data-issue-id="${CSS.escape(issueId)}"][data-at="${safeStart}"]`
          : `[data-at="${safeStart}"]`;
        const mark =
          mirror.querySelector<HTMLElement>(selector) ??
          (issueId
            ? mirror.querySelector<HTMLElement>(
                `[data-issue-id="${CSS.escape(issueId)}"]`
              )
            : null);
        if (mark) {
          const offset =
            mark.getBoundingClientRect().top -
            mirror.getBoundingClientRect().top;
          el.scrollTop = Math.max(
            0,
            mirror.scrollTop + offset - el.clientHeight / 2
          );
          return;
        }
      }
      if (latestText.length > 0 && el.scrollHeight > el.clientHeight) {
        const ratio = safeStart / latestText.length;
        el.scrollTop = Math.max(
          0,
          ratio * el.scrollHeight - el.clientHeight * 0.4
        );
      }
    },
    [activeDraft?.text]
  );

  // Locate proofread issue (body, title, or red-header meta fields)
  const handleLocateIssue = (issue: ProofreadIssue) => {
    if (issue.field === "title") {
      const el = titleRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(issue.start, issue.end);
      }
      return;
    }
    if (
      issue.field === "header" ||
      issue.field === "docNo" ||
      issue.field === "date"
    ) {
      if (
        issue.field === "header" &&
        activeDraft &&
        !activeDraft.meta.redHeaderEnabled
      ) {
        officialDocStore.updateActiveDraft(
          { meta: { ...activeDraft.meta, redHeaderEnabled: true } },
          { immediateHistory: true }
        );
      }
      setRedHeaderFormOpen(true);
      ctx.ui.toast(
        tr(
          "已展开版式要素栏，请核对高亮字段。",
          "Opened layout metadata drawer to inspect this field."
        ),
        "info"
      );
      return;
    }

    handleLocateBodySpan({ start: issue.start, end: issue.end }, issue.id);
  };

  const handleAcceptIssue = (issue: ProofreadIssue) => {
    const { ok, appliedRange } = officialDocStore.applyProofreadIssue(issue);
    if (ok) {
      setSelection(null);
      setFloatAnchor(null);
      if (appliedRange && appliedRange.end > appliedRange.start) {
        triggerBodyFlash(appliedRange);
      }
      ctx.ui.toast(t("toast.issueApplied"), "success");
    } else {
      ctx.ui.toast(t("toast.issueNotFound"), "warning");
    }
  };

  const handleBatchFixSafe = (safeIssues: ProofreadIssue[]) => {
    const { count, lastBodyRange } =
      officialDocStore.applyProofreadIssuesBatch(safeIssues);
    if (count > 0) {
      setSelection(null);
      setFloatAnchor(null);
      if (lastBodyRange) triggerBodyFlash(lastBodyRange);
      ctx.ui.toast(
        tr(
          `已一键修正 ${count} 处确定性硬错（可按 Ctrl+Z 一步撤销）`,
          `Fixed ${count} deterministic issue(s) (press Ctrl+Z to undo)`
        ),
        "success"
      );
    } else {
      ctx.ui.toast(t("toast.issueNotFound"), "warning");
    }
  };

  const handleFillPlaceholder = (
    targets: PlaceholderOccurrence[],
    replacement: string
  ) => {
    const { count, firstRange } = officialDocStore.applyPlaceholderFill(
      targets.map((item) => ({
        start: item.start,
        end: item.end,
        raw: item.raw,
      })),
      replacement
    );
    if (count > 0) {
      setSelection(null);
      setFloatAnchor(null);
      if (firstRange) {
        triggerBodyFlash(firstRange);
        requestAnimationFrame(() => {
          if (mountedRef.current) {
            handleLocateBodySpan(firstRange);
          }
        });
      }
      ctx.ui.toast(
        tr(
          `已回填 ${count} 处待补占位符`,
          `Filled ${count} placeholder(s)`
        ),
        "success"
      );
    } else {
      ctx.ui.toast(t("toast.issueNotFound"), "warning");
    }
  };

  const handleIgnoreIssue = (issue: ProofreadIssue) => {
    officialDocStore.ignoreIssue(issue.fingerprint);
    ctx.ui.toast(t("toast.issueIgnored"), "info");
  };

  const handleRecheck = () => {
    if (activeDraft && activeDraft.ignoredFingerprints.length > 0) {
      officialDocStore.clearIgnoredIssues();
      ctx.ui.toast(t("toast.ignoredCleared"), "info");
    } else {
      ctx.ui.toast(t("toast.proofreadRechecked"), "info");
    }
  };

  const handleAcceptCandidate = () => {
    if (!candidate || !activeDraft || candidate.draftId !== activeDraft.id) return;
    const ok = officialDocStore.applyBodyRange(
      candidate.range,
      candidate.output,
      candidate.isContinue ? undefined : candidate.original
    );
    if (ok) {
      const flashStart = candidate.range.start;
      const flashEnd = flashStart + candidate.output.length;
      setCandidate(null);
      setSelection(null);
      setFloatAnchor(null);
      triggerBodyFlash({ start: flashStart, end: flashEnd });
      ctx.ui.toast(t("toast.aiAccepted"), "success");
    } else {
      ctx.ui.toast(t("toast.issueNotFound"), "warning");
    }
  };

  const handleImportClick = async () => {
    try {
      const parsed = await importDocumentViaPicker(ctx);
      if (!parsed || !mountedRef.current) return;
      applyImportedDocument(parsed);
    } catch (err) {
      ctx.ui.toast(
        t("toast.importFailed", { message: extractErrorMessage(err) }),
        "error"
      );
    }
  };

  const handleDraftFromNotes = () => {
    const kLabel = kindLabel(homeKind);
    const prompt = isEn
      ? `Read my currently active note via com.uoffice.notes.read_current and draft an official ${kLabel} following GB/T 9704-2012 using create_document. Mark any missing facts with 【待补】.`
      : `请先调用 com.uoffice.notes.read_current 读取我当前打开的笔记内容，提炼核心事实后按 GB/T 9704-2012 规范调用 create_document 为我起草一份正式「${kLabel}」，缺失的机关、文号、人名或日期用【待补】标注。`;
    ctx.ui.openAiSidebar(prompt);
    ctx.ui.toast(t("toast.aiCopilotOpened"), "info");
  };

  const handleExportDocx = async () => {
    if (!activeDraft || exporting) return;
    setExporting(true);
    try {
      await exportOfficialDocumentToDocx(ctx, activeDraft);
    } catch (err) {
      ctx.ui.toast(
        t("toast.exportFailed", { message: extractErrorMessage(err) }),
        "error"
      );
    } finally {
      if (mountedRef.current) setExporting(false);
    }
  };

  const handleToggleRedHeader = () => {
    if (!activeDraft) return;
    const nextEnabled = !activeDraft.meta.redHeaderEnabled;
    officialDocStore.updateActiveDraft(
      { meta: { ...activeDraft.meta, redHeaderEnabled: nextEnabled } },
      { immediateHistory: true }
    );
    setRedHeaderFormOpen(nextEnabled);
  };

  const handleMetaChange = (patch: Partial<OfficialDocMeta>) => {
    if (!activeDraft) return;
    officialDocStore.updateActiveDraft({
      meta: { ...activeDraft.meta, ...patch },
    });
  };

  // Trigger floating selection action
  const handleFloatAction = (mode: AiRewriteActionId) => {
    if (!selection || selection.end <= selection.start) return;
    if (anyWriteBusy || aiProofreadBusy) return;
    setFloatAnchor(null);
    setPanelTab("write");
    setPanelCollapsed(false);
    setWriteAction(mode);
    if (mode === "revise") {
      setCandidate(null);
      return;
    }
    void handleEditorAiWrite(mode, selection, "");
  };

  // HTML5 Drag & Drop fallback
  const handleHtmlDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleHtmlDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget === e.target) {
      setIsDragOver(false);
    }
  };

  const handleHtmlDrop = (e: React.DragEvent) => {
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    e.preventDefault();
    setIsDragOver(false);

    const ext = getFileExtension(file.name);
    if (ext !== "docx" && ext !== "txt" && ext !== "md") {
      ctx.ui.toast(t("import.unsupportedType", { ext: ext || "?" }), "warning");
      return;
    }

    void (async () => {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const parsed =
          ext === "docx"
            ? parseDocxBytes(bytes, file.name)
            : parseTextFileBytes(bytes, file.name);
        if (!mountedRef.current) return;
        applyImportedDocument(parsed);
      } catch (err) {
        ctx.ui.toast(
          t("toast.importFailed", { message: extractErrorMessage(err) }),
          "error"
        );
      }
    })();
  };

  const renderSaveState = () =>
    state.saveStatus === "error" ? (
      <button
        type="button"
        className="od-fail"
        onClick={() => void officialDocStore.flush()}
      >
        <CircleAlert />
        {tr("保存失败，重试", "Save failed, retry")}
      </button>
    ) : (
      <span className="od-saved">
        <CheckCheck />
        {state.saveStatus === "saving" ? t("toolbar.saving") : t("toolbar.saved")}
      </span>
    );

  const formatTime = (ts: number) =>
    new Date(ts).toLocaleString(isEn ? "en-US" : "zh-CN", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });

  const renderKindPicker = (
    currentKind: OfficialDocKind,
    onSelectKind: (k: OfficialDocKind) => void,
    menuKey: string,
    compact = false
  ) => (
    <div className="od-menu">
      <button
        type="button"
        className={`od-choose${compact ? " od-btn-sm" : ""}`}
        disabled={writeBusy}
        aria-expanded={openMenuId === menuKey}
        onClick={() => setOpenMenuId(openMenuId === menuKey ? "" : menuKey)}
      >
        <FileText />
        <span>{kindLabel(currentKind)}</span>
        <ChevronDown />
      </button>
      {openMenuId === menuKey && (
        <div className="od-popup od-popup-grid">
          {OFFICIAL_DOC_KINDS.map((k) => (
            <button
              key={k}
              type="button"
              onClick={() => {
                onSelectKind(k);
                setOpenMenuId("");
              }}
            >
              <span>{kindLabel(k)}</span>
              {currentKind === k && <Check />}
            </button>
          ))}
        </div>
      )}
    </div>
  );

  const renderMirrorContent = () => {
    if (!activeDraft || highlightSegments.length === 0) return null;
    return (
      <>
        {highlightSegments.map((seg, idx) => {
          if (seg.kind === "plain") {
            return <React.Fragment key={idx}>{seg.text}</React.Fragment>;
          }
          const cls =
            seg.kind === "polishing"
              ? "od-mark-polishing"
              : seg.kind === "flash"
                ? "od-mark-flash"
                : seg.kind === "selection"
                  ? "od-mark-sel"
                  : seg.kind === "error"
                    ? "od-mark-error"
                    : seg.kind === "warning"
                      ? "od-mark-warning"
                      : "od-mark-info";
          return (
            <mark
              key={idx}
              className={cls}
              data-issue-id={seg.issueId}
              data-at={seg.issueAt}
            >
              {seg.text}
            </mark>
          );
        })}
        {"\n"}
      </>
    );
  };

  const homeKindGuide = DOC_KIND_GUIDES[homeKind];

  return (
    <div
      className="od-root"
      ref={rootRef}
      style={{ position: "relative" }}
      onDragOver={handleHtmlDragOver}
      onDragLeave={handleHtmlDragLeave}
      onDrop={handleHtmlDrop}
    >
      {isDragOver && (
        <div className="od-dropzone" aria-hidden="true">
          <FileUp style={{ width: 28, height: 28 }} />
          <span>
            {tr(
              "松开以导入公文文稿（支持 .txt / .md，浏览器预览支持 .docx）",
              "Drop to import document (.txt / .md; .docx supported in browser preview)"
            )}
          </span>
        </div>
      )}

      {!activeDraft ? (
        /* ==================== HOME WORKSPACE ==================== */
        <React.Fragment key="od-home-view">
          {isMobile && (
            <header className="od-mobile-header">
              <span className="od-mobile-header-title">{tr("公文", "Docs")}</span>
              <div className="od-row" style={{ gap: 4 }}>
                <button
                  type="button"
                  className="od-btn-sm"
                  onClick={() => void handleImportClick()}
                  aria-label={t("home.importDoc")}
                >
                  <FileUp />
                  <span>{tr("导入", "Import")}</span>
                </button>
                <button
                  type="button"
                  className="od-btn-sm"
                  onClick={() => ctx.ui.openAiSidebar()}
                  aria-label={t("ai.openCopilot")}
                  title={t("ai.openCopilot")}
                >
                  <MessageSquare />
                </button>
              </div>
            </header>
          )}

          <div className="od-scroll">
            <div className="od-home">
              <div className="od-hero">
                <Landscape />
                <h1>{tr("公文写作", "Official writing")}</h1>
                <div>
                  {tr(
                    "遵循 GB/T 9704—2012 · 起草、双引擎精准审校与红头排版",
                    "GB/T 9704-2012 · Draft, dual-engine proofread & red-header export"
                  )}
                </div>
              </div>

              <section className="od-composer">
                <div className="od-tabs">
                  <button
                    type="button"
                    aria-pressed={homeMode === "draft"}
                    disabled={writeBusy}
                    onClick={() => setHomeMode("draft")}
                  >
                    <Feather />
                    {tr("公文起草", "Draft")}
                  </button>
                  <button
                    type="button"
                    aria-pressed={homeMode === "proofread"}
                    disabled={writeBusy}
                    onClick={() => setHomeMode("proofread")}
                  >
                    <ScanText />
                    {tr("公文校对", "Proofread")}
                  </button>
                </div>

                <textarea
                  key="od-home-composer-input"
                  aria-label={tr("写作或校对内容", "Drafting or proofread source")}
                  value={homeInput}
                  disabled={writeBusy}
                  onChange={(e) => setHomeInput(e.target.value)}
                  placeholder={
                    homeMode === "proofread"
                      ? t("home.promptProofreadPlaceholder")
                      : isEn
                        ? homeKindGuide.hintEn
                        : `写下${homeKindGuide.hintZh}…`
                  }
                />

                {homeMode === "draft" && homeRefOpen && (
                  <div className="od-ref-box">
                    <div className="od-ref-head">
                      <span>
                        {tr(
                          "参考材料（来文、纪要或旧稿，AI 将据实拟稿不编造）",
                          "Reference material (source memo/draft)"
                        )}
                      </span>
                      {homeReference && (
                        <button
                          type="button"
                          className="od-btn-xs"
                          disabled={writeBusy}
                          onClick={() => setHomeReference("")}
                        >
                          {tr("清空", "Clear")}
                        </button>
                      )}
                    </div>
                    <textarea
                      rows={3}
                      className="od-ref-textarea"
                      disabled={writeBusy}
                      value={homeReference}
                      onChange={(e) => setHomeReference(e.target.value)}
                      placeholder={tr(
                        "可粘贴上级来文要点、会议讨论记录或已有数据材料…",
                        "Paste source notes, data, or incoming memo…"
                      )}
                    />
                  </div>
                )}

                {writeBusy && (
                  <div className="od-stream-preview" style={{ marginBottom: 12 }}>
                    <div className="od-stream-head">
                      <span>{t("ai.generating")}</span>
                    </div>
                    <div className="od-stream-body">
                      {streamingText ? (
                        streamingText
                      ) : (
                        <span className="od-stream-waiting">
                          {tr("正在起草公文初稿…", "Drafting official document…")}
                        </span>
                      )}
                      <span className="od-stream-cursor" aria-hidden="true" />
                    </div>
                  </div>
                )}

                <div className="od-row" style={{ flexWrap: "wrap", gap: 8 }}>
                  {renderKindPicker(homeKind, setHomeKind, "home-kind")}

                  {homeMode === "draft" && (
                    <>
                      <div
                        className="od-length-pills"
                        role="group"
                        aria-label={tr("目标篇幅", "Target length")}
                      >
                        {COMPOSE_LENGTH_OPTIONS.map((opt) => (
                          <button
                            key={opt.key}
                            type="button"
                            disabled={writeBusy}
                            aria-pressed={homeLength === opt.key}
                            title={tr(`约 ${opt.chars} 字`, `~${opt.chars} chars`)}
                            onClick={() => setHomeLength(opt.key)}
                          >
                            {isEn ? opt.en : opt.zh}
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        className="od-btn-sm od-ref-toggle"
                        disabled={writeBusy}
                        aria-pressed={homeRefOpen}
                        onClick={() => setHomeRefOpen((v) => !v)}
                      >
                        <Paperclip style={{ width: 13, height: 13 }} />
                        <span>
                          {homeReference.trim()
                            ? tr("已附材料", "Ref attached")
                            : tr("参考材料", "Reference")}
                        </span>
                      </button>
                    </>
                  )}

                  <span className="od-grow" />
                  {homeMode === "proofread" ? (
                    <button
                      type="button"
                      className="od-action"
                      disabled={!homeInput.trim()}
                      onClick={() => {
                        officialDocStore.createDraft({
                          title: "",
                          text: homeInput.trim(),
                          kind: homeKind,
                          open: true,
                        });
                        setHomeInput("");
                        setPanelTab("proofread");
                        setPanelCollapsed(false);
                      }}
                    >
                      {tr("开始校对", "Start proofread")}
                      <ArrowRight />
                    </button>
                  ) : writeBusy ? (
                    <button
                      type="button"
                      className="od-action"
                      onClick={() => writeAbortRef.current?.abort()}
                    >
                      <LoaderCircle className="od-spin" />
                      {t("ai.stop")}
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="od-action"
                      disabled={!homeInput.trim()}
                      onClick={() => void handleHomeAiDraft()}
                    >
                      {tr("AI 起草", "Draft with AI")}
                      <ArrowRight />
                    </button>
                  )}
                </div>
              </section>

              <div className="od-row od-tools" style={{ flexWrap: "wrap" }}>
                <button
                  type="button"
                  disabled={writeBusy}
                  onClick={() => {
                    officialDocStore.createDraft({
                      title: "",
                      text: homeInput,
                      kind: homeKind,
                      open: true,
                    });
                    setHomeInput("");
                    setPanelTab("write");
                    setPanelCollapsed(false);
                  }}
                >
                  <FilePlus2 />
                  {t("home.modeEdit")}
                </button>
                <button
                  type="button"
                  disabled={writeBusy}
                  onClick={() => void handleImportClick()}
                >
                  <FileUp />
                  {t("home.importDoc")}
                </button>
                <button
                  type="button"
                  disabled={writeBusy}
                  onClick={handleDraftFromNotes}
                >
                  <NotebookPen />
                  {t("home.fromNote")}
                </button>
                <button
                  type="button"
                  disabled={writeBusy}
                  onClick={() => {
                    const sample = officialDocStore.getExampleDraftData(locale);
                    officialDocStore.createDraft({
                      ...sample,
                      open: true,
                    });
                    setPanelTab("proofread");
                    setPanelCollapsed(false);
                    ctx.ui.toast(t("toast.exampleLoaded"), "info");
                  }}
                >
                  <BookOpen />
                  {t("home.tryExample")}
                </button>
              </div>

              <div className="od-recent">
                <div className="od-row od-heading">
                  <Clock3 />
                  <span>{t("home.recentTitle")}</span>
                  {state.index.length > 0 && (
                    <small style={{ fontWeight: 400 }}>
                      {t("home.recentCount", { count: state.index.length })}
                    </small>
                  )}
                  <span className="od-grow" />
                  {state.index.length > 0 && renderSaveState()}
                </div>

                {state.index.length === 0 ? (
                  <div className="od-empty">{t("home.emptyDesc")}</div>
                ) : (
                  state.index.map((entry, idx) => (
                    <div key={entry.id} className="od-row od-file">
                      <button
                        type="button"
                        className="od-grow"
                        disabled={writeBusy}
                        onClick={() => {
                          void officialDocStore.openDraft(entry.id);
                          setPanelTab("proofread");
                        }}
                      >
                        <span className="od-fileicon">
                          <FileText />
                        </span>
                        <span className="od-grow od-clip">
                          {entry.title || entry.excerpt || t("home.untitled")}
                        </span>
                        {entry.redHeaderEnabled && (
                          <span className="od-badge-field">
                            {t("home.redHeaderBadge")}
                          </span>
                        )}
                        <span className="od-type">{kindLabel(entry.kind)}</span>
                        <time>{formatTime(entry.updatedAt)}</time>
                      </button>

                      <div className="od-menu">
                        <button
                          type="button"
                          disabled={writeBusy}
                          aria-label={t("toolbar.moreActions")}
                          onClick={() =>
                            setOpenMenuId(openMenuId === entry.id ? "" : entry.id)
                          }
                        >
                          <Ellipsis />
                        </button>
                        {openMenuId === entry.id && (
                          <div
                            className={`od-popup od-right${
                              idx === state.index.length - 1 && state.index.length > 2
                                ? " od-up"
                                : ""
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuId("");
                                void officialDocStore
                                  .duplicateDraft(entry.id, t("home.copySuffix"))
                                  .then((dup) => {
                                    if (dup) {
                                      ctx.ui.toast(
                                        t("toast.duplicated", {
                                          title: dup.title || t("home.untitled"),
                                        }),
                                        "success"
                                      );
                                    }
                                  });
                              }}
                            >
                              <Copy />
                              <span>{t("home.duplicateDraft")}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuId("");
                                void ctx.ui
                                  .confirm({
                                    title: t("home.deleteConfirmTitle"),
                                    description: t("home.deleteConfirmDesc", {
                                      title: entry.title || t("home.untitled"),
                                    }),
                                    destructive: true,
                                  })
                                  .then((confirmed) => {
                                    if (confirmed) {
                                      void officialDocStore
                                        .deleteDraft(entry.id)
                                        .then((deleted) => {
                                          if (deleted) {
                                            ctx.ui.toast(t("toast.deleted"), "info");
                                          }
                                        });
                                    }
                                  });
                              }}
                            >
                              <Trash2 />
                              <span>{t("home.deleteDraft")}</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </React.Fragment>
      ) : (
        /* ==================== EDITOR WORKSPACE ==================== */
        <React.Fragment key="od-editor-view">
          <div
            className={`od-row od-bar${isMobile ? " od-mobile-header" : ""}`}
            style={
              isMobile
                ? { borderBottom: "1px solid var(--edge)", gap: 4 }
                : undefined
            }
          >
            <button
              type="button"
              onClick={() => void officialDocStore.openDraft(null)}
            >
              <ChevronLeft />
              <span>{t("toolbar.drafts")}</span>
            </button>
            <i />
            <strong className="od-clip">
              {activeDraft.title || kindLabel(activeDraft.kind)}
            </strong>
            {renderSaveState()}
            <span className="od-grow" />

            {!isMobile &&
              renderKindPicker(
                activeDraft.kind,
                (nextKind) =>
                  officialDocStore.updateActiveDraft(
                    { kind: nextKind },
                    { immediateHistory: true }
                  ),
                "editor-kind",
                true
              )}

            <button
              type="button"
              className={
                activeDraft.meta.redHeaderEnabled
                  ? "od-btn-sm od-accept"
                  : "od-btn-sm"
              }
              aria-pressed={activeDraft.meta.redHeaderEnabled}
              onClick={handleToggleRedHeader}
              title={t("toolbar.redHeader")}
            >
              <Stamp />
              {!isMobile && <span>{t("toolbar.redHeader")}</span>}
            </button>

            <button
              type="button"
              className="od-btn-sm"
              aria-pressed={redHeaderFormOpen}
              onClick={() => setRedHeaderFormOpen((v) => !v)}
              title={t("editor.toggleMeta")}
            >
              <SlidersHorizontal />
            </button>

            <i />
            <button
              type="button"
              disabled={anyWriteBusy || aiProofreadBusy || !state.canUndo}
              onClick={() => {
                officialDocStore.undo();
                setSelection(null);
                setCandidate(null);
                setFloatAnchor(null);
                triggerBodyFlash(null);
              }}
              title={`${t("toolbar.undo")} (Ctrl+Z)`}
              aria-label={t("toolbar.undo")}
            >
              <Undo2 />
            </button>
            <button
              type="button"
              disabled={anyWriteBusy || aiProofreadBusy || !state.canRedo}
              onClick={() => {
                officialDocStore.redo();
                setSelection(null);
                setCandidate(null);
                setFloatAnchor(null);
                triggerBodyFlash(null);
              }}
              title={`${t("toolbar.redo")} (Ctrl+Y)`}
              aria-label={t("toolbar.redo")}
            >
              <Redo2 />
            </button>
            <i />
            <button
              type="button"
              disabled={exporting}
              title={t("toolbar.exportDocx")}
              aria-label={t("toolbar.exportDocx")}
              onClick={() => void handleExportDocx()}
            >
              {exporting ? (
                <LoaderCircle className="od-spin" />
              ) : (
                <ArrowUpRight />
              )}
              {!isMobile && (
                <span>
                  {exporting ? t("toolbar.exporting") : t("toolbar.exportDocx")}
                </span>
              )}
            </button>

            {!isMobile && (
              <button
                type="button"
                className="od-btn-sm"
                onClick={() => setPanelCollapsed((v) => !v)}
                title={
                  panelCollapsed
                    ? t("toolbar.expandPanel")
                    : t("toolbar.collapsePanel")
                }
                aria-label={
                  panelCollapsed
                    ? t("toolbar.expandPanel")
                    : t("toolbar.collapsePanel")
                }
              >
                {panelCollapsed ? <PanelRightOpen /> : <PanelRightClose />}
              </button>
            )}

            {isMobile && (
              <button
                type="button"
                className="od-btn-sm"
                onClick={() => ctx.ui.openAiSidebar()}
                aria-label={t("ai.openCopilot")}
              >
                <MessageSquare />
              </button>
            )}
          </div>

          <div
            className={`od-editor${
              panelCollapsed && !isMobile ? " od-panel-collapsed" : ""
            }`}
          >
            <div
              className="od-canvas"
              style={{ flexDirection: "column", gap: 12 }}
              onScroll={() => setFloatAnchor(null)}
            >
              {redHeaderFormOpen && (
                <div style={{ maxWidth: 790, width: "100%", margin: "0 auto" }}>
                  <RedHeaderForm
                    meta={activeDraft.meta}
                    isEn={isEn}
                    disabled={writeBusy}
                    onChange={handleMetaChange}
                  />
                </div>
              )}

              <section className="od-page" style={{ flex: 1 }}>
                {activeDraft.meta.redHeaderEnabled ? (
                  <>
                    <div
                      className="od-paper-redhead"
                      onClick={() => setRedHeaderFormOpen(true)}
                      style={{ cursor: "pointer" }}
                      title={tr("点击编辑版头红头信息", "Click to edit red-header metadata")}
                    >
                      {activeDraft.meta.header ||
                        tr("发文机关标志（点击填写）", "Issuing Authority Banner")}
                    </div>
                    {activeDraft.meta.docNo && (
                      <div
                        className="od-paper-docno"
                        onClick={() => setRedHeaderFormOpen(true)}
                        style={{ cursor: "pointer" }}
                      >
                        {activeDraft.meta.docNo}
                      </div>
                    )}
                    <div className="od-paper-redline" />
                  </>
                ) : (
                  activeDraft.meta.docNo && (
                    <div
                      className="od-paper-docno"
                      onClick={() => setRedHeaderFormOpen(true)}
                      style={{ cursor: "pointer" }}
                      title={tr("点击编辑发文字号与版式要素", "Click to edit layout metadata")}
                    >
                      {activeDraft.meta.docNo}
                    </div>
                  )
                )}

                <textarea
                  key="od-editor-title-input"
                  ref={titleRef}
                  rows={1}
                  className="od-title"
                  aria-label={t("field.title")}
                  placeholder={t("editor.titlePlaceholder")}
                  value={activeDraft.title}
                  readOnly={writeBusy}
                  onChange={(e) =>
                    officialDocStore.updateActiveDraft({ title: e.target.value })
                  }
                />

                {activeDraft.meta.recipient && (
                  <div
                    className="od-paper-recipient"
                    onClick={() => setRedHeaderFormOpen(true)}
                    style={{ cursor: "pointer" }}
                    title={tr("点击编辑主送机关", "Click to edit recipient")}
                  >
                    {activeDraft.meta.recipient}
                  </div>
                )}

                <div className="od-body">
                  <div aria-hidden="true" ref={mirrorRef} className="od-mirror">
                    {renderMirrorContent()}
                  </div>
                  <textarea
                    ref={bodyRef}
                    aria-label={t("field.body")}
                    placeholder={t("editor.bodyPlaceholder")}
                    readOnly={writeBusy || followUpBusy || aiProofreadBusy}
                    value={activeDraft.text}
                    onMouseDown={() => {
                      bodyDragActiveRef.current = true;
                    }}
                    onBlur={() => {
                      setFloatAnchor(null);
                    }}
                    onChange={(e) => {
                      officialDocStore.updateActiveDraft({ text: e.target.value });
                      setCaretPos(e.currentTarget.selectionStart);
                      setCandidate(null);
                      setFloatAnchor(null);
                      triggerBodyFlash(null);
                    }}
                    onScroll={(e) => {
                      if (mirrorRef.current) {
                        mirrorRef.current.scrollTop = e.currentTarget.scrollTop;
                      }
                      setFloatAnchor(null);
                    }}
                    onKeyUp={(e) => {
                      setCaretPos(e.currentTarget.selectionStart);
                    }}
                    onMouseUp={(e) => {
                      bodyDragActiveRef.current = false;
                      const el = e.currentTarget;
                      const start = el.selectionStart;
                      const end = el.selectionEnd;
                      setCaretPos(start);
                      if (
                        !isMobile &&
                        !anyWriteBusy &&
                        !aiProofreadBusy &&
                        end > start &&
                        activeDraft.text.slice(start, end).trim()
                      ) {
                        const barWidth = isEn ? 385 : 316;
                        const left = Math.max(
                          10,
                          Math.min(e.clientX - barWidth / 2, window.innerWidth - barWidth - 10)
                        );
                        const top =
                          e.clientY - 46 > 12
                            ? e.clientY - 46
                            : Math.min(e.clientY + 14, window.innerHeight - 44);
                        setFloatAnchor({ left, top });
                      } else {
                        setFloatAnchor(null);
                      }
                    }}
                    onSelect={(e) => {
                      const { selectionStart: start, selectionEnd: end } =
                        e.currentTarget;
                      setCaretPos(start);
                      if (programmaticLocateRef.current) {
                        programmaticLocateRef.current = false;
                        return;
                      }
                      if (start !== end) {
                        setSelection({ start, end });
                      } else if (document.activeElement === e.currentTarget) {
                        setSelection(null);
                        setFloatAnchor(null);
                      }
                    }}
                  />
                </div>

                {(activeDraft.meta.signer || activeDraft.meta.date) && (
                  <div
                    className="od-paper-signoff"
                    onClick={() => setRedHeaderFormOpen(true)}
                    style={{ cursor: "pointer" }}
                    title={tr("点击编辑落款与成文日期", "Click to edit signer and date")}
                  >
                    {activeDraft.meta.signer && (
                      <div>{activeDraft.meta.signer}</div>
                    )}
                    {activeDraft.meta.date && <div>{activeDraft.meta.date}</div>}
                  </div>
                )}

                <small>
                  {kindLabel(activeDraft.kind)}　·　
                  {t("toolbar.charCount", {
                    count: countBodyCharacters(activeDraft.text),
                  })}
                  {visibleIssues.length > 0 &&
                    `　·　${t("proofread.issueCount", { count: visibleIssues.length })}`}
                </small>
              </section>
            </div>

            <aside
              className={`od-panel${
                panelCollapsed && !isMobile ? " od-collapsed" : ""
              }`}
            >
              <div className="od-tabs">
                <button
                  type="button"
                  aria-pressed={panelTab === "write"}
                  disabled={anyWriteBusy || aiProofreadBusy}
                  onClick={() => setPanelTab("write")}
                >
                  <Feather />
                  {t("toolbar.aiTab")}
                </button>
                <button
                  type="button"
                  aria-pressed={panelTab === "proofread"}
                  disabled={anyWriteBusy || aiProofreadBusy}
                  onClick={() => setPanelTab("proofread")}
                >
                  <ScanText />
                  {t("toolbar.proofreadTab")}
                  {visibleIssues.length > 0 && <span>{visibleIssues.length}</span>}
                </button>
              </div>

              {panelTab === "proofread" ? (
                <ProofreadPanel
                  key={activeDraft.id}
                  issues={visibleIssues}
                  placeholders={placeholders}
                  localCount={localIssueCount}
                  aiCount={aiIssueCount}
                  ignoredCount={activeDraft.ignoredFingerprints.length}
                  isEn={isEn}
                  aiBusy={aiProofreadBusy}
                  aiProgress={aiProofreadProgress}
                  preset={proofreadPreset}
                  consistencyCheck={consistencyCheck}
                  lastRejectedCount={lastRejectedCount}
                  onPresetChange={setProofreadPreset}
                  onConsistencyChange={setConsistencyCheck}
                  onRunAiCheck={() => void handleRunAiProofread()}
                  onStopAiCheck={() => {
                    userStoppedProofreadRef.current = true;
                    proofreadAbortRef.current?.abort();
                  }}
                  onRecheck={handleRecheck}
                  onBatchFixSafe={handleBatchFixSafe}
                  onLocate={handleLocateIssue}
                  onLocateSpan={(span) => handleLocateBodySpan(span)}
                  onAccept={handleAcceptIssue}
                  onIgnore={handleIgnoreIssue}
                  onFillPlaceholder={handleFillPlaceholder}
                />
              ) : (
                <AiWritePanel
                  key={activeDraft.id}
                  kind={activeDraft.kind}
                  scopeKind={effectiveWriteScope.kind}
                  scopeCharCount={effectiveScopeCharCount}
                  selectionPreview={buildSelectionPreview(
                    activeDraft.text,
                    effectiveWriteScope.kind !== "full"
                      ? effectiveWriteScope.range
                      : null
                  )}
                  hasParagraphFallback={Boolean(paragraphRange)}
                  canGenerate={Boolean(activeDraft.text.trim())}
                  busy={writeBusy}
                  followUpBusy={followUpBusy}
                  toolBusy={toolBusy}
                  action={writeAction}
                  note={writeNote}
                  streamingText={streamingText}
                  candidateId={candidate?.id ?? null}
                  candidateOriginal={candidate?.original ?? ""}
                  candidateText={candidate ? candidate.output : null}
                  candidateIsContinue={Boolean(candidate?.isContinue)}
                  candidateActionLabel={
                    candidate
                      ? isEn
                        ? ACTION_LABELS_EN[candidate.action]
                        : ACTION_LABELS_ZH[candidate.action]
                      : ""
                  }
                  titleCandidates={titleCandidates}
                  summaryText={summaryText}
                  isEn={isEn}
                  onActionChange={(next) => {
                    setWriteAction(next);
                    setCandidate(null);
                  }}
                  onNoteChange={setWriteNote}
                  onApplyPreset={(instruction) => {
                    setWriteAction("revise");
                    setWriteNote(instruction);
                    setCandidate(null);
                  }}
                  onGenerate={() => void handleEditorAiWrite()}
                  onStop={() => writeAbortRef.current?.abort()}
                  onRetryCandidate={() => {
                    if (!candidate) return;
                    void handleEditorAiWrite(
                      candidate.action,
                      candidate.sourceRange,
                      candidate.note
                    );
                  }}
                  onFollowUp={(inst) => handleFollowUpCandidate(inst)}
                  onCandidateChange={(next) =>
                    setCandidate((prev) =>
                      prev ? { ...prev, output: next } : prev
                    )
                  }
                  onAcceptCandidate={handleAcceptCandidate}
                  onDiscardCandidate={() => {
                    setCandidate(null);
                    ctx.ui.toast(t("toast.aiDiscarded"), "info");
                  }}
                  onClearSelection={() => {
                    setSelection(null);
                    setFloatAnchor(null);
                  }}
                  onToggleParagraphScope={() =>
                    setPreferParagraphScope((v) => !v)
                  }
                  onGenerateTitles={() => void handleGenerateTitles()}
                  onApplyTitleCandidate={(titleText) => {
                    officialDocStore.updateActiveDraft(
                      { title: titleText },
                      { immediateHistory: true }
                    );
                    setTitleCandidates([]);
                    ctx.ui.toast(
                      tr("已将所选标题填入公文标题栏。", "Applied selected title."),
                      "success"
                    );
                  }}
                  onDismissTitles={() => setTitleCandidates([])}
                  onGenerateSummary={() => void handleGenerateSummary()}
                  onCopySummary={() => {
                    if (!summaryText) return;
                    void navigator.clipboard?.writeText(summaryText).then(
                      () =>
                        ctx.ui.toast(
                          tr("已复制公文摘要到剪贴板。", "Summary copied to clipboard."),
                          "success"
                        ),
                      () =>
                        ctx.ui.toast(
                          tr("复制失败，请手动选中复制。", "Copy failed; please copy manually."),
                          "warning"
                        )
                    );
                  }}
                  onDismissSummary={() => setSummaryText(null)}
                  onOpenCopilot={() => {
                    ctx.ui.openAiSidebar(
                      t("ai.polishPrompt", {
                        type: kindLabel(activeDraft.kind),
                        title: activeDraft.title || kindLabel(activeDraft.kind),
                      })
                    );
                    ctx.ui.toast(t("toast.aiCopilotOpened"), "info");
                  }}
                />
              )}
            </aside>
          </div>

          {/* 划词轻量悬浮动作条（Portal 到 body，不受纸面滚动裁切） */}
          {!isMobile &&
            floatAnchor &&
            selection &&
            selection.end > selection.start &&
            !anyWriteBusy &&
            !aiProofreadBusy &&
            typeof document !== "undefined" &&
            createPortal(
              <div
                className="od-float-bar"
                role="group"
                aria-label={tr("AI 处理选中公文", "AI actions for selection")}
                style={{ left: floatAnchor.left, top: floatAnchor.top }}
                onMouseDown={(e) => e.preventDefault()}
              >
                <button
                  type="button"
                  onClick={() => handleFloatAction("polish")}
                >
                  <Sparkles />
                  <span>{tr("润色", "Polish")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleFloatAction("rewrite")}
                >
                  <RefreshCw />
                  <span>{tr("重写", "Rewrite")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleFloatAction("expand")}
                >
                  <Maximize2 />
                  <span>{tr("扩写", "Expand")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleFloatAction("shorten")}
                >
                  <Minimize2 />
                  <span>{tr("缩写", "Shorten")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleFloatAction("revise")}
                >
                  <Wand2 />
                  <span>{tr("帮我改", "Revise")}</span>
                </button>
              </div>,
              document.body
            )}
        </React.Fragment>
      )}
    </div>
  );
};
