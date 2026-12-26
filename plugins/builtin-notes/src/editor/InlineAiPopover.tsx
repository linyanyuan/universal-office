import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import type {
  InlineAiImageInput,
  InlineAiRequest,
  InlineAiResult,
  InlineAiTableSelection,
} from "@uoffice/plugin-sdk";
import {
  AlertCircle,
  ArrowDownToLine,
  ArrowRight,
  Check,
  Copy,
  CornerDownLeft,
  Image as ImageIcon,
  Info,
  Replace,
  RotateCcw,
  Sparkles,
  Square,
  Table2,
  Type,
  X,
} from "lucide-react";
import { nt, useNotesI18n, type NotesMessageKey } from "../i18n";
import { isValidViewportRect } from "./floatingVisibility";

export interface AnchorRect {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

export interface InlineAiPreset {
  id: string;
  label: string;
  instruction: string;
}

export interface InlineAiPopoverProps {
  open: boolean;
  hostVisible?: boolean;
  kind: "text" | "table" | "image";
  anchorRect: AnchorRect | null;
  getLiveAnchorRect?: () => AnchorRect | null;
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>;
  content?: string;
  image?: InlineAiImageInput;
  tableSelection?: InlineAiTableSelection;
  docTitle?: string;
  initialInstruction?: string;
  sessionKey: number;
  inlineGenerate?: (request: InlineAiRequest) => Promise<InlineAiResult>;
  canReplaceTarget: boolean;
  replaceLabel?: string;
  onReplace?: (text: string) => void;
  onInsertBelow: (text: string) => void;
  onSendToSidebar?: (instruction: string, generatedText?: string) => void;
  onNotify?: (
    message: string,
    variant?: "info" | "success" | "warning" | "error"
  ) => void;
  onClose: () => void;
}

const PRESET_KEYS_BY_KIND: Record<
  "text" | "table" | "image",
  Array<{ id: string; labelKey: NotesMessageKey; instructionKey: NotesMessageKey }>
> = {
  text: [
    { id: "polish", labelKey: "inlineAi.preset.polish", instructionKey: "bubble.polishPrompt" },
    { id: "concise", labelKey: "inlineAi.preset.concise", instructionKey: "bubble.concisePrompt" },
    { id: "translate-en", labelKey: "inlineAi.preset.translate", instructionKey: "bubble.translatePrompt" },
    { id: "expand", labelKey: "inlineAi.preset.expand", instructionKey: "inlineAi.preset.expandPrompt" },
  ],
  table: [
    { id: "table-sum", labelKey: "inlineAi.preset.tableSum", instructionKey: "inlineAi.preset.tableSumPrompt" },
    { id: "table-audit", labelKey: "inlineAi.preset.tableAudit", instructionKey: "inlineAi.preset.tableAuditPrompt" },
    { id: "table-format", labelKey: "inlineAi.preset.tableFormat", instructionKey: "inlineAi.preset.tableFormatPrompt" },
    { id: "table-insights", labelKey: "inlineAi.preset.tableInsights", instructionKey: "inlineAi.preset.tableInsightsPrompt" },
  ],
  image: [
    { id: "image-ocr", labelKey: "inlineAi.preset.imageOcr", instructionKey: "imageBar.ocrPrompt" },
    { id: "image-explain", labelKey: "inlineAi.preset.imageExplain", instructionKey: "inlineAi.preset.imageExplainPrompt" },
    { id: "image-caption", labelKey: "inlineAi.preset.imageCaption", instructionKey: "inlineAi.preset.imageCaptionPrompt" },
  ],
};

const KIND_META_KEYS: Record<
  "text" | "table" | "image",
  { titleKey: NotesMessageKey; placeholderKey: NotesMessageKey }
> = {
  text: {
    titleKey: "inlineAi.kindTextTitle",
    placeholderKey: "inlineAi.kindTextPlaceholder",
  },
  table: {
    titleKey: "inlineAi.kindTableTitle",
    placeholderKey: "inlineAi.kindTablePlaceholder",
  },
  image: {
    titleKey: "inlineAi.kindImageTitle",
    placeholderKey: "inlineAi.kindImagePlaceholder",
  },
};

export function extractErrorMessage(err: unknown): string {
  if (typeof err === "string") return err.trim() || nt("inlineAi.errOpFailed");
  if (err && typeof err === "object") {
    const rec = err as Record<string, unknown>;
    for (const key of ["detail", "message", "error"]) {
      const val = rec[key];
      if (typeof val === "string" && val.trim()) {
        return val.trim();
      }
    }
  }
  if (err instanceof Error && err.message) return err.message;
  return nt("inlineAi.errGeneric");
}

export function stripOuterMarkdownFence(raw: string): string {
  const trimmed = raw.trim();
  const match = /^```(?:markdown|md|gfm|text)?\s*\r?\n([\s\S]*?)\r?\n```\s*$/i.exec(
    trimmed
  );
  return match ? match[1].trim() : trimmed;
}

export function looksLikeMarkdownTable(raw: string): boolean {
  const cleaned = stripOuterMarkdownFence(raw);
  const lines = cleaned
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  if (lines.length < 2) return false;
  const hasPipeHeader = lines.some((l) => l.includes("|"));
  const hasSeparator = lines.some((l) =>
    /^\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(l)
  );
  return hasPipeHeader && hasSeparator;
}

type GenerationStatus = "idle" | "streaming" | "done" | "error";

export const InlineAiPopover: React.FC<InlineAiPopoverProps> = ({
  open,
  hostVisible = true,
  kind,
  anchorRect,
  getLiveAnchorRect,
  scrollContainerRef,
  content,
  image,
  tableSelection,
  docTitle,
  initialInstruction,
  sessionKey,
  inlineGenerate,
  canReplaceTarget,
  replaceLabel,
  onReplace,
  onInsertBelow,
  onSendToSidebar,
  onNotify,
  onClose,
}) => {
  const { t } = useNotesI18n();
  const cardRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const previewRef = useRef<HTMLDivElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const autoScrollRef = useRef(true);

  const [instruction, setInstruction] = useState("");
  const [lastInstruction, setLastInstruction] = useState("");
  const [status, setStatus] = useState<GenerationStatus>("idle");
  const [outputText, setOutputText] = useState("");
  const [modelLabel, setModelLabel] = useState<string | undefined>(undefined);
  const [resultMode, setResultMode] = useState<"replace" | "insert">("replace");
  const [wasAborted, setWasAborted] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [position, setPosition] = useState<{ top: number; left: number }>({
    top: 80,
    left: 80,
  });

  const statusRef = useRef<GenerationStatus>(status);
  statusRef.current = status;

  const presets: InlineAiPreset[] = useMemo(
    () =>
      PRESET_KEYS_BY_KIND[kind].map((p) => ({
        id: p.id,
        label: t(p.labelKey),
        instruction: t(p.instructionKey),
      })),
    [kind, t]
  );
  const meta = useMemo(
    () => ({
      title: t(KIND_META_KEYS[kind].titleKey),
      placeholder: t(KIND_META_KEYS[kind].placeholderKey),
    }),
    [kind, t]
  );

  const abortInFlight = useCallback(() => {
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  }, []);

  const runGeneration = useCallback(
    async (promptText: string) => {
      const trimmed = promptText.trim();
      if (!trimmed) return;

      abortInFlight();
      setInstruction(trimmed);
      setLastInstruction(trimmed);
      setErrorMessage(null);
      setOutputText("");
      setModelLabel(undefined);
      setWasAborted(false);
      setCopied(false);
      autoScrollRef.current = true;

      if (!inlineGenerate) {
        setStatus("error");
        setErrorMessage(nt("inlineAi.errUnavailable"));
        return;
      }

      const controller = new AbortController();
      abortControllerRef.current = controller;
      setStatus("streaming");

      let accumulated = "";
      try {
        const res = await inlineGenerate({
          kind,
          instruction: trimmed,
          content,
          image,
          tableSelection: kind === "table" ? tableSelection : undefined,
          docTitle,
          signal: controller.signal,
          onDelta: (_delta, fullText) => {
            if (controller.signal.aborted) return;
            accumulated = fullText;
            setOutputText(fullText);
          },
        });

        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }

        const finalText = (res.text || accumulated || "").trim();
        setModelLabel(res.modelLabel);
        setResultMode(res.mode);

        if (res.aborted || controller.signal.aborted) {
          if (finalText) {
            setOutputText(finalText);
            setWasAborted(true);
            setStatus("done");
          } else {
            setStatus("idle");
          }
          return;
        }

        if (!finalText) {
          setStatus("error");
          setErrorMessage(nt("inlineAi.errEmpty"));
          return;
        }

        setOutputText(finalText);
        setStatus("done");
      } catch (err) {
        if (abortControllerRef.current === controller) {
          abortControllerRef.current = null;
        }
        if (controller.signal.aborted) {
          if (accumulated.trim()) {
            setOutputText(accumulated.trim());
            setWasAborted(true);
            setStatus("done");
          } else {
            setStatus("idle");
          }
          return;
        }
        setStatus("error");
        setErrorMessage(extractErrorMessage(err));
      }
    },
    [abortInFlight, content, docTitle, image, inlineGenerate, kind, tableSelection]
  );

  // Reset state whenever a new session opens; auto-run if initialInstruction is provided
  useEffect(() => {
    if (!open) {
      abortInFlight();
      return;
    }

    abortInFlight();
    setErrorMessage(null);
    setOutputText("");
    setModelLabel(undefined);
    setWasAborted(false);
    setCopied(false);
    setResultMode(kind === "image" ? "insert" : "replace");

    if (initialInstruction && initialInstruction.trim()) {
      setInstruction(initialInstruction.trim());
      setLastInstruction(initialInstruction.trim());
      void runGeneration(initialInstruction.trim());
    } else {
      setInstruction("");
      setLastInstruction("");
      setStatus("idle");
      requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
    }

    return () => {
      abortInFlight();
    };
    // Intentionally keyed on open + sessionKey so editing props doesn't restart generation
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, sessionKey]);

  // Dismiss idle/error popovers immediately when the Notes tab becomes hidden
  // (e.g. user switched to another extension app, Settings, or Marketplace).
  // Streaming/done popovers stay hidden while inactive and resume cleanly if user returns.
  useEffect(() => {
    if (!open || hostVisible) return;
    if (statusRef.current === "idle" || statusRef.current === "error") {
      abortInFlight();
      onClose();
    }
  }, [open, hostVisible, abortInFlight, onClose]);

  // Keep card viewport-clamped as height changes while streaming, scrolling, or displaying results
  const recomputePosition = useCallback(() => {
    if (typeof window === "undefined") return;
    const live = getLiveAnchorRect?.();
    const effectiveAnchor = isValidViewportRect(live)
      ? live
      : isValidViewportRect(anchorRect)
        ? anchorRect
        : null;
    if (!effectiveAnchor) return;

    const cardWidth = Math.min(456, window.innerWidth - 24);
    const cardHeight = Math.min(
      cardRef.current?.offsetHeight || 220,
      window.innerHeight - 24
    );
    const margin = 12;

    const rawLeft = effectiveAnchor.left;
    const left = Math.max(
      margin,
      Math.min(rawLeft, window.innerWidth - cardWidth - margin)
    );

    const belowTop = effectiveAnchor.bottom + 8;
    const spaceBelow = window.innerHeight - belowTop - margin;
    const spaceAbove = effectiveAnchor.top - 8 - margin;

    let top = belowTop;
    if (spaceBelow < cardHeight && spaceAbove > spaceBelow) {
      top = Math.max(margin, effectiveAnchor.top - cardHeight - 8);
    } else {
      top = Math.max(
        margin,
        Math.min(belowTop, window.innerHeight - cardHeight - margin)
      );
    }

    setPosition((prev) =>
      Math.abs(prev.top - top) < 0.5 && Math.abs(prev.left - left) < 0.5
        ? prev
        : { top, left }
    );
  }, [anchorRect, getLiveAnchorRect]);

  useLayoutEffect(() => {
    if (!open || !hostVisible) return;
    recomputePosition();
  }, [open, hostVisible, recomputePosition, status, outputText, errorMessage]);

  useEffect(() => {
    if (!open || !hostVisible) return;
    let rafId: number | null = null;
    const scheduleRecompute = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(() => {
        rafId = null;
        recomputePosition();
      });
    };
    const scrollEl = scrollContainerRef?.current ?? null;
    scrollEl?.addEventListener("scroll", scheduleRecompute, { passive: true });
    window.addEventListener("resize", scheduleRecompute);
    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      scrollEl?.removeEventListener("scroll", scheduleRecompute);
      window.removeEventListener("resize", scheduleRecompute);
    };
  }, [open, hostVisible, scrollContainerRef, recomputePosition]);

  // Auto-scroll streamed preview to bottom unless user scrolled up
  useEffect(() => {
    if (status === "streaming" && autoScrollRef.current && previewRef.current) {
      previewRef.current.scrollTop = previewRef.current.scrollHeight;
    }
  }, [outputText, status]);

  // Escape closes (respecting shortcut recording & higher-priority modals);
  // outside click dismisses when idle or error (keeping streaming/done results safe).
  useEffect(() => {
    if (!open || !hostVisible) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const preventedOutsideEditor =
        e.defaultPrevented &&
        !(e.target instanceof HTMLElement && e.target.closest(".ProseMirror"));
      if (preventedOutsideEditor) return;
      if (document.body.dataset.shortcutRecording === "true") return;
      const activeModal = document.querySelector('[aria-modal="true"]');
      if (activeModal && (!cardRef.current || !activeModal.contains(cardRef.current))) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      abortInFlight();
      onClose();
    };

    const handleMouseDown = (e: MouseEvent) => {
      if (cardRef.current?.contains(e.target as Node)) return;
      if (statusRef.current === "idle" || statusRef.current === "error") {
        onClose();
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handleMouseDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handleMouseDown);
    };
  }, [open, hostVisible, abortInFlight, onClose]);

  const showReplaceButton = useMemo(() => {
    if (!canReplaceTarget || !onReplace || kind === "image") return false;
    if (kind === "table") {
      return looksLikeMarkdownTable(outputText);
    }
    return resultMode !== "insert";
  }, [canReplaceTarget, kind, onReplace, outputText, resultMode]);

  const isMergeBoundaryNotice = useMemo(() => {
    if (kind !== "table" || status !== "done" || !outputText || showReplaceButton) {
      return false;
    }
    return (
      /合并|merge/i.test(lastInstruction) ||
      /不支持.*合并|cannot.*merge/i.test(outputText)
    );
  }, [kind, lastInstruction, outputText, showReplaceButton, status]);

  const handleClose = useCallback(() => {
    abortInFlight();
    onClose();
  }, [abortInFlight, onClose]);

  const handleStop = useCallback(() => {
    abortInFlight();
  }, [abortInFlight]);

  const handleCopy = useCallback(async () => {
    if (!outputText) return;
    try {
      await navigator.clipboard.writeText(outputText);
      setCopied(true);
      onNotify?.(nt("toast.copiedAiContent"), "success");
      setTimeout(() => setCopied(false), 1800);
    } catch {
      onNotify?.(nt("toast.copyManualHint"), "warning");
    }
  }, [outputText, onNotify]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (status === "streaming") return;
    void runGeneration(instruction);
  };

  if (!open || !hostVisible || !isValidViewportRect(anchorRect) || typeof document === "undefined") {
    return null;
  }

  const KindIcon = kind === "table" ? Table2 : kind === "image" ? ImageIcon : Type;
  const effectiveReplaceLabel =
    replaceLabel ||
    (kind === "table" ? t("inlineAi.replaceTable") : t("inlineAi.replaceSelection"));

  return createPortal(
    <div
      ref={cardRef}
      className="uo-inline-ai-card"
      style={{ top: position.top, left: position.left }}
      role="dialog"
      aria-label={meta.title}
    >
      {/* Top Header */}
      <div className="uo-inline-ai-header">
        <div className="flex items-center gap-1.5 min-w-0">
          <span
            className={`uo-inline-ai-badge ${status === "streaming" ? "is-pulsing" : ""}`}
          >
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>{meta.title}</span>
          </span>
          {kind === "table" && tableSelection?.summary ? (
            <span
              className="uo-inline-ai-badge is-selection"
              title={tableSelection.summary}
            >
              <Table2 className="w-3 h-3 shrink-0" />
              <span className="truncate">{tableSelection.summary}</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 text-[11px] text-[var(--uo-text-muted)] truncate">
              <KindIcon className="w-3 h-3 shrink-0 opacity-75" />
              {kind === "text" && content
                ? t("inlineAi.charCount", { count: content.length })
                : kind === "table"
                  ? t("inlineAi.currentTable")
                  : image?.alt || t("inlineAi.currentImage")}
            </span>
          )}
          {modelLabel && (
            <span
              className="uo-inline-ai-model-tag"
              title={t("inlineAi.modelTooltip", { model: modelLabel })}
            >
              {modelLabel}
            </span>
          )}
        </div>

        <button
          type="button"
          className="uo-inline-ai-close"
          title={t("inlineAi.closeTooltip")}
          aria-label={t("common.close")}
          onClick={handleClose}
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Prompt Input Bar */}
      <form className="uo-inline-ai-form" onSubmit={handleSubmit}>
        <input
          ref={inputRef}
          type="text"
          className="uo-inline-ai-input"
          value={instruction}
          onChange={(e) => setInstruction(e.target.value)}
          disabled={status === "streaming"}
          placeholder={meta.placeholder}
        />
        {status === "streaming" ? (
          <button
            type="button"
            className="uo-inline-ai-stop-btn"
            onClick={handleStop}
            title={t("inlineAi.stopTooltip")}
          >
            <Square className="w-3 h-3 fill-current" />
            <span>{t("common.stop")}</span>
          </button>
        ) : (
          <button
            type="submit"
            className="uo-inline-ai-submit-btn"
            disabled={!instruction.trim()}
            title={t("inlineAi.sendTooltip")}
          >
            <CornerDownLeft className="w-3.5 h-3.5" />
          </button>
        )}
      </form>

      {/* Preset Chips (visible in idle / error / done so user can 1-click re-run) */}
      {status !== "streaming" && (
        <div className="uo-inline-ai-presets">
          {presets.map((preset) => (
            <button
              key={preset.id}
              type="button"
              className="uo-inline-ai-chip"
              onClick={() => void runGeneration(preset.instruction)}
            >
              <Sparkles className="w-3 h-3 shrink-0 opacity-80" />
              <span>{preset.label}</span>
            </button>
          ))}
        </div>
      )}

      {/* Streaming Shimmer & Live Status */}
      {status === "streaming" && (
        <div className="uo-inline-ai-streaming-banner">
          <div className="uo-ai-shimmer-track">
            <div className="uo-ai-shimmer-bar" />
          </div>
          <div className="flex items-center justify-between gap-2 pt-2">
            <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[var(--uo-accent)]">
              <Sparkles className="w-3.5 h-3.5 uo-ai-sparkle-pulse" />
              <span>{t("inlineAi.streaming")}</span>
            </span>
            <span className="text-[11px] text-[var(--uo-text-muted)]">
              {t("inlineAi.escToAbort")}
            </span>
          </div>
        </div>
      )}

      {/* Live / Final Preview Box */}
      {(status === "streaming" || status === "done") && outputText && (
        isMergeBoundaryNotice ? (
          <div
            ref={previewRef}
            className="uo-inline-ai-boundary-box"
            role="status"
          >
            <Info className="w-4 h-4 shrink-0 mt-0.5 text-[var(--uo-accent)]" />
            <div className="min-w-0 flex-1 whitespace-pre-wrap break-words">
              {outputText}
            </div>
          </div>
        ) : (
          <div
            ref={previewRef}
            className={`uo-inline-ai-preview ${
              looksLikeMarkdownTable(outputText) ||
              (kind === "table" && status === "streaming" && outputText.includes("|"))
                ? "is-mono"
                : ""
            }`}
            onScroll={(e) => {
              const el = e.currentTarget;
              const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 28;
              autoScrollRef.current = nearBottom;
            }}
          >
            {outputText}
          </div>
        )
      )}

      {/* Error State Banner */}
      {status === "error" && errorMessage && (
        <div className="uo-inline-ai-error">
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <div className="text-[12px] leading-relaxed break-words">{errorMessage}</div>
          </div>
          <div className="flex items-center justify-between gap-2 pt-2">
            <div className="flex items-center gap-1.5">
              {lastInstruction && (
                <button
                  type="button"
                  className="uo-inline-ai-action-secondary"
                  onClick={() => void runGeneration(lastInstruction)}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{t("common.retry")}</span>
                </button>
              )}
              <button
                type="button"
                className="uo-inline-ai-action-secondary"
                onClick={handleClose}
              >
                {t("common.close")}
              </button>
            </div>
            {onSendToSidebar && (
              <button
                type="button"
                className="uo-inline-ai-sidebar-link"
                onClick={() => {
                  onSendToSidebar(lastInstruction || instruction);
                  handleClose();
                }}
              >
                <span>{t("inlineAi.toSidebar")}</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Result Actions Footer */}
      {status === "done" && outputText && (
        <div className="uo-inline-ai-footer">
          {wasAborted && (
            <div className="text-[11px] text-[var(--uo-text-muted)] mb-1.5">
              {t("inlineAi.stoppedNote")}
            </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {isMergeBoundaryNotice ? (
                <>
                  <button
                    type="button"
                    className="uo-inline-ai-action-primary"
                    onClick={() => void runGeneration(t("inlineAi.semanticMergePrompt"))}
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{t("inlineAi.semanticMergeFallback")}</span>
                  </button>
                  <button
                    type="button"
                    className="uo-inline-ai-action-secondary"
                    onClick={handleClose}
                  >
                    <span>{t("inlineAi.keepOriginalTable")}</span>
                  </button>
                  <button
                    type="button"
                    className="uo-inline-ai-action-secondary"
                    onClick={() => {
                      onInsertBelow(outputText);
                      handleClose();
                    }}
                  >
                    <ArrowDownToLine className="w-3.5 h-3.5" />
                    <span>{t("inlineAi.insertBelow")}</span>
                  </button>
                </>
              ) : showReplaceButton ? (
                <>
                  <button
                    type="button"
                    className="uo-inline-ai-action-primary"
                    onClick={() => {
                      onReplace?.(outputText);
                      handleClose();
                    }}
                  >
                    <Replace className="w-3.5 h-3.5" />
                    <span>{effectiveReplaceLabel}</span>
                  </button>
                  <button
                    type="button"
                    className="uo-inline-ai-action-secondary"
                    onClick={() => {
                      onInsertBelow(outputText);
                      handleClose();
                    }}
                  >
                    <ArrowDownToLine className="w-3.5 h-3.5" />
                    <span>{t("inlineAi.insertBelow")}</span>
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  className="uo-inline-ai-action-primary"
                  onClick={() => {
                    onInsertBelow(outputText);
                    handleClose();
                  }}
                >
                  <ArrowDownToLine className="w-3.5 h-3.5" />
                  <span>{t("inlineAi.insertBelow")}</span>
                </button>
              )}

              <button
                type="button"
                className="uo-inline-ai-action-secondary"
                onClick={() => void handleCopy()}
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                    <span>{t("common.copied")}</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>{t("common.copy")}</span>
                  </>
                )}
              </button>

              {lastInstruction && (
                <button
                  type="button"
                  className="uo-inline-ai-action-secondary"
                  onClick={() => void runGeneration(lastInstruction)}
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>{t("common.retry")}</span>
                </button>
              )}

              {!isMergeBoundaryNotice && (
                <button
                  type="button"
                  className="uo-inline-ai-action-ghost"
                  onClick={handleClose}
                >
                  {t("common.discard")}
                </button>
              )}
            </div>

            {onSendToSidebar && (
              <button
                type="button"
                className="uo-inline-ai-sidebar-link"
                title={t("inlineAi.continueSidebarTooltip")}
                onClick={() => {
                  onSendToSidebar(lastInstruction || instruction, outputText);
                  handleClose();
                }}
              >
                <span>{t("inlineAi.toSidebar")}</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
          </div>
        </div>
      )}

      {/* Subtle footer link in idle state */}
      {status === "idle" && onSendToSidebar && (
        <div className="uo-inline-ai-idle-footer">
          <span className="text-[11px] text-[var(--uo-text-muted)]">
            {t("inlineAi.idleHint")}
          </span>
          <button
            type="button"
            className="uo-inline-ai-sidebar-link"
            onClick={() => {
              onSendToSidebar(instruction);
              handleClose();
            }}
          >
            <span>{t("inlineAi.toSidebar")}</span>
            <ArrowRight className="w-3 h-3" />
          </button>
        </div>
      )}
    </div>,
    document.body
  );
};
