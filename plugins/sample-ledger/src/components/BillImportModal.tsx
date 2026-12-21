import React, { useEffect, useMemo, useRef, useState } from "react";
import type { HostContext } from "@uoffice/plugin-sdk";
import { Check, FileSpreadsheet, Upload, X } from "lucide-react";
import {
  parseBillFile,
  type BillImportResult,
  type ImportedBillRow,
} from "../billImport";
import { useLedgerI18n, type LedgerMessageKey } from "../i18n";
import { extractErrorMessage } from "../receiptAi";
import { ledgerStore } from "../store";
import { getCategoryColor } from "../templates";
import type { LedgerBook } from "../types";

export interface BillImportModalProps {
  ctx: HostContext;
  book: LedgerBook;
  open: boolean;
  onClose: () => void;
}

export const BillImportModal: React.FC<BillImportModalProps> = ({
  ctx,
  book,
  open,
  onClose,
}) => {
  const { t, categoryLabel, formatMoney } = useLedgerI18n(ctx);
  const [result, setResult] = useState<BillImportResult | null>(null);
  const [rows, setRows] = useState<ImportedBillRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [markReimburse, setMarkReimburse] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setResult(null);
    setRows([]);
    setError(null);
    setLoading(false);
    setMarkReimburse(false);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  const selectedRows = useMemo(() => rows.filter((r) => r.selected), [rows]);
  const totals = useMemo(() => {
    let expense = 0;
    let income = 0;
    for (const r of selectedRows) {
      if (r.type === "income") income += r.amount;
      else expense += r.amount;
    }
    return { expense, income };
  }, [selectedRows]);

  if (!open) return null;

  const handleFile = async (file: File | undefined) => {
    if (!file) return;
    setLoading(true);
    setError(null);
    try {
      const existing = ledgerStore.getSnapshot().transactions;
      const parsed = await parseBillFile(file, book, existing);
      if (parsed.rows.length === 0) {
        setError(t("toast.csvEmpty"));
        setResult(null);
        setRows([]);
      } else {
        setResult(parsed);
        setRows(parsed.rows);
      }
    } catch (err) {
      setError(extractErrorMessage(err));
      setResult(null);
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  const toggleRow = (tempId: string) => {
    setRows((prev) =>
      prev.map((r) => (r.tempId === tempId ? { ...r, selected: !r.selected } : r))
    );
  };

  const handleSelectAll = () => {
    setRows((prev) => prev.map((r) => ({ ...r, selected: true })));
  };

  const handleSelectNonDup = () => {
    setRows((prev) => prev.map((r) => ({ ...r, selected: !r.duplicate })));
  };

  const handleConfirmImport = () => {
    if (selectedRows.length === 0) return;
    const added = ledgerStore.addTransactions(
      selectedRows.map((r) => ({
        bookId: book.id,
        date: r.date,
        title: r.title,
        category: r.category,
        type: r.type,
        amount: r.amount,
        source: r.source,
        memo: r.memo,
        reimburseStatus:
          book.modules.reimburse && r.type === "expense"
            ? markReimburse
              ? "pending"
              : r.reimburseStatus
            : "none",
      }))
    );
    ctx.ui.toast(t("toast.csvImported", { count: added.length }), "success");
    onClose();
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[780px] max-h-[88vh] rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-elevated)] shadow-2xl flex flex-col overflow-hidden animate-fade-slide"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-[var(--uo-border)] flex items-center justify-between gap-3 shrink-0">
          <div className="min-w-0">
            <h3 className="text-[15px] font-semibold text-[var(--uo-text-primary)]">
              {t("import.title")}
            </h3>
            <p className="text-label-sm text-[var(--uo-text-muted)] mt-0.5">
              {t("import.subtitle")}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("action.close")}
            className="w-7 h-7 rounded-sm inline-flex items-center justify-center text-[var(--uo-text-muted)] hover:text-[var(--uo-text-primary)] hover:bg-[var(--uo-bg-muted)] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 overflow-y-auto p-5 space-y-4">
          <input
            ref={fileInputRef}
            type="file"
            accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              void handleFile(f);
            }}
          />

          {/* Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragOver(true);
            }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              const f = e.dataTransfer.files?.[0];
              void handleFile(f);
            }}
            className={`rounded-xl border border-dashed p-5 text-center transition-colors ${
              dragOver
                ? "border-[var(--uo-accent)] bg-[var(--uo-accent)]/8"
                : "border-[var(--uo-border)] bg-[var(--uo-bg-subtle)]"
            }`}
          >
            <div className="flex flex-col items-center gap-2">
              <div className="w-9 h-9 rounded-lg bg-[var(--uo-accent)]/10 text-[var(--uo-accent)] flex items-center justify-center">
                <FileSpreadsheet className="w-5 h-5" />
              </div>
              <p className="text-label-sm text-[var(--uo-text-secondary)]">
                {result ? result.fileName : t("import.dropHint")}
              </p>
              <button
                type="button"
                disabled={loading}
                onClick={() => fileInputRef.current?.click()}
                className="h-8 px-3.5 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] hover:border-[var(--uo-accent)] text-label-sm font-medium text-[var(--uo-text-primary)] inline-flex items-center gap-1.5 transition-colors"
              >
                <Upload className="w-3.5 h-3.5 text-[var(--uo-accent)]" />
                <span>{t("import.pickBtn")}</span>
              </button>
            </div>
          </div>

          {error && (
            <div className="p-3 rounded-lg border border-[#DC2626]/30 bg-[#DC2626]/8 text-label-sm text-[#DC2626] dark:text-[#F87171]">
              {error}
            </div>
          )}

          {/* Parsed Preview */}
          {result && rows.length > 0 && (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-label-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="px-2 py-0.5 rounded-xs bg-[var(--uo-accent)]/12 text-[var(--uo-accent)] font-medium text-[11px] whitespace-nowrap">
                    {t(`import.format.${result.format}` as LedgerMessageKey)}
                  </span>
                  <span className="text-[var(--uo-text-secondary)] tabular-nums">
                    {t("import.summary", {
                      total: rows.length,
                      selected: selectedRows.length,
                      skipped: result.skippedNeutral,
                    })}
                  </span>
                </div>

                <div className="flex items-center gap-2 text-[11px]">
                  <button
                    type="button"
                    onClick={handleSelectAll}
                    className="text-[var(--uo-accent)] hover:underline"
                  >
                    {t("import.selectAll")}
                  </button>
                  {result.duplicateCount > 0 && (
                    <>
                      <span className="text-[var(--uo-text-muted)]">·</span>
                      <button
                        type="button"
                        onClick={handleSelectNonDup}
                        className="text-[var(--uo-accent)] hover:underline"
                      >
                        {t("import.selectNonDup")}
                      </button>
                    </>
                  )}
                </div>
              </div>

              {book.modules.reimburse && (
                <label className="inline-flex items-center gap-2 text-label-sm text-[var(--uo-text-secondary)] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={markReimburse}
                    onChange={(e) => setMarkReimburse(e.target.checked)}
                    className="accent-[var(--uo-accent)]"
                  />
                  <span>{t("import.markPendingReimburse")}</span>
                </label>
              )}

              <div className="rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] max-h-[300px] overflow-y-auto divide-y divide-[var(--uo-border)]">
                {rows.map((r) => (
                  <div
                    key={r.tempId}
                    onClick={() => toggleRow(r.tempId)}
                    className={`px-3.5 py-2 flex items-center gap-3 cursor-pointer text-label-sm transition-colors ${
                      r.selected
                        ? "hover:bg-[var(--uo-bg-subtle)]"
                        : "opacity-50 hover:opacity-75"
                    }`}
                  >
                    <span
                      className={`w-4 h-4 rounded-xs border flex items-center justify-center shrink-0 ${
                        r.selected
                          ? "bg-[var(--uo-accent)] border-[var(--uo-accent)] text-white"
                          : "border-[var(--uo-border)] bg-[var(--uo-bg-surface)]"
                      }`}
                    >
                      {r.selected && <Check className="w-3 h-3" />}
                    </span>
                    <span className="font-mono text-[11px] tabular-nums text-[var(--uo-text-muted)] whitespace-nowrap shrink-0">
                      {r.date}
                    </span>
                    <div className="flex-1 min-w-0 flex items-center gap-2">
                      <span className="truncate font-medium text-[var(--uo-text-primary)]">
                        {r.title}
                      </span>
                      {r.duplicate && (
                        <span className="px-1.5 py-0.5 rounded-xs text-[10px] bg-[#B45309]/12 text-[#B45309] dark:text-[#FBBF24] whitespace-nowrap shrink-0">
                          {t("import.duplicateBadge")}
                        </span>
                      )}
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-[11px] text-[var(--uo-text-secondary)] whitespace-nowrap shrink-0">
                      <span
                        className="w-2 h-2 rounded-full"
                        style={{ backgroundColor: getCategoryColor(r.category) }}
                      />
                      <span>{categoryLabel(r.category)}</span>
                    </span>
                    <span
                      className={`font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                        r.type === "income"
                          ? "text-[#0F766E] dark:text-[#34D399]"
                          : "text-[var(--uo-text-primary)]"
                      }`}
                    >
                      {r.type === "income" ? "+" : "-"}
                      {formatMoney(r.amount, book.currency)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="text-[12px] tabular-nums text-[var(--uo-text-secondary)]">
            {selectedRows.length > 0 && (
              <>
                {t("tx.type.expense")} {formatMoney(totals.expense, book.currency)} ·{" "}
                <span className="text-[#0F766E] dark:text-[#34D399]">
                  {t("tx.type.income")} +{formatMoney(totals.income, book.currency)}
                </span>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3.5 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] text-label-sm text-[var(--uo-text-primary)] hover:bg-[var(--uo-bg-muted)] whitespace-nowrap"
            >
              {t("action.cancel")}
            </button>
            <button
              type="button"
              disabled={selectedRows.length === 0}
              onClick={handleConfirmImport}
              className="h-8 px-4 rounded-sm bg-[var(--uo-accent)] text-white text-label-sm font-medium hover:opacity-90 disabled:opacity-45 whitespace-nowrap"
            >
              {t("import.confirmBtn", { count: selectedRows.length })}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
