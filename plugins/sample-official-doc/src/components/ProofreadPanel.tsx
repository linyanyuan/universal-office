import { type JSX, useEffect, useMemo, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCheck,
  ChevronDown,
  ChevronRight,
  GitCompareArrows,
  LayoutTemplate,
  LoaderCircle,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  WandSparkles,
} from "lucide-react";
import type { PlaceholderOccurrence } from "../ai/textDiff";
import { getIssueGroup, getIssueTier, isSafeBatchFixIssue } from "../proofread";
import type {
  AiProofreadProgress,
  ProofreadEvidenceSpan,
  ProofreadIssue,
  ProofreadIssueCategory,
  ProofreadIssueField,
  ProofreadPresetId,
} from "../types";

export type ProofreadCategoryFilter = "all" | "hard" | "style" | "compliance";

export interface ProofreadPanelProps {
  issues: ProofreadIssue[];
  placeholders: PlaceholderOccurrence[];
  localCount: number;
  aiCount: number;
  ignoredCount: number;
  isEn: boolean;
  aiBusy: boolean;
  aiProgress: AiProofreadProgress | null;
  preset: ProofreadPresetId;
  consistencyCheck: boolean;
  lastRejectedCount: number;
  categoryFilter?: ProofreadCategoryFilter;
  onCategoryFilterChange?: (cat: ProofreadCategoryFilter) => void;
  onPresetChange: (preset: ProofreadPresetId) => void;
  onConsistencyChange: (enabled: boolean) => void;
  onRunAiCheck: () => void;
  onStopAiCheck: () => void;
  onRecheck: () => void;
  onQuickFormat?: () => void;
  onBatchFixSafe: (safeIssues: ProofreadIssue[]) => void;
  onLocate: (issue: ProofreadIssue) => void;
  onLocateSpan: (span: { start: number; end: number }) => void;
  onAccept: (issue: ProofreadIssue) => void;
  onIgnore: (issue: ProofreadIssue) => void;
  onFillPlaceholder: (
    targets: PlaceholderOccurrence[],
    replacement: string
  ) => void;
}

type SourceFilter = "all" | "local" | "ai";

const PRESET_OPTIONS: ReadonlyArray<{
  id: ProofreadPresetId;
  zh: string;
  en: string;
  descZh: string;
  descEn: string;
}> = [
  {
    id: "strict",
    zh: "严格政务",
    en: "Strict",
    descZh: "政治规范 + 错漏字 + 语病搭配 + 逻辑口径",
    descEn: "Strict official tone, typos, grammar & logic",
  },
  {
    id: "daily",
    zh: "日常公文",
    en: "Daily",
    descZh: "错漏字 + 语句通顺 + 常规规范",
    descEn: "Typos, clarity, and general standards",
  },
  {
    id: "typo",
    zh: "仅查错字",
    en: "Typos",
    descZh: "仅揪错别字、同音形近误用与多字漏字",
    descEn: "Typos and missing/extra characters only",
  },
];

function fieldLabel(field: ProofreadIssueField, isEn: boolean): string {
  switch (field) {
    case "title":
      return isEn ? "Title" : "标题";
    case "docNo":
      return isEn ? "Doc No." : "字号";
    case "header":
      return isEn ? "Header" : "红头";
    case "date":
      return isEn ? "Date" : "日期";
    default:
      return isEn ? "Body" : "正文";
  }
}

function categoryLabel(
  category: ProofreadIssueCategory,
  isEn: boolean
): string {
  switch (category) {
    case "format":
      return isEn ? "Format" : "格式";
    case "punctuation":
      return isEn ? "Punct." : "标点";
    case "structure":
      return isEn ? "Order" : "序号";
    case "wording":
      return isEn ? "Wording" : "用词";
    case "finance":
      return isEn ? "Amount" : "金额";
    case "policy":
      return isEn ? "Policy" : "行文";
    case "aiTone":
      return isEn ? "AI tone" : "AI 味";
    case "defensive":
      return isEn ? "Hedging" : "防御腔";
    case "jianfu":
      return isEn ? "Burden" : "减负";
    case "unitTerm":
      return isEn ? "Glossary" : "词表";
  }
}

export function ProofreadPanel({
  issues,
  placeholders,
  localCount,
  aiCount,
  ignoredCount,
  isEn,
  aiBusy,
  aiProgress,
  preset,
  consistencyCheck,
  lastRejectedCount,
  categoryFilter,
  onCategoryFilterChange,
  onPresetChange,
  onConsistencyChange,
  onRunAiCheck,
  onStopAiCheck,
  onRecheck,
  onQuickFormat,
  onBatchFixSafe,
  onLocate,
  onLocateSpan,
  onAccept,
  onIgnore,
  onFillPlaceholder,
}: ProofreadPanelProps): JSX.Element {
  const tr = (zh: string, en: string) => (isEn ? en : zh);
  const [filter, setFilter] = useState<SourceFilter>("all");
  const [internalCategoryFilter, setInternalCategoryFilter] =
    useState<ProofreadCategoryFilter>("all");
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [showPlaceholders, setShowPlaceholders] = useState(false);
  const [placeholderInputs, setPlaceholderInputs] = useState<
    Record<string, string>
  >({});
  const [elapsedSec, setElapsedSec] = useState(0);

  const activeCategoryFilter: ProofreadCategoryFilter =
    categoryFilter ?? internalCategoryFilter;

  const handleCategoryFilterChange = (next: ProofreadCategoryFilter) => {
    if (onCategoryFilterChange) {
      onCategoryFilterChange(next);
    } else {
      setInternalCategoryFilter(next);
    }
  };

  useEffect(() => {
    if (!aiBusy || !aiProgress) {
      setElapsedSec(0);
      return;
    }
    const update = () => {
      setElapsedSec(
        Math.max(0, Math.floor((Date.now() - aiProgress.startedAt) / 1000))
      );
    };
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [aiBusy, aiProgress]);

  const activeFilter: SourceFilter =
    filter === "local" && localCount === 0 && aiCount > 0
      ? "all"
      : filter === "ai" && aiCount === 0 && localCount > 0
        ? "all"
        : filter;

  const sourceFilteredIssues = useMemo(
    () =>
      activeFilter === "all"
        ? issues
        : issues.filter((issue) => issue.source === activeFilter),
    [issues, activeFilter]
  );

  const categoryCounts = useMemo(() => {
    let hard = 0;
    let style = 0;
    let compliance = 0;
    for (const issue of sourceFilteredIssues) {
      const group = getIssueGroup(issue);
      if (group === "hard") hard += 1;
      else if (group === "style") style += 1;
      else compliance += 1;
    }
    return {
      all: sourceFilteredIssues.length,
      hard,
      style,
      compliance,
    };
  }, [sourceFilteredIssues]);

  const filteredIssues = useMemo(
    () =>
      activeCategoryFilter === "all"
        ? sourceFilteredIssues
        : sourceFilteredIssues.filter(
            (issue) => getIssueGroup(issue) === activeCategoryFilter
          ),
    [sourceFilteredIssues, activeCategoryFilter]
  );

  const safeFixIssues = useMemo(
    () => issues.filter(isSafeBatchFixIssue),
    [issues]
  );

  const formatIssueCount = useMemo(
    () =>
      issues.filter(
        (issue) =>
          issue.category === "format" ||
          issue.category === "punctuation" ||
          issue.category === "structure"
      ).length,
    [issues]
  );

  const { errorTier, reviewTier, suggestionTier } = useMemo(() => {
    const errors: ProofreadIssue[] = [];
    const reviews: ProofreadIssue[] = [];
    const suggestions: ProofreadIssue[] = [];
    for (const issue of filteredIssues) {
      const tier = getIssueTier(issue);
      if (tier === "error") errors.push(issue);
      else if (tier === "suggestion") suggestions.push(issue);
      else reviews.push(issue);
    }
    return {
      errorTier: errors,
      reviewTier: reviews,
      suggestionTier: suggestions,
    };
  }, [filteredIssues]);

  const groupedPlaceholders = useMemo(() => {
    const map = new Map<string, PlaceholderOccurrence[]>();
    for (const item of placeholders) {
      const list = map.get(item.raw) ?? [];
      list.push(item);
      map.set(item.raw, list);
    }
    return Array.from(map.entries()).map(([raw, items]) => ({
      raw,
      label: items[0].label,
      items,
    }));
  }, [placeholders]);

  const showFilterPills = localCount > 0 && aiCount > 0;

  const renderIssueCard = (issue: ProofreadIssue) => {
    const tier = getIssueTier(issue);
    const isConsistency =
      issue.kind === "consistency" &&
      Array.isArray(issue.evidenceSpans) &&
      issue.evidenceSpans.length >= 2;
    const hasReplacement =
      !isConsistency && typeof issue.to === "string" && issue.to !== issue.from;
    const shortCat = categoryLabel(issue.category, isEn);
    const metaLabel =
      issue.field !== "body"
        ? `${fieldLabel(issue.field, isEn)} · ${shortCat}`
        : shortCat;

    const tierClass =
      tier === "error"
        ? "od-tier-error"
        : tier === "suggestion"
          ? "od-tier-suggestion"
          : "od-tier-review";

    return (
      <section className={`od-issue ${tierClass}`} key={issue.id}>
        <button
          type="button"
          className="od-find"
          onClick={() => onLocate(issue)}
        >
          <b
            className={
              tier === "error"
                ? "od-dot-error"
                : tier === "suggestion"
                  ? "od-dot-info"
                  : "od-dot-warning"
            }
            aria-hidden="true"
          />
          <span className="od-issue-title">{issue.title}</span>
          <span className="od-issue-meta">
            <span
              className="od-issue-cat"
              style={{ fontSize: 13, color: "var(--muted)", fontWeight: 400 }}
            >
              {metaLabel}
            </span>
            {issue.source === "ai" && (
              <span
                className="od-issue-ai-tag"
                style={{ fontSize: 13, color: "var(--blue)", fontWeight: 500 }}
              >
                AI
              </span>
            )}
            <ArrowUpRight style={{ width: 15, height: 15 }} />
          </span>
        </button>

        {isConsistency ? (
          <div className="od-consistency-box">
            {issue.subject && (
              <div className="od-consistency-subject">{issue.subject}</div>
            )}
            <ol className="od-consistency-list">
              {(issue.evidenceSpans as ProofreadEvidenceSpan[]).map(
                (span, idx) => (
                  <li key={`${span.start}-${idx}`} className="od-consistency-item">
                    <div className="od-consistency-item-head">
                      <span>{tr(`依据 ${idx + 1}`, `Evidence ${idx + 1}`)}</span>
                      <button
                        type="button"
                        className="od-btn-xs"
                        onClick={() =>
                          onLocateSpan({ start: span.start, end: span.end })
                        }
                      >
                        {tr("定位原文", "Locate")}
                      </button>
                    </div>
                    <div className="od-consistency-quote">{span.original}</div>
                  </li>
                )
              )}
            </ol>
          </div>
        ) : (
          <div className="od-diff">
            {hasReplacement ? (
              <>
                <del>{issue.from || tr("（空）", "(empty)")}</del>
                <ArrowRight />
                <ins>{issue.to || tr("（删除）", "(delete)")}</ins>
              </>
            ) : (
              <span className="od-issue-snippet">{issue.from}</span>
            )}
          </div>
        )}

        {issue.why && <div className="od-why">{issue.why}</div>}

        {issue.reviewStatus === "confirmed" && issue.source === "ai" && (
          <div className="od-review-note">
            <ShieldCheck />
            <span>
              {issue.reviewReason
                ? tr(`已反证复核：${issue.reviewReason}`, `Verified: ${issue.reviewReason}`)
                : tr("已通过反证复核，请确认后采纳", "Verified by counter-check")}
            </span>
          </div>
        )}
        {issue.reviewStatus === "uncertain" && issue.reviewReason && (
          <div className="od-review-note od-review-uncertain">
            <span>{tr(`复核提示：${issue.reviewReason}`, `Review note: ${issue.reviewReason}`)}</span>
          </div>
        )}

        {isConsistency && (
          <div className="od-consistency-hint">
            {tr(
              "请结合实际情况手动修改；系统只标注差异，不替您二选一。",
              "Please verify against source facts and edit manually."
            )}
          </div>
        )}

        <div className="od-issue-actions">
          {hasReplacement ? (
            <button
              type="button"
              className="od-accept"
              onClick={() => onAccept(issue)}
            >
              <Check />
              {tier === "error"
                ? tr("采纳修改", "Apply fix")
                : tier === "suggestion"
                  ? tr("采纳建议", "Accept")
                  : tr("核实后采纳", "Confirm & apply")}
            </button>
          ) : (
            !isConsistency && (
              <button
                type="button"
                className="od-accept"
                onClick={() => onLocate(issue)}
              >
                {tr("定位原文", "Locate")}
              </button>
            )
          )}
          <button type="button" onClick={() => onIgnore(issue)}>
            {tr("忽略", "Ignore")}
          </button>
        </div>
      </section>
    );
  };

  return (
    <div className="od-pane">
      <div className="od-proofread-head">
        <span className="od-proofread-title">
          {tr("双引擎校对", "Dual proofread")}
        </span>
        <div className="od-proofread-controls">
          <button
            type="button"
            className="od-btn-sm"
            onClick={onRecheck}
            title={
              ignoredCount > 0
                ? tr(
                    `重新检查并恢复 ${ignoredCount} 条已忽略项`,
                    `Recheck and restore ${ignoredCount} ignored items`
                  )
                : tr("重新运行本地规则校对", "Re-run local rule checks")
            }
          >
            <RotateCcw style={{ width: 15, height: 15 }} />
            {ignoredCount > 0
              ? tr(`重新检查 (${ignoredCount})`, `Recheck (${ignoredCount})`)
              : tr("重新检查", "Recheck")}
          </button>

          {aiBusy ? (
            <button
              type="button"
              className="od-ai-check-btn"
              aria-busy="true"
              onClick={onStopAiCheck}
            >
              <LoaderCircle className="od-spin" />
              {tr("停止", "Stop")}
            </button>
          ) : (
            <button
              type="button"
              className="od-ai-check-btn"
              onClick={onRunAiCheck}
            >
              <Sparkles />
              {tr("AI 深度校对", "AI check")}
            </button>
          )}
        </div>
      </div>

      {/* 校对强度预设 + 全文一致性开关 */}
      <div className="od-proofread-config">
        <div
          className="od-preset-pills"
          role="group"
          aria-label={tr("校对强度", "Proofread preset")}
        >
          {PRESET_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              disabled={aiBusy}
              aria-pressed={preset === opt.id}
              title={isEn ? opt.descEn : opt.descZh}
              onClick={() => onPresetChange(opt.id)}
            >
              {isEn ? opt.en : opt.zh}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="od-toggle-pill"
          disabled={aiBusy}
          aria-pressed={consistencyCheck}
          title={tr(
            "开启后额外核查全文跨段日期、金额与机构名称一致性（仅标差异，不自动改写）",
            "Check cross-paragraph consistency of dates, amounts, and names"
          )}
          onClick={() => onConsistencyChange(!consistencyCheck)}
        >
          <GitCompareArrows style={{ width: 15, height: 15 }} />
          <span>{tr("全文一致性", "Consistency")}</span>
        </button>
      </div>

      {/* AI 分阶段实时进度卡 */}
      {aiBusy && aiProgress && (
        <div className="od-progress-card" role="status" aria-live="polite">
          <div className="od-progress-top">
            <LoaderCircle className="od-spin" />
            <strong>{aiProgress.label}</strong>
            <span className="od-progress-time">{elapsedSec}s</span>
          </div>
          <div className="od-progress-steps">
            <span className="od-step-done">{tr("1.本地规则", "1.Local")}</span>
            <span
              className={
                aiProgress.stage === "discovery"
                  ? "od-step-active"
                  : "od-step-done"
              }
            >
              {aiProgress.totalChunks > 1
                ? tr(
                    `2.AI审校 ${aiProgress.completedChunks}/${aiProgress.totalChunks}`,
                    `2.AI ${aiProgress.completedChunks}/${aiProgress.totalChunks}`
                  )
                : tr("2.AI审校", "2.AI scan")}
            </span>
            {aiProgress.verifyEnabled && (
              <span
                className={
                  aiProgress.stage === "verify"
                    ? "od-step-active"
                    : aiProgress.stage === "consistency" ||
                        aiProgress.stage === "done"
                      ? "od-step-done"
                      : "od-step-wait"
                }
              >
                {tr("3.反证去噪", "3.Verify")}
              </span>
            )}
            {aiProgress.consistencyEnabled && (
              <span
                className={
                  aiProgress.stage === "consistency"
                    ? "od-step-active"
                    : aiProgress.stage === "done"
                      ? "od-step-done"
                      : "od-step-wait"
                }
              >
                {tr("4.一致性", "4.Consistency")}
              </span>
            )}
          </div>
          <div className="od-progress-meta">
            {tr(
              `已发现 ${aiProgress.foundCount} 条候选 · 可随时停止并保留已完成结果`,
              `${aiProgress.foundCount} found · Stop anytime to keep partial results`
            )}
          </div>
        </div>
      )}

      {/* 去噪战绩提示 */}
      {!aiBusy && lastRejectedCount > 0 && aiCount >= 0 && (
        <div className="od-verify-banner">
          <ShieldCheck />
          <span>
            {tr(
              `反证复核已自动滤除 ${lastRejectedCount} 条疑似误报或主观挑刺`,
              `Counter-check filtered out ${lastRejectedCount} likely false positive(s)`
            )}
          </span>
        </div>
      )}

      {/* 格式/标点/序号规范项一键排版提示栏 */}
      {onQuickFormat && formatIssueCount >= 2 && (
        <div className="od-batch-bar od-proofread-format-cta">
          <span>
            {tr(
              `检测到 ${formatIssueCount} 处格式/标点/序号规范项`,
              `${formatIssueCount} format / punctuation / structure items detected`
            )}
          </span>
          <button
            type="button"
            className="od-batch-btn"
            disabled={aiBusy}
            onClick={onQuickFormat}
          >
            <LayoutTemplate />
            {tr("一键排版修复", "Auto-format fix")}
          </button>
        </div>
      )}

      {/* 确定性硬错一键修正栏 */}
      {safeFixIssues.length > 0 && (
        <div className="od-batch-bar">
          <span>
            {tr(
              `发现 ${safeFixIssues.length} 处确定性机械硬错`,
              `${safeFixIssues.length} safe mechanical fix(es) ready`
            )}
          </span>
          <button
            type="button"
            className="od-batch-btn"
            disabled={aiBusy}
            onClick={() => onBatchFixSafe(safeFixIssues)}
          >
            <WandSparkles />
            {tr("一键修正", "Fix all")}
          </button>
        </div>
      )}

      {/* 待补占位符一键回填折叠区 */}
      {groupedPlaceholders.length > 0 && (
        <div className="od-placeholder-box">
          <button
            type="button"
            className="od-placeholder-toggle"
            aria-expanded={showPlaceholders}
            onClick={() => setShowPlaceholders((v) => !v)}
          >
            {showPlaceholders ? <ChevronDown /> : <ChevronRight />}
            <span>
              {tr(
                `待补占位符一键回填 (${placeholders.length})`,
                `Fill placeholders (${placeholders.length})`
              )}
            </span>
          </button>
          {showPlaceholders && (
            <div className="od-placeholder-list">
              {groupedPlaceholders.map((group) => {
                const val = placeholderInputs[group.raw] ?? "";
                return (
                  <div key={group.raw} className="od-placeholder-row">
                    <div className="od-placeholder-head">
                      <button
                        type="button"
                        className="od-placeholder-tag"
                        title={group.items[0].snippet}
                        onClick={() =>
                          onLocateSpan({
                            start: group.items[0].start,
                            end: group.items[0].end,
                          })
                        }
                      >
                        {group.raw}
                        {group.items.length > 1 && ` ×${group.items.length}`}
                      </button>
                      <span className="od-placeholder-snip">
                        {group.items[0].snippet}
                      </span>
                    </div>
                    <div className="od-placeholder-form">
                      <input
                        type="text"
                        className="od-field-input"
                        placeholder={tr(
                          `输入「${group.label}」实际内容…`,
                          `Enter value for ${group.label}…`
                        )}
                        value={val}
                        onChange={(e) =>
                          setPlaceholderInputs((prev) => ({
                            ...prev,
                            [group.raw]: e.target.value,
                          }))
                        }
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && val.trim()) {
                            e.preventDefault();
                            onFillPlaceholder(group.items, val);
                            setPlaceholderInputs((prev) => ({
                              ...prev,
                              [group.raw]: "",
                            }));
                          }
                        }}
                      />
                      <button
                        type="button"
                        className="od-btn-sm od-accept"
                        disabled={!val.trim()}
                        onClick={() => {
                          onFillPlaceholder(group.items, val);
                          setPlaceholderInputs((prev) => ({
                            ...prev,
                            [group.raw]: "",
                          }));
                        }}
                      >
                        {group.items.length > 1
                          ? tr("全部填入", "Fill all")
                          : tr("填入", "Fill")}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {showFilterPills && (
        <div
          className="od-filter-pills"
          role="group"
          aria-label={tr("按来源筛选校对结果", "Filter proofread issues by source")}
        >
          <button
            type="button"
            aria-pressed={activeFilter === "all"}
            onClick={() => setFilter("all")}
          >
            {tr("全部", "All")}
            <span>{issues.length}</span>
          </button>
          <button
            type="button"
            aria-pressed={activeFilter === "local"}
            onClick={() => setFilter("local")}
          >
            {tr("本地规则", "Local")}
            <span>{localCount}</span>
          </button>
          <button
            type="button"
            aria-pressed={activeFilter === "ai"}
            onClick={() => setFilter("ai")}
          >
            {tr("AI 校对", "AI")}
            <span>{aiCount}</span>
          </button>
        </div>
      )}

      {issues.length > 0 && (
        <div
          className="od-cat-tabs"
          role="tablist"
          aria-label={tr("按问题类型筛选", "Filter issues by category")}
        >
          {(
            [
              {
                id: "all" as const,
                label: tr("全部", "All"),
                count: categoryCounts.all,
              },
              {
                id: "hard" as const,
                label: tr("硬错", "Errors"),
                count: categoryCounts.hard,
              },
              {
                id: "style" as const,
                label: tr("文风", "Style"),
                count: categoryCounts.style,
              },
              {
                id: "compliance" as const,
                label: tr("合规", "Compliance"),
                count: categoryCounts.compliance,
              },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeCategoryFilter === tab.id}
              onClick={() => handleCategoryFilterChange(tab.id)}
            >
              <span>{tab.label}</span>
              {tab.id !== "all" && <em className="od-cat-count">{tab.count}</em>}
            </button>
          ))}
        </div>
      )}

      {/* 三层主次分级列表 */}
      {errorTier.length > 0 && (
        <div className="od-tier-group">
          <div className="od-tier-heading od-tier-heading-error">
            <b className="od-dot-error" />
            <span>{tr("公文硬错", "Hard Errors")}</span>
            <em>{errorTier.length}</em>
          </div>
          {errorTier.map(renderIssueCard)}
        </div>
      )}

      {reviewTier.length > 0 && (
        <div className="od-tier-group">
          <div className="od-tier-heading od-tier-heading-review">
            <b className="od-dot-warning" />
            <span>{tr("待核实疑点", "Needs Review")}</span>
            <em>{reviewTier.length}</em>
          </div>
          {reviewTier.map(renderIssueCard)}
        </div>
      )}

      {suggestionTier.length > 0 && (
        <div className="od-tier-group">
          <button
            type="button"
            className="od-tier-collapse-btn"
            aria-expanded={showSuggestions || activeCategoryFilter === "style"}
            onClick={() => setShowSuggestions((v) => !v)}
          >
            {showSuggestions || activeCategoryFilter === "style" ? (
              <ChevronDown />
            ) : (
              <ChevronRight />
            )}
            <b className="od-dot-info" />
            <span>{tr("表达优化建议", "Style Suggestions")}</span>
            <em>{suggestionTier.length}</em>
          </button>
          {(showSuggestions || activeCategoryFilter === "style") &&
            suggestionTier.map(renderIssueCard)}
        </div>
      )}

      {filteredIssues.length === 0 && issues.length > 0 && (
        <div className="od-empty-state">
          <span>
            {tr(
              "当前筛选条件下暂无问题。",
              "No findings under the current filter."
            )}
          </span>
          <button
            type="button"
            className="od-btn-secondary od-btn-sm"
            onClick={() => {
              setFilter("all");
              handleCategoryFilterChange("all");
            }}
          >
            {tr("查看全部", "Show all")}
          </button>
        </div>
      )}

      {issues.length === 0 && (
        <div className="od-empty-state">
          <CheckCheck />
          <strong>
            {tr("当前没有待处理的校对问题", "No pending proofread issues")}
          </strong>
          <span>
            {aiBusy
              ? tr(
                  "AI 正在分片审校语病、错别字并做反证去噪…",
                  "AI is reviewing grammar, typos, and verifying findings…"
                )
              : tr(
                  "本地 0ms 规则已核验字号、序号连贯、日期星期、成对标点与常用规范。可点击右上角「AI 深度校对」排查语病与逻辑。",
                  "Local rules passed. Click \"AI check\" above for deeper semantic review with automatic false-positive filtering."
                )}
          </span>
        </div>
      )}

      <small className="od-footnote">
        {tr(
          "本地 0ms 规则离线核查字号、序号连贯、日期-星期、成对标点与规范用字；AI 深度校对默认开启反证复核去噪，请勿提交涉密材料。",
          "Local 0ms rules check numbering, calendar-weekday match, paired marks, and typos offline. AI check runs counter-verification by default; avoid confidential material."
        )}
      </small>
    </div>
  );
}
