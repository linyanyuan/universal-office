import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import {
  Bold,
  Check,
  ChevronDown,
  Code,
  Highlighter,
  Italic,
  Link2,
  Sparkles,
  Strikethrough,
  Underline as UnderlineIcon,
  Unlink,
  X,
} from "lucide-react";

import type { AnchorRect } from "./InlineAiPopover";
import {
  getScrollClipRect,
  getVisibleSelectionRect,
  isEditorActuallyFocused,
  isEditorDomVisible,
} from "./floatingVisibility";
import { useNotesI18n, type NotesMessageKey } from "../i18n";

export interface SelectionAiPayload {
  from: number;
  to: number;
  text: string;
  anchorRect: AnchorRect;
  instruction?: string;
}

export interface SelectionBubbleBarProps {
  editor: Editor | null;
  readOnly?: boolean;
  disabled?: boolean;
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>;
  onOpenInlineAi: (payload: SelectionAiPayload) => void;
}

const SELECTION_AI_ACTION_KEYS: Array<{
  id: string;
  labelKey: NotesMessageKey;
  descKey: NotesMessageKey;
  instructionKey: NotesMessageKey;
}> = [
  {
    id: "polish",
    labelKey: "bubble.polishLabel",
    descKey: "bubble.polishDesc",
    instructionKey: "bubble.polishPrompt",
  },
  {
    id: "concise",
    labelKey: "bubble.conciseLabel",
    descKey: "bubble.conciseDesc",
    instructionKey: "bubble.concisePrompt",
  },
  {
    id: "translate-en",
    labelKey: "bubble.translateLabel",
    descKey: "bubble.translateDesc",
    instructionKey: "bubble.translatePrompt",
  },
];

interface BubblePosition {
  top: number;
  left: number;
  from: number;
  to: number;
  selectedText: string;
  anchorRect: AnchorRect;
}

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^(https?:\/\/|mailto:|tel:|\/|#)/i.test(trimmed)) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

export const SelectionBubbleBar: React.FC<SelectionBubbleBarProps> = ({
  editor,
  readOnly = false,
  disabled = false,
  scrollContainerRef,
  onOpenInlineAi,
}) => {
  const { t } = useNotesI18n();
  const barRef = useRef<HTMLDivElement | null>(null);
  const linkInputRef = useRef<HTMLInputElement | null>(null);

  const [pos, setPos] = useState<BubblePosition | null>(null);
  const [linkEditing, setLinkEditing] = useState(false);
  const [linkValue, setLinkValue] = useState("");
  const [aiMenuOpen, setAiMenuOpen] = useState(false);
  const [, setFormatTick] = useState(0);

  const posRef = useRef<BubblePosition | null>(null);
  posRef.current = pos;
  const linkEditingRef = useRef(false);
  linkEditingRef.current = linkEditing;
  const aiMenuOpenRef = useRef(false);
  aiMenuOpenRef.current = aiMenuOpen;
  const pointerSessionRef = useRef<{
    mode: "editor" | "outside";
    startFrom: number;
    startTo: number;
  } | null>(null);
  const dismissedSelectionKeyRef = useRef<string | null>(null);
  const releaseRafRef = useRef<number | null>(null);

  const computeBubbleCoords = useCallback(
    (anchorRect: AnchorRect, widthEstimate: number) => {
      const clip = getScrollClipRect(scrollContainerRef?.current ?? null);
      const barHeight = barRef.current?.offsetHeight || 36;
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const horizMargin = widthEstimate >= vw - 24 ? 8 : 12;
      const centerX = (anchorRect.left + anchorRect.right) / 2;
      const clampedLeft = Math.max(
        horizMargin,
        Math.min(centerX - widthEstimate / 2, vw - widthEstimate - horizMargin)
      );

      const minTop = Math.max(12, clip.top + 6);
      const maxTop = Math.max(minTop, Math.min(vh - barHeight - 12, clip.bottom - barHeight - 6));
      const aboveTop = anchorRect.top - barHeight - 8;
      const belowTop = anchorRect.bottom + 8;

      let top: number;
      if (aboveTop >= minTop) {
        top = Math.min(aboveTop, maxTop);
      } else if (belowTop <= maxTop) {
        top = Math.max(minTop, belowTop);
      } else {
        top = minTop;
      }

      return { top, left: clampedLeft };
    },
    [scrollContainerRef]
  );

  const updateBubble = useCallback(
    (options?: { bumpFormatTick?: boolean }) => {
      if (!editor || readOnly || disabled || editor.isDestroyed) {
        setPos(null);
        setLinkEditing(false);
        setAiMenuOpen(false);
        return;
      }

      // Guard against hidden keep-alive tabs (display: none) where coordsAtPos returns (0,0,0,0)
      if (!isEditorDomVisible(editor)) {
        setPos(null);
        setLinkEditing(false);
        setAiMenuOpen(false);
        return;
      }

      // Never resurrect floating bar over an unfocused editor (e.g. clicking Title, AI sidebar,
      // another extension app, or split pane). Always verify actual DOM focus, not just Tiptap's flag.
      if (!isEditorActuallyFocused(editor) && !linkEditingRef.current) {
        setPos(null);
        setAiMenuOpen(false);
        return;
      }

      // Wait until the user finishes dragging with the mouse before showing the floating bar
      if (pointerSessionRef.current) {
        if (!linkEditingRef.current) {
          setPos(null);
          setAiMenuOpen(false);
        }
        return;
      }

      const { selection } = editor.state;
      const isTextSelection = selection instanceof TextSelection;
      if (!isTextSelection || selection.empty || editor.isActive("codeBlock")) {
        dismissedSelectionKeyRef.current = null;
        if (!linkEditingRef.current) {
          setPos(null);
          setAiMenuOpen(false);
        }
        return;
      }

      const { from, to } = selection;
      const selectionKey = `${from}:${to}`;
      if (dismissedSelectionKeyRef.current === selectionKey && !linkEditingRef.current) {
        setPos(null);
        setAiMenuOpen(false);
        return;
      }
      if (dismissedSelectionKeyRef.current && dismissedSelectionKeyRef.current !== selectionKey) {
        dismissedSelectionKeyRef.current = null;
      }

      const selectedText = editor.state.doc.textBetween(from, to, "\n").trim();
      if (!selectedText) {
        if (!linkEditingRef.current) {
          setPos(null);
          setAiMenuOpen(false);
        }
        return;
      }

      const clip = getScrollClipRect(scrollContainerRef?.current ?? null);
      const anchorRect = getVisibleSelectionRect(editor, from, to, clip);
      if (!anchorRect) {
        if (!linkEditingRef.current) {
          setPos(null);
          setAiMenuOpen(false);
        }
        return;
      }

      const estimatedWidth = barRef.current?.offsetWidth || 356;
      const { top, left } = computeBubbleCoords(anchorRect, estimatedWidth);

      setPos((prev) => {
        if (prev && prev.selectedText !== selectedText) {
          setAiMenuOpen(false);
        }
        if (
          prev &&
          Math.abs(prev.top - top) < 0.5 &&
          Math.abs(prev.left - left) < 0.5 &&
          prev.from === from &&
          prev.to === to &&
          prev.selectedText === selectedText
        ) {
          return prev;
        }
        return { top, left, from, to, selectedText, anchorRect };
      });
      if (options?.bumpFormatTick) {
        setFormatTick((n) => (n + 1) % 100000);
      }
    },
    [editor, readOnly, disabled, scrollContainerRef, computeBubbleCoords]
  );

  // Refine horizontal/vertical clamping with actual rendered width before first paint
  useLayoutEffect(() => {
    if (!pos || !barRef.current) return;
    const actualWidth = barRef.current.offsetWidth;
    if (!actualWidth) return;
    const { top, left } = computeBubbleCoords(pos.anchorRect, actualWidth);
    if (Math.abs(left - pos.left) >= 1 || Math.abs(top - pos.top) >= 1) {
      setPos((prev) => (prev ? { ...prev, top, left } : prev));
    }
  }, [pos, linkEditing, computeBubbleCoords]);

  useEffect(() => {
    if (!editor || readOnly || disabled) {
      pointerSessionRef.current = null;
      dismissedSelectionKeyRef.current = null;
      setPos(null);
      setLinkEditing(false);
      setAiMenuOpen(false);
      return;
    }

    const handleSelectionOrTransaction = () => {
      updateBubble({ bumpFormatTick: true });
    };

    const handleBlur = ({ event }: { event: FocusEvent }) => {
      const related = event.relatedTarget as HTMLElement | null;
      if (related && barRef.current?.contains(related)) {
        return;
      }
      if (!linkEditingRef.current) {
        setPos(null);
        setAiMenuOpen(false);
      }
    };

    const handleScroll = () => {
      if (!linkEditingRef.current) {
        updateBubble();
      }
    };

    const handlePointerDown = (event: PointerEvent) => {
      if (event.pointerType === "touch" || event.button !== 0) return;
      const target = event.target as HTMLElement | null;
      if (!target) return;
      // Clicking inside the bubble bar itself should never hide it
      if (barRef.current?.contains(target)) return;
      // Clicking the docked formatting ribbon or its popovers while text is selected:
      // - Direct format buttons (Bold/Italic/Color primary click) keep the bubble bar steady (no flicker).
      // - Dropdown popover triggers (`[data-popover-trigger]`) dismiss the bubble bar cleanly so the
      //   toolbar dropdown never overlaps it.
      if (target.closest(".uo-editor-ribbon-host, .uo-toolbar-popover")) {
        if (target.closest("[data-popover-trigger]") && !linkEditingRef.current) {
          const { from, to } = editor.state.selection;
          if (from !== to) {
            dismissedSelectionKeyRef.current = `${from}:${to}`;
          }
          setPos(null);
          setAiMenuOpen(false);
        }
        return;
      }

      const startedInsideEditor =
        !editor.isDestroyed && editor.view.dom.contains(target);
      const { from, to } = editor.state.selection;

      if (startedInsideEditor) {
        dismissedSelectionKeyRef.current = null;
        pointerSessionRef.current = {
          mode: "editor",
          startFrom: from,
          startTo: to,
        };
      } else {
        // Clicking outside ProseMirror (e.g. blank paper margin left/right of text,
        // scrollbar, sidebar, header, or another app) dismisses the bubble cleanly.
        if (from !== to) {
          dismissedSelectionKeyRef.current = `${from}:${to}`;
        }
        pointerSessionRef.current = {
          mode: "outside",
          startFrom: from,
          startTo: to,
        };
      }

      if (releaseRafRef.current !== null) {
        cancelAnimationFrame(releaseRafRef.current);
        releaseRafRef.current = null;
      }
      if (!linkEditingRef.current) {
        setPos(null);
        setAiMenuOpen(false);
      }
    };

    const finishPointerSelection = () => {
      const session = pointerSessionRef.current;
      if (!session) return;
      pointerSessionRef.current = null;
      if (releaseRafRef.current !== null) {
        cancelAnimationFrame(releaseRafRef.current);
      }
      releaseRafRef.current = requestAnimationFrame(() => {
        releaseRafRef.current = null;
        if (!editor || editor.isDestroyed) return;
        const { from, to, empty } = editor.state.selection;
        if (session.mode === "outside") {
          // Only re-open if the user dragged from the paper margin into the editor
          // to form a genuinely new non-empty selection; simple margin clicks stay dismissed.
          if (empty || (from === session.startFrom && to === session.startTo)) {
            return;
          }
          dismissedSelectionKeyRef.current = null;
        }
        updateBubble({ bumpFormatTick: true });
      });
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const insideEditor =
        e.target instanceof Node &&
        Boolean(editor && !editor.isDestroyed && editor.view.dom.contains(e.target));
      if (e.defaultPrevented && !insideEditor) return;
      if (document.body.dataset.shortcutRecording === "true") return;
      const activeModal = document.querySelector('[aria-modal="true"]');
      if (activeModal && (!barRef.current || !activeModal.contains(barRef.current))) {
        return;
      }
      if (aiMenuOpenRef.current) {
        e.preventDefault();
        e.stopPropagation();
        setAiMenuOpen(false);
        return;
      }
      if (!linkEditingRef.current && posRef.current !== null && editor && !editor.isDestroyed) {
        const { from, to, empty } = editor.state.selection;
        if (!empty) {
          e.preventDefault();
          e.stopPropagation();
          dismissedSelectionKeyRef.current = `${from}:${to}`;
          setPos(null);
        }
      }
    };

    const scrollEl = scrollContainerRef?.current ?? null;
    editor.on("selectionUpdate", handleSelectionOrTransaction);
    editor.on("transaction", handleSelectionOrTransaction);
    editor.on("blur", handleBlur);
    document.addEventListener("pointerdown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("pointerup", finishPointerSelection);
    window.addEventListener("pointercancel", finishPointerSelection);
    window.addEventListener("mouseup", finishPointerSelection);
    window.addEventListener("blur", finishPointerSelection);
    scrollEl?.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", handleScroll);

    return () => {
      pointerSessionRef.current = null;
      if (releaseRafRef.current !== null) {
        cancelAnimationFrame(releaseRafRef.current);
        releaseRafRef.current = null;
      }
      editor.off("selectionUpdate", handleSelectionOrTransaction);
      editor.off("transaction", handleSelectionOrTransaction);
      editor.off("blur", handleBlur);
      document.removeEventListener("pointerdown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("pointerup", finishPointerSelection);
      window.removeEventListener("pointercancel", finishPointerSelection);
      window.removeEventListener("mouseup", finishPointerSelection);
      window.removeEventListener("blur", finishPointerSelection);
      scrollEl?.removeEventListener("scroll", handleScroll);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", handleScroll);
    };
  }, [editor, readOnly, disabled, scrollContainerRef, updateBubble]);

  // Close link input when clicking outside
  useEffect(() => {
    if (!linkEditing) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setLinkEditing(false);
        setPos(null);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => document.removeEventListener("mousedown", handlePointerDown);
  }, [linkEditing]);

  // Close Pi Agent quick-action popover on outside click (Escape handled above)
  useEffect(() => {
    if (!aiMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setAiMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [aiMenuOpen]);

  useEffect(() => {
    if (linkEditing) {
      requestAnimationFrame(() => {
        linkInputRef.current?.focus();
        linkInputRef.current?.select();
      });
    }
  }, [linkEditing]);

  if (!editor || !pos || readOnly || disabled || typeof document === "undefined") {
    return null;
  }

  const preventFocusLoss = (e: React.MouseEvent) => {
    e.preventDefault();
  };

  const openLinkEditor = () => {
    const existingHref = (editor.getAttributes("link").href as string | undefined) || "";
    setAiMenuOpen(false);
    setLinkValue(existingHref);
    setLinkEditing(true);
  };

  const applyLink = (e?: React.FormEvent) => {
    e?.preventDefault();
    const normalized = normalizeUrl(linkValue);
    if (!normalized) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
    } else {
      editor.chain().focus().extendMarkRange("link").setLink({ href: normalized }).run();
    }
    setLinkEditing(false);
  };

  const removeLink = () => {
    editor.chain().focus().extendMarkRange("link").unsetLink().run();
    setLinkEditing(false);
  };

  return createPortal(
    <div
      ref={barRef}
      className="uo-bubble-bar"
      style={{ top: pos.top, left: pos.left }}
      role="toolbar"
      aria-label={t("bubble.aria")}
    >
      {linkEditing ? (
        <form className="uo-bubble-link-form" onSubmit={applyLink}>
          <input
            ref={linkInputRef}
            type="text"
            className="uo-bubble-link-input"
            value={linkValue}
            onChange={(e) => setLinkValue(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setLinkEditing(false);
                editor.commands.focus();
              }
            }}
            placeholder="https://..."
          />
          <button
            type="submit"
            className="uo-bubble-btn is-active"
            title={t("bubble.applyLink")}
          >
            <Check className="w-3.5 h-3.5" />
          </button>
          {editor.isActive("link") && (
            <button
              type="button"
              className="uo-bubble-btn"
              title={t("bubble.removeLink")}
              onClick={removeLink}
            >
              <Unlink className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            className="uo-bubble-btn"
            title={t("common.cancel")}
            onClick={() => {
              setLinkEditing(false);
              editor.commands.focus();
            }}
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </form>
      ) : (
        <>
          <button
            type="button"
            className={`uo-bubble-btn ${editor.isActive("bold") ? "is-active" : ""}`}
            title={t("toolbar.boldShort")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().toggleBold().run()}
          >
            <Bold className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className={`uo-bubble-btn ${editor.isActive("italic") ? "is-active" : ""}`}
            title={t("toolbar.italicShort")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().toggleItalic().run()}
          >
            <Italic className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className={`uo-bubble-btn ${editor.isActive("underline") ? "is-active" : ""}`}
            title={t("toolbar.underline")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().toggleUnderline().run()}
          >
            <UnderlineIcon className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className={`uo-bubble-btn ${editor.isActive("strike") ? "is-active" : ""}`}
            title={t("toolbar.strike")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().toggleStrike().run()}
          >
            <Strikethrough className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className={`uo-bubble-btn ${editor.isActive("code") ? "is-active" : ""}`}
            title={t("toolbar.inlineCode")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().toggleCode().run()}
          >
            <Code className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className={`uo-bubble-btn ${editor.isActive("highlight") ? "is-active" : ""}`}
            title={t("toolbar.highlightShort")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().toggleHighlight().run()}
          >
            <Highlighter className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className={`uo-bubble-btn ${editor.isActive("link") ? "is-active" : ""}`}
            title={t("bubble.setLink")}
            onMouseDown={preventFocusLoss}
            onClick={openLinkEditor}
          >
            <Link2 className="w-3.5 h-3.5" />
          </button>

          <span className="uo-editor-toolbar-sep" aria-hidden="true" />

          <div className="relative inline-flex items-center">
            <div className="inline-flex items-center rounded-[5px] overflow-hidden bg-[color-mix(in_srgb,var(--uo-accent)_12%,transparent)]">
              <button
                type="button"
                className="uo-bubble-ai-btn rounded-none bg-transparent"
                title={t("bubble.askAiTooltip")}
                onMouseDown={preventFocusLoss}
                onClick={() => {
                  const payload: SelectionAiPayload = {
                    from: pos.from,
                    to: pos.to,
                    text: pos.selectedText,
                    anchorRect: pos.anchorRect,
                  };
                  setAiMenuOpen(false);
                  setPos(null);
                  onOpenInlineAi(payload);
                }}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>{t("bubble.askAi")}</span>
              </button>
              <span
                className="w-px h-3.5 bg-[color-mix(in_srgb,var(--uo-accent)_26%,transparent)]"
                aria-hidden="true"
              />
              <button
                type="button"
                className={`uo-bubble-ai-btn rounded-none px-1.5 bg-transparent ${
                  aiMenuOpen ? "!bg-[var(--uo-accent)] !text-white" : ""
                }`}
                title={t("bubble.aiQuickActions")}
                aria-label={t("bubble.aiQuickActions")}
                aria-expanded={aiMenuOpen}
                aria-haspopup="menu"
                onMouseDown={preventFocusLoss}
                onClick={() => setAiMenuOpen((prev) => !prev)}
              >
                <ChevronDown className="w-3 h-3" />
              </button>
            </div>

            {aiMenuOpen && (
              <div
                role="menu"
                aria-label={t("bubble.aiMenuTitle")}
                className={`absolute right-0 w-[216px] rounded-[8px] border border-[var(--uo-border)] bg-[var(--uo-bg-elevated)] shadow-lg p-1 z-[70] ${
                  window.innerHeight - pos.top < 180
                    ? "bottom-full mb-1.5"
                    : "top-full mt-1.5"
                }`}
              >
                <div className="uo-popover-title px-2 py-1">{t("bubble.aiMenuTitle")}</div>
                {SELECTION_AI_ACTION_KEYS.map((action) => (
                  <button
                    key={action.id}
                    type="button"
                    role="menuitem"
                    className="uo-popover-ai-item"
                    onMouseDown={preventFocusLoss}
                    onClick={() => {
                      const payload: SelectionAiPayload = {
                        from: pos.from,
                        to: pos.to,
                        text: pos.selectedText,
                        anchorRect: pos.anchorRect,
                        instruction: t(action.instructionKey),
                      };
                      setAiMenuOpen(false);
                      setPos(null);
                      onOpenInlineAi(payload);
                    }}
                  >
                    <Sparkles className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary shrink-0 mt-0.5" />
                    <span className="flex flex-col min-w-0 text-left">
                      <span className="text-[12px] font-medium leading-tight">
                        {t(action.labelKey)}
                      </span>
                      <span className="text-[11px] opacity-65 leading-tight mt-0.5">
                        {t(action.descKey)}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>,
    document.body
  );
};
