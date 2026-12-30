import { type JSX, useEffect, useId, useRef, useState } from "react";
import { Building2, CalendarDays, ChevronDown, ChevronRight, X } from "lucide-react";
import { getLayoutPresetDescriptor } from "../formatEngine";
import type {
  OfficialDisclosure,
  OfficialDocMeta,
  OfficialLayoutPreset,
  OfficialUrgency,
} from "../types";

export interface RedHeaderFormProps {
  meta: OfficialDocMeta;
  preset?: OfficialLayoutPreset;
  isEn: boolean;
  disabled?: boolean;
  hasUnitDefaults?: boolean;
  onApplyUnitDefaults?: () => void;
  onClose?: () => void;
  onChange: (patch: Partial<OfficialDocMeta>) => void;
}

const OPTION_STYLE = {
  backgroundColor: "var(--elevated)",
  color: "var(--ink)",
} as const;

const URGENCY_OPTIONS: ReadonlyArray<{
  value: OfficialUrgency;
  zh: string;
  en: string;
}> = [
  { value: "", zh: "普通", en: "Normal" },
  { value: "加急", zh: "加急", en: "Urgent (加急)" },
  { value: "特急", zh: "特急", en: "Express (特急)" },
  { value: "特提", zh: "特提", en: "Top Urgent (特提)" },
  { value: "平急", zh: "平急", en: "Priority (平急)" },
];

const DISCLOSURE_OPTIONS: ReadonlyArray<{
  value: OfficialDisclosure;
  zh: string;
  en: string;
}> = [
  { value: "", zh: "未标注", en: "Unspecified" },
  { value: "主动公开", zh: "主动公开", en: "Proactive (主动公开)" },
  { value: "依申请公开", zh: "依申请公开", en: "On Request (依申请公开)" },
  { value: "不予公开", zh: "不予公开", en: "Restricted (不予公开)" },
];

function formatTodayZh(): string {
  const now = new Date();
  return `${now.getFullYear()}年${now.getMonth() + 1}月${now.getDate()}日`;
}

export function RedHeaderForm({
  meta,
  preset,
  isEn,
  disabled = false,
  hasUnitDefaults = false,
  onApplyUnitDefaults,
  onClose,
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
  const urgencyId = `${idPrefix}-urgency`;
  const disclosureId = `${idPrefix}-disclosure`;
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
              fontSize: 13,
              fontWeight: 500,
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
            <CalendarDays style={{ width: 15, height: 15 }} />
            {tr("填入今日", "Today")}
          </button>
        </div>
      </div>
    </>
  );

  const renderGovernanceFields = () => (
    <>
      <div className="od-redheader-field">
        <label className="od-field-label" htmlFor={urgencyId}>
          {tr("紧急程度", "Urgency Level")}
        </label>
        <select
          id={urgencyId}
          className="od-field-input"
          value={meta.urgency ?? ""}
          disabled={disabled}
          onChange={(e) =>
            onChange({ urgency: e.target.value as OfficialUrgency })
          }
          style={{ color: "var(--ink)" }}
        >
          {URGENCY_OPTIONS.map((opt) => (
            <option
              key={opt.value || "normal"}
              value={opt.value}
              style={OPTION_STYLE}
            >
              {isEn ? opt.en : opt.zh}
            </option>
          ))}
        </select>
      </div>

      <div className="od-redheader-field">
        <label className="od-field-label" htmlFor={disclosureId}>
          {tr("信息公开属性", "Disclosure Attribute")}
        </label>
        <select
          id={disclosureId}
          className="od-field-input"
          value={meta.disclosure ?? ""}
          disabled={disabled}
          onChange={(e) =>
            onChange({ disclosure: e.target.value as OfficialDisclosure })
          }
          style={{ color: "var(--ink)" }}
        >
          {DISCLOSURE_OPTIONS.map((opt) => (
            <option
              key={opt.value || "unspecified"}
              value={opt.value}
              style={OPTION_STYLE}
            >
              {isEn ? opt.en : opt.zh}
            </option>
          ))}
        </select>
      </div>
    </>
  );

  const showHeaderBar = Boolean(
    presetDesc || (hasUnitDefaults && onApplyUnitDefaults) || onClose
  );

  return (
    <div
      className="od-redheader-bar"
      role="region"
      aria-label={tr("红头与版式要素", "Red-header & layout metadata")}
    >
      {showHeaderBar && (
        <div
          className="od-redheader-head"
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 8,
            flexWrap: "wrap",
            maxWidth: 790,
            margin: "0 auto 10px",
          }}
        >
          <span
            className="od-redheader-preset-tag"
            style={{
              display: "inline-flex",
              alignItems: "center",
              padding: "3px 10px",
              borderRadius: 999,
              fontSize: 13,
              fontWeight: 600,
              background: "var(--tint)",
              color: "var(--blue)",
            }}
          >
            {presetDesc
              ? isEn
                ? presetDesc.nameEn
                : presetDesc.nameZh
              : tr("红头与版式要素", "Red-header metadata")}
          </span>

          <div
            className="od-redheader-head-actions"
            style={{ display: "inline-flex", alignItems: "center", gap: 6 }}
          >
            {hasUnitDefaults && onApplyUnitDefaults && (
              <button
                type="button"
                className="od-btn-secondary od-btn-sm"
                disabled={disabled}
                onClick={onApplyUnitDefaults}
              >
                <Building2 style={{ width: 15, height: 15 }} />
                <span>{tr("套用单位默认红头", "Apply unit default")}</span>
              </button>
            )}
            {onClose && (
              <button
                type="button"
                className="od-btn-sm"
                onClick={onClose}
                aria-label={tr("收起", "Close")}
              >
                <X style={{ width: 15, height: 15 }} />
                <span>{tr("收起", "Close")}</span>
              </button>
            )}
          </div>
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
        {renderGovernanceFields()}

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
                gap: 5,
                alignSelf: "flex-start",
                padding: "3px 6px",
                borderRadius: 6,
                fontSize: 13,
                fontWeight: 500,
                color: "var(--muted)",
              }}
            >
              {minutesSecondaryOpen ? (
                <ChevronDown style={{ width: 15, height: 15 }} />
              ) : (
                <ChevronRight style={{ width: 15, height: 15 }} />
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
              gap: 5,
              alignSelf: "flex-start",
              padding: "3px 6px",
              borderRadius: 6,
              fontSize: 13,
              fontWeight: 500,
              color: "var(--muted)",
            }}
          >
            {colophonOpen ? (
              <ChevronDown style={{ width: 15, height: 15 }} />
            ) : (
              <ChevronRight style={{ width: 15, height: 15 }} />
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
