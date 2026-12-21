import React, { useEffect, useMemo, useRef, useState } from "react";
import type { HostContext } from "@uoffice/plugin-sdk";
import {
  FileText,
  Lock,
  LockOpen,
  MessageSquare,
  MoreHorizontal,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from "lucide-react";
import {
  notesStore,
  useNotesState,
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
  onOpenNoteContextMenu,
}) => {
  const { locale, t } = useNotesI18n(ctx);
  const state = useNotesState();

  const [renameDraft, setRenameDraft] = useState("");
  const renameInputRef = useRef<HTMLInputElement | null>(null);
  const renameCancelledRef = useRef(false);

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

  // Recursive subtree note counts per folder (matches getVisibleNotes folder filtering)
  const folderNoteCounts = useMemo(() => {
    const validIds = new Set(state.folders.map((f) => f.id));
    const childrenByParent = new Map<string | null, string[]>();
    for (const folder of state.folders) {
      const parentKey =
        folder.parentId &&
        validIds.has(folder.parentId) &&
        folder.parentId !== folder.id
          ? folder.parentId
          : null;
      const list = childrenByParent.get(parentKey) ?? [];
      list.push(folder.id);
      childrenByParent.set(parentKey, list);
    }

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
      for (const childId of childrenByParent.get(folderId) ?? []) {
        total += compute(childId, stack);
      }
      stack.delete(folderId);
      subtree.set(folderId, total);
      return total;
    };

    for (const folder of state.folders) {
      compute(folder.id, new Set());
    }
    return subtree;
  }, [liveNotes, state.folders]);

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

  return (
    <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-white dark:bg-[#0D0E10] relative">
      {/* Crisp Editorial Header */}
      <header className="shrink-0 px-5 pt-3.5 pb-2.5 flex items-center justify-between gap-3 bg-white dark:bg-[#0D0E10]">
        <h1 className="m-0 text-[26px] leading-[32px] font-bold tracking-[-0.02em] text-[#111315] dark:text-[#F3F4F6] select-none">
          {t("mobile.notesTitle")}
        </h1>

        <button
          type="button"
          onClick={() => ctx.ui.openAiSidebar()}
          title={t("mobile.aiAssistantAria")}
          aria-label={t("mobile.aiAssistantAria")}
          className="w-9 h-9 -mr-1.5 rounded-full flex items-center justify-center text-[#525866] dark:text-[#9BA1AE] active:bg-black/[0.06] dark:active:bg-white/[0.08] transition-colors shrink-0"
        >
          <MessageSquare className="w-[20px] h-[20px]" strokeWidth={1.5} />
        </button>
      </header>

      {/* Soft Recessed Borderless Search Bar */}
      <div className="shrink-0 px-5 pb-3 bg-white dark:bg-[#0D0E10]">
        <div className="h-[38px] px-3 rounded-[11px] bg-[#F3F5F8] dark:bg-[#1D2026] flex items-center gap-2">
          <Search
            className="w-4 h-4 text-[#8D94A2] shrink-0"
            strokeWidth={1.6}
          />
          <input
            type="text"
            value={state.searchQuery}
            onChange={(e) => notesStore.setSearchQuery(e.target.value)}
            placeholder={t("mobile.searchPlaceholder")}
            aria-label={t("sidebar.searchAria")}
            className="flex-1 min-w-0 bg-transparent border-0 p-0 text-[14px] leading-[20px] text-[#111315] dark:text-[#F3F4F6] placeholder:text-[#8D94A2] focus:outline-none"
          />
          {state.searchQuery && (
            <button
              type="button"
              onClick={() => notesStore.setSearchQuery("")}
              title={t("sidebar.clearSearch")}
              aria-label={t("sidebar.clearSearch")}
              className="w-6 h-6 -mr-1 rounded-full flex items-center justify-center text-[#8D94A2] active:bg-black/[0.06] dark:active:bg-white/[0.1] shrink-0"
            >
              <X className="w-3.5 h-3.5" strokeWidth={1.75} />
            </button>
          )}
        </div>
      </div>

      {/* Underline Folder / Filter Tabs */}
      <nav
        aria-label={t("sidebar.navAria")}
        className="shrink-0 border-b border-black/[0.08] dark:border-white/[0.08] bg-white dark:bg-[#0D0E10]"
      >
        <div className="uo-mobile-tabs-scroll flex items-center gap-5 px-5 overflow-x-auto">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={tab.onSelect}
              className={`relative shrink-0 py-2.5 text-[14px] leading-[20px] whitespace-nowrap transition-colors select-none inline-flex items-baseline gap-1 ${
                tab.active
                  ? "text-[#111315] dark:text-[#F3F4F6] font-semibold"
                  : "text-[#6B7280] dark:text-[#9BA1AE] font-normal"
              }`}
            >
              <span>{tab.label}</span>
              <span
                className={`text-[12px] tabular-nums ${
                  tab.active
                    ? "text-[#1A56DB] dark:text-[#60A5FA] font-medium"
                    : "text-[#8D94A2]"
                }`}
              >
                {tab.count}
              </span>
              {tab.active && (
                <span
                  aria-hidden="true"
                  className="absolute left-0 right-0 bottom-0 h-[2px] rounded-full bg-[#1A56DB] dark:bg-[#60A5FA]"
                />
              )}
            </button>
          ))}
        </div>
      </nav>

      {/* Active Tag Filter Strip (if filtering by a tag) */}
      {state.activeTag && (
        <div className="shrink-0 px-5 py-2 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-2 bg-white dark:bg-[#0D0E10]">
          <span className="text-[12.5px] text-[#525866] dark:text-[#9BA1AE] truncate">
            #{state.activeTag}
          </span>
          <button
            type="button"
            onClick={() => notesStore.setActiveTag(null)}
            className="text-[12.5px] font-medium text-[#1A56DB] dark:text-[#60A5FA] inline-flex items-center gap-1 shrink-0"
          >
            <span>{t("sidebar.resetFilter")}</span>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Contextual Utility Strip for Trash / Unlocked Private Notes */}
      {state.quickFilter === "trash" && trashedCount > 0 && (
        <div className="shrink-0 px-5 py-2 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-2 bg-white dark:bg-[#0D0E10]">
          <span className="text-[12px] text-[#8D94A2] tabular-nums">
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
        <div className="shrink-0 px-5 py-2 border-b border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-2 bg-white dark:bg-[#0D0E10]">
          <span className="text-[12px] text-[#8D94A2] tabular-nums">
            {t("mobile.tabPrivate")} · {privateCount}
          </span>
          <button
            type="button"
            onClick={handleLockAllPrivate}
            className="text-[12.5px] font-medium text-[#1A56DB] dark:text-[#60A5FA] inline-flex items-center gap-1"
          >
            <Lock className="w-3.5 h-3.5" strokeWidth={1.6} />
            <span>{t("sidebar.lockAll")}</span>
          </button>
        </div>
      )}

      {/* Full-Bleed Pure-White Hairline Note List */}
      <div className="flex-1 min-h-0 overflow-y-auto bg-white dark:bg-[#0D0E10] pb-24">
        {visibleNotes.length === 0 ? (
          <div className="h-full min-h-[260px] flex flex-col items-center justify-center px-8 py-12 text-center gap-3">
            <div className="w-11 h-11 rounded-full bg-[#F3F5F8] dark:bg-[#1D2026] flex items-center justify-center text-[#8D94A2]">
              {state.quickFilter === "private" ? (
                <Lock className="w-5 h-5" strokeWidth={1.5} />
              ) : (
                <FileText className="w-5 h-5" strokeWidth={1.5} />
              )}
            </div>
            <div className="flex flex-col gap-1 max-w-[260px]">
              <p className="m-0 text-[15px] font-semibold text-[#111315] dark:text-[#F3F4F6]">
                {state.quickFilter === "trash"
                  ? t("view.emptyTrashTitle")
                  : state.quickFilter === "private"
                    ? t("view.emptyPrivateTitle")
                    : t("view.emptyNotesTitle")}
              </p>
              <p className="m-0 text-[13px] leading-[20px] text-[#8D94A2]">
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
                className="mt-1 h-9 px-4 rounded-full bg-[#F3F5F8] dark:bg-[#1D2026] text-[13.5px] font-medium text-[#111315] dark:text-[#F3F4F6]"
              >
                {t("view.viewAllNotes")}
              </button>
            ) : state.quickFilter === "private" ? (
              <button
                type="button"
                onClick={onCreatePrivateNote}
                className="mt-1 h-9 px-4 rounded-full bg-[#1A56DB] text-white text-[13.5px] font-medium inline-flex items-center gap-1.5"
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
              const folderLabel = notesStore.getFolderName(note.folderId);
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
                  className="relative px-5 py-4 bg-white dark:bg-[#0D0E10] active:bg-[#F7F8FA] dark:active:bg-white/[0.04] transition-colors cursor-pointer select-none"
                >
                  {/* Row Top: Optional Lock + Title + Relative Time */}
                  <div className="flex items-baseline justify-between gap-3">
                    <div className="flex items-center gap-1.5 min-w-0 flex-1">
                      {note.isPrivate &&
                        (isLocked ? (
                          <Lock
                            className="w-3.5 h-3.5 shrink-0 text-[#1A56DB] dark:text-[#60A5FA]"
                            strokeWidth={1.75}
                            aria-label={t("sidebar.lockedAria")}
                          />
                        ) : (
                          <LockOpen
                            className="w-3.5 h-3.5 shrink-0 text-[#1A56DB] dark:text-[#60A5FA]"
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
                            className="w-full h-7 px-2 rounded-md bg-[#F3F5F8] dark:bg-[#1D2026] border border-[#1A56DB] text-[15px] font-semibold text-[#111315] dark:text-[#F3F4F6] focus:outline-none"
                          />
                        </form>
                      ) : (
                        <span className="text-[15.5px] leading-[22px] font-semibold text-[#111315] dark:text-[#F3F4F6] truncate">
                          {note.title || t("common.untitledNote")}
                        </span>
                      )}
                    </div>

                    <span className="text-[12px] leading-[18px] tabular-nums text-[#8D94A2] shrink-0">
                      {formatRelativeTime(note.updatedAt, locale)}
                    </span>
                  </div>

                  {/* 2-Line Editorial Excerpt */}
                  <p className="mt-1.5 mb-0 text-[13.5px] leading-[21px] text-[#525866] dark:text-[#9BA1AE] line-clamp-2 uo-mobile-reading-font">
                    {excerpt}
                  </p>

                  {/* Meta Footer: Pinned Badge + Folder Name + Inline More Button */}
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0 text-[12px] leading-[18px] text-[#8D94A2]">
                      {note.pinned && !note.trashed && (
                        <span className="text-[#1A56DB] dark:text-[#60A5FA] font-medium shrink-0">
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
                      className="w-7 h-7 -mr-1.5 rounded-full flex items-center justify-center text-[#8D94A2] active:bg-black/[0.06] dark:active:bg-white/[0.1] shrink-0 transition-colors"
                    >
                      <MoreHorizontal className="w-4 h-4" strokeWidth={1.6} />
                    </button>
                  </div>

                  {/* Indented Hairline Divider */}
                  {!isLast && (
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute bottom-0 left-5 right-5 h-px bg-black/[0.06] dark:bg-white/[0.08]"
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
          className="absolute right-5 bottom-5 z-20 w-[50px] h-[50px] rounded-full bg-[#1A56DB] text-white shadow-[0_8px_22px_rgba(26,86,219,0.26)] active:scale-95 transition-transform flex items-center justify-center"
        >
          <Plus className="w-[22px] h-[22px]" strokeWidth={2} />
        </button>
      )}
    </div>
  );
};
