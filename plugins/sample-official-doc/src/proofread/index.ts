export { numberToChineseRMB } from "./rmb";
export {
  computeIssueFingerprint,
  getIssueGroup,
  getIssueTier,
  isPaperHighlightCategory,
  isSafeBatchFixIssue,
  runLocalProofread,
  mergeAndFilterIssues,
  resolveBodyHighlightSegments,
} from "./rules";
export {
  runAiDeepProofread,
  splitProofreadChunks,
  type AiProofreadOptions,
  type AiProofreadResult,
} from "./aiProofread";
export type {
  AiProofreadProgress,
  AiProofreadStage,
  ProofreadErrorType,
  ProofreadEvidenceSpan,
  ProofreadIssue,
  ProofreadIssueCategory,
  ProofreadIssueField,
  ProofreadIssueSeverity,
  ProofreadIssueSource,
  ProofreadIssueTier,
  ProofreadPresetId,
  ProofreadReviewStatus,
  TextHighlightSegment,
  TextRange,
} from "../types";
