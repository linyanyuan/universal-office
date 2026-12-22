import type {
  ProofreadErrorType,
  ProofreadIssueCategory,
  ProofreadIssueSeverity,
  ProofreadIssueTier,
  TextRange,
} from "../types";

export interface DeterministicFinding {
  ruleId: string;
  start: number;
  from: string;
  to?: string;
  severity: ProofreadIssueSeverity;
  category: ProofreadIssueCategory;
  tier: ProofreadIssueTier;
  errorType: ProofreadErrorType;
  deterministic: boolean;
  safeFix: boolean;
  title: string;
  why: string;
}

// 仅豁免明确标注的错例/示例前缀行，避免误伤含「统一社会信用代码」「填写示例」或 URL 的正常公文段落
const QUOTED_OR_EXAMPLE_LINE_RE = /^[ \t\u3000]*(?:错例|错误示例|正例|反例)\s*[：:]/;

export function isSkippedExampleLine(
  text: string,
  start: number,
  end: number
): boolean {
  const lineStart = text.lastIndexOf("\n", Math.max(0, start - 1)) + 1;
  const lineEnd = text.indexOf("\n", end);
  const line = text.slice(lineStart, lineEnd < 0 ? text.length : lineEnd);
  return QUOTED_OR_EXAMPLE_LINE_RE.test(line);
}

function overlapsRanges(
  start: number,
  end: number,
  ranges: readonly TextRange[]
): boolean {
  return ranges.some((r) => start < r.end && end > r.start);
}

/* ------------------------------------------------------------------ *
 * 1. 公文四级标题序号连贯性（一、→（一）→1.→（1））
 * ------------------------------------------------------------------ */

const CN_DIGITS: Record<string, number> = {
  〇: 0,
  零: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
  七: 7,
  八: 8,
  九: 9,
};
const CN_NUM_CHARS = ["零", "一", "二", "三", "四", "五", "六", "七", "八", "九"];

function parseCnNumber(raw: string): number | null {
  if (!raw) return null;
  if (/^[一二三四五六七八九]$/.test(raw)) return CN_DIGITS[raw] ?? null;
  if (raw === "十") return 10;
  if (/^十[一二三四五六七八九]$/.test(raw)) return 10 + (CN_DIGITS[raw[1]] ?? 0);
  if (/^[二三四五六七八九]十$/.test(raw)) return (CN_DIGITS[raw[0]] ?? 0) * 10;
  if (/^[二三四五六七八九]十[一二三四五六七八九]$/.test(raw)) {
    return (CN_DIGITS[raw[0]] ?? 0) * 10 + (CN_DIGITS[raw[2]] ?? 0);
  }
  return null;
}

function toCnNumber(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 99) return String(n);
  if (n <= 9) return CN_NUM_CHARS[n];
  if (n === 10) return "十";
  if (n < 20) return `十${CN_NUM_CHARS[n - 10]}`;
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  return ones === 0
    ? `${CN_NUM_CHARS[tens]}十`
    : `${CN_NUM_CHARS[tens]}十${CN_NUM_CHARS[ones]}`;
}

function formatHeadingToken(level: number, num: number): string {
  if (level === 0) return `${toCnNumber(num)}、`;
  if (level === 1) return `（${toCnNumber(num)}）`;
  if (level === 2) return `${num}.`;
  return `（${num}）`;
}

const HEADING_PATTERNS: ReadonlyArray<{ level: number; re: RegExp; malformed?: boolean }> = [
  // 标准与常见错误标点变体一并纳入序号追踪，避免单个错标点导致后续全部触发「跳号」误报
  { level: 0, re: /^([ \t\u3000]*)(([一二三四五六七八九十]+)、)(?=[ \t]*\S)/ },
  { level: 0, re: /^([ \t\u3000]*)(([一二三四五六七八九十]+)[.．,，])(?=[ \t]*[\u4e00-\u9fffA-Za-z0-9“（])/, malformed: true },
  { level: 1, re: /^([ \t\u3000]*)(（([一二三四五六七八九十]+)）)(?=[ \t]*\S)/ },
  { level: 1, re: /^([ \t\u3000]*)([\(（]([一二三四五六七八九十]+)[\)）][、.．,，:：]?)(?=[ \t]*\S)/, malformed: true },
  { level: 2, re: /^([ \t\u3000]*)((\d{1,2})\.)(?!\d)(?=[ \t]*\S)/ },
  { level: 2, re: /^([ \t\u3000]*)((\d{1,2})[、,，．])(?!\d{1,2}(?!\d))(?=[ \t]*\S)/, malformed: true },
  { level: 3, re: /^([ \t\u3000]*)(（(\d{1,2})）)(?=[ \t]*\S)/ },
  { level: 3, re: /^([ \t\u3000]*)([\(（](\d{1,2})[\)）][、.．,，:：]?)(?=[ \t]*\S)/, malformed: true },
];

export function scanHeadingNumbering(
  text: string,
  isEn: boolean
): DeterministicFinding[] {
  const t = (zh: string, en: string) => (isEn ? en : zh);
  const findings: DeterministicFinding[] = [];
  const counts = [0, 0, 0, 0];
  const lines = text.split("\n");
  let offset = 0;

  for (const rawLine of lines) {
    const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    let matched: {
      level: number;
      value: number;
      token: string;
      start: number;
      end: number;
      malformed: boolean;
    } | null = null;

    for (const item of HEADING_PATTERNS) {
      const m = item.re.exec(line);
      if (!m) continue;
      const token = m[2];
      const value = item.level <= 1 ? parseCnNumber(m[3]) : Number(m[3]);
      if (value === null || !Number.isInteger(value) || value < 1 || value > 50) {
        continue;
      }
      const start = offset + m[1].length;
      matched = {
        level: item.level,
        value,
        token,
        start,
        end: start + token.length,
        malformed: Boolean(item.malformed),
      };
      break;
    }

    if (matched && !isSkippedExampleLine(text, matched.start, matched.end)) {
      const { level, value, token, start, malformed } = matched;
      const prev = counts[level];
      if (malformed) {
        // 错标点行交由 rules.ts 标点规则修正，此处仅同步序号计数防止下一行误报跳号
        counts[level] = value;
        for (let sub = level + 1; sub < counts.length; sub += 1) {
          counts[sub] = 0;
        }
      } else if (prev > 0) {
        if (value === prev) {
          const expected = prev + 1;
          const suggestion = formatHeadingToken(level, expected);
          findings.push({
            ruleId: "heading-seq-duplicate",
            start,
            from: token,
            to: suggestion,
            severity: "error",
            category: "structure",
            tier: "error",
            errorType: "format",
            deterministic: true,
            safeFix: false,
            title: t("同级标题序号重复", "Duplicate heading number"),
            why: t(
              `同级标题序号「${token}」重复出现，按前文顺序应为「${suggestion}」，请核对后修改。`,
              `Heading marker "${token}" repeats the previous item; expected "${suggestion}".`
            ),
          });
          counts[level] = expected;
          for (let sub = level + 1; sub < counts.length; sub += 1) {
            counts[sub] = 0;
          }
        } else if (value > prev + 1) {
          const expected = prev + 1;
          const suggestion = formatHeadingToken(level, expected);
          findings.push({
            ruleId: "heading-seq-skip",
            start,
            from: token,
            to: suggestion,
            severity: "error",
            category: "structure",
            tier: "error",
            errorType: "format",
            deterministic: true,
            safeFix: false,
            title: t("同级标题序号跳号", "Skipped heading number"),
            why: t(
              `同级标题序号由「${formatHeadingToken(level, prev)}」跳至「${token}」，疑漏编「${suggestion}」，请核对序号或段落。`,
              `Heading sequence jumped from "${formatHeadingToken(level, prev)}" to "${token}" (missing "${suggestion}").`
            ),
          });
          counts[level] = value;
          for (let sub = level + 1; sub < counts.length; sub += 1) {
            counts[sub] = 0;
          }
        } else {
          counts[level] = value;
          for (let sub = level + 1; sub < counts.length; sub += 1) {
            counts[sub] = 0;
          }
        }
      } else {
        counts[level] = value;
        for (let sub = level + 1; sub < counts.length; sub += 1) {
          counts[sub] = 0;
        }
      }
    }

    offset += rawLine.length + 1;
  }

  return findings;
}

/* ------------------------------------------------------------------ *
 * 2. 成对标点闭合检查（“” / （） / 《》，遵循 GB/T 15834 跨段引文规则）
 * ------------------------------------------------------------------ */

const PAIRED_MARKS = [
  { open: "“", close: "”", zhName: "中文双引号", enName: "double quotes", allowContinuation: true },
  { open: "（", close: "）", zhName: "中文括号", enName: "parentheses", allowContinuation: false },
  { open: "《", close: "》", zhName: "书名号", enName: "title marks", allowContinuation: false },
] as const;

function spanAround(
  text: string,
  index: number,
  paragraphStart: number,
  paragraphEnd: number
): { start: number; from: string } {
  const start = Math.max(paragraphStart, index - 2);
  const end = Math.min(paragraphEnd, index + 3);
  return { start, from: text.slice(start, end) };
}

export function scanPairedPunctuation(
  text: string,
  isEn: boolean
): DeterministicFinding[] {
  const t = (zh: string, en: string) => (isEn ? en : zh);
  const findings: DeterministicFinding[] = [];
  const rawLines = text.split("\n");
  const paragraphs: Array<{ text: string; start: number; end: number }> = [];
  let offset = 0;

  for (const rawLine of rawLines) {
    const clean = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
    paragraphs.push({ text: clean, start: offset, end: offset + clean.length });
    offset += rawLine.length + 1;
  }

  for (let pIndex = 0; pIndex < paragraphs.length; pIndex += 1) {
    const para = paragraphs[pIndex];
    if (!para.text.trim() || QUOTED_OR_EXAMPLE_LINE_RE.test(para.text)) continue;

    let nextNonEmpty = "";
    for (let j = pIndex + 1; j < paragraphs.length; j += 1) {
      if (paragraphs[j].text.trim()) {
        nextNonEmpty = paragraphs[j].text.trimStart();
        break;
      }
    }

    for (const pair of PAIRED_MARKS) {
      const stack: number[] = [];
      for (let i = 0; i < para.text.length; i += 1) {
        const ch = para.text[i];
        if (ch === pair.open) {
          stack.push(para.start + i);
        } else if (ch === pair.close) {
          if (stack.length > 0) {
            stack.pop();
          } else {
            const abs = para.start + i;
            const span = spanAround(text, abs, para.start, para.end);
            findings.push({
              ruleId: "paired-punct-extra-close",
              start: span.start,
              from: span.from,
              severity: "error",
              category: "punctuation",
              tier: "error",
              errorType: "format",
              deterministic: true,
              safeFix: false,
              title: t(`多余的右${pair.zhName}`, `Unmatched closing ${pair.enName}`),
              why: t(
                `本段出现多余的右${pair.zhName}「${pair.close}」，缺少与之配对的「${pair.open}」。`,
                `Unmatched closing mark "${pair.close}" without a matching "${pair.open}" in this paragraph.`
              ),
            });
          }
        }
      }

      if (stack.length > 0) {
        // GB/T 15834: multi-paragraph quotations may omit closing quote at paragraph end when next paragraph begins with “
        if (
          pair.allowContinuation &&
          stack.length === 1 &&
          nextNonEmpty.startsWith(pair.open)
        ) {
          continue;
        }
        const abs = stack[stack.length - 1];
        const span = spanAround(text, abs, para.start, para.end);
        findings.push({
          ruleId: "paired-punct-unclosed",
          start: span.start,
          from: span.from,
          severity: "error",
          category: "punctuation",
          tier: "error",
          errorType: "format",
          deterministic: true,
          safeFix: false,
          title: t(`${pair.zhName}未闭合`, `Unclosed ${pair.enName}`),
          why: t(
            `本段${pair.zhName}「${pair.open}」未闭合，缺少对应的「${pair.close}」。`,
            `Opening mark "${pair.open}" is not closed with "${pair.close}" in this paragraph.`
          ),
        });
      }
    }
  }

  return findings;
}

/* ------------------------------------------------------------------ *
 * 3. 日期合法性与日期-星期核验
 * ------------------------------------------------------------------ */

const WEEKDAYS = ["日", "一", "二", "三", "四", "五", "六"];
const WEEKDAY_TO_NUM: Record<string, number> = {
  日: 0,
  天: 0,
  一: 1,
  二: 2,
  三: 3,
  四: 4,
  五: 5,
  六: 6,
};
const MAX_DAYS_BY_MONTH = [0, 31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

function daysInMonth(year: number, month: number): number {
  if (month < 1 || month > 12) return 0;
  if (month === 2) {
    const leap = (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
    return leap ? 29 : 28;
  }
  return MAX_DAYS_BY_MONTH[month];
}

const FULL_DATE_RE =
  /(19\d{2}|20\d{2})年(\d{1,2})月(\d{1,2})日(?:[ \t]*([（(]?)[ \t]*(星期|周)([一二三四五六日天])[ \t]*([）)]?))?/g;
const MONTH_DAY_RE = /(?<!\d年)(?<!\d)(\d{1,2})月(\d{1,2})日/g;

export function scanCalendarDates(
  text: string,
  isEn: boolean
): DeterministicFinding[] {
  const t = (zh: string, en: string) => (isEn ? en : zh);
  const findings: DeterministicFinding[] = [];
  const covered: TextRange[] = [];

  for (const m of text.matchAll(FULL_DATE_RE)) {
    if (m.index === undefined) continue;
    const start = m.index;
    const end = start + m[0].length;
    covered.push({ start, end });
    if (isSkippedExampleLine(text, start, end)) continue;

    const year = Number(m[1]);
    const month = Number(m[2]);
    const day = Number(m[3]);
    const maxDay = daysInMonth(year, month);

    if (month < 1 || month > 12 || day < 1 || day > maxDay) {
      findings.push({
        ruleId: "calendar-invalid-date",
        start,
        from: m[0],
        severity: "error",
        category: "format",
        tier: "error",
        errorType: "logic",
        deterministic: true,
        safeFix: false,
        title: t("日历日期不存在", "Invalid calendar date"),
        why:
          month < 1 || month > 12
            ? t(
                `日期「${year}年${month}月${day}日」月份无效（应为 1—12 月）。`,
                `Date "${year}-${month}-${day}" has an invalid month.`
              )
            : t(
                `日期「${year}年${month}月${day}日」不存在（${year}年${month}月最多 ${maxDay} 天）。`,
                `Date "${year}-${month}-${day}" does not exist (max ${maxDay} days).`
              ),
      });
      continue;
    }

    if (m[5] && m[6]) {
      const actualNum = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
      const writtenNum = WEEKDAY_TO_NUM[m[6]];
      if (actualNum !== writtenNum) {
        const prefix = m[5];
        const actualChar =
          actualNum === 0 && m[6] === "天" ? "天" : WEEKDAYS[actualNum];
        const fixed = m[0].replace(
          `${prefix}${m[6]}`,
          `${prefix}${actualChar}`
        );
        findings.push({
          ruleId: "calendar-weekday-mismatch",
          start,
          from: m[0],
          to: fixed,
          severity: "error",
          category: "format",
          tier: "error",
          errorType: "logic",
          deterministic: true,
          safeFix: false,
          title: t("日期与星期不符", "Date and weekday mismatch"),
          why: t(
            `${year}年${month}月${day}日实为${prefix}${actualChar}，与原文「${prefix}${m[6]}」不符，请核对日期或星期。`,
            `${year}-${month}-${day} is actually ${prefix}${actualChar}, not ${prefix}${m[6]}.`
          ),
        });
      }
    }
  }

  for (const m of text.matchAll(MONTH_DAY_RE)) {
    if (m.index === undefined) continue;
    const start = m.index;
    const end = start + m[0].length;
    if (overlapsRanges(start, end, covered)) continue;
    if (isSkippedExampleLine(text, start, end)) continue;

    const month = Number(m[1]);
    const day = Number(m[2]);
    const maxDay = month >= 1 && month <= 12 ? MAX_DAYS_BY_MONTH[month] : 0;
    if (month < 1 || month > 12 || day < 1 || day > maxDay) {
      findings.push({
        ruleId: "calendar-invalid-md",
        start,
        from: m[0],
        severity: "error",
        category: "format",
        tier: "error",
        errorType: "logic",
        deterministic: true,
        safeFix: false,
        title: t("日历日期不存在", "Invalid calendar date"),
        why:
          month < 1 || month > 12
            ? t(
                `日期「${m[0]}」月份无效（应为 1—12 月）。`,
                `Date "${m[0]}" has an invalid month.`
              )
            : t(
                `日期「${m[0]}」不存在（${month}月最多 ${maxDay} 天）。`,
                `Date "${m[0]}" does not exist (max ${maxDay} days).`
              ),
      });
    }
  }

  return findings;
}

/* ------------------------------------------------------------------ *
 * 4. 高频虚词与连接词连打叠字（零误报白名单）
 * ------------------------------------------------------------------ */

const DOUBLED_SINGLE_RULES: ReadonlyArray<{
  pattern: RegExp;
  replace: string;
  excludeContext?: RegExp;
  zhReason: string;
  enReason: string;
}> = [
  {
    pattern: /(?<![目标])的的(?!确)/g,
    replace: "的",
    excludeContext: /的的确确|目的的确|标的的/,
    zhReason: "疑多字连打「的的」，通常只需保留一个「的」。",
    enReason: 'Likely accidental duplicate "的的"; keep a single "的".',
  },
  {
    pattern: /(?<![不为除明得])了了(?!解|结|却|然|断|如|不|无|之|分明)/g,
    replace: "了",
    excludeContext: /为了了解|除了了解|小时了了|一目了了/,
    zhReason: "疑多字连打「了了」，通常只需保留一个「了」。",
    enReason: 'Likely accidental duplicate "了了"; keep a single "了".',
  },
  {
    pattern: /(?<![参给赠授])与与(?!会|共|其|之|否)/g,
    replace: "与",
    zhReason: "疑多字连打「与与」，通常只需保留一个「与」。",
    enReason: 'Likely accidental duplicate "与与"; keep a single "与".',
  },
  {
    pattern: /或或/g,
    replace: "或",
    zhReason: "疑多字连打「或或」，通常只需保留一个「或」。",
    enReason: 'Likely accidental duplicate "或或"; keep a single "或".',
  },
  {
    pattern: /但但/g,
    replace: "但",
    zhReason: "疑多字连打「但但」，通常只需保留一个「但」。",
    enReason: 'Likely accidental duplicate "但但"; keep a single "但".',
  },
  {
    pattern: /而而(?!言|且|后|已|论)/g,
    replace: "而",
    zhReason: "疑多字连打「而而」，通常只需保留一个「而」。",
    enReason: 'Likely accidental duplicate "而而"; keep a single "而".',
  },
];

const DOUBLED_CONNECTIVES = [
  "关于",
  "按照",
  "根据",
  "以及",
  "因为",
  "所以",
  "但是",
  "而且",
  "并且",
  "同时",
  "其中",
  "目前",
] as const;

export function scanDoubledFunctionWords(
  text: string,
  isEn: boolean
): DeterministicFinding[] {
  const t = (zh: string, en: string) => (isEn ? en : zh);
  const findings: DeterministicFinding[] = [];

  for (const rule of DOUBLED_SINGLE_RULES) {
    for (const m of text.matchAll(rule.pattern)) {
      if (m.index === undefined) continue;
      const start = m.index;
      const end = start + m[0].length;
      if (isSkippedExampleLine(text, start, end)) continue;
      if (rule.excludeContext) {
        const around = text.slice(
          Math.max(0, start - 4),
          Math.min(text.length, end + 4)
        );
        if (rule.excludeContext.test(around)) continue;
      }
      findings.push({
        ruleId: `doubled-char-${rule.replace}`,
        start,
        from: m[0],
        to: rule.replace,
        severity: "warning",
        category: "wording",
        tier: "error",
        errorType: "typo",
        deterministic: true,
        safeFix: true,
        title: t(`多字连打“${m[0]}”`, `Duplicated character "${m[0]}"`),
        why: t(rule.zhReason, rule.enReason),
      });
    }
  }

  for (const phrase of DOUBLED_CONNECTIVES) {
    const doubled = `${phrase}${phrase}`;
    let idx = 0;
    while ((idx = text.indexOf(doubled, idx)) !== -1) {
      const end = idx + doubled.length;
      if (!isSkippedExampleLine(text, idx, end)) {
        findings.push({
          ruleId: `doubled-conn-${phrase}`,
          start: idx,
          from: doubled,
          to: phrase,
          severity: "warning",
          category: "wording",
          tier: "error",
          errorType: "typo",
          deterministic: true,
          safeFix: true,
          title: t("相邻重复用词", "Repeated phrase"),
          why: t(
            `词语「${phrase}」连续重复出现，疑为录入或粘贴多字。`,
            `"${phrase}" is repeated consecutively; likely a typing or paste duplicate.`
          ),
        });
      }
      idx = end;
    }
  }

  return findings;
}

/* ------------------------------------------------------------------ *
 * 5. GB/T 9704 标点与数字细节（省略号、破折号、附件冒号、半角句点、数字起止线）
 * ------------------------------------------------------------------ */

export function scanPunctuationAndNumberDetails(
  text: string,
  skippedRanges: readonly TextRange[],
  isEn: boolean
): DeterministicFinding[] {
  const t = (zh: string, en: string) => (isEn ? en : zh);
  const findings: DeterministicFinding[] = [];

  // 句号后紧跟分号
  for (const m of text.matchAll(/。；/g)) {
    if (m.index === undefined) continue;
    if (isSkippedExampleLine(text, m.index, m.index + m[0].length)) continue;
    findings.push({
      ruleId: "punct-semi-after-period",
      start: m.index,
      from: m[0],
      to: "。",
      severity: "warning",
      category: "punctuation",
      tier: "error",
      errorType: "format",
      deterministic: true,
      safeFix: true,
      title: t("句号后多余分号", "Extra semicolon after period"),
      why: t("句末句号之后不应再跟分号。", "Remove the redundant semicolon after the period."),
    });
  }

  // 单个省略号 … -> ……
  for (const m of text.matchAll(/(?<!…)…(?!…)/g)) {
    if (m.index === undefined) continue;
    if (isSkippedExampleLine(text, m.index, m.index + 1)) continue;
    findings.push({
      ruleId: "punct-single-ellipsis",
      start: m.index,
      from: m[0],
      to: "……",
      severity: "warning",
      category: "punctuation",
      tier: "error",
      errorType: "format",
      deterministic: true,
      safeFix: true,
      title: t("省略号应占两格", "Use standard double ellipsis"),
      why: t(
        "中文省略号占两个字位置，应写作「……」。",
        'Chinese ellipsis occupies two character spaces ("……").'
      ),
    });
  }

  // 连续半角句点 ... -> ……
  for (const m of text.matchAll(/\.{3,}/g)) {
    if (m.index === undefined) continue;
    const end = m.index + m[0].length;
    if (overlapsRanges(m.index, end, skippedRanges)) continue;
    if (isSkippedExampleLine(text, m.index, end)) continue;
    findings.push({
      ruleId: "punct-ascii-ellipsis",
      start: m.index,
      from: m[0],
      to: "……",
      severity: "warning",
      category: "punctuation",
      tier: "error",
      errorType: "format",
      deterministic: true,
      safeFix: true,
      title: t("省略号误用半角句点", "ASCII dots used as ellipsis"),
      why: t(
        "公文省略号应使用中文「……」，不宜用连续半角句点。",
        'Replace ASCII dots with standard Chinese ellipsis "……".'
      ),
    });
  }

  // 连续半角短横 -- -> —— (跳过整行分隔线)
  for (const m of text.matchAll(/--+/g)) {
    if (m.index === undefined) continue;
    const end = m.index + m[0].length;
    if (overlapsRanges(m.index, end, skippedRanges)) continue;
    if (isSkippedExampleLine(text, m.index, end)) continue;
    const lineStart = text.lastIndexOf("\n", Math.max(0, m.index - 1)) + 1;
    const lineEndIdx = text.indexOf("\n", end);
    const line = text.slice(lineStart, lineEndIdx < 0 ? text.length : lineEndIdx).trim();
    if (/^-+$/.test(line)) continue;
    findings.push({
      ruleId: "punct-ascii-dash",
      start: m.index,
      from: m[0],
      to: "——",
      severity: "warning",
      category: "punctuation",
      tier: "error",
      errorType: "format",
      deterministic: true,
      safeFix: true,
      title: t("破折号误用半角连字符", "ASCII hyphens used as em-dash"),
      why: t(
        "中文破折号应写作「——」（占两个字位置）。",
        'Use standard Chinese dash "——" instead of repeated hyphens.'
      ),
    });
  }

  // 附件冒号全角规范
  for (const m of text.matchAll(/附件[ \t]*:[ \t]*/g)) {
    if (m.index === undefined) continue;
    if (isSkippedExampleLine(text, m.index, m.index + m[0].length)) continue;
    findings.push({
      ruleId: "punct-attach-colon",
      start: m.index,
      from: m[0],
      to: "附件：",
      severity: "warning",
      category: "punctuation",
      tier: "error",
      errorType: "format",
      deterministic: true,
      safeFix: true,
      title: t("附件冒号应使用全角", "Use full-width colon after 附件"),
      why: t(
        "附件说明行的冒号应使用全角「：」。见 GB/T 9704—2012 第 7.3.4 条。",
        'Use full-width colon "附件：" per GB/T 9704–2012 §7.3.4.'
      ),
    });
  }

  // 汉字后紧跟半角句点
  for (const m of text.matchAll(
    /(?<=[\u4e00-\u9fff])\.(?=[\u4e00-\u9fff]|$|[ \t]*\r?\n)/g
  )) {
    if (m.index === undefined) continue;
    const end = m.index + 1;
    if (overlapsRanges(m.index, end, skippedRanges)) continue;
    if (isSkippedExampleLine(text, m.index, end)) continue;
    findings.push({
      ruleId: "punct-half-period",
      start: m.index,
      from: m[0],
      to: "。",
      severity: "warning",
      category: "punctuation",
      tier: "error",
      errorType: "format",
      deterministic: true,
      safeFix: true,
      title: t("中文句末误用半角句点", "Half-width period in Chinese text"),
      why: t(
        "中文句末应使用全角句号「。」，不宜用半角句点。",
        'Use full-width Chinese period "。" instead of ASCII ".".'
      ),
    });
  }

  // 数字起止范围连字符（排除电话/日期/小数，人工确认）
  for (const m of text.matchAll(
    /(?<![\d.\-])(\d{1,4})[ \t]*-[ \t]*(\d{1,4})(?![\d.\-])/g
  )) {
    if (m.index === undefined) continue;
    const end = m.index + m[0].length;
    if (overlapsRanges(m.index, end, skippedRanges)) continue;
    if (isSkippedExampleLine(text, m.index, end)) continue;
    findings.push({
      ruleId: "num-dash-range",
      start: m.index,
      from: m[0],
      to: `${m[1]}—${m[2]}`,
      severity: "info",
      category: "format",
      tier: "review",
      errorType: "format",
      deterministic: false,
      safeFix: false,
      title: t("起止范围宜用一字线", "Consider em-dash for numeric range"),
      why: t(
        "时间、年份、数值的起止范围通常使用一字线「—」（若为型号或房间编号请忽略）。",
        'Use "—" for numeric/year ranges (ignore if this is a model or room code).'
      ),
    });
  }

  // 量词前「二个」->「两个」
  for (const m of text.matchAll(
    /(?<![第十百千万亿几数两〇零一二三四五六七八九（）()])二个/g
  )) {
    if (m.index === undefined) continue;
    if (isSkippedExampleLine(text, m.index, m.index + m[0].length)) continue;
    findings.push({
      ruleId: "norm-er-ge",
      start: m.index,
      from: m[0],
      to: "两个",
      severity: "info",
      category: "wording",
      tier: "suggestion",
      errorType: "norm",
      deterministic: false,
      safeFix: false,
      title: t("量词前宜用“两”", 'Prefer "两个" over "二个"'),
      why: t(
        "量词前的数字通常写作「两个」而非「二个」。",
        'Use "两个" rather than "二个" before a classifier.'
      ),
    });
  }

  return findings;
}

export function runDeterministicBodyRules(
  text: string,
  skippedRanges: readonly TextRange[],
  isEn: boolean
): DeterministicFinding[] {
  if (!text.trim()) return [];
  return [
    ...scanHeadingNumbering(text, isEn),
    ...scanPairedPunctuation(text, isEn),
    ...scanCalendarDates(text, isEn),
    ...scanDoubledFunctionWords(text, isEn),
    ...scanPunctuationAndNumberDetails(text, skippedRanges, isEn),
  ];
}
