import { Extension } from "@tiptap/core";
import type { Editor } from "@tiptap/core";
import type { Node as PmNode } from "@tiptap/pm/model";
import { Plugin, PluginKey } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";

export interface SearchMatch {
  from: number;
  to: number;
}

export interface SearchHighlightState {
  query: string;
  activeIndex: number;
  matches: SearchMatch[];
  decorations: DecorationSet;
}

interface SearchHighlightMeta {
  query: string;
  activeIndex: number;
}

export const SEARCH_HIGHLIGHT_PLUGIN_KEY = new PluginKey<SearchHighlightState>(
  "uoSearchHighlight"
);

/**
 * Finds all case-insensitive occurrences of `query` across ProseMirror textblocks,
 * accurately mapping matches that span inline mark boundaries.
 */
export function findMatchesInDoc(doc: PmNode, query: string): SearchMatch[] {
  const needle = query.toLowerCase();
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

    const lowerBlock = blockText.toLowerCase();
    let searchFrom = 0;
    while (searchFrom <= lowerBlock.length - needle.length) {
      const idx = lowerBlock.indexOf(needle, searchFrom);
      if (idx === -1) break;
      const startPos = posMap[idx];
      const endPos = posMap[idx + needle.length - 1];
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
 * Finds all case-insensitive occurrences of `query` in a plain Markdown string.
 */
export function findMatchesInText(text: string, query: string): SearchMatch[] {
  const needle = query.toLowerCase();
  if (!needle || !text) return [];

  const lowerText = text.toLowerCase();
  const matches: SearchMatch[] = [];
  let searchFrom = 0;

  while (searchFrom <= lowerText.length - needle.length) {
    const idx = lowerText.indexOf(needle, searchFrom);
    if (idx === -1) break;
    matches.push({ from: idx, to: idx + needle.length });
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
  activeIndex: number
): void {
  if (!editor || editor.isDestroyed) return;
  const tr = editor.state.tr
    .setMeta(SEARCH_HIGHLIGHT_PLUGIN_KEY, {
      query,
      activeIndex,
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
            matches: [],
            decorations: DecorationSet.empty,
          }),
          apply: (tr, prev, _oldState, newState) => {
            const meta = tr.getMeta(SEARCH_HIGHLIGHT_PLUGIN_KEY) as
              | SearchHighlightMeta
              | undefined;

            if (meta) {
              const query = meta.query;
              if (!query) {
                return {
                  query: "",
                  activeIndex: 0,
                  matches: [],
                  decorations: DecorationSet.empty,
                };
              }
              const matches = findMatchesInDoc(newState.doc, query);
              const clampedIdx =
                matches.length > 0
                  ? ((meta.activeIndex % matches.length) + matches.length) %
                    matches.length
                  : 0;
              return {
                query,
                activeIndex: clampedIdx,
                matches,
                decorations: buildDecorations(newState.doc, matches, clampedIdx),
              };
            }

            if (tr.docChanged && prev.query) {
              const matches = findMatchesInDoc(newState.doc, prev.query);
              const clampedIdx =
                matches.length > 0
                  ? Math.min(prev.activeIndex, matches.length - 1)
                  : 0;
              return {
                query: prev.query,
                activeIndex: clampedIdx,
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
