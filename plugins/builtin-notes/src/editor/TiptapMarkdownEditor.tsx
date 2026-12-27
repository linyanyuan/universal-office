import React, {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
} from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Color } from "@tiptap/extension-text-style";
import TextAlign from "@tiptap/extension-text-align";
import { TaskItem, TaskList } from "@tiptap/extension-list";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import Image from "@tiptap/extension-image";
import { Placeholder } from "@tiptap/extensions";
import { Markdown } from "@tiptap/markdown";
import { generateHTML, type Editor, type JSONContent } from "@tiptap/core";
import {
  MarkdownHeading,
  MarkdownHighlight,
  MarkdownParagraph,
  MarkdownSubscript,
  MarkdownSuperscript,
  MarkdownTextStyle,
} from "./markdownFormatExtensions";
import type {
  HostContext,
  InlineAiImageInput,
  InlineAiTableSelection,
  LayoutMode,
} from "@uoffice/plugin-sdk";
import {
  Bold,
  ChevronDown,
  Code,
  FileCode2,
  Heading1,
  Heading2,
  Heading3,
  ImagePlus,
  Italic,
  List,
  ListTodo,
  Quote,
  Redo2,
  Strikethrough,
  Table2,
  Undo2,
} from "lucide-react";
import { CalloutExtension } from "./CalloutExtension";
import { EnhancedCodeBlock } from "./CodeBlockView";
import { EditorToolbar } from "./EditorToolbar";
import { FindReplaceBar } from "./FindReplaceBar";
import { ImageBubbleBar, type ImageAiPayload } from "./ImageBubbleBar";
import { readAndOptimizeImageFile } from "./imageOptimize";
import {
  InlineAiPopover,
  extractErrorMessage,
  stripOuterMarkdownFence,
  type AnchorRect,
} from "./InlineAiPopover";
import { LinkBubbleBar } from "./LinkBubbleBar";
import { SearchHighlightExtension } from "./searchHighlightExtension";
import {
  SelectionBubbleBar,
  type SelectionAiPayload,
} from "./SelectionBubbleBar";
import { SlashMenu } from "./SlashMenu";
import {
  serializeTableNodeToMarkdown,
  type TableSelectionDetails,
} from "./tableActions";
import { TableFloatingControls } from "./TableFloatingControls";
import {
  isEditorDomVisible,
  isPointOnScrollbar,
  isValidViewportRect,
} from "./floatingVisibility";
import { nt, useNotesI18n } from "../i18n";
import "./editorStyles.css";

export interface TiptapMarkdownEditorHandle {
  focusStart: () => void;
  focusPreserveScroll: () => void;
  blurEditor: () => void;
  scrollToTop: () => void;
  scrollToHeading: (index: number) => void;
  openFindBar: (options?: { focusReplace?: boolean; toggle?: boolean }) => void;
  getHtml: () => string;
}

export interface TiptapMarkdownEditorProps {
  ctx?: HostContext;
  noteId: string;
  docTitle?: string;
  value: string;
  mode: "rich" | "markdown";
  onChange: (markdown: string) => void;
  onAskAi: (
    selectedText: string,
    instruction?: string,
    generatedText?: string
  ) => void;
  onRunAiInstruction?: (instruction: string) => void;
  onActiveHeadingChange?: (index: number | null) => void;
  readOnly?: boolean;
  pageWidth?: "standard" | "wide";
  layoutMode?: LayoutMode;
  focusMode?: boolean;
  onToggleFocusMode?: () => void;
  mobileEditing?: boolean;
  onEnterMobileEdit?: () => void;
  onDoneEditing?: () => void;
  /** Rendered inside the scrollable paper canvas directly above the editor body (Title + Tags) */
  documentHeader?: React.ReactNode;
  /** Optional banner rendered at the very top above the docked toolbar (e.g. Trashed banner) */
  topBanner?: React.ReactNode;
}

interface InlineAiSession {
  sessionKey: number;
  kind: "text" | "table" | "image";
  anchorRect: AnchorRect;
  content?: string;
  image?: InlineAiImageInput;
  tableSelection?: InlineAiTableSelection;
  initialInstruction?: string;
  from?: number;
  to?: number;
  nodePos?: number;
  insertAfterPos: number;
}

interface NativeFileDragPayload {
  kind: "enter" | "over" | "leave" | "drop";
  paths: string[];
  x: number;
  y: number;
}

const IMAGE_FILE_EXT_RE = /\.(png|jpe?g|gif|webp|bmp|svg|avif|ico)$/i;

function isImageFilePath(filePath: string): boolean {
  return IMAGE_FILE_EXT_RE.test(filePath.trim());
}

function isNativeFileDragPayload(raw: unknown): raw is NativeFileDragPayload {
  if (!raw || typeof raw !== "object") return false;
  const rec = raw as Record<string, unknown>;
  return (
    (rec.kind === "enter" ||
      rec.kind === "over" ||
      rec.kind === "leave" ||
      rec.kind === "drop") &&
    Array.isArray(rec.paths) &&
    typeof rec.x === "number" &&
    typeof rec.y === "number"
  );
}

function parseMarkdownNodes(editor: Editor, markdown: string): JSONContent[] | null {
  try {
    const parsed = editor.markdown?.parse(markdown);
    if (parsed && Array.isArray(parsed.content) && parsed.content.length > 0) {
      return parsed.content;
    }
  } catch {
    // Fallback handled by caller
  }
  return null;
}

function insertMarkdownBelowPos(
  editor: Editor,
  rawPos: number,
  rawMarkdown: string
): void {
  const cleaned = stripOuterMarkdownFence(rawMarkdown).trim();
  if (!cleaned || editor.isDestroyed) return;
  const safePos = Math.max(0, Math.min(rawPos, editor.state.doc.content.size));
  const nodes = parseMarkdownNodes(editor, cleaned);
  if (nodes) {
    editor.chain().focus().insertContentAt(safePos, nodes).run();
    return;
  }
  editor
    .chain()
    .focus()
    .insertContentAt(safePos, cleaned, { contentType: "markdown" })
    .run();
}

function replaceTextRangeWithMarkdown(
  editor: Editor,
  from: number,
  to: number,
  rawMarkdown: string
): void {
  const cleaned = stripOuterMarkdownFence(rawMarkdown).trim();
  if (!cleaned || editor.isDestroyed) return;
  const maxPos = editor.state.doc.content.size;
  const safeFrom = Math.max(0, Math.min(from, maxPos));
  const safeTo = Math.max(safeFrom, Math.min(to, maxPos));

  const nodes = parseMarkdownNodes(editor, cleaned);
  if (nodes) {
    const $from = editor.state.doc.resolve(safeFrom);
    const $to = editor.state.doc.resolve(safeTo);
    if (
      nodes.length === 1 &&
      nodes[0].type === "paragraph" &&
      $from.sameParent($to) &&
      Array.isArray(nodes[0].content) &&
      nodes[0].content.length > 0
    ) {
      editor
        .chain()
        .focus()
        .insertContentAt({ from: safeFrom, to: safeTo }, nodes[0].content)
        .run();
      return;
    }
    editor
      .chain()
      .focus()
      .insertContentAt({ from: safeFrom, to: safeTo }, nodes)
      .run();
    return;
  }

  editor
    .chain()
    .focus()
    .insertContentAt({ from: safeFrom, to: safeTo }, cleaned, {
      contentType: "markdown",
    })
    .run();
}

function replaceTableRangeWithMarkdown(
  editor: Editor,
  from: number,
  to: number,
  rawMarkdown: string
): void {
  const cleaned = stripOuterMarkdownFence(rawMarkdown).trim();
  if (!cleaned || editor.isDestroyed) return;
  const maxPos = editor.state.doc.content.size;
  const safeFrom = Math.max(0, Math.min(from, maxPos));
  const safeTo = Math.max(safeFrom, Math.min(to, maxPos));

  const nodes = parseMarkdownNodes(editor, cleaned);
  if (nodes) {
    editor
      .chain()
      .focus()
      .insertContentAt({ from: safeFrom, to: safeTo }, nodes)
      .run();
    return;
  }

  editor
    .chain()
    .focus()
    .insertContentAt({ from: safeFrom, to: safeTo }, cleaned, {
      contentType: "markdown",
    })
    .run();
}

export const TiptapMarkdownEditor = forwardRef<
  TiptapMarkdownEditorHandle,
  TiptapMarkdownEditorProps
>(function TiptapMarkdownEditor(
  {
    ctx,
    noteId,
    docTitle,
    value,
    mode,
    onChange,
    onAskAi,
    onRunAiInstruction,
    onActiveHeadingChange,
    readOnly = false,
    pageWidth = "standard",
    layoutMode = "desktop",
    mobileEditing = false,
    onEnterMobileEdit,
    onDoneEditing,
    documentHeader,
    topBanner,
  },
  ref
) {
  const isMobile = layoutMode === "mobile";
  const effectiveReadOnly = readOnly || (isMobile && !mobileEditing);
  const { locale, t } = useNotesI18n(ctx);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const paperContainerRef = useRef<HTMLDivElement | null>(null);
  const paperScrollRef = useRef<HTMLDivElement | null>(null);
  const tapStartRef = useRef<{ x: number; y: number } | null>(null);
  const editorRef = useRef<Editor | null>(null);

  // Sync & anti-loop tracking refs
  const lastEmittedMdRef = useRef<string>(value);
  const prevNoteIdRef = useRef<string>(noteId);
  const prevModeRef = useRef<"rich" | "markdown">(mode);
  const isApplyingExternalRef = useRef<boolean>(false);

  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const readOnlyRef = useRef(effectiveReadOnly);
  readOnlyRef.current = effectiveReadOnly;

  const modeRef = useRef(mode);
  modeRef.current = mode;

  const lastNativeDragHasImagesRef = useRef(false);
  const html5DragDepthRef = useRef(0);
  const aiSessionCounterRef = useRef(0);

  const shellRef = useRef<HTMLDivElement | null>(null);
  const currentFindQueryRef = useRef("");

  const [findOpen, setFindOpen] = useState(false);
  const [findReplaceExpanded, setFindReplaceExpanded] = useState(false);
  const [findFocusTrigger, setFindFocusTrigger] = useState(0);
  const [findFocusReplaceTrigger, setFindFocusReplaceTrigger] = useState(0);
  const [findInitialQuery, setFindInitialQuery] = useState<string | undefined>(
    undefined
  );
  const [docRevision, setDocRevision] = useState(0);
  const [inlineAiSession, setInlineAiSession] = useState<InlineAiSession | null>(
    null
  );
  const inlineAiSessionRef = useRef<InlineAiSession | null>(null);
  inlineAiSessionRef.current = inlineAiSession;
  const [isDraggingImage, setIsDraggingImage] = useState(false);
  const [isFormatPainting, setIsFormatPainting] = useState(false);
  const [isHostVisible, setIsHostVisible] = useState(true);
  const [, setMobileBarTick] = useState(0);
  const marginPointerDownRef = useRef<{ x: number; y: number } | null>(null);
  const onActiveHeadingChangeRef = useRef(onActiveHeadingChange);
  onActiveHeadingChangeRef.current = onActiveHeadingChange;
  const lastActiveHeadingRef = useRef<number | null>(null);
  const externalSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (externalSyncTimerRef.current !== null) {
        clearTimeout(externalSyncTimerRef.current);
        externalSyncTimerRef.current = null;
      }
    };
  }, []);

  const insertImageFiles = useCallback(
    async (files: File[], dropPos?: number) => {
      const currentEditor = editorRef.current;
      if (!currentEditor || currentEditor.isDestroyed || readOnlyRef.current) return;

      const imageFiles = files.filter((f) => f.type.startsWith("image/"));
      if (imageFiles.length === 0) return;

      for (let i = 0; i < imageFiles.length; i += 1) {
        const file = imageFiles[i];
        try {
          const res = await readAndOptimizeImageFile(file);
          if (currentEditor.isDestroyed) return;
          const chain = currentEditor.chain().focus();
          if (i === 0 && typeof dropPos === "number") {
            chain.setTextSelection(dropPos);
          }
          chain
            .setImage({
              src: res.dataUrl,
              alt: file.name || "image",
            })
            .run();
          if (res.optimized) {
            ctx?.ui.toast(
              nt("toast.imageOptimized", {
                before: res.beforeLabel,
                after: res.afterLabel,
              }),
              "success"
            );
          }
        } catch {
          // Ignore unreadable image files gracefully
        }
      }
    },
    [ctx]
  );

  const handleInsertImageUrl = useCallback((url: string, alt?: string) => {
    const currentEditor = editorRef.current;
    if (!currentEditor || currentEditor.isDestroyed || readOnlyRef.current) return;
    const trimmed = url.trim();
    if (!trimmed) return;
    currentEditor
      .chain()
      .focus()
      .setImage({
        src: trimmed,
        alt: alt || "image",
      })
      .run();
  }, []);

  const extensions = useMemo(
    () => [
      // StarterKit v3 already bundles Underline and Link — do NOT register duplicate Underline.
      // Disable built-in codeBlock, paragraph, and heading so our Markdown-roundtrip extensions own them cleanly.
      StarterKit.configure({
        codeBlock: false,
        paragraph: false,
        heading: false,
        link: {
          openOnClick: false,
          autolink: true,
          linkOnPaste: true,
          HTMLAttributes: {
            rel: "noopener noreferrer nofollow",
            target: "_blank",
          },
        },
      }),
      MarkdownParagraph,
      MarkdownHeading.configure({
        levels: [1, 2, 3, 4],
      }),
      EnhancedCodeBlock.configure({
        enableTabIndentation: true,
        tabSize: 2,
      }),
      CalloutExtension,
      MarkdownTextStyle,
      Color,
      MarkdownHighlight.configure({
        multicolor: true,
      }),
      TextAlign.configure({
        types: ["heading", "paragraph"],
      }),
      MarkdownSubscript,
      MarkdownSuperscript,
      TaskList,
      TaskItem.configure({
        nested: true,
      }),
      Table.configure({
        resizable: false,
      }),
      TableRow,
      TableHeader,
      TableCell,
      Image.configure({
        allowBase64: true,
      }),
      Placeholder.configure({
        placeholder: ({ editor: ed, node }) => {
          if (ed.isEmpty) {
            return nt("editor.placeholder.body");
          }
          if (node.type.name === "heading") {
            return nt("editor.placeholder.heading");
          }
          return "";
        },
        showOnlyCurrent: true,
      }),
      Markdown.configure({
        indentation: {
          style: "space",
          size: 2,
        },
        markedOptions: {
          gfm: true,
          breaks: false,
        },
      }),
      SearchHighlightExtension,
    ],
    []
  );

  const editor = useEditor({
    extensions,
    content: value || "",
    contentType: "markdown",
    editable: !effectiveReadOnly,
    editorProps: {
      handleClick: (_view, _pos, event) => {
        if (!(event.ctrlKey || event.metaKey)) return false;
        const target = event.target as HTMLElement | null;
        const linkEl = target?.closest("a[href]") as HTMLAnchorElement | null;
        if (!linkEl) return false;
        const href = linkEl.getAttribute("href")?.trim();
        if (!href) return false;
        event.preventDefault();
        window.open(href, "_blank", "noopener,noreferrer");
        return true;
      },
      handlePaste: (_view, event) => {
        if (readOnlyRef.current) return false;
        const clipboard = event.clipboardData;
        if (!clipboard) return false;

        const files: File[] = [];
        if (clipboard.files && clipboard.files.length > 0) {
          for (let i = 0; i < clipboard.files.length; i += 1) {
            const f = clipboard.files[i];
            if (f && f.type.startsWith("image/")) {
              files.push(f);
            }
          }
        } else if (clipboard.items) {
          for (let i = 0; i < clipboard.items.length; i += 1) {
            const item = clipboard.items[i];
            if (item && item.kind === "file" && item.type.startsWith("image/")) {
              const f = item.getAsFile();
              if (f) files.push(f);
            }
          }
        }

        if (files.length === 0) return false;
        event.preventDefault();
        void insertImageFiles(files);
        return true;
      },
      handleDrop: (view, event, _slice, moved) => {
        if (moved || readOnlyRef.current) return false;
        const dt = event.dataTransfer;
        if (!dt || !dt.files || dt.files.length === 0) return false;

        const files = Array.from(dt.files).filter((f) => f.type.startsWith("image/"));
        if (files.length === 0) return false;

        event.preventDefault();
        const coords = view.posAtCoords({
          left: event.clientX,
          top: event.clientY,
        });
        void insertImageFiles(files, coords?.pos);
        return true;
      },
    },
    onUpdate: ({ editor: ed }) => {
      if (isApplyingExternalRef.current) return;
      const rawMd = ed.getMarkdown();
      // Normalize accidental 3+ blank lines outside fenced code blocks
      let inFence = false;
      const lines = rawMd.replace(/\r\n/g, "\n").split("\n");
      const out: string[] = [];
      let emptyRun = 0;
      for (const line of lines) {
        const trimmed = line.trim();
        if (trimmed.startsWith("```") || trimmed.startsWith("~~~")) {
          inFence = !inFence;
          emptyRun = 0;
          out.push(line);
          continue;
        }
        if (!inFence && trimmed === "") {
          emptyRun += 1;
          if (emptyRun <= 1) out.push("");
        } else {
          emptyRun = 0;
          out.push(line);
        }
      }
      const md = out.join("\n").replace(/\n+$/, "");
      lastEmittedMdRef.current = md;
      onChangeRef.current(md);
    },
  });

  editorRef.current = editor;

  // Refresh ProseMirror placeholder decorations immediately when locale switches
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    editor.view.dispatch(editor.state.tr.setMeta("addToHistory", false));
  }, [editor, locale]);

  // Close inline AI popover and drag overlay when switching notes, mode, or readOnly
  useEffect(() => {
    setInlineAiSession(null);
    setIsDraggingImage(false);
    html5DragDepthRef.current = 0;
  }, [noteId, mode, effectiveReadOnly]);

  // Track whether this keep-alive Notes tab is genuinely visible in the host viewport.
  // Prevents document.body portals (SelectionBubbleBar, InlineAiPopover, Table/Image/Link/Slash)
  // from leaking onto other extension apps or teleporting to (0, 0) when display:none is applied.
  useEffect(() => {
    const el = paperContainerRef.current;

    const syncVisibility = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") {
        setIsHostVisible(false);
        return;
      }
      if (!el || !el.isConnected) {
        setIsHostVisible(false);
        return;
      }
      if (el.closest('[data-tab-inactive="true"]')) {
        setIsHostVisible(false);
        return;
      }
      const rect = el.getBoundingClientRect();
      const visible = rect.width > 0 && rect.height > 0;
      setIsHostVisible(visible);
    };

    syncVisibility();

    let ro: ResizeObserver | null = null;
    if (el && typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(() => {
        syncVisibility();
      });
      ro.observe(el);
    }

    const handleDocVisibility = () => {
      syncVisibility();
    };
    document.addEventListener("visibilitychange", handleDocVisibility);

    let rafId: number | null = null;
    const viewSub = ctx?.events.on("host:active-view-changed", () => {
      syncVisibility();
      if (rafId !== null) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(() => {
        rafId = null;
        syncVisibility();
      });
    });

    return () => {
      if (rafId !== null) cancelAnimationFrame(rafId);
      ro?.disconnect();
      document.removeEventListener("visibilitychange", handleDocVisibility);
      viewSub?.dispose();
    };
  }, [ctx]);

  useEffect(() => {
    if (!isHostVisible) {
      setIsDraggingImage(false);
      html5DragDepthRef.current = 0;
    }
  }, [isHostVisible]);

  // Keep mobile bottom formatting bar active states synced on ProseMirror transactions
  useEffect(() => {
    if (!isMobile || !mobileEditing || !editor || editor.isDestroyed) return;
    const handleTxn = () => setMobileBarTick((n) => (n + 1) % 100000);
    editor.on("transaction", handleTxn);
    return () => {
      editor.off("transaction", handleTxn);
    };
  }, [isMobile, mobileEditing, editor]);

  // Subscribe to native OS file drag-and-drop events from Tauri host
  useEffect(() => {
    if (!ctx) return;
    const sub = ctx.events.on("host:native-file-drag", (rawPayload) => {
      if (!isNativeFileDragPayload(rawPayload)) return;
      if (readOnlyRef.current || modeRef.current !== "rich") {
        setIsDraggingImage(false);
        return;
      }

      const { kind, paths, x, y } = rawPayload;
      if (kind === "leave") {
        lastNativeDragHasImagesRef.current = false;
        setIsDraggingImage(false);
        return;
      }

      const container = paperContainerRef.current;
      const rect = container?.getBoundingClientRect();
      const isInside = Boolean(
        rect &&
          x >= rect.left &&
          x <= rect.right &&
          y >= rect.top &&
          y <= rect.bottom
      );

      if (kind === "enter" || kind === "over") {
        if (paths.length > 0) {
          lastNativeDragHasImagesRef.current = paths.some(isImageFilePath);
        } else if (kind === "enter") {
          lastNativeDragHasImagesRef.current = true;
        }
        setIsDraggingImage(isInside && lastNativeDragHasImagesRef.current);
        return;
      }

      if (kind === "drop") {
        lastNativeDragHasImagesRef.current = false;
        setIsDraggingImage(false);
        if (!isInside || paths.length === 0) return;

        const imagePaths = paths.filter(isImageFilePath);
        if (imagePaths.length === 0) return;

        const currentEditor = editorRef.current;
        if (!currentEditor || currentEditor.isDestroyed) return;

        const dropPos = currentEditor.view.posAtCoords({ left: x, top: y })?.pos;

        void (async () => {
          let insertedCount = 0;
          for (let i = 0; i < imagePaths.length; i += 1) {
            const imgPath = imagePaths[i];
            try {
              const res = await ctx.files.readDroppedImage?.(imgPath);
              if (!res?.dataUrl || currentEditor.isDestroyed) continue;
              const chain = currentEditor.chain().focus();
              if (i === 0 && typeof dropPos === "number") {
                chain.setTextSelection(dropPos);
              }
              chain
                .setImage({
                  src: res.dataUrl,
                  alt: res.name || "image",
                })
                .run();
              insertedCount += 1;
            } catch (err) {
              ctx.ui.toast(
                nt("toast.dropImageFailed", { error: extractErrorMessage(err) }),
                "error"
              );
            }
          }
          if (insertedCount > 0) {
            ctx.ui.toast(
              insertedCount > 1
                ? nt("toast.insertedImages", { count: insertedCount })
                : nt("toast.insertedImage"),
              "success"
            );
          }
        })();
      }
    });

    return () => {
      sub.dispose();
    };
  }, [ctx]);

  const handleOpenSelectionAi = useCallback(
    (payload: SelectionAiPayload) => {
      if (!editor || editor.isDestroyed || readOnlyRef.current) return;
      const safeTo = Math.min(payload.to, editor.state.doc.content.size);
      const $to = editor.state.doc.resolve(safeTo);
      const insertAfterPos =
        $to.depth >= 1 ? $to.after(1) : editor.state.doc.content.size;
      aiSessionCounterRef.current += 1;
      setInlineAiSession({
        sessionKey: aiSessionCounterRef.current,
        kind: "text",
        anchorRect: payload.anchorRect,
        content: payload.text,
        initialInstruction: payload.instruction,
        from: payload.from,
        to: payload.to,
        insertAfterPos,
      });
    },
    [editor]
  );

  const handleAskTableAi = useCallback(
    (anchorRect: AnchorRect, details: TableSelectionDetails) => {
      if (!editor || editor.isDestroyed || readOnlyRef.current) return;
      const tableMd = serializeTableNodeToMarkdown(details.table.node);
      if (!tableMd) return;

      aiSessionCounterRef.current += 1;
      setInlineAiSession({
        sessionKey: aiSessionCounterRef.current,
        kind: "table",
        anchorRect,
        content: tableMd,
        tableSelection: details.aiSelection,
        from: details.table.from,
        to: details.table.to,
        insertAfterPos: details.table.to,
      });
    },
    [editor]
  );

  const handleOpenImageAi = useCallback(
    (payload: ImageAiPayload) => {
      if (!editor || editor.isDestroyed || readOnlyRef.current) return;
      const rawAfter = Math.min(
        payload.pos + payload.nodeSize,
        editor.state.doc.content.size
      );
      const $pos = editor.state.doc.resolve(
        Math.min(payload.pos, editor.state.doc.content.size)
      );
      const insertAfterPos = $pos.depth >= 1 ? $pos.after(1) : rawAfter;

      aiSessionCounterRef.current += 1;
      setInlineAiSession({
        sessionKey: aiSessionCounterRef.current,
        kind: "image",
        anchorRect: payload.anchorRect,
        image: {
          dataUrl: payload.src,
          mimeType: payload.mimeType,
          alt: payload.alt,
        },
        initialInstruction: payload.instruction,
        nodePos: payload.pos,
        insertAfterPos,
      });
    },
    [editor]
  );

  const getLiveInlineAiAnchorRect = useCallback((): AnchorRect | null => {
    if (!inlineAiSession || !editor || !isEditorDomVisible(editor)) {
      return null;
    }

    if (
      inlineAiSession.kind === "text" &&
      typeof inlineAiSession.from === "number" &&
      typeof inlineAiSession.to === "number"
    ) {
      try {
        const maxPos = editor.state.doc.content.size;
        const safeFrom = Math.max(0, Math.min(inlineAiSession.from, maxPos));
        const safeTo = Math.max(safeFrom, Math.min(inlineAiSession.to, maxPos));
        const start = editor.view.coordsAtPos(safeFrom);
        const end = editor.view.coordsAtPos(safeTo);
        const rect: AnchorRect = {
          top: Math.min(start.top, end.top),
          bottom: Math.max(start.bottom, end.bottom),
          left: Math.min(start.left, end.left),
          right: Math.max(start.right, end.right),
        };
        if (isValidViewportRect(rect)) return rect;
      } catch {
        // Fall through to cached anchorRect
      }
      return null;
    }

    if (
      inlineAiSession.kind === "table" &&
      typeof inlineAiSession.from === "number"
    ) {
      try {
        const dom = editor.view.nodeDOM(inlineAiSession.from);
        if (dom instanceof HTMLElement) {
          const tableEl = dom.tagName === "TABLE" ? dom : dom.querySelector("table") ?? dom;
          const r = tableEl.getBoundingClientRect();
          const rect: AnchorRect = {
            top: r.top,
            bottom: r.bottom,
            left: r.left,
            right: r.right,
          };
          if (isValidViewportRect(rect)) return rect;
        }
      } catch {
        // Fall through to cached anchorRect
      }
    }

    if (
      inlineAiSession.kind === "image" &&
      typeof inlineAiSession.nodePos === "number"
    ) {
      try {
        const dom = editor.view.nodeDOM(inlineAiSession.nodePos);
        if (dom instanceof HTMLElement) {
          const imgEl = dom.tagName === "IMG" ? dom : dom.querySelector("img") ?? dom;
          const r = imgEl.getBoundingClientRect();
          const rect: AnchorRect = {
            top: r.top,
            bottom: r.bottom,
            left: r.left,
            right: r.right,
          };
          if (isValidViewportRect(rect)) return rect;
        }
      } catch {
        // Fall through to cached anchorRect
      }
    }

    return null;
  }, [editor, inlineAiSession]);

  const handleInlineAiReplace = useCallback(
    (resultText: string) => {
      if (!editor || editor.isDestroyed || !inlineAiSession) return;
      if (
        inlineAiSession.kind === "table" &&
        typeof inlineAiSession.from === "number" &&
        typeof inlineAiSession.to === "number"
      ) {
        replaceTableRangeWithMarkdown(
          editor,
          inlineAiSession.from,
          inlineAiSession.to,
          resultText
        );
        return;
      }
      if (
        inlineAiSession.kind === "text" &&
        typeof inlineAiSession.from === "number" &&
        typeof inlineAiSession.to === "number"
      ) {
        replaceTextRangeWithMarkdown(
          editor,
          inlineAiSession.from,
          inlineAiSession.to,
          resultText
        );
      }
    },
    [editor, inlineAiSession]
  );

  const handleInlineAiInsertBelow = useCallback(
    (resultText: string) => {
      if (!editor || editor.isDestroyed || !inlineAiSession) return;
      insertMarkdownBelowPos(editor, inlineAiSession.insertAfterPos, resultText);
    },
    [editor, inlineAiSession]
  );

  const handleInlineAiSendToSidebar = useCallback(
    (instructionText: string, generatedText?: string) => {
      if (!inlineAiSession) return;
      const cleanInstruction = instructionText.trim();
      const cleanGenerated = generatedText?.trim() || undefined;
      if (inlineAiSession.kind === "image") {
        onAskAi("", cleanInstruction || undefined, cleanGenerated);
        return;
      }
      const source = inlineAiSession.content || "";
      if (source || cleanInstruction || cleanGenerated) {
        onAskAi(source, cleanInstruction || undefined, cleanGenerated);
      } else {
        ctx?.ui.openAiSidebar(undefined, { autoSend: false });
      }
    },
    [ctx, inlineAiSession, onAskAi]
  );

  const hasDraggedImageFiles = (dt: DataTransfer | null): boolean => {
    if (!dt) return false;
    if (!Array.from(dt.types || []).includes("Files")) return false;
    if (dt.items && dt.items.length > 0) {
      return Array.from(dt.items).some(
        (item) =>
          item.kind === "file" && (!item.type || item.type.startsWith("image/"))
      );
    }
    return true;
  };

  const handleCanvasDragEnter = (e: React.DragEvent<HTMLDivElement>) => {
    if (effectiveReadOnly || mode !== "rich") return;
    if (!hasDraggedImageFiles(e.dataTransfer)) return;
    e.preventDefault();
    html5DragDepthRef.current += 1;
    setIsDraggingImage(true);
  };

  const handleCanvasDragOver = (e: React.DragEvent<HTMLDivElement>) => {
    if (effectiveReadOnly || mode !== "rich") return;
    if (!hasDraggedImageFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = "copy";
    if (!isDraggingImage) {
      setIsDraggingImage(true);
    }
  };

  const handleCanvasDragLeave = (e: React.DragEvent<HTMLDivElement>) => {
    if (effectiveReadOnly || mode !== "rich") return;
    if (html5DragDepthRef.current > 0) {
      html5DragDepthRef.current -= 1;
    }
    if (html5DragDepthRef.current <= 0) {
      html5DragDepthRef.current = 0;
      const related = e.relatedTarget as Node | null;
      if (!related || !paperContainerRef.current?.contains(related)) {
        setIsDraggingImage(false);
      }
    }
  };

  const handleCanvasDrop = (e: React.DragEvent<HTMLDivElement>) => {
    html5DragDepthRef.current = 0;
    setIsDraggingImage(false);
    if (e.defaultPrevented || effectiveReadOnly || mode !== "rich") return;
    const files = e.dataTransfer?.files
      ? Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith("image/"))
      : [];
    if (files.length === 0) return;
    e.preventDefault();
    const dropPos = editorRef.current?.view.posAtCoords({
      left: e.clientX,
      top: e.clientY,
    })?.pos;
    void insertImageFiles(files, dropPos);
  };

  // Keep editable state aligned with effectiveReadOnly (zero remount / zero markdown sync loop)
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (editor.isEditable !== !effectiveReadOnly) {
      editor.setEditable(!effectiveReadOnly, false);
    }
  }, [editor, effectiveReadOnly]);

  const applyMarkdownToEditor = useCallback(
    (ed: Editor, markdown: string, options?: { preserveSelection?: boolean }) => {
      const prevFrom = options?.preserveSelection ? ed.state.selection.from : null;
      const prevTo = options?.preserveSelection ? ed.state.selection.to : null;
      isApplyingExternalRef.current = true;
      try {
        if (!markdown.trim()) {
          ed.commands.setContent("", { emitUpdate: false });
        } else {
          ed.commands.setContent(markdown, {
            contentType: "markdown",
            emitUpdate: false,
          });
        }
        if (prevFrom !== null && prevTo !== null && !ed.isDestroyed) {
          const docSize = ed.state.doc.content.size;
          const clampedFrom = Math.max(0, Math.min(prevFrom, docSize));
          const clampedTo = Math.max(clampedFrom, Math.min(prevTo, docSize));
          try {
            ed.commands.setTextSelection({ from: clampedFrom, to: clampedTo });
          } catch {
            // Ignore selection clamp errors when document structure changes sharply
          }
        }
      } finally {
        isApplyingExternalRef.current = false;
        setDocRevision((n) => (n + 1) % 100000);
      }
    },
    []
  );

  // Synchronize note switches, external value updates (AI / ledger sync / split pane),
  // and mode switches (markdown -> rich) without triggering redundant onChange.
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;

    const noteChanged = noteId !== prevNoteIdRef.current;
    const switchedToRich = mode === "rich" && prevModeRef.current !== "rich";

    prevNoteIdRef.current = noteId;
    prevModeRef.current = mode;

    if (noteChanged) {
      if (externalSyncTimerRef.current !== null) {
        clearTimeout(externalSyncTimerRef.current);
        externalSyncTimerRef.current = null;
      }
      lastEmittedMdRef.current = value;
      applyMarkdownToEditor(editor, value);
      setFindOpen(false);
      return;
    }

    if (mode !== "rich") {
      if (externalSyncTimerRef.current !== null) {
        clearTimeout(externalSyncTimerRef.current);
        externalSyncTimerRef.current = null;
      }
      return;
    }

    if (value !== lastEmittedMdRef.current || switchedToRich) {
      if (externalSyncTimerRef.current !== null) {
        clearTimeout(externalSyncTimerRef.current);
        externalSyncTimerRef.current = null;
      }
      if (value === lastEmittedMdRef.current) return;
      if (!switchedToRich && !editor.isFocused) {
        const nextMarkdown = value;
        externalSyncTimerRef.current = setTimeout(() => {
          externalSyncTimerRef.current = null;
          if (editor.isDestroyed) return;
          lastEmittedMdRef.current = nextMarkdown;
          applyMarkdownToEditor(editor, nextMarkdown, { preserveSelection: true });
        }, 160);
        return;
      }
      lastEmittedMdRef.current = value;
      applyMarkdownToEditor(editor, value, { preserveSelection: !switchedToRich });
    }
  }, [editor, noteId, value, mode, applyMarkdownToEditor]);

  // Outline ScrollSpy: report active heading index while scrolling in Rich mode
  useEffect(() => {
    const scrollEl = paperScrollRef.current;
    if (!scrollEl || mode !== "rich" || !editor || editor.isDestroyed || !onActiveHeadingChange) {
      return;
    }

    lastActiveHeadingRef.current = null;
    let rafId: number | null = null;

    const updateActiveHeading = () => {
      rafId = null;
      if (!editor || editor.isDestroyed) return;
      const containerRect = scrollEl.getBoundingClientRect();
      const threshold = containerRect.top + 96;
      const headings = editor.view.dom.querySelectorAll("h1, h2, h3, h4");
      let activeIdx: number | null = null;
      for (let i = 0; i < headings.length; i += 1) {
        const rect = headings[i].getBoundingClientRect();
        if (rect.top <= threshold) {
          activeIdx = i;
        } else {
          break;
        }
      }
      if (activeIdx !== lastActiveHeadingRef.current) {
        lastActiveHeadingRef.current = activeIdx;
        onActiveHeadingChangeRef.current?.(activeIdx);
      }
    };

    const handleScroll = () => {
      if (rafId !== null) return;
      rafId = requestAnimationFrame(updateActiveHeading);
    };

    updateActiveHeading();
    scrollEl.addEventListener("scroll", handleScroll, { passive: true });
    return () => {
      scrollEl.removeEventListener("scroll", handleScroll);
      if (rafId !== null) {
        cancelAnimationFrame(rafId);
      }
    };
  }, [editor, mode, noteId, docRevision, onActiveHeadingChange]);

  const closeFindBar = useCallback(() => {
    setFindOpen(false);
    requestAnimationFrame(() => {
      if (mode === "markdown") {
        textareaRef.current?.focus();
      } else if (editor && !editor.isDestroyed) {
        editor.commands.focus();
      }
    });
  }, [editor, mode]);

  const openFindBar = useCallback(
    (options?: { focusReplace?: boolean; toggle?: boolean }) => {
      let selectedSeed: string | undefined;
      if (mode === "markdown") {
        const ta = textareaRef.current;
        if (ta && ta.selectionEnd > ta.selectionStart) {
          const snippet = value.slice(ta.selectionStart, ta.selectionEnd);
          if (snippet && !snippet.includes("\n") && snippet.length <= 80) {
            selectedSeed = snippet;
          }
        }
      } else if (editor && !editor.isDestroyed) {
        const { from, to, empty } = editor.state.selection;
        if (!empty) {
          const snippet = editor.state.doc.textBetween(from, to, "\n");
          if (snippet && !snippet.includes("\n") && snippet.length <= 80) {
            selectedSeed = snippet;
          }
        }
      }

      const activeEl =
        typeof document !== "undefined" ? document.activeElement : null;
      const focusInFindBar = Boolean(
        activeEl instanceof HTMLElement &&
          shellRef.current?.contains(activeEl) &&
          activeEl.closest('[data-find-bar="true"]')
      );
      const hasNewSelectionSeed =
        !focusInFindBar &&
        Boolean(selectedSeed) &&
        selectedSeed !== currentFindQueryRef.current;

      const wantReplace = Boolean(options?.focusReplace) && !effectiveReadOnly;

      if (findOpen) {
        if (wantReplace) {
          if (!findReplaceExpanded) {
            setFindInitialQuery(hasNewSelectionSeed ? selectedSeed : undefined);
            setFindReplaceExpanded(true);
            setFindFocusReplaceTrigger((n) => n + 1);
            return;
          }
          if (hasNewSelectionSeed) {
            setFindInitialQuery(selectedSeed);
            setFindFocusReplaceTrigger((n) => n + 1);
            return;
          }
          if (options?.toggle) {
            closeFindBar();
            return;
          }
          setFindFocusReplaceTrigger((n) => n + 1);
          return;
        }

        if (hasNewSelectionSeed) {
          setFindInitialQuery(selectedSeed);
          setFindFocusTrigger((n) => n + 1);
          return;
        }
        if (options?.toggle) {
          closeFindBar();
          return;
        }
        setFindFocusTrigger((n) => n + 1);
        return;
      }

      setFindInitialQuery(selectedSeed);
      setFindReplaceExpanded(wantReplace);
      setFindOpen(true);
      if (wantReplace) {
        setFindFocusReplaceTrigger((n) => n + 1);
      } else {
        setFindFocusTrigger((n) => n + 1);
      }
    },
    [editor, mode, value, findOpen, findReplaceExpanded, effectiveReadOnly, closeFindBar]
  );

  const handleToggleFind = useCallback(() => {
    if (findOpen) {
      closeFindBar();
    } else {
      openFindBar();
    }
  }, [findOpen, closeFindBar, openFindBar]);

  const handleFindQueryChange = useCallback((nextQuery: string) => {
    currentFindQueryRef.current = nextQuery;
  }, []);

  useImperativeHandle(
    ref,
    () => ({
      focusStart: () => {
        if (mode === "markdown") {
          const ta = textareaRef.current;
          if (ta) {
            ta.focus();
            ta.setSelectionRange(0, 0);
          }
          return;
        }
        if (editor && !editor.isDestroyed) {
          editor.commands.focus("start");
        }
      },
      focusPreserveScroll: () => {
        const scrollEl = paperScrollRef.current;
        const savedScrollTop = scrollEl?.scrollTop ?? 0;
        requestAnimationFrame(() => {
          if (mode === "markdown") {
            const ta = textareaRef.current;
            if (ta) {
              ta.focus({ preventScroll: true });
            }
          } else if (editor && !editor.isDestroyed) {
            if (!editor.isEditable && !readOnly) {
              editor.setEditable(true, false);
            }
            editor.commands.focus(undefined, { scrollIntoView: false });
          }
          if (scrollEl) {
            scrollEl.scrollTop = savedScrollTop;
            requestAnimationFrame(() => {
              scrollEl.scrollTop = savedScrollTop;
            });
          }
        });
      },
      blurEditor: () => {
        if (mode === "markdown") {
          textareaRef.current?.blur();
        } else if (editor && !editor.isDestroyed) {
          editor.commands.blur();
        }
        if (typeof document !== "undefined" && document.activeElement instanceof HTMLElement) {
          document.activeElement.blur();
        }
      },
      scrollToTop: () => {
        paperScrollRef.current?.scrollTo({ top: 0, behavior: "smooth" });
      },
      scrollToHeading: (index: number) => {
        if (index < 0) return;

        if (mode === "markdown") {
          const ta = textareaRef.current;
          if (!ta) return;
          const lines = value.split("\n");
          let headingCount = 0;
          let charOffset = 0;
          let activeFenceChar: "`" | "~" | null = null;
          let activeFenceLen = 0;
          for (const line of lines) {
            const trimmed = line.trimStart();
            if (activeFenceChar) {
              const closeRe = new RegExp(`^${activeFenceChar}{${activeFenceLen},}\\s*$`);
              if (closeRe.test(trimmed)) {
                activeFenceChar = null;
                activeFenceLen = 0;
              }
              charOffset += line.length + 1;
              continue;
            }
            const fenceMatch = trimmed.match(/^(`{3,}|~{3,})/);
            if (fenceMatch) {
              activeFenceChar = fenceMatch[1][0] as "`" | "~";
              activeFenceLen = fenceMatch[1].length;
              charOffset += line.length + 1;
              continue;
            }
            if (/^#{1,4}\s+/.test(trimmed)) {
              if (headingCount === index) {
                ta.focus();
                ta.setSelectionRange(charOffset, charOffset + line.length);
                const approxLineHeight = 23;
                const lineIdx = value.slice(0, charOffset).split("\n").length - 1;
                ta.scrollTop = Math.max(0, lineIdx * approxLineHeight - 24);
                return;
              }
              headingCount += 1;
            }
            charOffset += line.length + 1;
          }
          return;
        }

        if (!editor || editor.isDestroyed) return;
        const headings = editor.view.dom.querySelectorAll("h1, h2, h3, h4");
        const target = headings[index];
        if (target) {
          target.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      },
      openFindBar,
      getHtml: () => {
        if (mode === "rich") {
          if (editor && !editor.isDestroyed) {
            return editor.getHTML();
          }
          return "";
        }
        if (editor && !editor.isDestroyed) {
          if (value === lastEmittedMdRef.current) {
            return editor.getHTML();
          }
          try {
            const parsedDoc = editor.markdown?.parse(value || "");
            if (parsedDoc) {
              return generateHTML(parsedDoc, extensions);
            }
          } catch {
            // Fall through to safe escaped HTML below
          }
        }
        const escaped = (value || "")
          .replace(/&/g, "&amp;")
          .replace(/</g, "&lt;")
          .replace(/>/g, "&gt;");
        return `<pre><code>${escaped}</code></pre>`;
      },
    }),
    [editor, extensions, mode, value, openFindBar, readOnly]
  );

  const handleRequestInsertImage = useCallback(() => {
    if (readOnlyRef.current) return;
    fileInputRef.current?.click();
  }, []);

  const handleFileInputChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const files = e.target.files ? Array.from(e.target.files) : [];
      e.target.value = "";
      if (files.length > 0) {
        void insertImageFiles(files);
      }
    },
    [insertImageFiles]
  );

  const handleMarkdownKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key !== "Tab" || effectiveReadOnly) return;
    e.preventDefault();

    const ta = e.currentTarget;
    const start = ta.selectionStart;
    const end = ta.selectionEnd;

    if (e.shiftKey) {
      // Outdent 2 spaces on current line
      const lineStart = value.lastIndexOf("\n", start - 1) + 1;
      if (value.slice(lineStart, lineStart + 2) === "  ") {
        const next = value.slice(0, lineStart) + value.slice(lineStart + 2);
        onChange(next);
        requestAnimationFrame(() => {
          const nextStart = Math.max(lineStart, start - 2);
          const nextEnd = Math.max(lineStart, end - 2);
          ta.setSelectionRange(nextStart, nextEnd);
        });
      }
      return;
    }

    const next = `${value.slice(0, start)}  ${value.slice(end)}`;
    onChange(next);
    requestAnimationFrame(() => {
      ta.setSelectionRange(start + 2, start + 2);
    });
  };

  const handlePaperMarginPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    marginPointerDownRef.current = null;
    if (
      isMobile ||
      mode !== "rich" ||
      effectiveReadOnly ||
      isFormatPainting ||
      inlineAiSessionRef.current !== null
    ) {
      return;
    }
    if (e.button !== 0 || !editor || editor.isDestroyed) return;
    const scrollEl = paperScrollRef.current;
    if (!scrollEl || isPointOnScrollbar(scrollEl, e.clientX, e.clientY)) return;

    const target = e.target as HTMLElement | null;
    if (!target) return;
    if (editor.view.dom.contains(target)) return;
    if (
      target.closest(
        'button, input, textarea, select, a, label, [role="button"], [role="toolbar"], [role="menu"], [role="dialog"], [contenteditable="true"]'
      )
    ) {
      return;
    }

    marginPointerDownRef.current = { x: e.clientX, y: e.clientY };
  };

  const handlePaperMarginPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = marginPointerDownRef.current;
    marginPointerDownRef.current = null;
    if (!start || isMobile || mode !== "rich" || effectiveReadOnly || isFormatPainting) {
      return;
    }
    if (!editor || editor.isDestroyed) return;
    // Ignore drags (e.g. starting a text selection sweep from the left margin)
    if (Math.abs(e.clientX - start.x) > 5 || Math.abs(e.clientY - start.y) > 5) {
      return;
    }

    const pmRect = editor.view.dom.getBoundingClientRect();
    if (pmRect.width === 0 || pmRect.height === 0) return;

    const hadSelection = !editor.state.selection.empty;

    // Clicks in the blank margin beside Title/Tags: only collapse an active editor selection
    // without stealing focus away from Title/Tags.
    if (e.clientY < pmRect.top - 12) {
      if (hadSelection) {
        editor.commands.setTextSelection(editor.state.selection.to);
      }
      return;
    }

    // Clicks below the document body: collapse selection & place caret at document end
    if (e.clientY > pmRect.bottom) {
      editor.commands.focus("end");
      return;
    }

    // Clicks in the blank left/right margin beside text lines: collapse selection & place caret
    // naturally on the nearest line edge (left edge for left margin, right edge for right margin).
    const clampedX = Math.max(
      pmRect.left + 4,
      Math.min(e.clientX, pmRect.right - 4)
    );
    const coords = editor.view.posAtCoords({ left: clampedX, top: e.clientY });
    if (coords && typeof coords.pos === "number") {
      editor.chain().focus().setTextSelection(coords.pos).run();
    } else if (hadSelection) {
      editor.chain().focus().setTextSelection(editor.state.selection.to).run();
    }
  };

  const handleBodyPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isMobile || mobileEditing || readOnly) return;
    tapStartRef.current = { x: e.clientX, y: e.clientY };
  };

  const handleBodyPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isMobile || mobileEditing || readOnly || !tapStartRef.current) return;
    const start = tapStartRef.current;
    tapStartRef.current = null;

    if (e.defaultPrevented) return;
    const dx = Math.abs(e.clientX - start.x);
    const dy = Math.abs(e.clientY - start.y);
    if (dx > 8 || dy > 8) return;

    const sel = typeof window !== "undefined" ? window.getSelection()?.toString() : "";
    if (sel && sel.trim().length > 0) return;

    const targetEl = e.target as HTMLElement | null;
    if (targetEl?.closest("a, button, input, select, textarea, label")) {
      return;
    }

    const scrollEl = paperScrollRef.current;
    const savedScrollTop = scrollEl?.scrollTop ?? 0;
    const tapX = e.clientX;
    const tapY = e.clientY;

    onEnterMobileEdit?.();

    requestAnimationFrame(() => {
      if (mode === "markdown") {
        textareaRef.current?.focus({ preventScroll: true });
      } else if (editor && !editor.isDestroyed) {
        if (!editor.isEditable) {
          editor.setEditable(true, false);
        }
        const tappedPos = editor.view.posAtCoords({ left: tapX, top: tapY })?.pos;
        if (typeof tappedPos === "number") {
          editor.commands.focus(tappedPos, { scrollIntoView: false });
        } else {
          editor.commands.focus(undefined, { scrollIntoView: false });
        }
      }
      if (scrollEl) {
        scrollEl.scrollTop = savedScrollTop;
        requestAnimationFrame(() => {
          scrollEl.scrollTop = savedScrollTop;
        });
      }
    });
  };

  const handleMobileInsertMarkdown = (snippet: string, wrapSuffix?: string) => {
    const ta = textareaRef.current;
    if (!ta || effectiveReadOnly) return;
    const start = ta.selectionStart ?? value.length;
    const end = ta.selectionEnd ?? value.length;
    const selected = value.slice(start, end);
    const inserted = wrapSuffix
      ? `${snippet}${selected}${wrapSuffix}`
      : `${snippet}${selected}`;
    const next = `${value.slice(0, start)}${inserted}${value.slice(end)}`;
    onChange(next);
    requestAnimationFrame(() => {
      ta.focus({ preventScroll: true });
      const cursorPos = wrapSuffix
        ? start + snippet.length + selected.length
        : start + inserted.length;
      ta.setSelectionRange(cursorPos, cursorPos);
    });
  };

  const handleMobileDoneEditing = () => {
    if (mode === "markdown") {
      textareaRef.current?.blur();
    } else if (editor && !editor.isDestroyed) {
      editor.commands.blur();
    }
    if (typeof document !== "undefined" && document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    onDoneEditing?.();
  };

  const preventMobileFocusLoss = (e: React.MouseEvent | React.TouchEvent) => {
    e.preventDefault();
  };

  const findReplaceNode = (
    <FindReplaceBar
      open={findOpen}
      anchored={!isMobile}
      replaceExpanded={findReplaceExpanded}
      onReplaceExpandedChange={setFindReplaceExpanded}
      scopeRef={shellRef}
      mode={mode}
      readOnly={effectiveReadOnly}
      editor={editor}
      markdownValue={value}
      textareaRef={textareaRef}
      initialQuery={findInitialQuery}
      focusTrigger={findFocusTrigger}
      focusReplaceTrigger={findFocusReplaceTrigger}
      docRevision={docRevision}
      onQueryChange={handleFindQueryChange}
      onChangeMarkdown={onChange}
      onClose={() => setFindOpen(false)}
    />
  );

  return (
    <div
      ref={shellRef}
      className={`uo-tiptap-shell${isMobile ? " uo-editor-mobile bg-light-background dark:bg-dark-background" : ""} flex-1 min-h-0 flex flex-col overflow-hidden`}
    >
      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        multiple
        className="hidden"
        style={{ display: "none" }}
        onChange={handleFileInputChange}
      />

      {/* 1. Optional Fixed Top Banner (e.g. Trashed notice) */}
      {topBanner && <div className="shrink-0">{topBanner}</div>}

      {/* 2. Floating Centered Pill Formatting Ribbon + Right-Wing Anchored Find Popover (Desktop Only) */}
      {!isMobile && (
        <EditorToolbar
          ctx={ctx}
          editor={editor}
          noteId={noteId}
          mode={mode}
          readOnly={readOnly}
          layoutMode={layoutMode}
          findOpen={findOpen}
          findPopover={findReplaceNode}
          onToggleFind={handleToggleFind}
          onRequestInsertImage={handleRequestInsertImage}
          onInsertImageUrl={handleInsertImageUrl}
          onFormatPainterChange={setIsFormatPainting}
        />
      )}

      {/* 3. Mobile In-Note Find & Replace Bar (Desktop version is anchored under EditorToolbar) */}
      {isMobile && findReplaceNode}

      {/* 5. Scrollable Paper Canvas (Title + Tags + Body) */}
      <div
        ref={paperContainerRef}
        className="relative flex-1 min-h-0 flex flex-col overflow-hidden"
        onDragEnter={handleCanvasDragEnter}
        onDragOver={handleCanvasDragOver}
        onDragLeave={handleCanvasDragLeave}
        onDrop={handleCanvasDrop}
      >
        <div
          ref={paperScrollRef}
          onPointerDown={handlePaperMarginPointerDown}
          onPointerUp={handlePaperMarginPointerUp}
          onPointerCancel={() => {
            marginPointerDownRef.current = null;
          }}
          className={`flex-1 min-h-0 overflow-y-auto ${
            isMobile
              ? mobileEditing
                ? "px-5 pt-4 pb-8 bg-light-background dark:bg-dark-background"
                : "px-5 pt-4 pb-24 bg-light-background dark:bg-dark-background"
              : "px-6 md:px-10 py-6"
          } uo-paper-scroll`}
        >
          <div
            className={`${
              pageWidth === "wide" ? "max-w-5xl" : "max-w-3xl"
            } mx-auto selectable-text w-full min-h-full flex flex-col transition-[max-width] duration-200`}
          >
            {documentHeader}

            {/* Rich WYSIWYG Mode — kept mounted (hidden in markdown mode) for zero DOM detach flicker */}
            <div
              onPointerDown={handleBodyPointerDown}
              onPointerUp={handleBodyPointerUp}
              style={{
                display: mode === "rich" ? "flex" : "none",
                flexDirection: "column",
                flex: 1,
              }}
            >
              <EditorContent editor={editor} className="uo-tiptap-editor" />

              <SelectionBubbleBar
                editor={editor}
                readOnly={effectiveReadOnly}
                disabled={
                  mode !== "rich" ||
                  Boolean(inlineAiSession) ||
                  isFormatPainting ||
                  !isHostVisible
                }
                scrollContainerRef={paperScrollRef}
                onOpenInlineAi={handleOpenSelectionAi}
              />

              <LinkBubbleBar
                editor={editor}
                readOnly={effectiveReadOnly}
                disabled={
                  mode !== "rich" ||
                  Boolean(inlineAiSession) ||
                  isFormatPainting ||
                  !isHostVisible
                }
                onNotify={(msg, v) => ctx?.ui.toast(msg, v)}
              />

              <TableFloatingControls
                editor={editor}
                readOnly={effectiveReadOnly}
                disabled={
                  mode !== "rich" ||
                  Boolean(inlineAiSession) ||
                  !isHostVisible
                }
                scrollContainerRef={paperScrollRef}
                onAskTableAi={handleAskTableAi}
                onNotify={(msg, variant) => ctx?.ui.toast(msg, variant)}
              />

              <ImageBubbleBar
                editor={editor}
                readOnly={effectiveReadOnly}
                disabled={
                  mode !== "rich" ||
                  Boolean(inlineAiSession) ||
                  !isHostVisible
                }
                scrollContainerRef={paperScrollRef}
                onOpenImageAi={handleOpenImageAi}
              />

              <SlashMenu
                editor={editor}
                readOnly={effectiveReadOnly}
                disabled={
                  mode !== "rich" ||
                  Boolean(inlineAiSession) ||
                  !isHostVisible
                }
                scrollContainerRef={paperScrollRef}
                onRequestInsertImage={handleRequestInsertImage}
                onRunAiInstruction={onRunAiInstruction}
              />
            </div>

            {/* Pure Markdown Source Mode */}
            {mode === "markdown" && (
              <div
                onPointerDown={handleBodyPointerDown}
                onPointerUp={handleBodyPointerUp}
                className="flex-1 flex flex-col"
              >
                <textarea
                  ref={textareaRef}
                  className="uo-markdown-source"
                  value={value}
                  readOnly={effectiveReadOnly}
                  spellCheck={false}
                  onChange={(e) => onChange(e.target.value)}
                  onKeyDown={handleMarkdownKeyDown}
                  placeholder={t("editor.placeholder.markdown")}
                />
              </div>
            )}
          </div>
        </div>

        {/* Dashed Office-Blue Drop Overlay when dragging images over the editor */}
        {isDraggingImage && mode === "rich" && !effectiveReadOnly && (
          <div className="uo-image-drop-overlay" aria-hidden="true">
            <div className="uo-image-drop-badge">
              <ImagePlus className="w-5 h-5" />
              <span>{t("editor.dropImageOverlay")}</span>
            </div>
          </div>
        )}
      </div>

      {/* Mobile Keyboard-Attached Single-Row Bottom Formatting Bar */}
      {isMobile && mobileEditing && !readOnly && (
        <div
          className="uo-mobile-bottom-bar"
          role="toolbar"
          aria-label={t("mobile.formatBarAria")}
        >
          {mode === "rich" && editor ? (
            <div className="uo-mobile-bottom-bar-scroll">
              <button
                type="button"
                className={`uo-mobile-fmt-btn ${
                  editor.isActive("heading", { level: 1 }) ? "is-active" : ""
                }`}
                title={t("toolbar.h1")}
                aria-label={t("toolbar.h1")}
                onMouseDown={preventMobileFocusLoss}
                onClick={() =>
                  editor.chain().focus().toggleHeading({ level: 1 }).run()
                }
              >
                <Heading1 className="w-[18px] h-[18px]" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                className={`uo-mobile-fmt-btn ${
                  editor.isActive("heading", { level: 2 }) ? "is-active" : ""
                }`}
                title={t("toolbar.h2")}
                aria-label={t("toolbar.h2")}
                onMouseDown={preventMobileFocusLoss}
                onClick={() =>
                  editor.chain().focus().toggleHeading({ level: 2 }).run()
                }
              >
                <Heading2 className="w-[18px] h-[18px]" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                className={`uo-mobile-fmt-btn ${
                  editor.isActive("heading", { level: 3 }) ? "is-active" : ""
                }`}
                title={t("toolbar.h3")}
                aria-label={t("toolbar.h3")}
                onMouseDown={preventMobileFocusLoss}
                onClick={() =>
                  editor.chain().focus().toggleHeading({ level: 3 }).run()
                }
              >
                <Heading3 className="w-[18px] h-[18px]" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                className={`uo-mobile-fmt-btn ${
                  editor.isActive("bold") ? "is-active" : ""
                }`}
                title={t("toolbar.boldShort")}
                aria-label={t("toolbar.boldShort")}
                onMouseDown={preventMobileFocusLoss}
                onClick={() => editor.chain().focus().toggleBold().run()}
              >
                <Bold className="w-[17px] h-[17px]" strokeWidth={2} />
              </button>
              <button
                type="button"
                className={`uo-mobile-fmt-btn ${
                  editor.isActive("italic") ? "is-active" : ""
                }`}
                title={t("toolbar.italicShort")}
                aria-label={t("toolbar.italicShort")}
                onMouseDown={preventMobileFocusLoss}
                onClick={() => editor.chain().focus().toggleItalic().run()}
              >
                <Italic className="w-[17px] h-[17px]" strokeWidth={1.85} />
              </button>
              <button
                type="button"
                className={`uo-mobile-fmt-btn ${
                  editor.isActive("strike") ? "is-active" : ""
                }`}
                title={t("toolbar.strike")}
                aria-label={t("toolbar.strike")}
                onMouseDown={preventMobileFocusLoss}
                onClick={() => editor.chain().focus().toggleStrike().run()}
              >
                <Strikethrough className="w-[17px] h-[17px]" strokeWidth={1.85} />
              </button>
              <button
                type="button"
                className={`uo-mobile-fmt-btn ${
                  editor.isActive("bulletList") ? "is-active" : ""
                }`}
                title={t("toolbar.bulletList")}
                aria-label={t("toolbar.bulletList")}
                onMouseDown={preventMobileFocusLoss}
                onClick={() => editor.chain().focus().toggleBulletList().run()}
              >
                <List className="w-[18px] h-[18px]" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                className={`uo-mobile-fmt-btn ${
                  editor.isActive("taskList") ? "is-active" : ""
                }`}
                title={t("toolbar.taskList")}
                aria-label={t("toolbar.taskList")}
                onMouseDown={preventMobileFocusLoss}
                onClick={() => editor.chain().focus().toggleTaskList().run()}
              >
                <ListTodo className="w-[18px] h-[18px]" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                className={`uo-mobile-fmt-btn ${
                  editor.isActive("blockquote") ? "is-active" : ""
                }`}
                title={t("toolbar.blockquote")}
                aria-label={t("toolbar.blockquote")}
                onMouseDown={preventMobileFocusLoss}
                onClick={() => editor.chain().focus().toggleBlockquote().run()}
              >
                <Quote className="w-[17px] h-[17px]" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                className="uo-mobile-fmt-btn"
                title={t("mobile.insertImage")}
                aria-label={t("mobile.insertImage")}
                onMouseDown={preventMobileFocusLoss}
                onClick={handleRequestInsertImage}
              >
                <ImagePlus className="w-[17px] h-[17px]" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                className={`uo-mobile-fmt-btn ${
                  editor.isActive("table") ? "is-active" : ""
                }`}
                title={t("toolbar.insertTable")}
                aria-label={t("toolbar.insertTable")}
                onMouseDown={preventMobileFocusLoss}
                onClick={() =>
                  editor
                    .chain()
                    .focus()
                    .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
                    .run()
                }
              >
                <Table2 className="w-[17px] h-[17px]" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                className={`uo-mobile-fmt-btn ${
                  editor.isActive("code") ? "is-active" : ""
                }`}
                title={t("toolbar.inlineCode")}
                aria-label={t("toolbar.inlineCode")}
                onMouseDown={preventMobileFocusLoss}
                onClick={() => editor.chain().focus().toggleCode().run()}
              >
                <Code className="w-[17px] h-[17px]" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                className={`uo-mobile-fmt-btn ${
                  editor.isActive("codeBlock") ? "is-active" : ""
                }`}
                title={t("toolbar.codeBlock")}
                aria-label={t("toolbar.codeBlock")}
                onMouseDown={preventMobileFocusLoss}
                onClick={() => editor.chain().focus().toggleCodeBlock().run()}
              >
                <FileCode2 className="w-[17px] h-[17px]" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                className="uo-mobile-fmt-btn"
                title={t("toolbar.undo")}
                aria-label={t("toolbar.undo")}
                disabled={!editor.can().chain().focus().undo().run()}
                onMouseDown={preventMobileFocusLoss}
                onClick={() => editor.chain().focus().undo().run()}
              >
                <Undo2 className="w-[17px] h-[17px]" strokeWidth={1.75} />
              </button>
              <button
                type="button"
                className="uo-mobile-fmt-btn"
                title={t("toolbar.redo")}
                aria-label={t("toolbar.redo")}
                disabled={!editor.can().chain().focus().redo().run()}
                onMouseDown={preventMobileFocusLoss}
                onClick={() => editor.chain().focus().redo().run()}
              >
                <Redo2 className="w-[17px] h-[17px]" strokeWidth={1.75} />
              </button>
            </div>
          ) : (
            <div className="uo-mobile-bottom-bar-scroll">
              <button
                type="button"
                className="uo-mobile-fmt-btn font-mono"
                onMouseDown={preventMobileFocusLoss}
                onClick={() => handleMobileInsertMarkdown("# ")}
              >
                H1
              </button>
              <button
                type="button"
                className="uo-mobile-fmt-btn font-mono"
                onMouseDown={preventMobileFocusLoss}
                onClick={() => handleMobileInsertMarkdown("## ")}
              >
                H2
              </button>
              <button
                type="button"
                className="uo-mobile-fmt-btn font-mono"
                onMouseDown={preventMobileFocusLoss}
                onClick={() => handleMobileInsertMarkdown("**", "**")}
              >
                B
              </button>
              <button
                type="button"
                className="uo-mobile-fmt-btn font-mono"
                onMouseDown={preventMobileFocusLoss}
                onClick={() => handleMobileInsertMarkdown("- ")}
              >
                -
              </button>
              <button
                type="button"
                className="uo-mobile-fmt-btn font-mono"
                onMouseDown={preventMobileFocusLoss}
                onClick={() => handleMobileInsertMarkdown("- [ ] ")}
              >
                [ ]
              </button>
              <button
                type="button"
                className="uo-mobile-fmt-btn font-mono"
                onMouseDown={preventMobileFocusLoss}
                onClick={() => handleMobileInsertMarkdown("> ")}
              >
                &gt;
              </button>
              <button
                type="button"
                className="uo-mobile-fmt-btn font-mono"
                onMouseDown={preventMobileFocusLoss}
                onClick={() => handleMobileInsertMarkdown("`", "`")}
              >
                `
              </button>
            </div>
          )}

          <div className="uo-mobile-bottom-bar-done-wrap">
            <button
              type="button"
              className="uo-mobile-done-btn"
              aria-label={t("mobile.doneEditingAria")}
              onClick={handleMobileDoneEditing}
            >
              <span>{t("mobile.done")}</span>
              <ChevronDown className="w-4 h-4" strokeWidth={2} />
            </button>
          </div>
        </div>
      )}

      {/* 6. Unified In-Editor Inline AI Popover (Text / Table / Image) */}
      <InlineAiPopover
        open={Boolean(inlineAiSession) && mode === "rich" && !effectiveReadOnly}
        hostVisible={isHostVisible}
        kind={inlineAiSession?.kind ?? "text"}
        anchorRect={inlineAiSession?.anchorRect ?? null}
        getLiveAnchorRect={getLiveInlineAiAnchorRect}
        scrollContainerRef={paperScrollRef}
        content={inlineAiSession?.content}
        image={inlineAiSession?.image}
        tableSelection={
          inlineAiSession?.kind === "table"
            ? inlineAiSession.tableSelection
            : undefined
        }
        docTitle={docTitle}
        initialInstruction={inlineAiSession?.initialInstruction}
        sessionKey={inlineAiSession?.sessionKey ?? 0}
        inlineGenerate={ctx?.ai.inlineGenerate}
        canReplaceTarget={
          inlineAiSession?.kind === "text" || inlineAiSession?.kind === "table"
        }
        replaceLabel={
          inlineAiSession?.kind === "table"
            ? t("inlineAi.replaceTable")
            : t("inlineAi.replaceSelection")
        }
        onReplace={handleInlineAiReplace}
        onInsertBelow={handleInlineAiInsertBelow}
        onSendToSidebar={handleInlineAiSendToSidebar}
        onNotify={(msg, variant) => ctx?.ui.toast(msg, variant)}
        onClose={() => setInlineAiSession(null)}
      />
    </div>
  );
});
