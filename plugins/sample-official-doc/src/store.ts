import type { Disposable, HostContext, LocaleCode } from "@uoffice/plugin-sdk";
import { getDocKindLabel, ot, setOfficialDocLocale } from "./i18n";
import {
  countBodyCharacters,
  createDefaultDocMeta,
  normalizeDocKind,
  resolveOfficialFormatStyle,
  type DraftIndexEntry,
  type DraftReferenceItem,
  type OfficialDisclosure,
  type OfficialDocKind,
  type OfficialDocMeta,
  type OfficialDraft,
  type OfficialUrgency,
  type ProofreadIssue,
  type ProofreadIssueField,
  type SaveStatus,
  type TextRange,
} from "./types";

const INDEX_KV_KEY = "official-doc.index.v3";
const DRAFT_KV_PREFIX = "official-doc.draft.v3:";
const LEGACY_V1_KV_KEY = "official-doc.state.v1";

const SAVE_DEBOUNCE_MS = 300;
const HISTORY_DEBOUNCE_MS = 500;
const CONTEXT_THROTTLE_MS = 400;
const MAX_HISTORY_STEPS = 100;
const MAX_DRAFT_REFERENCE_CHARS = 12_000;

const VALID_URGENCIES = new Set<OfficialUrgency>([
  "",
  "加急",
  "特急",
  "特提",
  "平急",
]);
const VALID_DISCLOSURES = new Set<OfficialDisclosure>([
  "",
  "主动公开",
  "依申请公开",
  "不予公开",
]);

interface StoredIndexV3 {
  version: 3;
  activeDraftId: string | null;
  privacyAcknowledged: boolean;
  items: DraftIndexEntry[];
}

interface LegacyV1Doc {
  id?: string;
  type?: string;
  docNo?: string;
  header?: string;
  title?: string;
  recipient?: string;
  paragraphs?: string[];
  signer?: string;
  date?: string;
}

interface LegacyV1State {
  docs?: LegacyV1Doc[];
  activeDocId?: string;
}

interface HistorySnapshot {
  kind: OfficialDocKind;
  title: string;
  text: string;
  meta: OfficialDocMeta;
  aiIssues: ProofreadIssue[];
}

export interface OfficialDocState {
  index: DraftIndexEntry[];
  activeDraft: OfficialDraft | null;
  activeDraftId: string | null;
  saveStatus: SaveStatus;
  privacyAcknowledged: boolean;
  canUndo: boolean;
  canRedo: boolean;
  initialized: boolean;
  lastError: string | null;
}

type DraftPatch = Partial<
  Pick<OfficialDraft, "title" | "text" | "kind" | "meta" | "aiIssues">
>;

function draftKvKey(id: string): string {
  return `${DRAFT_KV_PREFIX}${id}`;
}

function searchDocId(id: string): string {
  return `official-doc:${id}`;
}

function generateDraftId(): string {
  const rand =
    typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
      ? crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `doc-${Date.now().toString(36)}-${rand}`;
}

function cloneIssues(issues: ProofreadIssue[]): ProofreadIssue[] {
  return issues.map((item) => ({
    ...item,
    ...(item.evidenceSpans
      ? { evidenceSpans: item.evidenceSpans.map((s) => ({ ...s })) }
      : {}),
  }));
}

function sanitizeReferences(raw: unknown): DraftReferenceItem[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  const result: DraftReferenceItem[] = [];
  let remaining = MAX_DRAFT_REFERENCE_CHARS;

  for (let i = 0; i < raw.length; i++) {
    if (remaining <= 0) break;
    const item = raw[i];
    if (!item || typeof item !== "object") continue;
    const obj = item as Partial<DraftReferenceItem>;
    const rawContent = typeof obj.content === "string" ? obj.content : "";
    if (!rawContent.trim()) continue;
    const content =
      rawContent.length > remaining ? rawContent.slice(0, remaining) : rawContent;
    remaining -= content.length;

    const id =
      typeof obj.id === "string" && obj.id.trim()
        ? obj.id.trim()
        : `ref-${Date.now().toString(36)}-${i}`;
    const name =
      typeof obj.name === "string" && obj.name.trim()
        ? obj.name.trim()
        : `参考材料 ${i + 1}`;
    const source =
      obj.source === "file" || obj.source === "note" || obj.source === "paste"
        ? obj.source
        : undefined;
    const noteId =
      typeof obj.noteId === "string" && obj.noteId.trim()
        ? obj.noteId.trim()
        : undefined;

    result.push({
      id,
      name,
      content,
      charCount: content.length,
      ...(source ? { source } : {}),
      ...(noteId ? { noteId } : {}),
    });
  }
  return result;
}

function cloneReferences(
  refs?: DraftReferenceItem[]
): DraftReferenceItem[] | undefined {
  if (!refs || refs.length === 0) return undefined;
  return refs.map((item) => ({ ...item }));
}

function cloneDraft(draft: OfficialDraft): OfficialDraft {
  const clonedRefs = cloneReferences(draft.references);
  return {
    ...draft,
    meta: {
      ...draft.meta,
      ...(draft.meta.formatStyle
        ? { formatStyle: { ...draft.meta.formatStyle } }
        : {}),
    },
    ignoredFingerprints: [...draft.ignoredFingerprints],
    aiIssues: cloneIssues(draft.aiIssues),
    ...(clonedRefs ? { references: clonedRefs } : {}),
    ...(draft.pinned ? { pinned: true } : {}),
  };
}

function snapshotDraft(draft: OfficialDraft): HistorySnapshot {
  return {
    kind: draft.kind,
    title: draft.title,
    text: draft.text,
    meta: {
      ...draft.meta,
      ...(draft.meta.formatStyle
        ? { formatStyle: { ...draft.meta.formatStyle } }
        : {}),
    },
    aiIssues: cloneIssues(draft.aiIssues),
  };
}

function normalizeDraft(raw: unknown): OfficialDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Partial<OfficialDraft> & { meta?: Partial<OfficialDocMeta> };
  if (typeof obj.id !== "string" || !obj.id.trim()) return null;
  if (typeof obj.text !== "string" && typeof obj.title !== "string") return null;

  const now = Date.now();
  const createdAt =
    typeof obj.createdAt === "number" && Number.isFinite(obj.createdAt)
      ? obj.createdAt
      : now;
  const updatedAt =
    typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt)
      ? obj.updatedAt
      : createdAt;

  const rawUrgency =
    typeof obj.meta?.urgency === "string" ? obj.meta.urgency.trim() : "";
  const urgency: OfficialUrgency = VALID_URGENCIES.has(
    rawUrgency as OfficialUrgency
  )
    ? (rawUrgency as OfficialUrgency)
    : "";
  const rawDisclosure =
    typeof obj.meta?.disclosure === "string" ? obj.meta.disclosure.trim() : "";
  const disclosure: OfficialDisclosure = VALID_DISCLOSURES.has(
    rawDisclosure as OfficialDisclosure
  )
    ? (rawDisclosure as OfficialDisclosure)
    : "";
  const references = sanitizeReferences(obj.references);

  return {
    id: obj.id,
    kind: normalizeDocKind(obj.kind),
    title: typeof obj.title === "string" ? obj.title : "",
    text: typeof obj.text === "string" ? obj.text : "",
    meta: createDefaultDocMeta({
      redHeaderEnabled: Boolean(obj.meta?.redHeaderEnabled),
      layoutPreset:
        obj.meta?.layoutPreset === "formal" ||
        obj.meta?.layoutPreset === "upward" ||
        obj.meta?.layoutPreset === "letter" ||
        obj.meta?.layoutPreset === "minutes" ||
        obj.meta?.layoutPreset === "plain"
          ? obj.meta.layoutPreset
          : undefined,
      header: typeof obj.meta?.header === "string" ? obj.meta.header : "",
      docNo: typeof obj.meta?.docNo === "string" ? obj.meta.docNo : "",
      issuer: typeof obj.meta?.issuer === "string" ? obj.meta.issuer : "",
      recipient: typeof obj.meta?.recipient === "string" ? obj.meta.recipient : "",
      signer: typeof obj.meta?.signer === "string" ? obj.meta.signer : "",
      date: typeof obj.meta?.date === "string" ? obj.meta.date : "",
      footnote: typeof obj.meta?.footnote === "string" ? obj.meta.footnote : "",
      cc: typeof obj.meta?.cc === "string" ? obj.meta.cc : "",
      printInfo: typeof obj.meta?.printInfo === "string" ? obj.meta.printInfo : "",
      urgency,
      disclosure,
      formatStyle: obj.meta?.formatStyle
        ? resolveOfficialFormatStyle(obj.meta)
        : undefined,
    }),
    createdAt,
    updatedAt,
    ignoredFingerprints: Array.isArray(obj.ignoredFingerprints)
      ? obj.ignoredFingerprints.filter((x): x is string => typeof x === "string")
      : [],
    aiIssues: Array.isArray(obj.aiIssues)
      ? obj.aiIssues.filter(
          (item): item is ProofreadIssue =>
            Boolean(item) &&
            typeof item === "object" &&
            typeof item.id === "string" &&
            typeof item.from === "string" &&
            typeof item.start === "number" &&
            typeof item.end === "number"
        )
      : [],
    ...(references.length > 0 ? { references } : {}),
    ...(obj.pinned ? { pinned: true } : {}),
  };
}

function normalizeIndexEntry(raw: unknown): DraftIndexEntry | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Partial<DraftIndexEntry>;
  if (typeof obj.id !== "string" || !obj.id.trim()) return null;
  const now = Date.now();
  const referenceCount =
    typeof obj.referenceCount === "number" &&
    Number.isFinite(obj.referenceCount) &&
    obj.referenceCount > 0
      ? Math.floor(obj.referenceCount)
      : 0;
  return {
    id: obj.id,
    kind: normalizeDocKind(obj.kind),
    title: typeof obj.title === "string" ? obj.title : "",
    excerpt: typeof obj.excerpt === "string" ? obj.excerpt : "",
    redHeaderEnabled: Boolean(obj.redHeaderEnabled),
    docNo: typeof obj.docNo === "string" ? obj.docNo : "",
    charCount:
      typeof obj.charCount === "number" && Number.isFinite(obj.charCount)
        ? obj.charCount
        : 0,
    createdAt:
      typeof obj.createdAt === "number" && Number.isFinite(obj.createdAt)
        ? obj.createdAt
        : now,
    updatedAt:
      typeof obj.updatedAt === "number" && Number.isFinite(obj.updatedAt)
        ? obj.updatedAt
        : now,
    pinned: Boolean(obj.pinned),
    referenceCount,
  };
}

function buildIndexEntry(draft: OfficialDraft): DraftIndexEntry {
  const compact = draft.text.replace(/\s+/g, " ").trim();
  return {
    id: draft.id,
    kind: draft.kind,
    title: draft.title,
    excerpt: compact.slice(0, 96),
    redHeaderEnabled: draft.meta.redHeaderEnabled,
    docNo: draft.meta.docNo,
    charCount: countBodyCharacters(draft.text),
    createdAt: draft.createdAt,
    updatedAt: draft.updatedAt,
    pinned: Boolean(draft.pinned),
    referenceCount: draft.references?.length ?? 0,
  };
}

function sortIndex(items: DraftIndexEntry[]): DraftIndexEntry[] {
  return [...items].sort((a, b) => {
    const aPinned = Boolean(a.pinned);
    const bPinned = Boolean(b.pinned);
    if (aPinned !== bPinned) return aPinned ? -1 : 1;
    return b.updatedAt - a.updatedAt;
  });
}

function upsertIndexItem(
  items: DraftIndexEntry[],
  entry: DraftIndexEntry
): DraftIndexEntry[] {
  const filtered = items.filter((item) => item.id !== entry.id);
  filtered.unshift(entry);
  return sortIndex(filtered);
}

function adjustIssuesForEdit(
  issues: ProofreadIssue[],
  field: ProofreadIssueField,
  editStart: number,
  editEnd: number,
  replacementLength: number,
  removeIssueId?: string
): ProofreadIssue[] {
  const delta = replacementLength - (editEnd - editStart);
  const next: ProofreadIssue[] = [];
  for (const issue of issues) {
    if (removeIssueId && issue.id === removeIssueId) {
      continue;
    }
    if (issue.field !== field) {
      next.push(cloneIssues([issue])[0]);
      continue;
    }
    if (
      issue.kind === "consistency" &&
      Array.isArray(issue.evidenceSpans) &&
      issue.evidenceSpans.length > 0
    ) {
      let stale = false;
      const mappedSpans = issue.evidenceSpans.map((span) => {
        if (span.end <= editStart) return { ...span };
        if (span.start >= editEnd) {
          return {
            ...span,
            start: span.start + delta,
            end: span.end + delta,
          };
        }
        stale = true;
        return span;
      });
      if (!stale) {
        next.push({
          ...issue,
          start: mappedSpans[0].start,
          end: mappedSpans[0].end,
          evidenceSpans: mappedSpans,
        });
      }
      continue;
    }
    if (issue.end <= editStart) {
      next.push({ ...issue });
    } else if (issue.start >= editEnd) {
      next.push({
        ...issue,
        start: issue.start + delta,
        end: issue.end + delta,
      });
    }
    // Overlapping issues become stale and are dropped
  }
  return next;
}

function getFieldText(draft: OfficialDraft, field: ProofreadIssueField): string {
  switch (field) {
    case "body":
      return draft.text;
    case "title":
      return draft.title;
    case "docNo":
      return draft.meta.docNo;
    case "header":
      return draft.meta.header;
    case "date":
      return draft.meta.date;
  }
}

function findExactMatchRange(
  source: string,
  start: number,
  end: number,
  expected: string
): TextRange | null {
  if (
    start >= 0 &&
    end >= start &&
    end <= source.length &&
    source.slice(start, end) === expected
  ) {
    return { start, end };
  }
  if (!expected) return null;
  const firstIdx = source.indexOf(expected);
  if (firstIdx === -1) return null;
  // Relocate only when the snippet is unique to avoid replacing the wrong spot
  const secondIdx = source.indexOf(expected, firstIdx + 1);
  if (secondIdx !== -1) return null;
  return { start: firstIdx, end: firstIdx + expected.length };
}

function snapshotsEqual(a: HistorySnapshot, b: HistorySnapshot): boolean {
  return (
    a.kind === b.kind &&
    a.title === b.title &&
    a.text === b.text &&
    a.meta.redHeaderEnabled === b.meta.redHeaderEnabled &&
    a.meta.layoutPreset === b.meta.layoutPreset &&
    a.meta.header === b.meta.header &&
    a.meta.docNo === b.meta.docNo &&
    (a.meta.issuer ?? "") === (b.meta.issuer ?? "") &&
    a.meta.recipient === b.meta.recipient &&
    a.meta.signer === b.meta.signer &&
    a.meta.date === b.meta.date &&
    (a.meta.footnote ?? "") === (b.meta.footnote ?? "") &&
    (a.meta.cc ?? "") === (b.meta.cc ?? "") &&
    (a.meta.printInfo ?? "") === (b.meta.printInfo ?? "") &&
    (a.meta.urgency ?? "") === (b.meta.urgency ?? "") &&
    (a.meta.disclosure ?? "") === (b.meta.disclosure ?? "") &&
    a.aiIssues.length === b.aiIssues.length &&
    a.aiIssues.every((item, idx) => {
      const other = b.aiIssues[idx];
      return (
        item.id === other.id &&
        item.start === other.start &&
        item.end === other.end &&
        item.to === other.to &&
        item.from === other.from
      );
    })
  );
}

function computeStringEditRange(
  prev: string,
  next: string
): { editStart: number; editEnd: number; replacementLength: number } | null {
  if (prev === next) return null;
  const minLen = Math.min(prev.length, next.length);
  let prefix = 0;
  while (prefix < minLen && prev.charCodeAt(prefix) === next.charCodeAt(prefix)) {
    prefix += 1;
  }
  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    prev.charCodeAt(prev.length - 1 - suffix) ===
      next.charCodeAt(next.length - 1 - suffix)
  ) {
    suffix += 1;
  }
  const editStart = prefix;
  const editEnd = prev.length - suffix;
  const replacementLength = next.length - prefix - suffix;
  return { editStart, editEnd, replacementLength };
}

function realignAiIssuesForPatch(
  prev: OfficialDraft,
  next: OfficialDraft
): ProofreadIssue[] {
  if (prev.aiIssues.length === 0) return [];
  let issues = cloneIssues(prev.aiIssues);
  const fieldPairs: Array<[ProofreadIssueField, string, string]> = [
    ["body", prev.text, next.text],
    ["title", prev.title, next.title],
    ["docNo", prev.meta.docNo, next.meta.docNo],
    ["header", prev.meta.header, next.meta.header],
    ["date", prev.meta.date, next.meta.date],
  ];
  for (const [field, oldVal, newVal] of fieldPairs) {
    const diff = computeStringEditRange(oldVal, newVal);
    if (!diff) continue;
    issues = adjustIssuesForEdit(
      issues,
      field,
      diff.editStart,
      diff.editEnd,
      diff.replacementLength
    );
  }
  return issues;
}

class OfficialDocStore {
  private state: OfficialDocState = {
    index: [],
    activeDraft: null,
    activeDraftId: null,
    saveStatus: "saved",
    privacyAcknowledged: false,
    canUndo: false,
    canRedo: false,
    initialized: false,
    lastError: null,
  };

  private listeners = new Set<() => void>();
  private ctx: HostContext | null = null;
  private loadPromise: Promise<void> | null = null;
  private syncDisposable: Disposable | null = null;

  private draftCache = new Map<string, OfficialDraft>();
  private dirtyDraftIds = new Set<string>();
  private dirtyIndex = false;
  private saveVersion = 0;
  private openRequestSeq = 0;
  private pendingOpenProofreadTab = false;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private persistQueue: Promise<void> = Promise.resolve();

  private contextEmitTimer: ReturnType<typeof setTimeout> | null = null;
  private lastContextEmitAt = 0;

  private undoStack: HistorySnapshot[] = [];
  private redoStack: HistorySnapshot[] = [];
  private pendingHistoryBaseline: HistorySnapshot | null = null;
  private historyTimer: ReturnType<typeof setTimeout> | null = null;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): OfficialDocState => this.state;

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  private setState(partial: Partial<OfficialDocState>): void {
    this.state = {
      ...this.state,
      ...partial,
      canUndo:
        this.undoStack.length > 0 || this.pendingHistoryBaseline !== null,
      canRedo: this.redoStack.length > 0,
    };
    this.emit();
  }

  private resetHistory(): void {
    if (this.historyTimer) {
      clearTimeout(this.historyTimer);
      this.historyTimer = null;
    }
    this.undoStack = [];
    this.redoStack = [];
    this.pendingHistoryBaseline = null;
  }

  private commitPendingHistory(): void {
    if (this.historyTimer) {
      clearTimeout(this.historyTimer);
      this.historyTimer = null;
    }
    if (!this.pendingHistoryBaseline) return;
    const baseline = this.pendingHistoryBaseline;
    this.pendingHistoryBaseline = null;
    const current = this.state.activeDraft
      ? snapshotDraft(this.state.activeDraft)
      : null;
    if (current && snapshotsEqual(baseline, current)) return;
    this.pushUndoSnapshot(baseline);
  }

  private pushUndoSnapshot(snapshot: HistorySnapshot): void {
    const top = this.undoStack[this.undoStack.length - 1];
    if (top && snapshotsEqual(top, snapshot)) return;
    this.undoStack.push(snapshot);
    if (this.undoStack.length > MAX_HISTORY_STEPS) {
      this.undoStack.shift();
    }
  }

  private recordHistoryBeforeEdit(
    prevDraft: OfficialDraft,
    immediate: boolean
  ): void {
    if (immediate) {
      this.commitPendingHistory();
      this.pushUndoSnapshot(snapshotDraft(prevDraft));
      this.redoStack = [];
      return;
    }
    if (!this.pendingHistoryBaseline) {
      this.pendingHistoryBaseline = snapshotDraft(prevDraft);
    }
    this.redoStack = [];
    if (this.historyTimer) {
      clearTimeout(this.historyTimer);
    }
    this.historyTimer = setTimeout(() => {
      this.commitPendingHistory();
      this.setState({});
    }, HISTORY_DEBOUNCE_MS);
  }

  private scheduleContextEmit(): void {
    if (!this.ctx) return;
    const emitNow = () => {
      if (this.contextEmitTimer) {
        clearTimeout(this.contextEmitTimer);
        this.contextEmitTimer = null;
      }
      if (!this.ctx) return;
      this.lastContextEmitAt = Date.now();
      try {
        this.ctx.events.emit("context:changed", { pluginId: this.ctx.pluginId });
      } catch {
        // Ignore host event bus errors
      }
    };

    const elapsed = Date.now() - this.lastContextEmitAt;
    if (elapsed >= CONTEXT_THROTTLE_MS && !this.contextEmitTimer) {
      emitNow();
    } else if (!this.contextEmitTimer) {
      this.contextEmitTimer = setTimeout(
        emitNow,
        Math.max(10, CONTEXT_THROTTLE_MS - elapsed)
      );
    }
  }

  private async upsertSearchDoc(ctx: HostContext, draft: OfficialDraft): Promise<void> {
    try {
      const content = [
        draft.meta.header,
        draft.meta.docNo,
        draft.meta.recipient,
        draft.text,
        draft.meta.signer,
        draft.meta.date,
      ]
        .filter(Boolean)
        .join("\n");
      const tags = ["official-doc", draft.kind];
      if (draft.meta.redHeaderEnabled) tags.push("red-header");
      await ctx.storage.search.upsertDocument({
        docId: searchDocId(draft.id),
        title: draft.title || draft.meta.docNo || getDocKindLabel(draft.kind),
        content,
        tags,
        updatedAt: draft.updatedAt,
      });
    } catch {
      // Search index sync must never block editing
    }
  }

  private async removeSearchDoc(ctx: HostContext, id: string): Promise<void> {
    try {
      await ctx.storage.search.removeDocument(searchDocId(id));
    } catch {
      // Ignore search index cleanup failures
    }
  }

  private scheduleSave(draftId?: string, immediate = false): void {
    if (draftId) {
      this.dirtyDraftIds.add(draftId);
    }
    this.dirtyIndex = true;
    this.saveVersion += 1;

    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }

    if (immediate) {
      void this.flush();
      return;
    }

    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.flush();
    }, SAVE_DEBOUNCE_MS);
  }

  private buildStoredIndex(): StoredIndexV3 {
    return {
      version: 3,
      activeDraftId: this.state.activeDraftId,
      privacyAcknowledged: this.state.privacyAcknowledged,
      items: this.state.index,
    };
  }

  async flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
    }
    const ctx = this.ctx;
    if (!ctx) return;
    if (!this.dirtyIndex && this.dirtyDraftIds.size === 0) {
      await this.persistQueue;
      return;
    }

    const versionAtFlush = this.saveVersion;
    const draftSnapshots: OfficialDraft[] = [];
    for (const id of this.dirtyDraftIds) {
      const cached = this.draftCache.get(id);
      if (cached) {
        draftSnapshots.push(cloneDraft(cached));
      }
    }
    const shouldWriteIndex = this.dirtyIndex;
    const indexSnapshot = shouldWriteIndex ? this.buildStoredIndex() : null;

    this.dirtyDraftIds.clear();
    this.dirtyIndex = false;

    this.persistQueue = this.persistQueue.then(async () => {
      try {
        for (const draft of draftSnapshots) {
          await ctx.storage.kv.set(draftKvKey(draft.id), draft);
          void this.upsertSearchDoc(ctx, draft);
        }
        if (indexSnapshot) {
          await ctx.storage.kv.set(INDEX_KV_KEY, indexSnapshot);
        }
        if (this.saveVersion === versionAtFlush && this.ctx === ctx) {
          this.setState({ saveStatus: "saved", lastError: null });
        }
      } catch (err) {
        // Restore failed dirty entries so a subsequent flush can retry
        for (const draft of draftSnapshots) {
          if (this.draftCache.has(draft.id)) {
            this.dirtyDraftIds.add(draft.id);
          }
        }
        if (shouldWriteIndex) {
          this.dirtyIndex = true;
        }
        const message =
          err instanceof Error ? err.message : ot("error.unknown");
        if (this.ctx === ctx) {
          this.setState({
            saveStatus: "error",
            lastError: ot("error.saveFailed", { message }),
          });
        }
      }
    });

    await this.persistQueue;
  }

  private async loadDraftFromStorage(id: string): Promise<OfficialDraft | null> {
    const cached = this.draftCache.get(id);
    if (cached) return cached;
    if (!this.ctx) return null;
    try {
      const raw = await this.ctx.storage.kv.get<unknown>(draftKvKey(id));
      const normalized = normalizeDraft(raw);
      if (!normalized) return null;
      this.draftCache.set(normalized.id, normalized);
      return normalized;
    } catch {
      return null;
    }
  }

  private async migrateFromLegacyV1(
    ctx: HostContext,
    legacy: LegacyV1State
  ): Promise<{
    index: DraftIndexEntry[];
    activeDraft: OfficialDraft | null;
    activeDraftId: string | null;
  }> {
    const rawDocs = Array.isArray(legacy.docs) ? legacy.docs : [];
    const seenIds = new Set<string>();
    const migratedDrafts: OfficialDraft[] = [];
    const now = Date.now();

    rawDocs.forEach((raw, idx) => {
      if (!raw || typeof raw !== "object") return;
      const hasContent =
        (typeof raw.title === "string" && raw.title.trim().length > 0) ||
        (Array.isArray(raw.paragraphs) && raw.paragraphs.length > 0);
      if (!hasContent) return;

      let id =
        typeof raw.id === "string" && raw.id.trim()
          ? raw.id.trim()
          : `migrated-${idx + 1}`;
      if (seenIds.has(id)) {
        id = `${id}-${generateDraftId()}`;
      }
      seenIds.add(id);

      const header = typeof raw.header === "string" ? raw.header : "";
      const text = Array.isArray(raw.paragraphs)
        ? raw.paragraphs.map((p) => String(p ?? "")).join("\n")
        : "";
      const ts = now - idx * 1000;

      const draft: OfficialDraft = {
        id,
        kind: normalizeDocKind(raw.type),
        title: typeof raw.title === "string" ? raw.title : "",
        text,
        meta: createDefaultDocMeta({
          redHeaderEnabled: header.trim().length > 0,
          header,
          docNo: typeof raw.docNo === "string" ? raw.docNo : "",
          recipient: typeof raw.recipient === "string" ? raw.recipient : "",
          signer: typeof raw.signer === "string" ? raw.signer : "",
          date: typeof raw.date === "string" ? raw.date : "",
        }),
        createdAt: ts,
        updatedAt: ts,
        ignoredFingerprints: [],
        aiIssues: [],
      };
      migratedDrafts.push(draft);
    });

    if (migratedDrafts.length === 0) {
      return { index: [], activeDraft: null, activeDraftId: null };
    }

    const index = sortIndex(migratedDrafts.map(buildIndexEntry));
    const activeDraft =
      migratedDrafts.find((d) => d.id === legacy.activeDocId) ??
      migratedDrafts[0];
    const activeDraftId = activeDraft.id;

    for (const draft of migratedDrafts) {
      this.draftCache.set(draft.id, draft);
      await ctx.storage.kv.set(draftKvKey(draft.id), draft);
      void this.upsertSearchDoc(ctx, draft);
    }

    const storedIndex: StoredIndexV3 = {
      version: 3,
      activeDraftId,
      privacyAcknowledged: false,
      items: index,
    };
    await ctx.storage.kv.set(INDEX_KV_KEY, storedIndex);

    return { index, activeDraft, activeDraftId };
  }

  private bindSyncListener(ctx: HostContext): void {
    if (this.ctx === ctx && this.syncDisposable) return;
    this.syncDisposable?.dispose();
    this.syncDisposable = ctx.events.on("sync:completed", (payload) => {
      const data = payload as
        | { changedPluginIds?: string[]; localChanged?: boolean }
        | null
        | undefined;
      const shouldReload =
        data?.changedPluginIds?.includes("com.uoffice.official-doc") ||
        Boolean(data?.localChanged && !data?.changedPluginIds);
      if (shouldReload) {
        void this.reloadFromStorage();
      }
    });
  }

  async reloadFromStorage(): Promise<void> {
    if (!this.ctx) return;
    if (this.loadPromise) {
      await this.loadPromise;
    }
    const ctx = this.ctx;
    if (!ctx) return;

    await this.persistQueue;
    if (this.ctx !== ctx) return;

    try {
      const savedIndex =
        await ctx.storage.kv.get<Partial<StoredIndexV3>>(INDEX_KV_KEY);
      if (this.ctx !== ctx) return;
      if (
        !savedIndex ||
        savedIndex.version !== 3 ||
        !Array.isArray(savedIndex.items)
      ) {
        return;
      }

      const items = sortIndex(
        savedIndex.items
          .map(normalizeIndexEntry)
          .filter((x): x is DraftIndexEntry => x !== null)
      );
      const privacyAcknowledged = Boolean(savedIndex.privacyAcknowledged);

      // Evict stale cached drafts except any currently dirty local edits
      for (const cachedId of Array.from(this.draftCache.keys())) {
        if (!this.dirtyDraftIds.has(cachedId)) {
          this.draftCache.delete(cachedId);
        }
      }

      const prevActiveId = this.state.activeDraftId;
      const targetActiveId =
        prevActiveId && items.some((item) => item.id === prevActiveId)
          ? prevActiveId
          : typeof savedIndex.activeDraftId === "string" &&
              items.some((item) => item.id === savedIndex.activeDraftId)
            ? savedIndex.activeDraftId
            : null;

      let nextActiveDraft: OfficialDraft | null = null;
      let nextActiveDraftId: string | null = null;

      if (targetActiveId) {
        if (
          this.dirtyDraftIds.has(targetActiveId) &&
          this.state.activeDraft?.id === targetActiveId
        ) {
          nextActiveDraft = cloneDraft(this.state.activeDraft);
          nextActiveDraftId = targetActiveId;
        } else {
          const loaded = await this.loadDraftFromStorage(targetActiveId);
          if (this.ctx !== ctx) return;
          if (loaded) {
            const changed =
              !this.state.activeDraft ||
              this.state.activeDraft.id !== loaded.id ||
              this.state.activeDraft.updatedAt !== loaded.updatedAt ||
              this.state.activeDraft.text !== loaded.text ||
              this.state.activeDraft.title !== loaded.title;
            if (changed) {
              this.resetHistory();
            }
            nextActiveDraft = cloneDraft(loaded);
            nextActiveDraftId = loaded.id;
            void this.upsertSearchDoc(ctx, loaded);
          }
        }
      } else {
        this.resetHistory();
      }

      const hasDirty = this.dirtyDraftIds.size > 0 || this.dirtyIndex;
      this.setState({
        index: items,
        activeDraft: nextActiveDraft,
        activeDraftId: nextActiveDraftId,
        privacyAcknowledged,
        saveStatus: hasDirty ? this.state.saveStatus : "saved",
        lastError: null,
      });
      this.scheduleContextEmit();
    } catch {
      // Ignore transient reload error
    }
  }

  async init(ctx: HostContext): Promise<void> {
    this.bindSyncListener(ctx);
    this.ctx = ctx;
    const hostLocale = ctx.ui.getLocale?.();
    if (hostLocale) {
      setOfficialDocLocale(hostLocale);
    }

    if (this.state.initialized) return;
    if (this.loadPromise) return this.loadPromise;

    this.loadPromise = (async () => {
      try {
        const savedIndex =
          await ctx.storage.kv.get<Partial<StoredIndexV3>>(INDEX_KV_KEY);

        if (
          savedIndex &&
          savedIndex.version === 3 &&
          Array.isArray(savedIndex.items)
        ) {
          const items = sortIndex(
            savedIndex.items
              .map(normalizeIndexEntry)
              .filter((x): x is DraftIndexEntry => x !== null)
          );
          const privacyAcknowledged = Boolean(savedIndex.privacyAcknowledged);
          let activeDraft: OfficialDraft | null = null;
          let activeDraftId: string | null = null;
          let lastError: string | null = null;

          if (
            typeof savedIndex.activeDraftId === "string" &&
            items.some((item) => item.id === savedIndex.activeDraftId)
          ) {
            const loaded = await this.loadDraftFromStorage(
              savedIndex.activeDraftId
            );
            if (loaded) {
              activeDraft = cloneDraft(loaded);
              activeDraftId = loaded.id;
            } else {
              lastError = ot("error.draftNotFound");
            }
          }

          this.resetHistory();
          this.setState({
            index: items,
            activeDraft,
            activeDraftId,
            privacyAcknowledged,
            saveStatus: "saved",
            initialized: true,
            lastError,
          });
          if (activeDraft) {
            this.scheduleContextEmit();
          }
          return;
        }

        // First v3 boot: attempt non-destructive migration from legacy v1 KV blob
        const legacy =
          await ctx.storage.kv.get<LegacyV1State>(LEGACY_V1_KV_KEY);
        if (legacy && Array.isArray(legacy.docs) && legacy.docs.length > 0) {
          const migrated = await this.migrateFromLegacyV1(ctx, legacy);
          this.resetHistory();
          this.setState({
            index: migrated.index,
            activeDraft: migrated.activeDraft
              ? cloneDraft(migrated.activeDraft)
              : null,
            activeDraftId: migrated.activeDraftId,
            privacyAcknowledged: false,
            saveStatus: "saved",
            initialized: true,
            lastError: null,
          });
          if (migrated.activeDraft) {
            this.scheduleContextEmit();
          }
          return;
        }

        // Fresh install: remain strictly empty (no seeded demo drafts)
        this.resetHistory();
        this.setState({
          index: [],
          activeDraft: null,
          activeDraftId: null,
          privacyAcknowledged: false,
          saveStatus: "saved",
          initialized: true,
          lastError: null,
        });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : ot("error.unknown");
        this.resetHistory();
        this.setState({
          index: [],
          activeDraft: null,
          activeDraftId: null,
          saveStatus: "error",
          initialized: true,
          lastError: ot("error.loadFailed", { message }),
        });
      } finally {
        this.loadPromise = null;
      }
    })();

    return this.loadPromise;
  }

  async dispose(): Promise<void> {
    this.syncDisposable?.dispose();
    this.syncDisposable = null;
    if (this.contextEmitTimer) {
      clearTimeout(this.contextEmitTimer);
      this.contextEmitTimer = null;
    }
    this.commitPendingHistory();
    await this.flush();
    this.resetHistory();
    this.draftCache.clear();
    this.dirtyDraftIds.clear();
    this.dirtyIndex = false;
    this.loadPromise = null;
    this.ctx = null;
    this.state = {
      index: [],
      activeDraft: null,
      activeDraftId: null,
      saveStatus: "saved",
      privacyAcknowledged: false,
      canUndo: false,
      canRedo: false,
      initialized: false,
      lastError: null,
    };
  }

  getActiveDraft(): OfficialDraft | null {
    return this.state.activeDraft ? cloneDraft(this.state.activeDraft) : null;
  }

  getAllDraftSummaries(): DraftIndexEntry[] {
    return this.state.index.map((entry) => ({ ...entry }));
  }

  requestOpenProofreadTab(): void {
    this.pendingOpenProofreadTab = true;
  }

  consumeOpenProofreadTab(): boolean {
    if (!this.pendingOpenProofreadTab) return false;
    this.pendingOpenProofreadTab = false;
    return true;
  }

  async openDraft(id: string | null): Promise<OfficialDraft | null> {
    const reqSeq = ++this.openRequestSeq;
    if (id === null) {
      if (this.state.activeDraftId === null && this.state.activeDraft === null) {
        return null;
      }
      await this.flush();
      if (reqSeq !== this.openRequestSeq) return null;
      this.resetHistory();
      this.setState({
        activeDraft: null,
        activeDraftId: null,
        saveStatus: "saving",
        lastError: null,
      });
      this.scheduleSave(undefined, true);
      this.scheduleContextEmit();
      return null;
    }

    if (id === this.state.activeDraftId && this.state.activeDraft) {
      return cloneDraft(this.state.activeDraft);
    }

    await this.flush();
    if (reqSeq !== this.openRequestSeq) return null;
    const loaded = await this.loadDraftFromStorage(id);
    if (reqSeq !== this.openRequestSeq) return null;
    if (!loaded) {
      this.setState({ lastError: ot("error.draftNotFound") });
      return null;
    }

    this.resetHistory();
    const cloned = cloneDraft(loaded);
    const nextIndex = upsertIndexItem(this.state.index, buildIndexEntry(cloned));
    this.setState({
      index: nextIndex,
      activeDraft: cloned,
      activeDraftId: cloned.id,
      saveStatus: "saving",
      lastError: null,
    });
    this.scheduleSave(undefined, true);
    this.scheduleContextEmit();
    return cloneDraft(cloned);
  }

  createDraft(input?: {
    title?: string;
    text?: string;
    kind?: OfficialDocKind;
    meta?: Partial<OfficialDocMeta>;
    references?: DraftReferenceItem[];
    open?: boolean;
  }): OfficialDraft {
    if (input?.open !== false) {
      this.openRequestSeq += 1;
    }
    const now = Date.now();
    const kind = input?.kind ? normalizeDocKind(input.kind) : "通知";
    const meta = createDefaultDocMeta(input?.meta);
    const references = sanitizeReferences(input?.references);
    const draft: OfficialDraft = {
      id: generateDraftId(),
      kind,
      title: typeof input?.title === "string" ? input.title : "",
      text: typeof input?.text === "string" ? input.text : "",
      meta,
      createdAt: now,
      updatedAt: now,
      ignoredFingerprints: [],
      aiIssues: [],
      ...(references.length > 0 ? { references } : {}),
    };

    const cached = cloneDraft(draft);
    this.draftCache.set(draft.id, cached);
    const nextIndex = upsertIndexItem(this.state.index, buildIndexEntry(cached));
    const shouldOpen = input?.open !== false;

    if (shouldOpen) {
      this.resetHistory();
      this.setState({
        index: nextIndex,
        activeDraft: cloneDraft(cached),
        activeDraftId: cached.id,
        saveStatus: "saving",
        lastError: null,
      });
      this.scheduleContextEmit();
    } else {
      this.setState({
        index: nextIndex,
        saveStatus: "saving",
        lastError: null,
      });
    }

    this.scheduleSave(draft.id, true);
    return cloneDraft(cached);
  }

  async duplicateDraft(
    id: string,
    suffix?: string
  ): Promise<OfficialDraft | null> {
    const source = await this.loadDraftFromStorage(id);
    if (!source) return null;

    const now = Date.now();
    const copySuffix = suffix ?? ot("home.copySuffix");
    const clonedRefs = cloneReferences(source.references);
    const duplicated: OfficialDraft = {
      id: generateDraftId(),
      kind: source.kind,
      title: source.title ? `${source.title}${copySuffix}` : source.title,
      text: source.text,
      meta: {
        ...source.meta,
        ...(source.meta.formatStyle
          ? { formatStyle: { ...source.meta.formatStyle } }
          : {}),
      },
      createdAt: now,
      updatedAt: now,
      ignoredFingerprints: [...source.ignoredFingerprints],
      aiIssues: cloneIssues(source.aiIssues),
      ...(clonedRefs ? { references: clonedRefs } : {}),
    };

    this.draftCache.set(duplicated.id, cloneDraft(duplicated));
    const nextIndex = upsertIndexItem(
      this.state.index,
      buildIndexEntry(duplicated)
    );
    this.setState({ index: nextIndex, saveStatus: "saving", lastError: null });
    this.scheduleSave(duplicated.id, true);
    await this.flush();
    return cloneDraft(duplicated);
  }

  async deleteDraft(id: string): Promise<boolean> {
    if (!this.state.index.some((entry) => entry.id === id)) {
      return false;
    }

    const nextIndex = this.state.index.filter((entry) => entry.id !== id);
    this.draftCache.delete(id);
    this.dirtyDraftIds.delete(id);

    const deletingActive = this.state.activeDraftId === id;
    if (deletingActive) {
      this.resetHistory();
    }

    this.setState({
      index: nextIndex,
      ...(deletingActive ? { activeDraft: null, activeDraftId: null } : {}),
      saveStatus: "saving",
      lastError: null,
    });

    const ctx = this.ctx;
    if (ctx) {
      this.persistQueue = this.persistQueue.then(async () => {
        try {
          await ctx.storage.kv.delete(draftKvKey(id));
        } catch {
          // Ignore single-key delete error after removing from index
        }
        void this.removeSearchDoc(ctx, id);
      });
    }

    this.scheduleSave(undefined, true);
    await this.flush();
    if (deletingActive) {
      this.scheduleContextEmit();
    }
    return true;
  }

  async togglePinDraft(id: string): Promise<boolean> {
    const existingEntry = this.state.index.find((entry) => entry.id === id);
    if (!existingEntry) return false;

    const draft =
      this.state.activeDraftId === id && this.state.activeDraft
        ? cloneDraft(this.state.activeDraft)
        : await this.loadDraftFromStorage(id);

    const nextPinned = draft
      ? !Boolean(draft.pinned)
      : !Boolean(existingEntry.pinned);

    if (draft) {
      const { pinned: _prevPinned, ...rest } = draft;
      const updated: OfficialDraft = {
        ...rest,
        ...(nextPinned ? { pinned: true } : {}),
      };
      this.draftCache.set(updated.id, cloneDraft(updated));
      const nextIndex = upsertIndexItem(this.state.index, buildIndexEntry(updated));
      this.setState({
        index: nextIndex,
        ...(this.state.activeDraftId === id
          ? { activeDraft: cloneDraft(updated) }
          : {}),
        saveStatus: "saving",
        lastError: null,
      });
      this.scheduleSave(updated.id, true);
      await this.flush();
      return nextPinned;
    }

    const updatedEntry: DraftIndexEntry = {
      ...existingEntry,
      pinned: nextPinned,
    };
    const nextIndex = upsertIndexItem(this.state.index, updatedEntry);
    this.setState({
      index: nextIndex,
      saveStatus: "saving",
      lastError: null,
    });
    this.scheduleSave(undefined, true);
    await this.flush();
    return nextPinned;
  }

  setDraftReferences(references: DraftReferenceItem[]): void {
    const draft = this.state.activeDraft;
    if (!draft) return;

    const sanitized = sanitizeReferences(references);
    const { references: _prevRefs, ...rest } = draft;
    const updated: OfficialDraft = {
      ...rest,
      ...(sanitized.length > 0 ? { references: sanitized } : {}),
      updatedAt: Date.now(),
    };

    this.draftCache.set(updated.id, cloneDraft(updated));
    const nextIndex = upsertIndexItem(this.state.index, buildIndexEntry(updated));
    this.setState({
      index: nextIndex,
      activeDraft: cloneDraft(updated),
      saveStatus: "saving",
      lastError: null,
    });
    this.scheduleSave(updated.id, true);
    this.scheduleContextEmit();
  }

  private applyPatchToDraft(draft: OfficialDraft, patch: DraftPatch): OfficialDraft {
    const next: OfficialDraft = {
      ...draft,
      ...(patch.kind !== undefined ? { kind: normalizeDocKind(patch.kind) } : {}),
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.text !== undefined ? { text: patch.text } : {}),
      ...(patch.meta !== undefined
        ? { meta: createDefaultDocMeta({ ...draft.meta, ...patch.meta }) }
        : {}),
      ...(patch.aiIssues !== undefined
        ? { aiIssues: cloneIssues(patch.aiIssues) }
        : {}),
      updatedAt: Date.now(),
    };
    if (patch.aiIssues === undefined && draft.aiIssues.length > 0) {
      next.aiIssues = realignAiIssuesForPatch(draft, next);
    }
    return next;
  }

  updateActiveDraft(
    patch: DraftPatch,
    options?: { immediateHistory?: boolean }
  ): OfficialDraft | null {
    const prev = this.state.activeDraft;
    if (!prev) return null;

    const hasContentChange =
      patch.kind !== undefined ||
      patch.title !== undefined ||
      patch.text !== undefined ||
      patch.meta !== undefined;

    if (hasContentChange) {
      this.recordHistoryBeforeEdit(prev, Boolean(options?.immediateHistory));
    }

    const updated = this.applyPatchToDraft(prev, patch);
    this.draftCache.set(updated.id, cloneDraft(updated));
    const nextIndex = upsertIndexItem(this.state.index, buildIndexEntry(updated));

    this.setState({
      index: nextIndex,
      activeDraft: cloneDraft(updated),
      saveStatus: "saving",
      lastError: null,
    });
    this.scheduleSave(updated.id, Boolean(options?.immediateHistory));
    this.scheduleContextEmit();
    return cloneDraft(updated);
  }

  async updateDraftById(
    id: string,
    patch: DraftPatch,
    options?: { immediateHistory?: boolean }
  ): Promise<OfficialDraft | null> {
    if (id === this.state.activeDraftId && this.state.activeDraft) {
      const updated = this.updateActiveDraft(patch, options);
      await this.flush();
      return updated;
    }

    const existing = await this.loadDraftFromStorage(id);
    if (!existing) return null;

    const updated = this.applyPatchToDraft(existing, patch);
    this.draftCache.set(updated.id, cloneDraft(updated));
    const nextIndex = upsertIndexItem(this.state.index, buildIndexEntry(updated));

    this.setState({ index: nextIndex, saveStatus: "saving", lastError: null });
    this.scheduleSave(updated.id, true);
    await this.flush();
    return cloneDraft(updated);
  }

  applyBodyRange(
    range: TextRange,
    replacement: string,
    expectedOriginal?: string
  ): boolean {
    const draft = this.state.activeDraft;
    if (!draft) return false;
    const { start, end } = range;
    if (start < 0 || end < start || end > draft.text.length) {
      return false;
    }
    if (
      expectedOriginal !== undefined &&
      draft.text.slice(start, end) !== expectedOriginal
    ) {
      return false;
    }

    const nextText =
      draft.text.slice(0, start) + replacement + draft.text.slice(end);
    const nextAiIssues = adjustIssuesForEdit(
      draft.aiIssues,
      "body",
      start,
      end,
      replacement.length
    );

    this.updateActiveDraft(
      { text: nextText, aiIssues: nextAiIssues },
      { immediateHistory: true }
    );
    return true;
  }

  applyProofreadIssue(issue: ProofreadIssue): {
    ok: boolean;
    appliedRange: TextRange | null;
  } {
    const draft = this.state.activeDraft;
    if (!draft || issue.to === undefined) {
      return { ok: false, appliedRange: null };
    }

    const targetValue = getFieldText(draft, issue.field);
    const range = findExactMatchRange(
      targetValue,
      issue.start,
      issue.end,
      issue.from
    );
    if (!range) return { ok: false, appliedRange: null };

    const nextValue =
      targetValue.slice(0, range.start) +
      issue.to +
      targetValue.slice(range.end);

    const nextAiIssues = adjustIssuesForEdit(
      draft.aiIssues,
      issue.field,
      range.start,
      range.end,
      issue.to.length,
      issue.source === "ai" ? issue.id : undefined
    );

    if (issue.field === "body") {
      this.updateActiveDraft(
        { text: nextValue, aiIssues: nextAiIssues },
        { immediateHistory: true }
      );
    } else if (issue.field === "title") {
      this.updateActiveDraft(
        { title: nextValue, aiIssues: nextAiIssues },
        { immediateHistory: true }
      );
    } else {
      this.updateActiveDraft(
        {
          meta: { ...draft.meta, [issue.field]: nextValue },
          aiIssues: nextAiIssues,
        },
        { immediateHistory: true }
      );
    }
    return {
      ok: true,
      appliedRange:
        issue.field === "body"
          ? { start: range.start, end: range.start + issue.to.length }
          : null,
    };
  }

  applyProofreadIssuesBatch(issues: ProofreadIssue[]): {
    count: number;
    lastBodyRange: TextRange | null;
  } {
    const draft = this.state.activeDraft;
    if (!draft || issues.length === 0) {
      return { count: 0, lastBodyRange: null };
    }

    const byField = new Map<
      ProofreadIssueField,
      Array<{ start: number; end: number; to: string; issue: ProofreadIssue }>
    >();

    for (const issue of issues) {
      if (
        issue.kind === "consistency" ||
        typeof issue.to !== "string" ||
        issue.to === issue.from
      ) {
        continue;
      }
      const fieldText = getFieldText(draft, issue.field);
      const range = findExactMatchRange(
        fieldText,
        issue.start,
        issue.end,
        issue.from
      );
      if (!range) continue;
      const list = byField.get(issue.field) ?? [];
      list.push({ start: range.start, end: range.end, to: issue.to, issue });
      byField.set(issue.field, list);
    }

    let totalApplied = 0;
    let nextBody = draft.text;
    let nextTitle = draft.title;
    const nextMeta: OfficialDocMeta = { ...draft.meta };
    let nextAiIssues = cloneIssues(draft.aiIssues);
    let lastBodyRange: TextRange | null = null;

    for (const [field, rawList] of byField.entries()) {
      // 按起始位置升序过滤重叠项，确保安全不互踩
      const asc = [...rawList].sort((a, b) => a.start - b.start || a.end - b.end);
      const nonOverlapping: typeof asc = [];
      for (const item of asc) {
        const prev = nonOverlapping[nonOverlapping.length - 1];
        if (!prev || item.start >= prev.end) {
          nonOverlapping.push(item);
        }
      }
      if (nonOverlapping.length === 0) continue;

      let value = getFieldText(draft, field);
      const desc = [...nonOverlapping].sort((a, b) => b.start - a.start);
      for (const edit of desc) {
        value = value.slice(0, edit.start) + edit.to + value.slice(edit.end);
        nextAiIssues = adjustIssuesForEdit(
          nextAiIssues,
          field,
          edit.start,
          edit.end,
          edit.to.length,
          edit.issue.source === "ai" ? edit.issue.id : undefined
        );
        totalApplied += 1;
      }

      if (field === "body") {
        nextBody = value;
        const first = nonOverlapping[0];
        lastBodyRange = { start: first.start, end: first.start + first.to.length };
      } else if (field === "title") {
        nextTitle = value;
      } else {
        nextMeta[field] = value;
      }
    }

    if (totalApplied === 0) {
      return { count: 0, lastBodyRange: null };
    }

    this.updateActiveDraft(
      {
        title: nextTitle,
        text: nextBody,
        meta: nextMeta,
        aiIssues: nextAiIssues,
      },
      { immediateHistory: true }
    );
    return { count: totalApplied, lastBodyRange };
  }

  applyPlaceholderFill(
    targets: Array<{ start: number; end: number; raw: string }>,
    replacement: string
  ): { count: number; firstRange: TextRange | null } {
    const draft = this.state.activeDraft;
    const value = replacement.trim();
    if (!draft || !value || targets.length === 0) {
      return { count: 0, firstRange: null };
    }

    const valid = targets
      .filter(
        (item) =>
          item.start >= 0 &&
          item.end > item.start &&
          item.end <= draft.text.length &&
          draft.text.slice(item.start, item.end) === item.raw
      )
      .sort((a, b) => a.start - b.start);

    if (valid.length === 0) {
      return { count: 0, firstRange: null };
    }

    // 过滤重叠区间
    const nonOverlapping: typeof valid = [];
    for (const item of valid) {
      const prev = nonOverlapping[nonOverlapping.length - 1];
      if (!prev || item.start >= prev.end) {
        nonOverlapping.push(item);
      }
    }

    let nextText = draft.text;
    let nextAiIssues = cloneIssues(draft.aiIssues);
    for (const item of [...nonOverlapping].reverse()) {
      nextText = nextText.slice(0, item.start) + value + nextText.slice(item.end);
      nextAiIssues = adjustIssuesForEdit(
        nextAiIssues,
        "body",
        item.start,
        item.end,
        value.length
      );
    }

    const first = nonOverlapping[0];
    this.updateActiveDraft(
      { text: nextText, aiIssues: nextAiIssues },
      { immediateHistory: true }
    );
    return {
      count: nonOverlapping.length,
      firstRange: { start: first.start, end: first.start + value.length },
    };
  }

  ignoreIssue(fingerprint: string): void {
    const draft = this.state.activeDraft;
    if (!draft || !fingerprint) return;
    if (draft.ignoredFingerprints.includes(fingerprint)) return;

    const updated: OfficialDraft = {
      ...draft,
      ignoredFingerprints: [...draft.ignoredFingerprints, fingerprint],
      updatedAt: Date.now(),
    };
    this.draftCache.set(updated.id, cloneDraft(updated));
    this.setState({
      activeDraft: cloneDraft(updated),
      saveStatus: "saving",
      lastError: null,
    });
    this.scheduleSave(updated.id, true);
    this.scheduleContextEmit();
  }

  clearIgnoredIssues(): void {
    const draft = this.state.activeDraft;
    if (!draft || draft.ignoredFingerprints.length === 0) return;

    const updated: OfficialDraft = {
      ...draft,
      ignoredFingerprints: [],
      updatedAt: Date.now(),
    };
    this.draftCache.set(updated.id, cloneDraft(updated));
    this.setState({
      activeDraft: cloneDraft(updated),
      saveStatus: "saving",
      lastError: null,
    });
    this.scheduleSave(updated.id, true);
    this.scheduleContextEmit();
  }

  setAiIssues(issues: ProofreadIssue[]): void {
    const draft = this.state.activeDraft;
    if (!draft) return;

    const updated: OfficialDraft = {
      ...draft,
      aiIssues: cloneIssues(issues),
      updatedAt: Date.now(),
    };
    this.draftCache.set(updated.id, cloneDraft(updated));
    this.setState({
      activeDraft: cloneDraft(updated),
      saveStatus: "saving",
      lastError: null,
    });
    this.scheduleSave(updated.id, true);
    this.scheduleContextEmit();
  }

  undo(): boolean {
    const draft = this.state.activeDraft;
    if (!draft) return false;
    this.commitPendingHistory();
    const prevSnapshot = this.undoStack.pop();
    if (!prevSnapshot) return false;

    this.redoStack.push(snapshotDraft(draft));
    if (this.redoStack.length > MAX_HISTORY_STEPS) {
      this.redoStack.shift();
    }

    const restored: OfficialDraft = {
      ...draft,
      kind: prevSnapshot.kind,
      title: prevSnapshot.title,
      text: prevSnapshot.text,
      meta: { ...prevSnapshot.meta },
      aiIssues: cloneIssues(prevSnapshot.aiIssues),
      updatedAt: Date.now(),
    };

    this.draftCache.set(restored.id, cloneDraft(restored));
    const nextIndex = upsertIndexItem(this.state.index, buildIndexEntry(restored));
    this.setState({
      index: nextIndex,
      activeDraft: cloneDraft(restored),
      saveStatus: "saving",
      lastError: null,
    });
    this.scheduleSave(restored.id, true);
    this.scheduleContextEmit();
    return true;
  }

  redo(): boolean {
    const draft = this.state.activeDraft;
    if (!draft) return false;
    if (this.pendingHistoryBaseline) {
      this.commitPendingHistory();
    }
    const nextSnapshot = this.redoStack.pop();
    if (!nextSnapshot) return false;

    this.pushUndoSnapshot(snapshotDraft(draft));

    const restored: OfficialDraft = {
      ...draft,
      kind: nextSnapshot.kind,
      title: nextSnapshot.title,
      text: nextSnapshot.text,
      meta: { ...nextSnapshot.meta },
      aiIssues: cloneIssues(nextSnapshot.aiIssues),
      updatedAt: Date.now(),
    };

    this.draftCache.set(restored.id, cloneDraft(restored));
    const nextIndex = upsertIndexItem(this.state.index, buildIndexEntry(restored));
    this.setState({
      index: nextIndex,
      activeDraft: cloneDraft(restored),
      saveStatus: "saving",
      lastError: null,
    });
    this.scheduleSave(restored.id, true);
    this.scheduleContextEmit();
    return true;
  }

  acknowledgePrivacy(): void {
    if (this.state.privacyAcknowledged) return;
    this.setState({ privacyAcknowledged: true, saveStatus: "saving" });
    this.scheduleSave(undefined, true);
  }

  getExampleDraftData(locale: LocaleCode): {
    title: string;
    text: string;
    kind: OfficialDocKind;
    meta: Partial<OfficialDocMeta>;
  } {
    const title =
      locale === "en-US"
        ? "关于开展 2026 年度桌面办公安全自查及专项设备升级的通知 (GB/T 9704 Sample)"
        : "关于开展 2026 年度桌面办公安全自查及专项设备升级的通知";

    return {
      title,
      kind: "通知",
      text: [
        "为全面加强本地优先办公平台的数据安全保障能力，现决定在全院范围内开展开展专项安全自查及配套终端升级工作。。",
        "一、工作内容与经费安排",
        "本次终端加固与密码模块升级专项预算合计人民币 12800.50 元，由各部门统筹申报并附电子发票明细。请各研发中心按既定的的工作方案抓紧时间完成权限清单核查，确保插件配置符合最小权限原则。",
        "三、报送要求",
        "请各有关单位于 2026年12月22日（星期五）前，尽快将自查结果及采购申请表报送至【待补：受理部门】。",
      ].join("\n"),
      meta: {
        redHeaderEnabled: true,
        header: "万能办公软件研究院文件",
        docNo: "万办通[2026]008号",
        recipient: "各研发中心、各职能部门：",
        signer: "万能办公软件研究院",
        date: "2026年12月22日",
      },
    };
  }
}

export const officialDocStore = new OfficialDocStore();
