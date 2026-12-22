import type { JSONContent, MarkdownToken } from "@tiptap/core";
import Highlight from "@tiptap/extension-highlight";
import Heading from "@tiptap/extension-heading";
import Paragraph from "@tiptap/extension-paragraph";
import Subscript from "@tiptap/extension-subscript";
import Superscript from "@tiptap/extension-superscript";
import { TextStyle } from "@tiptap/extension-text-style";

const SAFE_COLOR_RE =
  /^(?:#[0-9a-fA-F]{3,8}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)|rgba\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*(?:0|1|0?\.\d+)\s*\))$/;

function sanitizeCssColor(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return SAFE_COLOR_RE.test(trimmed) ? trimmed : null;
}

function sanitizeAlign(raw: unknown): "center" | "right" | null {
  if (raw === "center" || raw === "right") return raw;
  return null;
}

/**
 * Preserves inline text color (`TextStyle` + `Color`) across Markdown roundtrips
 * using minimal, safe `<span style="color:...">...</span>` HTML.
 */
export const MarkdownTextStyle = TextStyle.extend({
  markdownTokenName: "textStyle",

  renderMarkdown(node, h) {
    const inner = h.renderChildren(node);
    const color = sanitizeCssColor(node.attrs?.color);
    if (!color || !inner) {
      return inner;
    }
    return `<span style="color:${color}">${inner}</span>`;
  },

  markdownTokenizer: {
    name: "textStyle",
    level: "inline",
    start(src: string) {
      return src.search(/<span\b[^>]*\bstyle=/i);
    },
    tokenize(src, _tokens, lexer) {
      const match =
        /^<span\b[^>]*\bstyle=["'][^"']*\bcolor\s*:\s*([^;"']+)[^"']*["'][^>]*>([\s\S]*?)<\/span>/i.exec(
          src
        );
      if (!match) return undefined;
      const color = sanitizeCssColor(match[1]);
      if (!color) return undefined;
      const innerText = match[2];
      return {
        type: "textStyle",
        raw: match[0],
        text: innerText,
        color,
        tokens: lexer.inlineTokens(innerText),
      };
    },
  },

  parseMarkdown(token, helpers) {
    const color = sanitizeCssColor((token as MarkdownToken & { color?: unknown }).color);
    const content = helpers.parseInline(token.tokens || []);
    if (!color) return content;
    return helpers.applyMark(this.name, content, { color });
  },
});

/**
 * Preserves both standard `==highlight==` and multicolor `<mark data-color="..." style="background-color:...">`
 * across Markdown roundtrips.
 */
export const MarkdownHighlight = Highlight.extend({
  markdownTokenName: "highlight",

  renderMarkdown(node, h) {
    const inner = h.renderChildren(node);
    const color = sanitizeCssColor(node.attrs?.color);
    if (!color) {
      return `==${inner}==`;
    }
    return `<mark data-color="${color}" style="background-color:${color}">${inner}</mark>`;
  },

  markdownTokenizer: {
    name: "highlight",
    level: "inline",
    start(src: string) {
      const eqIdx = src.indexOf("==");
      const markIdx = src.search(/<mark\b/i);
      if (eqIdx === -1) return markIdx;
      if (markIdx === -1) return eqIdx;
      return Math.min(eqIdx, markIdx);
    },
    tokenize(src, _tokens, lexer) {
      const markMatch = /^<mark\b([^>]*)>([\s\S]*?)<\/mark>/i.exec(src);
      if (markMatch) {
        const attrsStr = markMatch[1] || "";
        const innerText = markMatch[2];
        const dataColorMatch = /\bdata-color=["']([^"']+)["']/i.exec(attrsStr);
        const bgColorMatch = /\bbackground(?:-color)?\s*:\s*([^;"']+)/i.exec(attrsStr);
        const color =
          sanitizeCssColor(dataColorMatch?.[1]) ??
          sanitizeCssColor(bgColorMatch?.[1]) ??
          undefined;
        return {
          type: "highlight",
          raw: markMatch[0],
          text: innerText,
          color,
          tokens: lexer.inlineTokens(innerText),
        };
      }

      const eqMatch = /^==(?!\s)((?:[^=]|=(?!=))*?[^\s=])==/.exec(src);
      if (eqMatch) {
        const innerText = eqMatch[1];
        return {
          type: "highlight",
          raw: eqMatch[0],
          text: innerText,
          tokens: lexer.inlineTokens(innerText),
        };
      }

      return undefined;
    },
  },

  parseMarkdown(token, helpers) {
    const color = sanitizeCssColor((token as MarkdownToken & { color?: unknown }).color);
    const content = helpers.parseInline(token.tokens || []);
    return helpers.applyMark(this.name, content, color ? { color } : undefined);
  },
});

export const MarkdownSubscript = Subscript.extend({
  markdownTokenName: "subscript",

  renderMarkdown(node, h) {
    return `<sub>${h.renderChildren(node)}</sub>`;
  },

  markdownTokenizer: {
    name: "subscript",
    level: "inline",
    start(src: string) {
      return src.toLowerCase().indexOf("<sub>");
    },
    tokenize(src, _tokens, lexer) {
      const match = /^<sub>([\s\S]*?)<\/sub>/i.exec(src);
      if (!match) return undefined;
      return {
        type: "subscript",
        raw: match[0],
        text: match[1],
        tokens: lexer.inlineTokens(match[1]),
      };
    },
  },

  parseMarkdown(token, helpers) {
    return helpers.applyMark(this.name, helpers.parseInline(token.tokens || []));
  },
});

export const MarkdownSuperscript = Superscript.extend({
  markdownTokenName: "superscript",

  renderMarkdown(node, h) {
    return `<sup>${h.renderChildren(node)}</sup>`;
  },

  markdownTokenizer: {
    name: "superscript",
    level: "inline",
    start(src: string) {
      return src.toLowerCase().indexOf("<sup>");
    },
    tokenize(src, _tokens, lexer) {
      const match = /^<sup>([\s\S]*?)<\/sup>/i.exec(src);
      if (!match) return undefined;
      return {
        type: "superscript",
        raw: match[0],
        text: match[1],
        tokens: lexer.inlineTokens(match[1]),
      };
    },
  },

  parseMarkdown(token, helpers) {
    return helpers.applyMark(this.name, helpers.parseInline(token.tokens || []));
  },
});

/**
 * Keeps default left-aligned paragraphs 100% pure Markdown while preserving
 * explicit center/right alignment via `<p align="center|right">...</p>`.
 */
export const MarkdownParagraph = Paragraph.extend({
  markdownTokenName: "paragraph",

  renderMarkdown(node, h, ctx) {
    if (!node) return "";
    const content = Array.isArray(node.content) ? node.content : [];
    const align = sanitizeAlign(node.attrs?.textAlign);
    if (content.length === 0) {
      const prev = ctx?.previousNode;
      const prevContent = Array.isArray(prev?.content) ? prev.content : [];
      return prev?.type === "paragraph" && prevContent.length === 0 ? "&nbsp;" : "";
    }
    const rendered = h.renderChildren(content);
    if (align) {
      return `<p align="${align}">${rendered}</p>`;
    }
    return rendered;
  },

  markdownTokenizer: {
    name: "alignedParagraph",
    level: "block",
    start(src: string) {
      return src.search(/^<p\b[^>]*\balign=/im);
    },
    tokenize(src, _tokens, lexer) {
      const match =
        /^<p\b[^>]*\balign=["'](center|right)["'][^>]*>([\s\S]*?)<\/p>(?:\r?\n|$)/i.exec(
          src
        );
      if (!match) return undefined;
      const align = sanitizeAlign(match[1].toLowerCase());
      if (!align) return undefined;
      const inner = match[2].trim();
      return {
        type: "paragraph",
        raw: match[0],
        text: inner,
        textAlign: align,
        tokens: lexer.inlineTokens(inner),
      };
    },
  },

  parseMarkdown(token, helpers) {
    const tokens = token.tokens || [];
    if (tokens.length === 1 && tokens[0].type === "image") {
      return helpers.parseChildren([tokens[0]]);
    }
    const content: JSONContent[] = helpers.parseInline(tokens);
    if (
      content.length === 1 &&
      content[0].type === "text" &&
      content[0].text === "&nbsp;"
    ) {
      return helpers.createNode("paragraph", undefined, []);
    }
    const align = sanitizeAlign(
      (token as MarkdownToken & { textAlign?: unknown }).textAlign
    );
    return helpers.createNode(
      "paragraph",
      align ? { textAlign: align } : undefined,
      content
    );
  },
});

/**
 * Keeps default left-aligned headings pure `#` ATX Markdown while preserving
 * explicit center/right alignment via `<hN align="center|right">...</hN>`.
 */
export const MarkdownHeading = Heading.extend({
  markdownTokenName: "heading",

  renderMarkdown(node, h) {
    const rawLevel = node.attrs?.level;
    const level = Math.min(4, Math.max(1, Number.parseInt(String(rawLevel ?? 1), 10) || 1));
    if (!node.content) return "";
    const rendered = h.renderChildren(node.content);
    const align = sanitizeAlign(node.attrs?.textAlign);
    if (align) {
      return `<h${level} align="${align}">${rendered}</h${level}>`;
    }
    return `${"#".repeat(level)} ${rendered}`;
  },

  markdownTokenizer: {
    name: "alignedHeading",
    level: "block",
    start(src: string) {
      return src.search(/^<h[1-4]\b[^>]*\balign=/im);
    },
    tokenize(src, _tokens, lexer) {
      const match =
        /^<h([1-4])\b[^>]*\balign=["'](center|right)["'][^>]*>([\s\S]*?)<\/h\1>(?:\r?\n|$)/i.exec(
          src
        );
      if (!match) return undefined;
      const depth = Number.parseInt(match[1], 10);
      const align = sanitizeAlign(match[2].toLowerCase());
      if (!align) return undefined;
      const inner = match[3].trim();
      return {
        type: "heading",
        raw: match[0],
        depth,
        text: inner,
        textAlign: align,
        tokens: lexer.inlineTokens(inner),
      };
    },
  },

  parseMarkdown(token, helpers) {
    const level = Math.min(4, Math.max(1, Number(token.depth) || 1));
    const align = sanitizeAlign(
      (token as MarkdownToken & { textAlign?: unknown }).textAlign
    );
    return helpers.createNode(
      "heading",
      align ? { level, textAlign: align } : { level },
      helpers.parseInline(token.tokens || [])
    );
  },
});
