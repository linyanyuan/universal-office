import React, { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Editor } from "@tiptap/core";
import type { HostContext, LayoutMode } from "@uoffice/plugin-sdk";
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  ChevronDown,
  Code,
  FileCode,
  FileCode2,
  Heading1,
  Heading2,
  Heading3,
  Heading4,
  Highlighter,
  ImagePlus,
  Italic,
  Lightbulb,
  Link2,
  List,
  ListOrdered,
  ListTodo,
  Minus,
  Pilcrow,
  Quote,
  Redo2,
  RemoveFormatting,
  Search,
  Strikethrough,
  Subscript as SubscriptIcon,
  Superscript as SuperscriptIcon,
  Table2,
  Underline as UnderlineIcon,
  Undo2,
  Unlink,
  Upload,
} from "lucide-react";
import {
  CALLOUT_VARIANT_ORDER,
  getCalloutVariantMeta,
  normalizeCalloutVariant,
} from "./CalloutExtension";
import { useNotesI18n, type NotesMessageKey } from "../i18n";

export interface EditorToolbarProps {
  ctx?: HostContext;
  editor: Editor | null;
  mode: "rich" | "markdown";
  readOnly?: boolean;
  layoutMode?: LayoutMode;
  findOpen?: boolean;
  onToggleFind: () => void;
  onRequestInsertImage: () => void;
  onInsertImageUrl: (url: string, alt?: string) => void;
}

type PopoverKind = "callout" | "textColor" | "highlight" | "link" | "image" | "table";

interface ActivePopover {
  kind: PopoverKind;
  top: number;
  left: number;
}

const TEXT_COLORS: Array<{ labelKey: NotesMessageKey; value: string | null; swatch: string }> = [
  { labelKey: "toolbar.color.default", value: null, swatch: "#18181B" },
  { labelKey: "toolbar.color.blue", value: "#2563EB", swatch: "#2563EB" },
  { labelKey: "toolbar.color.red", value: "#DC2626", swatch: "#DC2626" },
  { labelKey: "toolbar.color.green", value: "#12883E", swatch: "#12883E" },
  { labelKey: "toolbar.color.amber", value: "#B36205", swatch: "#B36205" },
  { labelKey: "toolbar.color.violet", value: "#7C3AED", swatch: "#7C3AED" },
  { labelKey: "toolbar.color.cyan", value: "#0891B2", swatch: "#0891B2" },
  { labelKey: "toolbar.color.slate", value: "#64748B", swatch: "#64748B" },
];

const HIGHLIGHT_COLORS: Array<{ labelKey: NotesMessageKey; value: string }> = [
  { labelKey: "toolbar.highlight.yellow", value: "#FEF08A" },
  { labelKey: "toolbar.highlight.green", value: "#BBF7D0" },
  { labelKey: "toolbar.highlight.blue", value: "#BFDBFE" },
  { labelKey: "toolbar.highlight.pink", value: "#FBCFE8" },
  { labelKey: "toolbar.highlight.purple", value: "#DDD6FE" },
  { labelKey: "toolbar.highlight.orange", value: "#FED7AA" },
];

function normalizeUrl(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (/^(https?:\/\/|mailto:|tel:|data:image\/|\/|#)/i.test(trimmed)) {
    return trimmed;
  }
  return `https://${trimmed}`;
}

export const EditorToolbar: React.FC<EditorToolbarProps> = ({
  ctx,
  editor,
  mode,
  readOnly = false,
  layoutMode = "desktop",
  findOpen = false,
  onToggleFind,
  onRequestInsertImage,
  onInsertImageUrl,
}) => {
  const isMobile = layoutMode === "mobile";
  const mobileClass = isMobile ? " uo-editor-mobile" : "";
  const { locale, t } = useNotesI18n(ctx);
  // Tiptap v3 defaults shouldRerenderOnTransaction to false; subscribe locally
  // so active mark/node states update smoothly on selection and edits.
  const [, setTick] = useState(0);
  const [popover, setPopover] = useState<ActivePopover | null>(null);
  const [linkUrl, setLinkUrl] = useState("");
  const [imageUrl, setImageUrl] = useState("");
  const [tableHover, setTableHover] = useState<{ rows: number; cols: number } | null>(
    null
  );
  const [customRows, setCustomRows] = useState("4");
  const [customCols, setCustomCols] = useState("4");

  const popoverRef = useRef<HTMLDivElement | null>(null);
  const toolbarRef = useRef<HTMLDivElement | null>(null);
  const linkInputRef = useRef<HTMLInputElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!editor) return;
    const handleUpdate = () => setTick((n) => (n + 1) % 100000);
    editor.on("transaction", handleUpdate);
    return () => {
      editor.off("transaction", handleUpdate);
    };
  }, [editor]);

  // Close popovers when switching mode or readOnly
  useEffect(() => {
    setPopover(null);
  }, [mode, readOnly]);

  // Close popovers on outside click, Escape, or viewport resize
  useEffect(() => {
    if (!popover) return;

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (popoverRef.current?.contains(target)) return;
      if (
        toolbarRef.current?.contains(target) &&
        (target as HTMLElement).closest?.("[data-popover-trigger]")
      ) {
        return;
      }
      setPopover(null);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setPopover(null);
      }
    };

    const handleResize = () => setPopover(null);

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleResize);
    return () => {
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleResize);
    };
  }, [popover]);

  useEffect(() => {
    if (popover?.kind === "link") {
      requestAnimationFrame(() => {
        linkInputRef.current?.focus();
        linkInputRef.current?.select();
      });
    } else if (popover?.kind === "image") {
      requestAnimationFrame(() => {
        imageInputRef.current?.focus();
      });
    } else if (popover?.kind !== "table") {
      setTableHover(null);
    }
  }, [popover]);

  const togglePopover = useCallback(
    (
      kind: PopoverKind,
      anchorEl: HTMLElement,
      popoverWidth: number,
      alignRight = false
    ) => {
      setPopover((prev) => {
        if (prev?.kind === kind) return null;
        const rect = anchorEl.getBoundingClientRect();
        const top = Math.min(rect.bottom + 6, window.innerHeight - 60);
        const rawLeft = alignRight ? rect.right - popoverWidth : rect.left;
        const left = Math.max(
          8,
          Math.min(rawLeft, window.innerWidth - popoverWidth - 8)
        );
        return { kind, top, left };
      });
    },
    []
  );

  const preventFocusLoss = (e: React.MouseEvent) => {
    e.preventDefault();
  };

  const activeCalloutVariant = editor?.isActive("callout")
    ? normalizeCalloutVariant(editor.getAttributes("callout").variant)
    : null;

  const activeTextColor =
    (editor?.getAttributes("textStyle").color as string | undefined) || null;
  const activeHighlightColor =
    (editor?.getAttributes("highlight").color as string | undefined) || null;
  const isHighlightActive = Boolean(editor?.isActive("highlight"));

  const handleOpenLinkPopover = (btn: HTMLElement) => {
    if (!editor) return;
    const currentHref =
      (editor.getAttributes("link").href as string | undefined) || "";
    setLinkUrl(currentHref);
    togglePopover("link", btn, 286);
  };

  const handleApplyLink = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editor) return;
    const normalized = normalizeUrl(linkUrl);
    if (!normalized) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
    } else if (editor.state.selection.empty && !editor.isActive("link")) {
      editor
        .chain()
        .focus()
        .insertContent({
          type: "text",
          text: normalized,
          marks: [{ type: "link", attrs: { href: normalized } }],
        })
        .run();
    } else {
      editor
        .chain()
        .focus()
        .extendMarkRange("link")
        .setLink({ href: normalized })
        .run();
    }
    setPopover(null);
  };

  const handleApplyImageUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const normalized = normalizeUrl(imageUrl);
    if (!normalized) return;
    onInsertImageUrl(normalized);
    setImageUrl("");
    setPopover(null);
  };

  const handleInsertTableWithSize = (rows: number, cols: number) => {
    if (!editor) return;
    const safeRows = Math.max(1, Math.min(20, Math.round(rows) || 3));
    const safeCols = Math.max(1, Math.min(12, Math.round(cols) || 3));
    editor
      .chain()
      .focus()
      .insertTable({ rows: safeRows, cols: safeCols, withHeaderRow: true })
      .run();
    setTableHover(null);
    setPopover(null);
  };

  const handleApplyCustomTable = (e: React.FormEvent) => {
    e.preventDefault();
    const rows = Number.parseInt(customRows, 10);
    const cols = Number.parseInt(customCols, 10);
    handleInsertTableWithSize(
      Number.isFinite(rows) ? rows : 4,
      Number.isFinite(cols) ? cols : 4
    );
  };

  const renderPopover = () => {
    if (!popover || typeof document === "undefined") return null;

    let content: React.ReactNode = null;

    if (popover.kind === "callout" && editor) {
      const inCallout = editor.isActive("callout");
      content = (
        <div className="uo-popover-menu" style={{ width: 224 }}>
          <div className="uo-popover-title px-2 pt-1 pb-0.5">{t("toolbar.insertCallout")}</div>
          {CALLOUT_VARIANT_ORDER.map((variant) => {
            const item = getCalloutVariantMeta(variant, locale);
            const Icon = item.icon;
            const isActive = inCallout && activeCalloutVariant === variant;
            return (
              <button
                key={variant}
                type="button"
                className={`uo-popover-item uo-callout-popover-item ${
                  isActive ? "is-active" : ""
                }`}
                onMouseDown={preventFocusLoss}
                onClick={() => {
                  editor.chain().focus().insertCallout(variant).run();
                  setPopover(null);
                }}
              >
                <span
                  className="uo-callout-popover-icon"
                  data-variant={variant}
                >
                  <Icon className="w-3.5 h-3.5" />
                </span>
                <span className="flex flex-col min-w-0 flex-1 text-left">
                  <span className="text-[12.5px] font-medium leading-tight">
                    {item.menuLabel}
                  </span>
                  <span className="text-[11px] opacity-65 leading-tight mt-0.5">
                    {item.description}
                  </span>
                </span>
                {isActive && <Check className="w-3.5 h-3.5 shrink-0" />}
              </button>
            );
          })}
          {inCallout && (
            <>
              <div className="uo-popover-divider my-1" />
              <button
                type="button"
                className="uo-popover-footer-btn"
                onMouseDown={preventFocusLoss}
                onClick={() => {
                  editor.chain().focus().lift("callout").run();
                  setPopover(null);
                }}
              >
                {t("toolbar.convertToParagraph")}
              </button>
            </>
          )}
        </div>
      );
    } else if (popover.kind === "textColor" && editor) {
      content = (
        <div className="uo-popover-panel" style={{ width: 204 }}>
          <div className="uo-popover-title">{t("toolbar.textColor")}</div>
          <div className="uo-swatch-grid">
            {TEXT_COLORS.map((item) => {
              const label = t(item.labelKey);
              const isSelected =
                item.value === null
                  ? !activeTextColor
                  : activeTextColor?.toLowerCase() === item.value.toLowerCase();
              return (
                <button
                  key={item.labelKey}
                  type="button"
                  title={label}
                  className={`uo-color-swatch ${isSelected ? "is-selected" : ""}`}
                  onMouseDown={preventFocusLoss}
                  onClick={() => {
                    if (item.value === null) {
                      editor.chain().focus().unsetColor().run();
                    } else {
                      editor.chain().focus().setColor(item.value).run();
                    }
                    setPopover(null);
                  }}
                >
                  <span
                    className="uo-color-swatch-dot"
                    style={{ backgroundColor: item.swatch }}
                  />
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="uo-popover-footer-btn"
            onMouseDown={preventFocusLoss}
            onClick={() => {
              editor.chain().focus().unsetColor().run();
              setPopover(null);
            }}
          >
            {t("toolbar.resetColor")}
          </button>
        </div>
      );
    } else if (popover.kind === "highlight" && editor) {
      content = (
        <div className="uo-popover-panel" style={{ width: 196 }}>
          <div className="uo-popover-title">{t("toolbar.highlightBg")}</div>
          <div className="uo-swatch-grid uo-swatch-grid-6">
            {HIGHLIGHT_COLORS.map((item) => {
              const label = t(item.labelKey);
              const isSelected =
                isHighlightActive &&
                activeHighlightColor?.toLowerCase() === item.value.toLowerCase();
              return (
                <button
                  key={item.value}
                  type="button"
                  title={label}
                  className={`uo-color-swatch ${isSelected ? "is-selected" : ""}`}
                  onMouseDown={preventFocusLoss}
                  onClick={() => {
                    if (isSelected) {
                      editor.chain().focus().unsetHighlight().run();
                    } else {
                      editor
                        .chain()
                        .focus()
                        .setHighlight({ color: item.value })
                        .run();
                    }
                    setPopover(null);
                  }}
                >
                  <span
                    className="uo-color-swatch-dot is-highlight"
                    style={{ backgroundColor: item.value }}
                  />
                </button>
              );
            })}
          </div>
          <button
            type="button"
            className="uo-popover-footer-btn"
            onMouseDown={preventFocusLoss}
            onClick={() => {
              editor.chain().focus().unsetHighlight().run();
              setPopover(null);
            }}
          >
            {t("toolbar.clearHighlight")}
          </button>
        </div>
      );
    } else if (popover.kind === "link" && editor) {
      const hasLink = editor.isActive("link");
      content = (
        <form
          className="uo-popover-panel"
          style={{ width: 286 }}
          onSubmit={handleApplyLink}
        >
          <div className="uo-popover-title">{t("toolbar.linkTitle")}</div>
          <div className="uo-popover-input-row">
            <input
              ref={linkInputRef}
              type="text"
              className="uo-popover-input"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="https://example.com"
            />
            <button type="submit" className="uo-popover-primary-btn">
              {t("common.apply")}
            </button>
          </div>
          {hasLink && (
            <button
              type="button"
              className="uo-popover-footer-btn is-danger"
              onClick={() => {
                editor.chain().focus().extendMarkRange("link").unsetLink().run();
                setPopover(null);
              }}
            >
              <Unlink className="w-3.5 h-3.5" />
              <span>{t("toolbar.removeLink")}</span>
            </button>
          )}
        </form>
      );
    } else if (popover.kind === "image" && editor) {
      content = (
        <div className="uo-popover-panel" style={{ width: 280 }}>
          <div className="uo-popover-title">{t("toolbar.insertImage")}</div>
          <button
            type="button"
            className="uo-popover-upload-btn"
            onClick={() => {
              setPopover(null);
              onRequestInsertImage();
            }}
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{t("toolbar.uploadLocalImage")}</span>
          </button>
          <div className="uo-popover-divider" />
          <form onSubmit={handleApplyImageUrl} className="flex flex-col gap-1.5">
            <label className="uo-popover-sublabel">{t("toolbar.pasteImageUrl")}</label>
            <div className="uo-popover-input-row">
              <input
                ref={imageInputRef}
                type="text"
                className="uo-popover-input"
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="https://.../image.png"
              />
              <button
                type="submit"
                className="uo-popover-primary-btn"
                disabled={!imageUrl.trim()}
              >
                {t("common.insert")}
              </button>
            </div>
          </form>
        </div>
      );
    } else if (popover.kind === "table" && editor) {
      content = (
        <div className="uo-popover-panel uo-table-grid-picker" style={{ width: 236 }}>
          <div className="flex items-center justify-between gap-2">
            <span className="uo-popover-title">
              {tableHover
                ? t("toolbar.tableHoverTitle", {
                    rows: tableHover.rows,
                    cols: tableHover.cols,
                  })
                : t("toolbar.selectTableSize")}
            </span>
            <span className="text-[11px] text-[var(--uo-text-muted)]">
              {t("toolbar.withHeader")}
            </span>
          </div>

          <div
            className="uo-table-grid"
            onMouseLeave={() => setTableHover(null)}
            role="grid"
            aria-label={t("toolbar.tableGridAria")}
          >
            {Array.from({ length: 8 }, (_, rIdx) => {
              const r = rIdx + 1;
              return Array.from({ length: 8 }, (_, cIdx) => {
                const c = cIdx + 1;
                const isSelected = Boolean(
                  tableHover && r <= tableHover.rows && c <= tableHover.cols
                );
                return (
                  <button
                    key={`${r}-${c}`}
                    type="button"
                    className={`uo-table-grid-cell ${isSelected ? "is-selected" : ""}`}
                    title={t("toolbar.tableCellTitle", { rows: r, cols: c })}
                    aria-label={t("toolbar.tableCellAria", { rows: r, cols: c })}
                    onMouseDown={preventFocusLoss}
                    onMouseEnter={() => setTableHover({ rows: r, cols: c })}
                    onClick={() => handleInsertTableWithSize(r, c)}
                  />
                );
              });
            })}
          </div>

          <div className="uo-popover-divider" />

          <form onSubmit={handleApplyCustomTable} className="uo-table-custom-row">
            <label className="uo-table-dim-field">
              <span>{t("toolbar.rows")}</span>
              <input
                type="number"
                min={1}
                max={20}
                value={customRows}
                onChange={(e) => setCustomRows(e.target.value)}
                className="uo-table-dim-input"
                aria-label={t("toolbar.rowsAria")}
              />
            </label>
            <span className="text-[11px] text-[var(--uo-text-muted)]">×</span>
            <label className="uo-table-dim-field">
              <span>{t("toolbar.cols")}</span>
              <input
                type="number"
                min={1}
                max={12}
                value={customCols}
                onChange={(e) => setCustomCols(e.target.value)}
                className="uo-table-dim-input"
                aria-label={t("toolbar.colsAria")}
              />
            </label>
            <button type="submit" className="uo-popover-primary-btn">
              {t("common.insert")}
            </button>
          </form>
        </div>
      );
    }

    if (!content) return null;

    return createPortal(
      <div
        ref={popoverRef}
        className="uo-editor-popover"
        style={{ top: popover.top, left: popover.left }}
      >
        {content}
      </div>,
      document.body
    );
  };

  // Compact docked bar for Markdown source mode
  if (mode === "markdown") {
    return (
      <>
        <div
          ref={toolbarRef}
          className={`uo-editor-ribbon${mobileClass} bg-light-surface-container-low dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant`}
          role="toolbar"
          aria-label={t("toolbar.mdSourceAria")}
        >
          <div className="uo-editor-ribbon-hint">
            <FileCode className="w-3.5 h-3.5 shrink-0 opacity-75" />
            <span className="font-medium">{t("toolbar.mdSourceMode")}</span>
            <span className="hidden sm:inline opacity-65">
              {t("toolbar.mdSourceHint")}
            </span>
          </div>

          <div className="uo-editor-ribbon-right">
            <button
              type="button"
              className={`uo-editor-tb-btn uo-editor-tb-label-btn ${findOpen ? "is-active" : ""}`}
              title={t("toolbar.findReplaceTooltip")}
              onClick={onToggleFind}
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden md:inline">{t("toolbar.findReplace")}</span>
            </button>
          </div>
        </div>
      </>
    );
  }

  // Read-only rich preview bar
  if (!editor || readOnly) {
    return (
      <div
        ref={toolbarRef}
        className={`uo-editor-ribbon${mobileClass} bg-light-surface-container-low dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant`}
        role="toolbar"
        aria-label={t("toolbar.readOnlyAria")}
      >
        <div className="uo-editor-ribbon-hint">
          <span>{t("toolbar.readOnlyMode")}</span>
        </div>
        <div className="uo-editor-ribbon-right">
          <button
            type="button"
            className={`uo-editor-tb-btn uo-editor-tb-label-btn ${findOpen ? "is-active" : ""}`}
            title={t("toolbar.findInNoteTooltip")}
            onClick={onToggleFind}
          >
            <Search className="w-3.5 h-3.5" />
            <span>{t("toolbar.find")}</span>
          </button>
        </div>
      </div>
    );
  }

  return (
    <>
      <div
        ref={toolbarRef}
        className={`uo-editor-ribbon${mobileClass} bg-light-surface-container-low dark:bg-dark-surface-container-low border-b border-light-outline-variant dark:border-dark-outline-variant`}
        role="toolbar"
        aria-label={t("toolbar.formatAria")}
      >
        <div
          className="uo-editor-ribbon-scroll"
          onScroll={() => {
            if (popover) {
              setPopover(null);
            }
          }}
        >
          {/* Undo / Redo */}
          <button
            type="button"
            className="uo-editor-tb-btn"
            title={t("toolbar.undo")}
            disabled={!editor.can().chain().focus().undo().run()}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().undo().run()}
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className="uo-editor-tb-btn"
            title={t("toolbar.redo")}
            disabled={!editor.can().chain().focus().redo().run()}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().redo().run()}
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>

          <span className="uo-editor-toolbar-sep" aria-hidden="true" />

          {/* Direct First-Class Heading & Body Controls */}
          <button
            type="button"
            className={`uo-editor-tb-btn uo-editor-tb-heading-btn ${
              editor.isActive("heading", { level: 1 }) ? "is-active" : ""
            }`}
            title={t("toolbar.h1Tooltip")}
            aria-label={t("toolbar.h1")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
          >
            <Heading1 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className={`uo-editor-tb-btn uo-editor-tb-heading-btn ${
              editor.isActive("heading", { level: 2 }) ? "is-active" : ""
            }`}
            title={t("toolbar.h2Tooltip")}
            aria-label={t("toolbar.h2")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
          >
            <Heading2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className={`uo-editor-tb-btn uo-editor-tb-heading-btn ${
              editor.isActive("heading", { level: 3 }) ? "is-active" : ""
            }`}
            title={t("toolbar.h3Tooltip")}
            aria-label={t("toolbar.h3")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
          >
            <Heading3 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className={`uo-editor-tb-btn uo-editor-tb-heading-btn ${
              editor.isActive("heading", { level: 4 }) ? "is-active" : ""
            }`}
            title={t("toolbar.h4Tooltip")}
            aria-label={t("toolbar.h4")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().toggleHeading({ level: 4 }).run()}
          >
            <Heading4 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className={`uo-editor-tb-btn uo-editor-tb-body-btn ${
              editor.isActive("paragraph") && !editor.isActive("heading")
                ? "is-active"
                : ""
            }`}
            title={t("toolbar.bodyTooltip")}
            aria-label={t("toolbar.body")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().setParagraph().run()}
          >
            <Pilcrow className="w-3 h-3 opacity-80" />
            <span>{t("toolbar.body")}</span>
          </button>

          <span className="uo-editor-toolbar-sep" aria-hidden="true" />

          {/* Inline Marks */}
          <button
            type="button"
            className={`uo-editor-tb-btn ${editor.isActive("bold") ? "is-active" : ""}`}
            title={t("toolbar.bold")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().toggleBold().run()}
          >
            <Bold className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className={`uo-editor-tb-btn ${editor.isActive("italic") ? "is-active" : ""}`}
            title={t("toolbar.italic")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().toggleItalic().run()}
          >
            <Italic className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className={`uo-editor-tb-btn ${editor.isActive("underline") ? "is-active" : ""}`}
            title={t("toolbar.underline")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().toggleUnderline().run()}
          >
            <UnderlineIcon className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className={`uo-editor-tb-btn ${editor.isActive("strike") ? "is-active" : ""}`}
            title={t("toolbar.strike")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().toggleStrike().run()}
          >
            <Strikethrough className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className={`uo-editor-tb-btn ${editor.isActive("code") ? "is-active" : ""}`}
            title={t("toolbar.inlineCode")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().toggleCode().run()}
          >
            <Code className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className={`uo-editor-tb-btn ${editor.isActive("superscript") ? "is-active" : ""}`}
            title={t("toolbar.superscript")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().toggleSuperscript().run()}
          >
            <SuperscriptIcon className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className={`uo-editor-tb-btn ${editor.isActive("subscript") ? "is-active" : ""}`}
            title={t("toolbar.subscript")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().toggleSubscript().run()}
          >
            <SubscriptIcon className="w-3.5 h-3.5" />
          </button>

          <span className="uo-editor-toolbar-sep" aria-hidden="true" />

          {/* Text Color Picker */}
          <button
            type="button"
            data-popover-trigger="textColor"
            className={`uo-editor-tb-btn uo-editor-tb-color-btn ${
              popover?.kind === "textColor" || activeTextColor ? "is-active" : ""
            }`}
            title={t("toolbar.textColor")}
            onMouseDown={preventFocusLoss}
            onClick={(e) => togglePopover("textColor", e.currentTarget, 204)}
          >
            <span className="uo-color-glyph">
              <span className="uo-color-letter">A</span>
              <span
                className="uo-color-bar"
                style={{ backgroundColor: activeTextColor ?? "currentColor" }}
              />
            </span>
            <ChevronDown className="w-2.5 h-2.5 opacity-65" />
          </button>

          {/* Highlight Color Picker */}
          <button
            type="button"
            data-popover-trigger="highlight"
            className={`uo-editor-tb-btn uo-editor-tb-color-btn ${
              popover?.kind === "highlight" || isHighlightActive ? "is-active" : ""
            }`}
            title={t("toolbar.highlight")}
            onMouseDown={preventFocusLoss}
            onClick={(e) => togglePopover("highlight", e.currentTarget, 196)}
          >
            <span className="uo-color-glyph">
              <Highlighter className="w-3.5 h-3.5" />
              <span
                className="uo-color-bar"
                style={{
                  backgroundColor: isHighlightActive
                    ? activeHighlightColor ?? "#FEF08A"
                    : "transparent",
                }}
              />
            </span>
            <ChevronDown className="w-2.5 h-2.5 opacity-65" />
          </button>

          {/* Clear Formatting */}
          <button
            type="button"
            className="uo-editor-tb-btn"
            title={t("toolbar.clearFormatting")}
            onMouseDown={preventFocusLoss}
            onClick={() =>
              editor.chain().focus().unsetAllMarks().clearNodes().run()
            }
          >
            <RemoveFormatting className="w-3.5 h-3.5" />
          </button>

          <span className="uo-editor-toolbar-sep" aria-hidden="true" />

          {/* Alignment */}
          <button
            type="button"
            className={`uo-editor-tb-btn ${
              editor.isActive({ textAlign: "left" }) ? "is-active" : ""
            }`}
            title={t("toolbar.alignLeft")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().setTextAlign("left").run()}
          >
            <AlignLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className={`uo-editor-tb-btn ${
              editor.isActive({ textAlign: "center" }) ? "is-active" : ""
            }`}
            title={t("toolbar.alignCenter")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().setTextAlign("center").run()}
          >
            <AlignCenter className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className={`uo-editor-tb-btn ${
              editor.isActive({ textAlign: "right" }) ? "is-active" : ""
            }`}
            title={t("toolbar.alignRight")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().setTextAlign("right").run()}
          >
            <AlignRight className="w-3.5 h-3.5" />
          </button>

          <span className="uo-editor-toolbar-sep" aria-hidden="true" />

          {/* Lists & Blocks */}
          <button
            type="button"
            className={`uo-editor-tb-btn ${editor.isActive("bulletList") ? "is-active" : ""}`}
            title={t("toolbar.bulletList")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().toggleBulletList().run()}
          >
            <List className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className={`uo-editor-tb-btn ${editor.isActive("orderedList") ? "is-active" : ""}`}
            title={t("toolbar.orderedList")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().toggleOrderedList().run()}
          >
            <ListOrdered className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className={`uo-editor-tb-btn ${editor.isActive("taskList") ? "is-active" : ""}`}
            title={t("toolbar.taskList")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().toggleTaskList().run()}
          >
            <ListTodo className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className={`uo-editor-tb-btn ${editor.isActive("blockquote") ? "is-active" : ""}`}
            title={t("toolbar.blockquote")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().toggleBlockquote().run()}
          >
            <Quote className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            data-popover-trigger="callout"
            className={`uo-editor-tb-btn uo-editor-tb-color-btn ${
              popover?.kind === "callout" || editor.isActive("callout")
                ? "is-active"
                : ""
            }`}
            title={t("toolbar.insertCalloutTooltip")}
            aria-label={t("toolbar.insertCallout")}
            onMouseDown={preventFocusLoss}
            onClick={(e) => togglePopover("callout", e.currentTarget, 224)}
          >
            <Lightbulb className="w-3.5 h-3.5" />
            <ChevronDown className="w-2.5 h-2.5 opacity-65" />
          </button>
          <button
            type="button"
            className={`uo-editor-tb-btn ${editor.isActive("codeBlock") ? "is-active" : ""}`}
            title={t("toolbar.codeBlock")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().toggleCodeBlock().run()}
          >
            <FileCode2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className="uo-editor-tb-btn"
            title={t("toolbar.hr")}
            onMouseDown={preventFocusLoss}
            onClick={() => editor.chain().focus().setHorizontalRule().run()}
          >
            <Minus className="w-3.5 h-3.5" />
          </button>

          <span className="uo-editor-toolbar-sep" aria-hidden="true" />

          {/* Insert: Link / Table / Image */}
          <button
            type="button"
            data-popover-trigger="link"
            className={`uo-editor-tb-btn ${
              popover?.kind === "link" || editor.isActive("link") ? "is-active" : ""
            }`}
            title={t("toolbar.linkTitle")}
            onMouseDown={preventFocusLoss}
            onClick={(e) => handleOpenLinkPopover(e.currentTarget)}
          >
            <Link2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            data-popover-trigger="table"
            className={`uo-editor-tb-btn uo-editor-tb-color-btn ${
              popover?.kind === "table" || editor.isActive("table") ? "is-active" : ""
            }`}
            title={t("toolbar.insertTableTooltip")}
            aria-label={t("toolbar.insertTable")}
            onMouseDown={preventFocusLoss}
            onClick={(e) => {
              setTableHover(null);
              togglePopover("table", e.currentTarget, 236);
            }}
          >
            <Table2 className="w-3.5 h-3.5" />
            <ChevronDown className="w-2.5 h-2.5 opacity-65" />
          </button>
          <button
            type="button"
            data-popover-trigger="image"
            className={`uo-editor-tb-btn ${popover?.kind === "image" ? "is-active" : ""}`}
            title={t("toolbar.insertImage")}
            onMouseDown={preventFocusLoss}
            onClick={(e) => {
              setImageUrl("");
              togglePopover("image", e.currentTarget, 280);
            }}
          >
            <ImagePlus className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Right Utility Actions (Pinned, never scrolled out of view) */}
        <div className="uo-editor-ribbon-right">
          <button
            type="button"
            className={`uo-editor-tb-btn ${findOpen ? "is-active" : ""}`}
            title={t("toolbar.findReplaceTooltip")}
            aria-label={t("toolbar.findReplace")}
            onMouseDown={preventFocusLoss}
            onClick={onToggleFind}
          >
            <Search className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {renderPopover()}
    </>
  );
};
