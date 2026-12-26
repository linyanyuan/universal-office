import { useSyncExternalStore } from "react";
import type { HostContext } from "@uoffice/plugin-sdk";
import { getNotesLocale, nt } from "./i18n";
import {
  decryptText,
  encryptText,
  generateSalt,
  hashPassword,
  isEncryptedPayload,
  isLegacyPasswordHash,
  verifyPassword,
  type EncryptedPayload,
} from "./privacyCrypto";

export type { EncryptedPayload } from "./privacyCrypto";

export type QuickFilter = "all" | "starred" | "private" | "trash";
export type NoteSortBy = "updatedAt" | "createdAt" | "title";
export type PageWidthMode = "standard" | "wide";
export type SidebarViewMode = "tree" | "list";
export type NotePaneId = "left" | "right";
export type SplitDirection = "horizontal" | "vertical";

export interface NoteTabItem {
  noteId: string;
  locked?: boolean;
}

export interface NoteTabGroupState {
  tabs: NoteTabItem[];
  activeIndex: number;
}

export interface ClosedTabRecord {
  noteId: string;
  pane: NotePaneId;
}

export interface NotesPanesState {
  left: NoteTabGroupState;
  right: NoteTabGroupState | null;
}

export interface FolderRecord {
  id: string;
  name: string;
  parentId: string | null;
  expanded: boolean;
  createdAt: number;
}

export interface NoteSnapshot {
  id: string;
  createdAt: number;
  label: string;
  title: string;
  content: string;
}

export interface NoteRecord {
  id: string;
  folderId: string;
  title: string;
  content: string; // Pure GFM Markdown (empty on disk when encrypted)
  tags: string[];
  starred: boolean;
  pinned: boolean;
  trashed: boolean;
  trashedFromPath?: string;
  isPrivate?: boolean;
  encryptedContent?: EncryptedPayload | null;
  createdAt: number;
  updatedAt: number;
}

export interface FolderSubtreeStats {
  folderIds: Set<string>;
  descendantFolderCount: number;
  noteCount: number;
  privateNoteCount: number;
}

export interface FolderDeleteResult {
  deletedFolderCount: number;
  trashedNoteCount: number;
}

export interface VaultLockConfig {
  passwordHash: string;
  salt: string;
  hint?: string;
  updatedAt: number;
}

export interface NotesState {
  folders: FolderRecord[];
  notes: NoteRecord[];
  activeNoteId: string;
  activeFolderId: string | null;
  activeTag: string | null;
  quickFilter: QuickFilter;
  searchQuery: string;
  editorMode: "rich" | "markdown";
  sidebarCollapsed: boolean;
  sidebarWidth: number;
  sidebarViewMode: SidebarViewMode;
  showOutline: boolean;
  sortBy: NoteSortBy;
  pageWidth: PageWidthMode;
  focusMode: boolean;
  hydrated: boolean;
  saveStatus: "saved" | "saving";
  vaultLock: VaultLockConfig | null;
  unlockedNoteIds: string[];
  snapshotsByNoteId: Record<string, NoteSnapshot[]>;
  panes: NotesPanesState;
  focusedPane: NotePaneId;
  splitRatio: number;
  splitDirection: SplitDirection;
  focusRequestSeq: number;
  recentlyClosedTabs: ClosedTabRecord[];
}

interface PersistedNotesV2 {
  folders: FolderRecord[];
  notes: NoteRecord[];
  activeNoteId: string;
  editorMode?: "rich" | "markdown";
  sidebarCollapsed?: boolean;
  sidebarWidth?: number;
  sidebarViewMode?: SidebarViewMode;
  showOutline?: boolean;
  sortBy?: NoteSortBy;
  pageWidth?: PageWidthMode;
  vaultLock?: VaultLockConfig | null;
  snapshotsByNoteId?: Record<string, NoteSnapshot[]>;
  panes?: NotesPanesState;
  splitRatio?: number;
  splitDirection?: SplitDirection;
}

/** Local-only UI/view state stored under `notes.ui.v1` (excluded from cloud sync). */
interface PersistedNotesUiV1 {
  activeNoteId?: string;
  editorMode?: "rich" | "markdown";
  sidebarCollapsed?: boolean;
  sidebarWidth?: number;
  sidebarViewMode?: SidebarViewMode;
  showOutline?: boolean;
  sortBy?: NoteSortBy;
  pageWidth?: PageWidthMode;
  panes?: NotesPanesState;
  focusedPane?: NotePaneId;
  splitRatio?: number;
  splitDirection?: SplitDirection;
  /** Denylist of collapsed folders so newly created / synced folders stay expanded by default. */
  collapsedFolderIds?: string[];
  /** Legacy allowlist kept only for smooth migration of earlier local UI snapshots. */
  expandedFolderIds?: string[];
}

interface LegacyFolderV1 {
  id: string;
  name: string;
  expanded?: boolean;
}

interface LegacyNoteV1 {
  id: string;
  folderId: string;
  title: string;
  updatedAtMs?: number;
  starred?: boolean;
  trashed?: boolean;
  markdown?: string;
  body?: string;
  quote?: string;
}

interface LegacyNotesV1 {
  folders?: LegacyFolderV1[];
  notes?: Record<string, LegacyNoteV1>;
  activeNoteId?: string;
}

const KV_KEY = "notes.state.v2";
const UI_STATE_KV_KEY = "notes.ui.v1";
const SNAPSHOTS_KV_KEY = "notes.snapshots.v1";
const LEGACY_KV_KEY = "notes.state.v1";
const LEGACY_SEED_CLEANED_KV_KEY = "notes.legacy_seed_cleaned.v1";
const PERSIST_DEBOUNCE_MS = 350;
const AUTO_SNAPSHOT_MIN_CHARS = 20;
const AUTO_SNAPSHOT_MIN_DELTA_CHARS = 80;
const AUTO_SNAPSHOT_FAST_INTERVAL_MS = 60_000;
const LEGACY_SEED_NOTE_IDS = new Set([
  "note-budget",
  "note-weekly",
  "note-arch",
  "note-pi-agent",
  "note-reading",
]);
const LEGACY_SEED_FOLDER_IDS = new Set([
  "folder-work",
  "folder-tech",
  "folder-ideas",
]);
const MAX_SNAPSHOTS_PER_NOTE = 15;
const AUTO_SNAPSHOT_INTERVAL_MS = 5 * 60_000;
const MAX_CLOSED_TABS = 15;
const MIN_SPLIT_RATIO = 0.3;
const MAX_SPLIT_RATIO = 0.7;
export const DEFAULT_SIDEBAR_WIDTH = 254;
export const MIN_SIDEBAR_WIDTH = 210;
export const MAX_SIDEBAR_WIDTH = 380;

function clampSidebarWidth(width: unknown): number {
  if (typeof width !== "number" || !Number.isFinite(width)) {
    return DEFAULT_SIDEBAR_WIDTH;
  }
  return Math.round(Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, width)));
}

function clampSplitRatio(ratio: number): number {
  if (!Number.isFinite(ratio)) return 0.5;
  return Math.min(MAX_SPLIT_RATIO, Math.max(MIN_SPLIT_RATIO, ratio));
}

function isValidSplitDirection(value: unknown): value is SplitDirection {
  return value === "horizontal" || value === "vertical";
}

function createInitialPanes(activeNoteId: string): NotesPanesState {
  return {
    left: {
      tabs: activeNoteId ? [{ noteId: activeNoteId }] : [],
      activeIndex: 0,
    },
    right: null,
  };
}

export function getGroupActiveNoteId(group: NoteTabGroupState | null): string {
  if (!group || group.tabs.length === 0) return "";
  const idx = Math.max(0, Math.min(group.activeIndex, group.tabs.length - 1));
  return group.tabs[idx]?.noteId ?? "";
}

function resolveFocusedNoteId(panes: NotesPanesState, focusedPane: NotePaneId): string {
  if (focusedPane === "right" && panes.right) {
    return getGroupActiveNoteId(panes.right) || getGroupActiveNoteId(panes.left);
  }
  return getGroupActiveNoteId(panes.left) || getGroupActiveNoteId(panes.right);
}

function sanitizeTabItem(raw: unknown): NoteTabItem | null {
  if (typeof raw === "string") {
    return raw ? { noteId: raw } : null;
  }
  if (raw && typeof raw === "object") {
    const obj = raw as { noteId?: unknown; locked?: unknown };
    if (typeof obj.noteId === "string" && obj.noteId) {
      return obj.locked ? { noteId: obj.noteId, locked: true } : { noteId: obj.noteId };
    }
  }
  return null;
}

function sanitizeTabGroup(raw: unknown, validNoteIds: Set<string>): NoteTabGroupState {
  if (!raw || typeof raw !== "object") {
    return { tabs: [], activeIndex: 0 };
  }
  const candidate = raw as { tabs?: unknown; activeIndex?: unknown };
  const rawTabs = Array.isArray(candidate.tabs) ? candidate.tabs : [];
  const rawActiveIdx =
    typeof candidate.activeIndex === "number" && Number.isFinite(candidate.activeIndex)
      ? Math.trunc(candidate.activeIndex)
      : 0;
  const tabs: NoteTabItem[] = [];
  let activeIndex = 0;
  for (let i = 0; i < rawTabs.length; i += 1) {
    const item = sanitizeTabItem(rawTabs[i]);
    if (item && validNoteIds.has(item.noteId)) {
      if (i === rawActiveIdx) {
        activeIndex = tabs.length;
      } else if (i < rawActiveIdx) {
        activeIndex = tabs.length + 1;
      }
      tabs.push(item);
    }
  }
  if (tabs.length === 0) {
    return { tabs: [], activeIndex: 0 };
  }
  return {
    tabs,
    activeIndex: Math.max(0, Math.min(activeIndex, tabs.length - 1)),
  };
}

function normalizePanes(
  rawPanes: unknown,
  notes: NoteRecord[],
  fallbackActiveNoteId: string
): NotesPanesState {
  const validNoteIds = new Set(notes.map((n) => n.id));
  const safeFallback =
    fallbackActiveNoteId && validNoteIds.has(fallbackActiveNoteId)
      ? fallbackActiveNoteId
      : notes.find((n) => !n.trashed)?.id ?? notes[0]?.id ?? "";

  if (!rawPanes || typeof rawPanes !== "object") {
    return createInitialPanes(safeFallback);
  }
  const candidate = rawPanes as Partial<NotesPanesState>;
  let left = sanitizeTabGroup(candidate.left, validNoteIds);
  let right: NoteTabGroupState | null = candidate.right
    ? sanitizeTabGroup(candidate.right, validNoteIds)
    : null;

  if (right && right.tabs.length === 0) {
    right = null;
  }
  if (left.tabs.length === 0 && right) {
    left = right;
    right = null;
  }
  if (left.tabs.length === 0 && safeFallback) {
    left = { tabs: [{ noteId: safeFallback }], activeIndex: 0 };
  }
  return { left, right };
}

function removeTabFromGroup(group: NoteTabGroupState, tabIndex: number): NoteTabGroupState {
  if (group.tabs.length === 0) return { tabs: [], activeIndex: 0 };
  const clampedIdx = Math.max(0, Math.min(tabIndex, group.tabs.length - 1));
  const tabs = group.tabs.filter((_, i) => i !== clampedIdx);
  if (tabs.length === 0) return { tabs: [], activeIndex: 0 };
  let activeIndex = group.activeIndex;
  if (clampedIdx < activeIndex) {
    activeIndex -= 1;
  } else if (clampedIdx === activeIndex) {
    activeIndex = Math.min(activeIndex, tabs.length - 1);
  }
  return {
    tabs,
    activeIndex: Math.max(0, Math.min(activeIndex, tabs.length - 1)),
  };
}

function filterGroupRemovingIds(
  group: NoteTabGroupState,
  removedIds: Set<string>
): NoteTabGroupState {
  const tabs: NoteTabItem[] = [];
  let activeIndex = 0;
  for (let i = 0; i < group.tabs.length; i += 1) {
    const item = group.tabs[i];
    if (removedIds.has(item.noteId)) continue;
    if (i < group.activeIndex) {
      activeIndex = tabs.length + 1;
    } else if (i === group.activeIndex) {
      activeIndex = tabs.length;
    }
    tabs.push(item);
  }
  if (tabs.length === 0) return { tabs: [], activeIndex: 0 };
  return {
    tabs,
    activeIndex: Math.max(0, Math.min(activeIndex, tabs.length - 1)),
  };
}

/**
 * Smart sidebar/navigation open logic:
 * 1. If `noteId` is already open in any pane (prefer focused pane, then other pane),
 *    simply focus that pane and activate its tab — never duplicate or overwrite!
 * 2. Otherwise, pick target pane (when split, defaults to `"left"` primary pane unless
 *    `preferredPane` is explicitly forced).
 * 3. Inside target pane, if the active tab is locked, append a new tab instead of replacing;
 *    if unlocked, replace the active tab in place.
 */
function syncPanesForNoteId(
  panes: NotesPanesState,
  focusedPane: NotePaneId,
  noteId: string,
  options?: { preferPrimaryWhenSplit?: boolean; explicitPane?: NotePaneId }
): { panes: NotesPanesState; focusedPane: NotePaneId } {
  const safeFocused: NotePaneId = focusedPane === "right" && panes.right ? "right" : "left";
  if (!noteId) {
    return { panes, focusedPane: safeFocused };
  }

  // Step 1: Check focused pane first, then the other pane — focus existing tab if already open
  const searchOrder: NotePaneId[] =
    panes.right !== null
      ? safeFocused === "right"
        ? ["right", "left"]
        : ["left", "right"]
      : ["left"];

  for (const pane of searchOrder) {
    const grp = pane === "right" ? panes.right : panes.left;
    if (!grp) continue;
    const existingIdx = grp.tabs.findIndex((t) => t.noteId === noteId);
    if (existingIdx >= 0) {
      const nextGroup: NoteTabGroupState = { ...grp, activeIndex: existingIdx };
      return {
        panes:
          pane === "right"
            ? { ...panes, right: nextGroup }
            : { ...panes, left: nextGroup },
        focusedPane: pane,
      };
    }
  }

  // Step 2: Not open anywhere — pick target pane
  const targetPane: NotePaneId = options?.explicitPane
    ? options.explicitPane === "right" && panes.right
      ? "right"
      : "left"
    : options?.preferPrimaryWhenSplit !== false
      ? "left"
      : safeFocused;

  const group = targetPane === "right" ? panes.right! : panes.left;
  let nextGroup: NoteTabGroupState;
  if (group.tabs.length === 0) {
    nextGroup = { tabs: [{ noteId }], activeIndex: 0 };
  } else {
    const safeIdx = Math.max(0, Math.min(group.activeIndex, group.tabs.length - 1));
    const currentTab = group.tabs[safeIdx];
    if (currentTab?.locked) {
      // Active tab is locked — open in a new tab instead of overwriting
      const tabs = [...group.tabs, { noteId }];
      nextGroup = { tabs, activeIndex: tabs.length - 1 };
    } else {
      const tabs = [...group.tabs];
      tabs[safeIdx] = { noteId };
      nextGroup = { tabs, activeIndex: safeIdx };
    }
  }
  return {
    panes:
      targetPane === "right"
        ? { ...panes, right: nextGroup }
        : { ...panes, left: nextGroup },
    focusedPane: targetPane,
  };
}

function appendNoteToPane(
  panes: NotesPanesState,
  pane: NotePaneId,
  noteId: string,
  locked = false
): { panes: NotesPanesState; focusedPane: NotePaneId } {
  const targetPane: NotePaneId = pane === "right" && panes.right ? "right" : "left";
  const group = targetPane === "right" ? panes.right! : panes.left;
  const newItem: NoteTabItem = locked ? { noteId, locked: true } : { noteId };
  const tabs = [...group.tabs, newItem];
  const nextGroup: NoteTabGroupState = { tabs, activeIndex: tabs.length - 1 };
  return {
    panes:
      targetPane === "right"
        ? { ...panes, right: nextGroup }
        : { ...panes, left: nextGroup },
    focusedPane: targetPane,
  };
}

function pruneNoteIdsFromPanes(
  panes: NotesPanesState,
  focusedPane: NotePaneId,
  removedIds: Set<string>,
  fallbackNoteId: string
): { panes: NotesPanesState; focusedPane: NotePaneId; activeNoteId: string } {
  let left = filterGroupRemovingIds(panes.left, removedIds);
  let right = panes.right ? filterGroupRemovingIds(panes.right, removedIds) : null;
  let nextFocused: NotePaneId = focusedPane;

  if (right && right.tabs.length === 0) {
    right = null;
    if (nextFocused === "right") nextFocused = "left";
  }
  if (left.tabs.length === 0 && right) {
    left = right;
    right = null;
    nextFocused = "left";
  }
  if (left.tabs.length === 0 && fallbackNoteId) {
    left = { tabs: [{ noteId: fallbackNoteId }], activeIndex: 0 };
    nextFocused = "left";
  }
  const nextPanes: NotesPanesState = { left, right };
  const activeNoteId = resolveFocusedNoteId(nextPanes, nextFocused) || fallbackNoteId;
  return { panes: nextPanes, focusedPane: nextFocused, activeNoteId };
}

function pushClosedTabs(
  existing: ClosedTabRecord[],
  records: ClosedTabRecord[]
): ClosedTabRecord[] {
  if (records.length === 0) return existing;
  return [...records, ...existing].slice(0, MAX_CLOSED_TABS);
}

function normalizeTag(raw: string): string {
  return raw.replace(/^#+/, "").trim();
}

function uniqueTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const t of tags) {
    const clean = normalizeTag(t);
    if (clean && !seen.has(clean)) {
      seen.add(clean);
      result.push(clean);
    }
  }
  return result;
}

function isValidSortBy(value: unknown): value is NoteSortBy {
  return value === "updatedAt" || value === "createdAt" || value === "title";
}

function isValidPageWidth(value: unknown): value is PageWidthMode {
  return value === "standard" || value === "wide";
}

function isValidSidebarViewMode(value: unknown): value is SidebarViewMode {
  return value === "tree" || value === "list";
}

function isSameEncryptedPayload(
  a: EncryptedPayload | null | undefined,
  b: EncryptedPayload | null | undefined
): boolean {
  if (!a && !b) return true;
  if (!a || !b) return false;
  return (
    a.v === b.v &&
    a.alg === b.alg &&
    a.iv === b.iv &&
    a.ciphertext === b.ciphertext
  );
}

function stripLeadingTitleHeading(markdown: string, title: string): string {
  const lines = markdown.split(/\r?\n/);
  const first = lines[0]?.trim() ?? "";
  if (
    first === `# ${title.trim()}` ||
    (first.startsWith("# ") && first.slice(2).trim() === title.trim())
  ) {
    let start = 1;
    while (start < lines.length && lines[start].trim() === "") {
      start++;
    }
    return lines.slice(start).join("\n");
  }
  return markdown;
}

function normalizeFolders(rawFolders: Array<Partial<FolderRecord>>): FolderRecord[] {
  const now = Date.now();
  const base: FolderRecord[] = rawFolders.map((f, idx) => ({
    id: typeof f.id === "string" && f.id ? f.id : `folder-${idx}`,
    name: typeof f.name === "string" && f.name.trim() ? f.name.trim() : nt("common.untitledFolder"),
    parentId: typeof f.parentId === "string" && f.parentId ? f.parentId : null,
    expanded: f.expanded ?? true,
    createdAt:
      typeof f.createdAt === "number" && Number.isFinite(f.createdAt)
        ? f.createdAt
        : now - (rawFolders.length - idx) * 60_000,
  }));

  const byId = new Map(base.map((f) => [f.id, f]));

  // Ensure every parentId exists and break any cycles
  return base.map((folder) => {
    if (!folder.parentId || !byId.has(folder.parentId) || folder.parentId === folder.id) {
      return { ...folder, parentId: null };
    }
    const visited = new Set<string>([folder.id]);
    let cursor: string | null = folder.parentId;
    while (cursor) {
      if (visited.has(cursor)) {
        return { ...folder, parentId: null };
      }
      visited.add(cursor);
      cursor = byId.get(cursor)?.parentId ?? null;
    }
    return folder;
  });
}

function normalizeSnapshotsMap(
  raw: unknown,
  notes: NoteRecord[]
): Record<string, NoteSnapshot[]> {
  if (!raw || typeof raw !== "object") return {};
  const validPublicIds = new Set(
    notes.filter((n) => !n.isPrivate).map((n) => n.id)
  );
  const out: Record<string, NoteSnapshot[]> = {};
  for (const [noteId, list] of Object.entries(raw as Record<string, unknown>)) {
    if (!validPublicIds.has(noteId) || !Array.isArray(list)) continue;
    const validSnaps: NoteSnapshot[] = [];
    for (const item of list) {
      if (!item || typeof item !== "object") continue;
      const snap = item as Partial<NoteSnapshot>;
      if (
        typeof snap.id === "string" &&
        typeof snap.createdAt === "number" &&
        typeof snap.title === "string" &&
        typeof snap.content === "string"
      ) {
        validSnaps.push({
          id: snap.id,
          createdAt: snap.createdAt,
          label: typeof snap.label === "string" && snap.label.trim() ? snap.label : nt("snapshot.manual"),
          title: snap.title,
          content: snap.content,
        });
      }
      if (validSnaps.length >= MAX_SNAPSHOTS_PER_NOTE) break;
    }
    if (validSnaps.length > 0) {
      out[noteId] = validSnaps;
    }
  }
  return out;
}

function createEmptyState(): NotesState {
  return {
    folders: [],
    notes: [],
    activeNoteId: "",
    activeFolderId: null,
    activeTag: null,
    quickFilter: "all",
    searchQuery: "",
    editorMode: "rich",
    sidebarCollapsed: false,
    sidebarWidth: DEFAULT_SIDEBAR_WIDTH,
    sidebarViewMode: "tree",
    showOutline: false,
    sortBy: "updatedAt",
    pageWidth: "standard",
    focusMode: false,
    hydrated: false,
    saveStatus: "saved",
    vaultLock: null,
    unlockedNoteIds: [],
    snapshotsByNoteId: {},
    panes: createInitialPanes(""),
    focusedPane: "left",
    splitRatio: 0.5,
    splitDirection: "horizontal",
    focusRequestSeq: 0,
    recentlyClosedTabs: [],
  };
}

function purgeLegacySeedData(
  folders: FolderRecord[],
  notes: NoteRecord[],
  snapshotsByNoteId: Record<string, NoteSnapshot[]>
): {
  folders: FolderRecord[];
  notes: NoteRecord[];
  snapshotsByNoteId: Record<string, NoteSnapshot[]>;
  removedNoteIds: string[];
  removedFolderIds: string[];
} {
  const removedNoteIds: string[] = [];
  const keptNotes: NoteRecord[] = [];
  for (const note of notes) {
    if (LEGACY_SEED_NOTE_IDS.has(note.id)) {
      removedNoteIds.push(note.id);
    } else {
      keptNotes.push(note);
    }
  }

  let keptFolders = [...folders];
  const removedFolderIds: string[] = [];
  let changed = true;
  while (changed) {
    changed = false;
    const folderIdsWithNotes = new Set(keptNotes.map((n) => n.folderId));
    const parentIdsWithChildren = new Set(
      keptFolders
        .map((f) => f.parentId)
        .filter((pid): pid is string => typeof pid === "string" && pid.length > 0)
    );
    const nextFolders: FolderRecord[] = [];
    for (const folder of keptFolders) {
      if (
        LEGACY_SEED_FOLDER_IDS.has(folder.id) &&
        !folderIdsWithNotes.has(folder.id) &&
        !parentIdsWithChildren.has(folder.id)
      ) {
        removedFolderIds.push(folder.id);
        changed = true;
      } else {
        nextFolders.push(folder);
      }
    }
    keptFolders = nextFolders;
  }

  let keptSnapshots = snapshotsByNoteId;
  if (removedNoteIds.length > 0) {
    const removedSet = new Set(removedNoteIds);
    const filtered: Record<string, NoteSnapshot[]> = {};
    for (const [noteId, list] of Object.entries(snapshotsByNoteId)) {
      if (!removedSet.has(noteId)) {
        filtered[noteId] = list;
      }
    }
    keptSnapshots = filtered;
  }

  return {
    folders: keptFolders,
    notes: keptNotes,
    snapshotsByNoteId: keptSnapshots,
    removedNoteIds,
    removedFolderIds,
  };
}

function migrateLegacyV1(legacy: LegacyNotesV1): PersistedNotesV2 | null {
  if (!legacy || !legacy.notes || typeof legacy.notes !== "object") {
    return null;
  }
  const rawNotes = Object.values(legacy.notes);
  if (rawNotes.length === 0) return null;

  const now = Date.now();
  const folders: FolderRecord[] =
    Array.isArray(legacy.folders) && legacy.folders.length > 0
      ? legacy.folders.map((f, idx) => ({
          id: f.id || `folder-migrated-${idx}`,
          name: f.name || nt("common.untitledFolder"),
          parentId: null,
          expanded: f.expanded ?? true,
          createdAt: now - (legacy.folders!.length - idx) * 60_000,
        }))
      : [
          {
            id: "folder-default",
            name: nt("common.defaultFolder"),
            parentId: null,
            expanded: true,
            createdAt: now,
          },
        ];

  const validFolderIds = new Set(folders.map((f) => f.id));
  const fallbackFolderId = folders[0].id;

  const notes: NoteRecord[] = rawNotes.map((old, idx) => {
    const updatedAt =
      typeof old.updatedAtMs === "number" && Number.isFinite(old.updatedAtMs)
        ? old.updatedAtMs
        : now - idx * 60_000;
    const rawMd =
      typeof old.markdown === "string" && old.markdown.trim()
        ? old.markdown
        : [old.quote ? `> ${old.quote}` : "", old.body ?? ""].filter(Boolean).join("\n\n");
    const title = old.title?.trim() || nt("common.untitledNote");
    const content = stripLeadingTitleHeading(rawMd, title);

    return {
      id: old.id || `note-migrated-${idx}`,
      folderId: validFolderIds.has(old.folderId) ? old.folderId : fallbackFolderId,
      title,
      content,
      tags: [],
      starred: Boolean(old.starred),
      pinned: false,
      trashed: Boolean(old.trashed),
      isPrivate: false,
      encryptedContent: null,
      createdAt: updatedAt,
      updatedAt,
    };
  });

  const activeExists = notes.some((n) => n.id === legacy.activeNoteId);
  const firstActive = notes.find((n) => !n.trashed) ?? notes[0];

  return {
    folders,
    notes,
    activeNoteId: activeExists && legacy.activeNoteId ? legacy.activeNoteId : firstActive.id,
  };
}

class NotesStore {
  private state: NotesState = createEmptyState();
  private listeners = new Set<() => void>();
  private ctx: HostContext | null = null;
  private hydratePromise: Promise<void> | null = null;
  private contextNotifyTimer: ReturnType<typeof setTimeout> | null = null;

  // Strictly in-memory vault session secret; NEVER persisted to disk
  private sessionPassword: string | null = null;

  // Per-note monotonic encryption sequence & pending set to avoid stale/plaintext writes
  private encryptSeq = new Map<string, number>();
  private pendingEncryptionPromises = new Set<Promise<void>>();
  private pendingEncryptionIds = new Set<string>();
  private persistChain: Promise<void> = Promise.resolve();
  private persistTimer: ReturnType<typeof setTimeout> | null = null;
  private persistDirty = false;
  private uiPersistChain: Promise<void> = Promise.resolve();
  private uiPersistTimer: ReturnType<typeof setTimeout> | null = null;
  private uiPersistDirty = false;
  private snapshotsPersistChain: Promise<void> = Promise.resolve();
  private snapshotsPersistTimer: ReturnType<typeof setTimeout> | null = null;
  private snapshotsDirty = false;

  // Auto-snapshot throttle tracker per note
  private lastAutoSnapshotAt = new Map<string, number>();
  private initializedAutoSnapshotNoteIds = new Set<string>();

  // Short-lived command queue so commands triggered while NotesView is unmounted still run
  private pendingCommands: Array<{ command: string; enqueuedAt: number }> = [];
  private static readonly PENDING_COMMAND_TTL_MS = 3_000;

  enqueuePendingCommand(command: string): void {
    const trimmed = command.trim();
    if (!trimmed) return;
    const now = Date.now();
    this.pendingCommands = this.pendingCommands.filter(
      (item) => now - item.enqueuedAt <= NotesStore.PENDING_COMMAND_TTL_MS
    );
    this.pendingCommands.push({ command: trimmed, enqueuedAt: now });
  }

  consumePendingCommand(): string | null {
    const now = Date.now();
    while (this.pendingCommands.length > 0) {
      const next = this.pendingCommands.shift()!;
      if (now - next.enqueuedAt <= NotesStore.PENDING_COMMAND_TTL_MS) {
        return next.command;
      }
    }
    return null;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getState = (): NotesState => this.state;

  bindContext(ctx: HostContext): void {
    this.ctx = ctx;
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private setState(
    next: NotesState,
    options?: {
      persist?: boolean;
      debouncedPersist?: boolean;
      persistUi?: boolean;
      debouncedPersistUi?: boolean;
      persistSnapshots?: boolean;
    }
  ): void {
    const prev = this.state;
    this.state = next;
    this.emit();
    if (options?.persist) {
      if (options.debouncedPersist) {
        this.schedulePersist();
      } else {
        void this.persist();
      }
    }
    if (options?.persistUi) {
      if (options.debouncedPersistUi) {
        this.schedulePersistUi();
      } else {
        void this.persistUi();
      }
    }
    if (options?.persistSnapshots) {
      this.schedulePersistSnapshots();
    }
    if (
      this.ctx &&
      (prev.activeNoteId !== next.activeNoteId ||
        prev.notes !== next.notes ||
        prev.panes !== next.panes)
    ) {
      if (this.contextNotifyTimer) clearTimeout(this.contextNotifyTimer);
      this.contextNotifyTimer = setTimeout(() => {
        this.ctx?.events.emit("context:changed", { pluginId: "com.uoffice.notes" });
      }, 120);
    }
  }

  private emitContextChangedNow(): void {
    if (!this.ctx) return;
    if (this.contextNotifyTimer) {
      clearTimeout(this.contextNotifyTimer);
      this.contextNotifyTimer = null;
    }
    this.ctx.events.emit("context:changed", { pluginId: "com.uoffice.notes" });
  }

  private buildPersistedPayload(): PersistedNotesV2 {
    const notes: NoteRecord[] = this.state.notes.map((n) => {
      if (n.isPrivate) {
        // Never persist plaintext content when encryptedContent exists or encryption is in flight
        if (n.encryptedContent || this.pendingEncryptionIds.has(n.id)) {
          return {
            ...n,
            content: "",
          };
        }
      }
      return n;
    });

    return {
      folders: this.state.folders,
      notes,
      activeNoteId: this.state.activeNoteId,
      editorMode: this.state.editorMode,
      sidebarCollapsed: this.state.sidebarCollapsed,
      sidebarViewMode: this.state.sidebarViewMode,
      showOutline: this.state.showOutline,
      sortBy: this.state.sortBy,
      pageWidth: this.state.pageWidth,
      vaultLock: this.state.vaultLock,
      panes: this.state.panes,
      splitRatio: this.state.splitRatio,
    };
  }

  private buildPersistedSnapshotsPayload(): Record<string, NoteSnapshot[]> {
    const privateNoteIds = new Set(
      this.state.notes.filter((n) => n.isPrivate).map((n) => n.id)
    );
    const validNoteIds = new Set(this.state.notes.map((n) => n.id));
    const snapshotsByNoteId: Record<string, NoteSnapshot[]> = {};
    for (const [noteId, list] of Object.entries(this.state.snapshotsByNoteId)) {
      if (privateNoteIds.has(noteId) || !validNoteIds.has(noteId) || list.length === 0) {
        continue;
      }
      snapshotsByNoteId[noteId] = list.slice(0, MAX_SNAPSHOTS_PER_NOTE);
    }
    return snapshotsByNoteId;
  }

  private schedulePersist(): void {
    this.persistDirty = true;
    if (this.state.saveStatus !== "saving") {
      this.state = { ...this.state, saveStatus: "saving" };
      this.emit();
    }
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
    }
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      if (this.persistDirty) {
        void this.persist();
      }
    }, PERSIST_DEBOUNCE_MS);
  }

  private schedulePersistSnapshots(): void {
    this.snapshotsDirty = true;
    if (this.snapshotsPersistTimer !== null) {
      clearTimeout(this.snapshotsPersistTimer);
    }
    this.snapshotsPersistTimer = setTimeout(() => {
      this.snapshotsPersistTimer = null;
      if (this.snapshotsDirty) {
        void this.persistSnapshots();
      }
    }, PERSIST_DEBOUNCE_MS);
  }

  private persist(): Promise<void> {
    if (this.persistTimer !== null) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.persistDirty = false;
    if (!this.ctx) return Promise.resolve();
    const ctx = this.ctx;
    const run = async () => {
      const payload = this.buildPersistedPayload();
      try {
        await ctx.storage.kv.set(KV_KEY, payload);
      } catch {
        // Non-fatal fallback if KV storage is temporarily unavailable
      } finally {
        if (
          !this.persistDirty &&
          this.persistTimer === null &&
          this.state.saveStatus !== "saved"
        ) {
          this.state = { ...this.state, saveStatus: "saved" };
          this.emit();
        }
      }
    };
    this.persistChain = this.persistChain.then(run, run);
    return this.persistChain;
  }

  private buildPersistedUiPayload(): PersistedNotesUiV1 {
    return {
      activeNoteId: this.state.activeNoteId,
      editorMode: this.state.editorMode,
      sidebarCollapsed: this.state.sidebarCollapsed,
      sidebarWidth: this.state.sidebarWidth,
      sidebarViewMode: this.state.sidebarViewMode,
      showOutline: this.state.showOutline,
      sortBy: this.state.sortBy,
      pageWidth: this.state.pageWidth,
      panes: this.state.panes,
      focusedPane: this.state.focusedPane,
      splitRatio: this.state.splitRatio,
      splitDirection: this.state.splitDirection,
      collapsedFolderIds: this.state.folders.filter((f) => !f.expanded).map((f) => f.id),
    };
  }

  private schedulePersistUi(): void {
    this.uiPersistDirty = true;
    if (this.uiPersistTimer !== null) {
      clearTimeout(this.uiPersistTimer);
    }
    this.uiPersistTimer = setTimeout(() => {
      this.uiPersistTimer = null;
      if (this.uiPersistDirty) {
        void this.persistUi();
      }
    }, PERSIST_DEBOUNCE_MS);
  }

  private persistUi(): Promise<void> {
    if (this.uiPersistTimer !== null) {
      clearTimeout(this.uiPersistTimer);
      this.uiPersistTimer = null;
    }
    this.uiPersistDirty = false;
    if (!this.ctx) return Promise.resolve();
    const ctx = this.ctx;
    const run = async () => {
      const payload = this.buildPersistedUiPayload();
      try {
        await ctx.storage.kv.set(UI_STATE_KV_KEY, payload);
      } catch {
        // Non-fatal fallback
      }
    };
    this.uiPersistChain = this.uiPersistChain.then(run, run);
    return this.uiPersistChain;
  }

  private persistSnapshots(): Promise<void> {
    if (this.snapshotsPersistTimer !== null) {
      clearTimeout(this.snapshotsPersistTimer);
      this.snapshotsPersistTimer = null;
    }
    this.snapshotsDirty = false;
    if (!this.ctx) return Promise.resolve();
    const ctx = this.ctx;
    const run = async () => {
      const payload = this.buildPersistedSnapshotsPayload();
      try {
        await ctx.storage.kv.set(SNAPSHOTS_KV_KEY, payload);
      } catch {
        // Non-fatal fallback if KV storage is temporarily unavailable
      }
    };
    this.snapshotsPersistChain = this.snapshotsPersistChain.then(run, run);
    return this.snapshotsPersistChain;
  }

  async flushPersistence(): Promise<void> {
    if (this.pendingEncryptionPromises.size > 0) {
      await Promise.allSettled(Array.from(this.pendingEncryptionPromises));
    }
    if (this.persistDirty || this.persistTimer !== null) {
      await this.persist();
    } else {
      await this.persistChain;
    }
    if (this.uiPersistDirty || this.uiPersistTimer !== null) {
      await this.persistUi();
    } else {
      await this.uiPersistChain;
    }
    if (this.snapshotsDirty || this.snapshotsPersistTimer !== null) {
      await this.persistSnapshots();
    } else {
      await this.snapshotsPersistChain;
    }
  }

  private scheduleNoteEncryption(noteId: string, plaintext: string): Promise<void> {
    const password = this.sessionPassword;
    const salt = this.state.vaultLock?.salt;
    if (!password || !salt) {
      return Promise.resolve();
    }

    const seq = (this.encryptSeq.get(noteId) ?? 0) + 1;
    this.encryptSeq.set(noteId, seq);
    this.pendingEncryptionIds.add(noteId);

    const task = (async () => {
      try {
        const encrypted = await encryptText(plaintext, password, salt);
        if (this.encryptSeq.get(noteId) !== seq) {
          return;
        }
        const idx = this.state.notes.findIndex((n) => n.id === noteId);
        if (idx < 0) return;
        const current = this.state.notes[idx];
        if (!current.isPrivate) return;

        const isStillUnlocked = this.state.unlockedNoteIds.includes(noteId);
        const notes = [...this.state.notes];
        notes[idx] = {
          ...current,
          encryptedContent: encrypted,
          content: isStillUnlocked ? current.content : "",
        };
        this.state = {
          ...this.state,
          notes,
        };
        this.emit();
        await this.persist();
      } catch {
        // Keep in-memory state intact if encryption unexpectedly fails
      } finally {
        if (this.encryptSeq.get(noteId) === seq) {
          this.pendingEncryptionIds.delete(noteId);
        }
      }
    })();

    this.pendingEncryptionPromises.add(task);
    void task.finally(() => {
      this.pendingEncryptionPromises.delete(task);
    });
    return task;
  }

  private async syncSearchIndex(note: NoteRecord): Promise<void> {
    if (!this.ctx) return;
    try {
      if (note.trashed || note.isPrivate) {
        await this.ctx.storage.search.removeDocument(note.id);
      } else {
        const folderName = this.getFolderName(note.folderId);
        const searchTags = uniqueTags([
          folderName,
          ...note.tags,
          ...(note.starred ? ["星标", "starred"] : []),
          ...(note.pinned ? ["置顶", "pinned"] : []),
        ]);
        await this.ctx.storage.search.upsertDocument({
          docId: note.id,
          title: note.title,
          content: note.content,
          tags: searchTags,
          updatedAt: note.updatedAt,
        });
      }
    } catch {
      // Non-fatal search indexing error
    }
  }

  async hydrate(ctx: HostContext): Promise<void> {
    this.bindContext(ctx);
    if (this.state.hydrated) return;
    if (this.hydratePromise) return this.hydratePromise;

    this.hydratePromise = (async () => {
      let shouldPersist = false;
      let shouldPersistSnapshots = false;
      let shouldMarkLegacySeedCleaned = false;
      let removedSeedNoteIds: string[] = [];

      try {
        const [savedV2, savedUi, savedSnapshots, legacySeedCleaned] = await Promise.all([
          ctx.storage.kv.get<PersistedNotesV2>(KV_KEY),
          ctx.storage.kv.get<PersistedNotesUiV1>(UI_STATE_KV_KEY).catch(() => null),
          ctx.storage.kv.get<Record<string, NoteSnapshot[]>>(SNAPSHOTS_KV_KEY).catch(() => null),
          ctx.storage.kv.get<boolean>(LEGACY_SEED_CLEANED_KV_KEY).catch(() => false),
        ]);

        if (
          savedV2 &&
          Array.isArray(savedV2.folders) &&
          Array.isArray(savedV2.notes)
        ) {
          let normalizedFolders = normalizeFolders(savedV2.folders);
          if (Array.isArray(savedUi?.collapsedFolderIds)) {
            const collapsedSet = new Set(savedUi.collapsedFolderIds);
            normalizedFolders = normalizedFolders.map((f) => ({
              ...f,
              expanded: !collapsedSet.has(f.id),
            }));
          } else if (Array.isArray(savedUi?.expandedFolderIds)) {
            const expandedSet = new Set(savedUi.expandedFolderIds);
            normalizedFolders = normalizedFolders.map((f) => ({
              ...f,
              expanded: expandedSet.has(f.id),
            }));
          }
          const validFolderIds = new Set(normalizedFolders.map((f) => f.id));
          const fallbackFolderId = normalizedFolders[0]?.id ?? "";

          let normalizedNotes: NoteRecord[] = savedV2.notes.map((n) => {
            const isPrivate = Boolean(n.isPrivate);
            const encryptedContent = isEncryptedPayload(n.encryptedContent)
              ? n.encryptedContent
              : null;
            const trashedFromPath =
              n.trashed && typeof n.trashedFromPath === "string" && n.trashedFromPath.trim()
                ? n.trashedFromPath.trim()
                : undefined;
            const nextNote: NoteRecord = {
              ...n,
              folderId: validFolderIds.has(n.folderId)
                ? n.folderId
                : n.trashed
                  ? n.folderId
                  : fallbackFolderId,
              isPrivate,
              encryptedContent,
              // Ensure encrypted private notes always start locked with empty plaintext in memory
              content:
                isPrivate && encryptedContent
                  ? ""
                  : typeof n.content === "string"
                    ? n.content
                    : "",
            };
            if (trashedFromPath) {
              nextNote.trashedFromPath = trashedFromPath;
            } else {
              delete nextNote.trashedFromPath;
            }
            return nextNote;
          });

          const hasLegacyInlineSnapshots = Boolean(
            savedV2.snapshotsByNoteId &&
              Object.keys(savedV2.snapshotsByNoteId).length > 0
          );
          let normalizedSnapshots = normalizeSnapshotsMap(
            savedSnapshots ?? savedV2.snapshotsByNoteId,
            normalizedNotes
          );
          if (hasLegacyInlineSnapshots && !savedSnapshots) {
            shouldPersist = true;
            shouldPersistSnapshots = true;
          }

          if (!legacySeedCleaned) {
            const cleaned = purgeLegacySeedData(
              normalizedFolders,
              normalizedNotes,
              normalizedSnapshots
            );
            normalizedFolders = cleaned.folders;
            normalizedNotes = cleaned.notes;
            normalizedSnapshots = cleaned.snapshotsByNoteId;
            removedSeedNoteIds = cleaned.removedNoteIds;
            if (cleaned.removedNoteIds.length > 0 || cleaned.removedFolderIds.length > 0) {
              shouldPersist = true;
            }
            shouldMarkLegacySeedCleaned = true;
          }

          const preferredActiveId = savedUi?.activeNoteId ?? savedV2.activeNoteId;
          const validActive = normalizedNotes.some((n) => n.id === preferredActiveId);
          const fallbackNote =
            normalizedNotes.find((n) => !n.trashed) ?? normalizedNotes[0];
          const savedVaultLock =
            savedV2.vaultLock &&
            typeof savedV2.vaultLock.passwordHash === "string" &&
            typeof savedV2.vaultLock.salt === "string"
              ? savedV2.vaultLock
              : null;

          const resolvedActiveId = validActive
            ? preferredActiveId
            : fallbackNote?.id ?? "";
          const normalizedPanes = normalizePanes(
            savedUi?.panes ?? savedV2.panes,
            normalizedNotes,
            resolvedActiveId
          );
          const nextFocusedPane: NotePaneId =
            savedUi?.focusedPane === "right" && normalizedPanes.right ? "right" : "left";
          const syncedActiveId =
            resolveFocusedNoteId(normalizedPanes, nextFocusedPane) || resolvedActiveId;
          const uiEditorMode = savedUi?.editorMode ?? savedV2.editorMode;
          const uiSidebarCollapsed = savedUi?.sidebarCollapsed ?? savedV2.sidebarCollapsed;
          const uiSidebarWidth = savedUi?.sidebarWidth ?? savedV2.sidebarWidth;
          const uiSidebarViewMode = savedUi?.sidebarViewMode ?? savedV2.sidebarViewMode;
          const uiShowOutline = savedUi?.showOutline ?? savedV2.showOutline;
          const uiSortBy = savedUi?.sortBy ?? savedV2.sortBy;
          const uiPageWidth = savedUi?.pageWidth ?? savedV2.pageWidth;
          const uiSplitRatio = savedUi?.splitRatio ?? savedV2.splitRatio;
          const uiSplitDirection = savedUi?.splitDirection ?? savedV2.splitDirection;

          this.state = {
            ...this.state,
            folders: normalizedFolders,
            notes: normalizedNotes,
            activeNoteId: syncedActiveId,
            editorMode: uiEditorMode === "markdown" ? "markdown" : "rich",
            sidebarCollapsed: Boolean(uiSidebarCollapsed),
            sidebarWidth: clampSidebarWidth(uiSidebarWidth),
            sidebarViewMode: isValidSidebarViewMode(uiSidebarViewMode)
              ? uiSidebarViewMode
              : "tree",
            showOutline: Boolean(uiShowOutline),
            sortBy: isValidSortBy(uiSortBy) ? uiSortBy : "updatedAt",
            pageWidth: isValidPageWidth(uiPageWidth) ? uiPageWidth : "standard",
            focusMode: false,
            vaultLock: savedVaultLock,
            unlockedNoteIds: [],
            snapshotsByNoteId: normalizedSnapshots,
            panes: normalizedPanes,
            focusedPane: nextFocusedPane,
            splitRatio: clampSplitRatio(uiSplitRatio ?? 0.5),
            splitDirection: isValidSplitDirection(uiSplitDirection)
              ? uiSplitDirection
              : "horizontal",
            focusRequestSeq: 0,
            recentlyClosedTabs: [],
            hydrated: true,
          };
        } else {
          const legacyV1 = await ctx.storage.kv.get<LegacyNotesV1>(LEGACY_KV_KEY);
          const migrated = legacyV1 ? migrateLegacyV1(legacyV1) : null;
          if (migrated) {
            let migratedFolders = normalizeFolders(migrated.folders);
            let migratedNotes = migrated.notes;
            let migratedSnapshots: Record<string, NoteSnapshot[]> = {};

            if (!legacySeedCleaned) {
              const cleaned = purgeLegacySeedData(
                migratedFolders,
                migratedNotes,
                migratedSnapshots
              );
              migratedFolders = cleaned.folders;
              migratedNotes = cleaned.notes;
              migratedSnapshots = cleaned.snapshotsByNoteId;
              removedSeedNoteIds = cleaned.removedNoteIds;
            }

            const validActive = migratedNotes.some((n) => n.id === migrated.activeNoteId);
            const fallbackNote =
              migratedNotes.find((n) => !n.trashed) ?? migratedNotes[0];

            const resolvedActiveId = validActive
              ? migrated.activeNoteId
              : fallbackNote?.id ?? "";
            const migratedPanes = createInitialPanes(resolvedActiveId);

            this.state = {
              ...this.state,
              folders: migratedFolders,
              notes: migratedNotes,
              activeNoteId: resolvedActiveId,
              sidebarWidth: clampSidebarWidth(savedUi?.sidebarWidth),
              sidebarViewMode: "tree",
              sortBy: "updatedAt",
              pageWidth: "standard",
              focusMode: false,
              vaultLock: null,
              unlockedNoteIds: [],
              snapshotsByNoteId: migratedSnapshots,
              panes: migratedPanes,
              focusedPane: "left",
              splitRatio: 0.5,
              recentlyClosedTabs: [],
              hydrated: true,
            };
          } else {
            this.state = { ...createEmptyState(), hydrated: true };
          }
          shouldPersist = true;
          if (!legacySeedCleaned) {
            shouldMarkLegacySeedCleaned = true;
          }
        }
      } catch {
        this.state = { ...createEmptyState(), hydrated: true };
      }

      this.sessionPassword = null;
      this.emit();

      if (shouldPersist) {
        await this.persist();
      }
      if (shouldPersistSnapshots) {
        await this.persistSnapshots();
      }

      if (removedSeedNoteIds.length > 0) {
        await Promise.all(
          removedSeedNoteIds.map((id) =>
            ctx.storage.search.removeDocument(id).catch(() => {
              // Non-fatal search removal error
            })
          )
        );
      }

      if (shouldMarkLegacySeedCleaned) {
        try {
          await ctx.storage.kv.set(LEGACY_SEED_CLEANED_KV_KEY, true);
        } catch {
          // Non-fatal KV write error
        }
      }

      await Promise.all(this.state.notes.map((n) => this.syncSearchIndex(n)));
    })();

    try {
      await this.hydratePromise;
    } finally {
      this.hydratePromise = null;
    }
  }

  async reloadFromStorage(): Promise<void> {
    if (!this.ctx) return;
    if (this.hydratePromise) {
      await this.hydratePromise;
    }

    let savedV2: PersistedNotesV2 | null | undefined;
    try {
      savedV2 = await this.ctx.storage.kv.get<PersistedNotesV2>(KV_KEY);
    } catch {
      return;
    }

    if (
      !savedV2 ||
      !Array.isArray(savedV2.folders) ||
      !Array.isArray(savedV2.notes)
    ) {
      return;
    }

    const prevExpandedById = new Map(
      this.state.folders.map((f) => [f.id, f.expanded])
    );
    const normalizedFolders = normalizeFolders(savedV2.folders).map((f) =>
      prevExpandedById.has(f.id) ? { ...f, expanded: prevExpandedById.get(f.id)! } : f
    );
    const validFolderIds = new Set(normalizedFolders.map((f) => f.id));
    const fallbackFolderId = normalizedFolders[0]?.id ?? "";

    const nextVaultLock: VaultLockConfig | null =
      savedV2.vaultLock &&
      typeof savedV2.vaultLock.passwordHash === "string" &&
      typeof savedV2.vaultLock.salt === "string"
        ? savedV2.vaultLock
        : null;

    const vaultChanged =
      (this.state.vaultLock?.passwordHash ?? null) !==
        (nextVaultLock?.passwordHash ?? null) ||
      (this.state.vaultLock?.salt ?? null) !== (nextVaultLock?.salt ?? null);

    if (vaultChanged) {
      this.sessionPassword = null;
    }

    const prevNotesById = new Map(this.state.notes.map((n) => [n.id, n]));
    const prevUnlockedSet = new Set(this.state.unlockedNoteIds);
    const nextUnlockedNoteIds: string[] = [];

    const normalizedNotes: NoteRecord[] = savedV2.notes.map((n) => {
      const isPrivate = Boolean(n.isPrivate);
      const encryptedContent = isEncryptedPayload(n.encryptedContent)
        ? n.encryptedContent
        : null;
      const prevNote = prevNotesById.get(n.id);
      const keepUnlocked =
        !vaultChanged &&
        isPrivate &&
        Boolean(prevNote?.isPrivate) &&
        prevUnlockedSet.has(n.id) &&
        isSameEncryptedPayload(prevNote?.encryptedContent, encryptedContent);

      if (keepUnlocked) {
        nextUnlockedNoteIds.push(n.id);
      }

      let content: string;
      if (isPrivate && encryptedContent) {
        // Preserve in-memory plaintext ONLY when the same encrypted payload was already unlocked;
        // newly synced or modified private notes always stay locked with empty plaintext.
        content = keepUnlocked ? prevNote!.content : "";
      } else {
        content = typeof n.content === "string" ? n.content : "";
      }

      const trashedFromPath =
        n.trashed && typeof n.trashedFromPath === "string" && n.trashedFromPath.trim()
          ? n.trashedFromPath.trim()
          : undefined;
      const nextNote: NoteRecord = {
        ...n,
        folderId: validFolderIds.has(n.folderId)
          ? n.folderId
          : n.trashed
            ? n.folderId
            : fallbackFolderId,
        tags: Array.isArray(n.tags) ? uniqueTags(n.tags.map(String)) : [],
        isPrivate,
        encryptedContent,
        content,
      };
      if (trashedFromPath) {
        nextNote.trashedFromPath = trashedFromPath;
      } else {
        delete nextNote.trashedFromPath;
      }
      return nextNote;
    });

    const currentActiveStillExists = normalizedNotes.some(
      (n) => n.id === this.state.activeNoteId
    );
    const fallbackNote =
      normalizedNotes.find((n) => !n.trashed) ?? normalizedNotes[0];
    const nextActiveNoteId = currentActiveStillExists
      ? this.state.activeNoteId
      : fallbackNote?.id ?? "";

    const nextPanes = normalizePanes(
      this.state.panes,
      normalizedNotes,
      nextActiveNoteId
    );
    const nextFocusedPane: NotePaneId =
      this.state.focusedPane === "right" && nextPanes.right ? "right" : "left";
    const syncedActiveNoteId =
      resolveFocusedNoteId(nextPanes, nextFocusedPane) || nextActiveNoteId;
    const validNoteIdSet = new Set(normalizedNotes.map((n) => n.id));
    const nextClosedTabs = this.state.recentlyClosedTabs.filter((r) =>
      validNoteIdSet.has(r.noteId)
    );

    const nextActiveFolderId =
      this.state.activeFolderId && validFolderIds.has(this.state.activeFolderId)
        ? this.state.activeFolderId
        : null;

    const nextSnapshots = normalizeSnapshotsMap(
      this.state.snapshotsByNoteId,
      normalizedNotes
    );

    this.state = {
      ...this.state,
      folders: normalizedFolders,
      notes: normalizedNotes,
      activeNoteId: syncedActiveNoteId,
      activeFolderId: nextActiveFolderId,
      vaultLock: nextVaultLock,
      unlockedNoteIds: nextUnlockedNoteIds,
      snapshotsByNoteId: nextSnapshots,
      panes: nextPanes,
      focusedPane: nextFocusedPane,
      sidebarWidth: clampSidebarWidth(this.state.sidebarWidth),
      recentlyClosedTabs: nextClosedTabs,
      hydrated: true,
    };

    this.emit();
    this.emitContextChangedNow();
    await Promise.all(normalizedNotes.map((n) => this.syncSearchIndex(n)));
  }

  hasVaultPassword(): boolean {
    return Boolean(this.state.vaultLock?.passwordHash && this.state.vaultLock?.salt);
  }

  hasSessionPassword(): boolean {
    return this.sessionPassword !== null;
  }

  getVaultHint(): string | undefined {
    return this.state.vaultLock?.hint;
  }

  async setVaultPassword(password: string, hint?: string): Promise<void> {
    const salt = generateSalt();
    const passwordHash = await hashPassword(password, salt);
    const trimmedHint = hint?.trim();
    const vaultLock: VaultLockConfig = {
      passwordHash,
      salt,
      ...(trimmedHint ? { hint: trimmedHint } : {}),
      updatedAt: Date.now(),
    };
    this.sessionPassword = password;
    this.setState({
      ...this.state,
      vaultLock,
    });
    await this.persist();
  }

  async changeVaultPassword(
    oldPassword: string,
    newPassword: string,
    hint?: string
  ): Promise<boolean> {
    const lock = this.state.vaultLock;
    if (!lock?.passwordHash || !lock?.salt) return false;

    const valid = await verifyPassword(oldPassword, lock.salt, lock.passwordHash);
    if (!valid) return false;

    const newSalt = generateSalt();
    const newPasswordHash = await hashPassword(newPassword, newSalt);
    const trimmedHint = hint?.trim();

    // Prepare all re-encrypted payloads atomically before mutating state
    const reencrypted = new Map<string, EncryptedPayload>();
    const currentNotes = this.state.notes;

    for (const note of currentNotes) {
      if (!note.isPrivate) continue;
      let plaintext: string;
      if (note.encryptedContent) {
        try {
          plaintext = await decryptText(note.encryptedContent, oldPassword, lock.salt);
        } catch {
          return false;
        }
      } else {
        plaintext = note.content;
      }
      const nextPayload = await encryptText(plaintext, newPassword, newSalt);
      reencrypted.set(note.id, nextPayload);
    }

    const unlockedSet = new Set(this.state.unlockedNoteIds);
    const updatedNotes = this.state.notes.map((note) => {
      const nextPayload = reencrypted.get(note.id);
      if (!nextPayload) return note;
      return {
        ...note,
        encryptedContent: nextPayload,
        content: unlockedSet.has(note.id) ? note.content : "",
      };
    });

    const newVaultLock: VaultLockConfig = {
      passwordHash: newPasswordHash,
      salt: newSalt,
      ...(trimmedHint ? { hint: trimmedHint } : {}),
      updatedAt: Date.now(),
    };

    this.sessionPassword = newPassword;
    this.setState({
      ...this.state,
      vaultLock: newVaultLock,
      notes: updatedNotes,
    });
    await this.persist();
    return true;
  }

  async verifyVaultPassword(password: string): Promise<boolean> {
    const lock = this.state.vaultLock;
    if (!lock?.passwordHash || !lock?.salt) return false;
    const valid = await verifyPassword(password, lock.salt, lock.passwordHash);
    if (valid) {
      this.sessionPassword = password;
      // Seamlessly upgrade legacy single-round SHA-256 hash to PBKDF2 without changing salt/ciphertext
      if (isLegacyPasswordHash(lock.passwordHash)) {
        try {
          const upgradedHash = await hashPassword(password, lock.salt);
          if (upgradedHash && upgradedHash !== lock.passwordHash) {
            this.setState(
              {
                ...this.state,
                vaultLock: {
                  ...lock,
                  passwordHash: upgradedHash,
                  updatedAt: Date.now(),
                },
              },
              { persist: true }
            );
          }
        } catch {
          // Non-fatal hash upgrade failure
        }
      }
    }
    return valid;
  }

  isNoteLocked(note: NoteRecord | undefined | null): boolean {
    return Boolean(note?.isPrivate) && !this.state.unlockedNoteIds.includes(note!.id);
  }

  async unlockNote(noteId: string, password: string): Promise<boolean> {
    const valid = await this.verifyVaultPassword(password);
    if (!valid) return false;

    const lock = this.state.vaultLock;
    if (!lock?.salt) return false;

    const idx = this.state.notes.findIndex((n) => n.id === noteId);
    if (idx < 0) return false;

    const target = this.state.notes[idx];
    let nextNote = target;
    let shouldPersist = false;
    let snapshotsChanged = false;

    if (target.encryptedContent) {
      try {
        const decrypted = await decryptText(target.encryptedContent, password, lock.salt);
        nextNote = {
          ...target,
          content: decrypted,
        };
      } catch {
        return false;
      }
    } else if (target.isPrivate) {
      // Legacy plaintext private note: encrypt immediately so disk storage becomes ciphertext
      const encrypted = await encryptText(target.content, password, lock.salt);
      nextNote = {
        ...target,
        encryptedContent: encrypted,
      };
      shouldPersist = true;
      if (this.state.snapshotsByNoteId[noteId]) {
        snapshotsChanged = true;
      }
    }

    const latestIdx = this.state.notes.findIndex((n) => n.id === noteId);
    if (latestIdx < 0) return false;

    const notes = [...this.state.notes];
    notes[latestIdx] = {
      ...this.state.notes[latestIdx],
      content: nextNote.content,
      encryptedContent: nextNote.encryptedContent,
    };

    const unlockedNoteIds = this.state.unlockedNoteIds.includes(noteId)
      ? this.state.unlockedNoteIds
      : [...this.state.unlockedNoteIds, noteId];

    let nextSnapshots = this.state.snapshotsByNoteId;
    if (snapshotsChanged) {
      nextSnapshots = { ...this.state.snapshotsByNoteId };
      delete nextSnapshots[noteId];
    }

    this.setState({
      ...this.state,
      notes,
      unlockedNoteIds,
      snapshotsByNoteId: nextSnapshots,
    });
    this.emitContextChangedNow();

      if (shouldPersist) {
        await this.persist();
      }
      if (snapshotsChanged) {
        await this.persistSnapshots();
      }
      return true;
  }

  lockNote(noteId: string): void {
    const wasUnlocked = this.state.unlockedNoteIds.includes(noteId);
    const idx = this.state.notes.findIndex((n) => n.id === noteId);
    const target = idx >= 0 ? this.state.notes[idx] : undefined;
    const needsWipe = Boolean(target?.isPrivate && target.encryptedContent && target.content !== "");

    if (!wasUnlocked && !needsWipe) return;

    let notes = this.state.notes;
    if (needsWipe && idx >= 0) {
      notes = [...this.state.notes];
      notes[idx] = {
        ...notes[idx],
        content: "",
      };
    }

    this.setState({
      ...this.state,
      notes,
      unlockedNoteIds: this.state.unlockedNoteIds.filter((id) => id !== noteId),
    });
    this.emitContextChangedNow();
  }

  lockAllPrivateNotes(): void {
    const hadSession = this.sessionPassword !== null;
    this.sessionPassword = null;

    let anyWiped = false;
    const notes = this.state.notes.map((n) => {
      if (n.isPrivate && n.encryptedContent && n.content !== "") {
        anyWiped = true;
        return { ...n, content: "" };
      }
      return n;
    });

    if (this.state.unlockedNoteIds.length === 0 && !anyWiped) {
      if (hadSession) {
        this.emitContextChangedNow();
      }
      return;
    }

    this.setState({
      ...this.state,
      notes: anyWiped ? notes : this.state.notes,
      unlockedNoteIds: [],
    });
    this.emitContextChangedNow();
  }

  async setNotePrivate(noteId: string, isPrivate: boolean): Promise<boolean> {
    const idx = this.state.notes.findIndex((n) => n.id === noteId);
    if (idx < 0) return false;

    const prev = this.state.notes[idx];

    if (isPrivate) {
      const password = this.sessionPassword;
      const salt = this.state.vaultLock?.salt;
      if (!password || !salt) {
        return false;
      }

      const encrypted =
        prev.isPrivate && prev.encryptedContent && !this.state.unlockedNoteIds.includes(noteId)
          ? prev.encryptedContent
          : await encryptText(prev.content, password, salt);

      const currentIdx = this.state.notes.findIndex((n) => n.id === noteId);
      if (currentIdx < 0) return false;
      const current = this.state.notes[currentIdx];

      const updated: NoteRecord = {
        ...current,
        isPrivate: true,
        encryptedContent: encrypted,
        updatedAt: Date.now(),
      };
      const notes = [...this.state.notes];
      notes[currentIdx] = updated;

      const unlockedNoteIds = this.state.unlockedNoteIds.includes(noteId)
        ? this.state.unlockedNoteIds
        : [...this.state.unlockedNoteIds, noteId];

      let nextSnapshots = this.state.snapshotsByNoteId;
      if (nextSnapshots[noteId]) {
        nextSnapshots = { ...nextSnapshots };
        delete nextSnapshots[noteId];
      }

      this.setState(
        {
          ...this.state,
          notes,
          unlockedNoteIds,
          snapshotsByNoteId: nextSnapshots,
        },
        { persistSnapshots: Boolean(this.state.snapshotsByNoteId[noteId]) }
      );

      await this.persist();

      if (this.ctx) {
        void this.ctx.storage.search.removeDocument(noteId).catch(() => {
          // Non-fatal search removal error
        });
      }
      return true;
    }

    // Converting private note back to standard note
    let plaintext = prev.content;
    if (prev.encryptedContent && !this.state.unlockedNoteIds.includes(noteId)) {
      const password = this.sessionPassword;
      const salt = this.state.vaultLock?.salt;
      if (!password || !salt) {
        return false;
      }
      try {
        plaintext = await decryptText(prev.encryptedContent, password, salt);
      } catch {
        return false;
      }
    }

    const currentIdx = this.state.notes.findIndex((n) => n.id === noteId);
    if (currentIdx < 0) return false;
    const current = this.state.notes[currentIdx];

    const updated: NoteRecord = {
      ...current,
      isPrivate: false,
      encryptedContent: null,
      content: plaintext,
      updatedAt: Date.now(),
    };
    const notes = [...this.state.notes];
    notes[currentIdx] = updated;

    const unlockedNoteIds = this.state.unlockedNoteIds.filter((id) => id !== noteId);

    this.setState({
      ...this.state,
      notes,
      unlockedNoteIds,
    });

    await this.persist();
    void this.syncSearchIndex(updated);
    return true;
  }

  getPrivateCount(): number {
    return this.state.notes.filter((n) => !n.trashed && Boolean(n.isPrivate)).length;
  }

  private expandFolderPathInList(
    folders: FolderRecord[],
    folderId: string
  ): FolderRecord[] {
    const pathIds = new Set(this.getFolderPathFromList(folders, folderId).map((f) => f.id));
    if (pathIds.size === 0) return folders;
    let changed = false;
    const next = folders.map((f) => {
      if (pathIds.has(f.id) && !f.expanded) {
        changed = true;
        return { ...f, expanded: true };
      }
      return f;
    });
    return changed ? next : folders;
  }

  setActiveNoteId(id: string): void {
    const target = this.state.notes.find((n) => n.id === id);
    if (!target) return;

    const folders = this.expandFolderPathInList(this.state.folders, target.folderId);

    const nextQuickFilter: QuickFilter = target.trashed
      ? "trash"
      : this.state.quickFilter === "trash" ||
          (this.state.quickFilter === "private" && !target.isPrivate)
        ? "all"
        : this.state.quickFilter;

    const synced = syncPanesForNoteId(this.state.panes, this.state.focusedPane, id, {
      preferPrimaryWhenSplit: true,
    });

    this.setState(
      {
        ...this.state,
        folders,
        panes: synced.panes,
        focusedPane: synced.focusedPane,
        activeNoteId: resolveFocusedNoteId(synced.panes, synced.focusedPane) || id,
        quickFilter: nextQuickFilter,
        focusRequestSeq: this.state.focusRequestSeq + 1,
      },
      { persistUi: true }
    );
  }

  openNoteInNewTab(noteId: string, pane?: NotePaneId): void {
    const target = this.state.notes.find((n) => n.id === noteId);
    if (!target) return;

    const targetPane: NotePaneId =
      pane === "right" && this.state.panes.right
        ? "right"
        : pane === "left"
          ? "left"
          : this.state.focusedPane === "right" && this.state.panes.right
            ? "right"
            : "left";

    const folders = this.expandFolderPathInList(this.state.folders, target.folderId);
    const nextQuickFilter: QuickFilter = target.trashed
      ? "trash"
      : this.state.quickFilter === "trash" ||
          (this.state.quickFilter === "private" && !target.isPrivate)
        ? "all"
        : this.state.quickFilter;

    const appended = appendNoteToPane(this.state.panes, targetPane, noteId);

    this.setState(
      {
        ...this.state,
        folders,
        panes: appended.panes,
        focusedPane: appended.focusedPane,
        activeNoteId: resolveFocusedNoteId(appended.panes, appended.focusedPane) || noteId,
        quickFilter: nextQuickFilter,
        focusRequestSeq: this.state.focusRequestSeq + 1,
      },
      { persistUi: true }
    );
  }

  openNoteInSplit(
    noteId: string,
    direction?: SplitDirection,
    fromPane?: NotePaneId
  ): void {
    const target = this.state.notes.find((n) => n.id === noteId);
    if (!target) return;

    const folders = this.expandFolderPathInList(this.state.folders, target.folderId);
    const nextQuickFilter: QuickFilter = target.trashed
      ? "trash"
      : this.state.quickFilter === "trash" ||
          (this.state.quickFilter === "private" && !target.isPrivate)
        ? "all"
        : this.state.quickFilter;

    const nextDirection: SplitDirection = direction ?? this.state.splitDirection;
    let nextPanes: NotesPanesState;
    let nextFocused: NotePaneId;
    if (this.state.panes.right === null) {
      nextPanes = {
        left:
          this.state.panes.left.tabs.length > 0
            ? this.state.panes.left
            : { tabs: [{ noteId }], activeIndex: 0 },
        right: { tabs: [{ noteId }], activeIndex: 0 },
      };
      nextFocused = "right";
    } else {
      const originPane = fromPane ?? this.state.focusedPane;
      const otherPane: NotePaneId = originPane === "left" ? "right" : "left";
      const appended = appendNoteToPane(this.state.panes, otherPane, noteId);
      nextPanes = appended.panes;
      nextFocused = appended.focusedPane;
    }

    this.setState(
      {
        ...this.state,
        folders,
        panes: nextPanes,
        focusedPane: nextFocused,
        splitDirection: nextDirection,
        activeNoteId: resolveFocusedNoteId(nextPanes, nextFocused) || noteId,
        quickFilter: nextQuickFilter,
        focusRequestSeq: this.state.focusRequestSeq + 1,
      },
      { persistUi: true }
    );
  }

  setSplitDirection(direction: SplitDirection): void {
    if (this.state.splitDirection === direction) return;
    this.setState(
      { ...this.state, splitDirection: direction },
      { persistUi: true }
    );
  }

  toggleTabLock(pane: NotePaneId, tabIndex: number): boolean {
    const group = pane === "right" ? this.state.panes.right : this.state.panes.left;
    if (!group || group.tabs.length === 0) return false;
    const clampedIdx = Math.max(0, Math.min(tabIndex, group.tabs.length - 1));
    const current = group.tabs[clampedIdx];
    const nextLocked = !current.locked;
    const tabs = group.tabs.map((item, i) =>
      i === clampedIdx
        ? nextLocked
          ? { noteId: item.noteId, locked: true }
          : { noteId: item.noteId }
        : item
    );
    const nextGroup: NoteTabGroupState = { ...group, tabs };
    const nextPanes: NotesPanesState =
      pane === "right"
        ? { ...this.state.panes, right: nextGroup }
        : { ...this.state.panes, left: nextGroup };

    this.setState(
      {
        ...this.state,
        panes: nextPanes,
      },
      { persistUi: true }
    );
    return nextLocked;
  }

  selectPaneTab(pane: NotePaneId, tabIndex: number): void {
    const group = pane === "right" ? this.state.panes.right : this.state.panes.left;
    if (!group || group.tabs.length === 0) return;
    const clampedIdx = Math.max(0, Math.min(tabIndex, group.tabs.length - 1));
    const noteId = group.tabs[clampedIdx].noteId;
    const target = this.state.notes.find((n) => n.id === noteId);
    if (!target) return;

    const folders = this.expandFolderPathInList(this.state.folders, target.folderId);
    const nextQuickFilter: QuickFilter = target.trashed
      ? "trash"
      : this.state.quickFilter === "trash" ||
          (this.state.quickFilter === "private" && !target.isPrivate)
        ? "all"
        : this.state.quickFilter;

    const nextGroup: NoteTabGroupState = { ...group, activeIndex: clampedIdx };
    const nextPanes: NotesPanesState =
      pane === "right"
        ? { ...this.state.panes, right: nextGroup }
        : { ...this.state.panes, left: nextGroup };

    this.setState(
      {
        ...this.state,
        folders,
        panes: nextPanes,
        focusedPane: pane,
        activeNoteId: noteId,
        quickFilter: nextQuickFilter,
      },
      { persistUi: true }
    );
  }

  closePaneTab(pane: NotePaneId, tabIndex: number): boolean {
    const group = pane === "right" ? this.state.panes.right : this.state.panes.left;
    if (!group || group.tabs.length === 0) return false;
    const clampedIdx = Math.max(0, Math.min(tabIndex, group.tabs.length - 1));
    const targetTab = group.tabs[clampedIdx];
    // Locked tabs cannot be closed until unlocked
    if (targetTab.locked) {
      return false;
    }
    const closedNoteId = targetTab.noteId;

    // Single pane keeps its last remaining tab open
    if (this.state.panes.right === null && this.state.panes.left.tabs.length <= 1) {
      return false;
    }

    const nextClosed = pushClosedTabs(this.state.recentlyClosedTabs, [
      { noteId: closedNoteId, pane },
    ]);

    const nextGroup = removeTabFromGroup(group, clampedIdx);
    let nextPanes: NotesPanesState;
    let nextFocused: NotePaneId = this.state.focusedPane;

    if (nextGroup.tabs.length === 0) {
      if (pane === "right") {
        nextPanes = { left: this.state.panes.left, right: null };
        nextFocused = "left";
      } else if (this.state.panes.right) {
        nextPanes = { left: this.state.panes.right, right: null };
        nextFocused = "left";
      } else {
        return false;
      }
    } else {
      nextPanes =
        pane === "right"
          ? { ...this.state.panes, right: nextGroup }
          : { ...this.state.panes, left: nextGroup };
    }

    const nextActiveId = resolveFocusedNoteId(nextPanes, nextFocused);
    this.setState(
      {
        ...this.state,
        panes: nextPanes,
        focusedPane: nextFocused,
        activeNoteId: nextActiveId,
        recentlyClosedTabs: nextClosed,
      },
      { persistUi: true }
    );
    return true;
  }

  closeOtherPaneTabs(pane: NotePaneId, keepIndex: number): void {
    const group = pane === "right" ? this.state.panes.right : this.state.panes.left;
    if (!group || group.tabs.length <= 1) return;
    const clampedIdx = Math.max(0, Math.min(keepIndex, group.tabs.length - 1));
    const keptTabs: NoteTabItem[] = [];
    const closedRecords: ClosedTabRecord[] = [];
    let nextActiveIndex = 0;

    for (let i = 0; i < group.tabs.length; i += 1) {
      const item = group.tabs[i];
      if (i === clampedIdx || item.locked) {
        if (i === clampedIdx) {
          nextActiveIndex = keptTabs.length;
        }
        keptTabs.push(item);
      } else {
        closedRecords.push({ noteId: item.noteId, pane });
      }
    }
    if (closedRecords.length === 0) return;

    const nextGroup: NoteTabGroupState = { tabs: keptTabs, activeIndex: nextActiveIndex };
    const nextPanes: NotesPanesState =
      pane === "right"
        ? { ...this.state.panes, right: nextGroup }
        : { ...this.state.panes, left: nextGroup };

    this.setState(
      {
        ...this.state,
        panes: nextPanes,
        activeNoteId: resolveFocusedNoteId(nextPanes, this.state.focusedPane),
        recentlyClosedTabs: pushClosedTabs(
          this.state.recentlyClosedTabs,
          closedRecords.reverse()
        ),
      },
      { persistUi: true }
    );
  }

  reopenClosedTab(): boolean {
    const stack = [...this.state.recentlyClosedTabs];
    while (stack.length > 0) {
      const record = stack.shift()!;
      const target = this.state.notes.find((n) => n.id === record.noteId);
      if (!target || target.trashed) continue;

      let nextPanes: NotesPanesState;
      let nextFocused: NotePaneId;
      if (record.pane === "right" && this.state.panes.right === null) {
        nextPanes = {
          left: this.state.panes.left,
          right: { tabs: [{ noteId: record.noteId }], activeIndex: 0 },
        };
        nextFocused = "right";
      } else {
        const targetPane: NotePaneId =
          record.pane === "right" && this.state.panes.right ? "right" : "left";
        const appended = appendNoteToPane(this.state.panes, targetPane, record.noteId);
        nextPanes = appended.panes;
        nextFocused = appended.focusedPane;
      }

      const folders = this.expandFolderPathInList(this.state.folders, target.folderId);
      const nextQuickFilter: QuickFilter = target.trashed
        ? "trash"
        : this.state.quickFilter === "trash" ||
            (this.state.quickFilter === "private" && !target.isPrivate)
          ? "all"
          : this.state.quickFilter;

      this.setState(
        {
          ...this.state,
          folders,
          panes: nextPanes,
          focusedPane: nextFocused,
          activeNoteId: resolveFocusedNoteId(nextPanes, nextFocused) || record.noteId,
          quickFilter: nextQuickFilter,
          recentlyClosedTabs: stack,
          focusRequestSeq: this.state.focusRequestSeq + 1,
        },
        { persistUi: true }
      );
      return true;
    }

    if (stack.length !== this.state.recentlyClosedTabs.length) {
      this.setState({ ...this.state, recentlyClosedTabs: stack });
    }
    return false;
  }

  setFocusedPane(pane: NotePaneId): void {
    if (pane === "right" && !this.state.panes.right) return;
    const nextActiveId = resolveFocusedNoteId(this.state.panes, pane);
    if (this.state.focusedPane === pane && this.state.activeNoteId === nextActiveId) {
      return;
    }
    this.setState(
      {
        ...this.state,
        focusedPane: pane,
        activeNoteId: nextActiveId,
      },
      { persistUi: true }
    );
  }

  closeSplitPane(paneToClose: NotePaneId): void {
    if (!this.state.panes.right) return;
    const closingGroup =
      paneToClose === "right" ? this.state.panes.right : this.state.panes.left;
    const lockedToPreserve: NoteTabItem[] = [];
    const closedRecords: ClosedTabRecord[] = [];
    // Push active tab last so shift/reopen restores active tab first
    const activeTab = closingGroup.tabs[closingGroup.activeIndex];
    if (activeTab && !activeTab.locked) {
      closedRecords.push({ noteId: activeTab.noteId, pane: paneToClose });
    }
    for (let i = 0; i < closingGroup.tabs.length; i += 1) {
      const item = closingGroup.tabs[i];
      if (item.locked) {
        lockedToPreserve.push(item);
      } else if (i !== closingGroup.activeIndex) {
        closedRecords.push({ noteId: item.noteId, pane: paneToClose });
      }
    }

    const baseSurviving =
      paneToClose === "left" ? this.state.panes.right : this.state.panes.left;
    const mergedTabs = [...baseSurviving.tabs];
    for (const lockedItem of lockedToPreserve) {
      const existingIdx = mergedTabs.findIndex((t) => t.noteId === lockedItem.noteId);
      if (existingIdx >= 0) {
        mergedTabs[existingIdx] = { ...mergedTabs[existingIdx], locked: true };
      } else {
        mergedTabs.push(lockedItem);
      }
    }
    const survivingGroup: NoteTabGroupState = {
      tabs: mergedTabs,
      activeIndex: baseSurviving.activeIndex,
    };
    const nextPanes: NotesPanesState = { left: survivingGroup, right: null };
    const nextFocused: NotePaneId = "left";
    this.setState(
      {
        ...this.state,
        panes: nextPanes,
        focusedPane: nextFocused,
        activeNoteId: resolveFocusedNoteId(nextPanes, nextFocused),
        recentlyClosedTabs: pushClosedTabs(this.state.recentlyClosedTabs, closedRecords),
      },
      { persistUi: true }
    );
  }

  moveTabToOtherPane(
    fromPane: NotePaneId,
    tabIndex: number,
    direction?: SplitDirection
  ): void {
    const sourceGroup =
      fromPane === "right" ? this.state.panes.right : this.state.panes.left;
    if (!sourceGroup || sourceGroup.tabs.length === 0) return;
    const clampedIdx = Math.max(0, Math.min(tabIndex, sourceGroup.tabs.length - 1));
    const movedTab = sourceGroup.tabs[clampedIdx];
    const nextDirection = direction ?? this.state.splitDirection;

    if (this.state.panes.right === null) {
      if (fromPane !== "left" || sourceGroup.tabs.length <= 1) return;
      const nextLeft = removeTabFromGroup(sourceGroup, clampedIdx);
      const nextPanes: NotesPanesState = {
        left: nextLeft,
        right: { tabs: [movedTab], activeIndex: 0 },
      };
      this.setState(
        {
          ...this.state,
          panes: nextPanes,
          focusedPane: "right",
          splitDirection: nextDirection,
          activeNoteId: movedTab.noteId,
          focusRequestSeq: this.state.focusRequestSeq + 1,
        },
        { persistUi: true }
      );
      return;
    }

    const toPane: NotePaneId = fromPane === "left" ? "right" : "left";
    const targetGroup =
      toPane === "right" ? this.state.panes.right : this.state.panes.left;
    const nextTarget: NoteTabGroupState = {
      tabs: [...targetGroup.tabs, movedTab],
      activeIndex: targetGroup.tabs.length,
    };
    const nextSource = removeTabFromGroup(sourceGroup, clampedIdx);

    let nextPanes: NotesPanesState;
    let nextFocused: NotePaneId;
    if (nextSource.tabs.length === 0) {
      nextPanes = { left: nextTarget, right: null };
      nextFocused = "left";
    } else {
      nextPanes =
        fromPane === "left"
          ? { left: nextSource, right: nextTarget }
          : { left: nextTarget, right: nextSource };
      nextFocused = toPane;
    }

    this.setState(
      {
        ...this.state,
        panes: nextPanes,
        focusedPane: nextFocused,
        splitDirection: nextDirection,
        activeNoteId: resolveFocusedNoteId(nextPanes, nextFocused),
        focusRequestSeq: this.state.focusRequestSeq + 1,
      },
      { persistUi: true }
    );
  }

  /**
   * Reorder a tab within the same pane, move it to another pane at a specific index,
   * or split a single pane by dragging to an edge (`splitDir`).
   */
  dragMoveTab(
    fromPane: NotePaneId,
    fromIndex: number,
    toPane: NotePaneId,
    toIndex?: number,
    splitDir?: SplitDirection
  ): void {
    const sourceGroup =
      fromPane === "right" ? this.state.panes.right : this.state.panes.left;
    if (!sourceGroup || sourceGroup.tabs.length === 0) return;
    const safeFrom = Math.max(0, Math.min(fromIndex, sourceGroup.tabs.length - 1));
    const movedTab = sourceGroup.tabs[safeFrom];

    // Single-pane drag-to-edge split
    if (this.state.panes.right === null && splitDir) {
      if (sourceGroup.tabs.length > 1) {
        const nextLeft = removeTabFromGroup(sourceGroup, safeFrom);
        const nextPanes: NotesPanesState = {
          left: nextLeft,
          right: { tabs: [movedTab], activeIndex: 0 },
        };
        this.setState(
          {
            ...this.state,
            panes: nextPanes,
            focusedPane: "right",
            splitDirection: splitDir,
            activeNoteId: movedTab.noteId,
            focusRequestSeq: this.state.focusRequestSeq + 1,
          },
          { persistUi: true }
        );
      } else {
        // Only 1 tab in single pane: open a companion split copy so drag-to-edge still splits
        const nextPanes: NotesPanesState = {
          left: sourceGroup,
          right: { tabs: [{ noteId: movedTab.noteId }], activeIndex: 0 },
        };
        this.setState(
          {
            ...this.state,
            panes: nextPanes,
            focusedPane: "right",
            splitDirection: splitDir,
            activeNoteId: movedTab.noteId,
            focusRequestSeq: this.state.focusRequestSeq + 1,
          },
          { persistUi: true }
        );
      }
      return;
    }

    // Same-pane reorder
    if (fromPane === toPane) {
      const len = sourceGroup.tabs.length;
      if (len <= 1) return;
      const rawTarget = typeof toIndex === "number" ? toIndex : len;
      const insertAt = Math.max(0, Math.min(rawTarget, len));
      if (insertAt === safeFrom || insertAt === safeFrom + 1) return;

      const tabs = [...sourceGroup.tabs];
      const [removed] = tabs.splice(safeFrom, 1);
      const finalIndex = insertAt > safeFrom ? insertAt - 1 : insertAt;
      tabs.splice(finalIndex, 0, removed);

      const nextGroup: NoteTabGroupState = { tabs, activeIndex: finalIndex };
      const nextPanes: NotesPanesState =
        fromPane === "right"
          ? { ...this.state.panes, right: nextGroup }
          : { ...this.state.panes, left: nextGroup };
      this.setState(
        {
          ...this.state,
          panes: nextPanes,
          focusedPane: fromPane,
          activeNoteId: movedTab.noteId,
        },
        { persistUi: true }
      );
      return;
    }

    // Cross-pane move when split is active
    if (this.state.panes.right === null) return;
    const targetGroup =
      toPane === "right" ? this.state.panes.right : this.state.panes.left;
    const insertAt =
      typeof toIndex === "number"
        ? Math.max(0, Math.min(toIndex, targetGroup.tabs.length))
        : targetGroup.tabs.length;
    const targetTabs = [...targetGroup.tabs];
    targetTabs.splice(insertAt, 0, movedTab);
    const nextTarget: NoteTabGroupState = { tabs: targetTabs, activeIndex: insertAt };
    const nextSource = removeTabFromGroup(sourceGroup, safeFrom);

    let nextPanes: NotesPanesState;
    let nextFocused: NotePaneId;
    if (nextSource.tabs.length === 0) {
      nextPanes = { left: nextTarget, right: null };
      nextFocused = "left";
    } else {
      nextPanes =
        fromPane === "left"
          ? { left: nextSource, right: nextTarget }
          : { left: nextTarget, right: nextSource };
      nextFocused = toPane;
    }

    this.setState(
      {
        ...this.state,
        panes: nextPanes,
        focusedPane: nextFocused,
        activeNoteId: resolveFocusedNoteId(nextPanes, nextFocused),
        focusRequestSeq: this.state.focusRequestSeq + 1,
      },
      { persistUi: true }
    );
  }

  setSplitRatio(ratio: number): void {
    const clamped = clampSplitRatio(ratio);
    if (Math.abs(this.state.splitRatio - clamped) < 0.001) return;
    this.setState(
      { ...this.state, splitRatio: clamped },
      { persistUi: true, debouncedPersistUi: true }
    );
  }

  setActiveFolderId(folderId: string | null): void {
    this.setState({
      ...this.state,
      activeFolderId: folderId,
      ...(folderId !== null ? { quickFilter: "all" as QuickFilter, activeTag: null } : {}),
    });
  }

  setActiveTag(tag: string | null): void {
    const clean = tag ? normalizeTag(tag) : null;
    this.setState({
      ...this.state,
      activeTag: clean || null,
      ...(clean ? { quickFilter: "all" as QuickFilter, activeFolderId: null } : {}),
    });
  }

  setQuickFilter(f: QuickFilter): void {
    this.setState({
      ...this.state,
      quickFilter: f,
      activeFolderId: null,
      activeTag: null,
    });
  }

  setSearchQuery(q: string): void {
    this.setState({
      ...this.state,
      searchQuery: q,
    });
  }

  setEditorMode(mode: "rich" | "markdown"): void {
    if (this.state.editorMode === mode) return;
    this.setState({ ...this.state, editorMode: mode }, { persistUi: true });
  }

  toggleSidebar(): void {
    this.setState(
      { ...this.state, sidebarCollapsed: !this.state.sidebarCollapsed },
      { persistUi: true }
    );
  }

  setSidebarWidth(width: number): void {
    const clamped = clampSidebarWidth(width);
    if (this.state.sidebarWidth === clamped) return;
    this.setState(
      { ...this.state, sidebarWidth: clamped },
      { persistUi: true, debouncedPersistUi: true }
    );
  }

  setSidebarViewMode(mode: SidebarViewMode): void {
    if (this.state.sidebarViewMode === mode) return;
    this.setState({ ...this.state, sidebarViewMode: mode }, { persistUi: true });
  }

  toggleOutline(): void {
    this.setState(
      { ...this.state, showOutline: !this.state.showOutline },
      { persistUi: true }
    );
  }

  setSortBy(sortBy: NoteSortBy): void {
    if (this.state.sortBy === sortBy) return;
    this.setState({ ...this.state, sortBy }, { persistUi: true });
  }

  setPageWidth(width: PageWidthMode): void {
    if (this.state.pageWidth === width) return;
    this.setState({ ...this.state, pageWidth: width }, { persistUi: true });
  }

  setFocusMode(enabled: boolean): void {
    if (this.state.focusMode === enabled) return;
    this.setState({ ...this.state, focusMode: enabled });
  }

  toggleFocusMode(): void {
    this.setFocusMode(!this.state.focusMode);
  }

  toggleFolderExpanded(folderId: string): void {
    const folders = this.state.folders.map((f) =>
      f.id === folderId ? { ...f, expanded: !f.expanded } : f
    );
    this.setState({ ...this.state, folders }, { persistUi: true });
  }

  private getFolderPathFromList(folders: FolderRecord[], folderId: string): FolderRecord[] {
    const byId = new Map(folders.map((f) => [f.id, f]));
    const path: FolderRecord[] = [];
    const visited = new Set<string>();
    let cursor: string | null = folderId;

    while (cursor) {
      if (visited.has(cursor)) break;
      const folder = byId.get(cursor);
      if (!folder) break;
      visited.add(cursor);
      path.push(folder);
      cursor = folder.parentId ?? null;
    }

    return path.reverse();
  }

  private buildFolderReadablePath(
    folderId: string,
    folders: FolderRecord[] = this.state.folders
  ): string {
    const path = this.getFolderPathFromList(folders, folderId);
    if (path.length === 0) return "";
    return path.map((f) => f.name.trim() || nt("common.untitledFolder")).join(" / ");
  }

  getFolderPath(folderId: string): FolderRecord[] {
    return this.getFolderPathFromList(this.state.folders, folderId);
  }

  getFolderPathLabel(folderId: string): string {
    const readable = this.buildFolderReadablePath(folderId, this.state.folders);
    if (!readable) {
      return this.getFolderName(folderId);
    }
    return readable;
  }

  getChildFolders(parentId: string | null): FolderRecord[] {
    const targetParent = parentId ?? null;
    return this.state.folders.filter((f) => (f.parentId ?? null) === targetParent);
  }

  getDescendantFolderIds(folderId: string): Set<string> {
    const result = new Set<string>([folderId]);
    const queue: string[] = [folderId];
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const folder of this.state.folders) {
        if ((folder.parentId ?? null) === current && !result.has(folder.id)) {
          result.add(folder.id);
          queue.push(folder.id);
        }
      }
    }
    return result;
  }

  getFolderSubtreeStats(folderId: string): FolderSubtreeStats {
    const exists = this.state.folders.some((f) => f.id === folderId);
    if (!exists) {
      return {
        folderIds: new Set<string>(),
        descendantFolderCount: 0,
        noteCount: 0,
        privateNoteCount: 0,
      };
    }

    const childrenByParent = new Map<string, string[]>();
    for (const folder of this.state.folders) {
      if (folder.parentId) {
        const list = childrenByParent.get(folder.parentId) ?? [];
        list.push(folder.id);
        childrenByParent.set(folder.parentId, list);
      }
    }

    const subtreeIds = new Set<string>([folderId]);
    const queue: string[] = [folderId];
    while (queue.length > 0) {
      const current = queue.shift()!;
      for (const childId of childrenByParent.get(current) ?? []) {
        if (!subtreeIds.has(childId)) {
          subtreeIds.add(childId);
          queue.push(childId);
        }
      }
    }

    let noteCount = 0;
    let privateNoteCount = 0;
    for (const note of this.state.notes) {
      if (!note.trashed && subtreeIds.has(note.folderId)) {
        noteCount += 1;
        if (note.isPrivate) {
          privateNoteCount += 1;
        }
      }
    }

    return {
      folderIds: subtreeIds,
      descendantFolderCount: Math.max(0, subtreeIds.size - 1),
      noteCount,
      privateNoteCount,
    };
  }

  moveFolder(folderId: string, targetParentId: string | null): boolean {
    const folder = this.state.folders.find((f) => f.id === folderId);
    if (!folder) return false;

    const resolvedTarget = targetParentId ? targetParentId : null;
    if ((folder.parentId ?? null) === resolvedTarget) return false;

    if (resolvedTarget !== null) {
      if (!this.state.folders.some((f) => f.id === resolvedTarget)) {
        return false;
      }
      const descendants = this.getDescendantFolderIds(folderId);
      if (descendants.has(resolvedTarget)) {
        return false;
      }
    }

    const updatedFolders = this.state.folders.map((f) =>
      f.id === folderId ? { ...f, parentId: resolvedTarget } : f
    );

    const folders =
      resolvedTarget !== null
        ? this.expandFolderPathInList(updatedFolders, resolvedTarget)
        : updatedFolders;

    this.setState({ ...this.state, folders }, { persist: true, persistUi: true });
    return true;
  }

  createFolder(name: string, parentId?: string | null): FolderRecord {
    const trimmed = name.trim() || nt("common.newFolder");
    const resolvedParentId =
      parentId && this.state.folders.some((f) => f.id === parentId) ? parentId : null;

    const folder: FolderRecord = {
      id: `folder-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: trimmed,
      parentId: resolvedParentId,
      expanded: true,
      createdAt: Date.now(),
    };

    const existingFolders = resolvedParentId
      ? this.expandFolderPathInList(this.state.folders, resolvedParentId)
      : this.state.folders;

    this.setState(
      {
        ...this.state,
        folders: [...existingFolders, folder],
      },
      { persist: true, persistUi: true }
    );
    return folder;
  }

  renameFolder(folderId: string, name: string): void {
    const trimmed = name.trim();
    if (!trimmed) return;
    const exists = this.state.folders.some((f) => f.id === folderId);
    if (!exists) return;

    const folders = this.state.folders.map((f) =>
      f.id === folderId ? { ...f, name: trimmed } : f
    );
    this.setState({ ...this.state, folders }, { persist: true });

    // Refresh search index tags for notes in the renamed folder
    const affected = this.state.notes.filter((n) => n.folderId === folderId && !n.trashed);
    for (const note of affected) {
      void this.syncSearchIndex(note);
    }
  }

  deleteFolder(folderId: string): FolderDeleteResult {
    const target = this.state.folders.find((f) => f.id === folderId);
    if (!target) {
      return { deletedFolderCount: 0, trashedNoteCount: 0 };
    }

    const { folderIds: subtreeIds } = this.getFolderSubtreeStats(folderId);
    const pathByFolderId = new Map<string, string>();
    for (const id of subtreeIds) {
      const readable = this.buildFolderReadablePath(id, this.state.folders);
      if (readable) {
        pathByFolderId.set(id, readable);
      }
    }

    const remainingFolders = this.state.folders.filter((f) => !subtreeIds.has(f.id));
    const newlyTrashedIds = new Set<string>();
    const notesToSyncSearch: NoteRecord[] = [];
    const now = Date.now();

    const notes = this.state.notes.map((n) => {
      if (!subtreeIds.has(n.folderId)) return n;
      const originPath = pathByFolderId.get(n.folderId);
      if (!n.trashed) {
        newlyTrashedIds.add(n.id);
        const updated: NoteRecord = {
          ...n,
          trashed: true,
          pinned: false,
          ...(originPath ? { trashedFromPath: originPath } : {}),
          // Wipe in-memory plaintext if private note is encrypted upon trashing
          content: n.isPrivate && n.encryptedContent ? "" : n.content,
          updatedAt: now,
        };
        notesToSyncSearch.push(updated);
        return updated;
      }
      if (!n.trashedFromPath && originPath) {
        return {
          ...n,
          trashedFromPath: originPath,
        };
      }
      return n;
    });

    let nextPanes = this.state.panes;
    let nextFocused = this.state.focusedPane;
    let nextActiveId = this.state.activeNoteId;
    if (newlyTrashedIds.size > 0) {
      const fallback = notes.find((n) => !n.trashed)?.id ?? "";
      const pruned = pruneNoteIdsFromPanes(
        this.state.panes,
        this.state.focusedPane,
        newlyTrashedIds,
        fallback
      );
      nextPanes = pruned.panes;
      nextFocused = pruned.focusedPane;
      nextActiveId = pruned.activeNoteId;
    }

    const targetParentId = target.parentId ?? null;
    const resolvedParentId =
      targetParentId && remainingFolders.some((f) => f.id === targetParentId)
        ? targetParentId
        : null;
    const nextActiveFolderId =
      this.state.activeFolderId && subtreeIds.has(this.state.activeFolderId)
        ? resolvedParentId
        : this.state.activeFolderId;

    const nextClosedTabs =
      newlyTrashedIds.size > 0
        ? this.state.recentlyClosedTabs.filter((r) => !newlyTrashedIds.has(r.noteId))
        : this.state.recentlyClosedTabs;
    const nextUnlockedNoteIds =
      newlyTrashedIds.size > 0
        ? this.state.unlockedNoteIds.filter((id) => !newlyTrashedIds.has(id))
        : this.state.unlockedNoteIds;

    this.setState(
      {
        ...this.state,
        folders: remainingFolders,
        notes,
        panes: nextPanes,
        focusedPane: nextFocused,
        activeNoteId: nextActiveId,
        activeFolderId: nextActiveFolderId,
        recentlyClosedTabs: nextClosedTabs,
        unlockedNoteIds: nextUnlockedNoteIds,
      },
      { persist: true, persistUi: true }
    );

    for (const note of notesToSyncSearch) {
      void this.syncSearchIndex(note);
    }

    return {
      deletedFolderCount: subtreeIds.size,
      trashedNoteCount: newlyTrashedIds.size,
    };
  }

  moveNoteToFolder(noteId: string, targetFolderId: string): void {
    const note = this.state.notes.find((n) => n.id === noteId);
    if (!note || note.folderId === targetFolderId) return;
    if (!this.state.folders.some((f) => f.id === targetFolderId)) return;

    const folders = this.expandFolderPathInList(this.state.folders, targetFolderId);
    const updated: NoteRecord = {
      ...note,
      folderId: targetFolderId,
      updatedAt: Date.now(),
    };
    const notes = this.state.notes.map((n) => (n.id === noteId ? updated : n));

    this.setState(
      { ...this.state, folders, notes },
      { persist: true, persistUi: true }
    );
    void this.syncSearchIndex(updated);
  }

  createNote(opts?: {
    id?: string;
    folderId?: string;
    folderName?: string;
    title?: string;
    allowEmptyTitle?: boolean;
    content?: string;
    tags?: string[];
    isPrivate?: boolean;
    openInNewTab?: boolean;
    pane?: NotePaneId;
  }): NoteRecord {
    let targetFolderId = opts?.folderId;

    if (!targetFolderId && opts?.folderName?.trim()) {
      const normalized = opts.folderName.trim().toLowerCase();
      const existing = this.state.folders.find(
        (f) => f.name.trim().toLowerCase() === normalized
      );
      targetFolderId = existing ? existing.id : this.createFolder(opts.folderName).id;
    }

    const validFolderIds = new Set(this.state.folders.map((f) => f.id));
    if (!targetFolderId || !validFolderIds.has(targetFolderId)) {
      const candidate = [
        this.state.activeFolderId,
        this.getActiveNote()?.folderId,
        this.state.folders[0]?.id,
      ].find((id): id is string => Boolean(id && validFolderIds.has(id)));
      targetFolderId =
        candidate ?? this.createFolder(nt("common.defaultFolder")).id;
    }

    const now = Date.now();
    const isPrivate = Boolean(opts?.isPrivate);
    const content = opts?.content ?? "";
    const resolvedTitle = opts?.allowEmptyTitle
      ? opts?.title ?? ""
      : opts?.title?.trim() || nt("common.untitledNote");
    const customId = opts?.id?.trim();
    const noteId =
      customId && !this.state.notes.some((n) => n.id === customId)
        ? customId
        : `note-${now}-${Math.random().toString(36).slice(2, 6)}`;
    const note: NoteRecord = {
      id: noteId,
      folderId: targetFolderId,
      title: resolvedTitle,
      content,
      tags: uniqueTags(opts?.tags ?? (this.state.activeTag ? [this.state.activeTag] : [])),
      starred: false,
      pinned: false,
      trashed: false,
      isPrivate,
      encryptedContent: null,
      createdAt: now,
      updatedAt: now,
    };

    const folders = this.expandFolderPathInList(this.state.folders, targetFolderId);

    const nextQuickFilter: QuickFilter =
      this.state.quickFilter === "trash" ||
      (this.state.quickFilter === "private" && !isPrivate)
        ? "all"
        : this.state.quickFilter;

    const shouldEncryptAsync = isPrivate && Boolean(this.sessionPassword && this.state.vaultLock?.salt);
    const targetPane: NotePaneId =
      opts?.pane === "right" && this.state.panes.right
        ? "right"
        : opts?.pane === "left"
          ? "left"
          : this.state.focusedPane;
    const synced = opts?.openInNewTab
      ? appendNoteToPane(this.state.panes, targetPane, note.id)
      : syncPanesForNoteId(this.state.panes, targetPane, note.id, {
          explicitPane: targetPane,
        });

    this.setState(
      {
        ...this.state,
        folders,
        notes: [note, ...this.state.notes],
        panes: synced.panes,
        focusedPane: synced.focusedPane,
        activeNoteId: resolveFocusedNoteId(synced.panes, synced.focusedPane) || note.id,
        quickFilter: nextQuickFilter,
        unlockedNoteIds: isPrivate
          ? [...this.state.unlockedNoteIds, note.id]
          : this.state.unlockedNoteIds,
      },
      { persist: !shouldEncryptAsync, persistUi: true }
    );

    if (shouldEncryptAsync) {
      void this.scheduleNoteEncryption(note.id, content);
    }

    void this.syncSearchIndex(note);
    return note;
  }

  duplicateNote(noteId: string): NoteRecord | null {
    const source = this.state.notes.find((n) => n.id === noteId);
    if (!source) return null;
    if (this.isNoteLocked(source)) return null;
    if (source.isPrivate && !this.sessionPassword) return null;

    return this.createNote({
      folderId: source.folderId,
      title: `${source.title} (${nt("common.copySuffix")})`,
      content: source.content,
      tags: [...source.tags],
      isPrivate: Boolean(source.isPrivate),
    });
  }

  updateNote(
    noteId: string,
    patch: Partial<
      Pick<NoteRecord, "title" | "content" | "tags" | "folderId" | "starred" | "pinned">
    >
  ): NoteRecord | null {
    const idx = this.state.notes.findIndex((n) => n.id === noteId);
    if (idx < 0) return null;

    const prev = this.state.notes[idx];
    // Never overwrite content of a locked private note
    if (this.isNoteLocked(prev) && patch.content !== undefined) {
      return null;
    }

    const nextFolderId =
      patch.folderId && this.state.folders.some((f) => f.id === patch.folderId)
        ? patch.folderId
        : prev.folderId;

    const now = Date.now();
    const updated: NoteRecord = {
      ...prev,
      ...patch,
      folderId: nextFolderId,
      tags: patch.tags !== undefined ? uniqueTags(patch.tags) : prev.tags,
      updatedAt: now,
    };

    const notes = [...this.state.notes];
    notes[idx] = updated;

    // Auto-throttled snapshot for non-private, non-trashed notes when title or content changes.
    // Avoids creating noisy 1-character snapshots on brand-new notes while still protecting existing content.
    let nextSnapshots = this.state.snapshotsByNoteId;
    let snapshotsUpdated = false;
    if (
      !updated.isPrivate &&
      !updated.trashed &&
      (prev.title !== updated.title || prev.content !== updated.content)
    ) {
      const existing = nextSnapshots[noteId] ?? [];
      const latest = existing[0];
      const prevTrimmedLen = prev.content.trim().length;
      const updatedTrimmedLen = updated.content.trim().length;
      const isFirstEditInSession = !this.initializedAutoSnapshotNoteIds.has(noteId);

      if (isFirstEditInSession) {
        this.initializedAutoSnapshotNoteIds.add(noteId);
        // Protect non-trivial existing content before the first edit of the session
        if (prevTrimmedLen >= AUTO_SNAPSHOT_MIN_CHARS) {
          const isDuplicate =
            latest && latest.title === prev.title && latest.content === prev.content;
          if (!isDuplicate) {
            const baselineSnap: NoteSnapshot = {
              id: `snap-${now}-${Math.random().toString(36).slice(2, 6)}`,
              createdAt: now,
              label: nt("snapshot.auto"),
              title: prev.title,
              content: prev.content,
            };
            nextSnapshots = {
              ...nextSnapshots,
              [noteId]: [baselineSnap, ...existing].slice(0, MAX_SNAPSHOTS_PER_NOTE),
            };
            snapshotsUpdated = true;
          }
          this.lastAutoSnapshotAt.set(noteId, now);
        } else {
          // Brand-new or tiny note: arm timer without saving a 1-char snapshot
          this.lastAutoSnapshotAt.set(noteId, now);
        }
      } else {
        const lastAt = this.lastAutoSnapshotAt.get(noteId) ?? 0;
        const elapsed = now - lastAt;
        const latestLen = latest ? latest.content.trim().length : 0;
        const deltaChars = Math.abs(updatedTrimmedLen - latestLen);
        const shouldCapture =
          updatedTrimmedLen >= AUTO_SNAPSHOT_MIN_CHARS &&
          (elapsed >= AUTO_SNAPSHOT_INTERVAL_MS ||
            (elapsed >= AUTO_SNAPSHOT_FAST_INTERVAL_MS &&
              deltaChars >= AUTO_SNAPSHOT_MIN_DELTA_CHARS));

        if (shouldCapture) {
          const isDuplicate =
            latest &&
            latest.title === updated.title &&
            latest.content === updated.content;
          if (!isDuplicate) {
            const autoSnap: NoteSnapshot = {
              id: `snap-${now}-${Math.random().toString(36).slice(2, 6)}`,
              createdAt: now,
              label: nt("snapshot.auto"),
              title: updated.title,
              content: updated.content,
            };
            nextSnapshots = {
              ...nextSnapshots,
              [noteId]: [autoSnap, ...existing].slice(0, MAX_SNAPSHOTS_PER_NOTE),
            };
            snapshotsUpdated = true;
          }
          this.lastAutoSnapshotAt.set(noteId, now);
        }
      }
    }

    const needsReencrypt =
      Boolean(updated.isPrivate) &&
      Boolean(this.sessionPassword && this.state.vaultLock?.salt) &&
      (patch.content !== undefined || !updated.encryptedContent);
    const isContentOrTitleOnly =
      patch.folderId === undefined &&
      patch.starred === undefined &&
      patch.pinned === undefined &&
      patch.tags === undefined;

    this.setState(
      { ...this.state, notes, snapshotsByNoteId: nextSnapshots },
      {
        persist: !needsReencrypt,
        debouncedPersist: isContentOrTitleOnly,
        persistSnapshots: snapshotsUpdated,
      }
    );

    if (needsReencrypt) {
      void this.scheduleNoteEncryption(noteId, updated.content);
    }

    void this.syncSearchIndex(updated);
    return updated;
  }

  updateNoteContent(noteId: string, content: string): NoteRecord | null {
    return this.updateNote(noteId, { content });
  }

  saveSnapshot(noteId: string, label?: string): NoteSnapshot | null {
    const note = this.state.notes.find((n) => n.id === noteId);
    if (!note || note.isPrivate) return null;

    const now = Date.now();
    const snapshot: NoteSnapshot = {
      id: `snap-${now}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: now,
      label: label?.trim() || nt("snapshot.manual"),
      title: note.title,
      content: note.content,
    };

    const existing = this.state.snapshotsByNoteId[noteId] ?? [];
    const nextList = [snapshot, ...existing].slice(0, MAX_SNAPSHOTS_PER_NOTE);

    this.setState(
      {
        ...this.state,
        snapshotsByNoteId: {
          ...this.state.snapshotsByNoteId,
          [noteId]: nextList,
        },
      },
      { persistSnapshots: true }
    );
    void this.persistSnapshots();
    return snapshot;
  }

  deleteSnapshot(noteId: string, snapshotId: string): boolean {
    const existing = this.state.snapshotsByNoteId[noteId];
    if (!existing || existing.length === 0) return false;
    const nextList = existing.filter((s) => s.id !== snapshotId);
    if (nextList.length === existing.length) return false;

    const nextSnapshots = { ...this.state.snapshotsByNoteId };
    if (nextList.length === 0) {
      delete nextSnapshots[noteId];
    } else {
      nextSnapshots[noteId] = nextList;
    }

    this.setState(
      {
        ...this.state,
        snapshotsByNoteId: nextSnapshots,
      },
      { persistSnapshots: true }
    );
    void this.persistSnapshots();
    return true;
  }

  getSnapshots(noteId: string): NoteSnapshot[] {
    const note = this.state.notes.find((n) => n.id === noteId);
    if (!note || note.isPrivate) return [];
    return this.state.snapshotsByNoteId[noteId] ?? [];
  }

  restoreSnapshot(noteId: string, snapshotId: string): boolean {
    const note = this.state.notes.find((n) => n.id === noteId);
    if (!note || note.isPrivate) return false;

    const list = this.state.snapshotsByNoteId[noteId] ?? [];
    const snapshot = list.find((s) => s.id === snapshotId);
    if (!snapshot) return false;

    this.saveSnapshot(noteId, nt("snapshot.beforeRestore"));
    this.lastAutoSnapshotAt.set(noteId, Date.now());
    this.updateNote(noteId, {
      title: snapshot.title,
      content: snapshot.content,
    });
    return true;
  }

  addTag(noteId: string, tag: string): void {
    const clean = normalizeTag(tag);
    if (!clean) return;
    const note = this.state.notes.find((n) => n.id === noteId);
    if (!note || note.tags.includes(clean)) return;
    this.updateNote(noteId, { tags: [...note.tags, clean] });
  }

  removeTag(noteId: string, tag: string): void {
    const clean = normalizeTag(tag);
    const note = this.state.notes.find((n) => n.id === noteId);
    if (!note || !note.tags.includes(clean)) return;

    const nextTags = note.tags.filter((t) => t !== clean);
    this.updateNote(noteId, { tags: nextTags });

    if (this.state.activeTag === clean) {
      const stillUsed = this.state.notes.some((n) => !n.trashed && n.tags.includes(clean));
      if (!stillUsed) {
        this.setState({ ...this.state, activeTag: null });
      }
    }
  }

  toggleStar(noteId: string): void {
    const note = this.state.notes.find((n) => n.id === noteId);
    if (!note) return;
    this.updateNote(noteId, { starred: !note.starred });
  }

  togglePin(noteId: string): void {
    const note = this.state.notes.find((n) => n.id === noteId);
    if (!note) return;
    this.updateNote(noteId, { pinned: !note.pinned });
  }

  trashNote(noteId: string): void {
    const idx = this.state.notes.findIndex((n) => n.id === noteId);
    if (idx < 0) return;

    const prev = this.state.notes[idx];
    const updated: NoteRecord = {
      ...prev,
      trashed: true,
      pinned: false,
      // Wipe in-memory plaintext if private note is locked upon trashing
      content: prev.isPrivate && prev.encryptedContent ? "" : prev.content,
      updatedAt: Date.now(),
    };
    const notes = [...this.state.notes];
    notes[idx] = updated;

    let nextPanes = this.state.panes;
    let nextFocused = this.state.focusedPane;
    let nextActiveId = this.state.activeNoteId;
    if (this.state.quickFilter !== "trash") {
      const fallback = notes.find((n) => !n.trashed)?.id ?? "";
      const pruned = pruneNoteIdsFromPanes(
        this.state.panes,
        this.state.focusedPane,
        new Set([noteId]),
        fallback
      );
      nextPanes = pruned.panes;
      nextFocused = pruned.focusedPane;
      nextActiveId = pruned.activeNoteId;
    }

    this.setState(
      {
        ...this.state,
        notes,
        panes: nextPanes,
        focusedPane: nextFocused,
        activeNoteId: nextActiveId,
        unlockedNoteIds: this.state.unlockedNoteIds.filter((id) => id !== noteId),
      },
      { persist: true, persistUi: true }
    );
    void this.syncSearchIndex(updated);
  }

  restoreNote(noteId: string): void {
    const idx = this.state.notes.findIndex((n) => n.id === noteId);
    if (idx < 0) return;

    const prev = this.state.notes[idx];
    let folders = this.state.folders;
    let targetFolderId = prev.folderId;

    if (!folders.some((f) => f.id === targetFolderId)) {
      if (folders.length > 0) {
        targetFolderId = folders[0].id;
      } else {
        const now = Date.now();
        const defaultFolder: FolderRecord = {
          id: `folder-${now}-${Math.random().toString(36).slice(2, 6)}`,
          name: nt("common.defaultFolder"),
          parentId: null,
          expanded: true,
          createdAt: now,
        };
        folders = [defaultFolder];
        targetFolderId = defaultFolder.id;
      }
    }

    folders = this.expandFolderPathInList(folders, targetFolderId);

    const updated: NoteRecord = {
      ...prev,
      folderId: targetFolderId,
      trashed: false,
      updatedAt: Date.now(),
    };
    delete updated.trashedFromPath;

    const notes = [...this.state.notes];
    notes[idx] = updated;

    const synced = syncPanesForNoteId(this.state.panes, this.state.focusedPane, noteId);

    this.setState(
      {
        ...this.state,
        folders,
        notes,
        panes: synced.panes,
        focusedPane: synced.focusedPane,
        activeNoteId: resolveFocusedNoteId(synced.panes, synced.focusedPane) || noteId,
        quickFilter: this.state.quickFilter === "trash" ? "all" : this.state.quickFilter,
      },
      { persist: true, persistUi: true }
    );
    void this.syncSearchIndex(updated);
  }

  deleteNotePermanently(noteId: string): void {
    const exists = this.state.notes.some((n) => n.id === noteId);
    if (!exists) return;

    const notes = this.state.notes.filter((n) => n.id !== noteId);
    const fallback =
      this.state.quickFilter === "trash"
        ? notes.find((n) => n.trashed) ?? notes.find((n) => !n.trashed)
        : notes.find((n) => !n.trashed);
    const pruned = pruneNoteIdsFromPanes(
      this.state.panes,
      this.state.focusedPane,
      new Set([noteId]),
      fallback?.id ?? notes[0]?.id ?? ""
    );

    let nextSnapshots = this.state.snapshotsByNoteId;
    const hadSnapshots = Boolean(nextSnapshots[noteId]);
    if (hadSnapshots) {
      nextSnapshots = { ...nextSnapshots };
      delete nextSnapshots[noteId];
    }
    this.lastAutoSnapshotAt.delete(noteId);
    this.initializedAutoSnapshotNoteIds.delete(noteId);

    this.setState(
      {
        ...this.state,
        notes,
        panes: pruned.panes,
        focusedPane: pruned.focusedPane,
        activeNoteId: pruned.activeNoteId,
        recentlyClosedTabs: this.state.recentlyClosedTabs.filter((r) => r.noteId !== noteId),
        unlockedNoteIds: this.state.unlockedNoteIds.filter((id) => id !== noteId),
        snapshotsByNoteId: nextSnapshots,
      },
      { persist: true, persistUi: true, persistSnapshots: hadSnapshots }
    );

    if (this.ctx) {
      void this.ctx.storage.search.removeDocument(noteId).catch(() => {
        // Non-fatal search removal error
      });
    }
  }

  emptyTrash(): number {
    const trashedIds = this.state.notes.filter((n) => n.trashed).map((n) => n.id);
    if (trashedIds.length === 0) return 0;

    const trashedSet = new Set(trashedIds);
    const notes = this.state.notes.filter((n) => !n.trashed);
    const fallbackId = notes.find((n) => !n.trashed)?.id ?? "";
    const pruned = pruneNoteIdsFromPanes(
      this.state.panes,
      this.state.focusedPane,
      trashedSet,
      fallbackId
    );

    const nextSnapshots = { ...this.state.snapshotsByNoteId };
    let snapshotsRemoved = false;
    for (const id of trashedIds) {
      if (nextSnapshots[id]) snapshotsRemoved = true;
      delete nextSnapshots[id];
      this.lastAutoSnapshotAt.delete(id);
      this.initializedAutoSnapshotNoteIds.delete(id);
    }

    this.setState(
      {
        ...this.state,
        notes,
        panes: pruned.panes,
        focusedPane: pruned.focusedPane,
        activeNoteId: pruned.activeNoteId,
        recentlyClosedTabs: this.state.recentlyClosedTabs.filter(
          (r) => !trashedSet.has(r.noteId)
        ),
        unlockedNoteIds: this.state.unlockedNoteIds.filter((id) => !trashedSet.has(id)),
        snapshotsByNoteId: nextSnapshots,
      },
      { persist: true, persistUi: true, persistSnapshots: snapshotsRemoved }
    );

    if (this.ctx) {
      for (const id of trashedIds) {
        void this.ctx.storage.search.removeDocument(id).catch(() => {
          // Non-fatal search removal error
        });
      }
    }

    return trashedIds.length;
  }

  appendToActiveNote(markdown: string, noteId?: string): NoteRecord | null {
    const trimmed = markdown.trim();
    if (!trimmed) return null;

    const target =
      (noteId ? this.state.notes.find((n) => n.id === noteId) : undefined) ??
      this.getActiveNote();
    if (!target || target.trashed || this.isNoteLocked(target)) {
      return null;
    }

    const nextContent = target.content.trim()
      ? `${target.content.trimEnd()}\n\n${trimmed}`
      : trimmed;

    return this.updateNote(target.id, { content: nextContent });
  }

  syncExpensesFromLedger(noteId?: string): NoteRecord | null {
    const target =
      (noteId ? this.state.notes.find((n) => n.id === noteId) : undefined) ??
      this.getActiveNote();
    if (!target || this.isNoteLocked(target)) return null;

    let nextContent = target.content.replace(/待入账/g, "已同步入账");
    nextContent = nextContent.replace(
      /^([ \t]*[-*+]\s*)\[ \](.*(?:记账本|入账|报销明细|ledger).*)$/gim,
      "$1[x]$2"
    );

    if (nextContent === target.content) {
      return target;
    }

    return this.updateNote(target.id, { content: nextContent });
  }

  getActiveNote(): NoteRecord | undefined {
    if (!this.state.activeNoteId) {
      return undefined;
    }
    const active = this.state.notes.find((n) => n.id === this.state.activeNoteId);
    if (active) {
      if (this.state.quickFilter !== "trash" && active.trashed) {
        return this.state.notes.find((n) => !n.trashed);
      }
      return active;
    }
    return this.state.notes.find((n) => !n.trashed);
  }

  getFolderName(folderId: string): string {
    return this.state.folders.find((f) => f.id === folderId)?.name ?? nt("common.localKnowledgeBase");
  }

  getAllTags(): Array<{ tag: string; count: number }> {
    const counts = new Map<string, number>();
    for (const note of this.state.notes) {
      if (note.trashed) continue;
      for (const tag of note.tags) {
        counts.set(tag, (counts.get(tag) ?? 0) + 1);
      }
    }
    const locale = getNotesLocale();
    return Array.from(counts.entries())
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, locale));
  }

  getVisibleNotes(): NoteRecord[] {
    const { quickFilter, activeFolderId, activeTag, searchQuery, sortBy } = this.state;
    const q = searchQuery.trim().toLowerCase();
    const allowedFolders = activeFolderId ? this.getDescendantFolderIds(activeFolderId) : null;

    return this.state.notes
      .filter((note) => {
        if (quickFilter === "trash") {
          if (!note.trashed) return false;
        } else {
          if (note.trashed) return false;
          if (quickFilter === "starred" && !note.starred) return false;
          if (quickFilter === "private" && !note.isPrivate) return false;
          if (allowedFolders && !allowedFolders.has(note.folderId)) return false;
          if (activeTag && !note.tags.includes(activeTag)) return false;
        }

        if (q) {
          const locked = this.isNoteLocked(note);
          const inTitle = note.title.toLowerCase().includes(q);
          const inTags = note.tags.some((t) => t.toLowerCase().includes(q));
          if (locked) {
            if (!inTitle && !inTags) return false;
          } else {
            const folderName = this.getFolderName(note.folderId).toLowerCase();
            const inContent = note.content.toLowerCase().includes(q);
            const inFolder = folderName.includes(q);
            if (!inTitle && !inContent && !inTags && !inFolder) return false;
          }
        }

        return true;
      })
      .sort((a, b) => {
        if (a.pinned !== b.pinned) {
          return a.pinned ? -1 : 1;
        }
        if (sortBy === "createdAt") {
          return b.createdAt - a.createdAt;
        }
        if (sortBy === "title") {
          return a.title.localeCompare(b.title, getNotesLocale());
        }
        return b.updatedAt - a.updatedAt;
      });
  }
}

export const notesStore = new NotesStore();

export function useNotesState(): NotesState {
  return useSyncExternalStore(
    notesStore.subscribe,
    notesStore.getState,
    notesStore.getState
  );
}
