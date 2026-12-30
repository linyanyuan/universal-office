import type { LocaleCode } from "@uoffice/plugin-sdk";
import {
  countBodyCharacters,
  type OfficialDraft,
  type ProofreadErrorType,
  type ProofreadIssue,
  type ProofreadIssueCategory,
  type ProofreadIssueField,
  type ProofreadIssueSeverity,
  type ProofreadIssueTier,
  type TextHighlightSegment,
  type TextRange,
  type UnitProfile,
} from "../types";
import {
  isSkippedExampleLine,
  runDeterministicBodyRules,
} from "./deterministic";
import { runExtendedLocalProofread } from "./extendedRules";
import { numberToChineseRMB } from "./rmb";

const CONTEXT_WINDOW_SIZE = 8;

const FIELD_ORDER: Record<ProofreadIssueField, number> = {
  header: 0,
  docNo: 1,
  title: 2,
  body: 3,
  date: 4,
};

const SEVERITY_RANK: Record<ProofreadIssueSeverity, number> = {
  error: 3,
  warning: 2,
  info: 1,
};

interface TypoRule {
  pattern: RegExp;
  to: string;
  zhNote: string;
  enNote: string;
}

const TYPO_RULES: readonly TypoRule[] = [
  {
    pattern: /截止至/g,
    to: "截至",
    zhNote: "“截至”用于表示停止于某一时间点，通常不写作“截止至”。",
    enNote: "Use “截至” (up to/as of a date) rather than “截止至”.",
  },
  {
    pattern: /截止到/g,
    to: "截至",
    zhNote: "公文规范表述时间节点建议用“截至”，避免与“到”语义重复。",
    enNote: "Prefer “截至” instead of redundant “截止到”.",
  },
  {
    pattern: /既使/g,
    to: "即使",
    zhNote: "表示假设让步关系应写作“即使”。",
    enNote: "Use “即使” for “even if/though”.",
  },
  {
    pattern: /按装(?!修|订|饰|配|车|袋|箱)/g,
    to: "安装",
    zhNote: "固定、装配设备应写作“安装”。",
    enNote: "Use “安装” (install) instead of “按装”.",
  },
  {
    pattern: /报消(?!息|耗|防|除|毒|失|化|费(?!用))/g,
    to: "报销",
    zhNote: "财务费用结算规范用词为“报销”。",
    enNote: "Use “报销” (reimburse) instead of “报消”.",
  },
  {
    pattern: /帐号/g,
    to: "账号",
    zhNote: "按国家语言文字规范，货币与账户相关用字统一用“账”。",
    enNote: "Standard orthography uses “账号” rather than “帐号”.",
  },
  {
    pattern: /帐户/g,
    to: "账户",
    zhNote: "按国家语言文字规范，货币与账户相关用字统一用“账”。",
    enNote: "Standard orthography uses “账户” rather than “帐户”.",
  },
  {
    pattern: /台帐/g,
    to: "台账",
    zhNote: "财务及管理记录簿规范写作“台账”。",
    enNote: "Standard orthography uses “台账” rather than “台帐”.",
  },
  {
    pattern: /报帐/g,
    to: "报账",
    zhNote: "按规范财务用字应写作“报账”。",
    enNote: "Standard orthography uses “报账” rather than “报帐”.",
  },
  {
    pattern: /记帐/g,
    to: "记账",
    zhNote: "按规范财务用字应写作“记账”。",
    enNote: "Standard orthography uses “记账” rather than “记帐”.",
  },
  {
    pattern: /收帐/g,
    to: "收账",
    zhNote: "按规范财务用字应写作“收账”。",
    enNote: "Standard orthography uses “收账” rather than “收帐”.",
  },
  {
    pattern: /帐簿/g,
    to: "账簿",
    zhNote: "按规范财务用字应写作“账簿”。",
    enNote: "Standard orthography uses “账簿” rather than “帐簿”.",
  },
  {
    pattern: /布署(?!名)/g,
    to: "部署",
    zhNote: "安排、布置工作应写作“部署”。",
    enNote: "Use “部署” (deploy/arrange) instead of “布署”.",
  },
  {
    pattern: /部暑/g,
    to: "部署",
    zhNote: "形近字误写，应写作“部署”。",
    enNote: "Typo: use “部署” instead of “部暑”.",
  },
  {
    pattern: /既将/g,
    to: "即将",
    zhNote: "表示动作不久发生应写作“即将”。",
    enNote: "Use “即将” (soon/about to) instead of “既将”.",
  },
  {
    pattern: /一如即往/g,
    to: "一如既往",
    zhNote: "固定成语规范写法为“一如既往”。",
    enNote: "Correct idiom spelling is “一如既往”.",
  },
  {
    pattern: /再接再励/g,
    to: "再接再厉",
    zhNote: "固定成语规范写法为“再接再厉”。",
    enNote: "Correct idiom spelling is “再接再厉”.",
  },
  {
    pattern: /迫不急待/g,
    to: "迫不及待",
    zhNote: "固定成语规范写法为“迫不及待”。",
    enNote: "Correct idiom spelling is “迫不及待”.",
  },
  {
    pattern: /融汇贯通/g,
    to: "融会贯通",
    zhNote: "规范写法为“融会贯通”。",
    enNote: "Correct phrase spelling is “融会贯通”.",
  },
  {
    pattern: /(?<!不)必需要/g,
    to: "必须要",
    zhNote: "情态副词连用“要”时应写作“必须”；“必需”多修饰名词（如“必需品”）。",
    enNote: "Use “必须要” for obligation (“必需” modifies nouns like “必需品”).",
  },
  {
    pattern: /(?<![工合操写制创发耕劳动协])作到(?![位底达])/g,
    to: "做到",
    zhNote: "表示完成、达到要求应写作“做到”。",
    enNote: "Use “做到” (achieve/accomplish) instead of “作到”.",
  },
  {
    pattern: /(?<!不良|应急)反应情况/g,
    to: "反映情况",
    zhNote: "向上级汇报或表达情况应写作“反映情况”。",
    enNote: "Use “反映情况” (report a situation) instead of “反应情况”.",
  },
  {
    pattern: /(?<!应急|快速)反应问题/g,
    to: "反映问题",
    zhNote: "向上级呈报或指出问题应写作“反映问题”。",
    enNote: "Use “反映问题” (report an issue) instead of “反应问题”.",
  },
  {
    pattern: /即然/g,
    to: "既然",
    zhNote: "表示因果前提连词应写作“既然”。",
    enNote: "Use “既然” (since/now that) instead of “即然”.",
  },
  {
    pattern: /通迅/g,
    to: "通讯",
    zhNote: "新闻体裁或信息传递规范写作“通讯”。",
    enNote: "Use “通讯” instead of “通迅”.",
  },
  {
    pattern: /防碍/g,
    to: "妨碍",
    zhNote: "阻碍、影响进行应写作“妨碍”。",
    enNote: "Use “妨碍” (hinder) instead of “防碍”.",
  },
  {
    pattern: /松驰/g,
    to: "松弛",
    zhNote: "形近字误写，应写作“松弛”。",
    enNote: "Use “松弛” instead of “松驰”.",
  },
  {
    pattern: /贯策/g,
    to: "贯彻",
    zhNote: "彻底执行精神或政策应写作“贯彻”。",
    enNote: "Use “贯彻” (implement thoroughly) instead of “贯策”.",
  },
  {
    pattern: /倍受/g,
    to: "备受",
    zhNote: "按现代汉语规范词形，建议统一写作“备受”。",
    enNote: "Standard orthography uses “备受” rather than “倍受”.",
  },
  {
    pattern: /兰图/g,
    to: "蓝图",
    zhNote: "规划远景的规范写法为“蓝图”。",
    enNote: "Use “蓝图” (blueprint) instead of “兰图”.",
  },
  {
    pattern: /座落/g,
    to: "坐落",
    zhNote: "《第一批异形词整理表》规定推荐词形为“坐落”。",
    enNote: "Standard orthography uses “坐落” rather than “座落”.",
  },
  {
    pattern: /交待/g,
    to: "交代",
    zhNote: "按规范词形，移交或叮嘱事项统一写作“交代”。",
    enNote: "Standard orthography uses “交代” rather than “交待”.",
  },
];

const REPEATED_WORD_PATTERN =
  /(组织|开展|落实|工作|各单位|进行|报送|有关|全面|认真|切实|积极|进一步|严格|加强|推进|规范|统筹|深入|坚持|完善|做好|确保|及时|不断|持续|着力|扎实|加快|提升|强化|优化)\1/g;

const FULLWIDTH_TO_HALFWIDTH_PUNCT: Record<string, string> = {
  ",": "，",
  ";": "；",
  ":": "：",
  "!": "！",
  "?": "？",
};

const CHINESE_DIGIT_MAP: Record<string, number> = {
  "〇": 0,
  "○": 0,
  "零": 0,
  "一": 1,
  "二": 2,
  "三": 3,
  "四": 4,
  "五": 5,
  "六": 6,
  "七": 7,
  "八": 8,
  "九": 9,
};

function normalizeSnippet(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

/**
 * 基于目标字段、匹配原文及前后各 8 字符归一化上下文窗口计算稳定忽略指纹，
 * 避免文稿其他位置增删文字导致已忽略条目重新弹出。
 */
export function computeIssueFingerprint(
  field: ProofreadIssueField,
  from: string,
  sourceText: string,
  start: number
): string {
  const safeStart = Math.max(0, Math.min(start, sourceText.length));
  const safeEnd = Math.max(
    safeStart,
    Math.min(safeStart + from.length, sourceText.length)
  );
  const before = normalizeSnippet(
    sourceText.slice(Math.max(0, safeStart - CONTEXT_WINDOW_SIZE), safeStart)
  );
  const after = normalizeSnippet(
    sourceText.slice(safeEnd, Math.min(sourceText.length, safeEnd + CONTEXT_WINDOW_SIZE))
  );
  const normFrom = normalizeSnippet(from);
  const contextHash = fnv1aHex(`${before}\u0001${normFrom}\u0001${after}`);
  return `${field}::${normFrom}::${contextHash}`;
}

function parseChineseYear(raw: string): number | null {
  if (raw.length !== 4) return null;
  let result = 0;
  for (const ch of raw) {
    const digit = CHINESE_DIGIT_MAP[ch];
    if (digit === undefined) return null;
    result = result * 10 + digit;
  }
  return result >= 1000 && result <= 2999 ? result : null;
}

function parseChineseSmallNumber(raw: string): number | null {
  if (!raw) return null;
  if (raw.length === 1) {
    if (raw === "十") return 10;
    if (raw === "廿") return 20;
    const digit = CHINESE_DIGIT_MAP[raw];
    return digit !== undefined ? digit : null;
  }
  if (raw.startsWith("十") && raw.length === 2) {
    const ones = CHINESE_DIGIT_MAP[raw[1]];
    return ones !== undefined ? 10 + ones : null;
  }
  if (raw.startsWith("廿") && raw.length === 2) {
    const ones = CHINESE_DIGIT_MAP[raw[1]];
    return ones !== undefined ? 20 + ones : null;
  }
  const tenIdx = raw.indexOf("十");
  if (tenIdx === 1) {
    const tens = CHINESE_DIGIT_MAP[raw[0]];
    if (tens === undefined) return null;
    if (raw.length === 2) return tens * 10;
    if (raw.length === 3) {
      const ones = CHINESE_DIGIT_MAP[raw[2]];
      return ones !== undefined ? tens * 10 + ones : null;
    }
  }
  return null;
}

function parseChineseDateMatch(
  yearRaw: string,
  monthRaw: string,
  dayRaw: string
): string | null {
  const year = parseChineseYear(yearRaw);
  const month = parseChineseSmallNumber(monthRaw);
  const day = parseChineseSmallNumber(dayRaw);
  if (!year || !month || !day) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return `${year}年${month}月${day}日`;
}

function parseMoneyAmountToNumber(
  intDigitsRaw: string,
  fracDigitsRaw: string | undefined,
  isWan: boolean
): number | null {
  const cleanInt = intDigitsRaw.replace(/,/g, "");
  if (!/^\d+$/.test(cleanInt)) return null;
  const frac = fracDigitsRaw ?? "";
  if (!isWan && frac.length > 2) return null;
  if (isWan && frac.length > 4) return null;

  if (!isWan) {
    const paddedFrac = frac.padEnd(2, "0");
    const cents = BigInt(cleanInt) * 100n + BigInt(paddedFrac || "0");
    if (cents > BigInt(Number.MAX_SAFE_INTEGER)) return null;
    return Number(cents) / 100;
  }

  // 万元 -> 精确转为元与分，避免浮点乘 10000 精度漂移
  const paddedWanFrac = frac.padEnd(6, "0"); // 1万 = 10000元 = 1000000分
  const cents = BigInt(cleanInt) * 1000000n + BigInt(paddedWanFrac);
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return Number(cents) / 100;
}

function collectSkippedRanges(text: string): TextRange[] {
  const ranges: TextRange[] = [];
  const skipPatterns = [
    /https?:\/\/[^\s<>"')）]+/gi,
    /\bwww\.[^\s<>"')）]+/gi,
    /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
  ];
  for (const pattern of skipPatterns) {
    for (const match of text.matchAll(pattern)) {
      if (match.index === undefined) continue;
      ranges.push({ start: match.index, end: match.index + match[0].length });
    }
  }
  return ranges;
}

function overlapsAny(start: number, end: number, ranges: readonly TextRange[]): boolean {
  return ranges.some((r) => start < r.end && end > r.start);
}

function getTrailingLineWindows(text: string, maxLines: number): Array<{ line: string; start: number }> {
  const windows: Array<{ line: string; start: number }> = [];
  const lines = text.split("\n");
  let offset = 0;
  const nonEmpty: Array<{ line: string; start: number }> = [];
  for (const line of lines) {
    if (line.trim().length > 0) {
      nonEmpty.push({ line, start: offset });
    }
    offset += line.length + 1;
  }
  const sliceStart = Math.max(0, nonEmpty.length - maxLines);
  for (let i = sliceStart; i < nonEmpty.length; i += 1) {
    windows.push(nonEmpty[i]);
  }
  return windows;
}

function findLastNonEmptyLine(text: string): { line: string; start: number; trimmedEndOffset: number } | null {
  const windows = getTrailingLineWindows(text, 1);
  if (windows.length === 0) return null;
  const entry = windows[0];
  const trailingWsLen = entry.line.length - entry.line.trimEnd().length;
  return {
    line: entry.line,
    start: entry.start,
    trimmedEndOffset: entry.start + entry.line.length - trailingWsLen,
  };
}

function toHalfwidthDigits(input: string): string {
  return input.replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0));
}

function rangesOverlap(a: ProofreadIssue, b: ProofreadIssue): boolean {
  return a.field === b.field && a.start < b.end && b.start < a.end;
}

/**
 * 执行离线本地公文校对引擎，覆盖 GB/T 9704—2012 与《党政机关公文处理工作条例》
 * 的 20+ 条高置信、低误报规则（中英双语提示）。
 */
export function runLocalProofread(
  draft: OfficialDraft,
  locale: LocaleCode,
  unitProfile?: UnitProfile
): ProofreadIssue[] {
  const isEn = locale === "en-US";
  const t = (zh: string, en: string) => (isEn ? en : zh);
  const issues: ProofreadIssue[] = [];

  const getFieldSource = (field: ProofreadIssueField): string => {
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
  };

  const pushIssue = (params: {
    ruleId: string;
    field: ProofreadIssueField;
    start: number;
    from: string;
    to?: string;
    severity: ProofreadIssueSeverity;
    category: ProofreadIssueCategory;
    tier?: ProofreadIssueTier;
    errorType?: ProofreadErrorType;
    deterministic?: boolean;
    safeFix?: boolean;
    title: string;
    why: string;
  }) => {
    if (!params.from) return;
    if (params.to !== undefined && params.to === params.from) return;
    const sourceText = getFieldSource(params.field);
    const end = params.start + params.from.length;
    if (params.start < 0 || end > sourceText.length) return;
    if (params.field === "body" && isSkippedExampleLine(sourceText, params.start, end)) {
      return;
    }

    const inferredTier: ProofreadIssueTier =
      params.tier ??
      (params.severity === "error"
        ? "error"
        : params.severity === "info"
          ? "suggestion"
          : params.to !== undefined
            ? "error"
            : "review");

    const inferredErrorType: ProofreadErrorType =
      params.errorType ??
      (params.category === "format" || params.category === "punctuation"
        ? "format"
        : params.category === "policy" || params.category === "structure" || params.category === "finance"
          ? "norm"
          : inferredTier === "suggestion"
            ? "style"
            : "typo");

    issues.push({
      id: `local-${params.ruleId}-${params.field}-${params.start}-${end}`,
      source: "local",
      severity: params.severity,
      category: params.category,
      field: params.field,
      start: params.start,
      end,
      from: params.from,
      ...(params.to !== undefined ? { to: params.to } : {}),
      title: params.title,
      why: params.why,
      fingerprint: computeIssueFingerprint(params.field, params.from, sourceText, params.start),
      tier: inferredTier,
      errorType: inferredErrorType,
      reviewStatus: "deterministic",
      deterministic: params.deterministic ?? (inferredTier === "error"),
      safeFix: params.safeFix ?? false,
    });
  };

  // (1) 发文字号检查：meta.docNo 与正文行首字号（GB/T 9704—2012 §7.2.5）
  const checkDocNoString = (source: string, field: "docNo" | "body") => {
    if (!source) return;
    const fullPattern =
      field === "docNo"
        ? /([\[【(（〔])(\d{4})([\]】)〕）])(\s*)(第)?(\s*)(0*)([1-9]\d*)(\s*)号/g
        : /^([ \t　]*[\u4e00-\u9fff]{1,15})([\[【(（〔])(\d{4})([\]】)〕）])(\s*)(第)?(\s*)(0*)([1-9]\d*)(\s*)号(?=[ \t\r]*$)/gm;

    for (const m of source.matchAll(fullPattern)) {
      if (m.index === undefined) continue;
      const isBody = field === "body";
      const prefix = isBody ? m[1] : "";
      const open = isBody ? m[2] : m[1];
      const year = isBody ? m[3] : m[2];
      const close = isBody ? m[4] : m[3];
      const gap1 = isBody ? m[5] : m[4];
      const di = isBody ? m[6] : m[5];
      const gap2 = isBody ? m[7] : m[6];
      const leadingZeros = isBody ? m[8] : m[7];
      const seq = isBody ? m[9] : m[8];
      const gap3 = isBody ? m[10] : m[9];

      const hasInvalidBracket = open !== "〔" || close !== "〕";
      const hasDi = Boolean(di);
      const hasLeadingZeros = Boolean(leadingZeros);
      const hasExtraSpace = Boolean(gap1 || gap2 || gap3);
      if (!hasInvalidBracket && !hasDi && !hasLeadingZeros && !hasExtraSpace) {
        continue;
      }

      const start = m.index + prefix.length;
      const from = isBody ? m[0].slice(prefix.length) : m[0];
      const to = `〔${year}〕${seq}号`;
      const reasonsZh: string[] = [];
      const reasonsEn: string[] = [];
      if (hasInvalidBracket) {
        reasonsZh.push("年份应使用六角括号“〔〕”");
        reasonsEn.push("use hexagonal brackets 〔〕 around the year");
      }
      if (hasDi) {
        reasonsZh.push("序号不加“第”字");
        reasonsEn.push("omit “第” before the sequence number");
      }
      if (hasLeadingZeros) {
        reasonsZh.push("序号不编虚位（去掉前导零）");
        reasonsEn.push("remove leading zeros from the sequence number");
      }
      if (hasExtraSpace && !hasInvalidBracket && !hasDi && !hasLeadingZeros) {
        reasonsZh.push("字号内部不应夹杂空格");
        reasonsEn.push("remove spaces inside the document number");
      }

      pushIssue({
        ruleId: "docno-format",
        field,
        start,
        from,
        to,
        severity: hasInvalidBracket || hasDi ? "error" : "warning",
        category: "format",
        tier: "error",
        errorType: "format",
        deterministic: true,
        safeFix: true,
        title: t("发文字号格式不规范", "Document number format"),
        why: t(
          `${reasonsZh.join("，")}。见 GB/T 9704—2012 第 7.2.5 条。`,
          `${reasonsEn.join("; ")}. See GB/T 9704–2012 §7.2.5.`
        ),
      });
    }

    // 两位年份提示（不自动修改，避免世纪歧义）
    const shortYearPattern =
      field === "docNo"
        ? /([\[【(（〔])(\d{2})([\]】)〕）])第?\d+号/g
        : /^([ \t　]*[\u4e00-\u9fff]{1,15})([\[【(（〔])(\d{2})([\]】)〕）])第?\d+号(?=[ \t\r]*$)/gm;
    for (const m of source.matchAll(shortYearPattern)) {
      if (m.index === undefined) continue;
      const prefix = field === "body" ? m[1] : "";
      const start = m.index + prefix.length;
      const from = field === "body" ? m[0].slice(prefix.length) : m[0];
      pushIssue({
        ruleId: "docno-short-year",
        field,
        start,
        from,
        severity: "warning",
        category: "format",
        title: t("发文字号年份应标全称", "Use 4-digit year in document number"),
        why: t(
          "年份应标四位全称（如〔2026〕），不得简写。见 GB/T 9704—2012 第 7.2.5 条。",
          "Years must be written in full four digits (e.g. 〔2026〕). See GB/T 9704–2012 §7.2.5."
        ),
      });
    }
  };

  checkDocNoString(draft.meta.docNo, "docNo");
  checkDocNoString(draft.text, "body");

  // 发文字号与成文日期全角阿拉伯数字检查
  for (const field of ["docNo", "date"] as const) {
    const val = getFieldSource(field);
    for (const m of val.matchAll(/[０-９]+/g)) {
      if (m.index === undefined) continue;
      pushIssue({
        ruleId: "fullwidth-digits",
        field,
        start: m.index,
        from: m[0],
        to: toHalfwidthDigits(m[0]),
        severity: "warning",
        category: "format",
        tier: "error",
        errorType: "format",
        deterministic: true,
        safeFix: true,
        title: t("数字应使用半角阿拉伯数字", "Use half-width Arabic digits"),
        why: t(
          "发文字号与成文日期中的数字应使用半角阿拉伯数字标注。见 GB/T 9704—2012。",
          "Use half-width Arabic numerals in document numbers and issuance dates. See GB/T 9704–2012."
        ),
      });
    }
  }

  // (2) 标题标点检查（field: "title"）
  if (draft.title) {
    const trailingPunct = draft.title.match(/[。！？!?.]+(?=\s*$)/);
    if (trailingPunct && trailingPunct.index !== undefined) {
      pushIssue({
        ruleId: "title-trailing-punct",
        field: "title",
        start: trailingPunct.index,
        from: trailingPunct[0],
        to: "",
        severity: "warning",
        category: "punctuation",
        title: t("公文标题末尾不宜使用标点", "Avoid trailing punctuation in title"),
        why: t(
          "公文标题一般不使用句号、叹号、问号等句末标点（书名号、引号等除外）。",
          "Official document titles generally omit trailing sentence punctuation."
        ),
      });
    }
    const trailingStart = trailingPunct?.index ?? draft.title.length;
    for (const m of draft.title.matchAll(/[，。！？；：,!?]/g)) {
      if (m.index === undefined || m.index >= trailingStart) continue;
      pushIssue({
        ruleId: "title-inner-punct",
        field: "title",
        start: m.index,
        from: m[0],
        severity: "warning",
        category: "punctuation",
        title: t("标题内不宜使用该标点", "Review punctuation inside title"),
        why: t(
          "公文标题通常不使用逗号、句号、叹号、问号或分号（书名号、引号、顿号、破折号除外），请酌情调整句式或删去。",
          "Official titles normally avoid commas, periods, question/exclamation marks, or semicolons (guillemets, quotes, enumeration commas, and dashes are allowed)."
        ),
      });
    }
  }

  // (3) 成文日期检查（meta.date 及正文末尾日期行）
  const checkDateSnippet = (line: string, baseOffset: number, field: "date" | "body") => {
    const zhDateRe =
      /([〇○零一二三四五六七八九]{4})年([一二三四五六七八九十]{1,3})月([一二三四五六七八九十廿]{1,3})日/g;
    for (const m of line.matchAll(zhDateRe)) {
      if (m.index === undefined) continue;
      const converted = parseChineseDateMatch(m[1], m[2], m[3]);
      if (!converted) continue;
      pushIssue({
        ruleId: "date-chinese-numerals",
        field,
        start: baseOffset + m.index,
        from: m[0],
        to: converted,
        severity: "warning",
        category: "format",
        title: t("成文日期建议使用阿拉伯数字", "Use Arabic numerals for date"),
        why: t(
          "成文日期应用阿拉伯数字将年、月、日标全，月和日不编虚位。见 GB/T 9704—2012 第 7.3.5.4 条。",
          "Dates should use full Arabic numerals without leading zeros. See GB/T 9704–2012 §7.3.5.4."
        ),
      });
    }

    const paddedDateRe = /(\d{4})年(0[1-9]|1[0-2]|[1-9])月(0[1-9]|[12]\d|3[01]|[1-9])日/g;
    for (const m of line.matchAll(paddedDateRe)) {
      if (m.index === undefined) continue;
      if (!m[2].startsWith("0") && !m[3].startsWith("0")) continue;
      const normalized = `${m[1]}年${Number(m[2])}月${Number(m[3])}日`;
      pushIssue({
        ruleId: "date-leading-zero",
        field,
        start: baseOffset + m.index,
        from: m[0],
        to: normalized,
        severity: "warning",
        category: "format",
        tier: "error",
        errorType: "format",
        deterministic: true,
        safeFix: true,
        title: t("成文日期月日不编虚位", "Remove leading zeros from date"),
        why: t(
          "月、日不编虚位（即“08月05日”应写作“8月5日”）。见 GB/T 9704—2012 第 7.3.5.4 条。",
          "Omit leading zeros in month and day (e.g. 8月5日). See GB/T 9704–2012 §7.3.5.4."
        ),
      });
    }

    if (field === "date") {
      const sepDateRe = /(\d{4})[-/.](0?[1-9]|1[0-2])[-/.](0?[1-9]|[12]\d|3[01])/g;
      for (const m of line.matchAll(sepDateRe)) {
        if (m.index === undefined) continue;
        const normalized = `${m[1]}年${Number(m[2])}月${Number(m[3])}日`;
        pushIssue({
          ruleId: "date-separator-format",
          field: "date",
          start: baseOffset + m.index,
          from: m[0],
          to: normalized,
          severity: "warning",
          category: "format",
          title: t("成文日期应写作年月日格式", "Format date as YYYY年M月D日"),
          why: t(
            "公文成文日期应标明“年、月、日”汉字单位，月、日不编虚位。见 GB/T 9704—2012 第 7.3.5.4 条。",
            "Official document dates should be formatted with 年/月/日 and no leading zeros. See GB/T 9704–2012 §7.3.5.4."
          ),
        });
      }
    }
  };

  if (draft.meta.date) {
    checkDateSnippet(draft.meta.date, 0, "date");
  }
  for (const entry of getTrailingLineWindows(draft.text, 4)) {
    const trimmed = entry.line.trim();
    const isStandaloneDateLine =
      /^(?:[〇○零一二三四五六七八九]{4}年[一二三四五六七八九十]{1,3}月[一二三四五六七八九十廿]{1,3}日|\d{4}年\d{1,2}月\d{1,2}日)$/.test(
        trimmed
      );
    if (isStandaloneDateLine) {
      checkDateSnippet(entry.line, entry.start, "body");
    }
  }

  // (4) 金额大写核查（category: "finance"）
  const moneyRe =
    /(?:(?:合计|共计|总计|金额(?:为)?)\s*(?:人民币)?|人民币)\s*(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d{1,4}))?\s*(万)?元/g;
  for (const m of draft.text.matchAll(moneyRe)) {
    if (m.index === undefined) continue;
    const matchEnd = m.index + m[0].length;
    const trailing = draft.text.slice(matchEnd, matchEnd + 24);
    if (/^\s*[（(]?\s*大写/.test(trailing)) continue;

    const amount = parseMoneyAmountToNumber(m[1], m[2], Boolean(m[3]));
    if (amount === null || amount <= 0) continue;
    const upper = numberToChineseRMB(amount);
    if (!upper) continue;

    pushIssue({
      ruleId: "rmb-uppercase",
      field: "body",
      start: m.index,
      from: m[0],
      to: `${m[0]}（大写：${upper}）`,
      severity: "warning",
      category: "finance",
      tier: "review",
      errorType: "norm",
      deterministic: false,
      safeFix: false,
      title: t("金额未附中文大写", "Missing uppercase RMB amount"),
      why: t(
        `涉财务报销或预算金额建议紧随小写金额标注中文大写“${upper}”，便于审核防篡改。`,
        `Financial amounts should include the Chinese uppercase form (${upper}) to prevent alteration.`
      ),
    });
  }

  // (5) 结构层次序数标点规范（GB/T 9704—2012 §7.3.3）
  const headingHandledRanges: TextRange[] = [];
  const pushHeadingIssue = (
    ruleId: string,
    start: number,
    from: string,
    to: string,
    title: string,
    why: string
  ) => {
    headingHandledRanges.push({ start, end: start + from.length });
    pushIssue({
      ruleId,
      field: "body",
      start,
      from,
      to,
      severity: "warning",
      category: "format",
      tier: "error",
      errorType: "format",
      deterministic: true,
      safeFix: true,
      title,
      why,
    });
  };

  // (5e) 括号全半角混用（优先匹配，顺带修正尾部多余标点，避免重叠）
  for (const m of draft.text.matchAll(
    /^([ \t　]*)([\(（])([一二三四五六七八九十]{1,3}|[1-9]\d{0,2})([\)）])([、.．,，:：])?(?=[ \t]*\S)/gm
  )) {
    if (m.index === undefined) continue;
    const indent = m[1];
    const open = m[2];
    const inner = m[3];
    const close = m[4];
    const trailing = m[5] ?? "";
    const isBadParen = open !== "（" || close !== "）";
    const hasTrailing = Boolean(trailing);
    if (!isBadParen && !hasTrailing) continue;

    const start = m.index + indent.length;
    const from = `${open}${inner}${close}${trailing}`;
    const to = `（${inner}）`;
    const isChineseLevel = /[一二三四五六七八九十]/.test(inner);

    if (isBadParen) {
      pushHeadingIssue(
        "heading-paren-width",
        start,
        from,
        to,
        t("结构层次序数应使用全角括号", "Use full-width parentheses for heading"),
        t(
          `${isChineseLevel ? "二" : "四"}级标题序数应使用全角括号且其后不加标点，如“${to}”。见 GB/T 9704—2012 第 7.3.3 条。`,
          `Use full-width parentheses with no trailing punctuation (${to}). See GB/T 9704–2012 §7.3.3.`
        )
      );
    } else if (hasTrailing) {
      pushHeadingIssue(
        isChineseLevel ? "heading-l2-punct" : "heading-l4-punct",
        start,
        from,
        to,
        t(
          `${isChineseLevel ? "二" : "四"}级标题序数后不加标点`,
          `Remove punctuation after level-${isChineseLevel ? "2" : "4"} marker`
        ),
        t(
          `带括号的序数“${to}”后面不应再加顿号、点号或逗号等标点。见 GB/T 9704—2012 第 7.3.3 条。`,
          `Bracketed heading markers (${to}) must not be followed by punctuation. See GB/T 9704–2012 §7.3.3.`
        )
      );
    }
  }

  // (5a) 一级标题序数：一. / 一, / 一 误用 -> 一、
  for (const m of draft.text.matchAll(
    /^([ \t　]*)([一二三四五六七八九十]{1,3})([.．,，]|[ \t]+)(?=[\u4e00-\u9fffA-Za-z0-9“（])/gm
  )) {
    if (m.index === undefined) continue;
    const indent = m[1];
    const num = m[2];
    const sep = m[3];
    const start = m.index + indent.length;
    const from = `${num}${sep}`;
    const to = `${num}、`;
    pushHeadingIssue(
      "heading-l1-punct",
      start,
      from,
      to,
      t("一级标题序数应使用顿号", "Use enumeration comma for level-1 heading"),
      t(
        `第一层结构层次序数用汉字数字加顿号标注，如“${to}”。见 GB/T 9704—2012 第 7.3.3 条。`,
        `Level-1 headings use Chinese numerals followed by “、” (${to}). See GB/T 9704–2012 §7.3.3.`
      )
    );
  }

  // (5c) 三级标题序数：1、 / 1， / 1． 误用 -> 1. （排除 “1、2季度/月份/标段” 并列数字范围及千分位逗号）
  for (const m of draft.text.matchAll(
    /^([ \t　]*)([1-9]\d{0,2})([、,，．])(?=[ \t]*\S)/gm
  )) {
    if (m.index === undefined) continue;
    const indent = m[1];
    const num = m[2];
    const sep = m[3];
    const afterSlice = draft.text.slice(m.index + m[0].length);
    if (sep === "、" && /^\d{1,2}(?!\d)/.test(afterSlice)) continue;
    if ((sep === "," || sep === "，") && /^\d{3}(?!\d)/.test(afterSlice)) continue;
    const start = m.index + indent.length;
    const from = `${num}${sep}`;
    const to = `${num}.`;
    pushHeadingIssue(
      "heading-l3-punct",
      start,
      from,
      to,
      t("三级标题序数应使用下脚点", "Use period for level-3 heading"),
      t(
        `第三层结构层次序数用阿拉伯数字加下脚圆点标注，如“${to}”。见 GB/T 9704—2012 第 7.3.3 条。`,
        `Level-3 headings use Arabic numerals followed by a period (${to}). See GB/T 9704–2012 §7.3.3.`
      )
    );
  }

  // (6) 文种与行文规范
  if (draft.kind === "报告") {
    for (const m of draft.text.matchAll(
      /妥否[，,]?\s*请批示|请予?批准|请予?审批|恳请批复|请批复|请(?:领导|上级)?批示/g
    )) {
      if (m.index === undefined) continue;
      // 排除正文叙述既往批示落实情况（如“按领导批示整改”）
      const beforeCtx = draft.text.slice(Math.max(0, m.index - 8), m.index);
      if (/(?:按|照|根据|落实|贯彻|依据|传达)[^，。；\n]{0,4}$/.test(beforeCtx)) {
        continue;
      }
      pushIssue({
        ruleId: "report-contains-request",
        field: "body",
        start: m.index,
        from: m[0],
        severity: "error",
        category: "policy",
        tier: "error",
        errorType: "norm",
        deterministic: true,
        safeFix: false,
        title: t("报告中疑似夹带请示用语", "Request wording inside a report"),
        why: t(
          "报告不得夹带请示事项；如需上级批准或答复，请另行制发请示。见《党政机关公文处理工作条例》第十五条。",
          "Reports must not include requests for approval; submit a separate request document. See Article 15."
        ),
      });
    }
  } else if (draft.kind === "请示") {
    // 缺少请示结语
    const bodyChars = countBodyCharacters(draft.text);
    const lastLine = findLastNonEmptyLine(draft.text);
    if (bodyChars > 40 && lastLine) {
      const tailText = draft.text.slice(Math.max(0, draft.text.length - 48));
      if (!/请批示|请审批|请核示|请批复|请示/.test(tailText)) {
        const snippetLen = Math.min(16, lastLine.line.trimEnd().length);
        const start = lastLine.trimmedEndOffset - snippetLen;
        const from = draft.text.slice(start, lastLine.trimmedEndOffset);
        pushIssue({
          ruleId: "request-missing-closing",
          field: "body",
          start,
          from,
          to: `${from}\n妥否，请批示。`,
          severity: "warning",
          category: "structure",
          title: t("请示末尾缺少规范结语", "Missing standard closing for request"),
          why: t(
            "请示结尾通常应使用“妥否，请批示。”“请审批。”等请示用语收束。",
            "Requests for approval normally end with a closing such as “妥否，请批示。”."
          ),
        });
      }
    }

    // 疑似一文多事
    const multiMatterRe =
      /(?:并(?:且)?申请|同时请求|顺便请示|一并请示|同时申请|并请求|顺带申请|并请予?批准)/g;
    for (const [field, source] of [
      ["title", draft.title],
      ["body", draft.text],
    ] as const) {
      for (const m of source.matchAll(multiMatterRe)) {
        if (m.index === undefined) continue;
        pushIssue({
          ruleId: "request-multi-matter",
          field,
          start: m.index,
          from: m[0],
          severity: "warning",
          category: "policy",
          title: t("请示疑似“一文多事”", "Possible multiple matters in one request"),
          why: t(
            "请示应当一文一事；请核实是否包含多个独立请示事项，必要时拆分行文。见《党政机关公文处理工作条例》第十五条。",
            "Each request document should address only one matter. Consider splitting separate requests under Article 15."
          ),
        });
      }
    }
  } else if (draft.kind === "通知") {
    const bodyChars = countBodyCharacters(draft.text);
    const lastLine = findLastNonEmptyLine(draft.text);
    if (bodyChars >= 50 && lastLine) {
      const trimmedLine = lastLine.line.trimEnd();
      const endsWithColon = /[：:]$/.test(trimmedLine);
      const hasClosing = /(?:特此通知|予以通知|一并通知|通知如下|通知。$)/.test(trimmedLine);
      if (!endsWithColon && !hasClosing) {
        const snippetLen = Math.min(16, trimmedLine.length);
        const start = lastLine.trimmedEndOffset - snippetLen;
        const from = draft.text.slice(start, lastLine.trimmedEndOffset);
        pushIssue({
          ruleId: "notice-closing-hint",
          field: "body",
          start,
          from,
          to: `${from}特此通知。`,
          severity: "info",
          category: "structure",
          title: t("通知末尾可补充结语", "Optional closing for notice"),
          why: t(
            "正式通知结尾常以“特此通知。”收束，可按行文习惯决定是否添加。",
            "Formal notices often end with “特此通知。”; add it if appropriate."
          ),
        });
      }
    }
  } else if (draft.kind === "函") {
    for (const m of draft.text.matchAll(/妥否[，,]?\s*请批示|请审批|请核示/g)) {
      if (m.index === undefined) continue;
      pushIssue({
        ruleId: "letter-wrong-closing",
        field: "body",
        start: m.index,
        from: m[0],
        severity: "warning",
        category: "policy",
        title: t("函不宜使用上行请示用语", "Avoid subordinate closing in a letter"),
        why: t(
          "函适用于不相隶属机关商洽工作，结尾宜用“请予支持为荷。”或“请研究函复。”，不宜使用“请批示”。",
          "Official letters between parallel agencies should use “请予支持为荷。” or “请研究函复。” rather than “请批示”."
        ),
      });
    }
  }

  // (7) 高频错别字与不规范用语词表（零误报，检查标题与正文）
  for (const [field, source] of [
    ["title", draft.title],
    ["body", draft.text],
  ] as const) {
    if (!source) continue;
    for (const rule of TYPO_RULES) {
      for (const m of source.matchAll(rule.pattern)) {
        if (m.index === undefined) continue;
        pushIssue({
          ruleId: `typo-${rule.to}`,
          field,
          start: m.index,
          from: m[0],
          to: rule.to,
          severity: "warning",
          category: "wording",
          tier: "error",
          errorType: "typo",
          deterministic: true,
          safeFix: true,
          title: t(`疑似错别字“${m[0]}”`, `Likely typo “${m[0]}”`),
          why: t(rule.zhNote, rule.enNote),
        });
      }
    }
  }

  // (8) 相邻重复用词
  for (const m of draft.text.matchAll(REPEATED_WORD_PATTERN)) {
    if (m.index === undefined) continue;
    pushIssue({
      ruleId: "repeated-word",
      field: "body",
      start: m.index,
      from: m[0],
      to: m[1],
      severity: "warning",
      category: "wording",
      tier: "error",
      errorType: "typo",
      deterministic: true,
      safeFix: true,
      title: t("相邻重复用词", "Repeated wording"),
      why: t(
        `词语“${m[1]}”连续出现两次，请确认是否误输入。`,
        `“${m[1]}” is repeated consecutively; verify whether one should be removed.`
      ),
    });
  }

  // (9) 连续重复标点（排除合法省略号……与破折号——）
  for (const m of draft.text.matchAll(/([，。、；：！？])\1+/g)) {
    if (m.index === undefined) continue;
    pushIssue({
      ruleId: "duplicate-punct",
      field: "body",
      start: m.index,
      from: m[0],
      to: m[1],
      severity: "warning",
      category: "punctuation",
      tier: "error",
      errorType: "format",
      deterministic: true,
      safeFix: true,
      title: t("连续重复标点", "Duplicate punctuation"),
      why: t(
        "连续使用了相同的标点符号，建议仅保留一个。",
        "Keep only one copy of the repeated punctuation mark."
      ),
    });
  }

  // (10) 中文语境混用英文半角标点（排除网址/邮箱/数字小数点/时间）
  const skippedRanges = collectSkippedRanges(draft.text);
  for (const m of draft.text.matchAll(
    /(?<=[\u4e00-\u9fff])([,;:!?])(?=[\u4e00-\u9fff]|$|[ \t]*\r?\n)/g
  )) {
    if (m.index === undefined) continue;
    if (overlapsAny(m.index, m.index + m[0].length, skippedRanges)) continue;
    const replacement = FULLWIDTH_TO_HALFWIDTH_PUNCT[m[1]];
    if (!replacement) continue;
    pushIssue({
      ruleId: "halfwidth-punct",
      field: "body",
      start: m.index,
      from: m[0],
      to: replacement,
      severity: "warning",
      category: "punctuation",
      tier: "error",
      errorType: "format",
      deterministic: true,
      safeFix: true,
      title: t("中文语境误用半角标点", "Half-width punctuation in Chinese text"),
      why: t(
        `中文文字之间建议将英文半角“${m[1]}”改为全角“${replacement}”。`,
        `Replace half-width “${m[1]}” with full-width “${replacement}” in Chinese text.`
      ),
    });
  }

  for (const m of draft.text.matchAll(/\(([^()\r\n]*[\u4e00-\u9fff][^()\r\n]*)\)/g)) {
    if (m.index === undefined) continue;
    const end = m.index + m[0].length;
    if (overlapsAny(m.index, end, skippedRanges)) continue;
    if (overlapsAny(m.index, end, headingHandledRanges)) continue;
    pushIssue({
      ruleId: "halfwidth-parens",
      field: "body",
      start: m.index,
      from: m[0],
      to: `（${m[1]}）`,
      severity: "warning",
      category: "punctuation",
      tier: "error",
      errorType: "format",
      deterministic: true,
      safeFix: true,
      title: t("中文语境误用半角括号", "Half-width parentheses in Chinese text"),
      why: t(
        "括号内包含中文内容时，建议统一使用全角括号“（）”。",
        "Use full-width parentheses “（）” when enclosing Chinese text."
      ),
    });
  }

  // (11) 模糊办理时限提醒
  for (const m of draft.text.matchAll(/尽快|抓紧时间|适时|择机/g)) {
    if (m.index === undefined) continue;
    pushIssue({
      ruleId: "vague-deadline",
      field: "body",
      start: m.index,
      from: m[0],
      severity: "info",
      category: "wording",
      title: t("办理时限待明确", "Clarify vague deadline"),
      why: t(
        `“${m[0]}”表述较模糊；如有明确截止日期，建议补充具体时间节点便于落实。`,
        `“${m[0]}” is vague; specify a concrete deadline if available.`
      ),
    });
  }

  // 附加低误报规则：约数/极值语义冗余
  for (const m of draft.text.matchAll(/大约[^，。；！？\r\n]{1,12}左右/g)) {
    if (m.index === undefined) continue;
    pushIssue({
      ruleId: "redundant-approx",
      field: "body",
      start: m.index,
      from: m[0],
      severity: "info",
      category: "wording",
      title: t("约数表达语义重复", "Redundant approximate phrasing"),
      why: t(
        "“大约”与“左右”语义重复，建议仅保留其一。",
        "“大约” and “左右” repeat approximate meaning; keep only one."
      ),
    });
  }
  for (const m of draft.text.matchAll(/(?:超过|至少)[^，。；！？\r\n]{1,12}以上/g)) {
    if (m.index === undefined) continue;
    pushIssue({
      ruleId: "redundant-bound",
      field: "body",
      start: m.index,
      from: m[0],
      severity: "warning",
      category: "wording",
      title: t("数量范围语义重复", "Redundant range phrasing"),
      why: t(
        "“超过/至少”与“以上”连用存在语义重复，建议删去其一以严谨表达。",
        "Avoid combining “超过/至少” with “以上”; keep one modifier for precision."
      ),
    });
  }

  // 附加低误报规则：待填/待补占位符残留提醒（完整匹配 XXX/×××，排除英文代码与两位/四位年份及常见编辑注记）
  for (const m of draft.text.matchAll(
    /(?:(?<![A-Za-z0-9])X{2,}(?![A-Za-z0-9])|×{2,}|○{2,}|[（(\[【]待[填补](?:[:：][^）)\]】\r\n]{1,24})?[）)\]】]|〔(?![\d０-９]{2,4}(?:[—\-－][\d０-９]{2,4})?〕)(?!(?:注|试行|暂行|草案|修订)〕)[^〔〕\r\n]{1,24}〕)/g
  )) {
    if (m.index === undefined) continue;
    pushIssue({
      ruleId: "placeholder-leftover",
      field: "body",
      start: m.index,
      from: m[0],
      severity: "warning",
      category: "format",
      tier: "review",
      errorType: "norm",
      deterministic: false,
      safeFix: false,
      title: t("存在待补占位符", "Unfilled placeholder detected"),
      why: t(
        `检测到占位符“${m[0]}”，正式印发前请核对并补充真实内容。`,
        `Replace placeholder “${m[0]}” with actual content before finalizing.`
      ),
    });
  }

  // (12) 0ms 确定性硬错扩展：序号连贯、成对标点闭合、日期-星期核验、高频虚词连打、标点与数字细节
  const deterministicFindings = runDeterministicBodyRules(
    draft.text,
    skippedRanges,
    isEn
  );
  for (const finding of deterministicFindings) {
    pushIssue({
      ruleId: finding.ruleId,
      field: "body",
      start: finding.start,
      from: finding.from,
      to: finding.to,
      severity: finding.severity,
      category: finding.category,
      tier: finding.tier,
      errorType: finding.errorType,
      deterministic: finding.deterministic,
      safeFix: finding.safeFix,
      title: finding.title,
      why: finding.why,
    });
  }

  const extendedIssues = runExtendedLocalProofread(draft, locale, unitProfile);
  for (const extIssue of extendedIssues) {
    issues.push(extIssue);
  }

  return sortIssues(issues);
}

export function getIssueGroup(
  issue: ProofreadIssue
): "hard" | "style" | "compliance" {
  const tier = getIssueTier(issue);
  if (
    tier === "error" &&
    issue.category !== "aiTone" &&
    issue.category !== "defensive" &&
    issue.category !== "jianfu"
  ) {
    return "hard";
  }
  if (
    issue.category === "aiTone" ||
    issue.category === "defensive" ||
    tier === "suggestion"
  ) {
    return "style";
  }
  return "compliance";
}

export function isPaperHighlightCategory(
  category: ProofreadIssueCategory
): boolean {
  return (
    category !== "aiTone" &&
    category !== "defensive" &&
    category !== "jianfu"
  );
}

export function getIssueTier(issue: ProofreadIssue): ProofreadIssueTier {
  if (issue.kind === "consistency") return "review";
  if (issue.tier) return issue.tier;
  if (issue.reviewStatus === "confirmed") return "error";
  if (issue.severity === "error") return "error";
  if (issue.severity === "info") return "suggestion";
  return "review";
}

export function isSafeBatchFixIssue(issue: ProofreadIssue): boolean {
  return (
    issue.source === "local" &&
    issue.safeFix === true &&
    issue.kind !== "consistency" &&
    typeof issue.to === "string" &&
    issue.to !== issue.from
  );
}

function getMergePriority(issue: ProofreadIssue): number {
  const tier = getIssueTier(issue);
  // 确定性本地硬错 > 反证确认的 AI 硬错 > 本地待核实 > AI 待核实 > 表达优化建议/弱提示
  if (issue.source === "local" && tier === "error") return 5;
  if (issue.source === "ai" && tier === "error") return 4;
  if (issue.source === "local" && tier === "review") return 3;
  if (issue.source === "ai" && tier === "review") return 2;
  return 1;
}

function sortIssues(issues: ProofreadIssue[]): ProofreadIssue[] {
  return [...issues].sort((a, b) => {
    const fieldDiff = FIELD_ORDER[a.field] - FIELD_ORDER[b.field];
    if (fieldDiff !== 0) return fieldDiff;
    if (a.start !== b.start) return a.start - b.start;
    if (a.end !== b.end) return a.end - b.end;
    const sevDiff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
    if (sevDiff !== 0) return sevDiff;
    return getMergePriority(b) - getMergePriority(a);
  });
}

/**
 * 合并本地规则与 AI 校对结果，剔除已忽略指纹，并对同一字段重叠区间去重
 * （本地高置信格式错误优先）。
 */
export function mergeAndFilterIssues(
  localIssues: ProofreadIssue[],
  aiIssues: ProofreadIssue[],
  ignoredFingerprints: string[]
): ProofreadIssue[] {
  const ignoredSet = new Set(ignoredFingerprints);
  const candidates = [...localIssues, ...aiIssues].filter(
    (issue) => !ignoredSet.has(issue.fingerprint)
  );

  // 按合并优先级与严重度降序挑选，确保高置信本地规则优先占坑
  const prioritized = [...candidates].sort((a, b) => {
    const prioDiff = getMergePriority(b) - getMergePriority(a);
    if (prioDiff !== 0) return prioDiff;
    const sevDiff = SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity];
    if (sevDiff !== 0) return sevDiff;
    if (a.field !== b.field) return FIELD_ORDER[a.field] - FIELD_ORDER[b.field];
    if (a.start !== b.start) return a.start - b.start;
    return a.end - b.end;
  });

  const accepted: ProofreadIssue[] = [];
  for (const candidate of prioritized) {
    if (candidate.kind === "consistency") {
      const dupConsistency = accepted.some(
        (existing) =>
          existing.kind === "consistency" &&
          existing.fingerprint === candidate.fingerprint
      );
      if (!dupConsistency) {
        accepted.push(candidate);
      }
      continue;
    }
    const conflicts = accepted.some(
      (existing) =>
        existing.kind !== "consistency" && rangesOverlap(existing, candidate)
    );
    if (!conflicts) {
      accepted.push(candidate);
    }
  }

  return sortIssues(accepted);
}

const SEGMENT_KIND_PRIORITY: Record<TextHighlightSegment["kind"], number> = {
  polishing: 6,
  flash: 5,
  selection: 4,
  error: 3,
  warning: 2,
  info: 1,
  plain: 0,
};

/**
 * 将正文问题区间（含一致性多证据区间）、锁定选区、AI 处理中流光与落地闪光区间归并切分为
 * 严格递增、互不重叠、拼接后 100% 等于原 `text` 的高亮片段数组，保证镜像层与输入框像素级对齐。
 */
export function resolveBodyHighlightSegments(
  text: string,
  issues: ProofreadIssue[],
  lockedSelection?: TextRange | null,
  polishingRange?: TextRange | null,
  flashRange?: TextRange | null
): TextHighlightSegment[] {
  const len = text.length;
  if (len === 0) return [];

  interface BodyIssueSpan {
    id: string;
    start: number;
    end: number;
    severity: ProofreadIssueSeverity;
  }

  const bodySpans: BodyIssueSpan[] = [];
  const boundarySet = new Set<number>([0, len]);

  for (const issue of issues) {
    if (issue.field !== "body") continue;
    if (issue.kind === "consistency" && Array.isArray(issue.evidenceSpans) && issue.evidenceSpans.length > 0) {
      for (const ev of issue.evidenceSpans) {
        const start = Math.max(0, Math.min(ev.start, len));
        const end = Math.max(0, Math.min(ev.end, len));
        if (end <= start) continue;
        bodySpans.push({ id: issue.id, start, end, severity: "warning" });
        boundarySet.add(start);
        boundarySet.add(end);
      }
      continue;
    }
    const start = Math.max(0, Math.min(issue.start, len));
    const end = Math.max(0, Math.min(issue.end, len));
    if (end <= start) continue;
    bodySpans.push({ id: issue.id, start, end, severity: issue.severity });
    boundarySet.add(start);
    boundarySet.add(end);
  }

  const clampRange = (r?: TextRange | null): TextRange | null => {
    if (!r) return null;
    const start = Math.max(0, Math.min(r.start, len));
    const end = Math.max(0, Math.min(r.end, len));
    if (end <= start) return null;
    boundarySet.add(start);
    boundarySet.add(end);
    return { start, end };
  };

  const validPolishing = clampRange(polishingRange);
  const validFlash = clampRange(flashRange);
  const validSelection = clampRange(lockedSelection);

  const points = Array.from(boundarySet).sort((a, b) => a - b);
  const rawSegments: TextHighlightSegment[] = [];

  for (let i = 0; i < points.length - 1; i += 1) {
    const segStart = points[i];
    const segEnd = points[i + 1];
    if (segEnd <= segStart) continue;

    if (
      validPolishing &&
      validPolishing.start <= segStart &&
      validPolishing.end >= segEnd
    ) {
      rawSegments.push({
        start: segStart,
        end: segEnd,
        text: text.slice(segStart, segEnd),
        kind: "polishing",
      });
      continue;
    }

    if (
      validFlash &&
      validFlash.start <= segStart &&
      validFlash.end >= segEnd
    ) {
      rawSegments.push({
        start: segStart,
        end: segEnd,
        text: text.slice(segStart, segEnd),
        kind: "flash",
      });
      continue;
    }

    if (
      validSelection &&
      validSelection.start <= segStart &&
      validSelection.end >= segEnd
    ) {
      rawSegments.push({
        start: segStart,
        end: segEnd,
        text: text.slice(segStart, segEnd),
        kind: "selection",
      });
      continue;
    }

    let winningSpan: BodyIssueSpan | null = null;
    for (const span of bodySpans) {
      if (span.start > segStart || span.end < segEnd) continue;
      if (!winningSpan) {
        winningSpan = span;
        continue;
      }
      const nextRank = SEGMENT_KIND_PRIORITY[span.severity];
      const curRank = SEGMENT_KIND_PRIORITY[winningSpan.severity];
      if (nextRank > curRank) {
        winningSpan = span;
      } else if (nextRank === curRank) {
        const nextSpan = span.end - span.start;
        const curSpan = winningSpan.end - winningSpan.start;
        if (nextSpan < curSpan || (nextSpan === curSpan && span.start < winningSpan.start)) {
          winningSpan = span;
        }
      }
    }

    if (winningSpan) {
      rawSegments.push({
        start: segStart,
        end: segEnd,
        text: text.slice(segStart, segEnd),
        kind: winningSpan.severity,
        issueId: winningSpan.id,
        issueAt: winningSpan.start,
      });
    } else {
      rawSegments.push({
        start: segStart,
        end: segEnd,
        text: text.slice(segStart, segEnd),
        kind: "plain",
      });
    }
  }

  // 合并相邻同类同归属片段，减少渲染 DOM 节点
  const merged: TextHighlightSegment[] = [];
  for (const seg of rawSegments) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.end === seg.start &&
      prev.kind === seg.kind &&
      prev.issueId === seg.issueId &&
      prev.issueAt === seg.issueAt
    ) {
      prev.end = seg.end;
      prev.text += seg.text;
    } else {
      merged.push(seg);
    }
  }

  return merged;
}
