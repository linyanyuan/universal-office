import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { HostContext, LayoutMode } from "@uoffice/plugin-sdk";
import {
  ArrowUpDown,
  Check,
  ChevronDown,
  ChevronRight,
  Files,
  FileText,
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
import { nt, useNotesI18n } from "../i18n";
import {
  useTreePointerDrag,
  type TreeDragItem,
  type TreeDropTarget,
} from "./useTreePointerDrag";

export interface NotesSidebarProps {
  ctx: HostContext;
  layoutMode?: LayoutMode;
  activeNoteId?: string | null;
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
  onClose?: () => void;
}

const MAX_INDENT_LEVEL = 4;
const BASE_INDENT_PX = 6;
const STEP_INDENT_PX = 12;

function getIndentPx(depth: number): number {
  return BASE_INDENT_PX + Math.min(depth, MAX_INDENT_LEVEL) * STEP_INDENT_PX;
}

function renderIndentGuides(depth: number): React.ReactNode {
  const levels = Math.min(depth, MAX_INDENT_LEVEL);
  if (levels <= 0) return null;
  return Array.from({ length: levels }, (_, i) => (
    <span
      key={i}
      aria-hidden="true"
      style={{ left: `${BASE_INDENT_PX + i * STEP_INDENT_PX + 7}px` }}
      className="absolute top-0 bottom-0 w-px bg-light-outline-variant/65 dark:bg-dark-outline-variant/55 pointer-events-none"
    />
  ));
}

export const NotesSidebar: React.FC<NotesSidebarProps> = ({
  ctx,
  layoutMode = "desktop",
  activeNoteId,
  renamingNoteId = null,
  onFinishRenameNote,
  onOpenNoteContextMenu,
  onCreateNote,
  onOpenTemplates,
  onImportMarkdown,
  onSelectNote,
  onClose,
}) => {
  const isMobile = layoutMode === "mobile";
  const { locale, t } = useNotesI18n(ctx);
  const state = useNotesState();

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

  // Direct and recursive subtree note counts per folder
  const { directFolderNoteCounts, subtreeFolderNoteCounts } = useMemo(() => {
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
    return {
      directFolderNoteCounts: direct,
      subtreeFolderNoteCounts: subtree,
    };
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
    if (state.folders.length <= 1) {
      ctx.ui.toast(nt("toast.keepOneFolder"), "warning");
      return;
    }

    const noteCount =
      subtreeFolderNoteCounts.get(folder.id) ??
      directFolderNoteCounts.get(folder.id) ??
      0;
    const childCount = (childrenByParent.get(folder.id) ?? []).length;
    if (noteCount > 0 || childCount > 0) {
      const details: string[] = [];
      if (childCount > 0) {
        details.push(nt("confirm.deleteFolderSubfolders", { count: childCount }));
      }
      if (noteCount > 0) {
        details.push(nt("confirm.deleteFolderNotes", { count: noteCount }));
      }
      const confirmed = await ctx.ui.confirm({
        title: nt("confirm.deleteFolderTitle"),
        description: nt("confirm.deleteFolderDesc", {
          name: folder.name,
          details: details.join(nt("confirm.listJoiner")),
        }),
        destructive: true,
      });
      if (!confirmed) return;
    }

    notesStore.deleteFolder(folder.id);
    ctx.ui.toast(nt("toast.folderDeleted", { name: folder.name }), "info");
  };

  const handleSelectNoteCard = (noteId: string) => {
    notesStore.setActiveNoteId(noteId);
    onSelectNote?.(noteId);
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
              className={`relative group flex items-center justify-between gap-1 pr-1.5 py-1 rounded-sm cursor-pointer text-body-sm select-none transition-colors duration-150 ${
                isDraggingThisFolder ? "opacity-45" : ""
              } ${
                isDragOver
                  ? "ring-2 ring-inset ring-office-blue dark:ring-dark-primary bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium"
                  : isSelected
                    ? "bg-light-secondary-container/80 dark:bg-dark-secondary-container/80 text-office-blue dark:text-dark-primary font-medium"
                    : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high hover:text-light-on-surface dark:hover:text-dark-on-surface"
              }`}
            >
              {renderIndentGuides(depth)}
              <span className="flex items-center gap-1 min-w-0">
                <span className="w-3.5 h-3.5 flex items-center justify-center shrink-0 text-light-outline dark:text-dark-outline">
                  {hasContent ? (
                    folder.expanded ? (
                      <ChevronDown className="w-3 h-3" />
                    ) : (
                      <ChevronRight className="w-3 h-3" />
                    )
                  ) : null}
                </span>
                {folder.expanded && hasContent ? (
                  <FolderOpen className="w-3.5 h-3.5 shrink-0 opacity-85 mr-0.5" />
                ) : (
                  <Folder className="w-3.5 h-3.5 shrink-0 opacity-80 mr-0.5" />
                )}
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
                      isMobile ? "w-6 h-6" : "w-4 h-4"
                    } rounded-xs flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-office-blue dark:hover:text-dark-primary`}
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    title={t("sidebar.newSubfolder")}
                    aria-label={t("sidebar.newSubfolder")}
                    onClick={(e) => handleStartAddFolder(folder.id, e)}
                    className={`${
                      isMobile ? "w-6 h-6" : "w-4 h-4"
                    } rounded-xs flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-office-blue dark:hover:text-dark-primary`}
                  >
                    <FolderPlus className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    title={t("sidebar.renameFolder")}
                    aria-label={t("sidebar.renameFolder")}
                    onClick={(e) => handleStartRename(folder, e)}
                    className={`${
                      isMobile ? "w-6 h-6" : "w-4 h-4"
                    } rounded-xs flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-office-blue dark:hover:text-dark-primary`}
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                  {state.folders.length > 1 && (
                    <button
                      type="button"
                      title={t("sidebar.deleteFolder")}
                      aria-label={t("sidebar.deleteFolder")}
                      onClick={(e) => void handleDeleteFolder(folder, e)}
                      className={`${
                        isMobile ? "w-6 h-6" : "w-4 h-4"
                      } rounded-xs flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-error dark:hover:text-dark-error`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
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
                const noteIndentPx = getIndentPx(noteDepth);

                return (
                  <div
                    key={note.id}
                    data-drop-folder-id={note.folderId}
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
                    onClick={() => {
                      if (shouldSuppressClick() || isRenamingThisNote) return;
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
                    className={`relative group flex items-center justify-between gap-1 pr-1.5 py-1 rounded-sm cursor-pointer text-body-sm select-none transition-colors duration-150 ${
                      isDraggingThisNote ? "opacity-45" : ""
                    } ${
                      isActive
                        ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary font-medium shadow-[0_1px_2px_rgba(0,0,0,0.03)] ring-1 ring-inset ring-office-blue/35 dark:ring-dark-primary/40"
                        : "text-light-on-surface dark:text-dark-on-surface hover:bg-light-surface-container-high/80 dark:hover:bg-dark-surface-container-high/80"
                    }`}
                  >
                    {renderIndentGuides(noteDepth)}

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
                        <span className="flex items-center gap-1.5 min-w-0">
                          {note.isPrivate ? (
                            isLocked ? (
                              <Lock
                                className="w-3.5 h-3.5 shrink-0 text-office-blue dark:text-dark-primary"
                                aria-label={t("sidebar.lockedAria")}
                              />
                            ) : (
                              <LockOpen
                                className="w-3.5 h-3.5 shrink-0 text-light-outline dark:text-dark-outline"
                                aria-label={t("sidebar.unlockedPrivateAria")}
                              />
                            )
                          ) : (
                            <FileText
                              className={`w-3.5 h-3.5 shrink-0 ${
                                isActive
                                  ? "text-office-blue dark:text-dark-primary"
                                  : "text-light-outline dark:text-dark-outline"
                              }`}
                            />
                          )}
                          <span className="truncate">
                            {note.title || t("common.untitledNote")}
                          </span>
                        </span>

                        {/* Static cues (hidden on hover on desktop when actions appear) */}
                        {!isMobile && (
                          <div className="flex items-center gap-1 shrink-0 group-hover:hidden">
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
                          </div>
                        )}

                        {/* Hover actions on desktop; always visible tappable actions on mobile */}
                        <div
                          className={
                            isMobile
                              ? "flex items-center gap-0.5 shrink-0"
                              : "hidden group-hover:flex items-center gap-0.5 shrink-0"
                          }
                        >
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
                              isMobile ? "w-6 h-6" : "w-4 h-4"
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
                          <button
                            type="button"
                            title={t("sidebar.moreActions")}
                            aria-label={t("sidebar.moreActions")}
                            onClick={(e) => handleOpenMenuFromButton(note, e)}
                            className={`${
                              isMobile ? "w-6 h-6" : "w-4 h-4"
                            } rounded-xs flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface dark:hover:bg-dark-surface hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors`}
                          >
                            <MoreHorizontal className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </>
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
              className={`relative group flex items-center justify-between gap-1 pr-1.5 py-1 rounded-sm cursor-pointer text-body-sm select-none transition-colors duration-150 ${
                isDraggingThisFolder ? "opacity-45" : ""
              } ${
                isDragOver
                  ? "ring-2 ring-inset ring-office-blue dark:ring-dark-primary bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium"
                  : isSelected
                    ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium"
                    : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high hover:text-light-on-surface dark:hover:text-dark-on-surface"
              }`}
            >
              {renderIndentGuides(depth)}
              <span className="flex items-center gap-1 min-w-0">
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
                    className="w-3.5 h-3.5 rounded-xs flex items-center justify-center shrink-0 text-light-outline dark:text-dark-outline hover:text-light-on-surface dark:hover:text-dark-on-surface"
                  >
                    {folder.expanded ? (
                      <ChevronDown className="w-3 h-3" />
                    ) : (
                      <ChevronRight className="w-3 h-3" />
                    )}
                  </button>
                ) : (
                  <span className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                )}
                <Folder className="w-3.5 h-3.5 shrink-0 opacity-80 mr-0.5" />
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
                      isMobile ? "w-6 h-6" : "w-4 h-4"
                    } rounded-xs flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-office-blue dark:hover:text-dark-primary`}
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    title={t("sidebar.newSubfolder")}
                    aria-label={t("sidebar.newSubfolder")}
                    onClick={(e) => handleStartAddFolder(folder.id, e)}
                    className={`${
                      isMobile ? "w-6 h-6" : "w-4 h-4"
                    } rounded-xs flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-office-blue dark:hover:text-dark-primary`}
                  >
                    <FolderPlus className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    title={t("sidebar.renameFolder")}
                    aria-label={t("sidebar.renameFolder")}
                    onClick={(e) => handleStartRename(folder, e)}
                    className={`${
                      isMobile ? "w-6 h-6" : "w-4 h-4"
                    } rounded-xs flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-office-blue dark:hover:text-dark-primary`}
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                  {state.folders.length > 1 && (
                    <button
                      type="button"
                      title={t("sidebar.deleteFolder")}
                      aria-label={t("sidebar.deleteFolder")}
                      onClick={(e) => void handleDeleteFolder(folder, e)}
                      className={`${
                        isMobile ? "w-6 h-6" : "w-4 h-4"
                      } rounded-xs flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-error dark:hover:text-dark-error`}
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  )}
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
      className={
        isMobile
          ? "fixed inset-y-0 left-0 z-30 w-[min(84vw,300px)] h-full flex flex-col overflow-hidden border-r border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low shadow-xl"
          : "w-[240px] shrink-0 h-full flex flex-col overflow-hidden border-r border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low"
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

      {/* Top Search Box */}
      <div className="p-2 border-b border-light-outline-variant dark:border-dark-outline-variant shrink-0">
        <div className="relative flex items-center">
          <Search className="w-3.5 h-3.5 absolute left-2.5 text-light-outline dark:text-dark-outline pointer-events-none" />
          <input
            type="text"
            value={state.searchQuery}
            onChange={(e) => notesStore.setSearchQuery(e.target.value)}
            placeholder={t("sidebar.searchPlaceholder")}
            aria-label={t("sidebar.searchAria")}
            className="w-full h-8 pl-8 pr-7 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-body-sm text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none focus:border-office-blue dark:focus:border-dark-primary transition-colors duration-150"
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
      </div>

      {/* Compact Top Navigation: Quick Filters + Collapsible Tags (+ Collapsible Folders in Flat List Mode) */}
      <div className="shrink-0 border-b border-light-outline-variant dark:border-dark-outline-variant px-2 py-1.5 flex flex-col gap-1.5">
        {/* Quick Filters */}
        <div className="flex flex-col gap-0.5">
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
                className={`w-full flex items-center justify-between gap-1.5 px-2 py-1 rounded-sm text-body-sm cursor-pointer transition-colors duration-150 ${
                  isActive
                    ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-medium"
                    : "text-light-on-surface-variant dark:text-dark-on-surface-variant hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high hover:text-light-on-surface dark:hover:text-dark-on-surface"
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Icon className="w-3.5 h-3.5 shrink-0" />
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
                  <span className="font-mono text-[11px] tabular-nums opacity-75">
                    {qf.count}
                  </span>
                </span>
              </div>
            );
          })}
        </div>

        {/* Collapsible Tags Section */}
        {allTags.length > 0 && (
          <div className="flex flex-col gap-1 pt-0.5 border-t border-light-outline-variant/50 dark:border-dark-outline-variant/50">
            <div className="flex items-center justify-between gap-1 px-1">
              <button
                type="button"
                onClick={() => setTagsSectionOpen((v) => !v)}
                className="flex items-center gap-1 text-[11px] font-medium text-light-outline dark:text-dark-outline hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors min-w-0"
              >
                {tagsSectionOpen ? (
                  <ChevronDown className="w-3 h-3 shrink-0" />
                ) : (
                  <ChevronRight className="w-3 h-3 shrink-0" />
                )}
                <Hash className="w-3 h-3 shrink-0" />
                <span>{t("sidebar.tags")}</span>
                <span className="font-mono text-[10px] tabular-nums opacity-75">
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
          <div className="flex flex-col gap-1 pt-0.5 border-t border-light-outline-variant/50 dark:border-dark-outline-variant/50">
            <div className="flex items-center justify-between px-1">
              <button
                type="button"
                onClick={() => setListFoldersSectionOpen((v) => !v)}
                className="flex items-center gap-1 text-[11px] font-medium text-light-outline dark:text-dark-outline hover:text-light-on-surface dark:hover:text-dark-on-surface transition-colors"
              >
                {listFoldersSectionOpen ? (
                  <ChevronDown className="w-3 h-3" />
                ) : (
                  <ChevronRight className="w-3 h-3" />
                )}
                <span>{t("sidebar.folders")}</span>
              </button>
              <button
                type="button"
                title={t("sidebar.newRootFolder")}
                aria-label={t("sidebar.newRootFolder")}
                onClick={(e) => handleStartAddFolder(null, e)}
                className="w-5 h-5 rounded-xs flex items-center justify-center text-light-outline dark:text-dark-outline hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high hover:text-office-blue dark:hover:text-dark-primary transition-colors"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>

            {listFoldersSectionOpen && (
              <div className="max-h-[144px] overflow-y-auto flex flex-col gap-0.5">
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

      {/* Section Header Bar: Heading + Root Folder Add + Sort Selector + Tree/List View Toggle */}
      <div className="px-2 py-1.5 shrink-0 flex items-center justify-between gap-1 text-[11px] text-light-outline dark:text-dark-outline border-b border-light-outline-variant/60 dark:border-dark-outline-variant/60">
        <span className="truncate font-medium min-w-0">
          {isTreeMode ? t("sidebar.treeHeading") : activeListHeading}{" "}
          <span className="font-mono tabular-nums">
            ({isTreeMode ? liveNotes.length : visibleNotes.length})
          </span>
        </span>

        <div className="flex items-center gap-1 shrink-0">
          {state.quickFilter === "trash" && trashedCount > 0 && (
            <button
              type="button"
              onClick={() => void handleEmptyTrash()}
              title={t("sidebar.emptyTrashTitle")}
              className="px-1.5 py-0.5 rounded-xs text-[10px] leading-none font-medium text-light-error dark:text-dark-error bg-light-error-container/50 dark:bg-dark-error-container/35 hover:bg-light-error hover:text-white dark:hover:bg-dark-error dark:hover:text-white transition-colors"
            >
              {t("sidebar.emptyTrashBtn")}
            </button>
          )}
          {state.quickFilter === "private" && unlockedCount > 0 && (
            <button
              type="button"
              onClick={handleLockAllPrivate}
              title={t("sidebar.lockAllTitle")}
              className="text-office-blue dark:text-dark-primary hover:underline inline-flex items-center gap-0.5"
            >
              <Lock className="w-2.5 h-2.5" />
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
              className="text-office-blue dark:text-dark-primary hover:underline"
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
              className="w-5 h-5 rounded-xs flex items-center justify-center text-light-outline dark:text-dark-outline hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high hover:text-office-blue dark:hover:text-dark-primary transition-colors"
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
                className="w-5 h-5 rounded-xs inline-flex items-center justify-center text-light-outline dark:text-dark-outline hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high transition-colors"
              >
                <ArrowUpDown className="w-3 h-3 shrink-0" />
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
                        className={`w-full px-2 py-1 rounded-xs text-left text-[12px] flex items-center justify-between gap-1.5 transition-colors ${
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

          {/* Compact Tree / List View Mode Toggle */}
          <div
            role="group"
            aria-label={t("sidebar.viewToggleAria")}
            className="inline-flex items-center p-0.5 rounded-xs bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant/70 dark:border-dark-outline-variant"
          >
            <button
              type="button"
              onClick={handleSwitchToTreeMode}
              title={t("sidebar.treeView")}
              aria-label={t("sidebar.treeView")}
              aria-pressed={isTreeMode}
              className={`w-5 h-4 rounded-[2px] flex items-center justify-center transition-colors ${
                isTreeMode
                  ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary shadow-[0_1px_1px_rgba(0,0,0,0.06)]"
                  : "text-light-outline dark:text-dark-outline hover:text-light-on-surface dark:hover:text-dark-on-surface"
              }`}
            >
              <FolderTree className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={handleSwitchToListMode}
              title={t("sidebar.listView")}
              aria-label={t("sidebar.listView")}
              aria-pressed={!isTreeMode}
              className={`w-5 h-4 rounded-[2px] flex items-center justify-center transition-colors ${
                !isTreeMode
                  ? "bg-light-surface dark:bg-dark-surface text-office-blue dark:text-dark-primary shadow-[0_1px_1px_rgba(0,0,0,0.06)]"
                  : "text-light-outline dark:text-dark-outline hover:text-light-on-surface dark:hover:text-dark-on-surface"
              }`}
            >
              <List className="w-3 h-3" />
            </button>
          </div>
        </div>
      </div>

      {/* Main Single Scrollable Area: Unified File Tree OR Flat Card List */}
      <div
        ref={scrollContainerRef}
        className={`flex-1 min-h-0 overflow-y-auto flex flex-col ${
          isTreeMode ? "px-1.5 py-1.5 gap-0.5" : "px-2 py-1.5 gap-1"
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

            return (
              <div
                key={note.id}
                role="button"
                tabIndex={0}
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
                onClick={() => {
                  if (shouldSuppressClick() || isRenamingThisNote) return;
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
                {/* Card Row 1: Title (or Inline Rename Input) + Indicators / Hover Actions */}
                <div className="flex items-center justify-between gap-1.5 min-w-0">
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
                      <span className="flex items-center gap-1 min-w-0">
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
                          className={`truncate text-body-sm font-medium ${
                            isActive
                              ? "text-office-blue dark:text-dark-primary"
                              : "text-light-on-surface dark:text-dark-on-surface"
                          }`}
                        >
                          {note.title || t("common.untitledNote")}
                        </span>
                      </span>

                      {/* Subtle static indicators (hidden on hover on desktop when actions appear) */}
                      {!isMobile && (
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
                        </div>
                      )}

                      {/* Subtle hover actions on desktop; always visible tappable actions on mobile */}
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
                      {notesStore.getFolderName(note.folderId)}
                    </span>
                  )}
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Fixed Bottom Action Bar */}
      <div className="p-2 border-t border-light-outline-variant dark:border-dark-outline-variant shrink-0 flex items-center gap-1.5">
        <button
          type="button"
          onClick={() => onCreateNote()}
          className="flex-1 min-w-0 h-8 px-2.5 rounded-sm bg-office-blue hover:bg-light-primary text-white text-label-lg font-medium flex items-center justify-center gap-1 whitespace-nowrap transition-colors duration-150"
        >
          <Plus className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">{t("sidebar.newNoteBtn")}</span>
        </button>
        <button
          type="button"
          onClick={onOpenTemplates}
          title={t("view.newFromTemplate")}
          aria-label={t("view.newFromTemplate")}
          className="h-8 px-2 shrink-0 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-label-sm text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue hover:text-office-blue dark:hover:border-dark-primary dark:hover:text-dark-primary inline-flex items-center justify-center gap-1 whitespace-nowrap transition-colors duration-150"
        >
          <LayoutTemplate className="w-3.5 h-3.5 shrink-0" />
          <span>{t("sidebar.templateBtn")}</span>
        </button>
        <button
          type="button"
          onClick={onImportMarkdown}
          title={t("sidebar.importTitle")}
          aria-label={t("sidebar.importAria")}
          className="w-8 h-8 shrink-0 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue hover:text-office-blue dark:hover:border-dark-primary dark:hover:text-dark-primary flex items-center justify-center transition-colors duration-150"
        >
          <FileUp className="w-4 h-4" />
        </button>
      </div>

      {/* Floating Pointer Drag Ghost Portal */}
      {dragGhost}
    </aside>
  );
};
