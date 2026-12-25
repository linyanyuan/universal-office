import type { Editor } from "@tiptap/core";
import type {
  Mark,
  MarkType,
  Node as PmNode,
  ResolvedPos,
  Schema,
} from "@tiptap/pm/model";
import type { Transaction } from "@tiptap/pm/state";

export type FormatPainterMode = "off" | "once" | "locked";

export interface CapturedFormatSnapshot {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  code: boolean;
  subscript: boolean;
  superscript: boolean;
  textColor: string | null;
  highlightColor: string | null;
  hasHighlight: boolean;
}

const MANAGED_MARK_NAMES = [
  "bold",
  "italic",
  "underline",
  "strike",
  "code",
  "subscript",
  "superscript",
  "textStyle",
  "highlight",
] as const;

type ManagedMarkName = (typeof MANAGED_MARK_NAMES)[number];

const MANAGED_MARK_NAME_SET: ReadonlySet<string> = new Set<string>(
  MANAGED_MARK_NAMES
);

const FALLBACK_WORD_RE = /[\p{L}\p{N}_]+/gu;

let cachedWordSegmenter: Intl.Segmenter | null | undefined;

function getWordSegmenter(): Intl.Segmenter | null {
  if (cachedWordSegmenter !== undefined) {
    return cachedWordSegmenter;
  }
  try {
    if (
      typeof Intl !== "undefined" &&
      typeof Intl.Segmenter === "function"
    ) {
      cachedWordSegmenter = new Intl.Segmenter("zh-CN", {
        granularity: "word",
      });
    } else {
      cachedWordSegmenter = null;
    }
  } catch {
    cachedWordSegmenter = null;
  }
  return cachedWordSegmenter;
}

function createEmptySnapshot(): CapturedFormatSnapshot {
  return {
    bold: false,
    italic: false,
    underline: false,
    strike: false,
    code: false,
    subscript: false,
    superscript: false,
    textColor: null,
    highlightColor: null,
    hasHighlight: false,
  };
}

function normalizeColorAttr(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function extractSnapshotFromMarks(
  marks: readonly Mark[] | null | undefined
): CapturedFormatSnapshot {
  const snapshot = createEmptySnapshot();
  if (!marks || marks.length === 0) {
    return snapshot;
  }

  for (const mark of marks) {
    switch (mark.type.name) {
      case "bold":
        snapshot.bold = true;
        break;
      case "italic":
        snapshot.italic = true;
        break;
      case "underline":
        snapshot.underline = true;
        break;
      case "strike":
        snapshot.strike = true;
        break;
      case "code":
        snapshot.code = true;
        break;
      case "subscript":
        snapshot.subscript = true;
        break;
      case "superscript":
        snapshot.superscript = true;
        break;
      case "textStyle": {
        const color = normalizeColorAttr(mark.attrs?.color);
        if (color !== null) {
          snapshot.textColor = color;
        }
        break;
      }
      case "highlight": {
        snapshot.hasHighlight = true;
        const color = normalizeColorAttr(mark.attrs?.color);
        if (color !== null) {
          snapshot.highlightColor = color;
        }
        break;
      }
      default:
        break;
    }
  }

  return snapshot;
}

function getNearestPrecedingTextMarksInParent(
  $pos: ResolvedPos
): readonly Mark[] | null {
  let marks: readonly Mark[] | null = null;
  $pos.parent.forEach((child, offset) => {
    if (offset >= $pos.parentOffset) return;
    if (child.isText) {
      marks = child.marks;
    }
  });
  return marks;
}

function getSelectionRanges(
  editor: Editor
): Array<{ from: number; to: number }> {
  const { selection } = editor.state;
  if (selection.ranges.length > 0) {
    return selection.ranges
      .map((range) => ({ from: range.$from.pos, to: range.$to.pos }))
      .filter((range) => range.from < range.to);
  }
  return selection.from < selection.to
    ? [{ from: selection.from, to: selection.to }]
    : [];
}

/**
 * Captures the inline formatting marks at the current cursor or selection.
 */
export function captureFormatSnapshot(editor: Editor): CapturedFormatSnapshot {
  if (!editor || editor.isDestroyed) {
    return createEmptySnapshot();
  }

  const { state } = editor;
  const { selection, doc } = state;

  if (selection.empty) {
    const { $from } = selection;
    const directMarks = state.storedMarks ?? $from.marks();
    if (directMarks.length > 0) {
      return extractSnapshotFromMarks(directMarks);
    }

    // Respect explicitly cleared storedMarks (e.g. unsetAllMarks / clearFormatting).
    if (state.storedMarks !== null) {
      return createEmptySnapshot();
    }

    if ($from.nodeBefore?.type.name === "hardBreak") {
      if ($from.nodeAfter?.isText) {
        return extractSnapshotFromMarks($from.nodeAfter.marks);
      }
      const precedingMarks = getNearestPrecedingTextMarksInParent($from);
      if (precedingMarks) {
        return extractSnapshotFromMarks(precedingMarks);
      }
    }

    if ($from.parentOffset === 0 && $from.nodeAfter?.isText) {
      return extractSnapshotFromMarks($from.nodeAfter.marks);
    }

    return createEmptySnapshot();
  }

  let firstTextMarks: readonly Mark[] | null = null;
  const ranges = getSelectionRanges(editor);

  for (const range of ranges) {
    if (firstTextMarks !== null) break;
    doc.nodesBetween(range.from, range.to, (node, pos) => {
      if (firstTextMarks !== null) {
        return false;
      }
      if (node.isText) {
        const nodeStart = pos;
        const nodeEnd = pos + node.nodeSize;
        if (nodeEnd > range.from && nodeStart < range.to) {
          firstTextMarks = node.marks;
          return false;
        }
      }
      return true;
    });
  }

  return extractSnapshotFromMarks(firstTextMarks ?? selection.$from.marks());
}

function getManagedMarkTypes(schema: Schema): MarkType[] {
  const types: MarkType[] = [];
  for (const name of MANAGED_MARK_NAMES) {
    const markType = schema.marks[name];
    if (markType) {
      types.push(markType);
    }
  }
  return types;
}

function parentAllowsAnyManagedMark(
  parent: PmNode,
  managedMarkTypes: readonly MarkType[]
): boolean {
  if (parent.type.name === "codeBlock") {
    return false;
  }
  return managedMarkTypes.some((markType) =>
    parent.type.allowsMarkType(markType)
  );
}

function buildCandidateMarks(
  schema: Schema,
  snapshot: CapturedFormatSnapshot
): Mark[] {
  const candidates: Mark[] = [];

  const addSimple = (name: ManagedMarkName, active: boolean) => {
    if (!active) return;
    const markType = schema.marks[name];
    if (markType) {
      candidates.push(markType.create());
    }
  };

  // Evaluate `code` first because it excludes all other marks (`excludes: "_"`)
  // in ProseMirror's default schema.
  addSimple("code", snapshot.code);
  addSimple("bold", snapshot.bold);
  addSimple("italic", snapshot.italic);
  addSimple("underline", snapshot.underline);
  addSimple("strike", snapshot.strike);
  addSimple("subscript", snapshot.subscript);
  addSimple("superscript", snapshot.superscript);

  const textColor = normalizeColorAttr(snapshot.textColor);
  if (textColor !== null && schema.marks.textStyle) {
    candidates.push(schema.marks.textStyle.create({ color: textColor }));
  }

  if (snapshot.hasHighlight && schema.marks.highlight) {
    const highlightColor = normalizeColorAttr(snapshot.highlightColor);
    candidates.push(
      highlightColor !== null
        ? schema.marks.highlight.create({ color: highlightColor })
        : schema.marks.highlight.create()
    );
  }

  return candidates;
}

function resolveCompatibleMarks(
  candidates: readonly Mark[],
  parent: PmNode,
  unmanagedMarks: readonly Mark[]
): Mark[] {
  const resolved: Mark[] = [];

  for (const candidate of candidates) {
    if (!parent.type.allowsMarkType(candidate.type)) {
      continue;
    }

    // Preserve unmanaged marks such as `link`: never apply a mark (e.g. `code`)
    // that would strip or conflict with them.
    const conflictsWithUnmanaged = unmanagedMarks.some(
      (existing) =>
        candidate.type.excludes(existing.type) ||
        existing.type.excludes(candidate.type)
    );
    if (conflictsWithUnmanaged) {
      continue;
    }

    const conflictsWithResolved = resolved.some(
      (accepted) =>
        accepted.type.excludes(candidate.type) ||
        candidate.type.excludes(accepted.type)
    );
    if (conflictsWithResolved) {
      continue;
    }

    resolved.push(candidate);
  }

  return resolved;
}

interface TextSegment {
  from: number;
  to: number;
  parent: PmNode;
  marks: readonly Mark[];
}

function collectPaintableTextSegments(
  doc: PmNode,
  ranges: ReadonlyArray<{ from: number; to: number }>,
  managedMarkTypes: readonly MarkType[]
): TextSegment[] {
  const segments: TextSegment[] = [];

  for (const range of ranges) {
    if (range.from >= range.to) continue;
    doc.nodesBetween(range.from, range.to, (node, pos, parent) => {
      if (node.type.name === "codeBlock") {
        return false;
      }
      if (!node.isText || !parent) {
        return true;
      }
      if (!parentAllowsAnyManagedMark(parent, managedMarkTypes)) {
        return false;
      }

      const segFrom = Math.max(pos, range.from);
      const segTo = Math.min(pos + node.nodeSize, range.to);
      if (segFrom < segTo) {
        segments.push({
          from: segFrom,
          to: segTo,
          parent,
          marks: node.marks,
        });
      }
      return false;
    });
  }

  return segments;
}

function applyMarksToSegments(
  tr: Transaction,
  segments: readonly TextSegment[],
  candidates: readonly Mark[]
): void {
  for (const seg of segments) {
    const existingManaged: Mark[] = [];
    const existingUnmanaged: Mark[] = [];

    for (const mark of seg.marks) {
      if (MANAGED_MARK_NAME_SET.has(mark.type.name)) {
        existingManaged.push(mark);
      } else {
        existingUnmanaged.push(mark);
      }
    }

    const desiredMarks = resolveCompatibleMarks(
      candidates,
      seg.parent,
      existingUnmanaged
    );

    // Remove managed marks that are no longer desired (or whose attrs changed)
    // BEFORE adding new marks, so an existing `code` mark never blocks additions.
    const removedTypes = new Set<MarkType>();
    for (const existing of existingManaged) {
      const stillDesired = desiredMarks.some((desired) => desired.eq(existing));
      if (!stillDesired && !removedTypes.has(existing.type)) {
        removedTypes.add(existing.type);
        tr.removeMark(seg.from, seg.to, existing.type);
      }
    }

    for (const desired of desiredMarks) {
      const alreadyPresent =
        !removedTypes.has(desired.type) &&
        existingManaged.some((existing) => desired.eq(existing));
      if (!alreadyPresent) {
        tr.addMark(seg.from, seg.to, desired);
      }
    }
  }
}

interface ContiguousTextRun {
  text: string;
  parentStartOffset: number;
  parentEndOffset: number;
}

function findContiguousTextRunAtCursor(
  $from: ResolvedPos
): ContiguousTextRun | null {
  const targetOffset = $from.parentOffset;
  let currentText = "";
  let currentStart = -1;
  let currentEnd = -1;
  let matchedRun: ContiguousTextRun | null = null;

  const flushRun = () => {
    if (currentStart !== -1 && matchedRun === null) {
      if (targetOffset >= currentStart && targetOffset <= currentEnd) {
        matchedRun = {
          text: currentText,
          parentStartOffset: currentStart,
          parentEndOffset: currentEnd,
        };
      }
    }
    currentText = "";
    currentStart = -1;
    currentEnd = -1;
  };

  $from.parent.forEach((child, offset) => {
    if (matchedRun !== null) return;
    if (child.isText && child.text !== undefined) {
      if (currentStart === -1) {
        currentStart = offset;
      }
      currentText += child.text;
      currentEnd = offset + child.nodeSize;
    } else {
      // Inline atoms (hardBreak, image, etc.) act as strict boundaries.
      flushRun();
    }
  });

  flushRun();
  return matchedRun;
}

interface WordSpan {
  start: number;
  end: number;
}

function extractWordSpans(text: string): WordSpan[] {
  const spans: WordSpan[] = [];
  const segmenter = getWordSegmenter();

  if (segmenter) {
    for (const seg of segmenter.segment(text)) {
      if (seg.isWordLike && seg.segment.length > 0) {
        spans.push({
          start: seg.index,
          end: seg.index + seg.segment.length,
        });
      }
    }
    return spans;
  }

  FALLBACK_WORD_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = FALLBACK_WORD_RE.exec(text)) !== null) {
    if (match[0].length > 0) {
      spans.push({
        start: match.index,
        end: match.index + match[0].length,
      });
    }
  }
  return spans;
}

function findWordRangeAtCursor(
  $from: ResolvedPos
): { from: number; to: number } | null {
  const run = findContiguousTextRunAtCursor($from);
  if (!run || run.text.length === 0) {
    return null;
  }

  const localOffset = $from.parentOffset - run.parentStartOffset;
  const spans = extractWordSpans(run.text);
  if (spans.length === 0) {
    return null;
  }

  // Prefer a word containing the cursor (including left boundary), then fall
  // back to a word whose right boundary touches the cursor.
  const containing = spans.find(
    (span) => span.start <= localOffset && localOffset < span.end
  );
  const chosen =
    containing ?? spans.find((span) => span.end === localOffset) ?? null;

  if (!chosen || chosen.start >= chosen.end) {
    return null;
  }

  const blockContentStart = $from.start();
  return {
    from: blockContentStart + run.parentStartOffset + chosen.start,
    to: blockContentStart + run.parentStartOffset + chosen.end,
  };
}

function applySnapshotToStoredMarks(
  tr: Transaction,
  $from: ResolvedPos,
  baseMarks: readonly Mark[],
  candidates: readonly Mark[]
): void {
  const preservedUnmanaged = baseMarks.filter(
    (mark) => !MANAGED_MARK_NAME_SET.has(mark.type.name)
  );
  const desiredMarks = resolveCompatibleMarks(
    candidates,
    $from.parent,
    preservedUnmanaged
  );

  let nextMarks: readonly Mark[] = preservedUnmanaged;
  for (const mark of desiredMarks) {
    nextMarks = mark.addToSet(nextMarks);
  }

  tr.setStoredMarks(nextMarks);
}

/**
 * Applies a previously captured format snapshot to the current selection (or
 * word / storedMarks at a collapsed cursor) in a single ProseMirror transaction.
 */
export function applyFormatSnapshot(
  editor: Editor,
  snapshot: CapturedFormatSnapshot
): boolean {
  if (!editor || editor.isDestroyed || !editor.isEditable || !editor.view) {
    return false;
  }

  const { state, view } = editor;
  const { selection, schema } = state;
  const managedMarkTypes = getManagedMarkTypes(schema);
  if (managedMarkTypes.length === 0) {
    return false;
  }

  if (editor.isActive("codeBlock")) {
    return false;
  }

  const candidates = buildCandidateMarks(schema, snapshot);

  if (selection.empty) {
    const { $from } = selection;
    if (!parentAllowsAnyManagedMark($from.parent, managedMarkTypes)) {
      return false;
    }

    const tr = state.tr;

    if ($from.parent.content.size === 0) {
      const baseMarks = state.storedMarks ?? $from.marks();
      applySnapshotToStoredMarks(tr, $from, baseMarks, candidates);
      view.dispatch(tr);
      return true;
    }

    const wordRange = findWordRangeAtCursor($from);
    if (!wordRange) {
      const baseMarks = state.storedMarks ?? $from.marks();
      applySnapshotToStoredMarks(tr, $from, baseMarks, candidates);
      view.dispatch(tr);
      return true;
    }

    const segments = collectPaintableTextSegments(
      state.doc,
      [wordRange],
      managedMarkTypes
    );
    if (segments.length === 0) {
      const baseMarks = state.storedMarks ?? $from.marks();
      applySnapshotToStoredMarks(tr, $from, baseMarks, candidates);
      view.dispatch(tr);
      return true;
    }

    applyMarksToSegments(tr, segments, candidates);
    if (tr.docChanged) {
      view.dispatch(tr);
    }
    return true;
  }

  const ranges = getSelectionRanges(editor);
  const segments = collectPaintableTextSegments(
    state.doc,
    ranges,
    managedMarkTypes
  );
  if (segments.length === 0) {
    return false;
  }

  const tr = state.tr;
  applyMarksToSegments(tr, segments, candidates);
  if (tr.docChanged) {
    view.dispatch(tr);
  }
  return true;
}
