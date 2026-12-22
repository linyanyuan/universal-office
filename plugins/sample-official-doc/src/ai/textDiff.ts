export interface DiffOp {
  type: "equal" | "del" | "add";
  text: string;
}

export interface TextDiffResult {
  ops: DiffOp[];
  stats: {
    added: number;
    removed: number;
    beforeChars: number;
    afterChars: number;
  };
}

export interface PlaceholderOccurrence {
  id: string;
  raw: string;
  label: string;
  start: number;
  end: number;
  snippet: string;
}

const CHAR_DIFF_LIMIT = 1200;

function pushOp(ops: DiffOp[], type: DiffOp["type"], text: string): void {
  if (!text) return;
  const last = ops[ops.length - 1];
  if (last && last.type === type) {
    last.text += text;
  } else {
    ops.push({ type, text });
  }
}

function lcsDiff(a: readonly string[], b: readonly string[]): DiffOp[] {
  const n = a.length;
  const m = b.length;
  const stride = m + 1;
  const dp = new Uint32Array((n + 1) * stride);

  for (let i = n - 1; i >= 0; i -= 1) {
    const row = i * stride;
    const nextRow = (i + 1) * stride;
    for (let j = m - 1; j >= 0; j -= 1) {
      if (a[i] === b[j]) {
        dp[row + j] = dp[nextRow + j + 1] + 1;
      } else {
        const down = dp[nextRow + j];
        const right = dp[row + j + 1];
        dp[row + j] = down >= right ? down : right;
      }
    }
  }

  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      pushOp(ops, "equal", a[i]);
      i += 1;
      j += 1;
    } else if (dp[(i + 1) * stride + j] >= dp[i * stride + j + 1]) {
      pushOp(ops, "del", a[i]);
      i += 1;
    } else {
      pushOp(ops, "add", b[j]);
      j += 1;
    }
  }
  while (i < n) {
    pushOp(ops, "del", a[i]);
    i += 1;
  }
  while (j < m) {
    pushOp(ops, "add", b[j]);
    j += 1;
  }
  return ops;
}

function splitSentences(text: string): string[] {
  return text.match(/[^。！？；\n]+[。！？；\n]*|[。！？；\n]+/g) ?? [];
}

/**
 * 计算两段公文文本的红绿差异（<=1200 字走字符级 LCS，超长自动降级为句级 LCS 保毫秒级性能）。
 */
export function computeTextDiff(before: string, after: string): TextDiffResult {
  const aStr = String(before || "");
  const bStr = String(after || "");
  const aChars = [...aStr];
  const bChars = [...bStr];
  const beforeChars = aStr.replace(/\s/g, "").length;
  const afterChars = bStr.replace(/\s/g, "").length;

  let prefix = 0;
  const minLen = Math.min(aChars.length, bChars.length);
  while (prefix < minLen && aChars[prefix] === bChars[prefix]) {
    prefix += 1;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    aChars[aChars.length - 1 - suffix] === bChars[bChars.length - 1 - suffix]
  ) {
    suffix += 1;
  }

  const aMid = aChars.slice(prefix, aChars.length - suffix);
  const bMid = bChars.slice(prefix, bChars.length - suffix);

  const ops: DiffOp[] = [];
  if (prefix > 0) {
    pushOp(ops, "equal", aChars.slice(0, prefix).join(""));
  }
  if (aMid.length > 0 || bMid.length > 0) {
    if (aMid.length === 0) {
      pushOp(ops, "add", bMid.join(""));
    } else if (bMid.length === 0) {
      pushOp(ops, "del", aMid.join(""));
    } else if (aMid.length <= CHAR_DIFF_LIMIT && bMid.length <= CHAR_DIFF_LIMIT) {
      for (const op of lcsDiff(aMid, bMid)) pushOp(ops, op.type, op.text);
    } else {
      const aSents = splitSentences(aMid.join(""));
      const bSents = splitSentences(bMid.join(""));
      if (aSents.length <= 400 && bSents.length <= 400) {
        for (const op of lcsDiff(aSents, bSents)) pushOp(ops, op.type, op.text);
      } else {
        pushOp(ops, "del", aMid.join(""));
        pushOp(ops, "add", bMid.join(""));
      }
    }
  }
  if (suffix > 0) {
    pushOp(ops, "equal", aChars.slice(aChars.length - suffix).join(""));
  }

  let added = 0;
  let removed = 0;
  for (const op of ops) {
    const n = op.text.replace(/\s/g, "").length;
    if (op.type === "add") added += n;
    else if (op.type === "del") removed += n;
  }

  return { ops, stats: { added, removed, beforeChars, afterChars } };
}

/* ------------------------------------------------------------------ *
 * 待补占位符扫描（覆盖 【待补】 / 【待补：...】 / 〔非年份〕 / XX / ××）
 * ------------------------------------------------------------------ */

const PLACEHOLDER_SCAN_RE =
  /([（(\[【]待[填补](?:[:：]([^）)\]】\r\n]{1,24}))?[）)\]】]|〔(?![\d０-９]{2,4}(?:[—\-－][\d０-９]{2,4})?〕)(?!(?:注|试行|暂行|草案|修订)〕)([^〔〕\r\n]{1,24})〕|(?<![A-Za-z0-9])X{2,}(?![A-Za-z0-9])|×{2,}|○{2,})/g;

export function findPlaceholdersInText(text: string): PlaceholderOccurrence[] {
  if (!text) return [];
  const items: PlaceholderOccurrence[] = [];

  for (const match of text.matchAll(PLACEHOLDER_SCAN_RE)) {
    if (match.index === undefined) continue;
    const raw = match[0];
    const start = match.index;
    const end = start + raw.length;
    const label = (match[2] ?? match[3] ?? raw.replace(/^[（(\[【〔]|[）)\]】〕]$/g, "")).trim() || raw;
    const snipStart = Math.max(0, start - 10);
    const snipEnd = Math.min(text.length, end + 12);
    const snippet =
      (snipStart > 0 ? "…" : "") +
      text.slice(snipStart, snipEnd).replace(/\s+/g, " ") +
      (snipEnd < text.length ? "…" : "");

    items.push({
      id: `${start}-${end}-${items.length}`,
      raw,
      label,
      start,
      end,
      snippet,
    });
  }

  return items;
}
