import { getNotesLocale, nt, type LocaleCode } from "./i18n";

export interface TocHeading {
  index: number;
  level: 1 | 2 | 3 | 4;
  text: string;
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/~~(.*?)~~/g, "$1")
    .replace(/<[^>]+>/g, "")
    .trim();
}

/**
 * Extracts level 1–4 ATX headings from GFM Markdown while skipping fenced code blocks.
 */
export function extractTocHeadings(markdown: string): TocHeading[] {
  if (!markdown) return [];

  const lines = markdown.split(/\r?\n/);
  const headings: TocHeading[] = [];
  let activeFenceChar: "`" | "~" | null = null;
  let activeFenceLen = 0;

  for (const rawLine of lines) {
    const trimmed = rawLine.trimStart();

    if (activeFenceChar) {
      const closeRe = new RegExp(`^${activeFenceChar}{${activeFenceLen},}\\s*$`);
      if (closeRe.test(trimmed)) {
        activeFenceChar = null;
        activeFenceLen = 0;
      }
      continue;
    }

    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
    if (fenceMatch) {
      activeFenceChar = fenceMatch[1][0] as "`" | "~";
      activeFenceLen = fenceMatch[1].length;
      continue;
    }

    const headingMatch = trimmed.match(/^(#{1,4})\s+(.+?)\s*#*$/);
    if (headingMatch) {
      const level = headingMatch[1].length as 1 | 2 | 3 | 4;
      const text = stripInlineMarkdown(headingMatch[2]);
      if (text) {
        headings.push({
          index: headings.length,
          level,
          text,
        });
      }
    }
  }

  return headings;
}

/**
 * Counts Chinese characters (CJK) + Latin/numeric words after stripping Markdown syntax.
 */
export function countWords(markdown: string): number {
  if (!markdown || !markdown.trim()) return 0;

  const plain = markdown
    // Remove code fence marker lines (keep code body text)
    .replace(/^[ \t]*(`{3,}|~{3,})[^\n]*$/gm, " ")
    // Replace images and links with visible text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, " $1 ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, " $1 ")
    // Remove HTML tags
    .replace(/<[^>]+>/g, " ")
    // Remove GFM task checkboxes & list bullets
    .replace(/^[ \t]*[-*+]\s+\[[ xX]\]\s+/gm, " ")
    // Remove table alignment rows
    .replace(/^[ \t]*\|?(?:\s*:?-{3,}:?\s*\|)+\s*:?-{3,}:?\s*\|?[ \t]*$/gm, " ")
    // Strip Markdown punctuation & formatting markers
    .replace(/[#>*`|~_\-[\]()]/g, " ")
    .trim();

  if (!plain) return 0;

  const cjkMatches = plain.match(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g);
  const cjkCount = cjkMatches ? cjkMatches.length : 0;

  const nonCjk = plain.replace(/[\u4e00-\u9fff\u3400-\u4dbf\uf900-\ufaff]/g, " ");
  const wordMatches = nonCjk.match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g);
  const latinCount = wordMatches ? wordMatches.length : 0;

  return cjkCount + latinCount;
}

/**
 * Estimates reading time in minutes (minimum 1 min, ~350 chars/min).
 */
export function estimateReadingMinutes(wordCount: number): number {
  if (!Number.isFinite(wordCount) || wordCount <= 0) return 1;
  return Math.max(1, Math.ceil(wordCount / 350));
}

/**
 * Extracts a clean 1–2 line plain-text preview snippet from Markdown.
 */
export function extractSnippet(markdown: string, maxLen = 80): string {
  if (!markdown || !markdown.trim()) return "";

  const lines = markdown.split(/\r?\n/);
  const parts: string[] = [];
  let inFence = false;

  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed) continue;

    if (/^(`{3,}|~{3,})/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }

    if (inFence) {
      // Include concise code line if snippet still empty
      if (parts.length === 0) {
        parts.push(trimmed);
      }
      continue;
    }

    // Skip horizontal rules and GFM table separator rows
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) continue;
    if (/^\|?(?:\s*:?-{2,}:?\s*\|)+\s*:?-{2,}:?\s*\|?$/.test(trimmed)) continue;

    let cleaned = trimmed
      .replace(/^#{1,6}\s+/, "")
      .replace(/^>\s?/, "")
      .replace(/^[-*+]\s+\[[ xX]\]\s+/, "")
      .replace(/^[-*+]\s+/, "")
      .replace(/^\d+\.\s+/, "");

    // Flatten Markdown table pipes into spaces
    if (cleaned.includes("|")) {
      cleaned = cleaned
        .replace(/^\||\|$/g, "")
        .split("|")
        .map((cell) => cell.trim())
        .filter(Boolean)
        .join(" · ");
    }

    cleaned = stripInlineMarkdown(cleaned).replace(/\s+/g, " ").trim();
    if (cleaned) {
      parts.push(cleaned);
    }

    if (parts.join(" ").length >= maxLen + 20) {
      break;
    }
  }

  const joined = parts.join(" ").replace(/\s+/g, " ").trim();
  if (joined.length <= maxLen) return joined;
  return `${joined.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

const EN_MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/**
 * Formats a Unix timestamp (ms) into natural localized relative time.
 */
export function formatRelativeTime(ts: number, locale?: LocaleCode): string {
  const activeLocale = locale ?? getNotesLocale();
  if (!Number.isFinite(ts) || ts <= 0) return nt("time.justNow", undefined, activeLocale);

  const now = new Date();
  const date = new Date(ts);
  const diffMs = now.getTime() - ts;

  if (diffMs < 60_000) {
    return nt("time.justNow", undefined, activeLocale);
  }

  const diffMins = Math.floor(diffMs / 60_000);
  if (diffMins < 60) {
    return nt("time.minutesAgo", { count: diffMins }, activeLocale);
  }

  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86_400_000;

  if (ts >= startOfToday) {
    const hh = String(date.getHours()).padStart(2, "0");
    const mm = String(date.getMinutes()).padStart(2, "0");
    return nt("time.today", { time: `${hh}:${mm}` }, activeLocale);
  }

  if (ts >= startOfYesterday) {
    return nt("time.yesterday", undefined, activeLocale);
  }

  const month = date.getMonth() + 1;
  const day = date.getDate();

  if (activeLocale === "en-US") {
    const mon = EN_MONTHS[date.getMonth()] ?? `${month}`;
    if (date.getFullYear() === now.getFullYear()) {
      return `${mon} ${day}`;
    }
    return `${mon} ${day}, ${date.getFullYear()}`;
  }

  if (date.getFullYear() === now.getFullYear()) {
    return `${month}月${day}日`;
  }

  return `${date.getFullYear()}年${month}月${day}日`;
}
