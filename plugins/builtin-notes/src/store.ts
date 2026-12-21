import { useSyncExternalStore } from "react";
import type { HostContext } from "@uoffice/plugin-sdk";
import { getNotesLocale, nt } from "./i18n";
import {
  decryptText,
  encryptText,
  generateSalt,
  hashPassword,
  isEncryptedPayload,
  verifyPassword,
  type EncryptedPayload,
} from "./privacyCrypto";

export type { EncryptedPayload } from "./privacyCrypto";

export type QuickFilter = "all" | "starred" | "private" | "trash";
export type NoteSortBy = "updatedAt" | "createdAt" | "title";
export type PageWidthMode = "standard" | "wide";
export type SidebarViewMode = "tree" | "list";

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
  isPrivate?: boolean;
  encryptedContent?: EncryptedPayload | null;
  createdAt: number;
  updatedAt: number;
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
  sidebarViewMode: SidebarViewMode;
  showOutline: boolean;
  sortBy: NoteSortBy;
  pageWidth: PageWidthMode;
  focusMode: boolean;
  hydrated: boolean;
  vaultLock: VaultLockConfig | null;
  unlockedNoteIds: string[];
  snapshotsByNoteId: Record<string, NoteSnapshot[]>;
}

interface PersistedNotesV2 {
  folders: FolderRecord[];
  notes: NoteRecord[];
  activeNoteId: string;
  editorMode?: "rich" | "markdown";
  sidebarCollapsed?: boolean;
  sidebarViewMode?: SidebarViewMode;
  showOutline?: boolean;
  sortBy?: NoteSortBy;
  pageWidth?: PageWidthMode;
  vaultLock?: VaultLockConfig | null;
  snapshotsByNoteId?: Record<string, NoteSnapshot[]>;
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
const LEGACY_KV_KEY = "notes.state.v1";
const LEGACY_SEED_CLEANED_KV_KEY = "notes.legacy_seed_cleaned.v1";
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
    sidebarViewMode: "tree",
    showOutline: false,
    sortBy: "updatedAt",
    pageWidth: "standard",
    focusMode: false,
    hydrated: false,
    vaultLock: null,
    unlockedNoteIds: [],
    snapshotsByNoteId: {},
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

  // Auto-snapshot throttle tracker per note
  private lastAutoSnapshotAt = new Map<string, number>();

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

  private setState(next: NotesState, options?: { persist?: boolean }): void {
    const prev = this.state;
    this.state = next;
    this.emit();
    if (options?.persist) {
      void this.persist();
    }
    if (
      this.ctx &&
      (prev.activeNoteId !== next.activeNoteId || prev.notes !== next.notes)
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
    const privateNoteIds = new Set<string>();
    const notes: NoteRecord[] = this.state.notes.map((n) => {
      if (n.isPrivate) {
        privateNoteIds.add(n.id);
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

    const snapshotsByNoteId: Record<string, NoteSnapshot[]> = {};
    for (const [noteId, list] of Object.entries(this.state.snapshotsByNoteId)) {
      if (privateNoteIds.has(noteId) || list.length === 0) continue;
      snapshotsByNoteId[noteId] = list.slice(0, MAX_SNAPSHOTS_PER_NOTE);
    }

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
      snapshotsByNoteId,
    };
  }

  private persist(): Promise<void> {
    if (!this.ctx) return Promise.resolve();
    const ctx = this.ctx;
    const run = async () => {
      const payload = this.buildPersistedPayload();
      try {
        await ctx.storage.kv.set(KV_KEY, payload);
      } catch {
        // Non-fatal fallback if KV storage is temporarily unavailable
      }
    };
    this.persistChain = this.persistChain.then(run, run);
    return this.persistChain;
  }

  async flushPersistence(): Promise<void> {
    if (this.pendingEncryptionPromises.size > 0) {
      await Promise.allSettled(Array.from(this.pendingEncryptionPromises));
    }
    await this.persistChain;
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
      let shouldMarkLegacySeedCleaned = false;
      let removedSeedNoteIds: string[] = [];

      try {
        const [savedV2, legacySeedCleaned] = await Promise.all([
          ctx.storage.kv.get<PersistedNotesV2>(KV_KEY),
          ctx.storage.kv.get<boolean>(LEGACY_SEED_CLEANED_KV_KEY).catch(() => false),
        ]);

        if (
          savedV2 &&
          Array.isArray(savedV2.folders) &&
          Array.isArray(savedV2.notes)
        ) {
          let normalizedFolders = normalizeFolders(savedV2.folders);
          const validFolderIds = new Set(normalizedFolders.map((f) => f.id));
          const fallbackFolderId = normalizedFolders[0]?.id ?? "";

          let normalizedNotes: NoteRecord[] = savedV2.notes.map((n) => {
            const isPrivate = Boolean(n.isPrivate);
            const encryptedContent = isEncryptedPayload(n.encryptedContent)
              ? n.encryptedContent
              : null;
            return {
              ...n,
              folderId: validFolderIds.has(n.folderId) ? n.folderId : fallbackFolderId,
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
          });

          let normalizedSnapshots = normalizeSnapshotsMap(
            savedV2.snapshotsByNoteId,
            normalizedNotes
          );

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

          const validActive = normalizedNotes.some((n) => n.id === savedV2.activeNoteId);
          const fallbackNote =
            normalizedNotes.find((n) => !n.trashed) ?? normalizedNotes[0];
          const savedVaultLock =
            savedV2.vaultLock &&
            typeof savedV2.vaultLock.passwordHash === "string" &&
            typeof savedV2.vaultLock.salt === "string"
              ? savedV2.vaultLock
              : null;

          this.state = {
            ...this.state,
            folders: normalizedFolders,
            notes: normalizedNotes,
            activeNoteId: validActive ? savedV2.activeNoteId : fallbackNote?.id ?? "",
            editorMode: savedV2.editorMode === "markdown" ? "markdown" : "rich",
            sidebarCollapsed: Boolean(savedV2.sidebarCollapsed),
            sidebarViewMode: isValidSidebarViewMode(savedV2.sidebarViewMode)
              ? savedV2.sidebarViewMode
              : "tree",
            showOutline: Boolean(savedV2.showOutline),
            sortBy: isValidSortBy(savedV2.sortBy) ? savedV2.sortBy : "updatedAt",
            pageWidth: isValidPageWidth(savedV2.pageWidth) ? savedV2.pageWidth : "standard",
            focusMode: false,
            vaultLock: savedVaultLock,
            unlockedNoteIds: [],
            snapshotsByNoteId: normalizedSnapshots,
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

            this.state = {
              ...this.state,
              folders: migratedFolders,
              notes: migratedNotes,
              activeNoteId: validActive ? migrated.activeNoteId : fallbackNote?.id ?? "",
              sidebarViewMode: "tree",
              sortBy: "updatedAt",
              pageWidth: "standard",
              focusMode: false,
              vaultLock: null,
              unlockedNoteIds: [],
              snapshotsByNoteId: migratedSnapshots,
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

    const normalizedFolders = normalizeFolders(savedV2.folders);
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

      return {
        ...n,
        folderId: validFolderIds.has(n.folderId) ? n.folderId : fallbackFolderId,
        tags: Array.isArray(n.tags) ? uniqueTags(n.tags.map(String)) : [],
        isPrivate,
        encryptedContent,
        content,
      };
    });

    const currentActiveStillExists = normalizedNotes.some(
      (n) => n.id === this.state.activeNoteId
    );
    const fallbackNote =
      normalizedNotes.find((n) => !n.trashed) ?? normalizedNotes[0];
    const nextActiveNoteId = currentActiveStillExists
      ? this.state.activeNoteId
      : fallbackNote?.id ?? "";

    const nextActiveFolderId =
      this.state.activeFolderId && validFolderIds.has(this.state.activeFolderId)
        ? this.state.activeFolderId
        : null;

    const nextSnapshots = savedV2.snapshotsByNoteId
      ? normalizeSnapshotsMap(savedV2.snapshotsByNoteId, normalizedNotes)
      : normalizeSnapshotsMap(this.state.snapshotsByNoteId, normalizedNotes);

    this.state = {
      ...this.state,
      folders: normalizedFolders,
      notes: normalizedNotes,
      activeNoteId: nextActiveNoteId,
      activeFolderId: nextActiveFolderId,
      vaultLock: nextVaultLock,
      unlockedNoteIds: nextUnlockedNoteIds,
      snapshotsByNoteId: nextSnapshots,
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

      this.setState({
        ...this.state,
        notes,
        unlockedNoteIds,
        snapshotsByNoteId: nextSnapshots,
      });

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
    const pathIds = new Set(this.getFolderPath(folderId).map((f) => f.id));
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

    this.setState(
      {
        ...this.state,
        folders,
        activeNoteId: id,
        quickFilter: nextQuickFilter,
      },
      { persist: true }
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
    this.setState({ ...this.state, editorMode: mode }, { persist: true });
  }

  toggleSidebar(): void {
    this.setState(
      { ...this.state, sidebarCollapsed: !this.state.sidebarCollapsed },
      { persist: true }
    );
  }

  setSidebarViewMode(mode: SidebarViewMode): void {
    if (this.state.sidebarViewMode === mode) return;
    this.setState({ ...this.state, sidebarViewMode: mode }, { persist: true });
  }

  toggleOutline(): void {
    this.setState(
      { ...this.state, showOutline: !this.state.showOutline },
      { persist: true }
    );
  }

  setSortBy(sortBy: NoteSortBy): void {
    if (this.state.sortBy === sortBy) return;
    this.setState({ ...this.state, sortBy }, { persist: true });
  }

  setPageWidth(width: PageWidthMode): void {
    if (this.state.pageWidth === width) return;
    this.setState({ ...this.state, pageWidth: width }, { persist: true });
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
    this.setState({ ...this.state, folders }, { persist: true });
  }

  getFolderPath(folderId: string): FolderRecord[] {
    const byId = new Map(this.state.folders.map((f) => [f.id, f]));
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

  getFolderPathLabel(folderId: string): string {
    const path = this.getFolderPath(folderId);
    if (path.length === 0) {
      return this.getFolderName(folderId);
    }
    return path.map((f) => f.name).join(" / ");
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

    this.setState({ ...this.state, folders }, { persist: true });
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
      { persist: true }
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

  deleteFolder(folderId: string): void {
    const target = this.state.folders.find((f) => f.id === folderId);
    if (!target) return;

    const targetParentId = target.parentId ?? null;
    const remainingFolders = this.state.folders
      .filter((f) => f.id !== folderId)
      .map((f) =>
        f.parentId === folderId ? { ...f, parentId: targetParentId } : f
      );

    if (remainingFolders.length === 0) {
      if (this.state.notes.length > 0) return;
      this.setState(
        {
          ...this.state,
          folders: [],
          activeFolderId: null,
        },
        { persist: true }
      );
      return;
    }

    const fallbackFolderId =
      targetParentId && remainingFolders.some((f) => f.id === targetParentId)
        ? targetParentId
        : remainingFolders[0].id;

    const reassignedIds: string[] = [];
    const notes = this.state.notes.map((n) => {
      if (n.folderId === folderId) {
        reassignedIds.push(n.id);
        return { ...n, folderId: fallbackFolderId };
      }
      return n;
    });

    this.setState(
      {
        ...this.state,
        folders: remainingFolders,
        notes,
        activeFolderId:
          this.state.activeFolderId === folderId ? targetParentId : this.state.activeFolderId,
      },
      { persist: true }
    );

    for (const id of reassignedIds) {
      const note = notes.find((n) => n.id === id);
      if (note) void this.syncSearchIndex(note);
    }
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

    this.setState({ ...this.state, folders, notes }, { persist: true });
    void this.syncSearchIndex(updated);
  }

  createNote(opts?: {
    folderId?: string;
    folderName?: string;
    title?: string;
    content?: string;
    tags?: string[];
    isPrivate?: boolean;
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
    const note: NoteRecord = {
      id: `note-${now}-${Math.random().toString(36).slice(2, 6)}`,
      folderId: targetFolderId,
      title: opts?.title?.trim() || nt("common.untitledNote"),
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

    this.setState(
      {
        ...this.state,
        folders,
        notes: [note, ...this.state.notes],
        activeNoteId: note.id,
        quickFilter: nextQuickFilter,
        unlockedNoteIds: isPrivate
          ? [...this.state.unlockedNoteIds, note.id]
          : this.state.unlockedNoteIds,
      },
      { persist: !shouldEncryptAsync }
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

    // Auto-throttled snapshot for non-private, non-trashed notes when title or content changes
    let nextSnapshots = this.state.snapshotsByNoteId;
    if (
      !updated.isPrivate &&
      !updated.trashed &&
      (prev.title !== updated.title || prev.content !== updated.content)
    ) {
      const lastAt = this.lastAutoSnapshotAt.get(noteId) ?? 0;
      if (now - lastAt >= AUTO_SNAPSHOT_INTERVAL_MS) {
        this.lastAutoSnapshotAt.set(noteId, now);
        const snapSource = lastAt === 0 && prev.content.trim().length > 0 ? prev : updated;
        const existing = nextSnapshots[noteId] ?? [];
        const latest = existing[0];
        const isDuplicate =
          latest &&
          latest.title === snapSource.title &&
          latest.content === snapSource.content;
        if (!isDuplicate && (snapSource.content.trim().length > 0 || snapSource.title.trim().length > 0)) {
          const autoSnap: NoteSnapshot = {
            id: `snap-${now}-${Math.random().toString(36).slice(2, 6)}`,
            createdAt: now,
            label: nt("snapshot.auto"),
            title: snapSource.title,
            content: snapSource.content,
          };
          nextSnapshots = {
            ...nextSnapshots,
            [noteId]: [autoSnap, ...existing].slice(0, MAX_SNAPSHOTS_PER_NOTE),
          };
        }
      }
    }

    const needsReencrypt =
      Boolean(updated.isPrivate) &&
      Boolean(this.sessionPassword && this.state.vaultLock?.salt) &&
      (patch.content !== undefined || !updated.encryptedContent);

    this.setState(
      { ...this.state, notes, snapshotsByNoteId: nextSnapshots },
      { persist: !needsReencrypt }
    );

    if (needsReencrypt) {
      void this.scheduleNoteEncryption(noteId, updated.content);
    }

    void this.syncSearchIndex(updated);
    return updated;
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
      { persist: true }
    );
    return snapshot;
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

    let nextActiveId = this.state.activeNoteId;
    if (nextActiveId === noteId && this.state.quickFilter !== "trash") {
      const fallback = notes.find((n) => !n.trashed);
      nextActiveId = fallback?.id ?? "";
    }

    this.setState(
      {
        ...this.state,
        notes,
        activeNoteId: nextActiveId,
        unlockedNoteIds: this.state.unlockedNoteIds.filter((id) => id !== noteId),
      },
      { persist: true }
    );
    void this.syncSearchIndex(updated);
  }

  restoreNote(noteId: string): void {
    const idx = this.state.notes.findIndex((n) => n.id === noteId);
    if (idx < 0) return;

    const updated: NoteRecord = {
      ...this.state.notes[idx],
      trashed: false,
      updatedAt: Date.now(),
    };
    const notes = [...this.state.notes];
    notes[idx] = updated;

    this.setState(
      {
        ...this.state,
        notes,
        activeNoteId: noteId,
        quickFilter: this.state.quickFilter === "trash" ? "all" : this.state.quickFilter,
      },
      { persist: true }
    );
    void this.syncSearchIndex(updated);
  }

  deleteNotePermanently(noteId: string): void {
    const exists = this.state.notes.some((n) => n.id === noteId);
    if (!exists) return;

    const notes = this.state.notes.filter((n) => n.id !== noteId);
    let nextActiveId = this.state.activeNoteId;
    if (nextActiveId === noteId) {
      const fallback =
        this.state.quickFilter === "trash"
          ? notes.find((n) => n.trashed) ?? notes.find((n) => !n.trashed)
          : notes.find((n) => !n.trashed);
      nextActiveId = fallback?.id ?? notes[0]?.id ?? "";
    }

    let nextSnapshots = this.state.snapshotsByNoteId;
    if (nextSnapshots[noteId]) {
      nextSnapshots = { ...nextSnapshots };
      delete nextSnapshots[noteId];
    }
    this.lastAutoSnapshotAt.delete(noteId);

    this.setState(
      {
        ...this.state,
        notes,
        activeNoteId: nextActiveId,
        unlockedNoteIds: this.state.unlockedNoteIds.filter((id) => id !== noteId),
        snapshotsByNoteId: nextSnapshots,
      },
      { persist: true }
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
    const nextActiveId = trashedSet.has(this.state.activeNoteId)
      ? notes.find((n) => !n.trashed)?.id ?? ""
      : this.state.activeNoteId;

    const nextSnapshots = { ...this.state.snapshotsByNoteId };
    for (const id of trashedIds) {
      delete nextSnapshots[id];
      this.lastAutoSnapshotAt.delete(id);
    }

    this.setState(
      {
        ...this.state,
        notes,
        activeNoteId: nextActiveId,
        unlockedNoteIds: this.state.unlockedNoteIds.filter((id) => !trashedSet.has(id)),
        snapshotsByNoteId: nextSnapshots,
      },
      { persist: true }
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
    const active = this.state.notes.find((n) => n.id === this.state.activeNoteId);
    if (active) return active;
    return this.state.notes.find((n) => !n.trashed) ?? this.state.notes[0];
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
