import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import type { PluginViewProps } from "@uoffice/plugin-sdk";
import {
  ArrowRight,
  BookOpen,
  Building2,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CircleAlert,
  Clock3,
  Copy,
  Download,
  Ellipsis,
  Eye,
  Feather,
  FilePlus2,
  FileText,
  FileUp,
  LayoutTemplate,
  ListChecks,
  ListTree,
  LoaderCircle,
  Maximize2,
  Minimize2,
  NotebookPen,
  PanelRightClose,
  PanelRightOpen,
  Paperclip,
  Pencil,
  Pin,
  PinOff,
  Printer,
  Redo2,
  RefreshCw,
  Replace,
  ScanText,
  Search,
  Sparkles,
  Stamp,
  Trash2,
  Undo2,
  Upload,
  Wand2,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  COMPOSE_LENGTH_OPTIONS,
  DOC_KIND_GUIDES,
  detectDocKindMismatch,
} from "./ai/docGuide";
import { findPlaceholdersInText, type PlaceholderOccurrence } from "./ai/textDiff";
import {
  buildComposeFromOutlinePrompt,
  buildComposePrompt,
  buildFollowUpPrompt,
  buildOutlinePrompt,
  buildRewritePrompt,
  buildSummaryPrompt,
  buildTitlesPrompt,
  cleanContinueOutput,
  cleanDraftOutput,
  cleanRewriteOutput,
  COMPOSE_REFERENCE_MAX,
  parseOutlineProposals,
  parseTitleCandidates,
  resolveParagraphRangeAtCaret,
  stripAiWrapping,
} from "./ai/writingAssist";
import { AiWritePanel } from "./components/AiWritePanel";
import { Landscape } from "./components/Landscape";
import { PreSendChecklist } from "./components/PreSendChecklist";
import { ProofreadPanel } from "./components/ProofreadPanel";
import { RedHeaderForm } from "./components/RedHeaderForm";
import { SecurityGateModal } from "./components/SecurityGateModal";
import { UnitProfileDrawer } from "./components/UnitProfileDrawer";
import {
  importDocumentFromHandle,
  importDocumentViaPicker,
  parseDocxBytes,
  parseTextFileBytes,
  parseTextFileContent,
  pickReferenceFiles,
  type UploadedReferenceFile,
} from "./docxImport";
import {
  copyOfficialDocPlainText,
  exportOfficialDocumentToDocx,
  printOfficialDocAsPdf,
} from "./exportDocx";
import {
  applyOfficialDocFormat,
  classifyOfficialLines,
  extractOfficialOutline,
  getLayoutPresetDescriptor,
  inferLayoutPresetForKind,
  OFFICIAL_LAYOUT_PRESETS,
  resolveEffectiveLayoutPreset,
  type OutlineNavItem,
} from "./formatEngine";
import { useOfficialDocI18n } from "./i18n";
import {
  formatUnitProfilePromptBlock,
  unitProfileStore,
  useUnitProfile,
} from "./profileStore";
import {
  computeIssueFingerprint,
  getIssueGroup,
  isPaperHighlightCategory,
  mergeAndFilterIssues,
  resolveBodyHighlightSegments,
  runAiDeepProofread,
  runLocalProofread,
} from "./proofread";
import {
  redactPiiInText,
  scanDraftSecurity,
  scanTextSecurity,
  unmaskRedactedText,
  type PiiHit,
  type SecurityScanResult,
} from "./security/secretGate";
import { officialDocStore } from "./store";
import {
  OFFICIAL_PRACTICAL_KINDS,
  OFFICIAL_STATUTORY_KINDS,
  countBodyCharacters,
  getOfficialLengthLimit,
  resolveOfficialFormatStyle,
  type AiProofreadProgress,
  type AiRewriteActionId,
  type ComposeLengthKey,
  type DraftReferenceItem,
  type OfficialDocKind,
  type OfficialDocMeta,
  type OfficialFontProfile,
  type OfficialFormatStyle,
  type OfficialH2Style,
  type OfficialH3Style,
  type OfficialLayoutPreset,
  type OutlineHeadingStyle,
  type OutlineProposal,
  type ParsedImportedDocument,
  type ProofreadIssue,
  type ProofreadPresetId,
  type TextHighlightSegment,
  type TextRange,
} from "./types";

type HomeMode = "draft" | "proofread";
type PanelTab = "write" | "proofread" | "checklist";
type MobileSheetTab = "proofread" | "write" | "outline" | "checklist";
type LeftRailTab = "outline" | "references" | null;
type ProofreadCategoryFilter = "all" | "hard" | "style" | "compliance";
type PageViewMode = "paged" | "continuous";

// Standard GB/T 9704 A4 paper dimensions at 96 DPI (210mm × 297mm = 794px × 1123px)
// Formal margins: top 132px (37mm), bottom 133px (35mm) -> printable height 858px = 22 lines × 39px
// Letter margins: top 113px (30mm), bottom 133px (35mm) -> printable height 877px
const A4_WIDTH_PX = 794;
const A4_HEIGHT_PX = 1123;
const A4_MARGIN_TOP_PX = 132;
const A4_LETTER_MARGIN_TOP_PX = 113;
const A4_PRINTABLE_HEIGHT_PX = 858;
const A4_LETTER_PRINTABLE_HEIGHT_PX = 877;
const A4_SHEET_GAP_PX = 24;
const A4_SHEET_STRIDE_PX = A4_HEIGHT_PX + A4_SHEET_GAP_PX;
const A4_LINE_HEIGHT_PX = 39;
const ZOOM_STEPS = [0.75, 0.85, 1, 1.15] as const;

interface OfficialFontStatus {
  hasXiaobiaosong: boolean;
  hasFangSongGb: boolean;
  hasFangSong: boolean;
  hasKaiTiGb: boolean;
  hasKaiTi: boolean;
}

function isLocalFontAvailable(fontName: string): boolean {
  if (typeof document === "undefined") return false;
  try {
    const canvas = document.createElement("canvas");
    const ctx = canvas.getContext("2d");
    if (!ctx) return false;
    const sample = "党政机关公文格式仿宋楷体小标宋2026";
    const baselines = ["serif", "sans-serif", "monospace"] as const;
    return baselines.some((base) => {
      ctx.font = `36px ${base}`;
      const baseWidth = ctx.measureText(sample).width;
      ctx.font = `36px "${fontName}", ${base}`;
      const testWidth = ctx.measureText(sample).width;
      return Math.abs(testWidth - baseWidth) > 0.5;
    });
  } catch {
    return false;
  }
}

function detectOfficialFontStatus(): OfficialFontStatus {
  return {
    hasXiaobiaosong:
      isLocalFontAvailable("方正小标宋简体") ||
      isLocalFontAvailable("FZXiaoBiaoSong-B05S") ||
      isLocalFontAvailable("方正小标宋_GBK"),
    hasFangSongGb:
      isLocalFontAvailable("仿宋_GB2312") ||
      isLocalFontAvailable("FangSong_GB2312"),
    hasFangSong:
      isLocalFontAvailable("仿宋") ||
      isLocalFontAvailable("FangSong") ||
      isLocalFontAvailable("STFangsong"),
    hasKaiTiGb:
      isLocalFontAvailable("楷体_GB2312") ||
      isLocalFontAvailable("KaiTi_GB2312"),
    hasKaiTi:
      isLocalFontAvailable("楷体") ||
      isLocalFontAvailable("KaiTi") ||
      isLocalFontAvailable("STKaiti"),
  };
}

interface PageSlice {
  startY: number;
  height: number;
}

const DEFAULT_PAGE_SLICES: PageSlice[] = [
  { startY: 0, height: A4_PRINTABLE_HEIGHT_PX },
];

function computePageSlices(
  flowEl: HTMLElement,
  printableHeight = A4_PRINTABLE_HEIGHT_PX
): PageSlice[] | null {
  if (flowEl.offsetParent === null || flowEl.clientWidth === 0) return null;
  const totalH = Math.max(1, flowEl.scrollHeight);
  const bodyEl = flowEl.querySelector<HTMLElement>(".od-body, .od-fmt-body-sheet");
  const isFormattedSheet = Boolean(bodyEl?.classList.contains("od-fmt-body-sheet"));
  const keepBlocks = Array.from(
    flowEl.querySelectorAll<HTMLElement>(
      ".od-paper-signoff, .od-paper-footnote, .od-paper-colophon"
    )
  );

  // Measure actual computed line height for exact non-clipping snap
  const measuredLineHeight = (() => {
    if (!bodyEl || typeof window === "undefined") return A4_LINE_HEIGHT_PX;
    const probe = bodyEl.querySelector<HTMLElement>("textarea, .od-fmt-p") ?? bodyEl;
    const lh = Number.parseFloat(window.getComputedStyle(probe).lineHeight);
    return Number.isFinite(lh) && lh >= 20 && lh <= 64 ? lh : A4_LINE_HEIGHT_PX;
  })();

  const formattedChildren =
    isFormattedSheet && bodyEl
      ? Array.from(bodyEl.children).filter(
          (node): node is HTMLElement => node instanceof HTMLElement
        )
      : [];

  const slices: PageSlice[] = [];
  let y = 0;
  const maxPages = 200;

  while (y < totalH - 12 && slices.length < maxPages) {
    if (totalH - y <= printableHeight + 12) {
      slices.push({
        startY: y,
        height: printableHeight,
      });
      break;
    }

    let endY = y + printableHeight;

    // 1. DOM-measured block & line snapping inside formatted preview (handles tables, attachments, real line heights)
    if (isFormattedSheet && bodyEl && formattedChildren.length > 0) {
      const bTop = bodyEl.offsetTop;
      for (const child of formattedChildren) {
        const cTop = bTop + child.offsetTop;
        const cBottom = cTop + child.offsetHeight;
        if (cBottom <= y + 2) continue;
        if (cTop >= endY - 2) break;
        if (cTop < endY && cBottom > endY + 2) {
          const isAtomic =
            child.tagName === "TABLE" ||
            child.offsetHeight <= measuredLineHeight * 1.45;
          if (isAtomic && cTop > y + measuredLineHeight) {
            endY = cTop;
          } else {
            const childLh =
              typeof window !== "undefined"
                ? Number.parseFloat(window.getComputedStyle(child).lineHeight) ||
                  measuredLineHeight
                : measuredLineHeight;
            const fitLines = Math.floor((endY - cTop) / childLh);
            if (fitLines >= 1) {
              const snapped = cTop + fitLines * childLh;
              if (snapped > y + childLh) {
                endY = snapped;
              }
            } else if (cTop > y + measuredLineHeight) {
              endY = cTop;
            }
          }
          break;
        }
      }
    } else if (bodyEl) {
      // 2. Live textarea editing mode: snap to exact computed line height grid
      const bTop = bodyEl.offsetTop;
      const bBottom = bTop + bodyEl.offsetHeight;
      if (endY > bTop + measuredLineHeight && endY < bBottom) {
        const completeLines = Math.floor((endY - bTop) / measuredLineHeight);
        const snapped = bTop + completeLines * measuredLineHeight;
        if (snapped > y + measuredLineHeight) {
          endY = snapped;
        }
      }
    }

    // 3. Keep trailing formal blocks (signoff, footnote, colophon) intact on one page
    for (const blk of keepBlocks) {
      const blkTop = blk.offsetTop;
      const blkBottom = blkTop + blk.offsetHeight;
      if (
        blkTop > y + 80 &&
        blkTop < endY &&
        blkBottom > endY + 4 &&
        blk.offsetHeight <= printableHeight - 40
      ) {
        endY = blkTop;
        break;
      }
    }

    if (endY <= y + 120) {
      endY = Math.min(totalH, y + printableHeight);
    }

    slices.push({ startY: y, height: Math.max(1, endY - y) });
    y = endY;
  }

  return slices.length > 0 ? slices : [{ startY: 0, height: printableHeight }];
}

function arePageSlicesEqual(a: PageSlice[], b: PageSlice[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].startY !== b[i].startY || a[i].height !== b[i].height) return false;
  }
  return true;
}

function findSliceIndexForY(slices: PageSlice[], y: number): number {
  if (slices.length <= 1) return 0;
  for (let i = slices.length - 1; i >= 0; i--) {
    if (y >= slices[i].startY - 2) return i;
  }
  return 0;
}

function resolveClickedBodyOffset(
  clientX: number,
  clientY: number,
  container: HTMLElement
): number | null {
  let targetNode: Node | null = null;
  let targetOffset = 0;

  const doc = document as Document & {
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
    caretPositionFromPoint?: (
      x: number,
      y: number
    ) => { offsetNode: Node; offset: number } | null;
  };

  if (typeof doc.caretRangeFromPoint === "function") {
    const range = doc.caretRangeFromPoint(clientX, clientY);
    if (range) {
      targetNode = range.startContainer;
      targetOffset = range.startOffset;
    }
  } else if (typeof doc.caretPositionFromPoint === "function") {
    const pos = doc.caretPositionFromPoint(clientX, clientY);
    if (pos) {
      targetNode = pos.offsetNode;
      targetOffset = pos.offset;
    }
  }

  if (!targetNode || !container.contains(targetNode)) return null;

  if (targetNode.nodeType === Node.ELEMENT_NODE) {
    const el = targetNode as Element;
    const childLimit = Math.min(targetOffset, el.childNodes.length);
    const range = document.createRange();
    range.setStart(container, 0);
    if (childLimit > 0) {
      range.setEndAfter(el.childNodes[childLimit - 1]);
    } else {
      range.setEnd(el, 0);
    }
    return range.toString().length;
  }

  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let total = 0;
  let node: Node | null = walker.nextNode();
  while (node) {
    if (node === targetNode) {
      return total + targetOffset;
    }
    total += node.textContent?.length ?? 0;
    node = walker.nextNode();
  }
  return total;
}

function measureCaretYInFlow(
  mirrorEl: HTMLElement,
  flowEl: HTMLElement,
  caretOffset: number,
  textLength: number,
  zoom: number
): number | null {
  if (mirrorEl.offsetParent === null || flowEl.offsetParent === null) return null;
  const safeZoom = zoom > 0 ? zoom : 1;
  const clamped = Math.max(0, Math.min(caretOffset, textLength));
  const flowTop = flowEl.getBoundingClientRect().top;

  const walker = document.createTreeWalker(mirrorEl, NodeFilter.SHOW_TEXT);
  let consumed = 0;
  let node: Node | null = walker.nextNode();
  while (node) {
    const len = node.textContent?.length ?? 0;
    if (clamped <= consumed + len) {
      const local = clamped - consumed;
      const range = document.createRange();
      try {
        range.setStart(node, local);
        range.setEnd(node, Math.min(len, local + 1));
        const rects = range.getClientRects();
        const rect = rects[0] ?? range.getBoundingClientRect();
        if (rect && (rect.height > 0 || rect.top !== 0)) {
          return (rect.top - flowTop) / safeZoom + A4_LINE_HEIGHT_PX * 0.45;
        }
        if (local > 0) {
          range.setStart(node, local - 1);
          range.setEnd(node, local);
          const prevRect = range.getClientRects()[0] ?? range.getBoundingClientRect();
          if (prevRect && prevRect.height > 0) {
            const isNewline = node.textContent?.[local - 1] === "\n";
            return (
              (prevRect.top - flowTop) / safeZoom +
              (isNewline ? A4_LINE_HEIGHT_PX * 1.45 : A4_LINE_HEIGHT_PX * 0.45)
            );
          }
        }
      } catch {
        return null;
      }
      break;
    }
    consumed += len;
    node = walker.nextNode();
  }
  return null;
}

interface CandidateRevision {
  id: number;
  draftId: string;
  action: AiRewriteActionId;
  note: string;
  sourceRange: TextRange;
  range: TextRange;
  original: string;
  output: string;
  isContinue: boolean;
}

interface NativeFileDragPayload {
  kind: "enter" | "over" | "drop" | "leave";
  paths: string[];
  x: number;
  y: number;
}

interface FloatAnchor {
  left: number;
  top: number;
}

const ACTION_LABELS_ZH: Record<AiRewriteActionId, string> = {
  polish: "润色",
  deai: "去 AI 味",
  direct: "去防御腔",
  rewrite: "重写",
  revise: "修改",
  expand: "扩写",
  shorten: "缩写",
  continue: "续写",
};

const ACTION_LABELS_EN: Record<AiRewriteActionId, string> = {
  polish: "Polish",
  deai: "De-AI",
  direct: "Direct Tone",
  rewrite: "Rewrite",
  revise: "Revision",
  expand: "Expansion",
  shorten: "Shortening",
  continue: "Continuation",
};

const OUTLINE_STYLE_LABELS_ZH: Record<OutlineHeadingStyle, string> = {
  action: "动宾式",
  parallel: "对仗式",
  progressive: "递进式",
};

const OUTLINE_STYLE_LABELS_EN: Record<OutlineHeadingStyle, string> = {
  action: "Action",
  parallel: "Parallel",
  progressive: "Progressive",
};

function mergeSecurityScans(
  primary: SecurityScanResult,
  extra: SecurityScanResult
): SecurityScanResult {
  const secretHits = [...primary.secretHits, ...extra.secretHits];
  const piiHits = [...primary.piiHits, ...extra.piiHits];
  const hasSecret = primary.hasSecret || extra.hasSecret;
  return {
    hasSecret,
    secretHits,
    piiHits,
    blocked: hasSecret,
  };
}

function restoreRedactedProofreadIssues(
  issues: ProofreadIssue[],
  startedText: string,
  piiHits: readonly PiiHit[]
): ProofreadIssue[] {
  if (piiHits.length === 0) return issues;
  const restored: ProofreadIssue[] = [];
  for (const issue of issues) {
    if (
      issue.field === "body" &&
      piiHits.some((hit) => issue.start < hit.end && issue.end > hit.start)
    ) {
      continue;
    }
    const unmaskedFrom = unmaskRedactedText(issue.from, piiHits);
    const unmaskedTo =
      issue.to !== undefined ? unmaskRedactedText(issue.to, piiHits) : undefined;
    const unmaskedSpans =
      Array.isArray(issue.evidenceSpans) && issue.evidenceSpans.length > 0
        ? issue.evidenceSpans.map((span) => ({
            ...span,
            original: unmaskRedactedText(span.original, piiHits),
          }))
        : issue.evidenceSpans;
    const fingerprint =
      issue.field === "body"
        ? computeIssueFingerprint("body", unmaskedFrom, startedText, issue.start)
        : issue.fingerprint;
    restored.push({
      ...issue,
      from: unmaskedFrom,
      to: unmaskedTo,
      ...(unmaskedSpans ? { evidenceSpans: unmaskedSpans } : {}),
      fingerprint,
    });
  }
  return restored;
}

function remapRangeAfterRedact(
  range: TextRange,
  hits: readonly PiiHit[],
  maxLen: number
): TextRange {
  if (hits.length === 0) {
    return {
      start: Math.max(0, Math.min(range.start, maxLen)),
      end: Math.max(0, Math.min(range.end, maxLen)),
    };
  }
  const mapOffset = (pos: number): number => {
    let delta = 0;
    for (const hit of hits) {
      if (hit.end <= pos) {
        delta += hit.masked.length - (hit.end - hit.start);
      } else if (hit.start < pos && pos < hit.end) {
        return Math.max(0, Math.min(hit.start + delta + hit.masked.length, maxLen));
      } else {
        break;
      }
    }
    return Math.max(0, Math.min(pos + delta, maxLen));
  };
  const start = mapOffset(range.start);
  const end = Math.max(start, mapOffset(range.end));
  return { start, end };
}

function extractErrorMessage(err: unknown): string {
  if (!err) return "未知错误";
  if (typeof err === "string") return err;
  if (err instanceof Error && err.message) return err.message;
  if (typeof err === "object") {
    const obj = err as { detail?: string; message?: string; error?: string };
    if (typeof obj.detail === "string" && obj.detail.trim()) return obj.detail.trim();
    if (typeof obj.message === "string" && obj.message.trim()) return obj.message.trim();
    if (typeof obj.error === "string" && obj.error.trim()) return obj.error.trim();
  }
  return String(err);
}

function isNativeFileDragPayload(raw: unknown): raw is NativeFileDragPayload {
  if (!raw || typeof raw !== "object") return false;
  const obj = raw as Record<string, unknown>;
  return (
    (obj.kind === "enter" ||
      obj.kind === "over" ||
      obj.kind === "drop" ||
      obj.kind === "leave") &&
    Array.isArray(obj.paths) &&
    typeof obj.x === "number" &&
    typeof obj.y === "number"
  );
}

function getFileExtension(pathOrName: string): string {
  const clean = pathOrName.split(/[\\/]/).pop() ?? pathOrName;
  const dot = clean.lastIndexOf(".");
  return dot > 0 ? clean.slice(dot + 1).toLowerCase() : "";
}

function buildSelectionPreview(text: string, range: TextRange | null): string {
  if (!range || range.end <= range.start) return "";
  const raw = text.slice(range.start, range.end).replace(/\s+/g, " ").trim();
  if (!raw) return "";
  return raw.length > 64 ? `${raw.slice(0, 64)}…` : raw;
}

// Keep lightweight home composer & proofread config across view tab switches
const homeUiCache: {
  mode: HomeMode;
  kind: OfficialDocKind;
  length: ComposeLengthKey;
  input: string;
  reference: string;
  refFiles: UploadedReferenceFile[];
  panelTab: PanelTab;
  proofreadPreset: ProofreadPresetId;
  consistencyCheck: boolean;
} = {
  mode: "draft",
  kind: "通知",
  length: "medium",
  input: "",
  reference: "",
  refFiles: [],
  panelTab: "proofread",
  proofreadPreset: "strict",
  consistencyCheck: false,
};

export const OfficialDocView: React.FC<PluginViewProps> = ({
  ctx,
  layoutMode,
  openedFile,
}) => {
  const isMobile = layoutMode === "mobile";
  const { locale, isEn, t, kindLabel } = useOfficialDocI18n(ctx);
  const tr = useCallback((zh: string, en: string) => (isEn ? en : zh), [isEn]);

  const state = useSyncExternalStore(
    officialDocStore.subscribe,
    officialDocStore.getSnapshot
  );

  const activeDraft = state.activeDraft;
  const unitProfile = useUnitProfile();
  const unitProfileBlock = useMemo(
    () => formatUnitProfilePromptBlock(unitProfile),
    [unitProfile]
  );

  // Unit Profile Drawer & 0ms Security Gate
  const [profileDrawerOpen, setProfileDrawerOpen] = useState(false);
  const [securityGate, setSecurityGate] = useState<{
    open: boolean;
    scanResult: SecurityScanResult | null;
    sourceText: string;
    onProceed: (redactedText?: string, piiHits?: PiiHit[]) => void;
    onCancel?: () => void;
  }>({
    open: false,
    scanResult: null,
    sourceText: "",
    onProceed: () => {},
  });

  // Home state
  const [homeMode, setHomeMode] = useState<HomeMode>(homeUiCache.mode);
  const [homeKind, setHomeKind] = useState<OfficialDocKind>(homeUiCache.kind);
  const [homeLength, setHomeLength] = useState<ComposeLengthKey>(homeUiCache.length);
  const [homeInput, setHomeInput] = useState<string>(homeUiCache.input);
  const [homeReference, setHomeReference] = useState<string>(homeUiCache.reference);
  const [homeRefFiles, setHomeRefFiles] = useState<UploadedReferenceFile[]>(
    homeUiCache.refFiles
  );
  const [homeRefPasteOpen, setHomeRefPasteOpen] = useState<boolean>(
    Boolean(homeUiCache.reference.trim())
  );
  const [homeRefOpen, setHomeRefOpen] = useState<boolean>(
    Boolean(homeUiCache.reference.trim() || homeUiCache.refFiles.length > 0)
  );
  const [homeOutlineFirst, setHomeOutlineFirst] = useState<boolean>(false);
  const [outlineProposals, setOutlineProposals] = useState<OutlineProposal[]>([]);
  const [selectedOutlineIdx, setSelectedOutlineIdx] = useState<number>(0);
  const [homeSearchQuery, setHomeSearchQuery] = useState<string>("");
  const [homeFilterKind, setHomeFilterKind] = useState<"all" | OfficialDocKind>("all");
  const [refUploading, setRefUploading] = useState(false);
  const [notePickerOpen, setNotePickerOpen] = useState(false);
  const [notePickerTarget, setNotePickerTarget] = useState<"home" | "editor">("home");
  const [notePickerLoading, setNotePickerLoading] = useState(false);
  const [notePickerQuery, setNotePickerQuery] = useState("");
  const [notePickerItems, setNotePickerItems] = useState<
    Array<{
      id: string;
      title: string;
      folderName: string;
      wordCount: number;
      snippet: string;
      updatedLabel: string;
    }>
  >([]);
  const [notePickerSelectedIds, setNotePickerSelectedIds] = useState<string[]>([]);
  const [notePickerImporting, setNotePickerImporting] = useState(false);

  // Editor state
  const [panelTab, setPanelTab] = useState<PanelTab>(homeUiCache.panelTab);
  const [mobileSheetTab, setMobileSheetTab] = useState<MobileSheetTab>("proofread");
  const [leftRailTab, setLeftRailTab] = useState<LeftRailTab>(null);
  const [rootWidth, setRootWidth] = useState<number>(1280);
  const [findOpen, setFindOpen] = useState<boolean>(false);
  const [replaceOpen, setReplaceOpen] = useState<boolean>(false);
  const [findQuery, setFindQuery] = useState<string>("");
  const [replaceQuery, setReplaceQuery] = useState<string>("");
  const [findIndex, setFindIndex] = useState<number>(0);
  const [proofreadCatFilter, setProofreadCatFilter] =
    useState<ProofreadCategoryFilter>("all");
  const [panelCollapsed, setPanelCollapsed] = useState(false);
  const [isPluginActive, setIsPluginActive] = useState(true);
  const [mobilePanelSheetOpen, setMobilePanelSheetOpen] = useState(false);
  const [redHeaderFormOpen, setRedHeaderFormOpen] = useState(false);
  const [formattedPreview, setFormattedPreview] = useState(false);
  const [pageViewMode, setPageViewMode] = useState<PageViewMode>("paged");
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [activeEditPage, setActiveEditPage] = useState<number>(1);
  const [pageSlices, setPageSlices] = useState<PageSlice[]>(DEFAULT_PAGE_SLICES);
  const pageCount = pageSlices.length;
  const [bodyHeightPx, setBodyHeightPx] = useState<number>(520);
  const [titleHeightPx, setTitleHeightPx] = useState<number>(39);
  const [zoomMode, setZoomMode] = useState<"fit" | number>("fit");
  const [canvasWidth, setCanvasWidth] = useState<number>(860);
  const [openMenuId, setOpenMenuId] = useState<string>("");
  const [selection, setSelection] = useState<TextRange | null>(null);
  const [caretPos, setCaretPos] = useState<number>(0);
  const [preferParagraphScope, setPreferParagraphScope] = useState<boolean>(false);
  const [floatAnchor, setFloatAnchor] = useState<FloatAnchor | null>(null);
  const [polishingRange, setPolishingRange] = useState<TextRange | null>(null);
  const [flashRange, setFlashRange] = useState<TextRange | null>(null);

  // AI Writing state
  const [writeAction, setWriteAction] = useState<AiRewriteActionId>("polish");
  const [writeNote, setWriteNote] = useState("");
  const [writeBusy, setWriteBusy] = useState(false);
  const [writeBusyMode, setWriteBusyMode] = useState<"draft" | "outline" | "expand" | null>(null);
  const [followUpBusy, setFollowUpBusy] = useState(false);
  const [toolBusy, setToolBusy] = useState<"titles" | "summary" | null>(null);
  const [streamingText, setStreamingText] = useState("");
  const [candidate, setCandidate] = useState<CandidateRevision | null>(null);
  const [titleCandidates, setTitleCandidates] = useState<string[]>([]);
  const [summaryText, setSummaryText] = useState<string | null>(null);

  // AI Proofread & Export/Import state
  const [proofreadPreset, setProofreadPreset] = useState<ProofreadPresetId>(
    homeUiCache.proofreadPreset
  );
  const [consistencyCheck, setConsistencyCheck] = useState<boolean>(
    homeUiCache.consistencyCheck
  );
  const [aiProofreadBusy, setAiProofreadBusy] = useState(false);
  const [aiProofreadProgress, setAiProofreadProgress] =
    useState<AiProofreadProgress | null>(null);
  const [lastRejectedCount, setLastRejectedCount] = useState(0);
  const [exporting, setExporting] = useState(false);
  const [isDragOver, setIsDragOver] = useState(false);

  // Refs
  const rootRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const stackRef = useRef<HTMLDivElement>(null);
  const flowRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const mirrorRef = useRef<HTMLDivElement>(null);
  const findInputRef = useRef<HTMLInputElement>(null);
  const isComposingRef = useRef(false);
  const writeAbortRef = useRef<AbortController | null>(null);
  const proofreadAbortRef = useRef<AbortController | null>(null);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const handledOpenedFileIdRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  const privacyPromptInFlightRef = useRef(false);
  const userStoppedProofreadRef = useRef(false);
  const programmaticLocateRef = useRef(false);
  const pendingLocateRef = useRef<{
    start: number;
    end: number;
    issueId?: string;
  } | null>(null);
  const isPluginActiveRef = useRef(true);
  const securityGateRef = useRef(securityGate);
  const pendingSecurityCancelRef = useRef<(() => void) | null>(null);
  const profileDrawerOpenRef = useRef(profileDrawerOpen);
  const notePickerOpenRef = useRef(notePickerOpen);
  const findOpenRef = useRef(findOpen);
  const isMobileRef = useRef(isMobile);
  const openMenuIdRef = useRef(openMenuId);
  const redHeaderFormOpenRef = useRef(redHeaderFormOpen);
  const mobilePanelSheetOpenRef = useRef(mobilePanelSheetOpen);
  const hasActiveDraftRef = useRef(Boolean(activeDraft));
  const bodyDragActiveRef = useRef(false);
  const candidateIdSeqRef = useRef(0);
  const busyRef = useRef(false);

  isPluginActiveRef.current = isPluginActive;
  securityGateRef.current = securityGate;
  profileDrawerOpenRef.current = profileDrawerOpen;
  notePickerOpenRef.current = notePickerOpen;
  findOpenRef.current = findOpen;
  isMobileRef.current = isMobile;
  openMenuIdRef.current = openMenuId;
  redHeaderFormOpenRef.current = redHeaderFormOpen;
  mobilePanelSheetOpenRef.current = mobilePanelSheetOpen;
  hasActiveDraftRef.current = Boolean(activeDraft);

  const dismissSecurityGate = useCallback(() => {
    const cancelCb =
      pendingSecurityCancelRef.current ?? securityGateRef.current.onCancel;
    pendingSecurityCancelRef.current = null;
    setSecurityGate({
      open: false,
      scanResult: null,
      sourceText: "",
      onProceed: () => {},
    });
    cancelCb?.();
  }, []);

  const requestSecurityApproval = useCallback(
    (
      scan: SecurityScanResult,
      sourceText: string
    ): Promise<{ approved: boolean; redactedText?: string; piiHits?: PiiHit[] }> => {
      if (!scan.hasSecret && scan.piiHits.length === 0) {
        return Promise.resolve({ approved: true, piiHits: [] });
      }
      if (pendingSecurityCancelRef.current) {
        const prevCancel = pendingSecurityCancelRef.current;
        pendingSecurityCancelRef.current = null;
        prevCancel();
      }
      return new Promise((resolve) => {
        let settled = false;
        const resolveOnce = (result: {
          approved: boolean;
          redactedText?: string;
          piiHits?: PiiHit[];
        }) => {
          if (settled) return;
          settled = true;
          if (pendingSecurityCancelRef.current === cancelCurrent) {
            pendingSecurityCancelRef.current = null;
          }
          resolve(result);
        };
        const cancelCurrent = () => {
          resolveOnce({ approved: false });
        };
        pendingSecurityCancelRef.current = cancelCurrent;
        setSecurityGate({
          open: true,
          scanResult: scan,
          sourceText,
          onProceed: (redactedText?: string, piiHits?: PiiHit[]) => {
            resolveOnce({
              approved: true,
              redactedText,
              piiHits: piiHits ?? scan.piiHits,
            });
          },
          onCancel: cancelCurrent,
        });
      });
    },
    []
  );

  // Defensive mount check: sync active state when mounted inside a keep-alive inactive tab slot
  useEffect(() => {
    if (rootRef.current?.closest('[data-tab-inactive="true"]')) {
      isPluginActiveRef.current = false;
      setIsPluginActive(false);
    }
  }, []);

  // Track host active-view state and dismiss transient popups/sheets when plugin becomes inactive
  useEffect(() => {
    const subActive = ctx.events.on("host:active-view-changed", (payload) => {
      const p = payload as
        | { activeView?: string; activePluginId?: string | null; activeTabId?: string }
        | undefined;
      const active =
        p?.activeView === "plugin" && p?.activePluginId === ctx.pluginId;
      isPluginActiveRef.current = active;
      setIsPluginActive(active);
      if (!active) {
        dismissSecurityGate();
        setRedHeaderFormOpen(false);
        setFloatAnchor(null);
        setNotePickerOpen(false);
        setProfileDrawerOpen(false);
        setOpenMenuId("");
        setMobilePanelSheetOpen(false);
      }
    });
    return () => subActive.dispose();
  }, [ctx, dismissSecurityGate]);

  // Close mobile AI/Proofread sheet when leaving mobile or closing draft
  useEffect(() => {
    if (!isMobile || !activeDraft) {
      setMobilePanelSheetOpen(false);
    }
  }, [isMobile, activeDraft?.id]);

  // Emit host:mobile-immersive cleanly when entering/leaving mobile editor or unmounting
  const shouldBeMobileImmersive = isPluginActive && isMobile && Boolean(activeDraft);
  const mobileImmersiveEmittedRef = useRef(false);

  useEffect(() => {
    if (shouldBeMobileImmersive && isPluginActiveRef.current) {
      mobileImmersiveEmittedRef.current = true;
      ctx.events.emit("host:mobile-immersive", { immersive: true });
    } else if (mobileImmersiveEmittedRef.current) {
      mobileImmersiveEmittedRef.current = false;
      ctx.events.emit("host:mobile-immersive", { immersive: false });
    }
  }, [ctx, shouldBeMobileImmersive]);

  useEffect(() => {
    return () => {
      if (mobileImmersiveEmittedRef.current) {
        mobileImmersiveEmittedRef.current = false;
        ctx.events.emit("host:mobile-immersive", { immersive: false });
      }
    };
  }, [ctx]);

  // Subscribe to host:mobile-back for layered dismissal on mobile
  useEffect(() => {
    const subBack = ctx.events.on("host:mobile-back", (payload) => {
      const p = payload as
        | { handled?: boolean; activePluginId?: string | null }
        | undefined;
      if (p?.handled) return;
      if (p?.activePluginId && p.activePluginId !== ctx.pluginId) return;
      if (!isPluginActiveRef.current) return;
      if (!isMobileRef.current) return;
      const markHandled = () => {
        if (p && typeof p === "object") {
          p.handled = true;
        }
      };

      if (securityGateRef.current.open) {
        dismissSecurityGate();
        markHandled();
        return;
      }
      if (profileDrawerOpenRef.current) {
        setProfileDrawerOpen(false);
        markHandled();
        return;
      }
      if (notePickerOpenRef.current) {
        setNotePickerOpen(false);
        markHandled();
        return;
      }
      if (redHeaderFormOpenRef.current) {
        setRedHeaderFormOpen(false);
        markHandled();
        return;
      }
      if (findOpenRef.current) {
        setFindOpen(false);
        markHandled();
        return;
      }
      if (mobilePanelSheetOpenRef.current) {
        setMobilePanelSheetOpen(false);
        markHandled();
        return;
      }
      if (openMenuIdRef.current) {
        setOpenMenuId("");
        markHandled();
        return;
      }
      if (hasActiveDraftRef.current) {
        void officialDocStore.openDraft(null);
        markHandled();
      }
    });
    return () => subBack.dispose();
  }, [ctx, dismissSecurityGate]);

  const anyWriteBusy = writeBusy || followUpBusy || toolBusy !== null;
  busyRef.current = anyWriteBusy || aiProofreadBusy;

  useLayoutEffect(() => {
    homeUiCache.mode = homeMode;
    homeUiCache.kind = homeKind;
    homeUiCache.length = homeLength;
    homeUiCache.input = homeInput;
    homeUiCache.reference = homeReference;
    homeUiCache.refFiles = homeRefFiles;
    homeUiCache.panelTab = panelTab;
    homeUiCache.proofreadPreset = proofreadPreset;
    homeUiCache.consistencyCheck = consistencyCheck;
  }, [
    homeMode,
    homeKind,
    homeLength,
    homeInput,
    homeReference,
    homeRefFiles,
    panelTab,
    proofreadPreset,
    consistencyCheck,
  ]);

  const triggerBodyFlash = useCallback((range: TextRange | null) => {
    if (flashTimerRef.current) {
      clearTimeout(flashTimerRef.current);
      flashTimerRef.current = null;
    }
    if (!range || range.end <= range.start) {
      setFlashRange(null);
      return;
    }
    setFlashRange(range);
    flashTimerRef.current = setTimeout(() => {
      flashTimerRef.current = null;
      if (mountedRef.current) {
        setFlashRange(null);
      }
    }, 2400);
  }, []);

  // Initialize store & lifecycle cleanup
  useEffect(() => {
    mountedRef.current = true;
    void officialDocStore.init(ctx);
    void unitProfileStore.init(ctx);
    if (officialDocStore.consumeOpenProofreadTab()) {
      setPanelTab("proofread");
      setPanelCollapsed(false);
    }

    const handlePageHide = () => {
      void officialDocStore.flush();
    };
    const handleOutsideClick = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target?.closest?.(".od-menu")) {
        setOpenMenuId("");
      }
      if (!target?.closest?.(".od-float-bar") && target !== bodyRef.current) {
        setFloatAnchor(null);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        document.body.dataset.shortcutRecording === "true" ||
        !isPluginActiveRef.current
      ) {
        return;
      }
      if (!rootRef.current || rootRef.current.offsetParent === null) return;
      if (e.key === "Escape") {
        if (securityGateRef.current.open) {
          e.preventDefault();
          dismissSecurityGate();
          return;
        }
        if (profileDrawerOpenRef.current) {
          e.preventDefault();
          setProfileDrawerOpen(false);
          return;
        }
        if (notePickerOpenRef.current) {
          e.preventDefault();
          setNotePickerOpen(false);
          return;
        }
        if (redHeaderFormOpenRef.current) {
          e.preventDefault();
          setRedHeaderFormOpen(false);
          return;
        }
        if (findOpenRef.current) {
          e.preventDefault();
          setFindOpen(false);
          return;
        }
        if (mobilePanelSheetOpenRef.current) {
          e.preventDefault();
          setMobilePanelSheetOpen(false);
          return;
        }
        setOpenMenuId("");
        setFloatAnchor(null);
      }
    };
    const handleResize = () => {
      setFloatAnchor(null);
    };
    const handleWindowMouseUp = (e: MouseEvent) => {
      if (!bodyDragActiveRef.current) return;
      bodyDragActiveRef.current = false;
      const el = bodyRef.current;
      const draft = officialDocStore.getSnapshot().activeDraft;
      if (!el || !draft || isMobile || busyRef.current) return;
      const start = el.selectionStart;
      const end = el.selectionEnd;
      if (end > start && draft.text.slice(start, end).trim()) {
        const barWidth = isEn ? 385 : 316;
        const left = Math.max(
          10,
          Math.min(e.clientX - barWidth / 2, window.innerWidth - barWidth - 10)
        );
        const top =
          e.clientY - 46 > 12
            ? e.clientY - 46
            : Math.min(e.clientY + 14, window.innerHeight - 44);
        setFloatAnchor({ left, top });
      } else {
        setFloatAnchor(null);
      }
    };

    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("resize", handleResize);
    window.addEventListener("mouseup", handleWindowMouseUp);
    document.addEventListener("pointerdown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);

    const proofreadEvt = ctx.events.on("official-doc:open-proofread", () => {
      officialDocStore.consumeOpenProofreadTab();
      setPanelTab("proofread");
      setMobileSheetTab("proofread");
      setPanelCollapsed(false);
      if (isMobileRef.current) {
        setMobilePanelSheetOpen(true);
      }
    });

    return () => {
      mountedRef.current = false;
      dismissSecurityGate();
      setRedHeaderFormOpen(false);
      setFloatAnchor(null);
      if (flashTimerRef.current) {
        clearTimeout(flashTimerRef.current);
        flashTimerRef.current = null;
      }
      userStoppedProofreadRef.current = false;
      writeAbortRef.current?.abort();
      proofreadAbortRef.current?.abort();
      writeAbortRef.current = null;
      proofreadAbortRef.current = null;
      proofreadEvt.dispose();
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("resize", handleResize);
      window.removeEventListener("mouseup", handleWindowMouseUp);
      document.removeEventListener("pointerdown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
      void officialDocStore.flush();
    };
  }, [ctx, isEn, isMobile, dismissSecurityGate]);

  // Measure root container width for docked vs overlay left rail (>= 1180px docked)
  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el || isMobile) return;
    const update = () => {
      if (el.offsetParent === null || el.clientWidth === 0) return;
      setRootWidth(el.clientWidth);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [isMobile]);

  // Reset transient editor UI when switching active draft
  useEffect(() => {
    userStoppedProofreadRef.current = false;
    writeAbortRef.current?.abort();
    proofreadAbortRef.current?.abort();
    writeAbortRef.current = null;
    proofreadAbortRef.current = null;
    if (flashTimerRef.current) {
      clearTimeout(flashTimerRef.current);
      flashTimerRef.current = null;
    }
    setWriteBusy(false);
    setWriteBusyMode(null);
    setFollowUpBusy(false);
    setToolBusy(null);
    setWriteNote("");
    setWriteAction("polish");
    setPreferParagraphScope(false);
    setAiProofreadBusy(false);
    setAiProofreadProgress(null);
    setLastRejectedCount(0);
    setProofreadCatFilter("all");
    setFindOpen(false);
    setReplaceOpen(false);
    setFindQuery("");
    setReplaceQuery("");
    setFindIndex(0);
    setStreamingText("");
    setCandidate(null);
    setTitleCandidates([]);
    setSummaryText(null);
    setSelection(null);
    setCaretPos(0);
    setFloatAnchor(null);
    setPolishingRange(null);
    setFlashRange(null);
    setOpenMenuId("");
    setRedHeaderFormOpen(false);
    dismissSecurityGate();
    setFormattedPreview(false);
    setCurrentPage(1);
    setActiveEditPage(1);
    setPageSlices(DEFAULT_PAGE_SLICES);
  }, [activeDraft?.id, dismissSecurityGate]);

  // Measure canvas width for responsive A4 auto-fit zoom
  useLayoutEffect(() => {
    const el = canvasRef.current;
    if (!el || isMobile) return;
    const update = () => {
      if (el.offsetParent === null || el.clientWidth === 0) return;
      setCanvasWidth(el.clientWidth);
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, [activeDraft?.id, panelCollapsed, leftRailTab, isMobile]);

  const effectiveZoom = useMemo(() => {
    if (isMobile) return 1;
    if (zoomMode !== "fit") return zoomMode;
    const available = Math.max(360, canvasWidth - 48);
    return Math.min(1, Math.max(0.62, Number((available / A4_WIDTH_PX).toFixed(3))));
  }, [isMobile, zoomMode, canvasWidth]);

  // Auto-resize body textarea to full content height (preserving scrollTop & handling preview <-> edit switches)
  useLayoutEffect(() => {
    if (formattedPreview) return;
    const el = bodyRef.current;
    if (!el) return;
    let disposed = false;
    const resize = () => {
      if (disposed || el.offsetParent === null || el.clientWidth === 0) return;
      const canvas = canvasRef.current;
      const prevScrollTop = canvas?.scrollTop ?? 0;
      el.style.height = "auto";
      const minH = isMobile ? 260 : 520;
      const nextH = Math.max(minH, el.scrollHeight);
      el.style.height = `${nextH}px`;
      if (canvas && canvas.scrollTop !== prevScrollTop) {
        canvas.scrollTop = prevScrollTop;
      }
      setBodyHeightPx((prev) => (Math.abs(prev - nextH) >= 1 ? nextH : prev));
    };
    resize();
    const rafId = requestAnimationFrame(resize);
    const observer = new ResizeObserver(resize);
    if (el.parentElement) observer.observe(el.parentElement);
    if (typeof document !== "undefined" && document.fonts?.ready) {
      void document.fonts.ready.then(() => {
        if (!disposed) resize();
      });
    }
    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      observer.disconnect();
      el.style.height = "";
    };
  }, [
    activeDraft?.text,
    activeDraft?.id,
    activeDraft?.meta.redHeaderEnabled,
    formattedPreview,
    pageViewMode,
    effectiveZoom,
    isMobile,
  ]);

  // Compute exact line-aligned A4 page slices from full document flow height
  useLayoutEffect(() => {
    const el = flowRef.current;
    if (!el || isMobile) return;
    const isLetterPreset =
      activeDraft != null &&
      resolveEffectiveLayoutPreset(activeDraft.kind, activeDraft.meta) === "letter";
    const printableH = isLetterPreset
      ? A4_LETTER_PRINTABLE_HEIGHT_PX
      : A4_PRINTABLE_HEIGHT_PX;
    let disposed = false;
    const measure = () => {
      if (disposed) return;
      const nextSlices = computePageSlices(el, printableH);
      if (!nextSlices) return;
      setPageSlices((prev) => (arePageSlicesEqual(prev, nextSlices) ? prev : nextSlices));
      const nextCount = nextSlices.length;
      setCurrentPage((prev) => Math.min(prev, nextCount));
      setActiveEditPage((prev) => Math.min(prev, nextCount));
    };
    measure();
    const rafId = requestAnimationFrame(measure);
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      observer.disconnect();
    };
  }, [
    activeDraft?.id,
    activeDraft?.title,
    activeDraft?.text,
    activeDraft?.kind,
    activeDraft?.meta.redHeaderEnabled,
    activeDraft?.meta.header,
    activeDraft?.meta.docNo,
    activeDraft?.meta.recipient,
    activeDraft?.meta.signer,
    activeDraft?.meta.date,
    activeDraft?.meta.issuer,
    activeDraft?.meta.footnote,
    activeDraft?.meta.disclosure,
    activeDraft?.meta.cc,
    activeDraft?.meta.printInfo,
    activeDraft?.meta.layoutPreset,
    activeDraft?.meta.formatStyle?.fontProfile,
    activeDraft?.meta.formatStyle?.h2Style,
    activeDraft?.meta.formatStyle?.h3Style,
    activeDraft?.meta.formatStyle?.redStar,
    formattedPreview,
    pageViewMode,
    bodyHeightPx,
    titleHeightPx,
    isMobile,
  ]);

  const goToPage = useCallback(
    (target: number) => {
      const clamped = Math.max(1, Math.min(pageCount, target));
      setCurrentPage(clamped);
      setActiveEditPage(clamped);
      const canvas = canvasRef.current;
      if (!canvas) return;
      if (pageViewMode === "paged") {
        canvas.scrollTo({ top: 0, behavior: "smooth" });
      } else {
        const sheetEl = canvas.querySelector<HTMLElement>(
          `[data-a4-page="${clamped}"]`
        );
        if (sheetEl) {
          const canvasRect = canvas.getBoundingClientRect();
          const sheetRect = sheetEl.getBoundingClientRect();
          const targetTop = Math.max(0, canvas.scrollTop + sheetRect.top - canvasRect.top - 20);
          canvas.scrollTo({ top: targetTop, behavior: "smooth" });
        } else {
          const y = (clamped - 1) * A4_SHEET_STRIDE_PX * effectiveZoom;
          canvas.scrollTo({ top: Math.max(0, y), behavior: "smooth" });
        }
      }
    },
    [pageCount, pageViewMode, effectiveZoom]
  );

  // Sync active A4 page automatically when typing or moving caret across page boundaries
  const syncPageToCaret = useCallback(
    (caretOffset: number, allowAutoScroll = true) => {
      if (isMobile || formattedPreview || isComposingRef.current) return;
      const mirrorEl = mirrorRef.current;
      const flowEl = flowRef.current;
      if (!mirrorEl || !flowEl || !activeDraft) return;
      const caretY = measureCaretYInFlow(
        mirrorEl,
        flowEl,
        caretOffset,
        activeDraft.text.length,
        effectiveZoom
      );
      if (caretY === null) return;
      const targetIdx = findSliceIndexForY(pageSlices, caretY);
      const targetPage = targetIdx + 1;
      if (targetPage !== activeEditPage) {
        setActiveEditPage(targetPage);
        setCurrentPage(targetPage);
      }
      if (allowAutoScroll && pageViewMode === "continuous" && canvasRef.current) {
        const canvas = canvasRef.current;
        const slice = pageSlices[targetIdx] ?? pageSlices[0];
        const stackOffsetTop = stackRef.current?.offsetTop ?? 24;
        const caretTopInCanvas =
          stackOffsetTop +
          (targetIdx * A4_SHEET_STRIDE_PX +
            A4_MARGIN_TOP_PX +
            Math.max(0, caretY - slice.startY)) *
            effectiveZoom;
        const viewTop = canvas.scrollTop + 48;
        const viewBottom = canvas.scrollTop + canvas.clientHeight - 72;
        if (caretTopInCanvas < viewTop) {
          canvas.scrollTo({
            top: Math.max(0, caretTopInCanvas - 88),
            behavior: "smooth",
          });
        } else if (caretTopInCanvas > viewBottom) {
          canvas.scrollTo({
            top: Math.max(0, caretTopInCanvas - canvas.clientHeight + 110),
            behavior: "smooth",
          });
        }
      }
    },
    [
      isMobile,
      formattedPreview,
      activeDraft,
      effectiveZoom,
      pageSlices,
      activeEditPage,
      pageViewMode,
    ]
  );

  const stepZoom = useCallback(
    (delta: -1 | 1) => {
      const cur = zoomMode === "fit" ? effectiveZoom : zoomMode;
      const idx = ZOOM_STEPS.findIndex((z) => z >= cur - 0.02);
      const baseIdx = idx === -1 ? ZOOM_STEPS.length - 1 : idx;
      const nextIdx = Math.max(0, Math.min(ZOOM_STEPS.length - 1, baseIdx + delta));
      setZoomMode(ZOOM_STEPS[nextIdx]);
    },
    [zoomMode, effectiveZoom]
  );

  // Auto-resize title textarea
  useLayoutEffect(() => {
    if (formattedPreview) return;
    const el = titleRef.current;
    if (!el) return;
    let disposed = false;
    const resize = () => {
      if (disposed || el.offsetParent === null || el.clientWidth === 0) return;
      const canvas = canvasRef.current;
      const prevScrollTop = canvas?.scrollTop ?? 0;
      el.style.height = "auto";
      const nextH = Math.max(38, el.scrollHeight);
      el.style.height = `${nextH}px`;
      if (canvas && canvas.scrollTop !== prevScrollTop) {
        canvas.scrollTop = prevScrollTop;
      }
      setTitleHeightPx((prev) => (Math.abs(prev - nextH) >= 1 ? nextH : prev));
    };
    resize();
    const rafId = requestAnimationFrame(resize);
    const observer = new ResizeObserver(resize);
    if (el.parentElement) observer.observe(el.parentElement);
    return () => {
      disposed = true;
      cancelAnimationFrame(rafId);
      observer.disconnect();
      el.style.height = "";
    };
  }, [
    activeDraft?.title,
    activeDraft?.id,
    activeDraft?.meta.redHeaderEnabled,
    formattedPreview,
    pageViewMode,
    effectiveZoom,
  ]);

  // Keep mirror scrollTop synced with textarea
  useLayoutEffect(() => {
    if (mirrorRef.current && bodyRef.current) {
      mirrorRef.current.scrollTop = bodyRef.current.scrollTop;
    }
  }, [panelTab, activeDraft?.text, selection, polishingRange, flashRange]);

  const applyImportedDocument = useCallback(
    (parsed: ParsedImportedDocument) => {
      const created = officialDocStore.createDraft({
        title: parsed.title,
        text: parsed.text,
        kind: parsed.kind,
        meta: parsed.meta,
        open: true,
      });
      setPanelTab("proofread");
      setMobileSheetTab("proofread");
      setPanelCollapsed(false);
      ctx.ui.toast(
        t("toast.importSuccess", { title: created.title || parsed.sourceFileName }),
        "success"
      );
      const importScan = scanDraftSecurity(created);
      const allSecretHits = [
        ...(parsed.secretHits ?? []),
        ...importScan.secretHits,
      ];
      if (allSecretHits.length > 0 || importScan.hasSecret) {
        const locations = Array.from(
          new Set(allSecretHits.map((h) => h.location).filter(Boolean))
        ).slice(0, 3);
        const locZh = locations.length > 0 ? `（${locations.join("、")}）` : "";
        const locEn = locations.length > 0 ? ` (${locations.join(", ")})` : "";
        ctx.ui.toast(
          tr(
            `检测到导入文稿含疑似涉密标识${locZh}，请勿发送至外部云端 AI 模型（本地排版、校对与导出完全离线运行）。`,
            `Potential classified markings detected in imported document${locEn}. Do not send to remote AI models; local formatting, proofreading, and export remain offline.`
          ),
          "warning"
        );
      }
    },
    [ctx, t, tr]
  );

  // Handle host fileHandlers openedFile (.docx)
  useEffect(() => {
    if (!openedFile || handledOpenedFileIdRef.current === openedFile.handleId) {
      return;
    }
    handledOpenedFileIdRef.current = openedFile.handleId;
    void (async () => {
      try {
        await officialDocStore.init(ctx);
        const parsed = await importDocumentFromHandle(ctx, openedFile);
        if (!mountedRef.current) return;
        applyImportedDocument(parsed);
      } catch (err) {
        ctx.ui.toast(
          t("toast.importFailed", { message: extractErrorMessage(err) }),
          "error"
        );
      }
    })();
  }, [openedFile, ctx, applyImportedDocument, t]);

  // Subscribe to Tauri native OS file drag-and-drop events
  useEffect(() => {
    const sub = ctx.events.on("host:native-file-drag", (rawPayload) => {
      if (!isNativeFileDragPayload(rawPayload)) return;
      const { kind, paths, x, y } = rawPayload;
      if (kind === "leave") {
        setIsDragOver(false);
        return;
      }

      const rect = rootRef.current?.getBoundingClientRect();
      const inside = Boolean(
        rect &&
          rect.width > 0 &&
          rect.height > 0 &&
          x >= rect.left &&
          x <= rect.right &&
          y >= rect.top &&
          y <= rect.bottom
      );
      if (!inside) {
        setIsDragOver(false);
        return;
      }

      const supportedPaths = paths.filter((p) => {
        const ext = getFileExtension(p);
        return ext === "txt" || ext === "md" || ext === "docx";
      });

      if (kind === "enter" || kind === "over") {
        setIsDragOver(supportedPaths.length > 0);
        return;
      }

      setIsDragOver(false);
      if (supportedPaths.length === 0) return;

      const targetPath = supportedPaths[0];
      const ext = getFileExtension(targetPath);

      if (ext === "docx") {
        ctx.ui.toast(
          tr(
            "桌面端请点击「导入文稿」按钮选择 .docx 文件（支持直接拖入 .txt / .md 文本）",
            'Please click "Import Document" to open .docx files on desktop (.txt / .md support direct drop).'
          ),
          "info"
        );
        return;
      }

      if (!ctx.files.readDroppedTextFile) {
        ctx.ui.toast(
          tr(
            "当前宿主版本不支持读取拖入文本文件，请点击「导入文稿」",
            "Direct file drop is unavailable; use Import Document."
          ),
          "warning"
        );
        return;
      }

      void (async () => {
        try {
          const fileData = await ctx.files.readDroppedTextFile!(targetPath, {
            extensions: [".txt", ".md"],
          });
          if (!mountedRef.current) return;
          const parsed = parseTextFileContent(fileData.content, fileData.name);
          applyImportedDocument(parsed);
        } catch (err) {
          ctx.ui.toast(
            t("toast.importFailed", { message: extractErrorMessage(err) }),
            "error"
          );
        }
      })();
    });

    return () => sub.dispose();
  }, [ctx, applyImportedDocument, t, tr]);

  // Keyboard shortcuts scoped to official-doc editor (never hijack AI Copilot or right-panel inputs)
  useEffect(() => {
    if (!activeDraft) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.defaultPrevented ||
        document.body.dataset.shortcutRecording === "true" ||
        !isPluginActiveRef.current
      ) {
        return;
      }
      const mod = e.ctrlKey || e.metaKey;
      if (!mod || e.altKey) return;
      const root = rootRef.current;
      const targetEl = e.target instanceof Element ? e.target : null;
      const isDocumentFocus =
        !targetEl ||
        targetEl === document.body ||
        targetEl === document.documentElement;
      if (!root || root.offsetParent === null) return;
      if (!isDocumentFocus && !root.contains(targetEl)) return;
      if (document.querySelector('[role="dialog"], [aria-modal="true"]')) return;

      const key = e.key.toLowerCase();
      if (key === "f") {
        e.preventDefault();
        setFindOpen(true);
        requestAnimationFrame(() => findInputRef.current?.focus());
        return;
      }
      if (key === "h") {
        e.preventDefault();
        setFindOpen(true);
        setReplaceOpen(true);
        requestAnimationFrame(() => findInputRef.current?.focus());
        return;
      }
      if (key === "s") {
        e.preventDefault();
        void officialDocStore.flush().then(() => {
          if (officialDocStore.getSnapshot().saveStatus !== "error") {
            ctx.ui.toast(t("toast.saved"), "success");
          }
        });
        return;
      }

      if (targetEl?.closest(".od-panel")) return;
      if (busyRef.current) return;

      if (key === "z" && !e.shiftKey) {
        if (officialDocStore.getSnapshot().canUndo) {
          e.preventDefault();
          officialDocStore.undo();
          setSelection(null);
          setCandidate(null);
          setFloatAnchor(null);
          triggerBodyFlash(null);
        }
        return;
      }
      if ((key === "z" && e.shiftKey) || key === "y") {
        if (officialDocStore.getSnapshot().canRedo) {
          e.preventDefault();
          officialDocStore.redo();
          setSelection(null);
          setCandidate(null);
          setFloatAnchor(null);
          triggerBodyFlash(null);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeDraft?.id, ctx, t]);

  // Dual-engine proofread computation (with Unit Profile custom terms & jianfu check)
  const localIssues = useMemo(
    () => (activeDraft ? runLocalProofread(activeDraft, locale, unitProfile) : []),
    [activeDraft, locale, unitProfile]
  );

  const visibleIssues = useMemo(
    () =>
      activeDraft
        ? mergeAndFilterIssues(
            localIssues,
            activeDraft.aiIssues,
            activeDraft.ignoredFingerprints
          )
        : [],
    [activeDraft, localIssues]
  );

  const paperIssues = useMemo(() => {
    if (proofreadCatFilter === "all") {
      return visibleIssues.filter((issue) =>
        isPaperHighlightCategory(issue.category)
      );
    }
    return visibleIssues.filter(
      (issue) => getIssueGroup(issue) === proofreadCatFilter
    );
  }, [visibleIssues, proofreadCatFilter]);

  const hardErrorCount = useMemo(
    () => visibleIssues.filter((issue) => getIssueGroup(issue) === "hard").length,
    [visibleIssues]
  );

  const draftSecurityScan = useMemo(
    () => (activeDraft ? scanDraftSecurity(activeDraft) : null),
    [activeDraft]
  );

  const securityPassed = Boolean(
    !draftSecurityScan ||
      (!draftSecurityScan.hasSecret && draftSecurityScan.piiHits.length === 0)
  );

  const outlineItems = useMemo<OutlineNavItem[]>(
    () => (activeDraft ? extractOfficialOutline(activeDraft.text) : []),
    [activeDraft?.text]
  );

  const findMatches = useMemo<TextRange[]>(() => {
    if (!activeDraft || !findQuery) return [];
    const haystack = activeDraft.text.toLowerCase();
    const needle = findQuery.toLowerCase();
    if (!needle) return [];
    const matches: TextRange[] = [];
    let pos = 0;
    while (pos <= haystack.length - needle.length) {
      const idx = haystack.indexOf(needle, pos);
      if (idx === -1) break;
      matches.push({ start: idx, end: idx + needle.length });
      pos = idx + Math.max(1, needle.length);
      if (matches.length >= 500) break;
    }
    return matches;
  }, [activeDraft?.text, findQuery]);

  const homeKindMismatch = useMemo(
    () =>
      homeMode === "draft"
        ? detectDocKindMismatch(homeKind, homeInput, isEn)
        : null,
    [homeMode, homeKind, homeInput, isEn]
  );

  const filteredIndex = useMemo(() => {
    const q = homeSearchQuery.trim().toLowerCase();
    const list = state.index.filter((entry) => {
      if (homeFilterKind !== "all" && entry.kind !== homeFilterKind) {
        return false;
      }
      if (!q) return true;
      return (
        entry.title.toLowerCase().includes(q) ||
        entry.docNo.toLowerCase().includes(q) ||
        entry.excerpt.toLowerCase().includes(q)
      );
    });
    return [...list].sort(
      (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))
    );
  }, [state.index, homeSearchQuery, homeFilterKind]);

  const hasUnitDefaults = useMemo(
    () =>
      Boolean(
        unitProfile.defaultHeader.trim() ||
          unitProfile.defaultDocNoPrefix.trim() ||
          unitProfile.defaultSigner.trim() ||
          unitProfile.defaultPrintInfo.trim()
      ),
    [unitProfile]
  );

  const handleApplyUnitDefaults = useCallback(() => {
    if (!activeDraft || !hasUnitDefaults) return;
    const patch: Partial<OfficialDocMeta> = {};
    if (unitProfile.defaultHeader.trim()) {
      patch.header = unitProfile.defaultHeader.trim();
      if (!activeDraft.meta.redHeaderEnabled) {
        patch.redHeaderEnabled = true;
        patch.layoutPreset =
          activeDraft.meta.layoutPreset && activeDraft.meta.layoutPreset !== "plain"
            ? activeDraft.meta.layoutPreset
            : inferLayoutPresetForKind(activeDraft.kind, true);
      }
    }
    if (unitProfile.defaultDocNoPrefix.trim() && !activeDraft.meta.docNo.trim()) {
      const year = new Date().getFullYear();
      patch.docNo = `${unitProfile.defaultDocNoPrefix.trim()}〔${year}〕号`;
    }
    if (unitProfile.defaultSigner.trim()) {
      patch.signer = unitProfile.defaultSigner.trim();
    }
    if (unitProfile.defaultPrintInfo.trim()) {
      patch.printInfo = unitProfile.defaultPrintInfo.trim();
    }
    officialDocStore.updateActiveDraft(
      {
        meta: {
          ...activeDraft.meta,
          ...patch,
        },
      },
      { immediateHistory: true }
    );
    ctx.ui.toast(
      tr("已套用本单位默认版头要素", "Applied unit profile header defaults"),
      "success"
    );
  }, [activeDraft, hasUnitDefaults, unitProfile, ctx, tr]);

  const placeholders = useMemo<PlaceholderOccurrence[]>(
    () => (activeDraft ? findPlaceholdersInText(activeDraft.text) : []),
    [activeDraft?.text]
  );

  const localIssueCount = useMemo(
    () => visibleIssues.filter((i) => i.source === "local").length,
    [visibleIssues]
  );
  const aiIssueCount = useMemo(
    () => visibleIssues.filter((i) => i.source === "ai").length,
    [visibleIssues]
  );

  // Active paragraph range at caret
  const paragraphRange = useMemo(
    () =>
      activeDraft
        ? resolveParagraphRangeAtCaret(activeDraft.text, caretPos)
        : null,
    [activeDraft?.text, caretPos]
  );

  const effectiveWriteScope = useMemo<{
    kind: "selection" | "paragraph" | "full";
    range: TextRange;
  }>(() => {
    const bodyLen = activeDraft?.text.length ?? 0;
    if (selection && selection.end > selection.start && selection.end <= bodyLen) {
      return { kind: "selection", range: selection };
    }
    if (preferParagraphScope && paragraphRange && paragraphRange.end <= bodyLen) {
      return { kind: "paragraph", range: paragraphRange };
    }
    return { kind: "full", range: { start: 0, end: bodyLen } };
  }, [activeDraft?.text.length, selection, preferParagraphScope, paragraphRange]);

  const effectiveScopeCharCount = useMemo(() => {
    if (!activeDraft) return 0;
    return countBodyCharacters(
      activeDraft.text.slice(
        effectiveWriteScope.range.start,
        effectiveWriteScope.range.end
      )
    );
  }, [activeDraft?.text, effectiveWriteScope]);

  // Mirror highlight segments (overlap-safe, with quiet paper highlights + polishing shimmer + accepted flash!)
  const highlightSegments = useMemo(() => {
    if (!activeDraft) return [];
    const issuesForMirror = panelTab === "proofread" ? paperIssues : [];
    const selForMirror =
      panelTab === "write" && effectiveWriteScope.kind !== "full"
        ? effectiveWriteScope.range
        : null;
    return resolveBodyHighlightSegments(
      activeDraft.text,
      issuesForMirror,
      selForMirror,
      polishingRange,
      flashRange
    );
  }, [
    activeDraft?.text,
    panelTab,
    paperIssues,
    effectiveWriteScope,
    polishingRange,
    flashRange,
  ]);

  // One-time privacy confirmation before first AI invocation (re-entrancy guarded)
  const ensurePrivacyConfirmed = useCallback(async (): Promise<boolean> => {
    if (officialDocStore.getSnapshot().privacyAcknowledged) {
      return true;
    }
    if (privacyPromptInFlightRef.current) {
      return false;
    }
    privacyPromptInFlightRef.current = true;
    try {
      const ok = await ctx.ui.confirm({
        title: tr("使用宿主 AI 模型？", "Use host AI model?"),
        description: tr(
          "仅在你主动点击 AI 起草、润色或深度校对时，才会将相关正文发送给当前配置的模型（可能为远程服务）。请勿提交涉密材料。确认后本次及后续不再重复弹窗。",
          "Text is sent to your configured model only when you trigger AI Draft, Rewrite, or Deep Proofread. Do not submit confidential material. You will not be asked again."
        ),
      });
      if (ok) {
        officialDocStore.acknowledgePrivacy();
      }
      return ok;
    } finally {
      privacyPromptInFlightRef.current = false;
    }
  }, [ctx, tr]);

  const assertRealModelOutput = useCallback(
    (modelLabel?: string) => {
      if (/离线演示/.test(modelLabel ?? "")) {
        throw new Error(
          tr(
            "请先在「系统设置 → AI 模型配置」启用真实模型，已拦截离线演示文案。",
            "Please configure a real AI model in Settings first; offline demo text was discarded."
          )
        );
      }
    },
    [tr]
  );

  const combinedHomeReference = useMemo(() => {
    const chunks: string[] = [];
    homeRefFiles.forEach((f, idx) => {
      const tag = f.source === "note" ? "参考笔记" : "参考资料";
      chunks.push(`【${tag} ${idx + 1}：${f.name}】\n${f.content}`);
    });
    if (homeReference.trim()) {
      chunks.push(`【补充参考文本】\n${homeReference.trim()}`);
    }
    return chunks.join("\n\n");
  }, [homeRefFiles, homeReference]);

  const handleOpenNotePicker = async (target: "home" | "editor" = "home") => {
    setNotePickerTarget(target);
    setNotePickerOpen(true);
    setNotePickerQuery("");
    const currentRefs =
      target === "editor"
        ? (activeDraft?.references ?? [])
        : homeRefFiles;
    setNotePickerSelectedIds(
      currentRefs
        .filter((f) => f.source === "note" && f.noteId)
        .map((f) => f.noteId as string)
    );
    setNotePickerLoading(true);
    try {
      const list = await ctx.crossPlugin.call<
        string,
        Array<{
          id: string;
          title: string;
          folderName: string;
          wordCount: number;
          snippet: string;
          updatedLabel: string;
        }>
      >("com.uoffice.notes", "listNotes", "");
      if (!mountedRef.current) return;
      setNotePickerItems(Array.isArray(list) ? list : []);
    } catch {
      if (!mountedRef.current) return;
      setNotePickerItems([]);
      ctx.ui.toast(
        tr(
          "未检测到已启用的内置笔记本，无法读取本地笔记。",
          "Built-in Notes plugin is unavailable."
        ),
        "warning"
      );
    } finally {
      if (mountedRef.current) setNotePickerLoading(false);
    }
  };

  const handleConfirmNotePicker = async () => {
    if (notePickerImporting) return;
    setNotePickerImporting(true);
    try {
      const selectedSet = new Set(notePickerSelectedIds);
      const sourcePool =
        notePickerTarget === "editor"
          ? (officialDocStore.getSnapshot().activeDraft?.references ?? [])
          : homeRefFiles;
      const existingNotesById = new Map(
        sourcePool
          .filter((f) => f.source === "note" && f.noteId)
          .map((f) => [f.noteId as string, f])
      );
      const loadedNotes: DraftReferenceItem[] = [];
      let skippedCount = 0;

      for (const noteId of notePickerSelectedIds) {
        const cached = existingNotesById.get(noteId);
        if (cached) {
          loadedNotes.push(cached);
          continue;
        }
        const detail = await ctx.crossPlugin.call<
          string,
          { id?: string; title?: string; markdown?: string; locked?: boolean } | null
        >("com.uoffice.notes", "readNoteById", noteId);
        if (!detail || detail.locked || typeof detail.markdown !== "string") {
          skippedCount += 1;
          continue;
        }
        const content = detail.markdown.trim();
        if (!content) {
          skippedCount += 1;
          continue;
        }
        const name = detail.title?.trim() || tr("未命名笔记", "Untitled Note");
        loadedNotes.push({
          id: `note-ref-${noteId}`,
          name,
          content,
          charCount: content.replace(/\s/g, "").length,
          source: "note",
          noteId,
        });
      }

      if (!mountedRef.current) return;
      if (notePickerTarget === "editor") {
        const curDraft = officialDocStore.getSnapshot().activeDraft;
        if (curDraft) {
          const nonNotes = (curDraft.references ?? []).filter(
            (f) => f.source !== "note"
          );
          const retained = loadedNotes.filter(
            (n) => n.noteId && selectedSet.has(n.noteId)
          );
          officialDocStore.setDraftReferences([...nonNotes, ...retained]);
        }
      } else {
        setHomeRefFiles((prev) => {
          const nonNotes = prev.filter((f) => f.source !== "note");
          const retained = loadedNotes
            .filter((n) => n.noteId && selectedSet.has(n.noteId))
            .map((n) => ({
              id: n.id,
              name: n.name,
              content: n.content,
              charCount: n.charCount,
              source: "note" as const,
              noteId: n.noteId,
            }));
          return [...nonNotes, ...retained];
        });
        setHomeRefOpen(true);
      }
      setNotePickerOpen(false);
      if (loadedNotes.length > 0) {
        ctx.ui.toast(
          tr(
            `已将 ${loadedNotes.length} 篇本地笔记挂入参考资料${skippedCount > 0 ? `（跳过 ${skippedCount} 篇锁定或空笔记）` : ""}`,
            `Attached ${loadedNotes.length} local note(s) as reference${skippedCount > 0 ? ` (skipped ${skippedCount} locked/empty)` : ""}`
          ),
          "success"
        );
      } else if (skippedCount > 0) {
        ctx.ui.toast(
          tr(
            `所选的 ${skippedCount} 篇笔记已锁定、已删除或正文为空，未挂入参考资料。`,
            `Skipped ${skippedCount} locked, deleted, or empty note(s).`
          ),
          "warning"
        );
      }
    } catch (err) {
      ctx.ui.toast(
        tr(
          `读取本地笔记失败：${extractErrorMessage(err)}`,
          `Failed to load local notes: ${extractErrorMessage(err)}`
        ),
        "error"
      );
    } finally {
      if (mountedRef.current) setNotePickerImporting(false);
    }
  };

  const handleEditorUploadReferenceFiles = async () => {
    if (!activeDraft || refUploading || anyWriteBusy) return;
    setRefUploading(true);
    try {
      const picked = await pickReferenceFiles(ctx);
      if (!mountedRef.current || picked.length === 0) return;
      const cur = officialDocStore.getSnapshot().activeDraft?.references ?? [];
      const byKey = new Map<string, DraftReferenceItem>(
        cur.map((item) => [`${item.source ?? "file"}:${item.name}`, item])
      );
      for (const item of picked) {
        byKey.set(`${item.source ?? "file"}:${item.name}`, {
          id: item.id,
          name: item.name,
          content: item.content,
          charCount: item.charCount,
          source: item.source ?? "file",
          noteId: item.noteId,
        });
      }
      officialDocStore.setDraftReferences(Array.from(byKey.values()));
      ctx.ui.toast(
        tr(
          `已将 ${picked.length} 份资料保存至本文参考资料`,
          `Added ${picked.length} reference file(s) to draft`
        ),
        "success"
      );
      const flaggedFiles = picked
        .map((file) => {
          const scan = scanTextSecurity(file.content, file.name);
          const hits = [...(file.secretHits ?? []), ...scan.secretHits];
          if (hits.length === 0 && !scan.hasSecret) return null;
          const locs = Array.from(
            new Set(hits.map((h) => h.location).filter(Boolean))
          ).slice(0, 2);
          return locs.length > 0 ? `${file.name}（${locs.join("、")}）` : file.name;
        })
        .filter((x): x is string => Boolean(x));
      if (flaggedFiles.length > 0) {
        ctx.ui.toast(
          tr(
            `参考资料含疑似涉密标识：${flaggedFiles.join("、")}，请勿随 AI 请求发送至外部云端模型。`,
            `Potential classified markings detected in reference file(s): ${flaggedFiles.join(", ")}. Do not send to remote AI models.`
          ),
          "warning"
        );
      }
    } catch (err) {
      ctx.ui.toast(
        tr(
          `读取参考资料失败：${extractErrorMessage(err)}`,
          `Failed to read reference files: ${extractErrorMessage(err)}`
        ),
        "error"
      );
    } finally {
      if (mountedRef.current) setRefUploading(false);
    }
  };

  const handleRemoveDraftReference = (refId: string) => {
    if (!activeDraft) return;
    const nextRefs = (activeDraft.references ?? []).filter((r) => r.id !== refId);
    officialDocStore.setDraftReferences(nextRefs);
  };

  const handleUploadReferenceFiles = async () => {
    if (refUploading || writeBusy) return;
    setRefUploading(true);
    try {
      const picked = await pickReferenceFiles(ctx);
      if (!mountedRef.current || picked.length === 0) return;
      setHomeRefFiles((prev) => {
        const byKey = new Map(
          prev.map((item) => [`${item.source ?? "file"}:${item.name}`, item])
        );
        for (const item of picked) {
          byKey.set(`${item.source ?? "file"}:${item.name}`, item);
        }
        return Array.from(byKey.values());
      });
      setHomeRefOpen(true);
      ctx.ui.toast(
        tr(
          `已上传 ${picked.length} 份参考资料`,
          `Uploaded ${picked.length} reference file(s)`
        ),
        "success"
      );
      const flaggedFiles = picked
        .map((file) => {
          const scan = scanTextSecurity(file.content, file.name);
          const hits = [...(file.secretHits ?? []), ...scan.secretHits];
          if (hits.length === 0 && !scan.hasSecret) return null;
          const locs = Array.from(
            new Set(hits.map((h) => h.location).filter(Boolean))
          ).slice(0, 2);
          return locs.length > 0 ? `${file.name}（${locs.join("、")}）` : file.name;
        })
        .filter((x): x is string => Boolean(x));
      if (flaggedFiles.length > 0) {
        ctx.ui.toast(
          tr(
            `参考资料含疑似涉密标识：${flaggedFiles.join("、")}，请勿随 AI 请求发送至外部云端模型。`,
            `Potential classified markings detected in reference file(s): ${flaggedFiles.join(", ")}. Do not send to remote AI models.`
          ),
          "warning"
        );
      }
    } catch (err) {
      ctx.ui.toast(
        tr(
          `读取参考资料失败：${extractErrorMessage(err)}`,
          `Failed to read reference files: ${extractErrorMessage(err)}`
        ),
        "error"
      );
    } finally {
      if (mountedRef.current) setRefUploading(false);
    }
  };

  const handleApplyOfficialFormat = (
    explicitPreset?: OfficialLayoutPreset,
    formatStylePatch?: Partial<OfficialFormatStyle>
  ) => {
    if (!activeDraft || anyWriteBusy || aiProofreadBusy) return;
    const formatted = applyOfficialDocFormat(
      activeDraft,
      explicitPreset,
      formatStylePatch
    );
    officialDocStore.updateActiveDraft(
      {
        kind: formatted.kind,
        title: formatted.title,
        text: formatted.text,
        meta: formatted.meta,
      },
      { immediateHistory: true }
    );
    setOpenMenuId("");
    ctx.ui.toast(formatted.changes.slice(0, 4).join(" · "), "success");
  };

  const handleUpdateFormatStyle = (patch: Partial<OfficialFormatStyle>) => {
    if (!activeDraft || anyWriteBusy || aiProofreadBusy) return;
    const merged = resolveOfficialFormatStyle({
      ...activeDraft.meta,
      formatStyle: {
        ...resolveOfficialFormatStyle(activeDraft.meta),
        ...patch,
      },
    });
    officialDocStore.updateActiveDraft(
      {
        meta: {
          ...activeDraft.meta,
          formatStyle: merged,
        },
      },
      { immediateHistory: true }
    );
  };

  const buildHomeDraftReferences = useCallback((): DraftReferenceItem[] => {
    const items: DraftReferenceItem[] = homeRefFiles.map((f) => ({
      id: f.id,
      name: f.name,
      content: f.content,
      charCount: f.charCount,
      source: f.source ?? "file",
      noteId: f.noteId,
    }));
    const pasted = homeReference.trim();
    if (pasted) {
      items.push({
        id: `paste-ref-${Date.now().toString(36)}`,
        name: tr("补充参考文本", "Pasted Reference"),
        content: pasted,
        charCount: countBodyCharacters(pasted),
        source: "paste",
      });
    }
    return items;
  }, [homeRefFiles, homeReference, tr]);

  const scanHomeInputAndRefs = useCallback(
    (promptText: string, refText: string) => {
      const combined = refText ? `${promptText}\n\n${refText}` : promptText;
      return scanTextSecurity(
        combined,
        tr("起草要点与参考资料", "Prompt & References")
      );
    },
    [tr]
  );

  // Home: AI Draft from key points (with doc-kind skeleton, length tier, unit profile & persisted references)
  const handleHomeAiDraft = async () => {
    const prompt = homeInput.trim();
    if (!prompt || anyWriteBusy) return;
    if (!ctx.ai.inlineGenerate) {
      ctx.ui.toast(t("ai.unavailable"), "warning");
      return;
    }

    const secScan = scanHomeInputAndRefs(prompt, combinedHomeReference);
    const secApproval = await requestSecurityApproval(secScan, prompt);
    if (!secApproval.approved) return;
    const promptToSend =
      secApproval.redactedText !== undefined
        ? secApproval.redactedText
        : prompt;
    const refToSend =
      secApproval.redactedText !== undefined && combinedHomeReference
        ? redactPiiInText(combinedHomeReference).redacted
        : combinedHomeReference;

    if (!(await ensurePrivacyConfirmed())) return;
    if (!mountedRef.current || officialDocStore.getSnapshot().activeDraftId !== null) {
      return;
    }

    const controller = new AbortController();
    writeAbortRef.current = controller;
    setWriteBusy(true);
    setWriteBusyMode("draft");
    setStreamingText("");

    try {
      const built = buildComposePrompt({
        kind: homeKind,
        topic: promptToSend,
        length: homeLength,
        reference: refToSend,
        unitProfileBlock,
      });

      const result = await ctx.ai.inlineGenerate({
        kind: "text",
        content: built.content,
        instruction: built.instruction,
        signal: controller.signal,
        onDelta: (_delta, full) => {
          if (
            mountedRef.current &&
            writeAbortRef.current === controller &&
            !controller.signal.aborted
          ) {
            setStreamingText(cleanDraftOutput(full));
          }
        },
      });

      if (
        controller.signal.aborted ||
        result.aborted ||
        !mountedRef.current ||
        writeAbortRef.current !== controller ||
        officialDocStore.getSnapshot().activeDraftId !== null
      ) {
        return;
      }
      assertRealModelOutput(result.modelLabel);

      const cleaned = cleanDraftOutput(result.text);
      if (!cleaned) {
        throw new Error(t("ai.emptyResult"));
      }

      const lines = cleaned.split(/\r?\n/);
      const firstLine = lines[0]?.trim() ?? "";
      const rest = lines.slice(1).join("\n").trim();
      const title = rest ? firstLine.replace(/^#+\s*/, "") : "";
      const body = rest || cleaned;

      officialDocStore.createDraft({
        title,
        text: body,
        kind: homeKind,
        references: buildHomeDraftReferences(),
        open: true,
      });
      setHomeInput("");
      setHomeReference("");
      setHomeRefFiles([]);
      setHomeRefPasteOpen(false);
      setNotePickerSelectedIds([]);
      setHomeRefOpen(false);
      setOutlineProposals([]);
      setPanelTab("proofread");
      setMobileSheetTab("proofread");
      setPanelCollapsed(false);
    } catch (err) {
      if (!controller.signal.aborted && writeAbortRef.current === controller) {
        ctx.ui.toast(extractErrorMessage(err), "error");
      }
    } finally {
      if (writeAbortRef.current === controller) {
        writeAbortRef.current = null;
        if (mountedRef.current) {
          setWriteBusy(false);
          setWriteBusyMode(null);
          setStreamingText("");
        }
      }
    }
  };

  // Home: Optional Outline-First Generation (3 Heading Styles)
  const handleHomeGenerateOutline = async () => {
    const prompt = homeInput.trim();
    if (!prompt || anyWriteBusy) return;
    if (!ctx.ai.inlineGenerate) {
      ctx.ui.toast(t("ai.unavailable"), "warning");
      return;
    }

    const secScan = scanHomeInputAndRefs(prompt, combinedHomeReference);
    const secApproval = await requestSecurityApproval(secScan, prompt);
    if (!secApproval.approved) return;
    const promptToSend =
      secApproval.redactedText !== undefined
        ? secApproval.redactedText
        : prompt;
    const refToSend =
      secApproval.redactedText !== undefined && combinedHomeReference
        ? redactPiiInText(combinedHomeReference).redacted
        : combinedHomeReference;

    if (!(await ensurePrivacyConfirmed())) return;
    if (!mountedRef.current || officialDocStore.getSnapshot().activeDraftId !== null) {
      return;
    }

    const controller = new AbortController();
    writeAbortRef.current = controller;
    setWriteBusy(true);
    setWriteBusyMode("outline");
    setStreamingText("");

    try {
      const built = buildOutlinePrompt({
        kind: homeKind,
        topic: promptToSend,
        length: homeLength,
        reference: refToSend,
        unitProfileBlock,
      });

      const result = await ctx.ai.inlineGenerate({
        kind: "text",
        content: built.content,
        instruction: built.instruction,
        signal: controller.signal,
        onDelta: (_delta, full) => {
          if (
            mountedRef.current &&
            writeAbortRef.current === controller &&
            !controller.signal.aborted
          ) {
            setStreamingText(full);
          }
        },
      });

      if (
        controller.signal.aborted ||
        result.aborted ||
        !mountedRef.current ||
        writeAbortRef.current !== controller ||
        officialDocStore.getSnapshot().activeDraftId !== null
      ) {
        return;
      }
      assertRealModelOutput(result.modelLabel);

      const proposals = parseOutlineProposals(
        result.text,
        prompt.slice(0, 32)
      );
      if (proposals.length === 0) {
        throw new Error(
          tr("未能解析出有效提纲方案，请重试。", "Could not parse outline proposals; please retry.")
        );
      }
      setOutlineProposals(proposals);
      setSelectedOutlineIdx(0);
    } catch (err) {
      if (!controller.signal.aborted && writeAbortRef.current === controller) {
        ctx.ui.toast(extractErrorMessage(err), "error");
      }
    } finally {
      if (writeAbortRef.current === controller) {
        writeAbortRef.current = null;
        if (mountedRef.current) {
          setWriteBusy(false);
          setWriteBusyMode(null);
          setStreamingText("");
        }
      }
    }
  };

  // Home: Expand Selected Outline Proposal into Full Draft
  const handleExpandOutline = async (proposal: OutlineProposal) => {
    const prompt = homeInput.trim() || proposal.title.trim();
    if (!prompt || anyWriteBusy) return;
    if (!ctx.ai.inlineGenerate) {
      ctx.ui.toast(t("ai.unavailable"), "warning");
      return;
    }

    const secScan = scanHomeInputAndRefs(prompt, combinedHomeReference);
    const secApproval = await requestSecurityApproval(secScan, prompt);
    if (!secApproval.approved) return;
    const promptToSend =
      secApproval.redactedText !== undefined
        ? secApproval.redactedText
        : prompt;
    const refToSend =
      secApproval.redactedText !== undefined && combinedHomeReference
        ? redactPiiInText(combinedHomeReference).redacted
        : combinedHomeReference;

    if (!(await ensurePrivacyConfirmed())) return;
    if (!mountedRef.current || officialDocStore.getSnapshot().activeDraftId !== null) {
      return;
    }

    const controller = new AbortController();
    writeAbortRef.current = controller;
    setWriteBusy(true);
    setWriteBusyMode("expand");
    setStreamingText("");

    try {
      const built = buildComposeFromOutlinePrompt({
        kind: homeKind,
        topic: promptToSend,
        length: homeLength,
        proposal,
        reference: refToSend,
        unitProfileBlock,
      });

      const result = await ctx.ai.inlineGenerate({
        kind: "text",
        content: built.content,
        instruction: built.instruction,
        signal: controller.signal,
        onDelta: (_delta, full) => {
          if (
            mountedRef.current &&
            writeAbortRef.current === controller &&
            !controller.signal.aborted
          ) {
            setStreamingText(cleanDraftOutput(full));
          }
        },
      });

      if (
        controller.signal.aborted ||
        result.aborted ||
        !mountedRef.current ||
        writeAbortRef.current !== controller ||
        officialDocStore.getSnapshot().activeDraftId !== null
      ) {
        return;
      }
      assertRealModelOutput(result.modelLabel);

      const cleaned = cleanDraftOutput(result.text);
      if (!cleaned) {
        throw new Error(t("ai.emptyResult"));
      }

      const lines = cleaned.split(/\r?\n/);
      const firstLine = lines[0]?.trim() ?? "";
      const rest = lines.slice(1).join("\n").trim();
      const title = (rest ? firstLine.replace(/^#+\s*/, "") : "") || proposal.title;
      const body = rest || cleaned;

      officialDocStore.createDraft({
        title,
        text: body,
        kind: homeKind,
        references: buildHomeDraftReferences(),
        open: true,
      });
      setHomeInput("");
      setHomeReference("");
      setHomeRefFiles([]);
      setHomeRefPasteOpen(false);
      setNotePickerSelectedIds([]);
      setHomeRefOpen(false);
      setOutlineProposals([]);
      setPanelTab("proofread");
      setMobileSheetTab("proofread");
      setPanelCollapsed(false);
    } catch (err) {
      if (!controller.signal.aborted && writeAbortRef.current === controller) {
        ctx.ui.toast(extractErrorMessage(err), "error");
      }
    } finally {
      if (writeAbortRef.current === controller) {
        writeAbortRef.current = null;
        if (mountedRef.current) {
          setWriteBusy(false);
          setWriteBusyMode(null);
          setStreamingText("");
        }
      }
    }
  };

  // Editor: AI Rewrite / Polish / De-AI / Direct / Expand / Shorten / Continue (context-aware + shimmer)
  const handleEditorAiWrite = async (
    overrideAction?: AiRewriteActionId,
    overrideRange?: TextRange,
    overrideNote?: string
  ) => {
    if (!activeDraft || anyWriteBusy || aiProofreadBusy) return;
    const actionToRun = overrideAction ?? writeAction;
    const noteToUse = overrideNote ?? writeNote;
    const range: TextRange = overrideRange ?? effectiveWriteScope.range;
    const source = activeDraft.text.slice(range.start, range.end).trim();

    if (!source) {
      ctx.ui.toast(t("error.emptyContent"), "warning");
      return;
    }
    if (actionToRun === "revise" && !noteToUse.trim()) {
      ctx.ui.toast(
        tr("请先输入修改要求或点击上方风格胶囊。", "Enter revision instructions or select a preset chip."),
        "info"
      );
      return;
    }
    if (!ctx.ai.inlineGenerate) {
      ctx.ui.toast(t("ai.unavailable"), "warning");
      return;
    }
    const baseDraftId = activeDraft.id;
    const baseTextSnapshot = activeDraft.text;

    const secScan = mergeSecurityScans(
      scanDraftSecurity(activeDraft),
      scanTextSecurity(noteToUse || "", tr("修改要求", "Revision Instruction"))
    );
    const secApproval = await requestSecurityApproval(secScan, baseTextSnapshot);
    if (!secApproval.approved) return;

    if (!(await ensurePrivacyConfirmed())) return;
    if (
      !mountedRef.current ||
      officialDocStore.getSnapshot().activeDraftId !== baseDraftId ||
      officialDocStore.getSnapshot().activeDraft?.text !== baseTextSnapshot
    ) {
      return;
    }

    const titleRedacted =
      secApproval.redactedText !== undefined
        ? redactPiiInText(activeDraft.title)
        : null;
    const aiDraft =
      secApproval.redactedText !== undefined
        ? {
            ...activeDraft,
            title: titleRedacted ? titleRedacted.redacted : activeDraft.title,
            text: secApproval.redactedText,
          }
        : activeDraft;
    const aiRange =
      secApproval.redactedText !== undefined
        ? remapRangeAfterRedact(
            range,
            secApproval.piiHits ?? secScan.piiHits,
            aiDraft.text.length
          )
        : range;
    const instructionRedacted =
      secApproval.redactedText !== undefined && noteToUse
        ? redactPiiInText(noteToUse)
        : null;
    const aiInstruction = instructionRedacted
      ? instructionRedacted.redacted
      : noteToUse;
    const allUnmaskHits: PiiHit[] =
      secApproval.redactedText !== undefined
        ? [
            ...(secApproval.piiHits ?? []),
            ...(titleRedacted?.hits ?? []),
            ...(instructionRedacted?.hits ?? []),
          ]
        : [];

    const controller = new AbortController();
    writeAbortRef.current = controller;
    const isContinue = actionToRun === "continue";
    const originalSlice = baseTextSnapshot.slice(range.start, range.end);

    setFloatAnchor(null);
    setWriteBusy(true);
    setStreamingText("");
    setCandidate(null);
    if (!isContinue) {
      setPolishingRange(range);
    }

    try {
      const built = buildRewritePrompt({
        action: actionToRun,
        draft: aiDraft,
        range: aiRange,
        instruction: aiInstruction,
        unitProfileBlock,
      });

      const result = await ctx.ai.inlineGenerate({
        kind: "text",
        docTitle: aiDraft.title,
        content: built.content,
        instruction: built.instruction,
        signal: controller.signal,
        onDelta: (_delta, full) => {
          if (
            mountedRef.current &&
            writeAbortRef.current === controller &&
            !controller.signal.aborted
          ) {
            setStreamingText(stripAiWrapping(full));
          }
        },
      });

      if (
        controller.signal.aborted ||
        result.aborted ||
        !mountedRef.current ||
        writeAbortRef.current !== controller ||
        officialDocStore.getSnapshot().activeDraftId !== baseDraftId
      ) {
        return;
      }
      assertRealModelOutput(result.modelLabel);

      const cleanedRaw = isContinue
        ? cleanContinueOutput(result.text, baseTextSnapshot.slice(0, range.end))
        : cleanRewriteOutput(actionToRun, result.text, originalSlice);

      if (!cleanedRaw) {
        throw new Error(t("ai.emptyResult"));
      }

      const cleaned =
        allUnmaskHits.length > 0
          ? unmaskRedactedText(cleanedRaw, allUnmaskHits)
          : cleanedRaw;

      if (!isContinue && cleaned === originalSlice) {
        ctx.ui.toast(
          tr("AI 认为该段表述已较规范，未作改动。", "AI found no changes needed for this passage."),
          "info"
        );
        return;
      }

      const targetRange: TextRange = isContinue
        ? { start: range.end, end: range.end }
        : range;

      candidateIdSeqRef.current += 1;
      setCandidate({
        id: candidateIdSeqRef.current,
        draftId: baseDraftId,
        action: actionToRun,
        note: noteToUse,
        sourceRange: range,
        range: targetRange,
        original: isContinue ? "" : originalSlice,
        output: isContinue ? `\n${cleaned}` : cleaned,
        isContinue,
      });
    } catch (err) {
      if (!controller.signal.aborted && writeAbortRef.current === controller) {
        ctx.ui.toast(extractErrorMessage(err), "error");
      }
    } finally {
      if (writeAbortRef.current === controller) {
        writeAbortRef.current = null;
        if (mountedRef.current) {
          setWriteBusy(false);
          setPolishingRange(null);
          setStreamingText("");
        }
      }
    }
  };

  // Follow-up refinement inside candidate review card ("追改一句")
  const handleFollowUpCandidate = async (
    followUpInstruction: string
  ): Promise<boolean> => {
    if (!activeDraft || !candidate || anyWriteBusy || aiProofreadBusy) return false;
    if (!ctx.ai.inlineGenerate) {
      ctx.ui.toast(t("ai.unavailable"), "warning");
      return false;
    }

    const startedDraftId = activeDraft.id;
    const startedCandidateId = candidate.id;

    const secScan = mergeSecurityScans(
      scanDraftSecurity(activeDraft),
      scanTextSecurity(
        followUpInstruction || "",
        tr("追改要求", "Follow-up Instruction")
      )
    );
    const secApproval = await requestSecurityApproval(secScan, activeDraft.text);
    if (!secApproval.approved) return false;
    if (
      !mountedRef.current ||
      officialDocStore.getSnapshot().activeDraftId !== startedDraftId
    ) {
      return false;
    }

    const titleRedacted =
      secApproval.redactedText !== undefined
        ? redactPiiInText(activeDraft.title)
        : null;
    const aiDraft =
      secApproval.redactedText !== undefined
        ? {
            ...activeDraft,
            title: titleRedacted ? titleRedacted.redacted : activeDraft.title,
            text: secApproval.redactedText,
          }
        : activeDraft;
    const aiRange =
      secApproval.redactedText !== undefined
        ? remapRangeAfterRedact(
            candidate.sourceRange,
            secApproval.piiHits ?? secScan.piiHits,
            aiDraft.text.length
          )
        : candidate.sourceRange;
    const origRedacted =
      secApproval.redactedText !== undefined
        ? redactPiiInText(candidate.original)
        : null;
    const candRedacted =
      secApproval.redactedText !== undefined
        ? redactPiiInText(candidate.output.trim())
        : null;
    const instrRedacted =
      secApproval.redactedText !== undefined && followUpInstruction
        ? redactPiiInText(followUpInstruction)
        : null;
    const aiOriginal = origRedacted ? origRedacted.redacted : candidate.original;
    const aiCandidateText = candRedacted
      ? candRedacted.redacted
      : candidate.output.trim();
    const aiFollowUpInstruction = instrRedacted
      ? instrRedacted.redacted
      : followUpInstruction;
    const allUnmaskHits: PiiHit[] =
      secApproval.redactedText !== undefined
        ? [
            ...(secApproval.piiHits ?? []),
            ...(titleRedacted?.hits ?? []),
            ...(origRedacted?.hits ?? []),
            ...(candRedacted?.hits ?? []),
            ...(instrRedacted?.hits ?? []),
          ]
        : [];

    const controller = new AbortController();
    writeAbortRef.current = controller;
    setFollowUpBusy(true);

    try {
      const built = buildFollowUpPrompt({
        draft: aiDraft,
        range: aiRange,
        original: aiOriginal,
        candidate: aiCandidateText,
        followUpInstruction: aiFollowUpInstruction,
        isContinue: candidate.isContinue,
        unitProfileBlock,
      });

      const result = await ctx.ai.inlineGenerate({
        kind: "text",
        docTitle: aiDraft.title,
        content: built.content,
        instruction: built.instruction,
        signal: controller.signal,
      });

      if (
        controller.signal.aborted ||
        result.aborted ||
        !mountedRef.current ||
        writeAbortRef.current !== controller ||
        officialDocStore.getSnapshot().activeDraftId !== startedDraftId
      ) {
        return false;
      }
      assertRealModelOutput(result.modelLabel);

      const cleanedRaw = candidate.isContinue
        ? cleanContinueOutput(
            result.text,
            activeDraft.text.slice(0, candidate.sourceRange.end)
          )
        : cleanRewriteOutput("revise", result.text, candidate.original);

      if (!cleanedRaw) {
        throw new Error(t("ai.emptyResult"));
      }

      const cleaned =
        allUnmaskHits.length > 0
          ? unmaskRedactedText(cleanedRaw, allUnmaskHits)
          : cleanedRaw;

      let updatedExisting = false;
      setCandidate((prev) => {
        if (!prev || prev.id !== startedCandidateId) return prev;
        updatedExisting = true;
        return {
          ...prev,
          output: prev.isContinue ? `\n${cleaned}` : cleaned,
        };
      });
      if (updatedExisting) {
        ctx.ui.toast(tr("已按追改要求更新建议。", "Updated suggestion."), "success");
      }
      return updatedExisting;
    } catch (err) {
      if (!controller.signal.aborted && writeAbortRef.current === controller) {
        ctx.ui.toast(extractErrorMessage(err), "error");
      }
      return false;
    } finally {
      if (writeAbortRef.current === controller) {
        writeAbortRef.current = null;
        if (mountedRef.current) {
          setFollowUpBusy(false);
        }
      }
    }
  };

  // Quick tools: 3 titles & executive summary
  const handleGenerateTitles = async () => {
    if (!activeDraft || !activeDraft.text.trim() || anyWriteBusy || aiProofreadBusy) return;
    if (!ctx.ai.inlineGenerate) {
      ctx.ui.toast(t("ai.unavailable"), "warning");
      return;
    }
    const startedDraftId = activeDraft.id;
    const secScan = scanDraftSecurity(activeDraft);
    const secApproval = await requestSecurityApproval(secScan, activeDraft.text);
    if (!secApproval.approved) return;

    if (!(await ensurePrivacyConfirmed())) return;
    if (
      !mountedRef.current ||
      officialDocStore.getSnapshot().activeDraftId !== startedDraftId
    ) {
      return;
    }

    const aiDraft =
      secApproval.redactedText !== undefined
        ? {
            ...activeDraft,
            title: redactPiiInText(activeDraft.title).redacted,
            text: secApproval.redactedText,
          }
        : activeDraft;

    const controller = new AbortController();
    writeAbortRef.current = controller;
    setToolBusy("titles");
    setTitleCandidates([]);

    try {
      const built = buildTitlesPrompt(aiDraft);
      const result = await ctx.ai.inlineGenerate({
        kind: "text",
        docTitle: aiDraft.title,
        content: built.content,
        instruction: built.instruction,
        signal: controller.signal,
      });
      if (
        controller.signal.aborted ||
        result.aborted ||
        !mountedRef.current ||
        writeAbortRef.current !== controller ||
        officialDocStore.getSnapshot().activeDraftId !== startedDraftId
      ) {
        return;
      }
      assertRealModelOutput(result.modelLabel);

      const titles = parseTitleCandidates(result.text);
      if (titles.length === 0) {
        throw new Error(t("ai.emptyResult"));
      }
      setTitleCandidates(titles);
    } catch (err) {
      if (!controller.signal.aborted && writeAbortRef.current === controller) {
        ctx.ui.toast(extractErrorMessage(err), "error");
      }
    } finally {
      if (writeAbortRef.current === controller) {
        writeAbortRef.current = null;
        if (mountedRef.current) setToolBusy(null);
      }
    }
  };

  const handleGenerateSummary = async () => {
    if (!activeDraft || !activeDraft.text.trim() || anyWriteBusy || aiProofreadBusy) return;
    if (!ctx.ai.inlineGenerate) {
      ctx.ui.toast(t("ai.unavailable"), "warning");
      return;
    }
    const startedDraftId = activeDraft.id;
    const secScan = scanDraftSecurity(activeDraft);
    const secApproval = await requestSecurityApproval(secScan, activeDraft.text);
    if (!secApproval.approved) return;

    if (!(await ensurePrivacyConfirmed())) return;
    if (
      !mountedRef.current ||
      officialDocStore.getSnapshot().activeDraftId !== startedDraftId
    ) {
      return;
    }

    const aiDraft =
      secApproval.redactedText !== undefined
        ? {
            ...activeDraft,
            title: redactPiiInText(activeDraft.title).redacted,
            text: secApproval.redactedText,
          }
        : activeDraft;

    const controller = new AbortController();
    writeAbortRef.current = controller;
    setToolBusy("summary");
    setSummaryText(null);

    try {
      const built = buildSummaryPrompt(aiDraft);
      const result = await ctx.ai.inlineGenerate({
        kind: "text",
        docTitle: aiDraft.title,
        content: built.content,
        instruction: built.instruction,
        signal: controller.signal,
      });
      if (
        controller.signal.aborted ||
        result.aborted ||
        !mountedRef.current ||
        writeAbortRef.current !== controller ||
        officialDocStore.getSnapshot().activeDraftId !== startedDraftId
      ) {
        return;
      }
      assertRealModelOutput(result.modelLabel);

      const cleaned = cleanDraftOutput(result.text);
      if (!cleaned) {
        throw new Error(t("ai.emptyResult"));
      }
      setSummaryText(cleaned);
    } catch (err) {
      if (!controller.signal.aborted && writeAbortRef.current === controller) {
        ctx.ui.toast(extractErrorMessage(err), "error");
      }
    } finally {
      if (writeAbortRef.current === controller) {
        writeAbortRef.current = null;
        if (mountedRef.current) setToolBusy(null);
      }
    }
  };

  // Editor: Multi-stage AI Deep Proofread (default counter-verification ON!)
  const handleRunAiProofread = async () => {
    if (!activeDraft || aiProofreadBusy || anyWriteBusy) return;
    if (!activeDraft.text.trim()) {
      ctx.ui.toast(t("error.emptyContent"), "warning");
      return;
    }
    if (!ctx.ai.inlineGenerate) {
      ctx.ui.toast(t("ai.unavailable"), "warning");
      return;
    }

    const startedDraftId = activeDraft.id;
    const startedText = activeDraft.text;

    const secScan = scanDraftSecurity(activeDraft);
    const secApproval = await requestSecurityApproval(secScan, startedText);
    if (!secApproval.approved) return;

    if (!(await ensurePrivacyConfirmed())) return;
    const postConfirmDraft = officialDocStore.getSnapshot().activeDraft;
    if (
      !mountedRef.current ||
      !postConfirmDraft ||
      postConfirmDraft.id !== startedDraftId ||
      postConfirmDraft.text !== startedText
    ) {
      return;
    }

    const draftForAiProofread =
      secApproval.redactedText !== undefined
        ? {
            ...postConfirmDraft,
            title: redactPiiInText(postConfirmDraft.title).redacted,
            text: secApproval.redactedText,
          }
        : postConfirmDraft;

    const controller = new AbortController();
    proofreadAbortRef.current = controller;
    userStoppedProofreadRef.current = false;
    setFloatAnchor(null);
    setAiProofreadBusy(true);
    setLastRejectedCount(0);
    setAiProofreadProgress({
      stage: "discovery",
      label: tr("正在准备分片审校…", "Preparing AI proofread…"),
      completedChunks: 0,
      totalChunks: 1,
      foundCount: 0,
      verifiedCount: 0,
      rejectedCount: 0,
      consistencyEnabled: consistencyCheck,
      verifyEnabled: true,
      startedAt: Date.now(),
    });

    try {
      const res = await runAiDeepProofread(ctx, draftForAiProofread, locale, {
        preset: proofreadPreset,
        verifyDiscoveries: true,
        consistencyCheck,
        localIssues,
        signal: controller.signal,
        onProgress: (progress) => {
          if (
            mountedRef.current &&
            proofreadAbortRef.current === controller &&
            !controller.signal.aborted
          ) {
            setAiProofreadProgress(progress);
          }
        },
      });
      if (!mountedRef.current || proofreadAbortRef.current !== controller) return;

      const currentDraft = officialDocStore.getSnapshot().activeDraft;
      const stillSameDraftAndText = Boolean(
        currentDraft &&
          currentDraft.id === startedDraftId &&
          currentDraft.text === startedText
      );
      if (!stillSameDraftAndText) return;

      const finalIssues =
        secApproval.redactedText !== undefined && secApproval.piiHits?.length
          ? restoreRedactedProofreadIssues(
              res.issues,
              startedText,
              secApproval.piiHits
            )
          : res.issues;

      if (res.aborted) {
        if (userStoppedProofreadRef.current && res.partial && finalIssues.length > 0) {
          officialDocStore.setAiIssues(finalIssues);
          setLastRejectedCount(res.rejectedCount ?? 0);
          ctx.ui.toast(
            tr(
              `已停止校对，保留已完成分段的 ${finalIssues.length} 条建议。`,
              `Stopped; kept ${finalIssues.length} findings from completed chunks.`
            ),
            "info"
          );
        }
        return;
      }

      officialDocStore.setAiIssues(finalIssues);
      setLastRejectedCount(res.rejectedCount ?? 0);

      if (finalIssues.length > 0) {
        const filteredNote =
          (res.rejectedCount ?? 0) > 0
            ? tr(
                `（反证复核滤除 ${res.rejectedCount} 条误报）`,
                ` (${res.rejectedCount} false positives filtered)`
              )
            : "";
        ctx.ui.toast(
          `${t("toast.aiCheckDone", { count: finalIssues.length })}${filteredNote}`,
          "info"
        );
      } else {
        ctx.ui.toast(t("toast.aiCheckPassed"), "success");
      }
    } catch (err) {
      if (!controller.signal.aborted && proofreadAbortRef.current === controller) {
        ctx.ui.toast(
          t("toast.aiCheckFailed", { message: extractErrorMessage(err) }),
          "error"
        );
      }
    } finally {
      if (proofreadAbortRef.current === controller) {
        proofreadAbortRef.current = null;
        userStoppedProofreadRef.current = false;
        if (mountedRef.current) {
          setAiProofreadBusy(false);
          setAiProofreadProgress(null);
        }
      }
    }
  };

  // Locate body span smoothly across A4 pages + mirror highlight
  const handleLocateBodySpan = useCallback(
    (span: { start: number; end: number }, issueId?: string) => {
      if (formattedPreview) {
        pendingLocateRef.current = { start: span.start, end: span.end, issueId };
        setFormattedPreview(false);
        return;
      }
      const el = bodyRef.current;
      const latestText =
        officialDocStore.getSnapshot().activeDraft?.text ??
        activeDraft?.text ??
        "";
      if (!el) return;
      const safeStart = Math.max(0, Math.min(span.start, latestText.length));
      const safeEnd = Math.max(safeStart, Math.min(span.end, latestText.length));
      programmaticLocateRef.current = true;
      el.focus({ preventScroll: true });
      el.setSelectionRange(safeStart, safeEnd);

      const mirror = mirrorRef.current;
      const flow = flowRef.current;
      const canvas = canvasRef.current;

      if (mirror && flow) {
        const selector = issueId
          ? `[data-issue-id="${CSS.escape(issueId)}"][data-at="${safeStart}"]`
          : `[data-at="${safeStart}"]`;
        const mark =
          mirror.querySelector<HTMLElement>(selector) ??
          (issueId
            ? mirror.querySelector<HTMLElement>(
                `[data-issue-id="${CSS.escape(issueId)}"]`
              )
            : null);
        if (mark) {
          const zoomDiv = isMobile ? 1 : effectiveZoom;
          const offsetInFlow =
            (mark.getBoundingClientRect().top - flow.getBoundingClientRect().top) /
            zoomDiv;
          const targetIdx = findSliceIndexForY(pageSlices, Math.max(0, offsetInFlow));
          const targetPage = targetIdx + 1;
          const slice = pageSlices[targetIdx] ?? pageSlices[0];
          if (!isMobile) {
            setCurrentPage(targetPage);
            setActiveEditPage(targetPage);
          }
          if (canvas) {
            if (!isMobile && pageViewMode === "paged") {
              const withinPageY =
                A4_MARGIN_TOP_PX + Math.max(0, offsetInFlow - slice.startY);
              canvas.scrollTo({
                top: Math.max(0, withinPageY * zoomDiv - canvas.clientHeight * 0.35),
                behavior: "smooth",
              });
            } else if (!isMobile && pageViewMode === "continuous") {
              const stackOffsetTop = stackRef.current?.offsetTop ?? 24;
              const targetCanvasY =
                stackOffsetTop +
                (targetIdx * A4_SHEET_STRIDE_PX +
                  A4_MARGIN_TOP_PX +
                  Math.max(0, offsetInFlow - slice.startY)) *
                  zoomDiv;
              canvas.scrollTo({
                top: Math.max(0, targetCanvasY - canvas.clientHeight * 0.38),
                behavior: "smooth",
              });
            } else {
              const markTopInCanvas =
                canvas.scrollTop +
                mark.getBoundingClientRect().top -
                canvas.getBoundingClientRect().top;
              canvas.scrollTo({
                top: Math.max(0, markTopInCanvas - canvas.clientHeight * 0.4),
                behavior: "smooth",
              });
            }
          }
          return;
        }
      }

      if (canvas && latestText.length > 0 && flow) {
        const zoomDiv = isMobile ? 1 : effectiveZoom;
        const measuredY =
          mirror
            ? measureCaretYInFlow(mirror, flow, safeStart, latestText.length, zoomDiv)
            : null;
        const estimatedY =
          measuredY !== null
            ? measuredY
            : (safeStart / latestText.length) * flow.scrollHeight;
        const targetIdx = findSliceIndexForY(pageSlices, Math.max(0, estimatedY));
        const targetPage = targetIdx + 1;
        const slice = pageSlices[targetIdx] ?? pageSlices[0];
        if (!isMobile) {
          setCurrentPage(targetPage);
          setActiveEditPage(targetPage);
        }
        if (pageViewMode === "continuous" && !isMobile) {
          const stackOffsetTop = stackRef.current?.offsetTop ?? 24;
          const targetCanvasY =
            stackOffsetTop +
            (targetIdx * A4_SHEET_STRIDE_PX +
              A4_MARGIN_TOP_PX +
              Math.max(0, estimatedY - slice.startY)) *
              effectiveZoom;
          canvas.scrollTo({
            top: Math.max(0, targetCanvasY - canvas.clientHeight * 0.35),
            behavior: "smooth",
          });
        } else if (isMobile) {
          canvas.scrollTo({
            top: Math.max(0, estimatedY - canvas.clientHeight * 0.35),
            behavior: "smooth",
          });
        }
      }
    },
    [activeDraft?.text, formattedPreview, isMobile, effectiveZoom, pageSlices, pageViewMode]
  );

  // Execute deferred locate (page jump + scroll) after exiting formattedPreview
  useEffect(() => {
    if (formattedPreview || !pendingLocateRef.current) return;
    const req = pendingLocateRef.current;
    pendingLocateRef.current = null;
    const rafId = requestAnimationFrame(() => {
      if (mountedRef.current) {
        handleLocateBodySpan({ start: req.start, end: req.end }, req.issueId);
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [formattedPreview, handleLocateBodySpan]);

  // Locate proofread issue (body, title, or red-header meta fields)
  const handleLocateIssue = (issue: ProofreadIssue) => {
    if (issue.field === "title") {
      const el = titleRef.current;
      if (el) {
        el.focus();
        el.setSelectionRange(issue.start, issue.end);
      }
      return;
    }
    if (
      issue.field === "header" ||
      issue.field === "docNo" ||
      issue.field === "date"
    ) {
      if (
        issue.field === "header" &&
        activeDraft &&
        !activeDraft.meta.redHeaderEnabled
      ) {
        const nextPreset =
          activeDraft.meta.layoutPreset && activeDraft.meta.layoutPreset !== "plain"
            ? activeDraft.meta.layoutPreset
            : inferLayoutPresetForKind(activeDraft.kind, true);
        officialDocStore.updateActiveDraft(
          {
            meta: {
              ...activeDraft.meta,
              redHeaderEnabled: true,
              layoutPreset: nextPreset,
            },
          },
          { immediateHistory: true }
        );
      }
      setRedHeaderFormOpen(true);
      ctx.ui.toast(
        tr(
          "已展开版式要素栏，请核对高亮字段。",
          "Opened layout metadata drawer to inspect this field."
        ),
        "info"
      );
      return;
    }

    handleLocateBodySpan({ start: issue.start, end: issue.end }, issue.id);
  };

  const handleAcceptIssue = (issue: ProofreadIssue) => {
    const { ok, appliedRange } = officialDocStore.applyProofreadIssue(issue);
    if (ok) {
      setSelection(null);
      setFloatAnchor(null);
      if (appliedRange && appliedRange.end > appliedRange.start) {
        triggerBodyFlash(appliedRange);
      }
      ctx.ui.toast(t("toast.issueApplied"), "success");
    } else {
      ctx.ui.toast(t("toast.issueNotFound"), "warning");
    }
  };

  const handleBatchFixSafe = (safeIssues: ProofreadIssue[]) => {
    const { count, lastBodyRange } =
      officialDocStore.applyProofreadIssuesBatch(safeIssues);
    if (count > 0) {
      setSelection(null);
      setFloatAnchor(null);
      if (lastBodyRange) triggerBodyFlash(lastBodyRange);
      ctx.ui.toast(
        tr(
          `已一键修正 ${count} 处确定性硬错（可按 Ctrl+Z 一步撤销）`,
          `Fixed ${count} deterministic issue(s) (press Ctrl+Z to undo)`
        ),
        "success"
      );
    } else {
      ctx.ui.toast(t("toast.issueNotFound"), "warning");
    }
  };

  const handleFillPlaceholder = (
    targets: PlaceholderOccurrence[],
    replacement: string
  ) => {
    const { count, firstRange } = officialDocStore.applyPlaceholderFill(
      targets.map((item) => ({
        start: item.start,
        end: item.end,
        raw: item.raw,
      })),
      replacement
    );
    if (count > 0) {
      setSelection(null);
      setFloatAnchor(null);
      if (firstRange) {
        triggerBodyFlash(firstRange);
        requestAnimationFrame(() => {
          if (mountedRef.current) {
            handleLocateBodySpan(firstRange);
          }
        });
      }
      ctx.ui.toast(
        tr(
          `已回填 ${count} 处待补占位符`,
          `Filled ${count} placeholder(s)`
        ),
        "success"
      );
    } else {
      ctx.ui.toast(t("toast.issueNotFound"), "warning");
    }
  };

  const handleIgnoreIssue = (issue: ProofreadIssue) => {
    officialDocStore.ignoreIssue(issue.fingerprint);
    ctx.ui.toast(t("toast.issueIgnored"), "info");
  };

  const handleRecheck = () => {
    if (activeDraft && activeDraft.ignoredFingerprints.length > 0) {
      officialDocStore.clearIgnoredIssues();
      ctx.ui.toast(t("toast.ignoredCleared"), "info");
    } else {
      ctx.ui.toast(t("toast.proofreadRechecked"), "info");
    }
  };

  const handleAcceptCandidate = () => {
    if (!candidate || !activeDraft || candidate.draftId !== activeDraft.id) return;
    const ok = officialDocStore.applyBodyRange(
      candidate.range,
      candidate.output,
      candidate.isContinue ? undefined : candidate.original
    );
    if (ok) {
      const flashStart = candidate.range.start;
      const flashEnd = flashStart + candidate.output.length;
      setCandidate(null);
      setSelection(null);
      setFloatAnchor(null);
      triggerBodyFlash({ start: flashStart, end: flashEnd });
      ctx.ui.toast(t("toast.aiAccepted"), "success");
    } else {
      ctx.ui.toast(t("toast.issueNotFound"), "warning");
    }
  };

  const handleImportClick = async () => {
    try {
      const parsed = await importDocumentViaPicker(ctx);
      if (!parsed || !mountedRef.current) return;
      applyImportedDocument(parsed);
    } catch (err) {
      ctx.ui.toast(
        t("toast.importFailed", { message: extractErrorMessage(err) }),
        "error"
      );
    }
  };

  const handleExportDocx = async () => {
    if (!activeDraft || exporting) return;
    setExporting(true);
    try {
      await exportOfficialDocumentToDocx(ctx, activeDraft);
    } catch (err) {
      ctx.ui.toast(
        t("toast.exportFailed", { message: extractErrorMessage(err) }),
        "error"
      );
    } finally {
      if (mountedRef.current) setExporting(false);
    }
  };

  const handleToggleRedHeader = () => {
    if (!activeDraft) return;
    const nextEnabled = !activeDraft.meta.redHeaderEnabled;
    const nextPreset: OfficialLayoutPreset = nextEnabled
      ? activeDraft.meta.layoutPreset && activeDraft.meta.layoutPreset !== "plain"
        ? activeDraft.meta.layoutPreset
        : inferLayoutPresetForKind(activeDraft.kind, true)
      : "plain";
    officialDocStore.updateActiveDraft(
      {
        meta: {
          ...activeDraft.meta,
          redHeaderEnabled: nextEnabled,
          layoutPreset: nextPreset,
        },
      },
      { immediateHistory: true }
    );
    setRedHeaderFormOpen(nextEnabled);
  };

  const handleInsertPhraseAtCaret = useCallback(
    (phrase: string) => {
      if (!activeDraft || !phrase || anyWriteBusy || aiProofreadBusy) return;
      const bodyLen = activeDraft.text.length;
      const start =
        selection && selection.end > selection.start && selection.end <= bodyLen
          ? selection.start
          : Math.max(0, Math.min(caretPos, bodyLen));
      const end =
        selection && selection.end > selection.start && selection.end <= bodyLen
          ? selection.end
          : start;
      const ok = officialDocStore.applyBodyRange({ start, end }, phrase);
      if (ok) {
        const nextPos = start + phrase.length;
        setCaretPos(nextPos);
        setSelection(null);
        setFloatAnchor(null);
        triggerBodyFlash({ start, end: nextPos });
        if (isMobile) {
          setMobilePanelSheetOpen(false);
        }
        requestAnimationFrame(() => {
          if (mountedRef.current) {
            handleLocateBodySpan({ start: nextPos, end: nextPos });
          }
        });
        ctx.ui.toast(tr("已插入规范措辞", "Inserted official phrase"), "success");
      }
    },
    [
      activeDraft,
      anyWriteBusy,
      aiProofreadBusy,
      selection,
      caretPos,
      triggerBodyFlash,
      isMobile,
      handleLocateBodySpan,
      ctx,
      tr,
    ]
  );

  const handleFindStep = useCallback(
    (delta: 1 | -1) => {
      if (findMatches.length === 0) return;
      const base = Math.max(0, Math.min(findIndex, findMatches.length - 1));
      const nextIdx =
        (base + delta + findMatches.length) % findMatches.length;
      setFindIndex(nextIdx);
      const match = findMatches[nextIdx];
      if (match) {
        handleLocateBodySpan(match);
      }
    },
    [findMatches, findIndex, handleLocateBodySpan]
  );

  const handleReplaceCurrent = useCallback(() => {
    if (!activeDraft || findMatches.length === 0 || anyWriteBusy || aiProofreadBusy) {
      return;
    }
    const safeIdx = Math.max(0, Math.min(findIndex, findMatches.length - 1));
    const match = findMatches[safeIdx];
    if (!match) return;
    const nextText =
      activeDraft.text.slice(0, match.start) +
      replaceQuery +
      activeDraft.text.slice(match.end);
    officialDocStore.updateActiveDraft(
      { text: nextText },
      { immediateHistory: true }
    );
    const selfContains =
      findQuery.length > 0 &&
      replaceQuery.toLowerCase().includes(findQuery.toLowerCase());
    setFindIndex(
      selfContains
        ? (safeIdx + 1) % findMatches.length
        : Math.min(safeIdx, Math.max(0, findMatches.length - 2))
    );
    triggerBodyFlash({
      start: match.start,
      end: match.start + replaceQuery.length,
    });
  }, [
    activeDraft,
    findMatches,
    findIndex,
    findQuery,
    replaceQuery,
    anyWriteBusy,
    aiProofreadBusy,
    triggerBodyFlash,
  ]);

  const handleReplaceAll = useCallback(() => {
    if (!activeDraft || findMatches.length === 0 || anyWriteBusy || aiProofreadBusy) {
      return;
    }
    const count = findMatches.length;
    let nextText = "";
    let cursor = 0;
    for (const m of findMatches) {
      nextText += activeDraft.text.slice(cursor, m.start);
      nextText += replaceQuery;
      cursor = m.end;
    }
    nextText += activeDraft.text.slice(cursor);
    officialDocStore.updateActiveDraft(
      { text: nextText },
      { immediateHistory: true }
    );
    setFindIndex(0);
    ctx.ui.toast(
      tr(`已替换 ${count} 处匹配内容`, `Replaced ${count} match(es)`),
      "success"
    );
  }, [
    activeDraft,
    findMatches,
    replaceQuery,
    anyWriteBusy,
    aiProofreadBusy,
    ctx,
    tr,
  ]);

  const handleMetaChange = (patch: Partial<OfficialDocMeta>) => {
    if (!activeDraft) return;
    officialDocStore.updateActiveDraft({
      meta: { ...activeDraft.meta, ...patch },
    });
  };

  // Trigger floating selection action
  const handleFloatAction = (mode: AiRewriteActionId) => {
    if (!selection || selection.end <= selection.start) return;
    if (anyWriteBusy || aiProofreadBusy) return;
    setFloatAnchor(null);
    setPanelTab("write");
    setPanelCollapsed(false);
    setWriteAction(mode);
    if (mode === "revise") {
      setCandidate(null);
      return;
    }
    void handleEditorAiWrite(mode, selection, "");
  };

  // HTML5 Drag & Drop fallback
  const handleHtmlDragOver = (e: React.DragEvent) => {
    if (!e.dataTransfer?.types?.includes("Files")) return;
    e.preventDefault();
    setIsDragOver(true);
  };

  const handleHtmlDragLeave = (e: React.DragEvent) => {
    if (e.currentTarget === e.target) {
      setIsDragOver(false);
    }
  };

  const handleHtmlDrop = (e: React.DragEvent) => {
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    e.preventDefault();
    setIsDragOver(false);

    const ext = getFileExtension(file.name);
    if (ext !== "docx" && ext !== "txt" && ext !== "md") {
      ctx.ui.toast(t("import.unsupportedType", { ext: ext || "?" }), "warning");
      return;
    }

    void (async () => {
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        const parsed =
          ext === "docx"
            ? parseDocxBytes(bytes, file.name)
            : parseTextFileBytes(bytes, file.name);
        if (!mountedRef.current) return;
        applyImportedDocument(parsed);
      } catch (err) {
        ctx.ui.toast(
          t("toast.importFailed", { message: extractErrorMessage(err) }),
          "error"
        );
      }
    })();
  };

  const renderSaveState = () =>
    state.saveStatus === "error" ? (
      <button
        type="button"
        className="od-fail"
        onClick={() => void officialDocStore.flush()}
      >
        <CircleAlert />
        {tr("保存失败，重试", "Save failed, retry")}
      </button>
    ) : (
      <span className="od-saved">
        <CheckCheck />
        {state.saveStatus === "saving" ? t("toolbar.saving") : t("toolbar.saved")}
      </span>
    );

  const formatTime = (ts: number) =>
    new Date(ts).toLocaleString(isEn ? "en-US" : "zh-CN", {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });

  const renderKindPicker = (
    currentKind: OfficialDocKind,
    onSelectKind: (k: OfficialDocKind) => void,
    menuKey: string,
    compact = false
  ) => (
    <div className="od-menu">
      <button
        type="button"
        className={`od-choose${compact ? " od-btn-sm" : ""}`}
        disabled={writeBusy}
        aria-expanded={openMenuId === menuKey}
        onClick={() => setOpenMenuId(openMenuId === menuKey ? "" : menuKey)}
      >
        <FileText />
        <span>{kindLabel(currentKind)}</span>
        <ChevronDown />
      </button>
      {openMenuId === menuKey && (
        <div className="od-popup od-popup-grouped">
          <div className="od-popup-group-title">
            {tr("法定公文", "Statutory Documents")}
          </div>
          <div className="od-popup-group-grid">
            {OFFICIAL_STATUTORY_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={currentKind === k}
                onClick={() => {
                  onSelectKind(k);
                  setOpenMenuId("");
                }}
              >
                <span>{kindLabel(k)}</span>
                {currentKind === k && <Check />}
              </button>
            ))}
          </div>
          <div className="od-popup-group-title">
            {tr("事务文书", "Practical Documents")}
          </div>
          <div className="od-popup-group-grid">
            {OFFICIAL_PRACTICAL_KINDS.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={currentKind === k}
                onClick={() => {
                  onSelectKind(k);
                  setOpenMenuId("");
                }}
              >
                <span>{kindLabel(k)}</span>
                {currentKind === k && <Check />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  const renderMirrorContent = () => {
    if (!activeDraft || highlightSegments.length === 0) return null;
    return (
      <>
        {highlightSegments.map((seg, idx) => {
          if (seg.kind === "plain") {
            return <React.Fragment key={idx}>{seg.text}</React.Fragment>;
          }
          const cls =
            seg.kind === "polishing"
              ? "od-mark-polishing"
              : seg.kind === "flash"
                ? "od-mark-flash"
                : seg.kind === "selection"
                  ? "od-mark-sel"
                  : seg.kind === "error"
                    ? "od-mark-error"
                    : seg.kind === "warning"
                      ? "od-mark-warning"
                      : "od-mark-info";
          return (
            <mark
              key={idx}
              className={cls}
              data-issue-id={seg.issueId}
              data-at={seg.issueAt}
            >
              {seg.text}
            </mark>
          );
        })}
        {"\n"}
      </>
    );
  };

  const homeKindGuide = DOC_KIND_GUIDES[homeKind];
  const activeFormatStyle = useMemo(
    () => resolveOfficialFormatStyle(activeDraft?.meta),
    [activeDraft?.meta]
  );
  const localFontStatus = useMemo(() => detectOfficialFontStatus(), []);

  return (
    <div
      className={`od-root${isMobile ? " od-is-mobile" : ""}`}
      data-od-font-profile={activeFormatStyle.fontProfile}
      ref={rootRef}
      style={{ position: "relative" }}
      onDragOver={handleHtmlDragOver}
      onDragLeave={handleHtmlDragLeave}
      onDrop={handleHtmlDrop}
    >
      {isDragOver && (
        <div className="od-dropzone" aria-hidden="true">
          <FileUp style={{ width: 28, height: 28 }} />
          <span>
            {tr(
              "松开以导入公文文稿（支持 .txt / .md，浏览器预览支持 .docx）",
              "Drop to import document (.txt / .md; .docx supported in browser preview)"
            )}
          </span>
        </div>
      )}

      {!activeDraft ? (
        /* ==================== HOME WORKSPACE ==================== */
        <React.Fragment key="od-home-view">
          {isMobile && (
            <header className="od-mobile-header od-mobile-home-header">
              <span className="od-mobile-home-title">
                {tr("公文写作", "Official Docs")}
              </span>
              <div className="uo-mobile-glass-pill od-mobile-header-pill">
                <button
                  type="button"
                  onClick={() => setProfileDrawerOpen(true)}
                  aria-label={tr("单位档案", "Unit Profile")}
                >
                  <Building2 />
                  <span>{tr("单位", "Unit")}</span>
                </button>
                <span className="od-mobile-pill-divider" aria-hidden="true" />
                <button
                  type="button"
                  onClick={() => void handleImportClick()}
                  aria-label={t("home.importDoc")}
                >
                  <FileUp />
                  <span>{tr("导入", "Import")}</span>
                </button>
                <span className="od-mobile-pill-divider" aria-hidden="true" />
                <button
                  type="button"
                  className="od-mobile-pill-ai"
                  onClick={() => ctx.ui.openAiSidebar()}
                  aria-label={t("ai.openCopilot")}
                  title={t("ai.openCopilot")}
                >
                  <Sparkles />
                </button>
              </div>
            </header>
          )}

          <div className="od-scroll">
            <div className="od-home">
              <div className="od-hero">
                <Landscape />
                <div className="od-hero-head">
                  <div>
                    <h1>{tr("公文写作", "Official writing")}</h1>
                    <div className="od-hero-sub">
                      {tr(
                        "遵循 GB/T 9704—2012 · 起草、双引擎精准审校与红头排版",
                        "GB/T 9704-2012 · Draft, dual-engine proofread & red-header export"
                      )}
                    </div>
                  </div>
                  {!isMobile && (
                    <button
                      type="button"
                      className="od-unit-profile-btn"
                      onClick={() => setProfileDrawerOpen(true)}
                      title={tr("管理本单位默认红头、禁用词与写作偏好", "Manage unit defaults, banned terms, and writing preferences")}
                    >
                      <Building2 />
                      <span className="od-clip">
                        {unitProfile.unitName.trim() || tr("单位档案", "Unit Profile")}
                      </span>
                    </button>
                  )}
                </div>
              </div>

              <section className="od-composer">
                <div className="od-tabs">
                  <button
                    type="button"
                    aria-pressed={homeMode === "draft"}
                    disabled={writeBusy}
                    onClick={() => setHomeMode("draft")}
                  >
                    <Feather />
                    {tr("公文起草", "Draft")}
                  </button>
                  <button
                    type="button"
                    aria-pressed={homeMode === "proofread"}
                    disabled={writeBusy}
                    onClick={() => setHomeMode("proofread")}
                  >
                    <ScanText />
                    {tr("公文校对", "Proofread")}
                  </button>
                </div>

                <textarea
                  key="od-home-composer-input"
                  aria-label={tr("写作或校对内容", "Drafting or proofread source")}
                  value={homeInput}
                  disabled={writeBusy}
                  onChange={(e) => setHomeInput(e.target.value)}
                  placeholder={
                    homeMode === "proofread"
                      ? t("home.promptProofreadPlaceholder")
                      : isEn
                        ? homeKindGuide.hintEn
                        : `写下${homeKindGuide.hintZh}…`
                  }
                />

                {homeKindMismatch && (
                  <div className="od-kind-mismatch" role="status">
                    <CircleAlert className="od-kind-mismatch-icon" />
                    <span className="od-kind-mismatch-text">
                      {homeKindMismatch.reason}
                    </span>
                    <button
                      type="button"
                      className="od-kind-mismatch-btn"
                      disabled={writeBusy}
                      onClick={() => setHomeKind(homeKindMismatch.suggestedKind)}
                    >
                      {tr(
                        `切换为「${homeKindMismatch.suggestedKind}」`,
                        `Switch to ${kindLabel(homeKindMismatch.suggestedKind)}`
                      )}
                    </button>
                  </div>
                )}

                {homeMode === "draft" && homeRefOpen && (
                  <div className="od-ref-box">
                    <div className="od-ref-head">
                      <span>
                        {tr(
                          "参考资料（支持上传多份文件或引用本地笔记，AI 据实拟稿不编造）",
                          "Reference materials (upload files or attach local notes)"
                        )}
                      </span>
                      <div className="od-row" style={{ gap: 6, flexWrap: "wrap" }}>
                        {(homeRefFiles.length > 0 ||
                          homeRefPasteOpen ||
                          homeReference.trim().length > 0) && (
                          <>
                            <button
                              type="button"
                              className="od-btn-xs"
                              disabled={writeBusy || refUploading}
                              onClick={() => void handleUploadReferenceFiles()}
                            >
                              {refUploading ? (
                                <LoaderCircle className="od-spin" style={{ width: 12, height: 12 }} />
                              ) : (
                                <Upload style={{ width: 12, height: 12 }} />
                              )}
                              <span>{tr("上传文件", "Upload files")}</span>
                            </button>
                            <button
                              type="button"
                              className="od-btn-xs"
                              disabled={writeBusy}
                              onClick={() => void handleOpenNotePicker("home")}
                            >
                              <NotebookPen style={{ width: 12, height: 12 }} />
                              <span>{tr("引用本地笔记", "Attach notes")}</span>
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          className="od-btn-xs"
                          disabled={writeBusy}
                          onClick={() => setHomeRefPasteOpen((v) => !v)}
                        >
                          <span>
                            {homeRefPasteOpen
                              ? tr("收起粘贴框", "Hide text")
                              : homeReference.trim().length > 0
                                ? tr(
                                    `已粘贴补充 (${homeReference.trim().length} 字)`,
                                    `Pasted text (${homeReference.trim().length}c)`
                                  )
                                : tr("粘贴补充", "Paste text")}
                          </span>
                        </button>
                        {(homeRefFiles.length > 0 || homeReference.trim()) && (
                          <button
                            type="button"
                            className="od-btn-xs"
                            disabled={writeBusy}
                            onClick={() => {
                              setHomeRefFiles([]);
                              setHomeReference("");
                            }}
                          >
                            {tr("清空", "Clear")}
                          </button>
                        )}
                      </div>
                    </div>

                    {homeRefFiles.length > 0 || (!homeRefPasteOpen && homeReference.trim().length > 0) ? (
                      <div className="od-ref-file-list">
                        {homeRefFiles.map((file) => (
                          <span key={file.id} className="od-ref-file-chip" title={file.name}>
                            {file.source === "note" ? (
                              <NotebookPen style={{ width: 13, height: 13, color: "var(--blue)" }} />
                            ) : (
                              <FileText style={{ width: 13, height: 13 }} />
                            )}
                            <span className="od-ref-file-name">{file.name}</span>
                            <em className="od-ref-file-chars">
                              {tr(`${file.charCount} 字`, `${file.charCount}c`)}
                            </em>
                            <button
                              type="button"
                              className="od-ref-file-remove"
                              disabled={writeBusy}
                              aria-label={tr("移除资料", "Remove item")}
                              onClick={() =>
                                setHomeRefFiles((prev) =>
                                  prev.filter((item) => item.id !== file.id)
                                )
                              }
                            >
                              <X style={{ width: 12, height: 12 }} />
                            </button>
                          </span>
                        ))}
                        {!homeRefPasteOpen && homeReference.trim().length > 0 && (
                          <span
                            className="od-ref-file-chip"
                            style={{ cursor: "pointer" }}
                            title={tr("点击展开编辑补充文本", "Click to edit pasted text")}
                            onClick={() => setHomeRefPasteOpen(true)}
                          >
                            <FileText style={{ width: 13, height: 13 }} />
                            <span className="od-ref-file-name">
                              {tr("粘贴补充文本", "Pasted reference")}
                            </span>
                            <em className="od-ref-file-chars">
                              {tr(`${homeReference.trim().length} 字`, `${homeReference.trim().length}c`)}
                            </em>
                            <button
                              type="button"
                              className="od-ref-file-remove"
                              disabled={writeBusy}
                              aria-label={tr("清空粘贴补充", "Clear pasted text")}
                              onClick={(e) => {
                                e.stopPropagation();
                                setHomeReference("");
                              }}
                            >
                              <X style={{ width: 12, height: 12 }} />
                            </button>
                          </span>
                        )}
                      </div>
                    ) : (
                      !homeRefPasteOpen && (
                        <div className="od-ref-empty-actions">
                          <button
                            type="button"
                            className="od-ref-upload-drop"
                            disabled={writeBusy || refUploading}
                            onClick={() => void handleUploadReferenceFiles()}
                          >
                            <Upload style={{ width: 15, height: 15 }} />
                            <span>
                              {tr(
                                "上传多份本地文件 (.docx / .txt / .md)",
                                "Upload local files (.docx / .txt / .md)"
                              )}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="od-ref-upload-drop"
                            disabled={writeBusy}
                            onClick={() => void handleOpenNotePicker("home")}
                          >
                            <NotebookPen style={{ width: 15, height: 15 }} />
                            <span>
                              {tr("从笔记本选择引用笔记", "Pick local notes as reference")}
                            </span>
                          </button>
                        </div>
                      )
                    )}

                    {homeRefPasteOpen && (
                      <textarea
                        rows={3}
                        className="od-ref-textarea"
                        style={{ marginTop: homeRefFiles.length > 0 ? 8 : 0 }}
                        disabled={writeBusy}
                        value={homeReference}
                        onChange={(e) => setHomeReference(e.target.value)}
                        placeholder={tr(
                          "也可在此粘贴补充要点、会议记录或数据摘要…",
                          "Optionally paste additional notes or data…"
                        )}
                      />
                    )}
                    {combinedHomeReference.length > COMPOSE_REFERENCE_MAX && (
                      <div className="od-ref-limit-note">
                        {tr(
                          `已挂载参考内容共 ${combinedHomeReference.length} 字，起草时仅携带前 ${COMPOSE_REFERENCE_MAX} 字，建议精简或拆分成核心要点。`,
                          `Attached references total ${combinedHomeReference.length} chars; only the first ${COMPOSE_REFERENCE_MAX} chars will be sent when drafting.`
                        )}
                      </div>
                    )}
                  </div>
                )}

                {writeBusy && (
                  <div className="od-stream-preview" style={{ marginBottom: 12 }}>
                    <div className="od-stream-head">
                      <span>
                        {writeBusyMode === "outline"
                          ? tr("正在构思三套公文提纲…", "Generating outline proposals…")
                          : writeBusyMode === "expand"
                            ? tr("正在按选定提纲展开成稿…", "Expanding selected outline…")
                            : t("ai.generating")}
                      </span>
                    </div>
                    <div className="od-stream-body">
                      {streamingText ? (
                        streamingText
                      ) : (
                        <span className="od-stream-waiting">
                          {writeBusyMode === "outline"
                            ? tr("正在生成动宾式、对仗式、递进式提纲…", "Preparing 3 outline heading styles…")
                            : tr("正在起草公文初稿…", "Drafting official document…")}
                        </span>
                      )}
                      <span className="od-stream-cursor" aria-hidden="true" />
                    </div>
                  </div>
                )}

                {homeMode === "draft" && outlineProposals.length > 0 && !writeBusy && (() => {
                  const safeIdx = Math.min(selectedOutlineIdx, outlineProposals.length - 1);
                  const activeProposal = outlineProposals[safeIdx];
                  if (!activeProposal) return null;
                  return (
                    <div className="od-outline-preview">
                      <div className="od-outline-preview-head">
                        <div className="od-outline-style-tabs" role="tablist">
                          {outlineProposals.map((prop, idx) => (
                            <button
                              key={`${prop.style}-${idx}`}
                              type="button"
                              role="tab"
                              aria-selected={idx === safeIdx}
                              onClick={() => setSelectedOutlineIdx(idx)}
                            >
                              {isEn
                                ? OUTLINE_STYLE_LABELS_EN[prop.style]
                                : OUTLINE_STYLE_LABELS_ZH[prop.style]}
                            </button>
                          ))}
                        </div>
                        <button
                          type="button"
                          className="od-btn-xs"
                          aria-label={tr("关闭提纲预览", "Dismiss outline preview")}
                          onClick={() => setOutlineProposals([])}
                        >
                          <X style={{ width: 14, height: 14 }} />
                        </button>
                      </div>

                      <div className="od-outline-preview-title">
                        {activeProposal.title}
                      </div>

                      <ol className="od-outline-preview-sections">
                        {activeProposal.sections.map((sec, sIdx) => (
                          <li key={sIdx}>
                            <div className="od-outline-sec-head">
                              <strong>{sec.heading}</strong>
                              {sec.approxChars ? (
                                <span>{tr(`约 ${sec.approxChars} 字`, `~${sec.approxChars}c`)}</span>
                              ) : null}
                            </div>
                            {sec.summary && (
                              <p className="od-outline-sec-summary">{sec.summary}</p>
                            )}
                          </li>
                        ))}
                      </ol>

                      <div className="od-outline-preview-foot">
                        <button
                          type="button"
                          className="od-btn-secondary"
                          onClick={() => void handleHomeGenerateOutline()}
                        >
                          <RefreshCw style={{ width: 14, height: 14 }} />
                          <span>{tr("重新拟纲", "Regenerate")}</span>
                        </button>
                        <button
                          type="button"
                          className="od-action"
                          onClick={() => void handleExpandOutline(activeProposal)}
                        >
                          <span>{tr("按此提纲展开成稿", "Expand into Draft")}</span>
                          <ArrowRight />
                        </button>
                      </div>
                    </div>
                  );
                })()}

                <div className="od-row" style={{ flexWrap: "wrap", gap: 8 }}>
                  {renderKindPicker(homeKind, setHomeKind, "home-kind")}

                  {homeMode === "draft" && (
                    <>
                      <div
                        className="od-length-pills"
                        role="group"
                        aria-label={tr("目标篇幅", "Target length")}
                      >
                        {COMPOSE_LENGTH_OPTIONS.map((opt) => (
                          <button
                            key={opt.key}
                            type="button"
                            disabled={writeBusy}
                            aria-pressed={homeLength === opt.key}
                            title={tr(`约 ${opt.chars} 字`, `~${opt.chars} chars`)}
                            onClick={() => setHomeLength(opt.key)}
                          >
                            {isEn ? opt.en : opt.zh}
                          </button>
                        ))}
                      </div>
                      <label className="od-outline-toggle">
                        <input
                          type="checkbox"
                          checked={homeOutlineFirst}
                          disabled={writeBusy}
                          onChange={(e) => {
                            const checked = e.target.checked;
                            setHomeOutlineFirst(checked);
                            if (!checked) setOutlineProposals([]);
                          }}
                        />
                        <span>{tr("先拟提纲", "Outline first")}</span>
                      </label>
                      <button
                        type="button"
                        className="od-btn-sm od-ref-toggle"
                        disabled={writeBusy || refUploading}
                        aria-pressed={homeRefOpen}
                        onClick={() => setHomeRefOpen((v) => !v)}
                      >
                        <Paperclip style={{ width: 13, height: 13 }} />
                        <span>
                          {homeRefFiles.length > 0
                            ? tr(
                                `参考资料 (${homeRefFiles.length})`,
                                `Refs (${homeRefFiles.length})`
                              )
                            : homeReference.trim()
                              ? tr("已附材料", "Ref attached")
                              : tr("参考资料", "References")}
                        </span>
                      </button>
                    </>
                  )}

                  <span className="od-grow" />
                  {homeMode === "proofread" ? (
                    <button
                      type="button"
                      className="od-action"
                      disabled={!homeInput.trim()}
                      onClick={() => {
                        officialDocStore.createDraft({
                          title: "",
                          text: homeInput.trim(),
                          kind: homeKind,
                          open: true,
                        });
                        setHomeInput("");
                        setPanelTab("proofread");
                        setMobileSheetTab("proofread");
                        setPanelCollapsed(false);
                        if (isMobile) {
                          setMobilePanelSheetOpen(true);
                        }
                      }}
                    >
                      {tr("开始校对", "Start proofread")}
                      <ArrowRight />
                    </button>
                  ) : writeBusy ? (
                    <button
                      type="button"
                      className="od-action"
                      onClick={() => writeAbortRef.current?.abort()}
                    >
                      <LoaderCircle className="od-spin" />
                      {t("ai.stop")}
                    </button>
                  ) : homeOutlineFirst ? (
                    <button
                      type="button"
                      className="od-action"
                      disabled={!homeInput.trim()}
                      onClick={() => void handleHomeGenerateOutline()}
                    >
                      {tr("生成提纲", "Generate Outline")}
                      <ArrowRight />
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="od-action"
                      disabled={!homeInput.trim()}
                      onClick={() => void handleHomeAiDraft()}
                    >
                      {tr("AI 起草", "Draft with AI")}
                      <ArrowRight />
                    </button>
                  )}
                </div>
              </section>

              <div className="od-row od-tools" style={{ flexWrap: "wrap" }}>
                <button
                  type="button"
                  disabled={writeBusy}
                  onClick={() => {
                    const refs = buildHomeDraftReferences();
                    officialDocStore.createDraft({
                      title: "",
                      text: homeInput,
                      kind: homeKind,
                      ...(refs.length > 0 ? { references: refs } : {}),
                      open: true,
                    });
                    setHomeInput("");
                    setPanelTab("write");
                    setMobileSheetTab("write");
                    setPanelCollapsed(false);
                  }}
                >
                  <FilePlus2 />
                  {t("home.modeEdit")}
                </button>
                <button
                  type="button"
                  disabled={writeBusy}
                  onClick={() => void handleImportClick()}
                >
                  <FileUp />
                  {t("home.importDoc")}
                </button>
                <button
                  type="button"
                  disabled={writeBusy}
                  onClick={() => {
                    const sample = officialDocStore.getExampleDraftData(locale);
                    officialDocStore.createDraft({
                      ...sample,
                      open: true,
                    });
                    setPanelTab("proofread");
                    setMobileSheetTab("proofread");
                    setPanelCollapsed(false);
                    ctx.ui.toast(t("toast.exampleLoaded"), "info");
                  }}
                >
                  <BookOpen />
                  {t("home.tryExample")}
                </button>
              </div>

              <div className="od-recent">
                <div className="od-row od-heading">
                  <Clock3 />
                  <span>{t("home.recentTitle")}</span>
                  {state.index.length > 0 && (
                    <small style={{ fontWeight: 400 }}>
                      {t("home.recentCount", { count: state.index.length })}
                    </small>
                  )}
                  <span className="od-grow" />
                  {state.index.length > 0 && renderSaveState()}
                </div>

                {state.index.length > 0 && (
                  <div className="od-recent-controls">
                    <div className="od-recent-search">
                      <Search />
                      <input
                        type="text"
                        value={homeSearchQuery}
                        onChange={(e) => setHomeSearchQuery(e.target.value)}
                        placeholder={tr("搜索标题、发文字号或摘要…", "Search title, doc no., or excerpt…")}
                        aria-label={tr("搜索最近文稿", "Search recent drafts")}
                      />
                      {homeSearchQuery && (
                        <button
                          type="button"
                          className="od-recent-clear"
                          aria-label={tr("清空搜索", "Clear search")}
                          onClick={() => setHomeSearchQuery("")}
                        >
                          <X style={{ width: 14, height: 14 }} />
                        </button>
                      )}
                    </div>
                    <select
                      className="od-recent-kind-select"
                      value={homeFilterKind}
                      onChange={(e) =>
                        setHomeFilterKind(e.target.value as "all" | OfficialDocKind)
                      }
                      aria-label={tr("按文种筛选", "Filter by document type")}
                    >
                      <option value="all">{tr("全部文种", "All types")}</option>
                      <optgroup label={tr("法定公文", "Statutory")}>
                        {OFFICIAL_STATUTORY_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {kindLabel(k)}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label={tr("事务文书", "Practical")}>
                        {OFFICIAL_PRACTICAL_KINDS.map((k) => (
                          <option key={k} value={k}>
                            {kindLabel(k)}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                  </div>
                )}

                {state.index.length === 0 ? (
                  <div className="od-empty">{t("home.emptyDesc")}</div>
                ) : filteredIndex.length === 0 ? (
                  <div className="od-empty">
                    {tr("没有符合当前搜索或筛选条件的文稿。", "No drafts match your search or filter.")}
                  </div>
                ) : (
                  <div className="od-recent-list">
                    {filteredIndex.map((entry, idx) => (
                    <div key={entry.id} className="od-row od-file">
                      <button
                        type="button"
                        className="od-grow"
                        disabled={writeBusy}
                        onClick={() => {
                          void officialDocStore.openDraft(entry.id);
                          setPanelTab("proofread");
                          setMobileSheetTab("proofread");
                        }}
                      >
                        <span className="od-fileicon">
                          <FileText />
                        </span>
                        <span className="od-grow od-clip od-file-title-row">
                          {entry.pinned && (
                            <Pin
                              className="od-pin-indicator"
                              aria-label={tr("已置顶", "Pinned")}
                            />
                          )}
                          <span className="od-clip">
                            {entry.title || entry.excerpt || t("home.untitled")}
                          </span>
                        </span>
                        {entry.redHeaderEnabled && (
                          <span className="od-badge-field">
                            {t("home.redHeaderBadge")}
                          </span>
                        )}
                        <span className="od-type">{kindLabel(entry.kind)}</span>
                        <time>{formatTime(entry.updatedAt)}</time>
                      </button>

                      <div className="od-menu">
                        <button
                          type="button"
                          disabled={writeBusy}
                          aria-label={t("toolbar.moreActions")}
                          onClick={() =>
                            setOpenMenuId(openMenuId === entry.id ? "" : entry.id)
                          }
                        >
                          <Ellipsis />
                        </button>
                        {openMenuId === entry.id && (
                          <div
                            className={`od-popup od-right${
                              idx === filteredIndex.length - 1 && filteredIndex.length > 2
                                ? " od-up"
                                : ""
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuId("");
                                void officialDocStore
                                  .togglePinDraft(entry.id)
                                  .then((pinned) => {
                                    ctx.ui.toast(
                                      pinned
                                        ? tr("已置顶该文稿", "Draft pinned")
                                        : tr("已取消置顶", "Draft unpinned"),
                                      "info"
                                    );
                                  });
                              }}
                            >
                              {entry.pinned ? <PinOff /> : <Pin />}
                              <span>
                                {entry.pinned
                                  ? tr("取消置顶", "Unpin")
                                  : tr("置顶", "Pin")}
                              </span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuId("");
                                void officialDocStore
                                  .duplicateDraft(entry.id, t("home.copySuffix"))
                                  .then((dup) => {
                                    if (dup) {
                                      ctx.ui.toast(
                                        t("toast.duplicated", {
                                          title: dup.title || t("home.untitled"),
                                        }),
                                        "success"
                                      );
                                    }
                                  });
                              }}
                            >
                              <Copy />
                              <span>{t("home.duplicateDraft")}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setOpenMenuId("");
                                void ctx.ui
                                  .confirm({
                                    title: t("home.deleteConfirmTitle"),
                                    description: t("home.deleteConfirmDesc", {
                                      title: entry.title || t("home.untitled"),
                                    }),
                                    destructive: true,
                                  })
                                  .then((confirmed) => {
                                    if (confirmed) {
                                      void officialDocStore
                                        .deleteDraft(entry.id)
                                        .then((deleted) => {
                                          if (deleted) {
                                            ctx.ui.toast(t("toast.deleted"), "info");
                                          }
                                        });
                                    }
                                  });
                              }}
                            >
                              <Trash2 />
                              <span>{t("home.deleteDraft")}</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        </React.Fragment>
      ) : (
        /* ==================== EDITOR WORKSPACE ==================== */
        <React.Fragment key="od-editor-view">
          {(() => {
            const activeRefCount = activeDraft.references?.length ?? 0;
            const dockLeftRail = !isMobile && leftRailTab !== null && rootWidth >= 1180;
            const overlayLeftRail = !isMobile && leftRailTab !== null && rootWidth < 1180;
            const bodyCharCount = countBodyCharacters(activeDraft.text);
            const outlineLengthLimit = getOfficialLengthLimit(activeDraft.kind);

            const renderOutlineList = (onItemClick?: () => void) => (
              <div className="od-left-rail-body">
                {outlineItems.length === 0 ? (
                  <div className="od-rail-empty">
                    {tr(
                      "正文中出现「一、」「（一）」「1.」标题后将自动生成大纲。",
                      "Headings like 一、, （一）, 1. will appear here automatically."
                    )}
                  </div>
                ) : (
                  <div className="od-outline-nav-list">
                    {outlineItems.map((item, idx) => (
                      <button
                        key={`${item.start}-${idx}`}
                        type="button"
                        className={`od-outline-nav-item od-outline-lvl-${item.level}`}
                        onClick={() => {
                          onItemClick?.();
                          handleLocateBodySpan({ start: item.start, end: item.end });
                        }}
                      >
                        <span className="od-clip">{item.text}</span>
                        {item.charCount > 0 && (
                          <span className="od-outline-nav-chars">{item.charCount}</span>
                        )}
                      </button>
                    ))}
                  </div>
                )}
                <div className="od-rail-summary">
                  <span
                    className={
                      outlineLengthLimit && bodyCharCount > outlineLengthLimit.limit
                        ? "od-rail-summary-warn"
                        : undefined
                    }
                  >
                    {outlineLengthLimit
                      ? tr(
                          `正文 ${bodyCharCount} / ${outlineLengthLimit.limit.toLocaleString()} 字`,
                          `${bodyCharCount} / ${outlineLengthLimit.limit.toLocaleString()} chars`
                        )
                      : tr(`正文 ${bodyCharCount} 字`, `${bodyCharCount} chars`)}
                  </span>
                  {placeholders.length > 0 && (
                    <span className="od-rail-summary-warn">
                      {tr(`待补 ${placeholders.length}`, `${placeholders.length} blanks`)}
                    </span>
                  )}
                </div>
              </div>
            );

            const renderReferencesRail = () => {
              const refs = activeDraft.references ?? [];
              return (
                <div className="od-left-rail-body">
                  <div className="od-rail-actions">
                    <button
                      type="button"
                      className="od-btn-sm od-btn-secondary"
                      disabled={refUploading || anyWriteBusy}
                      onClick={() => void handleEditorUploadReferenceFiles()}
                    >
                      {refUploading ? (
                        <LoaderCircle className="od-spin" style={{ width: 13, height: 13 }} />
                      ) : (
                        <Upload style={{ width: 13, height: 13 }} />
                      )}
                      <span>{tr("上传文件", "Upload")}</span>
                    </button>
                    <button
                      type="button"
                      className="od-btn-sm od-btn-secondary"
                      disabled={anyWriteBusy}
                      onClick={() => void handleOpenNotePicker("editor")}
                    >
                      <NotebookPen style={{ width: 13, height: 13 }} />
                      <span>{tr("引用笔记", "Notes")}</span>
                    </button>
                  </div>
                  {refs.length === 0 ? (
                    <div className="od-rail-empty">
                      {tr(
                        "暂无挂载参考资料。可上传文件或引用本地笔记，供写作时随时对照。",
                        "No references attached yet. Upload files or link local notes for quick lookup."
                      )}
                    </div>
                  ) : (
                    <div className="od-rail-ref-list">
                      {refs.map((ref) => (
                        <article key={ref.id} className="od-rail-ref-card">
                          <div className="od-rail-ref-head">
                            <span className="od-clip od-rail-ref-name" title={ref.name}>
                              {ref.name}
                            </span>
                            <span className="od-rail-ref-chars">
                              {tr(`${ref.charCount} 字`, `${ref.charCount}c`)}
                            </span>
                            <button
                              type="button"
                              className="od-rail-ref-remove"
                              aria-label={tr("移除参考资料", "Remove reference")}
                              onClick={() => handleRemoveDraftReference(ref.id)}
                            >
                              <X style={{ width: 13, height: 13 }} />
                            </button>
                          </div>
                          <div className="od-rail-ref-excerpt">{ref.content}</div>
                        </article>
                      ))}
                    </div>
                  )}
                </div>
              );
            };

            const leftRailNode = leftRailTab ? (
              <aside
                className={overlayLeftRail ? "od-left-rail od-left-rail-overlay" : "od-left-rail"}
                aria-label={
                  leftRailTab === "outline"
                    ? tr("公文大纲", "Document Outline")
                    : tr("参考资料", "References")
                }
              >
                <div className="od-left-rail-head">
                  <div className="od-left-rail-tabs" role="tablist">
                    <button
                      type="button"
                      role="tab"
                      aria-selected={leftRailTab === "outline"}
                      onClick={() => setLeftRailTab("outline")}
                    >
                      {tr("大纲", "Outline")}
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={leftRailTab === "references"}
                      onClick={() => setLeftRailTab("references")}
                    >
                      {activeRefCount > 0
                        ? tr(`参考 ${activeRefCount}`, `Refs ${activeRefCount}`)
                        : tr("参考", "Refs")}
                    </button>
                  </div>
                  <button
                    type="button"
                    className="od-rail-close"
                    aria-label={tr("收起侧栏", "Close sidebar")}
                    onClick={() => setLeftRailTab(null)}
                  >
                    <X style={{ width: 15, height: 15 }} />
                  </button>
                </div>
                {leftRailTab === "outline"
                  ? renderOutlineList(() => {
                      if (overlayLeftRail) setLeftRailTab(null);
                    })
                  : renderReferencesRail()}
              </aside>
            ) : null;

            return (
              <>
          <div className={`od-row od-bar${isMobile ? " od-mobile-header" : ""}`}>
            <button
              type="button"
              onClick={() => void officialDocStore.openDraft(null)}
            >
              <ChevronLeft />
              <span>{t("toolbar.drafts")}</span>
            </button>
            <i />
            <strong className="od-clip">
              {activeDraft.title || kindLabel(activeDraft.kind)}
            </strong>
            {!isMobile &&
              renderKindPicker(
                activeDraft.kind,
                (nextKind) =>
                  officialDocStore.updateActiveDraft(
                    { kind: nextKind },
                    { immediateHistory: true }
                  ),
                "editor-kind",
                true
              )}
            {renderSaveState()}
            <span className="od-grow" />

            {!isMobile && (
              <>
                <button
                  type="button"
                  className="od-btn-sm"
                  aria-pressed={leftRailTab === "outline"}
                  onClick={() =>
                    setLeftRailTab((cur) => (cur === "outline" ? null : "outline"))
                  }
                  title={tr("公文大纲导航", "Toggle document outline")}
                >
                  <ListTree />
                  <span>{tr("大纲", "Outline")}</span>
                </button>
                <button
                  type="button"
                  className="od-btn-sm"
                  aria-pressed={leftRailTab === "references"}
                  onClick={() =>
                    setLeftRailTab((cur) =>
                      cur === "references" ? null : "references"
                    )
                  }
                  title={tr("本文参考资料", "Toggle references")}
                >
                  <Paperclip />
                  <span>
                    {activeRefCount > 0
                      ? tr(`参考 ${activeRefCount}`, `Refs ${activeRefCount}`)
                      : tr("参考", "Refs")}
                  </span>
                </button>
                <button
                  type="button"
                  className="od-btn-sm"
                  aria-pressed={findOpen}
                  onClick={() => {
                    setFindOpen((v) => {
                      const next = !v;
                      if (next) {
                        requestAnimationFrame(() => findInputRef.current?.focus());
                      }
                      return next;
                    });
                  }}
                  title={tr("查找替换 (Ctrl+F / Ctrl+H)", "Find & Replace (Ctrl+F / Ctrl+H)")}
                  aria-label={tr("查找替换", "Find & Replace")}
                >
                  <Search />
                </button>
                <i />
              </>
            )}

            <button
              type="button"
              className={
                redHeaderFormOpen || activeDraft.meta.redHeaderEnabled
                  ? "od-btn-sm od-accept"
                  : "od-btn-sm"
              }
              aria-pressed={redHeaderFormOpen}
              onClick={() => setRedHeaderFormOpen((v) => !v)}
              title={tr("版头与公文要素设置", "Header & metadata settings")}
            >
              <Stamp />
              {!isMobile && <span>{tr("版头设置", "Header")}</span>}
            </button>

            {/* One-Click GB/T 9704 Official Document Auto-Formatter + 5-Preset Picker (desktop only; mobile uses bottom dock) */}
            {!isMobile && (
            <div className="od-menu od-format-split">
              <button
                type="button"
                className="od-btn-sm od-format-main"
                disabled={anyWriteBusy || aiProofreadBusy}
                onClick={() => handleApplyOfficialFormat()}
                title={tr(
                  "按当前文种自动执行 GB/T 9704 一键排版（不打断编辑，支持 Ctrl+Z 撤销）",
                  "One-click GB/T 9704 formatting without leaving edit mode (Ctrl+Z undoable)"
                )}
              >
                <LayoutTemplate />
                {!isMobile && <span>{tr("一键排版", "Auto Format")}</span>}
              </button>
              <button
                type="button"
                className="od-btn-sm od-format-caret"
                disabled={anyWriteBusy || aiProofreadBusy}
                aria-expanded={openMenuId === "editor-format"}
                aria-label={tr("选择公文排版版式", "Choose official layout preset")}
                onClick={() =>
                  setOpenMenuId(openMenuId === "editor-format" ? "" : "editor-format")
                }
              >
                <ChevronDown />
              </button>
              {openMenuId === "editor-format" && (
                <div className="od-popup od-right od-format-popup">
                  <div className="od-format-popup-head">
                    {tr("选择公文版式一键套版（GB/T 9704）", "Apply GB/T 9704 Layout Preset")}
                  </div>
                  {OFFICIAL_LAYOUT_PRESETS.map((preset) => {
                    const activePreset = resolveEffectiveLayoutPreset(
                      activeDraft.kind,
                      activeDraft.meta
                    );
                    const isCurrent = activePreset === preset.id;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        className="od-format-option"
                        onClick={() => handleApplyOfficialFormat(preset.id)}
                      >
                        <div className="od-format-option-main">
                          <strong>{isEn ? preset.nameEn : preset.nameZh}</strong>
                          <small>{isEn ? preset.descEn : preset.descZh}</small>
                        </div>
                        {isCurrent && <Check />}
                      </button>
                    );
                  })}

                  <div className="od-format-prefs">
                    <div className="od-format-prefs-head">
                      {t("format.prefsTitle")}
                    </div>

                    <div className="od-format-pref-row">
                      <span className="od-format-pref-label">
                        {t("format.fontProfile")}
                      </span>
                      <div className="od-format-pref-pills">
                        {(
                          [
                            ["gb2312", t("format.fontGb2312")],
                            ["standard", t("format.fontStandard")],
                          ] as Array<[OfficialFontProfile, string]>
                        ).map(([val, label]) => (
                          <button
                            key={val}
                            type="button"
                            aria-pressed={activeFormatStyle.fontProfile === val}
                            onClick={() =>
                              handleUpdateFormatStyle({ fontProfile: val })
                            }
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="od-format-pref-row">
                      <span className="od-format-pref-label">
                        {t("format.h2Style")}
                      </span>
                      <div className="od-format-pref-pills">
                        {(
                          [
                            ["kaiti", t("format.h2Kaiti")],
                            ["kaiti-bold", t("format.h2KaitiBold")],
                            ["fangsong-bold", t("format.h2FangsongBold")],
                            ["fangsong", t("format.h2Fangsong")],
                          ] as Array<[OfficialH2Style, string]>
                        ).map(([val, label]) => (
                          <button
                            key={val}
                            type="button"
                            aria-pressed={activeFormatStyle.h2Style === val}
                            onClick={() =>
                              handleUpdateFormatStyle({ h2Style: val })
                            }
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="od-format-pref-row">
                      <span className="od-format-pref-label">
                        {t("format.h3Style")}
                      </span>
                      <div className="od-format-pref-pills">
                        {(
                          [
                            ["fangsong-bold", t("format.h3Bold")],
                            ["fangsong", t("format.h3Regular")],
                          ] as Array<[OfficialH3Style, string]>
                        ).map(([val, label]) => (
                          <button
                            key={val}
                            type="button"
                            aria-pressed={activeFormatStyle.h3Style === val}
                            onClick={() =>
                              handleUpdateFormatStyle({ h3Style: val })
                            }
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="od-format-pref-row">
                      <span className="od-format-pref-label">
                        {t("format.redStar")}
                      </span>
                      <div className="od-format-pref-pills">
                        <button
                          type="button"
                          aria-pressed={activeFormatStyle.redStar}
                          onClick={() =>
                            handleUpdateFormatStyle({ redStar: true })
                          }
                        >
                          {t("format.redStarOn")}
                        </button>
                        <button
                          type="button"
                          aria-pressed={!activeFormatStyle.redStar}
                          onClick={() =>
                            handleUpdateFormatStyle({ redStar: false })
                          }
                        >
                          {t("format.redStarOff")}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}
            </div>
            )}

            {!isMobile && (
              <button
                type="button"
                className="od-btn-sm"
                aria-pressed={formattedPreview}
                onClick={() => {
                  setActiveEditPage(currentPage);
                  setFormattedPreview((v) => !v);
                }}
                title={
                  formattedPreview
                    ? tr("切换回编辑原文", "Switch back to edit mode")
                    : tr("切换排版成稿预览（单击任意段落即可回到编辑）", "Preview formatted GB/T 9704 typography")
                }
                aria-label={
                  formattedPreview ? tr("编辑原文", "Edit") : tr("预览", "Preview")
                }
              >
                {formattedPreview ? <Pencil /> : <Eye />}
                <span>
                  {formattedPreview ? tr("编辑", "Edit") : tr("预览", "Preview")}
                </span>
              </button>
            )}

            {!isMobile && <i />}
            <button
              type="button"
              className="od-btn-sm"
              disabled={anyWriteBusy || aiProofreadBusy || !state.canUndo}
              onClick={() => {
                officialDocStore.undo();
                setSelection(null);
                setCandidate(null);
                setFloatAnchor(null);
                triggerBodyFlash(null);
              }}
              title={`${t("toolbar.undo")} (Ctrl+Z)`}
              aria-label={t("toolbar.undo")}
            >
              <Undo2 />
            </button>
            <button
              type="button"
              className="od-btn-sm"
              disabled={anyWriteBusy || aiProofreadBusy || !state.canRedo}
              onClick={() => {
                officialDocStore.redo();
                setSelection(null);
                setCandidate(null);
                setFloatAnchor(null);
                triggerBodyFlash(null);
              }}
              title={`${t("toolbar.redo")} (Ctrl+Y)`}
              aria-label={t("toolbar.redo")}
            >
              <Redo2 />
            </button>
            {!isMobile && <i />}

            {/* Unified Export Dropdown */}
            <div className="od-menu">
              <button
                type="button"
                className="od-btn-sm"
                disabled={exporting}
                aria-expanded={openMenuId === "editor-export"}
                aria-label={tr("导出公文", "Export document")}
                onClick={() =>
                  setOpenMenuId(openMenuId === "editor-export" ? "" : "editor-export")
                }
              >
                {exporting ? (
                  <LoaderCircle className="od-spin" />
                ) : (
                  <Download />
                )}
                {!isMobile && (
                  <span>
                    {exporting ? t("toolbar.exporting") : tr("导出", "Export")}
                  </span>
                )}
                <ChevronDown style={{ width: 13, height: 13 }} />
              </button>
              {openMenuId === "editor-export" && (
                <div className="od-popup od-right od-export-popup">
                  <button
                    type="button"
                    disabled={exporting}
                    onClick={() => {
                      setOpenMenuId("");
                      void handleExportDocx();
                    }}
                  >
                    <FileText />
                    <span>{tr("导出标准公文 .docx", "Export standard .docx")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenuId("");
                      void copyOfficialDocPlainText(ctx, activeDraft);
                    }}
                  >
                    <Copy />
                    <span>{tr("复制纯净 OA 文本", "Copy clean OA text")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenuId("");
                      printOfficialDocAsPdf(ctx, activeDraft);
                    }}
                  >
                    <Printer />
                    <span>{tr("打印 / 导出 PDF", "Print / Export PDF")}</span>
                  </button>
                </div>
              )}
            </div>

            {!isMobile && (
              <button
                type="button"
                className="od-btn-sm"
                onClick={() => setPanelCollapsed((v) => !v)}
                title={
                  panelCollapsed
                    ? t("toolbar.expandPanel")
                    : t("toolbar.collapsePanel")
                }
                aria-label={
                  panelCollapsed
                    ? t("toolbar.expandPanel")
                    : t("toolbar.collapsePanel")
                }
              >
                {panelCollapsed ? <PanelRightOpen /> : <PanelRightClose />}
              </button>
            )}
          </div>

          <div
            className={`od-editor${
              panelCollapsed && !isMobile ? " od-panel-collapsed" : ""
            }${dockLeftRail ? " od-has-left-rail" : ""}`}
          >
            {dockLeftRail && leftRailNode}

            <div className="od-canvas-shell">
              {overlayLeftRail && (
                <div
                  className="od-left-rail-backdrop"
                  onClick={() => setLeftRailTab(null)}
                >
                  <div onClick={(e) => e.stopPropagation()}>{leftRailNode}</div>
                </div>
              )}

              {/* Floating Find & Replace Popover (zero layout shift) */}
              {findOpen && (
                <div
                  className="od-find-bar"
                  role="region"
                  aria-label={tr("查找与替换", "Find and replace")}
                >
                  <div className="od-find-row">
                    <Search className="od-find-icon" />
                    <input
                      ref={findInputRef}
                      type="text"
                      className="od-find-input"
                      value={findQuery}
                      onChange={(e) => {
                        setFindQuery(e.target.value);
                        setFindIndex(0);
                      }}
                      onKeyDown={(e) => {
                        if (
                          e.defaultPrevented ||
                          document.body.dataset.shortcutRecording === "true"
                        ) {
                          return;
                        }
                        if (e.key === "Enter") {
                          e.preventDefault();
                          handleFindStep(e.shiftKey ? -1 : 1);
                        } else if (e.key === "Escape") {
                          e.preventDefault();
                          setFindOpen(false);
                        }
                      }}
                      placeholder={tr("查找正文内容…", "Find in body…")}
                    />
                    <span className="od-find-count">
                      {findMatches.length > 0
                        ? `${Math.min(findIndex, findMatches.length - 1) + 1} / ${findMatches.length}`
                        : "0 / 0"}
                    </span>
                    <button
                      type="button"
                      className="od-find-icon-btn"
                      disabled={findMatches.length === 0}
                      aria-label={tr("上一处", "Previous match")}
                      onClick={() => handleFindStep(-1)}
                    >
                      <ChevronUp />
                    </button>
                    <button
                      type="button"
                      className="od-find-icon-btn"
                      disabled={findMatches.length === 0}
                      aria-label={tr("下一处", "Next match")}
                      onClick={() => handleFindStep(1)}
                    >
                      <ChevronDown />
                    </button>
                    <button
                      type="button"
                      className="od-find-icon-btn"
                      aria-pressed={replaceOpen}
                      aria-label={tr("展开替换", "Toggle replace")}
                      title={tr("替换", "Replace")}
                      onClick={() => setReplaceOpen((v) => !v)}
                    >
                      <Replace />
                    </button>
                    <button
                      type="button"
                      className="od-find-icon-btn"
                      aria-label={tr("关闭查找", "Close find bar")}
                      onClick={() => setFindOpen(false)}
                    >
                      <X />
                    </button>
                  </div>
                  {replaceOpen && (
                    <div className="od-find-row od-replace-row">
                      <input
                        type="text"
                        className="od-find-input"
                        value={replaceQuery}
                        onChange={(e) => setReplaceQuery(e.target.value)}
                        onKeyDown={(e) => {
                          if (
                            e.defaultPrevented ||
                            document.body.dataset.shortcutRecording === "true"
                          ) {
                            return;
                          }
                          if (e.key === "Enter") {
                            e.preventDefault();
                            handleReplaceCurrent();
                          }
                        }}
                        placeholder={tr("替换为…", "Replace with…")}
                      />
                      <button
                        type="button"
                        className="od-btn-sm od-btn-secondary"
                        disabled={findMatches.length === 0 || anyWriteBusy || aiProofreadBusy}
                        onClick={handleReplaceCurrent}
                      >
                        {tr("替换", "Replace")}
                      </button>
                      <button
                        type="button"
                        className="od-btn-sm od-btn-secondary"
                        disabled={findMatches.length === 0 || anyWriteBusy || aiProofreadBusy}
                        onClick={handleReplaceAll}
                      >
                        {tr("全部替换", "All")}
                      </button>
                    </div>
                  )}
                </div>
              )}

              {/* Floating RedHeader Metadata Popover on Desktop (never pushes A4 paper down!) */}
              {!isMobile && redHeaderFormOpen && (
                <div
                  className="od-meta-popover"
                  role="dialog"
                  aria-label={tr("版头与公文要素设置", "Header and metadata settings")}
                >
                  <div className="od-meta-popover-bar">
                    <button
                      type="button"
                      className={
                        activeDraft.meta.redHeaderEnabled
                          ? "od-btn-sm od-accept"
                          : "od-btn-sm od-btn-secondary"
                      }
                      aria-pressed={activeDraft.meta.redHeaderEnabled}
                      onClick={handleToggleRedHeader}
                    >
                      <Stamp style={{ width: 14, height: 14 }} />
                      <span>
                        {activeDraft.meta.redHeaderEnabled
                          ? tr("红头版式：已开启", "Red Header: On")
                          : tr("红头版式：未开启", "Red Header: Off")}
                      </span>
                    </button>
                    <span className="od-grow" />
                    <button
                      type="button"
                      className="od-btn-sm"
                      onClick={() => setRedHeaderFormOpen(false)}
                      aria-label={tr("关闭版头设置", "Close header settings")}
                    >
                      <X style={{ width: 15, height: 15 }} />
                    </button>
                  </div>
                  <div className="od-meta-popover-body">
                    <RedHeaderForm
                      meta={activeDraft.meta}
                      preset={resolveEffectiveLayoutPreset(
                        activeDraft.kind,
                        activeDraft.meta
                      )}
                      isEn={isEn}
                      disabled={writeBusy}
                      hasUnitDefaults={hasUnitDefaults}
                      onApplyUnitDefaults={handleApplyUnitDefaults}
                      onChange={handleMetaChange}
                    />
                  </div>
                </div>
              )}

              <div
                ref={canvasRef}
                className="od-canvas"
                style={{ flexDirection: "column", gap: 14 }}
                onScroll={(e) => {
                  setFloatAnchor(null);
                  if (!isMobile && pageViewMode === "continuous") {
                    const stackOffsetTop = stackRef.current?.offsetTop ?? 24;
                    const top = Math.max(0, e.currentTarget.scrollTop - Math.max(0, stackOffsetTop - 24));
                    const strideH = A4_SHEET_STRIDE_PX * effectiveZoom;
                    const inferred = Math.max(
                      1,
                      Math.min(pageCount, Math.floor((top + strideH * 0.35) / strideH) + 1)
                    );
                    if (inferred !== currentPage) {
                      setCurrentPage(inferred);
                    }
                    const activeEl = document.activeElement;
                    const isEditingText =
                      activeEl === bodyRef.current || activeEl === titleRef.current;
                    if (!isEditingText && !bodyDragActiveRef.current && inferred !== activeEditPage) {
                      setActiveEditPage(inferred);
                    }
                  }
                }}
              >

                {(() => {
                  const effectivePreset = resolveEffectiveLayoutPreset(
                    activeDraft.kind,
                    activeDraft.meta
                  );
                  const presetDesc = getLayoutPresetDescriptor(effectivePreset);
                  const isLetter = effectivePreset === "letter";
                  const isUpward = effectivePreset === "upward";
                  const isMinutes = effectivePreset === "minutes";
                  const showRedHeader = effectivePreset !== "plain";
                  const activeMarginTopPx = isLetter
                    ? A4_LETTER_MARGIN_TOP_PX
                    : A4_MARGIN_TOP_PX;

                  const h2ClassName =
                    activeFormatStyle.h2Style === "kaiti-bold"
                      ? "od-fmt-h2 od-fmt-h2-kaiti-bold"
                      : activeFormatStyle.h2Style === "fangsong-bold"
                        ? "od-fmt-h2 od-fmt-h2-fangsong-bold"
                        : activeFormatStyle.h2Style === "fangsong"
                          ? "od-fmt-h2 od-fmt-h2-fangsong"
                          : "od-fmt-h2 od-fmt-h2-kaiti";
                  const h3ClassName =
                    activeFormatStyle.h3Style === "fangsong"
                      ? "od-fmt-h3 od-fmt-h3-regular"
                      : "od-fmt-h3 od-fmt-h3-bold";

                  const renderRangeWithHighlights = (
                    text: string,
                    rangeStart: number,
                    rangeEnd: number
                  ): React.ReactNode => {
                    if (rangeEnd <= rangeStart) return null;
                    if (highlightSegments.length === 0) {
                      return text.slice(rangeStart, rangeEnd);
                    }
                    const nodes: React.ReactNode[] = [];
                    let cursor = rangeStart;
                    for (let i = 0; i < highlightSegments.length; i++) {
                      const seg: TextHighlightSegment = highlightSegments[i];
                      if (seg.end <= rangeStart) continue;
                      if (seg.start >= rangeEnd) break;
                      const overlapStart = Math.max(rangeStart, seg.start);
                      const overlapEnd = Math.min(rangeEnd, seg.end);
                      if (overlapStart > cursor) {
                        nodes.push(
                          <React.Fragment key={`p-${cursor}`}>
                            {text.slice(cursor, overlapStart)}
                          </React.Fragment>
                        );
                      }
                      const sliceText = text.slice(overlapStart, overlapEnd);
                      if (seg.kind === "plain") {
                        nodes.push(
                          <React.Fragment key={`s-${overlapStart}`}>
                            {sliceText}
                          </React.Fragment>
                        );
                      } else {
                        const cls =
                          seg.kind === "polishing"
                            ? "od-mark-polishing"
                            : seg.kind === "flash"
                              ? "od-mark-flash"
                              : seg.kind === "selection"
                                ? "od-mark-sel"
                                : seg.kind === "error"
                                  ? "od-mark-error"
                                  : seg.kind === "warning"
                                    ? "od-mark-warning"
                                    : "od-mark-info";
                        nodes.push(
                          <mark
                            key={`m-${overlapStart}-${i}`}
                            className={cls}
                            data-issue-id={seg.issueId}
                            data-at={seg.issueAt}
                            onClick={(e) => {
                              if (!seg.issueId) return;
                              e.stopPropagation();
                              setPanelTab("proofread");
                              setMobileSheetTab("proofread");
                              if (isMobile) {
                                setMobilePanelSheetOpen(true);
                              } else if (panelCollapsed) {
                                setPanelCollapsed(false);
                              }
                              handleLocateBodySpan(
                                { start: seg.start, end: seg.end },
                                seg.issueId
                              );
                            }}
                          >
                            {sliceText}
                          </mark>
                        );
                      }
                      cursor = overlapEnd;
                    }
                    if (cursor < rangeEnd) {
                      nodes.push(
                        <React.Fragment key={`t-${cursor}`}>
                          {text.slice(cursor, rangeEnd)}
                        </React.Fragment>
                      );
                    }
                    return nodes.length > 0 ? nodes : text.slice(rangeStart, rangeEnd);
                  };

                  const renderFormattedBody = (pageNum?: number) => {
                    const rawText = activeDraft.text;
                    const lineSpans: Array<{ start: number; end: number }> = [];
                    const nlRe = /\r\n|\r|\n/g;
                    let lastIdx = 0;
                    let nlMatch: RegExpExecArray | null;
                    while ((nlMatch = nlRe.exec(rawText)) !== null) {
                      lineSpans.push({ start: lastIdx, end: nlMatch.index });
                      lastIdx = nlMatch.index + nlMatch[0].length;
                    }
                    lineSpans.push({ start: lastIdx, end: rawText.length });
                    const classifiedLines = classifyOfficialLines(
                      lineSpans.map((sp) => rawText.slice(sp.start, sp.end)).join("\n")
                    );

                    const elements: React.ReactNode[] = [];
                    let i = 0;
                    while (i < classifiedLines.length) {
                      const seg = classifiedLines[i];
                      const span = lineSpans[i] ?? { start: 0, end: 0 };
                      const lineStart = span.start;
                      const lineEnd = span.end;

                      if (!seg.raw.trim()) {
                        elements.push(<div key={`b-${i}`} className="od-fmt-blank" />);
                        i++;
                        continue;
                      }

                      // Group consecutive pipe-separated table rows into a crisp official table
                      if (seg.type === "table") {
                        const tableRows: string[][] = [];
                        const tableStartIdx = i;
                        while (
                          i < classifiedLines.length &&
                          classifiedLines[i].type === "table"
                        ) {
                          const rowRaw = classifiedLines[i].raw
                            .trim()
                            .replace(/^\|/, "")
                            .replace(/\|$/, "");
                          const cells = rowRaw
                            .split(/\s*[|｜]\s*/)
                            .map((c) => c.trim());
                          const isMdSep = cells.every((c) => /^:?-+:?$/.test(c));
                          if (!isMdSep && cells.length >= 2) {
                            tableRows.push(cells);
                          }
                          i++;
                        }
                        if (tableRows.length > 0) {
                          const colCount = Math.max(...tableRows.map((r) => r.length));
                          const [headRow, ...bodyRows] = tableRows;
                          elements.push(
                            <table key={`tbl-${tableStartIdx}`} className="od-fmt-table">
                              <thead>
                                <tr>
                                  {Array.from({ length: colCount }).map((_, cIdx) => (
                                    <th key={cIdx}>{headRow[cIdx] ?? ""}</th>
                                  ))}
                                </tr>
                              </thead>
                              {bodyRows.length > 0 && (
                                <tbody>
                                  {bodyRows.map((row, rIdx) => (
                                    <tr key={rIdx}>
                                      {Array.from({ length: colCount }).map((_, cIdx) => (
                                        <td key={cIdx}>{row[cIdx] ?? ""}</td>
                                      ))}
                                    </tr>
                                  ))}
                                </tbody>
                              )}
                            </table>
                          );
                        }
                        continue;
                      }

                      const handleClickFormattedParagraph = (
                        e: React.MouseEvent<HTMLParagraphElement>,
                        targetOffset: number
                      ) => {
                        if (
                          (e.target as HTMLElement | null)?.closest(
                            "mark[data-issue-id]"
                          )
                        ) {
                          return;
                        }
                        if (typeof pageNum === "number") {
                          setCurrentPage(pageNum);
                          setActiveEditPage(pageNum);
                        }
                        handleLocateBodySpan({
                          start: targetOffset,
                          end: targetOffset,
                        });
                      };

                      if (seg.type === "h1" && seg.lead) {
                        const leadEnd = lineStart + seg.lead.length;
                        elements.push(
                          <p
                            key={`p-${i}`}
                            className="od-fmt-p"
                            onClick={(e) => handleClickFormattedParagraph(e, lineStart)}
                          >
                            <span className="od-fmt-h1">
                              {renderRangeWithHighlights(rawText, lineStart, leadEnd)}
                            </span>
                            {seg.rest
                              ? renderRangeWithHighlights(rawText, leadEnd, lineEnd)
                              : null}
                          </p>
                        );
                      } else if (seg.type === "h2" && seg.lead) {
                        const leadEnd = lineStart + seg.lead.length;
                        elements.push(
                          <p
                            key={`p-${i}`}
                            className="od-fmt-p"
                            onClick={(e) => handleClickFormattedParagraph(e, lineStart)}
                          >
                            <span className={h2ClassName}>
                              {renderRangeWithHighlights(rawText, lineStart, leadEnd)}
                            </span>
                            {seg.rest
                              ? renderRangeWithHighlights(rawText, leadEnd, lineEnd)
                              : null}
                          </p>
                        );
                      } else if (seg.type === "h3" && seg.lead) {
                        const leadEnd = lineStart + seg.lead.length;
                        elements.push(
                          <p
                            key={`p-${i}`}
                            className="od-fmt-p"
                            onClick={(e) => handleClickFormattedParagraph(e, lineStart)}
                          >
                            <span className={h3ClassName}>
                              {renderRangeWithHighlights(rawText, lineStart, leadEnd)}
                            </span>
                            {seg.rest
                              ? renderRangeWithHighlights(rawText, leadEnd, lineEnd)
                              : null}
                          </p>
                        );
                      } else if (seg.type === "h4" && seg.lead) {
                        const leadEnd = lineStart + seg.lead.length;
                        elements.push(
                          <p
                            key={`p-${i}`}
                            className="od-fmt-p"
                            onClick={(e) => handleClickFormattedParagraph(e, lineStart)}
                          >
                            <span className="od-fmt-h4">
                              {renderRangeWithHighlights(rawText, lineStart, leadEnd)}
                            </span>
                            {seg.rest
                              ? renderRangeWithHighlights(rawText, leadEnd, lineEnd)
                              : null}
                          </p>
                        );
                      } else if (seg.type === "attachment") {
                        const trimmedStart =
                          lineStart + (seg.raw.length - seg.raw.replace(/^[\u3000 ]+/, "").length);
                        elements.push(
                          <p
                            key={`p-${i}`}
                            className="od-fmt-p od-fmt-attach"
                            onClick={(e) => handleClickFormattedParagraph(e, trimmedStart)}
                          >
                            {renderRangeWithHighlights(rawText, trimmedStart, lineEnd)}
                          </p>
                        );
                      } else if (seg.type === "attachment-item") {
                        const trimmedStart =
                          lineStart + (seg.raw.length - seg.raw.replace(/^[\u3000 ]+/, "").length);
                        elements.push(
                          <p
                            key={`p-${i}`}
                            className="od-fmt-p od-fmt-attach-item"
                            onClick={(e) => handleClickFormattedParagraph(e, trimmedStart)}
                          >
                            {renderRangeWithHighlights(rawText, trimmedStart, lineEnd)}
                          </p>
                        );
                      } else {
                        elements.push(
                          <p
                            key={`p-${i}`}
                            className="od-fmt-p"
                            onClick={(e) => handleClickFormattedParagraph(e, lineStart)}
                          >
                            {renderRangeWithHighlights(rawText, lineStart, lineEnd)}
                          </p>
                        );
                      }
                      i++;
                    }

                    return (
                      <div
                        className="od-fmt-body-sheet"
                        onDoubleClick={() => {
                          if (typeof pageNum === "number") {
                            setCurrentPage(pageNum);
                            setActiveEditPage(pageNum);
                          }
                          setFormattedPreview(false);
                        }}
                        title={tr(
                          "单击任意段落定位并编辑",
                          "Click any paragraph to edit"
                        )}
                      >
                        {elements}
                      </div>
                    );
                  };

                  const usingGbFonts =
                    activeFormatStyle.fontProfile === "gb2312" &&
                    localFontStatus.hasFangSongGb &&
                    localFontStatus.hasXiaobiaosong;
                  const detectedFontLabel = (() => {
                    if (activeFormatStyle.fontProfile === "standard") {
                      return isEn
                        ? "Standard Windows/WPS Fonts (FangSong · KaiTi)"
                        : "通用字体档：华文中宋 · 仿宋 · 楷体";
                    }
                    if (usingGbFonts) {
                      return isEn
                        ? "GB/T 9704 Fonts Ready (FZXiaoBiaoSong · FangSong_GB2312)"
                        : "国标字体已就绪：方正小标宋 · 仿宋_GB2312 · 楷体_GB2312";
                    }
                    const parts: string[] = [];
                    parts.push(
                      localFontStatus.hasXiaobiaosong
                        ? "方正小标宋"
                        : isEn
                          ? "Zhongsong/SimSun"
                          : "华文中宋/宋体"
                    );
                    parts.push(
                      localFontStatus.hasFangSongGb
                        ? "仿宋_GB2312"
                        : localFontStatus.hasFangSong
                          ? isEn
                            ? "FangSong"
                            : "仿宋(系统)"
                          : "Serif"
                    );
                    parts.push(
                      localFontStatus.hasKaiTiGb
                        ? "楷体_GB2312"
                        : localFontStatus.hasKaiTi
                          ? isEn
                            ? "KaiTi"
                            : "楷体(系统)"
                          : "Serif"
                    );
                    return isEn
                      ? `Fallback active: ${parts.join(" · ")}`
                      : `已匹配本机字体：${parts.join(" · ")}`;
                  })();

                  const formattedBannerNode =
                    formattedPreview && !isMobile ? (
                      <div className="od-fmt-banner" style={{ maxWidth: 794, width: "100%", margin: "0 auto" }}>
                        <div className="od-fmt-banner-info">
                          <span className="od-fmt-banner-preset">
                            {isEn ? presetDesc.shortEn : presetDesc.shortZh}
                          </span>
                          <span
                            className={`od-fmt-banner-chip${usingGbFonts ? "" : " is-fallback"}`}
                            title={tr(
                              "可在「一键排版 ▾」中切换国标 GB2312 与 Windows 通用字体档位及二/三级标题样式",
                              "Adjust font profile and H2/H3 heading styles in the Auto Format menu"
                            )}
                          >
                            {detectedFontLabel}
                          </span>
                        </div>
                        <div className="od-fmt-banner-actions">
                          <button
                            type="button"
                            className="od-fmt-banner-btn"
                            onClick={() => {
                              setActiveEditPage(currentPage);
                              setFormattedPreview(false);
                            }}
                          >
                            <Pencil />
                            <span>{t("format.bannerExitPreview")}</span>
                          </button>
                        </div>
                      </div>
                    ) : null;

                  const renderDocumentFlow = (
                    flowMode: "live" | "passive" | "formatted",
                    sheetPageNum?: number
                  ) => (
                    <>
                      {showRedHeader ? (
                        <>
                          {activeDraft.meta.urgency && (
                            <div
                              className="od-paper-urgency"
                              onClick={() => setRedHeaderFormOpen(true)}
                              title={tr("点击编辑紧急程度", "Click to edit urgency")}
                            >
                              {activeDraft.meta.urgency}
                            </div>
                          )}
                          <div
                            className={`od-paper-redhead${
                              isLetter ? " od-paper-redhead-letter" : ""
                            }`}
                            onClick={() => setRedHeaderFormOpen(true)}
                            style={{ cursor: "pointer", whiteSpace: "pre-line" }}
                            title={tr("点击编辑版头红头信息", "Click to edit red-header metadata")}
                          >
                            {activeDraft.meta.header ||
                              (isMinutes
                                ? tr("XX 会议纪要（点击填写）", "Meeting Minutes Banner")
                                : tr("发文机关标志（点击填写）", "Issuing Authority Banner"))}
                          </div>

                          {isLetter ? (
                            <>
                              <div className="od-paper-redline-double" />
                              {activeDraft.meta.docNo && (
                                <div
                                  className="od-paper-docno od-paper-docno-right"
                                  onClick={() => setRedHeaderFormOpen(true)}
                                  style={{ cursor: "pointer" }}
                                >
                                  {activeDraft.meta.docNo}
                                </div>
                              )}
                            </>
                          ) : isUpward && activeDraft.meta.issuer?.trim() ? (
                            <>
                              <div
                                className="od-paper-upward-row"
                                onClick={() => setRedHeaderFormOpen(true)}
                                style={{ cursor: "pointer" }}
                                title={tr("点击编辑发文字号与签发人", "Click to edit doc no. and issuer")}
                              >
                                <span>{activeDraft.meta.docNo}</span>
                                <span>
                                  {tr("签发人：", "Issuer: ")}
                                  <span className="od-paper-issuer-name">
                                    {activeDraft.meta.issuer}
                                  </span>
                                </span>
                              </div>
                              <div className="od-paper-redline" />
                            </>
                          ) : (
                            <>
                              {activeDraft.meta.docNo && (
                                <div
                                  className="od-paper-docno"
                                  onClick={() => setRedHeaderFormOpen(true)}
                                  style={{ cursor: "pointer" }}
                                >
                                  {activeDraft.meta.docNo}
                                </div>
                              )}
                              {effectivePreset === "formal" && activeFormatStyle.redStar ? (
                                <div className="od-paper-redline-star" aria-hidden="true">
                                  <span>★</span>
                                </div>
                              ) : (
                                <div className="od-paper-redline" />
                              )}
                            </>
                          )}
                        </>
                      ) : (
                        activeDraft.meta.docNo && (
                          <div
                            className="od-paper-docno"
                            onClick={() => setRedHeaderFormOpen(true)}
                            style={{ cursor: "pointer" }}
                            title={tr("点击编辑发文字号与版式要素", "Click to edit layout metadata")}
                          >
                            {activeDraft.meta.docNo}
                          </div>
                        )
                      )}

                      {flowMode === "live" ? (
                        <textarea
                          key="od-editor-title-input"
                          ref={titleRef}
                          rows={1}
                          className="od-title"
                          aria-label={t("field.title")}
                          placeholder={t("editor.titlePlaceholder")}
                          value={activeDraft.title}
                          readOnly={writeBusy}
                          onChange={(e) =>
                            officialDocStore.updateActiveDraft({ title: e.target.value })
                          }
                        />
                      ) : (
                        <div
                          className="od-title od-title-mirror"
                          style={
                            flowMode === "passive"
                              ? { minHeight: titleHeightPx }
                              : undefined
                          }
                          onDoubleClick={
                            flowMode === "formatted"
                              ? () => {
                                  if (typeof sheetPageNum === "number") {
                                    setCurrentPage(sheetPageNum);
                                    setActiveEditPage(sheetPageNum);
                                  }
                                  setFormattedPreview(false);
                                }
                              : undefined
                          }
                        >
                          {activeDraft.title || (
                            <span className="od-mirror-placeholder">
                              {t("editor.titlePlaceholder")}
                            </span>
                          )}
                        </div>
                      )}

                      {!isMinutes && activeDraft.meta.recipient && (
                        <div
                          className="od-paper-recipient"
                          onClick={() => setRedHeaderFormOpen(true)}
                          style={{ cursor: "pointer" }}
                          title={tr("点击编辑主送机关", "Click to edit recipient")}
                        >
                          {activeDraft.meta.recipient}
                        </div>
                      )}

                      {flowMode === "formatted" ? (
                        renderFormattedBody(sheetPageNum)
                      ) : flowMode === "passive" ? (
                        <div
                          className="od-body od-body-passive"
                          style={{ minHeight: bodyHeightPx }}
                        >
                          {activeDraft.text ? (
                            renderMirrorContent()
                          ) : (
                            <span className="od-mirror-placeholder">
                              {t("editor.bodyPlaceholder")}
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="od-body">
                          <div aria-hidden="true" ref={mirrorRef} className="od-mirror">
                            {renderMirrorContent()}
                          </div>
                          <textarea
                            ref={bodyRef}
                            aria-label={t("field.body")}
                            placeholder={t("editor.bodyPlaceholder")}
                            readOnly={writeBusy || followUpBusy || aiProofreadBusy}
                            value={activeDraft.text}
                            onCompositionStart={() => {
                              isComposingRef.current = true;
                            }}
                            onCompositionEnd={(e) => {
                              isComposingRef.current = false;
                              const pos = e.currentTarget.selectionStart;
                              requestAnimationFrame(() => syncPageToCaret(pos));
                            }}
                            onMouseDown={() => {
                              bodyDragActiveRef.current = true;
                            }}
                            onBlur={() => {
                              setFloatAnchor(null);
                            }}
                            onChange={(e) => {
                              const nextVal = e.target.value;
                              const nextCaret = e.currentTarget.selectionStart;
                              officialDocStore.updateActiveDraft({ text: nextVal });
                              setCaretPos(nextCaret);
                              setCandidate(null);
                              setFloatAnchor(null);
                              triggerBodyFlash(null);
                              if (!isMobile && !isComposingRef.current) {
                                requestAnimationFrame(() => syncPageToCaret(nextCaret));
                              }
                            }}
                            onKeyUp={(e) => {
                              const pos = e.currentTarget.selectionStart;
                              setCaretPos(pos);
                              if (
                                !isMobile &&
                                (e.key === "ArrowUp" ||
                                  e.key === "ArrowDown" ||
                                  e.key === "ArrowLeft" ||
                                  e.key === "ArrowRight" ||
                                  e.key === "PageUp" ||
                                  e.key === "PageDown" ||
                                  e.key === "Home" ||
                                  e.key === "End" ||
                                  e.key === "Enter" ||
                                  e.key === "Backspace")
                              ) {
                                requestAnimationFrame(() => syncPageToCaret(pos));
                              }
                            }}
                            onMouseUp={(e) => {
                              bodyDragActiveRef.current = false;
                              const el = e.currentTarget;
                              const start = el.selectionStart;
                              const end = el.selectionEnd;
                              setCaretPos(start);
                              if (
                                !isMobile &&
                                !anyWriteBusy &&
                                !aiProofreadBusy &&
                                end > start &&
                                activeDraft.text.slice(start, end).trim()
                              ) {
                                const barWidth = isEn ? 385 : 316;
                                const left = Math.max(
                                  10,
                                  Math.min(
                                    e.clientX - barWidth / 2,
                                    window.innerWidth - barWidth - 10
                                  )
                                );
                                const top =
                                  e.clientY - 46 > 12
                                    ? e.clientY - 46
                                    : Math.min(e.clientY + 14, window.innerHeight - 44);
                                setFloatAnchor({ left, top });
                              } else {
                                setFloatAnchor(null);
                              }
                            }}
                            onSelect={(e) => {
                              const { selectionStart: start, selectionEnd: end } =
                                e.currentTarget;
                              setCaretPos(start);
                              if (programmaticLocateRef.current) {
                                programmaticLocateRef.current = false;
                                return;
                              }
                              if (start !== end) {
                                setSelection({ start, end });
                              } else if (document.activeElement === e.currentTarget) {
                                setSelection(null);
                                setFloatAnchor(null);
                              }
                            }}
                          />
                        </div>
                      )}

                      {!isMinutes &&
                        (activeDraft.meta.signer || activeDraft.meta.date) && (
                          <div
                            className="od-paper-signoff"
                            onClick={() => setRedHeaderFormOpen(true)}
                            style={{ cursor: "pointer" }}
                            title={tr("点击编辑落款与成文日期", "Click to edit signer and date")}
                          >
                            {activeDraft.meta.signer && (
                              <div>{activeDraft.meta.signer}</div>
                            )}
                            {activeDraft.meta.date && <div>{activeDraft.meta.date}</div>}
                          </div>
                        )}

                      {(() => {
                        const footnoteRaw = activeDraft.meta.footnote?.trim() ?? "";
                        const disclosureRaw =
                          activeDraft.meta.disclosure?.trim() ?? "";
                        const lines: string[] = [];
                        if (footnoteRaw) {
                          const clean = footnoteRaw
                            .replace(/^[（(]+/, "")
                            .replace(/[）)]+$/, "")
                            .trim();
                          lines.push(clean ? `（${clean}）` : footnoteRaw);
                        }
                        if (disclosureRaw && !footnoteRaw.includes(disclosureRaw)) {
                          lines.push(`（此件${disclosureRaw}）`);
                        }
                        if (lines.length === 0) return null;
                        return (
                          <div
                            className="od-paper-footnote"
                            onClick={() => setRedHeaderFormOpen(true)}
                            style={{ cursor: "pointer" }}
                          >
                            {lines.map((line, idx) => (
                              <div key={idx}>{line}</div>
                            ))}
                          </div>
                        );
                      })()}

                      {(activeDraft.meta.cc?.trim() ||
                        (!isLetter && activeDraft.meta.printInfo?.trim())) && (
                        <div
                          className={`od-paper-colophon${
                            isLetter ? " od-paper-colophon-letter" : ""
                          }`}
                          onClick={() => setRedHeaderFormOpen(true)}
                          style={{ cursor: "pointer" }}
                          title={tr("点击编辑版记抄送与印发信息", "Click to edit colophon")}
                        >
                          {activeDraft.meta.cc?.trim() && (
                            <div className="od-paper-colophon-row">
                              {tr("抄送：", "CC: ")}
                              {activeDraft.meta.cc
                                .trim()
                                .replace(/^抄送[：:]\s*/, "")
                                .replace(/[。．]+$/, "")}
                              。
                            </div>
                          )}
                          {!isLetter && activeDraft.meta.printInfo?.trim() && (
                            <div className="od-paper-colophon-row">
                              {activeDraft.meta.printInfo.trim()}
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  );

                  // Mobile responsive single sheet
                  if (isMobile) {
                    return (
                      <section className="od-page">
                        <div ref={flowRef}>
                          {renderDocumentFlow(formattedPreview ? "formatted" : "live")}
                        </div>
                        <small>
                          {kindLabel(activeDraft.kind)}　·　
                          {t("toolbar.charCount", {
                            count: countBodyCharacters(activeDraft.text),
                          })}
                          {visibleIssues.length > 0 &&
                            `　·　${t("proofread.issueCount", { count: visibleIssues.length })}`}
                        </small>
                      </section>
                    );
                  }

                  // Desktop Paged A4 (single sheet, flip page by page)
                  if (pageViewMode === "paged") {
                    const safePageIdx = Math.max(0, Math.min(pageSlices.length - 1, currentPage - 1));
                    const activeSlice = pageSlices[safePageIdx] ?? DEFAULT_PAGE_SLICES[0];
                    const showPageNum = !(isLetter && safePageIdx === 0);

                    return (
                      <>
                        {formattedBannerNode}
                        <section
                          data-a4-page={safePageIdx + 1}
                          className={`od-page od-page-a4 od-page-a4-paged${
                            isLetter ? " is-letter-preset" : ""
                          }`}
                          style={{ zoom: effectiveZoom } as React.CSSProperties}
                        >
                          <div className="od-a4-margin-top" />
                          <div className="od-a4-window-slot">
                            <div
                              className="od-a4-clip"
                              style={{ height: activeSlice.height }}
                              onScroll={(e) => {
                                if (e.currentTarget.scrollTop !== 0) {
                                  e.currentTarget.scrollTop = 0;
                                }
                              }}
                            >
                              <div
                                ref={flowRef}
                                className="od-a4-flow"
                                style={{ top: -activeSlice.startY }}
                              >
                                {renderDocumentFlow(
                                  formattedPreview ? "formatted" : "live",
                                  safePageIdx + 1
                                )}
                              </div>
                            </div>
                          </div>
                          <div className="od-a4-margin-bottom">
                            {showPageNum && (
                              <span className="od-a4-page-num">
                                {`— ${safePageIdx + 1} —`}
                              </span>
                            )}
                            <span className="od-a4-page-meta">
                              A4 · {tr(`共 ${pageCount} 页`, `${pageCount}p`)}
                            </span>
                          </div>
                        </section>
                      </>
                    );
                  }

                  // Desktop Continuous Multi-Sheet A4 (Word / WPS discrete stacked A4 sheets)
                  const safeEditIdx = Math.max(
                    0,
                    Math.min(pageSlices.length - 1, activeEditPage - 1)
                  );
                  const liveSlice = pageSlices[safeEditIdx] ?? DEFAULT_PAGE_SLICES[0];

                  const handleActivatePassiveSheet = (
                    e: React.MouseEvent<HTMLElement>,
                    targetPageNum: number
                  ) => {
                    const targetEl = e.target as HTMLElement | null;
                    if (
                      targetEl?.closest(
                        ".od-paper-redhead, .od-paper-docno, .od-paper-upward-row, .od-paper-recipient, .od-paper-signoff, .od-paper-footnote, .od-paper-colophon"
                      )
                    ) {
                      return;
                    }
                    const clickedTitle = Boolean(targetEl?.closest(".od-title-mirror"));
                    const passiveBodyEl =
                      e.currentTarget.querySelector<HTMLElement>(".od-body-passive");
                    const clickedOffset =
                      !clickedTitle && passiveBodyEl
                        ? resolveClickedBodyOffset(e.clientX, e.clientY, passiveBodyEl)
                        : null;

                    setActiveEditPage(targetPageNum);
                    setCurrentPage(targetPageNum);

                    requestAnimationFrame(() => {
                      if (clickedTitle && titleRef.current) {
                        titleRef.current.focus({ preventScroll: true });
                        return;
                      }
                      const bodyEl = bodyRef.current;
                      if (!bodyEl) return;
                      bodyEl.focus({ preventScroll: true });
                      if (clickedOffset !== null) {
                        const clamped = Math.max(
                          0,
                          Math.min(clickedOffset, activeDraft.text.length)
                        );
                        bodyEl.setSelectionRange(clamped, clamped);
                        setCaretPos(clamped);
                      }
                    });
                  };

                  return (
                    <>
                      {formattedBannerNode}
                      <div
                        ref={stackRef}
                        className={`od-a4-stack${isLetter ? " is-letter-preset" : ""}`}
                        style={{ zoom: effectiveZoom } as React.CSSProperties}
                      >
                        {pageSlices.map((slice, idx) => {
                          const pageNum = idx + 1;
                          const isLiveSheet = !formattedPreview && idx === safeEditIdx;
                          const showPageNum = !(isLetter && idx === 0);

                          return (
                            <section
                              key={pageNum}
                              data-a4-page={pageNum}
                              className={`od-page od-page-a4 od-page-a4-sheet${
                                isLetter ? " is-letter-preset" : ""
                              }`}
                              onMouseEnter={
                                !formattedPreview && !isLiveSheet
                                  ? () => {
                                      const activeEl = document.activeElement;
                                      const isEditingText =
                                        activeEl === bodyRef.current ||
                                        activeEl === titleRef.current;
                                      if (!isEditingText && !bodyDragActiveRef.current) {
                                        setActiveEditPage(pageNum);
                                      }
                                    }
                                  : undefined
                              }
                              onMouseDown={
                                !formattedPreview && !isLiveSheet
                                  ? (e) => handleActivatePassiveSheet(e, pageNum)
                                  : undefined
                              }
                            >
                              <div className="od-a4-margin-top" />
                              <div className="od-a4-window-slot">
                                <div
                                  className="od-a4-clip"
                                  style={{
                                    height: slice.height,
                                    visibility: isLiveSheet ? "hidden" : "visible",
                                  }}
                                >
                                  <div
                                    ref={formattedPreview && idx === 0 ? flowRef : undefined}
                                    className="od-a4-flow"
                                    style={{ top: -slice.startY }}
                                  >
                                    {renderDocumentFlow(
                                      formattedPreview ? "formatted" : "passive",
                                      pageNum
                                    )}
                                  </div>
                                </div>
                              </div>
                              <div className="od-a4-margin-bottom">
                                {showPageNum && (
                                  <span className="od-a4-page-num">
                                    {`— ${pageNum} —`}
                                  </span>
                                )}
                                <span className="od-a4-page-meta">
                                  {tr(
                                    `第 ${pageNum} / ${pageCount} 页`,
                                    `${pageNum} / ${pageCount}`
                                  )}
                                </span>
                              </div>
                            </section>
                          );
                        })}

                        {/* Single persistent live editing flow overlaid cleanly on the active sheet */}
                        {!formattedPreview && (
                          <div
                            className="od-a4-live-window"
                            style={{
                              top: safeEditIdx * A4_SHEET_STRIDE_PX + activeMarginTopPx,
                              height: liveSlice.height,
                            }}
                            onScroll={(e) => {
                              if (e.currentTarget.scrollTop !== 0) {
                                e.currentTarget.scrollTop = 0;
                              }
                            }}
                          >
                            <div
                              ref={flowRef}
                              className="od-a4-flow"
                              style={{ top: -liveSlice.startY }}
                            >
                              {renderDocumentFlow("live", safeEditIdx + 1)}
                            </div>
                          </div>
                        )}
                      </div>
                    </>
                  );
                })()}
              </div>

              {/* Desktop Word-Style A4 Multi-Page Navigator & Zoom Bar */}
              {!isMobile && (
                <div className="od-pager-bar">
                  <div className="od-pager-group">
                    <button
                      type="button"
                      className="od-pager-btn"
                      disabled={currentPage <= 1}
                      onClick={() => goToPage(currentPage - 1)}
                      title={tr("上一页", "Previous page")}
                    >
                      <ChevronLeft />
                      <span>{tr("上一页", "Prev")}</span>
                    </button>
                    <span className="od-pager-indicator">
                      {tr(
                        `第 ${currentPage} / ${pageCount} 页`,
                        `Page ${currentPage} / ${pageCount}`
                      )}
                    </span>
                    <button
                      type="button"
                      className="od-pager-btn"
                      disabled={currentPage >= pageCount}
                      onClick={() => goToPage(currentPage + 1)}
                      title={tr("下一页", "Next page")}
                    >
                      <span>{tr("下一页", "Next")}</span>
                      <ChevronRight />
                    </button>
                  </div>

                  <div className="od-pager-group">
                    <div
                      className="od-pager-seg"
                      role="group"
                      aria-label={tr("页面视图模式", "Page view mode")}
                    >
                      <button
                        type="button"
                        aria-pressed={pageViewMode === "paged"}
                        onClick={() => {
                          setPageViewMode("paged");
                          setActiveEditPage(currentPage);
                          canvasRef.current?.scrollTo({ top: 0 });
                        }}
                      >
                        {tr("A4 翻页", "Paged A4")}
                      </button>
                      <button
                        type="button"
                        aria-pressed={pageViewMode === "continuous"}
                        onClick={() => {
                          const targetPage = currentPage;
                          setPageViewMode("continuous");
                          setActiveEditPage(targetPage);
                          if (targetPage > 1) {
                            requestAnimationFrame(() => {
                              const canvas = canvasRef.current;
                              const sheetEl = canvas?.querySelector<HTMLElement>(
                                `[data-a4-page="${targetPage}"]`
                              );
                              if (canvas && sheetEl) {
                                const canvasRect = canvas.getBoundingClientRect();
                                const sheetRect = sheetEl.getBoundingClientRect();
                                canvas.scrollTop = Math.max(
                                  0,
                                  canvas.scrollTop + sheetRect.top - canvasRect.top - 20
                                );
                              }
                            });
                          }
                        }}
                      >
                        {tr("连续多页", "Continuous")}
                      </button>
                    </div>

                    <div className="od-pager-group" style={{ gap: 3 }}>
                      <button
                        type="button"
                        className="od-pager-btn"
                        style={{ padding: "2px 6px" }}
                        disabled={zoomMode !== "fit" && zoomMode <= ZOOM_STEPS[0]}
                        onClick={() => stepZoom(-1)}
                        aria-label={tr("缩小", "Zoom out")}
                        title={tr("缩小", "Zoom out")}
                      >
                        <ZoomOut />
                      </button>
                      <button
                        type="button"
                        className="od-pager-btn"
                        style={{ minWidth: 64 }}
                        onClick={() =>
                          setZoomMode((cur) => (cur === "fit" ? 1 : "fit"))
                        }
                        title={tr("点击切换适应宽度 / 100%", "Toggle fit width / 100%")}
                      >
                        {zoomMode === "fit"
                          ? `${tr("适应", "Fit")} ${Math.round(effectiveZoom * 100)}%`
                          : `${Math.round(zoomMode * 100)}%`}
                      </button>
                      <button
                        type="button"
                        className="od-pager-btn"
                        style={{ padding: "2px 6px" }}
                        disabled={
                          zoomMode !== "fit" &&
                          zoomMode >= ZOOM_STEPS[ZOOM_STEPS.length - 1]
                        }
                        onClick={() => stepZoom(1)}
                        aria-label={tr("放大", "Zoom in")}
                        title={tr("放大", "Zoom in")}
                      >
                        <ZoomIn />
                      </button>
                    </div>

                    <span className="od-pager-stats">
                      {kindLabel(activeDraft.kind)} ·{" "}
                      {t("toolbar.charCount", {
                        count: countBodyCharacters(activeDraft.text),
                      })}
                      {visibleIssues.length > 0 &&
                        ` · ${t("proofread.issueCount", { count: visibleIssues.length })}`}
                    </span>
                  </div>
                </div>
              )}
              {/* Mobile Floating Glass Dock: 3 Symmetrical Actions (Format | Check | Rewrite) */}
              {isMobile && !mobilePanelSheetOpen && (
                <div className="od-mobile-editor-dock">
                  <div className="uo-mobile-glass-pill od-mobile-fab-pill od-mobile-dock-3">
                    <button
                      type="button"
                      className="od-mobile-fab-mode"
                      disabled={anyWriteBusy || aiProofreadBusy}
                      onClick={() => handleApplyOfficialFormat()}
                    >
                      <LayoutTemplate />
                      <span>{tr("排版", "Format")}</span>
                    </button>
                    <span className="od-mobile-pill-divider" aria-hidden="true" />
                    <button
                      type="button"
                      className="od-mobile-fab-ai"
                      onClick={() => {
                        setPanelTab("proofread");
                        setMobileSheetTab("proofread");
                        setMobilePanelSheetOpen(true);
                      }}
                    >
                      <ScanText />
                      <span>{tr("核稿", "Check")}</span>
                      {visibleIssues.length > 0 && (
                        <span className="od-mobile-fab-badge">
                          {visibleIssues.length}
                        </span>
                      )}
                    </button>
                    <span className="od-mobile-pill-divider" aria-hidden="true" />
                    <button
                      type="button"
                      className="od-mobile-fab-mode"
                      onClick={() => {
                        setPanelTab("write");
                        setMobileSheetTab("write");
                        setMobilePanelSheetOpen(true);
                      }}
                    >
                      <Sparkles />
                      <span>{tr("改写", "Rewrite")}</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            {(() => {
              if (isMobile && !mobilePanelSheetOpen) return null;

              const activeViewTab: MobileSheetTab = isMobile
                ? mobileSheetTab
                : panelTab;

              const renderProofreadBody = () => (
                <ProofreadPanel
                  key={activeDraft.id}
                  issues={visibleIssues}
                  placeholders={placeholders}
                  localCount={localIssueCount}
                  aiCount={aiIssueCount}
                  ignoredCount={activeDraft.ignoredFingerprints.length}
                  isEn={isEn}
                  aiBusy={aiProofreadBusy}
                  aiProgress={aiProofreadProgress}
                  preset={proofreadPreset}
                  consistencyCheck={consistencyCheck}
                  lastRejectedCount={lastRejectedCount}
                  categoryFilter={proofreadCatFilter}
                  onCategoryFilterChange={setProofreadCatFilter}
                  onPresetChange={setProofreadPreset}
                  onConsistencyChange={setConsistencyCheck}
                  onRunAiCheck={() => void handleRunAiProofread()}
                  onStopAiCheck={() => {
                    userStoppedProofreadRef.current = true;
                    proofreadAbortRef.current?.abort();
                  }}
                  onRecheck={handleRecheck}
                  onBatchFixSafe={handleBatchFixSafe}
                  onQuickFormat={() => handleApplyOfficialFormat()}
                  onLocate={(issue) => {
                    if (isMobile) setMobilePanelSheetOpen(false);
                    handleLocateIssue(issue);
                  }}
                  onLocateSpan={(span) => {
                    if (isMobile) setMobilePanelSheetOpen(false);
                    handleLocateBodySpan(span);
                  }}
                  onAccept={handleAcceptIssue}
                  onIgnore={handleIgnoreIssue}
                  onFillPlaceholder={handleFillPlaceholder}
                />
              );

              const renderWriteBody = () => (
                <AiWritePanel
                  key={activeDraft.id}
                  kind={activeDraft.kind}
                  scopeKind={effectiveWriteScope.kind}
                  scopeCharCount={effectiveScopeCharCount}
                  selectionPreview={buildSelectionPreview(
                    activeDraft.text,
                    effectiveWriteScope.kind !== "full"
                      ? effectiveWriteScope.range
                      : null
                  )}
                  hasParagraphFallback={Boolean(paragraphRange)}
                  canGenerate={Boolean(activeDraft.text.trim())}
                  busy={writeBusy}
                  followUpBusy={followUpBusy}
                  toolBusy={toolBusy}
                  action={writeAction}
                  note={writeNote}
                  streamingText={streamingText}
                  candidateId={candidate?.id ?? null}
                  candidateOriginal={candidate?.original ?? ""}
                  candidateText={candidate ? candidate.output : null}
                  candidateIsContinue={Boolean(candidate?.isContinue)}
                  candidateActionLabel={
                    candidate
                      ? isEn
                        ? ACTION_LABELS_EN[candidate.action]
                        : ACTION_LABELS_ZH[candidate.action]
                      : ""
                  }
                  titleCandidates={titleCandidates}
                  summaryText={summaryText}
                  unitProfileName={unitProfile.unitName.trim() || undefined}
                  isEn={isEn}
                  onInsertPhrase={handleInsertPhraseAtCaret}
                  onActionChange={(next) => {
                    setWriteAction(next);
                    setCandidate(null);
                  }}
                  onNoteChange={setWriteNote}
                  onApplyPreset={(instruction) => {
                    setWriteAction("revise");
                    setWriteNote(instruction);
                    setCandidate(null);
                  }}
                  onGenerate={() => void handleEditorAiWrite()}
                  onStop={() => writeAbortRef.current?.abort()}
                  onRetryCandidate={() => {
                    if (!candidate) return;
                    void handleEditorAiWrite(
                      candidate.action,
                      candidate.sourceRange,
                      candidate.note
                    );
                  }}
                  onFollowUp={(inst) => handleFollowUpCandidate(inst)}
                  onCandidateChange={(next) =>
                    setCandidate((prev) =>
                      prev ? { ...prev, output: next } : prev
                    )
                  }
                  onAcceptCandidate={handleAcceptCandidate}
                  onDiscardCandidate={() => {
                    setCandidate(null);
                    ctx.ui.toast(t("toast.aiDiscarded"), "info");
                  }}
                  onClearSelection={() => {
                    setSelection(null);
                    setFloatAnchor(null);
                  }}
                  onToggleParagraphScope={() =>
                    setPreferParagraphScope((v) => !v)
                  }
                  onGenerateTitles={() => void handleGenerateTitles()}
                  onApplyTitleCandidate={(titleText) => {
                    officialDocStore.updateActiveDraft(
                      { title: titleText },
                      { immediateHistory: true }
                    );
                    setTitleCandidates([]);
                    ctx.ui.toast(
                      tr("已将所选标题填入公文标题栏。", "Applied selected title."),
                      "success"
                    );
                  }}
                  onDismissTitles={() => setTitleCandidates([])}
                  onGenerateSummary={() => void handleGenerateSummary()}
                  onCopySummary={() => {
                    if (!summaryText) return;
                    void navigator.clipboard?.writeText(summaryText).then(
                      () =>
                        ctx.ui.toast(
                          tr("已复制公文摘要到剪贴板。", "Summary copied to clipboard."),
                          "success"
                        ),
                      () =>
                        ctx.ui.toast(
                          tr("复制失败，请手动选中复制。", "Copy failed; please copy manually."),
                          "warning"
                        )
                    );
                  }}
                  onDismissSummary={() => setSummaryText(null)}
                  onOpenCopilot={() => {
                    if (isMobile) setMobilePanelSheetOpen(false);
                    ctx.ui.openAiSidebar(
                      t("ai.polishPrompt", {
                        type: kindLabel(activeDraft.kind),
                        title: activeDraft.title || kindLabel(activeDraft.kind),
                      })
                    );
                    ctx.ui.toast(t("toast.aiCopilotOpened"), "info");
                  }}
                />
              );

              const renderChecklistBody = () => (
                <div className="od-checklist">
                  <PreSendChecklist
                    draft={activeDraft}
                    hardErrorCount={hardErrorCount}
                    placeholderCount={placeholders.length}
                    securityPassed={securityPassed}
                    isEn={isEn}
                    onInspectSecurity={() => {
                      const scan = scanDraftSecurity(activeDraft);
                      if (!scan.hasSecret && scan.piiHits.length === 0) {
                        ctx.ui.toast(
                          tr(
                            "当前文稿未检出涉密标识或个人敏感信息。",
                            "No classified markings or PII detected."
                          ),
                          "success"
                        );
                        return;
                      }
                      void requestSecurityApproval(scan, activeDraft.text).then(
                        (res) => {
                          if (res.approved && res.redactedText !== undefined) {
                            const nextTitle = redactPiiInText(activeDraft.title).redacted;
                            officialDocStore.updateActiveDraft(
                              {
                                title: nextTitle,
                                text: res.redactedText,
                              },
                              { immediateHistory: true }
                            );
                            ctx.ui.toast(
                              tr(
                                "已对正文中的个人敏感信息完成脱敏处理（支持 Ctrl+Z 撤销）。",
                                "Masked personal sensitive info in draft (Ctrl+Z undoable)."
                              ),
                              "success"
                            );
                          }
                        }
                      );
                    }}
                    onJumpToProofread={() => {
                      setPanelTab("proofread");
                      setMobileSheetTab("proofread");
                    }}
                    onExportDocx={() => {
                      if (isMobile) setMobilePanelSheetOpen(false);
                      void handleExportDocx();
                    }}
                    onCopyOa={() => void copyOfficialDocPlainText(ctx, activeDraft)}
                    onPrintPdf={() => {
                      if (isMobile) setMobilePanelSheetOpen(false);
                      printOfficialDocAsPdf(ctx, activeDraft);
                    }}
                  />
                </div>
              );

              const panelInner = (
                <>
                  {isMobile && (
                    <div className="od-mobile-sheet-handle" aria-hidden="true" />
                  )}
                  <div className="od-tabs">
                    <button
                      type="button"
                      aria-pressed={activeViewTab === "proofread"}
                      disabled={anyWriteBusy || aiProofreadBusy}
                      onClick={() => {
                        setPanelTab("proofread");
                        setMobileSheetTab("proofread");
                      }}
                    >
                      <ScanText />
                      <span>{tr("核稿", "Check")}</span>
                      {visibleIssues.length > 0 && <span>{visibleIssues.length}</span>}
                    </button>
                    <button
                      type="button"
                      aria-pressed={activeViewTab === "write"}
                      disabled={anyWriteBusy || aiProofreadBusy}
                      onClick={() => {
                        setPanelTab("write");
                        setMobileSheetTab("write");
                      }}
                    >
                      <Feather />
                      <span>{tr("改写", "Rewrite")}</span>
                    </button>
                    {isMobile && (
                      <button
                        type="button"
                        aria-pressed={activeViewTab === "outline"}
                        disabled={anyWriteBusy || aiProofreadBusy}
                        onClick={() => setMobileSheetTab("outline")}
                      >
                        <ListTree />
                        <span>{tr("大纲", "Outline")}</span>
                      </button>
                    )}
                    <button
                      type="button"
                      aria-pressed={activeViewTab === "checklist"}
                      disabled={anyWriteBusy || aiProofreadBusy}
                      onClick={() => {
                        setPanelTab("checklist");
                        setMobileSheetTab("checklist");
                      }}
                    >
                      <ListChecks />
                      <span>{isMobile ? tr("清单", "Send") : tr("发文清单", "Checklist")}</span>
                    </button>
                    {isMobile && (
                      <>
                        <span className="od-grow" />
                        <button
                          type="button"
                          className="od-mobile-sheet-close"
                          aria-label={tr("关闭面板", "Close panel")}
                          onClick={() => setMobilePanelSheetOpen(false)}
                        >
                          <X />
                        </button>
                      </>
                    )}
                  </div>

                  {activeViewTab === "proofread"
                    ? renderProofreadBody()
                    : activeViewTab === "write"
                      ? renderWriteBody()
                      : activeViewTab === "outline"
                        ? renderOutlineList(() => setMobilePanelSheetOpen(false))
                        : renderChecklistBody()}
                </>
              );

              if (isMobile) {
                if (typeof document === "undefined") return null;
                return createPortal(
                  <div
                    className="od-root od-is-mobile od-portal-layer od-mobile-sheet-backdrop"
                    data-od-font-profile={activeFormatStyle.fontProfile}
                    role="dialog"
                    aria-modal="true"
                    aria-label={
                      activeViewTab === "proofread"
                        ? tr("核稿", "Check")
                        : activeViewTab === "write"
                          ? tr("改写", "Rewrite")
                          : activeViewTab === "outline"
                            ? tr("大纲", "Outline")
                            : tr("发文清单", "Checklist")
                    }
                    onClick={() => setMobilePanelSheetOpen(false)}
                  >
                    <aside
                      className="od-panel od-mobile-panel-sheet"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {panelInner}
                    </aside>
                  </div>,
                  document.body
                );
              }

              return (
                <aside
                  className={`od-panel${panelCollapsed ? " od-collapsed" : ""}`}
                >
                  {panelInner}
                </aside>
              );
            })()}
          </div>

          {/* Mobile RedHeader Metadata Bottom Sheet */}
          {isMobile &&
            redHeaderFormOpen &&
            typeof document !== "undefined" &&
            createPortal(
              <div
                className="od-root od-is-mobile od-portal-layer od-mobile-sheet-backdrop"
                data-od-font-profile={activeFormatStyle.fontProfile}
                role="dialog"
                aria-modal="true"
                aria-label={tr("版头与公文要素设置", "Header and metadata settings")}
                onClick={() => setRedHeaderFormOpen(false)}
              >
                <aside
                  className="od-drawer-sheet"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="od-mobile-sheet-handle" aria-hidden="true" />
                  <div className="od-meta-popover-bar">
                    <button
                      type="button"
                      className={
                        activeDraft.meta.redHeaderEnabled
                          ? "od-btn-sm od-accept"
                          : "od-btn-sm od-btn-secondary"
                      }
                      aria-pressed={activeDraft.meta.redHeaderEnabled}
                      onClick={handleToggleRedHeader}
                    >
                      <Stamp style={{ width: 14, height: 14 }} />
                      <span>
                        {activeDraft.meta.redHeaderEnabled
                          ? tr("红头版式：已开启", "Red Header: On")
                          : tr("红头版式：未开启", "Red Header: Off")}
                      </span>
                    </button>
                    <span className="od-grow" />
                    <button
                      type="button"
                      className="od-mobile-sheet-close"
                      aria-label={tr("关闭版头设置", "Close header settings")}
                      onClick={() => setRedHeaderFormOpen(false)}
                    >
                      <X />
                    </button>
                  </div>
                  <div className="od-drawer-sheet-body">
                    <RedHeaderForm
                      meta={activeDraft.meta}
                      preset={resolveEffectiveLayoutPreset(
                        activeDraft.kind,
                        activeDraft.meta
                      )}
                      isEn={isEn}
                      disabled={writeBusy}
                      hasUnitDefaults={hasUnitDefaults}
                      onApplyUnitDefaults={handleApplyUnitDefaults}
                      onChange={handleMetaChange}
                    />
                  </div>
                </aside>
              </div>,
              document.body
            )}
              </>
            );
          })()}

          {/* 划词轻量悬浮动作条（Portal 到 body，不受纸面滚动裁切） */}
          {!isMobile &&
            floatAnchor &&
            selection &&
            selection.end > selection.start &&
            !anyWriteBusy &&
            !aiProofreadBusy &&
            typeof document !== "undefined" &&
            createPortal(
              <div
                className="od-float-bar"
                role="group"
                aria-label={tr("AI 处理选中公文", "AI actions for selection")}
                style={{ left: floatAnchor.left, top: floatAnchor.top }}
                onMouseDown={(e) => e.preventDefault()}
              >
                <button
                  type="button"
                  onClick={() => handleFloatAction("polish")}
                >
                  <Sparkles />
                  <span>{tr("润色", "Polish")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleFloatAction("rewrite")}
                >
                  <RefreshCw />
                  <span>{tr("重写", "Rewrite")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleFloatAction("expand")}
                >
                  <Maximize2 />
                  <span>{tr("扩写", "Expand")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleFloatAction("shorten")}
                >
                  <Minimize2 />
                  <span>{tr("缩写", "Shorten")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleFloatAction("revise")}
                >
                  <Wand2 />
                  <span>{tr("帮我改", "Revise")}</span>
                </button>
              </div>,
              document.body
            )}
        </React.Fragment>
      )}
      {/* Unit Profile Drawer (Desktop Slide-over / Mobile Bottom Sheet) */}
      <UnitProfileDrawer
        open={profileDrawerOpen}
        isEn={isEn}
        isMobile={isMobile}
        onClose={() => setProfileDrawerOpen(false)}
        onNotify={(msg, variant) => ctx.ui.toast(msg, variant)}
      />

      {/* 0ms Security & Privacy Pre-Send Gate Modal */}
      <SecurityGateModal
        open={securityGate.open}
        scanResult={securityGate.scanResult}
        isEn={isEn}
        isMobile={isMobile}
        onCancel={dismissSecurityGate}
        onRedactAndContinue={
          securityGate.scanResult &&
          !securityGate.scanResult.hasSecret &&
          securityGate.scanResult.piiHits.length > 0
            ? () => {
                const proceed = securityGate.onProceed;
                const { redacted, hits } = redactPiiInText(securityGate.sourceText);
                pendingSecurityCancelRef.current = null;
                setSecurityGate({
                  open: false,
                  scanResult: null,
                  sourceText: "",
                  onProceed: () => {},
                });
                proceed(redacted, hits);
              }
            : undefined
        }
        onProceedAnyway={() => {
          const proceed = securityGate.onProceed;
          pendingSecurityCancelRef.current = null;
          setSecurityGate({
            open: false,
            scanResult: null,
            sourceText: "",
            onProceed: () => {},
          });
          proceed(undefined, []);
        }}
      />

      {/* 本地笔记多选参考资料弹窗（方案 A：不直发 AI，选中后作为参考资料挂载） */}
      {notePickerOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className={`od-root od-portal-layer od-modal-backdrop${isMobile ? " od-is-mobile" : ""}`}
            role="dialog"
            aria-modal="true"
            aria-label={tr("选择引用本地笔记", "Select local notes as reference")}
            onClick={() => setNotePickerOpen(false)}
          >
            <div
              className="od-note-picker-modal"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="od-note-picker-head">
                <div className="od-row" style={{ gap: 8 }}>
                  <NotebookPen style={{ width: 17, height: 17, color: "var(--uo-accent, #2563eb)" }} />
                  <strong>{tr("引用本地笔记作为参考资料", "Attach Local Notes as Reference")}</strong>
                </div>
                <button
                  type="button"
                  className="od-note-picker-close"
                  onClick={() => setNotePickerOpen(false)}
                  aria-label={tr("关闭", "Close")}
                >
                  <X style={{ width: 16, height: 16 }} />
                </button>
              </div>

              <div className="od-note-picker-search">
                <input
                  type="text"
                  autoFocus
                  value={notePickerQuery}
                  onChange={(e) => setNotePickerQuery(e.target.value)}
                  placeholder={tr("搜索笔记标题、目录或正文关键词…", "Search notes by title, folder, or text…")}
                />
              </div>

              <div className="od-note-picker-list">
                {notePickerLoading ? (
                  <div className="od-note-picker-empty">
                    <LoaderCircle className="od-spin" style={{ width: 18, height: 18 }} />
                    <span>{t("home.notePickerLoading")}</span>
                  </div>
                ) : (() => {
                  const q = notePickerQuery.trim().toLowerCase();
                  const filtered = q
                    ? notePickerItems.filter(
                        (item) =>
                          item.title.toLowerCase().includes(q) ||
                          item.folderName.toLowerCase().includes(q) ||
                          item.snippet.toLowerCase().includes(q)
                      )
                    : notePickerItems;
                  if (filtered.length === 0) {
                    return (
                      <div className="od-note-picker-empty">
                        <span>{t("home.notePickerEmpty")}</span>
                      </div>
                    );
                  }
                  return filtered.map((item) => {
                    const checked = notePickerSelectedIds.includes(item.id);
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`od-note-picker-item${checked ? " is-selected" : ""}`}
                        onClick={() =>
                          setNotePickerSelectedIds((prev) =>
                            prev.includes(item.id)
                              ? prev.filter((x) => x !== item.id)
                              : [...prev, item.id]
                          )
                        }
                      >
                        <span className={`od-note-picker-check${checked ? " is-checked" : ""}`}>
                          {checked && <Check style={{ width: 12, height: 12 }} />}
                        </span>
                        <div className="od-note-picker-item-body">
                          <div className="od-note-picker-item-top">
                            <span className="od-note-picker-item-title">
                              {item.title || tr("未命名笔记", "Untitled Note")}
                            </span>
                            <span className="od-note-picker-item-meta">
                              {item.folderName} · {item.wordCount}{tr(" 字", "w")}
                            </span>
                          </div>
                          {item.snippet && (
                            <div className="od-note-picker-item-snippet">{item.snippet}</div>
                          )}
                        </div>
                      </button>
                    );
                  });
                })()}
              </div>

              <div className="od-note-picker-foot">
                <span className="od-note-picker-hint">
                  {tr(
                    "已勾选笔记仅作为参考资料挂载，确认要点后点击「AI 起草」才会生成。",
                    "Selected notes are attached as references only; AI drafts when you click Draft."
                  )}
                </span>
                <div className="od-row" style={{ gap: 8 }}>
                  <button
                    type="button"
                    className="od-note-picker-btn"
                    onClick={() => setNotePickerOpen(false)}
                  >
                    {tr("取消", "Cancel")}
                  </button>
                  <button
                    type="button"
                    className="od-note-picker-btn is-primary"
                    disabled={notePickerImporting}
                    onClick={() => void handleConfirmNotePicker()}
                  >
                    {notePickerImporting && (
                      <LoaderCircle className="od-spin" style={{ width: 14, height: 14 }} />
                    )}
                    <span>
                      {notePickerSelectedIds.length > 0
                        ? tr(
                            `确定引用 (${notePickerSelectedIds.length})`,
                            `Attach (${notePickerSelectedIds.length})`
                          )
                        : tr("清空已引用笔记", "Clear attached notes")}
                    </span>
                  </button>
                </div>
              </div>
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};
