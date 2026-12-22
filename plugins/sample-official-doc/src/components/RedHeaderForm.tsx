import { type JSX, useId } from "react";
import { CalendarDays } from "lucide-react";
import type { OfficialDocMeta } from "../types";

export interface RedHeaderFormProps {
  meta: OfficialDocMeta;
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

  return (
    <div
      className="od-redheader-bar"
      role="region"
      aria-label={tr("红头与版式要素", "Red-header & layout metadata")}
    >
      <div className="od-redheader-grid">
        <div className="od-redheader-field od-redheader-field-full">
          <label className="od-field-label" htmlFor={headerId}>
            {tr("发文机关标志", "Issuing Authority Banner")}
          </label>
          <input
            id={headerId}
            type="text"
            className="od-field-input"
            value={meta.header}
            disabled={disabled}
            onChange={(e) => onChange({ header: e.target.value })}
            placeholder={tr("例如：清河市档案局文件", "e.g. Municipal Archives Office")}
          />
        </div>

        <div className="od-redheader-field">
          <label className="od-field-label" htmlFor={docNoId}>
            {tr("发文字号 / 期号", "Document / Issue Number")}
          </label>
          <input
            id={docNoId}
            type="text"
            className="od-field-input"
            value={meta.docNo}
            disabled={disabled}
            onChange={(e) => onChange({ docNo: e.target.value })}
            placeholder={tr("万办发〔2026〕18号 / 第12期", "e.g. Office〔2026〕No.18")}
          />
        </div>

        <div className="od-redheader-field">
          <label className="od-field-label" htmlFor={issuerId}>
            {tr("签发人（上行文请示/报告）", "Issuer (Upward docs)")}
          </label>
          <input
            id={issuerId}
            type="text"
            className="od-field-input"
            value={meta.issuer ?? ""}
            disabled={disabled}
            onChange={(e) => onChange({ issuer: e.target.value })}
            placeholder={tr("可选，如：张明", "Optional, e.g. Zhang Ming")}
          />
        </div>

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
            placeholder={tr("例如：各有关单位：", "e.g. To all relevant departments:")}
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
              title={tr("填入今天日期（GB/T 9704 格式）", "Insert today's date (GB/T 9704 format)")}
            >
              <CalendarDays />
              {tr("填入今日", "Today")}
            </button>
          </div>
        </div>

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
            placeholder={tr("例如：（联系人：李华 联系电话：6210000）", "Optional contact info")}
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
            placeholder={tr("可选，如：市政府办公室、市财政局", "Optional CC list")}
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
            placeholder={tr("可选，如：清河市档案局办公室 2026年12月22日印发", "Optional issuer & print date")}
          />
        </div>
      </div>
    </div>
  );
}
