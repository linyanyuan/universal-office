import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { FileText, Folder, Lock, LockOpen } from "lucide-react";
import { nt } from "../i18n";

export interface DragItemNote {
  kind: "note";
  id: string;
  title: string;
  sourceFolderId: string;
  isPrivate?: boolean;
  isLocked?: boolean;
}

export interface DragItemFolder {
  kind: "folder";
  id: string;
  name: string;
  parentId: string | null;
}

export type TreeDragItem = DragItemNote | DragItemFolder;

export type TreeDropTarget =
  | { type: "folder"; folderId: string }
  | { type: "root" };

export interface ActiveTreeDragState {
  item: TreeDragItem;
  clientX: number;
  clientY: number;
  dropTarget: TreeDropTarget | null;
  isValidTarget: boolean;
}

export interface UseTreePointerDragOptions {
  scrollContainerRef: React.RefObject<HTMLElement | null>;
  disabled?: boolean;
  canDrop: (item: TreeDragItem, target: TreeDropTarget) => boolean;
  getTargetLabel: (target: TreeDropTarget) => string;
  onAutoExpandFolder?: (folderId: string) => void;
  onDrop: (item: TreeDragItem, target: TreeDropTarget) => void;
}

interface PendingDragSession {
  pointerId: number;
  item: TreeDragItem;
  startX: number;
  startY: number;
  clientX: number;
  clientY: number;
  activated: boolean;
  dropTarget: TreeDropTarget | null;
  isValidTarget: boolean;
}

const DRAG_THRESHOLD_PX = 6;
const AUTO_EXPAND_DELAY_MS = 500;
const EDGE_SCROLL_ZONE_PX = 36;
const INTERACTIVE_SELECTOR =
  'button, input, textarea, select, a, [contenteditable="true"], [data-no-drag="true"]';

function hitTestDropTarget(clientX: number, clientY: number): TreeDropTarget | null {
  const elements = document.elementsFromPoint(clientX, clientY);
  for (const el of elements) {
    if (!(el instanceof HTMLElement)) continue;
    if (el.dataset.dropRoot === "true") {
      return { type: "root" };
    }
    const folderId = el.dataset.dropFolderId;
    if (folderId) {
      return { type: "folder", folderId };
    }
  }
  return null;
}

export function useTreePointerDrag(options: UseTreePointerDragOptions) {
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const [activeDrag, setActiveDrag] = useState<ActiveTreeDragState | null>(null);

  const sessionRef = useRef<PendingDragSession | null>(null);
  const suppressClickUntilRef = useRef<number>(0);
  const hoverFolderIdRef = useRef<string | null>(null);
  const expandTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRafRef = useRef<number | null>(null);
  const savedBodyStyleRef = useRef<{ userSelect: string; cursor: string } | null>(null);

  const clearExpandTimer = useCallback(() => {
    if (expandTimerRef.current !== null) {
      clearTimeout(expandTimerRef.current);
      expandTimerRef.current = null;
    }
    hoverFolderIdRef.current = null;
  }, []);

  const stopAutoScroll = useCallback(() => {
    if (scrollRafRef.current !== null) {
      cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
    }
  }, []);

  const restoreBodyStyles = useCallback(() => {
    if (savedBodyStyleRef.current) {
      document.body.style.userSelect = savedBodyStyleRef.current.userSelect;
      document.body.style.cursor = savedBodyStyleRef.current.cursor;
      savedBodyStyleRef.current = null;
    }
  }, []);

  const cleanupDragListenersRef = useRef<(() => void) | null>(null);

  const cancelDrag = useCallback(() => {
    clearExpandTimer();
    stopAutoScroll();
    restoreBodyStyles();
    if (cleanupDragListenersRef.current) {
      cleanupDragListenersRef.current();
      cleanupDragListenersRef.current = null;
    }
    sessionRef.current = null;
    setActiveDrag(null);
  }, [clearExpandTimer, restoreBodyStyles, stopAutoScroll]);

  useEffect(() => {
    return () => {
      cancelDrag();
    };
  }, [cancelDrag]);

  const startAutoScrollLoop = useCallback(() => {
    if (scrollRafRef.current !== null) return;

    const tick = () => {
      const session = sessionRef.current;
      const container = optionsRef.current.scrollContainerRef.current;
      if (!session || !session.activated || !container) {
        scrollRafRef.current = null;
        return;
      }

      const rect = container.getBoundingClientRect();
      const y = session.clientY;
      const x = session.clientX;
      const insideHorizontally = x >= rect.left - 24 && x <= rect.right + 24;

      if (insideHorizontally) {
        if (y < rect.top + EDGE_SCROLL_ZONE_PX && y >= rect.top - 24) {
          const ratio = Math.min(
            1,
            Math.max(0, (rect.top + EDGE_SCROLL_ZONE_PX - y) / EDGE_SCROLL_ZONE_PX)
          );
          container.scrollTop -= Math.ceil(2 + ratio * 8);
        } else if (y > rect.bottom - EDGE_SCROLL_ZONE_PX && y <= rect.bottom + 24) {
          const ratio = Math.min(
            1,
            Math.max(0, (y - (rect.bottom - EDGE_SCROLL_ZONE_PX)) / EDGE_SCROLL_ZONE_PX)
          );
          container.scrollTop += Math.ceil(2 + ratio * 8);
        }
      }

      scrollRafRef.current = requestAnimationFrame(tick);
    };

    scrollRafRef.current = requestAnimationFrame(tick);
  }, []);

  const updateHoverAutoExpand = useCallback(
    (item: TreeDragItem, target: TreeDropTarget | null) => {
      const hoveredFolderId =
        target?.type === "folder" &&
        !(item.kind === "folder" && item.id === target.folderId)
          ? target.folderId
          : null;

      if (hoveredFolderId === hoverFolderIdRef.current) return;

      clearExpandTimer();
      if (!hoveredFolderId) return;

      hoverFolderIdRef.current = hoveredFolderId;
      expandTimerRef.current = setTimeout(() => {
        expandTimerRef.current = null;
        if (sessionRef.current?.activated && hoverFolderIdRef.current === hoveredFolderId) {
          optionsRef.current.onAutoExpandFolder?.(hoveredFolderId);
        }
      }, AUTO_EXPAND_DELAY_MS);
    },
    [clearExpandTimer]
  );

  const handlePointerDown = useCallback(
    (item: TreeDragItem, e: React.PointerEvent<HTMLElement>) => {
      if (optionsRef.current.disabled) return;
      // Never hijack touch scrolling in the note tree
      if (e.pointerType === "touch") return;
      // Primary mouse button or pen contact only
      if (e.button !== 0) return;

      // Never start dragging from interactive controls (buttons, rename inputs, links)
      const targetEl = e.target as HTMLElement | null;
      if (targetEl?.closest(INTERACTIVE_SELECTOR)) return;

      // Clean any stale session before starting a new one
      cancelDrag();

      const session: PendingDragSession = {
        pointerId: e.pointerId,
        item,
        startX: e.clientX,
        startY: e.clientY,
        clientX: e.clientX,
        clientY: e.clientY,
        activated: false,
        dropTarget: null,
        isValidTarget: false,
      };
      sessionRef.current = session;

      const onPointerMove = (moveEvent: PointerEvent) => {
        const cur = sessionRef.current;
        if (!cur || moveEvent.pointerId !== cur.pointerId) return;

        cur.clientX = moveEvent.clientX;
        cur.clientY = moveEvent.clientY;

        if (!cur.activated) {
          const dist = Math.hypot(
            moveEvent.clientX - cur.startX,
            moveEvent.clientY - cur.startY
          );
          if (dist < DRAG_THRESHOLD_PX) return;

          cur.activated = true;
          savedBodyStyleRef.current = {
            userSelect: document.body.style.userSelect,
            cursor: document.body.style.cursor,
          };
          document.body.style.userSelect = "none";
          document.body.style.cursor = "grabbing";
          window.getSelection()?.removeAllRanges();
          startAutoScrollLoop();
        }

        moveEvent.preventDefault();

        const target = hitTestDropTarget(moveEvent.clientX, moveEvent.clientY);
        const isValidTarget = target
          ? optionsRef.current.canDrop(cur.item, target)
          : false;

        cur.dropTarget = target;
        cur.isValidTarget = isValidTarget;
        updateHoverAutoExpand(cur.item, target);

        setActiveDrag({
          item: cur.item,
          clientX: moveEvent.clientX,
          clientY: moveEvent.clientY,
          dropTarget: target,
          isValidTarget,
        });
      };

      const finishDrag = (endEvent: PointerEvent, commit: boolean) => {
        const cur = sessionRef.current;
        if (!cur || endEvent.pointerId !== cur.pointerId) return;

        const wasActivated = cur.activated;
        let finalTarget = cur.dropTarget;
        let finalValid = cur.isValidTarget;

        if (wasActivated && commit) {
          finalTarget = hitTestDropTarget(endEvent.clientX, endEvent.clientY);
          finalValid = finalTarget
            ? optionsRef.current.canDrop(cur.item, finalTarget)
            : false;
        }

        const draggedItem = cur.item;
        cancelDrag();

        if (wasActivated) {
          suppressClickUntilRef.current = Date.now() + 260;
          const swallowClick = (clickEvent: MouseEvent) => {
            clickEvent.stopPropagation();
            clickEvent.preventDefault();
          };
          window.addEventListener("click", swallowClick, { capture: true, once: true });
          setTimeout(() => {
            window.removeEventListener("click", swallowClick, { capture: true });
          }, 260);

          if (commit && finalTarget && finalValid) {
            optionsRef.current.onDrop(draggedItem, finalTarget);
          }
        }
      };

      const onPointerUp = (upEvent: PointerEvent) => finishDrag(upEvent, true);
      const onPointerCancel = (cancelEvent: PointerEvent) => finishDrag(cancelEvent, false);
      const onKeyDown = (keyEvent: KeyboardEvent) => {
        if (keyEvent.key === "Escape" && sessionRef.current) {
          keyEvent.preventDefault();
          keyEvent.stopPropagation();
          cancelDrag();
        }
      };
      const onWindowBlur = () => {
        if (sessionRef.current) {
          cancelDrag();
        }
      };

      window.addEventListener("pointermove", onPointerMove, { passive: false });
      window.addEventListener("pointerup", onPointerUp, true);
      window.addEventListener("pointercancel", onPointerCancel, true);
      window.addEventListener("keydown", onKeyDown, true);
      window.addEventListener("blur", onWindowBlur);

      cleanupDragListenersRef.current = () => {
        window.removeEventListener("pointermove", onPointerMove);
        window.removeEventListener("pointerup", onPointerUp, true);
        window.removeEventListener("pointercancel", onPointerCancel, true);
        window.removeEventListener("keydown", onKeyDown, true);
        window.removeEventListener("blur", onWindowBlur);
      };
    },
    [cancelDrag, startAutoScrollLoop, updateHoverAutoExpand]
  );

  const getDragProps = useCallback(
    (item: TreeDragItem, disabled = false) => ({
      onPointerDown: (e: React.PointerEvent<HTMLElement>) => {
        if (disabled || optionsRef.current.disabled || e.pointerType === "touch") return;
        handlePointerDown(item, e);
      },
    }),
    [handlePointerDown]
  );

  const shouldSuppressClick = useCallback(
    () => Date.now() < suppressClickUntilRef.current,
    []
  );

  let dragGhost: React.ReactNode = null;
  if (activeDrag && typeof document !== "undefined") {
    const label =
      activeDrag.item.kind === "folder"
        ? activeDrag.item.name
        : activeDrag.item.title || nt("common.untitledNote");
    const targetLabel =
      activeDrag.dropTarget && activeDrag.isValidTarget
        ? optionsRef.current.getTargetLabel(activeDrag.dropTarget)
        : null;

    const clampedLeft = Math.min(
      Math.max(8, activeDrag.clientX + 12),
      Math.max(8, window.innerWidth - 236)
    );
    const clampedTop = Math.min(
      Math.max(8, activeDrag.clientY + 12),
      Math.max(8, window.innerHeight - 64)
    );

    const iconEl =
      activeDrag.item.kind === "folder"
        ? React.createElement(Folder, {
            className: "w-3.5 h-3.5 shrink-0 text-office-blue dark:text-dark-primary",
          })
        : activeDrag.item.isPrivate
          ? activeDrag.item.isLocked
            ? React.createElement(Lock, {
                className: "w-3.5 h-3.5 shrink-0 text-office-blue dark:text-dark-primary",
              })
            : React.createElement(LockOpen, {
                className: "w-3.5 h-3.5 shrink-0 text-light-outline dark:text-dark-outline",
              })
          : React.createElement(FileText, {
              className: "w-3.5 h-3.5 shrink-0 text-office-blue dark:text-dark-primary",
            });

    dragGhost = createPortal(
      React.createElement(
        "div",
        {
          "aria-hidden": true,
          style: {
            position: "fixed",
            left: `${clampedLeft}px`,
            top: `${clampedTop}px`,
            pointerEvents: "none",
            zIndex: 9999,
          },
          className:
            "max-w-[224px] rounded-md px-2.5 py-1.5 bg-light-surface/95 dark:bg-dark-surface/95 border border-office-blue/55 dark:border-dark-primary/65 shadow-[0_8px_24px_rgba(15,23,42,0.18)] dark:shadow-[0_8px_24px_rgba(0,0,0,0.5)] backdrop-blur-sm flex flex-col gap-0.5",
        },
        React.createElement(
          "div",
          {
            className:
              "flex items-center gap-1.5 min-w-0 text-body-sm font-medium text-light-on-surface dark:text-dark-on-surface",
          },
          iconEl,
          React.createElement("span", { className: "truncate" }, label)
        ),
        targetLabel
          ? React.createElement(
              "div",
              {
                className:
                  "text-[11px] leading-[15px] text-office-blue dark:text-dark-primary truncate",
              },
              nt("drag.moveToTarget", { target: targetLabel })
            )
          : null
      ),
      document.body
    );
  }

  return {
    activeDrag,
    getDragProps,
    shouldSuppressClick,
    dragGhost,
  };
}
