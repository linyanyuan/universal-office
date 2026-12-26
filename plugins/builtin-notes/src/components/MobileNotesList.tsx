import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { HostContext } from "@uoffice/plugin-sdk";
import {
  ArrowUpDown,
  Check,
  ChevronDown,
  FileText,
  FileUp,
  Folder,
  FolderInput,
  FolderOpen,
  FolderPlus,
  LayoutGrid,
  LayoutTemplate,
  List,
  Lock,
  LockOpen,
  Maximize2,
  MoreHorizontal,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  SquarePen,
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
} from "../store";
import { extractSnippet, formatRelativeTime } from "../markdownUtils";
import { nt, useNotesI18n } from "../i18n";

export interface MobileNotesListProps {
  ctx: HostContext;
  renamingNoteId?: string | null;
  onFinishRenameNote?: () => void;
  onOpenNote: (noteId: string) => void;
  onCreateNote: (folderId?: string) => void;
  onCreatePrivateNote: () => void;
  onQuickSaveNote?: (rawText: string, folderId?: string) => void;
  onExpandQuickCapture?: (rawText: string, folderId?: string) => void;
  onTogglePinNote?: (note: NoteRecord) => void;
  onMoveNoteToFolder?: (note: NoteRecord, folderId: string) => void;
  onTrashNote?: (note: NoteRecord) => void;
  onRestoreNote?: (note: NoteRecord) => void;
  onDeleteNotePermanently?: (note: NoteRecord) => void;
  onOpenTemplates?: () => void;
  onImportMarkdown?: () => void;
  onRegisterMobileBackCloser?: (closer: (() => boolean) | null) => void;
  onOpenNoteContextMenu: (
    note: NoteRecord,
    position: { x: number; y: number }
  ) => void;
}

const SORT_ORDER: NoteSortBy[] = ["updatedAt", "createdAt", "title"];
const MD_IMAGE_GLOBAL_RE =
  /!\[[^\]]*\]\((?:<([^>\n]+)>|((?:[^()\s]|\([^()\s]*\))+))(?:\s+["'][^"']*["'])?\)/g;

function isSafeThumbnailUrl(url: string): boolean {
  const lower = url.toLowerCase();
  if (lower.startsWith("data:image/")) {
    return !lower.startsWith("data:image/svg+xml");
  }
  return (
    lower.startsWith("http://") ||
    lower.startsWith("https://") ||
    lower.startsWith("uplugin://") ||
    lower.startsWith("blob:")
  );
}

function extractSafeThumbnailUrl(markdown: string, isLocked: boolean): string | null {
  if (isLocked || !markdown) return null;
  for (const match of markdown.matchAll(MD_IMAGE_GLOBAL_RE)) {
    const raw = (match[1] ?? match[2] ?? "").trim();
    if (!raw) continue;
    if (isSafeThumbnailUrl(raw)) {
      return raw;
    }
  }
  return null;
}

interface SwipeableNoteRowProps {
  noteId: string;
  disabled?: boolean;
  isOpen: boolean;
  actionWidth: number;
  actions: React.ReactNode;
  onOpenChange: (nextOpenId: string | null) => void;
  onRowClick: () => void;
  children: React.ReactNode;
}

const SwipeableNoteRow: React.FC<SwipeableNoteRowProps> = ({
  noteId,
  disabled = false,
  isOpen,
  actionWidth,
  actions,
  onOpenChange,
  onRowClick,
  children,
}) => {
  const [dragOffset, setDragOffset] = useState<number | null>(null);
  const gestureRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    startOffset: number;
    axis: "undecided" | "horizontal" | "vertical";
  } | null>(null);
  const suppressClickUntilRef = useRef(0);

  const offset = dragOffset !== null ? dragOffset : isOpen ? -actionWidth : 0;
  const isRevealed = isOpen || offset < -1;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("button, input, textarea, a")) return;
    gestureRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startOffset: isOpen ? -actionWidth : 0,
      axis: "undecided",
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;

    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;

    if (g.axis === "undecided") {
      if (Math.hypot(dx, dy) < 8) return;
      if (Math.abs(dy) > Math.abs(dx) * 0.85) {
        g.axis = "vertical";
        return;
      }
      // Don't start swiping right when already closed
      if (!isOpen && dx > 0) {
        g.axis = "vertical";
        return;
      }
      g.axis = "horizontal";
      onOpenChange(noteId);
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // Ignore pointer capture errors on synthetic events
      }
    }

    if (g.axis !== "horizontal") return;
    const raw = g.startOffset + dx;
    let clamped = raw;
    if (clamped > 0) clamped = 0;
    if (clamped < -actionWidth) {
      const overshoot = -actionWidth - clamped;
      clamped = -actionWidth - Math.min(20, overshoot * 0.25);
    }
    setDragOffset(clamped);
  };

  const finishGesture = (e: React.PointerEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    if (!g || g.pointerId !== e.pointerId) return;
    gestureRef.current = null;

    if (g.axis !== "horizontal") {
      setDragOffset(null);
      return;
    }

    suppressClickUntilRef.current = Date.now() + 260;
    const dx = e.clientX - g.startX;
    const finalOffset = dragOffset ?? (isOpen ? -actionWidth : 0);
    const shouldOpen = isOpen
      ? finalOffset < -actionWidth * 0.6 && dx <= 36
      : finalOffset < -actionWidth * 0.35 || dx < -36;
    setDragOffset(null);
    onOpenChange(shouldOpen ? noteId : null);
  };

  const handleRowClick = () => {
    if (Date.now() < suppressClickUntilRef.current) return;
    if (isOpen) {
      onOpenChange(null);
      return;
    }
    onRowClick();
  };

  return (
    <div role="listitem" className="relative overflow-hidden">
      {/* Revealed Right-Side Action Tray */}
      <div
        aria-hidden={!isRevealed}
        style={{ width: `${actionWidth}px` }}
        className={`absolute inset-y-0 right-0 flex items-stretch ${
          isRevealed ? "visible pointer-events-auto" : "invisible pointer-events-none"
        }`}
      >
        {actions}
      </div>

      {/* Sliding Foreground Content */}
      <div
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishGesture}
        onPointerCancel={finishGesture}
        onClick={handleRowClick}
        style={{
          transform: `translate3d(${offset}px, 0, 0)`,
          touchAction: "pan-y",
          transition:
            dragOffset !== null
              ? "none"
              : "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}
        className="relative z-[1] bg-[var(--uo-mobile-surface)] will-change-transform"
      >
        {children}
      </div>
    </div>
  );
};

export const MobileNotesList: React.FC<MobileNotesListProps> = ({
  ctx,
  renamingNoteId = null,
  onFinishRenameNote,
  onOpenNote,
  onCreateNote,
  onCreatePrivateNote,
  onQuickSaveNote,
  onExpandQuickCapture,
  onTogglePinNote,
  onMoveNoteToFolder,
  onTrashNote,
  onRestoreNote,
  onDeleteNotePermanently,
  onOpenTemplates,
  onImportMarkdown,
  onRegisterMobileBackCloser,
  onOpenNoteContextMenu,
}) => {
  const { locale, t } = useNotesI18n(ctx);
  const state = useNotesState();

  const [viewMode, setViewMode] = useState<"list" | "gallery">("list");
  const [searchOpen, setSearchOpen] = useState(false);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const [failedThumbIds, setFailedThumbIds] = useState<Record<string, true>>({});

  const [renameDraft, setRenameDraft] = useState("");
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const renameCancelledRef = useRef(false);

  const [folderManagerOpen, setFolderManagerOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [creatingSubfolderParentId, setCreatingSubfolderParentId] = useState<string | null>(
    null
  );
  const [subfolderNameDraft, setSubfolderNameDraft] = useState("");
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [folderRenameDraft, setFolderRenameDraft] = useState("");
  const folderRenameInputRef = useRef<HTMLInputElement | null>(null);
  const folderRenameCancelledRef = useRef(false);

  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [quickCaptureText, setQuickCaptureText] = useState("");
  const quickCaptureRef = useRef<HTMLTextAreaElement | null>(null);

  const [swipedNoteId, setSwipedNoteId] = useState<string | null>(null);
  const [movingNoteId, setMovingNoteId] = useState<string | null>(null);
  const [moveNewFolderName, setMoveNewFolderName] = useState("");

  const movingNote = useMemo(
    () =>
      movingNoteId
        ? state.notes.find((n) => n.id === movingNoteId && !n.trashed) ?? null
        : null,
    [movingNoteId, state.notes]
  );

  const hasSearchQuery = Boolean(state.searchQuery.trim());
  const isSearchVisible = searchOpen || hasSearchQuery;

  // Reset open swipe row when filter/folder/tag/view mode changes
  useEffect(() => {
    setSwipedNoteId(null);
  }, [state.quickFilter, state.activeFolderId, state.activeTag, viewMode]);

  useEffect(() => {
    if (!movingNote) {
      setMoveNewFolderName("");
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        e.stopPropagation();
        setMovingNoteId(null);
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [movingNote]);

  useEffect(() => {
    if (!onRegisterMobileBackCloser) return;
    if (
      !movingNote &&
      !folderManagerOpen &&
      !renamingNoteId &&
      !quickCaptureOpen &&
      !swipedNoteId &&
      !isSearchVisible
    ) {
      onRegisterMobileBackCloser(null);
      return;
    }
    onRegisterMobileBackCloser(() => {
      if (movingNote) {
        setMovingNoteId(null);
        return true;
      }
      if (folderManagerOpen) {
        if (renamingFolderId) {
          folderRenameCancelledRef.current = true;
          setRenamingFolderId(null);
          setFolderRenameDraft("");
          return true;
        }
        if (creatingSubfolderParentId) {
          setCreatingSubfolderParentId(null);
          setSubfolderNameDraft("");
          return true;
        }
        setFolderManagerOpen(false);
        return true;
      }
      if (renamingNoteId) {
        renameCancelledRef.current = true;
        onFinishRenameNote?.();
        return true;
      }
      if (quickCaptureOpen) {
        setQuickCaptureOpen(false);
        setQuickCaptureText("");
        return true;
      }
      if (swipedNoteId) {
        setSwipedNoteId(null);
        return true;
      }
      if (isSearchVisible) {
        if (state.searchQuery) {
          notesStore.setSearchQuery("");
        }
        setSearchOpen(false);
        return true;
      }
      return false;
    });
    return () => onRegisterMobileBackCloser(null);
  }, [
    onRegisterMobileBackCloser,
    movingNote,
    folderManagerOpen,
    renamingFolderId,
    creatingSubfolderParentId,
    renamingNoteId,
    onFinishRenameNote,
    quickCaptureOpen,
    swipedNoteId,
    isSearchVisible,
    state.searchQuery,
  ]);

  useEffect(() => {
    if (!folderManagerOpen) {
      setNewFolderName("");
      setCreatingSubfolderParentId(null);
      setSubfolderNameDraft("");
      setRenamingFolderId(null);
      setFolderRenameDraft("");
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && !e.defaultPrevented) {
        e.preventDefault();
        e.stopPropagation();
        if (renamingFolderId) {
          folderRenameCancelledRef.current = true;
          setRenamingFolderId(null);
          setFolderRenameDraft("");
        } else if (creatingSubfolderParentId) {
          setCreatingSubfolderParentId(null);
          setSubfolderNameDraft("");
        } else {
          setFolderManagerOpen(false);
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [folderManagerOpen, renamingFolderId, creatingSubfolderParentId]);

  // Close portals & transient mobile states when plugin becomes inactive in keep-alive host
  useEffect(() => {
    const sub = ctx.events.on("host:active-view-changed", (payload) => {
      const p = payload as
        | { activeView?: string; activePluginId?: string | null }
        | undefined;
      if (p?.activeView !== "plugin" || p?.activePluginId !== ctx.pluginId) {
        setFolderManagerOpen(false);
        setMovingNoteId(null);
        setQuickCaptureOpen(false);
        setSwipedNoteId(null);
      }
    });
    return () => sub.dispose();
  }, [ctx]);

  useEffect(() => {
    if (!renamingNoteId) {
      setRenameDraft("");
      return;
    }
    const target = state.notes.find((n) => n.id === renamingNoteId);
    if (!target) {
      onFinishRenameNote?.();
      return;
    }
    renameCancelledRef.current = false;
    setRenameDraft(target.title);
    requestAnimationFrame(() => {
      renameInputRef.current?.focus();
      renameInputRef.current?.select();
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

  const folderNoteCounts = useMemo(() => {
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
      for (const child of childrenByParent.get(folderId) ?? []) {
        total += compute(child.id, stack);
      }
      stack.delete(folderId);
      subtree.set(folderId, total);
      return total;
    };

    for (const folder of state.folders) {
      compute(folder.id, new Set());
    }
    return subtree;
  }, [liveNotes, state.folders, childrenByParent]);

  const orderedFolders = useMemo(() => {
    const result: Array<{ folder: FolderRecord; depth: number }> = [];
    const visited = new Set<string>();
    const walk = (parentId: string | null, depth: number) => {
      for (const folder of childrenByParent.get(parentId) ?? []) {
        if (visited.has(folder.id)) continue;
        visited.add(folder.id);
        result.push({ folder, depth: Math.min(depth, 4) });
        walk(folder.id, depth + 1);
      }
    };
    walk(null, 0);
    for (const folder of state.folders) {
      if (!visited.has(folder.id)) {
        result.push({ folder, depth: 0 });
      }
    }
    return result;
  }, [childrenByParent, state.folders]);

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

  const notePreviews = useMemo(() => {
    const map = new Map<string, { excerpt: string; thumbUrl: string | null }>();
    for (const note of visibleNotes) {
      const isLocked = notesStore.isNoteLocked(note);
      const excerpt = isLocked
        ? t("mobile.lockedExcerpt")
        : extractSnippet(note.content, 110) || t("sidebar.blankNote");
      const thumbUrl = extractSafeThumbnailUrl(note.content, isLocked);
      map.set(note.id, { excerpt, thumbUrl });
    }
    return map;
  }, [visibleNotes, state.unlockedNoteIds, t]);

  // Split visible notes into pinned vs regular when not in Trash
  const { pinnedNotes, regularNotes } = useMemo(() => {
    if (state.quickFilter === "trash") {
      return { pinnedNotes: [] as NoteRecord[], regularNotes: visibleNotes };
    }
    const pinned: NoteRecord[] = [];
    const regular: NoteRecord[] = [];
    for (const note of visibleNotes) {
      if (note.pinned) pinned.push(note);
      else regular.push(note);
    }
    return { pinnedNotes: pinned, regularNotes: regular };
  }, [visibleNotes, state.quickFilter]);

  // Bear 2-style relative time grouping for regularNotes in list mode
  const groupedRegularNotes = useMemo(() => {
    if (regularNotes.length === 0) return [] as Array<{ key: string; label: string; notes: NoteRecord[] }>;

    if (state.sortBy === "title" || state.quickFilter === "trash") {
      return [
        {
          key: "all",
          label:
            pinnedNotes.length === 0
              ? ""
              : state.quickFilter === "trash"
                ? t("mobile.tabTrash")
                : t("mobile.otherNotesSection"),
          notes: regularNotes,
        },
      ];
    }

    const now = new Date();
    const startOfToday = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate()
    ).getTime();
    const startOfLast7Days = startOfToday - 7 * 86_400_000;

    const today: NoteRecord[] = [];
    const last7Days: NoteRecord[] = [];
    const earlier: NoteRecord[] = [];

    for (const note of regularNotes) {
      const ts = state.sortBy === "createdAt" ? note.createdAt : note.updatedAt;
      if (ts >= startOfToday) {
        today.push(note);
      } else if (ts >= startOfLast7Days) {
        last7Days.push(note);
      } else {
        earlier.push(note);
      }
    }

    const groups: Array<{ key: string; label: string; notes: NoteRecord[] }> = [];
    if (today.length > 0) {
      groups.push({ key: "today", label: t("mobile.groupToday"), notes: today });
    }
    if (last7Days.length > 0) {
      groups.push({
        key: "last7Days",
        label: t("mobile.groupLast7Days"),
        notes: last7Days,
      });
    }
    if (earlier.length > 0) {
      groups.push({ key: "earlier", label: t("mobile.groupEarlier"), notes: earlier });
    }
    return groups;
  }, [regularNotes, pinnedNotes.length, state.sortBy, state.quickFilter, t]);

  // Balanced 2-column masonry split for gallery mode
  const masonryColumns = useMemo(() => {
    const left: NoteRecord[] = [];
    const right: NoteRecord[] = [];
    visibleNotes.forEach((note, idx) => {
      if (idx % 2 === 0) left.push(note);
      else right.push(note);
    });
    return { left, right };
  }, [visibleNotes]);

  const primaryTabs = useMemo(
    () => [
      {
        id: "all" as const,
        label: t("mobile.tabAll"),
        count: liveNotes.length,
        active: state.quickFilter === "all" && !state.activeTag,
        onSelect: () => {
          notesStore.setQuickFilter("all");
        },
      },
      {
        id: "starred" as const,
        label: t("mobile.tabStarred"),
        count: starredCount,
        active: state.quickFilter === "starred",
        onSelect: () => notesStore.setQuickFilter("starred"),
      },
      {
        id: "private" as const,
        label: t("mobile.tabPrivate"),
        count: privateCount,
        active: state.quickFilter === "private",
        onSelect: () => notesStore.setQuickFilter("private"),
      },
      {
        id: "trash" as const,
        label: t("mobile.tabTrash"),
        count: trashedCount,
        active: state.quickFilter === "trash",
        onSelect: () => notesStore.setQuickFilter("trash"),
      },
    ],
    [
      liveNotes.length,
      privateCount,
      starredCount,
      state.activeTag,
      state.quickFilter,
      t,
      trashedCount,
    ]
  );

  const headerScopeLabel = useMemo(() => {
    if (state.activeTag) return `#${state.activeTag}`;
    if (state.quickFilter === "starred") return t("sidebar.filterStarred");
    if (state.quickFilter === "private") return t("sidebar.filterPrivate");
    if (state.quickFilter === "trash") return t("sidebar.filterTrash");
    if (state.activeFolderId) {
      const folder = state.folders.find((f) => f.id === state.activeFolderId);
      if (folder?.name) return folder.name;
    }
    return t("mobile.allNotesScope");
  }, [state.activeFolderId, state.activeTag, state.folders, state.quickFilter, t]);

  const sortLabel =
    state.sortBy === "createdAt"
      ? t("sidebar.sortCreatedAt")
      : state.sortBy === "title"
        ? t("sidebar.sortTitle")
        : t("sidebar.sortUpdatedAt");

  const handleCycleSort = () => {
    const idx = SORT_ORDER.indexOf(state.sortBy);
    const next = SORT_ORDER[(idx + 1) % SORT_ORDER.length];
    notesStore.setSortBy(next);
  };

  const handleToggleSearch = () => {
    if (isSearchVisible) {
      if (state.searchQuery) {
        notesStore.setSearchQuery("");
      }
      setSearchOpen(false);
    } else {
      setSearchOpen(true);
      requestAnimationFrame(() => {
        searchInputRef.current?.focus();
      });
    }
  };

  const handleCommitRename = (noteId: string) => {
    if (renameCancelledRef.current) {
      renameCancelledRef.current = false;
      return;
    }
    const trimmed = renameDraft.trim();
    if (trimmed) {
      notesStore.updateNote(noteId, { title: trimmed });
    }
    onFinishRenameNote?.();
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

  const handleLockAllPrivate = () => {
    notesStore.lockAllPrivateNotes();
    ctx.ui.toast(nt("toast.lockedAllPrivate"), "info");
  };

  const handleCreateAction = () => {
    setSwipedNoteId(null);
    if (state.quickFilter === "private") {
      onCreatePrivateNote();
      return;
    }
    onCreateNote(state.activeFolderId ?? undefined);
  };

  const handleOpenQuickCapture = () => {
    setSwipedNoteId(null);
    if (state.quickFilter === "private") {
      onCreatePrivateNote();
      return;
    }
    setQuickCaptureOpen(true);
    requestAnimationFrame(() => {
      quickCaptureRef.current?.focus();
    });
  };

  const handleCloseQuickCapture = () => {
    setQuickCaptureOpen(false);
    setQuickCaptureText("");
  };

  const handleSubmitQuickCapture = () => {
    const trimmed = quickCaptureText.trim();
    if (!trimmed) return;
    if (onQuickSaveNote) {
      onQuickSaveNote(trimmed, state.activeFolderId ?? undefined);
    } else {
      onCreateNote(state.activeFolderId ?? undefined);
    }
    setQuickCaptureText("");
    setQuickCaptureOpen(false);
  };

  const handleExpandQuickCaptureAction = () => {
    const draftText = quickCaptureText;
    setQuickCaptureText("");
    setQuickCaptureOpen(false);
    if (onExpandQuickCapture) {
      onExpandQuickCapture(draftText, state.activeFolderId ?? undefined);
    } else {
      onCreateNote(state.activeFolderId ?? undefined);
    }
  };

  const handleCreateAndMoveFolder = (e: React.FormEvent) => {
    e.preventDefault();
    if (!movingNote) return;
    const trimmed = moveNewFolderName.trim();
    if (!trimmed) return;
    const created = notesStore.createFolder(trimmed, null);
    setMoveNewFolderName("");
    if (onMoveNoteToFolder) {
      onMoveNoteToFolder(movingNote, created.id);
    } else {
      notesStore.moveNoteToFolder(movingNote.id, created.id);
    }
    setMovingNoteId(null);
  };

  const handleCreateFolderSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = newFolderName.trim();
    if (!trimmed) return;
    const created = notesStore.createFolder(trimmed, null);
    setNewFolderName("");
    ctx.ui.toast(nt("toast.folderCreated", { name: created.name }), "success");
  };

  const handleCreateSubfolderSubmit = (parentId: string, e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = subfolderNameDraft.trim();
    if (!trimmed) return;
    const created = notesStore.createFolder(trimmed, parentId);
    setSubfolderNameDraft("");
    setCreatingSubfolderParentId(null);
    ctx.ui.toast(nt("toast.subfolderCreated", { name: created.name }), "success");
  };

  const handleStartFolderRename = (folder: FolderRecord, e: React.MouseEvent) => {
    e.stopPropagation();
    setCreatingSubfolderParentId(null);
    folderRenameCancelledRef.current = false;
    setRenamingFolderId(folder.id);
    setFolderRenameDraft(folder.name);
    requestAnimationFrame(() => {
      folderRenameInputRef.current?.focus();
      folderRenameInputRef.current?.select();
    });
  };

  const handleCommitFolderRename = (folderId: string) => {
    if (folderRenameCancelledRef.current) {
      folderRenameCancelledRef.current = false;
      return;
    }
    const trimmed = folderRenameDraft.trim();
    if (trimmed) {
      notesStore.renameFolder(folderId, trimmed);
    }
    setRenamingFolderId(null);
    setFolderRenameDraft("");
  };

  const handleCancelFolderRename = () => {
    folderRenameCancelledRef.current = true;
    setRenamingFolderId(null);
    setFolderRenameDraft("");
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

  const renderInlineRenameInput = (note: NoteRecord, compact = false) => (
    <form
      className="flex-1 min-w-0"
      onClick={(e) => e.stopPropagation()}
      onSubmit={(e) => {
        e.preventDefault();
        handleCommitRename(note.id);
      }}
    >
      <input
        ref={renameInputRef}
        type="text"
        value={renameDraft}
        onChange={(e) => setRenameDraft(e.target.value)}
        onBlur={() => handleCommitRename(note.id)}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            renameCancelledRef.current = true;
            onFinishRenameNote?.();
          }
        }}
        aria-label={t("sidebar.renameNoteAria")}
        className={`w-full px-2 rounded-md bg-light-surface-container dark:bg-dark-surface-container border border-office-blue dark:border-dark-primary font-semibold text-light-on-surface dark:text-dark-on-surface focus:outline-none ${
          compact ? "h-6 text-[13.5px]" : "h-7 text-[15px]"
        }`}
      />
    </form>
  );

  const renderLockBadge = (note: NoteRecord, isLocked: boolean) => {
    if (!note.isPrivate) return null;
    return isLocked ? (
      <Lock
        className="w-3.5 h-3.5 shrink-0 text-office-blue dark:text-dark-primary"
        strokeWidth={1.9}
        aria-label={t("sidebar.lockedAria")}
      />
    ) : (
      <LockOpen
        className="w-3.5 h-3.5 shrink-0 text-office-blue dark:text-dark-primary"
        strokeWidth={1.9}
        aria-label={t("sidebar.unlockedPrivateAria")}
      />
    );
  };

  const renderContextMenuBtn = (note: NoteRecord, compact = false) => (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        const rect = e.currentTarget.getBoundingClientRect();
        onOpenNoteContextMenu(note, {
          x: rect.right,
          y: rect.bottom + 4,
        });
      }}
      title={t("sidebar.moreActions")}
      aria-label={t("sidebar.moreActions")}
      className={`rounded-full flex items-center justify-center text-light-outline dark:text-dark-outline active:bg-light-surface-container-high dark:active:bg-dark-surface-container-high shrink-0 transition-colors ${
        compact ? "w-6 h-6 -mr-1" : "w-7 h-7 -mr-1.5"
      }`}
    >
      <MoreHorizontal className="w-3.5 h-3.5" strokeWidth={1.8} />
    </button>
  );

  const getDisplayTimestamp = (note: NoteRecord) =>
    state.sortBy === "createdAt" ? note.createdAt : note.updatedAt;

  const renderPinnedCard = (note: NoteRecord) => {
    const isLocked = notesStore.isNoteLocked(note);
    const isRenamingThis = renamingNoteId === note.id;
    const folderLabel = notesStore.getFolderName(note.folderId);
    const preview = notePreviews.get(note.id);
    const excerpt = preview?.excerpt ?? t("sidebar.blankNote");
    const firstTag = !isLocked ? note.tags[0] : undefined;

    return (
      <div
        key={note.id}
        role="listitem"
        onClick={() => {
          if (isRenamingThis) return;
          onOpenNote(note.id);
        }}
        className="uo-mobile-inset-card p-3 min-h-[112px] flex flex-col justify-between active:scale-[0.985] transition-transform cursor-pointer select-none"
      >
        <div className="min-w-0">
          <div className="flex items-start gap-1.5">
            {renderLockBadge(note, isLocked)}
            {isRenamingThis ? (
              renderInlineRenameInput(note, true)
            ) : (
              <span className="text-[14px] leading-[19px] font-semibold tracking-[-0.01em] text-light-on-surface dark:text-dark-on-surface line-clamp-2 flex-1 min-w-0">
                {note.title || t("common.untitledNote")}
              </span>
            )}
            {note.starred && !note.trashed && (
              <Star
                className="w-3 h-3 mt-0.5 shrink-0 text-light-warning dark:text-dark-warning"
                fill="currentColor"
              />
            )}
          </div>

          <p
            className={`mt-1.5 mb-0 text-[12px] leading-[17px] line-clamp-2 uo-mobile-reading-font ${
              isLocked
                ? "text-light-outline dark:text-dark-outline italic"
                : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
            }`}
          >
            {excerpt}
          </p>
        </div>

        <div className="mt-2.5 flex items-center justify-between gap-1.5 min-w-0">
          <div className="flex items-center gap-1 min-w-0 flex-1 overflow-hidden">
            {firstTag ? (
              <span className="inline-flex items-center h-[19px] px-1.5 rounded-full bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-[10.5px] font-medium truncate max-w-[82px]">
                #{firstTag}
              </span>
            ) : folderLabel ? (
              <span className="inline-flex items-center h-[19px] px-1.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant text-[10.5px] truncate max-w-[82px]">
                {folderLabel}
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-0.5 shrink-0">
            <span className="text-[10.5px] tabular-nums text-light-outline dark:text-dark-outline">
              {formatRelativeTime(getDisplayTimestamp(note), locale)}
            </span>
            {renderContextMenuBtn(note, true)}
          </div>
        </div>
      </div>
    );
  };

  const renderInsetNoteRow = (note: NoteRecord) => {
    const isLocked = notesStore.isNoteLocked(note);
    const isRenamingThis = renamingNoteId === note.id;
    const folderLabel =
      note.trashed && note.trashedFromPath
        ? note.trashedFromPath
        : notesStore.getFolderName(note.folderId);
    const preview = notePreviews.get(note.id);
    const excerpt = preview?.excerpt ?? t("sidebar.blankNote");
    const rawThumbUrl = preview?.thumbUrl ?? null;
    const thumbUrl =
      rawThumbUrl && !failedThumbIds[`${note.id}:${rawThumbUrl}`]
        ? rawThumbUrl
        : null;

    const actionWidth = note.trashed ? 144 : 192;
    const swipeActions = note.trashed ? (
      <>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setSwipedNoteId(null);
            if (onRestoreNote) onRestoreNote(note);
            else notesStore.restoreNote(note.id);
          }}
          className="w-[72px] shrink-0 bg-office-blue dark:bg-dark-primary text-white flex flex-col items-center justify-center gap-1 text-[11px] font-medium active:opacity-85 transition-opacity select-none"
        >
          <RotateCcw className="w-4 h-4 shrink-0" strokeWidth={2} />
          <span className="leading-none">{t("mobile.swipeRestore")}</span>
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setSwipedNoteId(null);
            if (onDeleteNotePermanently) onDeleteNotePermanently(note);
          }}
          className="w-[72px] shrink-0 bg-light-error dark:bg-dark-error text-white flex flex-col items-center justify-center gap-1 text-[11px] font-medium active:opacity-85 transition-opacity select-none"
        >
          <Trash2 className="w-4 h-4 shrink-0" strokeWidth={2} />
          <span className="leading-none">{t("mobile.swipeDeleteForever")}</span>
        </button>
      </>
    ) : (
      <>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setSwipedNoteId(null);
            if (onTogglePinNote) onTogglePinNote(note);
            else notesStore.togglePin(note.id);
          }}
          className="w-[64px] shrink-0 bg-office-blue dark:bg-dark-primary text-white flex flex-col items-center justify-center gap-1 text-[11px] font-medium active:opacity-85 transition-opacity select-none"
        >
          <Pin
            className="w-4 h-4 shrink-0"
            strokeWidth={2}
            fill={note.pinned ? "currentColor" : "none"}
          />
          <span className="leading-none">
            {note.pinned ? t("mobile.swipeUnpin") : t("mobile.swipePin")}
          </span>
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setSwipedNoteId(null);
            setMovingNoteId(note.id);
          }}
          className="w-[64px] shrink-0 bg-light-on-surface-variant dark:bg-dark-surface-container-highest text-white dark:text-dark-on-surface flex flex-col items-center justify-center gap-1 text-[11px] font-medium active:opacity-85 transition-opacity select-none"
        >
          <FolderInput className="w-4 h-4 shrink-0" strokeWidth={2} />
          <span className="leading-none">{t("mobile.swipeMove")}</span>
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            setSwipedNoteId(null);
            if (onTrashNote) onTrashNote(note);
            else notesStore.trashNote(note.id);
          }}
          className="w-[64px] shrink-0 bg-light-error dark:bg-dark-error text-white flex flex-col items-center justify-center gap-1 text-[11px] font-medium active:opacity-85 transition-opacity select-none"
        >
          <Trash2 className="w-4 h-4 shrink-0" strokeWidth={2} />
          <span className="leading-none">{t("mobile.swipeDelete")}</span>
        </button>
      </>
    );

    return (
      <SwipeableNoteRow
        key={note.id}
        noteId={note.id}
        disabled={isRenamingThis}
        isOpen={swipedNoteId === note.id}
        actionWidth={actionWidth}
        actions={swipeActions}
        onOpenChange={(nextId) => setSwipedNoteId(nextId)}
        onRowClick={() => {
          if (isRenamingThis) return;
          onOpenNote(note.id);
        }}
      >
        <div className="px-4 py-3 active:bg-light-surface-container-low dark:active:bg-dark-surface-container-low transition-colors cursor-pointer select-none">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              {/* Title Line */}
              <div className="flex items-center gap-1.5 min-w-0">
                {renderLockBadge(note, isLocked)}
                {isRenamingThis ? (
                  renderInlineRenameInput(note)
                ) : (
                  <span className="text-[15px] leading-[21px] font-semibold tracking-[-0.012em] text-light-on-surface dark:text-dark-on-surface truncate flex-1 min-w-0">
                    {note.title || t("common.untitledNote")}
                  </span>
                )}
                {note.starred && !note.trashed && (
                  <Star
                    className="w-3.5 h-3.5 shrink-0 text-light-warning dark:text-dark-warning"
                    fill="currentColor"
                  />
                )}
              </div>

              {/* 2-Line Excerpt */}
              <p
                className={`mt-1 mb-0 text-[13px] leading-[19.5px] line-clamp-2 uo-mobile-reading-font ${
                  isLocked
                    ? "text-light-outline dark:text-dark-outline italic"
                    : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                }`}
              >
                {excerpt}
              </p>

              {/* Compact Meta Footer */}
              <div className="mt-2 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
                  <span className="text-[11px] leading-[16px] tabular-nums text-light-outline dark:text-dark-outline shrink-0">
                    {formatRelativeTime(getDisplayTimestamp(note), locale)}
                  </span>

                  {!isLocked &&
                    note.tags.slice(0, 2).map((tag, idx) => (
                      <span
                        key={tag}
                        className={`inline-flex items-center h-[19px] px-1.5 rounded-full text-[10.5px] font-medium truncate max-w-[82px] ${
                          idx === 0
                            ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                            : "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant"
                        }`}
                      >
                        #{tag}
                      </span>
                    ))}

                  {folderLabel && (
                    <span className="inline-flex items-center gap-1 h-[19px] px-1.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[10.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate max-w-[104px]">
                      <Folder className="w-2.5 h-2.5 shrink-0 opacity-75" strokeWidth={1.7} />
                      <span className="truncate">{folderLabel}</span>
                    </span>
                  )}
                </div>

                {renderContextMenuBtn(note)}
              </div>
            </div>

            {thumbUrl && (
              <img
                src={thumbUrl}
                alt=""
                loading="lazy"
                onError={() =>
                  setFailedThumbIds((prev) => ({
                    ...prev,
                    [`${note.id}:${thumbUrl}`]: true,
                  }))
                }
                className="w-[58px] h-[58px] rounded-[11px] object-cover shrink-0 mt-0.5 border border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low"
              />
            )}
          </div>
        </div>
      </SwipeableNoteRow>
    );
  };

  const renderMasonryCard = (note: NoteRecord) => {
    const isLocked = notesStore.isNoteLocked(note);
    const isRenamingThis = renamingNoteId === note.id;
    const folderLabel =
      note.trashed && note.trashedFromPath
        ? note.trashedFromPath
        : notesStore.getFolderName(note.folderId);
    const preview = notePreviews.get(note.id);
    const excerpt = preview?.excerpt ?? t("sidebar.blankNote");
    const rawThumbUrl = preview?.thumbUrl ?? null;
    const thumbUrl =
      rawThumbUrl && !failedThumbIds[`${note.id}:${rawThumbUrl}`]
        ? rawThumbUrl
        : null;
    const firstTag = !isLocked ? note.tags[0] : undefined;

    return (
      <div
        key={note.id}
        role="listitem"
        onClick={() => {
          if (isRenamingThis) return;
          onOpenNote(note.id);
        }}
        className="uo-mobile-inset-card overflow-hidden active:scale-[0.985] transition-transform cursor-pointer select-none"
      >
        {thumbUrl && (
          <img
            src={thumbUrl}
            alt=""
            loading="lazy"
            onError={() =>
              setFailedThumbIds((prev) => ({
                ...prev,
                [`${note.id}:${thumbUrl}`]: true,
              }))
            }
            className="w-full h-24 object-cover border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-surface-container-low dark:bg-dark-surface-container-low"
          />
        )}

        <div className="p-3">
          <div className="flex items-start gap-1">
            {note.pinned && !note.trashed && (
              <Pin
                className="w-3 h-3 mt-0.5 shrink-0 text-office-blue dark:text-dark-primary"
                fill="currentColor"
              />
            )}
            {renderLockBadge(note, isLocked)}
            {isRenamingThis ? (
              renderInlineRenameInput(note, true)
            ) : (
              <span className="text-[14px] leading-[19.5px] font-semibold tracking-[-0.01em] text-light-on-surface dark:text-dark-on-surface line-clamp-2 flex-1 min-w-0">
                {note.title || t("common.untitledNote")}
              </span>
            )}
            {note.starred && !note.trashed && (
              <Star
                className="w-3 h-3 mt-0.5 shrink-0 text-light-warning dark:text-dark-warning"
                fill="currentColor"
              />
            )}
          </div>

          <p
            className={`mt-1.5 mb-0 text-[12px] leading-[18px] line-clamp-3 uo-mobile-reading-font ${
              isLocked
                ? "text-light-outline dark:text-dark-outline italic"
                : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
            }`}
          >
            {excerpt}
          </p>

          <div className="mt-2.5 flex items-center justify-between gap-1.5 min-w-0">
            <div className="flex items-center gap-1 min-w-0 flex-1 overflow-hidden">
              {firstTag ? (
                <span className="inline-flex items-center h-[19px] px-1.5 rounded-full bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-[10.5px] font-medium truncate max-w-[78px]">
                  #{firstTag}
                </span>
              ) : folderLabel ? (
                <span className="inline-flex items-center h-[19px] px-1.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant text-[10.5px] truncate max-w-[78px]">
                  {folderLabel}
                </span>
              ) : null}
            </div>

            <div className="flex items-center gap-0.5 shrink-0">
              <span className="text-[10.5px] tabular-nums text-light-outline dark:text-dark-outline">
                {formatRelativeTime(getDisplayTimestamp(note), locale)}
              </span>
              {renderContextMenuBtn(note, true)}
            </div>
          </div>
        </div>
      </div>
    );
  };

  const showFolderStrip = state.quickFilter === "all" && !state.activeTag;
  const showQuickCapture = state.quickFilter !== "trash" && !hasSearchQuery;
  const isPrivateFilter = state.quickFilter === "private";

  return (
    <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-transparent relative">
      {/* Open Editorial Tonal Header (No heavy full-width bottom border) */}
      <div className="shrink-0 pt-[env(safe-area-inset-top,0px)]">
        <header className="px-4 pt-2.5 pb-2 flex items-center justify-between gap-2">
          {/* Left: Clickable Folder/Scope Title */}
          <button
            type="button"
            onClick={() => setFolderManagerOpen(true)}
            aria-label={t("mobile.manageFolders")}
            className="flex items-center gap-1.5 min-w-0 max-w-[58%] active:opacity-75 transition-opacity select-none"
          >
            <h1 className="m-0 text-[23px] leading-[29px] font-bold tracking-[-0.025em] text-light-on-surface dark:text-dark-on-surface truncate">
              {headerScopeLabel}
            </h1>
            <ChevronDown
              className="w-4 h-4 text-light-outline dark:text-dark-outline shrink-0 mt-0.5"
              strokeWidth={2.1}
            />
            <span className="text-[12px] font-medium tabular-nums text-light-outline dark:text-dark-outline shrink-0 mt-0.5">
              {visibleNotes.length}
            </span>
          </button>

          {/* Right: 3-Icon Liquid-Glass Capsule + Scheme A Compose Circle Button */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="uo-mobile-glass-pill h-9 px-1 rounded-full inline-flex items-center gap-0.5">
              <button
                type="button"
                onClick={() =>
                  setViewMode((prev) => (prev === "list" ? "gallery" : "list"))
                }
                title={
                  viewMode === "list"
                    ? t("mobile.galleryViewAria")
                    : t("mobile.listViewAria")
                }
                aria-label={
                  viewMode === "list"
                    ? t("mobile.galleryViewAria")
                    : t("mobile.listViewAria")
                }
                className={`w-[30px] h-[30px] rounded-full flex items-center justify-center transition-colors active:scale-95 ${
                  viewMode === "gallery"
                    ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                    : "text-light-on-surface dark:text-dark-on-surface"
                }`}
              >
                {viewMode === "list" ? (
                  <LayoutGrid className="w-[15px] h-[15px]" strokeWidth={1.85} />
                ) : (
                  <List className="w-[15px] h-[15px]" strokeWidth={1.9} />
                )}
              </button>

              <button
                type="button"
                onClick={handleToggleSearch}
                title={t("mobile.toggleSearchAria")}
                aria-label={t("mobile.toggleSearchAria")}
                aria-expanded={isSearchVisible}
                className={`w-[30px] h-[30px] rounded-full flex items-center justify-center transition-colors active:scale-95 ${
                  isSearchVisible
                    ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                    : "text-light-on-surface dark:text-dark-on-surface"
                }`}
              >
                <Search className="w-[15px] h-[15px]" strokeWidth={1.9} />
              </button>

              <button
                type="button"
                onClick={() => ctx.ui.openAiSidebar()}
                title={t("mobile.aiAssistantAria")}
                aria-label={t("mobile.aiAssistantAria")}
                className="w-[30px] h-[30px] rounded-full flex items-center justify-center text-office-blue dark:text-dark-primary transition-transform active:scale-95"
              >
                <Sparkles className="w-[15px] h-[15px]" strokeWidth={1.9} />
              </button>
            </div>

            {state.quickFilter !== "trash" && (
              <button
                type="button"
                onClick={handleCreateAction}
                title={
                  isPrivateFilter
                    ? t("mobile.newPrivateComposeAria")
                    : t("mobile.newNoteComposeAria")
                }
                aria-label={
                  isPrivateFilter
                    ? t("mobile.newPrivateComposeAria")
                    : t("mobile.newNoteComposeAria")
                }
                className="w-9 h-9 rounded-full bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary border border-office-blue/20 dark:border-dark-primary/25 active:scale-95 transition-transform flex items-center justify-center shrink-0"
              >
                {isPrivateFilter ? (
                  <Lock className="w-[16px] h-[16px]" strokeWidth={1.95} />
                ) : (
                  <SquarePen className="w-[17px] h-[17px]" strokeWidth={1.9} />
                )}
              </button>
            )}
          </div>
        </header>

        {/* Collapsible Search & Sort Row */}
        {isSearchVisible && (
          <div className="px-4 pb-2 flex items-center gap-2 animate-fade-slide">
            <div className="flex-1 min-w-0 h-9 px-3 rounded-full bg-[var(--uo-mobile-surface)] border border-light-outline-variant dark:border-dark-outline-variant flex items-center gap-2">
              <Search
                className="w-4 h-4 text-light-outline dark:text-dark-outline shrink-0"
                strokeWidth={1.7}
              />
              <input
                ref={searchInputRef}
                type="text"
                value={state.searchQuery}
                onChange={(e) => notesStore.setSearchQuery(e.target.value)}
                placeholder={t("mobile.searchPlaceholder")}
                aria-label={t("sidebar.searchAria")}
                className="flex-1 min-w-0 bg-transparent border-0 p-0 text-[13.5px] leading-[20px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none"
              />
              {state.searchQuery && (
                <button
                  type="button"
                  onClick={() => notesStore.setSearchQuery("")}
                  title={t("sidebar.clearSearch")}
                  aria-label={t("sidebar.clearSearch")}
                  className="w-6 h-6 -mr-1 rounded-full flex items-center justify-center text-light-outline dark:text-dark-outline active:bg-light-surface-container-high dark:active:bg-dark-surface-container-high shrink-0"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={1.85} />
                </button>
              )}
            </div>

            <button
              type="button"
              onClick={handleCycleSort}
              title={t("sidebar.sortTooltip", { label: sortLabel })}
              aria-label={t("sidebar.sortTooltip", { label: sortLabel })}
              className="h-9 px-3 rounded-full bg-[var(--uo-mobile-surface)] border border-light-outline-variant dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container-high dark:active:bg-dark-surface-container-high transition-colors inline-flex items-center gap-1 text-[12px] font-medium shrink-0 whitespace-nowrap"
            >
              <ArrowUpDown className="w-3.5 h-3.5 shrink-0 opacity-80" strokeWidth={1.75} />
              <span>{sortLabel}</span>
            </button>
          </div>
        )}

        {/* Primary System Filter Pill Strip */}
        <nav aria-label={t("sidebar.navAria")} className="px-4 pt-0.5 pb-2">
          <div className="flex items-center gap-1.5 overflow-x-auto uo-mobile-tabs-scroll">
            {primaryTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={tab.onSelect}
                className={`h-[30px] px-3 rounded-full text-[12.5px] whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors select-none border ${
                  tab.active
                    ? "bg-light-on-surface dark:bg-dark-on-surface text-light-surface dark:text-dark-surface border-transparent font-semibold"
                    : "bg-[var(--uo-mobile-surface)]/80 text-light-on-surface-variant dark:text-dark-on-surface-variant border-light-outline-variant dark:border-dark-outline-variant font-medium"
                }`}
              >
                <span>{tab.label}</span>
                <span className="text-[11px] tabular-nums opacity-65">
                  {tab.count}
                </span>
              </button>
            ))}
          </div>
        </nav>

        {/* Subtle Folder Chip Strip (Only in All view) */}
        {showFolderStrip && (
          <div className="uo-mobile-tabs-scroll flex items-center gap-1.5 px-4 pb-2 overflow-x-auto">
            <button
              type="button"
              onClick={() => notesStore.setActiveFolderId(null)}
              className={`h-7 px-2.5 rounded-full text-[11.5px] whitespace-nowrap shrink-0 inline-flex items-center gap-1 transition-colors select-none ${
                !state.activeFolderId
                  ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-semibold"
                  : "bg-[var(--uo-mobile-surface)]/75 border border-light-outline-variant/80 dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant"
              }`}
            >
              <span>{t("mobile.allFolders")}</span>
            </button>

            {orderedFolders.map(({ folder, depth }) => {
              const isSelected = state.activeFolderId === folder.id;
              const count = folderNoteCounts.get(folder.id) ?? 0;
              return (
                <button
                  key={folder.id}
                  type="button"
                  onClick={() => notesStore.setActiveFolderId(folder.id)}
                  className={`h-7 px-2.5 rounded-full text-[11.5px] whitespace-nowrap shrink-0 inline-flex items-center gap-1 transition-colors select-none ${
                    isSelected
                      ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-semibold"
                      : "bg-[var(--uo-mobile-surface)]/75 border border-light-outline-variant/80 dark:border-dark-outline-variant text-light-on-surface-variant dark:text-dark-on-surface-variant"
                  }`}
                >
                  {isSelected ? (
                    <FolderOpen className="w-3 h-3 shrink-0" strokeWidth={1.8} />
                  ) : (
                    <Folder className="w-3 h-3 shrink-0 opacity-75" strokeWidth={1.7} />
                  )}
                  <span className="max-w-[110px] truncate">
                    {depth > 0 ? `↳ ${folder.name}` : folder.name}
                  </span>
                  <span className="text-[10.5px] tabular-nums opacity-70">{count}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setFolderManagerOpen(true)}
              aria-label={t("mobile.manageFolders")}
              className="h-7 px-2.5 rounded-full border border-dashed border-light-outline-variant dark:border-dark-outline-variant text-[11.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container dark:active:bg-dark-surface-container whitespace-nowrap shrink-0 inline-flex items-center gap-1 transition-colors select-none"
            >
              <SlidersHorizontal className="w-3 h-3 shrink-0" strokeWidth={1.7} />
              <span>{t("mobile.manageChip")}</span>
            </button>
          </div>
        )}
      </div>

      {/* Active Tag Filter Strip */}
      {state.activeTag && (
        <div className="shrink-0 mx-3.5 mb-2 px-3.5 py-2 rounded-[14px] bg-[var(--uo-mobile-surface)] border border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-2">
          <span className="text-[12.5px] font-semibold text-office-blue dark:text-dark-primary truncate">
            #{state.activeTag}
          </span>
          <button
            type="button"
            onClick={() => notesStore.setActiveTag(null)}
            className="text-[12px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant inline-flex items-center gap-1 shrink-0"
          >
            <span>{t("sidebar.resetFilter")}</span>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Contextual Utility Strip for Trash */}
      {state.quickFilter === "trash" && trashedCount > 0 && (
        <div className="shrink-0 mx-3.5 mb-2 px-3.5 py-2.5 rounded-[14px] border border-light-error/25 dark:border-dark-error/30 bg-light-error-container/30 dark:bg-dark-error-container/25 flex items-center justify-between gap-2">
          <span className="text-[12.5px] font-medium text-light-error dark:text-dark-error tabular-nums truncate">
            {t("sidebar.trashBannerCount", { count: trashedCount })}
          </span>
          <button
            type="button"
            onClick={() => void handleEmptyTrash()}
            className="h-7 px-3 rounded-full shrink-0 whitespace-nowrap text-[11.5px] font-semibold text-light-error dark:text-dark-error bg-[var(--uo-mobile-surface)] border border-light-error/25 dark:border-dark-error/30 active:opacity-80 inline-flex items-center gap-1"
          >
            <Trash2 className="w-3 h-3 shrink-0" strokeWidth={1.8} />
            <span>{t("sidebar.emptyTrashBtn")}</span>
          </button>
        </div>
      )}

      {/* Contextual Utility Strip for Unlocked Private Notes */}
      {state.quickFilter === "private" && state.unlockedNoteIds.length > 0 && (
        <div className="shrink-0 mx-3.5 mb-2 px-3.5 py-2 rounded-[14px] bg-[var(--uo-mobile-surface)] border border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-2">
          <span className="text-[12px] text-light-outline dark:text-dark-outline tabular-nums">
            {t("mobile.tabPrivate")} · {privateCount}
          </span>
          <button
            type="button"
            onClick={handleLockAllPrivate}
            className="text-[12px] font-semibold text-office-blue dark:text-dark-primary inline-flex items-center gap-1"
          >
            <Lock className="w-3.5 h-3.5" strokeWidth={1.8} />
            <span>{t("sidebar.lockAll")}</span>
          </button>
        </div>
      )}

      {/* Scrollable Tonal Paper List / Gallery (Dock-Cleared) */}
      <div
        onScroll={() => {
          if (swipedNoteId) setSwipedNoteId(null);
        }}
        className="flex-1 min-h-0 overflow-y-auto pt-0.5 uo-mobile-dock-pad"
      >
        {/* Scheme A Inline Quick-Capture Bar (In-Place Fast Capture without leaving list) */}
        {showQuickCapture &&
          (quickCaptureOpen && !isPrivateFilter ? (
            <div className="uo-mobile-inset-card mx-3.5 mb-2.5 p-3 border border-office-blue/35 dark:border-dark-primary/40 flex flex-col gap-2.5 animate-fade-slide">
              <textarea
                ref={quickCaptureRef}
                rows={3}
                value={quickCaptureText}
                onChange={(e) => setQuickCaptureText(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    (e.metaKey || e.ctrlKey) &&
                    !e.nativeEvent.isComposing
                  ) {
                    e.preventDefault();
                    handleSubmitQuickCapture();
                  } else if (e.key === "Escape") {
                    e.stopPropagation();
                    handleCloseQuickCapture();
                  }
                }}
                placeholder={t("mobile.quickCaptureTextareaPlaceholder")}
                aria-label={t("mobile.quickCapturePlaceholder")}
                className="w-full min-h-[72px] max-h-[180px] resize-none bg-transparent border-0 p-0 text-[15px] leading-[22px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none uo-mobile-reading-font"
              />
              <div className="pt-2 border-t border-light-outline-variant/70 dark:border-dark-outline-variant flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handleExpandQuickCaptureAction}
                  className="h-8 px-2.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[12px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant active:opacity-80 inline-flex items-center gap-1.5 shrink-0 whitespace-nowrap"
                >
                  <Maximize2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.8} />
                  <span>{t("mobile.quickCaptureExpand")}</span>
                </button>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={handleCloseQuickCapture}
                    className="h-8 px-3 rounded-full text-[12.5px] font-medium text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container dark:active:bg-dark-surface-container whitespace-nowrap"
                  >
                    {t("common.cancel")}
                  </button>
                  <button
                    type="button"
                    disabled={!quickCaptureText.trim()}
                    onClick={handleSubmitQuickCapture}
                    className="h-8 px-4 rounded-full bg-office-blue dark:bg-dark-primary text-white text-[12.5px] font-semibold disabled:opacity-40 active:opacity-90 transition-opacity whitespace-nowrap inline-flex items-center gap-1"
                  >
                    <Check className="w-3.5 h-3.5 shrink-0" strokeWidth={2.2} />
                    <span>{t("mobile.quickCaptureSave")}</span>
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <div className="uo-mobile-inset-card mx-3.5 mb-2.5 px-3.5 py-2.5 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={handleOpenQuickCapture}
                className="flex items-center gap-2.5 min-w-0 flex-1 text-left active:opacity-75 transition-opacity select-none"
              >
                {isPrivateFilter ? (
                  <Lock
                    className="w-4 h-4 shrink-0 text-office-blue dark:text-dark-primary"
                    strokeWidth={1.9}
                  />
                ) : (
                  <SquarePen
                    className="w-4 h-4 shrink-0 text-office-blue dark:text-dark-primary"
                    strokeWidth={1.85}
                  />
                )}
                <span className="text-[13px] text-light-outline dark:text-dark-outline truncate">
                  {isPrivateFilter
                    ? t("mobile.quickCapturePrivatePlaceholder")
                    : t("mobile.quickCapturePlaceholder")}
                </span>
              </button>

              <div className="flex items-center gap-1.5 shrink-0">
                {onOpenTemplates && !isPrivateFilter && (
                  <button
                    type="button"
                    onClick={onOpenTemplates}
                    title={t("mobile.templates")}
                    aria-label={t("mobile.templates")}
                    className="h-7 px-2.5 rounded-full bg-[var(--uo-mobile-canvas)] text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container-high dark:active:bg-dark-surface-container-high transition-colors inline-flex items-center gap-1 text-[11.5px] font-medium shrink-0"
                  >
                    <LayoutTemplate className="w-3 h-3 shrink-0" strokeWidth={1.8} />
                    <span>{t("mobile.templates")}</span>
                  </button>
                )}

                {onImportMarkdown && !isPrivateFilter && (
                  <button
                    type="button"
                    onClick={onImportMarkdown}
                    title={t("sidebar.importTitle")}
                    aria-label={t("sidebar.importAria")}
                    className="w-7 h-7 rounded-full bg-[var(--uo-mobile-canvas)] text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container-high dark:active:bg-dark-surface-container-high transition-colors inline-flex items-center justify-center shrink-0"
                  >
                    <FileUp className="w-3.5 h-3.5" strokeWidth={1.75} />
                  </button>
                )}
              </div>
            </div>
          ))}

        {visibleNotes.length === 0 ? (
          <div className="min-h-[260px] flex flex-col items-center justify-center px-6 py-10 text-center gap-3">
            <div className="uo-mobile-inset-card w-12 h-12 flex items-center justify-center text-light-outline dark:text-dark-outline">
              {state.quickFilter === "private" ? (
                <Lock className="w-5 h-5" strokeWidth={1.6} />
              ) : (
                <FileText className="w-5 h-5" strokeWidth={1.6} />
              )}
            </div>
            <div className="flex flex-col gap-1 max-w-[270px]">
              <p className="m-0 text-[15.5px] font-semibold text-light-on-surface dark:text-dark-on-surface">
                {state.quickFilter === "trash"
                  ? t("view.emptyTrashTitle")
                  : state.quickFilter === "private"
                    ? t("view.emptyPrivateTitle")
                    : t("view.emptyNotesTitle")}
              </p>
              <p className="m-0 text-[13px] leading-[20px] text-light-outline dark:text-dark-outline">
                {state.quickFilter === "trash"
                  ? t("view.emptyTrashDesc")
                  : state.quickFilter === "private"
                    ? t("view.emptyPrivateDesc")
                    : hasSearchQuery
                      ? t("view.emptySearchDesc", {
                          query: state.searchQuery.trim(),
                        })
                      : t("view.emptyDefaultDesc")}
              </p>
            </div>
            <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
              {hasSearchQuery || state.activeTag || state.activeFolderId ? (
                <button
                  type="button"
                  onClick={() => {
                    notesStore.setSearchQuery("");
                    notesStore.setActiveTag(null);
                    notesStore.setActiveFolderId(null);
                    notesStore.setQuickFilter("all");
                    setSearchOpen(false);
                  }}
                  className="h-9 px-4 rounded-full bg-[var(--uo-mobile-surface)] border border-light-outline-variant dark:border-dark-outline-variant text-[13px] font-medium text-light-on-surface dark:text-dark-on-surface"
                >
                  {t("view.viewAllNotes")}
                </button>
              ) : state.quickFilter === "private" ? (
                <button
                  type="button"
                  onClick={onCreatePrivateNote}
                  className="h-10 px-4 rounded-full bg-office-blue text-white text-[13.5px] font-semibold inline-flex items-center gap-1.5"
                >
                  <Lock className="w-4 h-4" strokeWidth={1.8} />
                  <span>{t("view.newPrivateNote")}</span>
                </button>
              ) : state.quickFilter !== "trash" ? (
                <>
                  <button
                    type="button"
                    onClick={() => onCreateNote(state.activeFolderId ?? undefined)}
                    className="h-10 px-4 rounded-full bg-office-blue text-white text-[13.5px] font-semibold inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" strokeWidth={2} />
                    <span>{t("view.newNoteAction")}</span>
                  </button>
                  {onOpenTemplates && (
                    <button
                      type="button"
                      onClick={onOpenTemplates}
                      className="h-10 px-3.5 rounded-full bg-[var(--uo-mobile-surface)] border border-light-outline-variant dark:border-dark-outline-variant text-[13.5px] font-medium text-light-on-surface dark:text-dark-on-surface inline-flex items-center gap-1.5"
                    >
                      <LayoutTemplate className="w-4 h-4" strokeWidth={1.7} />
                      <span>{t("mobile.templates")}</span>
                    </button>
                  )}
                </>
              ) : null}
            </div>
          </div>
        ) : viewMode === "gallery" ? (
          /* 2-Column Editorial Masonry Gallery Mode */
          <div
            role="list"
            className="grid grid-cols-2 gap-2.5 px-3.5 pt-0.5 items-start"
          >
            <div className="flex flex-col gap-2.5 min-w-0">
              {masonryColumns.left.map(renderMasonryCard)}
            </div>
            <div className="flex flex-col gap-2.5 min-w-0">
              {masonryColumns.right.map(renderMasonryCard)}
            </div>
          </div>
        ) : (
          /* Bear 2 × Craft Editorial List Mode */
          <div role="list" className="flex flex-col">
            {/* Craft-Style 2-Column Pinned Cards Grid */}
            {pinnedNotes.length > 0 && (
              <section aria-label={t("mobile.pinnedFeatured")}>
                <div className="px-5 pt-1.5 pb-1.5 flex items-center justify-between text-[12px] font-semibold text-light-outline dark:text-dark-outline select-none">
                  <span className="inline-flex items-center gap-1">
                    <Pin
                      className="w-3 h-3 text-office-blue dark:text-dark-primary"
                      fill="currentColor"
                    />
                    <span>{t("mobile.pinnedFeatured")}</span>
                  </span>
                  <span className="tabular-nums">
                    {t("mobile.noteCountSuffix", { count: pinnedNotes.length })}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2.5 px-3.5">
                  {pinnedNotes.map(renderPinnedCard)}
                </div>
              </section>
            )}

            {/* Bear 2-Style Time-Grouped Inset Lists */}
            {groupedRegularNotes.map((group, groupIdx) => {
              const showHeader = Boolean(group.label);

              return (
                <section key={group.key} aria-label={group.label || undefined}>
                  {showHeader && (
                    <div
                      className={`px-5 pb-1.5 flex items-center justify-between text-[12px] font-semibold text-light-outline dark:text-dark-outline select-none ${
                        groupIdx === 0 && pinnedNotes.length === 0 ? "pt-1.5" : "pt-3.5"
                      }`}
                    >
                      <span>{group.label}</span>
                      <span className="tabular-nums">
                        {t("mobile.noteCountSuffix", { count: group.notes.length })}
                      </span>
                    </div>
                  )}
                  <div className="uo-mobile-inset-card mx-3.5 overflow-hidden divide-y divide-light-outline-variant/80 dark:divide-dark-outline-variant">
                    {group.notes.map(renderInsetNoteRow)}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>

      {/* Mobile Folder Manager Bottom Sheet */}
      {folderManagerOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="mobile-folder-manager-title"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) {
                setFolderManagerOpen(false);
              }
            }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-[2px]"
          >
            <div className="w-full max-w-[520px] max-h-[80dvh] rounded-t-[24px] bg-[var(--uo-mobile-surface)] border-t border-light-outline-variant dark:border-dark-outline-variant shadow-[0_-14px_40px_rgba(15,23,42,0.18)] dark:shadow-[0_-14px_40px_rgba(0,0,0,0.52)] flex flex-col overflow-hidden animate-fade-slide">
              {/* Sheet Handle */}
              <div className="pt-2.5 pb-1 flex justify-center shrink-0">
                <span
                  aria-hidden="true"
                  className="w-9 h-1 rounded-full bg-light-outline-variant dark:bg-dark-outline-variant"
                />
              </div>

              {/* Sheet Header */}
              <div className="px-5 py-2.5 flex items-center justify-between gap-2 border-b border-light-outline-variant dark:border-dark-outline-variant shrink-0">
                <h2
                  id="mobile-folder-manager-title"
                  className="m-0 text-[16px] leading-[22px] font-semibold text-light-on-surface dark:text-dark-on-surface"
                >
                  {t("mobile.foldersTitle")}
                </h2>
                <button
                  type="button"
                  onClick={() => setFolderManagerOpen(false)}
                  title={t("common.close")}
                  aria-label={t("common.close")}
                  className="w-8 h-8 -mr-1.5 rounded-full flex items-center justify-center text-light-outline dark:text-dark-outline active:bg-light-surface-container dark:active:bg-dark-surface-container transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* Create Root Folder Form */}
              <form
                onSubmit={handleCreateFolderSubmit}
                className="px-4 py-3 flex items-center gap-2 border-b border-light-outline-variant dark:border-dark-outline-variant shrink-0"
              >
                <input
                  type="text"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder={t("mobile.newFolderPlaceholder")}
                  className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-light-surface-container dark:bg-dark-surface-container text-[14px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none focus:ring-1 focus:ring-office-blue dark:focus:ring-dark-primary"
                />
                <button
                  type="submit"
                  disabled={!newFolderName.trim()}
                  className="h-10 px-4 rounded-xl bg-office-blue text-white text-[13.5px] font-semibold shrink-0 disabled:opacity-45 active:opacity-90 transition-opacity"
                >
                  {t("mobile.createFolder")}
                </button>
              </form>

              {/* Folders List */}
              <div
                style={{ paddingBottom: "max(24px, env(safe-area-inset-bottom, 0px))" }}
                className="flex-1 min-h-0 overflow-y-auto px-3 py-2"
              >
                {/* All Folders quick reset row */}
                <button
                  type="button"
                  onClick={() => {
                    notesStore.setActiveFolderId(null);
                    notesStore.setQuickFilter("all");
                    setFolderManagerOpen(false);
                  }}
                  className={`w-full min-h-[44px] px-3 py-1.5 mb-1 rounded-xl flex items-center justify-between gap-2 transition-colors ${
                    state.quickFilter === "all" && !state.activeFolderId && !state.activeTag
                      ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                      : "text-light-on-surface dark:text-dark-on-surface active:bg-light-surface-container dark:active:bg-dark-surface-container"
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <FolderOpen className="w-4 h-4 shrink-0" strokeWidth={1.75} />
                    <span className="text-[14.5px] font-medium truncate">
                      {t("mobile.allNotesScope")}
                    </span>
                  </span>
                  <span className="text-[12px] tabular-nums opacity-75">
                    {liveNotes.length}
                  </span>
                </button>

                {orderedFolders.length === 0 ? (
                  <div className="py-10 px-4 text-center flex flex-col items-center gap-2 text-light-outline dark:text-dark-outline">
                    <Folder className="w-7 h-7 opacity-55" strokeWidth={1.5} />
                    <p className="m-0 text-[13px]">{t("mobile.foldersEmpty")}</p>
                  </div>
                ) : (
                  orderedFolders.map(({ folder, depth }) => {
                    const isRenaming = renamingFolderId === folder.id;
                    const isAddingSub = creatingSubfolderParentId === folder.id;
                    const count = folderNoteCounts.get(folder.id) ?? 0;
                    const isActive =
                      state.quickFilter === "all" &&
                      state.activeFolderId === folder.id &&
                      !state.activeTag;

                    return (
                      <div key={folder.id} className="flex flex-col">
                        <div
                          onClick={() => {
                            if (isRenaming) return;
                            notesStore.setQuickFilter("all");
                            notesStore.setActiveFolderId(folder.id);
                            setFolderManagerOpen(false);
                          }}
                          style={{ paddingLeft: `${12 + depth * 16}px` }}
                          className={`min-h-[46px] pr-1.5 py-1.5 rounded-xl flex items-center justify-between gap-2 transition-colors ${
                            isActive
                              ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                              : "text-light-on-surface dark:text-dark-on-surface active:bg-light-surface-container dark:active:bg-dark-surface-container"
                          }`}
                        >
                          {isRenaming ? (
                            <form
                              className="flex-1 min-w-0 flex items-center gap-1.5"
                              onClick={(e) => e.stopPropagation()}
                              onSubmit={(e) => {
                                e.preventDefault();
                                handleCommitFolderRename(folder.id);
                              }}
                            >
                              <input
                                ref={folderRenameInputRef}
                                type="text"
                                value={folderRenameDraft}
                                onChange={(e) => setFolderRenameDraft(e.target.value)}
                                onBlur={() => handleCommitFolderRename(folder.id)}
                                onKeyDown={(e) => {
                                  if (e.key === "Escape") {
                                    e.stopPropagation();
                                    handleCancelFolderRename();
                                  }
                                }}
                                aria-label={t("sidebar.renameFolder")}
                                className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-light-background dark:bg-dark-background border border-office-blue dark:border-dark-primary text-[14px] text-light-on-surface dark:text-dark-on-surface focus:outline-none"
                              />
                              <button
                                type="submit"
                                onMouseDown={(e) => e.preventDefault()}
                                title={t("sidebar.confirmCreate")}
                                aria-label={t("sidebar.confirmCreate")}
                                className="w-8 h-8 rounded-lg bg-office-blue text-white flex items-center justify-center shrink-0"
                              >
                                <Check className="w-4 h-4" />
                              </button>
                              <button
                                type="button"
                                onMouseDown={(e) => e.preventDefault()}
                                onClick={handleCancelFolderRename}
                                title={t("common.cancel")}
                                aria-label={t("common.cancel")}
                                className="w-8 h-8 rounded-lg flex items-center justify-center text-light-outline dark:text-dark-outline active:bg-light-surface-container dark:active:bg-dark-surface-container shrink-0"
                              >
                                <X className="w-4 h-4" />
                              </button>
                            </form>
                          ) : (
                            <>
                              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                                <Folder
                                  className={`w-4 h-4 shrink-0 ${
                                    isActive
                                      ? "text-office-blue dark:text-dark-primary"
                                      : "text-light-on-surface-variant dark:text-dark-on-surface-variant"
                                  }`}
                                  strokeWidth={1.7}
                                />
                                <span className="text-[14.5px] font-medium truncate">
                                  {folder.name}
                                </span>
                                <span className="text-[12px] tabular-nums text-light-outline dark:text-dark-outline shrink-0">
                                  {count}
                                </span>
                              </div>

                              <div className="flex items-center gap-0.5 shrink-0">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    setRenamingFolderId(null);
                                    setCreatingSubfolderParentId(
                                      isAddingSub ? null : folder.id
                                    );
                                    setSubfolderNameDraft("");
                                  }}
                                  title={t("mobile.addSubfolder")}
                                  aria-label={t("mobile.addSubfolder")}
                                  className="w-8 h-8 rounded-full flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container-high dark:active:bg-dark-surface-container-high transition-colors"
                                >
                                  <FolderPlus className="w-3.5 h-3.5" strokeWidth={1.7} />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => handleStartFolderRename(folder, e)}
                                  title={t("sidebar.renameFolder")}
                                  aria-label={t("sidebar.renameFolder")}
                                  className="w-8 h-8 rounded-full flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container-high dark:active:bg-dark-surface-container-high transition-colors"
                                >
                                  <Pencil className="w-3.5 h-3.5" strokeWidth={1.7} />
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => void handleDeleteFolder(folder, e)}
                                  title={t("sidebar.deleteFolder")}
                                  aria-label={t("sidebar.deleteFolder")}
                                  className="w-8 h-8 rounded-full flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-error-container/60 dark:active:bg-dark-error-container/40 active:text-light-error dark:active:text-dark-error transition-colors"
                                >
                                  <Trash2 className="w-3.5 h-3.5" strokeWidth={1.7} />
                                </button>
                              </div>
                            </>
                          )}
                        </div>

                        {isAddingSub && (
                          <form
                            onSubmit={(e) => handleCreateSubfolderSubmit(folder.id, e)}
                            style={{ paddingLeft: `${28 + depth * 16}px` }}
                            className="pr-2 py-1.5 flex items-center gap-1.5"
                          >
                            <input
                              autoFocus
                              type="text"
                              value={subfolderNameDraft}
                              onChange={(e) => setSubfolderNameDraft(e.target.value)}
                              placeholder={t("mobile.newSubfolderPlaceholder", {
                                parent: folder.name,
                              })}
                              className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-light-surface-container dark:bg-dark-surface-container text-[13px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none focus:ring-1 focus:ring-office-blue dark:focus:ring-dark-primary"
                            />
                            <button
                              type="submit"
                              disabled={!subfolderNameDraft.trim()}
                              className="h-8 px-3 rounded-lg bg-office-blue text-white text-[12.5px] font-medium shrink-0 disabled:opacity-45"
                            >
                              {t("mobile.createFolder")}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setCreatingSubfolderParentId(null);
                                setSubfolderNameDraft("");
                              }}
                              className="w-8 h-8 rounded-lg flex items-center justify-center text-light-outline dark:text-dark-outline"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </form>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>,
          document.body
        )}

      {/* Mobile Swipe-Move Direct Folder Picker Bottom Sheet */}
      {movingNote &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="mobile-move-folder-title"
            onMouseDown={(e) => {
              if (e.target === e.currentTarget) {
                setMovingNoteId(null);
              }
            }}
            className="fixed inset-0 z-50 flex items-end justify-center bg-black/40 backdrop-blur-[2px]"
          >
            <div className="w-full max-w-[520px] max-h-[78dvh] rounded-t-[24px] bg-[var(--uo-mobile-surface)] border-t border-light-outline-variant dark:border-dark-outline-variant shadow-[0_-14px_40px_rgba(15,23,42,0.18)] dark:shadow-[0_-14px_40px_rgba(0,0,0,0.52)] flex flex-col overflow-hidden animate-fade-slide">
              <div className="pt-2.5 pb-1 flex justify-center shrink-0">
                <span
                  aria-hidden="true"
                  className="w-9 h-1 rounded-full bg-light-outline-variant dark:bg-dark-outline-variant"
                />
              </div>

              <div className="px-5 py-2.5 flex items-center justify-between gap-2 border-b border-light-outline-variant dark:border-dark-outline-variant shrink-0">
                <div className="min-w-0 flex-1">
                  <h2
                    id="mobile-move-folder-title"
                    className="m-0 text-[16px] leading-[22px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate"
                  >
                    {t("mobile.moveFolderSheetTitle")}
                  </h2>
                  <p className="m-0 text-[12px] text-light-outline dark:text-dark-outline truncate mt-0.5">
                    {movingNote.title || t("common.untitledNote")}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setMovingNoteId(null)}
                  title={t("common.close")}
                  aria-label={t("common.close")}
                  className="w-8 h-8 -mr-1.5 rounded-full flex items-center justify-center text-light-outline dark:text-dark-outline active:bg-light-surface-container dark:active:bg-dark-surface-container transition-colors shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form
                onSubmit={handleCreateAndMoveFolder}
                className="px-4 py-3 flex items-center gap-2 border-b border-light-outline-variant dark:border-dark-outline-variant shrink-0"
              >
                <input
                  type="text"
                  value={moveNewFolderName}
                  onChange={(e) => setMoveNewFolderName(e.target.value)}
                  placeholder={t("mobile.moveFolderNewPlaceholder")}
                  className="flex-1 min-w-0 h-10 px-3 rounded-xl bg-light-surface-container dark:bg-dark-surface-container text-[14px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none focus:ring-1 focus:ring-office-blue dark:focus:ring-dark-primary"
                />
                <button
                  type="submit"
                  disabled={!moveNewFolderName.trim()}
                  className="h-10 px-4 rounded-xl bg-office-blue dark:bg-dark-primary text-white text-[13.5px] font-semibold shrink-0 disabled:opacity-45 active:opacity-90 transition-opacity"
                >
                  {t("mobile.createFolder")}
                </button>
              </form>

              <div
                style={{ paddingBottom: "max(24px, env(safe-area-inset-bottom, 0px))" }}
                className="flex-1 min-h-0 overflow-y-auto px-3 py-2 flex flex-col gap-0.5"
              >
                {orderedFolders.length === 0 ? (
                  <div className="py-10 px-4 text-center flex flex-col items-center gap-2 text-light-outline dark:text-dark-outline">
                    <Folder className="w-7 h-7 opacity-55" strokeWidth={1.5} />
                    <p className="m-0 text-[13px]">{t("mobile.moveFolderEmpty")}</p>
                  </div>
                ) : (
                  orderedFolders.map(({ folder, depth }) => {
                    const isCurrent = folder.id === movingNote.folderId;
                    const count = folderNoteCounts.get(folder.id) ?? 0;
                    return (
                      <button
                        key={folder.id}
                        type="button"
                        style={{ paddingLeft: `${14 + depth * 16}px` }}
                        onClick={() => {
                          if (!isCurrent) {
                            if (onMoveNoteToFolder) {
                              onMoveNoteToFolder(movingNote, folder.id);
                            } else {
                              notesStore.moveNoteToFolder(movingNote.id, folder.id);
                            }
                          }
                          setMovingNoteId(null);
                        }}
                        className={`w-full min-h-[46px] pr-3.5 py-2 rounded-xl text-left text-[14.5px] flex items-center justify-between gap-2 transition-colors ${
                          isCurrent
                            ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-semibold"
                            : "text-light-on-surface dark:text-dark-on-surface active:bg-light-surface-container dark:active:bg-dark-surface-container"
                        }`}
                      >
                        <span className="flex items-center gap-2.5 min-w-0 flex-1">
                          <Folder className="w-4 h-4 shrink-0 opacity-75" strokeWidth={1.7} />
                          <span className="truncate">{folder.name}</span>
                          <span className="text-[12px] tabular-nums text-light-outline dark:text-dark-outline shrink-0">
                            {count}
                          </span>
                        </span>
                        {isCurrent && <Check className="w-4 h-4 shrink-0" />}
                      </button>
                    );
                  })
                )}
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
