import type { Editor } from "@tiptap/core";
import type { AnchorRect } from "./InlineAiPopover";

export interface ClipRect {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

/**
 * Returns true only when the editor's ProseMirror DOM is mounted, connected,
 * not inside a hidden keep-alive tab (`data-tab-inactive="true"`), and has a
 * non-zero rendered layout box (i.e. no ancestor has `display: none`).
 */
export function isEditorDomVisible(editor: Editor | null): boolean {
  if (!editor || editor.isDestroyed) return false;
  let dom: HTMLElement | null = null;
  try {
    dom = editor.view?.dom ?? null;
  } catch {
    return false;
  }
  if (!dom || !dom.isConnected) return false;
  if (dom.closest('[data-tab-inactive="true"]')) return false;
  if (dom.getClientRects().length === 0) return false;
  const rect = dom.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

/**
 * Stricter than Tiptap's `editor.isFocused`: Chromium/WebView2 does NOT fire
 * `blur` when an ancestor becomes `display: none`, leaving `editor.isFocused`
 * stuck at `true`. Always verify DOM visibility + actual `document.activeElement`.
 */
export function isEditorActuallyFocused(editor: Editor | null): boolean {
  if (!isEditorDomVisible(editor) || !editor) return false;
  if (!editor.isFocused) return false;
  if (typeof document === "undefined") return false;
  const activeEl = document.activeElement;
  if (!activeEl) return false;
  try {
    return editor.view.dom.contains(activeEl);
  } catch {
    return false;
  }
}

/**
 * Rejects degenerate `{0, 0, 0, 0}` or non-finite bounding boxes returned by
 * `coordsAtPos()` / `getBoundingClientRect()` when an element is hidden.
 */
export function isValidViewportRect(rect: AnchorRect | null | undefined): rect is AnchorRect {
  if (!rect) return false;
  if (
    !Number.isFinite(rect.top) ||
    !Number.isFinite(rect.bottom) ||
    !Number.isFinite(rect.left) ||
    !Number.isFinite(rect.right)
  ) {
    return false;
  }
  if (rect.top === 0 && rect.bottom === 0 && rect.left === 0 && rect.right === 0) {
    return false;
  }
  if (rect.bottom < rect.top || rect.right < rect.left) {
    return false;
  }
  return true;
}

/**
 * Returns the visible viewport-intersected clip box of a scroll container.
 */
export function getScrollClipRect(scrollEl: HTMLElement | null): ClipRect {
  const vw = typeof window !== "undefined" ? window.innerWidth : 1280;
  const vh = typeof window !== "undefined" ? window.innerHeight : 800;
  if (!scrollEl || !scrollEl.isConnected) {
    return { top: 0, left: 0, bottom: vh, right: vw };
  }
  const r = scrollEl.getBoundingClientRect();
  if (r.width === 0 || r.height === 0) {
    return { top: 0, left: 0, bottom: 0, right: 0 };
  }
  return {
    top: Math.max(0, r.top),
    left: Math.max(0, r.left),
    bottom: Math.min(vh, r.bottom),
    right: Math.min(vw, r.right),
  };
}

/**
 * Computes a reliable visual bounding rect for a ProseMirror text range `[from, to]`,
 * rejecting hidden/off-screen ranges and clamping tall multi-line selections to the
 * visible portion inside `clip`.
 */
export function getVisibleSelectionRect(
  editor: Editor,
  from: number,
  to: number,
  clip: ClipRect
): AnchorRect | null {
  if (!isEditorDomVisible(editor)) return null;
  if (clip.bottom <= clip.top || clip.right <= clip.left) return null;

  let rawRect: AnchorRect | null = null;

  // Prefer native DOM Range bounding rect when selection is inside ProseMirror,
  // as it handles multi-line selections far more accurately than start/end points alone.
  if (typeof window !== "undefined") {
    try {
      const domSel = window.getSelection();
      if (domSel && domSel.rangeCount > 0 && !domSel.isCollapsed) {
        const range = domSel.getRangeAt(0);
        const container = range.commonAncestorContainer;
        if (editor.view.dom.contains(container)) {
          const r = range.getBoundingClientRect();
          if (r.width > 0 || r.height > 0) {
            rawRect = {
              top: r.top,
              bottom: r.bottom,
              left: r.left,
              right: r.right,
            };
          }
        }
      }
    } catch {
      // Fall back to ProseMirror coordsAtPos below
    }
  }

  if (!rawRect) {
    try {
      const maxPos = editor.state.doc.content.size;
      const safeFrom = Math.max(0, Math.min(from, maxPos));
      const safeTo = Math.max(safeFrom, Math.min(to, maxPos));
      const start = editor.view.coordsAtPos(safeFrom);
      const end = editor.view.coordsAtPos(safeTo);
      const candidate: AnchorRect = {
        top: Math.min(start.top, end.top),
        bottom: Math.max(start.bottom, end.bottom),
        left: Math.min(start.left, end.left),
        right: Math.max(start.right, end.right),
      };
      if (isValidViewportRect(candidate)) {
        rawRect = candidate;
      }
    } catch {
      return null;
    }
  }

  if (!isValidViewportRect(rawRect)) return null;

  // Reject if selection is completely scrolled outside the visible scroll container
  if (
    rawRect.bottom <= clip.top + 2 ||
    rawRect.top >= clip.bottom - 2 ||
    rawRect.right <= clip.left + 2 ||
    rawRect.left >= clip.right - 2
  ) {
    return null;
  }

  // Clamp tall / multi-screen selections (e.g. Ctrl+A) to the visible scroll window
  return {
    top: Math.max(rawRect.top, clip.top),
    bottom: Math.min(rawRect.bottom, clip.bottom),
    left: Math.max(rawRect.left, clip.left),
    right: Math.min(rawRect.right, clip.right),
  };
}

/**
 * Returns true if the pointer event landed on the container's native scrollbar
 * rather than its content area.
 */
export function isPointOnScrollbar(
  scrollEl: HTMLElement,
  clientX: number,
  clientY: number
): boolean {
  const rect = scrollEl.getBoundingClientRect();
  const verticalBar = clientX >= rect.left + scrollEl.clientWidth;
  const horizontalBar = clientY >= rect.top + scrollEl.clientHeight;
  return verticalBar || horizontalBar;
}
