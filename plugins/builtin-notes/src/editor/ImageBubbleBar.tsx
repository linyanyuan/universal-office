import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import { NodeSelection } from "@tiptap/pm/state";
import { ScanText, Sparkles, Trash2 } from "lucide-react";
import type { AnchorRect } from "./InlineAiPopover";
import {
  getScrollClipRect,
  isEditorActuallyFocused,
  isEditorDomVisible,
} from "./floatingVisibility";
import { useNotesI18n } from "../i18n";

export interface ImageAiPayload {
  pos: number;
  nodeSize: number;
  src: string;
  alt?: string;
  mimeType?: string;
  anchorRect: AnchorRect;
  instruction?: string;
}

export interface ImageBubbleBarProps {
  editor: Editor | null;
  readOnly?: boolean;
  disabled?: boolean;
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>;
  onOpenImageAi: (payload: ImageAiPayload) => void;
}

interface ImageSelectionState {
  pos: number;
  nodeSize: number;
  src: string;
  alt?: string;
  mimeType?: string;
  top: number;
  left: number;
  anchorRect: AnchorRect;
}

function inferMimeTypeFromSrc(src: string): string | undefined {
  const match = /^data:(image\/[a-zA-Z0-9.+-]+);base64,/i.exec(src);
  if (match) return match[1].toLowerCase();
  if (/\.png(?:\?|$)/i.test(src)) return "image/png";
  if (/\.jpe?g(?:\?|$)/i.test(src)) return "image/jpeg";
  if (/\.webp(?:\?|$)/i.test(src)) return "image/webp";
  if (/\.gif(?:\?|$)/i.test(src)) return "image/gif";
  if (/\.svg(?:\?|$)/i.test(src)) return "image/svg+xml";
  return undefined;
}

export const ImageBubbleBar: React.FC<ImageBubbleBarProps> = ({
  editor,
  readOnly = false,
  disabled = false,
  scrollContainerRef,
  onOpenImageAi,
}) => {
  const { t } = useNotesI18n();
  const barRef = useRef<HTMLDivElement | null>(null);
  const [imgState, setImgState] = useState<ImageSelectionState | null>(null);

  const updateImageBubble = useCallback(() => {
    if (
      !editor ||
      readOnly ||
      disabled ||
      editor.isDestroyed ||
      !isEditorDomVisible(editor) ||
      !isEditorActuallyFocused(editor)
    ) {
      setImgState(null);
      return;
    }

    const { selection } = editor.state;
    if (!(selection instanceof NodeSelection) || selection.node.type.name !== "image") {
      setImgState(null);
      return;
    }

    const node = selection.node;
    const src = typeof node.attrs.src === "string" ? node.attrs.src : "";
    if (!src) {
      setImgState(null);
      return;
    }

    const pos = selection.from;
    const dom = editor.view.nodeDOM(pos);
    let targetEl: HTMLElement | null = null;
    if (dom instanceof HTMLElement) {
      targetEl =
        dom.tagName === "IMG" ? dom : dom.querySelector("img") ?? dom;
    }

    if (!targetEl) {
      setImgState(null);
      return;
    }

    const rect = targetEl.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) {
      setImgState(null);
      return;
    }

    const clip = getScrollClipRect(scrollContainerRef?.current ?? null);
    if (clip.bottom <= clip.top || clip.right <= clip.left) {
      setImgState(null);
      return;
    }

    // Hide if image is completely scrolled out of the visible paper scroll area
    if (rect.bottom <= clip.top + 4 || rect.top >= clip.bottom - 4) {
      setImgState(null);
      return;
    }

    const estimatedWidth = barRef.current?.offsetWidth || 276;
    const centerX = (rect.left + rect.right) / 2;
    const left = Math.max(
      12,
      Math.min(centerX - estimatedWidth / 2, window.innerWidth - estimatedWidth - 12)
    );

    const minTop = Math.max(12, clip.top + 6);
    const maxTop = Math.max(minTop, Math.min(window.innerHeight - 44, clip.bottom - 44));
    const aboveTop = rect.top - 44;
    const belowTop = rect.bottom + 8;
    const top =
      aboveTop >= minTop
        ? Math.min(aboveTop, maxTop)
        : belowTop <= maxTop
          ? Math.max(minTop, belowTop)
          : minTop;

    const alt = typeof node.attrs.alt === "string" ? node.attrs.alt : undefined;

    setImgState({
      pos,
      nodeSize: node.nodeSize,
      src,
      alt,
      mimeType: inferMimeTypeFromSrc(src),
      top,
      left,
      anchorRect: {
        top: rect.top,
        left: rect.left,
        bottom: rect.bottom,
        right: rect.right,
      },
    });
  }, [editor, readOnly, disabled, scrollContainerRef]);

  useEffect(() => {
    if (!editor || readOnly || disabled) {
      setImgState(null);
      return;
    }

    updateImageBubble();

    const handleBlur = ({ event }: { event: FocusEvent }) => {
      const related = event.relatedTarget as HTMLElement | null;
      if (related && barRef.current?.contains(related)) {
        return;
      }
      setImgState(null);
    };

    const handleScroll = () => {
      updateImageBubble();
    };

    editor.on("selectionUpdate", updateImageBubble);
    editor.on("transaction", updateImageBubble);
    editor.on("focus", updateImageBubble);
    editor.on("blur", handleBlur);
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", handleScroll);

    return () => {
      editor.off("selectionUpdate", updateImageBubble);
      editor.off("transaction", updateImageBubble);
      editor.off("focus", updateImageBubble);
      editor.off("blur", handleBlur);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", handleScroll);
    };
  }, [editor, readOnly, disabled, updateImageBubble]);

  if (!editor || !imgState || readOnly || disabled || typeof document === "undefined") {
    return null;
  }

  const preventFocusLoss = (e: React.MouseEvent) => {
    e.preventDefault();
  };

  return createPortal(
    <div
      ref={barRef}
      className="uo-bubble-bar uo-image-bubble-bar"
      style={{ top: imgState.top, left: imgState.left }}
      role="toolbar"
      aria-label={t("imageBar.aria")}
    >
      <button
        type="button"
        className="uo-bubble-ai-btn"
        title={t("imageBar.askAiTooltip")}
        onMouseDown={preventFocusLoss}
        onClick={() => {
          const payload: ImageAiPayload = {
            pos: imgState.pos,
            nodeSize: imgState.nodeSize,
            src: imgState.src,
            alt: imgState.alt,
            mimeType: imgState.mimeType,
            anchorRect: imgState.anchorRect,
          };
          setImgState(null);
          onOpenImageAi(payload);
        }}
      >
        <Sparkles className="w-3.5 h-3.5" />
        <span>{t("imageBar.askAi")}</span>
      </button>

      <button
        type="button"
        className="uo-bubble-btn"
        title={t("imageBar.ocrTooltip")}
        onMouseDown={preventFocusLoss}
        onClick={() => {
          const payload: ImageAiPayload = {
            pos: imgState.pos,
            nodeSize: imgState.nodeSize,
            src: imgState.src,
            alt: imgState.alt,
            mimeType: imgState.mimeType,
            anchorRect: imgState.anchorRect,
            instruction: t("imageBar.ocrPrompt"),
          };
          setImgState(null);
          onOpenImageAi(payload);
        }}
      >
        <ScanText className="w-3.5 h-3.5" />
        <span>{t("imageBar.ocrLabel")}</span>
      </button>

      <span className="uo-editor-toolbar-sep" aria-hidden="true" />

      <button
        type="button"
        className="uo-bubble-btn is-danger"
        title={t("imageBar.delete")}
        aria-label={t("imageBar.delete")}
        onMouseDown={preventFocusLoss}
        onClick={() => {
          editor.chain().focus().deleteSelection().run();
          setImgState(null);
        }}
      >
        <Trash2 className="w-3.5 h-3.5" />
        <span>{t("imageBar.delete")}</span>
      </button>
    </div>,
    document.body
  );
};
