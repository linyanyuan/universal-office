import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { HostContext, LayoutMode } from "@uoffice/plugin-sdk";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  Download,
  FileCode,
  FileText,
  FileUp,
  Folder,
  Hash,
  History,
  KeyRound,
  ListTree,
  Lock,
  LockOpen,
  Maximize2,
  MessageSquare,
  Minimize2,
  MoreHorizontal,
  PanelLeft,
  Pin,
  RotateCcw,
  Search,
  Star,
  Trash2,
} from "lucide-react";
import type { FolderRecord, NoteRecord, PageWidthMode } from "../store";
import { useNotesI18n } from "../i18n";
import { ExportMenu } from "./ExportMenu";
import { NoteInfoPopover } from "./NoteInfoPopover";

export interface NotesHeaderProps {
  ctx: HostContext;
  layoutMode?: LayoutMode;
  activeNote: NoteRecord | null;
  isLocked?: boolean;
  hasVaultPassword?: boolean;
  folders: FolderRecord[];
  folderPath: FolderRecord[];
  folderName: string;
  wordCount: number;
  readingMinutes: number;
  editorMode: "rich" | "markdown";
  pageWidth: PageWidthMode;
  sidebarCollapsed: boolean;
  outlineVisible: boolean;
  historyVisible: boolean;
  focusMode: boolean;
  getEditorHtml: () => string;
  onToggleSidebar: () => void;
  onToggleOutline: () => void;
  onToggleHistory: () => void;
  onToggleFocusMode: () => void;
  onChangeEditorMode: (mode: "rich" | "markdown") => void;
  onChangePageWidth: (width: PageWidthMode) => void;
  onTogglePin: () => void;
  onToggleStar: () => void;
  onMoveToFolder: (folderId: string) => void;
  onExportMarkdown: () => void;
  onLockNote?: () => void;
  onTogglePrivate?: () => void;
  onChangeVaultPassword?: () => void;
  onCreateNote?: () => void;
  onImportMarkdown?: () => void;
  onDeleteNote?: () => void;
  onRestoreNote?: () => void;
  onDeleteNotePermanently?: () => void;
  onBackToList?: () => void;
  onOpenFind?: () => void;
  onManageTags?: () => void;
}

interface FlattenedFolderItem {
  folder: FolderRecord;
  depth: number;
}

function flattenFolders(folders: FolderRecord[]): FlattenedFolderItem[] {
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

export const NotesHeader: React.FC<NotesHeaderProps> = ({
  ctx,
  layoutMode = "desktop",
  activeNote,
  isLocked = false,
  hasVaultPassword = false,
  folders,
  folderPath,
  folderName,
  wordCount,
  readingMinutes,
  editorMode,
  pageWidth,
  sidebarCollapsed,
  outlineVisible,
  historyVisible,
  focusMode,
  getEditorHtml,
  onToggleSidebar,
  onToggleOutline,
  onToggleHistory,
  onToggleFocusMode,
  onChangeEditorMode,
  onChangePageWidth,
  onTogglePin,
  onToggleStar,
  onMoveToFolder,
  onExportMarkdown,
  onLockNote,
  onTogglePrivate,
  onChangeVaultPassword,
  onImportMarkdown,
  onDeleteNote,
  onRestoreNote,
  onDeleteNotePermanently,
  onBackToList,
  onOpenFind,
  onManageTags,
}) => {
  const isMobile = layoutMode === "mobile";
  const { t } = useNotesI18n(ctx);
  const [folderMenuOpen, setFolderMenuOpen] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileMoveOpen, setMobileMoveOpen] = useState(false);
  const [mobileMenuPos, setMobileMenuPos] = useState<{ left: number; top: number }>({
    left: 8,
    top: 48,
  });
  const dropdownRef = useRef<HTMLDivElement>(null);
  const mobileMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);

  const flattenedFolders = useMemo(() => flattenFolders(folders), [folders]);

  const folderBreadcrumbLabel = useMemo(() => {
    if (folderPath.length > 0) {
      return folderPath.map((f) => f.name).join(" / ");
    }
    return folderName;
  }, [folderPath, folderName]);

  useEffect(() => {
    if (!folderMenuOpen) return;

    const handlePointerDown = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setFolderMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setFolderMenuOpen(false);
      }
    };

    document.addEventListener("mousedown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [folderMenuOpen]);

  // Close menus when switching notes or locking
  useEffect(() => {
    setFolderMenuOpen(false);
    setMobileMenuOpen(false);
    setMobileMoveOpen(false);
  }, [activeNote?.id, isLocked]);

  useLayoutEffect(() => {
    if (!mobileMenuOpen || !mobileMenuTriggerRef.current) return;
    const rect = mobileMenuTriggerRef.current.getBoundingClientRect();
    const menuWidth = 240;
    const padding = 10;
    const vw = window.innerWidth;
    const left = Math.max(padding, Math.min(rect.right - menuWidth, vw - menuWidth - padding));
    const top = Math.min(rect.bottom + 6, Math.max(10, window.innerHeight - 160));
    setMobileMenuPos({ left, top });
  }, [mobileMenuOpen]);

  useEffect(() => {
    if (!mobileMenuOpen) return;

    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (mobileMenuTriggerRef.current?.contains(target)) return;
      if (mobileMenuRef.current?.contains(target)) return;
      setMobileMenuOpen(false);
      setMobileMoveOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setMobileMenuOpen(false);
        setMobileMoveOpen(false);
      }
    };
    const handleResize = () => {
      setMobileMenuOpen(false);
      setMobileMoveOpen(false);
    };

    document.addEventListener("mousedown", handleOutside, true);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleResize);
    return () => {
      document.removeEventListener("mousedown", handleOutside, true);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleResize);
    };
  }, [mobileMenuOpen]);

  if (isMobile) {
    const mobileMenuItemClass =
      "w-full px-3 py-2.5 rounded-lg text-left text-[14px] flex items-center justify-between gap-2 text-[#111315] dark:text-[#F3F4F6] active:bg-black/[0.05] dark:active:bg-white/[0.08] transition-colors select-none";

    return (
      <header className="h-12 shrink-0 px-3 border-b border-black/[0.06] dark:border-white/[0.08] bg-white/90 dark:bg-[#0D0E10]/90 backdrop-blur-md flex items-center justify-between gap-2 min-w-0">
        {/* Left: ← 笔记 returning to Library List */}
        <button
          type="button"
          onClick={onBackToList ?? onToggleSidebar}
          aria-label={t("mobile.backToList")}
          className="h-9 -ml-1.5 px-1.5 pr-2.5 rounded-lg inline-flex items-center gap-0.5 text-[15px] font-medium text-[#111315] dark:text-[#F3F4F6] active:bg-black/[0.05] dark:active:bg-white/[0.08] transition-colors shrink-0 select-none"
        >
          <ChevronLeft className="w-5 h-5" strokeWidth={1.75} />
          <span>{t("mobile.notesTitle")}</span>
        </button>

        {/* Right: 3 Clean 1.5-Stroke Icons ONLY (AI Assistant, In-note Find, More) */}
        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={() => ctx.ui.openAiSidebar()}
            title={t("mobile.aiAssistantAria")}
            aria-label={t("mobile.aiAssistantAria")}
            className="w-9 h-9 rounded-full flex items-center justify-center text-[#374151] dark:text-[#D1D5DB] active:bg-black/[0.06] dark:active:bg-white/[0.1] transition-colors"
          >
            <MessageSquare className="w-[19px] h-[19px]" strokeWidth={1.5} />
          </button>

          <button
            type="button"
            disabled={!activeNote || isLocked}
            onClick={() => onOpenFind?.()}
            title={t("mobile.findInNoteAria")}
            aria-label={t("mobile.findInNoteAria")}
            className="w-9 h-9 rounded-full flex items-center justify-center text-[#374151] dark:text-[#D1D5DB] active:bg-black/[0.06] dark:active:bg-white/[0.1] disabled:opacity-35 transition-colors"
          >
            <Search className="w-[19px] h-[19px]" strokeWidth={1.5} />
          </button>

          <button
            ref={mobileMenuTriggerRef}
            type="button"
            disabled={!activeNote}
            onClick={() => {
              setMobileMenuOpen((v) => !v);
              setMobileMoveOpen(false);
            }}
            aria-haspopup="menu"
            aria-expanded={mobileMenuOpen}
            title={t("sidebar.moreActions")}
            aria-label={t("sidebar.moreActions")}
            className={`w-9 h-9 rounded-full flex items-center justify-center disabled:opacity-35 transition-colors ${
              mobileMenuOpen
                ? "bg-black/[0.07] dark:bg-white/[0.12] text-[#1A56DB] dark:text-[#60A5FA]"
                : "text-[#374151] dark:text-[#D1D5DB] active:bg-black/[0.06] dark:active:bg-white/[0.1]"
            }`}
          >
            <MoreHorizontal className="w-[20px] h-[20px]" strokeWidth={1.5} />
          </button>
        </div>

        {/* Mobile Overflow Actions Portal Menu */}
        {mobileMenuOpen &&
          activeNote &&
          typeof document !== "undefined" &&
          createPortal(
            <div
              ref={mobileMenuRef}
              role="menu"
              aria-label={t("sidebar.moreActions")}
              style={{ left: mobileMenuPos.left, top: mobileMenuPos.top }}
              className="fixed z-50 w-[240px] max-h-[78vh] overflow-y-auto p-1.5 rounded-xl bg-white dark:bg-[#181A1F] border border-black/[0.08] dark:border-white/[0.1] shadow-[0_12px_32px_rgba(15,23,42,0.16)] dark:shadow-[0_14px_36px_rgba(0,0,0,0.56)] animate-fade-slide flex flex-col gap-0.5"
            >
              {isLocked ? (
                <>
                  <div className="px-3 py-2 text-[12.5px] text-[#8D94A2] flex items-center gap-2 select-none">
                    <Lock className="w-3.5 h-3.5 text-[#1A56DB] dark:text-[#60A5FA] shrink-0" />
                    <span>{t("header.privateLocked")}</span>
                  </div>
                  {hasVaultPassword && onChangeVaultPassword && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onChangeVaultPassword();
                        setMobileMenuOpen(false);
                      }}
                      className={mobileMenuItemClass}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <KeyRound className="w-4 h-4 shrink-0 opacity-75" strokeWidth={1.6} />
                        <span className="truncate">{t("header.changeVaultPassword")}</span>
                      </span>
                    </button>
                  )}
                  {onDeleteNote && !activeNote.trashed && (
                    <>
                      <div className="h-px my-1 bg-black/[0.06] dark:bg-white/[0.08]" />
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onDeleteNote();
                          setMobileMenuOpen(false);
                        }}
                        className="w-full px-3 py-2.5 rounded-lg text-left text-[14px] flex items-center gap-2.5 text-light-error dark:text-dark-error active:bg-light-error-container/40 transition-colors select-none"
                      >
                        <Trash2 className="w-4 h-4 shrink-0" strokeWidth={1.6} />
                        <span className="truncate">{t("context.moveToTrash")}</span>
                      </button>
                    </>
                  )}
                </>
              ) : (
                <>
                  {/* Editor Mode Switch (Rich / Source) */}
                  <div className="grid grid-cols-2 p-0.5 mb-1 rounded-lg bg-[#F3F5F8] dark:bg-[#232730]">
                    <button
                      type="button"
                      onClick={() => {
                        onChangeEditorMode("rich");
                        setMobileMenuOpen(false);
                      }}
                      className={`h-8 px-2 rounded-md text-[13px] flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                        editorMode === "rich"
                          ? "bg-white dark:bg-[#14161A] text-[#111315] dark:text-[#F3F4F6] font-medium shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                          : "text-[#6B7280] dark:text-[#9BA1AE]"
                      }`}
                    >
                      <FileText className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
                      <span>{t("header.richMode")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onChangeEditorMode("markdown");
                        setMobileMenuOpen(false);
                      }}
                      className={`h-8 px-2 rounded-md text-[13px] flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                        editorMode === "markdown"
                          ? "bg-white dark:bg-[#14161A] text-[#111315] dark:text-[#F3F4F6] font-medium shadow-[0_1px_2px_rgba(0,0,0,0.06)]"
                          : "text-[#6B7280] dark:text-[#9BA1AE]"
                      }`}
                    >
                      <FileCode className="w-3.5 h-3.5 shrink-0" strokeWidth={1.6} />
                      <span>{t("header.sourceMode")}</span>
                    </button>
                  </div>

                  {/* Pin & Star */}
                  {!activeNote.trashed && (
                    <>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onTogglePin();
                          setMobileMenuOpen(false);
                        }}
                        className={mobileMenuItemClass}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <Pin
                            className={`w-4 h-4 shrink-0 ${
                              activeNote.pinned
                                ? "text-[#1A56DB] dark:text-[#60A5FA]"
                                : "opacity-75"
                            }`}
                            strokeWidth={1.6}
                            fill={activeNote.pinned ? "currentColor" : "none"}
                          />
                          <span className="truncate">
                            {activeNote.pinned ? t("header.unpin") : t("header.pin")}
                          </span>
                        </span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          onToggleStar();
                          setMobileMenuOpen(false);
                        }}
                        className={mobileMenuItemClass}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <Star
                            className={`w-4 h-4 shrink-0 ${
                              activeNote.starred ? "text-amber-500" : "opacity-75"
                            }`}
                            strokeWidth={1.6}
                            fill={activeNote.starred ? "currentColor" : "none"}
                          />
                          <span className="truncate">
                            {activeNote.starred ? t("header.unstar") : t("header.star")}
                          </span>
                        </span>
                      </button>
                    </>
                  )}

                  {/* Move to Folder */}
                  {!activeNote.trashed && flattenedFolders.length > 0 && (
                    <div>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => setMobileMoveOpen((v) => !v)}
                        className={mobileMenuItemClass}
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          <Folder className="w-4 h-4 shrink-0 opacity-75" strokeWidth={1.6} />
                          <span className="truncate">
                            {folderName || t("header.moveToFolder")}
                          </span>
                        </span>
                        <ChevronDown
                          className={`w-4 h-4 shrink-0 opacity-60 transition-transform ${
                            mobileMoveOpen ? "rotate-180" : ""
                          }`}
                        />
                      </button>
                      {mobileMoveOpen && (
                        <div className="my-1 ml-3 pl-2 border-l border-black/[0.08] dark:border-white/[0.1] max-h-40 overflow-y-auto flex flex-col gap-0.5">
                          {flattenedFolders.map(({ folder, depth }) => {
                            const isCurrent = folder.id === activeNote.folderId;
                            return (
                              <button
                                key={folder.id}
                                type="button"
                                style={{ paddingLeft: `${8 + Math.min(depth, 3) * 10}px` }}
                                onClick={() => {
                                  if (!isCurrent) onMoveToFolder(folder.id);
                                  setMobileMoveOpen(false);
                                  setMobileMenuOpen(false);
                                }}
                                className={`w-full pr-2.5 py-2 rounded-md text-left text-[13px] flex items-center justify-between gap-1.5 ${
                                  isCurrent
                                    ? "bg-[#1A56DB]/10 text-[#1A56DB] dark:text-[#60A5FA] font-medium"
                                    : "text-[#525866] dark:text-[#9BA1AE] active:bg-black/[0.05] dark:active:bg-white/[0.08]"
                                }`}
                              >
                                <span className="truncate">{folder.name}</span>
                                {isCurrent && <Check className="w-3.5 h-3.5 shrink-0" />}
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Manage Tags */}
                  {!activeNote.trashed && onManageTags && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onManageTags();
                        setMobileMenuOpen(false);
                      }}
                      className={mobileMenuItemClass}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <Hash className="w-4 h-4 shrink-0 opacity-75" strokeWidth={1.6} />
                        <span className="truncate">{t("mobile.manageTags")}</span>
                      </span>
                    </button>
                  )}

                  {/* Private Lock / Unlock Controls */}
                  {!activeNote.trashed && (
                    <>
                      {activeNote.isPrivate && onLockNote && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onLockNote();
                            setMobileMenuOpen(false);
                          }}
                          className={mobileMenuItemClass}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <Lock
                              className="w-4 h-4 shrink-0 text-[#1A56DB] dark:text-[#60A5FA]"
                              strokeWidth={1.6}
                            />
                            <span className="truncate">{t("header.lockNow")}</span>
                          </span>
                        </button>
                      )}
                      {onTogglePrivate && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onTogglePrivate();
                            setMobileMenuOpen(false);
                          }}
                          className={mobileMenuItemClass}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            {activeNote.isPrivate ? (
                              <LockOpen className="w-4 h-4 shrink-0 opacity-75" strokeWidth={1.6} />
                            ) : (
                              <Lock className="w-4 h-4 shrink-0 opacity-75" strokeWidth={1.6} />
                            )}
                            <span className="truncate">
                              {activeNote.isPrivate
                                ? t("context.removePrivate")
                                : t("context.makePrivate")}
                            </span>
                          </span>
                        </button>
                      )}
                      {activeNote.isPrivate && hasVaultPassword && onChangeVaultPassword && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onChangeVaultPassword();
                            setMobileMenuOpen(false);
                          }}
                          className={mobileMenuItemClass}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <KeyRound className="w-4 h-4 shrink-0 opacity-75" strokeWidth={1.6} />
                            <span className="truncate">{t("header.changeVaultPassword")}</span>
                          </span>
                        </button>
                      )}
                    </>
                  )}

                  <div className="h-px my-1 bg-black/[0.06] dark:bg-white/[0.08]" />

                  {/* Outline & Version History */}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onToggleOutline();
                      setMobileMenuOpen(false);
                    }}
                    className={mobileMenuItemClass}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <ListTree className="w-4 h-4 shrink-0 opacity-75" strokeWidth={1.6} />
                      <span className="truncate">
                        {outlineVisible ? t("header.hideOutline") : t("header.showOutline")}
                      </span>
                    </span>
                    {outlineVisible && (
                      <Check className="w-4 h-4 shrink-0 text-[#1A56DB] dark:text-[#60A5FA]" />
                    )}
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onToggleHistory();
                      setMobileMenuOpen(false);
                    }}
                    className={mobileMenuItemClass}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <History className="w-4 h-4 shrink-0 opacity-75" strokeWidth={1.6} />
                      <span className="truncate">
                        {historyVisible ? t("header.hideHistory") : t("header.showHistory")}
                      </span>
                    </span>
                    {historyVisible && (
                      <Check className="w-4 h-4 shrink-0 text-[#1A56DB] dark:text-[#60A5FA]" />
                    )}
                  </button>

                  <div className="h-px my-1 bg-black/[0.06] dark:bg-white/[0.08]" />

                  {/* Export & Import */}
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onExportMarkdown();
                      setMobileMenuOpen(false);
                    }}
                    className={mobileMenuItemClass}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <Download className="w-4 h-4 shrink-0 opacity-75" strokeWidth={1.6} />
                      <span className="truncate">{t("export.markdown")}</span>
                    </span>
                  </button>

                  {onImportMarkdown && (
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onImportMarkdown();
                        setMobileMenuOpen(false);
                      }}
                      className={mobileMenuItemClass}
                    >
                      <span className="flex items-center gap-2.5 min-w-0">
                        <FileUp className="w-4 h-4 shrink-0 opacity-75" strokeWidth={1.6} />
                        <span className="truncate">{t("sidebar.importAria")}</span>
                      </span>
                    </button>
                  )}

                  {/* Delete / Restore Actions */}
                  {activeNote.trashed ? (
                    <>
                      <div className="h-px my-1 bg-black/[0.06] dark:bg-white/[0.08]" />
                      {onRestoreNote && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onRestoreNote();
                            setMobileMenuOpen(false);
                          }}
                          className={mobileMenuItemClass}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <RotateCcw
                              className="w-4 h-4 shrink-0 text-[#1A56DB] dark:text-[#60A5FA]"
                              strokeWidth={1.6}
                            />
                            <span className="truncate">{t("context.restore")}</span>
                          </span>
                        </button>
                      )}
                      {onDeleteNotePermanently && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onDeleteNotePermanently();
                            setMobileMenuOpen(false);
                          }}
                          className="w-full px-3 py-2.5 rounded-lg text-left text-[14px] flex items-center gap-2.5 text-light-error dark:text-dark-error active:bg-light-error-container/40 transition-colors select-none"
                        >
                          <Trash2 className="w-4 h-4 shrink-0" strokeWidth={1.6} />
                          <span className="truncate">{t("context.deletePermanently")}</span>
                        </button>
                      )}
                    </>
                  ) : (
                    onDeleteNote && (
                      <>
                        <div className="h-px my-1 bg-black/[0.06] dark:bg-white/[0.08]" />
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            onDeleteNote();
                            setMobileMenuOpen(false);
                          }}
                          className="w-full px-3 py-2.5 rounded-lg text-left text-[14px] flex items-center gap-2.5 text-light-error dark:text-dark-error active:bg-light-error-container/40 transition-colors select-none"
                        >
                          <Trash2 className="w-4 h-4 shrink-0" strokeWidth={1.6} />
                          <span className="truncate">{t("context.moveToTrash")}</span>
                        </button>
                      </>
                    )
                  )}

                  {/* Document Stats Footer */}
                  <div className="mt-1 pt-2 px-3 pb-1 border-t border-black/[0.06] dark:border-white/[0.08] font-mono text-[11.5px] tabular-nums text-[#8D94A2] select-none">
                    {t("header.wordCountReadTime", {
                      words: wordCount,
                      minutes: readingMinutes,
                    })}
                  </div>
                </>
              )}
            </div>,
            document.body
          )}
      </header>
    );
  }

  return (
    <header className="h-11 shrink-0 px-3 md:px-4 border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface flex items-center justify-between gap-2">
      {/* Left: Sidebar Toggle + Folder Dropdown Breadcrumb (or Focus Mode indicator) */}
      <div className="flex items-center gap-1.5 flex-1 min-w-0 overflow-hidden">
        {!focusMode && (
          <button
            type="button"
            onClick={onToggleSidebar}
            title={sidebarCollapsed ? t("header.expandSidebar") : t("header.collapseSidebar")}
            aria-label={sidebarCollapsed ? t("header.expandSidebar") : t("header.collapseSidebar")}
            className={`w-7 h-7 rounded-sm flex items-center justify-center shrink-0 transition-colors duration-150 ${
              !sidebarCollapsed
                ? "text-light-on-surface dark:text-dark-on-surface bg-light-surface-container dark:bg-dark-surface-container"
                : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
            }`}
          >
            <PanelLeft className="w-4 h-4" />
          </button>
        )}

        {focusMode && (
          <span className="h-6 px-2 rounded-full bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-[11px] font-medium inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap select-none">
            <span>{t("header.focusMode")}</span>
            <span className="opacity-70 font-mono text-[10px]">{t("header.escToExit")}</span>
          </span>
        )}

        {activeNote ? (
          <nav
            aria-label={t("header.notePathAria")}
            className="flex items-center gap-1 min-w-0 text-label-sm"
          >
            <div ref={dropdownRef} className="relative shrink-0">
              <button
                type="button"
                disabled={activeNote.trashed || isLocked || folders.length === 0}
                onClick={() => setFolderMenuOpen((open) => !open)}
                title={t("header.moveFolderTooltip", { folder: folderBreadcrumbLabel })}
                className="h-7 px-2 rounded-sm inline-flex items-center gap-1.5 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface disabled:opacity-60 disabled:pointer-events-none transition-colors duration-150 max-w-[180px]"
              >
                <Folder className="w-3.5 h-3.5 shrink-0 opacity-80" />
                <span className="truncate">{folderBreadcrumbLabel}</span>
                {!activeNote.trashed && !isLocked && folders.length > 0 && (
                  <ChevronDown className="w-3 h-3 shrink-0 opacity-65" />
                )}
              </button>

              {folderMenuOpen && flattenedFolders.length > 0 && !isLocked && (
                <div
                  role="menu"
                  className="absolute left-0 top-full mt-1 z-30 w-56 py-1 rounded bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant shadow-[0_6px_20px_rgba(0,0,0,0.08)] dark:shadow-[0_6px_20px_rgba(0,0,0,0.36)] animate-fade-slide"
                >
                  <div className="px-2.5 py-1 text-[11px] font-medium text-light-outline dark:text-dark-outline">
                    {t("header.moveToFolder")}
                  </div>
                  <div className="max-h-60 overflow-y-auto px-1 flex flex-col gap-0.5">
                    {flattenedFolders.map(({ folder, depth }) => {
                      const isCurrent = folder.id === activeNote.folderId;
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
                            setFolderMenuOpen(false);
                          }}
                          className={`w-full pr-2 py-1.5 rounded-sm text-left text-body-sm flex items-center justify-between gap-2 transition-colors duration-150 ${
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

            <span className="hidden 2xl:inline text-light-outline dark:text-dark-outline select-none shrink-0">
              /
            </span>
            <span
              title={activeNote.title || t("common.untitledNote")}
              className="hidden 2xl:inline truncate font-medium text-light-on-surface dark:text-dark-on-surface px-1"
            >
              {activeNote.title || t("common.untitledNote")}
            </span>
          </nav>
        ) : (
          <span className="text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant px-1 truncate">
            {t("common.notebook")}
          </span>
        )}
      </div>

      {/* Right: Locked State vs Full Unlocked Controls */}
      {activeNote && isLocked && (
        <div className="flex items-center gap-1.5 shrink-0">
          <span className="h-7 px-2.5 rounded-sm bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant inline-flex items-center gap-1.5 whitespace-nowrap select-none">
            <Lock className="w-3 h-3 text-office-blue dark:text-dark-primary shrink-0" />
            <span>{t("header.privateLocked")}</span>
          </span>
          {hasVaultPassword && onChangeVaultPassword && (
            <button
              type="button"
              onClick={onChangeVaultPassword}
              title={t("header.changeVaultPassword")}
              aria-label={t("header.changeVaultPassword")}
              className="w-7 h-7 rounded-sm flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors duration-150"
            >
              <KeyRound className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      )}

      {activeNote && !isLocked && (
        <div className="flex items-center gap-1 shrink-0">
          <span className="hidden 2xl:inline-flex items-center font-mono text-[11px] tabular-nums whitespace-nowrap text-light-outline dark:text-dark-outline pr-1 select-none">
            {t("header.wordCountReadTime", { words: wordCount, minutes: readingMinutes })}
          </span>

          {/* Private Note Unlocked Controls: Lock Now + Change Vault Password */}
          {activeNote.isPrivate && (
            <div className="flex items-center gap-1 shrink-0">
              {onLockNote && (
                <button
                  type="button"
                  onClick={onLockNote}
                  title={t("header.lockNowTooltip")}
                  className="h-7 px-2 rounded-sm inline-flex items-center gap-1 text-label-sm font-medium whitespace-nowrap bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary border border-office-blue/25 dark:border-dark-primary/30 hover:bg-office-blue hover:text-white dark:hover:bg-dark-primary dark:hover:text-dark-on-primary transition-colors duration-150 shrink-0"
                >
                  <Lock className="w-3 h-3 shrink-0" />
                  <span>{t("header.lockNow")}</span>
                </button>
              )}
              {hasVaultPassword && onChangeVaultPassword && (
                <button
                  type="button"
                  onClick={onChangeVaultPassword}
                  title={t("header.changeVaultPassword")}
                  aria-label={t("header.changeVaultPassword")}
                  className="w-7 h-7 rounded-sm flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-office-blue dark:hover:text-dark-primary transition-colors duration-150 shrink-0"
                >
                  <KeyRound className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={onTogglePin}
            disabled={activeNote.trashed}
            title={activeNote.pinned ? t("header.unpin") : t("header.pin")}
            aria-label={activeNote.pinned ? t("header.unpin") : t("header.pin")}
            className={`w-7 h-7 rounded-sm flex items-center justify-center transition-colors duration-150 disabled:opacity-40 disabled:pointer-events-none ${
              activeNote.pinned
                ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface"
            }`}
          >
            <Pin
              className="w-3.5 h-3.5"
              fill={activeNote.pinned ? "currentColor" : "none"}
            />
          </button>

          <button
            type="button"
            onClick={onToggleStar}
            disabled={activeNote.trashed}
            title={activeNote.starred ? t("header.unstar") : t("header.star")}
            aria-label={activeNote.starred ? t("header.unstar") : t("header.star")}
            className={`w-7 h-7 rounded-sm flex items-center justify-center transition-colors duration-150 disabled:opacity-40 disabled:pointer-events-none ${
              activeNote.starred
                ? "text-light-warning dark:text-dark-warning hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface"
            }`}
          >
            <Star
              className="w-3.5 h-3.5"
              fill={activeNote.starred ? "currentColor" : "none"}
            />
          </button>

          {/* Multi-format Export & Clipboard Menu */}
          <ExportMenu
            ctx={ctx}
            note={activeNote}
            isLocked={isLocked}
            getHtml={getEditorHtml}
            onExportMarkdown={onExportMarkdown}
          />

          {/* Document Stats & Page Width Popover */}
          <NoteInfoPopover
            note={activeNote}
            folderPath={folderPath}
            wordCount={wordCount}
            readingMinutes={readingMinutes}
            pageWidth={pageWidth}
            onChangePageWidth={onChangePageWidth}
          />

          {/* Version History Drawer Toggle */}
          <button
            type="button"
            onClick={onToggleHistory}
            title={historyVisible ? t("header.hideHistory") : t("header.showHistory")}
            aria-label={historyVisible ? t("header.hideHistory") : t("header.showHistory")}
            className={`w-7 h-7 rounded-sm flex items-center justify-center transition-colors duration-150 ${
              historyVisible
                ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface"
            }`}
          >
            <History className="w-3.5 h-3.5" />
          </button>

          {/* Rich / Markdown Segmented Switch */}
          <div
            role="tablist"
            aria-label={t("header.editorModeAria")}
            className="inline-flex items-center p-0.5 rounded-sm bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant"
          >
            <button
              type="button"
              role="tab"
              aria-selected={editorMode === "rich"}
              onClick={() => onChangeEditorMode("rich")}
              className={`px-2 py-0.5 rounded-xs text-label-sm whitespace-nowrap transition-colors duration-150 ${
                editorMode === "rich"
                  ? "bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface font-medium shadow-[0_1px_1px_rgba(0,0,0,0.04)]"
                  : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
              }`}
            >
              {t("header.richMode")}
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={editorMode === "markdown"}
              onClick={() => onChangeEditorMode("markdown")}
              className={`px-2 py-0.5 rounded-xs text-label-sm font-mono whitespace-nowrap transition-colors duration-150 ${
                editorMode === "markdown"
                  ? "bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface font-medium shadow-[0_1px_1px_rgba(0,0,0,0.04)]"
                  : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
              }`}
            >
              {t("header.markdownMode")}
            </button>
          </div>

          <button
            type="button"
            onClick={onToggleOutline}
            title={outlineVisible ? t("header.hideOutline") : t("header.showOutline")}
            aria-label={outlineVisible ? t("header.hideOutline") : t("header.showOutline")}
            className={`w-7 h-7 rounded-sm flex items-center justify-center transition-colors duration-150 ${
              outlineVisible
                ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface"
            }`}
          >
            <ListTree className="w-4 h-4" />
          </button>

          {/* Focus Mode Toggle */}
          <button
            type="button"
            onClick={onToggleFocusMode}
            title={focusMode ? t("header.exitFocusTooltip") : t("header.enterFocusTooltip")}
            aria-label={focusMode ? t("header.exitFocusAria") : t("header.enterFocusAria")}
            className={`w-7 h-7 rounded-sm flex items-center justify-center transition-colors duration-150 ${
              focusMode
                ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface"
            }`}
          >
            {focusMode ? (
              <Minimize2 className="w-3.5 h-3.5" />
            ) : (
              <Maximize2 className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      )}
    </header>
  );
};
