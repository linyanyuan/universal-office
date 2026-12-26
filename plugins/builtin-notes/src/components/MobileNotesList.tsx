import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { HostContext } from "@uoffice/plugin-sdk";
import {
  ArrowUpDown,
  Check,
  FileText,
  FileUp,
  Folder,
  FolderOpen,
  FolderPlus,
  LayoutTemplate,
  Lock,
  LockOpen,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Pin,
  Plus,
  Search,
  SlidersHorizontal,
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
  onOpenTemplates?: () => void;
  onImportMarkdown?: () => void;
  onRegisterMobileBackCloser?: (closer: (() => boolean) | null) => void;
  onOpenNoteContextMenu: (
    note: NoteRecord,
    position: { x: number; y: number }
  ) => void;
}

const SORT_ORDER: NoteSortBy[] = ["updatedAt", "createdAt", "title"];

export const MobileNotesList: React.FC<MobileNotesListProps> = ({
  ctx,
  renamingNoteId = null,
  onFinishRenameNote,
  onOpenNote,
  onCreateNote,
  onCreatePrivateNote,
  onOpenTemplates,
  onImportMarkdown,
  onRegisterMobileBackCloser,
  onOpenNoteContextMenu,
}) => {
  const { locale, t } = useNotesI18n(ctx);
  const state = useNotesState();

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

  useEffect(() => {
    if (!onRegisterMobileBackCloser) return;
    if (!folderManagerOpen) {
      onRegisterMobileBackCloser(null);
      return;
    }
    onRegisterMobileBackCloser(() => {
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
    });
    return () => onRegisterMobileBackCloser(null);
  }, [
    onRegisterMobileBackCloser,
    folderManagerOpen,
    renamingFolderId,
    creatingSubfolderParentId,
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
    [liveNotes.length, privateCount, starredCount, state.activeTag, state.quickFilter, t, trashedCount]
  );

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

  const handleFabClick = () => {
    if (state.quickFilter === "private") {
      onCreatePrivateNote();
      return;
    }
    onCreateNote(state.activeFolderId ?? undefined);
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

  const renderNoteCard = (note: NoteRecord) => {
    const isLocked = notesStore.isNoteLocked(note);
    const isRenamingThis = renamingNoteId === note.id;
    const folderLabel =
      note.trashed && note.trashedFromPath
        ? note.trashedFromPath
        : notesStore.getFolderName(note.folderId);
    const excerpt = isLocked
      ? t("mobile.lockedExcerpt")
      : extractSnippet(note.content, 110) || t("sidebar.blankNote");

    return (
      <div
        key={note.id}
        role="listitem"
        onClick={() => {
          if (isRenamingThis) return;
          onOpenNote(note.id);
        }}
        className="rounded-2xl border border-light-outline-variant/80 dark:border-dark-outline-variant bg-light-surface dark:bg-dark-surface px-4 py-3.5 shadow-[0_1px_2px_rgba(15,23,42,0.03)] dark:shadow-none active:bg-light-surface-container-low dark:active:bg-dark-surface-container-low transition-colors cursor-pointer select-none"
      >
        {/* Top Row: Icons + Title + Relative Time */}
        <div className="flex items-start justify-between gap-2.5">
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {note.isPrivate &&
              (isLocked ? (
                <Lock
                  className="w-3.5 h-3.5 shrink-0 text-office-blue dark:text-dark-primary"
                  strokeWidth={1.85}
                  aria-label={t("sidebar.lockedAria")}
                />
              ) : (
                <LockOpen
                  className="w-3.5 h-3.5 shrink-0 text-office-blue dark:text-dark-primary"
                  strokeWidth={1.85}
                  aria-label={t("sidebar.unlockedPrivateAria")}
                />
              ))}

            {isRenamingThis ? (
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
                  className="w-full h-7 px-2 rounded-md bg-light-surface-container dark:bg-dark-surface-container border border-office-blue dark:border-dark-primary text-[15px] font-semibold text-light-on-surface dark:text-dark-on-surface focus:outline-none"
                />
              </form>
            ) : (
              <span className="text-[15.5px] leading-[22px] font-semibold text-light-on-surface dark:text-dark-on-surface truncate">
                {note.title || t("common.untitledNote")}
              </span>
            )}
          </div>

          <span className="text-[11.5px] leading-[22px] tabular-nums text-light-outline dark:text-dark-outline shrink-0">
            {formatRelativeTime(note.updatedAt, locale)}
          </span>
        </div>

        {/* 2-Line Excerpt */}
        <p className="mt-1.5 mb-0 text-[13px] leading-[20px] text-light-on-surface-variant dark:text-dark-on-surface-variant line-clamp-2 uo-mobile-reading-font">
          {excerpt}
        </p>

        {/* Bottom Meta Footer: Folder + Tags + Status + More Button */}
        <div className="mt-2.5 flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 min-w-0 flex-1 overflow-hidden">
            {note.pinned && !note.trashed && (
              <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-md bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary text-[10.5px] font-medium shrink-0">
                <Pin className="w-2.5 h-2.5 shrink-0" fill="currentColor" />
                <span>{t("mobile.pinnedBadge")}</span>
              </span>
            )}
            {note.starred && !note.trashed && (
              <Star
                className="w-3.5 h-3.5 shrink-0 text-amber-500"
                fill="currentColor"
              />
            )}
            {folderLabel && (
              <span className="inline-flex items-center gap-1 text-[11.5px] leading-[16px] text-light-outline dark:text-dark-outline truncate max-w-[130px]">
                <Folder className="w-3 h-3 shrink-0 opacity-75" strokeWidth={1.6} />
                <span className="truncate">{folderLabel}</span>
              </span>
            )}
            {!isLocked &&
              note.tags.slice(0, 2).map((tag) => (
                <span
                  key={tag}
                  className="px-1.5 py-0.5 rounded-md bg-light-surface-container dark:bg-dark-surface-container text-[10.5px] leading-none text-light-on-surface-variant dark:text-dark-on-surface-variant truncate max-w-[82px]"
                >
                  #{tag}
                </span>
              ))}
          </div>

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
            className="w-8 h-8 -mr-1.5 -my-1 rounded-full flex items-center justify-center text-light-outline dark:text-dark-outline active:bg-light-surface-container-high dark:active:bg-dark-surface-container-high shrink-0 transition-colors"
          >
            <MoreHorizontal className="w-4 h-4" strokeWidth={1.7} />
          </button>
        </div>
      </div>
    );
  };

  const showFolderStrip = state.quickFilter === "all" && !state.activeTag;
  const showPinnedSection = pinnedNotes.length > 0 && regularNotes.length > 0;

  return (
    <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-light-surface-container-low/55 dark:bg-dark-background relative">
      {/* Safe-Area Top Shell Header + Search + Primary Tabs */}
      <div className="shrink-0 bg-light-background dark:bg-dark-background border-b border-light-outline-variant dark:border-dark-outline-variant pt-[env(safe-area-inset-top,0px)]">
        {/* Top Row: Editorial Title + Compact Actions */}
        <header className="px-4 pt-3 pb-2.5 flex items-center justify-between gap-2">
          <div className="flex items-baseline gap-2 min-w-0">
            <h1 className="m-0 text-[24px] leading-[30px] font-bold tracking-[-0.02em] text-light-on-surface dark:text-dark-on-surface select-none truncate">
              {t("mobile.notesTitle")}
            </h1>
            <span className="text-[12px] font-medium tabular-nums text-light-outline dark:text-dark-outline shrink-0">
              {visibleNotes.length}
            </span>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {onOpenTemplates && (
              <button
                type="button"
                onClick={onOpenTemplates}
                title={t("mobile.templates")}
                aria-label={t("mobile.templates")}
                className="h-8 px-2.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container-high dark:active:bg-dark-surface-container-high transition-colors inline-flex items-center gap-1 text-[12.5px] font-medium shrink-0"
              >
                <LayoutTemplate className="w-3.5 h-3.5 shrink-0" strokeWidth={1.7} />
                <span>{t("mobile.templates")}</span>
              </button>
            )}

            {onImportMarkdown && (
              <button
                type="button"
                onClick={onImportMarkdown}
                title={t("sidebar.importTitle")}
                aria-label={t("sidebar.importAria")}
                className="w-8 h-8 rounded-full flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container-high dark:active:bg-dark-surface-container-high transition-colors shrink-0"
              >
                <FileUp className="w-[18px] h-[18px]" strokeWidth={1.65} />
              </button>
            )}

            <button
              type="button"
              onClick={() => ctx.ui.openAiSidebar()}
              title={t("mobile.aiAssistantAria")}
              aria-label={t("mobile.aiAssistantAria")}
              className="w-8 h-8 -mr-0.5 rounded-full flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container-high dark:active:bg-dark-surface-container-high transition-colors shrink-0"
            >
              <MessageSquare className="w-[18px] h-[18px]" strokeWidth={1.65} />
            </button>
          </div>
        </header>

        {/* Search Input + Quick Sort Toggle */}
        <div className="px-4 pb-2.5 flex items-center gap-2">
          <div className="flex-1 min-w-0 h-9 px-3 rounded-xl bg-light-surface-container dark:bg-dark-surface-container flex items-center gap-2">
            <Search
              className="w-4 h-4 text-light-outline dark:text-dark-outline shrink-0"
              strokeWidth={1.65}
            />
            <input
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
                <X className="w-3.5 h-3.5" strokeWidth={1.8} />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={handleCycleSort}
            title={t("sidebar.sortTooltip", { label: sortLabel })}
            aria-label={t("sidebar.sortTooltip", { label: sortLabel })}
            className="h-9 px-2.5 rounded-xl bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container-high dark:active:bg-dark-surface-container-high transition-colors inline-flex items-center gap-1 text-[12px] font-medium shrink-0 whitespace-nowrap"
          >
            <ArrowUpDown className="w-3.5 h-3.5 shrink-0 opacity-80" strokeWidth={1.7} />
            <span>{sortLabel}</span>
          </button>
        </div>

        {/* Layer 1: Primary System Filter Tabs (Never pushed off-screen by folders) */}
        <nav aria-label={t("sidebar.navAria")} className="px-4 flex items-center justify-between gap-2">
          <div className="flex items-center gap-5 overflow-x-auto uo-mobile-tabs-scroll flex-1 min-w-0">
            {primaryTabs.map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={tab.onSelect}
                className={`relative shrink-0 py-2 text-[13.5px] leading-[20px] whitespace-nowrap transition-colors select-none inline-flex items-baseline gap-1 ${
                  tab.active
                    ? "text-light-on-surface dark:text-dark-on-surface font-semibold"
                    : "text-light-on-surface-variant dark:text-dark-on-surface-variant font-normal"
                }`}
              >
                <span>{tab.label}</span>
                <span
                  className={`text-[11.5px] tabular-nums ${
                    tab.active
                      ? "text-office-blue dark:text-dark-primary font-medium"
                      : "text-light-outline dark:text-dark-outline"
                  }`}
                >
                  {tab.count}
                </span>
                {tab.active && (
                  <span
                    aria-hidden="true"
                    className="absolute left-0 right-0 bottom-0 h-[2px] rounded-full bg-office-blue dark:bg-dark-primary"
                  />
                )}
              </button>
            ))}
          </div>
        </nav>
      </div>

      {/* Layer 2: Dedicated Folder Chip Strip (Only in All view) */}
      {showFolderStrip && (
        <div className="shrink-0 bg-light-background/85 dark:bg-dark-background/85 border-b border-light-outline-variant/75 dark:border-dark-outline-variant/75">
          <div className="uo-mobile-tabs-scroll flex items-center gap-1.5 px-4 py-2 overflow-x-auto">
            <button
              type="button"
              onClick={() => notesStore.setActiveFolderId(null)}
              className={`h-7 px-2.5 rounded-full text-[12px] whitespace-nowrap shrink-0 inline-flex items-center gap-1 transition-colors select-none ${
                !state.activeFolderId
                  ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-semibold"
                  : "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant"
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
                  className={`h-7 px-2.5 rounded-full text-[12px] whitespace-nowrap shrink-0 inline-flex items-center gap-1 transition-colors select-none ${
                    isSelected
                      ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary font-semibold"
                      : "bg-light-surface-container dark:bg-dark-surface-container text-light-on-surface-variant dark:text-dark-on-surface-variant"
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
                  <span className="text-[11px] tabular-nums opacity-70">{count}</span>
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setFolderManagerOpen(true)}
              aria-label={t("mobile.manageFolders")}
              className="h-7 px-2.5 rounded-full border border-dashed border-light-outline-variant dark:border-dark-outline-variant text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container dark:active:bg-dark-surface-container whitespace-nowrap shrink-0 inline-flex items-center gap-1 transition-colors select-none"
            >
              <SlidersHorizontal className="w-3 h-3 shrink-0" strokeWidth={1.7} />
              <span>{t("mobile.manageChip")}</span>
            </button>
          </div>
        </div>
      )}

      {/* Active Tag Filter Strip */}
      {state.activeTag && (
        <div className="shrink-0 px-4 py-2 border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-2 bg-light-surface dark:bg-dark-surface">
          <span className="text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface truncate">
            #{state.activeTag}
          </span>
          <button
            type="button"
            onClick={() => notesStore.setActiveTag(null)}
            className="text-[12.5px] font-medium text-office-blue dark:text-dark-primary inline-flex items-center gap-1 shrink-0"
          >
            <span>{t("sidebar.resetFilter")}</span>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Contextual Utility Strip for Trash */}
      {state.quickFilter === "trash" && trashedCount > 0 && (
        <div className="shrink-0 px-4 py-2 border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-2 bg-light-error-container/25 dark:bg-dark-error-container/20">
          <span className="text-[12px] text-light-on-error-container/85 dark:text-dark-on-error-container/85 tabular-nums truncate">
            {t("sidebar.trashBannerCount", { count: trashedCount })}
          </span>
          <button
            type="button"
            onClick={() => void handleEmptyTrash()}
            className="h-7 px-2.5 rounded-md shrink-0 whitespace-nowrap text-[12px] font-medium text-light-error dark:text-dark-error bg-light-surface dark:bg-dark-surface border border-light-error/35 dark:border-dark-error/40 active:opacity-80 inline-flex items-center gap-1"
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" strokeWidth={1.7} />
            <span>{t("sidebar.emptyTrashBtn")}</span>
          </button>
        </div>
      )}

      {/* Contextual Utility Strip for Unlocked Private Notes */}
      {state.quickFilter === "private" && state.unlockedNoteIds.length > 0 && (
        <div className="shrink-0 px-4 py-2 border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-2 bg-light-surface dark:bg-dark-surface">
          <span className="text-[12px] text-light-outline dark:text-dark-outline tabular-nums">
            {t("mobile.tabPrivate")} · {privateCount}
          </span>
          <button
            type="button"
            onClick={handleLockAllPrivate}
            className="text-[12.5px] font-medium text-office-blue dark:text-dark-primary inline-flex items-center gap-1"
          >
            <Lock className="w-3.5 h-3.5" strokeWidth={1.7} />
            <span>{t("sidebar.lockAll")}</span>
          </button>
        </div>
      )}

      {/* Scrollable Editorial Card List */}
      <div className="flex-1 min-h-0 overflow-y-auto px-4 pt-3 pb-24">
        {visibleNotes.length === 0 ? (
          <div className="h-full min-h-[280px] flex flex-col items-center justify-center px-6 py-10 text-center gap-3">
            <div className="w-12 h-12 rounded-2xl bg-light-surface dark:bg-dark-surface border border-light-outline-variant/80 dark:border-dark-outline-variant flex items-center justify-center text-light-outline dark:text-dark-outline shadow-[0_2px_8px_rgba(15,23,42,0.04)]">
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
                    : state.searchQuery.trim()
                      ? t("view.emptySearchDesc", {
                          query: state.searchQuery.trim(),
                        })
                      : t("view.emptyDefaultDesc")}
              </p>
            </div>
            <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
              {state.searchQuery.trim() || state.activeTag || state.activeFolderId ? (
                <button
                  type="button"
                  onClick={() => {
                    notesStore.setSearchQuery("");
                    notesStore.setActiveTag(null);
                    notesStore.setActiveFolderId(null);
                    notesStore.setQuickFilter("all");
                  }}
                  className="h-9 px-4 rounded-xl bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-[13.5px] font-medium text-light-on-surface dark:text-dark-on-surface"
                >
                  {t("view.viewAllNotes")}
                </button>
              ) : state.quickFilter === "private" ? (
                <button
                  type="button"
                  onClick={onCreatePrivateNote}
                  className="h-10 px-4 rounded-xl bg-office-blue text-white text-[13.5px] font-semibold inline-flex items-center gap-1.5"
                >
                  <Lock className="w-4 h-4" strokeWidth={1.8} />
                  <span>{t("view.newPrivateNote")}</span>
                </button>
              ) : state.quickFilter !== "trash" ? (
                <>
                  <button
                    type="button"
                    onClick={() => onCreateNote(state.activeFolderId ?? undefined)}
                    className="h-10 px-4 rounded-xl bg-office-blue text-white text-[13.5px] font-semibold inline-flex items-center gap-1.5"
                  >
                    <Plus className="w-4 h-4" strokeWidth={2} />
                    <span>{t("view.newNoteAction")}</span>
                  </button>
                  {onOpenTemplates && (
                    <button
                      type="button"
                      onClick={onOpenTemplates}
                      className="h-10 px-3.5 rounded-xl bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-[13.5px] font-medium text-light-on-surface dark:text-dark-on-surface inline-flex items-center gap-1.5"
                    >
                      <LayoutTemplate className="w-4 h-4" strokeWidth={1.7} />
                      <span>{t("mobile.templates")}</span>
                    </button>
                  )}
                </>
              ) : null}
            </div>
          </div>
        ) : (
          <div role="list" className="flex flex-col gap-2.5">
            {showPinnedSection ? (
              <>
                <div className="px-1 pt-0.5 text-[11.5px] font-medium text-light-outline dark:text-dark-outline flex items-center gap-1">
                  <Pin className="w-3 h-3" strokeWidth={1.75} />
                  <span>
                    {t("mobile.pinnedSection")} · {pinnedNotes.length}
                  </span>
                </div>
                {pinnedNotes.map(renderNoteCard)}

                <div className="px-1 pt-2 text-[11.5px] font-medium text-light-outline dark:text-dark-outline">
                  {t("mobile.otherNotesSection")} · {regularNotes.length}
                </div>
                {regularNotes.map(renderNoteCard)}
              </>
            ) : (
              visibleNotes.map(renderNoteCard)
            )}
          </div>
        )}
      </div>

      {/* Floating Single-Hand New Note FAB */}
      {state.quickFilter !== "trash" && (
        <button
          type="button"
          onClick={handleFabClick}
          title={t("mobile.newNoteFabAria")}
          aria-label={t("mobile.newNoteFabAria")}
          className="absolute right-5 bottom-5 z-20 w-[52px] h-[52px] rounded-full bg-office-blue text-white shadow-[0_8px_24px_rgba(15,23,42,0.24)] active:scale-95 transition-transform flex items-center justify-center"
        >
          <Plus className="w-[23px] h-[23px]" strokeWidth={2.1} />
        </button>
      )}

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
            <div className="w-full max-w-[520px] max-h-[80dvh] rounded-t-[22px] bg-light-surface dark:bg-dark-surface border-t border-light-outline-variant dark:border-dark-outline-variant shadow-[0_-14px_40px_rgba(15,23,42,0.18)] dark:shadow-[0_-14px_40px_rgba(0,0,0,0.52)] flex flex-col overflow-hidden animate-fade-slide">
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
    </div>
  );
};
