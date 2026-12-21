import React, { useMemo } from "react";
import type { HostContext } from "@uoffice/plugin-sdk";
import {
  ArrowRight,
  CheckCircle2,
  FilePlus2,
  FileText,
  Receipt,
  RotateCcw,
} from "lucide-react";
import { useLedgerI18n, type LedgerMessageKey } from "../i18n";
import { ledgerStore } from "../store";
import type { LedgerBook, LedgerTransaction, ReimburseStatus } from "../types";

export interface ReimburseViewProps {
  ctx: HostContext;
  book: LedgerBook;
  month: string;
  transactions: LedgerTransaction[];
  onSelectTx: (txId: string) => void;
  onGenerateNote: () => void;
}

interface ColumnConfig {
  status: Exclude<ReimburseStatus, "none">;
  titleKey: LedgerMessageKey;
  dotColor: string;
}

const COLUMNS: ColumnConfig[] = [
  { status: "pending", titleKey: "reimburseView.colPending", dotColor: "#B45309" },
  { status: "submitted", titleKey: "reimburseView.colSubmitted", dotColor: "#2563EB" },
  { status: "reimbursed", titleKey: "reimburseView.colReimbursed", dotColor: "#0F766E" },
];

export const ReimburseView: React.FC<ReimburseViewProps> = ({
  ctx,
  book,
  transactions,
  onSelectTx,
  onGenerateNote,
}) => {
  const { t, categoryLabel, formatMoney } = useLedgerI18n(ctx);

  const columnsData = useMemo(() => {
    return COLUMNS.map((col) => {
      const items = transactions
        .filter((tx) => tx.type === "expense" && tx.reimburseStatus === col.status)
        .sort((a, b) => b.date.localeCompare(a.date));
      const total = items.reduce((sum, tx) => sum + tx.amount, 0);
      return { ...col, items, total };
    });
  }, [transactions]);

  const moveStatus = (tx: LedgerTransaction, nextStatus: ReimburseStatus) => {
    if (ledgerStore.updateTransaction(tx.id, { reimburseStatus: nextStatus })) {
      ctx.ui.toast(t("toast.updated"), "success");
    }
  };

  return (
    <div className="p-6 space-y-5 max-w-[1280px] mx-auto">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-body-md font-semibold text-[var(--uo-text-primary)]">
            {t("reimburseView.title")}
          </h3>
          <p className="text-label-sm text-[var(--uo-text-muted)] mt-0.5">
            {t("reimburseView.subtitle")}
          </p>
        </div>

        <button
          type="button"
          onClick={onGenerateNote}
          className="h-8 px-3 rounded-sm bg-[var(--uo-accent)] text-white text-label-sm font-medium inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity whitespace-nowrap shrink-0"
        >
          <FilePlus2 className="w-3.5 h-3.5 shrink-0" />
          <span>{t("action.generateReimburseNote")}</span>
        </button>
      </div>

      {/* 3-Column Linear-Style Kanban */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 items-start">
        {columnsData.map((col) => (
          <div
            key={col.status}
            className="rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] p-3.5 flex flex-col gap-2.5"
          >
            {/* Column Header */}
            <div className="px-1 flex items-center justify-between gap-2 text-label-sm">
              <span className="inline-flex items-center gap-2 font-semibold text-[var(--uo-text-primary)] min-w-0 truncate">
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: col.dotColor }}
                />
                <span className="truncate">
                  {t(col.titleKey)} ({col.items.length})
                </span>
              </span>
              <span className="font-semibold tabular-nums text-[var(--uo-text-secondary)] whitespace-nowrap shrink-0">
                {formatMoney(col.total, book.currency)}
              </span>
            </div>

            {/* Cards */}
            {col.items.length === 0 ? (
              <div className="py-10 text-center text-label-sm text-[var(--uo-text-muted)] rounded-lg border border-dashed border-[var(--uo-border)]">
                {t("reimburseView.emptyCol")}
              </div>
            ) : (
              <div className="flex flex-col gap-2">
                {col.items.map((tx) => (
                  <div
                    key={tx.id}
                    onClick={() => onSelectTx(tx.id)}
                    className="p-3 rounded-lg border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] hover:border-[var(--uo-accent)]/50 cursor-pointer space-y-2 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="text-body-sm font-medium text-[var(--uo-text-primary)] leading-snug">
                        {tx.title}
                      </span>
                      <span className="text-body-sm font-semibold tabular-nums text-[var(--uo-text-primary)] whitespace-nowrap shrink-0">
                        {formatMoney(tx.amount, book.currency)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px] text-[var(--uo-text-muted)] tabular-nums">
                      <span>
                        {tx.date} · {categoryLabel(tx.category)}
                      </span>
                      {tx.receipt && (
                        <span className="inline-flex items-center gap-0.5 text-[var(--uo-text-secondary)]">
                          <Receipt className="w-3 h-3" />
                          <span>{t("tx.hasReceipt")}</span>
                        </span>
                      )}
                    </div>

                    {tx.noteRef && (
                      <div className="px-2 py-1 rounded-xs bg-[var(--uo-bg-muted)] text-[11px] text-[var(--uo-text-secondary)] flex items-center gap-1.5 truncate">
                        <FileText className="w-3 h-3 shrink-0" />
                        <span className="truncate">{tx.noteRef.title}</span>
                      </div>
                    )}

                    {/* Action Row */}
                    <div
                      onClick={(e) => e.stopPropagation()}
                      className="pt-1 flex items-center justify-between gap-2"
                    >
                      {col.status === "pending" && (
                        <button
                          type="button"
                          onClick={() => moveStatus(tx, "submitted")}
                          className="ml-auto h-6.5 px-2.5 py-0.5 rounded-xs bg-[var(--uo-accent)]/10 text-[var(--uo-accent)] hover:bg-[var(--uo-accent)]/18 text-[11px] font-medium inline-flex items-center gap-1 transition-colors whitespace-nowrap"
                        >
                          <span>{t("reimburseView.actionSubmit")}</span>
                          <ArrowRight className="w-3 h-3" />
                        </button>
                      )}

                      {col.status === "submitted" && (
                        <>
                          <button
                            type="button"
                            onClick={() => moveStatus(tx, "pending")}
                            className="h-6.5 px-2 py-0.5 rounded-xs text-[11px] text-[var(--uo-text-muted)] hover:text-[var(--uo-text-primary)] inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <RotateCcw className="w-3 h-3" />
                            <span>{t("reimburseView.actionRevert")}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => moveStatus(tx, "reimbursed")}
                            className="h-6.5 px-2.5 py-0.5 rounded-xs bg-[#0F766E]/10 text-[#0F766E] dark:bg-[#34D399]/15 dark:text-[#34D399] hover:opacity-85 text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap"
                          >
                            <span>{t("reimburseView.actionSettle")}</span>
                            <ArrowRight className="w-3 h-3" />
                          </button>
                        </>
                      )}

                      {col.status === "reimbursed" && (
                        <>
                          <span className="inline-flex items-center gap-1 text-[11px] text-[#0F766E] dark:text-[#34D399] font-medium">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>{t("reimburseView.settledTag")}</span>
                          </span>
                          <button
                            type="button"
                            onClick={() => moveStatus(tx, "pending")}
                            className="h-6 px-1.5 rounded-xs text-[11px] text-[var(--uo-text-muted)] hover:text-[var(--uo-text-primary)]"
                            title={t("reimburseView.actionRevert")}
                          >
                            <RotateCcw className="w-3 h-3" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
};
