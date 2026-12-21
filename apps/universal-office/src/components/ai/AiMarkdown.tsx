import React, { useEffect, useMemo, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { useT, type I18nKey } from "@/i18n";

type TranslateFn = (key: I18nKey, vars?: Record<string, string | number>) => string;

export interface AiMarkdownProps {
  content: string;
  isStreaming?: boolean;
}

type TableAlign = "left" | "center" | "right" | null;

type MarkdownBlock =
  | { type: "code"; lang: string; code: string; unclosed?: boolean }
  | { type: "heading"; level: 1 | 2 | 3 | 4; text: string }
  | { type: "hr" }
  | {
      type: "table";
      headers: string[];
      alignments: TableAlign[];
      rows: string[][];
    }
  | { type: "blockquote"; blocks: MarkdownBlock[] }
  | {
      type: "list";
      ordered: boolean;
      start: number;
      items: Array<{ text: string; checked?: boolean }>;
    }
  | { type: "paragraph"; lines: string[] };

function sanitizeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const cleaned = trimmed.replace(/[\u0000-\u001F\u007F]/g, "");
  try {
    const parsed = new URL(cleaned);
    if (
      parsed.protocol === "http:" ||
      parsed.protocol === "https:" ||
      parsed.protocol === "mailto:"
    ) {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

function splitTableCells(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) {
    trimmed = trimmed.slice(0, -1);
  }
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === "\\" && trimmed[i + 1] === "|") {
      current += "|";
      i++;
      continue;
    }
    if (ch === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseTableSeparator(line: string): TableAlign[] | null {
  const trimmed = line.trim();
  if (!trimmed.includes("|") || !trimmed.includes("-")) return null;
  const cells = splitTableCells(trimmed);
  if (cells.length === 0) return null;
  const aligns: TableAlign[] = [];
  for (const cell of cells) {
    if (!/^:?-{3,}:?$/.test(cell)) return null;
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    if (left && right) aligns.push("center");
    else if (right) aligns.push("right");
    else if (left) aligns.push("left");
    else aligns.push(null);
  }
  return aligns;
}

function isFenceStart(line: string): { char: string; len: number; lang: string } | null {
  const match = line.match(/^\s*(`{3,}|~{3,})([^\n]*)$/);
  if (!match) return null;
  const fence = match[1];
  const info = match[2].trim();
  // Backtick info strings cannot contain backticks per CommonMark
  if (fence[0] === "`" && info.includes("`")) return null;
  const lang = info.split(/\s+/)[0] ?? "";
  return { char: fence[0], len: fence.length, lang };
}

function isFenceEnd(line: string, char: string, len: number): boolean {
  const trimmed = line.trim();
  if (trimmed.length < len) return false;
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] !== char) return false;
  }
  return true;
}

function isHorizontalRule(line: string): boolean {
  return /^\s*(?:(?:\*\s*){3,}|(?:-\s*){3,}|(?:_\s*){3,})$/.test(line);
}

function isHeading(line: string): { level: 1 | 2 | 3 | 4; text: string } | null {
  const match = line.match(/^\s*(#{1,6})\s+(.+?)\s*#*\s*$/);
  if (!match) return null;
  const rawLevel = match[1].length;
  const level = (rawLevel > 4 ? 4 : rawLevel) as 1 | 2 | 3 | 4;
  return { level, text: match[2] };
}

function matchUnorderedItem(line: string): { text: string; checked?: boolean } | null {
  const match = line.match(/^\s*[-*+]\s+(.*)$/);
  if (!match) return null;
  const body = match[1];
  const taskMatch = body.match(/^\[([ xX])\]\s+(.*)$/);
  if (taskMatch) {
    return {
      checked: taskMatch[1].toLowerCase() === "x",
      text: taskMatch[2],
    };
  }
  return { text: body };
}

function matchOrderedItem(line: string): { num: number; text: string } | null {
  const match = line.match(/^\s*(\d+)\.\s+(.*)$/);
  if (!match) return null;
  return { num: Number.parseInt(match[1], 10), text: match[2] };
}

function isBlockStart(lines: string[], index: number): boolean {
  const line = lines[index];
  if (line.trim() === "") return true;
  if (isFenceStart(line)) return true;
  if (isHeading(line)) return true;
  if (isHorizontalRule(line)) return true;
  if (/^\s*>\s?/.test(line)) return true;
  if (matchUnorderedItem(line)) return true;
  if (matchOrderedItem(line)) return true;
  if (
    index + 1 < lines.length &&
    line.includes("|") &&
    parseTableSeparator(lines[index + 1]) !== null
  ) {
    return true;
  }
  return false;
}

function parseBlocks(raw: string, depth = 0): MarkdownBlock[] {
  const normalized = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Skip blank lines
    if (line.trim() === "") {
      i++;
      continue;
    }

    // 1. Fenced code block (handles unclosed fences while streaming)
    const fence = isFenceStart(line);
    if (fence) {
      i++;
      const codeLines: string[] = [];
      let closed = false;
      while (i < lines.length) {
        if (isFenceEnd(lines[i], fence.char, fence.len)) {
          closed = true;
          i++;
          break;
        }
        codeLines.push(lines[i]);
        i++;
      }
      blocks.push({
        type: "code",
        lang: fence.lang,
        code: codeLines.join("\n"),
        unclosed: !closed,
      });
      continue;
    }

    // 2. Heading (# to ####)
    const heading = isHeading(line);
    if (heading) {
      blocks.push({ type: "heading", level: heading.level, text: heading.text });
      i++;
      continue;
    }

    // 3. Horizontal rule (check before unordered list so `---` isn't treated as list)
    if (isHorizontalRule(line)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    // 4. GFM Table
    if (i + 1 < lines.length && line.includes("|")) {
      const alignments = parseTableSeparator(lines[i + 1]);
      if (alignments) {
        const headers = splitTableCells(line);
        const colCount = Math.max(headers.length, alignments.length);
        const normalizedHeaders = Array.from({ length: colCount }, (_, idx) => headers[idx] ?? "");
        const normalizedAligns = Array.from(
          { length: colCount },
          (_, idx) => alignments[idx] ?? null
        );
        i += 2;
        const rows: string[][] = [];
        while (i < lines.length && lines[i].trim() !== "" && lines[i].includes("|")) {
          if (isFenceStart(lines[i]) || isHeading(lines[i]) || /^\s*>\s?/.test(lines[i])) {
            break;
          }
          const cells = splitTableCells(lines[i]);
          rows.push(Array.from({ length: colCount }, (_, idx) => cells[idx] ?? ""));
          i++;
        }
        blocks.push({
          type: "table",
          headers: normalizedHeaders,
          alignments: normalizedAligns,
          rows,
        });
        continue;
      }
    }

    // 5. Blockquote
    if (/^\s*>\s?/.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        quoteLines.push(lines[i].replace(/^\s*>\s?/, ""));
        i++;
      }
      const innerBlocks =
        depth < 4
          ? parseBlocks(quoteLines.join("\n"), depth + 1)
          : [{ type: "paragraph" as const, lines: quoteLines }];
      blocks.push({ type: "blockquote", blocks: innerBlocks });
      continue;
    }

    // 6. Unordered list (including GFM task list items)
    const ulFirst = matchUnorderedItem(line);
    if (ulFirst) {
      const items: Array<{ text: string; checked?: boolean }> = [ulFirst];
      i++;
      while (i < lines.length) {
        const nextItem = matchUnorderedItem(lines[i]);
        if (nextItem) {
          items.push(nextItem);
          i++;
        } else {
          break;
        }
      }
      blocks.push({ type: "list", ordered: false, start: 1, items });
      continue;
    }

    // 7. Ordered list
    const olFirst = matchOrderedItem(line);
    if (olFirst) {
      const items: Array<{ text: string; checked?: boolean }> = [{ text: olFirst.text }];
      const start = olFirst.num;
      i++;
      while (i < lines.length) {
        const nextItem = matchOrderedItem(lines[i]);
        if (nextItem) {
          items.push({ text: nextItem.text });
          i++;
        } else {
          break;
        }
      }
      blocks.push({ type: "list", ordered: true, start, items });
      continue;
    }

    // 8. Paragraph
    const paraLines: string[] = [line];
    i++;
    while (i < lines.length && !isBlockStart(lines, i)) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push({ type: "paragraph", lines: paraLines });
  }

  return blocks;
}

function findMatchingDelim(text: string, start: number, delim: string): number {
  let pos = start;
  while (pos < text.length) {
    if (text[pos] === "\\") {
      pos += 2;
      continue;
    }
    if (text.startsWith(delim, pos)) {
      return pos;
    }
    pos++;
  }
  return -1;
}

function renderInline(text: string, keyPrefix: string, depth = 0): React.ReactNode[] {
  if (depth > 6 || !text) return text ? [text] : [];

  const nodes: React.ReactNode[] = [];
  let buffer = "";
  let i = 0;
  let tokenIdx = 0;

  const flush = () => {
    if (buffer) {
      nodes.push(buffer);
      buffer = "";
    }
  };

  while (i < text.length) {
    const ch = text[i];

    // Escaped punctuation
    if (ch === "\\" && i + 1 < text.length && /[\\`*_{}[\]()#+\-.!~|]/.test(text[i + 1])) {
      buffer += text[i + 1];
      i += 2;
      continue;
    }

    // Inline code (`...` or ``...``)
    if (ch === "`") {
      let tickLen = 1;
      while (text[i + tickLen] === "`") tickLen++;
      const delim = "`".repeat(tickLen);
      const closeIdx = text.indexOf(delim, i + tickLen);
      if (closeIdx !== -1) {
        flush();
        const codeText = text.slice(i + tickLen, closeIdx);
        nodes.push(
          <code
            key={`${keyPrefix}-c-${tokenIdx++}`}
            style={{ fontSize: "var(--uo-font-code-size)" }}
            className="px-1 py-0.5 rounded-xs bg-light-surface-container dark:bg-dark-surface-container border border-light-outline-variant/60 dark:border-dark-outline-variant/70 font-mono text-light-on-surface dark:text-dark-on-surface break-all"
          >
            {codeText}
          </code>
        );
        i = closeIdx + tickLen;
        continue;
      }
    }

    // Safe Markdown link: [label](url)
    if (ch === "[") {
      const closeBracket = findMatchingDelim(text, i + 1, "]");
      if (closeBracket !== -1 && text[closeBracket + 1] === "(") {
        // Support balanced parentheses inside URLs
        let parenDepth = 1;
        let urlEnd = closeBracket + 2;
        while (urlEnd < text.length && parenDepth > 0) {
          if (text[urlEnd] === "\\") {
            urlEnd += 2;
            continue;
          }
          if (text[urlEnd] === "(") parenDepth++;
          else if (text[urlEnd] === ")") parenDepth--;
          if (parenDepth > 0) urlEnd++;
        }
        if (parenDepth === 0) {
          const label = text.slice(i + 1, closeBracket);
          const rawUrl = text.slice(closeBracket + 2, urlEnd).trim();
          const safeUrl = sanitizeHref(rawUrl);
          flush();
          if (safeUrl) {
            nodes.push(
              <a
                key={`${keyPrefix}-a-${tokenIdx++}`}
                href={safeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="text-office-blue dark:text-dark-primary underline underline-offset-2 hover:opacity-80 break-all"
              >
                {renderInline(label, `${keyPrefix}-al-${tokenIdx}`, depth + 1)}
              </a>
            );
          } else {
            // Render unsafe protocol links (e.g. javascript:, data:) strictly as plain text
            nodes.push(label);
          }
          i = urlEnd + 1;
          continue;
        }
      }
    }

    // Bold + Italic (***text***)
    if (text.startsWith("***", i) && text[i + 3] && !/\s/.test(text[i + 3])) {
      const closeIdx = findMatchingDelim(text, i + 3, "***");
      if (closeIdx > i + 3 && !/\s/.test(text[closeIdx - 1])) {
        flush();
        const inner = text.slice(i + 3, closeIdx);
        nodes.push(
          <strong key={`${keyPrefix}-bi-${tokenIdx++}`} className="font-semibold italic">
            {renderInline(inner, `${keyPrefix}-bi-${tokenIdx}`, depth + 1)}
          </strong>
        );
        i = closeIdx + 3;
        continue;
      }
    }

    // Bold (**text**)
    if (text.startsWith("**", i) && text[i + 2] && !/\s/.test(text[i + 2])) {
      const closeIdx = findMatchingDelim(text, i + 2, "**");
      if (closeIdx > i + 2 && !/\s/.test(text[closeIdx - 1])) {
        flush();
        const inner = text.slice(i + 2, closeIdx);
        nodes.push(
          <strong
            key={`${keyPrefix}-b-${tokenIdx++}`}
            className="font-semibold text-light-on-surface dark:text-dark-on-surface"
          >
            {renderInline(inner, `${keyPrefix}-b-${tokenIdx}`, depth + 1)}
          </strong>
        );
        i = closeIdx + 2;
        continue;
      }
    }

    // Strikethrough (~~text~~)
    if (text.startsWith("~~", i) && text[i + 2] && !/\s/.test(text[i + 2])) {
      const closeIdx = findMatchingDelim(text, i + 2, "~~");
      if (closeIdx > i + 2 && !/\s/.test(text[closeIdx - 1])) {
        flush();
        const inner = text.slice(i + 2, closeIdx);
        nodes.push(
          <del
            key={`${keyPrefix}-s-${tokenIdx++}`}
            className="line-through text-light-on-surface-variant dark:text-dark-on-surface-variant"
          >
            {renderInline(inner, `${keyPrefix}-s-${tokenIdx}`, depth + 1)}
          </del>
        );
        i = closeIdx + 2;
        continue;
      }
    }

    // Italic (*text*)
    if (ch === "*" && text[i + 1] !== "*" && text[i + 1] && !/\s/.test(text[i + 1])) {
      const closeIdx = findMatchingDelim(text, i + 1, "*");
      if (closeIdx > i + 1 && !/\s/.test(text[closeIdx - 1])) {
        flush();
        const inner = text.slice(i + 1, closeIdx);
        nodes.push(
          <em key={`${keyPrefix}-i-${tokenIdx++}`} className="italic">
            {renderInline(inner, `${keyPrefix}-i-${tokenIdx}`, depth + 1)}
          </em>
        );
        i = closeIdx + 1;
        continue;
      }
    }

    buffer += ch;
    i++;
  }

  flush();
  return nodes;
}

function StreamingCursor() {
  return (
    <span
      aria-hidden="true"
      className="inline-block w-[6px] h-[14px] ml-0.5 align-[-2px] rounded-[1px] bg-office-blue dark:bg-dark-primary animate-pulse"
    />
  );
}

function CodeBlockCard({
  lang,
  code,
  showCursor,
}: {
  lang: string;
  code: string;
  showCursor?: boolean;
}) {
  const { t } = useT();
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) {
        window.clearTimeout(timerRef.current);
      }
    };
  }, []);

  const handleCopy = async () => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
        await navigator.clipboard.writeText(code);
      } else {
        const textarea = document.createElement("textarea");
        textarea.value = code;
        textarea.style.position = "fixed";
        textarea.style.opacity = "0";
        document.body.appendChild(textarea);
        textarea.select();
        document.execCommand("copy");
        document.body.removeChild(textarea);
      }
      setCopied(true);
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 1500);
    } catch {
      // Ignore clipboard permission denial
    }
  };

  return (
    <div className="my-2 rounded-lg overflow-hidden border border-light-outline-variant/85 dark:border-dark-outline-variant bg-light-surface-container-low/80 dark:bg-dark-surface-container-lowest">
      <div className="h-7 px-2.5 flex items-center justify-between border-b border-light-outline-variant/80 dark:border-dark-outline-variant bg-light-surface-container/80 dark:bg-dark-surface-container">
        <span className="font-mono text-[11px] text-light-on-surface-variant dark:text-dark-on-surface-variant truncate">
          {lang || "code"}
        </span>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-[11px] whitespace-nowrap shrink-0 text-light-on-surface-variant dark:text-dark-on-surface-variant hover:text-light-on-surface dark:hover:text-dark-on-surface hover:bg-light-surface-container-high dark:hover:bg-dark-surface-container-high transition-colors"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-light-success dark:text-dark-success" />
              <span className="text-light-success dark:text-dark-success">
                {t("common.copied")}
              </span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>{t("common.copy")}</span>
            </>
          )}
        </button>
      </div>
      <div className="overflow-x-auto px-3 py-2.5">
        <pre
          style={{ fontSize: "var(--uo-font-code-size)" }}
          className="m-0 font-mono leading-[1.5] text-light-on-surface dark:text-dark-on-surface whitespace-pre"
        >
          <code>
            {code}
            {showCursor && <StreamingCursor />}
          </code>
        </pre>
      </div>
    </div>
  );
}

const HEADING_CLASSES: Record<1 | 2 | 3 | 4, string> = {
  1: "text-[16px] leading-[22px] font-headline font-semibold mt-3 mb-1.5 text-light-on-surface dark:text-dark-on-surface",
  2: "text-[14.5px] leading-[21px] font-headline font-semibold mt-2.5 mb-1 text-light-on-surface dark:text-dark-on-surface",
  3: "text-[13.5px] leading-[20px] font-headline font-semibold mt-2 mb-1 text-light-on-surface dark:text-dark-on-surface",
  4: "text-[13px] leading-[19px] font-headline font-semibold mt-2 mb-0.5 text-light-on-surface dark:text-dark-on-surface",
};

function renderBlock(
  block: MarkdownBlock,
  key: string,
  showCursor: boolean,
  t: TranslateFn
): React.ReactNode {
  switch (block.type) {
    case "code":
      return (
        <CodeBlockCard
          key={key}
          lang={block.lang}
          code={block.code}
          showCursor={showCursor}
        />
      );

    case "heading": {
      const children = (
        <>
          {renderInline(block.text, `${key}-h`)}
          {showCursor && <StreamingCursor />}
        </>
      );
      const cls = HEADING_CLASSES[block.level];
      if (block.level === 1) return <h1 key={key} className={cls}>{children}</h1>;
      if (block.level === 2) return <h2 key={key} className={cls}>{children}</h2>;
      if (block.level === 3) return <h3 key={key} className={cls}>{children}</h3>;
      return <h4 key={key} className={cls}>{children}</h4>;
    }

    case "hr":
      return (
        <React.Fragment key={key}>
          <hr className="my-2.5 border-0 border-t border-light-outline-variant dark:border-dark-outline-variant" />
          {showCursor && <StreamingCursor />}
        </React.Fragment>
      );

    case "table": {
      const alignClass = (align: TableAlign) =>
        align === "center"
          ? "text-center"
          : align === "right"
          ? "text-right"
          : "text-left";

      return (
        <div key={key} className="my-2">
          <div className="overflow-x-auto rounded-lg border border-light-outline-variant/85 dark:border-dark-outline-variant">
            <table className="w-full border-collapse text-[12px] leading-[18px]">
              <thead>
                <tr className="bg-light-surface-container dark:bg-dark-surface-container">
                  {block.headers.map((header, idx) => (
                    <th
                      key={`${key}-th-${idx}`}
                      className={`px-2.5 py-1.5 font-medium text-light-on-surface dark:text-dark-on-surface border-b border-r last:border-r-0 border-light-outline-variant dark:border-dark-outline-variant whitespace-nowrap ${alignClass(
                        block.alignments[idx] ?? null
                      )}`}
                    >
                      {renderInline(header, `${key}-th-${idx}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, rIdx) => (
                  <tr
                    key={`${key}-tr-${rIdx}`}
                    className="border-b last:border-b-0 border-light-outline-variant dark:border-dark-outline-variant odd:bg-light-surface dark:odd:bg-dark-surface even:bg-light-surface-container-low/60 dark:even:bg-dark-surface-container-low/50"
                  >
                    {row.map((cell, cIdx) => (
                      <td
                        key={`${key}-td-${rIdx}-${cIdx}`}
                        className={`px-2.5 py-1.5 border-r last:border-r-0 border-light-outline-variant dark:border-dark-outline-variant align-top ${alignClass(
                          block.alignments[cIdx] ?? null
                        )}`}
                      >
                        {renderInline(cell, `${key}-td-${rIdx}-${cIdx}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {showCursor && <StreamingCursor />}
        </div>
      );
    }

    case "blockquote":
      return (
        <blockquote
          key={key}
          className="my-2 pl-2.5 py-0.5 border-l-2 border-office-blue/70 dark:border-dark-primary/70 bg-light-surface-container-low/70 dark:bg-dark-surface-container-low/50 rounded-r-md text-light-on-surface-variant dark:text-dark-on-surface-variant"
        >
          {block.blocks.map((inner, idx) =>
            renderBlock(
              inner,
              `${key}-bq-${idx}`,
              showCursor && idx === block.blocks.length - 1,
              t
            )
          )}
        </blockquote>
      );

    case "list": {
      const hasTaskItems = block.items.some((item) => typeof item.checked === "boolean");
      if (block.ordered) {
        return (
          <ol
            key={key}
            start={block.start}
            className="my-1.5 pl-4 list-decimal space-y-1 marker:text-light-on-surface-variant dark:marker:text-dark-on-surface-variant"
          >
            {block.items.map((item, idx) => (
              <li key={`${key}-li-${idx}`} className="pl-0.5 break-words">
                {renderInline(item.text, `${key}-li-${idx}`)}
                {showCursor && idx === block.items.length - 1 && <StreamingCursor />}
              </li>
            ))}
          </ol>
        );
      }

      return (
        <ul
          key={key}
          className={`my-1.5 space-y-1 ${
            hasTaskItems
              ? "pl-0 list-none"
              : "pl-4 list-disc marker:text-light-on-surface-variant dark:marker:text-dark-on-surface-variant"
          }`}
        >
          {block.items.map((item, idx) => {
            const isLast = showCursor && idx === block.items.length - 1;
            if (typeof item.checked === "boolean") {
              return (
                <li key={`${key}-li-${idx}`} className="flex items-start gap-1.5 break-words">
                  <span
                    aria-label={
                      item.checked ? t("ai.markdownDone") : t("ai.markdownTodo")
                    }
                    className={`mt-[3px] w-3.5 h-3.5 rounded-[3px] shrink-0 flex items-center justify-center border ${
                      item.checked
                        ? "bg-office-blue border-office-blue text-white"
                        : "border-light-outline dark:border-dark-outline bg-light-surface dark:bg-dark-surface"
                    }`}
                  >
                    {item.checked && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                  </span>
                  <span
                    className={
                      item.checked
                        ? "line-through text-light-on-surface-variant dark:text-dark-on-surface-variant"
                        : ""
                    }
                  >
                    {renderInline(item.text, `${key}-li-${idx}`)}
                    {isLast && <StreamingCursor />}
                  </span>
                </li>
              );
            }
            return (
              <li key={`${key}-li-${idx}`} className="pl-0.5 break-words">
                {renderInline(item.text, `${key}-li-${idx}`)}
                {isLast && <StreamingCursor />}
              </li>
            );
          })}
        </ul>
      );
    }

    case "paragraph":
      return (
        <p key={key} className="my-1.5 first:mt-0 last:mb-0 break-words">
          {block.lines.map((line, idx) => (
            <React.Fragment key={`${key}-pl-${idx}`}>
              {idx > 0 && <br />}
              {renderInline(line, `${key}-pl-${idx}`)}
            </React.Fragment>
          ))}
          {showCursor && <StreamingCursor />}
        </p>
      );
  }
}

export function AiMarkdown({ content, isStreaming }: AiMarkdownProps) {
  const { t } = useT();
  const blocks = useMemo(() => parseBlocks(content), [content]);

  const replyStyle: React.CSSProperties = {
    fontFamily: "var(--uo-font-reply)",
    fontSize: "var(--uo-font-reply-size)",
  };

  if (blocks.length === 0) {
    return isStreaming ? (
      <div
        style={replyStyle}
        className="leading-[1.6] text-light-on-surface dark:text-dark-on-surface"
      >
        <StreamingCursor />
      </div>
    ) : null;
  }

  return (
    <div
      style={replyStyle}
      className="leading-[1.6] text-light-on-surface dark:text-dark-on-surface min-w-0 break-words"
    >
      {blocks.map((block, idx) =>
        renderBlock(
          block,
          `b-${idx}`,
          Boolean(isStreaming) && idx === blocks.length - 1,
          t
        )
      )}
    </div>
  );
}
