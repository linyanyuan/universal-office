import React, { useEffect, useState } from "react";
import type { HostContext } from "@uoffice/plugin-sdk";
import { X } from "lucide-react";
import { useLedgerI18n } from "../i18n";
import { ledgerStore } from "../store";
import { evaluateMathExpr, getCategoryColor, getTodayIso } from "../templates";
import type { LedgerBook, ReimburseStatus, TransactionType } from "../types";
import { LedgerSelect } from "./LedgerPrimitives";

export interface AddTransactionModalProps {
  ctx: HostContext;
  book: LedgerBook;
  open: boolean;
  defaultDate?: string;
  onClose: () => void;
}

export const AddTransactionModal: React.FC<AddTransactionModalProps> = ({
  ctx,
  book,
  open,
  defaultDate,
  onClose,
}) => {
  const { t, categoryLabel, reimburseLabel, formatMoney } = useLedgerI18n(ctx);
  const [type, setType] = useState<TransactionType>("expense");
  const [title, setTitle] = useState("");
  const [amountDraft, setAmountDraft] = useState("");
  const [category, setCategory] = useState(book.categories.expense[0] ?? "其他支出");
  const [date, setDate] = useState(defaultDate || getTodayIso());
  const [reimburseStatus, setReimburseStatus] = useState<ReimburseStatus>("none");
  const [memo, setMemo] = useState("");

  useEffect(() => {
    if (!open) return;
    setType("expense");
    setTitle("");
    setAmountDraft("");
    setCategory(book.categories.expense[0] ?? "其他支出");
    setDate(defaultDate || getTodayIso());
    setReimburseStatus("none");
    setMemo("");
  }, [open, book.id, defaultDate]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const handleTypeChange = (next: TransactionType) => {
    setType(next);
    const list = next === "income" ? book.categories.income : book.categories.expense;
    setCategory(list[0] ?? (next === "income" ? "其他收入" : "其他支出"));
    if (next === "income") setReimburseStatus("none");
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const numeric = evaluateMathExpr(amountDraft);
    if (!title.trim() || numeric === null || numeric <= 0) {
      ctx.ui.toast(t("toast.invalidInput"), "warning");
      return;
    }

    const added = ledgerStore.addTransactions([
      {
        bookId: book.id,
        title: title.trim(),
        amount: numeric,
        category,
        type,
        date: date || getTodayIso(),
        source: "手动录入",
        reimburseStatus: book.modules.reimburse && type === "expense" ? reimburseStatus : "none",
        memo: memo.trim() || undefined,
      },
    ]);

    if (added.length > 0) {
      ctx.ui.toast(
        t(type === "income" ? "toast.addedIncome" : "toast.addedExpense", {
          amount: formatMoney(numeric, book.currency),
        }),
        "success"
      );
      onClose();
    }
  };

  const categoryList = type === "income" ? book.categories.income : book.categories.expense;
  const categoryOptions = categoryList.map((c) => ({
    value: c,
    label: categoryLabel(c),
    dotColor: getCategoryColor(c),
  }));

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 bg-black/35 flex items-center justify-center p-4"
    >
      <form
        onClick={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
        className="w-full max-w-md rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-elevated)] shadow-2xl p-5 flex flex-col gap-3.5 animate-fade-slide"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[16px] font-semibold text-[var(--uo-text-primary)]">
            {t("modal.addTitle")} · {book.name}
          </h3>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("action.close")}
            className="w-7 h-7 rounded-sm inline-flex items-center justify-center text-[var(--uo-text-muted)] hover:text-[var(--uo-text-primary)] hover:bg-[var(--uo-bg-muted)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Expense / Income Toggle */}
        <div className="grid grid-cols-2 p-0.5 rounded-md border border-[var(--uo-border)] bg-[var(--uo-bg-muted)]">
          <button
            type="button"
            onClick={() => handleTypeChange("expense")}
            className={`h-8 rounded-xs text-label-sm font-medium transition-colors ${
              type === "expense"
                ? "bg-[var(--uo-bg-surface)] text-[var(--uo-text-primary)] shadow-2xs"
                : "text-[var(--uo-text-muted)]"
            }`}
          >
            {t("tx.type.expense")}
          </button>
          <button
            type="button"
            onClick={() => handleTypeChange("income")}
            className={`h-8 rounded-xs text-label-sm font-medium transition-colors ${
              type === "income"
                ? "bg-[var(--uo-bg-surface)] text-[#0F766E] dark:text-[#34D399] shadow-2xs"
                : "text-[var(--uo-text-muted)]"
            }`}
          >
            {t("tx.type.income")}
          </button>
        </div>

        <input
          type="text"
          required
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={
            type === "income"
              ? t("modal.titlePlaceholderIncome")
              : t("modal.titlePlaceholderExpense")
          }
          className="w-full h-9 px-3 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] focus:bg-[var(--uo-bg-surface)] focus:border-[var(--uo-accent)] outline-none text-body-sm text-[var(--uo-text-primary)] placeholder:text-[var(--uo-text-muted)]"
        />

        <div className="grid grid-cols-2 gap-2.5">
          <input
            type="text"
            required
            value={amountDraft}
            onChange={(e) => setAmountDraft(e.target.value)}
            placeholder={t("modal.amountPlaceholder")}
            className="w-full h-9 px-3 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] focus:bg-[var(--uo-bg-surface)] focus:border-[var(--uo-accent)] outline-none text-body-sm font-mono tabular-nums text-[var(--uo-text-primary)] placeholder:text-[var(--uo-text-muted)]"
          />

          <LedgerSelect
            value={category}
            options={categoryOptions}
            onChange={setCategory}
            ariaLabel={t("drawer.categoryLabel")}
            className="w-full"
          />
        </div>

        <div className="grid grid-cols-2 gap-2.5 items-center">
          <input
            type="date"
            required
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-full h-9 px-3 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] focus:bg-[var(--uo-bg-surface)] focus:border-[var(--uo-accent)] outline-none text-body-sm font-mono tabular-nums text-[var(--uo-text-primary)]"
          />

          {book.modules.reimburse && type === "expense" && (
            <button
              type="button"
              onClick={() =>
                setReimburseStatus((prev) => (prev === "pending" ? "none" : "pending"))
              }
              className={`h-9 px-3 rounded-sm border text-label-sm font-medium transition-colors whitespace-nowrap ${
                reimburseStatus === "pending"
                  ? "border-[#B45309] bg-[#B45309]/10 text-[#B45309] dark:border-[#FBBF24] dark:text-[#FBBF24]"
                  : "border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] text-[var(--uo-text-secondary)]"
              }`}
            >
              {reimburseStatus === "pending"
                ? `✓ ${reimburseLabel("pending")}`
                : reimburseLabel("pending")}
            </button>
          )}
        </div>

        <input
          type="text"
          value={memo}
          onChange={(e) => setMemo(e.target.value)}
          placeholder={t("drawer.memoPlaceholder")}
          className="w-full h-9 px-3 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] focus:bg-[var(--uo-bg-surface)] focus:border-[var(--uo-accent)] outline-none text-label-sm text-[var(--uo-text-primary)] placeholder:text-[var(--uo-text-muted)]"
        />

        <div className="flex justify-end gap-2 pt-2">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3.5 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] text-label-sm text-[var(--uo-text-primary)] hover:bg-[var(--uo-bg-muted)] whitespace-nowrap"
          >
            {t("action.cancel")}
          </button>
          <button
            type="submit"
            className="h-8 px-4 rounded-sm bg-[var(--uo-accent)] text-white text-label-sm font-medium hover:opacity-90 whitespace-nowrap"
          >
            {t("action.saveTransaction")}
          </button>
        </div>
      </form>
    </div>
  );
};
