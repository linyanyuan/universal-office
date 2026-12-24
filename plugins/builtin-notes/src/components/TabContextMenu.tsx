import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeftRight,
  ArrowUpRight,
  Check,
  ChevronRight,
  Columns2,
  Copy,
  Download,
  ExternalLink,
  Folder,
  FolderInput,
  FolderOpen,
  Lock,
  LockOpen,
  MoreHorizontal,
  Pencil,
  Pin,
  PinOff,
  RotateCcw,
  Rows2,
  Star,
  Trash2,
  X,
} from "lucide-react";
import type { FolderRecord, NoteRecord, SplitDirection } from "../store";
import { useNotesI18n } from "../i18n";

export interface TabContextMenuProps {
  note: NoteRecord;
  position: { x: number; y: number };
  folders: FolderRecord[];
  isTabLocked: boolean;
  canCloseTab: boolean;
  canCloseOtherTabs: boolean;
  isSplitMode: boolean;
  splitDirection: SplitDirection;
  onClose: () => void;
  onCloseTab: () => void;
  onToggleTabLock: () => void;
  onCloseOtherTabs: () => void;
  onSplitHorizontal: () => void;
  onSplitVertical: () => void;
  onSwitchSplitDirection: () => void;
  onMoveTabToOtherPane: () => void;
  onOpenInOtherPane: () => void;
  onOpenInNewTab: () => void;
  onRename: () => void;
  onMoveToFolder: (folderId: string) => void;
  onToggleStar: () => void;
  onTogglePinNote: () => void;
  onTogglePrivate: () => void;
  onDuplicate: () => void;
  onExportMarkdown: () => void;
  onRevealInExplorer?: () => void;
  onOpenWithDefaultApp?: () => void;
  onTrash: () => void;
  onRestore: () => void;
  onDeletePermanently: () => void;
}

const VIEWPORT_PADDING = 8;
const SUBMENU_WIDTH = 216;

interface FlattenedFolderItem {
  folder: FolderRecord;
  depth: number;
}

function flattenFolderHierarchy(folders: FolderRecord[]): FlattenedFolderItem[] {
  const validIds = new Set(folders.map((f) => f.id));
  const childrenMap = new Map<string | null, FolderRecord[]>();

  for (const folder of folders) {
    const parentKey =
      folder.parentId && validIds.has(folder.parentId) && folder.parentId !== folder.id
        ? folder.parentId
        : null;
    const list = childrenMap.get(parentKey) ?? [];
    list.push(folder);
    childrenMap.set(parentKey, list);
  }

  const result: FlattenedFolderItem[] = [];
  const visited = new Set<string>();

  const walk = (parentId: string | null, depth: number) => {
    const children = childrenMap.get(parentId) ?? [];
    for (const child of children) {
      if (visited.has(child.id)) continue;
      visited.add(child.id);
      result.push({ folder: child, depth });
      walk(child.id, depth + 1);
    }
  };

  walk(null, 0);
  for (const folder of folders) {
    if (!visited.has(folder.id)) {
      result.push({ folder, depth: 0 });
    }
  }
  return result;
}

type SubmenuKind = "move" | "more" | null;

export const TabContextMenu: React.FC<TabContextMenuProps> = ({
  note,
  position,
  folders,
  isTabLocked,
  canCloseTab,
  canCloseOtherTabs,
  isSplitMode,
  splitDirection,
  onClose,
  onCloseTab,
  onToggleTabLock,
  onCloseOtherTabs,
  onSplitHorizontal,
  onSplitVertical,
  onSwitchSplitDirection,
  onMoveTabToOtherPane,
  onOpenInOtherPane,
  onOpenInNewTab,
  onRename,
  onMoveToFolder,
  onToggleStar,
  onTogglePinNote,
  onTogglePrivate,
  onDuplicate,
  onExportMarkdown,
  onRevealInExplorer,
  onOpenWithDefaultApp,
  onTrash,
  onRestore,
  onDeletePermanently,
}) => {
  const { t } = useNotesI18n();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const moveTriggerRef = useRef<HTMLDivElement | null>(null);
  const moreTriggerRef = useRef<HTMLDivElement | null>(null);
  const submenuRef = useRef<HTMLDivElement | null>(null);

  const [coords, setCoords] = useState<{ left: number; top: number }>({
    left: position.x,
    top: position.y,
  });
  const [openSubmenu, setOpenSubmenu] = useState<SubmenuKind>(null);
  const [submenuFlipLeft, setSubmenuFlipLeft] = useState(false);
  const [submenuTopOffset, setSubmenuTopOffset] = useState(0);

  const flattenedFolders = useMemo(() => flattenFolderHierarchy(folders), [folders]);

  useEffect(() => {
    setOpenSubmenu(null);
  }, [note.id, position.x, position.y]);

  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let left = position.x;
    if (left + rect.width > vw - VIEWPORT_PADDING) {
      left = position.x - rect.width;
    }
    left = Math.max(
      VIEWPORT_PADDING,
      Math.min(left, vw - rect.width - VIEWPORT_PADDING)
    );

    let top = position.y;
    if (top + rect.height > vh - VIEWPORT_PADDING) {
      top = position.y - rect.height;
    }
    top = Math.max(
      VIEWPORT_PADDING,
      Math.min(top, vh - rect.height - VIEWPORT_PADDING)
    );

    setCoords({ left, top });
  }, [position.x, position.y, note.trashed, isSplitMode, isTabLocked, canCloseOtherTabs]);

  useLayoutEffect(() => {
    if (!openSubmenu) return;
    const triggerEl =
      openSubmenu === "move" ? moveTriggerRef.current : moreTriggerRef.current;
    const subEl = submenuRef.current;
    if (!triggerEl) return;

    const triggerRect = triggerEl.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    const shouldFlipLeft =
      triggerRect.right + SUBMENU_WIDTH + 6 > vw - VIEWPORT_PADDING &&
      triggerRect.left - SUBMENU_WIDTH - 6 >= VIEWPORT_PADDING;
    setSubmenuFlipLeft(shouldFlipLeft);

    if (subEl) {
      const subRect = subEl.getBoundingClientRect();
      const overflowBottom = triggerRect.top + subRect.height - (vh - VIEWPORT_PADDING);
      if (overflowBottom > 0) {
        const maxShiftUp = triggerRect.top - VIEWPORT_PADDING;
        setSubmenuTopOffset(-Math.min(overflowBottom, Math.max(0, maxShiftUp)));
      } else {
        setSubmenuTopOffset(0);
      }
    }
  }, [openSubmenu, flattenedFolders.length, coords.left, coords.top]);

  useEffect(() => {
    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target)) return;
      if (submenuRef.current?.contains(target)) return;
      onClose();
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (e.defaultPrevented) return;
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    const handleResize = () => onClose();
    const handleScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (target && submenuRef.current?.contains(target)) return;
      onClose();
    };

    document.addEventListener("mousedown", handleMouseDown, true);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleResize);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown, true);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [onClose]);

  const runAction = (fn: () => void) => {
    fn();
    onClose();
  };

  const itemCls =
    "w-full px-2.5 py-1.5 rounded-sm text-left text-body-sm flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container transition-colors duration-100 select-none";
  const disabledCls =
    "opacity-45 cursor-not-allowed hover:bg-transparent dark:hover:bg-transparent";
  const dangerCls =
    "w-full px-2.5 py-1.5 rounded-sm text-left text-body-sm flex items-center gap-2 text-light-error dark:text-dark-error hover:bg-light-error-container/50 dark:hover:bg-dark-error-container/35 transition-colors duration-100 select-none";
  const divider = (
    <div className="h-px my-1 bg-light-outline-variant dark:bg-dark-outline-variant" />
  );

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      ref={menuRef}
      role="menu"
      aria-label={t("context.menuAria")}
      style={{ left: coords.left, top: coords.top }}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-50 w-[216px] p-1 rounded-md bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant shadow-[0_10px_28px_rgba(15,23,42,0.14),0_2px_6px_rgba(15,23,42,0.06)] dark:shadow-[0_10px_30px_rgba(0,0,0,0.48)] animate-fade-slide flex flex-col gap-0.5"
    >
      {/* Group 1: Tab lifecycle (Close / Lock / Close others) */}
      <button
        type="button"
        role="menuitem"
        data-no-pane-focus="true"
        disabled={isTabLocked || !canCloseTab}
        title={isTabLocked ? t("tabs.lockedBadge") : undefined}
        onMouseEnter={() => setOpenSubmenu(null)}
        onClick={() => {
          if (isTabLocked || !canCloseTab) return;
          runAction(onCloseTab);
        }}
        className={`${itemCls} ${isTabLocked || !canCloseTab ? disabledCls : ""}`}
      >
        <X className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
        <span className="truncate">{t("tabs.closeTab")}</span>
      </button>

      <button
        type="button"
        role="menuitem"
        onMouseEnter={() => setOpenSubmenu(null)}
        onClick={() => runAction(onToggleTabLock)}
        className={itemCls}
      >
        {isTabLocked ? (
          <PinOff className="w-3.5 h-3.5 shrink-0 text-office-blue dark:text-dark-primary" />
        ) : (
          <Pin className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
        )}
        <span className="truncate">
          {isTabLocked ? t("tabs.unlockTab") : t("tabs.lockTab")}
        </span>
      </button>

      {canCloseOtherTabs && (
        <button
          type="button"
          role="menuitem"
          onMouseEnter={() => setOpenSubmenu(null)}
          onClick={() => runAction(onCloseOtherTabs)}
          className={itemCls}
        >
          <X className="w-3.5 h-3.5 shrink-0 text-light-outline dark:text-dark-outline" />
          <span className="truncate">{t("tabs.closeOthers")}</span>
        </button>
      )}

      {note.trashed ? (
        <>
          {divider}
          <button
            type="button"
            role="menuitem"
            onMouseEnter={() => setOpenSubmenu(null)}
            onClick={() => runAction(onRestore)}
            className={itemCls}
          >
            <RotateCcw className="w-3.5 h-3.5 shrink-0 text-office-blue dark:text-dark-primary" />
            <span className="truncate">{t("context.restore")}</span>
          </button>
          {divider}
          <button
            type="button"
            role="menuitem"
            onMouseEnter={() => setOpenSubmenu(null)}
            onClick={() => runAction(onDeletePermanently)}
            className={dangerCls}
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{t("context.deletePermanently")}</span>
          </button>
        </>
      ) : (
        <>
          {divider}

          {/* Group 2: Split / Pane management (Obsidian style) */}
          {!isSplitMode ? (
            <>
              <button
                type="button"
                role="menuitem"
                onMouseEnter={() => setOpenSubmenu(null)}
                onClick={() => runAction(onSplitHorizontal)}
                className={itemCls}
              >
                <Columns2 className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                <span className="truncate">{t("tabs.splitHorizontal")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onMouseEnter={() => setOpenSubmenu(null)}
                onClick={() => runAction(onSplitVertical)}
                className={itemCls}
              >
                <Rows2 className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                <span className="truncate">{t("tabs.splitVertical")}</span>
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                role="menuitem"
                onMouseEnter={() => setOpenSubmenu(null)}
                onClick={() => runAction(onMoveTabToOtherPane)}
                className={itemCls}
              >
                <ArrowLeftRight className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                <span className="truncate">{t("tabs.moveToOtherPane")}</span>
              </button>
              <button
                type="button"
                role="menuitem"
                onMouseEnter={() => setOpenSubmenu(null)}
                onClick={() => runAction(onSwitchSplitDirection)}
                className={itemCls}
              >
                {splitDirection === "horizontal" ? (
                  <Rows2 className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                ) : (
                  <Columns2 className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                )}
                <span className="truncate">
                  {splitDirection === "horizontal"
                    ? t("tabs.switchToVertical")
                    : t("tabs.switchToHorizontal")}
                </span>
              </button>
              <button
                type="button"
                role="menuitem"
                onMouseEnter={() => setOpenSubmenu(null)}
                onClick={() => runAction(onOpenInOtherPane)}
                className={itemCls}
              >
                <Columns2 className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                <span className="truncate">{t("context.openInSplit")}</span>
              </button>
            </>
          )}

          {divider}

          {/* Group 3: Core Note Management */}
          <button
            type="button"
            role="menuitem"
            onMouseEnter={() => setOpenSubmenu(null)}
            onClick={() => runAction(onRename)}
            className={itemCls}
          >
            <Pencil className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
            <span className="truncate">{t("context.rename")}</span>
          </button>

          {/* Move to Folder Submenu */}
          <div
            ref={moveTriggerRef}
            className="relative"
            onMouseEnter={() => setOpenSubmenu("move")}
            onMouseLeave={() => setOpenSubmenu((cur) => (cur === "move" ? null : cur))}
          >
            <button
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={openSubmenu === "move"}
              onClick={() => setOpenSubmenu((cur) => (cur === "move" ? null : "move"))}
              className={`${itemCls} justify-between ${
                openSubmenu === "move"
                  ? "bg-light-surface-container dark:bg-dark-surface-container"
                  : ""
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                <FolderInput className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                <span className="truncate">{t("context.moveTo")}</span>
              </span>
              <ChevronRight className="w-3.5 h-3.5 shrink-0 text-light-outline dark:text-dark-outline" />
            </button>

            {openSubmenu === "move" && flattenedFolders.length > 0 && (
              <div
                style={{ top: submenuTopOffset }}
                className={`absolute z-50 ${
                  submenuFlipLeft ? "right-full pr-1" : "left-full pl-1"
                }`}
              >
              <div
                ref={submenuRef}
                role="menu"
                aria-label={t("context.selectFolderAria")}
                className="w-[216px] p-1 rounded-md bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant shadow-[0_10px_28px_rgba(15,23,42,0.14),0_2px_6px_rgba(15,23,42,0.06)] dark:shadow-[0_10px_30px_rgba(0,0,0,0.48)]"
              >
                <div className="px-2 py-1 text-[11px] font-medium text-light-outline dark:text-dark-outline select-none">
                  {t("context.moveToFolder")}
                </div>
                <div className="max-h-60 overflow-y-auto flex flex-col gap-0.5">
                  {flattenedFolders.map(({ folder, depth }) => {
                    const isCurrent = folder.id === note.folderId;
                    const indentPx = 8 + Math.min(depth, 5) * 14;
                    return (
                      <button
                        key={folder.id}
                        type="button"
                        role="menuitem"
                        style={{ paddingLeft: `${indentPx}px` }}
                        onClick={() => {
                          if (!isCurrent) {
                            onMoveToFolder(folder.id);
                          }
                          onClose();
                        }}
                        className={`w-full pr-2 py-1.5 rounded-sm text-left text-body-sm flex items-center justify-between gap-2 transition-colors duration-100 select-none ${
                          isCurrent
                            ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium"
                            : "text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                        }`}
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          <Folder
                            className={`w-3.5 h-3.5 shrink-0 ${
                              depth > 0 ? "opacity-60" : "opacity-80"
                            }`}
                          />
                          <span className="truncate">{folder.name}</span>
                        </span>
                        {isCurrent && <Check className="w-3.5 h-3.5 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              </div>
              </div>
            )}
          </div>

          <button
            type="button"
            role="menuitem"
            onMouseEnter={() => setOpenSubmenu(null)}
            onClick={() => runAction(onToggleStar)}
            className={itemCls}
          >
            <Star
              className={`w-3.5 h-3.5 shrink-0 ${
                note.starred
                  ? "text-light-warning dark:text-dark-warning"
                  : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
              }`}
              fill={note.starred ? "currentColor" : "none"}
            />
            <span className="truncate">
              {note.starred ? t("context.unstar") : t("context.star")}
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            onMouseEnter={() => setOpenSubmenu(null)}
            onClick={() => runAction(onTogglePinNote)}
            className={itemCls}
          >
            <Pin
              className={`w-3.5 h-3.5 shrink-0 ${
                note.pinned
                  ? "text-office-blue dark:text-dark-primary"
                  : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
              }`}
              fill={note.pinned ? "currentColor" : "none"}
            />
            <span className="truncate">
              {note.pinned ? t("context.unpin") : t("context.pin")}
            </span>
          </button>

          <button
            type="button"
            role="menuitem"
            onMouseEnter={() => setOpenSubmenu(null)}
            onClick={() => runAction(onTogglePrivate)}
            className={itemCls}
          >
            {note.isPrivate ? (
              <LockOpen className="w-3.5 h-3.5 shrink-0 text-office-blue dark:text-dark-primary" />
            ) : (
              <Lock className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
            )}
            <span className="truncate">
              {note.isPrivate ? t("context.removePrivate") : t("context.makePrivate")}
            </span>
          </button>

          {divider}

          {/* Group 4: More file & external actions submenu (keeps main menu tidy) */}
          <div
            ref={moreTriggerRef}
            className="relative"
            onMouseEnter={() => setOpenSubmenu("more")}
            onMouseLeave={() => setOpenSubmenu((cur) => (cur === "more" ? null : cur))}
          >
            <button
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={openSubmenu === "more"}
              onClick={() => setOpenSubmenu((cur) => (cur === "more" ? null : "more"))}
              className={`${itemCls} justify-between ${
                openSubmenu === "more"
                  ? "bg-light-surface-container dark:bg-dark-surface-container"
                  : ""
              }`}
            >
              <span className="flex items-center gap-2 min-w-0">
                <MoreHorizontal className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                <span className="truncate">{t("tabs.moreActions")}</span>
              </span>
              <ChevronRight className="w-3.5 h-3.5 shrink-0 text-light-outline dark:text-dark-outline" />
            </button>

            {openSubmenu === "more" && (
              <div
                style={{ top: submenuTopOffset }}
                className={`absolute z-50 ${
                  submenuFlipLeft ? "right-full pr-1" : "left-full pl-1"
                }`}
              >
              <div
                ref={submenuRef}
                role="menu"
                aria-label={t("tabs.moreActions")}
                className="w-[216px] p-1 rounded-md bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant shadow-[0_10px_28px_rgba(15,23,42,0.14),0_2px_6px_rgba(15,23,42,0.06)] dark:shadow-[0_10px_30px_rgba(0,0,0,0.48)] flex flex-col gap-0.5"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(onOpenInNewTab)}
                  className={itemCls}
                >
                  <ExternalLink className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                  <span className="truncate">{t("context.openInNewTab")}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(onDuplicate)}
                  className={itemCls}
                >
                  <Copy className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                  <span className="truncate">{t("context.duplicate")}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => runAction(onExportMarkdown)}
                  className={itemCls}
                >
                  <Download className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                  <span className="truncate">{t("context.exportMd")}</span>
                </button>
                {(onRevealInExplorer || onOpenWithDefaultApp) && (
                  <>
                    {divider}
                    {onRevealInExplorer && (
                      <button
                        type="button"
                        role="menuitem"
                        disabled={Boolean(note.isPrivate)}
                        title={
                          note.isPrivate
                            ? t("context.privateExternalDisabled")
                            : undefined
                        }
                        onClick={() => {
                          if (note.isPrivate) return;
                          runAction(onRevealInExplorer);
                        }}
                        className={`${itemCls} ${note.isPrivate ? disabledCls : ""}`}
                      >
                        <FolderOpen className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                        <span className="truncate">{t("context.revealInExplorer")}</span>
                      </button>
                    )}
                    {onOpenWithDefaultApp && (
                      <button
                        type="button"
                        role="menuitem"
                        disabled={Boolean(note.isPrivate)}
                        title={
                          note.isPrivate
                            ? t("context.privateExternalDisabled")
                            : undefined
                        }
                        onClick={() => {
                          if (note.isPrivate) return;
                          runAction(onOpenWithDefaultApp);
                        }}
                        className={`${itemCls} ${note.isPrivate ? disabledCls : ""}`}
                      >
                        <ArrowUpRight className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                        <span className="truncate">
                          {t("context.openWithDefaultApp")}
                        </span>
                      </button>
                    )}
                  </>
                )}
              </div>
              </div>
            )}
          </div>

          {divider}

          {/* Group 5: Danger */}
          <button
            type="button"
            role="menuitem"
            onMouseEnter={() => setOpenSubmenu(null)}
            onClick={() => runAction(onTrash)}
            className={dangerCls}
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{t("context.moveToTrash")}</span>
          </button>
        </>
      )}
    </div>,
    document.body
  );
};
