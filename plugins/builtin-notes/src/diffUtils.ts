export interface DiffLine {
  type: "equal" | "add" | "remove";
  text: string;
}

export interface LineDiffResult {
  lines: DiffLine[];
  added: number;
  removed: number;
  hasChanges: boolean;
}

const MAX_LCS_CELLS = 250_000;

function splitLines(text: string): string[] {
  if (text === "") return [];
  return text.split(/\r?\n/);
}

function pushRange(
  target: DiffLine[],
  items: string[],
  type: DiffLine["type"],
  start = 0,
  end = items.length
): void {
  for (let i = start; i < end; i++) {
    target.push({ type, text: items[i] });
  }
}

export function computeLineDiff(oldText: string, newText: string): LineDiffResult {
  const oldLines = splitLines(oldText);
  const newLines = splitLines(newText);

  if (oldLines.length === 0 && newLines.length === 0) {
    return { lines: [], added: 0, removed: 0, hasChanges: false };
  }

  let prefixLen = 0;
  const minLen = Math.min(oldLines.length, newLines.length);
  while (prefixLen < minLen && oldLines[prefixLen] === newLines[prefixLen]) {
    prefixLen++;
  }

  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (
    oldEnd > prefixLen &&
    newEnd > prefixLen &&
    oldLines[oldEnd - 1] === newLines[newEnd - 1]
  ) {
    oldEnd--;
    newEnd--;
  }

  const lines: DiffLine[] = [];
  pushRange(lines, oldLines, "equal", 0, prefixLen);

  const midOldLen = oldEnd - prefixLen;
  const midNewLen = newEnd - prefixLen;

  if (midOldLen === 0 && midNewLen === 0) {
    pushRange(lines, oldLines, "equal", oldEnd);
    return { lines, added: 0, removed: 0, hasChanges: false };
  }

  if (midOldLen === 0) {
    pushRange(lines, newLines, "add", prefixLen, newEnd);
    pushRange(lines, oldLines, "equal", oldEnd);
    return { lines, added: midNewLen, removed: 0, hasChanges: true };
  }

  if (midNewLen === 0) {
    pushRange(lines, oldLines, "remove", prefixLen, oldEnd);
    pushRange(lines, oldLines, "equal", oldEnd);
    return { lines, added: 0, removed: midOldLen, hasChanges: true };
  }

  // Graceful O(N+M) fallback for very large edits to avoid memory spikes or UI stalls
  if (
    oldLines.length * newLines.length > MAX_LCS_CELLS &&
    midOldLen * midNewLen > MAX_LCS_CELLS
  ) {
    pushRange(lines, oldLines, "remove", prefixLen, oldEnd);
    pushRange(lines, newLines, "add", prefixLen, newEnd);
    pushRange(lines, oldLines, "equal", oldEnd);
    return {
      lines,
      added: midNewLen,
      removed: midOldLen,
      hasChanges: true,
    };
  }

  const midOld = oldLines.slice(prefixLen, oldEnd);
  const midNew = newLines.slice(prefixLen, newEnd);
  const stride = midNewLen + 1;
  const dp = new Int32Array((midOldLen + 1) * stride);

  for (let i = midOldLen - 1; i >= 0; i--) {
    const rowOffset = i * stride;
    const nextRowOffset = (i + 1) * stride;
    const oldLine = midOld[i];
    for (let j = midNewLen - 1; j >= 0; j--) {
      if (oldLine === midNew[j]) {
        dp[rowOffset + j] = dp[nextRowOffset + j + 1] + 1;
      } else {
        const down = dp[nextRowOffset + j];
        const right = dp[rowOffset + j + 1];
        dp[rowOffset + j] = down >= right ? down : right;
      }
    }
  }

  let i = 0;
  let j = 0;
  let added = 0;
  let removed = 0;

  while (i < midOldLen && j < midNewLen) {
    if (midOld[i] === midNew[j]) {
      lines.push({ type: "equal", text: midOld[i] });
      i++;
      j++;
    } else if (dp[(i + 1) * stride + j] >= dp[i * stride + j + 1]) {
      lines.push({ type: "remove", text: midOld[i] });
      removed++;
      i++;
    } else {
      lines.push({ type: "add", text: midNew[j] });
      added++;
      j++;
    }
  }

  while (i < midOldLen) {
    lines.push({ type: "remove", text: midOld[i] });
    removed++;
    i++;
  }

  while (j < midNewLen) {
    lines.push({ type: "add", text: midNew[j] });
    added++;
    j++;
  }

  pushRange(lines, oldLines, "equal", oldEnd);

  return {
    lines,
    added,
    removed,
    hasChanges: added > 0 || removed > 0,
  };
}
