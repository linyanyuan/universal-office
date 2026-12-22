import { Extension } from "@tiptap/core";
import type { Editor } from "@tiptap/core";
import type { Node as PmNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export interface SearchMatch {
  from: number;
  to: number;
}

export interface SearchOptions {
  caseSensitive?: boolean;
  wholeWord?: boolean;
}

export interface SearchHighlightState {
  query: string;
  activeIndex: number;
  caseSensitive: boolean;
  wholeWord: boolean;
  matches: SearchMatch[];
  decorations: DecorationSet;
}

interface SearchHighlightMeta {
  query: string;
  activeIndex: number;
  caseSensitive?: boolean;
  wholeWord?: boolean;
}

const ASCII_WORD_CHAR_RE = /[A-Za-z0-9_]/;

function isWholeWordBoundary(text: string, start: number, end: number): boolean {
  const firstChar = text[start];
  const lastChar = text[end - 1];
  if (
    firstChar &&
    ASCII_WORD_CHAR_RE.test(firstChar) &&
    start > 0 &&
    ASCII_WORD_CHAR_RE.test(text[start - 1])
  ) {
    return false;
  }
  if (
    lastChar &&
    ASCII_WORD_CHAR_RE.test(lastChar) &&
    end < text.length &&
    ASCII_WORD_CHAR_RE.test(text[end])
  ) {
    return false;
  }
  return true;
}

export const SEARCH_HIGHLIGHT_PLUGIN_KEY = new PluginKey<SearchHighlightState>(
  "uoSearchHighlight"
);

/**
 * Finds all occurrences of `query` across ProseMirror textblocks,
 * accurately mapping matches that span inline mark boundaries.
 */
export function findMatchesInDoc(
  doc: PmNode,
  query: string,
  options?: SearchOptions
): SearchMatch[] {
  const caseSensitive = Boolean(options?.caseSensitive);
  const wholeWord = Boolean(options?.wholeWord);
  const needle = caseSensitive ? query : query.toLowerCase();
  if (!needle) return [];

  const matches: SearchMatch[] = [];

  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true;

    let blockText = "";
    const posMap: number[] = [];

    node.descendants((child, offset) => {
      if (child.isText && child.text) {
        const basePos = pos + 1 + offset;
        for (let i = 0; i < child.text.length; i += 1) {
          posMap.push(basePos + i);
        }
        blockText += child.text;
      }
      return true;
    });

    if (!blockText) return false;

    const haystack = caseSensitive ? blockText : blockText.toLowerCase();
    let searchFrom = 0;
    while (searchFrom <= haystack.length - needle.length) {
      const idx = haystack.indexOf(needle, searchFrom);
      if (idx === -1) break;
      const endIdx = idx + needle.length;
      if (wholeWord && !isWholeWordBoundary(blockText, idx, endIdx)) {
        searchFrom = idx + 1;
        continue;
      }
      const startPos = posMap[idx];
      const endPos = posMap[endIdx - 1];
      if (typeof startPos === "number" && typeof endPos === "number") {
        matches.push({ from: startPos, to: endPos + 1 });
      }
      searchFrom = idx + Math.max(1, needle.length);
    }

    return false;
  });

  return matches;
}

/**
 * Finds all occurrences of `query` in a plain Markdown string.
 */
export function findMatchesInText(
  text: string,
  query: string,
  options?: SearchOptions
): SearchMatch[] {
  const caseSensitive = Boolean(options?.caseSensitive);
  const wholeWord = Boolean(options?.wholeWord);
  const needle = caseSensitive ? query : query.toLowerCase();
  if (!needle || !text) return [];

  const haystack = caseSensitive ? text : text.toLowerCase();
  const matches: SearchMatch[] = [];
  let searchFrom = 0;

  while (searchFrom <= haystack.length - needle.length) {
    const idx = haystack.indexOf(needle, searchFrom);
    if (idx === -1) break;
    const endIdx = idx + needle.length;
    if (wholeWord && !isWholeWordBoundary(text, idx, endIdx)) {
      searchFrom = idx + 1;
      continue;
    }
    matches.push({ from: idx, to: endIdx });
    searchFrom = idx + Math.max(1, needle.length);
  }

  return matches;
}

function buildDecorations(
  doc: PmNode,
  matches: SearchMatch[],
  activeIndex: number
): DecorationSet {
  if (matches.length === 0) return DecorationSet.empty;

  const decorations = matches.map((m, idx) =>
    Decoration.inline(m.from, m.to, {
      class:
        idx === activeIndex
          ? "uo-find-match uo-find-match-active"
          : "uo-find-match",
    })
  );

  return DecorationSet.create(doc, decorations);
}

export function setSearchHighlight(
  editor: Editor | null,
  query: string,
  activeIndex: number,
  options?: SearchOptions
): void {
  if (!editor || editor.isDestroyed) return;
  const tr = editor.state.tr
    .setMeta(SEARCH_HIGHLIGHT_PLUGIN_KEY, {
      query,
      activeIndex,
      caseSensitive: Boolean(options?.caseSensitive),
      wholeWord: Boolean(options?.wholeWord),
    } satisfies SearchHighlightMeta)
    .setMeta("addToHistory", false);
  editor.view.dispatch(tr);
}

export const SearchHighlightExtension = Extension.create({
  name: "uoSearchHighlight",

  addProseMirrorPlugins() {
    return [
      new Plugin<SearchHighlightState>({
        key: SEARCH_HIGHLIGHT_PLUGIN_KEY,
        state: {
          init: () => ({
            query: "",
            activeIndex: 0,
            caseSensitive: false,
            wholeWord: false,
            matches: [],
            decorations: DecorationSet.empty,
          }),
          apply: (tr, prev, _oldState, newState) => {
            const meta = tr.getMeta(SEARCH_HIGHLIGHT_PLUGIN_KEY) as
              | SearchHighlightMeta
              | undefined;

            if (meta) {
              const query = meta.query;
              const caseSensitive = Boolean(meta.caseSensitive);
              const wholeWord = Boolean(meta.wholeWord);
              if (!query) {
                return {
                  query: "",
                  activeIndex: 0,
                  caseSensitive,
                  wholeWord,
                  matches: [],
                  decorations: DecorationSet.empty,
                };
              }
              const matches = findMatchesInDoc(newState.doc, query, {
                caseSensitive,
                wholeWord,
              });
              const clampedIdx =
                matches.length > 0
                  ? ((meta.activeIndex % matches.length) + matches.length) %
                    matches.length
                  : 0;
              return {
                query,
                activeIndex: clampedIdx,
                caseSensitive,
                wholeWord,
                matches,
                decorations: buildDecorations(newState.doc, matches, clampedIdx),
              };
            }

            if (tr.docChanged && prev.query) {
              const matches = findMatchesInDoc(newState.doc, prev.query, {
                caseSensitive: prev.caseSensitive,
                wholeWord: prev.wholeWord,
              });
              const clampedIdx =
                matches.length > 0
                  ? Math.min(prev.activeIndex, matches.length - 1)
                  : 0;
              return {
                query: prev.query,
                activeIndex: clampedIdx,
                caseSensitive: prev.caseSensitive,
                wholeWord: prev.wholeWord,
                matches,
                decorations: buildDecorations(newState.doc, matches, clampedIdx),
              };
            }

            return prev;
          },
        },
        props: {
          decorations(state) {
            return (
              SEARCH_HIGHLIGHT_PLUGIN_KEY.getState(state)?.decorations ??
              DecorationSet.empty
            );
          },
        },
      }),
    ];
  },
});
