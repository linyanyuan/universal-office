import { strFromU8, unzipSync } from "fflate";
import type { OfficialDraft } from "../types";

export interface SecretHit {
  location: string;
  kind: string;
  match: string;
}

export interface PiiHit {
  id: string;
  kind: "phone" | "idcard" | "bankcard" | "medicalNo";
  label: string;
  raw: string;
  masked: string;
  start: number;
  end: number;
}

export interface SecurityScanResult {
  hasSecret: boolean;
  secretHits: SecretHit[];
  piiHits: PiiHit[];
  blocked: boolean;
}

/* ------------------------------------------------------------------ *
 * 1. 涉密与内部标识扫描（严格误报防护）
 * ------------------------------------------------------------------ */

const PARALLEL_LEVEL_ENUM_RE =
  /(?:绝密级?[、，,和及与/]+机密级?|机密级?[、，,和及与/]+秘密级?|秘密级?[、，,和及与/]+机密级?)/;

const INSTITUTIONAL_CONTEXT_RE =
  /(?:保密工作|涉密人员(?:管理)?|涉密载体|涉密信息(?:系统)?|定密(?:工作|管理|权限|责任)|确定保密期限|保密期限(?:届满|变更|管理|规定)|解密(?:条件|审批|审查)|秘密投票|秘密选举|保守(?:国家秘密|商业秘密|工作秘密)|泄露(?:国家秘密|商业秘密|工作秘密)|侵犯商业秘密|商业秘密保护|国家秘密法|保密法)/;

const NORM_MANAGEMENT_PHRASE_RE =
  /(?:绝密|机密|秘密|内部资料|工作秘密|商业秘密)级?(?:文件|材料|载体|信息|件)?(?:的)?(?:管理|保管|清退|审批|销毁|借阅|传递|收发|归档|复制|流转|保护|登记|编印|制度|办法|规定)/;

const NORM_PROHIBITION_RE =
  /(?:不得|严禁|禁止)[^，。；！？\r\n]{0,14}(?:泄露|传播|上传|发送|在互联网上处理|使用非涉密)[^，。；！？\r\n]{0,14}(?:绝密|机密|秘密|工作秘密|商业秘密|内部资料)/;

const STANDALONE_SECRET_LINE_RE =
  /^[（(\[【〔]?\s*(?:(?:绝密|机密|秘密)(?:件|级)?(?:\s*[★☆*＊]\s*(?:启用前|长期|永久|\d+\s*(?:年|个月|月|天))?)?|(?:绝密|机密|秘密)\s+(?:启用前|长期|永久|\d+\s*年)|(?:核心商密|普通商密|商业秘密)(?:\s*[★☆*＊]\s*(?:长期|永久|\d+\s*(?:年|个月|月))?)?|内部资料|工作秘密|内部参阅|仅供内部参考|不得外传|严禁外传)\s*[）)\]】〕]?$/;

interface SecretPatternRule {
  kind: string;
  re: RegExp;
  alwaysFlag?: boolean;
}

const INLINE_SECRET_RULES: readonly SecretPatternRule[] = [
  {
    kind: "国家秘密标志",
    re: /(?:绝密|机密|秘密)\s*[★☆*＊](?:\s*(?:启用前|长期|永久|\d+\s*(?:年|个月|月|天)))?/g,
    alwaysFlag: true,
  },
  {
    kind: "国家秘密期限标注",
    re: /(?:绝密|机密|秘密)[\s:：·-]{0,2}(?:启用前|\d+\s*年|长期|永久)/g,
  },
  {
    kind: "密级标注",
    re: /(?:密\s*级|保密等级|秘密等级|定密等级)\s*[：:]\s*(?:绝密|机密|秘密|核心商密|普通商密|商业秘密|工作秘密|内部)(?:级|[★☆*＊][^\s，。；！？\r\n]{0,10})?/g,
    alwaysFlag: true,
  },
  {
    kind: "括号密级标识",
    re: /[【〔\[]\s*(?:绝密|机密|秘密)(?:件|级)?\s*[】〕\]]/g,
    alwaysFlag: true,
  },
  {
    kind: "密级文件标识",
    re: /(?:绝密|机密|秘密)件/g,
  },
  {
    kind: "定密声明",
    re: /(?:本(?:文|件|材料|报告|通知|稿|文件)|该(?:文件|材料|件|报告)|此(?:件|文件))\s*(?:为|属|属于|系|定为|确定为|密级为|被定为)\s*(?:绝密|机密|秘密|核心商密|普通商密|工作秘密)(?:级)?(?:文件|材料|件)?/g,
    alwaysFlag: true,
  },
  {
    kind: "商业秘密标识",
    re: /[【〔\[]\s*(?:核心商密|普通商密|商业秘密|绝密商密|机密商密|商密[ABC123一二三级]?)\s*[】〕\]]|(?:商业秘密|核心商密|普通商密)\s*[★☆*＊](?:\s*(?:长期|永久|\d+\s*(?:年|个月|月)))?/g,
    alwaysFlag: true,
  },
  {
    kind: "内部/工作秘密标识",
    re: /内部资料|工作秘密|不得外传|严禁外传|仅供内部参考|内部参阅/g,
  },
];

function extractSentenceAround(line: string, matchStart: number, matchEnd: number): string {
  const breakChars = "。；！？";
  let left = matchStart;
  while (left > 0 && !breakChars.includes(line[left - 1])) {
    left -= 1;
  }
  let right = matchEnd;
  while (right < line.length && !breakChars.includes(line[right])) {
    right += 1;
  }
  return line.slice(left, right);
}

function isWhitelistedSecretContext(
  line: string,
  matchStart: number,
  matchEnd: number,
  alwaysFlag?: boolean
): boolean {
  const sentence = extractSentenceAround(line, matchStart, matchEnd);
  if (PARALLEL_LEVEL_ENUM_RE.test(sentence)) return true;
  if (alwaysFlag) return false;
  if (INSTITUTIONAL_CONTEXT_RE.test(sentence)) return true;
  if (NORM_MANAGEMENT_PHRASE_RE.test(sentence)) return true;
  if (NORM_PROHIBITION_RE.test(sentence)) return true;
  return false;
}

function scanSecretLines(text: string, location: string): SecretHit[] {
  if (!text) return [];
  const hits: SecretHit[] = [];
  const seen = new Set<string>();

  const pushHit = (kind: string, rawMatch: string) => {
    const match = rawMatch.trim();
    if (!match) return;
    const key = `${location}::${kind}::${match}`;
    if (seen.has(key)) return;
    seen.add(key);
    hits.push({ location, kind, match });
  };

  const lines = text.split(/\r?\n/);
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    if (
      STANDALONE_SECRET_LINE_RE.test(trimmed) &&
      !PARALLEL_LEVEL_ENUM_RE.test(trimmed)
    ) {
      const kind = /商密|商业秘密/.test(trimmed)
        ? "商业秘密标识"
        : /内部|工作秘密|外传/.test(trimmed)
          ? "内部/工作秘密标识"
          : "独立行密级标志";
      pushHit(kind, trimmed);
      continue;
    }

    for (const rule of INLINE_SECRET_RULES) {
      for (const m of rawLine.matchAll(rule.re)) {
        if (m.index === undefined) continue;
        const start = m.index;
        const end = start + m[0].length;
        if (isWhitelistedSecretContext(rawLine, start, end, rule.alwaysFlag)) {
          continue;
        }
        pushHit(rule.kind, m[0]);
      }
    }
  }

  return hits;
}

/* ------------------------------------------------------------------ *
 * 2. 个人敏感信息（PII）扫描与脱敏
 * ------------------------------------------------------------------ */

const MOBILE_PHONE_RE = /(?<!\d)1[3-9]\d{9}(?!\d)/g;
const ID_CARD_RE =
  /(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dXx](?!\d)/g;
const LABELED_BANKCARD_RE =
  /(?:银行卡号|银行账号|卡号|账号)[：:\s]*(\d{16,19})(?!\d)/g;
const LABELED_MEDICAL_NO_RE =
  /(?:病案号|住院号)[：:\s]*([A-Za-z0-9-]{5,20})(?![A-Za-z0-9-])/g;

function maskPhone(raw: string): string {
  if (raw.length >= 8) {
    return `${raw.slice(0, 3)}${"*".repeat(raw.length - 7)}${raw.slice(-4)}`;
  }
  return "*".repeat(raw.length);
}

function maskIdCard(raw: string): string {
  if (raw.length >= 11) {
    return `${raw.slice(0, 6)}${"*".repeat(raw.length - 10)}${raw.slice(-4)}`;
  }
  return "*".repeat(raw.length);
}

function maskBankCard(digits: string): string {
  if (digits.length >= 9) {
    return `${digits.slice(0, 4)}${"*".repeat(digits.length - 8)}${digits.slice(-4)}`;
  }
  if (digits.length >= 3) {
    return `${digits.slice(0, 1)}${"*".repeat(digits.length - 2)}${digits.slice(-1)}`;
  }
  return "*".repeat(digits.length);
}

function maskMedicalNo(raw: string): string {
  if (raw.length >= 6) {
    return `${raw.slice(0, 2)}${"*".repeat(raw.length - 4)}${raw.slice(-2)}`;
  }
  if (raw.length >= 3) {
    return `${raw.slice(0, 1)}${"*".repeat(raw.length - 2)}${raw.slice(-1)}`;
  }
  return "*".repeat(raw.length);
}

function overlapsExisting(
  start: number,
  end: number,
  hits: readonly PiiHit[]
): boolean {
  return hits.some((h) => start < h.end && end > h.start);
}

function scanPiiInText(text: string): PiiHit[] {
  if (!text) return [];
  const hits: PiiHit[] = [];

  const addHit = (
    kind: PiiHit["kind"],
    label: string,
    start: number,
    raw: string,
    masked: string
  ) => {
    const end = start + raw.length;
    if (start < 0 || end > text.length || end <= start) return;
    if (overlapsExisting(start, end, hits)) return;
    hits.push({
      id: `pii-${kind}-${start}-${end}`,
      kind,
      label,
      raw,
      masked,
      start,
      end,
    });
  };

  // 按高特异性/长匹配优先，防止 18 位身份证或 16-19 位卡号被误切为手机号
  for (const m of text.matchAll(LABELED_BANKCARD_RE)) {
    if (m.index === undefined || !m[1]) continue;
    const raw = m[1];
    const start = m.index + m[0].lastIndexOf(raw);
    addHit("bankcard", "银行卡号", start, raw, maskBankCard(raw));
  }

  for (const m of text.matchAll(LABELED_MEDICAL_NO_RE)) {
    if (m.index === undefined || !m[1]) continue;
    const raw = m[1];
    const start = m.index + m[0].lastIndexOf(raw);
    addHit("medicalNo", "病案/住院号", start, raw, maskMedicalNo(raw));
  }

  for (const m of text.matchAll(ID_CARD_RE)) {
    if (m.index === undefined) continue;
    const raw = m[0];
    addHit("idcard", "身份证号", m.index, raw, maskIdCard(raw));
  }

  for (const m of text.matchAll(MOBILE_PHONE_RE)) {
    if (m.index === undefined) continue;
    const raw = m[0];
    // 排除固话分机/编号中紧跟区号横杠的片段（如 0571-138... 虽罕见但做边界保护）
    const prev = m.index > 0 ? text[m.index - 1] : "";
    if (prev === "-" && m.index >= 2 && /\d/.test(text[m.index - 2])) continue;
    addHit("phone", "手机号", m.index, raw, maskPhone(raw));
  }

  return hits.sort((a, b) => a.start - b.start);
}

/* ------------------------------------------------------------------ *
 * 3. 公开 API
 * ------------------------------------------------------------------ */

export function scanTextSecurity(
  text: string,
  locationLabel = "正文"
): SecurityScanResult {
  const secretHits = scanSecretLines(text, locationLabel);
  const piiHits = scanPiiInText(text);
  const hasSecret = secretHits.length > 0;
  return {
    hasSecret,
    secretHits,
    piiHits,
    blocked: hasSecret,
  };
}

export function scanDraftSecurity(
  draft: Pick<OfficialDraft, "title" | "text" | "meta">
): SecurityScanResult {
  const secretHits: SecretHit[] = [];
  const meta = draft.meta;
  const sections: Array<[string, string | undefined]> = [
    ["发文机关标志", meta?.header],
    ["发文字号", meta?.docNo],
    ["签发人", meta?.issuer],
    ["标题", draft.title],
    ["主送机关", meta?.recipient],
    ["正文", draft.text],
    ["发文机关署名", meta?.signer],
    ["附注", meta?.footnote],
    ["抄送", meta?.cc],
    ["版记", meta?.printInfo],
  ];

  const seen = new Set<string>();
  for (const [label, content] of sections) {
    if (!content) continue;
    for (const hit of scanSecretLines(content, label)) {
      const key = `${hit.location}::${hit.kind}::${hit.match}`;
      if (seen.has(key)) continue;
      seen.add(key);
      secretHits.push(hit);
    }
  }

  // 正文 PII 区间锚定在 draft.text，标题 PII 区间置后（start > draft.text.length）以防干扰正文偏移重映射
  const bodyText = draft.text || "";
  const bodyPiiHits = scanPiiInText(bodyText);
  const titleOffsetBase = bodyText.length + 1;
  const titlePiiHits = scanPiiInText(draft.title || "").map((hit) => ({
    ...hit,
    id: `pii-title-${hit.kind}-${hit.start}-${hit.end}`,
    label: `标题·${hit.label}`,
    start: titleOffsetBase + hit.start,
    end: titleOffsetBase + hit.end,
  }));
  const piiHits = [...bodyPiiHits, ...titlePiiHits];
  const hasSecret = secretHits.length > 0;
  return {
    hasSecret,
    secretHits,
    piiHits,
    blocked: hasSecret,
  };
}

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : "";
    })
    .replace(/&amp;/g, "&");
}

function extractWordXmlParagraphText(xml: string): string {
  const paragraphs: string[] = [];
  const paraRe = /<w:p\b[^>]*>[\s\S]*?<\/w:p>/g;
  for (const m of xml.matchAll(paraRe)) {
    const cleaned = decodeXmlEntities(
      m[0]
        .replace(/<w:tab\b[^>]*\/>/g, "\t")
        .replace(/<w:br\b[^>]*\/>/g, "\n")
        .replace(/<[^>]+>/g, "")
    ).trim();
    if (cleaned) {
      paragraphs.push(cleaned);
    }
  }
  if (paragraphs.length > 0) {
    return paragraphs.join("\n");
  }
  return decodeXmlEntities(xml.replace(/<[^>]+>/g, " ")).trim();
}

export function scanDocxBytesForSecrets(bytes: Uint8Array): SecretHit[] {
  if (!bytes || bytes.length === 0) return [];
  try {
    const files = unzipSync(bytes);
    const hits: SecretHit[] = [];
    const seen = new Set<string>();

    const entries = Object.keys(files).sort();
    for (const entryPath of entries) {
      let location: string | null = null;
      if (entryPath === "word/document.xml") {
        location = "正文";
      } else if (/^word\/header\d*\.xml$/i.test(entryPath)) {
        location = "页眉";
      } else if (/^word\/footer\d*\.xml$/i.test(entryPath)) {
        location = "页脚";
      } else if (entryPath === "word/comments.xml") {
        location = "批注";
      }
      if (!location) continue;

      const xml = strFromU8(files[entryPath]);
      const extracted = extractWordXmlParagraphText(xml);
      for (const hit of scanSecretLines(extracted, location)) {
        const key = `${hit.location}::${hit.kind}::${hit.match}`;
        if (seen.has(key)) continue;
        seen.add(key);
        hits.push(hit);
      }
    }

    return hits;
  } catch {
    return [];
  }
}

export function redactPiiInText(text: string): {
  redacted: string;
  count: number;
  hits: PiiHit[];
} {
  const hits = scanPiiInText(text);
  if (hits.length === 0) {
    return { redacted: text, count: 0, hits };
  }

  let redacted = "";
  let cursor = 0;
  for (const hit of hits) {
    redacted += text.slice(cursor, hit.start);
    redacted += hit.masked;
    cursor = hit.end;
  }
  redacted += text.slice(cursor);

  return {
    redacted,
    count: hits.length,
    hits,
  };
}

function escapeRegExp(input: string): string {
  return input.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function unmaskRedactedText(
  text: string,
  hits: readonly PiiHit[]
): string {
  if (!text || hits.length === 0) return text;

  const maskedToRaws = new Map<string, Set<string>>();
  for (const hit of hits) {
    if (!hit.masked || !hit.raw || hit.masked === hit.raw) continue;
    let rawSet = maskedToRaws.get(hit.masked);
    if (!rawSet) {
      rawSet = new Set<string>();
      maskedToRaws.set(hit.masked, rawSet);
    }
    rawSet.add(hit.raw);
  }

  const unambiguous = new Map<string, string>();
  for (const [masked, rawSet] of maskedToRaws.entries()) {
    if (rawSet.size === 1) {
      const onlyRaw = rawSet.values().next().value;
      if (onlyRaw !== undefined) {
        unambiguous.set(masked, onlyRaw);
      }
    }
  }
  if (unambiguous.size === 0) return text;

  const pattern = Array.from(unambiguous.keys())
    .sort((a, b) => b.length - a.length)
    .map(escapeRegExp)
    .join("|");
  return text.replace(new RegExp(pattern, "g"), (matched) => {
    return unambiguous.get(matched) ?? matched;
  });
}
