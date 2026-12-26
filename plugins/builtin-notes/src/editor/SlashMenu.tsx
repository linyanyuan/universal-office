import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import {
  FileCode2,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  ImagePlus,
  Lightbulb,
  List,
  ListOrdered,
  ListTodo,
  Minus,
  Quote,
  Sparkles,
  Table2,
} from "lucide-react";
import { nt, useNotesI18n, type NotesMessageKey } from "../i18n";
import {
  getScrollClipRect,
  isEditorActuallyFocused,
  isEditorDomVisible,
  isValidViewportRect,
} from "./floatingVisibility";

export interface SlashMenuProps {
  editor: Editor | null;
  readOnly?: boolean;
  disabled?: boolean;
  scrollContainerRef?: React.RefObject<HTMLDivElement | null>;
  onRequestInsertImage: () => void;
  onRunAiInstruction?: (instruction: string) => void;
}

interface SlashCommandDef {
  id: string;
  group: "block" | "ai";
  labelKey: NotesMessageKey;
  descKey: NotesMessageKey;
  keywords: string[];
  icon: React.ReactNode;
  action: (
    editor: Editor,
    requestImage: () => void,
    runAiInstruction?: (instruction: string) => void
  ) => void;
}

interface SlashCommandItem {
  id: string;
  group: "block" | "ai";
  label: string;
  description: string;
  keywords: string[];
  icon: React.ReactNode;
  action: (
    editor: Editor,
    requestImage: () => void,
    runAiInstruction?: (instruction: string) => void
  ) => void;
}

interface SlashMenuState {
  from: number;
  to: number;
  query: string;
  top: number;
  left: number;
}

const BLOCK_SLASH_DEFS: SlashCommandDef[] = [
  {
    id: "h1",
    group: "block",
    labelKey: "slash.h1.label",
    descKey: "slash.h1.desc",
    keywords: ["h1", "heading1", "title", "标题", "一级", "#"],
    icon: <Heading1 className="w-3.5 h-3.5" />,
    action: (editor) => {
      editor.chain().focus().toggleHeading({ level: 1 }).run();
    },
  },
  {
    id: "h2",
    group: "block",
    labelKey: "slash.h2.label",
    descKey: "slash.h2.desc",
    keywords: ["h2", "heading2", "subtitle", "标题", "二级", "##"],
    icon: <Heading2 className="w-3.5 h-3.5" />,
    action: (editor) => {
      editor.chain().focus().toggleHeading({ level: 2 }).run();
    },
  },
  {
    id: "h3",
    group: "block",
    labelKey: "slash.h3.label",
    descKey: "slash.h3.desc",
    keywords: ["h3", "heading3", "标题", "三级", "###"],
    icon: <Heading3 className="w-3.5 h-3.5" />,
    action: (editor) => {
      editor.chain().focus().toggleHeading({ level: 3 }).run();
    },
  },
  {
    id: "h4",
    group: "block",
    labelKey: "slash.h4.label",
    descKey: "slash.h4.desc",
    keywords: ["h4", "heading4", "标题", "四级", "####"],
    icon: <Heading4 className="w-3.5 h-3.5" />,
    action: (editor) => {
      editor.chain().focus().toggleHeading({ level: 4 }).run();
    },
  },
  {
    id: "bulletList",
    group: "block",
    labelKey: "slash.bullet.label",
    descKey: "slash.bullet.desc",
    keywords: ["ul", "bullet", "list", "列表", "无序", "-"],
    icon: <List className="w-3.5 h-3.5" />,
    action: (editor) => {
      editor.chain().focus().toggleBulletList().run();
    },
  },
  {
    id: "orderedList",
    group: "block",
    labelKey: "slash.ordered.label",
    descKey: "slash.ordered.desc",
    keywords: ["ol", "ordered", "number", "列表", "有序", "编号", "1."],
    icon: <ListOrdered className="w-3.5 h-3.5" />,
    action: (editor) => {
      editor.chain().focus().toggleOrderedList().run();
    },
  },
  {
    id: "taskList",
    group: "block",
    labelKey: "slash.task.label",
    descKey: "slash.task.desc",
    keywords: ["todo", "task", "check", "checkbox", "待办", "任务", "清单"],
    icon: <ListTodo className="w-3.5 h-3.5" />,
    action: (editor) => {
      editor.chain().focus().toggleTaskList().run();
    },
  },
  {
    id: "table",
    group: "block",
    labelKey: "slash.table.label",
    descKey: "slash.table.desc",
    keywords: ["table", "grid", "表格", "明细"],
    icon: <Table2 className="w-3.5 h-3.5" />,
    action: (editor) => {
      editor
        .chain()
        .focus()
        .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
        .run();
    },
  },
  {
    id: "blockquote",
    group: "block",
    labelKey: "slash.quote.label",
    descKey: "slash.quote.desc",
    keywords: ["quote", "blockquote", "引用", "备注", ">"],
    icon: <Quote className="w-3.5 h-3.5" />,
    action: (editor) => {
      editor.chain().focus().toggleBlockquote().run();
    },
  },
  {
    id: "callout",
    group: "block",
    labelKey: "slash.callout.label",
    descKey: "slash.callout.desc",
    keywords: [
      "callout",
      "tip",
      "info",
      "note",
      "warning",
      "alert",
      "提示",
      "提示块",
      "注意",
      "结论",
      "警告",
    ],
    icon: <Lightbulb className="w-3.5 h-3.5" />,
    action: (editor) => {
      editor.chain().focus().insertCallout("tip").run();
    },
  },
  {
    id: "codeBlock",
    group: "block",
    labelKey: "slash.code.label",
    descKey: "slash.code.desc",
    keywords: ["code", "codeblock", "pre", "代码", "```"],
    icon: <FileCode2 className="w-3.5 h-3.5" />,
    action: (editor) => {
      editor.chain().focus().toggleCodeBlock().run();
    },
  },
  {
    id: "hr",
    group: "block",
    labelKey: "slash.hr.label",
    descKey: "slash.hr.desc",
    keywords: ["hr", "divider", "line", "分割线", "分隔线", "---"],
    icon: <Minus className="w-3.5 h-3.5" />,
    action: (editor) => {
      editor.chain().focus().setHorizontalRule().run();
    },
  },
  {
    id: "image",
    group: "block",
    labelKey: "slash.image.label",
    descKey: "slash.image.desc",
    keywords: ["image", "img", "photo", "pic", "图片", "插图"],
    icon: <ImagePlus className="w-3.5 h-3.5" />,
    action: (_editor, requestImage) => {
      requestImage();
    },
  },
];

const AI_SLASH_DEFS: SlashCommandDef[] = [
  {
    id: "ai-polish",
    group: "ai",
    labelKey: "slash.aiPolish.label",
    descKey: "slash.aiPolish.desc",
    keywords: ["ai", "pi", "agent", "polish", "润色", "优化", "改写"],
    icon: <Sparkles className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary" />,
    action: (_editor, _requestImage, runAiInstruction) => {
      runAiInstruction?.(nt("slash.aiPolish.prompt"));
    },
  },
  {
    id: "ai-summary",
    group: "ai",
    labelKey: "slash.aiSummary.label",
    descKey: "slash.aiSummary.desc",
    keywords: ["ai", "pi", "agent", "summary", "summarize", "摘要", "总结", "提炼"],
    icon: <Sparkles className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary" />,
    action: (_editor, _requestImage, runAiInstruction) => {
      runAiInstruction?.(nt("slash.aiSummary.prompt"));
    },
  },
  {
    id: "ai-todos",
    group: "ai",
    labelKey: "slash.aiTodos.label",
    descKey: "slash.aiTodos.desc",
    keywords: ["ai", "pi", "agent", "todo", "todos", "task", "action", "待办", "任务", "清单"],
    icon: <Sparkles className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary" />,
    action: (_editor, _requestImage, runAiInstruction) => {
      runAiInstruction?.(nt("slash.aiTodos.prompt"));
    },
  },
  {
    id: "ai-continue",
    group: "ai",
    labelKey: "slash.aiContinue.label",
    descKey: "slash.aiContinue.desc",
    keywords: ["ai", "pi", "agent", "continue", "write", "续写", "补全", "写作"],
    icon: <Sparkles className="w-3.5 h-3.5 text-office-blue dark:text-dark-primary" />,
    action: (_editor, _requestImage, runAiInstruction) => {
      runAiInstruction?.(nt("slash.aiContinue.prompt"));
    },
  },
];

interface ParsedTableQuery {
  matched: boolean;
  rows: number;
  cols: number;
  hasCustomSize: boolean;
}

function parseTableDimensionsQuery(rawQuery: string): ParsedTableQuery {
  const trimmed = rawQuery.trim();
  const prefixMatch = /^(?:表格|table|grid|明细)(?:\s+(.*)|(\d.*))?$/i.exec(trimmed);
  if (!prefixMatch) {
    return { matched: false, rows: 3, cols: 3, hasCustomSize: false };
  }
  const remainder = (prefixMatch[1] ?? prefixMatch[2] ?? "").trim();
  if (!remainder) {
    return { matched: true, rows: 3, cols: 3, hasCustomSize: false };
  }
  const dimMatch = /^(\d{1,2})\s*(?:[xX×*,]|\s+)\s*(\d{1,2})$/.exec(remainder);
  if (dimMatch) {
    const rawRows = Number.parseInt(dimMatch[1], 10);
    const rawCols = Number.parseInt(dimMatch[2], 10);
    const rows = Math.max(1, Math.min(20, Number.isFinite(rawRows) ? rawRows : 3));
    const cols = Math.max(1, Math.min(12, Number.isFinite(rawCols) ? rawCols : 3));
    return { matched: true, rows, cols, hasCustomSize: true };
  }
  // Allow partial dimension input like "/表格 4" or "/表格 4x" to keep table item matched
  if (/^[\d\s×xX*,]+$/.test(remainder)) {
    return { matched: true, rows: 3, cols: 3, hasCustomSize: false };
  }
  return { matched: false, rows: 3, cols: 3, hasCustomSize: false };
}

export const SlashMenu: React.FC<SlashMenuProps> = ({
  editor,
  readOnly = false,
  disabled = false,
  scrollContainerRef,
  onRequestInsertImage,
  onRunAiInstruction,
}) => {
  const { t } = useNotesI18n();
  const menuRef = useRef<HTMLDivElement | null>(null);
  const dismissedPosRef = useRef<number | null>(null);

  const [menuState, setMenuState] = useState<SlashMenuState | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const blockSlashItems = useMemo<SlashCommandItem[]>(
    () =>
      BLOCK_SLASH_DEFS.map((def) => ({
        id: def.id,
        group: def.group,
        label: t(def.labelKey),
        description: t(def.descKey),
        keywords: def.keywords,
        icon: def.icon,
        action: def.action,
      })),
    [t]
  );

  const aiSlashItems = useMemo<SlashCommandItem[]>(
    () =>
      AI_SLASH_DEFS.map((def) => ({
        id: def.id,
        group: def.group,
        label: t(def.labelKey),
        description: t(def.descKey),
        keywords: def.keywords,
        icon: def.icon,
        action: def.action,
      })),
    [t]
  );

  const { filteredBlockItems, filteredAiItems, filteredItems } = useMemo(() => {
    if (!menuState) {
      return {
        filteredBlockItems: [] as SlashCommandItem[],
        filteredAiItems: [] as SlashCommandItem[],
        filteredItems: [] as SlashCommandItem[],
      };
    }
    const q = menuState.query.trim().toLowerCase();
    const parsedTable = parseTableDimensionsQuery(menuState.query);

    const matches = (item: SlashCommandItem) => {
      if (item.id === "table" && parsedTable.matched) return true;
      return (
        !q ||
        item.label.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.keywords.some((kw) => kw.toLowerCase().includes(q))
      );
    };

    const blocks = blockSlashItems.filter(matches).map((item) => {
      if (item.id === "table" && parsedTable.hasCustomSize) {
        const { rows, cols } = parsedTable;
        return {
          ...item,
          label: t("slash.table.customLabel", { rows, cols }),
          description: t("slash.table.customDesc", { rows, cols }),
          action: (ed: Editor) => {
            ed.chain()
              .focus()
              .insertTable({ rows, cols, withHeaderRow: true })
              .run();
          },
        };
      }
      return item;
    });

    const ai = onRunAiInstruction ? aiSlashItems.filter(matches) : [];
    return {
      filteredBlockItems: blocks,
      filteredAiItems: ai,
      filteredItems: [...blocks, ...ai],
    };
  }, [menuState, onRunAiInstruction, blockSlashItems, aiSlashItems, t]);

  // Keep refs fresh for capture-phase keydown handler
  const menuStateRef = useRef<SlashMenuState | null>(null);
  menuStateRef.current = menuState;

  const filteredItemsRef = useRef<SlashCommandItem[]>(filteredItems);
  filteredItemsRef.current = filteredItems;

  const selectedIndexRef = useRef(selectedIndex);
  selectedIndexRef.current = selectedIndex;

  useEffect(() => {
    setSelectedIndex(0);
  }, [menuState?.query]);

  // Ensure highlighted item stays visible when navigating with arrows
  useEffect(() => {
    if (!menuState || !menuRef.current) return;
    const activeEl = menuRef.current.querySelector<HTMLElement>(
      `[data-slash-index="${selectedIndex}"]`
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex, menuState]);

  const executeItem = useCallback(
    (item: SlashCommandItem) => {
      const current = menuStateRef.current;
      if (!editor || !current) return;
      dismissedPosRef.current = null;
      setMenuState(null);
      editor
        .chain()
        .focus()
        .deleteRange({ from: current.from, to: current.to })
        .run();
      item.action(editor, onRequestInsertImage, onRunAiInstruction);
    },
    [editor, onRequestInsertImage, onRunAiInstruction]
  );

  const detectSlashTrigger = useCallback(() => {
    if (
      !editor ||
      readOnly ||
      disabled ||
      editor.isDestroyed ||
      !isEditorDomVisible(editor) ||
      !isEditorActuallyFocused(editor)
    ) {
      setMenuState(null);
      return;
    }

    const { selection } = editor.state;
    if (!selection.empty || editor.isActive("codeBlock")) {
      dismissedPosRef.current = null;
      setMenuState(null);
      return;
    }

    const { $from } = selection;
    if (!$from.parent.isTextblock) {
      dismissedPosRef.current = null;
      setMenuState(null);
      return;
    }

    const textBefore = $from.parent.textBetween(0, $from.parentOffset, "\0", "\0");
    // Support space-separated table dimensions like "/表格 4x5", "/表格 4×5", "/table 4 5"
    const match =
      /(^|\s)\/((?:表格|table|grid|明细)(?:\s*[\d×xX*,\s]{0,12}))$/i.exec(textBefore) ??
      /(^|\s)\/([^\s/]*)$/.exec(textBefore);

    if (!match) {
      dismissedPosRef.current = null;
      setMenuState(null);
      return;
    }

    const leadingSpaceLen = match[1].length;
    const slashOffsetInBlock = match.index + leadingSpaceLen;
    const slashFrom = $from.start() + slashOffsetInBlock;
    const slashTo = $from.pos;

    if (dismissedPosRef.current === slashFrom) {
      setMenuState(null);
      return;
    }

    try {
      const coords = editor.view.coordsAtPos(slashTo);
      if (!isValidViewportRect(coords)) {
        setMenuState(null);
        return;
      }
      const clip = getScrollClipRect(scrollContainerRef?.current ?? null);
      if (
        clip.bottom <= clip.top ||
        coords.bottom <= clip.top ||
        coords.top >= clip.bottom
      ) {
        setMenuState(null);
        return;
      }
      const menuWidth = 248;
      const estimatedHeight = 310;
      const left = Math.max(
        12,
        Math.min(coords.left, window.innerWidth - menuWidth - 12)
      );
      const spaceBelow = window.innerHeight - coords.bottom;
      const top =
        spaceBelow >= 220
          ? coords.bottom + 6
          : Math.max(12, coords.top - Math.min(estimatedHeight, coords.top - 16) - 6);

      setMenuState({
        from: slashFrom,
        to: slashTo,
        query: match[2],
        top,
        left,
      });
    } catch {
      setMenuState(null);
    }
  }, [editor, readOnly, disabled, scrollContainerRef]);

  useEffect(() => {
    if (!editor || readOnly || disabled) {
      setMenuState(null);
      return;
    }

    const handleBlur = ({ event }: { event: FocusEvent }) => {
      const related = event.relatedTarget as HTMLElement | null;
      if (related && menuRef.current?.contains(related)) {
        return;
      }
      setMenuState(null);
    };

    const handleScroll = () => {
      if (menuStateRef.current) {
        detectSlashTrigger();
      }
    };

    editor.on("selectionUpdate", detectSlashTrigger);
    editor.on("update", detectSlashTrigger);
    editor.on("blur", handleBlur);
    window.addEventListener("scroll", handleScroll, true);
    window.addEventListener("resize", handleScroll);

    return () => {
      editor.off("selectionUpdate", detectSlashTrigger);
      editor.off("update", detectSlashTrigger);
      editor.off("blur", handleBlur);
      window.removeEventListener("scroll", handleScroll, true);
      window.removeEventListener("resize", handleScroll);
    };
  }, [editor, readOnly, disabled, detectSlashTrigger]);

  // Capture-phase keyboard handler on ProseMirror DOM so Arrow/Enter/Escape
  // are intercepted before ProseMirror processes them.
  useEffect(() => {
    if (!editor || readOnly || disabled || editor.isDestroyed) return;
    const dom = editor.view.dom;

    const handleKeyDown = (e: KeyboardEvent) => {
      const current = menuStateRef.current;
      if (!current) return;

      const items = filteredItemsRef.current;

      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        dismissedPosRef.current = current.from;
        setMenuState(null);
        return;
      }

      if (items.length === 0) return;

      if (e.key === "ArrowDown") {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIndex((prev) => (prev + 1) % items.length);
        return;
      }

      if (e.key === "ArrowUp") {
        e.preventDefault();
        e.stopPropagation();
        setSelectedIndex((prev) => (prev - 1 + items.length) % items.length);
        return;
      }

      if (e.key === "Enter") {
        e.preventDefault();
        e.stopPropagation();
        const chosen = items[selectedIndexRef.current] ?? items[0];
        if (chosen) {
          executeItem(chosen);
        }
      }
    };

    dom.addEventListener("keydown", handleKeyDown, { capture: true });
    return () => {
      dom.removeEventListener("keydown", handleKeyDown, { capture: true });
    };
  }, [editor, readOnly, disabled, executeItem]);

  if (!editor || !menuState || readOnly || disabled || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      ref={menuRef}
      className="uo-slash-menu"
      style={{ top: menuState.top, left: menuState.left }}
      role="listbox"
      aria-label={t("slash.headerAria")}
    >
      <div className="uo-slash-header">
        {menuState.query
          ? t("slash.filterHeader", { query: menuState.query })
          : t("slash.insertHeader")}
      </div>
      {filteredItems.length === 0 ? (
        <div className="uo-slash-empty">{t("slash.empty")}</div>
      ) : (
        <>
          {filteredBlockItems.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              role="option"
              aria-selected={idx === selectedIndex}
              data-slash-index={idx}
              className={`uo-slash-item ${idx === selectedIndex ? "is-selected" : ""}`}
              onMouseEnter={() => setSelectedIndex(idx)}
              onMouseDown={(e) => {
                e.preventDefault();
                executeItem(item);
              }}
            >
              <span className="uo-slash-icon">{item.icon}</span>
              <span className="uo-slash-meta">
                <span className="uo-slash-label">{item.label}</span>
                <span className="uo-slash-desc">{item.description}</span>
              </span>
            </button>
          ))}

          {filteredAiItems.length > 0 && (
            <>
              {filteredBlockItems.length > 0 && (
                <div className="my-1.5 h-px bg-[var(--uo-border)]" />
              )}
              <div className="uo-slash-header flex items-center gap-1.5 text-office-blue dark:text-dark-primary">
                <Sparkles className="w-3 h-3 shrink-0" />
                <span>{t("slash.aiHeader")}</span>
              </div>
              {filteredAiItems.map((item, aiIdx) => {
                const idx = filteredBlockItems.length + aiIdx;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="option"
                    aria-selected={idx === selectedIndex}
                    data-slash-index={idx}
                    className={`uo-slash-item ${idx === selectedIndex ? "is-selected" : ""}`}
                    onMouseEnter={() => setSelectedIndex(idx)}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      executeItem(item);
                    }}
                  >
                    <span className="uo-slash-icon">{item.icon}</span>
                    <span className="uo-slash-meta">
                      <span className="uo-slash-label">{item.label}</span>
                      <span className="uo-slash-desc">{item.description}</span>
                    </span>
                  </button>
                );
              })}
            </>
          )}
        </>
      )}
    </div>,
    document.body
  );
};
