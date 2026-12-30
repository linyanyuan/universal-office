import {
  normalizeDocKind,
  resolveOfficialFormatStyle,
  type OfficialDocKind,
  type OfficialDocMeta,
  type OfficialDraft,
  type OfficialFormatStyle,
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
    case "批复":
    case "决定":
    case "意见":
    case "通知":
    case "通报":
      return "formal";
    case "请示":
    case "报告":
      return "upward";
    case "函":
      return "letter";
    case "纪要":
      return "minutes";
    case "工作方案":
    case "工作总结":
    case "调研报告":
    case "简报":
    case "讲话稿":
    case "通用材料":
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

const URL_RE =
  /https?:\/\/(?:[A-Za-z0-9\-._~:/?#[\]@!$&'*+,;=%()]*[A-Za-z0-9\-._~/#[\]@$&'*+=%)])?/g;
const EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

export function normalizeChineseQuotesAndPunctuation(line: string): string {
  const masked: string[] = [];
  const maskToken = (match: string): string => {
    const idx = masked.length;
    masked.push(match);
    return `\uE000MASK${idx}\uE001`;
  };

  let out = line.replace(URL_RE, maskToken).replace(EMAIL_RE, maskToken);

  // Convert paired straight ASCII double quotes containing CJK chars to Chinese curly quotes “...”
  out = out.replace(/"([^"\n]*[\u4e00-\u9fff][^"\n]*)"/g, "“$1”");
  // Convert ASCII comma/semicolon/colon/question/exclamation immediately following CJK chars or closing Chinese brackets
  out = out.replace(/([\u4e00-\u9fff》）”」』]),/g, "$1，");
  out = out.replace(/([\u4e00-\u9fff》）”」』]);/g, "$1；");
  out = out.replace(/([\u4e00-\u9fff》）”」』]):/g, "$1：");
  out = out.replace(/([\u4e00-\u9fff》）”」』])\?/g, "$1？");
  out = out.replace(/([\u4e00-\u9fff》）”」』])!/g, "$1！");
  // Standardize CJK heading level punctuation
  out = out.replace(/^([一二三四五六七八九十百]+)[.．]\s*/, "$1、");
  out = out.replace(/^\(([一二三四五六七八九十百]+)\)\s*/, "（$1）");
  out = out.replace(/^(\d{1,2})[、．]\s*(?!\d)/, "$1.");
  out = out.replace(/^\((\d+)\)\s*/, "（$1）");

  if (masked.length > 0) {
    out = out.replace(
      /\uE000MASK(\d+)\uE001/g,
      (_, idx) => masked[Number(idx)] ?? ""
    );
  }
  return out;
}

const TITLE_FORBIDDEN_END_CHARS = new Set([
  "的",
  "和",
  "与",
  "及",
  "或",
  "并",
  "对",
  "把",
  "将",
  "在",
  "向",
  "由",
  "从",
  "为",
  "之",
  "于",
]);

const TITLE_FORBIDDEN_START_CHARS = new Set([
  "的",
  "和",
  "与",
  "及",
  "等",
  "了",
  "着",
  "过",
]);

const TITLE_FORBIDDEN_END_WORDS = [
  "关于",
  "以及",
  "或者",
  "并且",
  "对于",
  "按照",
  "根据",
  "通过",
  "深入",
  "全面",
  "进一步",
  "切实",
];

const TITLE_COHESIVE_WORDS = [
  "关于",
  "工作",
  "通知",
  "请示",
  "报告",
  "方案",
  "问题",
  "事项",
  "有关",
  "安全",
  "检查",
  "管理",
  "建设",
  "发展",
  "改革",
  "服务",
  "实施",
  "办法",
  "规定",
  "条例",
  "意见",
  "决定",
  "通报",
  "批复",
  "纪要",
  "年度",
  "期间",
  "会议",
  "活动",
  "专项",
  "整治",
  "督查",
  "考核",
  "推进",
  "加强",
  "做好",
  "开展",
  "深化",
  "优化",
  "提升",
  "完善",
  "落实",
  "贯彻",
  "学习",
  "印发",
  "转发",
  "批转",
  "申请",
  "拨付",
  "经费",
  "资金",
  "项目",
  "工程",
  "系统",
  "平台",
  "机制",
  "体系",
  "制度",
  "规划",
  "计划",
  "总结",
  "情况",
  "单位",
  "部门",
  "机关",
  "全市",
  "全省",
  "全国",
  "地区",
  "政府",
  "办公厅",
  "办公室",
  "委员会",
  "人民",
  "中央",
  "国家",
  "财政",
  "档案",
  "教育",
  "科技",
  "信息",
  "数据",
  "网络",
  "应急",
  "保障",
  "监督",
  "治理",
  "指导",
  "重点",
  "主要",
  "具体",
  "相关",
  "若干",
  "进一步",
  "行动",
  "效能",
  "水平",
  "能力",
  "排查",
  "隐患",
];

const TITLE_CLAUSE_AFTER_WORDS = [
  "年度",
  "期间",
  "阶段",
  "会议",
  "工作",
  "行动",
  "活动",
  "工程",
  "项目",
  "任务",
  "服务",
  "管理",
  "建设",
  "改革",
  "体系",
  "机制",
  "制度",
  "能力",
  "水平",
  "效能",
  "领域",
  "安全",
];

const TITLE_CLAUSE_BEFORE_WORDS = [
  "开展",
  "做好",
  "加强",
  "推进",
  "深化",
  "优化",
  "提升",
  "实施",
  "印发",
  "转发",
  "召开",
  "举办",
  "组织",
  "全面",
  "进一步",
  "切实",
  "深入",
  "有关",
  "若干",
  "重点",
  "专项",
  "统筹",
  "完善",
  "建立",
  "健全",
];

const TITLE_TAIL_KIND_RE =
  /(?:通知|请示|报告|方案|意见|决定|通报|批复|纪要|函|办法|规定|细则|计划|规划|总结)$/;

function buildForbiddenTitleBreaks(title: string): boolean[] {
  const len = title.length;
  const forbidden = new Array<boolean>(len).fill(false);

  // Protect paired delimiters: 《...》, “...”, （...）, (...), 「...」, 『...』, 〔...〕, 【...】
  const pairMap: Record<string, string> = {
    "《": "》",
    "“": "”",
    "（": "）",
    "(": ")",
    "「": "」",
    "『": "』",
    "〔": "〕",
    "【": "】",
  };
  const stack: Array<{ close: string; start: number }> = [];
  for (let i = 0; i < len; i++) {
    const ch = title[i];
    if (pairMap[ch]) {
      stack.push({ close: pairMap[ch], start: i });
    } else if (stack.length > 0 && ch === stack[stack.length - 1].close) {
      const open = stack.pop()!;
      for (let k = open.start + 1; k <= i; k++) {
        forbidden[k] = true;
      }
    }
  }

  for (let i = 1; i < len; i++) {
    const prev = title[i - 1];
    const curr = title[i];
    // Never split consecutive ASCII alphanumerics/digits or digit + date/unit marker
    if (/[A-Za-z0-9.\-%]/.test(prev) && /[A-Za-z0-9.\-%]/.test(curr)) {
      forbidden[i] = true;
    }
    if (/\d/.test(prev) && /[年月日号期届次级条项%]/.test(curr)) {
      forbidden[i] = true;
    }
    // Never leave opening punctuation at line end or closing punctuation at line start
    if (/[《“（(〔【「『]/.test(prev)) {
      forbidden[i] = true;
    }
    if (/[》”」）)〕】」』、，：；。！？]/.test(curr)) {
      forbidden[i] = true;
    }
  }
  return forbidden;
}

function scoreTitleBreak(
  title: string,
  idx: number,
  targetPos: number
): number {
  let score = -Math.abs(idx - targetPos) * 2.0;
  const left = title.slice(0, idx);
  const right = title.slice(idx);
  const prev = title[idx - 1];
  const curr = title[idx];

  if (TITLE_FORBIDDEN_END_CHARS.has(prev)) {
    score -= 18;
  }
  if (TITLE_FORBIDDEN_END_WORDS.some((w) => left.endsWith(w))) {
    score -= 14;
  }
  if (TITLE_FORBIDDEN_START_CHARS.has(curr)) {
    score -= 10;
  }

  // Penalize splitting inside common cohesive Chinese words
  for (const word of TITLE_COHESIVE_WORDS) {
    for (let split = 1; split < word.length; split++) {
      if (left.endsWith(word.slice(0, split)) && right.startsWith(word.slice(split))) {
        score -= 12;
        break;
      }
    }
  }

  // Reward natural clause and delimiter boundaries
  if (/[、，：》”」）)]/.test(prev)) {
    score += 10;
  }
  if (/[《“（(]/.test(curr)) {
    score += 7;
  }
  if (right.startsWith("关于")) {
    score += 9;
  }
  if (TITLE_CLAUSE_AFTER_WORDS.some((w) => left.endsWith(w))) {
    score += 5;
  }
  if (
    !left.endsWith("关于") &&
    TITLE_CLAUSE_BEFORE_WORDS.some((w) => right.startsWith(w))
  ) {
    score += 5;
  }
  if (
    right.length >= 4 &&
    right.length <= 10 &&
    !right.startsWith("的") &&
    TITLE_TAIL_KIND_RE.test(right)
  ) {
    score += 6;
  }

  return score;
}

/**
 * Smart GB/T 9704 trapezoid/diamond official title formatter.
 * Preserves intentional multi-line breaks; balances long single-line titles (>22 chars)
 * into 2 lines (or 3 lines if >42 chars) without splitting quotes, book titles, or numbers.
 */
export function formatOfficialTitle(rawTitle: string): string {
  const lines = rawTitle
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return "";

  // Preserve intentional user multi-line breaks
  if (lines.length >= 2) {
    const cleaned = [...lines];
    cleaned[cleaned.length - 1] = cleaned[cleaned.length - 1].replace(/[。．]+$/, "");
    return cleaned.filter(Boolean).join("\n");
  }

  const single = lines[0].replace(/[。．]+$/, "");
  const len = single.length;
  if (len <= 22) return single;

  const forbidden = buildForbiddenTitleBreaks(single);
  const minLineLen = 4;

  // 3-line diamond/trapezoid split for very long titles (>42 chars)
  if (len > 42) {
    const target1 = Math.round(len * 0.31);
    const target2 = Math.round(len * 0.67);
    let bestPair: [number, number] | null = null;
    let bestScore = -Infinity;

    for (let i = minLineLen; i <= len - minLineLen * 2; i++) {
      if (forbidden[i]) continue;
      if (i > 24) continue;
      for (let j = i + minLineLen; j <= len - minLineLen; j++) {
        if (forbidden[j]) continue;
        const l1 = i;
        const l2 = j - i;
        const l3 = len - j;
        if (l2 > 24 || l3 > 24) continue;

        let score =
          scoreTitleBreak(single, i, target1) +
          scoreTitleBreak(single, j, target2);

        if (l1 > 22) score -= (l1 - 22) * 5;
        if (l2 > 22) score -= (l2 - 22) * 5;
        if (l3 > 22) score -= (l3 - 22) * 5;

        // Reward diamond (short-long-short) or trapezoid (ascending/balanced) rhythm
        if (l2 >= l1 && l2 >= l3) {
          score += 5;
        } else if (l1 <= l2 && l2 <= l3) {
          score += 4;
        }
        const spread = Math.max(l1, l2, l3) - Math.min(l1, l2, l3);
        if (spread > 6) score -= (spread - 6) * 1.6;

        if (score > bestScore) {
          bestScore = score;
          bestPair = [i, j];
        }
      }
    }

    if (bestPair) {
      const [i, j] = bestPair;
      return `${single.slice(0, i)}\n${single.slice(i, j)}\n${single.slice(j)}`;
    }
  }

  // 2-line trapezoid/balanced split (>22 chars)
  const targetPos = Math.round(len * 0.47);
  let bestIdx = -1;
  let bestScore = -Infinity;

  for (let i = minLineLen; i <= len - minLineLen; i++) {
    if (forbidden[i]) continue;
    const l1 = i;
    const l2 = len - i;
    let score = scoreTitleBreak(single, i, targetPos);
    if (l1 > 22) score -= (l1 - 22) * 4;
    if (l2 > 22) score -= (l2 - 22) * 4;
    const diff = Math.abs(l1 - l2);
    if (diff > 6) score -= (diff - 6) * 1.5;
    // Slight preference for trapezoid (second line equal or slightly longer than first)
    if (l2 >= l1 && l2 - l1 <= 6) {
      score += 4;
    }
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  if (bestIdx !== -1) {
    return `${single.slice(0, bestIdx)}\n${single.slice(bestIdx)}`;
  }

  return single;
}

export function detectKindFromContent(draft: OfficialDraft): OfficialDocKind {
  const titleCompact = draft.title.replace(/\s+/g, "").replace(/[》”"」』）)\s。！？]+$/, "");
  const tryMatch = (val: string): OfficialDocKind | null => {
    if (!val) return null;
    if (val.endsWith("调研报告")) return "调研报告";
    if (val.endsWith("批复")) return "批复";
    if (val.endsWith("决定")) return "决定";
    if (val.endsWith("意见")) return "意见";
    if (val.endsWith("请示")) return "请示";
    if (val.endsWith("通报")) return "通报";
    if (val.endsWith("报告")) return "报告";
    if (val.endsWith("纪要")) return "纪要";
    if (val.endsWith("通知")) return "通知";
    if (val.endsWith("函")) return "函";
    if (val.endsWith("工作方案") || val.endsWith("方案")) return "工作方案";
    if (val.endsWith("工作总结") || val.endsWith("总结")) return "工作总结";
    if (val.endsWith("简报") || val.endsWith("信息稿")) return "简报";
    if (val.endsWith("讲话稿") || val.endsWith("发言稿") || val.endsWith("讲话")) {
      return "讲话稿";
    }
    return null;
  };

  const fromTitle = tryMatch(titleCompact);
  if (fromTitle) return fromTitle;

  const docNoPrefix = draft.meta.docNo.split(/[〔\[\(（【]/)[0] ?? "";
  if (docNoPrefix.endsWith("批") || docNoPrefix.endsWith("复")) return "批复";
  if (docNoPrefix.endsWith("决")) return "决定";
  if (docNoPrefix.endsWith("函")) return "函";
  if (docNoPrefix.endsWith("请")) return "请示";
  if (docNoPrefix.endsWith("报")) return "报告";
  if (docNoPrefix.endsWith("纪")) return "纪要";
  if (docNoPrefix.endsWith("通")) return "通知";

  const tail = draft.text.slice(-180);
  if (/特此批复|此复/.test(tail)) return "批复";
  if (/妥否[，,]?请批示|请予批准/.test(tail)) return "请示";
  if (/特此报告|专此报告/.test(tail)) return "报告";
  if (/特此通报/.test(tail)) return "通报";
  if (/特此通知/.test(tail)) return "通知";
  if (/盼复|为荷|专此函达|特此函告/.test(tail)) return "函";

  return normalizeDocKind(draft.kind);
}

export interface OutlineNavItem {
  id: string;
  level: 1 | 2 | 3;
  text: string;
  start: number;
  end: number;
  charCount: number;
}

const OUTLINE_H1_RE = /^([一二三四五六七八九十百]+、)(.+)$/;
const OUTLINE_H2_RE = /^(（[一二三四五六七八九十百]+）)(.+)$/;
const OUTLINE_H3_RE = /^(\d{1,2}\.)(?!\d)(.+)$/;

/**
 * Extracts level 1 (`一、`), level 2 (`（一）`), and level 3 (`1.`) headings
 * with exact UTF-16 offsets and approximate section char counts for live outline navigation.
 */
export function extractOfficialOutline(text: string): OutlineNavItem[] {
  if (!text) return [];

  interface RawHeading {
    level: 1 | 2 | 3;
    text: string;
    start: number;
    end: number;
    lineStart: number;
  }

  const rawHeadings: RawHeading[] = [];
  let inAttachmentBlock = false;
  let pos = 0;
  const totalLen = text.length;

  while (pos <= totalLen) {
    let lineEnd = text.indexOf("\n", pos);
    let nextPos: number;
    if (lineEnd === -1) {
      lineEnd = totalLen;
      nextPos = totalLen + 1;
    } else {
      nextPos = lineEnd + 1;
    }

    const contentEnd =
      lineEnd > pos && text.charCodeAt(lineEnd - 1) === 13
        ? lineEnd - 1
        : lineEnd;
    const rawLine = text.slice(pos, contentEnd);
    const trimmedStart = rawLine.replace(/^[\s\u3000]+/, "");
    const leadingWs = rawLine.length - trimmedStart.length;
    const trimmed = trimmedStart.trimEnd();

    if (!trimmed) {
      inAttachmentBlock = false;
      pos = nextPos;
      continue;
    }

    if (ATTACH_RE.test(rawLine)) {
      inAttachmentBlock = true;
      pos = nextPos;
      continue;
    }

    if (inAttachmentBlock && ATTACH_ITEM_RE.test(rawLine)) {
      pos = nextPos;
      continue;
    }

    inAttachmentBlock = false;

    let level: 1 | 2 | 3 | null = null;
    if (OUTLINE_H1_RE.test(trimmed)) {
      level = 1;
    } else if (OUTLINE_H2_RE.test(trimmed)) {
      level = 2;
    } else if (OUTLINE_H3_RE.test(trimmed)) {
      level = 3;
    }

    if (level !== null) {
      const periodIdx = findTopLevelPeriodIndex(trimmed);
      const headingText =
        periodIdx !== -1 && periodIdx < trimmed.length - 1
          ? trimmed.slice(0, periodIdx)
          : trimmed;
      const start = pos + leadingWs;
      const end = start + headingText.length;
      rawHeadings.push({
        level,
        text: headingText,
        start,
        end,
        lineStart: pos,
      });
    }

    pos = nextPos;
  }

  return rawHeadings.map((item, idx) => {
    let sectionEnd = totalLen;
    for (let j = idx + 1; j < rawHeadings.length; j++) {
      if (rawHeadings[j].level <= item.level) {
        sectionEnd = rawHeadings[j].lineStart;
        break;
      }
    }
    const sectionText = text.slice(item.lineStart, sectionEnd);
    const charCount = sectionText.replace(/\s/g, "").length;

    return {
      id: `outline-${item.level}-${idx}-${item.start}`,
      level: item.level,
      text: item.text,
      start: item.start,
      end: item.end,
      charCount,
    };
  });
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
  type:
    | "h1"
    | "h2"
    | "h3"
    | "h4"
    | "attachment"
    | "attachment-item"
    | "table"
    | "body";
  lead?: string;
  rest: string;
  raw: string;
}

const H1_RE = /^(\u3000{0,2}[一二三四五六七八九十百]+、)(.*)$/;
const H2_RE = /^(\u3000{0,2}（[一二三四五六七八九十百]+）)(.*)$/;
const H3_RE = /^(\u3000{0,2}\d{1,2}\.)(?!\d)(.*)$/;
const H4_RE = /^(\u3000{0,2}（\d{1,2}）)(.*)$/;
const ATTACH_RE = /^\u3000{0,2}附件[：:]/;
const ATTACH_ITEM_RE = /^\u3000{0,2}\d{1,2}[.．]/;

function isTableRowLine(line: string): boolean {
  return line.includes(" | ") || line.includes("　|　");
}

/**
 * Find the first `。` that is outside 《...》, （...）, and “...” spans
 * so inline headings containing quoted sentences or book titles do not split prematurely.
 */
function findTopLevelPeriodIndex(line: string): number {
  let bookDepth = 0;
  let parenDepth = 0;
  let quoteDepth = 0;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "《") {
      bookDepth++;
    } else if (ch === "》") {
      if (bookDepth > 0) bookDepth--;
    } else if (ch === "（") {
      parenDepth++;
    } else if (ch === "）") {
      if (parenDepth > 0) parenDepth--;
    } else if (ch === "“") {
      quoteDepth++;
    } else if (ch === "”") {
      if (quoteDepth > 0) quoteDepth--;
    } else if (
      ch === "。" &&
      bookDepth === 0 &&
      parenDepth === 0 &&
      quoteDepth === 0
    ) {
      return i;
    }
  }
  return -1;
}

/**
 * Parse a single body paragraph into GB/T 9704 semantic typography spans
 * for both WYSIWYG A4 preview and standard .docx export.
 */
export function classifyOfficialParagraph(
  rawLine: string,
  inAttachmentBlock = false
): FormattedParagraphSegment {
  if (isTableRowLine(rawLine)) {
    return { type: "table", rest: rawLine, raw: rawLine };
  }

  if (ATTACH_RE.test(rawLine)) {
    return { type: "attachment", rest: rawLine, raw: rawLine };
  }

  if (inAttachmentBlock && ATTACH_ITEM_RE.test(rawLine)) {
    return { type: "attachment-item", rest: rawLine, raw: rawLine };
  }

  const splitInlineHeading = (
    line: string,
    type: "h1" | "h2" | "h3" | "h4"
  ): FormattedParagraphSegment => {
    const periodIdx = findTopLevelPeriodIndex(line);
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
  if (H4_RE.test(rawLine)) return splitInlineHeading(rawLine, "h4");
  return { type: "body", rest: rawLine, raw: rawLine };
}

/**
 * Classify all lines of an official document body with stateful attachment-block tracking
 * for WYSIWYG A4 preview and .docx export.
 */
export function classifyOfficialLines(text: string): FormattedParagraphSegment[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const segments: FormattedParagraphSegment[] = [];
  let inAttachmentBlock = false;

  for (const rawLine of lines) {
    if (!rawLine.trim()) {
      inAttachmentBlock = false;
      segments.push({ type: "body", rest: rawLine, raw: rawLine });
      continue;
    }

    const seg = classifyOfficialParagraph(rawLine, inAttachmentBlock);
    if (seg.type === "attachment" || seg.type === "attachment-item") {
      inAttachmentBlock = true;
    } else {
      inAttachmentBlock = false;
    }
    segments.push(seg);
  }

  return segments;
}

/**
 * 0ms GB/T 9704-2012 one-click official document formatter.
 * Auto-detects doc kind & layout preset, extracts misplaced structural fields,
 * normalizes docNo/dates/quotes/indentation, and returns undo-safe draft patch.
 */
export function applyOfficialDocFormat(
  draft: OfficialDraft,
  explicitPreset?: OfficialLayoutPreset,
  formatStylePatch?: Partial<OfficialFormatStyle>
): OfficialFormatResult {
  const changes: string[] = [];
  const detectedKind =
    draft.kind === "通用材料" ? detectKindFromContent(draft) : draft.kind;
  const preset =
    explicitPreset ?? inferLayoutPresetForKind(detectedKind, draft.meta.redHeaderEnabled);

  const meta: OfficialDocMeta = { ...draft.meta, layoutPreset: preset };
  if (formatStylePatch) {
    meta.formatStyle = resolveOfficialFormatStyle({
      formatStyle: {
        ...draft.meta.formatStyle,
        ...formatStylePatch,
      },
    });
  }
  const presetInfo = getLayoutPresetDescriptor(preset);

  if (detectedKind !== draft.kind) {
    changes.push(`识别文种为「${detectedKind}」`);
  }

  // Enable/disable red header according to preset
  meta.redHeaderEnabled = preset !== "plain";

  // 1. Clean and balance title (strip trailing period, balance long single-line titles)
  const title = formatOfficialTitle(draft.title);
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
  let inAttachmentBlock = false;
  let prevKind: "none" | "prose" | "table" | "attachment" | "attachment-item" =
    "none";

  const ensureBlankLineSeparator = () => {
    if (
      formattedLines.length > 0 &&
      formattedLines[formattedLines.length - 1] !== ""
    ) {
      formattedLines.push("");
    }
  };

  for (const line of bodyLines) {
    const trimmed = line.trim();
    if (!trimmed) {
      // Blank line terminates an attachment block; empty spacers between ordinary prose are collapsed
      inAttachmentBlock = false;
      if (prevKind === "table") {
        ensureBlankLineSeparator();
        prevKind = "prose";
      }
      continue;
    }

    let punctFixed = normalizeChineseQuotesAndPunctuation(trimmed);
    let linePunctChanged = punctFixed !== trimmed;

    // Preserve table rows (containing "|") unindented with single blank line before & after the table block
    if (isTableRowLine(punctFixed)) {
      inAttachmentBlock = false;
      if (prevKind !== "none" && prevKind !== "table") {
        ensureBlankLineSeparator();
      }
      if (linePunctChanged) punctFixedCount++;
      formattedLines.push(punctFixed);
      prevKind = "table";
      continue;
    }

    // Leaving a table block: ensure a single blank line after the table group
    if (prevKind === "table") {
      ensureBlankLineSeparator();
    }

    // Attachment line: left indent 2 chars, no trailing period, preceded by one blank line
    if (/^附件[：:]/.test(punctFixed)) {
      const cleanAttach = punctFixed
        .replace(/^附件[:：]\s*/, "附件：")
        .replace(/[。．]+$/, "");
      if (cleanAttach !== punctFixed) linePunctChanged = true;
      if (linePunctChanged) punctFixedCount++;

      ensureBlankLineSeparator();
      const indented = `\u3000\u3000${cleanAttach}`;
      if (indented !== line) indentFixedCount++;
      formattedLines.push(indented);
      inAttachmentBlock = true;
      prevKind = "attachment";
      continue;
    }

    // Consecutive multi-item attachment entries right after `附件：` (e.g. `2.xxx`, `3.xxx`)
    if (inAttachmentBlock && /^\d{1,2}[.．]/.test(punctFixed)) {
      const cleanItem = punctFixed
        .replace(/^(\d{1,2})[.．]\s*/, "$1.")
        .replace(/[。．]+$/, "");
      if (cleanItem !== punctFixed) linePunctChanged = true;
      if (linePunctChanged) punctFixedCount++;

      const indented = `\u3000\u3000${cleanItem}`;
      if (indented !== line) indentFixedCount++;
      formattedLines.push(indented);
      prevKind = "attachment-item";
      continue;
    }

    inAttachmentBlock = false;

    // Standard flush-left labels (e.g. colophon/recipient leftovers)
    if (FLUSH_LEFT_RE.test(punctFixed) && !/^附件/.test(punctFixed)) {
      if (linePunctChanged) punctFixedCount++;
      formattedLines.push(punctFixed);
      prevKind = "prose";
      continue;
    }

    // Clean accidental trailing `。` on standalone short h1 (`一、...`) and h2 (`（一）...`) headings
    if (
      (H1_RE.test(punctFixed) || H2_RE.test(punctFixed)) &&
      punctFixed.length <= 32 &&
      punctFixed.endsWith("。") &&
      findTopLevelPeriodIndex(punctFixed) === punctFixed.length - 1
    ) {
      punctFixed = punctFixed.slice(0, -1);
      linePunctChanged = true;
    }

    if (linePunctChanged) punctFixedCount++;

    // All standard body paragraphs & level 1-4 headings: 2-char CJK first-line indent
    const indented = `\u3000\u3000${punctFixed}`;
    if (indented !== line) indentFixedCount++;
    formattedLines.push(indented);
    prevKind = "prose";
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
