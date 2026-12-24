import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowUpRight,
  Check,
  ChevronLeft,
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
  Pencil,
  Pin,
  RotateCcw,
  Star,
  Trash2,
  X,
} from "lucide-react";
import type { FolderRecord, NoteRecord } from "../store";
import { useNotesI18n } from "../i18n";

export interface NoteContextMenuProps {
  note: NoteRecord;
  position: { x: number; y: number };
  folders: FolderRecord[];
  isMobile?: boolean;
  onClose: () => void;
  onOpenInNewTab?: (note: NoteRecord) => void;
  onOpenInSplit?: (note: NoteRecord) => void;
  onRevealInExplorer?: (note: NoteRecord) => void;
  onOpenWithDefaultApp?: (note: NoteRecord) => void;
  onToggleStar: (note: NoteRecord) => void;
  onTogglePin: (note: NoteRecord) => void;
  onMoveToFolder: (note: NoteRecord, folderId: string) => void;
  onTogglePrivate: (note: NoteRecord) => void;
  onRename: (note: NoteRecord) => void;
  onDuplicate: (note: NoteRecord) => void;
  onExportMarkdown: (note: NoteRecord) => void;
  onTrash: (note: NoteRecord) => void;
  onRestore: (note: NoteRecord) => void;
  onDeletePermanently: (note: NoteRecord) => void;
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

  // Guard against any disconnected cycle
  for (const folder of folders) {
    if (!visited.has(folder.id)) {
      result.push({ folder, depth: 0 });
    }
  }

  return result;
}

export const NoteContextMenu: React.FC<NoteContextMenuProps> = ({
  note,
  position,
  folders,
  isMobile = false,
  onClose,
  onOpenInNewTab,
  onOpenInSplit,
  onRevealInExplorer,
  onOpenWithDefaultApp,
  onToggleStar,
  onTogglePin,
  onMoveToFolder,
  onTogglePrivate,
  onRename,
  onDuplicate,
  onExportMarkdown,
  onTrash,
  onRestore,
  onDeletePermanently,
}) => {
  const { t } = useNotesI18n();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const moveItemRef = useRef<HTMLDivElement | null>(null);
  const submenuRef = useRef<HTMLDivElement | null>(null);

  const [coords, setCoords] = useState<{ left: number; top: number }>({
    left: position.x,
    top: position.y,
  });
  const [submenuOpen, setSubmenuOpen] = useState(false);
  const [submenuFlipLeft, setSubmenuFlipLeft] = useState(false);
  const [submenuTopOffset, setSubmenuTopOffset] = useState(0);

  const flattenedFolders = useMemo(
    () => flattenFolderHierarchy(folders),
    [folders]
  );

  // Reset submenu whenever note or anchor changes
  useEffect(() => {
    setSubmenuOpen(false);
  }, [note.id, position.x, position.y]);

  // Clamp main menu cleanly inside the viewport (auto-flip left/up if near edge)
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
  }, [position.x, position.y, note.trashed, note.isPrivate, isMobile]);

  // Compute submenu horizontal flip & vertical clamping when opened
  useLayoutEffect(() => {
    if (!submenuOpen) return;
    const triggerEl = moveItemRef.current;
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
  }, [submenuOpen, flattenedFolders.length, coords.left, coords.top]);

  // Dismiss on outside mousedown, Escape, resize, or external scroll (desktop floating menu only; mobile sheet handles backdrop & Escape cleanly)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        e.stopPropagation();
        if (isMobile && submenuOpen) {
          setSubmenuOpen(false);
        } else {
          onClose();
        }
      }
    };

    if (isMobile) {
      document.addEventListener("keydown", handleKeyDown);
      return () => {
        document.removeEventListener("keydown", handleKeyDown);
      };
    }

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target)) return;
      if (submenuRef.current?.contains(target)) return;
      onClose();
    };

    const handleWindowChange = () => {
      onClose();
    };

    const handleScroll = (e: Event) => {
      const target = e.target as Node | null;
      if (target && submenuRef.current?.contains(target)) return;
      onClose();
    };

    document.addEventListener("mousedown", handleMouseDown, true);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleWindowChange);
    window.addEventListener("scroll", handleScroll, true);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown, true);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleWindowChange);
      window.removeEventListener("scroll", handleScroll, true);
    };
  }, [onClose, isMobile, submenuOpen]);

  const runAction = (fn: () => void) => {
    fn();
    onClose();
  };

  if (isMobile) {
    const mobileRowClass =
      "w-full min-h-[46px] px-4 py-2.5 rounded-xl text-left text-[14.5px] flex items-center justify-between gap-3 text-light-on-surface dark:text-dark-on-surface active:bg-light-surface-container dark:active:bg-dark-surface-container transition-colors select-none";
    const mobileDangerRowClass =
      "w-full min-h-[46px] px-4 py-2.5 rounded-xl text-left text-[14.5px] flex items-center gap-3 text-light-error dark:text-dark-error active:bg-light-error-container/50 dark:active:bg-dark-error-container/35 transition-colors select-none";

    const mobileSheet = (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={t("context.menuAria")}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) {
            onClose();
          }
        }}
        className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-[2px]"
      >
        <div
          ref={menuRef}
          className="w-full max-w-[520px] max-h-[82dvh] rounded-t-[22px] bg-light-surface dark:bg-dark-surface border-t border-light-outline-variant dark:border-dark-outline-variant shadow-[0_-14px_40px_rgba(15,23,42,0.18)] dark:shadow-[0_-14px_40px_rgba(0,0,0,0.52)] flex flex-col overflow-hidden animate-fade-slide"
        >
          {/* Handle */}
          <div className="pt-2.5 pb-1 flex justify-center shrink-0">
            <span
              aria-hidden="true"
              className="w-9 h-1 rounded-full bg-light-outline-variant dark:bg-dark-outline-variant"
            />
          </div>

          {/* Sheet Header */}
          <div className="px-4 pt-1 pb-3 border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-2 shrink-0">
            {submenuOpen ? (
              <button
                type="button"
                onClick={() => setSubmenuOpen(false)}
                className="h-8 -ml-1.5 px-1.5 pr-2.5 rounded-lg inline-flex items-center gap-0.5 text-[14px] font-medium text-office-blue dark:text-dark-primary active:bg-light-surface-container dark:active:bg-dark-surface-container"
              >
                <ChevronLeft className="w-4 h-4 shrink-0" strokeWidth={2} />
                <span>{t("mobile.backToActions")}</span>
              </button>
            ) : (
              <div className="min-w-0 flex-1">
                <div className="text-[15px] leading-[21px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                  {note.title || t("common.untitledNote")}
                </div>
                <div className="text-[11.5px] text-light-outline dark:text-dark-outline truncate">
                  {t("mobile.moreActionsTitle")}
                </div>
              </div>
            )}

            {submenuOpen && (
              <div className="text-[15px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate flex-1 text-center">
                {t("context.moveToFolder")}
              </div>
            )}

            <button
              type="button"
              onClick={onClose}
              aria-label={t("common.close")}
              className="w-8 h-8 rounded-full flex items-center justify-center text-light-outline dark:text-dark-outline active:bg-light-surface-container dark:active:bg-dark-surface-container shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Sheet Body */}
          <div
            style={{ paddingBottom: "max(18px, env(safe-area-inset-bottom, 0px))" }}
            className="flex-1 min-h-0 overflow-y-auto px-2.5 pt-2 flex flex-col gap-0.5"
          >
            {submenuOpen ? (
              flattenedFolders.map(({ folder, depth }) => {
                const isCurrent = folder.id === note.folderId;
                return (
                  <button
                    key={folder.id}
                    type="button"
                    style={{ paddingLeft: `${16 + Math.min(depth, 4) * 16}px` }}
                    onClick={() => {
                      if (!isCurrent) onMoveToFolder(note, folder.id);
                      onClose();
                    }}
                    className={`w-full min-h-[44px] pr-4 py-2 rounded-xl text-left text-[14.5px] flex items-center justify-between gap-2 transition-colors ${
                      isCurrent
                        ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-semibold"
                        : "text-light-on-surface dark:text-dark-on-surface active:bg-light-surface-container dark:active:bg-dark-surface-container"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Folder className="w-4 h-4 shrink-0 opacity-75" strokeWidth={1.7} />
                      <span className="truncate">{folder.name}</span>
                    </span>
                    {isCurrent && <Check className="w-4 h-4 shrink-0" />}
                  </button>
                );
              })
            ) : note.trashed ? (
              <>
                <button
                  type="button"
                  onClick={() => runAction(() => onRestore(note))}
                  className={mobileRowClass}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <RotateCcw className="w-4.5 h-4.5 shrink-0 text-office-blue dark:text-dark-primary" />
                    <span className="truncate">{t("context.restore")}</span>
                  </span>
                </button>
                <div className="h-px my-1 mx-3 bg-light-outline-variant dark:bg-dark-outline-variant" />
                <button
                  type="button"
                  onClick={() => runAction(() => onDeletePermanently(note))}
                  className={mobileDangerRowClass}
                >
                  <Trash2 className="w-4.5 h-4.5 shrink-0" />
                  <span className="truncate">{t("context.deletePermanently")}</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => runAction(() => onTogglePin(note))}
                  className={mobileRowClass}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Pin
                      className={`w-4.5 h-4.5 shrink-0 ${
                        note.pinned
                          ? "text-office-blue dark:text-dark-primary"
                          : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      }`}
                      fill={note.pinned ? "currentColor" : "none"}
                    />
                    <span className="truncate">
                      {note.pinned ? t("context.unpin") : t("context.pin")}
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => runAction(() => onToggleStar(note))}
                  className={mobileRowClass}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Star
                      className={`w-4.5 h-4.5 shrink-0 ${
                        note.starred
                          ? "text-light-warning dark:text-dark-warning"
                          : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                      }`}
                      fill={note.starred ? "currentColor" : "none"}
                    />
                    <span className="truncate">
                      {note.starred ? t("context.unstar") : t("context.star")}
                    </span>
                  </span>
                </button>

                {flattenedFolders.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSubmenuOpen(true)}
                    className={mobileRowClass}
                  >
                    <span className="flex items-center gap-3 min-w-0">
                      <FolderInput className="w-4.5 h-4.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                      <span className="truncate">{t("context.moveTo")}</span>
                    </span>
                    <ChevronRight className="w-4 h-4 shrink-0 text-light-outline dark:text-dark-outline" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => runAction(() => onTogglePrivate(note))}
                  className={mobileRowClass}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    {note.isPrivate ? (
                      <LockOpen className="w-4.5 h-4.5 shrink-0 text-office-blue dark:text-dark-primary" />
                    ) : (
                      <Lock className="w-4.5 h-4.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                    )}
                    <span className="truncate">
                      {note.isPrivate ? t("context.removePrivate") : t("context.makePrivate")}
                    </span>
                  </span>
                </button>

                <div className="h-px my-1 mx-3 bg-light-outline-variant dark:bg-dark-outline-variant" />

                <button
                  type="button"
                  onClick={() => runAction(() => onRename(note))}
                  className={mobileRowClass}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Pencil className="w-4.5 h-4.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                    <span className="truncate">{t("context.rename")}</span>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => runAction(() => onDuplicate(note))}
                  className={mobileRowClass}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Copy className="w-4.5 h-4.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                    <span className="truncate">{t("context.duplicate")}</span>
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => runAction(() => onExportMarkdown(note))}
                  className={mobileRowClass}
                >
                  <span className="flex items-center gap-3 min-w-0">
                    <Download className="w-4.5 h-4.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                    <span className="truncate">{t("context.exportMd")}</span>
                  </span>
                </button>

                <div className="h-px my-1 mx-3 bg-light-outline-variant dark:bg-dark-outline-variant" />

                <button
                  type="button"
                  onClick={() => runAction(() => onTrash(note))}
                  className={mobileDangerRowClass}
                >
                  <Trash2 className="w-4.5 h-4.5 shrink-0" />
                  <span className="truncate">{t("context.moveToTrash")}</span>
                </button>
              </>
            )}
          </div>
        </div>
      </div>
    );

    return typeof document !== "undefined"
      ? createPortal(mobileSheet, document.body)
      : mobileSheet;
  }

  const baseItemClass =
    "w-full px-2.5 py-1.5 rounded-sm text-left text-body-sm flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container transition-colors duration-100 select-none";

  const dangerItemClass =
    "w-full px-2.5 py-1.5 rounded-sm text-left text-body-sm flex items-center gap-2 text-light-error dark:text-dark-error hover:bg-light-error-container/50 dark:hover:bg-dark-error-container/35 transition-colors duration-100 select-none";

  return (
    <div
      ref={menuRef}
      role="menu"
      aria-label={t("context.menuAria")}
      style={{ left: coords.left, top: coords.top }}
      onContextMenu={(e) => e.preventDefault()}
      className="fixed z-50 w-[212px] p-1 rounded-md bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant shadow-[0_10px_28px_rgba(15,23,42,0.14),0_2px_6px_rgba(15,23,42,0.06)] dark:shadow-[0_10px_30px_rgba(0,0,0,0.48)] animate-fade-slide"
    >
      {note.trashed ? (
        <>
          <button
            type="button"
            role="menuitem"
            onClick={() => runAction(() => onRestore(note))}
            className={baseItemClass}
          >
            <RotateCcw className="w-3.5 h-3.5 shrink-0 text-office-blue dark:text-dark-primary" />
            <span>{t("context.restore")}</span>
          </button>

          <div className="h-px my-1 bg-light-outline-variant dark:bg-dark-outline-variant" />

          <button
            type="button"
            role="menuitem"
            onClick={() => runAction(() => onDeletePermanently(note))}
            className={dangerItemClass}
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" />
            <span>{t("context.deletePermanently")}</span>
          </button>
        </>
      ) : (
        <>
          {!isMobile && (onOpenInNewTab || onOpenInSplit) && (
            <>
              {onOpenInNewTab && (
                <button
                  type="button"
                  role="menuitem"
                  onMouseEnter={() => setSubmenuOpen(false)}
                  onClick={() => runAction(() => onOpenInNewTab(note))}
                  className={baseItemClass}
                >
                  <ExternalLink className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                  <span>{t("context.openInNewTab")}</span>
                </button>
              )}
              {onOpenInSplit && (
                <button
                  type="button"
                  role="menuitem"
                  onMouseEnter={() => setSubmenuOpen(false)}
                  onClick={() => runAction(() => onOpenInSplit(note))}
                  className={baseItemClass}
                >
                  <Columns2 className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                  <span>{t("context.openInSplit")}</span>
                </button>
              )}
              <div className="h-px my-1 bg-light-outline-variant dark:bg-dark-outline-variant" />
            </>
          )}

          <button
            type="button"
            role="menuitem"
            onMouseEnter={() => setSubmenuOpen(false)}
            onClick={() => runAction(() => onToggleStar(note))}
            className={baseItemClass}
          >
            <Star
              className={`w-3.5 h-3.5 shrink-0 ${
                note.starred
                  ? "text-light-warning dark:text-dark-warning"
                  : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
              }`}
              fill={note.starred ? "currentColor" : "none"}
            />
            <span>{note.starred ? t("context.unstar") : t("context.star")}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onMouseEnter={() => setSubmenuOpen(false)}
            onClick={() => runAction(() => onTogglePin(note))}
            className={baseItemClass}
          >
            <Pin
              className={`w-3.5 h-3.5 shrink-0 ${
                note.pinned
                  ? "text-office-blue dark:text-dark-primary"
                  : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
              }`}
              fill={note.pinned ? "currentColor" : "none"}
            />
            <span>{note.pinned ? t("context.unpin") : t("context.pin")}</span>
          </button>

          {/* Move to Folder Submenu Trigger */}
          <div
            ref={moveItemRef}
            className="relative"
            onMouseEnter={() => setSubmenuOpen(true)}
            onMouseLeave={() => setSubmenuOpen(false)}
          >
            <button
              type="button"
              role="menuitem"
              aria-haspopup="menu"
              aria-expanded={submenuOpen}
              onClick={() => setSubmenuOpen((v) => !v)}
              className={`${baseItemClass} justify-between ${
                submenuOpen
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

            {submenuOpen && flattenedFolders.length > 0 && (
              <div
                ref={submenuRef}
                role="menu"
                aria-label={t("context.selectFolderAria")}
                style={{ top: submenuTopOffset }}
                className={`absolute z-50 w-[216px] p-1 rounded-md bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant shadow-[0_10px_28px_rgba(15,23,42,0.14),0_2px_6px_rgba(15,23,42,0.06)] dark:shadow-[0_10px_30px_rgba(0,0,0,0.48)] ${
                  submenuFlipLeft ? "right-full mr-1" : "left-full ml-1"
                }`}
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
                            onMoveToFolder(note, folder.id);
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
            )}
          </div>

          <button
            type="button"
            role="menuitem"
            onMouseEnter={() => setSubmenuOpen(false)}
            onClick={() => runAction(() => onTogglePrivate(note))}
            className={baseItemClass}
          >
            {note.isPrivate ? (
              <LockOpen className="w-3.5 h-3.5 shrink-0 text-office-blue dark:text-dark-primary" />
            ) : (
              <Lock className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
            )}
            <span>{note.isPrivate ? t("context.removePrivate") : t("context.makePrivate")}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onMouseEnter={() => setSubmenuOpen(false)}
            onClick={() => runAction(() => onRename(note))}
            className={baseItemClass}
          >
            <Pencil className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
            <span>{t("context.rename")}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onMouseEnter={() => setSubmenuOpen(false)}
            onClick={() => runAction(() => onDuplicate(note))}
            className={baseItemClass}
          >
            <Copy className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
            <span>{t("context.duplicate")}</span>
          </button>

          <button
            type="button"
            role="menuitem"
            onMouseEnter={() => setSubmenuOpen(false)}
            onClick={() => runAction(() => onExportMarkdown(note))}
            className={baseItemClass}
          >
            <Download className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
            <span>{t("context.exportMd")}</span>
          </button>

          {!isMobile && (onRevealInExplorer || onOpenWithDefaultApp) && (
            <>
              {onRevealInExplorer && (
                <button
                  type="button"
                  role="menuitem"
                  disabled={Boolean(note.isPrivate)}
                  title={note.isPrivate ? t("context.privateExternalDisabled") : undefined}
                  onMouseEnter={() => setSubmenuOpen(false)}
                  onClick={() => {
                    if (note.isPrivate) return;
                    runAction(() => onRevealInExplorer(note));
                  }}
                  className={`${baseItemClass} ${
                    note.isPrivate
                      ? "opacity-45 cursor-not-allowed hover:bg-transparent dark:hover:bg-transparent"
                      : ""
                  }`}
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
                  title={note.isPrivate ? t("context.privateExternalDisabled") : undefined}
                  onMouseEnter={() => setSubmenuOpen(false)}
                  onClick={() => {
                    if (note.isPrivate) return;
                    runAction(() => onOpenWithDefaultApp(note));
                  }}
                  className={`${baseItemClass} ${
                    note.isPrivate
                      ? "opacity-45 cursor-not-allowed hover:bg-transparent dark:hover:bg-transparent"
                      : ""
                  }`}
                >
                  <ArrowUpRight className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                  <span className="truncate">{t("context.openWithDefaultApp")}</span>
                </button>
              )}
            </>
          )}

          <div className="h-px my-1 bg-light-outline-variant dark:bg-dark-outline-variant" />

          <button
            type="button"
            role="menuitem"
            onMouseEnter={() => setSubmenuOpen(false)}
            onClick={() => runAction(() => onTrash(note))}
            className={dangerItemClass}
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" />
            <span>{t("context.moveToTrash")}</span>
          </button>
        </>
      )}
    </div>
  );
};
