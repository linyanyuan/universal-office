import { type JSX, useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ArrowUpRight,
  CheckCircle2,
  CheckSquare,
  Copy,
  FileText,
  Printer,
  ShieldAlert,
  ShieldCheck,
  Square,
} from "lucide-react";
import {
  countBodyCharacters,
  getOfficialLengthLimit,
  type OfficialDraft,
} from "../types";

export interface PreSendChecklistProps {
  draft: OfficialDraft;
  hardErrorCount: number;
  placeholderCount: number;
  securityPassed: boolean;
  isEn: boolean;
  onInspectSecurity?: () => void;
  onJumpToProofread: () => void;
  onExportDocx: () => void;
  onCopyOa: () => void;
  onPrintPdf: () => void;
}

interface ManualCheckDef {
  id: string;
  zh: string;
  en: string;
}

const MANUAL_CHECK_ITEMS: readonly ManualCheckDef[] = [
  {
    id: "recipient-scope",
    zh: "主送与抄送范围准确",
    en: "Primary recipient and CC scope verified",
  },
  {
    id: "attachment-match",
    zh: "附件编号名称一致",
    en: "Attachment numbering and titles match body",
  },
  {
    id: "facts-figures",
    zh: "日期金额口径核对",
    en: "Dates, amounts, and figures checked",
  },
  {
    id: "full-read",
    zh: "已通读全文",
    en: "Full text read end-to-end",
  },
] as const;

export function PreSendChecklist({
  draft,
  hardErrorCount,
  placeholderCount,
  securityPassed,
  isEn,
  onInspectSecurity,
  onJumpToProofread,
  onExportDocx,
  onCopyOa,
  onPrintPdf,
}: PreSendChecklistProps): JSX.Element {
  const tr = (zh: string, en: string) => (isEn ? en : zh);

  const [checkedMap, setCheckedMap] = useState<Record<string, boolean>>({});

  useEffect(() => {
    setCheckedMap({});
  }, [draft.id]);

  const charCount = useMemo(
    () => countBodyCharacters(draft.text),
    [draft.text]
  );
  const lengthLimit = getOfficialLengthLimit(draft.kind);

  const lengthState: "ok" | "warn" =
    charCount === 0 || (lengthLimit !== null && charCount > lengthLimit.limit)
      ? "warn"
      : "ok";

  const lengthStatusText =
    charCount === 0
      ? tr("0 字 · 正文为空", "0 chars · Empty")
      : lengthLimit === null
        ? tr(`${charCount} 字`, `${charCount} chars`)
        : charCount > lengthLimit.limit
          ? tr(
              `${charCount} / ${lengthLimit.limit.toLocaleString()} 字 · 篇幅偏长`,
              `${charCount} / ${lengthLimit.limit.toLocaleString()} chars · Long`
            )
          : tr(
              `${charCount} / ${lengthLimit.limit.toLocaleString()} 字 · 适中`,
              `${charCount} / ${lengthLimit.limit.toLocaleString()} chars · Good`
            );

  const toggleManualItem = (id: string) => {
    setCheckedMap((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const checkedCount = MANUAL_CHECK_ITEMS.filter((item) =>
    Boolean(checkedMap[item.id])
  ).length;

  return (
    <div
      className="od-presend-checklist"
      style={{
        display: "flex",
        flexDirection: "column",
        gap: 16,
        padding: "12px 14px 16px",
        color: "var(--ink)",
        fontSize: 14,
      }}
    >
      {/* Section 1: Automated Checks */}
      <section
        aria-label={tr("自动核验", "Automated Checks")}
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 8,
        }}
      >
        <div
          style={{
            fontSize: 13,
            fontWeight: 600,
            color: "var(--muted)",
            padding: "0 2px",
          }}
        >
          {tr("自动核验", "Automated Checks")}
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            borderRadius: 10,
            border: "1px solid var(--edge)",
            background: "var(--paper)",
            overflow: "hidden",
          }}
        >
          {/* Row 1: Security & Privacy Scan */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              padding: "10px 12px",
              borderBottom: "1px solid var(--edge)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
              {securityPassed ? (
                <ShieldCheck
                  size={16}
                  style={{ color: "var(--od-success)", flex: "none" }}
                />
              ) : (
                <ShieldAlert
                  size={16}
                  style={{ color: "var(--od-err)", flex: "none" }}
                />
              )}
              <span style={{ fontSize: 14, color: "var(--ink)" }}>
                {tr("保密与隐私扫描", "Security & Privacy")}
              </span>
            </div>
            {!securityPassed && onInspectSecurity ? (
              <button
                type="button"
                onClick={onInspectSecurity}
                style={{
                  minHeight: 28,
                  padding: "2px 8px",
                  fontSize: 13,
                  fontWeight: 500,
                  color: "var(--od-err)",
                  background: "var(--od-err-bg)",
                  borderRadius: 6,
                  gap: 4,
                  flex: "none",
                }}
              >
                <span>{tr("待处理", "Action Needed")}</span>
                <ArrowUpRight size={14} style={{ width: 14, height: 14 }} />
              </button>
            ) : (
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 500,
                  color: securityPassed ? "var(--od-success)" : "var(--od-err)",
                  flex: "none",
                }}
              >
                {securityPassed ? tr("通过", "Passed") : tr("待处理", "Action Needed")}
              </span>
            )}
          </div>

          {/* Row 2: Length Check */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              padding: "10px 12px",
              borderBottom: "1px solid var(--edge)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
              {lengthState === "ok" ? (
                <CheckCircle2
                  size={16}
                  style={{ color: "var(--od-success)", flex: "none" }}
                />
              ) : (
                <AlertCircle
                  size={16}
                  style={{ color: "var(--od-warn)", flex: "none" }}
                />
              )}
              <span style={{ fontSize: 14, color: "var(--ink)" }}>
                {tr("篇幅核查", "Document Length")}
              </span>
            </div>
            <span
              style={{
                fontSize: 13,
                fontWeight: 500,
                color: lengthState === "ok" ? "var(--muted)" : "var(--od-warn)",
                flex: "none",
              }}
            >
              {lengthStatusText}
            </span>
          </div>

          {/* Row 3: Hard Errors */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              padding: "10px 12px",
              borderBottom: "1px solid var(--edge)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
              {hardErrorCount === 0 ? (
                <CheckCircle2
                  size={16}
                  style={{ color: "var(--od-success)", flex: "none" }}
                />
              ) : (
                <AlertCircle
                  size={16}
                  style={{ color: "var(--od-err)", flex: "none" }}
                />
              )}
              <span style={{ fontSize: 14, color: "var(--ink)" }}>
                {tr("硬错清零", "Hard Errors")}
              </span>
            </div>
            {hardErrorCount === 0 ? (
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 500,
                  color: "var(--od-success)",
                  flex: "none",
                }}
              >
                {tr("通过", "Passed")}
              </span>
            ) : (
              <button
                type="button"
                onClick={onJumpToProofread}
                style={{
                  minHeight: 28,
                  padding: "2px 8px",
                  fontSize: 13,
                  fontWeight: 500,
                  color: "var(--od-err)",
                  background: "var(--od-err-bg)",
                  borderRadius: 6,
                  gap: 4,
                  flex: "none",
                }}
              >
                <span>
                  {tr(`余 ${hardErrorCount} 处`, `${hardErrorCount} left`)}
                </span>
                <ArrowUpRight size={14} style={{ width: 14, height: 14 }} />
              </button>
            )}
          </div>

          {/* Row 4: Placeholders */}
          <div
            style={{
              display: "flex",
              alignItems: "center",
              justifyContent: "space-between",
              gap: 10,
              padding: "10px 12px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
              {placeholderCount === 0 ? (
                <CheckCircle2
                  size={16}
                  style={{ color: "var(--od-success)", flex: "none" }}
                />
              ) : (
                <AlertCircle
                  size={16}
                  style={{ color: "var(--od-warn)", flex: "none" }}
                />
              )}
              <span style={{ fontSize: 14, color: "var(--ink)" }}>
                {tr("待补占位符", "Placeholders")}
              </span>
            </div>
            {placeholderCount === 0 ? (
              <span
                style={{
                  fontSize: 13,
                  fontWeight: 500,
                  color: "var(--od-success)",
                  flex: "none",
                }}
              >
                {tr("已清空", "Cleared")}
              </span>
            ) : (
              <button
                type="button"
                onClick={onJumpToProofread}
                style={{
                  minHeight: 28,
                  padding: "2px 8px",
                  fontSize: 13,
                  fontWeight: 500,
                  color: "var(--od-warn)",
                  background: "var(--od-warn-bg)",
                  borderRadius: 6,
                  gap: 4,
                  flex: "none",
                }}
              >
                <span>
                  {tr(`余 ${placeholderCount} 处`, `${placeholderCount} left`)}
                </span>
                <ArrowUpRight size={14} style={{ width: 14, height: 14 }} />
              </button>
            )}
          </div>
        </div>
      </section>

      {/* Section 2: Manual Pre-Send Confirmation */}
      <section
        aria-label={tr("发文前人工确认", "Manual Confirmation")}
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 8,
        }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            fontSize: 13,
            fontWeight: 600,
            color: "var(--muted)",
            padding: "0 2px",
          }}
        >
          <span>{tr("发文前人工确认", "Manual Pre-Send Confirmation")}</span>
          <span style={{ fontWeight: 500, color: "var(--faint)" }}>
            {checkedCount}/{MANUAL_CHECK_ITEMS.length}
          </span>
        </div>

        <div
          style={{
            display: "flex",
            flexDirection: "column",
            borderRadius: 10,
            border: "1px solid var(--edge)",
            background: "var(--paper)",
            overflow: "hidden",
          }}
        >
          {MANUAL_CHECK_ITEMS.map((item, idx) => {
            const checked = Boolean(checkedMap[item.id]);
            return (
              <button
                key={item.id}
                type="button"
                role="checkbox"
                aria-checked={checked}
                onClick={() => toggleManualItem(item.id)}
                style={{
                  width: "100%",
                  justifyContent: "flex-start",
                  textAlign: "left",
                  padding: "10px 12px",
                  borderRadius: 0,
                  minHeight: 40,
                  gap: 10,
                  borderBottom:
                    idx < MANUAL_CHECK_ITEMS.length - 1
                      ? "1px solid var(--edge)"
                      : "none",
                  color: checked ? "var(--muted)" : "var(--ink)",
                  whiteSpace: "normal",
                }}
              >
                {checked ? (
                  <CheckSquare
                    size={16}
                    style={{ color: "var(--blue)", flex: "none" }}
                  />
                ) : (
                  <Square
                    size={16}
                    style={{ color: "var(--faint)", flex: "none" }}
                  />
                )}
                <span
                  style={{
                    fontSize: 14,
                    lineHeight: 1.45,
                    textDecoration: checked ? "line-through" : "none",
                  }}
                >
                  {isEn ? item.en : item.zh}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Bottom Action Row */}
      <div
        style={{
          display: "flex",
          flexDirection: "column",
          gap: 8,
          paddingTop: 4,
        }}
      >
        <button
          type="button"
          className="od-action"
          onClick={onExportDocx}
          style={{
            width: "100%",
            minHeight: 38,
            fontSize: 14,
          }}
        >
          <FileText size={16} />
          <span>{tr("导出 .docx", "Export .docx")}</span>
        </button>

        <div
          style={{
            display: "grid",
            gridTemplateColumns: "1fr 1fr",
            gap: 8,
          }}
        >
          <button
            type="button"
            className="od-btn-secondary"
            onClick={onCopyOa}
            style={{
              width: "100%",
              minHeight: 36,
              fontSize: 13,
            }}
          >
            <Copy size={16} />
            <span>{tr("复制 OA 文本", "Copy OA Text")}</span>
          </button>

          <button
            type="button"
            className="od-btn-secondary"
            onClick={onPrintPdf}
            style={{
              width: "100%",
              minHeight: 36,
              fontSize: 13,
            }}
          >
            <Printer size={16} />
            <span>{tr("打印 PDF", "Print PDF")}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
