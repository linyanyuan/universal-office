import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { PluginViewProps } from "@uoffice/plugin-sdk";
import {
  FileText,
  FileUp,
  Hash,
  LayoutTemplate,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import {
  notesStore,
  useNotesState,
  type NoteRecord,
  type NoteSnapshot,
} from "./store";
import {
  countWords,
  estimateReadingMinutes,
  extractTocHeadings,
  formatRelativeTime,
} from "./markdownUtils";
import type { NoteTemplate } from "./templates";
import { nt, useNotesI18n } from "./i18n";
import {
  TiptapMarkdownEditor,
  type TiptapMarkdownEditorHandle,
} from "./editor/TiptapMarkdownEditor";
import { NotesSidebar } from "./components/NotesSidebar";
import { MobileNotesList } from "./components/MobileNotesList";
import { NotesHeader } from "./components/NotesHeader";
import { OutlinePanel } from "./components/OutlinePanel";
import { NoteContextMenu } from "./components/NoteContextMenu";
import {
  PrivateLockModal,
  type PrivateLockModalMode,
} from "./components/PrivateLockModal";
import { PrivateNoteGate } from "./components/PrivateNoteGate";
import { VersionHistoryDrawer } from "./components/VersionHistoryDrawer";
import { TemplatePickerModal } from "./components/TemplatePickerModal";

function sanitizeFilename(title: string): string {
  const cleaned = title.replace(/[\\/:*?"<>|]+/g, "_").trim();
  return cleaned || nt("common.untitledNote");
}

function parseImportedMarkdown(
  rawText: string,
  fileName: string
): { title: string; content: string } {
  const fallbackTitle =
    fileName.replace(/\.(md|markdown|txt)$/i, "").trim() || nt("common.importedNote");
  const normalized = rawText.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n");
  const lines = normalized.split("\n");

  const firstNonEmptyIdx = lines.findIndex((line) => line.trim().length > 0);
  if (firstNonEmptyIdx >= 0) {
    const firstLine = lines[firstNonEmptyIdx].trim();
    if (/^#\s+/.test(firstLine)) {
      const headingTitle = firstLine.replace(/^#\s+/, "").trim();
      let restStart = firstNonEmptyIdx + 1;
      while (restStart < lines.length && lines[restStart].trim() === "") {
        restStart += 1;
      }
      return {
        title: headingTitle || fallbackTitle,
        content: lines.slice(restStart).join("\n"),
      };
    }
  }

  return {
    title: fallbackTitle,
    content: normalized.trim(),
  };
}

function buildExportMarkdown(note: NoteRecord): string {
  const title = note.title.trim() || nt("common.untitledNote");
  const content = note.content;
  if (content.trimStart().startsWith("# ")) {
    return content;
  }
  return content.trim() ? `# ${title}\n\n${content}` : `# ${title}\n`;
}

interface ContextMenuState {
  noteId: string;
  position: { x: number; y: number };
}

interface LockModalState {
  mode: PrivateLockModalMode;
  targetNoteId?: string;
  createPrivateAfterSetup?: boolean;
  createPrivateAfterVerify?: boolean;
  enablePrivateAfterVerify?: boolean;
}

export const NotesView: React.FC<PluginViewProps> = ({
  ctx,
  layoutMode,
  openedFile,
  params,
}) => {
  const { locale, t } = useNotesI18n(ctx);
  const state = useNotesState();
  const editorRef = useRef<TiptapMarkdownEditorHandle | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const lastOpenedHandleRef = useRef<string | null>(null);
  const focusModeMountedRef = useRef(false);
  const focusModeActiveRef = useRef(state.focusMode);
  focusModeActiveRef.current = state.focusMode;

  const [addingTag, setAddingTag] = useState(false);
  const [tagDraft, setTagDraft] = useState("");
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [renamingNoteId, setRenamingNoteId] = useState<string | null>(null);
  const [lockModal, setLockModal] = useState<LockModalState | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [mobileOutlineOpen, setMobileOutlineOpen] = useState(false);
  const [mobileScreen, setMobileScreen] = useState<"list" | "doc">(() =>
    params?.noteId || openedFile ? "doc" : "list"
  );
  const [mobileEditing, setMobileEditing] = useState(false);

  const isMobile = layoutMode === "mobile";

  // Refs for stable host event subscriptions (host:mobile-back / notes:open / notes:create)
  const isMobileRef = useRef(isMobile);
  isMobileRef.current = isMobile;
  const mobileScreenRef = useRef(mobileScreen);
  mobileScreenRef.current = mobileScreen;
  const mobileEditingRef = useRef(mobileEditing);
  mobileEditingRef.current = mobileEditing;
  const mobileOutlineOpenRef = useRef(mobileOutlineOpen);
  mobileOutlineOpenRef.current = mobileOutlineOpen;
  const historyOpenRef = useRef(historyOpen);
  historyOpenRef.current = historyOpen;
  const addingTagRef = useRef(addingTag);
  addingTagRef.current = addingTag;
  const contextMenuRef = useRef(contextMenu);
  contextMenuRef.current = contextMenu;
  const lockModalRef = useRef(lockModal);
  lockModalRef.current = lockModal;
  const templateModalOpenRef = useRef(templateModalOpen);
  templateModalOpenRef.current = templateModalOpen;

  // Keep mobile overlay drawers & editing state clean when layout mode changes
  useEffect(() => {
    setMobileSidebarOpen(false);
    setMobileOutlineOpen(false);
    setMobileEditing(false);
  }, [isMobile]);

  // Emit host:mobile-immersive cleanly whenever entering/leaving mobile doc screen or unmounting
  const shouldBeMobileImmersive = isMobile && mobileScreen === "doc";
  const mobileImmersiveEmittedRef = useRef(false);

  useEffect(() => {
    if (shouldBeMobileImmersive) {
      mobileImmersiveEmittedRef.current = true;
      ctx.events.emit("host:mobile-immersive", { immersive: true });
    } else if (mobileImmersiveEmittedRef.current) {
      mobileImmersiveEmittedRef.current = false;
      ctx.events.emit("host:mobile-immersive", { immersive: false });
    }
  }, [ctx, shouldBeMobileImmersive]);

  useEffect(() => {
    return () => {
      if (mobileImmersiveEmittedRef.current) {
        mobileImmersiveEmittedRef.current = false;
        ctx.events.emit("host:mobile-immersive", { immersive: false });
      }
    };
  }, [ctx]);

  // Subscribe to host:mobile-back & external notes:open / notes:create events
  useEffect(() => {
    const subBack = ctx.events.on("host:mobile-back", (payload) => {
      if (!isMobileRef.current) return;
      const markHandled = () => {
        if (payload && typeof payload === "object") {
          (payload as { handled?: boolean }).handled = true;
        }
      };

      if (contextMenuRef.current) {
        setContextMenu(null);
        markHandled();
        return;
      }
      if (lockModalRef.current) {
        setLockModal(null);
        markHandled();
        return;
      }
      if (templateModalOpenRef.current) {
        setTemplateModalOpen(false);
        markHandled();
        return;
      }
      if (mobileScreenRef.current !== "doc") return;

      if (mobileOutlineOpenRef.current) {
        setMobileOutlineOpen(false);
        markHandled();
        return;
      }
      if (historyOpenRef.current) {
        setHistoryOpen(false);
        markHandled();
        return;
      }
      if (addingTagRef.current) {
        setAddingTag(false);
        setTagDraft("");
        markHandled();
        return;
      }
      if (mobileEditingRef.current) {
        editorRef.current?.blurEditor();
        setMobileEditing(false);
        markHandled();
        return;
      }

      setMobileScreen("list");
      markHandled();
    });

    const subOpen = ctx.events.on("notes:open", () => {
      if (!isMobileRef.current) return;
      setMobileOutlineOpen(false);
      setHistoryOpen(false);
      setMobileEditing(false);
      setMobileScreen("doc");
    });

    const subCreate = ctx.events.on("notes:create", () => {
      if (!isMobileRef.current) return;
      setMobileOutlineOpen(false);
      setHistoryOpen(false);
      setMobileScreen("doc");
      setMobileEditing(true);
    });

    return () => {
      subBack.dispose();
      subOpen.dispose();
      subCreate.dispose();
    };
  }, [ctx]);

  useEffect(() => {
    notesStore.bindContext(ctx);
    void notesStore.hydrate(ctx);
  }, [ctx]);

  // Broadcast Focus Mode changes to host shell so AI Copilot / chrome collapses and restores cleanly
  useEffect(() => {
    if (!focusModeMountedRef.current) {
      focusModeMountedRef.current = true;
      if (state.focusMode) {
        ctx.events.emit("host:focus-mode", { enabled: true });
      }
      return;
    }
    ctx.events.emit("host:focus-mode", { enabled: state.focusMode });
  }, [ctx, state.focusMode]);

  // Always restore host shell if view unmounts while Focus Mode is active
  useEffect(() => {
    return () => {
      if (focusModeActiveRef.current) {
        notesStore.setFocusMode(false);
        ctx.events.emit("host:focus-mode", { enabled: false });
      }
    };
  }, [ctx]);

  // Press Escape to exit Focus Mode when no modal/menu/composer intercepts it
  useEffect(() => {
    if (!state.focusMode) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !templateModalOpen &&
        !lockModal &&
        !contextMenu &&
        !addingTag
      ) {
        notesStore.setFocusMode(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [state.focusMode, templateModalOpen, lockModal, contextMenu, addingTag]);

  // Honor external navigation params (e.g., global Ctrl+K search opening a specific note)
  useEffect(() => {
    const noteId = typeof params?.noteId === "string" ? params.noteId : null;
    if (noteId) {
      notesStore.setActiveNoteId(noteId);
      if (isMobile) {
        setMobileOutlineOpen(false);
        setHistoryOpen(false);
        setMobileEditing(false);
        setMobileScreen("doc");
      }
    }
  }, [params, isMobile]);

  // Support opening a local .md / .txt file directly into the notebook
  useEffect(() => {
    if (!openedFile || lastOpenedHandleRef.current === openedFile.handleId) return;
    lastOpenedHandleRef.current = openedFile.handleId;

    void (async () => {
      try {
        const bytes = await ctx.files.readBinary(openedFile);
        const text = new TextDecoder("utf-8").decode(bytes);
        const { title, content } = parseImportedMarkdown(text, openedFile.name);
        const created = notesStore.createNote({
          title,
          content,
          folderId: state.activeFolderId ?? undefined,
        });
        if (isMobileRef.current) {
          setMobileOutlineOpen(false);
          setHistoryOpen(false);
          setMobileEditing(false);
          setMobileScreen("doc");
        }
        ctx.ui.toast(nt("toast.importedSingle", { title: created.title }), "success");
      } catch {
        ctx.ui.toast(nt("toast.readFileFailed", { name: openedFile.name }), "error");
      }
    })();
  }, [ctx, openedFile, state.activeFolderId]);

  // Reset inline tag composer when switching notes
  useEffect(() => {
    setAddingTag(false);
    setTagDraft("");
  }, [state.activeNoteId]);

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

  const isTreeMode =
    state.sidebarViewMode === "tree" &&
    state.quickFilter === "all" &&
    !state.activeTag &&
    !state.searchQuery.trim();

  // Resolve the note displayed on canvas:
  // - In Unified Tree Mode, keep the active non-trashed note open even when clicking folders
  // - In Flat List / Filtered Mode, stay strictly within visibleNotes
  const activeNote: NoteRecord | null = useMemo(() => {
    if (isTreeMode) {
      const nonTrashed = state.notes.filter((n) => !n.trashed);
      if (nonTrashed.length === 0) return null;
      return (
        nonTrashed.find((n) => n.id === state.activeNoteId) ??
        nonTrashed[0] ??
        null
      );
    }
    if (visibleNotes.length === 0) return null;
    const exact = visibleNotes.find((n) => n.id === state.activeNoteId);
    return exact ?? visibleNotes[0] ?? notesStore.getActiveNote() ?? null;
  }, [isTreeMode, state.notes, visibleNotes, state.activeNoteId]);

  const isActiveNoteLocked = useMemo(
    () => Boolean(activeNote && notesStore.isNoteLocked(activeNote)),
    [activeNote, state.unlockedNoteIds]
  );

  const hasVaultPassword = Boolean(state.vaultLock?.passwordHash);

  const activeFolderName = useMemo(
    () => (activeNote ? notesStore.getFolderName(activeNote.folderId) : ""),
    [activeNote, state.folders]
  );

  const activeFolderPath = useMemo(
    () => (activeNote ? notesStore.getFolderPath(activeNote.folderId) : []),
    [activeNote, state.folders]
  );

  const activeNoteSnapshots = useMemo(
    () => (activeNote ? notesStore.getSnapshots(activeNote.id) : []),
    [activeNote, state.snapshotsByNoteId]
  );

  const wordCount = useMemo(
    () => (activeNote && !isActiveNoteLocked ? countWords(activeNote.content) : 0),
    [activeNote?.content, isActiveNoteLocked]
  );

  const readingMinutes = useMemo(
    () => estimateReadingMinutes(wordCount),
    [wordCount]
  );

  const headings = useMemo(
    () =>
      activeNote && !isActiveNoteLocked
        ? extractTocHeadings(activeNote.content)
        : [],
    [activeNote?.content, isActiveNoteLocked]
  );

  const contextMenuNote = useMemo(
    () =>
      contextMenu
        ? state.notes.find((n) => n.id === contextMenu.noteId) ?? null
        : null,
    [contextMenu, state.notes]
  );

  const lockModalTargetNote = useMemo(
    () =>
      lockModal?.targetNoteId
        ? state.notes.find((n) => n.id === lockModal.targetNoteId) ?? null
        : null,
    [lockModal, state.notes]
  );

  const focusTitleSoon = useCallback(() => {
    requestAnimationFrame(() => {
      titleInputRef.current?.focus();
      titleInputRef.current?.select();
    });
  }, []);

  const getEditorHtml = useCallback(
    () => editorRef.current?.getHtml() ?? "",
    []
  );

  const handleCreateNote = useCallback(
    (folderId?: string) => {
      if (state.searchQuery.trim()) {
        notesStore.setSearchQuery("");
      }
      if (
        state.quickFilter === "starred" ||
        state.quickFilter === "trash" ||
        state.quickFilter === "private"
      ) {
        notesStore.setQuickFilter("all");
      }

      const targetFolderId = folderId ?? state.activeFolderId ?? undefined;
      const created = notesStore.createNote({
        title: nt("common.untitledNote"),
        content: "",
        folderId: targetFolderId,
        tags: state.activeTag ? [state.activeTag] : [],
      });

      if (isMobile) {
        setMobileSidebarOpen(false);
        setMobileOutlineOpen(false);
        setHistoryOpen(false);
        setMobileScreen("doc");
        setMobileEditing(true);
      }

      ctx.ui.toast(nt("toast.noteCreated", { title: created.title }), "success");
      focusTitleSoon();
    },
    [
      ctx,
      focusTitleSoon,
      isMobile,
      state.activeFolderId,
      state.activeTag,
      state.quickFilter,
      state.searchQuery,
    ]
  );

  const handleCreateFromTemplate = useCallback(
    (template: NoteTemplate | null) => {
      if (state.searchQuery.trim()) {
        notesStore.setSearchQuery("");
      }
      if (
        state.quickFilter === "starred" ||
        state.quickFilter === "trash" ||
        state.quickFilter === "private"
      ) {
        notesStore.setQuickFilter("all");
      }

      const tags = template
        ? [
            ...template.tags,
            ...(state.activeTag ? [state.activeTag] : []),
          ]
        : state.activeTag
          ? [state.activeTag]
          : [];

      const created = notesStore.createNote({
        title: template ? template.defaultTitle : nt("common.untitledNote"),
        content: template ? template.content : "",
        folderId: state.activeFolderId ?? undefined,
        tags,
      });

      if (isMobile) {
        setMobileSidebarOpen(false);
        setMobileOutlineOpen(false);
        setHistoryOpen(false);
        setMobileScreen("doc");
        setMobileEditing(true);
      }

      ctx.ui.toast(
        template
          ? nt("toast.noteCreatedFromTemplate", { name: template.name })
          : nt("toast.noteCreated", { title: created.title }),
        "success"
      );
      focusTitleSoon();
    },
    [
      ctx,
      focusTitleSoon,
      isMobile,
      state.activeFolderId,
      state.activeTag,
      state.quickFilter,
      state.searchQuery,
    ]
  );

  const handleCreatePrivateNote = useCallback(() => {
    if (!notesStore.hasVaultPassword()) {
      setLockModal({ mode: "setup", createPrivateAfterSetup: true });
      return;
    }

    if (!notesStore.hasSessionPassword()) {
      ctx.ui.toast(nt("toast.verifyPrivatePassword"), "info");
      setLockModal({ mode: "verify-remove", createPrivateAfterVerify: true });
      return;
    }

    if (state.searchQuery.trim()) {
      notesStore.setSearchQuery("");
    }

    const created = notesStore.createNote({
      title: nt("common.untitledPrivateNote"),
      content: "",
      folderId: state.activeFolderId ?? undefined,
      isPrivate: true,
    });

    if (isMobile) {
      setMobileSidebarOpen(false);
      setMobileOutlineOpen(false);
      setHistoryOpen(false);
      setMobileScreen("doc");
      setMobileEditing(true);
    }

    ctx.ui.toast(nt("toast.privateNoteCreated", { title: created.title }), "success");
    focusTitleSoon();
  }, [
    ctx,
    focusTitleSoon,
    isMobile,
    state.activeFolderId,
    state.searchQuery,
  ]);

  const handleImportMarkdown = useCallback(async () => {
    try {
      const picked = await ctx.files.pickFile({
        extensions: [".md", ".txt"],
        multiple: true,
      });
      if (!picked || picked.length === 0) return;

      if (state.searchQuery.trim()) {
        notesStore.setSearchQuery("");
      }
      if (
        state.quickFilter === "trash" ||
        state.quickFilter === "starred" ||
        state.quickFilter === "private"
      ) {
        notesStore.setQuickFilter("all");
      }

      let lastCreated: NoteRecord | null = null;
      for (const file of picked) {
        const bytes = await ctx.files.readBinary(file);
        const text = new TextDecoder("utf-8").decode(bytes);
        const { title, content } = parseImportedMarkdown(text, file.name);
        lastCreated = notesStore.createNote({
          title,
          content,
          folderId: state.activeFolderId ?? undefined,
          tags: state.activeTag ? [state.activeTag] : [],
        });
      }

      if (lastCreated) {
        if (isMobile) {
          setMobileOutlineOpen(false);
          setHistoryOpen(false);
          setMobileEditing(false);
          setMobileScreen("doc");
        }
        ctx.ui.toast(
          picked.length > 1
            ? nt("toast.importedMultiple", { count: picked.length })
            : nt("toast.importedNote", { title: lastCreated.title }),
          "success"
        );
      }
    } catch {
      ctx.ui.toast(nt("toast.importFailed"), "error");
    }
  }, [
    ctx,
    isMobile,
    state.activeFolderId,
    state.activeTag,
    state.quickFilter,
    state.searchQuery,
  ]);

  const handleExportNote = useCallback(
    async (note: NoteRecord) => {
      if (notesStore.isNoteLocked(note)) {
        ctx.ui.toast(nt("toast.unlockBeforeExport"), "warning");
        return;
      }
      try {
        const markdown = buildExportMarkdown(note);
        const bytes = new TextEncoder().encode(markdown);
        const saved = await ctx.files.saveFileAs({
          defaultName: `${sanitizeFilename(note.title)}.md`,
          data: bytes,
        });
        if (saved) {
          ctx.ui.toast(nt("toast.exportedFile", { name: saved.name }), "success");
        }
      } catch {
        ctx.ui.toast(nt("toast.exportMdFailed"), "error");
      }
    },
    [ctx]
  );

  const handleTogglePinNote = useCallback(
    (note: NoteRecord) => {
      if (note.trashed) return;
      const wasPinned = note.pinned;
      notesStore.togglePin(note.id);
      ctx.ui.toast(wasPinned ? nt("toast.unpinned") : nt("toast.pinned"), "info");
    },
    [ctx]
  );

  const handleToggleStarNote = useCallback(
    (note: NoteRecord) => {
      if (note.trashed) return;
      const wasStarred = note.starred;
      notesStore.toggleStar(note.id);
      ctx.ui.toast(wasStarred ? nt("toast.unstarred") : nt("toast.starred"), "info");
    },
    [ctx]
  );

  const handleMoveNoteToFolder = useCallback(
    (note: NoteRecord, folderId: string) => {
      if (note.trashed) return;
      notesStore.moveNoteToFolder(note.id, folderId);
      ctx.ui.toast(
        nt("toast.movedToFolder", { folder: notesStore.getFolderName(folderId) }),
        "info"
      );
    },
    [ctx]
  );

  const handleDuplicateNote = useCallback(
    (note: NoteRecord) => {
      if (note.trashed) return;
      if (notesStore.isNoteLocked(note)) {
        ctx.ui.toast(nt("toast.unlockBeforeDuplicate"), "warning");
        return;
      }
      const duplicated = notesStore.duplicateNote(note.id);
      if (duplicated) {
        ctx.ui.toast(nt("toast.duplicatedNote", { title: duplicated.title }), "success");
      } else {
        ctx.ui.toast(nt("toast.duplicateFailed"), "error");
      }
    },
    [ctx]
  );

  const handleTogglePrivateNote = useCallback(
    async (note: NoteRecord) => {
      if (note.trashed) return;
      if (note.isPrivate) {
        setLockModal({ mode: "verify-remove", targetNoteId: note.id });
        return;
      }
      if (!notesStore.hasVaultPassword()) {
        setLockModal({ mode: "setup", targetNoteId: note.id });
        return;
      }
      const ok = await notesStore.setNotePrivate(note.id, true);
      if (!ok) {
        ctx.ui.toast(nt("toast.verifyPrivatePassword"), "info");
        setLockModal({
          mode: "verify-remove",
          targetNoteId: note.id,
          enablePrivateAfterVerify: true,
        });
        return;
      }
      ctx.ui.toast(
        nt("toast.markedPrivate", { title: note.title || nt("common.untitledNote") }),
        "success"
      );
    },
    [ctx]
  );

  const handleStartRenameNote = useCallback(
    (note: NoteRecord) => {
      if (note.trashed) return;
      if (isMobile) {
        if (mobileScreen === "doc") {
          setMobileEditing(true);
          focusTitleSoon();
          return;
        }
        setRenamingNoteId(note.id);
        return;
      }
      if (state.sidebarCollapsed) {
        notesStore.toggleSidebar();
      }
      setRenamingNoteId(note.id);
    },
    [focusTitleSoon, isMobile, mobileScreen, state.sidebarCollapsed]
  );

  const handleTrashNote = useCallback(
    (note: NoteRecord) => {
      notesStore.trashNote(note.id);
      if (isMobile && mobileScreen === "doc") {
        setMobileEditing(false);
        setMobileOutlineOpen(false);
        setHistoryOpen(false);
        setMobileScreen("list");
      }
      ctx.ui.toast(
        nt("toast.movedToTrash", { title: note.title || nt("common.untitledNote") }),
        "info"
      );
    },
    [ctx, isMobile, mobileScreen]
  );

  const handleRestoreNote = useCallback(
    (note: NoteRecord) => {
      notesStore.restoreNote(note.id);
      ctx.ui.toast(
        nt("toast.restoredNote", { title: note.title || nt("common.untitledNote") }),
        "success"
      );
    },
    [ctx]
  );

  const handleDeleteNotePermanently = useCallback(
    async (note: NoteRecord) => {
      const noteTitle = note.title || nt("common.untitledNote");
      const confirmed = await ctx.ui.confirm({
        title: nt("confirm.deleteNoteTitle"),
        description: nt("confirm.deleteNoteDesc", { title: noteTitle }),
        destructive: true,
      });
      if (!confirmed) return;
      notesStore.deleteNotePermanently(note.id);
      if (isMobile && mobileScreen === "doc") {
        setMobileEditing(false);
        setMobileOutlineOpen(false);
        setHistoryOpen(false);
        setMobileScreen("list");
      }
      ctx.ui.toast(nt("toast.deletedPermanently", { title: noteTitle }), "info");
    },
    [ctx, isMobile, mobileScreen]
  );

  const handleLockActiveNote = useCallback(() => {
    if (!activeNote || !activeNote.isPrivate) return;
    notesStore.lockNote(activeNote.id);
    ctx.ui.toast(nt("toast.lockedNote"), "info");
  }, [activeNote, ctx]);

  const handleUnlockActiveNote = useCallback(
    async (password: string): Promise<boolean> => {
      if (!activeNote) return false;
      const ok = await notesStore.unlockNote(activeNote.id, password);
      if (ok) {
        ctx.ui.toast(nt("toast.unlockedNote"), "success");
      }
      return ok;
    },
    [activeNote, ctx]
  );

  const handleLockModalSuccess = useCallback(async () => {
    if (!lockModal) return;
    const currentModal = lockModal;
    setLockModal(null);

    if (currentModal.mode === "setup") {
      if (currentModal.targetNoteId) {
        const target = state.notes.find((n) => n.id === currentModal.targetNoteId);
        const ok = await notesStore.setNotePrivate(currentModal.targetNoteId, true);
        if (ok) {
          ctx.ui.toast(
            nt("toast.vaultPasswordSetAndProtected", {
              title: target?.title || nt("common.untitledNote"),
            }),
            "success"
          );
        } else {
          ctx.ui.toast(nt("toast.vaultPasswordSetEncryptFailed"), "error");
        }
      } else if (currentModal.createPrivateAfterSetup) {
        const created = notesStore.createNote({
          title: nt("common.untitledPrivateNote"),
          content: "",
          folderId: state.activeFolderId ?? undefined,
          isPrivate: true,
        });
        if (isMobile) {
          setMobileSidebarOpen(false);
          setMobileOutlineOpen(false);
          setHistoryOpen(false);
          setMobileScreen("doc");
          setMobileEditing(true);
        }
        ctx.ui.toast(
          nt("toast.vaultPasswordSetAndCreated", { title: created.title }),
          "success"
        );
        focusTitleSoon();
      } else {
        ctx.ui.toast(nt("toast.vaultPasswordSet"), "success");
      }
    } else if (currentModal.mode === "verify-remove") {
      if (currentModal.enablePrivateAfterVerify && currentModal.targetNoteId) {
        const target = state.notes.find((n) => n.id === currentModal.targetNoteId);
        const ok = await notesStore.setNotePrivate(currentModal.targetNoteId, true);
        if (ok) {
          ctx.ui.toast(
            nt("toast.markedPrivate", {
              title: target?.title || nt("common.untitledNote"),
            }),
            "success"
          );
        } else {
          ctx.ui.toast(nt("toast.markPrivateFailed"), "error");
        }
      } else if (currentModal.createPrivateAfterVerify) {
        if (state.searchQuery.trim()) {
          notesStore.setSearchQuery("");
        }
        const created = notesStore.createNote({
          title: nt("common.untitledPrivateNote"),
          content: "",
          folderId: state.activeFolderId ?? undefined,
          isPrivate: true,
        });
        if (isMobile) {
          setMobileSidebarOpen(false);
          setMobileOutlineOpen(false);
          setHistoryOpen(false);
          setMobileScreen("doc");
          setMobileEditing(true);
        }
        ctx.ui.toast(
          nt("toast.privateNoteCreated", { title: created.title }),
          "success"
        );
        focusTitleSoon();
      } else if (currentModal.targetNoteId) {
        const target = state.notes.find((n) => n.id === currentModal.targetNoteId);
        const ok = await notesStore.setNotePrivate(currentModal.targetNoteId, false);
        if (ok) {
          ctx.ui.toast(
            nt("toast.removedPrivate", {
              title: target?.title || nt("common.untitledNote"),
            }),
            "info"
          );
        } else {
          ctx.ui.toast(nt("toast.removePrivateFailed"), "error");
        }
      }
    } else if (currentModal.mode === "change") {
      ctx.ui.toast(nt("toast.vaultPasswordChanged"), "success");
    }
  }, [
    ctx,
    focusTitleSoon,
    isMobile,
    lockModal,
    state.activeFolderId,
    state.notes,
    state.searchQuery,
  ]);

  const handleSaveSnapshot = useCallback(() => {
    if (!activeNote || activeNote.trashed) return;
    if (activeNote.isPrivate) {
      ctx.ui.toast(nt("toast.privateNoSnapshots"), "info");
      return;
    }
    const snap = notesStore.saveSnapshot(activeNote.id, nt("snapshot.manual"));
    if (snap) {
      ctx.ui.toast(nt("toast.snapshotSaved"), "success");
    }
  }, [activeNote, ctx]);

  const handleRestoreSnapshot = useCallback(
    (snapshot: NoteSnapshot) => {
      if (!activeNote || activeNote.trashed) return;
      const ok = notesStore.restoreSnapshot(activeNote.id, snapshot.id);
      if (ok) {
        ctx.ui.toast(nt("toast.snapshotRestored"), "success");
      } else {
        ctx.ui.toast(nt("toast.snapshotRestoreFailed"), "error");
      }
    },
    [activeNote, ctx]
  );

  const handleToggleSidebar = useCallback(() => {
    if (isMobile) {
      setMobileSidebarOpen((prev) => !prev);
    } else {
      notesStore.toggleSidebar();
    }
  }, [isMobile]);

  const handleToggleOutline = useCallback(() => {
    if (isMobile) {
      setMobileOutlineOpen((prev) => {
        const next = !prev;
        if (next) setHistoryOpen(false);
        return next;
      });
      return;
    }
    const nextOpen = !state.showOutline;
    notesStore.toggleOutline();
    if (nextOpen) {
      setHistoryOpen(false);
    }
  }, [isMobile, state.showOutline]);

  const handleToggleHistory = useCallback(() => {
    setHistoryOpen((prev) => {
      const next = !prev;
      if (next) {
        if (isMobile) {
          setMobileOutlineOpen(false);
        } else if (state.showOutline) {
          notesStore.toggleOutline();
        }
      }
      return next;
    });
  }, [isMobile, state.showOutline]);

  const handleCommitTag = useCallback(
    (raw: string, keepOpen = false) => {
      if (!activeNote || activeNote.trashed || isActiveNoteLocked) return;
      const cleaned = raw.replace(/^#+/, "").trim();
      if (cleaned) {
        notesStore.addTag(activeNote.id, cleaned);
      }
      setTagDraft("");
      if (!keepOpen) {
        setAddingTag(false);
      }
    },
    [activeNote, isActiveNoteLocked]
  );

  const handleAskAi = useCallback(
    (selectedText: string, instruction?: string) => {
      if (isActiveNoteLocked) {
        ctx.ui.toast(nt("toast.unlockBeforeAi"), "warning");
        return;
      }
      const trimmed = selectedText.trim();
      const trimmedInstruction = instruction?.trim();
      if (!trimmed) {
        ctx.ui.openAiSidebar(trimmedInstruction || undefined);
        return;
      }
      const quoted = trimmed.replace(/\r?\n/g, "\n> ");
      if (!activeNote) {
        ctx.ui.openAiSidebar(
          trimmedInstruction
            ? nt("view.aiPromptSelectionInstruction", {
                instruction: trimmedInstruction,
                quoted,
              })
            : nt("view.aiPromptSelectionDefault", { quoted })
        );
        return;
      }
      const title = activeNote.title || nt("common.untitledNote");
      if (trimmedInstruction) {
        ctx.ui.openAiSidebar(
          nt("view.aiPromptNoteSelectionInstruction", {
            title,
            instruction: trimmedInstruction,
            quoted,
          })
        );
        return;
      }
      ctx.ui.openAiSidebar(
        nt("view.aiPromptNoteSelectionDefault", { title, quoted })
      );
    },
    [activeNote, ctx, isActiveNoteLocked]
  );

  const handleRunAiInstruction = useCallback(
    (instruction: string) => {
      if (isActiveNoteLocked) {
        ctx.ui.toast(nt("toast.unlockBeforeAi"), "warning");
        return;
      }
      const trimmed = instruction.trim();
      if (!trimmed) {
        ctx.ui.openAiSidebar();
        return;
      }
      if (!activeNote) {
        ctx.ui.openAiSidebar(trimmed);
        return;
      }
      ctx.ui.openAiSidebar(
        nt("view.aiPromptNoteInstruction", {
          title: activeNote.title || nt("common.untitledNote"),
          instruction: trimmed,
        })
      );
    },
    [activeNote, ctx, isActiveNoteLocked]
  );

  const handleSelectHeading = useCallback((index: number) => {
    editorRef.current?.scrollToHeading(index);
  }, []);

  const handleMobileOpenNote = useCallback((noteId: string) => {
    notesStore.setActiveNoteId(noteId);
    setMobileOutlineOpen(false);
    setHistoryOpen(false);
    setMobileEditing(false);
    setMobileScreen("doc");
  }, []);

  const handleMobileBackToList = useCallback(() => {
    editorRef.current?.blurEditor();
    setMobileEditing(false);
    setMobileOutlineOpen(false);
    setHistoryOpen(false);
    setAddingTag(false);
    setTagDraft("");
    setMobileScreen("list");
  }, []);

  const handleEnterMobileEdit = useCallback(() => {
    if (!activeNote || activeNote.trashed || isActiveNoteLocked) return;
    setMobileEditing(true);
    editorRef.current?.focusPreserveScroll();
  }, [activeNote, isActiveNoteLocked]);

  const handleDoneMobileEdit = useCallback(() => {
    setMobileEditing(false);
  }, []);

  const handleMobileManageTags = useCallback(() => {
    if (!activeNote || activeNote.trashed || isActiveNoteLocked) return;
    setTagDraft("");
    setAddingTag(true);
    editorRef.current?.scrollToTop();
  }, [activeNote, isActiveNoteLocked]);

  const hasActiveFilter = Boolean(
    state.searchQuery.trim() ||
      (!isTreeMode && state.activeFolderId) ||
      state.activeTag ||
      state.quickFilter !== "all"
  );

  const isSidebarOpen = isMobile ? mobileSidebarOpen : !state.sidebarCollapsed;

  const showOutlinePanel = Boolean(
    (isMobile ? mobileOutlineOpen : state.showOutline) &&
      !state.focusMode &&
      activeNote &&
      !isActiveNoteLocked
  );

  const showHistoryDrawer = Boolean(
    historyOpen &&
      !state.focusMode &&
      activeNote &&
      !isActiveNoteLocked
  );

  // Trashed Note Read-only Banner (rendered via TiptapMarkdownEditor's topBanner or above PrivateNoteGate)
  const trashedBanner = activeNote?.trashed ? (
    <div className="px-4 py-2 shrink-0 border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-error-container/50 dark:bg-dark-error-container/35 flex flex-wrap items-center justify-between gap-2 text-body-sm">
      <span className="text-light-on-error-container dark:text-dark-on-error-container">
        {t("view.trashedBanner")}
      </span>
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => handleRestoreNote(activeNote)}
          className="h-7 px-2.5 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-label-sm font-medium text-office-blue dark:text-dark-primary hover:border-office-blue dark:hover:border-dark-primary inline-flex items-center gap-1 transition-colors duration-150"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          <span>{t("view.restoreNote")}</span>
        </button>
        <button
          type="button"
          onClick={() => void handleDeleteNotePermanently(activeNote)}
          className="h-7 px-2.5 rounded-sm bg-light-error text-white text-label-sm font-medium hover:opacity-90 inline-flex items-center gap-1 transition-opacity duration-150"
        >
          <Trash2 className="w-3.5 h-3.5" />
          <span>{t("view.deletePermanently")}</span>
        </button>
      </div>
    </div>
  ) : null;

  // Document Header (Title + Inline Tags) passed inside TiptapMarkdownEditor so the toolbar stays docked at top
  const documentHeader =
    activeNote && !isActiveNoteLocked ? (
      isMobile ? (
        <div className="w-full">
          {/* Quiet Meta Line Above Title */}
          <div className="mb-2 flex items-center gap-1.5 text-[12px] leading-[18px] text-[#8D94A2] tabular-nums select-none">
            {activeNote.isPrivate && (
              <Lock
                className="w-3 h-3 shrink-0 text-[#1A56DB] dark:text-[#60A5FA]"
                strokeWidth={1.75}
              />
            )}
            <span className="truncate">{activeFolderName}</span>
            <span aria-hidden="true">·</span>
            <span className="shrink-0">
              {formatRelativeTime(activeNote.updatedAt, locale)}
            </span>
            <span aria-hidden="true">·</span>
            <span className="shrink-0">
              {t("mobile.wordCount", { words: wordCount })}
            </span>
          </div>

          {/* Crisp 24px / 33px Bold Title (readOnly while !mobileEditing) */}
          {mobileEditing && !activeNote.trashed ? (
            <input
              ref={titleInputRef}
              type="text"
              value={activeNote.title}
              onChange={(e) =>
                notesStore.updateNote(activeNote.id, { title: e.target.value })
              }
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  editorRef.current?.focusStart();
                }
              }}
              placeholder={t("common.untitledNote")}
              aria-label={t("view.titleAria")}
              className="w-full bg-transparent border-0 p-0 text-[24px] leading-[33px] font-bold tracking-[-0.02em] text-[#111315] dark:text-[#F3F4F6] placeholder:text-[#8D94A2] focus:outline-none selectable-text"
            />
          ) : (
            <h1
              style={{ textWrap: "balance" }}
              className="m-0 text-[24px] leading-[33px] font-bold tracking-[-0.02em] text-[#111315] dark:text-[#F3F4F6] break-words"
            >
              {activeNote.title || t("common.untitledNote")}
            </h1>
          )}

          {/* Subtle Tag Row (Only shown if tags exist, or while editing / adding tags) */}
          {activeNote.tags.length > 0 || mobileEditing || addingTag ? (
            <div className="mt-3 mb-5 flex flex-wrap items-center gap-1.5 min-h-[24px]">
              {activeNote.tags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 h-6 pl-2.5 pr-1.5 rounded-full bg-[#F3F5F8] dark:bg-[#1D2026] text-[12px] text-[#525866] dark:text-[#9BA1AE]"
                >
                  <button
                    type="button"
                    onClick={() => {
                      notesStore.setActiveTag(tag);
                      handleMobileBackToList();
                    }}
                    title={t("view.filterTag", { tag })}
                    className="active:text-[#1A56DB] dark:active:text-[#60A5FA] transition-colors"
                  >
                    #{tag}
                  </button>
                  {!activeNote.trashed && (mobileEditing || addingTag) && (
                    <button
                      type="button"
                      onClick={() => notesStore.removeTag(activeNote.id, tag)}
                      title={t("view.removeTag", { tag })}
                      aria-label={t("view.removeTagAria", { tag })}
                      className="w-4 h-4 rounded-full inline-flex items-center justify-center text-[#8D94A2] active:text-light-error transition-colors"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  )}
                </span>
              ))}

              {!activeNote.trashed &&
                (mobileEditing || addingTag) &&
                (addingTag ? (
                  <div className="inline-flex items-center h-6 px-2.5 rounded-full bg-white dark:bg-[#14161A] border border-[#1A56DB] dark:border-[#60A5FA]">
                    <Hash className="w-3 h-3 text-[#1A56DB] dark:text-[#60A5FA] shrink-0 mr-0.5" />
                    <input
                      autoFocus
                      type="text"
                      value={tagDraft}
                      onChange={(e) => {
                        const val = e.target.value;
                        if (val.includes(",") || val.includes("，")) {
                          const parts = val.split(/[,，]/);
                          for (let i = 0; i < parts.length - 1; i += 1) {
                            handleCommitTag(parts[i], true);
                          }
                          setTagDraft(parts[parts.length - 1] ?? "");
                          return;
                        }
                        setTagDraft(val);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          handleCommitTag(tagDraft, true);
                        } else if (e.key === "Escape") {
                          e.stopPropagation();
                          setTagDraft("");
                          setAddingTag(false);
                        }
                      }}
                      onBlur={() => handleCommitTag(tagDraft, false)}
                      placeholder={t("view.tagPlaceholder")}
                      className="w-24 bg-transparent border-0 p-0 text-[12px] text-[#111315] dark:text-[#F3F4F6] placeholder:text-[#8D94A2] focus:outline-none"
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setTagDraft("");
                      setAddingTag(true);
                    }}
                    className="inline-flex items-center gap-1 h-6 px-2 rounded-full text-[12px] text-[#8D94A2] active:text-[#1A56DB] active:bg-[#F3F5F8] dark:active:bg-[#1D2026] transition-colors"
                  >
                    <Plus className="w-3 h-3" />
                    <span>{t("view.addTag")}</span>
                  </button>
                ))}
            </div>
          ) : (
            <div className="mb-4" />
          )}
        </div>
      ) : (
        <div className="w-full">
          {/* Clean Borderless Title Input */}
          <input
            ref={titleInputRef}
            type="text"
            value={activeNote.title}
            readOnly={activeNote.trashed}
            onChange={(e) =>
              notesStore.updateNote(activeNote.id, { title: e.target.value })
            }
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                editorRef.current?.focusStart();
              }
            }}
            placeholder={t("common.untitledNote")}
            aria-label={t("view.titleAria")}
            className="w-full bg-transparent border-0 p-0 font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none selectable-text"
          />

          {/* Subtle Tag Row Directly Under Title */}
          <div className="mt-2.5 mb-5 flex flex-wrap items-center gap-1.5 min-h-[24px]">
            {activeNote.tags.map((tag) => (
              <span
                key={tag}
                className="inline-flex items-center gap-1 h-6 pl-2 pr-1.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant/80 dark:border-dark-outline-variant text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant"
              >
                <button
                  type="button"
                  onClick={() => notesStore.setActiveTag(tag)}
                  title={t("view.filterTag", { tag })}
                  className="hover:text-office-blue dark:hover:text-dark-primary transition-colors"
                >
                  #{tag}
                </button>
                {!activeNote.trashed && (
                  <button
                    type="button"
                    onClick={() => notesStore.removeTag(activeNote.id, tag)}
                    title={t("view.removeTag", { tag })}
                    aria-label={t("view.removeTagAria", { tag })}
                    className="w-3.5 h-3.5 rounded-full inline-flex items-center justify-center text-light-outline dark:text-dark-outline hover:text-light-error dark:hover:text-dark-error transition-colors"
                  >
                    <X className="w-2.5 h-2.5" />
                  </button>
                )}
              </span>
            ))}

            {!activeNote.trashed &&
              (addingTag ? (
                <div className="inline-flex items-center h-6 px-2 rounded-full bg-light-surface dark:bg-dark-surface border border-office-blue dark:border-dark-primary">
                  <Hash className="w-3 h-3 text-office-blue dark:text-dark-primary shrink-0 mr-0.5" />
                  <input
                    autoFocus
                    type="text"
                    value={tagDraft}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val.includes(",") || val.includes("，")) {
                        const parts = val.split(/[,，]/);
                        for (let i = 0; i < parts.length - 1; i += 1) {
                          handleCommitTag(parts[i], true);
                        }
                        setTagDraft(parts[parts.length - 1] ?? "");
                        return;
                      }
                      setTagDraft(val);
                    }}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                        e.preventDefault();
                        handleCommitTag(tagDraft, true);
                      } else if (e.key === "Escape") {
                        e.stopPropagation();
                        setTagDraft("");
                        setAddingTag(false);
                      }
                    }}
                    onBlur={() => handleCommitTag(tagDraft, false)}
                    placeholder={t("view.tagPlaceholder")}
                    className="w-24 bg-transparent border-0 p-0 text-[12px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline focus:outline-none"
                  />
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setTagDraft("");
                    setAddingTag(true);
                  }}
                  className="inline-flex items-center gap-1 h-6 px-2 rounded-full text-[12px] text-light-outline dark:text-dark-outline hover:text-office-blue dark:hover:text-dark-primary hover:bg-light-surface-container dark:hover:bg-dark-surface-container transition-colors duration-150"
                >
                  <Plus className="w-3 h-3" />
                  <span>{t("view.addTag")}</span>
                </button>
              ))}
          </div>
        </div>
      )
    ) : null;

  const showMobileLibrary = isMobile && mobileScreen === "list";

  return (
    <div
      className={`flex-1 min-w-0 h-full flex overflow-hidden relative ${
        isMobile
          ? "bg-white dark:bg-[#0D0E10]"
          : "bg-light-surface dark:bg-dark-surface"
      }`}
    >
      {/* Desktop Left Collapsible Sidebar (100% preserved) */}
      {!isMobile && isSidebarOpen && !state.focusMode && (
        <NotesSidebar
          ctx={ctx}
          layoutMode={layoutMode}
          activeNoteId={activeNote?.id ?? null}
          renamingNoteId={renamingNoteId}
          onFinishRenameNote={() => setRenamingNoteId(null)}
          onOpenNoteContextMenu={(note, position) =>
            setContextMenu({ noteId: note.id, position })
          }
          onCreateNote={handleCreateNote}
          onOpenTemplates={() => setTemplateModalOpen(true)}
          onImportMarkdown={() => void handleImportMarkdown()}
        />
      )}

      {/* Mobile Screen 1: Pure-White Editorial Notes Library */}
      {showMobileLibrary ? (
        <MobileNotesList
          ctx={ctx}
          renamingNoteId={renamingNoteId}
          onFinishRenameNote={() => setRenamingNoteId(null)}
          onOpenNote={handleMobileOpenNote}
          onCreateNote={handleCreateNote}
          onCreatePrivateNote={handleCreatePrivateNote}
          onOpenNoteContextMenu={(note, position) =>
            setContextMenu({ noteId: note.id, position })
          }
        />
      ) : (
        /* Center Workspace Column (Desktop Workspace OR Mobile Screen 2 Immersive Doc) */
        <div
          className={`flex-1 min-w-0 h-full flex flex-col overflow-hidden relative ${
            isMobile
              ? "bg-white dark:bg-[#0D0E10]"
              : "bg-light-surface dark:bg-dark-surface"
          }`}
        >
          {/* 44px Desktop Header / 48px Mobile Frosted Top Bar */}
          <NotesHeader
            ctx={ctx}
            layoutMode={layoutMode}
            activeNote={activeNote}
            isLocked={isActiveNoteLocked}
            hasVaultPassword={hasVaultPassword}
            folders={state.folders}
            folderPath={activeFolderPath}
            folderName={activeFolderName}
            wordCount={wordCount}
            readingMinutes={readingMinutes}
            editorMode={state.editorMode}
            pageWidth={state.pageWidth}
            sidebarCollapsed={!isSidebarOpen}
            outlineVisible={showOutlinePanel}
            historyVisible={showHistoryDrawer}
            focusMode={state.focusMode}
            getEditorHtml={getEditorHtml}
            onToggleSidebar={handleToggleSidebar}
            onToggleOutline={handleToggleOutline}
            onToggleHistory={handleToggleHistory}
            onToggleFocusMode={() => notesStore.toggleFocusMode()}
            onChangeEditorMode={(mode) => notesStore.setEditorMode(mode)}
            onChangePageWidth={(width) => notesStore.setPageWidth(width)}
            onTogglePin={() => activeNote && handleTogglePinNote(activeNote)}
            onToggleStar={() => activeNote && handleToggleStarNote(activeNote)}
            onMoveToFolder={(folderId) =>
              activeNote && handleMoveNoteToFolder(activeNote, folderId)
            }
            onExportMarkdown={() => activeNote && void handleExportNote(activeNote)}
            onLockNote={handleLockActiveNote}
            onTogglePrivate={() =>
              activeNote && void handleTogglePrivateNote(activeNote)
            }
            onChangeVaultPassword={() => setLockModal({ mode: "change" })}
            onCreateNote={() => handleCreateNote()}
            onImportMarkdown={() => void handleImportMarkdown()}
            onDeleteNote={() => activeNote && handleTrashNote(activeNote)}
            onRestoreNote={() => activeNote && handleRestoreNote(activeNote)}
            onDeleteNotePermanently={() =>
              activeNote && void handleDeleteNotePermanently(activeNote)
            }
            onBackToList={handleMobileBackToList}
            onOpenFind={() => editorRef.current?.openFindBar()}
            onManageTags={handleMobileManageTags}
          />

          {/* Main Writing Canvas / Private Lock Gate / Empty State */}
          {!activeNote ? (
            <div className="flex-1 min-h-0 flex flex-col items-center justify-center px-6 py-12 text-center gap-3">
              <div className="w-11 h-11 rounded-md bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant dark:border-dark-outline-variant flex items-center justify-center text-light-outline dark:text-dark-outline">
                {state.quickFilter === "private" ? (
                  <Lock className="w-5 h-5" />
                ) : (
                  <FileText className="w-5 h-5" />
                )}
              </div>
              <div className="flex flex-col gap-1 max-w-xs">
                <p className="font-headline text-title-md text-light-on-surface dark:text-dark-on-surface">
                  {state.quickFilter === "trash"
                    ? t("view.emptyTrashTitle")
                    : state.quickFilter === "private"
                      ? t("view.emptyPrivateTitle")
                      : t("view.emptyNotesTitle")}
                </p>
                <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
                  {state.quickFilter === "trash"
                    ? t("view.emptyTrashDesc")
                    : state.quickFilter === "private"
                      ? t("view.emptyPrivateDesc")
                      : state.searchQuery.trim()
                        ? t("view.emptySearchDesc", { query: state.searchQuery.trim() })
                        : t("view.emptyDefaultDesc")}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {state.quickFilter === "private" ? (
                  <button
                    type="button"
                    onClick={handleCreatePrivateNote}
                    className="h-8 px-3.5 rounded-sm bg-office-blue hover:bg-light-primary text-white text-label-lg font-medium inline-flex items-center gap-1.5 transition-colors duration-150"
                  >
                    <Lock className="w-3.5 h-3.5" />
                    <span>{t("view.newPrivateNote")}</span>
                  </button>
                ) : (
                  state.quickFilter !== "trash" && (
                    <>
                      <button
                        type="button"
                        onClick={() => handleCreateNote()}
                        className="h-8 px-3.5 rounded-sm bg-office-blue hover:bg-light-primary text-white text-label-lg font-medium inline-flex items-center gap-1.5 transition-colors duration-150"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>{t("view.newNoteAction")}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setTemplateModalOpen(true)}
                        className="h-8 px-3 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-label-lg text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue hover:text-office-blue dark:hover:border-dark-primary dark:hover:text-dark-primary inline-flex items-center gap-1.5 transition-colors duration-150"
                      >
                        <LayoutTemplate className="w-3.5 h-3.5" />
                        <span>{t("view.newFromTemplate")}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleImportMarkdown()}
                        title={t("sidebar.importTitle")}
                        className="h-8 px-3 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-label-lg text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue hover:text-office-blue dark:hover:border-dark-primary dark:hover:text-dark-primary inline-flex items-center gap-1.5 transition-colors duration-150"
                      >
                        <FileUp className="w-3.5 h-3.5" />
                        <span>{t("sidebar.importAria")}</span>
                      </button>
                    </>
                  )
                )}
                {hasActiveFilter && (
                  <button
                    type="button"
                    onClick={() => {
                      notesStore.setSearchQuery("");
                      notesStore.setQuickFilter("all");
                    }}
                    className="h-8 px-3 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-label-lg text-light-on-surface-variant dark:text-dark-on-surface-variant hover:border-office-blue hover:text-office-blue dark:hover:border-dark-primary dark:hover:text-dark-primary transition-colors duration-150"
                  >
                    {t("view.viewAllNotes")}
                  </button>
                )}
              </div>
            </div>
          ) : isActiveNoteLocked ? (
            <>
              {trashedBanner}
              <PrivateNoteGate
                note={activeNote}
                hint={state.vaultLock?.hint}
                onUnlock={handleUnlockActiveNote}
              />
            </>
          ) : (
            <div className="flex-1 min-h-0 flex overflow-hidden relative">
              {/* Full-height Editor Shell: Top-docked Toolbar (Desktop) / Bottom Bar (Mobile Editing) + Paper Canvas */}
              <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden selectable-text">
                <TiptapMarkdownEditor
                  ref={editorRef}
                  ctx={ctx}
                  noteId={activeNote.id}
                  docTitle={activeNote.title || t("common.untitledNote")}
                  value={activeNote.content}
                  mode={state.editorMode}
                  readOnly={activeNote.trashed}
                  pageWidth={state.pageWidth}
                  layoutMode={layoutMode}
                  focusMode={state.focusMode}
                  mobileEditing={mobileEditing}
                  onEnterMobileEdit={() => setMobileEditing(true)}
                  onDoneEditing={handleDoneMobileEdit}
                  onToggleFocusMode={() => notesStore.toggleFocusMode()}
                  onChange={(md) =>
                    notesStore.updateNote(activeNote.id, { content: md })
                  }
                  onAskAi={handleAskAi}
                  onRunAiInstruction={handleRunAiInstruction}
                  topBanner={trashedBanner}
                  documentHeader={documentHeader}
                />
              </div>

              {/* Mobile Reading Mode Floating "编辑" Pill */}
              {isMobile && !mobileEditing && !activeNote.trashed && (
                <button
                  type="button"
                  onClick={handleEnterMobileEdit}
                  style={{ bottom: "max(20px, env(safe-area-inset-bottom))" }}
                  className="absolute right-5 z-20 h-11 px-4 rounded-full bg-[#1A56DB] text-white shadow-[0_8px_22px_rgba(26,86,219,0.26)] active:scale-95 transition-transform inline-flex items-center gap-1.5 text-[14px] font-medium select-none"
                >
                  <Pencil className="w-4 h-4" strokeWidth={1.75} />
                  <span>{t("mobile.edit")}</span>
                </button>
              )}

              {/* Right Outline TOC Panel (overlay drawer on mobile; inline 208px on desktop) */}
              {showOutlinePanel && (
                <>
                  {isMobile && (
                    <div
                      aria-hidden="true"
                      onClick={() => setMobileOutlineOpen(false)}
                      className="fixed inset-0 z-20 bg-black/35"
                    />
                  )}
                  <OutlinePanel
                    headings={headings}
                    layoutMode={layoutMode}
                    onSelectHeading={handleSelectHeading}
                    onClose={() => setMobileOutlineOpen(false)}
                  />
                </>
              )}

              {/* Right Version History Drawer (full-screen overlay on mobile; inline 320px on desktop) */}
              {showHistoryDrawer && (
                <VersionHistoryDrawer
                  open={showHistoryDrawer}
                  layoutMode={layoutMode}
                  note={activeNote}
                  snapshots={activeNoteSnapshots}
                  onClose={() => setHistoryOpen(false)}
                  onSaveSnapshot={handleSaveSnapshot}
                  onRestoreSnapshot={handleRestoreSnapshot}
                />
              )}
            </div>
          )}
        </div>
      )}

      {/* Desktop Right-Click / More-Menu Context Menu */}
      {contextMenu && contextMenuNote && (
        <NoteContextMenu
          note={contextMenuNote}
          position={contextMenu.position}
          folders={state.folders}
          onClose={() => setContextMenu(null)}
          onToggleStar={handleToggleStarNote}
          onTogglePin={handleTogglePinNote}
          onMoveToFolder={handleMoveNoteToFolder}
          onTogglePrivate={(note) => void handleTogglePrivateNote(note)}
          onRename={handleStartRenameNote}
          onDuplicate={handleDuplicateNote}
          onExportMarkdown={(note) => void handleExportNote(note)}
          onTrash={handleTrashNote}
          onRestore={handleRestoreNote}
          onDeletePermanently={(note) => void handleDeleteNotePermanently(note)}
        />
      )}

      {/* Template Picker Modal */}
      <TemplatePickerModal
        open={templateModalOpen}
        onClose={() => setTemplateModalOpen(false)}
        onSelectTemplate={handleCreateFromTemplate}
      />

      {/* Private Vault Password Setup / Verify / Change Modal */}
      <PrivateLockModal
        open={Boolean(lockModal)}
        mode={lockModal?.mode ?? "setup"}
        noteTitle={lockModalTargetNote?.title}
        onClose={() => setLockModal(null)}
        onSuccess={() => void handleLockModalSuccess()}
      />
    </div>
  );
};
