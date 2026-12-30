export type OfficialDocKind =
  | "通知"
  | "通报"
  | "请示"
  | "报告"
  | "批复"
  | "决定"
  | "意见"
  | "函"
  | "纪要"
  | "工作方案"
  | "工作总结"
  | "调研报告"
  | "简报"
  | "讲话稿"
  | "通用材料";

export const OFFICIAL_STATUTORY_KINDS: readonly OfficialDocKind[] = [
  "通知",
  "通报",
  "请示",
  "报告",
  "批复",
  "决定",
  "意见",
  "函",
  "纪要",
] as const;

export const OFFICIAL_PRACTICAL_KINDS: readonly OfficialDocKind[] = [
  "工作方案",
  "工作总结",
  "调研报告",
  "简报",
  "讲话稿",
  "通用材料",
] as const;

export const OFFICIAL_DOC_KINDS: readonly OfficialDocKind[] = [
  ...OFFICIAL_STATUTORY_KINDS,
  ...OFFICIAL_PRACTICAL_KINDS,
] as const;

export type OfficialUrgency = "" | "加急" | "特急" | "特提" | "平急";
export type OfficialDisclosure = "" | "主动公开" | "依申请公开" | "不予公开";

export type UnitType =
  | "dangzheng"
  | "jiceng"
  | "shequ"
  | "yiyuan"
  | "gaoxiao"
  | "zhongxiaoxue"
  | "guoqi";

export interface UnitBannedTerm {
  id: string;
  term: string;
  level: "banned" | "caution";
  replacement?: string;
  scope?: string;
  reason?: string;
}

export interface UnitProfile {
  unitType: UnitType;
  unitName: string;
  defaultHeader: string;
  defaultDocNoPrefix: string;
  defaultSigner: string;
  defaultPrintInfo: string;
  writingPreferences: string[];
  bannedTerms: UnitBannedTerm[];
  jianfuCheckEnabled: boolean;
  updatedAt: number;
}

export interface DraftReferenceItem {
  id: string;
  name: string;
  content: string;
  charCount: number;
  source?: "file" | "note" | "paste";
  noteId?: string;
}

export type OutlineHeadingStyle = "action" | "parallel" | "progressive";

export interface OutlineSectionItem {
  heading: string;
  summary: string;
  approxChars?: number;
}

export interface OutlineProposal {
  style: OutlineHeadingStyle;
  title: string;
  sections: OutlineSectionItem[];
}

export type OfficialLayoutPreset =
  | "formal"
  | "upward"
  | "letter"
  | "minutes"
  | "plain";

export type OfficialFontProfile = "gb2312" | "standard";
export type OfficialH2Style =
  | "kaiti"
  | "kaiti-bold"
  | "fangsong-bold"
  | "fangsong";
export type OfficialH3Style = "fangsong-bold" | "fangsong";

export interface OfficialFormatStyle {
  /** 导出 Word 字体档位：gb2312（国标党政机）或 standard（Windows/WPS 通用） */
  fontProfile?: OfficialFontProfile;
  /** 二级标题（（一））样式：默认 kaiti（国标 3 号楷体_GB2312），可选楷体加粗或仿宋 */
  h2Style?: OfficialH2Style;
  /** 三级标题（1.）样式：默认 fangsong-bold（仿宋加粗），可选常规仿宋 */
  h3Style?: OfficialH3Style;
  /** 正式下行公文红线居中五角星（★，默认开启） */
  redStar?: boolean;
}

export function resolveOfficialFormatStyle(
  meta?: Partial<OfficialDocMeta>
): Required<OfficialFormatStyle> {
  const s = meta?.formatStyle;
  return {
    fontProfile: s?.fontProfile === "standard" ? "standard" : "gb2312",
    h2Style:
      s?.h2Style === "kaiti-bold" ||
      s?.h2Style === "fangsong-bold" ||
      s?.h2Style === "fangsong"
        ? s.h2Style
        : "kaiti",
    h3Style: s?.h3Style === "fangsong" ? "fangsong" : "fangsong-bold",
    redStar: s?.redStar !== false,
  };
}

export interface OfficialDocMeta {
  /** 是否开启 GB/T 9704 红头公文版式 */
  redHeaderEnabled: boolean;
  /** 公文版式预设（正式红头/上行文/信函/纪要/通用材料） */
  layoutPreset?: OfficialLayoutPreset;
  /** 发文机关标志（红头） */
  header: string;
  /** 发文字号（如：万办发〔2026〕18号，或纪要期号：第12期） */
  docNo: string;
  /** 签发人（上行文请示/报告专用） */
  issuer?: string;
  /** 主送机关（如：各有关单位：） */
  recipient: string;
  /** 发文机关署名 */
  signer: string;
  /** 成文日期（如：2026年12月22日） */
  date: string;
  /** 附注（如请示联系人与电话） */
  footnote?: string;
  /** 抄送机关（版记） */
  cc?: string;
  /** 印发机关与印发日期（版记） */
  printInfo?: string;
  /** 紧急程度（版头左上角） */
  urgency?: OfficialUrgency;
  /** 信息公开属性 */
  disclosure?: OfficialDisclosure;
  /** 可选公文排版字体与层级偏好（缺省严格遵循 GB/T 9704-2012） */
  formatStyle?: OfficialFormatStyle;
}

export type ProofreadIssueSource = "local" | "ai";
export type ProofreadIssueSeverity = "error" | "warning" | "info";
export type ProofreadIssueCategory =
  | "format"
  | "wording"
  | "punctuation"
  | "structure"
  | "finance"
  | "policy"
  | "aiTone"
  | "defensive"
  | "jianfu"
  | "unitTerm";
export type ProofreadIssueField =
  | "body"
  | "title"
  | "docNo"
  | "header"
  | "date";

export type ProofreadIssueTier = "error" | "review" | "suggestion";
export type ProofreadErrorType =
  | "typo"
  | "grammar"
  | "norm"
  | "logic"
  | "format"
  | "style";
export type ProofreadReviewStatus =
  | "deterministic"
  | "confirmed"
  | "uncertain"
  | "rejected"
  | "not_requested"
  | "not_needed";
export type ProofreadPresetId = "strict" | "daily" | "typo";

export interface ProofreadEvidenceSpan {
  start: number;
  end: number;
  original: string;
}

export interface ProofreadIssue {
  id: string;
  source: ProofreadIssueSource;
  severity: ProofreadIssueSeverity;
  category: ProofreadIssueCategory;
  field: ProofreadIssueField;
  /** 0-based start index within target field string */
  start: number;
  /** 0-based exclusive end index within target field string */
  end: number;
  /** Exact matched original snippet */
  from: string;
  /** Suggested replacement text (omit when advisory/manual-check only) */
  to?: string;
  /** Short human-readable issue title */
  title: string;
  /** Detailed explanation / standard reference */
  why: string;
  /** Stable fingerprint for persistent ignore across edits */
  fingerprint: string;
  /** Presentation tier: hard error / manual review / style suggestion */
  tier?: ProofreadIssueTier;
  /** Fine-grained error classification badge */
  errorType?: ProofreadErrorType;
  /** Verification status after local deterministic or AI counter-verification pass */
  reviewStatus?: ProofreadReviewStatus;
  /** Counter-verification rationale */
  reviewReason?: string;
  /** Whether produced by a 0ms deterministic hard-error rule */
  deterministic?: boolean;
  /** Whether eligible for safe one-click batch fix (zero-false-positive local rules only) */
  safeFix?: boolean;
  /** Consistency issue marker: carries multiple verbatim evidence spans and never auto-replaces */
  kind?: "replacement" | "consistency";
  /** Subject/topic for consistency conflicts */
  subject?: string;
  /** 2-4 verbatim evidence spans in body for consistency checks */
  evidenceSpans?: ProofreadEvidenceSpan[];
}

export type AiProofreadStage =
  | "local"
  | "discovery"
  | "verify"
  | "consistency"
  | "done";

export interface AiProofreadProgress {
  stage: AiProofreadStage;
  label: string;
  completedChunks: number;
  totalChunks: number;
  foundCount: number;
  verifiedCount: number;
  rejectedCount: number;
  consistencyEnabled: boolean;
  verifyEnabled: boolean;
  startedAt: number;
}

export interface OfficialDraft {
  id: string;
  kind: OfficialDocKind;
  title: string;
  text: string;
  meta: OfficialDocMeta;
  createdAt: number;
  updatedAt: number;
  /** Persistent ignored issue fingerprints */
  ignoredFingerprints: string[];
  /** Optional AI deep-proofread findings cached on the draft */
  aiIssues: ProofreadIssue[];
  /** Optional persisted reference excerpts attached to this draft (capped <= 12,000 chars total) */
  references?: DraftReferenceItem[];
  /** Optional pinned flag for quick access on Home */
  pinned?: boolean;
}

export interface DraftIndexEntry {
  id: string;
  kind: OfficialDocKind;
  title: string;
  excerpt: string;
  redHeaderEnabled: boolean;
  docNo: string;
  charCount: number;
  createdAt: number;
  updatedAt: number;
  pinned?: boolean;
  referenceCount?: number;
}

export type SaveStatus = "saved" | "saving" | "error";

export type AiRewriteActionId =
  | "polish"
  | "deai"
  | "direct"
  | "rewrite"
  | "revise"
  | "expand"
  | "shorten"
  | "continue";

export type ComposeLengthKey = "short" | "medium" | "long" | "extended";

export interface TextRange {
  start: number;
  end: number;
}

export interface TextHighlightSegment {
  start: number;
  end: number;
  text: string;
  kind:
    | "plain"
    | "error"
    | "warning"
    | "info"
    | "selection"
    | "polishing"
    | "flash";
  issueId?: string;
  issueAt?: number;
}

export interface ParsedImportedDocument {
  title: string;
  text: string;
  kind: OfficialDocKind;
  meta: Partial<OfficialDocMeta>;
  sourceFileName: string;
  secretHits?: Array<{ location: string; kind: string; match: string }>;
}

export function getOfficialLengthLimit(
  kind: OfficialDocKind
): { limit: number; labelZh: string; labelEn: string } | null {
  if (kind === "工作方案") {
    return {
      limit: 4000,
      labelZh: "专项方案一般不超过 4,000 字",
      labelEn: "Action plans <= 4,000 chars",
    };
  }
  if (kind === "通知" || kind === "意见" || kind === "决定") {
    return {
      limit: 5000,
      labelZh: "地方和部门文件一般不超过 5,000 字",
      labelEn: "Standard directives <= 5,000 chars",
    };
  }
  return null;
}

export function createDefaultDocMeta(
  overrides?: Partial<OfficialDocMeta>
): OfficialDocMeta {
  return {
    redHeaderEnabled: false,
    layoutPreset: undefined,
    header: "",
    docNo: "",
    issuer: "",
    recipient: "",
    signer: "",
    date: "",
    footnote: "",
    cc: "",
    printInfo: "",
    urgency: "",
    disclosure: "",
    formatStyle: undefined,
    ...overrides,
  };
}

export function countBodyCharacters(text: string): number {
  return text.replace(/\s/g, "").length;
}

export function normalizeDocKind(raw?: string): OfficialDocKind {
  if (!raw) return "通知";
  const trimmed = raw.trim();
  if ((OFFICIAL_DOC_KINDS as readonly string[]).includes(trimmed)) {
    return trimmed as OfficialDocKind;
  }
  if (trimmed.includes("批复")) return "批复";
  if (trimmed.includes("决定")) return "决定";
  if (trimmed.includes("意见")) return "意见";
  if (trimmed.includes("调研")) return "调研报告";
  if (trimmed.includes("简报") || trimmed.includes("信息稿")) return "简报";
  if (trimmed.includes("请示")) return "请示";
  if (trimmed.includes("通报")) return "通报";
  if (trimmed.includes("报告")) return "报告";
  if (trimmed.includes("纪要")) return "纪要";
  if (trimmed.includes("方案")) return "工作方案";
  if (trimmed.includes("总结")) return "工作总结";
  if (trimmed.includes("讲话") || trimmed.includes("发言")) return "讲话稿";
  if (trimmed.includes("函")) return "函";
  if (trimmed.includes("通知")) return "通知";
  return "通用材料";
}
