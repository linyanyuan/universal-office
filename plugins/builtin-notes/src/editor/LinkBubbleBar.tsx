import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import {
  Check,
  Copy,
  ExternalLink,
  Pencil,
  Unlink,
  X,
} from "lucide-react";
import { nt, useNotesI18n } from "../i18n";
import {
  isEditorActuallyFocused,
  isEditorDomVisible,
  isValidViewportRect,
} from "./floatingVisibility";

export interface LinkBubbleBarProps {
  editor: Editor | null;
  readOnly?: boolean;
  disabled?: boolean;
  onNotify?: (
    msg: string,
    variant?: "info" | "success" | "warning" | "error"
  ) => void;
}

interface ActiveLinkState {
  href: string;
  source: "caret" | "hover";
  anchorRect: DOMRect;
  hoverEl: HTMLAnchorElement | null;
}

const HOVER_CLOSE_DELAY_MS = 220;
const VIEWPORT_MARGIN = 12;

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^(https?:\/\/|mailto:|tel:|\/|#)/i.test(trimmed)) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

function isSafeOpenHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed) return false;
  if (/^(https?:\/\/|mailto:|tel:|\/|#)/i.test(trimmed)) {
    return true;
  }
  return !/^[a-zA-Z][a-zA-Z\d+.-]*:/.test(trimmed);
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below for restricted webviews
  }

  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-9999px";
    textarea.style.left = "-9999px";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function focusAnchorInEditor(editor: Editor, anchorEl: HTMLAnchorElement): boolean {
  if (editor.isDestroyed || !editor.view.dom.contains(anchorEl)) return false;
  try {
    const targetNode = anchorEl.firstChild ?? anchorEl;
    const rawPos = editor.view.posAtDOM(targetNode, 0);
    const maxPos = editor.state.doc.content.size;
    const safePos = Math.max(0, Math.min(rawPos, maxPos));
    const linkType = editor.schema.marks.link;
    if (!linkType) return false;

    const candidates = [safePos, Math.min(safePos + 1, maxPos)];
    for (const pos of candidates) {
      const $pos = editor.state.doc.resolve(pos);
      const hasLink =
        $pos.marks().some((m) => m.type === linkType) ||
        Boolean($pos.nodeAfter?.marks.some((m) => m.type === linkType)) ||
        Boolean($pos.nodeBefore?.marks.some((m) => m.type === linkType));
      if (hasLink) {
        editor.chain().setTextSelection(pos).run();
        return true;
      }
    }

    editor.chain().setTextSelection(safePos).run();
    return true;
  } catch {
    return false;
  }
}

function findCaretAnchorRect(editor: Editor): DOMRect | null {
  if (editor.isDestroyed) return null;
  try {
    const { from } = editor.state.selection;
    const domAtPos = editor.view.domAtPos(from);
    const node = domAtPos.node;
    const el =
      node instanceof HTMLElement ? node : node.parentElement;
    const anchor = el?.closest("a[href]") as HTMLAnchorElement | null;
    if (anchor && editor.view.dom.contains(anchor)) {
      return anchor.getBoundingClientRect();
    }
    const coords = editor.view.coordsAtPos(from);
    return new DOMRect(
      coords.left,
      coords.top,
      Math.max(1, coords.right - coords.left),
      Math.max(1, coords.bottom - coords.top)
    );
  } catch {
    return null;
  }
}

export const LinkBubbleBar: React.FC<LinkBubbleBarProps> = ({
  editor,
  readOnly = false,
  disabled = false,
  onNotify,
}) => {
  const { t } = useNotesI18n();
  const barRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const hoverCloseTimerRef = useRef<number | null>(null);

  const [activeLink, setActiveLink] = useState<ActiveLinkState | null>(null);
  const [editing, setEditing] = useState(false);
  const [draftUrl, setDraftUrl] = useState("");
  const [coords, setCoords] = useState<{ top: number; left: number }>({
    top: -9999,
    left: -9999,
  });

  const activeLinkRef = useRef<ActiveLinkState | null>(null);
  activeLinkRef.current = activeLink;

  const editingRef = useRef(false);
  editingRef.current = editing;

  const clearHoverCloseTimer = useCallback(() => {
    if (hoverCloseTimerRef.current !== null) {
      window.clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = null;
    }
  }, []);

  const closeBubble = useCallback(() => {
    clearHoverCloseTimer();
    setEditing(false);
    setActiveLink(null);
  }, [clearHoverCloseTimer]);

  const scheduleHoverClose = useCallback(() => {
    clearHoverCloseTimer();
    hoverCloseTimerRef.current = window.setTimeout(() => {
      hoverCloseTimerRef.current = null;
      if (editingRef.current) return;
      setActiveLink((prev) => (prev?.source === "hover" ? null : prev));
    }, HOVER_CLOSE_DELAY_MS);
  }, [clearHoverCloseTimer]);

  const syncFromCaret = useCallback(() => {
    if (
      !editor ||
      editor.isDestroyed ||
      readOnly ||
      disabled ||
      !isEditorDomVisible(editor)
    ) {
      closeBubble();
      return;
    }

    if (!isEditorActuallyFocused(editor) && !editingRef.current) {
      if (activeLinkRef.current?.source === "caret") {
        closeBubble();
      }
      return;
    }

    const { selection } = editor.state;
    if (!selection.empty) {
      closeBubble();
      return;
    }

    if (editor.isActive("link")) {
      const href = String(editor.getAttributes("link").href ?? "").trim();
      if (!href) {
        if (activeLinkRef.current?.source === "caret") {
          closeBubble();
        }
        return;
      }
      const rect = findCaretAnchorRect(editor);
      if (!rect || !isValidViewportRect(rect)) return;
      clearHoverCloseTimer();
      setActiveLink((prev) => {
        if (prev && prev.source === "caret" && prev.href !== href && editingRef.current) {
          setEditing(false);
        }
        return {
          href,
          source: "caret",
          anchorRect: rect,
          hoverEl: null,
        };
      });
      return;
    }

    if (editingRef.current && activeLinkRef.current?.source === "hover") {
      return;
    }

    setActiveLink((prev) => {
      if (prev?.source === "caret") {
        setEditing(false);
        return null;
      }
      return prev;
    });
  }, [clearHoverCloseTimer, closeBubble, disabled, editor, readOnly]);

  // Disable immediately when readOnly / disabled / editor missing
  useEffect(() => {
    if (!editor || editor.isDestroyed || readOnly || disabled) {
      closeBubble();
    }
  }, [closeBubble, disabled, editor, readOnly]);

  // Listen to ProseMirror selection/doc updates & hover events on .ProseMirror a[href]
  useEffect(() => {
    if (!editor || editor.isDestroyed || readOnly || disabled) return;

    const handleSelectionUpdate = () => {
      syncFromCaret();
    };

    const handleTransaction = ({ transaction }: { transaction: { docChanged: boolean } }) => {
      if (transaction.docChanged) {
        // Note switch or content edit: close hover bubble if anchor detached or empty selection lost
        if (activeLinkRef.current?.source === "hover") {
          const el = activeLinkRef.current.hoverEl;
          if (!el || !editor.view.dom.contains(el)) {
            closeBubble();
            return;
          }
        }
      }
      syncFromCaret();
    };

    const handleMouseOver = (event: MouseEvent) => {
      if (editingRef.current || !isEditorDomVisible(editor)) return;
      if (!editor.state.selection.empty) {
        closeBubble();
        return;
      }
      const target = event.target as HTMLElement | null;
      const anchor = target?.closest("a[href]") as HTMLAnchorElement | null;
      if (!anchor || !editor.view.dom.contains(anchor)) return;
      const href = anchor.getAttribute("href")?.trim();
      if (!href) return;
      const rect = anchor.getBoundingClientRect();
      if (!isValidViewportRect(rect)) return;

      clearHoverCloseTimer();
      setActiveLink({
        href,
        source: "hover",
        anchorRect: rect,
        hoverEl: anchor,
      });
    };

    const handleMouseOut = (event: MouseEvent) => {
      if (editingRef.current) return;
      const current = activeLinkRef.current;
      if (!current || current.source !== "hover") return;
      const related = event.relatedTarget as Node | null;
      if (related && (barRef.current?.contains(related) || current.hoverEl?.contains(related))) {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (target?.closest("a[href]") === current.hoverEl) {
        scheduleHoverClose();
      }
    };

    const handleBlur = ({ event }: { event: FocusEvent }) => {
      const related = event.relatedTarget as HTMLElement | null;
      if (related && barRef.current?.contains(related)) {
        return;
      }
      if (!editingRef.current && activeLinkRef.current?.source === "caret") {
        closeBubble();
      }
    };

    const dom = editor.view.dom;
    editor.on("selectionUpdate", handleSelectionUpdate);
    editor.on("transaction", handleTransaction);
    editor.on("focus", handleSelectionUpdate);
    editor.on("blur", handleBlur);
    dom.addEventListener("mouseover", handleMouseOver);
    dom.addEventListener("mouseout", handleMouseOut);

    return () => {
      editor.off("selectionUpdate", handleSelectionUpdate);
      editor.off("transaction", handleTransaction);
      editor.off("focus", handleSelectionUpdate);
      editor.off("blur", handleBlur);
      dom.removeEventListener("mouseover", handleMouseOver);
      dom.removeEventListener("mouseout", handleMouseOut);
    };
  }, [clearHoverCloseTimer, closeBubble, disabled, editor, readOnly, scheduleHoverClose, syncFromCaret]);

  // Close on scroll, Escape, and outside mousedown while editing
  useEffect(() => {
    if (!activeLink) return;

    const handleScroll = () => {
      closeBubble();
    };

    const handleResize = () => {
      closeBubble();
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
      e.preventDefault();
      e.stopPropagation();
      closeBubble();
      if (editor && !editor.isDestroyed && editingRef.current) {
        editor.commands.focus();
      }
    };

    const handlePointerDown = (e: MouseEvent) => {
      if (!editingRef.current) return;
      if (barRef.current && !barRef.current.contains(e.target as Node)) {
        closeBubble();
      }
    };

    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", handleResize);
    document.addEventListener("keydown", handleKeyDown);
    document.addEventListener("mousedown", handlePointerDown);

    return () => {
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", handleResize);
      document.removeEventListener("keydown", handleKeyDown);
      document.removeEventListener("mousedown", handlePointerDown);
    };
  }, [activeLink, closeBubble, editor]);

  // Cleanup timer on unmount
  useEffect(() => {
    return () => {
      clearHoverCloseTimer();
    };
  }, [clearHoverCloseTimer]);

  // Focus input when entering edit mode
  useEffect(() => {
    if (!editing) return;
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  }, [editing]);

  // Position bubble cleanly inside viewport bounds
  useLayoutEffect(() => {
    if (!activeLink) return;
    const barEl = barRef.current;
    const width = barEl?.offsetWidth || 320;
    const height = barEl?.offsetHeight || 38;
    const rect = activeLink.anchorRect;

    const belowTop = rect.bottom + 8;
    const aboveTop = rect.top - height - 8;
    const top =
      belowTop + height <= window.innerHeight - VIEWPORT_MARGIN
        ? belowTop
        : aboveTop >= VIEWPORT_MARGIN
          ? aboveTop
          : Math.max(VIEWPORT_MARGIN, window.innerHeight - height - VIEWPORT_MARGIN);

    const centerX = rect.left + rect.width / 2;
    const left = Math.max(
      VIEWPORT_MARGIN,
      Math.min(centerX - width / 2, window.innerWidth - width - VIEWPORT_MARGIN)
    );

    setCoords({ top, left });
  }, [activeLink, editing]);

  if (!editor || !activeLink || readOnly || disabled || typeof document === "undefined") {
    return null;
  }

  const preventFocusLoss = (e: React.MouseEvent) => {
    e.preventDefault();
  };

  const handleOpen = () => {
    if (!isSafeOpenHref(activeLink.href)) return;
    window.open(activeLink.href, "_blank", "noopener,noreferrer");
  };

  const handleStartEdit = () => {
    clearHoverCloseTimer();
    setDraftUrl(activeLink.href);
    setEditing(true);
  };

  const handleApplyEdit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (editor.isDestroyed) {
      closeBubble();
      return;
    }

    if (activeLink.source === "hover" && activeLink.hoverEl) {
      focusAnchorInEditor(editor, activeLink.hoverEl);
    }

    const normalized = normalizeUrl(draftUrl);
    if (!normalized) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      closeBubble();
      return;
    }

    editor.chain().focus().extendMarkRange("link").setLink({ href: normalized }).run();
    setEditing(false);
    setActiveLink((prev) =>
      prev ? { ...prev, href: normalized, source: "caret", hoverEl: null } : null
    );
  };

  const handleCopy = async () => {
    const ok = await copyTextToClipboard(activeLink.href);
    if (ok) {
      onNotify?.(nt("toast.linkCopied"), "success");
    }
  };

  const handleRemove = () => {
    if (editor.isDestroyed) {
      closeBubble();
      return;
    }
    if (activeLink.source === "hover" && activeLink.hoverEl) {
      focusAnchorInEditor(editor, activeLink.hoverEl);
    }
    editor.chain().focus().extendMarkRange("link").unsetLink().run();
    closeBubble();
  };

  return createPortal(
    <div
      ref={barRef}
      className="uo-link-bubble"
      style={{ top: coords.top, left: coords.left }}
      role="toolbar"
      aria-label={t("linkBar.aria")}
      onMouseEnter={clearHoverCloseTimer}
      onMouseLeave={() => {
        if (!editingRef.current && activeLinkRef.current?.source === "hover") {
          scheduleHoverClose();
        }
      }}
    >
      {editing ? (
        <form
          onSubmit={handleApplyEdit}
          style={{ display: "inline-flex", alignItems: "center", gap: 4 }}
        >
          <input
            ref={inputRef}
            type="text"
            className="uo-link-bubble-input"
            value={draftUrl}
            onChange={(e) => setDraftUrl(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setEditing(false);
                editor.commands.focus();
              }
            }}
            placeholder="https://..."
            aria-label={t("linkBar.edit")}
          />
          <button
            type="submit"
            className="uo-link-bubble-btn is-primary"
            title={t("common.apply")}
            aria-label={t("common.apply")}
          >
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span>{t("common.apply")}</span>
          </button>
          <button
            type="button"
            className="uo-link-bubble-btn"
            title={t("common.cancel")}
            aria-label={t("common.cancel")}
            onMouseDown={preventFocusLoss}
            onClick={() => {
              setEditing(false);
              editor.commands.focus();
            }}
          >
            <X className="w-3.5 h-3.5 shrink-0" />
          </button>
        </form>
      ) : (
        <>
          <span className="uo-link-bubble-url" title={activeLink.href}>
            {activeLink.href}
          </span>
          <button
            type="button"
            className="uo-link-bubble-btn is-primary"
            title={t("linkBar.openTooltip")}
            onMouseDown={preventFocusLoss}
            onClick={handleOpen}
          >
            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
            <span>{t("linkBar.open")}</span>
          </button>
          <button
            type="button"
            className="uo-link-bubble-btn"
            title={t("linkBar.edit")}
            onMouseDown={preventFocusLoss}
            onClick={handleStartEdit}
          >
            <Pencil className="w-3.5 h-3.5 shrink-0" />
            <span>{t("linkBar.edit")}</span>
          </button>
          <button
            type="button"
            className="uo-link-bubble-btn"
            title={t("linkBar.copy")}
            onMouseDown={preventFocusLoss}
            onClick={() => void handleCopy()}
          >
            <Copy className="w-3.5 h-3.5 shrink-0" />
            <span>{t("linkBar.copy")}</span>
          </button>
          <button
            type="button"
            className="uo-link-bubble-btn is-danger"
            title={t("linkBar.remove")}
            onMouseDown={preventFocusLoss}
            onClick={handleRemove}
          >
            <Unlink className="w-3.5 h-3.5 shrink-0" />
            <span>{t("linkBar.remove")}</span>
          </button>
        </>
      )}
    </div>,
    document.body
  );
};
