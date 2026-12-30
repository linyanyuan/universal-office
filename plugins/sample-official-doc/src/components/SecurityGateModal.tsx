import { type JSX, useEffect } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, EyeOff, Lock, ShieldAlert, X } from "lucide-react";
import type {
  PiiHit,
  SecretHit,
  SecurityScanResult,
} from "../security/secretGate";

export interface SecurityGateModalProps {
  open: boolean;
  scanResult: SecurityScanResult | null;
  isEn: boolean;
  isMobile: boolean;
  onCancel: () => void;
  onRedactAndContinue?: () => void;
  onProceedAnyway: () => void;
}

export function SecurityGateModal({
  open,
  scanResult,
  isEn,
  isMobile,
  onCancel,
  onRedactAndContinue,
  onProceedAnyway,
}: SecurityGateModalProps): JSX.Element | null {
  const tr = (zh: string, en: string) => (isEn ? en : zh);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.body.dataset.shortcutRecording === "true") {
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [open, onCancel]);

  if (!open || !scanResult || typeof document === "undefined") {
    return null;
  }

  const hasSecret = scanResult.hasSecret;
  const secretHits: SecretHit[] = Array.isArray(scanResult.secretHits)
    ? scanResult.secretHits
    : [];
  const piiHits: PiiHit[] = Array.isArray(scanResult.piiHits)
    ? scanResult.piiHits
    : [];

  if (!hasSecret && piiHits.length === 0) {
    return null;
  }

  const modalNode = (
    <div
      className={`od-root od-portal-root od-modal-backdrop${isMobile ? " od-is-mobile od-mobile-sheet-backdrop" : ""}`}
      role="dialog"
      aria-modal="true"
      aria-label={tr("发送前安全核查", "Pre-send Security Check")}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onCancel();
        }
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 90,
        background: "rgba(15, 23, 42, 0.44)",
        display: "flex",
        alignItems: isMobile ? "flex-end" : "center",
        justifyContent: "center",
        padding: isMobile ? 0 : 16,
      }}
    >
      <div
        className={isMobile ? "od-mobile-sheet" : "od-security-modal"}
        onClick={(e) => e.stopPropagation()}
        style={{
          width: isMobile ? "100%" : "min(520px, 100%)",
          maxWidth: isMobile ? 560 : 520,
          maxHeight: isMobile ? "84vh" : "min(620px, 86vh)",
          display: "flex",
          flexDirection: "column",
          borderRadius: isMobile ? "20px 20px 0 0" : 14,
          border: "1px solid var(--edge)",
          borderBottom: isMobile ? "none" : "1px solid var(--edge)",
          background: "var(--elevated)",
          color: "var(--ink)",
          boxShadow: "var(--od-shadow)",
          overflow: "hidden",
          paddingBottom: isMobile
            ? "max(14px, env(safe-area-inset-bottom, 0px))"
            : 0,
        }}
      >
        {isMobile && (
          <div
            style={{
              width: 36,
              height: 4,
              borderRadius: 999,
              background: "var(--edge)",
              margin: "10px auto 2px",
              flex: "none",
            }}
          />
        )}

        {/* Header */}
        <div
          style={{
            display: "flex",
            alignItems: "center",
            justifyContent: "space-between",
            gap: 12,
            padding: "14px 18px",
            borderBottom: "1px solid var(--edge)",
            flex: "none",
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
            {hasSecret ? (
              <ShieldAlert
                size={16}
                style={{ color: "var(--od-err)", flex: "none" }}
              />
            ) : (
              <EyeOff
                size={16}
                style={{ color: "var(--od-warn)", flex: "none" }}
              />
            )}
            <h2
              style={{
                margin: 0,
                fontSize: 15,
                fontWeight: 600,
                color: "var(--ink)",
                lineHeight: 1.35,
              }}
            >
              {hasSecret
                ? tr("发送前安全核查", "Pre-send Security Check")
                : tr("发送前隐私核查", "Pre-send Privacy Check")}
            </h2>
          </div>

          <button
            type="button"
            aria-label={tr("关闭", "Close")}
            onClick={onCancel}
            style={{
              minWidth: 32,
              minHeight: 32,
              padding: 4,
              borderRadius: 8,
              color: "var(--muted)",
            }}
          >
            <X size={16} />
          </button>
        </div>

        {/* Body */}
        <div
          style={{
            flex: 1,
            minHeight: 0,
            overflowY: "auto",
            padding: "16px 18px",
            display: "flex",
            flexDirection: "column",
            gap: 14,
          }}
        >
          {hasSecret ? (
            <>
              <div
                style={{
                  padding: "12px 14px",
                  borderRadius: 10,
                  border: "1px solid color-mix(in srgb, var(--od-err) 30%, var(--edge))",
                  background: "var(--od-err-bg)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                <div
                  style={{
                    fontSize: 14,
                    fontWeight: 600,
                    color: "var(--od-err)",
                    lineHeight: 1.45,
                  }}
                >
                  {tr(
                    "已阻止对外发送：正文或版头包含疑似涉密标识",
                    "External send blocked: potential classified or internal marking detected"
                  )}
                </div>
                <div
                  style={{
                    fontSize: 13,
                    color: "var(--ink)",
                    lineHeight: 1.55,
                  }}
                >
                  {tr(
                    "为防止敏感公文流向外部云端模型，默认拦截本次 AI 请求。本地一键排版、本地规则校对与 Word 导出完全离线运行，不受影响。",
                    "This AI request is paused by default to prevent sensitive markings from leaving your device. Local formatting, local proofreading, and Word export remain fully offline."
                  )}
                </div>
              </div>

              {secretHits.length > 0 && (
                <div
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
                    }}
                  >
                    {tr(
                      `检出位置（共 ${secretHits.length} 处）`,
                      `Detected markings (${secretHits.length})`
                    )}
                  </div>

                  <div
                    style={{
                      borderRadius: 10,
                      border: "1px solid var(--edge)",
                      background: "var(--paper)",
                      overflow: "hidden",
                    }}
                  >
                    {secretHits.map((hit, idx) => (
                      <div
                        key={`${hit.location}-${hit.match}-${idx}`}
                        style={{
                          display: "flex",
                          alignItems: "center",
                          justifyContent: "space-between",
                          gap: 12,
                          padding: "10px 12px",
                          borderBottom:
                            idx < secretHits.length - 1
                              ? "1px solid var(--edge)"
                              : "none",
                        }}
                      >
                        <div
                          style={{
                            display: "flex",
                            alignItems: "center",
                            gap: 8,
                            minWidth: 0,
                            fontSize: 13,
                            color: "var(--muted)",
                          }}
                        >
                          <Lock
                            size={16}
                            style={{ color: "var(--od-err)", flex: "none" }}
                          />
                          <span>
                            {hit.location}
                            {hit.kind ? ` · ${hit.kind}` : ""}
                          </span>
                        </div>
                        <span
                          style={{
                            fontSize: 14,
                            fontWeight: 600,
                            color: "var(--od-err)",
                            wordBreak: "break-all",
                            textAlign: "right",
                          }}
                        >
                          {hit.match}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : (
            <>
              <div
                style={{
                  padding: "12px 14px",
                  borderRadius: 10,
                  border: "1px solid color-mix(in srgb, var(--od-warn) 32%, var(--edge))",
                  background: "var(--od-warn-bg)",
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                }}
              >
                <div
                  style={{
                    fontSize: 14,
                    fontWeight: 600,
                    color: "var(--od-warn)",
                    lineHeight: 1.45,
                  }}
                >
                  {tr(
                    `检测到 ${piiHits.length} 处个人敏感信息`,
                    `Detected ${piiHits.length} personal sensitive item(s)`
                  )}
                </div>
                <div
                  style={{
                    fontSize: 13,
                    color: "var(--ink)",
                    lineHeight: 1.55,
                  }}
                >
                  {tr(
                    "建议先对手机号、身份证号、证件/病历号进行掩码脱敏后再发送至 AI；本地正文不会被篡改。",
                    "We recommend masking phone numbers, ID numbers, and medical record numbers before sending to AI. Your local draft stays untouched."
                  )}
                </div>
              </div>

              <div
                style={{
                  borderRadius: 10,
                  border: "1px solid var(--edge)",
                  background: "var(--paper)",
                  overflow: "hidden",
                }}
              >
                {piiHits.map((hit, idx) => (
                  <div
                    key={hit.id || `${hit.raw}-${hit.masked}-${idx}`}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      justifyContent: "space-between",
                      flexWrap: "wrap",
                      gap: 8,
                      padding: "10px 12px",
                      borderBottom:
                        idx < piiHits.length - 1
                          ? "1px solid var(--edge)"
                          : "none",
                      fontSize: 13,
                    }}
                  >
                    <div
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 8,
                        minWidth: 0,
                      }}
                    >
                      {hit.label && (
                        <span style={{ color: "var(--muted)", flex: "none" }}>
                          {hit.label}
                        </span>
                      )}
                      <span
                        style={{
                          color: "var(--od-err)",
                          textDecoration: "line-through",
                          wordBreak: "break-all",
                        }}
                      >
                        {hit.raw}
                      </span>
                    </div>
                    <div
                      style={{
                        display: "inline-flex",
                        alignItems: "center",
                        gap: 6,
                        color: "var(--od-success)",
                        fontWeight: 500,
                        wordBreak: "break-all",
                      }}
                    >
                      <ArrowRight
                        size={14}
                        style={{
                          width: 14,
                          height: 14,
                          color: "var(--faint)",
                        }}
                      />
                      <span>{hit.masked}</span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          )}
        </div>

        {/* Footer Actions */}
        <div
          style={{
            padding: "14px 18px",
            borderTop: "1px solid var(--edge)",
            background: "var(--gray)",
            display: "flex",
            flexDirection: "column",
            gap: 10,
            flex: "none",
          }}
        >
          {hasSecret ? (
            <>
              <button
                type="button"
                className="od-action"
                onClick={onCancel}
                style={{
                  width: "100%",
                  minHeight: 38,
                  fontSize: 14,
                }}
              >
                {tr("返回编辑", "Back to Edit")}
              </button>
              <button
                type="button"
                onClick={onProceedAnyway}
                style={{
                  width: "100%",
                  minHeight: 34,
                  fontSize: 13,
                  color: "var(--muted)",
                  whiteSpace: "normal",
                  lineHeight: 1.4,
                  padding: "6px 10px",
                }}
              >
                {tr(
                  "确认使用本机离线模型或非涉密，继续发送",
                  "Confirm local offline model or non-classified and proceed"
                )}
              </button>
            </>
          ) : (
            <>
              <div
                style={{
                  display: "flex",
                  flexDirection: isMobile ? "column" : "row",
                  gap: 8,
                }}
              >
                {onRedactAndContinue && (
                  <button
                    type="button"
                    className="od-action"
                    onClick={onRedactAndContinue}
                    style={{
                      flex: 1,
                      minHeight: 38,
                      fontSize: 14,
                    }}
                  >
                    {tr("脱敏后继续", "Redact & Continue")}
                  </button>
                )}
                <button
                  type="button"
                  className={onRedactAndContinue ? "od-btn-secondary" : "od-action"}
                  onClick={onCancel}
                  style={{
                    flex: onRedactAndContinue ? undefined : 1,
                    minHeight: 38,
                    padding: "6px 16px",
                    fontSize: 14,
                  }}
                >
                  {tr("返回编辑", "Back to Edit")}
                </button>
              </div>
              <button
                type="button"
                onClick={onProceedAnyway}
                style={{
                  alignSelf: "center",
                  minHeight: 30,
                  fontSize: 13,
                  color: "var(--muted)",
                  padding: "4px 10px",
                }}
              >
                {tr("不脱敏直接继续", "Proceed without redacting")}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(modalNode, document.body);
}
