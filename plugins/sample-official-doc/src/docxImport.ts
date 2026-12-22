import { strFromU8, unzipSync } from "fflate";
import type { HostContext, OpenedFileHandle } from "@uoffice/plugin-sdk";
import { getOfficialDocLocale, ot } from "./i18n";
import type {
  OfficialDocKind,
  OfficialDocMeta,
  ParsedImportedDocument,
} from "./types";

const DOC_NO_LINE_RE =
  /^[\u4e00-\u9fffA-Za-z0-9]{1,16}\s*[〔\[\(（【]\s*\d{4}\s*[〕\]\)）】]\s*第?\s*\d+\s*号$/;
const DATE_LINE_RE =
  /^(?:\d{4}\s*年\s*\d{1,2}\s*月\s*\d{1,2}\s*日|\d{4}[-/]\d{1,2}[-/]\d{1,2})$/;
const RECIPIENT_LINE_RE = /^[^。！？；]{1,40}[：:]$/;
const HEADER_SUFFIX_RE = /(?:文件|会议纪要)$/;
const LETTER_HEADER_RE = /^[^\s，。；：、]{2,26}函$/;
const TITLE_END_RE =
  /(?:通知|通报|请示|报告|函|纪要|方案|总结|讲话稿|发言稿|讲话|办法|意见|规定|决定|公告|通告|批复|议案|材料)$/;
const CLOSING_LINE_RE = /^(?:特此|妥否|请批|盼复|此致|敬礼|专此|附[:：]|附件)/;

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

function collectParagraphText(node: Node, out: string[]): void {
  if (node.nodeType !== 1) return;
  const el = node as Element;
  const localName = el.localName || el.nodeName.split(":").pop() || "";

  // Skip tracked deletions and nested paragraph elements
  if (localName === "del" || localName === "delText") return;

  if (localName === "t") {
    out.push(el.textContent ?? "");
    return;
  }
  if (localName === "tab") {
    out.push("\t");
    return;
  }
  if (localName === "br" || localName === "cr") {
    out.push("\n");
    return;
  }

  for (let i = 0; i < el.childNodes.length; i++) {
    const child = el.childNodes[i];
    if (child.nodeType === 1) {
      const childLocal =
        (child as Element).localName ||
        (child as Element).nodeName.split(":").pop() ||
        "";
      if (childLocal === "p") continue;
      collectParagraphText(child, out);
    }
  }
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

function paragraphHasRedColor(pEl: Element): boolean {
  const colorNodes = pEl.getElementsByTagNameNS("*", "color");
  for (let i = 0; i < colorNodes.length; i++) {
    const node = colorNodes[i];
    const val =
      node.getAttribute("w:val") ??
      node.getAttributeNS(
        "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
        "val"
      ) ??
      node.getAttribute("val");
    if (isRedHexColor(val)) return true;
  }
  return false;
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

  const fromTitle = matchBySuffix(title) ?? matchByContains(title);
  if (fromTitle) return fromTitle;

  const fromHeader = matchBySuffix(header) ?? matchByContains(header);
  if (fromHeader) return fromHeader;

  if (docNo) {
    const prefix = docNo.split(/[〔\[\(（【]/)[0] ?? "";
    if (prefix.includes("请")) return "请示";
    if (prefix.includes("报")) return "报告";
    if (prefix.includes("纪")) return "纪要";
    if (prefix.includes("函")) return "函";
    if (prefix.includes("通")) return "通知";
  }

  const fileTitle = stripFileExtension(fileName);
  const fromFile = matchBySuffix(fileTitle) ?? matchByContains(fileTitle);
  if (fromFile) return fromFile;

  const tail = body.slice(-120);
  if (/妥否，请批示|请予批准/.test(tail)) return "请示";
  if (/特此报告|专此报告/.test(tail)) return "报告";
  if (/特此通知/.test(tail)) return "通知";
  if (/盼复|为荷|专此函达/.test(tail)) return "函";

  return "通用材料";
}

function extractStructuredDocument(
  rawLines: string[],
  fileName: string,
  hints?: { hasRedHeaderColor?: boolean }
): ParsedImportedDocument {
  const fallbackTitle = stripFileExtension(fileName);
  const meta: Partial<OfficialDocMeta> = {};

  // Trim trailing whitespace on each line and collapse outer blank lines
  const lines = rawLines.map((line) => line.replace(/[\t ]+$/g, ""));
  while (lines.length > 0 && !lines[0].trim()) lines.shift();
  while (lines.length > 0 && !lines[lines.length - 1].trim()) lines.pop();

  if (lines.length === 0) {
    return {
      title: fallbackTitle,
      text: "",
      kind: "通用材料",
      meta: {},
      sourceFileName: fileName,
    };
  }

  const nextNonEmpty = (start: number): number => {
    for (let i = start; i < lines.length; i++) {
      if (lines[i].trim()) return i;
    }
    return -1;
  };

  let cursor = 0;

  // 1. Optional Red Header (发文机关标志)
  const firstIdx = nextNonEmpty(cursor);
  if (firstIdx !== -1) {
    const firstTrim = lines[firstIdx].trim();
    const secondIdx = nextNonEmpty(firstIdx + 1);
    const secondTrim = secondIdx !== -1 ? lines[secondIdx].trim() : "";

    const looksLikeHeader =
      (Boolean(hints?.hasRedHeaderColor) && firstTrim.length <= 36) ||
      (HEADER_SUFFIX_RE.test(firstTrim) &&
        firstTrim.length <= 36 &&
        secondIdx !== -1) ||
      (LETTER_HEADER_RE.test(firstTrim) && DOC_NO_LINE_RE.test(secondTrim));

    if (looksLikeHeader) {
      meta.header = firstTrim;
      meta.redHeaderEnabled = true;
      cursor = firstIdx + 1;
    }
  }

  // 2. Optional Document Number (发文字号)
  const maybeDocNoIdx = nextNonEmpty(cursor);
  if (maybeDocNoIdx !== -1) {
    const candidate = lines[maybeDocNoIdx].trim();
    if (DOC_NO_LINE_RE.test(candidate)) {
      meta.docNo = candidate;
      if (meta.header) {
        meta.redHeaderEnabled = true;
      }
      cursor = maybeDocNoIdx + 1;
    }
  }

  // 3. Title (公文标题)
  let title = fallbackTitle;
  const maybeTitleIdx = nextNonEmpty(cursor);
  if (maybeTitleIdx !== -1) {
    const rawCandidate = lines[maybeTitleIdx].trim();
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
        (candidate.startsWith("关于") ||
          TITLE_END_RE.test(candidate) ||
          Boolean(meta.header || meta.docNo)));

    if (looksLikeTitle) {
      title = candidate;
      cursor = maybeTitleIdx + 1;
    }
  }

  // 4. Optional Recipient (主送机关)
  const maybeRecipientIdx = nextNonEmpty(cursor);
  if (maybeRecipientIdx !== -1) {
    const candidate = lines[maybeRecipientIdx].trim();
    const isRecipient =
      (RECIPIENT_LINE_RE.test(candidate) && candidate.length <= 60) ||
      (candidate.startsWith("参会人员：") && candidate.length <= 80);
    if (isRecipient && nextNonEmpty(maybeRecipientIdx + 1) !== -1) {
      meta.recipient = candidate;
      cursor = maybeRecipientIdx + 1;
    }
  }

  // Remaining body candidate lines
  let bodyLines = lines.slice(cursor);
  while (bodyLines.length > 0 && !bodyLines[0].trim()) bodyLines.shift();
  while (bodyLines.length > 0 && !bodyLines[bodyLines.length - 1].trim()) {
    bodyLines.pop();
  }

  // 5. Optional Footer (成文日期 & 发文机关署名)
  if (bodyLines.length >= 2) {
    const lastTrim = bodyLines[bodyLines.length - 1].trim();
    if (DATE_LINE_RE.test(lastTrim)) {
      meta.date = lastTrim;
      bodyLines.pop();
      while (bodyLines.length > 0 && !bodyLines[bodyLines.length - 1].trim()) {
        bodyLines.pop();
      }
      if (bodyLines.length >= 2) {
        const signerCandidate = bodyLines[bodyLines.length - 1].trim();
        if (
          signerCandidate.length >= 2 &&
          signerCandidate.length <= 32 &&
          !/[。！？；，]/.test(signerCandidate) &&
          !CLOSING_LINE_RE.test(signerCandidate)
        ) {
          meta.signer = signerCandidate;
          bodyLines.pop();
          while (bodyLines.length > 0 && !bodyLines[bodyLines.length - 1].trim()) {
            bodyLines.pop();
          }
        }
      }
    }
  }

  // Collapse 3+ consecutive newlines down to a single blank line separator
  const text = bodyLines
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trimEnd();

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
 * Zero Node.js or native dependencies; compatible with desktop WebView & browser preview.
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

  const pNodes = Array.from(xmlDoc.getElementsByTagNameNS("*", "p"));
  const lines: string[] = [];
  let hasRedHeaderColor = false;
  let inspectedFirstNonEmpty = false;

  for (const pEl of pNodes) {
    // Skip nested paragraphs (handled separately only if top-level or table cell)
    const parts: string[] = [];
    collectParagraphText(pEl, parts);
    const merged = parts.join("");
    const splitLines = merged.replace(/\r\n?/g, "\n").split("\n");
    for (const line of splitLines) {
      if (!inspectedFirstNonEmpty && line.trim()) {
        inspectedFirstNonEmpty = true;
        hasRedHeaderColor = paragraphHasRedColor(pEl);
      }
      lines.push(line);
    }
  }

  return extractStructuredDocument(lines, fileName, { hasRedHeaderColor });
}

export function parseTextFileContent(
  content: string,
  fileName: string
): ParsedImportedDocument {
  const normalized = content
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n");
  return extractStructuredDocument(normalized.split("\n"), fileName);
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
