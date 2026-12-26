import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { HostContext, LayoutMode } from "@uoffice/plugin-sdk";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  Code2,
  Columns2,
  Copy,
  Download,
  FileCode,
  FileCode2,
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
  Minimize2,
  MoreHorizontal,
  PanelLeftOpen,
  Pin,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Star,
  Trash2,
  X,
} from "lucide-react";
import type { FolderRecord, NoteRecord, PageWidthMode } from "../store";
import { getToggleSidebarShortcutLabel, useNotesI18n } from "../i18n";
import {
  copyNoteAsMarkdown,
  copyNoteAsRichText,
  exportNoteAsHtml,
} from "../exportUtils";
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
  saveStatus?: "saved" | "saving";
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
  onExportHtml?: () => void;
  onCopyRichText?: () => void;
  onCopyMarkdown?: () => void;
  onLockNote?: () => void;
  onTogglePrivate?: () => void;
  onDuplicateNote?: () => void;
  onMoveToTrash?: () => void;
  onChangeVaultPassword?: () => void;
  onCreateNote?: () => void;
  onImportMarkdown?: () => void;
  onDeleteNote?: () => void;
  onRestoreNote?: () => void;
  onDeletePermanently?: () => void;
  onDeleteNotePermanently?: () => void;
  onBackToList?: () => void;
  onOpenFind?: () => void;
  onManageTags?: () => void;
  mobileEditing?: boolean;
  onDoneEditing?: () => void;
  onRegisterMobileBackCloser?: (closer: (() => boolean) | null) => void;
  docTabs?: Array<{
    noteId: string;
    title: string;
    isPrivate?: boolean;
    locked?: boolean;
    sourceIndex?: number;
  }>;
  activeTabIndex?: number;
  isSplitMode?: boolean;
  isFocusedPane?: boolean;
  paneSide?: "left" | "right";
  draggingTabSourceIndex?: number | null;
  onSelectDocTab?: (index: number) => void;
  onCloseDocTab?: (index: number) => void;
  onNewDocTab?: () => void;
  onSplitRight?: () => void;
  onClosePaneGroup?: () => void;
  onMoveTabToOtherPane?: (index: number) => void;
  onCloseOtherTabs?: (index: number) => void;
  onTabPointerDown?: (
    tab: { noteId: string; title: string; locked?: boolean; sourceIndex: number },
    e: React.PointerEvent<HTMLElement>
  ) => void;
  onShouldSuppressTabClick?: () => boolean;
  onOpenTabContextMenu?: (
    tab: { noteId: string; locked?: boolean; sourceIndex: number },
    position: { x: number; y: number }
  ) => void;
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
  saveStatus = "saved",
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
  onExportHtml,
  onCopyRichText,
  onCopyMarkdown,
  onLockNote,
  onTogglePrivate,
  onDuplicateNote,
  onMoveToTrash,
  onChangeVaultPassword,
  onImportMarkdown,
  onDeleteNote,
  onRestoreNote,
  onDeletePermanently,
  onDeleteNotePermanently,
  onBackToList,
  onOpenFind,
  onManageTags,
  mobileEditing = false,
  onDoneEditing,
  onRegisterMobileBackCloser,
  docTabs,
  activeTabIndex = 0,
  isSplitMode = false,
  isFocusedPane = true,
  paneSide = "left",
  draggingTabSourceIndex = null,
  onSelectDocTab,
  onCloseDocTab,
  onNewDocTab,
  onSplitRight,
  onClosePaneGroup,
  onMoveTabToOtherPane: _onMoveTabToOtherPane,
  onCloseOtherTabs: _onCloseOtherTabs,
  onTabPointerDown,
  onShouldSuppressTabClick,
  onOpenTabContextMenu,
}) => {
  const isMobile = layoutMode === "mobile";
  const { t } = useNotesI18n(ctx);
  const sidebarShortcutHint = useMemo(() => getToggleSidebarShortcutLabel(), []);
  const handleMoveToTrash = onMoveToTrash ?? onDeleteNote;
  const handleDeletePermanently = onDeletePermanently ?? onDeleteNotePermanently;
  const [folderMenuOpen, setFolderMenuOpen] = useState(false);
  const [desktopMenuOpen, setDesktopMenuOpen] = useState(false);
  const [desktopMoveOpen, setDesktopMoveOpen] = useState(false);
  const [desktopMenuPos, setDesktopMenuPos] = useState<{ left: number; top: number }>({
    left: 8,
    top: 44,
  });
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [mobileMoveOpen, setMobileMoveOpen] = useState(false);
  const [folderMenuPos, setFolderMenuPos] = useState<{ left: number; top: number }>({
    left: 8,
    top: 48,
  });
  const [overflowTabsOpen, setOverflowTabsOpen] = useState(false);
  const [overflowTabsPos, setOverflowTabsPos] = useState<{ left: number; top: number }>({
    left: 8,
    top: 44,
  });
  const getTabSourceIndex = (tab: { sourceIndex?: number }, fallbackIdx: number) =>
    tab.sourceIndex ?? fallbackIdx;
  const dropdownRef = useRef<HTMLDivElement>(null);
  const folderMenuRef = useRef<HTMLDivElement | null>(null);
  const desktopMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const desktopMenuRef = useRef<HTMLDivElement | null>(null);
  const mobileMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const mobileMenuRef = useRef<HTMLDivElement | null>(null);
  const overflowBtnRef = useRef<HTMLButtonElement | null>(null);
  const overflowMenuRef = useRef<HTMLDivElement | null>(null);

  const showTabCapsules = !isMobile && Boolean(docTabs && docTabs.length > 0);

  const { visibleTabIndices, overflowTabIndices } = useMemo(() => {
    const tabs = docTabs ?? [];
    const total = tabs.length;
    if (total === 0) {
      return { visibleTabIndices: [] as number[], overflowTabIndices: [] as number[] };
    }
    const maxVisible = 4;
    if (total <= maxVisible) {
      return {
        visibleTabIndices: tabs.map((_, i) => i),
        overflowTabIndices: [] as number[],
      };
    }
    const safeActive = Math.max(0, Math.min(activeTabIndex, total - 1));
    let start = Math.max(0, safeActive - Math.floor(maxVisible / 2));
    if (start + maxVisible > total) {
      start = Math.max(0, total - maxVisible);
    }
    const end = start + maxVisible;
    const visible: number[] = [];
    const overflow: number[] = [];
    for (let i = 0; i < total; i += 1) {
      if (i >= start && i < end) {
        visible.push(i);
      } else {
        overflow.push(i);
      }
    }
    return { visibleTabIndices: visible, overflowTabIndices: overflow };
  }, [docTabs, activeTabIndex]);

  const flattenedFolders = useMemo(() => flattenFolders(folders), [folders]);

  const folderBreadcrumbLabel = useMemo(() => {
    if (folderPath.length > 0) {
      return folderPath.map((f) => f.name).join(" / ");
    }
    return folderName;
  }, [folderPath, folderName]);

  useLayoutEffect(() => {
    if (!folderMenuOpen || !dropdownRef.current) return;
    const rect = dropdownRef.current.getBoundingClientRect();
    const menuWidth = 224;
    const padding = 8;
    const vw = window.innerWidth;
    const left = Math.max(padding, Math.min(rect.left, vw - menuWidth - padding));
    const top = Math.min(rect.bottom + 4, Math.max(padding, window.innerHeight - 160));
    setFolderMenuPos({ left, top });
  }, [folderMenuOpen]);

  useEffect(() => {
    if (!folderMenuOpen) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (dropdownRef.current?.contains(target)) return;
      if (folderMenuRef.current?.contains(target)) return;
      setFolderMenuOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setFolderMenuOpen(false);
      }
    };
    const handleResize = () => setFolderMenuOpen(false);

    document.addEventListener("mousedown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleResize);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleResize);
    };
  }, [folderMenuOpen]);

  // Close menus when switching notes or locking
  useEffect(() => {
    setFolderMenuOpen(false);
    setDesktopMenuOpen(false);
    setDesktopMoveOpen(false);
    setMobileMenuOpen(false);
    setMobileMoveOpen(false);
    setOverflowTabsOpen(false);
  }, [activeNote?.id, isLocked]);

  // Close transient document.body portals when plugin becomes inactive in keep-alive host
  useEffect(() => {
    const sub = ctx.events.on("host:active-view-changed", (payload) => {
      const p = payload as
        | { activeView?: string; activePluginId?: string | null }
        | undefined;
      if (p?.activeView !== "plugin" || p?.activePluginId !== ctx.pluginId) {
        setMobileMenuOpen(false);
        setMobileMoveOpen(false);
        setDesktopMenuOpen(false);
        setDesktopMoveOpen(false);
        setFolderMenuOpen(false);
        setOverflowTabsOpen(false);
      }
    });
    return () => sub.dispose();
  }, [ctx]);

  useLayoutEffect(() => {
    if (!overflowTabsOpen || !overflowBtnRef.current) return;
    const rect = overflowBtnRef.current.getBoundingClientRect();
    const menuWidth = 224;
    const padding = 8;
    const vw = window.innerWidth;
    const left = Math.max(padding, Math.min(rect.left, vw - menuWidth - padding));
    const top = Math.min(rect.bottom + 4, Math.max(padding, window.innerHeight - 200));
    setOverflowTabsPos({ left, top });
  }, [overflowTabsOpen, overflowTabIndices.length]);

  useEffect(() => {
    if (!overflowTabsOpen) return;
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (overflowBtnRef.current?.contains(target)) return;
      if (overflowMenuRef.current?.contains(target)) return;
      setOverflowTabsOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setOverflowTabsOpen(false);
      }
    };
    const handleWindowChange = () => setOverflowTabsOpen(false);
    document.addEventListener("mousedown", handleOutside, true);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleWindowChange);
    return () => {
      document.removeEventListener("mousedown", handleOutside, true);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleWindowChange);
    };
  }, [overflowTabsOpen]);

  useLayoutEffect(() => {
    if (!desktopMenuOpen || !desktopMenuTriggerRef.current) return;
    const rect = desktopMenuTriggerRef.current.getBoundingClientRect();
    const menuWidth = 216;
    const padding = 8;
    const vw = window.innerWidth;
    const left = Math.max(padding, Math.min(rect.right - menuWidth, vw - menuWidth - padding));
    const top = Math.min(rect.bottom + 6, Math.max(padding, window.innerHeight - 160));
    setDesktopMenuPos({ left, top });
  }, [desktopMenuOpen]);

  useEffect(() => {
    if (!desktopMenuOpen) return;

    const handlePointerDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (desktopMenuTriggerRef.current?.contains(target)) return;
      if (desktopMenuRef.current?.contains(target)) return;
      setDesktopMenuOpen(false);
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        setDesktopMenuOpen(false);
      }
    };
    const handleScroll = (e: Event) => {
      if (desktopMenuRef.current?.contains(e.target as Node)) return;
      setDesktopMenuOpen(false);
    };
    const handleResize = () => setDesktopMenuOpen(false);

    document.addEventListener("mousedown", handlePointerDown, true);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", handleResize);
    return () => {
      document.removeEventListener("mousedown", handlePointerDown, true);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", handleResize);
    };
  }, [desktopMenuOpen]);

  useEffect(() => {
    if (!onRegisterMobileBackCloser) return;
    if (!mobileMenuOpen) {
      onRegisterMobileBackCloser(null);
      return;
    }
    onRegisterMobileBackCloser(() => {
      if (mobileMoveOpen) {
        setMobileMoveOpen(false);
        return true;
      }
      setMobileMenuOpen(false);
      return true;
    });
    return () => onRegisterMobileBackCloser(null);
  }, [onRegisterMobileBackCloser, mobileMenuOpen, mobileMoveOpen]);

  useEffect(() => {
    if (!mobileMenuOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        e.stopPropagation();
        if (mobileMoveOpen) {
          setMobileMoveOpen(false);
        } else {
          setMobileMenuOpen(false);
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [mobileMenuOpen, mobileMoveOpen]);

  const handleExportHtmlAction = () => {
    if (!activeNote) return;
    if (onExportHtml) {
      onExportHtml();
      return;
    }
    void exportNoteAsHtml(ctx, activeNote, getEditorHtml, isLocked);
  };

  const handleCopyRichTextAction = () => {
    if (!activeNote) return;
    if (onCopyRichText) {
      onCopyRichText();
      return;
    }
    void copyNoteAsRichText(ctx, activeNote, getEditorHtml, isLocked);
  };

  const handleCopyMarkdownAction = () => {
    if (!activeNote) return;
    if (onCopyMarkdown) {
      onCopyMarkdown();
      return;
    }
    void copyNoteAsMarkdown(ctx, activeNote, isLocked);
  };

  if (isMobile) {
    const mobileRowClass =
      "w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-left text-[14.5px] flex items-center justify-between gap-2.5 text-light-on-surface dark:text-dark-on-surface active:bg-light-surface-container dark:active:bg-dark-surface-container transition-colors select-none";
    const mobileDangerRowClass =
      "w-full min-h-[44px] px-3.5 py-2.5 rounded-xl text-left text-[14.5px] flex items-center gap-2.5 text-light-error dark:text-dark-error active:bg-light-error-container/40 dark:active:bg-dark-error-container/30 transition-colors select-none";

    return (
      <header className="shrink-0 border-b border-light-outline-variant/50 dark:border-dark-outline-variant/50 bg-[var(--uo-mobile-glass-bg)] backdrop-blur-md pt-[env(safe-area-inset-top,0px)] min-w-0">
        <div className="h-[52px] px-3.5 flex items-center justify-between gap-2 min-w-0">
          {/* Left: Rounded Glass Back Pill + Subtle Save State */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onBackToList ?? onToggleSidebar}
              aria-label={t("mobile.backToList")}
              className="uo-mobile-glass-pill h-9 pl-2 pr-3 rounded-full inline-flex items-center gap-0.5 text-[14px] font-medium text-light-on-surface dark:text-dark-on-surface active:scale-95 transition-transform shrink-0 select-none"
            >
              <ChevronLeft className="w-[18px] h-[18px]" strokeWidth={2} />
              <span>{t("mobile.notesTitle")}</span>
            </button>

            {saveStatus === "saving" && (
              <span className="text-[11.5px] text-light-outline dark:text-dark-outline whitespace-nowrap select-none">
                {t("header.saving")}
              </span>
            )}
          </div>

          {/* Right: Accent Done Pill + More (Editing) OR Glass 3-Icon Capsule (Reading) */}
          <div className="flex items-center gap-1.5 shrink-0">
            {mobileEditing && onDoneEditing ? (
              <>
                <button
                  type="button"
                  onClick={onDoneEditing}
                  className="h-9 px-4 rounded-full bg-office-blue text-white text-[13.5px] font-semibold active:opacity-90 transition-opacity shrink-0 select-none"
                >
                  {t("mobile.done")}
                </button>

                <button
                  ref={mobileMenuTriggerRef}
                  type="button"
                  disabled={!activeNote}
                  onClick={() => {
                    setMobileMenuOpen((v) => !v);
                    setMobileMoveOpen(false);
                  }}
                  aria-haspopup="dialog"
                  aria-expanded={mobileMenuOpen}
                  title={t("sidebar.moreActions")}
                  aria-label={t("sidebar.moreActions")}
                  className={`uo-mobile-glass-pill w-9 h-9 rounded-full flex items-center justify-center disabled:opacity-35 transition-transform active:scale-95 ${
                    mobileMenuOpen
                      ? "text-office-blue dark:text-dark-primary"
                      : "text-light-on-surface dark:text-dark-on-surface"
                  }`}
                >
                  <MoreHorizontal className="w-[18px] h-[18px]" strokeWidth={1.8} />
                </button>
              </>
            ) : (
              <div className="uo-mobile-glass-pill h-9 px-1 rounded-full inline-flex items-center gap-0.5 shrink-0">
                <button
                  type="button"
                  onClick={() => ctx.ui.openAiSidebar()}
                  title={t("mobile.aiAssistantAria")}
                  aria-label={t("mobile.aiAssistantAria")}
                  className="w-[30px] h-[30px] rounded-full flex items-center justify-center text-office-blue dark:text-dark-primary active:scale-95 transition-transform"
                >
                  <Sparkles className="w-[15px] h-[15px]" strokeWidth={1.9} />
                </button>

                <button
                  type="button"
                  disabled={!activeNote || isLocked}
                  onClick={() => onOpenFind?.()}
                  title={t("mobile.findInNoteAria")}
                  aria-label={t("mobile.findInNoteAria")}
                  className="w-[30px] h-[30px] rounded-full flex items-center justify-center text-light-on-surface dark:text-dark-on-surface active:scale-95 disabled:opacity-35 transition-transform"
                >
                  <Search className="w-[15px] h-[15px]" strokeWidth={1.9} />
                </button>

                <button
                  ref={mobileMenuTriggerRef}
                  type="button"
                  disabled={!activeNote}
                  onClick={() => {
                    setMobileMenuOpen((v) => !v);
                    setMobileMoveOpen(false);
                  }}
                  aria-haspopup="dialog"
                  aria-expanded={mobileMenuOpen}
                  title={t("sidebar.moreActions")}
                  aria-label={t("sidebar.moreActions")}
                  className={`w-[30px] h-[30px] rounded-full flex items-center justify-center disabled:opacity-35 transition-transform active:scale-95 ${
                    mobileMenuOpen
                      ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                      : "text-light-on-surface dark:text-dark-on-surface"
                  }`}
                >
                  <MoreHorizontal className="w-[17px] h-[17px]" strokeWidth={1.85} />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Mobile Bottom Action Sheet */}
        {mobileMenuOpen &&
          activeNote &&
          typeof document !== "undefined" &&
          createPortal(
            <div
              role="dialog"
              aria-modal="true"
              aria-label={t("sidebar.moreActions")}
              onMouseDown={(e) => {
                if (e.target === e.currentTarget) {
                  setMobileMenuOpen(false);
                  setMobileMoveOpen(false);
                }
              }}
              className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-[2px]"
            >
              <div
                ref={mobileMenuRef}
                className="w-full max-w-[520px] max-h-[84dvh] rounded-t-[24px] bg-[var(--uo-mobile-surface)] border-t border-light-outline-variant dark:border-dark-outline-variant shadow-[0_-14px_40px_rgba(15,23,42,0.18)] dark:shadow-[0_-14px_40px_rgba(0,0,0,0.56)] flex flex-col overflow-hidden animate-fade-slide"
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
                  <div className="min-w-0 flex-1">
                    <div className="text-[15.5px] leading-[21px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                      {activeNote.title || t("common.untitledNote")}
                    </div>
                    {!isLocked && (
                      <div className="mt-0.5 text-[11.5px] tabular-nums text-light-outline dark:text-dark-outline">
                        {t("mobile.wordCount", { words: wordCount })} ·{" "}
                        {t("mobile.readingTimeShort", { minutes: readingMinutes })}
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMobileMenuOpen(false);
                      setMobileMoveOpen(false);
                    }}
                    aria-label={t("common.close")}
                    className="w-8 h-8 rounded-full flex items-center justify-center text-light-outline dark:text-dark-outline active:bg-light-surface-container dark:active:bg-dark-surface-container shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {/* Sheet Body */}
                <div
                  style={{ paddingBottom: "max(18px, env(safe-area-inset-bottom, 0px))" }}
                  className="flex-1 min-h-0 overflow-y-auto px-3.5 pt-3 space-y-2.5"
                >
                  {isLocked ? (
                    <div className="flex flex-col gap-0.5">
                      <div className="px-3.5 py-2.5 rounded-xl bg-light-surface-container-low dark:bg-dark-surface-container-low text-[13px] text-light-on-surface-variant dark:text-dark-on-surface-variant flex items-center gap-2 select-none mb-1">
                        <Lock className="w-4 h-4 text-office-blue dark:text-dark-primary shrink-0" />
                        <span>{t("header.privateLocked")}</span>
                      </div>
                      {!activeNote.trashed && onTogglePrivate && (
                        <button
                          type="button"
                          onClick={() => {
                            onTogglePrivate();
                            setMobileMenuOpen(false);
                          }}
                          className={mobileRowClass}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <LockOpen className="w-4.5 h-4.5 shrink-0 opacity-75" strokeWidth={1.65} />
                            <span className="truncate">{t("context.removePrivate")}</span>
                          </span>
                        </button>
                      )}
                      {hasVaultPassword && onChangeVaultPassword && (
                        <button
                          type="button"
                          onClick={() => {
                            onChangeVaultPassword();
                            setMobileMenuOpen(false);
                          }}
                          className={mobileRowClass}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <KeyRound className="w-4.5 h-4.5 shrink-0 opacity-75" strokeWidth={1.65} />
                            <span className="truncate">{t("header.changeVaultPassword")}</span>
                          </span>
                        </button>
                      )}
                      {activeNote.trashed ? (
                        (onRestoreNote || handleDeletePermanently) && (
                          <>
                            <div className="h-px my-1 bg-light-outline-variant dark:bg-dark-outline-variant" />
                            {onRestoreNote && (
                              <button
                                type="button"
                                onClick={() => {
                                  onRestoreNote();
                                  setMobileMenuOpen(false);
                                }}
                                className={mobileRowClass}
                              >
                                <span className="flex items-center gap-2.5 min-w-0">
                                  <RotateCcw
                                    className="w-4.5 h-4.5 shrink-0 text-office-blue dark:text-dark-primary"
                                    strokeWidth={1.65}
                                  />
                                  <span className="truncate">{t("context.restore")}</span>
                                </span>
                              </button>
                            )}
                            {handleDeletePermanently && (
                              <button
                                type="button"
                                onClick={() => {
                                  handleDeletePermanently();
                                  setMobileMenuOpen(false);
                                }}
                                className={mobileDangerRowClass}
                              >
                                <Trash2 className="w-4.5 h-4.5 shrink-0" strokeWidth={1.65} />
                                <span className="truncate">{t("context.deletePermanently")}</span>
                              </button>
                            )}
                          </>
                        )
                      ) : (
                        handleMoveToTrash && (
                          <>
                            <div className="h-px my-1 bg-light-outline-variant dark:bg-dark-outline-variant" />
                            <button
                              type="button"
                              onClick={() => {
                                handleMoveToTrash();
                                setMobileMenuOpen(false);
                              }}
                              className={mobileDangerRowClass}
                            >
                              <Trash2 className="w-4.5 h-4.5 shrink-0" strokeWidth={1.65} />
                              <span className="truncate">{t("context.moveToTrash")}</span>
                            </button>
                          </>
                        )
                      )}
                    </div>
                  ) : (
                    <>
                      {/* Editor Mode Segmented Switch */}
                      <div className="grid grid-cols-2 p-1 rounded-xl bg-light-surface-container dark:bg-dark-surface-container">
                        <button
                          type="button"
                          onClick={() => {
                            onChangeEditorMode("rich");
                            setMobileMenuOpen(false);
                          }}
                          className={`h-9 px-2 rounded-lg text-[13.5px] flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                            editorMode === "rich"
                              ? "bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface font-semibold shadow-[0_1px_3px_rgba(0,0,0,0.08)]"
                              : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                          }`}
                        >
                          <FileText className="w-4 h-4 shrink-0" strokeWidth={1.7} />
                          <span>{t("header.richMode")}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            onChangeEditorMode("markdown");
                            setMobileMenuOpen(false);
                          }}
                          className={`h-9 px-2 rounded-lg text-[13.5px] flex items-center justify-center gap-1.5 whitespace-nowrap transition-colors ${
                            editorMode === "markdown"
                              ? "bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface font-semibold shadow-[0_1px_3px_rgba(0,0,0,0.08)]"
                              : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                          }`}
                        >
                          <FileCode className="w-4 h-4 shrink-0" strokeWidth={1.7} />
                          <span>{t("header.sourceMode")}</span>
                        </button>
                      </div>

                      {/* 4-Tile Quick Action Grid (Pin, Star, Outline, History) */}
                      <div className="grid grid-cols-4 gap-2">
                        {!activeNote.trashed && (
                          <button
                            type="button"
                            onClick={() => {
                              onTogglePin();
                              setMobileMenuOpen(false);
                            }}
                            className={`py-2.5 px-1 rounded-xl flex flex-col items-center justify-center gap-1.5 transition-colors ${
                              activeNote.pinned
                                ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                                : "bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container dark:active:bg-dark-surface-container"
                            }`}
                          >
                            <Pin
                              className="w-4.5 h-4.5"
                              strokeWidth={1.7}
                              fill={activeNote.pinned ? "currentColor" : "none"}
                            />
                            <span className="text-[11.5px] font-medium truncate">
                              {t("mobile.pinShort")}
                            </span>
                          </button>
                        )}

                        {!activeNote.trashed && (
                          <button
                            type="button"
                            onClick={() => {
                              onToggleStar();
                              setMobileMenuOpen(false);
                            }}
                            className={`py-2.5 px-1 rounded-xl flex flex-col items-center justify-center gap-1.5 transition-colors ${
                              activeNote.starred
                                ? "bg-amber-500/12 text-amber-600 dark:text-amber-400"
                                : "bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container dark:active:bg-dark-surface-container"
                            }`}
                          >
                            <Star
                              className="w-4.5 h-4.5"
                              strokeWidth={1.7}
                              fill={activeNote.starred ? "currentColor" : "none"}
                            />
                            <span className="text-[11.5px] font-medium truncate">
                              {t("mobile.starShort")}
                            </span>
                          </button>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            onToggleOutline();
                            setMobileMenuOpen(false);
                          }}
                          className={`py-2.5 px-1 rounded-xl flex flex-col items-center justify-center gap-1.5 transition-colors ${
                            outlineVisible
                              ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                              : "bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container dark:active:bg-dark-surface-container"
                          }`}
                        >
                          <ListTree className="w-4.5 h-4.5" strokeWidth={1.7} />
                          <span className="text-[11.5px] font-medium truncate">
                            {t("mobile.outlineShort")}
                          </span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            onToggleHistory();
                            setMobileMenuOpen(false);
                          }}
                          className={`py-2.5 px-1 rounded-xl flex flex-col items-center justify-center gap-1.5 transition-colors ${
                            historyVisible
                              ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                              : "bg-light-surface-container-low dark:bg-dark-surface-container-low text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container dark:active:bg-dark-surface-container"
                          }`}
                        >
                          <History className="w-4.5 h-4.5" strokeWidth={1.7} />
                          <span className="text-[11.5px] font-medium truncate">
                            {t("mobile.historyShort")}
                          </span>
                        </button>
                      </div>

                      {/* Organize & Privacy Rows */}
                      {!activeNote.trashed && (
                        <div className="rounded-2xl bg-light-surface-container-low/75 dark:bg-dark-surface-container-low/75 p-1 flex flex-col">
                          {flattenedFolders.length > 0 && (
                            <div>
                              <button
                                type="button"
                                onClick={() => setMobileMoveOpen((v) => !v)}
                                className={mobileRowClass}
                              >
                                <span className="flex items-center gap-2.5 min-w-0">
                                  <Folder className="w-4.5 h-4.5 shrink-0 opacity-75" strokeWidth={1.65} />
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
                                <div className="my-1 ml-4 pl-2 border-l border-light-outline-variant dark:border-dark-outline-variant max-h-44 overflow-y-auto flex flex-col gap-0.5">
                                  {flattenedFolders.map(({ folder, depth }) => {
                                    const isCurrent = folder.id === activeNote.folderId;
                                    return (
                                      <button
                                        key={folder.id}
                                        type="button"
                                        style={{ paddingLeft: `${8 + Math.min(depth, 3) * 12}px` }}
                                        onClick={() => {
                                          if (!isCurrent) onMoveToFolder(folder.id);
                                          setMobileMoveOpen(false);
                                          setMobileMenuOpen(false);
                                        }}
                                        className={`w-full pr-2.5 py-2.5 rounded-lg text-left text-[13.5px] flex items-center justify-between gap-1.5 ${
                                          isCurrent
                                            ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-semibold"
                                            : "text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container dark:active:bg-dark-surface-container"
                                        }`}
                                      >
                                        <span className="truncate">{folder.name}</span>
                                        {isCurrent && <Check className="w-4 h-4 shrink-0" />}
                                      </button>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          )}

                          {onManageTags && (
                            <button
                              type="button"
                              onClick={() => {
                                onManageTags();
                                setMobileMenuOpen(false);
                              }}
                              className={mobileRowClass}
                            >
                              <span className="flex items-center gap-2.5 min-w-0">
                                <Hash className="w-4.5 h-4.5 shrink-0 opacity-75" strokeWidth={1.65} />
                                <span className="truncate">{t("mobile.manageTags")}</span>
                              </span>
                            </button>
                          )}

                          {onDuplicateNote && (
                            <button
                              type="button"
                              onClick={() => {
                                onDuplicateNote();
                                setMobileMenuOpen(false);
                              }}
                              className={mobileRowClass}
                            >
                              <span className="flex items-center gap-2.5 min-w-0">
                                <Copy className="w-4.5 h-4.5 shrink-0 opacity-75" strokeWidth={1.65} />
                                <span className="truncate">{t("context.duplicate")}</span>
                              </span>
                            </button>
                          )}

                          {activeNote.isPrivate && onLockNote && (
                            <button
                              type="button"
                              onClick={() => {
                                onLockNote();
                                setMobileMenuOpen(false);
                              }}
                              className={mobileRowClass}
                            >
                              <span className="flex items-center gap-2.5 min-w-0">
                                <Lock
                                  className="w-4.5 h-4.5 shrink-0 text-office-blue dark:text-dark-primary"
                                  strokeWidth={1.65}
                                />
                                <span className="truncate">{t("header.lockNow")}</span>
                              </span>
                            </button>
                          )}

                          {onTogglePrivate && (
                            <button
                              type="button"
                              onClick={() => {
                                onTogglePrivate();
                                setMobileMenuOpen(false);
                              }}
                              className={mobileRowClass}
                            >
                              <span className="flex items-center gap-2.5 min-w-0">
                                {activeNote.isPrivate ? (
                                  <LockOpen className="w-4.5 h-4.5 shrink-0 opacity-75" strokeWidth={1.65} />
                                ) : (
                                  <Lock className="w-4.5 h-4.5 shrink-0 opacity-75" strokeWidth={1.65} />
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
                              onClick={() => {
                                onChangeVaultPassword();
                                setMobileMenuOpen(false);
                              }}
                              className={mobileRowClass}
                            >
                              <span className="flex items-center gap-2.5 min-w-0">
                                <KeyRound className="w-4.5 h-4.5 shrink-0 opacity-75" strokeWidth={1.65} />
                                <span className="truncate">{t("header.changeVaultPassword")}</span>
                              </span>
                            </button>
                          )}
                        </div>
                      )}

                      {/* Export & Copy Group */}
                      <div className="rounded-2xl bg-light-surface-container-low/75 dark:bg-dark-surface-container-low/75 p-1 flex flex-col">
                        <div className="px-3.5 pt-2 pb-1 text-[11px] font-medium text-light-outline dark:text-dark-outline select-none">
                          {t("mobile.exportSection")}
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            onExportMarkdown();
                            setMobileMenuOpen(false);
                          }}
                          className={mobileRowClass}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <Download className="w-4.5 h-4.5 shrink-0 opacity-75" strokeWidth={1.65} />
                            <span className="truncate">{t("export.markdown")}</span>
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            handleExportHtmlAction();
                            setMobileMenuOpen(false);
                          }}
                          className={mobileRowClass}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <FileCode2 className="w-4.5 h-4.5 shrink-0 opacity-75" strokeWidth={1.65} />
                            <span className="truncate">{t("export.html")}</span>
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            handleCopyRichTextAction();
                            setMobileMenuOpen(false);
                          }}
                          className={mobileRowClass}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <Copy className="w-4.5 h-4.5 shrink-0 opacity-75" strokeWidth={1.65} />
                            <span className="truncate">{t("export.copyRichText")}</span>
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            handleCopyMarkdownAction();
                            setMobileMenuOpen(false);
                          }}
                          className={mobileRowClass}
                        >
                          <span className="flex items-center gap-2.5 min-w-0">
                            <Code2 className="w-4.5 h-4.5 shrink-0 opacity-75" strokeWidth={1.65} />
                            <span className="truncate">{t("export.copyMarkdown")}</span>
                          </span>
                        </button>
                        {onImportMarkdown && (
                          <button
                            type="button"
                            onClick={() => {
                              onImportMarkdown();
                              setMobileMenuOpen(false);
                            }}
                            className={mobileRowClass}
                          >
                            <span className="flex items-center gap-2.5 min-w-0">
                              <FileUp className="w-4.5 h-4.5 shrink-0 opacity-75" strokeWidth={1.65} />
                              <span className="truncate">{t("sidebar.importAria")}</span>
                            </span>
                          </button>
                        )}
                      </div>

                      {/* Destructive / Trash Group */}
                      {activeNote.trashed ? (
                        <div className="rounded-2xl bg-light-surface-container-low/75 dark:bg-dark-surface-container-low/75 p-1 flex flex-col">
                          {onRestoreNote && (
                            <button
                              type="button"
                              onClick={() => {
                                onRestoreNote();
                                setMobileMenuOpen(false);
                              }}
                              className={mobileRowClass}
                            >
                              <span className="flex items-center gap-2.5 min-w-0">
                                <RotateCcw
                                  className="w-4.5 h-4.5 shrink-0 text-office-blue dark:text-dark-primary"
                                  strokeWidth={1.65}
                                />
                                <span className="truncate">{t("context.restore")}</span>
                              </span>
                            </button>
                          )}
                          {handleDeletePermanently && (
                            <button
                              type="button"
                              onClick={() => {
                                handleDeletePermanently();
                                setMobileMenuOpen(false);
                              }}
                              className={mobileDangerRowClass}
                            >
                              <Trash2 className="w-4.5 h-4.5 shrink-0" strokeWidth={1.65} />
                              <span className="truncate">{t("context.deletePermanently")}</span>
                            </button>
                          )}
                        </div>
                      ) : (
                        handleMoveToTrash && (
                          <div className="rounded-2xl bg-light-surface-container-low/75 dark:bg-dark-surface-container-low/75 p-1 flex flex-col">
                            <button
                              type="button"
                              onClick={() => {
                                handleMoveToTrash();
                                setMobileMenuOpen(false);
                              }}
                              className={mobileDangerRowClass}
                            >
                              <Trash2 className="w-4.5 h-4.5 shrink-0" strokeWidth={1.65} />
                              <span className="truncate">{t("context.moveToTrash")}</span>
                            </button>
                          </div>
                        )
                      )}
                    </>
                  )}
                </div>
              </div>
            </div>,
            document.body
          )}
      </header>
    );
  }

  const desktopMenuItemClass =
    "w-full px-2.5 py-1.5 rounded-sm text-left text-body-sm flex items-center gap-2 text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container transition-colors duration-100 select-none";
  const hasDesktopMoreActions = activeNote
    ? activeNote.trashed
      ? Boolean(onRestoreNote || handleDeletePermanently)
      : Boolean(
          isSplitMode ||
            onTogglePrivate ||
            (!isLocked && onDuplicateNote) ||
            handleMoveToTrash
        )
    : false;
  const desktopMoreMenu =
    desktopMenuOpen &&
    activeNote &&
    hasDesktopMoreActions &&
    typeof document !== "undefined"
      ? createPortal(
          <div
            ref={desktopMenuRef}
            role="menu"
            aria-label={t("header.moreActionsAria")}
            style={{ left: desktopMenuPos.left, top: desktopMenuPos.top }}
            className="fixed z-50 w-[216px] max-h-[75vh] overflow-y-auto p-1 rounded-md bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant shadow-[0_10px_28px_rgba(15,23,42,0.14),0_2px_6px_rgba(15,23,42,0.06)] dark:shadow-[0_10px_30px_rgba(0,0,0,0.48)] animate-fade-slide"
          >
            <div className="px-2.5 py-1 text-[11px] font-medium text-light-outline dark:text-dark-outline select-none">
              {t("header.moreSectionTitle")}
            </div>
            {activeNote.trashed ? (
              <>
                {onRestoreNote && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onRestoreNote();
                      setDesktopMenuOpen(false);
                    }}
                    className={desktopMenuItemClass}
                  >
                    <RotateCcw className="w-3.5 h-3.5 shrink-0 text-office-blue dark:text-dark-primary" />
                    <span className="truncate">{t("context.restore")}</span>
                  </button>
                )}
                {handleDeletePermanently && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      handleDeletePermanently();
                      setDesktopMenuOpen(false);
                    }}
                    className="w-full px-2.5 py-1.5 rounded-sm text-left text-body-sm flex items-center gap-2 text-light-error dark:text-dark-error hover:bg-light-error-container/40 dark:hover:bg-dark-error-container/30 transition-colors duration-100 select-none"
                  >
                    <Trash2 className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{t("context.deletePermanently")}</span>
                  </button>
                )}
              </>
            ) : (
              <>
                {isSplitMode && !isLocked && (
                  <>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onTogglePin();
                        setDesktopMenuOpen(false);
                      }}
                      className={desktopMenuItemClass}
                    >
                      <Pin
                        className={`w-3.5 h-3.5 shrink-0 ${
                          activeNote.pinned
                            ? "text-office-blue dark:text-dark-primary"
                            : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                        }`}
                        fill={activeNote.pinned ? "currentColor" : "none"}
                      />
                      <span className="truncate">
                        {activeNote.pinned ? t("header.unpin") : t("header.pin")}
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onToggleStar();
                        setDesktopMenuOpen(false);
                      }}
                      className={desktopMenuItemClass}
                    >
                      <Star
                        className={`w-3.5 h-3.5 shrink-0 ${
                          activeNote.starred
                            ? "text-light-warning dark:text-dark-warning"
                            : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                        }`}
                        fill={activeNote.starred ? "currentColor" : "none"}
                      />
                      <span className="truncate">
                        {activeNote.starred ? t("header.unstar") : t("header.star")}
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      data-no-pane-focus="true"
                      onClick={() => {
                        onToggleHistory();
                        setDesktopMenuOpen(false);
                      }}
                      className={desktopMenuItemClass}
                    >
                      <History className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                      <span className="truncate">
                        {historyVisible ? t("header.hideHistory") : t("header.showHistory")}
                      </span>
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        onToggleFocusMode();
                        setDesktopMenuOpen(false);
                      }}
                      className={desktopMenuItemClass}
                    >
                      {focusMode ? (
                        <Minimize2 className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                      ) : (
                        <Maximize2 className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                      )}
                      <span className="truncate">
                        {focusMode ? t("header.exitFocusTooltip") : t("header.enterFocusTooltip")}
                      </span>
                    </button>
                    <div className="h-px my-1 bg-light-outline-variant dark:bg-dark-outline-variant" />
                  </>
                )}
                {!isLocked && !activeNote.trashed && flattenedFolders.length > 0 && (
                  <>
                    <div>
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => setDesktopMoveOpen((v) => !v)}
                        className={`${desktopMenuItemClass} justify-between`}
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <Folder className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                          <span className="truncate">
                            {folderBreadcrumbLabel || t("header.moveToFolder")}
                          </span>
                        </span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 shrink-0 opacity-60 transition-transform ${
                            desktopMoveOpen ? "rotate-180" : ""
                          }`}
                        />
                      </button>
                      {desktopMoveOpen && (
                        <div className="mt-0.5 mb-1 pl-2 max-h-48 overflow-y-auto flex flex-col gap-0.5">
                          {flattenedFolders.map(({ folder, depth }) => {
                            const isCurrent = folder.id === activeNote.folderId;
                            const indentPx = 8 + Math.min(depth, 4) * 12;
                            return (
                              <button
                                key={folder.id}
                                type="button"
                                role="menuitem"
                                style={{ paddingLeft: `${indentPx}px` }}
                                onClick={() => {
                                  if (!isCurrent) onMoveToFolder(folder.id);
                                  setDesktopMoveOpen(false);
                                  setDesktopMenuOpen(false);
                                }}
                                className={`w-full pr-2 py-1 rounded-sm text-left text-body-sm flex items-center justify-between gap-2 transition-colors ${
                                  isCurrent
                                    ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium"
                                    : "text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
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
                    <div className="h-px my-1 bg-light-outline-variant dark:bg-dark-outline-variant" />
                  </>
                )}
                {onTogglePrivate && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onTogglePrivate();
                      setDesktopMenuOpen(false);
                    }}
                    className={desktopMenuItemClass}
                  >
                    {activeNote.isPrivate ? (
                      <LockOpen className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                    ) : (
                      <Lock className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                    )}
                    <span className="truncate">
                      {activeNote.isPrivate
                        ? t("context.removePrivate")
                        : t("context.makePrivate")}
                    </span>
                  </button>
                )}
                {!isLocked && onDuplicateNote && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onDuplicateNote();
                      setDesktopMenuOpen(false);
                    }}
                    className={desktopMenuItemClass}
                  >
                    <Copy className="w-3.5 h-3.5 shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant" />
                    <span className="truncate">{t("context.duplicate")}</span>
                  </button>
                )}
                {handleMoveToTrash && (
                  <>
                    {(onTogglePrivate || (!isLocked && onDuplicateNote)) && (
                      <div className="h-px my-1 bg-light-outline-variant dark:bg-dark-outline-variant" />
                    )}
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        handleMoveToTrash();
                        setDesktopMenuOpen(false);
                      }}
                      className="w-full px-2.5 py-1.5 rounded-sm text-left text-body-sm flex items-center gap-2 text-light-error dark:text-dark-error hover:bg-light-error-container/40 dark:hover:bg-dark-error-container/30 transition-colors duration-100 select-none"
                    >
                      <Trash2 className="w-3.5 h-3.5 shrink-0" />
                      <span className="truncate">{t("context.moveToTrash")}</span>
                    </button>
                  </>
                )}
              </>
            )}
          </div>,
          document.body
        )
      : null;

  const overflowTabsMenu =
    overflowTabsOpen &&
    overflowTabIndices.length > 0 &&
    docTabs &&
    typeof document !== "undefined"
      ? createPortal(
          <div
            ref={overflowMenuRef}
            role="menu"
            style={{ left: overflowTabsPos.left, top: overflowTabsPos.top }}
            className="fixed z-50 w-56 max-h-72 overflow-y-auto p-1 rounded-md bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant shadow-[0_10px_28px_rgba(15,23,42,0.14),0_2px_6px_rgba(15,23,42,0.06)] dark:shadow-[0_10px_30px_rgba(0,0,0,0.48)] animate-fade-slide flex flex-col gap-0.5"
          >
            {overflowTabIndices.map((idx) => {
              const tab = docTabs[idx];
              if (!tab) return null;
              const sourceIdx = getTabSourceIndex(tab, idx);
              const isTabActive = idx === activeTabIndex;
              const title = tab.title || t("common.untitledNote");
              const isTabLocked = Boolean(tab.locked);
              const canClose = Boolean(
                !isTabLocked && onCloseDocTab && (isSplitMode || docTabs.length > 1)
              );
              return (
                <div
                  key={`${tab.noteId}-${sourceIdx}`}
                  data-middle-click-tab="true"
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    setOverflowTabsOpen(false);
                    onOpenTabContextMenu?.(
                      { noteId: tab.noteId, locked: isTabLocked, sourceIndex: sourceIdx },
                      { x: e.clientX, y: e.clientY }
                    );
                  }}
                  className={`group/otab flex items-center justify-between gap-1 px-2 py-1.5 rounded-sm text-body-sm transition-colors ${
                    isTabActive
                      ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium"
                      : "text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                  }`}
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      onSelectDocTab?.(sourceIdx);
                      setOverflowTabsOpen(false);
                    }}
                    className="flex-1 min-w-0 flex items-center gap-1.5 text-left"
                  >
                    {isTabLocked && (
                      <Pin
                        className="w-3 h-3 shrink-0 text-office-blue dark:text-dark-primary"
                        fill="currentColor"
                      />
                    )}
                    {tab.isPrivate && (
                      <Lock className="w-3 h-3 shrink-0 text-office-blue dark:text-dark-primary" />
                    )}
                    <span className="truncate">{title}</span>
                  </button>
                  {canClose && (
                    <button
                      type="button"
                      data-no-pane-focus="true"
                      aria-label={t("tabs.closeTabAria", { title })}
                      onClick={(e) => {
                        e.stopPropagation();
                        onCloseDocTab?.(sourceIdx);
                      }}
                      className="w-4 h-4 rounded-xs shrink-0 flex items-center justify-center text-light-outline dark:text-dark-outline hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-black/[0.06] dark:hover:bg-white/[0.1]"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>,
          document.body
        )
      : null;

  return (
    <header
      className={`relative h-11 shrink-0 px-3 ${
        isSplitMode ? "md:px-2.5" : "md:px-4"
      } border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface flex items-center justify-between gap-2 transition-opacity duration-150 ${
        isSplitMode && !isFocusedPane ? "opacity-85" : ""
      }`}
    >
      {isSplitMode && isFocusedPane && (
        <span
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-[2px] bg-office-blue dark:bg-dark-primary pointer-events-none"
        />
      )}

      {/* Left: Sidebar Expand Toggle (only when collapsed) + Integrated Capsule Tabs (Option B) OR Folder Breadcrumb */}
      <div className="flex items-center gap-1.5 flex-1 min-w-0 overflow-hidden">
        {sidebarCollapsed && !focusMode && (!isSplitMode || paneSide !== "right") && (
          <button
            type="button"
            onClick={onToggleSidebar}
            title={t("header.expandSidebarWithShortcut", { shortcut: sidebarShortcutHint })}
            aria-label={t("header.expandSidebar")}
            className="w-7 h-7 rounded-sm flex items-center justify-center shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors duration-150"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
        )}

        {focusMode && !isSplitMode && (
          <span className="h-6 px-2 rounded-full bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-[11px] font-medium inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap select-none">
            <span>{t("header.focusMode")}</span>
            <span className="opacity-70 font-mono text-[10px]">{t("header.escToExit")}</span>
          </span>
        )}

        {showTabCapsules && docTabs ? (
          <div
            role="tablist"
            data-note-tablist={paneSide}
            className="flex items-center gap-1 flex-1 min-w-0 overflow-hidden"
          >
            {visibleTabIndices.map((idx) => {
              const tab = docTabs[idx];
              if (!tab) return null;
              const sourceIdx = getTabSourceIndex(tab, idx);
              const isTabActive = idx === activeTabIndex;
              const isTabLocked = Boolean(tab.locked);
              const isBeingDragged = draggingTabSourceIndex === sourceIdx;
              const title = tab.title || t("common.untitledNote");
              const canClose = Boolean(
                !isTabLocked && onCloseDocTab && (isSplitMode || docTabs.length > 1)
              );
              return (
                <div
                  key={`${tab.noteId}-${sourceIdx}`}
                  role="tab"
                  aria-selected={isTabActive}
                  data-middle-click-tab="true"
                  data-note-tab-source-index={sourceIdx}
                  title={isTabLocked ? `${title} (${t("tabs.lockedBadge")})` : title}
                  onPointerDown={(e) => {
                    onTabPointerDown?.(
                      {
                        noteId: tab.noteId,
                        title,
                        locked: isTabLocked,
                        sourceIndex: sourceIdx,
                      },
                      e
                    );
                  }}
                  onMouseDown={(e) => {
                    if (e.button === 1 && canClose) {
                      e.preventDefault();
                    }
                  }}
                  onAuxClick={(e) => {
                    if (e.button === 1 && canClose) {
                      e.preventDefault();
                      e.stopPropagation();
                      onCloseDocTab?.(sourceIdx);
                    }
                  }}
                  onClick={() => {
                    if (onShouldSuppressTabClick?.()) return;
                    onSelectDocTab?.(sourceIdx);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    onOpenTabContextMenu?.(
                      {
                        noteId: tab.noteId,
                        locked: isTabLocked,
                        sourceIndex: sourceIdx,
                      },
                      { x: e.clientX, y: e.clientY }
                    );
                  }}
                  className={`group/tab h-7 px-2.5 rounded-md inline-flex items-center gap-1.5 min-w-0 shrink max-w-[184px] text-[12.5px] cursor-pointer transition-colors duration-150 select-none ${
                    isBeingDragged ? "opacity-45" : ""
                  } ${
                    isTabActive
                      ? "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface dark:text-dark-on-surface font-medium border border-light-outline-variant/80 dark:border-dark-outline-variant/80"
                      : "border border-transparent text-light-on-surface-variant/80 dark:text-dark-on-surface-variant/80 hover:bg-light-surface-container/60 dark:hover:bg-dark-surface-container/60 hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  }`}
                >
                  {isTabLocked && (
                    <Pin
                      className="w-3 h-3 shrink-0 text-office-blue dark:text-dark-primary"
                      fill="currentColor"
                      aria-label={t("tabs.lockedBadge")}
                    />
                  )}
                  {tab.isPrivate && (
                    <Lock className="w-3 h-3 shrink-0 text-office-blue dark:text-dark-primary" />
                  )}
                  <span className="truncate min-w-0">{title}</span>
                  {canClose && (
                    <button
                      type="button"
                      data-no-pane-focus="true"
                      aria-label={t("tabs.closeTabAria", { title })}
                      onClick={(e) => {
                        e.stopPropagation();
                        onCloseDocTab?.(sourceIdx);
                      }}
                      className={`w-4 h-4 -mr-1 rounded-xs shrink-0 flex items-center justify-center transition-opacity ${
                        isTabActive
                          ? "opacity-60 hover:opacity-100 hover:bg-black/[0.08] dark:hover:bg-white/[0.12]"
                          : "opacity-0 group-hover/tab:opacity-70 hover:!opacity-100 hover:bg-black/[0.08] dark:hover:bg-white/[0.12]"
                      }`}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </div>
              );
            })}

            {overflowTabIndices.length > 0 && (
              <button
                ref={overflowBtnRef}
                type="button"
                aria-haspopup="menu"
                aria-expanded={overflowTabsOpen}
                onClick={() => setOverflowTabsOpen((v) => !v)}
                className={`h-7 px-2 rounded-md shrink-0 text-[11.5px] font-mono tabular-nums transition-colors ${
                  overflowTabsOpen
                    ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium"
                    : "bg-light-surface-container/70 dark:bg-dark-surface-container/70 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                }`}
              >
                {t("tabs.moreTabs", { count: overflowTabIndices.length })}
              </button>
            )}

            {onNewDocTab && (
              <button
                type="button"
                onClick={onNewDocTab}
                title={t("tabs.newTabTooltip")}
                aria-label={t("tabs.newTabTooltip")}
                className="w-7 h-7 rounded-md shrink-0 flex items-center justify-center text-light-outline dark:text-dark-outline hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        ) : activeNote ? (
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

              {folderMenuOpen &&
                flattenedFolders.length > 0 &&
                !isLocked &&
                typeof document !== "undefined" &&
                createPortal(
                  <div
                    ref={folderMenuRef}
                    role="menu"
                    style={{ left: folderMenuPos.left, top: folderMenuPos.top }}
                    className="fixed z-50 w-56 py-1 rounded bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant shadow-[0_10px_28px_rgba(15,23,42,0.14),0_2px_6px_rgba(15,23,42,0.06)] dark:shadow-[0_10px_30px_rgba(0,0,0,0.48)] animate-fade-slide"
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
                  </div>,
                  document.body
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
        <div className="flex items-center gap-1 shrink-0">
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
          {hasDesktopMoreActions && (
            <button
              ref={desktopMenuTriggerRef}
              type="button"
              onClick={() => setDesktopMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={desktopMenuOpen}
              title={t("header.moreActionsAria")}
              aria-label={t("header.moreActionsAria")}
              className={`w-7 h-7 rounded-sm flex items-center justify-center transition-colors duration-150 ${
                desktopMenuOpen
                  ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                  : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface"
              }`}
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>
          )}
          {isSplitMode && onClosePaneGroup && (
            <button
              type="button"
              data-no-pane-focus="true"
              onClick={onClosePaneGroup}
              title={t("tabs.closeGroupTooltip")}
              aria-label={t("tabs.closeGroupTooltip")}
              className="w-7 h-7 rounded-sm flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors duration-150"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {activeNote && !isLocked && (
        <div className="flex items-center gap-1 shrink-0">
          {!isSplitMode && !activeNote.trashed && (
            <span
              role="status"
              aria-live="polite"
              className="hidden lg:inline-flex items-center gap-1.5 h-6 px-2 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[11px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant whitespace-nowrap select-none shrink-0"
            >
              <span
                aria-hidden="true"
                className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                  saveStatus === "saving"
                    ? "bg-amber-500 animate-pulse"
                    : "bg-emerald-500"
                }`}
              />
              <span>
                {saveStatus === "saving" ? t("header.saving") : t("header.saved")}
              </span>
            </span>
          )}

          {!isSplitMode && (
            <span className="hidden 2xl:inline-flex items-center font-mono text-[11px] tabular-nums whitespace-nowrap text-light-outline dark:text-dark-outline pr-1 select-none">
              {t("header.wordCountReadTime", { words: wordCount, minutes: readingMinutes })}
            </span>
          )}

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

          {!isSplitMode && (
            <>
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
            </>
          )}

          {/* Multi-format Export & Clipboard Menu */}
          <ExportMenu
            ctx={ctx}
            note={activeNote}
            isLocked={isLocked}
            getHtml={getEditorHtml}
            onExportMarkdown={onExportMarkdown}
          />

          {/* Document Stats & Page Width Popover */}
          {!isSplitMode && (
            <NoteInfoPopover
              note={activeNote}
              folderPath={folderPath}
              wordCount={wordCount}
              readingMinutes={readingMinutes}
              pageWidth={pageWidth}
              onChangePageWidth={onChangePageWidth}
            />
          )}

          {/* Version History Drawer Toggle */}
          {!isSplitMode && (
            <button
              type="button"
              data-no-pane-focus="true"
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
          )}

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
              className={`${
                isSplitMode ? "px-1.5" : "px-2"
              } py-0.5 rounded-xs text-label-sm whitespace-nowrap transition-colors duration-150 ${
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
              className={`${
                isSplitMode ? "px-1.5" : "px-2"
              } py-0.5 rounded-xs text-label-sm font-mono whitespace-nowrap transition-colors duration-150 ${
                editorMode === "markdown"
                  ? "bg-light-surface dark:bg-dark-surface text-light-on-surface dark:text-dark-on-surface font-medium shadow-[0_1px_1px_rgba(0,0,0,0.04)]"
                  : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
              }`}
            >
              {isSplitMode ? t("header.sourceMode") : t("header.markdownMode")}
            </button>
          </div>

          <button
            type="button"
            data-no-pane-focus="true"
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

          {/* Split Right Trigger (Single Pane only) */}
          {!isSplitMode && onSplitRight && (
            <button
              type="button"
              onClick={onSplitRight}
              title={t("tabs.splitRightTooltip")}
              aria-label={t("tabs.splitRightTooltip")}
              className="w-7 h-7 rounded-sm flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors duration-150"
            >
              <Columns2 className="w-3.5 h-3.5" />
            </button>
          )}

          {/* Focus Mode Toggle */}
          {!isSplitMode && (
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
          )}

          {hasDesktopMoreActions && (
            <button
              ref={desktopMenuTriggerRef}
              type="button"
              onClick={() => setDesktopMenuOpen((v) => !v)}
              aria-haspopup="menu"
              aria-expanded={desktopMenuOpen}
              title={t("header.moreActionsAria")}
              aria-label={t("header.moreActionsAria")}
              className={`w-7 h-7 rounded-sm flex items-center justify-center transition-colors duration-150 ${
                desktopMenuOpen
                  ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                  : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface"
              }`}
            >
              <MoreHorizontal className="w-4 h-4" />
            </button>
          )}

          {isSplitMode && onClosePaneGroup && (
            <button
              type="button"
              data-no-pane-focus="true"
              onClick={onClosePaneGroup}
              title={t("tabs.closeGroupTooltip")}
              aria-label={t("tabs.closeGroupTooltip")}
              className="w-7 h-7 rounded-sm flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container dark:hover:bg-dark-surface-container hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors duration-150"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {desktopMoreMenu}
      {overflowTabsMenu}
    </header>
  );
};
