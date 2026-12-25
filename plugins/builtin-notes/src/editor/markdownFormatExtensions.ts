import type { JSONContent, MarkdownToken } from "@tiptap/core";
import Highlight from "@tiptap/extension-highlight";
import Heading, { type Level } from "@tiptap/extension-heading";
import Paragraph from "@tiptap/extension-paragraph";
import Subscript from "@tiptap/extension-subscript";
import Superscript from "@tiptap/extension-superscript";
import { TextStyle } from "@tiptap/extension-text-style";
import {
  Fragment,
  type Mark,
  type MarkType,
  type Node as PmNode,
  type NodeType,
  type ResolvedPos,
} from "@tiptap/pm/model";
import {
  type EditorState,
  Plugin,
  PluginKey,
  TextSelection,
  type Transaction,
} from "@tiptap/pm/state";
import { AddMarkStep, RemoveMarkStep } from "@tiptap/pm/transform";

const SAFE_COLOR_RE =
  /^(?:#[0-9a-fA-F]{3,8}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)|rgba\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*(?:0|1|0?\.\d+)\s*\))$/;

const TEXT_COLOR_PERSIST_PLUGIN_KEY = new PluginKey<{ stickyColor: string | null }>(
  "uoTextColorPersistence"
);
const TEXT_COLOR_PERSIST_META = "uoTextColorPersistenceApplied";

function sanitizeCssColor(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  return SAFE_COLOR_RE.test(trimmed) ? trimmed : null;
}

function sanitizeAlign(raw: unknown): "center" | "right" | null {
  if (raw === "center" || raw === "right") return raw;
  return null;
}

function getTextStyleColorFromMarks(
  marks: readonly Mark[] | null | undefined,
  textStyleType: MarkType
): string | null {
  if (!marks || marks.length === 0) return null;
  const mark = marks.find((m) => m.type === textStyleType);
  return sanitizeCssColor(mark?.attrs?.color);
}

function getPrecedingTextColorInBlock(
  $pos: ResolvedPos,
  textStyleType: MarkType
): string | null {
  let color: string | null = null;
  $pos.parent.forEach((child, offset) => {
    if (offset >= $pos.parentOffset) return;
    if (child.isText) {
      color = getTextStyleColorFromMarks(child.marks, textStyleType);
    }
  });
  return color;
}

function resolveColorAtCursor(
  state: EditorState,
  textStyleType: MarkType
): string | null {
  const { selection, storedMarks } = state;
  if (!(selection instanceof TextSelection) || !selection.empty) {
    return null;
  }

  if (storedMarks !== null) {
    return getTextStyleColorFromMarks(storedMarks, textStyleType);
  }

  const { $from } = selection;
  const direct = getTextStyleColorFromMarks($from.marks(), textStyleType);
  if (direct) return direct;

  if ($from.nodeBefore?.type.name === "hardBreak") {
    if ($from.nodeAfter?.isText) {
      return getTextStyleColorFromMarks($from.nodeAfter.marks, textStyleType);
    }
    return getPrecedingTextColorInBlock($from, textStyleType);
  }

  if ($from.parentOffset === 0 && $from.nodeAfter?.isText) {
    return getTextStyleColorFromMarks($from.nodeAfter.marks, textStyleType);
  }

  return null;
}

function createTextColorPersistencePlugin(textStyleType: MarkType): Plugin<{
  stickyColor: string | null;
}> {
  return new Plugin<{ stickyColor: string | null }>({
    key: TEXT_COLOR_PERSIST_PLUGIN_KEY,
    state: {
      init: () => ({ stickyColor: null }),
      apply(tr, prev, _oldState, newState) {
        if (tr.getMeta(TEXT_COLOR_PERSIST_META)) {
          return prev;
        }

        // Reset ephemeral pen color on external document replacement (e.g. switching notes via setContent)
        if (
          tr.docChanged &&
          (tr.getMeta("preventUpdate") === true || tr.getMeta("addToHistory") === false)
        ) {
          return { stickyColor: null };
        }

        // Re-sync sticky color from document state on undo/redo or paste
        if (
          tr.getMeta("history$") ||
          tr.getMeta("paste") ||
          tr.getMeta("uiEvent") === "paste"
        ) {
          return { stickyColor: resolveColorAtCursor(newState, textStyleType) };
        }

        // Inspect explicit mark-change steps (e.g. setColor / unsetColor on a selection)
        let stepColorUpdate: { hasUpdate: boolean; color: string | null } = {
          hasUpdate: false,
          color: null,
        };
        for (const step of tr.steps) {
          if (step instanceof AddMarkStep && step.mark.type === textStyleType) {
            stepColorUpdate = {
              hasUpdate: true,
              color: sanitizeCssColor(step.mark.attrs?.color),
            };
          } else if (step instanceof RemoveMarkStep && step.mark.type === textStyleType) {
            stepColorUpdate = {
              hasUpdate: true,
              color: null,
            };
          }
        }
        if (stepColorUpdate.hasUpdate) {
          return { stickyColor: stepColorUpdate.color };
        }

        // Explicit storedMarks changes (setColor / unsetColor / unsetAllMarks / clearDocument)
        if (tr.storedMarksSet) {
          const storedColor = getTextStyleColorFromMarks(tr.storedMarks, textStyleType);
          return { stickyColor: storedColor };
        }

        // Cursor movement (ArrowUp / ArrowDown / click) without modifying document
        if (!tr.docChanged && tr.selectionSet && newState.selection instanceof TextSelection) {
          if (!newState.selection.empty) {
            return prev;
          }
          const $from = newState.selection.$from;
          if ($from.parent.content.size === 0) {
            // Landing on an empty paragraph keeps the user's current pen color
            return prev;
          }
          if ($from.nodeBefore?.type.name === "hardBreak") {
            if ($from.nodeAfter?.isText) {
              return {
                stickyColor: getTextStyleColorFromMarks(
                  $from.nodeAfter.marks,
                  textStyleType
                ),
              };
            }
            const aroundColor = resolveColorAtCursor(newState, textStyleType);
            return { stickyColor: aroundColor ?? prev.stickyColor };
          }
          // Moving inside existing non-empty text adopts that text's actual color
          const cursorColor = getTextStyleColorFromMarks($from.marks(), textStyleType);
          return { stickyColor: cursorColor };
        }

        return prev;
      },
    },
    appendTransaction(transactions, oldState, newState) {
      if (transactions.length === 0) return null;
      if (transactions.some((tr) => tr.getMeta(TEXT_COLOR_PERSIST_META))) {
        return null;
      }
      if (
        transactions.some(
          (tr) =>
            tr.getMeta("history$") ||
            tr.getMeta("composition") ||
            tr.getMeta("paste") ||
            tr.getMeta("uiEvent") === "paste" ||
            (tr.docChanged &&
              (tr.getMeta("preventUpdate") === true ||
                tr.getMeta("addToHistory") === false))
        )
      ) {
        return null;
      }

      // Respect explicit color removal / reset (unsetColor, unsetAllMarks, clearDocument)
      const explicitlyClearedColor = transactions.some((tr) => {
        if (tr.storedMarksSet) {
          return getTextStyleColorFromMarks(tr.storedMarks, textStyleType) === null;
        }
        return false;
      });
      if (explicitlyClearedColor) {
        return null;
      }

      const { selection } = newState;
      if (!(selection instanceof TextSelection) || !selection.empty) {
        return null;
      }

      const { $from } = selection;
      if (!$from.parent.type.allowsMarkType(textStyleType)) {
        return null;
      }

      // Already has an active text color stored at cursor
      if (getTextStyleColorFromMarks(newState.storedMarks, textStyleType)) {
        return null;
      }

      const docChanged = transactions.some((tr) => tr.docChanged);
      const selectionSet = transactions.some((tr) => tr.selectionSet);
      const isEmptyBlock = $from.parent.content.size === 0;
      const isAfterHardBreak = $from.nodeBefore?.type.name === "hardBreak";

      if (!isEmptyBlock && !isAfterHardBreak) {
        return null;
      }

      const pluginState = TEXT_COLOR_PERSIST_PLUGIN_KEY.getState(newState);
      const oldColor = resolveColorAtCursor(oldState, textStyleType);
      let desiredColor: string | null = null;

      if (isAfterHardBreak) {
        if ($from.nodeAfter?.isText) {
          desiredColor = getTextStyleColorFromMarks(
            $from.nodeAfter.marks,
            textStyleType
          );
        } else if (docChanged) {
          // Only inherit color when the edit itself came from colored text (e.g. Shift+Enter),
          // never resurrect line 1's color after deleting uncolored text on line 2.
          desiredColor = oldColor;
        } else {
          desiredColor =
            pluginState?.stickyColor ??
            getPrecedingTextColorInBlock($from, textStyleType);
        }
      } else if (isEmptyBlock) {
        if (docChanged) {
          // Covers Enter / Shift+Enter at start of colored line (parentOffset === 0)
          // where Tiptap's splitBlock skips ensureMarks.
          desiredColor = oldColor ?? pluginState?.stickyColor ?? null;
        } else if (selectionSet) {
          // Covers ArrowUp / ArrowDown / click onto an empty line after writing colored text.
          desiredColor = pluginState?.stickyColor ?? oldColor ?? null;
        }
      }

      if (!desiredColor) {
        return null;
      }

      const baseMarks = newState.storedMarks ?? $from.marks();
      const nextMarks = textStyleType
        .create({ color: desiredColor })
        .addToSet(baseMarks);

      return newState.tr
        .setStoredMarks(nextMarks)
        .setMeta(TEXT_COLOR_PERSIST_META, true)
        .setMeta("addToHistory", false);
    },
  });
}

interface VisualInlineLine {
  nodes: PmNode[];
  start: number;
  end: number;
  breakNode?: PmNode;
}

function splitParentIntoVisualLines(
  parent: PmNode,
  state: EditorState
): VisualInlineLine[] | null {
  let hasLineBreak = false;
  parent.forEach((child) => {
    if (
      child.type.name === "hardBreak" ||
      (child.isText && child.text && child.text.includes("\n"))
    ) {
      hasLineBreak = true;
    }
  });

  if (!hasLineBreak) {
    return null;
  }

  const lines: VisualInlineLine[] = [];
  let currentNodes: PmNode[] = [];
  let currentStart = 0;

  parent.forEach((child, offset) => {
    if (child.type.name === "hardBreak") {
      lines.push({
        nodes: currentNodes,
        start: currentStart,
        end: offset,
        breakNode: child,
      });
      currentNodes = [];
      currentStart = offset + child.nodeSize;
      return;
    }

    if (child.isText && child.text && child.text.includes("\n")) {
      const parts = child.text.split("\n");
      let partOffset = offset;
      for (let i = 0; i < parts.length; i += 1) {
        const part = parts[i];
        if (part.length > 0) {
          currentNodes.push(state.schema.text(part, child.marks));
        }
        partOffset += part.length;
        if (i < parts.length - 1) {
          lines.push({
            nodes: currentNodes,
            start: currentStart,
            end: partOffset,
          });
          currentNodes = [];
          partOffset += 1;
          currentStart = partOffset;
        }
      }
      return;
    }

    currentNodes.push(child);
  });

  lines.push({
    nodes: currentNodes,
    start: currentStart,
    end: parent.content.size,
  });

  return lines.length > 1 ? lines : null;
}

function copyCompatibleBlockAttrs(
  sourceAttrs: Record<string, unknown>,
  targetType: NodeType,
  overrides: Record<string, unknown> = {}
): Record<string, unknown> {
  const result: Record<string, unknown> = {};
  const allowed = targetType.spec.attrs ?? {};
  for (const key of Object.keys(allowed)) {
    if (Object.prototype.hasOwnProperty.call(sourceAttrs, key)) {
      result[key] = sourceAttrs[key];
    }
  }
  return { ...result, ...overrides };
}

function buildJoinedBlockFromLines(
  blockType: NodeType,
  attrs: Record<string, unknown>,
  lines: VisualInlineLine[],
  state: EditorState
): PmNode {
  const content: PmNode[] = [];
  for (let i = 0; i < lines.length; i += 1) {
    content.push(...lines[i].nodes);
    if (i < lines.length - 1) {
      if (lines[i].breakNode) {
        content.push(lines[i].breakNode!);
      } else {
        content.push(state.schema.text("\n"));
      }
    }
  }
  return blockType.create(attrs, Fragment.fromArray(content));
}

/**
 * When a paragraph or heading contains soft/hard line breaks (`<br>` via Shift+Enter
 * or literal `\n` from single-newline Markdown), changing the heading/paragraph type
 * splits out ONLY the visual line(s) containing the selection into independent block
 * node(s) so sibling lines are never unintentionally linked together.
 */
function applyBlockTypeToVisualLinesIfNeeded(
  state: EditorState,
  tr: Transaction,
  dispatch: ((tr: Transaction) => void) | undefined,
  targetType: NodeType,
  targetAttrs: Record<string, unknown> = {}
): boolean | null {
  const { selection } = tr;
  if (!(selection instanceof TextSelection)) return null;

  const { $from, $to } = selection;
  if (!$from.sameParent($to) || $from.depth < 1) return null;

  const parent = $from.parent;
  if (parent.type.name !== "paragraph" && parent.type.name !== "heading") {
    return null;
  }

  const lines = splitParentIntoVisualLines(parent, state);
  if (!lines) return null;

  const selStart = $from.parentOffset;
  const selEnd = $to.parentOffset;

  let firstLineIdx = lines.findIndex(
    (line) => selStart >= line.start && selStart <= line.end
  );
  if (firstLineIdx === -1) {
    firstLineIdx = lines.length - 1;
  }

  let lastLineIdx = firstLineIdx;
  if (selEnd > selStart) {
    for (let i = firstLineIdx; i < lines.length; i += 1) {
      if (selEnd > lines[i].start) {
        lastLineIdx = i;
      }
    }
  }

  // If the user explicitly selected across all visual lines in the block,
  // fall back to standard block conversion.
  if (firstLineIdx === 0 && lastLineIdx === lines.length - 1) {
    return null;
  }

  const grandParent = $from.node($from.depth - 1);
  const blockIndex = $from.index($from.depth - 1);

  const beforeLines = lines.slice(0, firstLineIdx);
  const targetLines = lines.slice(firstLineIdx, lastLineIdx + 1);
  const afterLines = lines.slice(lastLineIdx + 1);

  const replacementBlocks: PmNode[] = [];
  let beforeBlockSize = 0;

  if (beforeLines.length > 0) {
    const beforeBlock = buildJoinedBlockFromLines(
      parent.type,
      parent.attrs,
      beforeLines,
      state
    );
    replacementBlocks.push(beforeBlock);
    beforeBlockSize = beforeBlock.nodeSize;
  }

  const nextAttrs = copyCompatibleBlockAttrs(
    parent.attrs as Record<string, unknown>,
    targetType,
    targetAttrs
  );
  const targetBlocks: PmNode[] = targetLines.map((line) =>
    targetType.create(nextAttrs, Fragment.fromArray(line.nodes))
  );
  replacementBlocks.push(...targetBlocks);

  if (afterLines.length > 0) {
    const afterBlock = buildJoinedBlockFromLines(
      parent.type,
      parent.attrs,
      afterLines,
      state
    );
    replacementBlocks.push(afterBlock);
  }

  if (
    !grandParent.canReplace(
      blockIndex,
      blockIndex + 1,
      Fragment.fromArray(replacementBlocks)
    )
  ) {
    return null;
  }

  if (dispatch) {
    const preservedStoredMarks = tr.storedMarksSet
      ? tr.storedMarks
      : state.storedMarks;
    const blockStart = $from.before($from.depth);
    const blockEnd = $from.after($from.depth);
    tr.replaceWith(blockStart, blockEnd, replacementBlocks);

    const firstTargetContentStart = blockStart + beforeBlockSize + 1;
    const firstTargetContentSize = targetBlocks[0]?.content.size ?? 0;
    const newFrom =
      firstTargetContentStart +
      Math.max(0, Math.min(selStart - lines[firstLineIdx].start, firstTargetContentSize));

    let lastTargetBlockStart = blockStart + beforeBlockSize;
    for (let i = 0; i < targetBlocks.length - 1; i += 1) {
      lastTargetBlockStart += targetBlocks[i].nodeSize;
    }
    const lastTargetContentStart = lastTargetBlockStart + 1;
    const lastTargetContentSize =
      targetBlocks[targetBlocks.length - 1]?.content.size ?? 0;
    const newTo =
      selEnd === selStart
        ? newFrom
        : lastTargetContentStart +
          Math.max(
            0,
            Math.min(selEnd - lines[lastLineIdx].start, lastTargetContentSize)
          );

    const safeFrom = Math.max(0, Math.min(newFrom, tr.doc.content.size));
    const safeTo = Math.max(safeFrom, Math.min(newTo, tr.doc.content.size));
    tr.setSelection(TextSelection.create(tr.doc, safeFrom, safeTo));
    if (preservedStoredMarks && safeFrom === safeTo) {
      tr.setStoredMarks(preservedStoredMarks);
    }
    tr.scrollIntoView();
  }

  return true;
}

/**
 * Preserves inline text color (`TextStyle` + `Color`) across Markdown roundtrips
 * using minimal, safe `<span style="color:...">...</span>` HTML, and keeps the
 * active text color stable across Enter, Shift+Enter, and Up/Down navigation.
 */
export const MarkdownTextStyle = TextStyle.extend({
  markdownTokenName: "textStyle",

  addCommands() {
    const parentCommands = this.parent?.();
    return {
      ...parentCommands,
      removeEmptyTextStyle:
        () =>
        ({ tr }) => {
          const { selection } = tr;
          if (selection.empty) {
            const activeMarks = tr.storedMarks ?? selection.$from.marks();
            const textStyleMarks = activeMarks.filter(
              (mark) => mark.type === this.type
            );
            const hasRemainingAttr = textStyleMarks.some((mark) =>
              Object.values(mark.attrs).some((value) => !!value)
            );
            if (!hasRemainingAttr) {
              tr.removeStoredMark(this.type);
            }
            return true;
          }

          tr.doc.nodesBetween(selection.from, selection.to, (node, pos) => {
            if (!node.isInline) {
              return true;
            }
            if (
              !node.marks
                .filter((mark) => mark.type === this.type)
                .some((mark) => Object.values(mark.attrs).some((value) => !!value))
            ) {
              tr.removeMark(pos, pos + node.nodeSize, this.type);
            }
          });
          return true;
        },
    };
  },

  addProseMirrorPlugins() {
    const parentPlugins = this.parent?.() ?? [];
    return [...parentPlugins, createTextColorPersistencePlugin(this.type)];
  },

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

  addCommands() {
    const parentCommands = this.parent?.();
    return {
      ...parentCommands,
      setParagraph:
        () =>
        ({ state, tr, dispatch, commands }) => {
          const splitResult = applyBlockTypeToVisualLinesIfNeeded(
            state,
            tr,
            dispatch,
            this.type
          );
          if (splitResult !== null) {
            return splitResult;
          }
          return commands.setNode(this.name);
        },
    };
  },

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

  addCommands() {
    const parentCommands = this.parent?.();
    return {
      ...parentCommands,
      setHeading:
        (attributes: { level: Level }) =>
        ({ state, tr, dispatch, commands }) => {
          if (!this.options.levels.includes(attributes.level)) {
            return false;
          }
          const splitResult = applyBlockTypeToVisualLinesIfNeeded(
            state,
            tr,
            dispatch,
            this.type,
            attributes
          );
          if (splitResult !== null) {
            return splitResult;
          }
          return commands.setNode(this.name, attributes);
        },
      toggleHeading:
        (attributes: { level: Level }) =>
        ({ state, tr, dispatch, commands }) => {
          if (!this.options.levels.includes(attributes.level)) {
            return false;
          }
          const isSameHeading =
            tr.selection.$from.sameParent(tr.selection.$to) &&
            tr.selection.$from.parent.type === this.type &&
            tr.selection.$from.parent.attrs?.level === attributes.level;
          const paragraphType = state.schema.nodes.paragraph;
          const targetType =
            isSameHeading && paragraphType ? paragraphType : this.type;
          const targetAttrs = isSameHeading ? {} : attributes;
          const splitResult = applyBlockTypeToVisualLinesIfNeeded(
            state,
            tr,
            dispatch,
            targetType,
            targetAttrs
          );
          if (splitResult !== null) {
            return splitResult;
          }
          return commands.toggleNode(this.name, "paragraph", attributes);
        },
    };
  },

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
