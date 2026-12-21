import React, { useEffect, useMemo, useRef, useState } from "react";
import type { HostContext } from "@uoffice/plugin-sdk";
import {
  Check,
  Download,
  FileText,
  Receipt,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { useLedgerI18n } from "../i18n";
import { exportTransactionsCsv, parseCsvTransactions } from "../parser";
import { ledgerStore } from "../store";
import {
  getCategoryColor,
  getIsoWeekdayIndex,
  parseIsoDateParts,
} from "../templates";
import type { LedgerBook, LedgerTransaction, ReimburseStatus } from "../types";
import { LedgerSelect, ReimburseBadge } from "./LedgerPrimitives";
import { QuickEntryBar } from "./QuickEntryBar";

const ALL_VALUE = "__all__";
const WEEKDAYS_ZH = ["日", "一", "二", "三", "四", "五", "六"] as const;
const WEEKDAYS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"] as const;
const MONTHS_EN = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

function formatGroupDate(iso: string, locale: string): string {
  const parts = parseIsoDateParts(iso);
  if (!parts) return iso;
  const dow = getIsoWeekdayIndex(iso);
  if (locale === "en-US") {
    return `${MONTHS_EN[parts.m - 1]} ${parts.d} · ${WEEKDAYS_EN[dow]}`;
  }
  return `${parts.m}月${parts.d}日 周${WEEKDAYS_ZH[dow]}`;
}

export interface TransactionsViewProps {
  ctx: HostContext;
  book: LedgerBook;
  month: string;
  transactions: LedgerTransaction[];
  selectedTxId: string | null;
  categoryFilter: string;
  onCategoryFilterChange: (cat: string) => void;
  searchInputRef?: React.RefObject<HTMLInputElement | null>;
  quickInputRef?: React.RefObject<HTMLInputElement | null>;
  onSelectTx: (txId: string | null) => void;
  onOpenAddModal: () => void;
}

export const TransactionsView: React.FC<TransactionsViewProps> = ({
  ctx,
  book,
  month,
  transactions,
  selectedTxId,
  categoryFilter,
  onCategoryFilterChange,
  searchInputRef,
  quickInputRef,
  onSelectTx,
}) => {
  const { locale, t, categoryLabel, sourceLabel, reimburseLabel, formatMoney } =
    useLedgerI18n(ctx);

  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<string>(ALL_VALUE);
  const [reimburseFilter, setReimburseFilter] = useState<string>(ALL_VALUE);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const csvInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [book.id, month]);

  const categoryOptions = useMemo(() => {
    const allCats = Array.from(
      new Set([...book.categories.expense, ...book.categories.income])
    );
    return [
      { value: ALL_VALUE, label: t("tx.allCategories") },
      ...allCats.map((cat) => ({
        value: cat,
        label: categoryLabel(cat),
        dotColor: getCategoryColor(cat),
      })),
    ];
  }, [book.categories, locale]);

  const typeOptions = useMemo(
    () => [
      { value: ALL_VALUE, label: t("tx.allTypes") },
      { value: "expense", label: t("tx.type.expense") },
      { value: "income", label: t("tx.type.income") },
    ],
    [locale]
  );

  const reimburseOptions = useMemo(
    () => [
      { value: ALL_VALUE, label: t("tx.allReimburse") },
      { value: "pending", label: t("reimburse.pending") },
      { value: "submitted", label: t("reimburse.submitted") },
      { value: "reimbursed", label: t("reimburse.reimbursed") },
      { value: "none", label: t("reimburse.none") },
    ],
    [locale]
  );

  const filtered = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (typeFilter !== ALL_VALUE && tx.type !== typeFilter) return false;
      if (categoryFilter !== ALL_VALUE && tx.category !== categoryFilter) return false;
      if (
        book.modules.reimburse &&
        reimburseFilter !== ALL_VALUE &&
        tx.reimburseStatus !== reimburseFilter
      ) {
        return false;
      }
      if (!q) return true;
      return (
        tx.title.toLowerCase().includes(q) ||
        tx.category.toLowerCase().includes(q) ||
        categoryLabel(tx.category).toLowerCase().includes(q) ||
        (tx.memo?.toLowerCase().includes(q) ?? false) ||
        tx.date.includes(q)
      );
    });
  }, [transactions, searchQuery, typeFilter, categoryFilter, reimburseFilter, book.modules.reimburse, locale]);

  const grouped = useMemo(() => {
    const map = new Map<
      string,
      { date: string; items: LedgerTransaction[]; expense: number; income: number }
    >();
    for (const tx of filtered) {
      let grp = map.get(tx.date);
      if (!grp) {
        grp = { date: tx.date, items: [], expense: 0, income: 0 };
        map.set(tx.date, grp);
      }
      grp.items.push(tx);
      if (tx.type === "income") grp.income += tx.amount;
      else grp.expense += tx.amount;
    }
    return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
  }, [filtered]);

  const selectedSummary = useMemo(() => {
    let net = 0;
    for (const tx of filtered) {
      if (selectedIds.has(tx.id)) {
        net += tx.type === "income" ? tx.amount : -tx.amount;
      }
    }
    return { count: selectedIds.size, net };
  }, [filtered, selectedIds]);

  const toggleRowCheck = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleBatchReimburse = (status: ReimburseStatus) => {
    const ids = Array.from(selectedIds);
    const updated = ledgerStore.batchUpdateReimburseStatus(ids, status);
    if (updated > 0) {
      ctx.ui.toast(t("toast.batchUpdated", { count: updated }), "success");
      setSelectedIds(new Set());
    }
  };

  const handleBatchDelete = async () => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    const ok = await ctx.ui.confirm({
      title: t("tx.batchDelete"),
      description: `${t("tx.selectedSummary", {
        count: ids.length,
        amount: formatMoney(Math.abs(selectedSummary.net), book.currency),
      })}`,
      destructive: true,
    });
    if (!ok) return;
    const removed = ledgerStore.deleteTransactions(ids);
    if (removed > 0) {
      if (selectedTxId && selectedIds.has(selectedTxId)) onSelectTx(null);
      ctx.ui.toast(t("toast.batchDeleted", { count: removed }), "info");
      setSelectedIds(new Set());
    }
  };

  const handleExportCsv = async () => {
    if (filtered.length === 0) {
      ctx.ui.toast(t("tx.empty"), "warning");
      return;
    }
    const csv = exportTransactionsCsv(filtered, book.modules.reimburse);
    const filename = `${book.name}-${month}.csv`;
    const bytes = new TextEncoder().encode(csv);

    try {
      const saved = await ctx.files.saveFileAs({
        defaultName: filename,
        data: bytes,
      });
      if (saved) {
        ctx.ui.toast(t("toast.csvExported", { count: filtered.length }), "success");
        return;
      }
    } catch {
      // Fallback to browser download below
    }

    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    ctx.ui.toast(t("toast.csvExported", { count: filtered.length }), "success");
  };

  const handleImportCsvFile = async (file: File | undefined) => {
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = parseCsvTransactions(text, book);
      if (parsed.length === 0) {
        ctx.ui.toast(t("toast.csvEmpty"), "warning");
        return;
      }
      const added = ledgerStore.addTransactions(
        parsed.map((item) => ({ ...item, bookId: book.id }))
      );
      ctx.ui.toast(t("toast.csvImported", { count: added.length }), "success");
    } catch {
      ctx.ui.toast(t("toast.csvEmpty"), "warning");
    }
  };

  return (
    <div className="p-6 space-y-4 max-w-[1280px] mx-auto">
      {/* Smart One-Line Quick Entry + Receipt OCR */}
      <QuickEntryBar
        ctx={ctx}
        book={book}
        activeMonth={month}
        inputRef={quickInputRef}
      />

      {/* Filter & CSV Utility Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--uo-text-muted)] pointer-events-none" />
            <input
              ref={searchInputRef}
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t("tx.searchPlaceholder")}
              className="h-8 pl-8 pr-7 w-48 sm:w-56 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] focus:border-[var(--uo-accent)] outline-none text-label-sm text-[var(--uo-text-primary)] placeholder:text-[var(--uo-text-muted)]"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                aria-label={t("action.close")}
                className="w-5 h-5 absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full inline-flex items-center justify-center text-[var(--uo-text-muted)] hover:text-[var(--uo-text-primary)]"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>

          <LedgerSelect
            compact
            value={typeFilter}
            options={typeOptions}
            onChange={setTypeFilter}
            ariaLabel={t("tx.allTypes")}
          />

          <LedgerSelect
            compact
            value={categoryFilter}
            options={categoryOptions}
            onChange={onCategoryFilterChange}
            ariaLabel={t("tx.allCategories")}
          />

          {book.modules.reimburse && (
            <LedgerSelect
              compact
              value={reimburseFilter}
              options={reimburseOptions}
              onChange={setReimburseFilter}
              ariaLabel={t("tx.allReimburse")}
            />
          )}
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[11px] text-[var(--uo-text-muted)] tabular-nums whitespace-nowrap">
            {t("tx.countHint", { count: filtered.length })}
          </span>

          <input
            ref={csvInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              void handleImportCsvFile(f);
            }}
          />

          <button
            type="button"
            onClick={() => csvInputRef.current?.click()}
            className="h-8 px-2.5 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] hover:border-[var(--uo-accent)]/60 text-label-sm text-[var(--uo-text-secondary)] hover:text-[var(--uo-text-primary)] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>{t("action.importCsv")}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExportCsv()}
            className="h-8 px-2.5 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] hover:border-[var(--uo-accent)]/60 text-label-sm text-[var(--uo-text-secondary)] hover:text-[var(--uo-text-primary)] inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{t("action.exportCsv")}</span>
          </button>
        </div>
      </div>

      {/* Multi-Select Batch Strip */}
      {selectedIds.size > 0 && (
        <div className="px-3.5 py-2 rounded-lg border border-[var(--uo-accent)]/40 bg-[var(--uo-accent)]/8 flex flex-wrap items-center justify-between gap-2 text-label-sm">
          <span className="font-medium text-[var(--uo-text-primary)] tabular-nums">
            {t("tx.selectedSummary", {
              count: selectedSummary.count,
              amount: `${selectedSummary.net >= 0 ? "+" : "-"}${formatMoney(
                Math.abs(selectedSummary.net),
                book.currency
              )}`,
            })}
          </span>
          <div className="flex items-center gap-2 flex-wrap">
            {book.modules.reimburse && (
              <>
                <button
                  type="button"
                  onClick={() => handleBatchReimburse("submitted")}
                  className="h-7 px-2.5 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] text-[var(--uo-text-primary)] hover:border-[var(--uo-accent)] text-[11px] font-medium whitespace-nowrap"
                >
                  {t("tx.batchMarkSubmitted")}
                </button>
                <button
                  type="button"
                  onClick={() => handleBatchReimburse("reimbursed")}
                  className="h-7 px-2.5 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] text-[#0F766E] dark:text-[#34D399] hover:border-[#0F766E] text-[11px] font-medium whitespace-nowrap"
                >
                  {t("tx.batchMarkReimbursed")}
                </button>
              </>
            )}
            <button
              type="button"
              onClick={() => void handleBatchDelete()}
              className="h-7 px-2.5 rounded-sm border border-[#DC2626]/40 bg-[var(--uo-bg-surface)] text-[#DC2626] dark:text-[#F87171] hover:bg-[#DC2626]/10 text-[11px] font-medium inline-flex items-center gap-1 whitespace-nowrap"
            >
              <Trash2 className="w-3 h-3" />
              <span>{t("tx.batchDelete")}</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set())}
              className="h-7 px-2 rounded-sm text-[11px] text-[var(--uo-text-muted)] hover:text-[var(--uo-text-primary)]"
            >
              {t("action.cancel")}
            </button>
          </div>
        </div>
      )}

      {/* Daily Grouped Hairline Feed */}
      <div className="rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] overflow-hidden">
        {grouped.length === 0 ? (
          <div className="px-6 py-14 text-center text-body-sm text-[var(--uo-text-muted)]">
            {t("tx.empty")}
          </div>
        ) : (
          <div>
            {grouped.map((group) => (
              <div key={group.date}>
                {/* Date Group Header */}
                <div className="px-4 py-2 bg-[var(--uo-bg-subtle)] border-b border-[var(--uo-border)] flex items-center justify-between gap-2 text-[12px]">
                  <span className="font-medium text-[var(--uo-text-secondary)] tabular-nums">
                    {formatGroupDate(group.date, locale)}
                  </span>
                  <div className="flex items-center gap-3 text-[11px] tabular-nums text-[var(--uo-text-muted)] shrink-0">
                    {group.expense > 0 && (
                      <span>
                        {t("tx.dayExpense", {
                          amount: formatMoney(group.expense, book.currency),
                        })}
                      </span>
                    )}
                    {group.income > 0 && (
                      <span className="text-[#0F766E] dark:text-[#34D399]">
                        {t("tx.dayIncome", {
                          amount: formatMoney(group.income, book.currency),
                        })}
                      </span>
                    )}
                  </div>
                </div>

                {/* Group Items */}
                <div className="divide-y divide-[var(--uo-border)]">
                  {group.items.map((tx) => {
                    const checked = selectedIds.has(tx.id);
                    const active = selectedTxId === tx.id;
                    const isAi =
                      tx.source.includes("Agent") ||
                      tx.source.includes("AI") ||
                      tx.source === "票据识别";

                    return (
                      <div
                        key={tx.id}
                        onClick={() => onSelectTx(active ? null : tx.id)}
                        className={`px-4 py-2.5 flex items-center gap-3 cursor-pointer transition-colors ${
                          active
                            ? "bg-[var(--uo-accent)]/8"
                            : "hover:bg-[var(--uo-bg-subtle)]"
                        }`}
                      >
                        {/* Checkbox */}
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            toggleRowCheck(tx.id);
                          }}
                          aria-label="Select row"
                          className={`w-4 h-4 rounded-xs border flex items-center justify-center shrink-0 transition-colors ${
                            checked
                              ? "bg-[var(--uo-accent)] border-[var(--uo-accent)] text-white"
                              : "border-[var(--uo-border)] bg-[var(--uo-bg-surface)] hover:border-[var(--uo-accent)]"
                          }`}
                        >
                          {checked && <Check className="w-3 h-3" />}
                        </button>

                        {/* Category Dot */}
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: getCategoryColor(tx.category) }}
                        />

                        {/* Title + Meta */}
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-body-sm font-medium text-[var(--uo-text-primary)] truncate">
                              {tx.title}
                            </span>
                            {book.modules.reimburse && tx.type === "expense" && (
                              <ReimburseBadge
                                status={tx.reimburseStatus}
                                label={reimburseLabel(tx.reimburseStatus)}
                              />
                            )}
                            {tx.receipt && (
                              <span
                                title={t("tx.hasReceipt")}
                                className="text-[var(--uo-text-muted)] shrink-0"
                              >
                                <Receipt className="w-3.5 h-3.5" />
                              </span>
                            )}
                            {tx.noteRef && (
                              <span
                                title={tx.noteRef.title}
                                className="text-[var(--uo-text-muted)] shrink-0"
                              >
                                <FileText className="w-3.5 h-3.5" />
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1.5 text-[11px] text-[var(--uo-text-muted)] mt-0.5 min-w-0">
                            <span className="shrink-0">{categoryLabel(tx.category)}</span>
                            <span className="opacity-50 shrink-0">·</span>
                            <span
                              className={`shrink-0 ${
                                isAi ? "text-[var(--uo-accent)] font-medium" : ""
                              }`}
                            >
                              {sourceLabel(tx.source)}
                            </span>
                            {tx.memo && (
                              <>
                                <span className="opacity-50 shrink-0">·</span>
                                <span className="truncate">{tx.memo}</span>
                              </>
                            )}
                          </div>
                        </div>

                        {/* Signed Tabular Amount */}
                        <span
                          className={`text-body-sm font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                            tx.type === "income"
                              ? "text-[#0F766E] dark:text-[#34D399]"
                              : "text-[var(--uo-text-primary)]"
                          }`}
                        >
                          {tx.type === "income" ? "+" : "-"}
                          {formatMoney(tx.amount, book.currency)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
