import {
  normalizeDocKind,
  type OfficialDocKind,
  type OfficialDocMeta,
  type OfficialDraft,
  type OfficialLayoutPreset,
} from "./types";

export interface LayoutPresetDescriptor {
  id: OfficialLayoutPreset;
  nameZh: string;
  nameEn: string;
  shortZh: string;
  shortEn: string;
  descZh: string;
  descEn: string;
}

export const OFFICIAL_LAYOUT_PRESETS: readonly LayoutPresetDescriptor[] = [
  {
    id: "formal",
    nameZh: "正式红头公文",
    nameEn: "Formal Red-Header",
    shortZh: "正式公文",
    shortEn: "Formal",
    descZh: "适用通知、通报、决定、意见、批复等：标准红头 + 居中字号 + 通栏红线 + 层级字体 + 落款版记",
    descEn: "For notices, bulletins, decisions: red banner, centered doc no., full red rule & standard hierarchy",
  },
  {
    id: "upward",
    nameZh: "上行公文（请示/报告）",
    nameEn: "Upward (Request/Report)",
    shortZh: "上行文",
    shortEn: "Upward",
    descZh: "适用请示、报告：红头 + 发文字号左空一字与签发人同行右对齐 + 附注联系人",
    descEn: "For requests/reports: red banner with doc no. and issuer name on the same line",
  },
  {
    id: "letter",
    nameZh: "信函格式（函）",
    nameEn: "Official Letter",
    shortZh: "信函格式",
    shortEn: "Letter",
    descZh: "适用去函、复函、商洽函：上白边 30mm + 红色机关标志 + 上粗下细双红线 + 首页不显页码",
    descEn: "GB/T 9704 letter format: 30mm top margin, double red rule, no page number on page 1",
  },
  {
    id: "minutes",
    nameZh: "会议纪要格式",
    nameEn: "Meeting Minutes",
    shortZh: "纪要格式",
    shortEn: "Minutes",
    descZh: "适用会议纪要：红色「XX会议纪要」标志 + 期号 + 红线，不设主送与盖章落款",
    descEn: "Red minutes banner with issue number, single red rule, no primary recipient or seal block",
  },
  {
    id: "plain",
    nameZh: "通用机关材料",
    nameEn: "Standard Plain A4",
    shortZh: "通用材料",
    shortEn: "Plain A4",
    descZh: "适用方案、总结、讲话稿等：无红头简洁 A4 公文版心，二号小标宋标题 + 一二三级标准字体",
    descEn: "Clean A4 without red banner: standard title, heading hierarchy, and 2-char indents",
  },
] as const;

export function getLayoutPresetDescriptor(
  preset: OfficialLayoutPreset
): LayoutPresetDescriptor {
  return (
    OFFICIAL_LAYOUT_PRESETS.find((p) => p.id === preset) ??
    OFFICIAL_LAYOUT_PRESETS[0]
  );
}

export function inferLayoutPresetForKind(
  kind: OfficialDocKind,
  redHeaderEnabled = false
): OfficialLayoutPreset {
  switch (kind) {
    case "函":
      return "letter";
    case "请示":
    case "报告":
      return "upward";
    case "纪要":
      return "minutes";
    case "通知":
    case "通报":
      return "formal";
    default:
      return redHeaderEnabled ? "formal" : "plain";
  }
}

export function resolveEffectiveLayoutPreset(
  kind: OfficialDocKind,
  meta: OfficialDocMeta
): OfficialLayoutPreset {
  if (!meta.redHeaderEnabled) {
    return "plain";
  }
  if (meta.layoutPreset && meta.layoutPreset !== "plain") {
    return meta.layoutPreset;
  }
  return inferLayoutPresetForKind(kind, true);
}

const DOC_NO_LINE_RE =
  /^([\u4e00-\u9fffA-Za-z0-9]{1,18})\s*[〔\[\(（【]\s*(\d{4})\s*[〕\]\)）】]\s*第?\s*0*(\d+)\s*号(?:\s+签发人[：:]\s*(.+))?$/;
const MINUTES_ISSUE_RE = /^第\s*0*(\d+)\s*期$/;
const RECIPIENT_LINE_RE = /^[^。！？；]{1,48}[：:]$/;
const DATE_ARABIC_RE = /^(\d{4})\s*[年\-/.]\s*0*(\d{1,2})\s*[月\-/.]\s*0*(\d{1,2})\s*日?$/;
const DATE_ZH_RE =
  /^([二〇○零一二三四五六七八九]{4})\s*年\s*([一二三四五六七八九十]{1,2})\s*月\s*([一二三四五六七八九十廿]{1,3})\s*日$/;
const CLOSING_LINE_RE = /^(?:特此|妥否|请批|盼复|此致|敬礼|专此|附[：:]|附件|抄送[：:]|印发)/;
const NON_SIGNER_LINE_RE =
  /^(?:特此|妥否|请批|盼复|此致|敬礼|专此|附[：:]|附件|抄送[：:]|主送[：:]|签发人[：:]|印发|联系人[：:]|联系电话[：:]|[（(](?:联系人|此件|主动公开|依申请公开|不予公开)|[一二三四五六七八九十百]+、|[（(][一二三四五六七八九十百]+[）)]|\d+[.．]|#)/;
const FOOTNOTE_LINE_RE = /^[（(](?:联系人|此件|主动公开|依申请公开|不予公开)[^）)]*[）)]$/;
const CC_LINE_RE = /^抄送[：:]\s*(.+)$/;
const PRINT_INFO_LINE_RE = /^(.{2,30})\s+(\d{4}年\d{1,2}月\d{1,2}日|[二〇零一二三四五六七八九]{4}年[一二三四五六七八九十]{1,2}月[一二三四五六七八九十]{1,3}日)\s*印发$/;
const FLUSH_LEFT_RE = /^(?:附件[：:\s]|附[：:]|抄送[：:]|签发人[：:]|主送[：:]|（联系人|（此件)/;

const ZH_DIGIT_MAP: Record<string, string> = {
  "〇": "0",
  "○": "0",
  "零": "0",
  "一": "1",
  "二": "2",
  "三": "3",
  "四": "4",
  "五": "5",
  "六": "6",
  "七": "7",
  "八": "8",
  "九": "9",
};

function parseChineseSmallNumber(raw: string): number | null {
  if (!raw) return null;
  if (raw === "十") return 10;
  if (raw === "廿") return 20;
  if (raw.startsWith("廿") && raw.length === 2) {
    const o = Number(ZH_DIGIT_MAP[raw[1]]);
    return Number.isFinite(o) ? 20 + o : null;
  }
  if (raw.includes("十")) {
    const [tens, ones] = raw.split("十");
    const t = tens ? Number(ZH_DIGIT_MAP[tens]) : 1;
    const o = ones ? Number(ZH_DIGIT_MAP[ones]) : 0;
    if (!Number.isFinite(t) || !Number.isFinite(o)) return null;
    return t * 10 + o;
  }
  const single = ZH_DIGIT_MAP[raw];
  return single !== undefined ? Number(single) : null;
}

export function normalizeOfficialDate(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";

  const mArabic = DATE_ARABIC_RE.exec(trimmed);
  if (mArabic) {
    const month = Number(mArabic[2]);
    const day = Number(mArabic[3]);
    if (month >= 1 && month <= 12 && day >= 1 && day <= 31) {
      return `${mArabic[1]}年${month}月${day}日`;
    }
    return trimmed;
  }

  const mZh = DATE_ZH_RE.exec(trimmed);
  if (mZh) {
    const year = mZh[1]
      .split("")
      .map((ch) => ZH_DIGIT_MAP[ch] ?? ch)
      .join("");
    const month = parseChineseSmallNumber(mZh[2]);
    const day = parseChineseSmallNumber(mZh[3]);
    if (
      /^\d{4}$/.test(year) &&
      month !== null &&
      month >= 1 &&
      month <= 12 &&
      day !== null &&
      day >= 1 &&
      day <= 31
    ) {
      return `${year}年${month}月${day}日`;
    }
  }
  return trimmed;
}

export function normalizeDocNo(raw: string): { docNo: string; issuer?: string } {
  const trimmed = raw.trim();
  if (!trimmed) return { docNo: "" };

  const mIssue = MINUTES_ISSUE_RE.exec(trimmed);
  if (mIssue) {
    return { docNo: `第${Number(mIssue[1])}期` };
  }

  const m = DOC_NO_LINE_RE.exec(trimmed);
  if (!m) return { docNo: trimmed };
  const prefix = m[1].replace(/\s+/g, "");
  const year = m[2];
  const seq = Number(m[3]);
  const issuer = m[4]?.trim();
  return {
    docNo: `${prefix}〔${year}〕${seq}号`,
    ...(issuer ? { issuer } : {}),
  };
}

function normalizeChineseQuotesAndPunctuation(line: string): string {
  let out = line;
  // Convert paired straight ASCII double quotes containing CJK chars to Chinese curly quotes “...”
  out = out.replace(/"([^"\n]*[\u4e00-\u9fff][^"\n]*)"/g, "“$1”");
  // Convert ASCII comma/semicolon/question/exclamation immediately following CJK chars
  out = out.replace(/([\u4e00-\u9fff》）”」』]),/g, "$1，");
  out = out.replace(/([\u4e00-\u9fff》）”」』]);/g, "$1；");
  out = out.replace(/([\u4e00-\u9fff》）”」』])\?/g, "$1？");
  out = out.replace(/([\u4e00-\u9fff》）”」』])!/g, "$1！");
  // Standardize CJK heading level punctuation
  out = out.replace(/^([一二三四五六七八九十百]+)[.．]\s*/, "$1、");
  out = out.replace(/^\(([一二三四五六七八九十百]+)\)\s*/, "（$1）");
  out = out.replace(/^(\d{1,2})[、．]\s*(?!\d)/, "$1.");
  out = out.replace(/^\((\d+)\)\s*/, "（$1）");
  return out;
}

export function detectKindFromContent(draft: OfficialDraft): OfficialDocKind {
  const titleCompact = draft.title.replace(/\s+/g, "").replace(/[》”"」』）)\s。！？]+$/, "");
  const tryMatch = (val: string): OfficialDocKind | null => {
    if (!val) return null;
    if (val.endsWith("请示")) return "请示";
    if (val.endsWith("通报")) return "通报";
    if (val.endsWith("报告")) return "报告";
    if (val.endsWith("纪要")) return "纪要";
    if (val.endsWith("通知")) return "通知";
    if (val.endsWith("函")) return "函";
    if (val.endsWith("工作方案") || val.endsWith("方案")) return "工作方案";
    if (val.endsWith("工作总结") || val.endsWith("总结")) return "工作总结";
    if (val.endsWith("讲话稿") || val.endsWith("发言稿") || val.endsWith("讲话")) {
      return "讲话稿";
    }
    return null;
  };

  const fromTitle = tryMatch(titleCompact);
  if (fromTitle) return fromTitle;

  const docNoPrefix = draft.meta.docNo.split(/[〔\[\(（【]/)[0] ?? "";
  if (docNoPrefix.endsWith("函")) return "函";
  if (docNoPrefix.endsWith("请")) return "请示";
  if (docNoPrefix.endsWith("报")) return "报告";
  if (docNoPrefix.endsWith("纪")) return "纪要";
  if (docNoPrefix.endsWith("通")) return "通知";

  const tail = draft.text.slice(-180);
  if (/妥否[，,]?请批示|请予批准/.test(tail)) return "请示";
  if (/特此报告|专此报告/.test(tail)) return "报告";
  if (/特此通知/.test(tail)) return "通知";
  if (/盼复|为荷|专此函达|特此函告/.test(tail)) return "函";

  return normalizeDocKind(draft.kind);
}

export interface OfficialFormatResult {
  kind: OfficialDocKind;
  preset: OfficialLayoutPreset;
  title: string;
  text: string;
  meta: OfficialDocMeta;
  changes: string[];
}

export interface FormattedParagraphSegment {
  type: "h1" | "h2" | "h3" | "attachment" | "body";
  lead?: string;
  rest: string;
  raw: string;
}

const H1_RE = /^(\u3000{0,2}[一二三四五六七八九十百]+、)(.*)$/;
const H2_RE = /^(\u3000{0,2}（[一二三四五六七八九十百]+）)(.*)$/;
const H3_RE = /^(\u3000{0,2}\d+\.)(.*)$/;
const ATTACH_RE = /^\u3000{0,2}附件[：:]/;

/**
 * Parse a single body paragraph into GB/T 9704 semantic typography spans
 * for both WYSIWYG A4 preview and standard .docx export.
 */
export function classifyOfficialParagraph(rawLine: string): FormattedParagraphSegment {
  if (ATTACH_RE.test(rawLine)) {
    return { type: "attachment", rest: rawLine, raw: rawLine };
  }

  const splitInlineHeading = (
    line: string,
    type: "h1" | "h2" | "h3"
  ): FormattedParagraphSegment => {
    const periodIdx = line.indexOf("。");
    if (periodIdx !== -1 && periodIdx < line.length - 1) {
      return {
        type,
        lead: line.slice(0, periodIdx + 1),
        rest: line.slice(periodIdx + 1),
        raw: line,
      };
    }
    return { type, lead: line, rest: "", raw: line };
  };

  if (H1_RE.test(rawLine)) return splitInlineHeading(rawLine, "h1");
  if (H2_RE.test(rawLine)) return splitInlineHeading(rawLine, "h2");
  if (H3_RE.test(rawLine)) return splitInlineHeading(rawLine, "h3");
  return { type: "body", rest: rawLine, raw: rawLine };
}

/**
 * 0ms GB/T 9704-2012 one-click official document formatter.
 * Auto-detects doc kind & layout preset, extracts misplaced structural fields,
 * normalizes docNo/dates/quotes/indentation, and returns undo-safe draft patch.
 */
export function applyOfficialDocFormat(
  draft: OfficialDraft,
  explicitPreset?: OfficialLayoutPreset
): OfficialFormatResult {
  const changes: string[] = [];
  const detectedKind =
    draft.kind === "通用材料" ? detectKindFromContent(draft) : draft.kind;
  const preset =
    explicitPreset ?? inferLayoutPresetForKind(detectedKind, draft.meta.redHeaderEnabled);

  const meta: OfficialDocMeta = { ...draft.meta, layoutPreset: preset };
  const presetInfo = getLayoutPresetDescriptor(preset);

  if (detectedKind !== draft.kind) {
    changes.push(`识别文种为「${detectedKind}」`);
  }

  // Enable/disable red header according to preset
  meta.redHeaderEnabled = preset !== "plain";

  // 1. Clean title (strip accidental trailing period and excess outer spaces)
  let title = draft.title
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .join("\n")
    .replace(/[。．]+$/, "");
  if (title !== draft.title) {
    changes.push("规范公文标题");
  }

  // 2. Inspect body lines to rescue misplaced docNo / recipient / footer / colophon
  const rawLines = draft.text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[\t ]+$/g, ""));

  const bodyLines = [...rawLines];
  while (bodyLines.length > 0 && !bodyLines[0].trim()) bodyLines.shift();
  while (bodyLines.length > 0 && !bodyLines[bodyLines.length - 1].trim()) {
    bodyLines.pop();
  }

  // Rescue leading docNo if missing in meta
  if (!meta.docNo.trim() && bodyLines.length > 0) {
    const firstTrim = bodyLines[0].trim();
    if (DOC_NO_LINE_RE.test(firstTrim) || MINUTES_ISSUE_RE.test(firstTrim)) {
      const normalized = normalizeDocNo(firstTrim);
      meta.docNo = normalized.docNo;
      if (normalized.issuer && !meta.issuer?.trim()) {
        meta.issuer = normalized.issuer;
      }
      bodyLines.shift();
      while (bodyLines.length > 0 && !bodyLines[0].trim()) bodyLines.shift();
      changes.push("归位发文字号");
    }
  }

  // Rescue leading recipient if missing in meta (skip for minutes)
  if (preset !== "minutes" && !meta.recipient.trim() && bodyLines.length >= 2) {
    const firstTrim = bodyLines[0].trim();
    if (RECIPIENT_LINE_RE.test(firstTrim) && firstTrim.length <= 48) {
      meta.recipient = firstTrim.replace(/:$/, "：");
      bodyLines.shift();
      while (bodyLines.length > 0 && !bodyLines[0].trim()) bodyLines.shift();
      changes.push("归位主送机关");
    }
  }

  // Rescue trailing colophon (印发信息 / 抄送) and footnote (附注)
  let rescuedTail = true;
  while (rescuedTail && bodyLines.length >= 2) {
    rescuedTail = false;
    const lastTrim = bodyLines[bodyLines.length - 1].trim();
    if (!lastTrim) {
      bodyLines.pop();
      rescuedTail = true;
      continue;
    }
    if (!meta.printInfo?.trim() && PRINT_INFO_LINE_RE.test(lastTrim)) {
      meta.printInfo = lastTrim;
      bodyLines.pop();
      rescuedTail = true;
      changes.push("归位版记印发信息");
      continue;
    }
    const ccMatch = CC_LINE_RE.exec(lastTrim);
    if (!meta.cc?.trim() && ccMatch) {
      meta.cc = ccMatch[1].trim().replace(/[。．]+$/, "");
      bodyLines.pop();
      rescuedTail = true;
      changes.push("归位抄送机关");
      continue;
    }
    if (!meta.footnote?.trim() && FOOTNOTE_LINE_RE.test(lastTrim)) {
      meta.footnote = lastTrim.replace(/^\(/, "（").replace(/\)$/, "）");
      bodyLines.pop();
      rescuedTail = true;
      changes.push("归位公文附注");
      continue;
    }
  }

  // Rescue trailing date & signer if missing in meta
  if (preset !== "minutes" && !meta.date.trim() && bodyLines.length >= 2) {
    const lastTrim = bodyLines[bodyLines.length - 1].trim();
    if (DATE_ARABIC_RE.test(lastTrim) || DATE_ZH_RE.test(lastTrim)) {
      meta.date = normalizeOfficialDate(lastTrim);
      bodyLines.pop();
      while (bodyLines.length > 0 && !bodyLines[bodyLines.length - 1].trim()) {
        bodyLines.pop();
      }
      if (!meta.signer.trim() && bodyLines.length >= 2) {
        const signerCand = bodyLines[bodyLines.length - 1].trim();
        if (
          signerCand.length >= 2 &&
          signerCand.length <= 36 &&
          !/[。！？；，]/.test(signerCand) &&
          !NON_SIGNER_LINE_RE.test(signerCand) &&
          !CLOSING_LINE_RE.test(signerCand)
        ) {
          meta.signer = signerCand;
          bodyLines.pop();
          while (bodyLines.length > 0 && !bodyLines[bodyLines.length - 1].trim()) {
            bodyLines.pop();
          }
        }
      }
      changes.push("归位落款与成文日期");
    }
  }

  // 3. Normalize metadata fields per GB/T 9704
  if (meta.docNo.trim()) {
    const norm = normalizeDocNo(meta.docNo);
    if (norm.docNo !== meta.docNo) {
      meta.docNo = norm.docNo;
      changes.push("修正发文字号格式");
    }
    if (norm.issuer && !meta.issuer?.trim()) {
      meta.issuer = norm.issuer;
    }
  }

  if (meta.date.trim()) {
    const normDate = normalizeOfficialDate(meta.date);
    if (normDate !== meta.date) {
      meta.date = normDate;
      changes.push("规范阿拉伯数字成文日期");
    }
  }

  if (preset !== "minutes" && meta.recipient.trim()) {
    const normRec = meta.recipient.trim().replace(/:$/, "：");
    const finalRec = /[：]$/.test(normRec) ? normRec : `${normRec}：`;
    if (finalRec !== meta.recipient) {
      meta.recipient = finalRec;
      changes.push("规范主送机关全角冒号");
    }
  }

  // Auto-derive red-header banner from signer when turning on red header with empty banner
  if (meta.redHeaderEnabled && !meta.header.trim() && meta.signer.trim()) {
    const baseOrg = meta.signer.trim();
    if (preset === "letter") {
      meta.header = baseOrg.endsWith("文件") ? baseOrg.slice(0, -2) : baseOrg;
    } else if (preset === "minutes") {
      meta.header = baseOrg.endsWith("纪要") ? baseOrg : `${baseOrg}会议纪要`;
    } else {
      meta.header = baseOrg.endsWith("文件") ? baseOrg : `${baseOrg}文件`;
    }
    changes.push("自动补全红头机关标志");
  } else if (preset === "letter" && meta.header.trim().endsWith("文件")) {
    // Letter format omits trailing "文件"
    meta.header = meta.header.trim().slice(0, -2);
    changes.push("信函版头去除「文件」二字");
  } else if (
    (preset === "formal" || preset === "upward") &&
    meta.header.trim() &&
    !meta.header.trim().endsWith("文件") &&
    !meta.header.trim().endsWith("函") &&
    !meta.header.trim().endsWith("纪要")
  ) {
    meta.header = `${meta.header.trim()}文件`;
    changes.push("正式公文版头补齐「文件」");
  }

  // 4. Normalize body paragraphs: clean blank lines, Chinese punctuation, 2-char CJK indent
  let indentFixedCount = 0;
  let punctFixedCount = 0;
  const formattedLines: string[] = [];

  for (const line of bodyLines) {
    const trimmed = line.trim();
    if (!trimmed) continue; // GB/T 9704 uses fixed 28pt line height without empty spacer paragraphs between body paragraphs

    const punctFixed = normalizeChineseQuotesAndPunctuation(trimmed);
    if (punctFixed !== trimmed) punctFixedCount++;

    // Attachment line: left indent 2 chars, no trailing period
    if (/^附件[：:]/.test(punctFixed)) {
      const cleanAttach = punctFixed
        .replace(/^附件[:：]\s*/, "附件：")
        .replace(/[。．]+$/, "");
      // Insert one blank line before attachment block per GB/T 9704
      if (formattedLines.length > 0 && formattedLines[formattedLines.length - 1] !== "") {
        formattedLines.push("");
      }
      const indented = `\u3000\u3000${cleanAttach}`;
      if (indented !== line) indentFixedCount++;
      formattedLines.push(indented);
      continue;
    }

    // Preserve table rows (containing "|") unindented
    if (punctFixed.includes(" | ") || punctFixed.includes("　|　")) {
      formattedLines.push(punctFixed);
      continue;
    }

    // Standard flush-left labels (e.g. colophon/recipient leftovers)
    if (FLUSH_LEFT_RE.test(punctFixed) && !/^附件/.test(punctFixed)) {
      formattedLines.push(punctFixed);
      continue;
    }

    // All standard body paragraphs & level 1-4 headings: 2-char CJK first-line indent
    const indented = `\u3000\u3000${punctFixed}`;
    if (indented !== line) indentFixedCount++;
    formattedLines.push(indented);
  }

  if (indentFixedCount > 0) {
    changes.push(`统一 ${indentFixedCount} 段首行二字缩进`);
  }
  if (punctFixedCount > 0) {
    changes.push(`规范 ${punctFixedCount} 处中文标点/序号`);
  }

  const nextText = formattedLines.join("\n").trimEnd();
  changes.unshift(`已套用「${presetInfo.nameZh}」版式`);

  return {
    kind: detectedKind,
    preset,
    title,
    text: nextText,
    meta,
    changes,
  };
}
