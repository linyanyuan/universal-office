import { strFromU8, unzipSync } from "fflate";
import type { HostContext, OpenedFileHandle } from "@uoffice/plugin-sdk";
import { getOfficialDocLocale, ot } from "./i18n";
import { scanDocxBytesForSecrets, type SecretHit } from "./security/secretGate";
import type {
  OfficialDocKind,
  OfficialDocMeta,
  ParsedImportedDocument,
} from "./types";

const DOC_NO_LINE_RE =
  /^([\u4e00-\u9fffA-Za-z0-9]{1,18}\s*[〔\[\(（【]\s*\d{4}\s*[〕\]\)）】]\s*第?\s*\d+\s*号)(?:\s+签发人[：:]\s*(.+))?$/;
const DATE_LINE_RE =
  /^(?:\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日|\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|[二〇○零一二三四五六七八九十]{4}\s*年\s*[一二三四五六七八九十]{1,2}\s*月\s*[一二三四五六七八九十廿]{1,3}\s*日)$/;
const PRINT_INFO_LINE_RE =
  /^.{2,36}\s+(?:\d{4}年\d{1,2}月\d{1,2}日|[二〇○零一二三四五六七八九]{4}年[一二三四五六七八九十]{1,2}月[一二三四五六七八九十廿]{1,3}日)\s*印发$/;
const CC_LINE_RE = /^抄送[：:]\s*(.+)$/;
const FOOTNOTE_LINE_RE =
  /^[（(](?:联系人|此件|主动公开|依申请公开|不予公开)[^）)]*[）)]$/;
const DECORATIVE_RED_DIVIDER_RE = /^[★☆─━—\-]+$/;
const RECIPIENT_LINE_RE = /^[^。！？；]{1,48}[：:]$/;
const HEADER_SUFFIX_RE = /(?:文件|会议纪要)$/;
const LETTER_HEADER_RE = /^[^\s，。；：、]{2,26}函$/;
const TITLE_END_RE =
  /(?:通知|通报|请示|报告|函|纪要|方案|总结|讲话稿|发言稿|讲话|办法|意见|规定|决定|公告|通告|批复|议案|材料)$/;
const CLOSING_LINE_RE = /^(?:特此|妥否|请批|盼复|此致|敬礼|专此|附[:：]|附件|抄送[：:]|印发)/;
const NON_SIGNER_LINE_RE =
  /^(?:特此|妥否|请批|盼复|此致|敬礼|专此|附[:：]|附件|抄送[：:]|主送[：:]|签发人[：:]|印发|联系人[：:]|联系电话[：:]|[（(](?:联系人|此件|主动公开|依申请公开|不予公开)|[一二三四五六七八九十百]+、|[（(][一二三四五六七八九十百]+[）)]|\d+[.．]|#)/;
const COLOPHON_LINE_RE = /^(?:抄送[：:]|主送[：:]|.{2,24}印发$)/;
const FLUSH_LEFT_LABEL_RE =
  /^(?:附件[：:\s]|附[：:]|抄送[：:]|签发人[：:]|联系人[：:]|联系电话[：:]|主送[：:]|（联系人|（此件|（主动公开|（依申请公开)/;
const LEVEL_HEADING_OR_PROSE_START_RE =
  /^(?:[一二三四五六七八九十百]+、|[（(][一二三四五六七八九十百]+[）)]|\d+[.．、]|[（(]\d+[）)]|[\u4e00-\u9fff“「《])/;

type ParaAlign = "left" | "center" | "right" | "both" | null;

interface StyleProps {
  jc?: ParaAlign;
  hasFirstLineIndent?: boolean;
  maxFontHalfPt?: number;
  basedOn?: string;
}

interface ImportedParagraph {
  text: string;
  jc: ParaAlign;
  hasFirstLineIndent: boolean;
  hasRedColor: boolean;
  hasRedBottomBorder: boolean;
  maxFontHalfPt: number;
  fromTable: boolean;
}

const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";

function getWAttr(el: Element, attr: string): string | null {
  return (
    el.getAttribute(`w:${attr}`) ??
    el.getAttributeNS(W_NS, attr) ??
    el.getAttribute(attr)
  );
}

function localTag(node: Node): string {
  if (node.nodeType !== 1) return "";
  const el = node as Element;
  return el.localName || el.nodeName.split(":").pop() || "";
}

function directChildrenByTag(parent: Element, tag: string): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < parent.childNodes.length; i++) {
    const child = parent.childNodes[i];
    if (localTag(child) === tag) {
      out.push(child as Element);
    }
  }
  return out;
}

function firstDirectChild(parent: Element, tag: string): Element | null {
  for (let i = 0; i < parent.childNodes.length; i++) {
    const child = parent.childNodes[i];
    if (localTag(child) === tag) {
      return child as Element;
    }
  }
  return null;
}

function stripFileExtension(fileName: string): string {
  return fileName.replace(/\.(?:docx|txt|md)$/i, "").trim();
}

function getFileExtension(fileName: string, explicitExt?: string): string {
  const fromExplicit = (explicitExt ?? "").replace(/^\./, "").trim().toLowerCase();
  if (fromExplicit) return fromExplicit;
  const match = fileName.match(/\.([a-z0-9]+)$/i);
  return match ? match[1].toLowerCase() : "";
}

function decodeTextBytes(bytes: Uint8Array): string {
  if (
    bytes.length >= 3 &&
    bytes[0] === 0xef &&
    bytes[1] === 0xbb &&
    bytes[2] === 0xbf
  ) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  const utf8Text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  if (utf8Text.includes("\uFFFD")) {
    try {
      return new TextDecoder("gb18030").decode(bytes);
    } catch {
      return utf8Text;
    }
  }
  return utf8Text;
}

function isRedHexColor(hexRaw: string | null): boolean {
  if (!hexRaw) return false;
  const hex = hexRaw.replace(/^#/, "").trim();
  if (!/^[0-9a-f]{6}$/i.test(hex)) return false;
  const r = Number.parseInt(hex.slice(0, 2), 16);
  const g = Number.parseInt(hex.slice(2, 4), 16);
  const b = Number.parseInt(hex.slice(4, 6), 16);
  return r >= 160 && g <= 90 && b <= 90;
}

function normalizeJc(raw: string | null): ParaAlign {
  if (!raw) return null;
  const v = raw.trim().toLowerCase();
  if (v === "center") return "center";
  if (v === "right" || v === "end") return "right";
  if (v === "left" || v === "start") return "left";
  if (v === "both" || v === "distribute") return "both";
  return null;
}

function parseIndentFromPpr(pPr: Element | null): boolean | undefined {
  if (!pPr) return undefined;
  const ind = firstDirectChild(pPr, "ind");
  if (!ind) return undefined;
  const firstLine = Number(getWAttr(ind, "firstLine") ?? "0");
  const firstLineChars = Number(getWAttr(ind, "firstLineChars") ?? "0");
  const hanging = Number(getWAttr(ind, "hanging") ?? "0");
  const hangingChars = Number(getWAttr(ind, "hangingChars") ?? "0");
  if (hanging > 0 || hangingChars > 0) return false;
  if (firstLine > 0 || firstLineChars > 0) return true;
  if (
    getWAttr(ind, "firstLine") === "0" ||
    getWAttr(ind, "firstLineChars") === "0"
  ) {
    return false;
  }
  return undefined;
}

function parseMaxFontSizeFromRpr(rPr: Element | null): number {
  if (!rPr) return 0;
  let maxSz = 0;
  for (const tag of ["sz", "szCs"]) {
    const el = firstDirectChild(rPr, tag);
    if (el) {
      const n = Number(getWAttr(el, "val") ?? "0");
      if (Number.isFinite(n) && n > maxSz) maxSz = n;
    }
  }
  return maxSz;
}

function parseStylesMap(
  files: Record<string, Uint8Array>,
  parser: DOMParser
): { styles: Map<string, StyleProps>; defaultParaStyleId: string | null } {
  const styles = new Map<string, StyleProps>();
  let defaultParaStyleId: string | null = null;

  const styleKey =
    (files["word/styles.xml"] && "word/styles.xml") ||
    Object.keys(files).find((k) => k.toLowerCase() === "word/styles.xml");
  if (!styleKey) return { styles, defaultParaStyleId };

  try {
    const xml = strFromU8(files[styleKey]);
    const doc = parser.parseFromString(xml, "application/xml");
    if (doc.getElementsByTagName("parsererror").length > 0) {
      return { styles, defaultParaStyleId };
    }

    const styleNodes = Array.from(doc.getElementsByTagNameNS("*", "style"));
    for (const sEl of styleNodes) {
      const type = getWAttr(sEl, "type");
      if (type && type !== "paragraph") continue;
      const id = getWAttr(sEl, "styleId");
      if (!id) continue;
      if (getWAttr(sEl, "default") === "1") {
        defaultParaStyleId = id;
      }
      const pPr = firstDirectChild(sEl, "pPr");
      const rPr = firstDirectChild(sEl, "rPr");
      const jcEl = pPr ? firstDirectChild(pPr, "jc") : null;
      const basedOnEl = firstDirectChild(sEl, "basedOn");
      styles.set(id, {
        jc: normalizeJc(jcEl ? getWAttr(jcEl, "val") : null),
        hasFirstLineIndent: parseIndentFromPpr(pPr),
        maxFontHalfPt: parseMaxFontSizeFromRpr(rPr),
        basedOn: basedOnEl ? getWAttr(basedOnEl, "val") ?? undefined : undefined,
      });
    }
  } catch {
    // Ignore malformed optional styles.xml
  }

  return { styles, defaultParaStyleId };
}

function resolveStyleProps(
  styleId: string | null,
  styles: Map<string, StyleProps>,
  defaultParaStyleId: string | null
): StyleProps {
  const chain: StyleProps[] = [];
  const visited = new Set<string>();
  let cur: string | null | undefined = styleId || defaultParaStyleId;
  while (cur && !visited.has(cur)) {
    visited.add(cur);
    const entry = styles.get(cur);
    if (!entry) break;
    chain.push(entry);
    cur = entry.basedOn;
  }
  // Merge from base to derived
  const merged: StyleProps = {};
  for (let i = chain.length - 1; i >= 0; i--) {
    const item = chain[i];
    if (item.jc !== undefined && item.jc !== null) merged.jc = item.jc;
    if (item.hasFirstLineIndent !== undefined) {
      merged.hasFirstLineIndent = item.hasFirstLineIndent;
    }
    if (item.maxFontHalfPt && item.maxFontHalfPt > 0) {
      merged.maxFontHalfPt = item.maxFontHalfPt;
    }
  }
  return merged;
}

/**
 * Collect text and inline run signals from a <w:p> element.
 * Skips <w:del>, <w:delText>, <w:instrText>, <mc:Fallback>, and embedded drawings
 * (except extracting textbox content separately via extractTextBoxParagraphs).
 */
function collectRunSignals(
  node: Node,
  outText: string[],
  signals: { hasRed: boolean; maxSz: number }
): void {
  if (node.nodeType !== 1) return;
  const el = node as Element;
  const tag = localTag(el);

  // Skip tracked deletions, field instructions, Fallback duplicates, and nested paragraphs/drawings
  if (
    tag === "del" ||
    tag === "delText" ||
    tag === "instrText" ||
    tag === "Fallback" ||
    tag === "pPr" ||
    tag === "drawing" ||
    tag === "pict" ||
    tag === "object"
  ) {
    return;
  }

  if (tag === "rPr") {
    const colorEl = firstDirectChild(el, "color");
    if (colorEl && isRedHexColor(getWAttr(colorEl, "val"))) {
      signals.hasRed = true;
    }
    const sz = parseMaxFontSizeFromRpr(el);
    if (sz > signals.maxSz) signals.maxSz = sz;
    return;
  }

  if (tag === "t") {
    outText.push(el.textContent ?? "");
    return;
  }
  if (tag === "tab") {
    outText.push("\t");
    return;
  }
  if (tag === "br" || tag === "cr") {
    outText.push("\n");
    return;
  }

  for (let i = 0; i < el.childNodes.length; i++) {
    const child = el.childNodes[i];
    if (child.nodeType === 1) {
      const childTag = localTag(child);
      if (childTag === "p") continue;
      collectRunSignals(child, outText, signals);
    }
  }
}

function extractTextBoxParagraphs(
  node: Node,
  out: Element[]
): void {
  if (node.nodeType !== 1) return;
  const el = node as Element;
  const tag = localTag(el);
  if (tag === "Fallback" || tag === "del") return;
  if (tag === "txbxContent") {
    for (let i = 0; i < el.childNodes.length; i++) {
      const child = el.childNodes[i];
      if (localTag(child) === "p") {
        out.push(child as Element);
      }
    }
    return;
  }
  for (let i = 0; i < el.childNodes.length; i++) {
    extractTextBoxParagraphs(el.childNodes[i], out);
  }
}

function parseParagraphElement(
  pEl: Element,
  styles: Map<string, StyleProps>,
  defaultParaStyleId: string | null,
  fromTable = false
): ImportedParagraph[] {
  const pPr = firstDirectChild(pEl, "pPr");
  const pStyleEl = pPr ? firstDirectChild(pPr, "pStyle") : null;
  const styleId = pStyleEl ? getWAttr(pStyleEl, "val") : null;
  const inherited = resolveStyleProps(styleId, styles, defaultParaStyleId);

  const jcEl = pPr ? firstDirectChild(pPr, "jc") : null;
  const jc: ParaAlign =
    normalizeJc(jcEl ? getWAttr(jcEl, "val") : null) ?? inherited.jc ?? null;

  const directIndent = parseIndentFromPpr(pPr);
  const hasFirstLineIndent =
    directIndent !== undefined
      ? directIndent
      : Boolean(inherited.hasFirstLineIndent);

  let hasRedBottomBorder = false;
  const pBdr = pPr ? firstDirectChild(pPr, "pBdr") : null;
  if (pBdr) {
    const bottom = firstDirectChild(pBdr, "bottom");
    if (bottom && isRedHexColor(getWAttr(bottom, "color"))) {
      hasRedBottomBorder = true;
    }
  }

  const pRpr = pPr ? firstDirectChild(pPr, "rPr") : null;
  const signals = {
    hasRed: false,
    maxSz: Math.max(parseMaxFontSizeFromRpr(pRpr), inherited.maxFontHalfPt ?? 0),
  };
  if (pRpr) {
    const c = firstDirectChild(pRpr, "color");
    if (c && isRedHexColor(getWAttr(c, "val"))) {
      signals.hasRed = true;
    }
  }

  const textParts: string[] = [];
  collectRunSignals(pEl, textParts, signals);
  const merged = textParts.join("").replace(/\r\n?/g, "\n");
  const splitLines = merged.split("\n");

  const results: ImportedParagraph[] = [];
  for (const line of splitLines) {
    results.push({
      text: line.replace(/[\t ]+$/g, ""),
      jc,
      hasFirstLineIndent,
      hasRedColor: signals.hasRed,
      hasRedBottomBorder,
      maxFontHalfPt: signals.maxSz,
      fromTable,
    });
  }

  // Also capture paragraphs from textboxes (e.g., red-header or signoff boxes) without duplicating mc:Fallback
  const txbxParas: Element[] = [];
  for (let i = 0; i < pEl.childNodes.length; i++) {
    const child = pEl.childNodes[i];
    const tag = localTag(child);
    if (tag === "r" || tag === "AlternateContent") {
      extractTextBoxParagraphs(child, txbxParas);
    }
  }
  for (const tbP of txbxParas) {
    const sub = parseParagraphElement(tbP, styles, defaultParaStyleId, fromTable);
    for (const item of sub) {
      if (item.text.trim()) results.push(item);
    }
  }

  return results;
}

function parseTableElement(
  tblEl: Element,
  styles: Map<string, StyleProps>,
  defaultParaStyleId: string | null
): ImportedParagraph[] {
  const rows = directChildrenByTag(tblEl, "tr");
  const results: ImportedParagraph[] = [];

  for (const tr of rows) {
    const cells = directChildrenByTag(tr, "tc");
    const cellEntries: Array<{ text: string; para: ImportedParagraph | null }> = [];

    for (const tc of cells) {
      const cellParas = directChildrenByTag(tc, "p");
      const pieces: string[] = [];
      let firstPara: ImportedParagraph | null = null;
      for (const cp of cellParas) {
        const parsed = parseParagraphElement(cp, styles, defaultParaStyleId, true);
        for (const item of parsed) {
          const t = item.text.trim();
          if (t) {
            if (!firstPara) firstPara = item;
            pieces.push(t);
          }
        }
      }
      const joined = pieces.join(" ").trim();
      if (joined) {
        cellEntries.push({ text: joined, para: firstPara });
      }
    }

    if (cellEntries.length === 0) continue;

    // 1-cell row or 2-cell borderless header/meta row (e.g. docNo + signer, or colophon)
    const joinedText =
      cellEntries.length === 1
        ? cellEntries[0].text
        : cellEntries.length === 2
          ? `${cellEntries[0].text}　　${cellEntries[1].text}`
          : cellEntries.map((c) => c.text).join("　|　");

    const lead = cellEntries[0].para;
    const anyRed = cellEntries.some((c) => c.para?.hasRedColor);
    const maxSz = Math.max(0, ...cellEntries.map((c) => c.para?.maxFontHalfPt ?? 0));

    results.push({
      text: joinedText,
      jc: cellEntries.length === 1 ? lead?.jc ?? null : null,
      hasFirstLineIndent: false,
      hasRedColor: anyRed,
      hasRedBottomBorder: cellEntries.some((c) => c.para?.hasRedBottomBorder),
      maxFontHalfPt: maxSz,
      fromTable: true,
    });
  }

  return results;
}

function inferOfficialDocKind(
  title: string,
  header: string,
  docNo: string,
  body: string,
  fileName: string
): OfficialDocKind {
  const matchBySuffix = (value: string): OfficialDocKind | null => {
    const clean = value.trim().replace(/[》”"」』）)\s。！？]+$/, "");
    if (!clean) return null;
    if (clean.endsWith("请示")) return "请示";
    if (clean.endsWith("通报")) return "通报";
    if (clean.endsWith("报告")) return "报告";
    if (clean.endsWith("纪要")) return "纪要";
    if (clean.endsWith("通知")) return "通知";
    if (clean.endsWith("函")) return "函";
    if (clean.endsWith("工作方案") || clean.endsWith("方案")) return "工作方案";
    if (clean.endsWith("工作总结") || clean.endsWith("总结")) return "工作总结";
    if (clean.endsWith("讲话稿") || clean.endsWith("发言稿") || clean.endsWith("讲话")) {
      return "讲话稿";
    }
    return null;
  };

  const matchByContains = (value: string): OfficialDocKind | null => {
    if (!value) return null;
    if (value.includes("请示")) return "请示";
    if (value.includes("通报")) return "通报";
    if (value.includes("报告")) return "报告";
    if (value.includes("纪要")) return "纪要";
    if (value.includes("工作方案")) return "工作方案";
    if (value.includes("工作总结")) return "工作总结";
    if (value.includes("讲话稿")) return "讲话稿";
    if (value.includes("通知")) return "通知";
    if (/(?:公函|复函|去函|商洽函|征求意见函)/.test(value)) return "函";
    return null;
  };

  const compactTitle = title.replace(/\s+/g, "");
  const fromTitle = matchBySuffix(compactTitle) ?? matchByContains(compactTitle);
  if (fromTitle) return fromTitle;

  const fromHeader = matchBySuffix(header) ?? matchByContains(header);
  if (fromHeader) return fromHeader;

  if (docNo) {
    const prefix = docNo.split(/[〔\[\(（【]/)[0] ?? "";
    if (prefix.endsWith("请")) return "请示";
    if (prefix.endsWith("报")) return "报告";
    if (prefix.endsWith("纪")) return "纪要";
    if (prefix.endsWith("函")) return "函";
    if (prefix.endsWith("通")) return "通知";
  }

  const fileTitle = stripFileExtension(fileName);
  const fromFile = matchBySuffix(fileTitle) ?? matchByContains(fileTitle);
  if (fromFile) return fromFile;

  const tail = body.slice(-160);
  if (/妥否，请批示|请予批准/.test(tail)) return "请示";
  if (/特此报告|专此报告/.test(tail)) return "报告";
  if (/特此通知/.test(tail)) return "通知";
  if (/盼复|为荷|专此函达/.test(tail)) return "函";

  return "通用材料";
}

function formatBodyParagraph(para: ImportedParagraph, isDocx: boolean): string {
  const raw = para.text.replace(/[\t ]+$/g, "");
  const trimmed = raw.trim();
  if (!trimmed) return "";

  // Preserve tables, centered sub-headings, right-aligned lines, and flush-left official labels verbatim
  if (
    para.fromTable ||
    para.jc === "center" ||
    para.jc === "right" ||
    FLUSH_LEFT_LABEL_RE.test(trimmed) ||
    COLOPHON_LINE_RE.test(trimmed)
  ) {
    return trimmed;
  }

  // Already indented with full-width CJK space (\u3000) or tab
  if (/^\u3000+/.test(raw)) {
    // Normalize mixed "\u3000  " artifacts to clean "\u3000\u3000"
    return `\u3000\u3000${trimmed}`;
  }
  if (/^\t+/.test(raw)) {
    return `\u3000\u3000${trimmed}`;
  }

  // Normalize leading 2..8 ASCII spaces used as pseudo-indent in Word/text drafts to standard 2-char CJK indent
  if (/^ {2,8}\S/.test(raw)) {
    return `\u3000\u3000${trimmed}`;
  }

  // Faithful Word OOXML first-line indent (from direct <w:ind> or styles.xml inheritance)
  if (isDocx && para.hasFirstLineIndent) {
    return `\u3000\u3000${trimmed}`;
  }

  // For imported Word official docs whose paragraphs are justified/left Chinese prose or standard heading levels without explicit flush-left rule
  if (
    isDocx &&
    para.jc !== "left" &&
    trimmed.length >= 4 &&
    LEVEL_HEADING_OR_PROSE_START_RE.test(trimmed)
  ) {
    return `\u3000\u3000${trimmed}`;
  }

  return trimmed;
}

function extractStructuredParagraphs(
  rawParagraphs: ImportedParagraph[],
  fileName: string,
  isDocx: boolean
): ParsedImportedDocument {
  const fallbackTitle = stripFileExtension(fileName);
  const meta: Partial<OfficialDocMeta> = {};

  // Trim outer blank lines
  const paragraphs = [...rawParagraphs];
  while (paragraphs.length > 0 && !paragraphs[0].text.trim()) {
    paragraphs.shift();
  }
  while (paragraphs.length > 0 && !paragraphs[paragraphs.length - 1].text.trim()) {
    paragraphs.pop();
  }

  if (paragraphs.length === 0) {
    return {
      title: fallbackTitle,
      text: "",
      kind: "通用材料",
      meta: {},
      sourceFileName: fileName,
    };
  }

  const nextNonEmpty = (start: number): number => {
    for (let i = start; i < paragraphs.length; i++) {
      if (paragraphs[i].text.trim()) return i;
    }
    return -1;
  };

  let cursor = 0;

  // 1. Optional Red Header (发文机关标志) — supports 1-2 consecutive red/banner lines
  const firstIdx = nextNonEmpty(cursor);
  if (firstIdx !== -1) {
    const first = paragraphs[firstIdx];
    const firstTrim = first.text.trim();
    const secondIdx = nextNonEmpty(firstIdx + 1);
    const second = secondIdx !== -1 ? paragraphs[secondIdx] : null;
    const secondTrim = second ? second.text.trim() : "";

    const looksLikeHeader =
      (first.hasRedColor &&
        firstTrim.length <= 40 &&
        !DOC_NO_LINE_RE.test(firstTrim) &&
        !(firstTrim.startsWith("关于") && TITLE_END_RE.test(firstTrim))) ||
      (HEADER_SUFFIX_RE.test(firstTrim) && firstTrim.length <= 38 && secondIdx !== -1) ||
      (LETTER_HEADER_RE.test(firstTrim) && DOC_NO_LINE_RE.test(secondTrim)) ||
      (isDocx &&
        first.jc === "center" &&
        first.maxFontHalfPt >= 48 &&
        firstTrim.length <= 36 &&
        secondIdx !== -1 &&
        !TITLE_END_RE.test(firstTrim));

    if (looksLikeHeader) {
      const headerParts = [firstTrim];
      cursor = firstIdx + 1;

      // Joint red header spanning 2 red lines before docNo / red rule
      if (
        second &&
        second.hasRedColor &&
        secondTrim.length <= 36 &&
        !DOC_NO_LINE_RE.test(secondTrim) &&
        !TITLE_END_RE.test(secondTrim) &&
        secondIdx === firstIdx + 1
      ) {
        headerParts.push(secondTrim);
        cursor = secondIdx + 1;
      }

      meta.header = headerParts.join("\n");
      meta.redHeaderEnabled = true;
    }
  }

  // 2. Optional Document Number (发文字号) & Upward Issuer (签发人)
  const skipDecorativeRedDivider = () => {
    const idx = nextNonEmpty(cursor);
    if (idx === -1) return;
    const p = paragraphs[idx];
    const t = p.text.trim();
    if (
      DECORATIVE_RED_DIVIDER_RE.test(t) &&
      (p.hasRedColor || p.hasRedBottomBorder || p.fromTable)
    ) {
      meta.redHeaderEnabled = true;
      cursor = idx + 1;
    }
  };

  skipDecorativeRedDivider();

  const maybeDocNoIdx = nextNonEmpty(cursor);
  if (maybeDocNoIdx !== -1) {
    const candidate = paragraphs[maybeDocNoIdx].text.trim();
    const docNoMatch = DOC_NO_LINE_RE.exec(candidate);
    if (docNoMatch) {
      meta.docNo = docNoMatch[1].trim();
      const parsedIssuer = docNoMatch[2]?.trim();
      if (parsedIssuer) {
        meta.issuer = parsedIssuer;
      }
      if (meta.header || paragraphs[maybeDocNoIdx].hasRedBottomBorder) {
        meta.redHeaderEnabled = true;
      }
      cursor = maybeDocNoIdx + 1;
    }
  }

  skipDecorativeRedDivider();

  // 3. Title (公文标题) — supports multi-line centered titles cleanly!
  let title = fallbackTitle;
  const maybeTitleIdx = nextNonEmpty(cursor);
  if (maybeTitleIdx !== -1) {
    const titlePara = paragraphs[maybeTitleIdx];
    const rawCandidate = titlePara.text.trim();
    const mdHeadingMatch = rawCandidate.match(/^#{1,3}\s+(.+)$/);
    const candidate = mdHeadingMatch ? mdHeadingMatch[1].trim() : rawCandidate;

    const looksLikeRecipientLine =
      RECIPIENT_LINE_RE.test(candidate) || candidate.startsWith("参会人员：");

    const looksLikeTitle =
      Boolean(mdHeadingMatch) ||
      (!looksLikeRecipientLine &&
        candidate.length >= 2 &&
        candidate.length <= 80 &&
        !/[。；：:]$/.test(candidate) &&
        (titlePara.jc === "center" ||
          titlePara.maxFontHalfPt >= 38 ||
          candidate.startsWith("关于") ||
          TITLE_END_RE.test(candidate) ||
          Boolean(meta.header || meta.docNo)));

    if (looksLikeTitle) {
      const titleLines = [candidate];
      cursor = maybeTitleIdx + 1;

      // Merge up to 2 continuation lines of a multi-line centered/large official title
      if (!TITLE_END_RE.test(candidate)) {
        for (let extra = 0; extra < 2; extra++) {
          const nextIdx = nextNonEmpty(cursor);
          if (nextIdx === -1) break;
          // Stop if separated by more than 1 blank line
          if (nextIdx - cursor > 1) break;
          const nextPara = paragraphs[nextIdx];
          const nextText = nextPara.text.trim();
          const isContinuation =
            nextText.length >= 2 &&
            nextText.length <= 44 &&
            !RECIPIENT_LINE_RE.test(nextText) &&
            !DOC_NO_LINE_RE.test(nextText) &&
            !DATE_LINE_RE.test(nextText) &&
            !/[。；：:]$/.test(nextText) &&
            (nextPara.jc === "center" ||
              nextPara.maxFontHalfPt >= 38 ||
              TITLE_END_RE.test(nextText));

          if (!isContinuation) break;
          titleLines.push(nextText);
          cursor = nextIdx + 1;
          if (TITLE_END_RE.test(nextText)) break;
        }
      }

      title = titleLines.join("\n");
    }
  }

  // 4. Optional Recipient (主送机关)
  const maybeRecipientIdx = nextNonEmpty(cursor);
  if (maybeRecipientIdx !== -1) {
    const recPara = paragraphs[maybeRecipientIdx];
    const candidate = recPara.text.trim();
    const isRecipient =
      (RECIPIENT_LINE_RE.test(candidate) &&
        candidate.length <= 60 &&
        recPara.jc !== "center" &&
        recPara.jc !== "right") ||
      (candidate.startsWith("参会人员：") && candidate.length <= 80);
    if (isRecipient && nextNonEmpty(maybeRecipientIdx + 1) !== -1) {
      meta.recipient = candidate;
      cursor = maybeRecipientIdx + 1;
    }
  }

  // Remaining body candidate paragraphs
  const bodyParas = paragraphs.slice(cursor);
  while (bodyParas.length > 0 && !bodyParas[0].text.trim()) bodyParas.shift();
  while (bodyParas.length > 0 && !bodyParas[bodyParas.length - 1].text.trim()) {
    bodyParas.pop();
  }

  // 5. Optional Colophon (版记: 印发信息 / 抄送), Footnote (附注), and Footer (成文日期 & 发文机关署名)
  let peeledTrailingMeta = true;
  while (peeledTrailingMeta && bodyParas.length >= 2) {
    peeledTrailingMeta = false;
    while (bodyParas.length > 0 && !bodyParas[bodyParas.length - 1].text.trim()) {
      bodyParas.pop();
    }
    if (bodyParas.length < 2) break;

    const lastTrim = bodyParas[bodyParas.length - 1].text.trim();
    if (!meta.printInfo && PRINT_INFO_LINE_RE.test(lastTrim)) {
      meta.printInfo = lastTrim;
      bodyParas.pop();
      peeledTrailingMeta = true;
      continue;
    }
    const ccMatch = CC_LINE_RE.exec(lastTrim);
    if (!meta.cc && ccMatch) {
      meta.cc = ccMatch[1].trim().replace(/[。．]+$/, "");
      bodyParas.pop();
      peeledTrailingMeta = true;
      continue;
    }
    if (!meta.footnote && FOOTNOTE_LINE_RE.test(lastTrim)) {
      meta.footnote = lastTrim.replace(/^\(/, "（").replace(/\)$/, "）");
      bodyParas.pop();
      peeledTrailingMeta = true;
      continue;
    }
  }
  while (bodyParas.length > 0 && !bodyParas[bodyParas.length - 1].text.trim()) {
    bodyParas.pop();
  }

  if (bodyParas.length >= 2) {
    const lastPara = bodyParas[bodyParas.length - 1];
    const lastTrim = lastPara.text.trim();
    if (DATE_LINE_RE.test(lastTrim)) {
      meta.date = lastTrim;
      bodyParas.pop();
      while (bodyParas.length > 0 && !bodyParas[bodyParas.length - 1].text.trim()) {
        bodyParas.pop();
      }
      if (bodyParas.length >= 2) {
        const signerPara = bodyParas[bodyParas.length - 1];
        const signerCandidate = signerPara.text.trim();
        if (
          signerCandidate.length >= 2 &&
          signerCandidate.length <= 36 &&
          !/[。！？；，]/.test(signerCandidate) &&
          !NON_SIGNER_LINE_RE.test(signerCandidate) &&
          !CLOSING_LINE_RE.test(signerCandidate) &&
          !FLUSH_LEFT_LABEL_RE.test(signerCandidate) &&
          !COLOPHON_LINE_RE.test(signerCandidate) &&
          (signerPara.jc === "right" || !isDocx || signerPara.jc !== "left")
        ) {
          meta.signer = signerCandidate;
          bodyParas.pop();
          while (
            bodyParas.length > 0 &&
            !bodyParas[bodyParas.length - 1].text.trim()
          ) {
            bodyParas.pop();
          }
        }
      }
    }
  }

  // Format body paragraphs while avoiding excessive blank-line inflation
  const formattedLines: string[] = [];
  let consecutiveBlanks = 0;

  // Detect if Word document used blank paragraphs between almost every single paragraph
  let nonEmptyCount = 0;
  let blankBetweenCount = 0;
  for (let i = 0; i < bodyParas.length; i++) {
    if (bodyParas[i].text.trim()) {
      nonEmptyCount++;
    } else if (i > 0 && i < bodyParas.length - 1) {
      blankBetweenCount++;
    }
  }
  const dropSpacerBlanks =
    isDocx && nonEmptyCount >= 4 && blankBetweenCount >= nonEmptyCount - 2;

  for (const para of bodyParas) {
    const line = formatBodyParagraph(para, isDocx);
    if (!line) {
      if (dropSpacerBlanks) continue;
      if (formattedLines.length > 0 && consecutiveBlanks === 0) {
        formattedLines.push("");
        consecutiveBlanks = 1;
      }
      continue;
    }
    formattedLines.push(line);
    consecutiveBlanks = 0;
  }

  const text = formattedLines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd();

  const kind = inferOfficialDocKind(
    title,
    meta.header ?? "",
    meta.docNo ?? "",
    text,
    fileName
  );

  return {
    title,
    text,
    kind,
    meta,
    sourceFileName: fileName,
  };
}

/**
 * Pure-JS OOXML (.docx) parser powered by fflate + DOMParser.
 * Traverses <w:body> children cleanly, resolves styles.xml inheritance,
 * skips <mc:Fallback> duplicates, preserves 2-char Chinese first-line indentation,
 * and handles multi-line centered official titles & tables accurately.
 */
export function parseDocxBytes(
  bytes: Uint8Array,
  fileName: string
): ParsedImportedDocument {
  const locale = getOfficialDocLocale();
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes);
  } catch {
    throw new Error(ot("import.corruptedDocx", undefined, locale));
  }

  const docXmlKey =
    (files["word/document.xml"] && "word/document.xml") ||
    Object.keys(files).find((k) => k.toLowerCase() === "word/document.xml");

  if (!docXmlKey) {
    throw new Error(ot("import.corruptedDocx", undefined, locale));
  }

  const xmlText = strFromU8(files[docXmlKey]);
  const parser = new DOMParser();
  const xmlDoc = parser.parseFromString(xmlText, "application/xml");

  if (xmlDoc.getElementsByTagName("parsererror").length > 0) {
    throw new Error(ot("import.corruptedDocx", undefined, locale));
  }

  const { styles, defaultParaStyleId } = parseStylesMap(files, parser);
  const bodyEl = xmlDoc.getElementsByTagNameNS("*", "body")[0];
  const paragraphs: ImportedParagraph[] = [];

  if (bodyEl) {
    for (let i = 0; i < bodyEl.childNodes.length; i++) {
      const child = bodyEl.childNodes[i];
      const tag = localTag(child);
      if (tag === "p") {
        paragraphs.push(
          ...parseParagraphElement(child as Element, styles, defaultParaStyleId, false)
        );
      } else if (tag === "tbl") {
        paragraphs.push(
          ...parseTableElement(child as Element, styles, defaultParaStyleId)
        );
      } else if (tag === "sdt") {
        // Structured document tag wrapper (e.g. modern Word cover/header blocks)
        const sdtContent = firstDirectChild(child as Element, "sdtContent");
        if (sdtContent) {
          for (let j = 0; j < sdtContent.childNodes.length; j++) {
            const inner = sdtContent.childNodes[j];
            const innerTag = localTag(inner);
            if (innerTag === "p") {
              paragraphs.push(
                ...parseParagraphElement(inner as Element, styles, defaultParaStyleId, false)
              );
            } else if (innerTag === "tbl") {
              paragraphs.push(
                ...parseTableElement(inner as Element, styles, defaultParaStyleId)
              );
            }
          }
        }
      }
    }
  } else {
    const pNodes = Array.from(xmlDoc.getElementsByTagNameNS("*", "p"));
    for (const pEl of pNodes) {
      paragraphs.push(
        ...parseParagraphElement(pEl, styles, defaultParaStyleId, false)
      );
    }
  }

  const parsed = extractStructuredParagraphs(paragraphs, fileName, true);
  const secretHits = scanDocxBytesForSecrets(bytes);
  return {
    ...parsed,
    secretHits: secretHits.length > 0 ? secretHits : undefined,
  };
}

export function parseTextFileContent(
  content: string,
  fileName: string
): ParsedImportedDocument {
  const normalized = content
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n");
  const paragraphs: ImportedParagraph[] = normalized.split("\n").map((line) => ({
    text: line.replace(/[\t ]+$/g, ""),
    jc: null,
    hasFirstLineIndent: false,
    hasRedColor: false,
    hasRedBottomBorder: false,
    maxFontHalfPt: 0,
    fromTable: false,
  }));
  return extractStructuredParagraphs(paragraphs, fileName, false);
}

export function parseTextFileBytes(
  bytes: Uint8Array,
  fileName: string
): ParsedImportedDocument {
  const decoded = decodeTextBytes(bytes);
  return parseTextFileContent(decoded, fileName);
}

function pickFileViaBrowserInput(): Promise<ParsedImportedDocument | null> {
  if (typeof document === "undefined") {
    return Promise.resolve(null);
  }
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".docx,.txt,.md";
    input.style.display = "none";

    let settled = false;
    const cleanup = () => {
      input.remove();
    };

    input.addEventListener("cancel", () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(null);
    });

    input.addEventListener("change", () => {
      if (settled) return;
      settled = true;
      const file = input.files?.[0];
      cleanup();
      if (!file) {
        resolve(null);
        return;
      }
      file
        .arrayBuffer()
        .then((buf) => {
          const bytes = new Uint8Array(buf);
          const ext = getFileExtension(file.name);
          if (ext === "docx") {
            resolve(parseDocxBytes(bytes, file.name));
          } else if (ext === "txt" || ext === "md") {
            resolve(parseTextFileBytes(bytes, file.name));
          } else {
            reject(
              new Error(
                ot(
                  "import.unsupportedType",
                  { ext: ext || "?" },
                  getOfficialDocLocale()
                )
              )
            );
          }
        })
        .catch(reject);
    });

    document.body.appendChild(input);
    input.click();
  });
}

export async function importDocumentFromHandle(
  ctx: HostContext,
  handle: OpenedFileHandle
): Promise<ParsedImportedDocument> {
  const locale = ctx.ui.getLocale?.() ?? getOfficialDocLocale();
  const ext = getFileExtension(handle.name, handle.extension);
  if (ext !== "docx" && ext !== "txt" && ext !== "md") {
    throw new Error(
      ot("import.unsupportedType", { ext: ext || "?" }, locale)
    );
  }

  const bytes = await ctx.files.readBinary(handle);
  if (ext === "docx") {
    return parseDocxBytes(bytes, handle.name);
  }
  return parseTextFileBytes(bytes, handle.name);
}

export interface UploadedReferenceFile {
  id: string;
  name: string;
  content: string;
  charCount: number;
  source?: "file" | "note";
  noteId?: string;
  secretHits?: SecretHit[];
}

function buildReferenceFullText(parsed: ParsedImportedDocument): string {
  const parts: string[] = [];
  if (parsed.meta.header?.trim()) parts.push(parsed.meta.header.trim());
  if (parsed.meta.docNo?.trim()) parts.push(parsed.meta.docNo.trim());
  if (parsed.title?.trim()) parts.push(parsed.title.trim());
  if (parsed.meta.recipient?.trim()) parts.push(parsed.meta.recipient.trim());
  if (parsed.text?.trim()) parts.push(parsed.text.trim());
  if (parsed.meta.signer?.trim()) parts.push(parsed.meta.signer.trim());
  if (parsed.meta.date?.trim()) parts.push(parsed.meta.date.trim());
  return parts.join("\n").trim();
}

function pickMultipleReferenceFilesViaBrowser(): Promise<UploadedReferenceFile[]> {
  if (typeof document === "undefined") {
    return Promise.resolve([]);
  }
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = ".docx,.txt,.md";
    input.multiple = true;
    input.style.display = "none";

    let settled = false;
    const cleanup = () => input.remove();

    input.addEventListener("cancel", () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve([]);
    });

    input.addEventListener("change", () => {
      if (settled) return;
      settled = true;
      const files = Array.from(input.files ?? []);
      cleanup();
      if (files.length === 0) {
        resolve([]);
        return;
      }
      Promise.all(
        files.map(async (file, idx): Promise<UploadedReferenceFile | null> => {
          const ext = getFileExtension(file.name);
          if (ext !== "docx" && ext !== "txt" && ext !== "md") return null;
          const bytes = new Uint8Array(await file.arrayBuffer());
          const parsed =
            ext === "docx"
              ? parseDocxBytes(bytes, file.name)
              : parseTextFileBytes(bytes, file.name);
          const content = buildReferenceFullText(parsed);
          return {
            id: `ref-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
            name: file.name,
            content,
            charCount: content.replace(/\s/g, "").length,
            ...(parsed.secretHits && parsed.secretHits.length > 0
              ? { secretHits: parsed.secretHits }
              : {}),
          };
        })
      )
        .then((items) =>
          resolve(
            items.filter(
              (x): x is UploadedReferenceFile =>
                x !== null &&
                (x.content.length > 0 || (x.secretHits?.length ?? 0) > 0)
            )
          )
        )
        .catch(reject);
    });

    document.body.appendChild(input);
    input.click();
  });
}

export async function pickReferenceFiles(
  ctx: HostContext
): Promise<UploadedReferenceFile[]> {
  let handles: OpenedFileHandle[];
  try {
    handles = await ctx.files.pickFile({
      extensions: ["docx", "txt", "md"],
      multiple: true,
    });
  } catch {
    return pickMultipleReferenceFilesViaBrowser();
  }

  if (!handles || handles.length === 0) return [];
  const results: UploadedReferenceFile[] = [];
  for (let i = 0; i < handles.length; i++) {
    const handle = handles[i];
    const parsed = await importDocumentFromHandle(ctx, handle);
    const content = buildReferenceFullText(parsed);
    const hasSecretHits = Boolean(parsed.secretHits && parsed.secretHits.length > 0);
    if (!content && !hasSecretHits) continue;
    results.push({
      id: `ref-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 6)}`,
      name: handle.name,
      content,
      charCount: content.replace(/\s/g, "").length,
      ...(hasSecretHits ? { secretHits: parsed.secretHits } : {}),
    });
  }
  return results;
}

export async function importDocumentViaPicker(
  ctx: HostContext
): Promise<ParsedImportedDocument | null> {
  let handles: OpenedFileHandle[];
  try {
    handles = await ctx.files.pickFile({
      extensions: ["docx", "txt", "md"],
      multiple: false,
    });
  } catch {
    // Browser preview fallback when native file picker IPC is unavailable
    return pickFileViaBrowserInput();
  }

  if (!handles || handles.length === 0) {
    return null;
  }
  return importDocumentFromHandle(ctx, handles[0]);
}
