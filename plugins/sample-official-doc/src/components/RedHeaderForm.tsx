import { type JSX, useEffect, useId, useRef, useState } from "react";
import { CalendarDays, ChevronDown, ChevronRight } from "lucide-react";
import { getLayoutPresetDescriptor } from "../formatEngine";
import type { OfficialDocMeta, OfficialLayoutPreset } from "../types";

export interface RedHeaderFormProps {
  meta: OfficialDocMeta;
  preset?: OfficialLayoutPreset;
  isEn: boolean;
  disabled?: boolean;
  onChange: (patch: Partial<OfficialDocMeta>) => void;
}

function formatTodayZh(): string {
  const now = new Date();
  return `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日`;
}

export function RedHeaderForm({
  meta,
  preset,
  isEn,
  disabled = false,
  onChange,
}: RedHeaderFormProps): JSX.Element {
  const tr = (zh: string, en: string) => (isEn ? en : zh);
  const idPrefix = useId();
  const headerId = `${idPrefix}-header`;
  const docNoId = `${idPrefix}-docno`;
  const issuerId = `${idPrefix}-issuer`;
  const recipientId = `${idPrefix}-recipient`;
  const signerId = `${idPrefix}-signer`;
  const dateId = `${idPrefix}-date`;
  const footnoteId = `${idPrefix}-footnote`;
  const ccId = `${idPrefix}-cc`;
  const printInfoId = `${idPrefix}-printinfo`;

  const isUpward = preset === "upward";
  const isMinutes = preset === "minutes";
  const isLetter = preset === "letter";
  const presetDesc = preset ? getLayoutPresetDescriptor(preset) : null;

  const hasColophonContent = Boolean(
    meta.footnote?.trim() || meta.cc?.trim() || meta.printInfo?.trim()
  );
  const [colophonOpen, setColophonOpen] = useState(hasColophonContent);
  const prevHasColophonRef = useRef(hasColophonContent);
  useEffect(() => {
    if (hasColophonContent && !prevHasColophonRef.current) {
      setColophonOpen(true);
    }
    prevHasColophonRef.current = hasColophonContent;
  }, [hasColophonContent]);

  const hasMinutesSecondaryContent = Boolean(
    meta.recipient.trim() ||
      meta.signer.trim() ||
      meta.date.trim() ||
      meta.issuer?.trim()
  );
  const [minutesSecondaryOpen, setMinutesSecondaryOpen] = useState(
    hasMinutesSecondaryContent
  );
  const prevHasMinutesSecondaryRef = useRef(hasMinutesSecondaryContent);
  useEffect(() => {
    if (hasMinutesSecondaryContent && !prevHasMinutesSecondaryRef.current) {
      setMinutesSecondaryOpen(true);
    }
    prevHasMinutesSecondaryRef.current = hasMinutesSecondaryContent;
  }, [hasMinutesSecondaryContent]);

  const headerPlaceholder = isMinutes
    ? tr(
        "例如：清河市档案局会议纪要（多行联合纪要可按 Enter 换行）",
        "e.g. Municipal Archives Meeting Minutes (press Enter for multi-line)"
      )
    : isLetter
      ? tr(
          "例如：清河市档案局（信函格式不带「文件」；联合发文可按 Enter 换行）",
          "e.g. Municipal Archives Office (press Enter for multi-line joint headers)"
        )
      : tr(
          "例如：清河市档案局文件（联合发文可按 Enter 换行）",
          "e.g. Municipal Archives Office (press Enter for multi-line joint headers)"
        );

  const renderIssuerField = () => (
    <div
      className={`od-redheader-field${isUpward ? " od-redheader-field-priority" : ""}`}
    >
      <label
        className="od-field-label"
        htmlFor={issuerId}
        style={
          isUpward
            ? {
                display: "inline-flex",
                alignItems: "center",
                gap: 6,
                color: "var(--ink)",
                fontWeight: 600,
              }
            : undefined
        }
      >
        <span>
          {isUpward
            ? tr("签发人（上行文同行右对齐）", "Issuer (Upward right-aligned)")
            : tr("签发人（上行文请示/报告）", "Issuer (Upward docs)")}
        </span>
        {isUpward && (
          <span
            className="od-redheader-priority-badge"
            style={{
              fontSize: 11,
              fontWeight: 600,
              padding: "1px 6px",
              borderRadius: 999,
              background: "var(--tint)",
              color: "var(--blue)",
            }}
          >
            {tr("上行文要素", "Upward key")}
          </span>
        )}
      </label>
      <input
        id={issuerId}
        type="text"
        className="od-field-input"
        value={meta.issuer ?? ""}
        disabled={disabled}
        onChange={(e) => onChange({ issuer: e.target.value })}
        placeholder={
          isUpward
            ? tr("必填项，如：张明", "Recommended, e.g. Zhang Ming")
            : tr("可选，如：张明", "Optional, e.g. Zhang Ming")
        }
        style={
          isUpward
            ? {
                borderColor:
                  "color-mix(in srgb, var(--blue) 45%, var(--edge))",
              }
            : undefined
        }
      />
    </div>
  );

  const renderRecipientSignerDateFields = () => (
    <>
      <div className="od-redheader-field">
        <label className="od-field-label" htmlFor={recipientId}>
          {tr("主送机关", "Primary Recipient")}
        </label>
        <input
          id={recipientId}
          type="text"
          className="od-field-input"
          value={meta.recipient}
          disabled={disabled}
          onChange={(e) => onChange({ recipient: e.target.value })}
          placeholder={tr(
            "例如：各有关单位：",
            "e.g. To all relevant departments:"
          )}
        />
      </div>

      <div className="od-redheader-field">
        <label className="od-field-label" htmlFor={signerId}>
          {tr("发文机关署名", "Issuing Authority Signer")}
        </label>
        <input
          id={signerId}
          type="text"
          className="od-field-input"
          value={meta.signer}
          disabled={disabled}
          onChange={(e) => onChange({ signer: e.target.value })}
          placeholder={tr("例如：清河市档案局", "e.g. Municipal Archives Office")}
        />
      </div>

      <div className="od-redheader-field">
        <label className="od-field-label" htmlFor={dateId}>
          {tr("成文日期", "Document Date")}
        </label>
        <div className="od-field-row">
          <input
            id={dateId}
            type="text"
            className="od-field-input od-grow"
            value={meta.date}
            disabled={disabled}
            onChange={(e) => onChange({ date: e.target.value })}
            placeholder={tr("2026年12月22日", "YYYY年M月D日")}
          />
          <button
            type="button"
            className="od-date-today-btn"
            disabled={disabled}
            onClick={() => onChange({ date: formatTodayZh() })}
            title={tr(
              "填入今天日期（GB/T 9704 格式）",
              "Insert today's date (GB/T 9704 format)"
            )}
          >
            <CalendarDays />
            {tr("填入今日", "Today")}
          </button>
        </div>
      </div>
    </>
  );

  return (
    <div
      className="od-redheader-bar"
      role="region"
      aria-label={tr("红头与版式要素", "Red-header & layout metadata")}
    >
      {presetDesc && (
        <div
          className="od-redheader-head"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            maxWidth: 790,
            margin: "0 auto 8px",
          }}
        >
          <span
            className="od-redheader-preset-tag"
            style={{
              display: "inline-flex",
              alignItems: "center",
              padding: "2px 8px",
              borderRadius: 999,
              fontSize: 11.5,
              fontWeight: 600,
              background: "var(--tint)",
              color: "var(--blue)",
            }}
          >
            {isEn ? presetDesc.nameEn : presetDesc.nameZh}
          </span>
          <span
            className="od-redheader-preset-hint"
            style={{
              fontSize: 11.5,
              color: "var(--muted)",
              overflow: "hidden",
              textOverflow: "ellipsis",
              whiteSpace: "nowrap",
            }}
          >
            {isEn ? presetDesc.descEn : presetDesc.descZh}
          </span>
        </div>
      )}

      <div className="od-redheader-grid">
        <div className="od-redheader-field od-redheader-field-full">
          <label className="od-field-label" htmlFor={headerId}>
            {tr(
              "发文机关标志（支持 Enter 换行联合发文）",
              "Issuing Authority Banner (Enter for multi-line)"
            )}
          </label>
          <textarea
            id={headerId}
            rows={2}
            className="od-field-input od-redheader-textarea"
            value={meta.header}
            disabled={disabled}
            onChange={(e) => onChange({ header: e.target.value })}
            placeholder={headerPlaceholder}
            style={{
              height: "auto",
              minHeight: 52,
              paddingTop: 6,
              paddingBottom: 6,
              lineHeight: 1.45,
              resize: "vertical",
            }}
          />
        </div>

        <div
          className={`od-redheader-field${isMinutes ? " od-redheader-field-full" : ""}`}
        >
          <label className="od-field-label" htmlFor={docNoId}>
            {isMinutes
              ? tr("纪要期号", "Minutes Issue Number")
              : tr("发文字号 / 期号", "Document / Issue Number")}
          </label>
          <input
            id={docNoId}
            type="text"
            className="od-field-input"
            value={meta.docNo}
            disabled={disabled}
            onChange={(e) => onChange({ docNo: e.target.value })}
            placeholder={
              isMinutes
                ? tr("例如：第12期", "e.g. Issue No. 12")
                : tr("万办发〔2026〕18号 / 第12期", "e.g. Office〔2026〕No.18")
            }
          />
        </div>

        {!isMinutes && renderIssuerField()}
        {!isMinutes && renderRecipientSignerDateFields()}

        {isMinutes && (
          <div className="od-redheader-field od-redheader-field-full">
            <button
              type="button"
              className="od-redheader-disclosure-btn"
              aria-expanded={minutesSecondaryOpen}
              onClick={() => setMinutesSecondaryOpen((v) => !v)}
              style={{
                display: "inline-flex",
                alignItems: "center",
                gap: 4,
                alignSelf: "flex-start",
                padding: "2px 6px",
                borderRadius: 6,
                fontSize: 12,
                fontWeight: 500,
                color: "var(--muted)",
              }}
            >
              {minutesSecondaryOpen ? (
                <ChevronDown style={{ width: 14, height: 14 }} />
              ) : (
                <ChevronRight style={{ width: 14, height: 14 }} />
              )}
              <span>
                {minutesSecondaryOpen
                  ? tr("收起主送/落款/成文日期", "Hide recipient / signer / date")
                  : tr(
                      "展开主送/落款/成文日期（纪要通常不设）",
                      "Show recipient / signer / date (optional for minutes)"
                    )}
              </span>
            </button>
          </div>
        )}

        {isMinutes && minutesSecondaryOpen && (
          <>
            {renderRecipientSignerDateFields()}
            {renderIssuerField()}
          </>
        )}

        <div className="od-redheader-field od-redheader-field-full">
          <button
            type="button"
            className="od-redheader-disclosure-btn"
            aria-expanded={colophonOpen}
            onClick={() => setColophonOpen((v) => !v)}
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 4,
              alignSelf: "flex-start",
              padding: "2px 6px",
              borderRadius: 6,
              fontSize: 12,
              fontWeight: 500,
              color: "var(--muted)",
            }}
          >
            {colophonOpen ? (
              <ChevronDown style={{ width: 14, height: 14 }} />
            ) : (
              <ChevronRight style={{ width: 14, height: 14 }} />
            )}
            <span>
              {colophonOpen
                ? tr("收起附注与版记", "Hide footnote & colophon")
                : tr("展开附注与版记（3 项）", "Show footnote & colophon (3)")}
            </span>
          </button>
        </div>

        {colophonOpen && (
          <>
            <div className="od-redheader-field">
              <label className="od-field-label" htmlFor={footnoteId}>
                {tr("附注（如联系人与电话）", "Footnote (Optional)")}
              </label>
              <input
                id={footnoteId}
                type="text"
                className="od-field-input"
                value={meta.footnote ?? ""}
                disabled={disabled}
                onChange={(e) => onChange({ footnote: e.target.value })}
                placeholder={tr(
                  "例如：（联系人：李华 联系电话：6210000）",
                  "Optional contact info"
                )}
              />
            </div>

            <div className="od-redheader-field">
              <label className="od-field-label" htmlFor={ccId}>
                {tr("抄送机关（版记）", "CC Recipients (Colophon)")}
              </label>
              <input
                id={ccId}
                type="text"
                className="od-field-input"
                value={meta.cc ?? ""}
                disabled={disabled}
                onChange={(e) => onChange({ cc: e.target.value })}
                placeholder={tr(
                  "可选，如：市政府办公室、市财政局",
                  "Optional CC list"
                )}
              />
            </div>

            <div className="od-redheader-field">
              <label className="od-field-label" htmlFor={printInfoId}>
                {tr("印发机关与日期（版记）", "Print Info (Colophon)")}
              </label>
              <input
                id={printInfoId}
                type="text"
                className="od-field-input"
                value={meta.printInfo ?? ""}
                disabled={disabled}
                onChange={(e) => onChange({ printInfo: e.target.value })}
                placeholder={tr(
                  "可选，如：清河市档案局办公室 2026年12月22日印发",
                  "Optional issuer & print date"
                )}
              />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
