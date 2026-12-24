import { useCallback, useEffect, useRef, useState } from "react";
import type { NotePaneId, SplitDirection } from "../store";

export interface TabDragSource {
  fromPane: NotePaneId;
  fromIndex: number;
  noteId: string;
  title: string;
  locked?: boolean;
}

export type TabDropTarget =
  | {
      kind: "reorder";
      toPane: NotePaneId;
      toIndex: number;
      indicatorX: number;
      indicatorTop: number;
      indicatorHeight: number;
    }
  | {
      kind: "move-pane";
      toPane: NotePaneId;
    }
  | {
      kind: "split";
      direction: SplitDirection;
    };

export interface ActiveTabDragState {
  source: TabDragSource;
  clientX: number;
  clientY: number;
  target: TabDropTarget | null;
}

interface UseTabPointerDragOptions {
  enabled: boolean;
  isSplitMode: boolean;
  onDropTab: (
    source: TabDragSource,
    target: TabDropTarget
  ) => void;
}

const DRAG_THRESHOLD_PX = 6;
const EDGE_SPLIT_RATIO = 0.28;

export function useTabPointerDrag({
  enabled,
  isSplitMode,
  onDropTab,
}: UseTabPointerDragOptions) {
  const [activeDrag, setActiveDrag] = useState<ActiveTabDragState | null>(null);
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const isSplitModeRef = useRef(isSplitMode);
  isSplitModeRef.current = isSplitMode;
  const onDropRef = useRef(onDropTab);
  onDropRef.current = onDropTab;

  const suppressClickUntilRef = useRef(0);
  const cleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
    };
  }, []);

  const hitTestDropTarget = useCallback(
    (clientX: number, clientY: number, source: TabDragSource): TabDropTarget | null => {
      // 1. Check all note tablists first (precise tab-strip insertion)
      const tablists = document.querySelectorAll<HTMLElement>("[data-note-tablist]");
      for (const listEl of Array.from(tablists)) {
        const pane = listEl.dataset.noteTablist as NotePaneId | undefined;
        if (pane !== "left" && pane !== "right") continue;
        const listRect = listEl.getBoundingClientRect();
        // Give vertical slop (+10px) around the tab strip for forgiving drops
        if (
          clientX >= listRect.left - 8 &&
          clientX <= listRect.right + 28 &&
          clientY >= listRect.top - 10 &&
          clientY <= listRect.bottom + 10
        ) {
          const tabEls = Array.from(
            listEl.querySelectorAll<HTMLElement>("[data-note-tab-source-index]")
          );
          if (tabEls.length === 0) {
            return {
              kind: "reorder",
              toPane: pane,
              toIndex: 0,
              indicatorX: listRect.left + 2,
              indicatorTop: listRect.top + 3,
              indicatorHeight: Math.max(18, listRect.height - 6),
            };
          }

          let toIndex = tabEls.length;
          let indicatorX = tabEls[tabEls.length - 1].getBoundingClientRect().right + 2;
          const firstRect = tabEls[0].getBoundingClientRect();
          const indicatorTop = firstRect.top + 2;
          const indicatorHeight = Math.max(18, firstRect.height - 4);

          for (let i = 0; i < tabEls.length; i += 1) {
            const el = tabEls[i];
            const rect = el.getBoundingClientRect();
            const srcIdx = Number.parseInt(el.dataset.noteTabSourceIndex ?? "", 10);
            const midX = rect.left + rect.width / 2;
            if (clientX < midX) {
              toIndex = Number.isFinite(srcIdx) ? srcIdx : i;
              indicatorX = rect.left - 2;
              break;
            }
            if (i === tabEls.length - 1) {
              toIndex = Number.isFinite(srcIdx) ? srcIdx + 1 : tabEls.length;
              indicatorX = rect.right + 2;
            }
          }

          // No-op if dropping onto exact same slot in the same pane
          if (
            pane === source.fromPane &&
            (toIndex === source.fromIndex || toIndex === source.fromIndex + 1)
          ) {
            return null;
          }

          return {
            kind: "reorder",
            toPane: pane,
            toIndex,
            indicatorX,
            indicatorTop,
            indicatorHeight,
          };
        }
      }

      // 2. Check pane editor bodies for cross-pane move OR single-pane edge auto-split
      const paneEls = document.querySelectorAll<HTMLElement>("[data-note-pane-body]");
      for (const paneEl of Array.from(paneEls)) {
        const pane = paneEl.dataset.notePaneBody as NotePaneId | undefined;
        if (pane !== "left" && pane !== "right") continue;
        const rect = paneEl.getBoundingClientRect();
        if (
          clientX < rect.left ||
          clientX > rect.right ||
          clientY < rect.top ||
          clientY > rect.bottom
        ) {
          continue;
        }

        if (isSplitModeRef.current) {
          if (pane !== source.fromPane) {
            return { kind: "move-pane", toPane: pane };
          }
          return null;
        }

        // Single-pane mode: detect right edge (horizontal split) or bottom edge (vertical split)
        const relX = rect.width > 0 ? (clientX - rect.left) / rect.width : 0;
        const relY = rect.height > 0 ? (clientY - rect.top) / rect.height : 0;
        const inRightZone = relX >= 1 - EDGE_SPLIT_RATIO;
        const inBottomZone = relY >= 1 - EDGE_SPLIT_RATIO;
        if (inRightZone && inBottomZone) {
          // Tie-break by whichever edge the pointer is closer to
          const distRight = 1 - relX;
          const distBottom = 1 - relY;
          return {
            kind: "split",
            direction: distRight <= distBottom ? "horizontal" : "vertical",
          };
        }
        if (inRightZone) {
          return { kind: "split", direction: "horizontal" };
        }
        if (inBottomZone) {
          return { kind: "split", direction: "vertical" };
        }
        return null;
      }

      return null;
    },
    []
  );

  const handleTabPointerDown = useCallback(
    (source: TabDragSource, e: React.PointerEvent<HTMLElement>) => {
      if (!enabledRef.current || e.button !== 0) return;
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest("button")) return;

      const startX = e.clientX;
      const startY = e.clientY;
      const pointerId = e.pointerId;
      const captureEl = e.currentTarget;
      let dragging = false;
      let latestTarget: TabDropTarget | null = null;
      const prevCursor = document.body.style.cursor;
      const prevSelect = document.body.style.userSelect;

      const finish = (commit: boolean) => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onCancel);
        window.removeEventListener("blur", onCancel);
        window.removeEventListener("keydown", onKeyDown, true);
        cleanupRef.current = null;

        try {
          if (captureEl.hasPointerCapture(pointerId)) {
            captureEl.releasePointerCapture(pointerId);
          }
        } catch {
          // Element may have unmounted mid-drag
        }

        if (dragging) {
          document.body.style.cursor = prevCursor;
          document.body.style.userSelect = prevSelect;
          suppressClickUntilRef.current = Date.now() + 260;
          const finalTarget = latestTarget;
          setActiveDrag(null);
          if (commit && finalTarget) {
            onDropRef.current(source, finalTarget);
          }
        }
      };

      const onMove = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (!dragging) {
          if (Math.hypot(dx, dy) < DRAG_THRESHOLD_PX) return;
          dragging = true;
          try {
            captureEl.setPointerCapture(pointerId);
          } catch {
            // Non-fatal if pointer capture unsupported
          }
          document.body.style.cursor = "grabbing";
          document.body.style.userSelect = "none";
        }
        ev.preventDefault();
        latestTarget = hitTestDropTarget(ev.clientX, ev.clientY, source);
        setActiveDrag({
          source,
          clientX: ev.clientX,
          clientY: ev.clientY,
          target: latestTarget,
        });
      };

      const onUp = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        if (dragging) {
          latestTarget = hitTestDropTarget(ev.clientX, ev.clientY, source);
        }
        finish(true);
      };

      const onCancel = () => {
        finish(false);
      };

      const onKeyDown = (ev: KeyboardEvent) => {
        if (ev.key === "Escape" && dragging) {
          ev.preventDefault();
          ev.stopPropagation();
          finish(false);
        }
      };

      cleanupRef.current?.();
      cleanupRef.current = () => finish(false);
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onCancel);
      window.addEventListener("blur", onCancel);
      window.addEventListener("keydown", onKeyDown, true);
    },
    [hitTestDropTarget]
  );

  const shouldSuppressTabClick = useCallback(() => {
    return Date.now() < suppressClickUntilRef.current;
  }, []);

  return {
    activeDrag,
    handleTabPointerDown,
    shouldSuppressTabClick,
  };
}
