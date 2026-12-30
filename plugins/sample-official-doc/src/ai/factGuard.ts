export interface FactDriftItem {
  kind: "number" | "date" | "docNo" | "quote";
  original: string;
  candidate?: string;
  detail: string;
}

export interface FactGuardResult {
  hasDrift: boolean;
  drifts: FactDriftItem[];
  canAutoRestore: boolean;
}

interface ExtractedToken {
  kind: FactDriftItem["kind"];
  raw: string;
  start: number;
  end: number;
  normKey: string;
  normUnit: string;
}

const DOC_NO_RE = /[\u4e00-\u9fff]{1,12}〔\d{4}〕\d+号/g;
const DATE_RE = /(?:\d{4}年)?\d{1,2}月(?:\d{1,2}日)?/g;
const QUOTE_RE = /《[^》\n]{2,40}》/g;
const NUMBER_RE =
  /(?:(?:\d{1,3}(?:,\d{3})+)|\d+)(?:\.\d+)?(?:\s*(?:个百分点|百分点|平方米|公里|万元|亿元|%|％|元|台|家|个|项|次|名|人|户|天|年|月|日))?/g;
const NUMBER_SPLIT_RE =
  /^((?:(?:\d{1,3}(?:,\d{3})+)|\d+)(?:\.\d+)?)\s*(.*)$/;
const APPROX_PREFIX_RE =
  /(?:大约|(?<![节签履违特预合条规公邀])约|(?<![邻接附最逼迫亲])近)$/;

function overlapsAny(
  start: number,
  end: number,
  spans: ReadonlyArray<{ start: number; end: number }>
): boolean {
  for (const span of spans) {
    if (start < span.end && end > span.start) return true;
  }
  return false;
}

function isHeadingMarkerNumber(
  text: string,
  start: number,
  end: number,
  raw: string,
  unit: string
): boolean {
  if (unit || raw.includes(".") || raw.includes(",") || raw.length > 2) {
    return false;
  }
  const lineStart = text.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
  const beforeOnLine = text.slice(lineStart, start);
  const afterChar = text[end] ?? "";
  // Line-start markers like "1." / "2．" / "3、"
  if (/^\s*$/.test(beforeOnLine) && /^[.．、]$/.test(afterChar)) {
    return true;
  }
  // Line-start parenthesized markers like "（1）" / "(1)"
  if (/^\s*[（(]$/.test(beforeOnLine) && /^[）)]$/.test(afterChar)) {
    return true;
  }
  return false;
}

function normalizeDateKey(raw: string): string {
  return raw.replace(/0(\d[月日])/g, "$1");
}

function normalizeNumberToken(raw: string): { normKey: string; normUnit: string } {
  const m = raw.match(NUMBER_SPLIT_RE);
  if (!m) {
    const cleaned = raw.replace(/,/g, "").replace(/\s+/g, "").replace(/％/g, "%");
    return { normKey: cleaned, normUnit: "" };
  }
  const num = m[1].replace(/,/g, "");
  const unit = m[2].replace(/\s+/g, "").replace(/％/g, "%");
  return { normKey: `${num}${unit}`, normUnit: unit };
}

function extractTokens(text: string): Record<FactDriftItem["kind"], ExtractedToken[]> {
  const result: Record<FactDriftItem["kind"], ExtractedToken[]> = {
    docNo: [],
    date: [],
    quote: [],
    number: [],
  };
  const blockedForNumbers: Array<{ start: number; end: number }> = [];

  for (const m of text.matchAll(DOC_NO_RE)) {
    const start = m.index ?? 0;
    const raw = m[0];
    const end = start + raw.length;
    result.docNo.push({
      kind: "docNo",
      raw,
      start,
      end,
      normKey: raw.trim(),
      normUnit: "",
    });
    blockedForNumbers.push({ start, end });
  }

  for (const m of text.matchAll(DATE_RE)) {
    const start = m.index ?? 0;
    const raw = m[0];
    const end = start + raw.length;
    if (overlapsAny(start, end, blockedForNumbers)) continue;
    result.date.push({
      kind: "date",
      raw,
      start,
      end,
      normKey: normalizeDateKey(raw),
      normUnit: "",
    });
    blockedForNumbers.push({ start, end });
  }

  for (const m of text.matchAll(QUOTE_RE)) {
    const start = m.index ?? 0;
    const raw = m[0];
    const end = start + raw.length;
    result.quote.push({
      kind: "quote",
      raw,
      start,
      end,
      normKey: raw.trim(),
      normUnit: "",
    });
    blockedForNumbers.push({ start, end });
  }

  for (const m of text.matchAll(NUMBER_RE)) {
    const start = m.index ?? 0;
    const raw = m[0];
    const end = start + raw.length;
    if (overlapsAny(start, end, blockedForNumbers)) continue;
    const { normKey, normUnit } = normalizeNumberToken(raw);
    if (isHeadingMarkerNumber(text, start, end, raw, normUnit)) continue;
    result.number.push({
      kind: "number",
      raw,
      start,
      end,
      normKey,
      normUnit,
    });
  }

  return result;
}

function diffTokenLists(
  origList: readonly ExtractedToken[],
  candList: readonly ExtractedToken[]
): { missingOrig: ExtractedToken[]; addedCand: ExtractedToken[] } {
  const candUsed = new Array<boolean>(candList.length).fill(false);
  const missingOrig: ExtractedToken[] = [];

  for (const orig of origList) {
    let matchedIdx = -1;
    for (let i = 0; i < candList.length; i += 1) {
      if (!candUsed[i] && candList[i].normKey === orig.normKey) {
        matchedIdx = i;
        break;
      }
    }
    if (matchedIdx >= 0) {
      candUsed[matchedIdx] = true;
    } else {
      missingOrig.push(orig);
    }
  }

  const addedCand: ExtractedToken[] = [];
  for (let i = 0; i < candList.length; i += 1) {
    if (!candUsed[i]) addedCand.push(candList[i]);
  }

  return { missingOrig, addedCand };
}

interface TokenPair {
  orig: ExtractedToken;
  cand: ExtractedToken;
  relDist: number;
}

function pairDriftedTokens(
  missingOrig: readonly ExtractedToken[],
  addedCand: readonly ExtractedToken[],
  origLen: number,
  candLen: number
): {
  pairs: TokenPair[];
  unpairedOrig: ExtractedToken[];
  unpairedCand: ExtractedToken[];
} {
  if (missingOrig.length === 0 || addedCand.length === 0) {
    return {
      pairs: [],
      unpairedOrig: [...missingOrig],
      unpairedCand: [...addedCand],
    };
  }

  const safeOrigLen = Math.max(1, origLen);
  const safeCandLen = Math.max(1, candLen);
  const usedOrig = new Set<number>();
  const usedCand = new Set<number>();
  const candidates: Array<{
    oi: number;
    ci: number;
    unitPenalty: number;
    relDist: number;
  }> = [];

  for (let oi = 0; oi < missingOrig.length; oi += 1) {
    const o = missingOrig[oi];
    const oRel = o.start / safeOrigLen;
    for (let ci = 0; ci < addedCand.length; ci += 1) {
      const c = addedCand[ci];
      const cRel = c.start / safeCandLen;
      const unitPenalty =
        o.kind === "number" && o.normUnit !== c.normUnit ? 1 : 0;
      candidates.push({
        oi,
        ci,
        unitPenalty,
        relDist: Math.abs(oRel - cRel),
      });
    }
  }

  candidates.sort((a, b) => {
    if (a.unitPenalty !== b.unitPenalty) return a.unitPenalty - b.unitPenalty;
    if (a.relDist !== b.relDist) return a.relDist - b.relDist;
    return a.oi - b.oi;
  });

  const pairs: TokenPair[] = [];
  for (const edge of candidates) {
    if (usedOrig.has(edge.oi) || usedCand.has(edge.ci)) continue;
    usedOrig.add(edge.oi);
    usedCand.add(edge.ci);
    pairs.push({
      orig: missingOrig[edge.oi],
      cand: addedCand[edge.ci],
      relDist: edge.relDist,
    });
  }

  pairs.sort((a, b) => a.orig.start - b.orig.start);
  const unpairedOrig = missingOrig.filter((_, idx) => !usedOrig.has(idx));
  const unpairedCand = addedCand.filter((_, idx) => !usedCand.has(idx));
  return { pairs, unpairedOrig, unpairedCand };
}

function formatChangedDetail(
  kind: FactDriftItem["kind"],
  original: string,
  candidate: string,
  isEn: boolean
): string {
  if (isEn) {
    switch (kind) {
      case "number":
        return `Number changed from "${original}" to "${candidate}"`;
      case "date":
        return `Date changed from "${original}" to "${candidate}"`;
      case "docNo":
        return `Document No. changed from "${original}" to "${candidate}"`;
      case "quote":
        return `Quoted title changed from "${original}" to "${candidate}"`;
    }
  }
  switch (kind) {
    case "number":
      return `数值由「${original}」变为「${candidate}」`;
    case "date":
      return `日期由「${original}」变为「${candidate}」`;
    case "docNo":
      return `发文字号由「${original}」变为「${candidate}」`;
    case "quote":
      return `引用名称由「${original}」变为「${candidate}」`;
  }
}

function formatAddedDetail(
  kind: Exclude<FactDriftItem["kind"], "quote">,
  candidate: string,
  isEn: boolean
): string {
  if (isEn) {
    switch (kind) {
      case "number":
        return `Added new number "${candidate}" not present in original`;
      case "date":
        return `Added new date "${candidate}" not present in original`;
      case "docNo":
        return `Added new document No. "${candidate}" not present in original`;
    }
  }
  switch (kind) {
    case "number":
      return `新增原文未出现的数值「${candidate}」`;
    case "date":
      return `新增原文未出现的日期「${candidate}」`;
    case "docNo":
      return `新增原文未出现的发文字号「${candidate}」`;
  }
}

function formatRemovedDetail(original: string, isEn: boolean): string {
  return isEn
    ? `Original fact "${original}" was removed`
    : `原稿「${original}」在改写中被删除`;
}

function findUnambiguousNumberRestorePairs(
  original: string,
  candidate: string
): TokenPair[] {
  const origNumbers = extractTokens(original).number;
  const candNumbers = extractTokens(candidate).number;
  const { missingOrig, addedCand } = diffTokenLists(origNumbers, candNumbers);

  if (missingOrig.length === 0 || missingOrig.length !== addedCand.length) {
    return [];
  }

  const { pairs } = pairDriftedTokens(
    missingOrig,
    addedCand,
    original.length,
    candidate.length
  );
  if (pairs.length !== missingOrig.length) {
    return [];
  }

  const safePairs: TokenPair[] = [];
  for (const pair of pairs) {
    if (pair.orig.normUnit !== pair.cand.normUnit) continue;
    if (pairs.length > 1 && pair.relDist > 0.45) continue;
    safePairs.push(pair);
  }
  return safePairs;
}

export function inspectFactDrift(
  original: string,
  candidate: string,
  isEn = false
): FactGuardResult {
  const origText = String(original ?? "");
  const candText = String(candidate ?? "");
  if (!origText.trim() || !candText.trim()) {
    return { hasDrift: false, drifts: [], canAutoRestore: false };
  }

  const origTokens = extractTokens(origText);
  const candTokens = extractTokens(candText);
  const drifts: FactDriftItem[] = [];
  const kinds: readonly FactDriftItem["kind"][] = [
    "docNo",
    "date",
    "number",
    "quote",
  ];

  for (const kind of kinds) {
    const { missingOrig, addedCand } = diffTokenLists(
      origTokens[kind],
      candTokens[kind]
    );
    const { pairs, unpairedOrig, unpairedCand } = pairDriftedTokens(
      missingOrig,
      addedCand,
      origText.length,
      candText.length
    );

    for (const pair of pairs) {
      drifts.push({
        kind,
        original: pair.orig.raw,
        candidate: pair.cand.raw,
        detail: formatChangedDetail(kind, pair.orig.raw, pair.cand.raw, isEn),
      });
    }

    for (const removed of unpairedOrig) {
      drifts.push({
        kind,
        original: removed.raw,
        candidate: undefined,
        detail: formatRemovedDetail(removed.raw, isEn),
      });
    }

    if (kind !== "quote") {
      for (const added of unpairedCand) {
        drifts.push({
          kind,
          original: "",
          candidate: added.raw,
          detail: formatAddedDetail(kind, added.raw, isEn),
        });
      }
    }
  }

  const canAutoRestore =
    drifts.length > 0 &&
    findUnambiguousNumberRestorePairs(origText, candText).length > 0;

  return {
    hasDrift: drifts.length > 0,
    drifts,
    canAutoRestore,
  };
}

export function restoreDriftedNumbers(
  original: string,
  candidate: string
): { text: string; restoredCount: number } {
  const origText = String(original ?? "");
  const candText = String(candidate ?? "");
  if (!origText.trim() || !candText.trim()) {
    return { text: candText, restoredCount: 0 };
  }

  const pairs = findUnambiguousNumberRestorePairs(origText, candText);
  if (pairs.length === 0) {
    return { text: candText, restoredCount: 0 };
  }

  // Apply replacements from right to left so offsets stay valid.
  const sorted = [...pairs].sort((a, b) => b.cand.start - a.cand.start);
  let text = candText;
  let restoredCount = 0;

  for (const { orig, cand } of sorted) {
    let replaceStart = cand.start;
    const replaceEnd = cand.end;

    // Strip hallucinated approximation prefix ("约"/"大约"/"近") added by AI
    // when the original number had no such prefix.
    const candBefore = text.slice(Math.max(0, replaceStart - 3), replaceStart);
    const origBefore = origText.slice(Math.max(0, orig.start - 3), orig.start);
    const candApprox = candBefore.match(APPROX_PREFIX_RE);
    if (candApprox && !APPROX_PREFIX_RE.test(origBefore)) {
      replaceStart -= candApprox[0].length;
    }

    if (text.slice(cand.start, cand.end) !== cand.raw) continue;
    text = text.slice(0, replaceStart) + orig.raw + text.slice(replaceEnd);
    restoredCount += 1;
  }

  return { text, restoredCount };
}
