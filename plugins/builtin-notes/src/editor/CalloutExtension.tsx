import React from "react";
import { mergeAttributes, Node } from "@tiptap/core";
import type { JSONContent, MarkdownToken } from "@tiptap/core";
import { TextSelection } from "@tiptap/pm/state";
import {
  NodeViewContent,
  NodeViewWrapper,
  ReactNodeViewRenderer,
  type ReactNodeViewProps,
} from "@tiptap/react";
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Lightbulb,
  type LucideIcon,
} from "lucide-react";
import { nt, useNotesI18n, type LocaleCode, type NotesMessageKey } from "../i18n";

export type CalloutVariant = "tip" | "info" | "success" | "warning";

export interface CalloutVariantMeta {
  variant: CalloutVariant;
  label: string;
  menuLabel: string;
  description: string;
  gfmTag: "TIP" | "NOTE" | "IMPORTANT" | "WARNING";
  icon: LucideIcon;
}

export const CALLOUT_VARIANT_ORDER: CalloutVariant[] = [
  "tip",
  "info",
  "success",
  "warning",
];

export const CALLOUT_VARIANT_META: Record<CalloutVariant, CalloutVariantMeta> = {
  tip: {
    variant: "tip",
    label: "提示",
    menuLabel: "提示块",
    description: "技巧、灵感与最佳实践",
    gfmTag: "TIP",
    icon: Lightbulb,
  },
  info: {
    variant: "info",
    label: "注意",
    menuLabel: "注意块",
    description: "补充说明与背景信息",
    gfmTag: "NOTE",
    icon: Info,
  },
  success: {
    variant: "success",
    label: "结论",
    menuLabel: "结论块",
    description: "核心结论与确认要点",
    gfmTag: "IMPORTANT",
    icon: CheckCircle2,
  },
  warning: {
    variant: "warning",
    label: "警告",
    menuLabel: "警告块",
    description: "风险提醒与关键约束",
    gfmTag: "WARNING",
    icon: AlertTriangle,
  },
};

const CALLOUT_I18N_KEYS: Record<
  CalloutVariant,
  { label: NotesMessageKey; menuLabel: NotesMessageKey; desc: NotesMessageKey }
> = {
  tip: {
    label: "callout.tip.label",
    menuLabel: "callout.tip.menuLabel",
    desc: "callout.tip.desc",
  },
  info: {
    label: "callout.info.label",
    menuLabel: "callout.info.menuLabel",
    desc: "callout.info.desc",
  },
  success: {
    label: "callout.success.label",
    menuLabel: "callout.success.menuLabel",
    desc: "callout.success.desc",
  },
  warning: {
    label: "callout.warning.label",
    menuLabel: "callout.warning.menuLabel",
    desc: "callout.warning.desc",
  },
};

export function getCalloutVariantMeta(
  variant: CalloutVariant,
  locale?: LocaleCode
): CalloutVariantMeta {
  const base = CALLOUT_VARIANT_META[variant];
  const keys = CALLOUT_I18N_KEYS[variant];
  return {
    ...base,
    label: nt(keys.label, undefined, locale),
    menuLabel: nt(keys.menuLabel, undefined, locale),
    description: nt(keys.desc, undefined, locale),
  };
}

export function normalizeCalloutVariant(value: unknown): CalloutVariant {
  if (
    value === "tip" ||
    value === "info" ||
    value === "success" ||
    value === "warning"
  ) {
    return value;
  }
  return "info";
}

function gfmTagToVariant(tag: string): CalloutVariant {
  switch (tag.toUpperCase()) {
    case "TIP":
      return "tip";
    case "IMPORTANT":
    case "SUCCESS":
      return "success";
    case "WARNING":
    case "CAUTION":
      return "warning";
    case "NOTE":
    case "INFO":
    default:
      return "info";
  }
}

const GFM_ALERT_LINE_RE =
  /^ {0,3}>[ \t]*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|INFO|SUCCESS)\](?:[ \t]+([^\r\n]*))?(?:\r?\n|$)/i;

const GFM_ALERT_START_RE =
  /^ {0,3}>[ \t]*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION|INFO|SUCCESS)\](?:[ \t]*\r?\n|[ \t]+|[ \t]*$)/im;

declare module "@tiptap/core" {
  interface Commands<ReturnType> {
    callout: {
      /** Insert or update a callout block with the given variant */
      insertCallout: (variant?: CalloutVariant) => ReturnType;
      /** Update the variant of the currently active callout */
      setCalloutVariant: (variant: CalloutVariant) => ReturnType;
      /** Toggle a callout block around the current selection */
      toggleCallout: (variant?: CalloutVariant) => ReturnType;
    };
  }
}

const CalloutNodeView: React.FC<ReactNodeViewProps> = ({
  node,
  editor,
  updateAttributes,
}) => {
  const { locale, t } = useNotesI18n();
  const variant = normalizeCalloutVariant(node.attrs.variant);
  const meta = getCalloutVariantMeta(variant, locale);
  const Icon = meta.icon;
  const isEditable = editor.isEditable;

  const handleCycleVariant = () => {
    if (!isEditable) return;
    const currentIdx = CALLOUT_VARIANT_ORDER.indexOf(variant);
    const nextVariant =
      CALLOUT_VARIANT_ORDER[(currentIdx + 1) % CALLOUT_VARIANT_ORDER.length];
    updateAttributes({ variant: nextVariant });
  };

  return (
    <NodeViewWrapper
      className={`uo-callout uo-callout-${variant}`}
      data-callout=""
      data-callout-variant={variant}
    >
      <div className="uo-callout-header" contentEditable={false}>
        {isEditable ? (
          <button
            type="button"
            className="uo-callout-badge is-interactive"
            title={t("callout.cycleTooltip")}
            onMouseDown={(e) => e.preventDefault()}
            onClick={handleCycleVariant}
          >
            <Icon className="w-3.5 h-3.5 shrink-0" />
            <span>{meta.label}</span>
          </button>
        ) : (
          <span className="uo-callout-badge">
            <Icon className="w-3.5 h-3.5 shrink-0" />
            <span>{meta.label}</span>
          </span>
        )}

        {isEditable && (
          <div
            className="uo-callout-switcher"
            role="group"
            aria-label={t("callout.switcherAria")}
          >
            {CALLOUT_VARIANT_ORDER.map((v) => {
              const item = getCalloutVariantMeta(v, locale);
              const ItemIcon = item.icon;
              const isActive = v === variant;
              return (
                <button
                  key={v}
                  type="button"
                  className={`uo-callout-switch-btn ${isActive ? "is-active" : ""}`}
                  data-variant={v}
                  title={t("callout.switchTo", { label: item.label })}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => updateAttributes({ variant: v })}
                >
                  <ItemIcon className="w-3 h-3" />
                </button>
              );
            })}
          </div>
        )}
      </div>
      <NodeViewContent className="uo-callout-body" />
    </NodeViewWrapper>
  );
};

export const CalloutExtension = Node.create({
  name: "callout",

  group: "block",

  content: "block+",

  defining: true,

  addAttributes() {
    return {
      variant: {
        default: "info" as CalloutVariant,
        parseHTML: (element) =>
          normalizeCalloutVariant(element.getAttribute("data-callout-variant")),
        renderHTML: (attributes) => ({
          "data-callout-variant": normalizeCalloutVariant(attributes.variant),
        }),
      },
    };
  },

  parseHTML() {
    return [
      { tag: "div[data-callout]" },
      { tag: "aside[data-callout]" },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    const variant = normalizeCalloutVariant(node.attrs.variant);
    const meta = getCalloutVariantMeta(variant);
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-callout": "",
        "data-callout-variant": variant,
        "data-callout-label": meta.label,
        class: `uo-callout uo-callout-${variant}`,
      }),
      0,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(CalloutNodeView);
  },

  markdownTokenName: "callout",

  markdownTokenizer: {
    name: "callout",
    level: "block",
    start: (src) => {
      const match = GFM_ALERT_START_RE.exec(src);
      return match ? match.index : -1;
    },
    tokenize: (src, _tokens, lexer) => {
      const firstLineMatch = GFM_ALERT_LINE_RE.exec(src);
      if (!firstLineMatch) {
        return undefined;
      }

      const tag = firstLineMatch[1];
      const sameLineRest = (firstLineMatch[2] ?? "").trim();
      const consumedHeader = firstLineMatch[0].length;
      const bodyLines: string[] = [];
      if (sameLineRest) {
        bodyLines.push(sameLineRest);
      }

      const rest = src.slice(consumedHeader);
      const lines = rest.split(/\r?\n/);
      let offset = 0;

      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i];
        const quoteLineMatch = /^ {0,3}> ?(.*)$/.exec(line);
        if (!quoteLineMatch) {
          break;
        }
        bodyLines.push(quoteLineMatch[1]);
        const afterLineIdx = offset + line.length;
        const newlineLen =
          afterLineIdx < rest.length
            ? rest.slice(afterLineIdx, afterLineIdx + 2) === "\r\n"
              ? 2
              : 1
            : 0;
        offset += line.length + newlineLen;
      }

      const raw = src.slice(0, consumedHeader + offset);
      const bodyText = bodyLines.join("\n").trim();
      const childTokens = bodyText ? lexer.blockTokens(bodyText) : [];

      return {
        type: "callout",
        raw,
        text: bodyText,
        variant: gfmTagToVariant(tag),
        tokens: childTokens,
      };
    },
  },

  parseMarkdown(token, helpers) {
    const variant = normalizeCalloutVariant(token.variant);
    const blockTokens = Array.isArray(token.tokens)
      ? (token.tokens as MarkdownToken[])
      : [];
    const parseBlockChildren =
      helpers.parseBlockChildren ?? helpers.parseChildren;
    const parsedChildren: JSONContent[] =
      blockTokens.length > 0 ? parseBlockChildren(blockTokens) : [];
    const safeChildren: JSONContent[] =
      parsedChildren.length > 0 ? parsedChildren : [{ type: "paragraph" }];

    return helpers.createNode("callout", { variant }, safeChildren);
  },

  renderMarkdown(node, h) {
    const variant = normalizeCalloutVariant(node.attrs?.variant);
    const tag = CALLOUT_VARIANT_META[variant].gfmTag;
    const header = `> [!${tag}]`;
    const children = node.content ?? [];

    if (children.length === 0) {
      return `${header}\n>`;
    }

    const renderedBlocks: string[] = [];
    children.forEach((child, index) => {
      const rawChild =
        typeof h.renderChild === "function"
          ? h.renderChild(child, index)
          : h.renderChildren([child]);
      const cleaned = rawChild === "&nbsp;" ? "" : rawChild;
      const prefixed = cleaned
        .split("\n")
        .map((line) => (line.trim() === "" ? ">" : `> ${line}`))
        .join("\n");
      renderedBlocks.push(prefixed);
    });

    return `${header}\n${renderedBlocks.join("\n>\n")}`;
  },

  addCommands() {
    return {
      insertCallout:
        (variant: CalloutVariant = "info") =>
        ({ editor, commands }) => {
          const safeVariant = normalizeCalloutVariant(variant);
          if (editor.isActive(this.name)) {
            return commands.updateAttributes(this.name, {
              variant: safeVariant,
            });
          }
          if (commands.wrapIn(this.name, { variant: safeVariant })) {
            return true;
          }
          return commands.insertContent({
            type: this.name,
            attrs: { variant: safeVariant },
            content: [{ type: "paragraph" }],
          });
        },

      setCalloutVariant:
        (variant: CalloutVariant) =>
        ({ commands }) => {
          return commands.updateAttributes(this.name, {
            variant: normalizeCalloutVariant(variant),
          });
        },

      toggleCallout:
        (variant: CalloutVariant = "info") =>
        ({ editor, commands }) => {
          const safeVariant = normalizeCalloutVariant(variant);
          if (editor.isActive(this.name)) {
            const current = normalizeCalloutVariant(
              editor.getAttributes(this.name).variant
            );
            if (current === safeVariant) {
              return commands.lift(this.name);
            }
            return commands.updateAttributes(this.name, {
              variant: safeVariant,
            });
          }
          return commands.insertCallout(safeVariant);
        },
    };
  },

  addKeyboardShortcuts() {
    return {
      Backspace: () => {
        const { state } = this.editor;
        const { selection } = state;
        if (!selection.empty) return false;

        const { $from } = selection;
        if ($from.parentOffset !== 0) return false;

        const parentDepth = $from.depth - 1;
        if (parentDepth < 0) return false;

        const parent = $from.node(parentDepth);
        if (parent.type !== this.type) return false;

        const childIndex = $from.index(parentDepth);
        const isOnlyEmptyChild =
          parent.childCount === 1 && $from.parent.textContent.length === 0;

        if (childIndex > 0 || isOnlyEmptyChild) {
          return this.editor.commands.lift(this.name);
        }

        return false;
      },

      Enter: () => {
        const { state } = this.editor;
        const { selection } = state;
        if (!selection.empty) return false;

        const { $from } = selection;
        const parentDepth = $from.depth - 1;
        if (parentDepth < 0) return false;

        const parent = $from.node(parentDepth);
        if (parent.type !== this.type) return false;

        const isLastChild = $from.index(parentDepth) === parent.childCount - 1;
        const isEmptyParagraph =
          $from.parent.type.name === "paragraph" &&
          $from.parent.content.size === 0;

        if (!isLastChild || !isEmptyParagraph || parent.childCount < 2) {
          return false;
        }

        return this.editor.commands.command(({ tr, dispatch }) => {
          const calloutAfter = $from.after(parentDepth);
          const childStart = $from.before($from.depth);
          const childEnd = $from.after($from.depth);
          const paragraph = state.schema.nodes.paragraph?.create();
          if (!paragraph) return false;

          if (dispatch) {
            tr.insert(calloutAfter, paragraph);
            tr.delete(childStart, childEnd);
            const nextPos = Math.min(
              tr.doc.content.size,
              calloutAfter - (childEnd - childStart) + 1
            );
            tr.setSelection(TextSelection.create(tr.doc, nextPos));
            tr.scrollIntoView();
            dispatch(tr);
          }
          return true;
        });
      },

      "Mod-Enter": () => {
        const { state } = this.editor;
        const { $from } = state.selection;
        let calloutDepth = -1;
        for (let d = $from.depth; d > 0; d -= 1) {
          if ($from.node(d).type === this.type) {
            calloutDepth = d;
            break;
          }
        }
        if (calloutDepth === -1) return false;

        return this.editor.commands.command(({ tr, dispatch }) => {
          const afterPos = $from.after(calloutDepth);
          const paragraph = state.schema.nodes.paragraph?.create();
          if (!paragraph) return false;
          if (dispatch) {
            tr.insert(afterPos, paragraph);
            tr.setSelection(TextSelection.create(tr.doc, afterPos + 1));
            tr.scrollIntoView();
            dispatch(tr);
          }
          return true;
        });
      },
    };
  },
});
