import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import type {} from "@tiptap/extension-table";
import { TextSelection } from "@tiptap/pm/state";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  ArrowDown,
  ArrowDownAZ,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpAZ,
  Check,
  ChevronDown,
  Copy,
  CopyPlus,
  Eraser,
  FileCode2,
  MoreHorizontal,
  Plus,
  Sparkles,
  Table2,
  Trash2,
} from "lucide-react";
import {
  appendTableColAtEnd,
  appendTableRowAtEnd,
  clearSelectedCells,
  duplicateTableRow,
  getTableSelectionDetails,
  moveTableColumn,
  moveTableRow,
  resolveTableDom,
  serializeTableNodeToMarkdown,
  serializeTableNodeToTsv,
  setColumnAlignment,
  sortTableByColumn,
  type TableAlignValue,
  type TableSelectionDetails,
} from "./tableActions";
import { useNotesI18n } from "../i18n";
import { isEditorActuallyFocused, isEditorDomVisible } from "./floatingVisibility";

export interface TableFloatingControlsProps {
  editor: Editor | null;
  readOnly?: boolean;
  disabled?: boolean;
  scrollContainerRef: React.RefObject<HTMLDivElement | null>;
  onAskTableAi: (
    anchorRect: { top: number; left: number; bottom: number; right: number },
    details: TableSelectionDetails
  ) => void;
  onNotify?: (
    message: string,
    variant?: "info" | "success" | "warning" | "error"
  ) => void;
}

type DropdownKind = "row" | "col" | "more";

interface RectBox {
  top: number;
  left: number;
  bottom: number;
  right: number;
}

interface FloatingCapsuleState {
  top: number;
  left: number;
  details: TableSelectionDetails;
}

interface DropdownMenuState {
  kind: DropdownKind;
  top: number;
  left: number;
}

interface EdgeRailsState {
  tablePos: number;
  colRail: { top: number; left: number; width: number; height: number } | null;
  rowRail: { top: number; left: number; width: number; height: number } | null;
}

interface ContextMenuState {
  top: number;
  left: number;
  clickAnchor: RectBox;
  details: TableSelectionDetails;
}

interface HoveredTableRef {
  pos: number;
  dom: HTMLTableElement;
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (!text) return false;
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fall through to legacy textarea copy fallback
  }

  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

function resolveTablePosFromDom(
  editor: Editor,
  tableEl: HTMLTableElement
): number | null {
  if (!editor || editor.isDestroyed) return null;

  try {
    const pos = editor.view.posAtDOM(tableEl, 0);
    const $pos = editor.state.doc.resolve(pos);
    if ($pos.nodeAfter?.type.name === "table") {
      return pos;
    }
    for (let depth = $pos.depth; depth >= 1; depth -= 1) {
      if ($pos.node(depth).type.name === "table") {
        return $pos.before(depth);
      }
    }
  } catch {
    // Fall back to document scan below
  }

  let matchedPos: number | null = null;
  editor.state.doc.descendants((node, pos) => {
    if (matchedPos !== null) return false;
    if (node.type.name === "table") {
      const dom = resolveTableDom(editor, pos);
      if (dom === tableEl) {
        matchedPos = pos;
        return false;
      }
    }
    return true;
  });
  return matchedPos;
}

function getClipRect(scrollEl: HTMLDivElement | null): RectBox {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  if (!scrollEl) {
    return { top: 0, left: 0, bottom: vh, right: vw };
  }
  const r = scrollEl.getBoundingClientRect();
  return {
    top: Math.max(0, r.top),
    left: Math.max(0, r.left),
    bottom: Math.min(vh, r.bottom),
    right: Math.min(vw, r.right),
  };
}

function computeSelectionAnchorRect(
  editor: Editor,
  details: TableSelectionDetails,
  fallbackRect?: RectBox
): RectBox {
  const tableDom = details.table.dom;
  if (tableDom) {
    const selectedEls = tableDom.querySelectorAll("td.selectedCell, th.selectedCell");
    if (selectedEls.length > 0) {
      let top = Infinity;
      let left = Infinity;
      let bottom = -Infinity;
      let right = -Infinity;
      selectedEls.forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width === 0 && r.height === 0) return;
        if (r.top < top) top = r.top;
        if (r.left < left) left = r.left;
        if (r.bottom > bottom) bottom = r.bottom;
        if (r.right > right) right = r.right;
      });
      if (Number.isFinite(top) && Number.isFinite(left)) {
        return { top, left, bottom, right };
      }
    }

    try {
      const { node } = editor.view.domAtPos(editor.state.selection.from);
      const el = node instanceof HTMLElement ? node : node.parentElement;
      const cellEl = el?.closest("td, th");
      if (cellEl) {
        const r = cellEl.getBoundingClientRect();
        if (r.width > 0 || r.height > 0) {
          return {
            top: r.top,
            left: r.left,
            bottom: r.bottom,
            right: r.right,
          };
        }
      }
    } catch {
      // Fall through to table rect
    }

    const tr = tableDom.getBoundingClientRect();
    if (tr.width > 0 || tr.height > 0) {
      return {
        top: tr.top,
        left: tr.left,
        bottom: tr.bottom,
        right: tr.right,
      };
    }
  }

  return (
    fallbackRect ?? {
      top: 120,
      left: 120,
      bottom: 156,
      right: 320,
    }
  );
}

export const TableFloatingControls: React.FC<TableFloatingControlsProps> = ({
  editor,
  readOnly = false,
  disabled = false,
  scrollContainerRef,
  onAskTableAi,
  onNotify,
}) => {
  const { t } = useNotesI18n();

  const capsuleRef = useRef<HTMLDivElement | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);

  const hoveredTableRef = useRef<HoveredTableRef | null>(null);
  const pointerOnRailRef = useRef(false);
  const hoverClearTimerRef = useRef<number | null>(null);

  const [capsule, setCapsule] = useState<FloatingCapsuleState | null>(null);
  const [openMenu, setOpenMenu] = useState<DropdownMenuState | null>(null);
  const [edgeRails, setEdgeRails] = useState<EdgeRailsState | null>(null);
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);

  const openMenuRef = useRef<DropdownMenuState | null>(null);
  openMenuRef.current = openMenu;
  const contextMenuRefState = useRef<ContextMenuState | null>(null);
  contextMenuRefState.current = contextMenu;

  const cancelHoverClear = useCallback(() => {
    if (hoverClearTimerRef.current !== null) {
      window.clearTimeout(hoverClearTimerRef.current);
      hoverClearTimerRef.current = null;
    }
  }, []);

  const recomputeLayout = useCallback(() => {
    if (!editor || readOnly || disabled || editor.isDestroyed || !isEditorDomVisible(editor)) {
      setCapsule(null);
      setEdgeRails(null);
      return;
    }

    const clip = getClipRect(scrollContainerRef.current);
    const details = getTableSelectionDetails(editor);

    // Layer 1: Floating compact capsule toolbar above active table
    const editorFocusedOrMenuOpen =
      isEditorActuallyFocused(editor) ||
      openMenuRef.current !== null ||
      contextMenuRefState.current !== null;
    if (details?.table.dom && editorFocusedOrMenuOpen) {
      const tableRect = details.table.dom.getBoundingClientRect();
      const isVisible =
        tableRect.width > 0 &&
        tableRect.height > 0 &&
        tableRect.bottom > clip.top + 8 &&
        tableRect.top < clip.bottom - 8 &&
        tableRect.right > clip.left &&
        tableRect.left < clip.right;

      if (isVisible) {
        const capsuleHeight = capsuleRef.current?.offsetHeight || 34;
        const capsuleWidth = capsuleRef.current?.offsetWidth || 324;
        const desiredTop = tableRect.top - capsuleHeight - 8;
        const minTop = Math.max(8, clip.top + 6);
        const maxTop = Math.max(minTop, window.innerHeight - capsuleHeight - 8);
        const top = Math.max(minTop, Math.min(desiredTop, maxTop));
        const left = Math.max(
          12,
          Math.min(tableRect.left, window.innerWidth - capsuleWidth - 12)
        );
        setCapsule({ top, left, details });
      } else {
        setCapsule(null);
      }
    } else {
      setCapsule(null);
    }

    // Layer 2: Subtle hover/active edge "+" rails
    let railTarget: { pos: number; dom: HTMLTableElement } | null = null;
    const hovered = hoveredTableRef.current;
    if (hovered && document.contains(hovered.dom)) {
      const freshPos = resolveTablePosFromDom(editor, hovered.dom);
      if (freshPos !== null) {
        hoveredTableRef.current = { pos: freshPos, dom: hovered.dom };
        railTarget = { pos: freshPos, dom: hovered.dom };
      } else {
        hoveredTableRef.current = null;
      }
    }

    if (!railTarget && details?.table.dom) {
      railTarget = { pos: details.table.pos, dom: details.table.dom };
    }

    if (!railTarget) {
      setEdgeRails(null);
      return;
    }

    const tRect = railTarget.dom.getBoundingClientRect();
    if (tRect.width === 0 || tRect.height === 0) {
      setEdgeRails(null);
      return;
    }

    const visTop = Math.max(tRect.top, clip.top);
    const visBottom = Math.min(tRect.bottom, clip.bottom);
    const visLeft = Math.max(tRect.left, clip.left);
    const visRight = Math.min(tRect.right, clip.right);

    const colRailLeft = tRect.right + 6;
    const colRailHeight = visBottom - visTop;
    const colRail =
      colRailHeight >= 20 &&
      colRailLeft >= clip.left &&
      colRailLeft + 20 <= Math.min(window.innerWidth - 4, clip.right + 28)
        ? {
            top: visTop,
            left: colRailLeft,
            width: 20,
            height: colRailHeight,
          }
        : null;

    const rowRailTop = tRect.bottom + 6;
    const rowRailWidth = visRight - visLeft;
    const rowRail =
      rowRailWidth >= 24 &&
      rowRailTop >= clip.top &&
      rowRailTop + 20 <= Math.min(window.innerHeight - 4, clip.bottom + 26)
        ? {
            top: rowRailTop,
            left: visLeft,
            width: rowRailWidth,
            height: 20,
          }
        : null;

    if (!colRail && !rowRail) {
      setEdgeRails(null);
    } else {
      setEdgeRails({
        tablePos: railTarget.pos,
        colRail,
        rowRail,
      });
    }
  }, [editor, readOnly, disabled, scrollContainerRef]);

  // Sync capsule & edge rails on editor updates, scroll, resize
  useEffect(() => {
    if (!editor || readOnly || disabled || editor.isDestroyed) {
      hoveredTableRef.current = null;
      setCapsule(null);
      setOpenMenu(null);
      setEdgeRails(null);
      setContextMenu(null);
      return;
    }

    recomputeLayout();

    let rafId: number | null = null;
    const scheduleRecompute = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        recomputeLayout();
      });
    };

    const handleScroll = () => {
      setOpenMenu(null);
      setContextMenu(null);
      scheduleRecompute();
    };

    const handleEditorUpdate = () => {
      recomputeLayout();
    };

    const handleBlur = ({ event }: { event: FocusEvent }) => {
      const related = event.relatedTarget as HTMLElement | null;
      if (
        related &&
        (capsuleRef.current?.contains(related) ||
          dropdownRef.current?.contains(related) ||
          contextMenuRef.current?.contains(related))
      ) {
        return;
      }
      setCapsule(null);
      setOpenMenu(null);
    };

    editor.on("selectionUpdate", handleEditorUpdate);
    editor.on("transaction", handleEditorUpdate);
    editor.on("focus", handleEditorUpdate);
    editor.on("blur", handleBlur);

    const scrollEl = scrollContainerRef.current;
    scrollEl?.addEventListener("scroll", handleScroll, { passive: true });
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", scheduleRecompute);

    return () => {
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      editor.off("selectionUpdate", handleEditorUpdate);
      editor.off("transaction", handleEditorUpdate);
      editor.off("focus", handleEditorUpdate);
      editor.off("blur", handleBlur);
      scrollEl?.removeEventListener("scroll", handleScroll);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", scheduleRecompute);
    };
  }, [editor, readOnly, disabled, scrollContainerRef, recomputeLayout]);

  // Close capsule dropdown if active table disappears
  useEffect(() => {
    if (!capsule) {
      setOpenMenu(null);
    }
  }, [capsule]);

  // Track hovered table inside editor DOM for Layer 2 edge rails
  useEffect(() => {
    if (!editor || readOnly || disabled || editor.isDestroyed) {
      hoveredTableRef.current = null;
      return;
    }

    const dom = editor.view.dom;

    const scheduleHoverClear = () => {
      cancelHoverClear();
      hoverClearTimerRef.current = window.setTimeout(() => {
        hoverClearTimerRef.current = null;
        if (pointerOnRailRef.current) return;
        if (hoveredTableRef.current) {
          hoveredTableRef.current = null;
          recomputeLayout();
        }
      }, 220);
    };

    const handleMouseMove = (event: MouseEvent) => {
      const target = event.target as HTMLElement | null;
      const tableEl =
        (target?.closest("table") as HTMLTableElement | null) ??
        (target
          ?.closest(".tableWrapper")
          ?.querySelector("table") as HTMLTableElement | null) ??
        null;

      if (tableEl && dom.contains(tableEl)) {
        cancelHoverClear();
        if (hoveredTableRef.current?.dom !== tableEl) {
          const pos = resolveTablePosFromDom(editor, tableEl);
          if (pos !== null) {
            hoveredTableRef.current = { pos, dom: tableEl };
            recomputeLayout();
          }
        }
      } else if (hoveredTableRef.current && !pointerOnRailRef.current) {
        scheduleHoverClear();
      }
    };

    const handleMouseLeave = () => {
      if (hoveredTableRef.current && !pointerOnRailRef.current) {
        scheduleHoverClear();
      }
    };

    dom.addEventListener("mousemove", handleMouseMove, { passive: true });
    dom.addEventListener("mouseleave", handleMouseLeave);

    return () => {
      cancelHoverClear();
      dom.removeEventListener("mousemove", handleMouseMove);
      dom.removeEventListener("mouseleave", handleMouseLeave);
    };
  }, [editor, readOnly, disabled, cancelHoverClear, recomputeLayout]);

  // Layer 3: Right-click cell context menu
  useEffect(() => {
    if (!editor || readOnly || disabled || editor.isDestroyed) return;

    const dom = editor.view.dom;

    const handleContextMenu = (event: MouseEvent) => {
      if (editor.isDestroyed) return;
      const target = event.target as HTMLElement | null;
      const cellEl = target?.closest("td, th") as HTMLTableCellElement | null;
      if (!cellEl || !dom.contains(cellEl)) return;

      event.preventDefault();

      const currentDetails = getTableSelectionDetails(editor);
      const preserveMultiCell =
        cellEl.classList.contains("selectedCell") &&
        Boolean(currentDetails?.isMultiCell);

      if (!preserveMultiCell) {
        let moved = false;
        try {
          const coords = editor.view.posAtCoords({
            left: event.clientX,
            top: event.clientY,
          });
          if (coords) {
            const $resolved = editor.state.doc.resolve(coords.pos);
            let insideCell = false;
            for (let d = $resolved.depth; d >= 1; d -= 1) {
              const name = $resolved.node(d).type.name;
              if (name === "tableCell" || name === "tableHeader") {
                insideCell = true;
                break;
              }
            }
            if (insideCell) {
              const tr = editor.state.tr.setSelection(
                TextSelection.near($resolved)
              );
              editor.view.dispatch(tr);
              moved = true;
            }
          }
        } catch {
          // Fall back to posAtDOM below
        }

        if (!moved) {
          try {
            const cellPos = editor.view.posAtDOM(cellEl, 0);
            const tr = editor.state.tr.setSelection(
              TextSelection.near(editor.state.doc.resolve(cellPos))
            );
            editor.view.dispatch(tr);
          } catch {
            // Ignore fallback error
          }
        }
        editor.view.focus();
      }

      const freshDetails = getTableSelectionDetails(editor);
      if (!freshDetails) return;

      const menuWidth = 228;
      const menuHeight = 356;
      const left = Math.max(
        10,
        Math.min(event.clientX, window.innerWidth - menuWidth - 10)
      );
      const top = Math.max(
        10,
        Math.min(event.clientY, window.innerHeight - menuHeight - 10)
      );

      setOpenMenu(null);
      setContextMenu({
        top,
        left,
        clickAnchor: {
          top: event.clientY,
          left: event.clientX,
          bottom: event.clientY + 4,
          right: event.clientX + 4,
        },
        details: freshDetails,
      });
    };

    dom.addEventListener("contextmenu", handleContextMenu);
    return () => {
      dom.removeEventListener("contextmenu", handleContextMenu);
    };
  }, [editor, readOnly, disabled]);

  // Dismiss dropdowns & context menu on outside mousedown or Escape
  useEffect(() => {
    if (!openMenu && !contextMenu) return;

    const handleMouseDown = (event: MouseEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (dropdownRef.current?.contains(target)) return;
      if (contextMenuRef.current?.contains(target)) return;
      if (openMenu && capsuleRef.current?.contains(target)) return;
      setOpenMenu(null);
      setContextMenu(null);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setOpenMenu(null);
        setContextMenu(null);
      }
    };

    document.addEventListener("mousedown", handleMouseDown, true);
    document.addEventListener("keydown", handleKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown, true);
      document.removeEventListener("keydown", handleKeyDown, true);
    };
  }, [openMenu, contextMenu]);

  if (!editor || readOnly || disabled || typeof document === "undefined") {
    return null;
  }

  const preventFocusLoss = (e: React.MouseEvent) => {
    e.preventDefault();
  };

  const toggleDropdown = (
    kind: DropdownKind,
    triggerEl: HTMLButtonElement
  ) => {
    setContextMenu(null);
    if (openMenu?.kind === kind) {
      setOpenMenu(null);
      return;
    }
    const rect = triggerEl.getBoundingClientRect();
    const menuWidth = kind === "more" ? 216 : 196;
    const estimatedHeight = kind === "col" ? 270 : 230;
    const left = Math.max(
      10,
      Math.min(rect.left, window.innerWidth - menuWidth - 10)
    );
    const fitsBelow = rect.bottom + 6 + estimatedHeight <= window.innerHeight - 10;
    const top = fitsBelow
      ? rect.bottom + 6
      : Math.max(10, rect.top - estimatedHeight - 6);
    setOpenMenu({ kind, top, left });
  };

  const runAndClose = (fn: () => void) => {
    setOpenMenu(null);
    setContextMenu(null);
    fn();
    window.requestAnimationFrame(() => recomputeLayout());
  };

  const handleCopyTsv = (details: TableSelectionDetails) => {
    setOpenMenu(null);
    setContextMenu(null);
    const tsv = serializeTableNodeToTsv(details.table.node);
    void copyTextToClipboard(tsv).then((ok) => {
      if (ok) {
        onNotify?.(t("tableBar.copiedTsv"), "success");
      }
    });
  };

  const handleCopyMarkdown = (details: TableSelectionDetails) => {
    setOpenMenu(null);
    setContextMenu(null);
    const md = serializeTableNodeToMarkdown(details.table.node);
    void copyTextToClipboard(md).then((ok) => {
      if (ok) {
        onNotify?.(t("tableBar.copiedMarkdown"), "success");
      }
    });
  };

  const handleAskAi = (
    details: TableSelectionDetails,
    fallbackAnchor?: RectBox
  ) => {
    setOpenMenu(null);
    setContextMenu(null);
    const freshDetails = getTableSelectionDetails(editor) ?? details;
    const anchorRect = computeSelectionAnchorRect(
      editor,
      freshDetails,
      fallbackAnchor
    );
    onAskTableAi(anchorRect, freshDetails);
  };

  const handleRailMouseEnter = () => {
    pointerOnRailRef.current = true;
    cancelHoverClear();
  };

  const handleRailMouseLeave = () => {
    pointerOnRailRef.current = false;
    cancelHoverClear();
    hoverClearTimerRef.current = window.setTimeout(() => {
      hoverClearTimerRef.current = null;
      if (!pointerOnRailRef.current && hoveredTableRef.current) {
        hoveredTableRef.current = null;
        recomputeLayout();
      }
    }, 220);
  };

  const activeDetails = capsule?.details ?? null;
  const activeAlign: TableAlignValue = activeDetails?.currentAlign ?? "left";

  return createPortal(
    <>
      {/* Layer 1: Floating Compact Capsule Toolbar */}
      {capsule && activeDetails && (
        <div
          ref={capsuleRef}
          className="uo-table-float-bar"
          style={{ position: "fixed", top: capsule.top, left: capsule.left }}
          role="toolbar"
          aria-label={t("tableBar.aria")}
        >
          {/* Group 1: Ask AI */}
          <button
            type="button"
            className="uo-table-float-ai-btn"
            title={t("tableBar.askAiTooltip")}
            onMouseDown={preventFocusLoss}
            onClick={() =>
              handleAskAi(activeDetails, {
                top: capsule.top,
                left: capsule.left,
                bottom: capsule.top + 34,
                right: capsule.left + 280,
              })
            }
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{t("tableBar.askAi")}</span>
          </button>

          <span className="uo-editor-toolbar-sep" aria-hidden="true" />

          {/* Group 2: Row Dropdown */}
          <button
            type="button"
            className={`uo-table-float-btn ${openMenu?.kind === "row" ? "is-active" : ""}`}
            aria-haspopup="menu"
            aria-expanded={openMenu?.kind === "row"}
            onMouseDown={preventFocusLoss}
            onClick={(e) => toggleDropdown("row", e.currentTarget)}
          >
            <span>{t("tableBar.rowMenu")}</span>
            <ChevronDown className="w-3 h-3" />
          </button>

          <span className="uo-editor-toolbar-sep" aria-hidden="true" />

          {/* Group 3: Column Dropdown */}
          <button
            type="button"
            className={`uo-table-float-btn ${openMenu?.kind === "col" ? "is-active" : ""}`}
            aria-haspopup="menu"
            aria-expanded={openMenu?.kind === "col"}
            onMouseDown={preventFocusLoss}
            onClick={(e) => toggleDropdown("col", e.currentTarget)}
          >
            <span>{t("tableBar.colMenu")}</span>
            <ChevronDown className="w-3 h-3" />
          </button>

          <span className="uo-editor-toolbar-sep" aria-hidden="true" />

          {/* Group 4: 3-icon Column Alignment Toggle */}
          <div className="uo-table-float-align-group" role="group">
            <button
              type="button"
              className={`uo-table-float-icon-btn ${activeAlign === "left" ? "is-active" : ""}`}
              title={t("tableBar.alignLeft")}
              aria-label={t("tableBar.alignLeft")}
              aria-pressed={activeAlign === "left"}
              onMouseDown={preventFocusLoss}
              onClick={() => runAndClose(() => setColumnAlignment(editor, "left"))}
            >
              <AlignLeft className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              className={`uo-table-float-icon-btn ${activeAlign === "center" ? "is-active" : ""}`}
              title={t("tableBar.alignCenter")}
              aria-label={t("tableBar.alignCenter")}
              aria-pressed={activeAlign === "center"}
              onMouseDown={preventFocusLoss}
              onClick={() =>
                runAndClose(() => setColumnAlignment(editor, "center"))
              }
            >
              <AlignCenter className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              className={`uo-table-float-icon-btn ${activeAlign === "right" ? "is-active" : ""}`}
              title={t("tableBar.alignRight")}
              aria-label={t("tableBar.alignRight")}
              aria-pressed={activeAlign === "right"}
              onMouseDown={preventFocusLoss}
              onClick={() =>
                runAndClose(() => setColumnAlignment(editor, "right"))
              }
            >
              <AlignRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <span className="uo-editor-toolbar-sep" aria-hidden="true" />

          {/* Group 5: More Dropdown */}
          <button
            type="button"
            className={`uo-table-float-icon-btn ${openMenu?.kind === "more" ? "is-active" : ""}`}
            title={t("tableBar.moreMenu")}
            aria-label={t("tableBar.moreMenu")}
            aria-haspopup="menu"
            aria-expanded={openMenu?.kind === "more"}
            onMouseDown={preventFocusLoss}
            onClick={(e) => toggleDropdown("more", e.currentTarget)}
          >
            <MoreHorizontal className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Layer 1 Dropdown Popover Menus */}
      {openMenu && activeDetails && (
        <div
          ref={dropdownRef}
          className="uo-editor-popover uo-table-float-menu"
          style={{
            position: "fixed",
            top: openMenu.top,
            left: openMenu.left,
            minWidth: openMenu.kind === "more" ? 216 : 192,
          }}
          role="menu"
        >
          {openMenu.kind === "row" && (
            <div className="uo-popover-menu">
              <button
                type="button"
                className="uo-table-menu-item"
                role="menuitem"
                onMouseDown={preventFocusLoss}
                onClick={() =>
                  runAndClose(() => editor.chain().focus().addRowBefore().run())
                }
              >
                <Plus className="w-3.5 h-3.5 uo-table-menu-icon" />
                <span>{t("tableBar.addRowBeforeTitle")}</span>
              </button>
              <button
                type="button"
                className="uo-table-menu-item"
                role="menuitem"
                onMouseDown={preventFocusLoss}
                onClick={() =>
                  runAndClose(() => editor.chain().focus().addRowAfter().run())
                }
              >
                <Plus className="w-3.5 h-3.5 uo-table-menu-icon" />
                <span>{t("tableBar.addRowAfterTitle")}</span>
              </button>
              <button
                type="button"
                className="uo-table-menu-item"
                role="menuitem"
                onMouseDown={preventFocusLoss}
                onClick={() => runAndClose(() => duplicateTableRow(editor))}
              >
                <CopyPlus className="w-3.5 h-3.5 uo-table-menu-icon" />
                <span>{t("tableBar.duplicateRow")}</span>
              </button>

              <div className="uo-popover-divider" />

              <button
                type="button"
                className="uo-table-menu-item"
                role="menuitem"
                disabled={!activeDetails.canMoveRowUp}
                onMouseDown={preventFocusLoss}
                onClick={() => runAndClose(() => moveTableRow(editor, "up"))}
              >
                <ArrowUp className="w-3.5 h-3.5 uo-table-menu-icon" />
                <span>{t("tableBar.moveRowUp")}</span>
              </button>
              <button
                type="button"
                className="uo-table-menu-item"
                role="menuitem"
                disabled={!activeDetails.canMoveRowDown}
                onMouseDown={preventFocusLoss}
                onClick={() => runAndClose(() => moveTableRow(editor, "down"))}
              >
                <ArrowDown className="w-3.5 h-3.5 uo-table-menu-icon" />
                <span>{t("tableBar.moveRowDown")}</span>
              </button>

              <div className="uo-popover-divider" />

              <button
                type="button"
                className="uo-table-menu-item is-danger"
                role="menuitem"
                onMouseDown={preventFocusLoss}
                onClick={() =>
                  runAndClose(() => editor.chain().focus().deleteRow().run())
                }
              >
                <Trash2 className="w-3.5 h-3.5 uo-table-menu-icon" />
                <span>{t("tableBar.deleteRowTitle")}</span>
              </button>
            </div>
          )}

          {openMenu.kind === "col" && (
            <div className="uo-popover-menu">
              <button
                type="button"
                className="uo-table-menu-item"
                role="menuitem"
                onMouseDown={preventFocusLoss}
                onClick={() =>
                  runAndClose(() =>
                    editor.chain().focus().addColumnBefore().run()
                  )
                }
              >
                <Plus className="w-3.5 h-3.5 uo-table-menu-icon" />
                <span>{t("tableBar.addColBeforeTitle")}</span>
              </button>
              <button
                type="button"
                className="uo-table-menu-item"
                role="menuitem"
                onMouseDown={preventFocusLoss}
                onClick={() =>
                  runAndClose(() =>
                    editor.chain().focus().addColumnAfter().run()
                  )
                }
              >
                <Plus className="w-3.5 h-3.5 uo-table-menu-icon" />
                <span>{t("tableBar.addColAfterTitle")}</span>
              </button>

              <div className="uo-popover-divider" />

              <button
                type="button"
                className="uo-table-menu-item"
                role="menuitem"
                disabled={!activeDetails.canMoveColLeft}
                onMouseDown={preventFocusLoss}
                onClick={() =>
                  runAndClose(() => moveTableColumn(editor, "left"))
                }
              >
                <ArrowLeft className="w-3.5 h-3.5 uo-table-menu-icon" />
                <span>{t("tableBar.moveColLeft")}</span>
              </button>
              <button
                type="button"
                className="uo-table-menu-item"
                role="menuitem"
                disabled={!activeDetails.canMoveColRight}
                onMouseDown={preventFocusLoss}
                onClick={() =>
                  runAndClose(() => moveTableColumn(editor, "right"))
                }
              >
                <ArrowRight className="w-3.5 h-3.5 uo-table-menu-icon" />
                <span>{t("tableBar.moveColRight")}</span>
              </button>

              <div className="uo-popover-divider" />

              <button
                type="button"
                className="uo-table-menu-item"
                role="menuitem"
                onMouseDown={preventFocusLoss}
                onClick={() =>
                  runAndClose(() => sortTableByColumn(editor, "asc"))
                }
              >
                <ArrowDownAZ className="w-3.5 h-3.5 uo-table-menu-icon" />
                <span>{t("tableBar.sortAsc")}</span>
              </button>
              <button
                type="button"
                className="uo-table-menu-item"
                role="menuitem"
                onMouseDown={preventFocusLoss}
                onClick={() =>
                  runAndClose(() => sortTableByColumn(editor, "desc"))
                }
              >
                <ArrowUpAZ className="w-3.5 h-3.5 uo-table-menu-icon" />
                <span>{t("tableBar.sortDesc")}</span>
              </button>

              <div className="uo-popover-divider" />

              <button
                type="button"
                className="uo-table-menu-item is-danger"
                role="menuitem"
                onMouseDown={preventFocusLoss}
                onClick={() =>
                  runAndClose(() => editor.chain().focus().deleteColumn().run())
                }
              >
                <Trash2 className="w-3.5 h-3.5 uo-table-menu-icon" />
                <span>{t("tableBar.deleteColTitle")}</span>
              </button>
            </div>
          )}

          {openMenu.kind === "more" && (
            <div className="uo-popover-menu">
              <button
                type="button"
                className={`uo-table-menu-item ${activeDetails.hasHeaderRow ? "is-active" : ""}`}
                role="menuitem"
                onMouseDown={preventFocusLoss}
                onClick={() =>
                  runAndClose(() =>
                    editor.chain().focus().toggleHeaderRow().run()
                  )
                }
              >
                <Table2 className="w-3.5 h-3.5 uo-table-menu-icon" />
                <span className="flex-1 text-left">
                  {t("tableBar.toggleHeaderTitle")}
                </span>
                {activeDetails.hasHeaderRow && (
                  <Check className="w-3.5 h-3.5 shrink-0" />
                )}
              </button>
              <button
                type="button"
                className="uo-table-menu-item"
                role="menuitem"
                onMouseDown={preventFocusLoss}
                onClick={() => handleCopyTsv(activeDetails)}
              >
                <Copy className="w-3.5 h-3.5 uo-table-menu-icon" />
                <span>{t("tableBar.copyTsv")}</span>
              </button>
              <button
                type="button"
                className="uo-table-menu-item"
                role="menuitem"
                onMouseDown={preventFocusLoss}
                onClick={() => handleCopyMarkdown(activeDetails)}
              >
                <FileCode2 className="w-3.5 h-3.5 uo-table-menu-icon" />
                <span>{t("tableBar.copyMarkdown")}</span>
              </button>
              <button
                type="button"
                className="uo-table-menu-item"
                role="menuitem"
                onMouseDown={preventFocusLoss}
                onClick={() => runAndClose(() => clearSelectedCells(editor))}
              >
                <Eraser className="w-3.5 h-3.5 uo-table-menu-icon" />
                <span>{t("tableBar.clearCells")}</span>
              </button>

              <div className="uo-popover-divider" />

              <button
                type="button"
                className="uo-table-menu-item is-danger"
                role="menuitem"
                onMouseDown={preventFocusLoss}
                onClick={() =>
                  runAndClose(() => editor.chain().focus().deleteTable().run())
                }
              >
                <Trash2 className="w-3.5 h-3.5 uo-table-menu-icon" />
                <span>{t("tableBar.deleteTable")}</span>
              </button>
            </div>
          )}
        </div>
      )}

      {/* Layer 2: Subtle Hover Edge "+" Rails (Right & Bottom) */}
      {edgeRails?.colRail && (
        <button
          type="button"
          className="uo-table-edge-rail is-col"
          style={{
            position: "fixed",
            top: edgeRails.colRail.top,
            left: edgeRails.colRail.left,
            width: edgeRails.colRail.width,
            height: edgeRails.colRail.height,
          }}
          title={t("tableBar.addColEdgeTitle")}
          aria-label={t("tableBar.addColEdgeTitle")}
          onMouseEnter={handleRailMouseEnter}
          onMouseLeave={handleRailMouseLeave}
          onMouseDown={preventFocusLoss}
          onClick={() =>
            runAndClose(() => appendTableColAtEnd(editor, edgeRails.tablePos))
          }
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      )}

      {edgeRails?.rowRail && (
        <button
          type="button"
          className="uo-table-edge-rail is-row"
          style={{
            position: "fixed",
            top: edgeRails.rowRail.top,
            left: edgeRails.rowRail.left,
            width: edgeRails.rowRail.width,
            height: edgeRails.rowRail.height,
          }}
          title={t("tableBar.addRowEdgeTitle")}
          aria-label={t("tableBar.addRowEdgeTitle")}
          onMouseEnter={handleRailMouseEnter}
          onMouseLeave={handleRailMouseLeave}
          onMouseDown={preventFocusLoss}
          onClick={() =>
            runAndClose(() => appendTableRowAtEnd(editor, edgeRails.tablePos))
          }
        >
          <Plus className="w-3.5 h-3.5" />
        </button>
      )}

      {/* Layer 3: Right-Click Cell Context Menu */}
      {contextMenu && (
        <div
          ref={contextMenuRef}
          className="uo-editor-popover uo-table-context-menu"
          style={{
            position: "fixed",
            top: contextMenu.top,
            left: contextMenu.left,
            minWidth: 224,
          }}
          role="menu"
          aria-label={t("tableBar.contextMenuAria")}
        >
          <div className="uo-popover-menu">
            <button
              type="button"
              className="uo-table-context-ai-item"
              role="menuitem"
              onMouseDown={preventFocusLoss}
              onClick={() =>
                handleAskAi(contextMenu.details, contextMenu.clickAnchor)
              }
            >
              <Sparkles className="w-3.5 h-3.5 shrink-0" />
              <span className="flex-1 text-left">
                {t("tableBar.askAiSelection")}
              </span>
              {contextMenu.details.isMultiCell &&
                contextMenu.details.aiSelection.summary && (
                  <span className="uo-table-context-badge">
                    {contextMenu.details.aiSelection.summary}
                  </span>
                )}
            </button>

            <div className="uo-popover-divider" />

            <button
              type="button"
              className="uo-table-menu-item"
              role="menuitem"
              onMouseDown={preventFocusLoss}
              onClick={() =>
                runAndClose(() => editor.chain().focus().addRowBefore().run())
              }
            >
              <Plus className="w-3.5 h-3.5 uo-table-menu-icon" />
              <span>{t("tableBar.addRowBeforeTitle")}</span>
            </button>
            <button
              type="button"
              className="uo-table-menu-item"
              role="menuitem"
              onMouseDown={preventFocusLoss}
              onClick={() =>
                runAndClose(() => editor.chain().focus().addRowAfter().run())
              }
            >
              <Plus className="w-3.5 h-3.5 uo-table-menu-icon" />
              <span>{t("tableBar.addRowAfterTitle")}</span>
            </button>
            <button
              type="button"
              className="uo-table-menu-item"
              role="menuitem"
              disabled={!contextMenu.details.canMoveRowUp}
              onMouseDown={preventFocusLoss}
              onClick={() => runAndClose(() => moveTableRow(editor, "up"))}
            >
              <ArrowUp className="w-3.5 h-3.5 uo-table-menu-icon" />
              <span>{t("tableBar.moveRowUp")}</span>
            </button>
            <button
              type="button"
              className="uo-table-menu-item"
              role="menuitem"
              disabled={!contextMenu.details.canMoveRowDown}
              onMouseDown={preventFocusLoss}
              onClick={() => runAndClose(() => moveTableRow(editor, "down"))}
            >
              <ArrowDown className="w-3.5 h-3.5 uo-table-menu-icon" />
              <span>{t("tableBar.moveRowDown")}</span>
            </button>

            <div className="uo-popover-divider" />

            <button
              type="button"
              className="uo-table-menu-item"
              role="menuitem"
              onMouseDown={preventFocusLoss}
              onClick={() =>
                runAndClose(() => sortTableByColumn(editor, "asc"))
              }
            >
              <ArrowDownAZ className="w-3.5 h-3.5 uo-table-menu-icon" />
              <span>{t("tableBar.sortAsc")}</span>
            </button>
            <button
              type="button"
              className="uo-table-menu-item"
              role="menuitem"
              onMouseDown={preventFocusLoss}
              onClick={() =>
                runAndClose(() => sortTableByColumn(editor, "desc"))
              }
            >
              <ArrowUpAZ className="w-3.5 h-3.5 uo-table-menu-icon" />
              <span>{t("tableBar.sortDesc")}</span>
            </button>
            <button
              type="button"
              className="uo-table-menu-item"
              role="menuitem"
              onMouseDown={preventFocusLoss}
              onClick={() => handleCopyTsv(contextMenu.details)}
            >
              <Copy className="w-3.5 h-3.5 uo-table-menu-icon" />
              <span>{t("tableBar.copyTsv")}</span>
            </button>
            <button
              type="button"
              className="uo-table-menu-item"
              role="menuitem"
              onMouseDown={preventFocusLoss}
              onClick={() => runAndClose(() => clearSelectedCells(editor))}
            >
              <Eraser className="w-3.5 h-3.5 uo-table-menu-icon" />
              <span>{t("tableBar.clearCells")}</span>
            </button>

            <div className="uo-popover-divider" />

            <button
              type="button"
              className="uo-table-menu-item is-danger"
              role="menuitem"
              onMouseDown={preventFocusLoss}
              onClick={() =>
                runAndClose(() => editor.chain().focus().deleteRow().run())
              }
            >
              <Trash2 className="w-3.5 h-3.5 uo-table-menu-icon" />
              <span>{t("tableBar.deleteRowTitle")}</span>
            </button>
          </div>
        </div>
      )}
    </>,
    document.body
  );
};
