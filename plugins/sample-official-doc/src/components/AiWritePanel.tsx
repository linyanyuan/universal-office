import { type JSX, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileText,
  Heading,
  LoaderCircle,
  PencilLine,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  X,
} from "lucide-react";
import { OFFICIAL_PHRASE_GLOSSARY, REVISE_PRESETS } from "../ai/docGuide";
import { inspectFactDrift, restoreDriftedNumbers } from "../ai/factGuard";
import { computeTextDiff } from "../ai/textDiff";
import type { AiRewriteActionId, OfficialDocKind } from "../types";

export interface AiWritePanelProps {
  kind: OfficialDocKind;
  scopeKind: "selection" | "paragraph" | "full";
  scopeCharCount: number;
  selectionPreview: string;
  hasParagraphFallback: boolean;
  canGenerate: boolean;
  busy: boolean;
  followUpBusy: boolean;
  toolBusy: "titles" | "summary" | null;
  action: AiRewriteActionId;
  note: string;
  streamingText: string;
  candidateId: number | null;
  candidateOriginal: string;
  candidateText: string | null;
  candidateIsContinue: boolean;
  candidateActionLabel: string;
  titleCandidates: string[];
  summaryText: string | null;
  unitProfileName?: string;
  isEn: boolean;
  onActionChange: (action: AiRewriteActionId) => void;
  onNoteChange: (note: string) => void;
  onApplyPreset: (instruction: string) => void;
  onInsertPhrase?: (phrase: string) => void;
  onGenerate: () => void;
  onStop: () => void;
  onRetryCandidate: () => void;
  onFollowUp: (instruction: string) => Promise<boolean>;
  onCandidateChange: (next: string) => void;
  onAcceptCandidate: () => void;
  onDiscardCandidate: () => void;
  onClearSelection: () => void;
  onToggleParagraphScope: () => void;
  onGenerateTitles: () => void;
  onApplyTitleCandidate: (title: string) => void;
  onDismissTitles: () => void;
  onGenerateSummary: () => void;
  onCopySummary: () => void;
  onDismissSummary: () => void;
  onOpenCopilot: () => void;
}

const ACTION_OPTIONS: ReadonlyArray<{
  id: AiRewriteActionId;
  zh: string;
  en: string;
}> = [
  { id: "polish", zh: "润色", en: "Polish" },
  { id: "deai", zh: "去 AI 味", en: "De-AI" },
  { id: "direct", zh: "去防御腔", en: "Direct" },
  { id: "rewrite", zh: "重写", en: "Rewrite" },
  { id: "expand", zh: "扩写", en: "Expand" },
  { id: "shorten", zh: "压缩", en: "Shorten" },
  { id: "revise", zh: "帮我改", en: "Revise" },
  { id: "continue", zh: "续写", en: "Continue" },
];

export function AiWritePanel({
  kind,
  scopeKind,
  scopeCharCount,
  selectionPreview,
  hasParagraphFallback,
  canGenerate,
  busy,
  followUpBusy,
  toolBusy,
  action,
  note,
  streamingText,
  candidateId,
  candidateOriginal,
  candidateText,
  candidateIsContinue,
  candidateActionLabel,
  titleCandidates,
  summaryText,
  unitProfileName,
  isEn,
  onActionChange,
  onNoteChange,
  onApplyPreset,
  onInsertPhrase,
  onGenerate,
  onStop,
  onRetryCandidate,
  onFollowUp,
  onCandidateChange,
  onAcceptCandidate,
  onDiscardCandidate,
  onClearSelection,
  onToggleParagraphScope,
  onGenerateTitles,
  onApplyTitleCandidate,
  onDismissTitles,
  onGenerateSummary,
  onCopySummary,
  onDismissSummary,
  onOpenCopilot,
}: AiWritePanelProps): JSX.Element {
  const tr = (zh: string, en: string) => (isEn ? en : zh);
  const [viewMode, setViewMode] = useState<"diff" | "edit">("diff");
  const [followUpInput, setFollowUpInput] = useState("");
  const [glossaryOpen, setGlossaryOpen] = useState(false);

  useEffect(() => {
    setViewMode("diff");
    setFollowUpInput("");
  }, [candidateId]);

  const trimmedPreview = selectionPreview.trim();
  const trimmedUnitName = unitProfileName?.trim() ?? "";
  const scopeLabel =
    scopeKind === "selection"
      ? tr(`已选文字 · ${scopeCharCount} 字`, `Selection · ${scopeCharCount} chars`)
      : scopeKind === "paragraph"
        ? tr(`当前段落 · ${scopeCharCount} 字`, `Paragraph · ${scopeCharCount} chars`)
        : tr(`全部正文 · ${scopeCharCount} 字`, `Entire body · ${scopeCharCount} chars`);

  const diffResult = useMemo(() => {
    if (candidateText === null || candidateIsContinue) return null;
    return computeTextDiff(candidateOriginal, candidateText);
  }, [candidateOriginal, candidateText, candidateIsContinue]);

  const factGuard = useMemo(
    () =>
      !candidateIsContinue && candidateText !== null
        ? inspectFactDrift(candidateOriginal, candidateText, isEn)
        : null,
    [candidateOriginal, candidateText, candidateIsContinue, isEn]
  );

  const notePlaceholder =
    action === "revise"
      ? tr(
          "输入具体修改要求（或直接点击上方快捷风格胶囊）…",
          "Enter revision instructions or click a preset chip above…"
        )
      : tr(`补充${kind}写作或修改要求（可选）…`, "Additional instructions (optional)…");

  const anyBusy = busy || followUpBusy || toolBusy !== null;

  return (
    <div className="od-pane">
      {/* 作用范围胶囊 */}
      <div className="od-scope-row">
        <span
          className={`od-scope-pill${
            scopeKind !== "full" ? " od-is-selection" : ""
          }`}
        >
          <PencilLine />
          <span>{scopeLabel}</span>
          {scopeKind === "selection" && (
            <button
              type="button"
              className="od-scope-clear"
              disabled={anyBusy}
              onClick={onClearSelection}
              aria-label={tr("清除选区", "Clear selection")}
              title={tr("清除选区", "Clear selection")}
            >
              <X />
            </button>
          )}
        </span>

        {scopeKind !== "selection" && hasParagraphFallback && (
          <button
            type="button"
            className="od-btn-xs"
            disabled={anyBusy}
            onClick={onToggleParagraphScope}
          >
            {scopeKind === "paragraph"
              ? tr("改用全文", "Use full body")
              : tr("仅改当前段", "Current paragraph")}
          </button>
        )}

        {trimmedUnitName && (
          <span
            className="od-scope-unit"
            title={trimmedUnitName}
            style={{
              fontSize: 13,
              color: "var(--muted)",
              marginLeft: "auto",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
              maxWidth: "100%",
            }}
          >
            {trimmedUnitName}
          </span>
        )}
      </div>

      {scopeKind !== "full" && trimmedPreview && (
        <div className="od-scope-preview" title={trimmedPreview}>
          {trimmedPreview}
        </div>
      )}

      {/* 8 大写作动作 */}
      <div
        className="od-actions"
        role="group"
        aria-label={tr("写作动作", "Rewrite action")}
      >
        {ACTION_OPTIONS.map((opt) => (
          <button
            key={opt.id}
            type="button"
            disabled={anyBusy}
            aria-pressed={action === opt.id}
            onClick={() => onActionChange(opt.id)}
          >
            {isEn ? opt.en : opt.zh}
          </button>
        ))}
      </div>

      {/* 6 枚快捷公文语体/去套话预设胶囊 */}
      <div
        className="od-preset-chips"
        role="group"
        aria-label={tr("快捷公文修改要求", "Quick revision presets")}
      >
        {REVISE_PRESETS.map((preset) => (
          <button
            key={preset.key}
            type="button"
            disabled={anyBusy}
            title={preset.instruction}
            onClick={() => onApplyPreset(preset.instruction)}
          >
            {isEn ? preset.en : preset.zh}
          </button>
        ))}
      </div>

      <textarea
        className="od-ai-note"
        rows={3}
        aria-label={tr("补充修改要求", "Additional instructions")}
        placeholder={notePlaceholder}
        value={note}
        disabled={anyBusy}
        onChange={(e) => onNoteChange(e.target.value)}
      />

      {busy ? (
        <button type="button" className="od-action" onClick={onStop}>
          <LoaderCircle className="od-spin" />
          {tr("停止", "Stop")}
        </button>
      ) : (
        <button
          type="button"
          className="od-action"
          disabled={!canGenerate || anyBusy}
          onClick={onGenerate}
        >
          {tr("生成修改建议", "Suggest edit")}
          <ArrowRight />
        </button>
      )}

      {/* 流式实时预览 */}
      {busy && (
        <div className="od-stream-preview" role="status" aria-live="polite">
          <div className="od-stream-head">
            <Sparkles />
            <span>
              {streamingText
                ? tr(
                    `正在流式生成 · 已生成 ${streamingText.replace(/\s/g, "").length} 字`,
                    `Streaming · ${streamingText.replace(/\s/g, "").length} chars`
                  )
                : tr("正在流式生成…", "Generating…")}
            </span>
          </div>
          <div className="od-stream-body">
            {streamingText ? (
              streamingText
            ) : (
              <span className="od-stream-waiting">
                {tr("正在结合上下文与公文规范生成…", "Waiting for model response…")}
              </span>
            )}
            <span className="od-stream-cursor" aria-hidden="true" />
          </div>
        </div>
      )}

      {/* 红绿字符级 Diff 审阅卡 + 追改一句 + 换一版 */}
      {!busy && candidateText !== null && (
        <div className="od-candidate">
          <div className="od-candidate-head">
            <div className="od-candidate-title">
              <Sparkles style={{ width: 15, height: 15, color: "var(--blue)" }} />
              <span>
                {candidateIsContinue
                  ? tr("续写候选", "Continuation")
                  : tr(`AI ${candidateActionLabel}建议`, `AI ${candidateActionLabel}`)}
              </span>
              {diffResult && (
                <span className="od-char-delta">
                  {diffResult.stats.beforeChars} → {diffResult.stats.afterChars}
                  {tr(" 字", "c")}
                </span>
              )}
            </div>

            {!candidateIsContinue && (
              <div
                className="od-seg-tabs"
                role="tablist"
                aria-label={tr("视图切换", "View mode")}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === "diff"}
                  onClick={() => setViewMode("diff")}
                >
                  {tr("对比", "Diff")}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={viewMode === "edit"}
                  onClick={() => setViewMode("edit")}
                >
                  {tr("成稿", "Edit")}
                </button>
              </div>
            )}
          </div>

          {factGuard?.hasDrift && (
            <div className="od-fact-guard" role="alert">
              <div className="od-fact-guard-head">
                <div className="od-fact-guard-title">
                  <AlertTriangle style={{ width: 15, height: 15, flexShrink: 0 }} />
                  <span>{tr("数字或事实变动提醒", "Fact change alert")}</span>
                </div>
                {factGuard.canAutoRestore && (
                  <button
                    type="button"
                    className="od-btn-secondary od-btn-sm od-fact-guard-restore"
                    disabled={anyBusy}
                    onClick={() => {
                      const res = restoreDriftedNumbers(
                        candidateOriginal,
                        candidateText
                      );
                      onCandidateChange(res.text);
                    }}
                  >
                    <RotateCcw style={{ width: 15, height: 15 }} />
                    <span>{tr("还原原稿数字", "Restore numbers")}</span>
                  </button>
                )}
              </div>
              <ul className="od-fact-guard-list">
                {factGuard.drifts.slice(0, 3).map((drift, idx) => (
                  <li key={`${drift.kind}-${idx}`}>{drift.detail}</li>
                ))}
              </ul>
              {factGuard.drifts.length > 3 && (
                <div className="od-fact-guard-more">
                  {tr(
                    `另有 ${factGuard.drifts.length - 3} 处变动，请核对原稿`,
                    `${factGuard.drifts.length - 3} more change(s); verify against original`
                  )}
                </div>
              )}
            </div>
          )}

          {!candidateIsContinue && viewMode === "diff" && diffResult ? (
            <div className="od-diff-viewer" aria-label={tr("红绿差异对比", "Diff preview")}>
              {diffResult.ops.map((op, idx) =>
                op.type === "del" ? (
                  <del key={idx}>{op.text}</del>
                ) : op.type === "add" ? (
                  <ins key={idx}>{op.text}</ins>
                ) : (
                  <span key={idx}>{op.text}</span>
                )
              )}
            </div>
          ) : (
            <textarea
              className="od-candidate-text"
              rows={7}
              aria-label={tr("候选文本（可编辑）", "Candidate text (editable)")}
              value={candidateText}
              disabled={anyBusy}
              onChange={(e) => onCandidateChange(e.target.value)}
            />
          )}

          {/* 追改一句表单 */}
          <form
            className="od-followup-form"
            onSubmit={(e) => {
              e.preventDefault();
              const trimmed = followUpInput.trim();
              if (!trimmed || anyBusy) return;
              void onFollowUp(trimmed).then((ok) => {
                if (ok) setFollowUpInput("");
              });
            }}
          >
            <input
              type="text"
              className="od-field-input"
              maxLength={300}
              disabled={anyBusy}
              placeholder={tr(
                "追改一句，如：语气再委婉些 / 压到两句话",
                "Refine: e.g. softer tone / compress to two sentences"
              )}
              value={followUpInput}
              onChange={(e) => setFollowUpInput(e.target.value)}
            />
            <button
              type="submit"
              className="od-btn-secondary od-btn-sm"
              disabled={anyBusy || !followUpInput.trim()}
            >
              {followUpBusy ? (
                <LoaderCircle className="od-spin" style={{ width: 15, height: 15 }} />
              ) : (
                <Send style={{ width: 15, height: 15 }} />
              )}
              <span>{followUpBusy ? tr("追改中", "Refining") : tr("追改", "Refine")}</span>
            </button>
          </form>

          <div className="od-row od-candidate-actions" style={{ marginTop: 10 }}>
            <button
              type="button"
              className="od-action"
              disabled={anyBusy || !candidateText.trim()}
              onClick={onAcceptCandidate}
            >
              <Check />
              {candidateIsContinue
                ? tr("采纳追加", "Append")
                : tr("采纳替换", "Replace")}
            </button>
            <button
              type="button"
              className="od-btn-secondary"
              disabled={anyBusy}
              onClick={onRetryCandidate}
              title={tr("按相同要求重新生成一版", "Generate another version")}
            >
              <RefreshCw style={{ width: 15, height: 15 }} />
              {tr("换一版", "Retry")}
            </button>
            <button
              type="button"
              className="od-btn-secondary"
              disabled={anyBusy}
              onClick={onDiscardCandidate}
              aria-label={tr("放弃候选", "Discard candidate")}
            >
              <X style={{ width: 15, height: 15 }} />
            </button>
          </div>
        </div>
      )}

      {/* 公文快捷工具：拟标题（3 选 1）与提炼摘要 */}
      <div className="od-doc-tools">
        <span className="od-doc-tools-label">
          {tr("公文提炼工具", "Quick tools")}
        </span>
        <div className="od-doc-tools-btns">
          <button
            type="button"
            className="od-btn-secondary od-btn-sm"
            disabled={!canGenerate || anyBusy}
            onClick={onGenerateTitles}
          >
            {toolBusy === "titles" ? (
              <LoaderCircle className="od-spin" style={{ width: 15, height: 15 }} />
            ) : (
              <Heading style={{ width: 15, height: 15 }} />
            )}
            <span>{tr("拟 3 个标题", "3 Titles")}</span>
          </button>
          <button
            type="button"
            className="od-btn-secondary od-btn-sm"
            disabled={!canGenerate || anyBusy}
            onClick={onGenerateSummary}
          >
            {toolBusy === "summary" ? (
              <LoaderCircle className="od-spin" style={{ width: 15, height: 15 }} />
            ) : (
              <FileText style={{ width: 15, height: 15 }} />
            )}
            <span>{tr("提炼汇报摘要", "Summary")}</span>
          </button>
        </div>

        {titleCandidates.length > 0 && (
          <div className="od-tool-card">
            <div className="od-tool-card-head">
              <span>{tr("点击一键填入公文标题", "Click a title to apply")}</span>
              <button
                type="button"
                className="od-btn-xs"
                onClick={onDismissTitles}
                aria-label={tr("关闭", "Close")}
              >
                <X style={{ width: 15, height: 15 }} />
              </button>
            </div>
            <div className="od-title-list">
              {titleCandidates.map((item, idx) => (
                <button
                  key={`${idx}-${item}`}
                  type="button"
                  className="od-title-option"
                  onClick={() => onApplyTitleCandidate(item)}
                >
                  <span>{item}</span>
                  <Check style={{ width: 15, height: 15 }} />
                </button>
              ))}
            </div>
          </div>
        )}

        {summaryText && (
          <div className="od-tool-card">
            <div className="od-tool-card-head">
              <span>{tr("领导审阅摘要（200–300 字）", "Executive Summary")}</span>
              <div className="od-row" style={{ gap: 4 }}>
                <button
                  type="button"
                  className="od-btn-xs"
                  onClick={onCopySummary}
                >
                  <Copy style={{ width: 15, height: 15 }} />
                  <span>{tr("复制", "Copy")}</span>
                </button>
                <button
                  type="button"
                  className="od-btn-xs"
                  onClick={onDismissSummary}
                  aria-label={tr("关闭", "Close")}
                >
                  <X style={{ width: 15, height: 15 }} />
                </button>
              </div>
            </div>
            <div className="od-summary-body">{summaryText}</div>
          </div>
        )}
      </div>

      {/* 常用规范用语（可折叠） */}
      {onInsertPhrase && (
        <div className="od-glossary-box">
          <button
            type="button"
            className="od-glossary-toggle"
            aria-expanded={glossaryOpen}
            onClick={() => setGlossaryOpen((v) => !v)}
          >
            <span className="od-glossary-toggle-main">
              <BookOpen style={{ width: 15, height: 15 }} />
              <span>{tr("常用规范用语", "Standard phrases")}</span>
              <span className="od-glossary-count">
                {OFFICIAL_PHRASE_GLOSSARY.length}
              </span>
            </span>
            {glossaryOpen ? (
              <ChevronDown style={{ width: 15, height: 15 }} />
            ) : (
              <ChevronRight style={{ width: 15, height: 15 }} />
            )}
          </button>

          {glossaryOpen && (
            <div
              className="od-glossary-chips"
              role="group"
              aria-label={tr("常用规范用语列表", "Standard official phrases")}
            >
              {OFFICIAL_PHRASE_GLOSSARY.map((item, idx) => (
                <button
                  key={`${item.group}-${idx}`}
                  type="button"
                  className="od-glossary-chip"
                  disabled={anyBusy}
                  title={item.text}
                  onClick={() => onInsertPhrase(item.text)}
                >
                  <span className="od-glossary-chip-group">
                    {isEn ? item.groupEn : item.group}
                  </span>
                  <span className="od-glossary-chip-text">{item.text}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      <div className="od-copilot-bar">
        <span>
          {tr("提示：请勿提交涉密材料。", "Note: Do not submit confidential material.")}
        </span>
        <button type="button" className="od-copilot-link" onClick={onOpenCopilot}>
          {tr("转到 AI 副驾多轮讨论", "Open in AI Copilot")}
          <ArrowRight />
        </button>
      </div>
    </div>
  );
}
