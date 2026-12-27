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
  Eraser,
  FileCode,
  FileCode2,
  Heading2,
  Heading3,
  Highlighter,
  ImagePlus,
  Italic,
  Lightbulb,
  Link2,
  List,
  ListOrdered,
  ListTodo,
  Minus,
  Paintbrush,
  Pilcrow,
  Quote,
  Redo2,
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
import {
  applyFormatSnapshot,
  captureFormatSnapshot,
  type CapturedFormatSnapshot,
  type FormatPainterMode,
} from "./formatPainter";
import { useNotesI18n, type NotesMessageKey } from "../i18n";

export interface EditorToolbarProps {
  ctx?: HostContext;
  editor: Editor | null;
  noteId?: string;
  mode: "rich" | "markdown";
  readOnly?: boolean;
  layoutMode?: LayoutMode;
  findOpen?: boolean;
  findPopover?: React.ReactNode;
  onToggleFind: () => void;
  onRequestInsertImage: () => void;
  onInsertImageUrl: (url: string, alt?: string) => void;
  onFormatPainterChange?: (active: boolean) => void;
}

type PopoverKind =
  | "headings"
  | "moreText"
  | "textColor"
  | "highlight"
  | "lists"
  | "blocks"
  | "align"
  | "link"
  | "image"
  | "table";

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
  noteId,
  mode,
  readOnly = false,
  layoutMode = "desktop",
  findOpen = false,
  findPopover,
  onToggleFind,
  onRequestInsertImage,
  onInsertImageUrl,
  onFormatPainterChange,
}) => {
  const isMobile = layoutMode === "mobile";
  const mobileClass = isMobile ? " uo-editor-mobile" : "";
  const { locale, t } = useNotesI18n(ctx);
  // Tiptap v3 defaults shouldRerenderOnTransaction to false; subscribe locally
  // so active mark/node states update smoothly on selection and edits.
  const [, setTick] = useState(0);
  const [popover, setPopover] = useState<ActivePopover | null>(null);
  const [painterMode, setPainterMode] = useState<FormatPainterMode>("off");
  const [lastTextColor, setLastTextColor] = useState<string>("#DC2626");
  const [lastHighlightColor, setLastHighlightColor] = useState<string>("#FEF08A");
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
  const popoverOpenRef = useRef<boolean>(false);
  const painterModeRef = useRef<FormatPainterMode>("off");
  const painterSnapshotRef = useRef<CapturedFormatSnapshot | null>(null);
  const painterActivatedAtRef = useRef<number>(0);

  popoverOpenRef.current = popover !== null;

  const setPainterModeSynced = useCallback((next: FormatPainterMode) => {
    painterModeRef.current = next;
    setPainterMode(next);
  }, []);

  const exitFormatPainter = useCallback(() => {
    painterSnapshotRef.current = null;
    painterActivatedAtRef.current = 0;
    setPainterModeSynced("off");
  }, [setPainterModeSynced]);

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

  // Exit format painter automatically if mode !== "rich", readOnly, noteId, or editor changes/destroys
  useEffect(() => {
    exitFormatPainter();
    if (!editor || editor.isDestroyed) return;
    const handleDestroy = () => exitFormatPainter();
    editor.on("destroy", handleDestroy);
    return () => {
      editor.off("destroy", handleDestroy);
    };
  }, [editor, noteId, mode, readOnly, exitFormatPainter]);

  // Toggle .is-format-painting cursor/host state on .uo-tiptap-editor and notify parent
  const isFormatPainting = painterMode !== "off";
  useEffect(() => {
    onFormatPainterChange?.(isFormatPainting);
    return () => {
      if (isFormatPainting) {
        onFormatPainterChange?.(false);
      }
    };
  }, [isFormatPainting, onFormatPainterChange]);

  useEffect(() => {
    if (!editor || editor.isDestroyed || !isFormatPainting) return;
    let hostEl: Element | null = null;
    try {
      hostEl = editor.view.dom.closest(".uo-tiptap-editor");
    } catch {
      return;
    }
    if (!hostEl) return;
    hostEl.classList.add("is-format-painting");
    return () => {
      hostEl?.classList.remove("is-format-painting");
    };
  }, [editor, isFormatPainting]);

  // Apply format snapshot on mouseup (supporting drags starting/ending in paper margins) and cancel on Escape
  useEffect(() => {
    if (!editor || editor.isDestroyed || painterMode === "off") return;
    let dom: HTMLElement;
    try {
      dom = editor.view.dom;
    } catch {
      return;
    }
    const paperScope = (dom.closest(".uo-paper-scroll") as HTMLElement | null) ?? dom;
    let rafId: number | null = null;
    let startedInPaper = false;

    const handleMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      const target = e.target;
      if (
        target instanceof Element &&
        target.closest(
          'input, textarea, button, select, a, [contenteditable="false"]'
        )
      ) {
        startedInPaper = false;
        return;
      }
      startedInPaper = true;
    };

    const handleMouseUp = (e: MouseEvent) => {
      if (!startedInPaper || e.button !== 0) return;
      startedInPaper = false;
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      rafId = requestAnimationFrame(() => {
        rafId = null;
        const snapshot = painterSnapshotRef.current;
        if (
          !snapshot ||
          editor.isDestroyed ||
          !editor.isEditable ||
          !editor.isFocused
        ) {
          return;
        }
        applyFormatSnapshot(editor, snapshot);
        if (painterModeRef.current === "once") {
          exitFormatPainter();
        }
      });
    };

    const handleWindowBlur = () => {
      startedInPaper = false;
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        document.querySelector(
          '[data-shortcut-recording="true"], [aria-modal="true"]'
        )
      ) {
        return;
      }
      const preventedOutsideEditor =
        e.defaultPrevented && !(e.target instanceof Node && dom.contains(e.target));
      if (e.key === "Escape" && !preventedOutsideEditor && !popoverOpenRef.current) {
        e.preventDefault();
        e.stopPropagation();
        exitFormatPainter();
      }
    };

    paperScope.addEventListener("mousedown", handleMouseDown);
    window.addEventListener("mouseup", handleMouseUp);
    window.addEventListener("blur", handleWindowBlur);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      startedInPaper = false;
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
      paperScope.removeEventListener("mousedown", handleMouseDown);
      window.removeEventListener("mouseup", handleMouseUp);
      window.removeEventListener("blur", handleWindowBlur);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [editor, painterMode, exitFormatPainter]);

  const handleFormatPainterClick = useCallback(() => {
    if (!editor || editor.isDestroyed) return;
    setPopover(null);
    const current = painterModeRef.current;
    if (current === "off") {
      painterSnapshotRef.current = captureFormatSnapshot(editor);
      painterActivatedAtRef.current = Date.now();
      setPainterModeSynced("once");
      ctx?.ui.toast(t("toolbar.formatPainterActive"), "info");
    } else if (current === "once") {
      if (Date.now() - painterActivatedAtRef.current <= 350) {
        setPainterModeSynced("locked");
        ctx?.ui.toast(t("toolbar.formatPainterLocked"), "info");
      } else {
        exitFormatPainter();
      }
    } else {
      exitFormatPainter();
    }
  }, [ctx, editor, exitFormatPainter, setPainterModeSynced, t]);

  const handleFormatPainterDoubleClick = useCallback(() => {
    if (!editor || editor.isDestroyed) return;
    setPopover(null);
    if (painterModeRef.current === "locked") return;
    if (!painterSnapshotRef.current) {
      painterSnapshotRef.current = captureFormatSnapshot(editor);
    }
    painterActivatedAtRef.current = Date.now();
    setPainterModeSynced("locked");
    ctx?.ui.toast(t("toolbar.formatPainterLocked"), "info");
  }, [ctx, editor, setPainterModeSynced, t]);

  // Close popovers on outside click, Escape, or viewport resize
  useEffect(() => {
    if (!popover) return;

    const handleMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target)) return;
      const el = target instanceof Element ? target : target.parentElement;
      if (
        toolbarRef.current?.contains(target) &&
        el?.closest("[data-popover-trigger]")
      ) {
        return;
      }
      setPopover(null);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (
        document.querySelector(
          '[data-shortcut-recording="true"], [aria-modal="true"]'
        )
      ) {
        return;
      }
      const insideEditor =
        e.target instanceof Node &&
        Boolean(editor && !editor.isDestroyed && editor.view.dom.contains(e.target));
      const preventedOutsideEditor = e.defaultPrevented && !insideEditor;
      if (e.key === "Escape" && !preventedOutsideEditor) {
        e.preventDefault();
        e.stopPropagation();
        setPopover(null);
      }
    };

    const handleResize = () => setPopover(null);
    const viewSub = ctx?.events.on("host:active-view-changed", () => {
      setPopover(null);
    });

    document.addEventListener("mousedown", handleMouseDown);
    document.addEventListener("keydown", handleKeyDown);
    window.addEventListener("resize", handleResize);
    return () => {
      viewSub?.dispose();
      document.removeEventListener("mousedown", handleMouseDown);
      document.removeEventListener("keydown", handleKeyDown);
      window.removeEventListener("resize", handleResize);
    };
  }, [popover, editor, ctx]);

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

    if (popover.kind === "headings" && editor) {
      const isParagraph =
        editor.isActive("paragraph") && !editor.isActive("heading");
      const headingItems: Array<{
        level: 1 | 2 | 3 | 4;
        labelKey: NotesMessageKey;
        shortcut: string;
      }> = [
        { level: 1, labelKey: "toolbar.h1", shortcut: "#" },
        { level: 2, labelKey: "toolbar.h2", shortcut: "##" },
        { level: 3, labelKey: "toolbar.h3", shortcut: "###" },
        { level: 4, labelKey: "toolbar.h4", shortcut: "####" },
      ];
      content = (
        <div className="uo-popover-menu" style={{ width: 204 }}>
          <button
            type="button"
            className={`uo-popover-item ${isParagraph ? "is-active" : ""}`}
            onMouseDown={preventFocusLoss}
            onClick={() => {
              editor.chain().focus().setParagraph().run();
              setPopover(null);
            }}
          >
            <span className="uo-popover-item-icon">
              <Pilcrow className="w-3.5 h-3.5" />
            </span>
            <span className="flex-1 text-left text-[12.5px] leading-tight">
              {t("toolbar.body")}
            </span>
            <span className="uo-popover-shortcut">Ctrl+Alt+0</span>
            {isParagraph && <Check className="w-3.5 h-3.5 shrink-0" />}
          </button>
          <div className="uo-popover-divider my-1" />
          {headingItems.map((item) => {
            const isActive = editor.isActive("heading", { level: item.level });
            return (
              <button
                key={item.level}
                type="button"
                className={`uo-popover-item ${isActive ? "is-active" : ""}`}
                onMouseDown={preventFocusLoss}
                onClick={() => {
                  editor
                    .chain()
                    .focus()
                    .toggleHeading({ level: item.level })
                    .run();
                  setPopover(null);
                }}
              >
                <span
                  className="uo-popover-heading-preview flex-1 text-left"
                  data-level={item.level}
                >
                  {t(item.labelKey)}
                </span>
                <span className="uo-popover-shortcut">{item.shortcut}</span>
                {isActive && <Check className="w-3.5 h-3.5 shrink-0" />}
              </button>
            );
          })}
        </div>
      );
    } else if (popover.kind === "moreText" && editor) {
      const isCode = editor.isActive("code");
      const isSuperscript = editor.isActive("superscript");
      const isSubscript = editor.isActive("subscript");
      content = (
        <div className="uo-popover-menu" style={{ width: 192 }}>
          <button
            type="button"
            className={`uo-popover-item ${isCode ? "is-active" : ""}`}
            onMouseDown={preventFocusLoss}
            onClick={() => {
              editor.chain().focus().toggleCode().run();
              setPopover(null);
            }}
          >
            <span className="uo-popover-item-icon">
              <Code className="w-3.5 h-3.5" />
            </span>
            <span className="flex-1 text-left text-[12.5px]">
              {t("toolbar.inlineCode")}
            </span>
            {isCode && <Check className="w-3.5 h-3.5 shrink-0" />}
          </button>
          <button
            type="button"
            className={`uo-popover-item ${isSuperscript ? "is-active" : ""}`}
            onMouseDown={preventFocusLoss}
            onClick={() => {
              editor.chain().focus().toggleSuperscript().run();
              setPopover(null);
            }}
          >
            <span className="uo-popover-item-icon">
              <SuperscriptIcon className="w-3.5 h-3.5" />
            </span>
            <span className="flex-1 text-left text-[12.5px]">
              {t("toolbar.superscript")}
            </span>
            {isSuperscript && <Check className="w-3.5 h-3.5 shrink-0" />}
          </button>
          <button
            type="button"
            className={`uo-popover-item ${isSubscript ? "is-active" : ""}`}
            onMouseDown={preventFocusLoss}
            onClick={() => {
              editor.chain().focus().toggleSubscript().run();
              setPopover(null);
            }}
          >
            <span className="uo-popover-item-icon">
              <SubscriptIcon className="w-3.5 h-3.5" />
            </span>
            <span className="flex-1 text-left text-[12.5px]">
              {t("toolbar.subscript")}
            </span>
            {isSubscript && <Check className="w-3.5 h-3.5 shrink-0" />}
          </button>
        </div>
      );
    } else if (popover.kind === "lists" && editor) {
      const isBullet = editor.isActive("bulletList");
      const isOrdered = editor.isActive("orderedList");
      content = (
        <div className="uo-popover-menu" style={{ width: 184 }}>
          <button
            type="button"
            className={`uo-popover-item ${isBullet ? "is-active" : ""}`}
            onMouseDown={preventFocusLoss}
            onClick={() => {
              editor.chain().focus().toggleBulletList().run();
              setPopover(null);
            }}
          >
            <span className="uo-popover-item-icon">
              <List className="w-3.5 h-3.5" />
            </span>
            <span className="flex-1 text-left text-[12.5px]">
              {t("toolbar.bulletList")}
            </span>
            <span className="uo-popover-shortcut">-</span>
            {isBullet && <Check className="w-3.5 h-3.5 shrink-0" />}
          </button>
          <button
            type="button"
            className={`uo-popover-item ${isOrdered ? "is-active" : ""}`}
            onMouseDown={preventFocusLoss}
            onClick={() => {
              editor.chain().focus().toggleOrderedList().run();
              setPopover(null);
            }}
          >
            <span className="uo-popover-item-icon">
              <ListOrdered className="w-3.5 h-3.5" />
            </span>
            <span className="flex-1 text-left text-[12.5px]">
              {t("toolbar.orderedList")}
            </span>
            <span className="uo-popover-shortcut">1.</span>
            {isOrdered && <Check className="w-3.5 h-3.5 shrink-0" />}
          </button>
        </div>
      );
    } else if (popover.kind === "blocks" && editor) {
      const isBlockquote = editor.isActive("blockquote");
      const inCallout = editor.isActive("callout");
      content = (
        <div className="uo-popover-menu" style={{ width: 228 }}>
          <div className="uo-popover-title px-2 pt-1 pb-0.5">
            {t("toolbar.blocksMenu")}
          </div>
          <button
            type="button"
            className={`uo-popover-item ${isBlockquote ? "is-active" : ""}`}
            onMouseDown={preventFocusLoss}
            onClick={() => {
              editor.chain().focus().toggleBlockquote().run();
              setPopover(null);
            }}
          >
            <span className="uo-popover-item-icon">
              <Quote className="w-3.5 h-3.5" />
            </span>
            <span className="flex-1 text-left text-[12.5px]">
              {t("toolbar.blockquote")}
            </span>
            <span className="uo-popover-shortcut">&gt;</span>
            {isBlockquote && <Check className="w-3.5 h-3.5 shrink-0" />}
          </button>

          <div className="uo-popover-divider my-1" />
          <div className="uo-popover-title px-2 pt-0.5 pb-0.5">
            {t("toolbar.calloutGroupTitle")}
          </div>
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
            <button
              type="button"
              className="uo-popover-footer-btn mt-1"
              onMouseDown={preventFocusLoss}
              onClick={() => {
                editor.chain().focus().lift("callout").run();
                setPopover(null);
              }}
            >
              {t("toolbar.convertToParagraph")}
            </button>
          )}

          <div className="uo-popover-divider my-1" />
          <button
            type="button"
            className="uo-popover-item"
            onMouseDown={preventFocusLoss}
            onClick={() => {
              editor.chain().focus().setHorizontalRule().run();
              setPopover(null);
            }}
          >
            <span className="uo-popover-item-icon">
              <Minus className="w-3.5 h-3.5" />
            </span>
            <span className="flex-1 text-left text-[12.5px]">
              {t("toolbar.hr")}
            </span>
            <span className="uo-popover-shortcut">---</span>
          </button>
        </div>
      );
    } else if (popover.kind === "align" && editor) {
      const isCenter = editor.isActive({ textAlign: "center" });
      const isRight = editor.isActive({ textAlign: "right" });
      const isLeft =
        editor.isActive({ textAlign: "left" }) || (!isCenter && !isRight);
      const alignItems: Array<{
        value: "left" | "center" | "right";
        labelKey: NotesMessageKey;
        Icon: typeof AlignLeft;
        isActive: boolean;
      }> = [
        {
          value: "left",
          labelKey: "toolbar.alignLeft",
          Icon: AlignLeft,
          isActive: isLeft,
        },
        {
          value: "center",
          labelKey: "toolbar.alignCenter",
          Icon: AlignCenter,
          isActive: isCenter,
        },
        {
          value: "right",
          labelKey: "toolbar.alignRight",
          Icon: AlignRight,
          isActive: isRight,
        },
      ];
      content = (
        <div className="uo-popover-menu" style={{ width: 172 }}>
          {alignItems.map(({ value, labelKey, Icon, isActive }) => (
            <button
              key={value}
              type="button"
              className={`uo-popover-item ${isActive ? "is-active" : ""}`}
              onMouseDown={preventFocusLoss}
              onClick={() => {
                editor.chain().focus().setTextAlign(value).run();
                setPopover(null);
              }}
            >
              <span className="uo-popover-item-icon">
                <Icon className="w-3.5 h-3.5" />
              </span>
              <span className="flex-1 text-left text-[12.5px]">
                {t(labelKey)}
              </span>
              {isActive && <Check className="w-3.5 h-3.5 shrink-0" />}
            </button>
          ))}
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
                      setLastTextColor(item.value);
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
                    setLastHighlightColor(item.value);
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

    const maxPopoverHeight =
      typeof window !== "undefined"
        ? Math.max(160, window.innerHeight - popover.top - 8)
        : undefined;

    return createPortal(
      <div
        ref={popoverRef}
        className="uo-editor-popover"
        style={{
          top: popover.top,
          left: popover.left,
          maxHeight: maxPopoverHeight,
          overflowY: "auto",
        }}
      >
        {content}
      </div>,
      document.body
    );
  };

  // Compact floating pill bar for Markdown source mode
  if (mode === "markdown") {
    return (
      <div className={`uo-editor-ribbon-host${mobileClass}`}>
        <div
          ref={toolbarRef}
          className={`uo-editor-ribbon uo-editor-ribbon-floating is-compact-bar${mobileClass}`}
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
              aria-expanded={findOpen}
              onClick={onToggleFind}
            >
              <Search className="w-3.5 h-3.5" />
              <span className="hidden md:inline">{t("toolbar.findReplace")}</span>
            </button>
          </div>
          {findPopover}
        </div>
      </div>
    );
  }

  // Read-only rich preview bar
  if (!editor || readOnly) {
    return (
      <div className={`uo-editor-ribbon-host${mobileClass}`}>
        <div
          ref={toolbarRef}
          className={`uo-editor-ribbon uo-editor-ribbon-floating is-compact-bar${mobileClass}`}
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
              aria-expanded={findOpen}
              onClick={onToggleFind}
            >
              <Search className="w-3.5 h-3.5" />
              <span>{t("toolbar.find")}</span>
            </button>
          </div>
          {findPopover}
        </div>
      </div>
    );
  }

  return (
    <>
      <div className={`uo-editor-ribbon-host${mobileClass}`}>
        <div
          ref={toolbarRef}
          className={`uo-editor-ribbon uo-editor-ribbon-floating${mobileClass}`}
          role="toolbar"
          aria-label={t("toolbar.formatAria")}
        >
        <div
          className="uo-editor-ribbon-scroll"
          onClickCapture={(e) => {
            if (painterModeRef.current === "off") return;
            const target = e.target;
            if (
              target instanceof Element &&
              target.closest("button") &&
              !target.closest("[data-format-painter-trigger]")
            ) {
              exitFormatPainter();
            }
          }}
          onScroll={() => {
            if (popover) {
              setPopover(null);
            }
          }}
        >
          {/* Group 1: History & Format Tools */}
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
          <button
            type="button"
            data-format-painter-trigger="true"
            className={`uo-editor-tb-btn ${
              painterMode === "once"
                ? "is-active"
                : painterMode === "locked"
                  ? "is-locked"
                  : ""
            }`}
            title={t("toolbar.formatPainterTooltip")}
            aria-label={t("toolbar.formatPainter")}
            aria-pressed={painterMode !== "off"}
            onMouseDown={preventFocusLoss}
            onClick={handleFormatPainterClick}
            onDoubleClick={handleFormatPainterDoubleClick}
          >
            <Paintbrush className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            className="uo-editor-tb-btn"
            title={t("toolbar.clearFormatting")}
            aria-label={t("toolbar.clearFormatting")}
            onMouseDown={preventFocusLoss}
            onClick={() =>
              editor.chain().focus().unsetAllMarks().clearNodes().run()
            }
          >
            <Eraser className="w-3.5 h-3.5" />
          </button>

          <span className="uo-editor-toolbar-sep" aria-hidden="true" />

          {/* Group 2: Headings */}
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
            data-popover-trigger="headings"
            className={`uo-editor-tb-btn uo-editor-tb-color-btn ${
              popover?.kind === "headings" ||
              editor.isActive("heading", { level: 1 }) ||
              editor.isActive("heading", { level: 4 })
                ? "is-active"
                : ""
            }`}
            title={t("toolbar.moreHeadingsTooltip")}
            aria-label={t("toolbar.moreHeadings")}
            aria-expanded={popover?.kind === "headings"}
            onMouseDown={preventFocusLoss}
            onClick={(e) => togglePopover("headings", e.currentTarget, 204)}
          >
            <span className="uo-editor-tb-hn-glyph">
              H<span>n</span>
            </span>
            <ChevronDown className="uo-tb-caret w-2.5 h-2.5 opacity-65" />
          </button>

          <span className="uo-editor-toolbar-sep" aria-hidden="true" />

          {/* Group 3: Inline Marks */}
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
            data-popover-trigger="moreText"
            className={`uo-editor-tb-btn uo-editor-tb-color-btn ${
              popover?.kind === "moreText" ||
              editor.isActive("code") ||
              editor.isActive("superscript") ||
              editor.isActive("subscript")
                ? "is-active"
                : ""
            }`}
            title={t("toolbar.moreTextStylesTooltip")}
            aria-label={t("toolbar.moreTextStyles")}
            aria-expanded={popover?.kind === "moreText"}
            onMouseDown={preventFocusLoss}
            onClick={(e) => togglePopover("moreText", e.currentTarget, 192)}
          >
            <span className="uo-editor-tb-tmore-glyph">
              T<sup>2</sup>
            </span>
            <ChevronDown className="uo-tb-caret w-2.5 h-2.5 opacity-65" />
          </button>

          <span className="uo-editor-toolbar-sep" aria-hidden="true" />

          {/* Group 4: Split Text Color & Split Highlight */}
          <div
            className={`uo-editor-tb-split ${
              popover?.kind === "textColor" ? "is-open" : ""
            } ${activeTextColor ? "is-active" : ""}`}
          >
            <button
              type="button"
              className="uo-editor-tb-split-main"
              title={t("toolbar.applyLastTextColor")}
              aria-label={t("toolbar.applyLastTextColor")}
              onMouseDown={preventFocusLoss}
              onClick={() => {
                if (
                  activeTextColor?.toLowerCase() === lastTextColor.toLowerCase()
                ) {
                  editor.chain().focus().unsetColor().run();
                } else {
                  editor.chain().focus().setColor(lastTextColor).run();
                }
                setPopover(null);
              }}
            >
              <span className="uo-color-glyph">
                <span className="uo-color-letter">A</span>
                <span
                  className="uo-color-bar"
                  style={{ backgroundColor: lastTextColor }}
                />
              </span>
            </button>
            <button
              type="button"
              data-popover-trigger="textColor"
              className="uo-editor-tb-split-caret"
              title={t("toolbar.chooseTextColor")}
              aria-label={t("toolbar.chooseTextColor")}
              aria-expanded={popover?.kind === "textColor"}
              onMouseDown={preventFocusLoss}
              onClick={(e) =>
                togglePopover(
                  "textColor",
                  e.currentTarget.parentElement ?? e.currentTarget,
                  204
                )
              }
            >
              <ChevronDown className="uo-tb-caret w-2.5 h-2.5 opacity-65" />
            </button>
          </div>

          <div
            className={`uo-editor-tb-split ${
              popover?.kind === "highlight" ? "is-open" : ""
            } ${isHighlightActive ? "is-active" : ""}`}
          >
            <button
              type="button"
              className="uo-editor-tb-split-main"
              title={t("toolbar.applyLastHighlight")}
              aria-label={t("toolbar.applyLastHighlight")}
              onMouseDown={preventFocusLoss}
              onClick={() => {
                if (
                  isHighlightActive &&
                  activeHighlightColor?.toLowerCase() ===
                    lastHighlightColor.toLowerCase()
                ) {
                  editor.chain().focus().unsetHighlight().run();
                } else {
                  editor
                    .chain()
                    .focus()
                    .setHighlight({ color: lastHighlightColor })
                    .run();
                }
                setPopover(null);
              }}
            >
              <span className="uo-color-glyph">
                <Highlighter className="w-3.5 h-3.5" />
                <span
                  className="uo-color-bar"
                  style={{
                    backgroundColor: lastHighlightColor,
                  }}
                />
              </span>
            </button>
            <button
              type="button"
              data-popover-trigger="highlight"
              className="uo-editor-tb-split-caret"
              title={t("toolbar.chooseHighlight")}
              aria-label={t("toolbar.chooseHighlight")}
              aria-expanded={popover?.kind === "highlight"}
              onMouseDown={preventFocusLoss}
              onClick={(e) =>
                togglePopover(
                  "highlight",
                  e.currentTarget.parentElement ?? e.currentTarget,
                  196
                )
              }
            >
              <ChevronDown className="uo-tb-caret w-2.5 h-2.5 opacity-65" />
            </button>
          </div>

          <span className="uo-editor-toolbar-sep" aria-hidden="true" />

          {/* Group 5: Lists, Task, Quote & Blocks, Alignment */}
          <button
            type="button"
            data-popover-trigger="lists"
            className={`uo-editor-tb-btn uo-editor-tb-color-btn ${
              popover?.kind === "lists" ||
              editor.isActive("bulletList") ||
              editor.isActive("orderedList")
                ? "is-active"
                : ""
            }`}
            title={t("toolbar.listsMenuTooltip")}
            aria-label={t("toolbar.listsMenu")}
            aria-expanded={popover?.kind === "lists"}
            onMouseDown={preventFocusLoss}
            onClick={(e) => togglePopover("lists", e.currentTarget, 184)}
          >
            {editor.isActive("orderedList") ? (
              <ListOrdered className="w-3.5 h-3.5" />
            ) : (
              <List className="w-3.5 h-3.5" />
            )}
            <ChevronDown className="uo-tb-caret w-2.5 h-2.5 opacity-65" />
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
            data-popover-trigger="blocks"
            className={`uo-editor-tb-btn uo-editor-tb-color-btn ${
              popover?.kind === "blocks" ||
              editor.isActive("blockquote") ||
              editor.isActive("callout")
                ? "is-active"
                : ""
            }`}
            title={t("toolbar.blocksMenuTooltip")}
            aria-label={t("toolbar.blocksMenu")}
            aria-expanded={popover?.kind === "blocks"}
            onMouseDown={preventFocusLoss}
            onClick={(e) => togglePopover("blocks", e.currentTarget, 228)}
          >
            {editor.isActive("callout") ? (
              <Lightbulb className="w-3.5 h-3.5" />
            ) : (
              <Quote className="w-3.5 h-3.5" />
            )}
            <ChevronDown className="uo-tb-caret w-2.5 h-2.5 opacity-65" />
          </button>

          <button
            type="button"
            data-popover-trigger="align"
            className={`uo-editor-tb-btn uo-editor-tb-color-btn ${
              popover?.kind === "align" ||
              editor.isActive({ textAlign: "center" }) ||
              editor.isActive({ textAlign: "right" })
                ? "is-active"
                : ""
            }`}
            title={t("toolbar.alignMenuTooltip")}
            aria-label={t("toolbar.alignMenu")}
            aria-expanded={popover?.kind === "align"}
            onMouseDown={preventFocusLoss}
            onClick={(e) => togglePopover("align", e.currentTarget, 172)}
          >
            {editor.isActive({ textAlign: "center" }) ? (
              <AlignCenter className="w-3.5 h-3.5" />
            ) : editor.isActive({ textAlign: "right" }) ? (
              <AlignRight className="w-3.5 h-3.5" />
            ) : (
              <AlignLeft className="w-3.5 h-3.5" />
            )}
            <ChevronDown className="uo-tb-caret w-2.5 h-2.5 opacity-65" />
          </button>

          <span className="uo-editor-toolbar-sep" aria-hidden="true" />

          {/* Group 6: Direct Insert Controls */}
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
            data-popover-trigger="link"
            className={`uo-editor-tb-btn ${
              popover?.kind === "link" || editor.isActive("link") ? "is-active" : ""
            }`}
            title={t("toolbar.linkTitle")}
            aria-expanded={popover?.kind === "link"}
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
            aria-expanded={popover?.kind === "table"}
            onMouseDown={preventFocusLoss}
            onClick={(e) => {
              setTableHover(null);
              togglePopover("table", e.currentTarget, 236);
            }}
          >
            <Table2 className="w-3.5 h-3.5" />
            <ChevronDown className="uo-tb-caret w-2.5 h-2.5 opacity-65" />
          </button>
          <button
            type="button"
            data-popover-trigger="image"
            className={`uo-editor-tb-btn ${popover?.kind === "image" ? "is-active" : ""}`}
            title={t("toolbar.insertImage")}
            aria-expanded={popover?.kind === "image"}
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
            aria-expanded={findOpen}
            onMouseDown={preventFocusLoss}
            onClick={onToggleFind}
          >
            <Search className="w-3.5 h-3.5" />
          </button>
        </div>
        {findPopover}
        </div>
      </div>

      {renderPopover()}
    </>
  );
};
