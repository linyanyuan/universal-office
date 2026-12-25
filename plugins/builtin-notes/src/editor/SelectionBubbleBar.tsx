import React, { useCallback, useEffect, useRef, useState } from "react";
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
  onOpenInlineAi,
}) => {
  const { t } = useNotesI18n();
  const barRef = useRef<HTMLDivElement | null>(null);
  const linkInputRef = useRef<HTMLInputElement | null>(null);

  const [pos, setPos] = useState<BubblePosition | null>(null);
  const [linkEditing, setLinkEditing] = useState(false);
  const [linkValue, setLinkValue] = useState("");
  const [aiMenuOpen, setAiMenuOpen] = useState(false);
  const [, setTick] = useState(0);

  const linkEditingRef = useRef(false);
  linkEditingRef.current = linkEditing;
  const isPointerSelectingRef = useRef(false);
  const releaseRafRef = useRef<number | null>(null);

  const updateBubble = useCallback(() => {
    if (!editor || readOnly || disabled || editor.isDestroyed) {
      setPos(null);
      setLinkEditing(false);
      setAiMenuOpen(false);
      return;
    }

    // Never resurrect floating bar over an unfocused editor (e.g. clicking Title, AI sidebar, or split pane)
    if (!editor.isFocused && !linkEditingRef.current) {
      setPos(null);
      setAiMenuOpen(false);
      return;
    }

    // Wait until the user finishes dragging with the mouse before showing the floating bar
    if (isPointerSelectingRef.current) {
      if (!linkEditingRef.current) {
        setPos(null);
        setAiMenuOpen(false);
      }
      return;
    }

    const { selection } = editor.state;
    const isTextSelection = selection instanceof TextSelection;
    if (!isTextSelection || selection.empty || editor.isActive("codeBlock")) {
      if (!linkEditingRef.current) {
        setPos(null);
        setAiMenuOpen(false);
      }
      return;
    }

    const { from, to } = selection;
    const selectedText = editor.state.doc.textBetween(from, to, "\n").trim();
    if (!selectedText) {
      if (!linkEditingRef.current) {
        setPos(null);
        setAiMenuOpen(false);
      }
      return;
    }

    try {
      const start = editor.view.coordsAtPos(from);
      const end = editor.view.coordsAtPos(to);
      const centerX = (start.left + end.right) / 2;
      const estimatedWidth = barRef.current?.offsetWidth || 356;
      const clampedLeft = Math.max(
        12,
        Math.min(centerX - estimatedWidth / 2, window.innerWidth - estimatedWidth - 12)
      );

      const aboveTop = Math.min(start.top, end.top) - 44;
      const belowTop = Math.max(start.bottom, end.bottom) + 8;
      const top = aboveTop >= 12 ? aboveTop : belowTop;

      const anchorRect: AnchorRect = {
        top: Math.min(start.top, end.top),
        bottom: Math.max(start.bottom, end.bottom),
        left: Math.min(start.left, end.left),
        right: Math.max(start.right, end.right),
      };

      setPos((prev) => {
        if (prev && prev.selectedText !== selectedText) {
          setAiMenuOpen(false);
        }
        return { top, left: clampedLeft, from, to, selectedText, anchorRect };
      });
      setTick((n) => (n + 1) % 100000);
    } catch {
      setPos(null);
      setAiMenuOpen(false);
    }
  }, [editor, readOnly, disabled]);

  useEffect(() => {
    if (!editor || readOnly || disabled) {
      setPos(null);
      setLinkEditing(false);
      setAiMenuOpen(false);
      return;
    }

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
      if (barRef.current?.contains(event.target as Node)) return;
      isPointerSelectingRef.current = true;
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
      if (!isPointerSelectingRef.current) return;
      isPointerSelectingRef.current = false;
      if (releaseRafRef.current !== null) {
        cancelAnimationFrame(releaseRafRef.current);
      }
      releaseRafRef.current = requestAnimationFrame(() => {
        releaseRafRef.current = null;
        updateBubble();
      });
    };

    editor.on("selectionUpdate", updateBubble);
    editor.on("transaction", updateBubble);
    editor.on("blur", handleBlur);
    document.addEventListener("pointerdown", handlePointerDown, true);
    window.addEventListener("pointerup", finishPointerSelection);
    window.addEventListener("pointercancel", finishPointerSelection);
    window.addEventListener("mouseup", finishPointerSelection);
    window.addEventListener("blur", finishPointerSelection);
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", handleScroll);

    return () => {
      isPointerSelectingRef.current = false;
      if (releaseRafRef.current !== null) {
        cancelAnimationFrame(releaseRafRef.current);
        releaseRafRef.current = null;
      }
      editor.off("selectionUpdate", updateBubble);
      editor.off("transaction", updateBubble);
      editor.off("blur", handleBlur);
      document.removeEventListener("pointerdown", handlePointerDown, true);
      window.removeEventListener("pointerup", finishPointerSelection);
      window.removeEventListener("pointercancel", finishPointerSelection);
      window.removeEventListener("mouseup", finishPointerSelection);
      window.removeEventListener("blur", finishPointerSelection);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", handleScroll);
    };
  }, [editor, readOnly, disabled, updateBubble]);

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

  // Close Pi Agent quick-action popover on outside click or Escape
  useEffect(() => {
    if (!aiMenuOpen) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        setAiMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setAiMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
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
