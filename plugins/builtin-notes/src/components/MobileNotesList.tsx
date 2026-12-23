import React, { useEffect, useMemo, useRef, useState } from "react";
import type { HostContext } from "@uoffice/plugin-sdk";
import {
  Check,
  FileText,
  Folder,
  FolderPlus,
  LayoutTemplate,
  Lock,
  LockOpen,
  MessageSquare,
  MoreHorizontal,
  Pencil,
  Plus,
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
  onOpenNoteContextMenu: (
    note: NoteRecord,
    position: { x: number; y: number }
  ) => void;
}

interface MobileTabItem {
  id: string;
  label: string;
  count: number;
  active: boolean;
  onSelect: () => void;
}

export const MobileNotesList: React.FC<MobileNotesListProps> = ({
  ctx,
  renamingNoteId = null,
  onFinishRenameNote,
  onOpenNote,
  onCreateNote,
  onCreatePrivateNote,
  onOpenTemplates,
  onOpenNoteContextMenu,
}) => {
  const { locale, t } = useNotesI18n(ctx);
  const state = useNotesState();

  const [renameDraft, setRenameDraft] = useState("");
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const renameCancelledRef = useRef(false);

  const [folderManagerOpen, setFolderManagerOpen] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [folderRenameDraft, setFolderRenameDraft] = useState("");
  const folderRenameInputRef = useRef<HTMLInputElement | null>(null);
  const folderRenameCancelledRef = useRef(false);

  useEffect(() => {
    if (!folderManagerOpen) {
      setNewFolderName("");
      setRenamingFolderId(null);
      setFolderRenameDraft("");
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (renamingFolderId) {
          folderRenameCancelledRef.current = true;
          setRenamingFolderId(null);
          setFolderRenameDraft("");
        } else {
          setFolderManagerOpen(false);
        }
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [folderManagerOpen, renamingFolderId]);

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

  // Build parent -> children map and recursive subtree note counts per folder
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

  const tabs: MobileTabItem[] = useMemo(() => {
    const list: MobileTabItem[] = [
      {
        id: "all",
        label: t("mobile.tabAll"),
        count: liveNotes.length,
        active:
          state.quickFilter === "all" &&
          !state.activeFolderId &&
          !state.activeTag,
        onSelect: () => notesStore.setQuickFilter("all"),
      },
    ];

    for (const folder of state.folders) {
      list.push({
        id: `folder:${folder.id}`,
        label: folder.name,
        count: folderNoteCounts.get(folder.id) ?? 0,
        active:
          state.quickFilter === "all" &&
          state.activeFolderId === folder.id &&
          !state.activeTag,
        onSelect: () => notesStore.setActiveFolderId(folder.id),
      });
    }

    list.push(
      {
        id: "starred",
        label: t("mobile.tabStarred"),
        count: starredCount,
        active: state.quickFilter === "starred",
        onSelect: () => notesStore.setQuickFilter("starred"),
      },
      {
        id: "private",
        label: t("mobile.tabPrivate"),
        count: privateCount,
        active: state.quickFilter === "private",
        onSelect: () => notesStore.setQuickFilter("private"),
      },
      {
        id: "trash",
        label: t("mobile.tabTrash"),
        count: trashedCount,
        active: state.quickFilter === "trash",
        onSelect: () => notesStore.setQuickFilter("trash"),
      }
    );

    return list;
  }, [
    folderNoteCounts,
    liveNotes.length,
    privateCount,
    starredCount,
    state.activeFolderId,
    state.activeTag,
    state.folders,
    state.quickFilter,
    t,
    trashedCount,
  ]);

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

  const handleStartFolderRename = (folder: FolderRecord, e: React.MouseEvent) => {
    e.stopPropagation();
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

  return (
    <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-light-background dark:bg-dark-background relative">
      {/* Crisp Editorial Header */}
      <header className="shrink-0 px-5 pt-3.5 pb-2.5 flex items-center justify-between gap-2 bg-light-background dark:bg-dark-background">
        <h1 className="m-0 text-[26px] leading-[32px] font-bold tracking-[-0.02em] text-light-on-surface dark:text-dark-on-surface select-none truncate">
          {t("mobile.notesTitle")}
        </h1>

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

          <button
            type="button"
            onClick={() => setFolderManagerOpen(true)}
            title={t("mobile.manageFolders")}
            aria-label={t("mobile.manageFolders")}
            className="w-9 h-9 rounded-full flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container-high dark:active:bg-dark-surface-container-high transition-colors shrink-0"
          >
            <FolderPlus className="w-[19px] h-[19px]" strokeWidth={1.6} />
          </button>

          <button
            type="button"
            onClick={() => ctx.ui.openAiSidebar()}
            title={t("mobile.aiAssistantAria")}
            aria-label={t("mobile.aiAssistantAria")}
            className="w-9 h-9 -mr-1.5 rounded-full flex items-center justify-center text-light-on-surface-variant dark:text-dark-on-surface-variant active:bg-light-surface-container-high dark:active:bg-dark-surface-container-high transition-colors shrink-0"
          >
            <MessageSquare className="w-[20px] h-[20px]" strokeWidth={1.5} />
          </button>
        </div>
      </header>

      {/* Soft Recessed Borderless Search Bar */}
      <div className="shrink-0 px-5 pb-3 bg-light-background dark:bg-dark-background">
        <div className="h-[38px] px-3 rounded-[11px] bg-light-surface-container dark:bg-dark-surface-container flex items-center gap-2">
          <Search
            className="w-4 h-4 text-light-outline dark:text-dark-outline shrink-0"
            strokeWidth={1.6}
          />
          <input
            type="text"
            value={state.searchQuery}
            onChange={(e) => notesStore.setSearchQuery(e.target.value)}
            placeholder={t("mobile.searchPlaceholder")}
            aria-label={t("sidebar.searchAria")}
            className="flex-1 min-w-0 bg-transparent border-0 p-0 text-[14px] leading-[20px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none"
          />
          {state.searchQuery && (
            <button
              type="button"
              onClick={() => notesStore.setSearchQuery("")}
              title={t("sidebar.clearSearch")}
              aria-label={t("sidebar.clearSearch")}
              className="w-6 h-6 -mr-1 rounded-full flex items-center justify-center text-light-outline dark:text-dark-outline active:bg-light-surface-container-high dark:active:bg-dark-surface-container-high shrink-0"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          )}
        </div>
      </div>

      {/* Underline Folder / Filter Tabs */}
      <nav
        aria-label={t("sidebar.navAria")}
        className="shrink-0 border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-background dark:bg-dark-background"
      >
        <div className="uo-mobile-tabs-scroll flex items-center gap-5 px-5 overflow-x-auto">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={tab.onSelect}
              className={`relative shrink-0 py-2.5 text-[14px] leading-[20px] whitespace-nowrap transition-colors select-none inline-flex items-baseline gap-1 ${
                tab.active
                  ? "text-light-on-surface dark:text-dark-on-surface font-semibold"
                  : "text-light-on-surface-variant dark:text-dark-on-surface-variant font-normal"
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`text-[12px] tabular-nums ${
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

      {/* Active Tag Filter Strip (if filtering by a tag) */}
      {state.activeTag && (
        <div className="shrink-0 px-5 py-2 border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-2 bg-light-background dark:bg-dark-background">
          <span className="text-[12.5px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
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

      {/* Contextual Utility Strip for Trash / Unlocked Private Notes */}
      {state.quickFilter === "trash" && trashedCount > 0 && (
        <div className="shrink-0 px-5 py-2 border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-2 bg-light-background dark:bg-dark-background">
          <span className="text-[12px] text-light-outline dark:text-dark-outline tabular-nums">
            {t("mobile.tabTrash")} · {trashedCount}
          </span>
          <button
            type="button"
            onClick={() => void handleEmptyTrash()}
            className="text-[12.5px] font-medium text-light-error dark:text-dark-error inline-flex items-center gap-1"
          >
            <Trash2 className="w-3.5 h-3.5" strokeWidth={1.6} />
            <span>{t("sidebar.emptyTrashBtn")}</span>
          </button>
        </div>
      )}

      {state.quickFilter === "private" && state.unlockedNoteIds.length > 0 && (
        <div className="shrink-0 px-5 py-2 border-b border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-between gap-2 bg-light-background dark:bg-dark-background">
          <span className="text-[12px] text-light-outline dark:text-dark-outline tabular-nums">
            {t("mobile.tabPrivate")} · {privateCount}
          </span>
          <button
            type="button"
            onClick={handleLockAllPrivate}
            className="text-[12.5px] font-medium text-office-blue dark:text-dark-primary inline-flex items-center gap-1"
          >
            <Lock className="w-3.5 h-3.5" strokeWidth={1.6} />
            <span>{t("sidebar.lockAll")}</span>
          </button>
        </div>
      )}

      {/* Full-Bleed Hairline Note List */}
      <div className="flex-1 min-h-0 overflow-y-auto bg-light-background dark:bg-dark-background pb-24">
        {visibleNotes.length === 0 ? (
          <div className="h-full min-h-[260px] flex flex-col items-center justify-center px-8 py-12 text-center gap-3">
            <div className="w-11 h-11 rounded-full bg-light-surface-container dark:bg-dark-surface-container flex items-center justify-center text-light-outline dark:text-dark-outline">
              {state.quickFilter === "private" ? (
                <Lock className="w-5 h-5" strokeWidth={1.5} />
              ) : (
                <FileText className="w-5 h-5" strokeWidth={1.5} />
              )}
            </div>
            <div className="flex flex-col gap-1 max-w-[260px]">
              <p className="m-0 text-[15px] font-semibold text-light-on-surface dark:text-dark-on-surface">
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
            {state.searchQuery.trim() || state.activeTag ? (
              <button
                type="button"
                onClick={() => {
                  notesStore.setSearchQuery("");
                  notesStore.setQuickFilter("all");
                }}
                className="mt-1 h-9 px-4 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[13.5px] font-medium text-light-on-surface dark:text-dark-on-surface"
              >
                {t("view.viewAllNotes")}
              </button>
            ) : state.quickFilter === "private" ? (
              <button
                type="button"
                onClick={onCreatePrivateNote}
                className="mt-1 h-9 px-4 rounded-full bg-office-blue text-white text-[13.5px] font-medium inline-flex items-center gap-1.5"
              >
                <Lock className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>{t("view.newPrivateNote")}</span>
              </button>
            ) : null}
          </div>
        ) : (
          <div role="list">
            {visibleNotes.map((note, idx) => {
              const isLocked = notesStore.isNoteLocked(note);
              const isRenamingThis = renamingNoteId === note.id;
              const folderLabel =
                note.trashed && note.trashedFromPath
                  ? note.trashedFromPath
                  : notesStore.getFolderName(note.folderId);
              const excerpt = isLocked
                ? t("mobile.lockedExcerpt")
                : extractSnippet(note.content, 110) || t("sidebar.blankNote");
              const isLast = idx === visibleNotes.length - 1;

              return (
                <div
                  key={note.id}
                  role="listitem"
                  onClick={() => {
                    if (isRenamingThis) return;
                    onOpenNote(note.id);
                  }}
                  className="relative px-5 py-4 bg-light-background dark:bg-dark-background active:bg-light-surface-container-low dark:active:bg-dark-surface-container-low transition-colors cursor-pointer select-none"
                >
                  {/* Row Top: Optional Lock + Title + Relative Time */}
                  <div className="flex items-baseline justify-between gap-3">
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      {note.isPrivate &&
                        (isLocked ? (
                          <Lock
                            className="w-3.5 h-3.5 shrink-0 text-office-blue dark:text-dark-primary"
                            strokeWidth={1.75}
                            aria-label={t("sidebar.lockedAria")}
                          />
                        ) : (
                          <LockOpen
                            className="w-3.5 h-3.5 shrink-0 text-office-blue dark:text-dark-primary"
                            strokeWidth={1.75}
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

                    <span className="text-[12px] leading-[18px] tabular-nums text-light-outline dark:text-dark-outline shrink-0">
                      {formatRelativeTime(note.updatedAt, locale)}
                    </span>
                  </div>

                  {/* 2-Line Editorial Excerpt */}
                  <p className="mt-1.5 mb-0 text-[13.5px] leading-[21px] text-light-on-surface-variant dark:text-dark-on-surface-variant line-clamp-2 uo-mobile-reading-font">
                    {excerpt}
                  </p>

                  {/* Meta Footer: Pinned Badge + Folder Name + Inline More Button */}
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 text-[12px] leading-[18px] text-light-outline dark:text-dark-outline">
                      {note.pinned && !note.trashed && (
                        <span className="text-office-blue dark:text-dark-primary font-medium shrink-0">
                          {t("mobile.pinnedBadge")}
                        </span>
                      )}
                      {note.starred && !note.trashed && (
                        <Star
                          className="w-3 h-3 shrink-0 text-amber-500"
                          fill="currentColor"
                        />
                      )}
                      <span className="truncate">{folderLabel}</span>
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
                      className="w-7 h-7 -mr-1.5 rounded-full flex items-center justify-center text-light-outline dark:text-dark-outline active:bg-light-surface-container-high dark:active:bg-dark-surface-container-high shrink-0 transition-colors"
                    >
                      <MoreHorizontal className="w-4 h-4" strokeWidth={1.6} />
                    </button>
                  </div>

                  {/* Indented Hairline Divider */}
                  {!isLast && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-0 left-5 right-5 h-px bg-light-outline-variant dark:bg-dark-outline-variant"
                    />
                  )}
                </div>
              );
            })}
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
          className="absolute right-5 bottom-5 z-20 w-[50px] h-[50px] rounded-full bg-office-blue text-white shadow-[0_8px_22px_rgba(15,23,42,0.22)] active:scale-95 transition-transform flex items-center justify-center"
        >
          <Plus className="w-[22px] h-[22px]" strokeWidth={2} />
        </button>
      )}

      {/* Lightweight Mobile Folder Manager Bottom Sheet */}
      {folderManagerOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="mobile-folder-manager-title"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) {
              setFolderManagerOpen(false);
            }
          }}
          className="fixed inset-0 z-40 flex items-end justify-center bg-black/35 backdrop-blur-[2px]"
        >
          <div className="w-full max-w-[480px] max-h-[75vh] rounded-t-2xl bg-light-surface dark:bg-dark-surface border-t border-light-outline-variant dark:border-dark-outline-variant shadow-[0_-12px_36px_rgba(15,23,42,0.16)] dark:shadow-[0_-12px_36px_rgba(0,0,0,0.45)] flex flex-col overflow-hidden animate-fade-slide">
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
              className="px-5 py-3 flex items-center gap-2 border-b border-light-outline-variant dark:border-dark-outline-variant shrink-0"
            >
              <input
                type="text"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                placeholder={t("mobile.newFolderPlaceholder")}
                className="flex-1 min-w-0 h-9 px-3 rounded-[10px] bg-light-surface-container dark:bg-dark-surface-container text-[14px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none focus:ring-1 focus:ring-office-blue dark:focus:ring-dark-primary"
              />
              <button
                type="submit"
                disabled={!newFolderName.trim()}
                className="h-9 px-3.5 rounded-[10px] bg-office-blue text-white text-[13.5px] font-medium shrink-0 disabled:opacity-45 active:opacity-90 transition-opacity"
              >
                {t("mobile.createFolder")}
              </button>
            </form>

            {/* Folders List */}
            <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2 pb-6">
              {orderedFolders.map(({ folder, depth }) => {
                const isRenaming = renamingFolderId === folder.id;
                const count = folderNoteCounts.get(folder.id) ?? 0;
                const isActive =
                  state.quickFilter === "all" &&
                  state.activeFolderId === folder.id &&
                  !state.activeTag;

                return (
                  <div
                    key={folder.id}
                    onClick={() => {
                      if (isRenaming) return;
                      notesStore.setActiveFolderId(folder.id);
                      setFolderManagerOpen(false);
                    }}
                    style={{ paddingLeft: `${12 + depth * 16}px` }}
                    className={`min-h-[44px] pr-2 py-1.5 rounded-[10px] flex items-center justify-between gap-2 transition-colors ${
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
                          className="flex-1 min-w-0 h-8 px-2.5 rounded-md bg-light-background dark:bg-dark-background border border-office-blue dark:border-dark-primary text-[14px] text-light-on-surface dark:text-dark-on-surface focus:outline-none"
                        />
                        <button
                          type="submit"
                          onMouseDown={(e) => e.preventDefault()}
                          title={t("sidebar.confirmCreate")}
                          aria-label={t("sidebar.confirmCreate")}
                          className="w-8 h-8 rounded-md bg-office-blue text-white flex items-center justify-center shrink-0"
                        >
                          <Check className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onMouseDown={(e) => e.preventDefault()}
                          onClick={handleCancelFolderRename}
                          title={t("common.cancel")}
                          aria-label={t("common.cancel")}
                          className="w-8 h-8 rounded-md flex items-center justify-center text-light-outline dark:text-dark-outline active:bg-light-surface-container dark:active:bg-dark-surface-container shrink-0"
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
                            strokeWidth={1.65}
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
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
