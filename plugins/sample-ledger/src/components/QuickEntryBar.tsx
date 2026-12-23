import React, { useEffect, useMemo, useRef, useState } from "react";
import type { HostContext } from "@uoffice/plugin-sdk";
import { Camera, Check, Loader2, Sparkles, Trash2, Wand2, X } from "lucide-react";
import { useLedgerI18n } from "../i18n";
import { parseQuickEntryText } from "../parser";
import {
  extractErrorMessage,
  parseNaturalTextWithAi,
  type AiParsedTransactionDraft,
} from "../receiptAi";
import { ledgerStore } from "../store";
import { getCategoryColor, getTodayIso } from "../templates";
import type { LedgerBook, LedgerReceipt, LedgerTransaction } from "../types";
import { ReimburseBadge } from "./LedgerPrimitives";

export interface QuickEntryBarProps {
  ctx: HostContext;
  book: LedgerBook;
  activeMonth: string;
  inputRef?: React.RefObject<HTMLInputElement | null>;
  onOpenBatchReceipt: (initialReceipts?: LedgerReceipt[]) => void;
  onAdded?: (tx: LedgerTransaction) => void;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.onerror = () => reject(new Error("read failed"));
    reader.readAsDataURL(file);
  });
}

function looksMultiItemOrComplex(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  // Contains Chinese numerals or multiple clause separators with multiple numbers
  const numberGroups = trimmed.match(/\d+(?:\.\d{1,2})?/g) ?? [];
  if (numberGroups.length >= 2 && /[，,、；;。\n]|还有|另外|以及|和/.test(trimmed)) {
    return true;
  }
  if (/[一二三四五六七八九十百千万两]+(?:元|块|毛|角)/.test(trimmed)) {
    return true;
  }
  return false;
}

export const QuickEntryBar: React.FC<QuickEntryBarProps> = ({
  ctx,
  book,
  activeMonth,
  inputRef,
  onOpenBatchReceipt,
  onAdded,
}) => {
  const { t, categoryLabel, reimburseLabel, formatMonth, formatMoney } = useLedgerI18n(ctx);
  const [text, setText] = useState("");
  const [aiLoading, setAiLoading] = useState(false);
  const [aiDrafts, setAiDrafts] = useState<AiParsedTransactionDraft[]>([]);
  const [dragOver, setDragOver] = useState(false);

  const boxRef = useRef<HTMLDivElement | null>(null);

  const defaultDate = useMemo(() => {
    const today = getTodayIso();
    return today.startsWith(activeMonth) ? today : `${activeMonth}-01`;
  }, [activeMonth]);

  const parsed = useMemo(
    () => parseQuickEntryText(text, book, defaultDate),
    [text, book, defaultDate]
  );

  const isComplex = useMemo(() => looksMultiItemOrComplex(text), [text]);

  // Reset AI drafts if user clears text or switches book
  useEffect(() => {
    setAiDrafts([]);
  }, [book.id]);

  // Bridge Tauri 2 native drag-and-drop (host emits `kind`: "enter" | "over" | "drop" | "leave")
  useEffect(() => {
    const disp = ctx.events.on("host:native-file-drag", (payload) => {
      const data = payload as {
        kind?: "enter" | "over" | "drop" | "leave";
        x?: number;
        y?: number;
        paths?: string[];
      } | null;
      if (!data || !boxRef.current) return;
      const rect = boxRef.current.getBoundingClientRect();
      const inside =
        rect.width > 0 &&
        rect.height > 0 &&
        typeof data.x === "number" &&
        typeof data.y === "number" &&
        data.x >= rect.left &&
        data.x <= rect.right &&
        data.y >= rect.top &&
        data.y <= rect.bottom;

      if (data.kind === "leave") {
        setDragOver(false);
        return;
      }
      if (data.kind === "enter" || data.kind === "over") {
        setDragOver(inside);
        return;
      }
      if (data.kind === "drop") {
        setDragOver(false);
        if (!inside || !Array.isArray(data.paths) || data.paths.length === 0) return;
        if (!ctx.files.readDroppedImage) return;

        void Promise.all(
          data.paths.map((p) =>
            ctx.files
              .readDroppedImage!(p)
              .then((img): LedgerReceipt => ({
                name: img.name,
                dataUrl: img.dataUrl,
                mimeType: img.mimeType,
              }))
              .catch(() => null)
          )
        ).then((loaded) => {
          const valid = loaded.filter((x): x is LedgerReceipt => x !== null);
          if (valid.length > 0) {
            onOpenBatchReceipt(valid);
          }
        });
      }
    });
    return () => disp.dispose();
  }, [ctx, book.id, onOpenBatchReceipt]);

  const handleRunAiParse = async () => {
    const raw = text.trim();
    if (!raw || aiLoading) return;
    setAiLoading(true);
    try {
      const items = await parseNaturalTextWithAi(ctx, raw, book, defaultDate);
      if (items.length === 0) {
        ctx.ui.toast(t("quick.aiFailed"), "warning");
      } else {
        setAiDrafts(items);
      }
    } catch (err) {
      ctx.ui.toast(extractErrorMessage(err), "warning");
    } finally {
      setAiLoading(false);
    }
  };

  const handleConfirmAiDrafts = () => {
    const chosen = aiDrafts.filter((d) => d.selected);
    if (chosen.length === 0) return;
    const added = ledgerStore.addTransactions(
      chosen.map((d) => ({
        bookId: book.id,
        title: d.title,
        amount: d.amount,
        category: d.category,
        type: d.type,
        date: d.date,
        source: "AI 快记",
        reimburseStatus:
          book.modules.reimburse && d.type === "expense" ? d.reimburseStatus : "none",
        memo: d.memo,
      }))
    );
    if (added.length > 0) {
      const total = added.reduce((s, x) => s + x.amount, 0);
      const targetMonths = Array.from(new Set(added.map((x) => x.date.slice(0, 7))));
      const crossMonth = targetMonths.some((m) => m !== activeMonth);
      ctx.ui.toast(
        crossMonth
          ? t("toast.aiSyncedMonth", {
              count: added.length,
              book: book.name,
              month: targetMonths.map((m) => formatMonth(m)).join(" / "),
              total: formatMoney(total, book.currency),
            })
          : t("toast.aiSynced", {
              count: added.length,
              book: book.name,
              total: formatMoney(total, book.currency),
            }),
        "success"
      );
      setText("");
      setAiDrafts([]);
      onAdded?.(added[0]);
    }
  };

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!text.trim()) return;

    // If complex multi-item / Chinese numerals OR local regex couldn't find a valid amount -> route directly to real LLM AI parse!
    if (isComplex || !parsed?.valid) {
      void handleRunAiParse();
      return;
    }

    const added = ledgerStore.addTransactions([
      {
        bookId: book.id,
        title: parsed.title,
        amount: parsed.amount,
        category: parsed.category,
        type: parsed.type,
        date: parsed.date,
        source: "智能快记",
        reimburseStatus: book.modules.reimburse ? parsed.reimburseStatus : "none",
      },
    ]);

    if (added.length > 0) {
      const tx = added[0];
      const txMonth = tx.date.slice(0, 7);
      const isCrossMonth = txMonth !== activeMonth;
      ctx.ui.toast(
        isCrossMonth
          ? t(tx.type === "income" ? "toast.addedIncomeMonth" : "toast.addedExpenseMonth", {
              amount: formatMoney(tx.amount, book.currency),
              month: formatMonth(txMonth),
            })
          : t(tx.type === "income" ? "toast.addedIncome" : "toast.addedExpense", {
              amount: formatMoney(tx.amount, book.currency),
            }),
        "success"
      );
      setText("");
      setAiDrafts([]);
      onAdded?.(tx);
    }
  };

  const willRouteToAi = Boolean(text.trim()) && (isComplex || !parsed?.valid);
  const selectedAiDrafts = aiDrafts.filter((d) => d.selected);
  const selectedAiTotal = selectedAiDrafts.reduce((s, d) => s + d.amount, 0);
  const aiCrossMonths = useMemo(() => {
    const months = Array.from(
      new Set(selectedAiDrafts.map((d) => d.date.slice(0, 7)).filter((m) => m !== activeMonth))
    );
    return months;
  }, [selectedAiDrafts, activeMonth]);

  return (
    <div
      ref={boxRef}
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragOver(false);
        const files = Array.from(e.dataTransfer.files ?? []).filter((f) =>
          f.type.startsWith("image/")
        );
        if (files.length === 0) return;
        void Promise.all(
          files.map(async (f): Promise<LedgerReceipt> => ({
            name: f.name,
            dataUrl: await readFileAsDataUrl(f),
            mimeType: f.type,
          }))
        ).then((receipts) => {
          if (receipts.length > 0) onOpenBatchReceipt(receipts);
        });
      }}
      className={`rounded-xl border p-2.5 transition-colors ${
        dragOver
          ? "border-[var(--uo-accent)] bg-[var(--uo-accent)]/8"
          : text.trim() || aiDrafts.length > 0
            ? "border-[var(--uo-accent)]/70 bg-[var(--uo-bg-surface)]"
            : "border-[var(--uo-border)] bg-[var(--uo-bg-subtle)]"
      }`}
    >
      <form onSubmit={handleSubmit} className="flex items-center gap-2 min-w-0">
        <span className="w-7 h-7 rounded-md bg-[var(--uo-accent)]/12 text-[var(--uo-accent)] flex items-center justify-center shrink-0">
          {aiLoading ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Sparkles className="w-3.5 h-3.5" />
          )}
        </span>

        <input
          ref={inputRef}
          type="text"
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
              e.preventDefault();
              void handleRunAiParse();
            }
          }}
          placeholder={
            aiLoading
              ? t("action.aiParsing")
              : dragOver
                ? t("quick.receiptDropHint")
                : book.modules.reimburse
                  ? t("quick.placeholderReimburse")
                  : t("quick.placeholder")
          }
          className="flex-1 min-w-0 bg-transparent text-body-sm text-[var(--uo-text-primary)] placeholder:text-[var(--uo-text-muted)] outline-none"
        />

        {/* Multi-Receipt Batch Scanner Trigger */}
        <button
          type="button"
          onClick={() => onOpenBatchReceipt()}
          title={t("action.batchReceipt")}
          className="h-7 px-2.5 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] hover:border-[var(--uo-accent)]/60 text-label-sm text-[var(--uo-text-secondary)] hover:text-[var(--uo-text-primary)] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
        >
          <Camera className="w-3.5 h-3.5 shrink-0" />
          <span className="hidden sm:inline">{t("quick.receiptBtn")}</span>
        </button>

        {/* Unified Smart Primary Action: Quick Submit OR AI Parse (no duplicate AI Parse button) */}
        <button
          type="submit"
          disabled={!text.trim() || aiLoading}
          title={willRouteToAi ? t("quick.aiMultiHint") : undefined}
          className="h-7 px-3 rounded-sm bg-[var(--uo-accent)] text-white text-label-sm font-medium inline-flex items-center gap-1 hover:opacity-90 disabled:opacity-45 transition-opacity whitespace-nowrap shrink-0"
        >
          {aiLoading ? (
            <>
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>{t("action.aiParsing")}</span>
            </>
          ) : willRouteToAi ? (
            <>
              <Wand2 className="w-3.5 h-3.5 shrink-0" />
              <span>{t("action.aiSmartParse")}</span>
            </>
          ) : (
            <span>{t("quick.submit")}</span>
          )}
        </button>
      </form>

      {/* Live Local Quick-Parse Chips (when simple single-entry and no AI multi-draft panel open) */}
      {parsed && !isComplex && aiDrafts.length === 0 && (
        <div className="mt-2 pt-2 border-t border-[var(--uo-border)] flex flex-wrap items-center gap-1.5 text-[11px]">
          <span className="text-[var(--uo-text-muted)]">{t("quick.previewLabel")}</span>
          <span
            className={`px-2 py-0.5 rounded-xs font-medium tabular-nums ${
              !parsed.valid
                ? "bg-[#B45309]/10 text-[#B45309] dark:text-[#FBBF24]"
                : parsed.type === "income"
                  ? "bg-[#0F766E]/10 text-[#0F766E] dark:text-[#34D399]"
                  : "bg-[var(--uo-bg-muted)] text-[var(--uo-text-primary)]"
            }`}
          >
            {parsed.valid
              ? `${parsed.type === "income" ? "+" : "-"}${formatMoney(parsed.amount, book.currency)}`
              : t("quick.missingAmount")}
          </span>
          <span className="px-2 py-0.5 rounded-xs bg-[var(--uo-accent)]/10 text-[var(--uo-accent)]">
            {categoryLabel(parsed.category)}
          </span>
          <span className="px-2 py-0.5 rounded-xs bg-[var(--uo-bg-muted)] text-[var(--uo-text-secondary)] tabular-nums">
            {parsed.date}
          </span>
          {parsed.date.slice(0, 7) !== activeMonth && (
            <span className="px-2 py-0.5 rounded-xs bg-[var(--uo-accent)]/10 text-[var(--uo-accent)] font-medium whitespace-nowrap">
              {t("quick.crossMonthBadge", { month: formatMonth(parsed.date.slice(0, 7)) })}
            </span>
          )}
          {book.modules.reimburse && parsed.reimburseStatus !== "none" && (
            <ReimburseBadge
              status={parsed.reimburseStatus}
              label={reimburseLabel(parsed.reimburseStatus)}
            />
          )}
          {parsed.valid && (
            <button
              type="button"
              disabled={aiLoading}
              onClick={() => void handleRunAiParse()}
              className="ml-auto inline-flex items-center gap-1 px-1.5 py-0.5 rounded-xs text-[11px] text-[var(--uo-accent)] hover:bg-[var(--uo-accent)]/10 transition-colors whitespace-nowrap shrink-0 disabled:opacity-45"
            >
              <Wand2 className="w-3 h-3 shrink-0" />
              <span>{t("quick.useAiInstead")}</span>
              <span className="hidden md:inline opacity-65">(Ctrl+↵)</span>
            </button>
          )}
        </div>
      )}

      {/* Complex Multi-Entry Hint before running AI */}
      {isComplex && aiDrafts.length === 0 && !aiLoading && (
        <div className="mt-2 pt-2 border-t border-[var(--uo-border)] flex items-center justify-between gap-2 text-[11px] text-[var(--uo-accent)]">
          <span>{t("quick.aiMultiHint")}</span>
        </div>
      )}

      {/* Real AI Parsed Multi-Entry Confirmation List */}
      {aiDrafts.length > 0 && (
        <div className="mt-2.5 pt-2.5 border-t border-[var(--uo-border)] space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span className="font-medium text-[var(--uo-text-primary)] tabular-nums">
                {t("quick.aiPreviewTitle", {
                  count: selectedAiDrafts.length,
                  total: formatMoney(selectedAiTotal, book.currency),
                })}
              </span>
              {aiCrossMonths.length > 0 && (
                <span className="px-2 py-0.5 rounded-xs bg-[var(--uo-accent)]/10 text-[var(--uo-accent)] text-[11px] font-medium whitespace-nowrap">
                  {t("quick.crossMonthBadge", {
                    month: aiCrossMonths.map((m) => formatMonth(m)).join(" / "),
                  })}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setAiDrafts([])}
                className="h-6 px-2 rounded-xs text-[11px] text-[var(--uo-text-muted)] hover:text-[var(--uo-text-primary)] inline-flex items-center gap-1"
              >
                <X className="w-3 h-3" />
                <span>{t("action.cancel")}</span>
              </button>
              <button
                type="button"
                disabled={selectedAiDrafts.length === 0}
                onClick={handleConfirmAiDrafts}
                className="h-6.5 px-3 py-0.5 rounded-sm bg-[var(--uo-accent)] text-white text-[11px] font-medium hover:opacity-90 disabled:opacity-45 whitespace-nowrap"
              >
                {t("quick.aiConfirmAll", { count: selectedAiDrafts.length })}
              </button>
            </div>
          </div>

          <div className="rounded-lg border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] divide-y divide-[var(--uo-border)]">
            {aiDrafts.map((d) => (
              <div
                key={d.tempId}
                className={`px-3 py-2 flex flex-wrap items-center gap-2.5 text-[12px] ${
                  d.selected ? "" : "opacity-50"
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    setAiDrafts((prev) =>
                      prev.map((x) =>
                        x.tempId === d.tempId ? { ...x, selected: !x.selected } : x
                      )
                    )
                  }
                  className={`w-4 h-4 rounded-xs border flex items-center justify-center shrink-0 ${
                    d.selected
                      ? "bg-[var(--uo-accent)] border-[var(--uo-accent)] text-white"
                      : "border-[var(--uo-border)] bg-[var(--uo-bg-surface)]"
                  }`}
                >
                  {d.selected && <Check className="w-3 h-3" />}
                </button>
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: getCategoryColor(d.category) }}
                />
                <span className="flex-1 min-w-[120px] font-medium text-[var(--uo-text-primary)] truncate">
                  {d.title}
                </span>
                <span className="text-[11px] text-[var(--uo-text-secondary)] whitespace-nowrap">
                  {categoryLabel(d.category)}
                </span>
                <input
                  type="date"
                  value={d.date}
                  onChange={(e) => {
                    const nextDate = e.target.value;
                    if (!nextDate) return;
                    setAiDrafts((prev) =>
                      prev.map((x) =>
                        x.tempId === d.tempId ? { ...x, date: nextDate } : x
                      )
                    );
                  }}
                  aria-label={t("drawer.dateLabel")}
                  className="h-6 px-1.5 rounded-xs border border-transparent hover:border-[var(--uo-border)] focus:border-[var(--uo-accent)] bg-transparent text-[11px] font-mono tabular-nums text-[var(--uo-text-muted)] focus:text-[var(--uo-text-primary)] outline-none shrink-0"
                />
                {book.modules.reimburse && d.type === "expense" && (
                  <ReimburseBadge
                    status={d.reimburseStatus}
                    label={reimburseLabel(d.reimburseStatus)}
                  />
                )}
                <span
                  className={`font-semibold tabular-nums whitespace-nowrap ${
                    d.type === "income"
                      ? "text-[#0F766E] dark:text-[#34D399]"
                      : "text-[var(--uo-text-primary)]"
                  }`}
                >
                  {d.type === "income" ? "+" : "-"}
                  {formatMoney(d.amount, book.currency)}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setAiDrafts((prev) => prev.filter((x) => x.tempId !== d.tempId))
                  }
                  aria-label={t("action.delete")}
                  className="w-5 h-5 rounded-xs inline-flex items-center justify-center text-[var(--uo-text-muted)] hover:text-[#DC2626]"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
