import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { PluginViewProps } from "@uoffice/plugin-sdk";
import {
  AlertTriangle,
  FileText,
  FileUp,
  Hash,
  LayoutTemplate,
  ListTree,
  Lock,
  Pencil,
  Pin,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  DEFAULT_SIDEBAR_WIDTH,
  MAX_SIDEBAR_WIDTH,
  MIN_SIDEBAR_WIDTH,
  getGroupActiveNoteId,
  notesStore,
  useNotesState,
  type NotePaneId,
  type NoteRecord,
  type NoteSnapshot,
  type NoteTabGroupState,
} from "./store";
import {
  countWords,
  estimateReadingMinutes,
  extractTocHeadings,
  formatRelativeTime,
} from "./markdownUtils";
import type { NoteTemplate } from "./templates";
import { nt, useNotesI18n, type NotesMessageKey } from "./i18n";
import {
  copyNoteAsMarkdown,
  copyNoteAsRichText,
  exportNoteAsHtml,
  exportNoteAsMarkdown,
} from "./exportUtils";
import {
  TiptapMarkdownEditor,
  type TiptapMarkdownEditorHandle,
} from "./editor/TiptapMarkdownEditor";
import { NotesSidebar } from "./components/NotesSidebar";
import { MobileNotesList } from "./components/MobileNotesList";
import { NotesHeader } from "./components/NotesHeader";
import { OutlinePanel } from "./components/OutlinePanel";
import { NoteContextMenu } from "./components/NoteContextMenu";
import { TabContextMenu } from "./components/TabContextMenu";
import { useTabPointerDrag } from "./components/useTabPointerDrag";
import {
  PrivateLockModal,
  type PrivateLockModalMode,
} from "./components/PrivateLockModal";
import { PrivateNoteGate } from "./components/PrivateNoteGate";
import { VersionHistoryDrawer } from "./components/VersionHistoryDrawer";
import { TemplatePickerModal } from "./components/TemplatePickerModal";

const IMPORTABLE_NOTE_EXTENSIONS = [".md", ".markdown", ".txt"];
const NOTE_FILE_EXT_RE = /\.(md|markdown|txt)$/i;
const MAX_DROPPED_NOTE_BYTES = 5 * 1024 * 1024;
const BINARY_PROBE_BYTES = 8 * 1024;
const SIDEBAR_COLLAPSE_SNAP_PX = 130;

interface NativeFileDragPayload {
  kind: "enter" | "over" | "leave" | "drop";
  paths: string[];
  x: number;
  y: number;
}

function isImportableNoteFile(filePathOrName: string): boolean {
  return NOTE_FILE_EXT_RE.test(filePathOrName.trim());
}

function isNativeFileDragPayload(raw: unknown): raw is NativeFileDragPayload {
  if (!raw || typeof raw !== "object") return false;
  const rec = raw as Record<string, unknown>;
  return (
    (rec.kind === "enter" ||
      rec.kind === "over" ||
      rec.kind === "leave" ||
      rec.kind === "drop") &&
    Array.isArray(rec.paths) &&
    typeof rec.x === "number" &&
    typeof rec.y === "number"
  );
}

function extractErrorMessage(err: unknown): string {
  if (typeof err === "string" && err.trim()) return err.trim();
  if (err instanceof Error && err.message.trim()) return err.message.trim();
  if (err && typeof err === "object") {
    const rec = err as Record<string, unknown>;
    for (const key of ["detail", "message", "error"]) {
      const val = rec[key];
      if (typeof val === "string" && val.trim()) return val.trim();
    }
  }
  return nt("toast.importFailed");
}

function hasUnexpectedNullBytes(bytes: Uint8Array): boolean {
  if (bytes.length >= 2) {
    // Allow UTF-16LE / UTF-16BE BOM encoded text files
    if (
      (bytes[0] === 0xff && bytes[1] === 0xfe) ||
      (bytes[0] === 0xfe && bytes[1] === 0xff)
    ) {
      return false;
    }
  }
  const probeLen = Math.min(bytes.length, BINARY_PROBE_BYTES);
  for (let i = 0; i < probeLen; i += 1) {
    if (bytes[i] === 0) return true;
  }
  return false;
}

function decodeImportedFileBytes(bytes: Uint8Array): string {
  if (bytes.length >= 2) {
    if (bytes[0] === 0xff && bytes[1] === 0xfe) {
      return new TextDecoder("utf-16le").decode(bytes.subarray(2));
    }
    if (bytes[0] === 0xfe && bytes[1] === 0xff) {
      return new TextDecoder("utf-16be").decode(bytes.subarray(2));
    }
  }
  const utf8 = new TextDecoder("utf-8").decode(bytes);
  if (utf8.includes("\uFFFD")) {
    try {
      return new TextDecoder("gb18030").decode(bytes);
    } catch {
      // Fallback to UTF-8 decoded text when gb18030 is unavailable
    }
  }
  return utf8;
}

function hasDraggedNoteCandidate(dt: DataTransfer | null): boolean {
  if (!dt) return false;
  const types = Array.from(dt.types ?? []);
  if (!types.includes("Files")) return false;
  if (dt.files && dt.files.length > 0) {
    return Array.from(dt.files).some((f) => isImportableNoteFile(f.name));
  }
  if (dt.items && dt.items.length > 0) {
    const fileItems = Array.from(dt.items).filter((item) => item.kind === "file");
    if (fileItems.length === 0) return false;
    return fileItems.some(
      (item) =>
        !item.type.startsWith("image/") &&
        (item.type === "" ||
          item.type === "text/markdown" ||
          item.type === "text/x-markdown" ||
          item.type === "text/plain")
    );
  }
  return false;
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

function resolveSnapshotLabel(label: string): string {
  const clean = label.trim();
  if (!clean) return nt("snapshot.default");
  const knownMap: Record<string, NotesMessageKey> = {
    手动快照: "snapshot.manual",
    Manual: "snapshot.manual",
    自动快照: "snapshot.auto",
    Auto: "snapshot.auto",
    恢复前备份: "snapshot.beforeRestore",
    "Pre-restore": "snapshot.beforeRestore",
  };
  const key = knownMap[clean];
  return key ? nt(key) : clean;
}

function formatSnapshotTime(ts: number): string {
  if (!Number.isFinite(ts) || ts <= 0) return "";
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(
    d.getMinutes()
  )}`;
}

interface ContextMenuState {
  noteId: string;
  position: { x: number; y: number };
}

interface LockModalState {
  mode: PrivateLockModalMode;
  targetNoteId?: string;
  createPrivateAfterSetup?: boolean;
}

function normalizeNewlines(text: string): string {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function isEffectivelyEmptyNote(note: NoteRecord): boolean {
  const trimmedTitle = note.title.trim();
  const isDefaultOrEmptyTitle =
    trimmedTitle.length === 0 ||
    trimmedTitle === nt("common.untitledNote") ||
    trimmedTitle === nt("common.untitledPrivateNote");
  return (
    isDefaultOrEmptyTitle &&
    note.content.trim().length === 0 &&
    note.tags.length === 0 &&
    !note.pinned &&
    !note.starred
  );
}

function deriveQuickNoteParts(rawText: string): { title: string; content: string } {
  const normalized = normalizeNewlines(rawText).trim();
  const lines = normalized.split("\n");
  const firstLineIdx = lines.findIndex((line) => line.trim().length > 0);
  const firstLine = (firstLineIdx >= 0 ? lines[firstLineIdx] : normalized)
    .replace(/^#+\s*/, "")
    .trim();
  const restLines = firstLineIdx >= 0 ? lines.slice(firstLineIdx + 1) : [];
  while (restLines.length > 0 && restLines[0].trim() === "") {
    restLines.shift();
  }
  const restText = restLines.join("\n").trim();
  const maxTitleLen = 36;
  const title =
    firstLine.length > maxTitleLen
      ? `${firstLine.slice(0, maxTitleLen).trimEnd()}…`
      : firstLine || nt("common.untitledNote");
  const content = restText.length > 0 ? restText : normalized;
  return { title, content };
}

interface ExternalEditSession {
  noteId: string;
  path: string;
  sha256: string;
  baseContent: string;
  isSyncedFile: boolean;
}

interface ExternalConflictItem {
  noteId: string;
  path: string;
  sha256: string;
  externalContent: string;
  noteTitle: string;
}

export const NotesView: React.FC<PluginViewProps> = ({
  ctx,
  layoutMode,
  openedFile,
  params,
}) => {
  const { locale, t } = useNotesI18n(ctx);
  const state = useNotesState();
  const notesRootRef = useRef<HTMLDivElement | null>(null);
  const desktopSidebarWrapRef = useRef<HTMLDivElement | null>(null);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const leftEditorRef = useRef<TiptapMarkdownEditorHandle | null>(null);
  const rightEditorRef = useRef<TiptapMarkdownEditorHandle | null>(null);
  const leftTitleInputRef = useRef<HTMLInputElement | null>(null);
  const rightTitleInputRef = useRef<HTMLInputElement | null>(null);
  const draggingSplitRef = useRef(false);
  const draggingSidebarRef = useRef(false);
  const sidebarResizeCleanupRef = useRef<(() => void) | null>(null);
  const lastHandledFocusSeqRef = useRef(0);
  const externalSessionsRef = useRef<Map<string, ExternalEditSession>>(new Map());
  const checkingExternalRef = useRef(false);
  const lastOpenedHandleRef = useRef<string | null>(null);
  const lastNativeDragHasNotesRef = useRef(false);
  const focusModeMountedRef = useRef(false);
  const focusModeActiveRef = useRef(state.focusMode);
  focusModeActiveRef.current = state.focusMode;

  const [isDraggingNoteFile, setIsDraggingNoteFile] = useState(false);
  const [isResizingSidebar, setIsResizingSidebar] = useState(false);
  const [addingTag, setAddingTag] = useState(false);
  const [addingTagPane, setAddingTagPane] = useState<NotePaneId>("left");
  const [tagDraft, setTagDraft] = useState("");
  const [contextMenu, setContextMenu] = useState<ContextMenuState | null>(null);
  const [tabContextMenu, setTabContextMenu] = useState<{
    paneId: NotePaneId;
    noteId: string;
    sourceIndex: number;
    position: { x: number; y: number };
  } | null>(null);
  const [renamingNoteId, setRenamingNoteId] = useState<string | null>(null);
  const [lockModal, setLockModal] = useState<LockModalState | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [activeHeadingIndex, setActiveHeadingIndex] = useState<number | null>(null);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [mobileOutlineOpen, setMobileOutlineOpen] = useState(false);
  const [mobileScreen, setMobileScreen] = useState<"list" | "doc">(() =>
    params?.noteId || openedFile ? "doc" : "list"
  );
  const [mobileEditing, setMobileEditing] = useState(false);
  const [mobileDraft, setMobileDraft] = useState<NoteRecord | null>(null);
  const [externalConflicts, setExternalConflicts] = useState<ExternalConflictItem[]>([]);
  const [isPluginActive, setIsPluginActive] = useState(true);

  const isMobile = layoutMode === "mobile";
  const isSplitMode = !isMobile && state.panes.right !== null;
  const isVerticalSplit = isSplitMode && state.splitDirection === "vertical";

  const {
    activeDrag: activeTabDrag,
    handleTabPointerDown,
    shouldSuppressTabClick,
  } = useTabPointerDrag({
    enabled: !isMobile,
    isSplitMode,
    onDropTab: (source, target) => {
      if (target.kind === "reorder") {
        notesStore.dragMoveTab(
          source.fromPane,
          source.fromIndex,
          target.toPane,
          target.toIndex
        );
      } else if (target.kind === "move-pane") {
        notesStore.dragMoveTab(source.fromPane, source.fromIndex, target.toPane);
      } else if (target.kind === "split") {
        notesStore.dragMoveTab(
          source.fromPane,
          source.fromIndex,
          "right",
          0,
          target.direction
        );
      }
    },
  });

  const isSplitModeRef = useRef(isSplitMode);
  isSplitModeRef.current = isSplitMode;
  const focusedPaneRef = useRef<NotePaneId>(state.focusedPane);
  focusedPaneRef.current = state.focusedPane;

  const getActiveEditorRef = useCallback(
    () =>
      isSplitModeRef.current && focusedPaneRef.current === "right"
        ? rightEditorRef
        : leftEditorRef,
    []
  );

  const getActiveTitleInputRef = useCallback(
    () =>
      isSplitModeRef.current && focusedPaneRef.current === "right"
        ? rightTitleInputRef
        : leftTitleInputRef,
    []
  );

  // Refs for stable host event subscriptions (host:active-view-changed / host:mobile-back / notes:open / notes:create)
  const isPluginActiveRef = useRef(isPluginActive);
  isPluginActiveRef.current = isPluginActive;
  const isMobileRef = useRef(isMobile);
  isMobileRef.current = isMobile;
  const mobileScreenRef = useRef(mobileScreen);
  mobileScreenRef.current = mobileScreen;
  const mobileEditingRef = useRef(mobileEditing);
  mobileEditingRef.current = mobileEditing;
  const mobileDraftRef = useRef<NoteRecord | null>(mobileDraft);
  mobileDraftRef.current = mobileDraft;
  const mobileFreshCreatedNoteIdRef = useRef<string | null>(null);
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
  const mobileChildSheetCloserRef = useRef<(() => boolean) | null>(null);
  const registerMobileChildSheetCloser = useCallback(
    (closer: (() => boolean) | null) => {
      mobileChildSheetCloserRef.current = closer;
    },
    []
  );

  // Keep mobile overlay drawers & editing state clean when layout mode changes
  useEffect(() => {
    setMobileSidebarOpen(false);
    setMobileOutlineOpen(false);
    setMobileEditing(false);
    if (!isMobile) {
      mobileDraftRef.current = null;
      setMobileDraft(null);
      mobileFreshCreatedNoteIdRef.current = null;
    }
  }, [isMobile]);

  // Defensive mount check: if mounted inside a hidden restored keep-alive tab, start inactive
  useEffect(() => {
    if (notesRootRef.current?.closest('[data-tab-inactive="true"]')) {
      isPluginActiveRef.current = false;
      setIsPluginActive(false);
    }
  }, []);

  // Track keep-alive plugin activation state & close transient document.body portals when inactive
  useEffect(() => {
    const subActiveView = ctx.events.on("host:active-view-changed", (payload) => {
      const p = payload as
        | { activeView?: string; activePluginId?: string | null; activeTabId?: string }
        | undefined;
      const nextActive =
        p?.activeView === "plugin" && p?.activePluginId === ctx.pluginId;
      isPluginActiveRef.current = nextActive;
      setIsPluginActive(nextActive);
      if (!nextActive) {
        setContextMenu(null);
        setTabContextMenu(null);
        setTemplateModalOpen(false);
        setLockModal(null);
      }
    });
    return () => {
      subActiveView.dispose();
    };
  }, [ctx]);

  // Emit host:mobile-immersive cleanly whenever entering/leaving mobile doc screen, switching keep-alive view, or unmounting
  const shouldBeMobileImmersive = isPluginActive && isMobile && mobileScreen === "doc";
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
      const p = payload as
        | { handled?: boolean; activePluginId?: string | null }
        | undefined;
      if (p?.handled) return;
      if (p?.activePluginId && p.activePluginId !== ctx.pluginId) return;
      if (!isPluginActiveRef.current) return;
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
      if (mobileChildSheetCloserRef.current?.()) {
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
        getActiveEditorRef().current?.blurEditor();
        if (mobileDraftRef.current) {
          mobileDraftRef.current = null;
          setMobileDraft(null);
          mobileFreshCreatedNoteIdRef.current = null;
          setMobileEditing(false);
          setMobileScreen("list");
          markHandled();
          return;
        }
        setMobileEditing(false);
        markHandled();
        return;
      }

      if (mobileDraftRef.current) {
        mobileDraftRef.current = null;
        setMobileDraft(null);
      } else if (mobileFreshCreatedNoteIdRef.current) {
        const freshId = mobileFreshCreatedNoteIdRef.current;
        mobileFreshCreatedNoteIdRef.current = null;
        const freshNote = notesStore.getState().notes.find((n) => n.id === freshId);
        if (freshNote && isEffectivelyEmptyNote(freshNote)) {
          notesStore.deleteNotePermanently(freshId);
        }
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
      if (!notesRootRef.current || notesRootRef.current.offsetParent === null) return;
      if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !templateModalOpen &&
        !lockModal &&
        !contextMenu &&
        !tabContextMenu &&
        !addingTag
      ) {
        notesStore.setFocusMode(false);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [state.focusMode, templateModalOpen, lockModal, contextMenu, tabContextMenu, addingTag]);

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
        const text = decodeImportedFileBytes(bytes);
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

  // Reset inline tag composer and ScrollSpy heading index when switching notes
  useEffect(() => {
    setAddingTag(false);
    setTagDraft("");
    setActiveHeadingIndex(null);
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

  const notesById = useMemo(
    () => new Map(state.notes.map((n) => [n.id, n])),
    [state.notes]
  );

  const trashedCount = useMemo(
    () => state.notes.filter((n) => n.trashed).length,
    [state.notes]
  );

  // Single-pane fallback note resolution (preserves existing tree/filter behavior)
  const singlePaneNote: NoteRecord | null = useMemo(() => {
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

  const leftNote: NoteRecord | null = useMemo(() => {
    if (isMobile && mobileDraft) return mobileDraft;
    if (!isSplitMode) return singlePaneNote;
    const id = getGroupActiveNoteId(state.panes.left);
    return id ? notesById.get(id) ?? null : null;
  }, [isMobile, mobileDraft, isSplitMode, singlePaneNote, state.panes.left, notesById]);

  const rightNote: NoteRecord | null = useMemo(() => {
    if (!isSplitMode || !state.panes.right) return null;
    const id = getGroupActiveNoteId(state.panes.right);
    return id ? notesById.get(id) ?? null : null;
  }, [isSplitMode, state.panes.right, notesById]);

  const activeNote: NoteRecord | null = isMobile && mobileDraft
    ? mobileDraft
    : isSplitMode
      ? state.focusedPane === "right"
        ? rightNote ?? leftNote
        : leftNote ?? rightNote
      : singlePaneNote;

  const isSameNoteInBothPanes = Boolean(
    isSplitMode && leftNote && rightNote && leftNote.id === rightNote.id
  );

  const isActiveNoteLocked = useMemo(
    () => Boolean(activeNote && notesStore.isNoteLocked(activeNote)),
    [activeNote, state.unlockedNoteIds]
  );

  const hasVaultPassword = Boolean(state.vaultLock?.passwordHash);

  const activeFolderPath = useMemo(
    () => (activeNote ? notesStore.getFolderPath(activeNote.folderId) : []),
    [activeNote, state.folders]
  );

  const activeFolderName = useMemo(() => {
    if (!activeNote) return "";
    if (activeNote.trashed && activeNote.trashedFromPath && activeFolderPath.length === 0) {
      return activeNote.trashedFromPath;
    }
    return notesStore.getFolderName(activeNote.folderId);
  }, [activeNote, activeFolderPath.length, state.folders]);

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

  const focusTitleSoon = useCallback(
    (pane?: NotePaneId) => {
      requestAnimationFrame(() => {
        const ref =
          pane === "right" && isSplitModeRef.current
            ? rightTitleInputRef
            : pane === "left"
              ? leftTitleInputRef
              : getActiveTitleInputRef();
        ref.current?.focus();
        ref.current?.select();
      });
    },
    [getActiveTitleInputRef]
  );

  const getEditorHtml = useCallback(
    () => getActiveEditorRef().current?.getHtml() ?? "",
    [getActiveEditorRef]
  );

  const handleCreateNoteInPane = useCallback(
    (pane: NotePaneId, folderId?: string) => {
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
        openInNewTab: true,
        pane,
      });

      ctx.ui.toast(nt("toast.noteCreated", { title: created.title }), "success");
      focusTitleSoon(pane);
    },
    [
      ctx,
      focusTitleSoon,
      state.activeFolderId,
      state.activeTag,
      state.quickFilter,
      state.searchQuery,
    ]
  );

  const startMobileDraft = useCallback(
    (opts?: { folderId?: string; isPrivate?: boolean }) => {
      const cur = notesStore.getState();
      if (cur.searchQuery.trim()) {
        notesStore.setSearchQuery("");
      }
      if (
        !opts?.isPrivate &&
        (cur.quickFilter === "starred" ||
          cur.quickFilter === "trash" ||
          cur.quickFilter === "private")
      ) {
        notesStore.setQuickFilter("all");
      }

      const now = Date.now();
      const draft: NoteRecord = {
        id: `note-${now}-${Math.random().toString(36).slice(2, 6)}`,
        folderId:
          opts?.folderId ??
          cur.activeFolderId ??
          cur.folders[0]?.id ??
          "",
        title: "",
        content: "",
        tags: cur.activeTag ? [cur.activeTag] : [],
        starred: false,
        pinned: false,
        trashed: false,
        isPrivate: Boolean(opts?.isPrivate),
        encryptedContent: null,
        createdAt: now,
        updatedAt: now,
      };
      mobileDraftRef.current = draft;
      mobileFreshCreatedNoteIdRef.current = null;
      setMobileDraft(draft);
      setMobileSidebarOpen(false);
      setMobileOutlineOpen(false);
      setHistoryOpen(false);
      setAddingTag(false);
      setTagDraft("");
      setMobileScreen("doc");
      setMobileEditing(true);
      focusTitleSoon("left");
    },
    [focusTitleSoon]
  );

  const commitMobileDraft = useCallback(
    (patch?: {
      title?: string;
      content?: string;
      tags?: string[];
      folderId?: string;
      pinned?: boolean;
      starred?: boolean;
    }): NoteRecord | null => {
      const draft = mobileDraftRef.current;
      if (!draft) return null;
      const nextTitle = patch?.title !== undefined ? patch.title : draft.title;
      const nextContent =
        patch?.content !== undefined ? patch.content : draft.content;
      const nextTags = patch?.tags !== undefined ? patch.tags : draft.tags;
      const nextFolderId =
        patch?.folderId !== undefined ? patch.folderId : draft.folderId;

      const created = notesStore.createNote({
        id: draft.id,
        title: nextTitle,
        allowEmptyTitle: true,
        content: nextContent,
        folderId: nextFolderId || undefined,
        tags: nextTags,
        isPrivate: draft.isPrivate,
      });

      if (patch?.pinned || draft.pinned || patch?.starred || draft.starred) {
        notesStore.updateNote(created.id, {
          pinned: patch?.pinned ?? draft.pinned,
          starred: patch?.starred ?? draft.starred,
        });
      }

      mobileDraftRef.current = null;
      setMobileDraft(null);
      mobileFreshCreatedNoteIdRef.current = created.id;
      return created;
    },
    []
  );

  const handleQuickSaveNote = useCallback(
    (rawText: string, folderId?: string) => {
      const trimmed = rawText.trim();
      if (!trimmed) return;
      const cur = notesStore.getState();
      if (cur.searchQuery.trim()) {
        notesStore.setSearchQuery("");
      }
      if (
        cur.quickFilter === "starred" ||
        cur.quickFilter === "trash" ||
        cur.quickFilter === "private"
      ) {
        notesStore.setQuickFilter("all");
      }
      const { title, content } = deriveQuickNoteParts(trimmed);
      const created = notesStore.createNote({
        title,
        content,
        folderId: folderId ?? cur.activeFolderId ?? undefined,
        tags: cur.activeTag ? [cur.activeTag] : [],
      });
      ctx.ui.toast(
        nt("mobile.quickCaptureSavedToast", { title: created.title }),
        "success"
      );
    },
    [ctx]
  );

  const handleExpandQuickCapture = useCallback(
    (rawText: string, folderId?: string) => {
      const trimmed = rawText.trim();
      if (!trimmed) {
        startMobileDraft({ folderId });
        return;
      }
      const cur = notesStore.getState();
      if (cur.searchQuery.trim()) {
        notesStore.setSearchQuery("");
      }
      if (
        cur.quickFilter === "starred" ||
        cur.quickFilter === "trash" ||
        cur.quickFilter === "private"
      ) {
        notesStore.setQuickFilter("all");
      }
      const { title, content } = deriveQuickNoteParts(trimmed);
      const created = notesStore.createNote({
        title,
        content,
        folderId: folderId ?? cur.activeFolderId ?? undefined,
        tags: cur.activeTag ? [cur.activeTag] : [],
      });
      mobileDraftRef.current = null;
      setMobileDraft(null);
      mobileFreshCreatedNoteIdRef.current = created.id;
      setMobileSidebarOpen(false);
      setMobileOutlineOpen(false);
      setHistoryOpen(false);
      setMobileScreen("doc");
      setMobileEditing(true);
      requestAnimationFrame(() => {
        leftEditorRef.current?.focusPreserveScroll();
      });
    },
    [startMobileDraft]
  );

  const handleCreateNote = useCallback(
    (folderId?: string) => {
      if (isMobile) {
        startMobileDraft({ folderId });
        return;
      }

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

      ctx.ui.toast(nt("toast.noteCreated", { title: created.title }), "success");
      focusTitleSoon();
    },
    [
      ctx,
      focusTitleSoon,
      isMobile,
      startMobileDraft,
      state.activeFolderId,
      state.activeTag,
      state.quickFilter,
      state.searchQuery,
    ]
  );

  const handleCreateFromTemplate = useCallback(
    (template: NoteTemplate | null) => {
      if (!template && isMobile) {
        startMobileDraft();
        return;
      }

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
        mobileDraftRef.current = null;
        setMobileDraft(null);
        mobileFreshCreatedNoteIdRef.current = null;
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
      startMobileDraft,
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
      setLockModal({ mode: "verify-create" });
      return;
    }

    if (isMobile) {
      startMobileDraft({ isPrivate: true });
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

    ctx.ui.toast(nt("toast.privateNoteCreated", { title: created.title }), "success");
    focusTitleSoon();
  }, [
    ctx,
    focusTitleSoon,
    isMobile,
    startMobileDraft,
    state.activeFolderId,
    state.searchQuery,
  ]);

  const importTextEntries = useCallback(
    (entries: Array<{ name: string; content: string }>) => {
      if (entries.length === 0) return;

      const current = notesStore.getState();
      if (current.searchQuery.trim()) {
        notesStore.setSearchQuery("");
      }
      if (
        current.quickFilter === "trash" ||
        current.quickFilter === "starred" ||
        current.quickFilter === "private"
      ) {
        notesStore.setQuickFilter("all");
      }

      let lastCreated: NoteRecord | null = null;
      for (const entry of entries) {
        const { title, content } = parseImportedMarkdown(entry.content, entry.name);
        lastCreated = notesStore.createNote({
          title,
          content,
          folderId: current.activeFolderId ?? undefined,
          tags: current.activeTag ? [current.activeTag] : [],
        });
      }

      if (lastCreated) {
        if (isMobileRef.current) {
          setMobileOutlineOpen(false);
          setHistoryOpen(false);
          setMobileEditing(false);
          setMobileScreen("doc");
        }
        ctx.ui.toast(
          entries.length > 1
            ? nt("toast.importedMultiple", { count: entries.length })
            : nt("toast.importedNote", { title: lastCreated.title }),
          "success"
        );
      }
    },
    [ctx]
  );

  // Clear note drop overlay if a blocking modal opens
  useEffect(() => {
    if (lockModal || templateModalOpen) {
      lastNativeDragHasNotesRef.current = false;
      setIsDraggingNoteFile(false);
    }
  }, [lockModal, templateModalOpen]);

  // Subscribe to Tauri native OS file drag-and-drop events for .md / .markdown / .txt import
  useEffect(() => {
    const sub = ctx.events.on("host:native-file-drag", (rawPayload) => {
      if (!isNativeFileDragPayload(rawPayload)) return;
      const { kind, paths, x, y } = rawPayload;

      if (kind === "leave" || lockModalRef.current || templateModalOpenRef.current) {
        lastNativeDragHasNotesRef.current = false;
        setIsDraggingNoteFile(false);
        return;
      }

      const container = notesRootRef.current;
      const rect = container?.getBoundingClientRect();
      const isInside = Boolean(
        rect &&
          rect.width > 0 &&
          rect.height > 0 &&
          x >= rect.left &&
          x <= rect.right &&
          y >= rect.top &&
          y <= rect.bottom
      );

      if (kind === "enter" || kind === "over") {
        if (paths.length > 0) {
          lastNativeDragHasNotesRef.current = paths.some(isImportableNoteFile);
        }
        setIsDraggingNoteFile(isInside && lastNativeDragHasNotesRef.current);
        return;
      }

      if (kind === "drop") {
        lastNativeDragHasNotesRef.current = false;
        setIsDraggingNoteFile(false);
        if (!isInside || paths.length === 0) return;

        const notePaths = paths.filter(isImportableNoteFile);
        if (notePaths.length === 0) return;

        if (!ctx.files.readDroppedTextFile) {
          ctx.ui.toast(nt("toast.importFailed"), "error");
          return;
        }

        void (async () => {
          const importedEntries: Array<{ name: string; content: string }> = [];
          for (const filePath of notePaths) {
            try {
              const res = await ctx.files.readDroppedTextFile!(filePath, {
                extensions: IMPORTABLE_NOTE_EXTENSIONS,
              });
              importedEntries.push({ name: res.name, content: res.content });
            } catch (err) {
              ctx.ui.toast(
                nt("toast.dropNoteFailed", { error: extractErrorMessage(err) }),
                "error"
              );
            }
          }
          if (importedEntries.length > 0) {
            importTextEntries(importedEntries);
          }
        })();
      }
    });

    return () => {
      sub.dispose();
    };
  }, [ctx, importTextEntries]);

  const handleRootDragEnter = useCallback((e: React.DragEvent<HTMLDivElement>) => {
    if (lockModalRef.current || templateModalOpenRef.current) return;
    if (!hasDraggedNoteCandidate(e.dataTransfer)) return;
    e.preventDefault();
    setIsDraggingNoteFile(true);
  }, []);

  const handleRootDragOver = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (lockModalRef.current || templateModalOpenRef.current) return;
      if (!hasDraggedNoteCandidate(e.dataTransfer)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      if (!isDraggingNoteFile) {
        setIsDraggingNoteFile(true);
      }
    },
    [isDraggingNoteFile]
  );

  const handleRootDragLeave = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      if (!isDraggingNoteFile) return;
      const related = e.relatedTarget as Node | null;
      if (related && e.currentTarget.contains(related)) return;
      const rect = e.currentTarget.getBoundingClientRect();
      if (
        e.clientX > rect.left &&
        e.clientX < rect.right &&
        e.clientY > rect.top &&
        e.clientY < rect.bottom
      ) {
        return;
      }
      setIsDraggingNoteFile(false);
    },
    [isDraggingNoteFile]
  );

  const handleRootDrop = useCallback(
    (e: React.DragEvent<HTMLDivElement>) => {
      setIsDraggingNoteFile(false);
      if (lockModalRef.current || templateModalOpenRef.current) return;

      const rawFiles = e.dataTransfer?.files ? Array.from(e.dataTransfer.files) : [];
      if (rawFiles.length === 0) return;

      const noteFiles = rawFiles.filter((f) => isImportableNoteFile(f.name));
      if (noteFiles.length === 0) {
        // Prevent browser navigation on unsupported non-image files while letting editor handle images
        if (!rawFiles.some((f) => f.type.startsWith("image/"))) {
          e.preventDefault();
        }
        return;
      }

      e.preventDefault();
      e.stopPropagation();

      void (async () => {
        const importedEntries: Array<{ name: string; content: string }> = [];
        for (const file of noteFiles) {
          if (file.size > MAX_DROPPED_NOTE_BYTES) {
            ctx.ui.toast(nt("toast.dropNoteTooLarge", { name: file.name }), "warning");
            continue;
          }
          try {
            const bytes = new Uint8Array(await file.arrayBuffer());
            if (hasUnexpectedNullBytes(bytes)) {
              ctx.ui.toast(nt("toast.dropNoteBinary", { name: file.name }), "warning");
              continue;
            }
            importedEntries.push({
              name: file.name,
              content: decodeImportedFileBytes(bytes),
            });
          } catch (err) {
            ctx.ui.toast(
              nt("toast.dropNoteFailed", { error: extractErrorMessage(err) }),
              "error"
            );
          }
        }
        if (importedEntries.length > 0) {
          importTextEntries(importedEntries);
        }
      })();
    },
    [ctx, importTextEntries]
  );

  const handleImportMarkdown = useCallback(async () => {
    try {
      const picked = await ctx.files.pickFile({
        extensions: IMPORTABLE_NOTE_EXTENSIONS,
        multiple: true,
      });
      if (!picked || picked.length === 0) return;

      const entries: Array<{ name: string; content: string }> = [];
      for (const file of picked) {
        const bytes = await ctx.files.readBinary(file);
        if (bytes.byteLength > MAX_DROPPED_NOTE_BYTES) {
          ctx.ui.toast(nt("toast.dropNoteTooLarge", { name: file.name }), "warning");
          continue;
        }
        if (hasUnexpectedNullBytes(bytes)) {
          ctx.ui.toast(nt("toast.dropNoteBinary", { name: file.name }), "warning");
          continue;
        }
        entries.push({
          name: file.name,
          content: decodeImportedFileBytes(bytes),
        });
      }
      if (entries.length > 0) {
        importTextEntries(entries);
      }
    } catch (err) {
      ctx.ui.toast(
        nt("toast.dropNoteFailed", { error: extractErrorMessage(err) }),
        "error"
      );
    }
  }, [ctx, importTextEntries]);

  const handleExportNote = useCallback(
    async (note: NoteRecord) => {
      await exportNoteAsMarkdown(ctx, note, notesStore.isNoteLocked(note));
    },
    [ctx]
  );

  const handleExportHtml = useCallback(
    async (note: NoteRecord, pane?: NotePaneId) => {
      const targetRef =
        pane === "right" && isSplitModeRef.current
          ? rightEditorRef
          : pane === "left"
            ? leftEditorRef
            : getActiveEditorRef();
      await exportNoteAsHtml(
        ctx,
        note,
        () => targetRef.current?.getHtml() ?? "",
        notesStore.isNoteLocked(note)
      );
    },
    [ctx, getActiveEditorRef]
  );

  const handleCopyRichText = useCallback(
    async (note: NoteRecord, pane?: NotePaneId) => {
      const targetRef =
        pane === "right" && isSplitModeRef.current
          ? rightEditorRef
          : pane === "left"
            ? leftEditorRef
            : getActiveEditorRef();
      await copyNoteAsRichText(
        ctx,
        note,
        () => targetRef.current?.getHtml() ?? "",
        notesStore.isNoteLocked(note)
      );
    },
    [ctx, getActiveEditorRef]
  );

  const handleCopyMarkdown = useCallback(
    async (note: NoteRecord) => {
      await copyNoteAsMarkdown(ctx, note, notesStore.isNoteLocked(note));
    },
    [ctx]
  );

  const handleRevealInExplorer = useCallback(
    async (note: NoteRecord) => {
      if (isMobile) {
        ctx.ui.toast(nt("external.desktopOnly"), "info");
        return;
      }
      if (note.isPrivate) {
        ctx.ui.toast(nt("context.privateExternalDisabled"), "warning");
        return;
      }
      if (!ctx.files.prepareNoteExternalFile || !ctx.files.revealInExplorer) {
        ctx.ui.toast(nt("external.desktopOnly"), "warning");
        return;
      }
      try {
        const noteContent = normalizeNewlines(note.content);
        const info = await ctx.files.prepareNoteExternalFile({
          noteId: note.id,
          title: note.title || nt("common.untitledNote"),
          content: noteContent,
          isPrivate: Boolean(note.isPrivate),
        });
        await ctx.files.revealInExplorer(info.path);
        externalSessionsRef.current.set(note.id, {
          noteId: note.id,
          path: info.path,
          sha256: info.sha256,
          baseContent: noteContent,
          isSyncedFile: Boolean(info.isSyncedFile),
        });
        ctx.ui.toast(
          info.isSyncedFile
            ? nt("external.revealedSynced")
            : nt("external.revealedPreview"),
          "success"
        );
      } catch (err) {
        ctx.ui.toast(extractErrorMessage(err), "error");
      }
    },
    [ctx, isMobile]
  );

  const handleOpenWithDefaultApp = useCallback(
    async (note: NoteRecord) => {
      if (isMobile) {
        ctx.ui.toast(nt("external.desktopOnly"), "info");
        return;
      }
      if (note.isPrivate) {
        ctx.ui.toast(nt("context.privateExternalDisabled"), "warning");
        return;
      }
      if (!ctx.files.prepareNoteExternalFile || !ctx.files.openWithDefaultApp) {
        ctx.ui.toast(nt("external.desktopOnly"), "warning");
        return;
      }
      try {
        const noteContent = normalizeNewlines(note.content);
        const info = await ctx.files.prepareNoteExternalFile({
          noteId: note.id,
          title: note.title || nt("common.untitledNote"),
          content: noteContent,
          isPrivate: Boolean(note.isPrivate),
        });
        await ctx.files.openWithDefaultApp(info.path);
        externalSessionsRef.current.set(note.id, {
          noteId: note.id,
          path: info.path,
          sha256: info.sha256,
          baseContent: noteContent,
          isSyncedFile: Boolean(info.isSyncedFile),
        });
        ctx.ui.toast(
          info.isSyncedFile
            ? nt("external.openedSynced")
            : nt("external.openedPreview"),
          "success"
        );
      } catch (err) {
        ctx.ui.toast(extractErrorMessage(err), "error");
      }
    },
    [ctx, isMobile]
  );

  // Drop stale external edit sessions / conflicts when notes are deleted, trashed, or made private
  useEffect(() => {
    const notesMap = new Map(state.notes.map((n) => [n.id, n]));
    for (const [noteId] of externalSessionsRef.current) {
      const note = notesMap.get(noteId);
      if (!note || note.trashed || note.isPrivate) {
        externalSessionsRef.current.delete(noteId);
      }
    }
    setExternalConflicts((prev) => {
      const next = prev.filter((item) => {
        const note = notesMap.get(item.noteId);
        return Boolean(note && !note.trashed && !note.isPrivate);
      });
      return next.length === prev.length ? prev : next;
    });
  }, [state.notes]);

  // Check externally opened note files when the host window regains focus
  useEffect(() => {
    if (isMobile || typeof window === "undefined") return;
    const clearConflict = (noteId: string) => {
      setExternalConflicts((prev) =>
        prev.some((item) => item.noteId === noteId)
          ? prev.filter((item) => item.noteId !== noteId)
          : prev
      );
    };
    const upsertConflict = (item: ExternalConflictItem) => {
      setExternalConflicts((prev) => {
        const idx = prev.findIndex((c) => c.noteId === item.noteId);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = item;
          return next;
        }
        return [...prev, item];
      });
    };

    const checkExternalSessions = async () => {
      if (checkingExternalRef.current || externalSessionsRef.current.size === 0) {
        return;
      }
      const checkNoteExternalFile = ctx.files.checkNoteExternalFile;
      if (!checkNoteExternalFile) return;

      checkingExternalRef.current = true;
      try {
        const sessions = Array.from(externalSessionsRef.current.values());
        for (const session of sessions) {
          const note = notesStore.getState().notes.find((n) => n.id === session.noteId);
          if (!note || note.trashed || note.isPrivate) {
            externalSessionsRef.current.delete(session.noteId);
            clearConflict(session.noteId);
            continue;
          }
          try {
            const res = await checkNoteExternalFile({
              path: session.path,
              expectedSha256: session.sha256,
            });
            if (!res) continue;
            if (!res.exists) {
              externalSessionsRef.current.delete(session.noteId);
              clearConflict(session.noteId);
              continue;
            }
            if (!res.changed || typeof res.content !== "string") {
              continue;
            }
            const latestNote = notesStore
              .getState()
              .notes.find((n) => n.id === session.noteId);
            if (!latestNote || latestNote.trashed || latestNote.isPrivate) {
              externalSessionsRef.current.delete(session.noteId);
              clearConflict(session.noteId);
              continue;
            }
            const nextSha = res.sha256 ?? session.sha256;
            const extContent = normalizeNewlines(res.content);
            const latestContent = normalizeNewlines(latestNote.content);
            if (extContent === latestContent) {
              externalSessionsRef.current.set(session.noteId, {
                ...session,
                sha256: nextSha,
                baseContent: latestContent,
              });
              clearConflict(latestNote.id);
              continue;
            }
            if (latestContent === session.baseContent) {
              notesStore.saveSnapshot(latestNote.id, nt("external.backupSnapshotLabel"));
              notesStore.updateNoteContent(latestNote.id, extContent);
              externalSessionsRef.current.set(session.noteId, {
                ...session,
                sha256: nextSha,
                baseContent: extContent,
              });
              clearConflict(latestNote.id);
              ctx.ui.toast(nt("external.syncedBack"), "success");
            } else {
              upsertConflict({
                noteId: latestNote.id,
                path: session.path,
                sha256: nextSha,
                externalContent: extContent,
                noteTitle: latestNote.title || nt("common.untitledNote"),
              });
            }
          } catch {
            // Ignore transient external check errors (e.g. file moved/deleted)
          }
        }
      } finally {
        checkingExternalRef.current = false;
      }
    };

    const onWindowFocus = () => {
      void checkExternalSessions();
    };
    window.addEventListener("focus", onWindowFocus);
    return () => window.removeEventListener("focus", onWindowFocus);
  }, [ctx, isMobile]);

  const handleConflictUseExternal = useCallback(
    (conflict: ExternalConflictItem) => {
      const { noteId, externalContent, sha256 } = conflict;
      const latestNote = notesStore.getState().notes.find((n) => n.id === noteId);
      if (
        !latestNote ||
        latestNote.trashed ||
        latestNote.isPrivate ||
        notesStore.isNoteLocked(latestNote)
      ) {
        externalSessionsRef.current.delete(noteId);
        setExternalConflicts((prev) => prev.filter((item) => item.noteId !== noteId));
        return;
      }
      notesStore.saveSnapshot(noteId, nt("external.backupSnapshotLabel"));
      notesStore.updateNoteContent(noteId, externalContent);
      const existing = externalSessionsRef.current.get(noteId);
      if (existing) {
        externalSessionsRef.current.set(noteId, {
          ...existing,
          sha256,
          baseContent: externalContent,
        });
      }
      setExternalConflicts((prev) => prev.filter((item) => item.noteId !== noteId));
      ctx.ui.toast(nt("external.syncedBack"), "success");
    },
    [ctx]
  );

  const handleConflictKeepLocal = useCallback((conflict: ExternalConflictItem) => {
    const { noteId, sha256 } = conflict;
    const latestNote = notesStore.getState().notes.find((n) => n.id === noteId);
    const existing = externalSessionsRef.current.get(noteId);
    if (existing && latestNote && !latestNote.trashed && !latestNote.isPrivate) {
      externalSessionsRef.current.set(noteId, {
        ...existing,
        sha256,
        baseContent: normalizeNewlines(latestNote.content),
      });
    } else if (!latestNote || latestNote.trashed || latestNote.isPrivate) {
      externalSessionsRef.current.delete(noteId);
    }
    setExternalConflicts((prev) => prev.filter((item) => item.noteId !== noteId));
  }, []);

  const handleConflictSaveAsCopy = useCallback(
    (conflict: ExternalConflictItem) => {
      const { noteId, noteTitle, externalContent, sha256 } = conflict;
      const latestNote = notesStore.getState().notes.find((n) => n.id === noteId);
      const created = notesStore.createNote({
        title: `${noteTitle} (${nt("common.copySuffix")})`,
        content: externalContent,
        folderId: latestNote?.folderId,
        openInNewTab: true,
      });
      const existing = externalSessionsRef.current.get(noteId);
      if (existing && latestNote && !latestNote.trashed && !latestNote.isPrivate) {
        externalSessionsRef.current.set(noteId, {
          ...existing,
          sha256,
          baseContent: normalizeNewlines(latestNote.content),
        });
      } else if (!latestNote || latestNote.trashed || latestNote.isPrivate) {
        externalSessionsRef.current.delete(noteId);
      }
      setExternalConflicts((prev) => prev.filter((item) => item.noteId !== noteId));
      ctx.ui.toast(nt("toast.duplicatedNote", { title: created.title }), "success");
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
          mode: "verify-enable",
          targetNoteId: note.id,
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
      if (mobileDraftRef.current && mobileDraftRef.current.id === note.id) {
        mobileDraftRef.current = null;
        setMobileDraft(null);
        mobileFreshCreatedNoteIdRef.current = null;
        setMobileEditing(false);
        setMobileOutlineOpen(false);
        setHistoryOpen(false);
        setMobileScreen("list");
        return;
      }
      notesStore.trashNote(note.id);
      if (isMobile && mobileScreen === "doc") {
        mobileFreshCreatedNoteIdRef.current = null;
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

  const handleEmptyTrash = useCallback(async () => {
    const count = notesStore.getState().notes.filter((n) => n.trashed).length;
    if (count <= 0) {
      ctx.ui.toast(nt("toast.trashAlreadyEmpty"), "info");
      return;
    }
    const confirmed = await ctx.ui.confirm({
      title: nt("confirm.emptyTrashTitle"),
      description: nt("confirm.emptyTrashDesc", { count }),
      destructive: true,
    });
    if (!confirmed) return;
    const removed = notesStore.emptyTrash();
    if (isMobile && mobileScreen === "doc") {
      setMobileEditing(false);
      setMobileOutlineOpen(false);
      setHistoryOpen(false);
      setMobileScreen("list");
    }
    ctx.ui.toast(nt("toast.trashEmptied", { count: removed }), "info");
  }, [ctx, isMobile, mobileScreen]);

  const handleEmptyTrashRef = useRef(handleEmptyTrash);
  handleEmptyTrashRef.current = handleEmptyTrash;

  const handleLockNote = useCallback(
    (note: NoteRecord) => {
      if (!note.isPrivate) return;
      notesStore.lockNote(note.id);
      ctx.ui.toast(nt("toast.lockedNote"), "info");
    },
    [ctx]
  );

  const handleUnlockNote = useCallback(
    async (note: NoteRecord, password: string): Promise<boolean> => {
      const ok = await notesStore.unlockNote(note.id, password);
      if (ok) {
        ctx.ui.toast(nt("toast.unlockedNote"), "success");
      }
      return ok;
    },
    [ctx]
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
        if (isMobile) {
          ctx.ui.toast(nt("toast.vaultPasswordSet"), "success");
          startMobileDraft({ isPrivate: true });
        } else {
          const created = notesStore.createNote({
            title: nt("common.untitledPrivateNote"),
            content: "",
            folderId: state.activeFolderId ?? undefined,
            isPrivate: true,
          });
          ctx.ui.toast(
            nt("toast.vaultPasswordSetAndCreated", { title: created.title }),
            "success"
          );
          focusTitleSoon();
        }
      } else {
        ctx.ui.toast(nt("toast.vaultPasswordSet"), "success");
      }
    } else if (currentModal.mode === "verify-create") {
      if (isMobile) {
        startMobileDraft({ isPrivate: true });
      } else {
        if (state.searchQuery.trim()) {
          notesStore.setSearchQuery("");
        }
        const created = notesStore.createNote({
          title: nt("common.untitledPrivateNote"),
          content: "",
          folderId: state.activeFolderId ?? undefined,
          isPrivate: true,
        });
        ctx.ui.toast(
          nt("toast.privateNoteCreated", { title: created.title }),
          "success"
        );
        focusTitleSoon();
      }
    } else if (currentModal.mode === "verify-enable") {
      if (currentModal.targetNoteId) {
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
      }
    } else if (currentModal.mode === "verify-remove") {
      if (currentModal.targetNoteId) {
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
    startMobileDraft,
    state.activeFolderId,
    state.notes,
    state.searchQuery,
  ]);

  const handleSaveSnapshot = useCallback(
    (label?: string) => {
      if (!activeNote || activeNote.trashed) return;
      if (activeNote.isPrivate) {
        ctx.ui.toast(nt("toast.privateNoSnapshots"), "info");
        return;
      }
      const trimmed = label?.trim();
      const snap = notesStore.saveSnapshot(
        activeNote.id,
        trimmed || nt("snapshot.manual")
      );
      if (snap) {
        ctx.ui.toast(nt("toast.snapshotSaved"), "success");
      }
    },
    [activeNote, ctx]
  );

  const handleRestoreSnapshot = useCallback(
    async (snapshot: NoteSnapshot) => {
      if (!activeNote || activeNote.trashed) return;
      const confirmed = await ctx.ui.confirm({
        title: nt("confirm.restoreSnapshotTitle"),
        description: nt("confirm.restoreSnapshotDesc", {
          label: resolveSnapshotLabel(snapshot.label),
          time: formatSnapshotTime(snapshot.createdAt),
        }),
      });
      if (!confirmed) return;
      const ok = notesStore.restoreSnapshot(activeNote.id, snapshot.id);
      if (ok) {
        ctx.ui.toast(nt("toast.snapshotRestored"), "success");
      } else {
        ctx.ui.toast(nt("toast.snapshotRestoreFailed"), "error");
      }
    },
    [activeNote, ctx]
  );

  const handleDeleteSnapshot = useCallback(
    async (snapshot: NoteSnapshot) => {
      if (!activeNote || activeNote.trashed) return;
      const confirmed = await ctx.ui.confirm({
        title: nt("confirm.deleteSnapshotTitle"),
        description: nt("confirm.deleteSnapshotDesc", {
          label: resolveSnapshotLabel(snapshot.label),
        }),
        destructive: true,
      });
      if (!confirmed) return;
      const ok = notesStore.deleteSnapshot(activeNote.id, snapshot.id);
      if (ok) {
        ctx.ui.toast(nt("toast.snapshotDeleted"), "success");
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
    (note: NoteRecord | null, raw: string, keepOpen = false) => {
      if (!note || note.trashed || notesStore.isNoteLocked(note)) return;
      const cleaned = raw.replace(/^#+/, "").trim();
      if (cleaned) {
        if (mobileDraftRef.current && mobileDraftRef.current.id === note.id) {
          const nextTags = note.tags.includes(cleaned)
            ? note.tags
            : [...note.tags, cleaned];
          commitMobileDraft({ tags: nextTags });
        } else {
          notesStore.addTag(note.id, cleaned);
        }
      }
      setTagDraft("");
      if (!keepOpen) {
        setAddingTag(false);
      }
    },
    [commitMobileDraft]
  );

  const handleAskAi = useCallback(
    (
      _targetNote: NoteRecord | null,
      targetLocked: boolean,
      selectedText: string,
      instruction?: string,
      generatedText?: string
    ) => {
      if (targetLocked) {
        ctx.ui.toast(nt("toast.unlockBeforeAi"), "warning");
        return;
      }
      const trimmed = selectedText.trim();
      const trimmedInstruction = instruction?.trim() || "";
      const trimmedGenerated = generatedText?.trim() || "";

      const sections: string[] = [];
      if (trimmed) {
        const quoted = trimmed.replace(/\r?\n/g, "\n> ");
        sections.push(`> ${quoted}`);
      }
      if (trimmedGenerated) {
        sections.push(
          `${nt("editor.inlineAiGeneratedRef")}:\n${trimmedGenerated}`
        );
      }
      if (trimmedInstruction) {
        sections.push(trimmedInstruction);
      }

      if (sections.length === 0) {
        ctx.ui.openAiSidebar(undefined, { autoSend: false });
        return;
      }

      // When the user hasn't typed an instruction yet, end with a blank line so
      // the cursor lands ready for them to describe what they want before sending.
      const draft = trimmedInstruction
        ? sections.join("\n\n")
        : `${sections.join("\n\n")}\n\n`;

      ctx.ui.openAiSidebar(draft, { autoSend: false });
    },
    [ctx]
  );

  const handleRunAiInstruction = useCallback(
    (targetNote: NoteRecord | null, targetLocked: boolean, instruction: string) => {
      if (targetLocked) {
        ctx.ui.toast(nt("toast.unlockBeforeAi"), "warning");
        return;
      }
      const trimmed = instruction.trim();
      if (!trimmed) {
        ctx.ui.openAiSidebar();
        return;
      }
      if (!targetNote) {
        ctx.ui.openAiSidebar(trimmed);
        return;
      }
      ctx.ui.openAiSidebar(
        nt("view.aiPromptNoteInstruction", {
          title: targetNote.title || nt("common.untitledNote"),
          instruction: trimmed,
        })
      );
    },
    [ctx]
  );

  const handleSelectHeading = useCallback(
    (index: number) => {
      getActiveEditorRef().current?.scrollToHeading(index);
    },
    [getActiveEditorRef]
  );

  const handleMobileOpenNote = useCallback((noteId: string) => {
    mobileDraftRef.current = null;
    setMobileDraft(null);
    mobileFreshCreatedNoteIdRef.current = null;
    notesStore.setActiveNoteId(noteId);
    setMobileOutlineOpen(false);
    setHistoryOpen(false);
    setMobileEditing(false);
    setMobileScreen("doc");
  }, []);

  const handleMobileBackToList = useCallback(() => {
    getActiveEditorRef().current?.blurEditor();
    if (mobileDraftRef.current) {
      mobileDraftRef.current = null;
      setMobileDraft(null);
      mobileFreshCreatedNoteIdRef.current = null;
    } else if (mobileFreshCreatedNoteIdRef.current) {
      const freshId = mobileFreshCreatedNoteIdRef.current;
      mobileFreshCreatedNoteIdRef.current = null;
      const freshNote = notesStore.getState().notes.find((n) => n.id === freshId);
      if (freshNote && isEffectivelyEmptyNote(freshNote)) {
        notesStore.deleteNotePermanently(freshId);
      }
    }
    setMobileEditing(false);
    setMobileOutlineOpen(false);
    setHistoryOpen(false);
    setAddingTag(false);
    setTagDraft("");
    setMobileScreen("list");
  }, [getActiveEditorRef]);

  const handleEnterMobileEdit = useCallback(() => {
    if (!activeNote || activeNote.trashed || isActiveNoteLocked) return;
    setMobileEditing(true);
    getActiveEditorRef().current?.focusPreserveScroll();
  }, [activeNote, isActiveNoteLocked, getActiveEditorRef]);

  const handleDoneMobileEdit = useCallback(() => {
    if (mobileDraftRef.current) {
      handleMobileBackToList();
      return;
    }
    setMobileEditing(false);
  }, [handleMobileBackToList]);

  const handleMobileManageTags = useCallback(() => {
    if (!activeNote || activeNote.trashed || isActiveNoteLocked) return;
    setTagDraft("");
    setAddingTagPane("left");
    setAddingTag(true);
    getActiveEditorRef().current?.scrollToTop();
  }, [activeNote, isActiveNoteLocked, getActiveEditorRef]);

  // Listen to notes:command events dispatched by registered plugin commands
  const handleToggleSidebarRef = useRef(handleToggleSidebar);
  handleToggleSidebarRef.current = handleToggleSidebar;
  const handleToggleOutlineRef = useRef(handleToggleOutline);
  handleToggleOutlineRef.current = handleToggleOutline;
  const handleToggleHistoryRef = useRef(handleToggleHistory);
  handleToggleHistoryRef.current = handleToggleHistory;
  const activeNoteRef = useRef(activeNote);
  activeNoteRef.current = activeNote;

  const handleNotesCommand = useCallback(
    (cmd: string) => {
      const curState = notesStore.getState();

      switch (cmd) {
        case "notes.save":
          void notesStore.flushPersistence().then(() => {
            ctx.ui.toast(nt("toast.savedNow"), "success");
          });
          break;
        case "notes.find":
        case "notes.replace": {
          if (lockModalRef.current || templateModalOpenRef.current) break;
          const targetGroup =
            !isMobileRef.current &&
            curState.panes.right !== null &&
            curState.focusedPane === "right"
              ? curState.panes.right
              : curState.panes.left;
          const targetId =
            getGroupActiveNoteId(targetGroup) || curState.activeNoteId;
          const targetNote = isSplitModeRef.current
            ? curState.notes.find((n) => n.id === targetId) ?? activeNoteRef.current
            : activeNoteRef.current ?? curState.notes.find((n) => n.id === targetId);
          if (!targetNote || notesStore.isNoteLocked(targetNote)) break;
          getActiveEditorRef().current?.openFindBar(
            cmd === "notes.replace"
              ? { focusReplace: true, toggle: true }
              : { toggle: true }
          );
          break;
        }
        case "notes.search":
          if (!isMobileRef.current) {
            if (curState.focusMode) {
              notesStore.toggleFocusMode();
            }
            if (curState.sidebarCollapsed) {
              notesStore.toggleSidebar();
            }
          }
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              const input = notesRootRef.current?.querySelector<HTMLInputElement>(
                'input[data-notes-search="true"]'
              );
              input?.focus();
              input?.select();
            });
          });
          break;
        case "notes.openTrash":
          if (isMobileRef.current) {
            setMobileSidebarOpen(false);
            setMobileEditing(false);
            setMobileScreen("list");
          } else {
            if (curState.focusMode) {
              notesStore.toggleFocusMode();
            }
            if (curState.sidebarCollapsed) {
              notesStore.toggleSidebar();
            }
          }
          notesStore.setQuickFilter("trash");
          break;
        case "notes.emptyTrash":
          void handleEmptyTrashRef.current();
          break;
        case "notes.toggleSidebar":
          handleToggleSidebarRef.current();
          break;
        case "notes.toggleOutline":
          handleToggleOutlineRef.current();
          break;
        case "notes.toggleHistory":
          handleToggleHistoryRef.current();
          break;
        case "notes.toggleSourceMode":
          notesStore.setEditorMode(
            curState.editorMode === "rich" ? "markdown" : "rich"
          );
          break;
        case "notes.toggleFocus":
          notesStore.toggleFocusMode();
          break;
        case "notes.splitRight": {
          const curNote = activeNoteRef.current;
          if (curNote && !isMobileRef.current) {
            notesStore.openNoteInSplit(curNote.id);
          }
          break;
        }
        case "notes.closeTab": {
          if (isMobileRef.current) break;
          const group =
            curState.focusedPane === "right"
              ? curState.panes.right
              : curState.panes.left;
          if (group && group.tabs.length > 0) {
            if (group.tabs[group.activeIndex]?.locked) {
              ctx.ui.toast(nt("tabs.lockedBadge"), "info");
            } else {
              notesStore.closePaneTab(curState.focusedPane, group.activeIndex);
            }
          }
          break;
        }
        case "notes.reopenTab":
          if (!isMobileRef.current) {
            notesStore.reopenClosedTab();
          }
          break;
        case "notes.focusOtherPane":
          if (!isMobileRef.current && curState.panes.right !== null) {
            notesStore.setFocusedPane(
              curState.focusedPane === "left" ? "right" : "left"
            );
          }
          break;
        default:
          break;
      }
    },
    [ctx, getActiveEditorRef]
  );

  useEffect(() => {
    const sub = ctx.events.on("notes:command", (rawPayload) => {
      const eventCmd =
        rawPayload && typeof rawPayload === "object"
          ? (rawPayload as { command?: string }).command
          : undefined;
      const pending = notesStore.consumePendingCommand();
      const cmd = pending ?? eventCmd;
      if (!cmd) return;
      handleNotesCommand(cmd);
    });
    const pendingOnMount = notesStore.consumePendingCommand();
    if (pendingOnMount) {
      handleNotesCommand(pendingOnMount);
    }
    return () => {
      sub.dispose();
    };
  }, [ctx, handleNotesCommand]);

  // Move editor cursor to the target pane ONLY when focusRequestSeq actually increments
  useEffect(() => {
    if (isMobile || state.focusRequestSeq <= lastHandledFocusSeqRef.current) return;
    lastHandledFocusSeqRef.current = state.focusRequestSeq;
    const curState = notesStore.getState();
    const pane = curState.focusedPane;
    const splitActive = curState.panes.right !== null;
    const group = pane === "right" && splitActive ? curState.panes.right : curState.panes.left;
    const targetId = getGroupActiveNoteId(group) || curState.activeNoteId;
    const targetNote = curState.notes.find((n) => n.id === targetId);
    if (!targetNote || notesStore.isNoteLocked(targetNote)) return;
    const raf = requestAnimationFrame(() => {
      const ref = pane === "right" && splitActive ? rightEditorRef : leftEditorRef;
      ref.current?.focusPreserveScroll();
    });
    return () => cancelAnimationFrame(raf);
  }, [state.focusRequestSeq, isMobile]);

  const handleDividerPointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0 || !splitContainerRef.current) return;
      e.preventDefault();
      draggingSplitRef.current = true;
      const el = e.currentTarget;
      el.setPointerCapture(e.pointerId);
      const vertical = notesStore.getState().splitDirection === "vertical";
      const prevCursor = document.body.style.cursor;
      const prevSelect = document.body.style.userSelect;
      document.body.style.cursor = vertical ? "row-resize" : "col-resize";
      document.body.style.userSelect = "none";

      const updateRatio = (clientX: number, clientY: number) => {
        const container = splitContainerRef.current;
        if (!container) return;
        const rect = container.getBoundingClientRect();
        if (vertical) {
          if (rect.height <= 0) return;
          notesStore.setSplitRatio((clientY - rect.top) / rect.height);
        } else {
          if (rect.width <= 0) return;
          notesStore.setSplitRatio((clientX - rect.left) / rect.width);
        }
      };

      const onMove = (ev: PointerEvent) => {
        if (!draggingSplitRef.current) return;
        updateRatio(ev.clientX, ev.clientY);
      };
      const onUp = () => {
        draggingSplitRef.current = false;
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevSelect;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    []
  );

  useEffect(() => {
    return () => {
      sidebarResizeCleanupRef.current?.();
      sidebarResizeCleanupRef.current = null;
    };
  }, []);

  const handleSidebarResizePointerDown = useCallback(
    (e: React.PointerEvent<HTMLDivElement>) => {
      if (e.button !== 0) return;
      e.preventDefault();
      sidebarResizeCleanupRef.current?.();

      const el = e.currentTarget;
      const pointerId = e.pointerId;
      try {
        el.setPointerCapture(pointerId);
      } catch {
        // Ignore if pointer capture is not supported
      }

      const startX = e.clientX;
      const currentWidth = notesStore.getState().sidebarWidth;
      const previousValidWidth =
        Number.isFinite(currentWidth) &&
        currentWidth >= MIN_SIDEBAR_WIDTH &&
        currentWidth <= MAX_SIDEBAR_WIDTH
          ? currentWidth
          : DEFAULT_SIDEBAR_WIDTH;

      draggingSidebarRef.current = true;
      setIsResizingSidebar(true);

      const prevCursor = document.body.style.cursor;
      const prevSelect = document.body.style.userSelect;
      document.body.style.cursor = "col-resize";
      document.body.style.userSelect = "none";

      let cleaned = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        draggingSidebarRef.current = false;
        setIsResizingSidebar(false);
        document.body.style.cursor = prevCursor;
        document.body.style.userSelect = prevSelect;
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
        window.removeEventListener("pointercancel", onUp);
        try {
          if (el.hasPointerCapture(pointerId)) {
            el.releasePointerCapture(pointerId);
          }
        } catch {
          // Ignore release errors
        }
        if (sidebarResizeCleanupRef.current === cleanup) {
          sidebarResizeCleanupRef.current = null;
        }
      };

      const onMove = (ev: PointerEvent) => {
        if (!draggingSidebarRef.current || ev.pointerId !== pointerId) return;
        const rawWidth = previousValidWidth + (ev.clientX - startX);
        if (rawWidth < SIDEBAR_COLLAPSE_SNAP_PX) {
          cleanup();
          notesStore.setSidebarWidth(previousValidWidth);
          if (!notesStore.getState().sidebarCollapsed) {
            notesStore.toggleSidebar();
          }
          return;
        }
        const rootWidth = notesRootRef.current?.getBoundingClientRect().width ?? 0;
        const dynamicMaxWidth =
          rootWidth > 0
            ? Math.min(
                MAX_SIDEBAR_WIDTH,
                Math.max(MIN_SIDEBAR_WIDTH, Math.floor(rootWidth - 320))
              )
            : MAX_SIDEBAR_WIDTH;
        notesStore.setSidebarWidth(Math.min(rawWidth, dynamicMaxWidth));
      };

      const onUp = (ev: PointerEvent) => {
        if (ev.pointerId !== pointerId) return;
        cleanup();
      };

      sidebarResizeCleanupRef.current = cleanup;
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      window.addEventListener("pointercancel", onUp);
    },
    []
  );

  const hasActiveFilter = Boolean(
    state.searchQuery.trim() ||
      (!isTreeMode && state.activeFolderId) ||
      state.activeTag ||
      state.quickFilter !== "all"
  );

  const isSidebarOpen = isMobile ? mobileSidebarOpen : !state.sidebarCollapsed;
  const desktopSidebarVisible = !isMobile && isSidebarOpen && !state.focusMode;

  // Prevent hidden sidebar controls from holding or receiving keyboard focus
  useEffect(() => {
    const el = desktopSidebarWrapRef.current;
    if (!el) return;
    if (!desktopSidebarVisible) {
      const active = document.activeElement;
      if (active instanceof HTMLElement && el.contains(active)) {
        active.blur();
      }
    }
    el.inert = !desktopSidebarVisible;
  }, [desktopSidebarVisible, isMobile]);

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

  const buildPaneTabs = (group: NoteTabGroupState | null) => {
    if (!group) {
      return {
        docTabs: [] as Array<{
          noteId: string;
          title: string;
          isPrivate?: boolean;
          locked?: boolean;
          sourceIndex: number;
        }>,
        activeTabIndex: 0,
      };
    }
    const docTabs: Array<{
      noteId: string;
      title: string;
      isPrivate?: boolean;
      locked?: boolean;
      sourceIndex: number;
    }> = [];
    let mappedActiveIdx = 0;
    for (let i = 0; i < group.tabs.length; i += 1) {
      const tabItem = group.tabs[i];
      const note = notesById.get(tabItem.noteId);
      if (!note) continue;
      if (i === group.activeIndex) {
        mappedActiveIdx = docTabs.length;
      }
      docTabs.push({
        noteId: note.id,
        title: note.title || t("common.untitledNote"),
        isPrivate: Boolean(note.isPrivate),
        locked: Boolean(tabItem.locked),
        sourceIndex: i,
      });
    }
    return { docTabs, activeTabIndex: mappedActiveIdx };
  };

  const renderTrashedBanner = (note: NoteRecord | null) =>
    note?.trashed ? (
      <div
        className={`px-4 py-2.5 shrink-0 border-b border-light-outline-variant dark:border-dark-outline-variant bg-light-error-container/50 dark:bg-dark-error-container/35 flex ${
          isMobile ? "flex-col items-stretch gap-2" : "flex-wrap items-center justify-between gap-2"
        } text-body-sm`}
      >
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 min-w-0 text-light-on-error-container dark:text-dark-on-error-container">
          <span>{t("view.trashedBanner")}</span>
          {note.trashedFromPath && (
            <span className="text-label-sm opacity-80 truncate">
              · {t("view.trashedFromPath", { path: note.trashedFromPath })}
            </span>
          )}
        </div>
        <div className={`flex items-center gap-2 shrink-0 ${isMobile ? "w-full" : ""}`}>
          <button
            type="button"
            onClick={() => handleRestoreNote(note)}
            className={`${
              isMobile ? "flex-1 h-9 rounded-lg justify-center" : "h-7 rounded-sm"
            } px-2.5 bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-label-sm font-medium text-office-blue dark:text-dark-primary hover:border-office-blue dark:hover:border-dark-primary inline-flex items-center gap-1 transition-colors duration-150`}
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>{t("view.restoreNote")}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleDeleteNotePermanently(note)}
            className={`${
              isMobile ? "flex-1 h-9 rounded-lg justify-center" : "h-7 rounded-sm"
            } px-2.5 bg-light-error text-white text-label-sm font-medium hover:opacity-90 inline-flex items-center gap-1 whitespace-nowrap transition-opacity duration-150`}
          >
            <Trash2 className="w-3.5 h-3.5 shrink-0" />
            <span>{t("view.deletePermanently")}</span>
          </button>
          {!isMobile && trashedCount > 0 && (
            <button
              type="button"
              onClick={() => void handleEmptyTrash()}
              title={t("sidebar.emptyTrashTitle")}
              className="h-7 px-2.5 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-error/45 dark:border-dark-error/45 text-label-sm font-medium text-light-error dark:text-dark-error hover:bg-light-error hover:text-white hover:border-light-error dark:hover:bg-dark-error dark:hover:text-white dark:hover:border-dark-error inline-flex items-center gap-1 whitespace-nowrap transition-colors duration-150"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" />
              <span>
                {t("view.emptyTrashAction")}
                {trashedCount > 1 ? ` (${trashedCount})` : ""}
              </span>
            </button>
          )}
        </div>
      </div>
    ) : null;

  const renderDocumentHeader = (
    paneId: NotePaneId,
    paneNote: NoteRecord | null,
    paneLocked: boolean,
    paneFolderName: string,
    paneWordCount: number,
    paneEditorRef: React.RefObject<TiptapMarkdownEditorHandle | null>,
    paneTitleRef: React.RefObject<HTMLInputElement | null>
  ) => {
    if (!paneNote || paneLocked) return null;
    const isAddingTagHere = addingTag && addingTagPane === paneId;

    if (isMobile) {
      return (
        <div className="w-full">
          <div className="mb-2 flex items-center gap-1.5 text-[12px] leading-[18px] text-light-outline dark:text-dark-outline tabular-nums select-none">
            {paneNote.isPrivate && (
              <Lock
                className="w-3 h-3 shrink-0 text-office-blue dark:text-dark-primary"
                strokeWidth={1.75}
              />
            )}
            <span className="truncate">{paneFolderName}</span>
            <span aria-hidden="true">·</span>
            <span className="shrink-0">
              {formatRelativeTime(paneNote.updatedAt, locale)}
            </span>
            <span aria-hidden="true">·</span>
            <span className="shrink-0">
              {t("mobile.wordCount", { words: paneWordCount })}
            </span>
          </div>

          {mobileEditing && !paneNote.trashed ? (
            <input
              ref={paneTitleRef}
              type="text"
              value={paneNote.title}
              onChange={(e) => {
                const nextTitle = e.target.value;
                if (mobileDraftRef.current && mobileDraftRef.current.id === paneNote.id) {
                  if (nextTitle.trim().length > 0) {
                    commitMobileDraft({ title: nextTitle });
                  } else {
                    const updatedDraft = { ...mobileDraftRef.current, title: nextTitle };
                    mobileDraftRef.current = updatedDraft;
                    setMobileDraft(updatedDraft);
                  }
                  return;
                }
                notesStore.updateNote(paneNote.id, { title: nextTitle });
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  paneEditorRef.current?.focusStart();
                }
              }}
              placeholder={
                paneNote.isPrivate
                  ? t("common.untitledPrivateNote")
                  : t("common.untitledNote")
              }
              aria-label={t("view.titleAria")}
              className="w-full bg-transparent border-0 p-0 text-[24px] leading-[33px] font-bold tracking-[-0.02em] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none selectable-text"
            />
          ) : (
            <h1
              style={{ textWrap: "balance" }}
              className="m-0 text-[24px] leading-[33px] font-bold tracking-[-0.02em] text-light-on-surface dark:text-dark-on-surface break-words"
            >
              {paneNote.title || t("common.untitledNote")}
            </h1>
          )}

          {paneNote.tags.length > 0 || mobileEditing || isAddingTagHere ? (
            <div className="mt-3 mb-5 flex flex-wrap items-center gap-1.5 min-h-[24px]">
              {paneNote.tags.map((tag) => (
                <span
                  key={tag}
                  className="inline-flex items-center gap-1 h-6 pl-2.5 pr-1.5 rounded-full bg-light-surface-container dark:bg-dark-surface-container text-[12px] text-light-on-surface-variant dark:text-dark-on-surface-variant"
                >
                  <button
                    type="button"
                    onClick={() => {
                      notesStore.setActiveTag(tag);
                      handleMobileBackToList();
                    }}
                    title={t("view.filterTag", { tag })}
                    className="active:text-office-blue dark:active:text-dark-primary transition-colors"
                  >
                    #{tag}
                  </button>
                  {!paneNote.trashed && (mobileEditing || isAddingTagHere) && (
                    <button
                      type="button"
                      onClick={() => {
                        if (mobileDraftRef.current && mobileDraftRef.current.id === paneNote.id) {
                          const updatedDraft = {
                            ...mobileDraftRef.current,
                            tags: mobileDraftRef.current.tags.filter((item) => item !== tag),
                          };
                          mobileDraftRef.current = updatedDraft;
                          setMobileDraft(updatedDraft);
                          return;
                        }
                        notesStore.removeTag(paneNote.id, tag);
                      }}
                      title={t("view.removeTag", { tag })}
                      aria-label={t("view.removeTagAria", { tag })}
                      className="w-4 h-4 rounded-full inline-flex items-center justify-center text-light-outline dark:text-dark-outline active:text-light-error dark:active:text-dark-error transition-colors"
                    >
                      <X className="w-2.5 h-2.5" />
                    </button>
                  )}
                </span>
              ))}

              {!paneNote.trashed &&
                (mobileEditing || isAddingTagHere) &&
                (isAddingTagHere ? (
                  <div className="inline-flex items-center h-6 px-2.5 rounded-full bg-light-surface dark:bg-dark-surface border border-office-blue dark:border-dark-primary">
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
                            handleCommitTag(paneNote, parts[i], true);
                          }
                          setTagDraft(parts[parts.length - 1] ?? "");
                          return;
                        }
                        setTagDraft(val);
                      }}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                          e.preventDefault();
                          handleCommitTag(paneNote, tagDraft, true);
                        } else if (e.key === "Escape") {
                          e.stopPropagation();
                          setTagDraft("");
                          setAddingTag(false);
                        }
                      }}
                      onBlur={() => handleCommitTag(paneNote, tagDraft, false)}
                      placeholder={t("view.tagPlaceholder")}
                      className="w-24 bg-transparent border-0 p-0 text-[12px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none"
                    />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setTagDraft("");
                      setAddingTagPane(paneId);
                      setAddingTag(true);
                    }}
                    className="inline-flex items-center gap-1 h-6 px-2 rounded-full text-[12px] text-light-outline dark:text-dark-outline active:text-office-blue dark:active:text-dark-primary active:bg-light-surface-container dark:active:bg-dark-surface-container transition-colors"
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
      );
    }

    return (
      <div className="w-full">
        <input
          ref={paneTitleRef}
          type="text"
          value={paneNote.title}
          readOnly={paneNote.trashed}
          onChange={(e) =>
            notesStore.updateNote(paneNote.id, { title: e.target.value })
          }
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) {
              e.preventDefault();
              paneEditorRef.current?.focusStart();
            }
          }}
          placeholder={t("common.untitledNote")}
          aria-label={t("view.titleAria")}
          className="w-full bg-transparent border-0 p-0 font-headline text-headline-lg text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline dark:placeholder:text-dark-outline focus:outline-none selectable-text"
        />

        <div className="mt-2.5 mb-5 flex flex-wrap items-center gap-1.5 min-h-[24px]">
          {paneNote.tags.map((tag) => (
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
              {!paneNote.trashed && (
                <button
                  type="button"
                  onClick={() => notesStore.removeTag(paneNote.id, tag)}
                  title={t("view.removeTag", { tag })}
                  aria-label={t("view.removeTagAria", { tag })}
                  className="w-3.5 h-3.5 rounded-full inline-flex items-center justify-center text-light-outline dark:text-dark-outline hover:text-light-error dark:hover:text-dark-error transition-colors"
                >
                  <X className="w-2.5 h-2.5" />
                </button>
              )}
            </span>
          ))}

          {!paneNote.trashed &&
            (isAddingTagHere ? (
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
                        handleCommitTag(paneNote, parts[i], true);
                      }
                      setTagDraft(parts[parts.length - 1] ?? "");
                      return;
                    }
                    setTagDraft(val);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                      e.preventDefault();
                      handleCommitTag(paneNote, tagDraft, true);
                    } else if (e.key === "Escape") {
                      e.stopPropagation();
                      setTagDraft("");
                      setAddingTag(false);
                    }
                  }}
                  onBlur={() => handleCommitTag(paneNote, tagDraft, false)}
                  placeholder={t("view.tagPlaceholder")}
                  className="w-24 bg-transparent border-0 p-0 text-[12px] text-light-on-surface dark:text-dark-on-surface placeholder:text-light-outline focus:outline-none"
                />
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setTagDraft("");
                  setAddingTagPane(paneId);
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
    );
  };

  const renderPane = (paneId: NotePaneId) => {
    const paneNote = paneId === "right" ? rightNote : leftNote;
    const paneGroup = paneId === "right" ? state.panes.right : state.panes.left;
    const paneEditorRef = paneId === "right" ? rightEditorRef : leftEditorRef;
    const paneTitleRef = paneId === "right" ? rightTitleInputRef : leftTitleInputRef;
    const isFocused = !isSplitMode || state.focusedPane === paneId;
    const paneLocked = Boolean(paneNote && notesStore.isNoteLocked(paneNote));
    const paneFolderPath = paneNote ? notesStore.getFolderPath(paneNote.folderId) : [];
    const paneFolderName = paneNote
      ? paneNote.trashed && paneNote.trashedFromPath && paneFolderPath.length === 0
        ? paneNote.trashedFromPath
        : paneNote.folderId
          ? notesStore.getFolderName(paneNote.folderId)
          : t("common.defaultFolder")
      : "";
    const paneWordCount = paneNote && !paneLocked ? countWords(paneNote.content) : 0;
    const paneReadingMinutes = estimateReadingMinutes(paneWordCount);
    const { docTabs, activeTabIndex } = buildPaneTabs(paneGroup);
    const paneTrashedBanner = renderTrashedBanner(paneNote);
    const paneDocHeader = renderDocumentHeader(
      paneId,
      paneNote,
      paneLocked,
      paneFolderName,
      paneWordCount,
      paneEditorRef,
      paneTitleRef
    );

    return (
      <div
        key={paneId}
        onMouseDownCapture={(e) => {
          const target = e.target as HTMLElement | null;
          if (
            target?.closest('[data-no-pane-focus="true"]') ||
            (e.button === 1 && target?.closest('[data-middle-click-tab="true"]'))
          ) {
            return;
          }
          if (isSplitMode && state.focusedPane !== paneId) {
            notesStore.setFocusedPane(paneId);
          }
        }}
        style={
          isSplitMode && paneId === "left"
            ? isVerticalSplit
              ? { height: `${state.splitRatio * 100}%` }
              : { width: `${state.splitRatio * 100}%` }
            : undefined
        }
        className={`${
          isSplitMode && paneId === "left" ? "shrink-0" : "flex-1"
        } min-w-0 min-h-0 ${
          isVerticalSplit ? "w-full" : "h-full"
        } flex flex-col overflow-hidden relative ${
          isMobile
            ? "bg-light-background dark:bg-dark-background"
            : "bg-light-surface dark:bg-dark-surface"
        }`}
      >
        <NotesHeader
          ctx={ctx}
          layoutMode={layoutMode}
          activeNote={paneNote}
          isLocked={paneLocked}
          hasVaultPassword={hasVaultPassword}
          folders={state.folders}
          folderPath={paneFolderPath}
          folderName={paneFolderName}
          wordCount={paneWordCount}
          readingMinutes={paneReadingMinutes}
          editorMode={state.editorMode}
          pageWidth={state.pageWidth}
          sidebarCollapsed={!isSidebarOpen}
          outlineVisible={isFocused && showOutlinePanel}
          historyVisible={isFocused && showHistoryDrawer}
          focusMode={state.focusMode}
          saveStatus={state.saveStatus}
          getEditorHtml={() => paneEditorRef.current?.getHtml() ?? ""}
          onToggleSidebar={handleToggleSidebar}
          onToggleOutline={() => {
            if (isSplitMode && state.focusedPane !== paneId) {
              notesStore.setFocusedPane(paneId);
              if (isMobile) {
                setMobileOutlineOpen(true);
                setHistoryOpen(false);
              } else {
                if (!notesStore.getState().showOutline) {
                  notesStore.toggleOutline();
                }
                setHistoryOpen(false);
              }
              return;
            }
            handleToggleOutline();
          }}
          onToggleHistory={() => {
            if (isSplitMode && state.focusedPane !== paneId) {
              notesStore.setFocusedPane(paneId);
              setHistoryOpen(true);
              if (isMobile) {
                setMobileOutlineOpen(false);
              } else if (notesStore.getState().showOutline) {
                notesStore.toggleOutline();
              }
              return;
            }
            handleToggleHistory();
          }}
          onToggleFocusMode={() => notesStore.toggleFocusMode()}
          onChangeEditorMode={(mode) => notesStore.setEditorMode(mode)}
          onChangePageWidth={(width) => notesStore.setPageWidth(width)}
          onTogglePin={() => {
            if (!paneNote) return;
            if (mobileDraftRef.current && mobileDraftRef.current.id === paneNote.id) {
              const updatedDraft = {
                ...mobileDraftRef.current,
                pinned: !mobileDraftRef.current.pinned,
              };
              mobileDraftRef.current = updatedDraft;
              setMobileDraft(updatedDraft);
              return;
            }
            handleTogglePinNote(paneNote);
          }}
          onToggleStar={() => {
            if (!paneNote) return;
            if (mobileDraftRef.current && mobileDraftRef.current.id === paneNote.id) {
              const updatedDraft = {
                ...mobileDraftRef.current,
                starred: !mobileDraftRef.current.starred,
              };
              mobileDraftRef.current = updatedDraft;
              setMobileDraft(updatedDraft);
              return;
            }
            handleToggleStarNote(paneNote);
          }}
          onMoveToFolder={(folderId) => {
            if (!paneNote) return;
            if (mobileDraftRef.current && mobileDraftRef.current.id === paneNote.id) {
              const updatedDraft = {
                ...mobileDraftRef.current,
                folderId,
              };
              mobileDraftRef.current = updatedDraft;
              setMobileDraft(updatedDraft);
              return;
            }
            handleMoveNoteToFolder(paneNote, folderId);
          }}
          onExportMarkdown={() => paneNote && void handleExportNote(paneNote)}
          onExportHtml={() => paneNote && void handleExportHtml(paneNote, paneId)}
          onCopyRichText={() => paneNote && void handleCopyRichText(paneNote, paneId)}
          onCopyMarkdown={() => paneNote && void handleCopyMarkdown(paneNote)}
          onLockNote={() => paneNote && handleLockNote(paneNote)}
          onTogglePrivate={() =>
            paneNote && void handleTogglePrivateNote(paneNote)
          }
          onDuplicateNote={() => paneNote && handleDuplicateNote(paneNote)}
          onMoveToTrash={() => paneNote && handleTrashNote(paneNote)}
          onChangeVaultPassword={() => setLockModal({ mode: "change" })}
          onCreateNote={() => handleCreateNote()}
          onImportMarkdown={() => void handleImportMarkdown()}
          onRestoreNote={() => paneNote && handleRestoreNote(paneNote)}
          onDeletePermanently={() =>
            paneNote && void handleDeleteNotePermanently(paneNote)
          }
          onBackToList={handleMobileBackToList}
          onOpenFind={() => paneEditorRef.current?.openFindBar()}
          onManageTags={handleMobileManageTags}
          mobileEditing={isMobile && mobileEditing}
          onDoneEditing={handleDoneMobileEdit}
          onRegisterMobileBackCloser={
            isMobile ? registerMobileChildSheetCloser : undefined
          }
          docTabs={isMobile ? undefined : docTabs}
          activeTabIndex={activeTabIndex}
          isSplitMode={isSplitMode}
          isFocusedPane={isFocused}
          paneSide={paneId}
          draggingTabSourceIndex={
            activeTabDrag?.source.fromPane === paneId
              ? activeTabDrag.source.fromIndex
              : null
          }
          onSelectDocTab={(idx) => notesStore.selectPaneTab(paneId, idx)}
          onCloseDocTab={(idx) => notesStore.closePaneTab(paneId, idx)}
          onNewDocTab={() => handleCreateNoteInPane(paneId)}
          onSplitRight={() =>
            paneNote && notesStore.openNoteInSplit(paneNote.id, "horizontal", paneId)
          }
          onClosePaneGroup={() => notesStore.closeSplitPane(paneId)}
          onMoveTabToOtherPane={(idx) =>
            notesStore.moveTabToOtherPane(paneId, idx)
          }
          onCloseOtherTabs={(idx) => notesStore.closeOtherPaneTabs(paneId, idx)}
          onTabPointerDown={(tab, e) =>
            handleTabPointerDown(
              {
                fromPane: paneId,
                fromIndex: tab.sourceIndex,
                noteId: tab.noteId,
                title: tab.title,
                locked: tab.locked,
              },
              e
            )
          }
          onShouldSuppressTabClick={shouldSuppressTabClick}
          onOpenTabContextMenu={(tab, position) =>
            setTabContextMenu({
              paneId,
              noteId: tab.noteId,
              sourceIndex: tab.sourceIndex,
              position,
            })
          }
        />

        {/* Pane body strictly below header so header drags never trigger edge auto-split */}
        <div
          data-note-pane-body={paneId}
          className="flex-1 min-h-0 flex flex-col overflow-hidden relative"
        >
        {/* Drag-and-drop visual overlay for cross-pane move or single-pane edge auto-split */}
        {!isMobile &&
          activeTabDrag?.target?.kind === "move-pane" &&
          activeTabDrag.target.toPane === paneId && (
            <div className="absolute inset-2 z-30 rounded-lg border-2 border-dashed border-office-blue dark:border-dark-primary bg-office-blue/10 dark:bg-dark-primary/15 pointer-events-none flex items-center justify-center">
              <span className="px-3 py-1 rounded-full bg-light-surface/95 dark:bg-dark-surface/95 border border-office-blue/30 dark:border-dark-primary/40 text-label-md font-medium text-office-blue dark:text-dark-primary shadow-sm">
                {t("tabs.dragMoveHereHint")}
              </span>
            </div>
          )}
        {!isMobile &&
          !isSplitMode &&
          paneId === "left" &&
          activeTabDrag?.target?.kind === "split" && (
            <div
              className={`absolute z-30 rounded-lg border-2 border-dashed border-office-blue dark:border-dark-primary bg-office-blue/10 dark:bg-dark-primary/15 pointer-events-none flex items-center justify-center ${
                activeTabDrag.target.direction === "horizontal"
                  ? "right-2 top-2 bottom-2 w-[45%]"
                  : "inset-x-2 bottom-2 h-[42%]"
              }`}
            >
              <span className="px-3 py-1 rounded-full bg-light-surface/95 dark:bg-dark-surface/95 border border-office-blue/30 dark:border-dark-primary/40 text-label-md font-medium text-office-blue dark:text-dark-primary shadow-sm">
                {activeTabDrag.target.direction === "horizontal"
                  ? t("tabs.dragSplitRightHint")
                  : t("tabs.dragSplitDownHint")}
              </span>
            </div>
          )}

        {!paneNote ? (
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
        ) : paneLocked ? (
          <>
            {paneTrashedBanner}
            <PrivateNoteGate
              note={paneNote}
              hint={state.vaultLock?.hint}
              onUnlock={(password) => handleUnlockNote(paneNote, password)}
            />
          </>
        ) : (
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative selectable-text">
            <TiptapMarkdownEditor
              key={`${paneId}:${paneNote.id}`}
              ref={paneEditorRef}
              ctx={ctx}
              noteId={paneNote.id}
              docTitle={paneNote.title || t("common.untitledNote")}
              value={paneNote.content}
              mode={state.editorMode}
              readOnly={paneNote.trashed}
              pageWidth={state.pageWidth}
              layoutMode={layoutMode}
              focusMode={state.focusMode}
              mobileEditing={mobileEditing}
              onEnterMobileEdit={() => setMobileEditing(true)}
              onDoneEditing={handleDoneMobileEdit}
              onToggleFocusMode={() => notesStore.toggleFocusMode()}
              onChange={(md) => {
                if (mobileDraftRef.current && mobileDraftRef.current.id === paneNote.id) {
                  if (md.trim().length > 0) {
                    commitMobileDraft({ content: md });
                  }
                  return;
                }
                notesStore.updateNote(paneNote.id, { content: md });
              }}
              onAskAi={(selectedText, instruction, generatedText) =>
                handleAskAi(
                  paneNote,
                  paneLocked,
                  selectedText,
                  instruction,
                  generatedText
                )
              }
              onRunAiInstruction={(instruction) =>
                handleRunAiInstruction(paneNote, paneLocked, instruction)
              }
              onActiveHeadingChange={isFocused ? setActiveHeadingIndex : undefined}
              topBanner={paneTrashedBanner}
              documentHeader={paneDocHeader}
            />

            {isMobile && !mobileEditing && !paneNote.trashed && (
              <div
                role="toolbar"
                aria-label={t("mobile.moreActionsTitle")}
                style={{ bottom: "max(18px, env(safe-area-inset-bottom, 0px))" }}
                className="uo-mobile-glass-pill absolute left-1/2 -translate-x-1/2 z-20 h-[46px] px-1.5 rounded-full inline-flex items-center gap-1 select-none"
              >
                <button
                  type="button"
                  onClick={() => ctx.ui.openAiSidebar()}
                  title={t("mobile.aiAssistantAria")}
                  aria-label={t("mobile.aiAssistantAria")}
                  className="h-[34px] px-3 rounded-full inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-office-blue dark:text-dark-primary active:bg-light-surface-container dark:active:bg-dark-surface-container transition-colors whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 shrink-0" strokeWidth={1.9} />
                  <span>{t("mobile.aiShort")}</span>
                </button>

                <button
                  type="button"
                  onClick={handleEnterMobileEdit}
                  className="h-[34px] px-4 rounded-full bg-office-blue text-white active:scale-95 transition-transform inline-flex items-center gap-1.5 text-[13px] font-semibold whitespace-nowrap"
                >
                  <Pencil className="w-3.5 h-3.5 shrink-0" strokeWidth={1.9} />
                  <span>{t("mobile.edit")}</span>
                </button>

                <button
                  type="button"
                  onClick={handleToggleOutline}
                  title={t("mobile.outlineShort")}
                  aria-label={t("mobile.outlineShort")}
                  className={`h-[34px] px-3 rounded-full inline-flex items-center gap-1.5 text-[12.5px] font-semibold transition-colors whitespace-nowrap ${
                    mobileOutlineOpen
                      ? "bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary"
                      : "text-light-on-surface dark:text-dark-on-surface active:bg-light-surface-container dark:active:bg-dark-surface-container"
                  }`}
                >
                  <ListTree className="w-3.5 h-3.5 shrink-0" strokeWidth={1.85} />
                  <span>{t("mobile.outlineShort")}</span>
                </button>
              </div>
            )}
          </div>
        )}
        </div>
      </div>
    );
  };

  const showMobileLibrary = isMobile && mobileScreen === "list";

  return (
    <div
      ref={notesRootRef}
      onDragEnter={handleRootDragEnter}
      onDragOver={handleRootDragOver}
      onDragLeave={handleRootDragLeave}
      onDrop={handleRootDrop}
      className={`flex-1 min-w-0 h-full flex overflow-hidden relative ${
        isMobile
          ? showMobileLibrary
            ? "bg-transparent"
            : "bg-[var(--uo-mobile-surface)]"
          : "bg-light-surface dark:bg-dark-surface"
      }`}
    >
      {/* Full-View Drag-and-Drop Import Overlay (.md / .markdown / .txt) */}
      {isDraggingNoteFile && (
        <div className="absolute inset-2 z-50 rounded-xl border-2 border-dashed border-office-blue dark:border-dark-primary bg-light-surface/90 dark:bg-dark-surface/90 backdrop-blur-[2px] flex flex-col items-center justify-center gap-2 pointer-events-none select-none">
          <div className="w-11 h-11 rounded-xl bg-office-blue/10 dark:bg-dark-primary/15 text-office-blue dark:text-dark-primary flex items-center justify-center">
            <FileUp className="w-5 h-5" />
          </div>
          <p className="text-body-md font-medium text-light-on-surface dark:text-dark-on-surface">
            {t("view.dropNoteOverlay")}
          </p>
          <p className="text-body-sm text-light-on-surface-variant dark:text-dark-on-surface-variant">
            {t("view.dropNoteOverlayHint")}
          </p>
        </div>
      )}
      {/* Desktop Left Collapsible & Resizable Sidebar */}
      {!isMobile && (() => {
        const effectiveSidebarWidth = state.sidebarWidth;
        return (
          <>
            <div
              ref={desktopSidebarWrapRef}
              aria-hidden={!desktopSidebarVisible}
              style={{
                width: desktopSidebarVisible ? `${effectiveSidebarWidth}px` : 0,
                maxWidth: desktopSidebarVisible
                  ? "max(210px, calc(100% - 320px))"
                  : undefined,
              }}
              className={`shrink-0 h-full overflow-hidden ${
                isResizingSidebar
                  ? ""
                  : "transition-[width,opacity] duration-200 ease-out"
              } ${
                desktopSidebarVisible
                  ? "opacity-100 visible"
                  : "opacity-0 pointer-events-none invisible"
              }`}
            >
              <div className="h-full w-full min-w-[210px]">
                <NotesSidebar
                  ctx={ctx}
                  layoutMode={layoutMode}
                  width={effectiveSidebarWidth}
                  onCollapseSidebar={handleToggleSidebar}
                  activeNoteId={activeNote?.id ?? null}
                  leftPaneNoteId={isSplitMode ? (leftNote?.id ?? null) : null}
                  rightPaneNoteId={isSplitMode ? (rightNote?.id ?? null) : null}
                  focusedPane={state.focusedPane}
                  splitDirection={state.splitDirection}
                  renamingNoteId={renamingNoteId}
                  onFinishRenameNote={() => setRenamingNoteId(null)}
                  onOpenNoteContextMenu={(note, position) =>
                    setContextMenu({ noteId: note.id, position })
                  }
                  onCreateNote={handleCreateNote}
                  onOpenTemplates={() => setTemplateModalOpen(true)}
                  onImportMarkdown={() => void handleImportMarkdown()}
                  onOpenNoteInNewTab={(noteId) => notesStore.openNoteInNewTab(noteId)}
                />
              </div>
            </div>
            {desktopSidebarVisible && (
              <div
                role="separator"
                aria-orientation="vertical"
                aria-label={t("sidebar.resizeAria")}
                aria-valuenow={effectiveSidebarWidth}
                aria-valuemin={MIN_SIDEBAR_WIDTH}
                aria-valuemax={MAX_SIDEBAR_WIDTH}
                title={t("sidebar.resizeTooltip")}
                onPointerDown={handleSidebarResizePointerDown}
                onDoubleClick={() => notesStore.setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
                className="w-[5px] -ml-[3px] -mr-[2px] z-10 h-full shrink-0 cursor-col-resize relative group/sidebar-divider flex items-center justify-center bg-transparent select-none"
              >
                <span
                  className={`h-full transition-colors ${
                    isResizingSidebar
                      ? "w-[2px] bg-office-blue dark:bg-dark-primary"
                      : "w-px bg-transparent group-hover/sidebar-divider:w-[2px] group-hover/sidebar-divider:bg-office-blue dark:group-hover/sidebar-divider:bg-dark-primary"
                  }`}
                />
              </div>
            )}
          </>
        );
      })()}

      {/* Mobile Screen 1: Editorial Notes Library */}
      {showMobileLibrary ? (
        <MobileNotesList
          ctx={ctx}
          renamingNoteId={renamingNoteId}
          onFinishRenameNote={() => setRenamingNoteId(null)}
          onOpenNote={handleMobileOpenNote}
          onCreateNote={handleCreateNote}
          onCreatePrivateNote={handleCreatePrivateNote}
          onQuickSaveNote={handleQuickSaveNote}
          onExpandQuickCapture={handleExpandQuickCapture}
          onTogglePinNote={handleTogglePinNote}
          onMoveNoteToFolder={handleMoveNoteToFolder}
          onTrashNote={handleTrashNote}
          onRestoreNote={handleRestoreNote}
          onDeleteNotePermanently={(note) => void handleDeleteNotePermanently(note)}
          onOpenTemplates={() => setTemplateModalOpen(true)}
          onImportMarkdown={() => void handleImportMarkdown()}
          onRegisterMobileBackCloser={registerMobileChildSheetCloser}
          onOpenNoteContextMenu={(note, position) =>
            setContextMenu({ noteId: note.id, position })
          }
        />
      ) : (
        /* Center Workspace Area (Single OR Dual Split Panes + Shared Outline/History) */
        <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden relative">
          {isSameNoteInBothPanes && (
            <div className="px-3 py-1 shrink-0 border-b border-emerald-500/25 bg-emerald-500/10 dark:bg-emerald-400/15 text-emerald-700 dark:text-emerald-300 text-[12px] flex items-center justify-center gap-1.5 select-none">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
              <span className="truncate">{t("tabs.sameNoteSyncBanner")}</span>
            </div>
          )}

          {externalConflicts.map((conflict) => (
            <div
              key={conflict.noteId}
              className="px-3 py-2 shrink-0 border-b border-amber-500/35 bg-amber-500/10 dark:bg-amber-400/15 flex flex-wrap items-center justify-between gap-2 text-[12.5px]"
            >
              <div className="flex items-center gap-2 min-w-0 text-amber-800 dark:text-amber-200">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span className="truncate font-medium">
                  {t("external.conflictTitle")}
                </span>
                <span className="hidden sm:inline opacity-75 truncate">
                  ({conflict.noteTitle})
                </span>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => handleConflictUseExternal(conflict)}
                  className="h-7 px-2.5 rounded-sm bg-office-blue text-white text-label-sm font-medium hover:bg-light-primary transition-colors"
                >
                  {t("external.useExternal")}
                </button>
                <button
                  type="button"
                  onClick={() => handleConflictKeepLocal(conflict)}
                  className="h-7 px-2.5 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-label-sm text-light-on-surface dark:text-dark-on-surface hover:border-office-blue transition-colors"
                >
                  {t("external.keepLocal")}
                </button>
                <button
                  type="button"
                  onClick={() => handleConflictSaveAsCopy(conflict)}
                  className="h-7 px-2.5 rounded-sm bg-light-surface dark:bg-dark-surface border border-light-outline-variant dark:border-dark-outline-variant text-label-sm text-light-on-surface dark:text-dark-on-surface hover:border-office-blue transition-colors"
                >
                  {t("external.saveAsCopy")}
                </button>
              </div>
            </div>
          ))}

          <div className="flex-1 min-h-0 flex overflow-hidden relative">
            <div
              ref={splitContainerRef}
              className={`flex-1 min-w-0 min-h-0 h-full flex ${
                isVerticalSplit ? "flex-col" : "flex-row"
              } overflow-hidden`}
            >
              {renderPane("left")}
              {isSplitMode && (
                <>
                  <div
                    role="separator"
                    aria-orientation={isVerticalSplit ? "horizontal" : "vertical"}
                    onPointerDown={handleDividerPointerDown}
                    onDoubleClick={() => notesStore.setSplitRatio(0.5)}
                    className={`${
                      isVerticalSplit
                        ? "h-[5px] w-full cursor-row-resize"
                        : "w-[5px] h-full cursor-col-resize"
                    } shrink-0 relative group/divider flex items-center justify-center bg-transparent select-none`}
                  >
                    <span
                      className={`${
                        isVerticalSplit ? "h-px w-full" : "w-px h-full"
                      } bg-light-outline-variant dark:bg-dark-outline-variant group-hover/divider:bg-office-blue dark:group-hover/divider:bg-dark-primary transition-colors`}
                    />
                  </div>
                  {renderPane("right")}
                </>
              )}
            </div>

            {/* Right Outline TOC Panel (overlay drawer on mobile; inline 208px on desktop) */}
            {showOutlinePanel && activeNote && (
              <>
                {isMobile && (
                  <div
                    aria-hidden="true"
                    onClick={() => setMobileOutlineOpen(false)}
                    className="fixed inset-0 z-20 bg-black/35"
                  />
                )}
                <OutlinePanel
                  noteId={activeNote.id}
                  headings={headings}
                  activeHeadingIndex={activeHeadingIndex}
                  layoutMode={layoutMode}
                  onSelectHeading={handleSelectHeading}
                  onClose={() => setMobileOutlineOpen(false)}
                />
              </>
            )}

            {/* Right Version History Drawer (full-screen overlay on mobile; inline 320px on desktop) */}
            {showHistoryDrawer && activeNote && (
              <VersionHistoryDrawer
                open={showHistoryDrawer}
                layoutMode={layoutMode}
                note={activeNote}
                snapshots={activeNoteSnapshots}
                onClose={() => setHistoryOpen(false)}
                onSaveSnapshot={handleSaveSnapshot}
                onRestoreSnapshot={(snapshot) => void handleRestoreSnapshot(snapshot)}
                onDeleteSnapshot={(snapshot) => void handleDeleteSnapshot(snapshot)}
              />
            )}
          </div>
        </div>
      )}

      {/* Desktop Right-Click / More-Menu Context Menu */}
      {contextMenu && contextMenuNote && (
        <NoteContextMenu
          note={contextMenuNote}
          position={contextMenu.position}
          folders={state.folders}
          isMobile={isMobile}
          onClose={() => setContextMenu(null)}
          onOpenInNewTab={(note) => notesStore.openNoteInNewTab(note.id)}
          onOpenInSplit={(note) => notesStore.openNoteInSplit(note.id)}
          onRevealInExplorer={(note) => void handleRevealInExplorer(note)}
          onOpenWithDefaultApp={(note) => void handleOpenWithDefaultApp(note)}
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

      {/* Desktop Tab Right-Click Context Menu (Obsidian-style categorized actions) */}
      {tabContextMenu &&
        (() => {
          const tabNote = notesById.get(tabContextMenu.noteId);
          const group =
            tabContextMenu.paneId === "right" ? state.panes.right : state.panes.left;
          const tabItem = group?.tabs[tabContextMenu.sourceIndex];
          if (!tabNote || !group || !tabItem || tabItem.noteId !== tabNote.id) {
            return null;
          }
          const isTabLocked = Boolean(tabItem.locked);
          const canCloseTab = isSplitMode || group.tabs.length > 1;
          const canCloseOtherTabs = group.tabs.some(
            (item, idx) => idx !== tabContextMenu.sourceIndex && !item.locked
          );
          return (
            <TabContextMenu
              note={tabNote}
              position={tabContextMenu.position}
              folders={state.folders}
              isTabLocked={isTabLocked}
              canCloseTab={canCloseTab}
              canCloseOtherTabs={canCloseOtherTabs}
              isSplitMode={isSplitMode}
              splitDirection={state.splitDirection}
              onClose={() => setTabContextMenu(null)}
              onCloseTab={() =>
                notesStore.closePaneTab(tabContextMenu.paneId, tabContextMenu.sourceIndex)
              }
              onToggleTabLock={() =>
                notesStore.toggleTabLock(tabContextMenu.paneId, tabContextMenu.sourceIndex)
              }
              onCloseOtherTabs={() =>
                notesStore.closeOtherPaneTabs(
                  tabContextMenu.paneId,
                  tabContextMenu.sourceIndex
                )
              }
              onSplitHorizontal={() =>
                notesStore.openNoteInSplit(tabNote.id, "horizontal", tabContextMenu.paneId)
              }
              onSplitVertical={() =>
                notesStore.openNoteInSplit(tabNote.id, "vertical", tabContextMenu.paneId)
              }
              onSwitchSplitDirection={() =>
                notesStore.setSplitDirection(
                  state.splitDirection === "horizontal" ? "vertical" : "horizontal"
                )
              }
              onMoveTabToOtherPane={() =>
                notesStore.moveTabToOtherPane(
                  tabContextMenu.paneId,
                  tabContextMenu.sourceIndex
                )
              }
              onOpenInOtherPane={() =>
                notesStore.openNoteInSplit(
                  tabNote.id,
                  state.splitDirection,
                  tabContextMenu.paneId
                )
              }
              onOpenInNewTab={() =>
                notesStore.openNoteInNewTab(tabNote.id, tabContextMenu.paneId)
              }
              onRename={() => {
                notesStore.selectPaneTab(tabContextMenu.paneId, tabContextMenu.sourceIndex);
                if (!notesStore.isNoteLocked(tabNote) && !tabNote.trashed) {
                  requestAnimationFrame(() => {
                    const inputRef =
                      tabContextMenu.paneId === "right"
                        ? rightTitleInputRef
                        : leftTitleInputRef;
                    if (inputRef.current) {
                      inputRef.current.focus();
                      inputRef.current.select();
                    } else {
                      handleStartRenameNote(tabNote);
                    }
                  });
                } else {
                  handleStartRenameNote(tabNote);
                }
              }}
              onMoveToFolder={(folderId) => handleMoveNoteToFolder(tabNote, folderId)}
              onToggleStar={() => handleToggleStarNote(tabNote)}
              onTogglePinNote={() => handleTogglePinNote(tabNote)}
              onTogglePrivate={() => void handleTogglePrivateNote(tabNote)}
              onDuplicate={() => handleDuplicateNote(tabNote)}
              onExportMarkdown={() => void handleExportNote(tabNote)}
              onRevealInExplorer={() => void handleRevealInExplorer(tabNote)}
              onOpenWithDefaultApp={() => void handleOpenWithDefaultApp(tabNote)}
              onTrash={() => handleTrashNote(tabNote)}
              onRestore={() => handleRestoreNote(tabNote)}
              onDeletePermanently={() => void handleDeleteNotePermanently(tabNote)}
            />
          );
        })()}

      {/* Tab Pointer Drag Insertion Indicator & Ghost Pill */}
      {!isMobile &&
        activeTabDrag &&
        typeof document !== "undefined" &&
        createPortal(
          <>
            {activeTabDrag.target?.kind === "reorder" && (
              <div
                style={{
                  left: activeTabDrag.target.indicatorX,
                  top: activeTabDrag.target.indicatorTop,
                  height: activeTabDrag.target.indicatorHeight,
                }}
                className="fixed z-[65] w-[2px] rounded-full bg-office-blue dark:bg-dark-primary pointer-events-none"
              />
            )}
            <div
              style={{
                left: activeTabDrag.clientX + 12,
                top: activeTabDrag.clientY + 10,
              }}
              className="fixed z-[70] max-w-[200px] h-7 px-2.5 rounded-md bg-light-surface/95 dark:bg-dark-surface/95 border border-office-blue/50 dark:border-dark-primary/60 shadow-[0_8px_22px_rgba(15,23,42,0.18)] text-[12.5px] font-medium text-light-on-surface dark:text-dark-on-surface inline-flex items-center gap-1.5 pointer-events-none select-none"
            >
              {activeTabDrag.source.locked && (
                <Pin
                  className="w-3 h-3 shrink-0 text-office-blue dark:text-dark-primary"
                  fill="currentColor"
                />
              )}
              <span className="truncate">{activeTabDrag.source.title}</span>
            </div>
          </>,
          document.body
        )}

      {/* Template Picker Modal */}
      <TemplatePickerModal
        open={templateModalOpen}
        layoutMode={layoutMode}
        onClose={() => setTemplateModalOpen(false)}
        onSelectTemplate={handleCreateFromTemplate}
      />

      {/* Private Vault Password Setup / Verify / Change Modal */}
      <PrivateLockModal
        open={Boolean(lockModal)}
        mode={lockModal?.mode ?? "setup"}
        layoutMode={layoutMode}
        noteTitle={lockModalTargetNote?.title}
        onClose={() => setLockModal(null)}
        onSuccess={() => void handleLockModalSuccess()}
      />
    </div>
  );
};
