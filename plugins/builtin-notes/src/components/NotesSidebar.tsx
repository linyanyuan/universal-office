import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { HostContext, LayoutMode } from "@uoffice/plugin-sdk";
import {
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronRight,
  Files,
  FileUp,
  Folder,
  FolderOpen,
  FolderPlus,
  FolderTree,
  Hash,
  LayoutTemplate,
  List,
  Lock,
  LockOpen,
  MoreHorizontal,
  PanelLeftClose,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Search,
  Star,
  Trash2,
  X,
} from "lucide-react";
import {
  notesStore,
  useNotesState,
  type FolderRecord,
  type NoteRecord,
  type NoteSortBy,
  type QuickFilter,
} from "../store";
import { extractSnippet, formatRelativeTime } from "../markdownUtils";
import { getToggleSidebarShortcutLabel, nt, useNotesI18n } from "../i18n";
import {
  useTreePointerDrag,
  type TreeDragItem,
  type TreeDropTarget,
} from "./useTreePointerDrag";

export interface NotesSidebarProps {
  ctx: HostContext;
  layoutMode?: LayoutMode;
  activeNoteId?: string | null;
  leftPaneNoteId?: string | null;
  rightPaneNoteId?: string | null;
  focusedPane?: "left" | "right";
  splitDirection?: "horizontal" | "vertical";
  renamingNoteId?: string | null;
  onFinishRenameNote?: () => void;
  onOpenNoteContextMenu?: (
    note: NoteRecord,
    position: { x: number; y: number }
  ) => void;
  onCreateNote: (folderId?: string) => void;
  onOpenTemplates: () => void;
  onImportMarkdown: () => void;
  onSelectNote?: (noteId: string) => void;
  onOpenNoteInNewTab?: (noteId: string) => void;
  width?: number;
  onCollapseSidebar?: () => void;
  onClose?: () => void;
}

const MAX_INDENT_LEVEL = 4;
const BASE_INDENT_PX = 8;
const STEP_INDENT_PX = 20;
const CHEVRON_SLOT_PX = 20; // 15px chevron + 5px gap
const FOLDER_ICON_SLOT_PX = 20; // 15px folder icon + 5px gap

function getIndentPx(depth: number): number {
  return BASE_INDENT_PX + Math.min(depth, MAX_INDENT_LEVEL) * STEP_INDENT_PX;
}

// Clean Editorial (Option A) harmonic alignment:
// A note at noteDepth (= parentDepth + 1) omits the repetitive FileText icon and aligns
// its title on the exact vertical rail shared by its parent folder's text and sibling subfolder's icon:
// BASE + (noteDepth - 1) * STEP + CHEVRON_SLOT + FOLDER_ICON_SLOT
function getNoteTextIndentPx(noteDepth: number): number {
  const clamped = Math.max(1, Math.min(noteDepth, MAX_INDENT_LEVEL + 1));
  return (
    BASE_INDENT_PX +
    (clamped - 1) * STEP_INDENT_PX +
    CHEVRON_SLOT_PX +
    FOLDER_ICON_SLOT_PX
  );
}

function renderIndentGuides(depth: number, muted = false): React.ReactNode {
  const levels = Math.min(depth, MAX_INDENT_LEVEL);
  if (levels <= 0) return null;
  return Array.from({ length: levels }, (_, i) => (
    <span
      key={i}
      aria-hidden="true"
      style={{ left: `${BASE_INDENT_PX + i * STEP_INDENT_PX + 7.5}px` }}
      className={`absolute top-0 bottom-0 w-px pointer-events-none transition-colors duration-150 ${
        muted
          ? "bg-black/[0.05] dark:bg-white/[0.06]"
          : "bg-black/[0.09] dark:bg-white/[0.09] group-hover/tree:bg-black/[0.17] dark:group-hover/tree:bg-white/[0.18]"
      }`}
    />
  ));
}

export const NotesSidebar: React.FC<NotesSidebarProps> = ({
  ctx,
  layoutMode = "desktop",
  activeNoteId,
  leftPaneNoteId = null,
  rightPaneNoteId = null,
  focusedPane = "left",
  splitDirection = "horizontal",
  renamingNoteId = null,
  onFinishRenameNote,
  onOpenNoteContextMenu,
  onCreateNote,
  onOpenTemplates,
  onImportMarkdown,
  onSelectNote,
  onOpenNoteInNewTab,
  width,
  onCollapseSidebar,
  onClose,
}) => {
  const isMobile = layoutMode === "mobile";
  const { locale, t } = useNotesI18n(ctx);
  const state = useNotesState();
  const sidebarShortcutHint = useMemo(() => getToggleSidebarShortcutLabel(), []);

  const sortOptions = useMemo<Array<{ value: NoteSortBy; label: string }>>(
    () => [
      { value: "updatedAt", label: t("sidebar.sortUpdatedAt") },
      { value: "createdAt", label: t("sidebar.sortCreatedAt") },
      { value: "title", label: t("sidebar.sortTitle") },
    ],
    [t]
  );

  const [tagsSectionOpen, setTagsSectionOpen] = useState(false);
  const [listFoldersSectionOpen, setListFoldersSectionOpen] = useState(true);
  // undefined = not adding; null = adding root folder; string = adding child under folderId
  const [addingFolderParentId, setAddingFolderParentId] = useState<
    string | null | undefined
  >(undefined);
  const [newFolderName, setNewFolderName] = useState("");
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");

  // Sort dropdown state
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const sortMenuRef = useRef<HTMLDivElement | null>(null);

  // Main scrollable container ref (used for pointer-drag edge auto-scroll)
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  const [noteRenameDraft, setNoteRenameDraft] = useState("");
  const noteRenameInputRef = useRef<HTMLInputElement | null>(null);
  const noteRenameCancelledRef = useRef(false);

  // Hybrid View Logic:
  // Show Unified Nested File Tree when sidebarViewMode === "tree" AND quickFilter === "all" AND no activeTag AND no searchQuery
  const isTreeMode =
    state.sidebarViewMode === "tree" &&
    state.quickFilter === "all" &&
    !state.activeTag &&
    !state.searchQuery.trim();

  // Close sort dropdown on outside click / Escape
  useEffect(() => {
    if (!sortMenuOpen) return;
    const handleMouseDown = (e: MouseEvent) => {
      if (sortMenuRef.current && !sortMenuRef.current.contains(e.target as Node)) {
        setSortMenuOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSortMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleMouseDown, true);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown, true);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [sortMenuOpen]);

  // Initialize inline note rename draft when renamingNoteId changes
  useEffect(() => {
    if (!renamingNoteId) {
      setNoteRenameDraft("");
      return;
    }
    const target = state.notes.find((n) => n.id === renamingNoteId);
    if (!target) {
      onFinishRenameNote?.();
      return;
    }
    noteRenameCancelledRef.current = false;
    setNoteRenameDraft(target.title);
    requestAnimationFrame(() => {
      noteRenameInputRef.current?.focus();
      noteRenameInputRef.current?.select();
    });
  }, [renamingNoteId]);

  const liveNotes = useMemo(
    () => state.notes.filter((n) => !n.trashed),
    [state.notes]
  );
  const starredCount = useMemo(
    () => liveNotes.filter((n) => n.starred).length,
    [liveNotes]
  );
  const privateCount = useMemo(
    () => notesStore.getPrivateCount(),
    [state.notes]
  );
  const trashedCount = useMemo(
    () => state.notes.filter((n) => n.trashed).length,
    [state.notes]
  );
  const unlockedCount = state.unlockedNoteIds.length;

  // Build parent -> children map for recursive folder tree rendering
  const childrenByParent = useMemo(() => {
    const validIds = new Set(state.folders.map((f) => f.id));
    const map = new Map<string | null, FolderRecord[]>();
    for (const folder of state.folders) {
      const parentKey =
        folder.parentId &&
        validIds.has(folder.parentId) &&
        folder.parentId !== folder.id
          ? folder.parentId
          : null;
      const list = map.get(parentKey) ?? [];
      list.push(folder);
      map.set(parentKey, list);
    }
    return map;
  }, [state.folders]);

  // Direct notes grouped by folderId and sorted (pinned first + state.sortBy)
  const notesByFolder = useMemo(() => {
    const map = new Map<string, NoteRecord[]>();
    for (const note of liveNotes) {
      const list = map.get(note.folderId) ?? [];
      list.push(note);
      map.set(note.folderId, list);
    }
    for (const list of map.values()) {
      list.sort((a, b) => {
        if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
        if (state.sortBy === "createdAt") return b.createdAt - a.createdAt;
        if (state.sortBy === "title") return a.title.localeCompare(b.title, locale);
        return b.updatedAt - a.updatedAt;
      });
    }
    return map;
  }, [liveNotes, state.sortBy, locale]);

  // Recursive subtree note counts per folder
  const subtreeFolderNoteCounts = useMemo(() => {
    const direct = new Map<string, number>();
    for (const note of liveNotes) {
      direct.set(note.folderId, (direct.get(note.folderId) ?? 0) + 1);
    }

    const subtree = new Map<string, number>();
    const compute = (folderId: string, stack: Set<string>): number => {
      const cached = subtree.get(folderId);
      if (cached !== undefined) return cached;
      if (stack.has(folderId)) return 0;
      stack.add(folderId);
      let total = direct.get(folderId) ?? 0;
      const children = childrenByParent.get(folderId) ?? [];
      for (const child of children) {
        total += compute(child.id, stack);
      }
      stack.delete(folderId);
      subtree.set(folderId, total);
      return total;
    };

    for (const f of state.folders) {
      compute(f.id, new Set());
    }
    return subtree;
  }, [liveNotes, state.folders, childrenByParent]);

  const allTags = useMemo(() => notesStore.getAllTags(), [state.notes]);
  const visibleNotes = useMemo(
    () => notesStore.getVisibleNotes(),
    [
      state.notes,
      state.folders,
      state.quickFilter,
      state.activeFolderId,
      state.activeTag,
      state.searchQuery,
      state.unlockedNoteIds,
      state.sortBy,
    ]
  );

  // Pointer Events Drag-and-Drop Engine (WebView2 safe; supports notes & folders)
  const canDrop = useCallback(
    (item: TreeDragItem, target: TreeDropTarget): boolean => {
      if (item.kind === "note") {
        if (target.type !== "folder") return false;
        return item.sourceFolderId !== target.folderId;
      }

      // Dragging a folder
      if (target.type === "root") {
        return item.parentId !== null;
      }
      if (target.folderId === item.id || target.folderId === item.parentId) {
        return false;
      }
      const descendants = notesStore.getDescendantFolderIds(item.id);
      return !descendants.has(target.folderId);
    },
    []
  );

  const getTargetLabel = useCallback((target: TreeDropTarget): string => {
    if (target.type === "root") return nt("common.rootFolder");
    return notesStore.getFolderName(target.folderId);
  }, []);

  const handleAutoExpandFolder = useCallback((folderId: string) => {
    const folder = notesStore.getState().folders.find((f) => f.id === folderId);
    if (folder && !folder.expanded) {
      notesStore.toggleFolderExpanded(folderId);
    }
  }, []);

  const handlePointerDrop = useCallback(
    (item: TreeDragItem, target: TreeDropTarget) => {
      if (item.kind === "note") {
        if (target.type !== "folder") return;
        const latestNote = notesStore
          .getState()
          .notes.find((n) => n.id === item.id);
        if (!latestNote || latestNote.trashed) return;
        if (latestNote.folderId === target.folderId) return;

        notesStore.moveNoteToFolder(item.id, target.folderId);
        ctx.ui.toast(
          nt("toast.noteMovedToFolder", {
            title: latestNote.title || nt("common.untitledNote"),
            folder: notesStore.getFolderName(target.folderId),
          }),
          "success"
        );
        return;
      }

      // Folder move
      const targetParentId = target.type === "root" ? null : target.folderId;
      const moved = notesStore.moveFolder(item.id, targetParentId);
      if (moved) {
        if (targetParentId === null) {
          ctx.ui.toast(nt("toast.folderMovedToRoot", { name: item.name }), "success");
        } else {
          ctx.ui.toast(
            nt("toast.folderMovedToFolder", {
              name: item.name,
              target: notesStore.getFolderName(targetParentId),
            }),
            "success"
          );
        }
      }
    },
    [ctx]
  );

  const { activeDrag, getDragProps, shouldSuppressClick, dragGhost } =
    useTreePointerDrag({
      scrollContainerRef,
      disabled: isMobile,
      canDrop,
      getTargetLabel,
      onAutoExpandFolder: handleAutoExpandFolder,
      onDrop: handlePointerDrop,
    });

  const activeDropFolderId =
    activeDrag &&
    activeDrag.isValidTarget &&
    activeDrag.dropTarget?.type === "folder"
      ? activeDrag.dropTarget.folderId
      : null;

  const isRootDropOver = Boolean(
    activeDrag &&
      activeDrag.isValidTarget &&
      activeDrag.dropTarget?.type === "root"
  );

  const isDraggingNestedFolder = Boolean(
    activeDrag?.item.kind === "folder" && activeDrag.item.parentId !== null
  );

  const quickFilters: Array<{
    id: QuickFilter;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count: number;
  }> = [
    { id: "all", label: t("sidebar.filterAll"), icon: Files, count: liveNotes.length },
    { id: "starred", label: t("sidebar.filterStarred"), icon: Star, count: starredCount },
    { id: "private", label: t("sidebar.filterPrivate"), icon: Lock, count: privateCount },
    { id: "trash", label: t("sidebar.filterTrash"), icon: Trash2, count: trashedCount },
  ];

  const handleLockAllPrivate = (e: React.MouseEvent) => {
    e.stopPropagation();
    notesStore.lockAllPrivateNotes();
    ctx.ui.toast(nt("toast.lockedAllPrivate"), "info");
  };

  const handleEmptyTrash = async () => {
    if (trashedCount <= 0) return;
    const confirmed = await ctx.ui.confirm({
      title: nt("confirm.emptyTrashTitle"),
      description: nt("confirm.emptyTrashDesc", { count: trashedCount }),
      destructive: true,
    });
    if (!confirmed) return;
    const removed = notesStore.emptyTrash();
    ctx.ui.toast(nt("toast.trashEmptied", { count: removed }), "info");
  };

  const handleStartAddFolder = (
    parentId: string | null,
    e?: React.MouseEvent
  ) => {
    e?.stopPropagation();
    if (!isTreeMode) {
      setListFoldersSectionOpen(true);
    }
    if (parentId) {
      const parent = state.folders.find((f) => f.id === parentId);
      if (parent && !parent.expanded) {
        notesStore.toggleFolderExpanded(parentId);
      }
    }
    setAddingFolderParentId((cur) => (cur === parentId ? undefined : parentId));
    setNewFolderName("");
  };

  const handleCreateFolderSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFolderName.trim();
    const parentId = addingFolderParentId ?? null;
    if (!trimmed) {
      setAddingFolderParentId(undefined);
      setNewFolderName("");
      return;
    }
    const created = notesStore.createFolder(trimmed, parentId);
    setNewFolderName("");
    setAddingFolderParentId(undefined);
    if (!isTreeMode) {
      setListFoldersSectionOpen(true);
    }
    ctx.ui.toast(
      parentId
        ? nt("toast.subfolderCreated", { name: created.name })
        : nt("toast.folderCreated", { name: created.name }),
      "success"
    );
  };

  const handleStartRename = (folder: FolderRecord, e: React.MouseEvent) => {
    e.stopPropagation();
    setRenamingFolderId(folder.id);
    setRenameDraft(folder.name);
  };

  const handleCommitRename = (folderId: string) => {
    const trimmed = renameDraft.trim();
    if (trimmed) {
      notesStore.renameFolder(folderId, trimmed);
    }
    setRenamingFolderId(null);
    setRenameDraft("");
  };

  const handleCommitNoteRename = (noteId: string) => {
    if (noteRenameCancelledRef.current) {
      noteRenameCancelledRef.current = false;
      return;
    }
    const trimmed = noteRenameDraft.trim();
    if (trimmed) {
      notesStore.updateNote(noteId, { title: trimmed });
    }
    onFinishRenameNote?.();
  };

  const handleCancelNoteRename = () => {
    noteRenameCancelledRef.current = true;
    onFinishRenameNote?.();
  };

  const handleDeleteFolder = async (folder: FolderRecord, e: React.MouseEvent) => {
    e.stopPropagation();

    const { descendantFolderCount, noteCount, privateNoteCount } =
      notesStore.getFolderSubtreeStats(folder.id);

    if (descendantFolderCount > 0 || noteCount > 0) {
      const privatePart =
        privateNoteCount > 0
          ? nt("confirm.deleteFolderPrivatePart", { count: privateNoteCount })
          : "";
      const description =
        descendantFolderCount > 0 && noteCount > 0
          ? nt("confirm.deleteFolderDescBoth", {
              name: folder.name,
              subfolders: descendantFolderCount,
              notes: noteCount,
              privatePart,
            })
          : descendantFolderCount > 0
            ? nt("confirm.deleteFolderDescSubfoldersOnly", {
                name: folder.name,
                subfolders: descendantFolderCount,
              })
            : nt("confirm.deleteFolderDescNotesOnly", {
                name: folder.name,
                notes: noteCount,
                privatePart,
              });
      const confirmed = await ctx.ui.confirm({
        title: nt("confirm.deleteFolderTitle"),
        description,
        destructive: true,
      });
      if (!confirmed) return;
    }

    const result = notesStore.deleteFolder(folder.id);
    if (result.trashedNoteCount > 0) {
      ctx.ui.toast(
        nt("toast.folderDeletedWithNotes", {
          name: folder.name,
          count: result.trashedNoteCount,
        }),
        "info"
      );
    } else {
      ctx.ui.toast(nt("toast.folderDeleted", { name: folder.name }), "info");
    }
  };

  const handleSelectNoteCard = (noteId: string) => {
    notesStore.setActiveNoteId(noteId);
    onSelectNote?.(noteId);
  };

  const renderPaneBadge = (noteId: string) => {
    if (isMobile || !rightPaneNoteId) return null;
    const inLeft = leftPaneNoteId === noteId;
    const inRight = rightPaneNoteId === noteId;
    if (!inLeft && !inRight) return null;
    const isFocusedMatch =
      (inLeft && inRight) ||
      (inLeft && focusedPane === "left") ||
      (inRight && focusedPane === "right");
    const isVertical = splitDirection === "vertical";
    const label =
      inLeft && inRight
        ? t(isVertical ? "tabs.paneBothVerticalBadge" : "tabs.paneBothBadge")
        : inLeft
          ? t(isVertical ? "tabs.paneTopBadge" : "tabs.paneLeftBadge")
          : t(isVertical ? "tabs.paneBottomBadge" : "tabs.paneRightBadge");
    return (
      <span
        className={`inline-flex items-center justify-center min-w-[18px] h-[17px] px-1 rounded-[4px] text-[10px] leading-none font-medium shrink-0 select-none ${
          isFocusedMatch
            ? "bg-office-blue text-white dark:bg-dark-primary dark:text-dark-on-primary"
            : "bg-black/[0.07] dark:bg-white/[0.11] text-light-on-surface-variant dark:text-dark-on-surface-variant"
        }`}
      >
        {label}
      </span>
    );
  };

  const handleTogglePinCard = (note: NoteRecord, e: React.MouseEvent) => {
    e.stopPropagation();
    const wasPinned = note.pinned;
    notesStore.togglePin(note.id);
    ctx.ui.toast(wasPinned ? nt("toast.unpinned") : nt("toast.pinned"), "info");
  };

  const handleRestoreCard = (note: NoteRecord, e: React.MouseEvent) => {
    e.stopPropagation();
    notesStore.restoreNote(note.id);
    ctx.ui.toast(
      nt("toast.restoredNote", { title: note.title || nt("common.untitledNote") }),
      "success"
    );
  };

  const handleOpenMenuFromButton = (
    note: NoteRecord,
    e: React.MouseEvent<HTMLButtonElement>
  ) => {
    e.stopPropagation();
    const rect = e.currentTarget.getBoundingClientRect();
    onOpenNoteContextMenu?.(note, {
      x: rect.right,
      y: rect.bottom + 4,
    });
  };

  const handleSwitchToTreeMode = () => {
    notesStore.setSidebarViewMode("tree");
    if (
      state.quickFilter !== "all" ||
      state.activeTag ||
      state.searchQuery.trim()
    ) {
      notesStore.setSearchQuery("");
      notesStore.setQuickFilter("all");
    }
  };

  const handleSwitchToListMode = () => {
    notesStore.setSidebarViewMode("list");
  };

  const renderInlineCreateFolderForm = (depth: number, placeholder: string) => (
    <form
      onSubmit={handleCreateFolderSubmit}
      style={{ paddingLeft: `${getIndentPx(depth)}px` }}
      className="relative pr-1 py-0.5 flex items-center gap-1"
    >
      {renderIndentGuides(depth)}
      <input
        autoFocus
        type="text"
        value={newFolderName}
        onChange={(e) => setNewFolderName(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            setAddingFolderParentId(undefined);
            setNewFolderName("");
          }
        }}
        placeholder={placeholder}
        className="flex-1 min-w-0 h-7 px-2 rounded-xs bg-light-surface dark:bg-dark-surface border border-office-blue dark:border-dark-primary text-body-sm text-light-on-surface dark:text-dark-on-surface focus:outline-none"
      />
      <button
        type="submit"
        title={t("sidebar.confirmCreate")}
        className="w-7 h-7 rounded-xs bg-office-blue text-white flex items-center justify-center shrink-0 hover:bg-light-primary transition-colors"
      >
        <Check className="w-3.5 h-3.5" />
      </button>
    </form>
  );

  // Unified Tree Mode: recursive folders + indented note leaf nodes
  const renderUnifiedTreeNodes = (
    parentId: string | null,
    depth: number,
    visited: Set<string>
  ): React.ReactNode => {
    const siblings = childrenByParent.get(parentId) ?? [];

    return siblings.map((folder) => {
      if (visited.has(folder.id)) return null;
      visited.add(folder.id);

      const childFolders = childrenByParent.get(folder.id) ?? [];
      const folderNotes = notesByFolder.get(folder.id) ?? [];
      const hasContent = childFolders.length > 0 || folderNotes.length > 0;
      const isRenaming = renamingFolderId === folder.id;
      const isDraggingThisFolder =
        activeDrag?.item.kind === "folder" && activeDrag.item.id === folder.id;
      const isDragOver = activeDropFolderId === folder.id;
      const isAddingChildHere = addingFolderParentId === folder.id;
      const count = subtreeFolderNoteCounts.get(folder.id) ?? 0;
      const indentPx = getIndentPx(depth);

      return (
        <React.Fragment key={folder.id}>
          {isRenaming ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleCommitRename(folder.id);
              }}
              style={{ paddingLeft: `${indentPx}px` }}
              className="relative pr-1.5 py-0.5 flex items-center gap-1"
            >
              {renderIndentGuides(depth)}
              <input
                autoFocus
                type="text"
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                onBlur={() => handleCommitRename(folder.id)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setRenamingFolderId(null);
                    setRenameDraft("");
                  }
                }}
                className="flex-1 min-w-0 h-7 px-2 rounded-xs bg-light-surface dark:bg-dark-surface border border-office-blue dark:border-dark-primary text-body-sm text-light-on-surface dark:text-dark-on-surface focus:outline-none"
              />
            </form>
          ) : (
            <div
              data-drop-folder-id={folder.id}
              {...getDragProps(
                {
                  kind: "folder",
                  id: folder.id,
                  name: folder.name,
                  parentId: folder.parentId,
                },
                isRenaming
              )}
              onClick={() => {
                if (shouldSuppressClick()) return;
                notesStore.toggleFolderExpanded(folder.id);
                notesStore.setActiveFolderId(folder.id);
              }}
              role="button"
              tabIndex={0}
              aria-expanded={folder.expanded}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  notesStore.toggleFolderExpanded(folder.id);
                  notesStore.setActiveFolderId(folder.id);
                }
              }}
              style={{ paddingLeft: `${indentPx}px` }}
              className={`relative group flex items-center justify-between gap-1.5 min-h-[30px] pr-2 py-1 rounded-[6px] cursor-pointer text-body-sm font-medium select-none transition-colors duration-150 ${
                isDraggingThisFolder ? "opacity-45" : ""
              } ${
                isDragOver
                  ? "ring-2 ring-inset ring-office-blue dark:ring-dark-primary bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                  : "text-light-on-surface/85 dark:text-dark-on-surface/85 hover:bg-black/[0.045] dark:hover:bg-white/[0.06] hover:text-light-on-surface dark:hover:text-dark-on-surface"
              }`}
            >
              {renderIndentGuides(depth)}
              <span className="flex items-center min-w-0">
                <span className="w-[15px] h-[15px] mr-[5px] flex items-center justify-center shrink-0 text-light-outline dark:text-dark-outline">
                  {hasContent ? (
                    folder.expanded ? (
                      <ChevronDown className="w-3 h-3" />
                    ) : (
                      <ChevronRight className="w-3 h-3" />
                    )
                  ) : null}
                </span>
                <span className="w-[15px] h-[15px] mr-[5px] flex items-center justify-center shrink-0 text-light-on-surface-variant/85 dark:text-dark-on-surface-variant/85">
                  {folder.expanded && hasContent ? (
                    <FolderOpen
                      className="w-3.5 h-3.5 shrink-0"
                      fill="currentColor"
                      fillOpacity={0.12}
                      strokeWidth={1.65}
                    />
                  ) : (
                    <Folder
                      className="w-3.5 h-3.5 shrink-0"
                      fill="currentColor"
                      fillOpacity={0.14}
                      strokeWidth={1.65}
                    />
                  )}
                </span>
                <span className="truncate">{folder.name}</span>
              </span>

              <div className="flex items-center gap-0.5 shrink-0">
                {!isMobile && (
                  <span className="font-mono text-[11px] font-normal tabular-nums text-light-outline dark:text-dark-outline group-hover:hidden">
                    {count}
                  </span>
                )}
                <div
                  className={
                    isMobile
                      ? "flex items-center gap-0.5"
                      : "hidden group-hover:flex items-center gap-0.5"
                  }
                >
                  <button
                    type="button"
                    title={t("sidebar.newNoteInFolder")}
                    aria-label={t("sidebar.newNoteInFolder")}
                    onClick={(e) => {
                      e.stopPropagation();
                      onCreateNote(folder.id);
                    }}
                    className={`${
                      isMobile ? "w-6 h-6" : "w-5 h-5"
                    } rounded-xs flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-office-blue dark:hover:text-dark-primary`}
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    title={t("sidebar.newSubfolder")}
                    aria-label={t("sidebar.newSubfolder")}
                    onClick={(e) => handleStartAddFolder(folder.id, e)}
                    className={`${
                      isMobile ? "w-6 h-6" : "w-5 h-5"
                    } rounded-xs flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-office-blue dark:hover:text-dark-primary`}
                  >
                    <FolderPlus className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    title={t("sidebar.renameFolder")}
                    aria-label={t("sidebar.renameFolder")}
                    onClick={(e) => handleStartRename(folder, e)}
                    className={`${
                      isMobile ? "w-6 h-6" : "w-5 h-5"
                    } rounded-xs flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-office-blue dark:hover:text-dark-primary`}
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    title={t("sidebar.deleteFolder")}
                    aria-label={t("sidebar.deleteFolder")}
                    onClick={(e) => void handleDeleteFolder(folder, e)}
                    className={`${
                      isMobile ? "w-6 h-6" : "w-5 h-5"
                    } rounded-xs flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-light-error dark:hover:text-dark-error`}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {isAddingChildHere &&
            renderInlineCreateFolderForm(depth + 1, t("sidebar.newSubfolderPlaceholder"))}

          {folder.expanded && (
            <>
              {childFolders.length > 0 &&
                renderUnifiedTreeNodes(folder.id, depth + 1, visited)}

              {folderNotes.map((note) => {
                const isActive = (activeNoteId ?? state.activeNoteId) === note.id;
                const isLocked = notesStore.isNoteLocked(note);
                const isRenamingThisNote = renamingNoteId === note.id;
                const isDraggingThisNote =
                  activeDrag?.item.kind === "note" && activeDrag.item.id === note.id;
                const noteDepth = depth + 1;
                const noteIndentPx = getNoteTextIndentPx(noteDepth);
                const paneBadge = renderPaneBadge(note.id);
                const hasStaticRight = Boolean(
                  note.isPrivate || note.pinned || note.starred || paneBadge
                );

                return (
                  <div
                    key={note.id}
                    data-drop-folder-id={note.folderId}
                    data-middle-click-tab="true"
                    {...getDragProps(
                      {
                        kind: "note",
                        id: note.id,
                        title: note.title || t("common.untitledNote"),
                        sourceFolderId: note.folderId,
                        isPrivate: note.isPrivate,
                        isLocked,
                      },
                      isRenamingThisNote
                    )}
                    role="button"
                    tabIndex={0}
                    onMouseDown={(e) => {
                      if (!isMobile && e.button === 1 && onOpenNoteInNewTab) {
                        e.preventDefault();
                      }
                    }}
                    onAuxClick={(e) => {
                      if (
                        !isMobile &&
                        e.button === 1 &&
                        !isRenamingThisNote &&
                        onOpenNoteInNewTab
                      ) {
                        e.preventDefault();
                        e.stopPropagation();
                        onOpenNoteInNewTab(note.id);
                      }
                    }}
                    onClick={(e) => {
                      if (shouldSuppressClick() || isRenamingThisNote) return;
                      if (!isMobile && (e.ctrlKey || e.metaKey) && onOpenNoteInNewTab) {
                        e.preventDefault();
                        onOpenNoteInNewTab(note.id);
                        return;
                      }
                      handleSelectNoteCard(note.id);
                    }}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenNoteContextMenu?.(note, {
                        x: e.clientX,
                        y: e.clientY,
                      });
                    }}
                    onKeyDown={(e) => {
                      if (isRenamingThisNote) return;
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        handleSelectNoteCard(note.id);
                      }
                    }}
                    style={{ paddingLeft: `${noteIndentPx}px` }}
                    className={`relative group flex items-center gap-1.5 min-h-[30px] pr-2 py-1 rounded-[6px] cursor-pointer text-body-sm select-none transition-colors duration-150 ${
                      isDraggingThisNote ? "opacity-45" : ""
                    } ${
                      isActive
                        ? "bg-light-secondary-container/90 dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium"
                        : "text-light-on-surface dark:text-dark-on-surface hover:bg-black/[0.045] dark:hover:bg-white/[0.06]"
                    }`}
                  >
                    {renderIndentGuides(noteDepth, isActive)}
                    {isActive && (
                      <span
                        aria-hidden="true"
                        className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded-r-full bg-office-blue dark:bg-dark-primary pointer-events-none"
                      />
                    )}

                    {isRenamingThisNote ? (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          handleCommitNoteRename(note.id);
                        }}
                        onClick={(e) => e.stopPropagation()}
                        className="flex-1 min-w-0"
                      >
                        <input
                          ref={noteRenameInputRef}
                          type="text"
                          value={noteRenameDraft}
                          onChange={(e) => setNoteRenameDraft(e.target.value)}
                          onBlur={() => handleCommitNoteRename(note.id)}
                          onKeyDown={(e) => {
                            e.stopPropagation();
                            if (e.key === "Escape") {
                              e.preventDefault();
                              handleCancelNoteRename();
                            }
                          }}
                          aria-label={t("sidebar.renameNoteAria")}
                          className="w-full h-6 px-1.5 rounded-xs bg-light-surface dark:bg-dark-surface border border-office-blue dark:border-dark-primary text-body-sm font-medium text-light-on-surface dark:text-dark-on-surface focus:outline-none"
                        />
                      </form>
                    ) : (
                      <div className="relative flex-1 min-w-0 flex items-center gap-1.5">
                        <span
                          title={note.title || t("common.untitledNote")}
                          className="flex-1 min-w-0 truncate"
                        >
                          {note.title || t("common.untitledNote")}
                        </span>

                        {/* Right-aligned static status cues + split-pane badge (swaps cleanly with hover actions) */}
                        {!isMobile && hasStaticRight && (
                          <div className="flex items-center gap-1 shrink-0 group-hover:hidden">
                            {note.isPrivate &&
                              (isLocked ? (
                                <Lock
                                  className="w-3 h-3 text-office-blue dark:text-dark-primary"
                                  aria-label={t("sidebar.lockedAria")}
                                />
                              ) : (
                                <LockOpen
                                  className="w-3 h-3 text-light-outline dark:text-dark-outline"
                                  aria-label={t("sidebar.unlockedPrivateAria")}
                                />
                              ))}
                            {note.pinned && (
                              <Pin
                                className="w-2.5 h-2.5 text-office-blue dark:text-dark-primary"
                                fill="currentColor"
                              />
                            )}
                            {note.starred && (
                              <Star
                                className="w-2.5 h-2.5 text-light-warning dark:text-dark-warning"
                                fill="currentColor"
                              />
                            )}
                            {paneBadge}
                          </div>
                        )}

                        {/* Hover actions on desktop: frameless flex-aligned buttons with zero text overlap */}
                        <div
                          className={
                            isMobile
                              ? "flex items-center gap-0.5 shrink-0"
                              : "hidden group-hover:flex items-center gap-0.5 shrink-0"
                          }
                        >
                          {isMobile && note.isPrivate && (
                            isLocked ? (
                              <Lock
                                className="w-3 h-3 text-office-blue dark:text-dark-primary shrink-0 mr-0.5"
                                aria-label={t("sidebar.lockedAria")}
                              />
                            ) : (
                              <LockOpen
                                className="w-3 h-3 text-light-outline dark:text-dark-outline shrink-0 mr-0.5"
                                aria-label={t("sidebar.unlockedPrivateAria")}
                              />
                            )
                          )}
                          {isMobile && note.starred && (
                            <Star
                              className="w-2.5 h-2.5 text-light-warning dark:text-dark-warning shrink-0 mr-0.5"
                              fill="currentColor"
                            />
                          )}
                          <button
                            type="button"
                            title={note.pinned ? t("header.unpin") : t("header.pin")}
                            onClick={(e) => handleTogglePinCard(note, e)}
                            className={`${
                              isMobile ? "w-6 h-6" : "w-5 h-5"
                            } rounded-xs flex items-center justify-center transition-colors ${
                              note.pinned
                                ? "text-office-blue dark:text-dark-primary"
                                : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-office-blue dark:hover:text-dark-primary"
                            }`}
                          >
                            <Pin
                              className="w-3 h-3"
                              fill={note.pinned ? "currentColor" : "none"}
                            />
                          </button>
                          <button
                            type="button"
                            title={t("sidebar.moreActions")}
                            aria-label={t("sidebar.moreActions")}
                            onClick={(e) => handleOpenMenuFromButton(note, e)}
                            className={`${
                              isMobile ? "w-6 h-6" : "w-5 h-5"
                            } rounded-xs flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors`}
                          >
                            <MoreHorizontal className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </>
          )}
        </React.Fragment>
      );
    });
  };

  // Flat List Mode folder filter tree (allows filtering + pointer-drop targets)
  const renderListFilterFolders = (
    parentId: string | null,
    depth: number,
    visited: Set<string>
  ): React.ReactNode => {
    const siblings = childrenByParent.get(parentId) ?? [];

    return siblings.map((folder) => {
      if (visited.has(folder.id)) return null;
      visited.add(folder.id);

      const children = childrenByParent.get(folder.id) ?? [];
      const hasChildren = children.length > 0;
      const isSelected = state.activeFolderId === folder.id;
      const isRenaming = renamingFolderId === folder.id;
      const isDraggingThisFolder =
        activeDrag?.item.kind === "folder" && activeDrag.item.id === folder.id;
      const isDragOver = activeDropFolderId === folder.id;
      const isAddingChildHere = addingFolderParentId === folder.id;
      const count = subtreeFolderNoteCounts.get(folder.id) ?? 0;
      const indentPx = getIndentPx(depth);

      return (
        <React.Fragment key={folder.id}>
          {isRenaming ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                handleCommitRename(folder.id);
              }}
              style={{ paddingLeft: `${indentPx}px` }}
              className="relative pr-1 py-0.5 flex items-center gap-1"
            >
              {renderIndentGuides(depth)}
              <input
                autoFocus
                type="text"
                value={renameDraft}
                onChange={(e) => setRenameDraft(e.target.value)}
                onBlur={() => handleCommitRename(folder.id)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    setRenamingFolderId(null);
                    setRenameDraft("");
                  }
                }}
                className="flex-1 min-w-0 h-7 px-2 rounded-xs bg-light-surface dark:bg-dark-surface border border-office-blue dark:border-dark-primary text-body-sm text-light-on-surface dark:text-dark-on-surface focus:outline-none"
              />
            </form>
          ) : (
            <div
              data-drop-folder-id={folder.id}
              {...getDragProps(
                {
                  kind: "folder",
                  id: folder.id,
                  name: folder.name,
                  parentId: folder.parentId,
                },
                isRenaming
              )}
              onClick={() => {
                if (shouldSuppressClick()) return;
                notesStore.setActiveFolderId(isSelected ? null : folder.id);
              }}
              role="button"
              tabIndex={0}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  notesStore.setActiveFolderId(isSelected ? null : folder.id);
                }
              }}
              style={{ paddingLeft: `${indentPx}px` }}
              className={`relative group flex items-center justify-between gap-1.5 min-h-[30px] pr-2 py-1 rounded-[6px] cursor-pointer text-body-sm select-none transition-colors duration-150 ${
                isDraggingThisFolder ? "opacity-45" : ""
              } ${
                isDragOver
                  ? "ring-2 ring-inset ring-office-blue dark:ring-dark-primary bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium"
                  : isSelected
                    ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium"
                    : "text-light-on-surface/85 dark:text-dark-on-surface/85 hover:bg-black/[0.045] dark:hover:bg-white/[0.06] hover:text-light-on-surface dark:hover:text-dark-on-surface"
              }`}
            >
              {renderIndentGuides(depth, isSelected)}
              <span className="flex items-center min-w-0">
                {hasChildren ? (
                  <button
                    type="button"
                    aria-label={
                      folder.expanded
                        ? t("sidebar.collapseSubfolders")
                        : t("sidebar.expandSubfolders")
                    }
                    onClick={(e) => {
                      e.stopPropagation();
                      notesStore.toggleFolderExpanded(folder.id);
                    }}
                    className="w-[15px] h-[15px] mr-[5px] rounded-xs flex items-center justify-center shrink-0 text-light-outline dark:text-dark-outline hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  >
                    {folder.expanded ? (
                      <ChevronDown className="w-3 h-3" />
                    ) : (
                      <ChevronRight className="w-3 h-3" />
                    )}
                  </button>
                ) : (
                  <span className="w-[15px] h-[15px] mr-[5px] shrink-0" aria-hidden="true" />
                )}
                <span className="w-[15px] h-[15px] mr-[5px] flex items-center justify-center shrink-0 opacity-85">
                  <Folder
                    className="w-3.5 h-3.5 shrink-0"
                    fill="currentColor"
                    fillOpacity={0.14}
                    strokeWidth={1.65}
                  />
                </span>
                <span className="truncate">{folder.name}</span>
              </span>

              <div className="flex items-center gap-0.5 shrink-0">
                {!isMobile && (
                  <span className="font-mono text-[11px] tabular-nums opacity-70 group-hover:hidden">
                    {count}
                  </span>
                )}
                <div
                  className={
                    isMobile
                      ? "flex items-center gap-0.5"
                      : "hidden group-hover:flex items-center gap-0.5"
                  }
                >
                  <button
                    type="button"
                    title={t("sidebar.newNoteInFolder")}
                    aria-label={t("sidebar.newNoteInFolder")}
                    onClick={(e) => {
                      e.stopPropagation();
                      onCreateNote(folder.id);
                    }}
                    className={`${
                      isMobile ? "w-6 h-6" : "w-5 h-5"
                    } rounded-xs flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-office-blue dark:hover:text-dark-primary`}
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    title={t("sidebar.newSubfolder")}
                    aria-label={t("sidebar.newSubfolder")}
                    onClick={(e) => handleStartAddFolder(folder.id, e)}
                    className={`${
                      isMobile ? "w-6 h-6" : "w-5 h-5"
                    } rounded-xs flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-office-blue dark:hover:text-dark-primary`}
                  >
                    <FolderPlus className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    title={t("sidebar.renameFolder")}
                    aria-label={t("sidebar.renameFolder")}
                    onClick={(e) => handleStartRename(folder, e)}
                    className={`${
                      isMobile ? "w-6 h-6" : "w-5 h-5"
                    } rounded-xs flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-office-blue dark:hover:text-dark-primary`}
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    title={t("sidebar.deleteFolder")}
                    aria-label={t("sidebar.deleteFolder")}
                    onClick={(e) => void handleDeleteFolder(folder, e)}
                    className={`${
                      isMobile ? "w-6 h-6" : "w-5 h-5"
                    } rounded-xs flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/[0.06] dark:hover:bg-white/[0.08] hover:text-light-error dark:hover:text-dark-error`}
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {isAddingChildHere &&
            renderInlineCreateFolderForm(depth + 1, t("sidebar.newSubfolderPlaceholder"))}

          {hasChildren &&
            folder.expanded &&
            renderListFilterFolders(folder.id, depth + 1, visited)}
        </React.Fragment>
      );
    });
  };

  const activeListHeading = useMemo(() => {
    if (state.searchQuery.trim()) return t("sidebar.searchResults");
    if (state.activeTag) return `#${state.activeTag}`;
    if (state.activeFolderId) return notesStore.getFolderName(state.activeFolderId);
    if (state.quickFilter === "starred") return t("sidebar.filterStarred");
    if (state.quickFilter === "private") return t("sidebar.filterPrivate");
    if (state.quickFilter === "trash") return t("sidebar.filterTrash");
    return t("sidebar.filterAll");
  }, [
    state.searchQuery,
    state.activeTag,
    state.activeFolderId,
    state.quickFilter,
    state.folders,
    t,
  ]);

  const hasSubFilter = Boolean(
    state.searchQuery.trim() || state.activeFolderId || state.activeTag
  );

  const currentSortLabel =
    sortOptions.find((opt) => opt.value === state.sortBy)?.label ??
    t("sidebar.sortUpdatedAt");

  return (
    <aside
      aria-label={t("sidebar.navAria")}
      data-sidebar-width={!isMobile && width !== undefined ? width : undefined}
      className={
        isMobile
          ? "fixed inset-y-0 left-0 z-30 w-[min(84vw,300px)] h-full flex flex-col overflow-hidden border-r border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low shadow-xl"
          : "w-full h-full flex flex-col overflow-hidden border-r border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low"
      }
    >
      {/* Mobile Drawer Header with explicit Close Button */}
      {isMobile && (
        <div className="h-11 px-3 border-b border-light-outline-variant dark:border-dark-outline-variant shrink-0 flex items-center justify-between gap-2">
          <span className="font-headline text-title-sm font-medium text-light-on-surface dark:text-dark-on-surface truncate">
            {t("common.notebook")}
          </span>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              title={t("common.close")}
              aria-label={t("common.close")}
              className="w-8 h-8 rounded-sm flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>
      )}

      {/* Top Search Box + Desktop Collapse Button — h-11 (44px) seamlessly aligned with NotesHeader */}
      <div className="h-11 px-2.5 border-b border-light-outline-variant dark:border-dark-outline-variant shrink-0 flex items-center gap-1.5">
        <div className="relative flex items-center flex-1 min-w-0">
          <Search className="w-3.5 h-3.5 absolute left-2.5 text-light-outline dark:text-dark-outline pointer-events-none" />
          <input
            type="text"
            data-notes-search="true"
            value={state.searchQuery}
            onChange={(e) => notesStore.setSearchQuery(e.target.value)}
            placeholder={t("sidebar.searchPlaceholder")}
            aria-label={t("sidebar.searchAria")}
            className="w-full h-8 pl-8 pr-7 rounded-[7px] bg-black/[0.045] dark:bg-white/[0.06] border border-transparent text-label-lg text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline hover:bg-black/[0.065] dark:hover:bg-white/[0.08] focus:bg-light-surface dark:focus:bg-dark-surface focus:outline-none focus:border-office-blue/70 dark:focus:border-dark-primary/70 focus:shadow-[0_1px_2px_rgba(15,23,42,0.06)] transition-all duration-150"
          />
          {state.searchQuery && (
            <button
              type="button"
              onClick={() => notesStore.setSearchQuery("")}
              title={t("sidebar.clearSearch")}
              aria-label={t("sidebar.clearSearch")}
              className="absolute right-1.5 w-5 h-5 rounded-xs flex items-center justify-center text-light-outline dark:text-dark-outline hover:text-light-on-surface dark:hover:text-dark-on-surface"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
        {!isMobile && onCollapseSidebar && (
          <button
            type="button"
            onClick={onCollapseSidebar}
            title={t("sidebar.collapseWithShortcut", { shortcut: sidebarShortcutHint })}
            aria-label={t("header.collapseSidebar")}
            className="w-7 h-7 rounded-sm flex items-center justify-center shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors duration-150"
          >
            <PanelLeftClose className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Elevated Top Navigation: Spacious 32px Quick Filters + Collapsible Tags (+ Collapsible Folders in Flat List Mode) */}
      <div className="shrink-0 border-b border-light-outline-variant dark:border-dark-outline-variant px-2.5 py-2 flex flex-col gap-1.5">
        {/* Quick Filters */}
        <div className="flex flex-col gap-1">
          {quickFilters.map((qf) => {
            const Icon = qf.icon;
            const isActive =
              state.quickFilter === qf.id &&
              (qf.id !== "all" || (!state.activeFolderId && !state.activeTag));
            const showLockAllOnRow = qf.id === "private" && unlockedCount > 0;

            return (
              <div
                key={qf.id}
                role="button"
                tabIndex={0}
                onClick={() => notesStore.setQuickFilter(qf.id)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    notesStore.setQuickFilter(qf.id);
                  }
                }}
                className={`w-full min-h-[32px] flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[7px] text-body-sm cursor-pointer transition-all duration-150 ${
                  isActive
                    ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary font-medium shadow-[0_1px_2px_rgba(15,23,42,0.06),0_0_0_1px_rgba(15,23,42,0.06)] dark:shadow-[0_1px_3px_rgba(0,0,0,0.34),0_0_0_1px_rgba(255,255,255,0.08)]"
                    : "text-light-on-surface/80 dark:text-dark-on-surface/80 hover:bg-black/[0.045] dark:hover:bg-white/[0.06] hover:text-light-on-surface dark:hover:text-dark-on-surface"
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      isActive
                        ? "text-office-blue dark:text-dark-primary"
                        : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                    }`}
                  />
                  <span className="truncate">{qf.label}</span>
                </span>
                <span className="flex items-center gap-1.5 shrink-0">
                  {showLockAllOnRow && (
                    <button
                      type="button"
                      onClick={handleLockAllPrivate}
                      title={t("sidebar.lockAllTitle")}
                      className="px-1.5 py-0.5 rounded-xs text-[10px] leading-none font-medium whitespace-nowrap bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-office-blue dark:text-dark-primary hover:border-office-blue dark:hover:border-dark-primary transition-colors"
                    >
                      {t("sidebar.lockAll")}
                    </button>
                  )}
                  <span
                    className={`font-mono text-[11.5px] tabular-nums ${
                      isActive
                        ? "px-1.5 py-0.5 rounded-[5px] bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary leading-none"
                        : "text-light-outline dark:text-dark-outline"
                    }`}
                  >
                    {qf.count}
                  </span>
                </span>
              </div>
            );
          })}
        </div>

        {/* Collapsible Tags Section */}
        {allTags.length > 0 && (
          <div className="flex flex-col gap-1.5 pt-1.5 mt-0.5 border-t border-light-outline-variant/60 dark:border-dark-outline-variant/60">
            <div className="min-h-[26px] flex items-center justify-between gap-1 px-1.5">
              <button
                type="button"
                onClick={() => setTagsSectionOpen((v) => !v)}
                className="flex items-center gap-1.5 text-[12px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors min-w-0"
              >
                {tagsSectionOpen ? (
                  <ChevronDown className="w-3 h-3 shrink-0 text-light-outline dark:text-dark-outline" />
                ) : (
                  <ChevronRight className="w-3 h-3 shrink-0 text-light-outline dark:text-dark-outline" />
                )}
                <Hash className="w-3.5 h-3.5 shrink-0 text-light-outline dark:text-dark-outline" />
                <span>{t("sidebar.tags")}</span>
                <span className="font-mono text-[11px] font-normal tabular-nums text-light-outline dark:text-dark-outline">
                  ({allTags.length})
                </span>
              </button>
              {!tagsSectionOpen && state.activeTag && (
                <button
                  type="button"
                  onClick={() => notesStore.setActiveTag(null)}
                  title={t("sidebar.clearTagFilter", { tag: state.activeTag })}
                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full text-[10px] bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium truncate max-w-[110px]"
                >
                  <span className="truncate">#{state.activeTag}</span>
                  <X className="w-2.5 h-2.5 shrink-0" />
                </button>
              )}
            </div>

            {tagsSectionOpen && (
              <div className="px-1 max-h-[88px] overflow-y-auto flex flex-wrap gap-1">
                {allTags.map(({ tag, count }) => {
                  const isSelected = state.activeTag === tag;
                  return (
                    <button
                      key={tag}
                      type="button"
                      onClick={() =>
                        notesStore.setActiveTag(isSelected ? null : tag)
                      }
                      className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] border transition-colors duration-150 ${
                        isSelected
                          ? "bg-light-secondary-container dark:bg-dark-secondary-container border-office-blue/35 dark:border-dark-primary/40 text-office-blue dark:text-dark-primary font-medium"
                          : "bg-light-surface dark:bg-dark-surface border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue/50 hover:text-light-on-surface dark:hover:text-dark-on-surface"
                      }`}
                    >
                      <span className="truncate max-w-[120px]">#{tag}</span>
                      <span className="font-mono text-[10px] tabular-nums opacity-60">
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Collapsible Folders Section (Flat List Mode only, so users can still filter or drop notes onto folders) */}
        {!isTreeMode && state.quickFilter !== "trash" && (
          <div className="flex flex-col gap-1 pt-1.5 mt-0.5 border-t border-light-outline-variant/60 dark:border-dark-outline-variant/60">
            <div className="min-h-[26px] flex items-center justify-between px-1.5">
              <button
                type="button"
                onClick={() => setListFoldersSectionOpen((v) => !v)}
                className="flex items-center gap-1.5 text-[12px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
              >
                {listFoldersSectionOpen ? (
                  <ChevronDown className="w-3 h-3 text-light-outline dark:text-dark-outline" />
                ) : (
                  <ChevronRight className="w-3 h-3 text-light-outline dark:text-dark-outline" />
                )}
                <span>{t("sidebar.folders")}</span>
              </button>
              <button
                type="button"
                title={t("sidebar.newRootFolder")}
                aria-label={t("sidebar.newRootFolder")}
                onClick={(e) => handleStartAddFolder(null, e)}
                className="w-6 h-6 rounded-[6px] flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/[0.05] dark:hover:bg-white/[0.07] hover:text-office-blue dark:hover:text-dark-primary transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            {listFoldersSectionOpen && (
              <div className="group/tree max-h-[156px] overflow-y-auto flex flex-col gap-0.5">
                {isDraggingNestedFolder && (
                  <div
                    data-drop-root="true"
                    className={`mb-0.5 px-2 py-1 rounded-sm border border-dashed text-[11px] text-center transition-colors ${
                      isRootDropOver
                        ? "border-office-blue dark:border-dark-primary bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium"
                        : "border-light-outline-variant dark:border-dark-outline-variant text-light-outline dark:text-dark-outline"
                    }`}
                  >
                    {t("sidebar.dropToRoot")}
                  </div>
                )}
                {addingFolderParentId === null &&
                  renderInlineCreateFolderForm(0, t("sidebar.newFolderPlaceholder"))}
                {renderListFilterFolders(null, 0, new Set())}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Section Header Bar (36px): Heading + 26px Root Folder Add + Sort Selector + Elevated Tree/List Toggle */}
      <div className="h-[36px] px-2.5 shrink-0 flex items-center justify-between gap-1 text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant border-b border-light-outline-variant/65 dark:border-dark-outline-variant/65">
        <span className="truncate font-semibold tracking-tight min-w-0">
          {isTreeMode ? t("sidebar.treeHeading") : activeListHeading}{" "}
          <span className="font-mono font-normal tabular-nums text-light-outline dark:text-dark-outline">
            ({isTreeMode ? liveNotes.length : visibleNotes.length})
          </span>
        </span>

        <div className="flex items-center gap-1 shrink-0">
          {state.quickFilter === "private" && unlockedCount > 0 && (
            <button
              type="button"
              onClick={handleLockAllPrivate}
              title={t("sidebar.lockAllTitle")}
              className="w-[26px] h-[26px] rounded-[6px] text-office-blue dark:text-dark-primary hover:bg-black/[0.05] dark:hover:bg-white/[0.07] inline-flex items-center justify-center"
            >
              <Lock className="w-3.5 h-3.5" />
            </button>
          )}
          {!isTreeMode && hasSubFilter && (
            <button
              type="button"
              onClick={() => {
                notesStore.setSearchQuery("");
                notesStore.setActiveFolderId(null);
                notesStore.setActiveTag(null);
              }}
              className="text-office-blue dark:text-dark-primary hover:underline text-[11.5px] px-1"
            >
              {t("sidebar.resetFilter")}
            </button>
          )}

          {/* Create Root Folder Button */}
          {state.quickFilter !== "trash" && (
            <button
              type="button"
              title={t("sidebar.newRootFolder")}
              aria-label={t("sidebar.newRootFolder")}
              onClick={(e) => handleStartAddFolder(null, e)}
              className="w-[26px] h-[26px] rounded-[6px] flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-black/[0.05] dark:hover:bg-white/[0.07] hover:text-office-blue dark:hover:text-dark-primary transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
            </button>
          )}

          {/* Compact Sort Selector */}
          {state.quickFilter !== "trash" && (
            <div ref={sortMenuRef} className="relative">
              <button
                type="button"
                onClick={() => setSortMenuOpen((v) => !v)}
                title={t("sidebar.sortTooltip", { label: currentSortLabel })}
                aria-label={t("sidebar.sortTooltip", { label: currentSortLabel })}
                aria-haspopup="menu"
                aria-expanded={sortMenuOpen}
                className="w-[26px] h-[26px] rounded-[6px] inline-flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-black/[0.05] dark:hover:bg-white/[0.07] transition-colors"
              >
                <ArrowUpDown className="w-3.5 h-3.5 shrink-0" />
              </button>

              {sortMenuOpen && (
                <div
                  role="menu"
                  aria-label={t("sidebar.sortMenuAria")}
                  className="absolute right-0 top-full mt-1 z-40 w-32 p-1 rounded-md bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant shadow-[0_8px_24px_rgba(15,23,42,0.14)] dark:shadow-[0_8px_24px_rgba(0,0,0,0.45)] animate-fade-slide"
                >
                  {sortOptions.map((opt) => {
                    const active = state.sortBy === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          notesStore.setSortBy(opt.value);
                          setSortMenuOpen(false);
                        }}
                        className={`w-full px-2 py-1.5 rounded-xs text-left text-[12px] flex items-center justify-between gap-1.5 transition-colors ${
                          active
                            ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium"
                            : "text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container dark:hover:bg-dark-surface-container"
                        }`}
                      >
                        <span>{opt.label}</span>
                        {active && <Check className="w-3 h-3 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Elevated Tree / List View Mode Toggle */}
          <div
            role="group"
            aria-label={t("sidebar.viewToggleAria")}
            className="inline-flex items-center p-[2px] rounded-[6px] bg-black/[0.055] dark:bg-white/[0.07]"
          >
            <button
              type="button"
              onClick={handleSwitchToTreeMode}
              title={t("sidebar.treeView")}
              aria-label={t("sidebar.treeView")}
              aria-pressed={isTreeMode}
              className={`w-[24px] h-[22px] rounded-[4px] flex items-center justify-center transition-all ${
                isTreeMode
                  ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary shadow-[0_1px_2px_rgba(15,23,42,0.10)]"
                  : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
              }`}
            >
              <FolderTree className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={handleSwitchToListMode}
              title={t("sidebar.listView")}
              aria-label={t("sidebar.listView")}
              aria-pressed={!isTreeMode}
              className={`w-[24px] h-[22px] rounded-[4px] flex items-center justify-center transition-all ${
                !isTreeMode
                  ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary shadow-[0_1px_2px_rgba(15,23,42,0.10)]"
                  : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface"
              }`}
            >
              <List className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Contextual One-Click Empty Trash Strip (Desktop Trash Filter) */}
      {state.quickFilter === "trash" && trashedCount > 0 && (
        <div className="shrink-0 px-2.5 py-2 border-b border-light-outline-variant/65 dark:border-dark-outline-variant/65 bg-light-error-container/30 dark:bg-dark-error-container/20 flex items-center justify-between gap-2">
          <span className="text-[11.5px] text-light-on-error-container/85 dark:text-dark-on-error-container/85 truncate tabular-nums">
            {t("sidebar.trashBannerCount", { count: trashedCount })}
          </span>
          <button
            type="button"
            onClick={() => void handleEmptyTrash()}
            title={t("sidebar.emptyTrashTitle")}
            className="h-6 px-2 rounded-[5px] shrink-0 inline-flex items-center gap-1 whitespace-nowrap text-[11.5px] font-medium text-light-error dark:text-dark-error bg-light-surface dark:bg-dark-surface border border-light-error/35 dark:border-dark-error/40 hover:bg-light-error hover:text-white hover:border-light-error dark:hover:bg-dark-error dark:hover:text-white dark:hover:border-dark-error transition-colors"
          >
            <Trash2 className="w-3 h-3 shrink-0" />
            <span>{t("sidebar.emptyTrashBtn")}</span>
          </button>
        </div>
      )}

      {/* Main Single Scrollable Area: Unified File Tree OR Flat Card List */}
      <div
        ref={scrollContainerRef}
        className={`flex-1 min-h-0 overflow-y-auto flex flex-col ${
          isTreeMode ? "group/tree px-1.5 py-2 gap-0.5" : "px-2 py-2 gap-1"
        }`}
      >
        {isTreeMode ? (
          <>
            {isDraggingNestedFolder && (
              <div
                data-drop-root="true"
                className={`mb-1 px-2 py-1.5 rounded-sm border border-dashed text-[11px] text-center transition-colors ${
                  isRootDropOver
                    ? "border-office-blue dark:border-dark-primary bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium"
                    : "border-light-outline-variant dark:border-dark-outline-variant text-light-outline dark:text-dark-outline"
                }`}
              >
                {t("sidebar.dropToRoot")}
              </div>
            )}
            {addingFolderParentId === null &&
              renderInlineCreateFolderForm(0, t("sidebar.newFolderPlaceholder"))}
            {renderUnifiedTreeNodes(null, 0, new Set())}
          </>
        ) : visibleNotes.length === 0 ? (
          <div className="px-3 py-8 text-center text-body-sm text-light-outline dark:text-dark-outline">
            {state.quickFilter === "trash"
              ? t("sidebar.emptyTrash")
              : state.quickFilter === "private"
                ? t("sidebar.emptyPrivate")
                : state.searchQuery.trim()
                  ? t("sidebar.emptySearch")
                  : t("sidebar.emptyNotes")}
          </div>
        ) : (
          visibleNotes.map((note) => {
            const isActive = (activeNoteId ?? state.activeNoteId) === note.id;
            const isLocked = notesStore.isNoteLocked(note);
            const isRenamingThisNote = renamingNoteId === note.id;
            const isDraggable = !note.trashed && !isRenamingThisNote;
            const isDragging =
              activeDrag?.item.kind === "note" && activeDrag.item.id === note.id;
            const snippet = isLocked
              ? t("sidebar.lockedSnippet")
              : extractSnippet(note.content, 56);
            const relTime = formatRelativeTime(
              state.sortBy === "createdAt" ? note.createdAt : note.updatedAt,
              locale
            );
            const listPaneBadge = renderPaneBadge(note.id);
            const hasListStaticRight = Boolean(
              ((note.pinned || note.starred) && !note.trashed) || listPaneBadge
            );

            return (
              <div
                key={note.id}
                role="button"
                tabIndex={0}
                data-middle-click-tab="true"
                {...getDragProps(
                  {
                    kind: "note",
                    id: note.id,
                    title: note.title || t("common.untitledNote"),
                    sourceFolderId: note.folderId,
                    isPrivate: note.isPrivate,
                    isLocked,
                  },
                  !isDraggable
                )}
                onMouseDown={(e) => {
                  if (!isMobile && e.button === 1 && onOpenNoteInNewTab) {
                    e.preventDefault();
                  }
                }}
                onAuxClick={(e) => {
                  if (
                    !isMobile &&
                    e.button === 1 &&
                    !isRenamingThisNote &&
                    onOpenNoteInNewTab
                  ) {
                    e.preventDefault();
                    e.stopPropagation();
                    onOpenNoteInNewTab(note.id);
                  }
                }}
                onClick={(e) => {
                  if (shouldSuppressClick() || isRenamingThisNote) return;
                  if (!isMobile && (e.ctrlKey || e.metaKey) && onOpenNoteInNewTab) {
                    e.preventDefault();
                    onOpenNoteInNewTab(note.id);
                    return;
                  }
                  handleSelectNoteCard(note.id);
                }}
                onContextMenu={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onOpenNoteContextMenu?.(note, {
                    x: e.clientX,
                    y: e.clientY,
                  });
                }}
                onKeyDown={(e) => {
                  if (isRenamingThisNote) return;
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    handleSelectNoteCard(note.id);
                  }
                }}
                className={`group relative flex flex-col gap-1 px-2.5 py-2 rounded cursor-pointer border select-none transition-all duration-150 ${
                  isDragging ? "opacity-45" : ""
                } ${
                  isActive
                    ? "bg-light-surface dark:bg-dark-surface border-office-blue/45 dark:border-dark-primary/45 shadow-[0_1px_2px_rgba(0,0,0,0.03)]"
                    : "bg-transparent border-transparent hover:bg-light-surface-container-high/70 dark:hover:bg-dark-surface-container-high/70"
                }`}
              >
                {/* Card Row 1: Title (or Inline Rename Input) + Right-Aligned Indicators / Overlay Hover Actions */}
                <div className="relative flex items-center gap-1.5 min-w-0">
                  {isRenamingThisNote ? (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleCommitNoteRename(note.id);
                      }}
                      onClick={(e) => e.stopPropagation()}
                      className="flex-1 min-w-0"
                    >
                      <input
                        ref={noteRenameInputRef}
                        type="text"
                        value={noteRenameDraft}
                        onChange={(e) => setNoteRenameDraft(e.target.value)}
                        onBlur={() => handleCommitNoteRename(note.id)}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === "Escape") {
                            e.preventDefault();
                            handleCancelNoteRename();
                          }
                        }}
                        aria-label={t("sidebar.renameNoteAria")}
                        className="w-full h-6 px-1.5 rounded-xs bg-light-surface dark:bg-dark-surface border border-office-blue dark:border-dark-primary text-body-sm font-medium text-light-on-surface dark:text-dark-on-surface focus:outline-none"
                      />
                    </form>
                  ) : (
                    <>
                      <span className="flex-1 flex items-center gap-1 min-w-0">
                        {note.isPrivate &&
                          (isLocked ? (
                            <Lock
                              className="w-3 h-3 shrink-0 text-office-blue dark:text-dark-primary"
                              aria-label={t("sidebar.lockedAria")}
                            />
                          ) : (
                            <LockOpen
                              className="w-3 h-3 shrink-0 text-light-outline dark:text-dark-outline"
                              aria-label={t("sidebar.unlockedPrivateAria")}
                            />
                          ))}
                        <span
                          title={note.title || t("common.untitledNote")}
                          className={`truncate text-body-sm font-medium ${
                            isActive
                              ? "text-office-blue dark:text-dark-primary"
                              : "text-light-on-surface dark:text-dark-on-surface"
                          }`}
                        >
                          {note.title || t("common.untitledNote")}
                        </span>
                      </span>

                      {/* Right-aligned static indicators + split-pane badge (swaps cleanly with hover actions) */}
                      {!isMobile && hasListStaticRight && (
                        <div className="flex items-center gap-1 shrink-0 group-hover:hidden">
                          {note.pinned && !note.trashed && (
                            <Pin
                              className="w-3 h-3 text-office-blue dark:text-dark-primary"
                              fill="currentColor"
                            />
                          )}
                          {note.starred && !note.trashed && (
                            <Star
                              className="w-3 h-3 text-light-warning dark:text-dark-warning"
                              fill="currentColor"
                            />
                          )}
                          {listPaneBadge}
                        </div>
                      )}

                      {/* Hover actions on desktop: frameless flex-aligned buttons; always visible on mobile */}
                      <div
                        className={
                          isMobile
                            ? "flex items-center gap-0.5 shrink-0"
                            : "hidden group-hover:flex items-center gap-0.5 shrink-0"
                        }
                      >
                        {isMobile && note.starred && !note.trashed && (
                          <Star
                            className="w-3 h-3 text-light-warning dark:text-dark-warning shrink-0 mr-0.5"
                            fill="currentColor"
                          />
                        )}
                        {note.trashed || state.quickFilter === "trash" ? (
                          <button
                            type="button"
                            title={t("view.restoreNote")}
                            onClick={(e) => handleRestoreCard(note, e)}
                            className={`${
                              isMobile ? "w-7 h-7" : "w-5 h-5"
                            } rounded-xs flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-office-blue dark:hover:text-dark-primary`}
                          >
                            <RotateCcw className="w-3 h-3" />
                          </button>
                        ) : (
                          <button
                            type="button"
                            title={note.pinned ? t("header.unpin") : t("header.pin")}
                            onClick={(e) => handleTogglePinCard(note, e)}
                            className={`${
                              isMobile ? "w-7 h-7" : "w-5 h-5"
                            } rounded-xs flex items-center justify-center transition-colors ${
                              note.pinned
                                ? "text-office-blue dark:text-dark-primary"
                                : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-office-blue dark:hover:text-dark-primary"
                            }`}
                          >
                            <Pin
                              className="w-3 h-3"
                              fill={note.pinned ? "currentColor" : "none"}
                            />
                          </button>
                        )}
                        <button
                          type="button"
                          title={t("sidebar.moreActions")}
                          aria-label={t("sidebar.moreActions")}
                          onClick={(e) => handleOpenMenuFromButton(note, e)}
                          className={`${
                            isMobile ? "w-7 h-7" : "w-5 h-5"
                          } rounded-xs flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface dark:hover:bg-dark-surface hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors`}
                        >
                          <MoreHorizontal className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </>
                  )}
                </div>

                {/* Card Row 2: 1-line clean snippet (masked when locked) */}
                <p
                  className={`truncate text-[12px] leading-[17px] ${
                    isLocked
                      ? "text-light-outline dark:text-dark-outline italic"
                      : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                  }`}
                >
                  {snippet || t("sidebar.blankNote")}
                </p>

                {/* Card Row 3: Relative Timestamp + Folder cue */}
                <div className="flex items-center justify-between gap-2 text-[11px] text-light-outline dark:text-dark-outline">
                  <span className="font-mono tabular-nums shrink-0">{relTime}</span>
                  {!state.activeFolderId && (
                    <span className="truncate opacity-80">
                      {note.trashed && note.trashedFromPath
                        ? note.trashedFromPath
                        : notesStore.getFolderName(note.folderId)}
                    </span>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Fixed Bottom Action Bar */}
      <div className="p-2.5 border-t border-light-outline-variant dark:border-dark-outline-variant shrink-0 flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onCreateNote()}
          className="flex-1 min-w-0 h-[34px] px-3 rounded-[7px] bg-office-blue hover:bg-light-primary text-white text-label-lg font-medium flex items-center justify-center gap-1.5 whitespace-nowrap shadow-[0_1px_2px_rgba(37,99,235,0.28)] transition-colors duration-150"
        >
          <Plus className="w-4 h-4 shrink-0" />
          <span className="truncate">{t("sidebar.newNoteBtn")}</span>
        </button>
        <button
          type="button"
          onClick={onOpenTemplates}
          title={t("view.newFromTemplate")}
          aria-label={t("view.newFromTemplate")}
          className="h-[34px] px-2.5 shrink-0 rounded-[7px] bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-label-sm text-light-on-surface/85 dark:text-dark-on-surface/85 shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:border-office-blue hover:text-office-blue dark:hover:border-dark-primary dark:hover:text-dark-primary inline-flex items-center justify-center gap-1 whitespace-nowrap transition-colors duration-150"
        >
          <LayoutTemplate className="w-3.5 h-3.5 shrink-0" />
          <span>{t("sidebar.templateBtn")}</span>
        </button>
        <button
          type="button"
          onClick={onImportMarkdown}
          title={t("sidebar.importTitle")}
          aria-label={t("sidebar.importAria")}
          className="w-[34px] h-[34px] shrink-0 rounded-[7px] bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant shadow-[0_1px_2px_rgba(15,23,42,0.04)] hover:border-office-blue hover:text-office-blue dark:hover:border-dark-primary dark:hover:text-dark-primary flex items-center justify-center transition-colors duration-150"
        >
          <FileUp className="w-4 h-4" />
        </button>
      </div>

      {/* Floating Pointer Drag Ghost Portal */}
      {dragGhost}
    </aside>
  );
};
