import React, { useEffect, useRef, useState } from "react";
import type { HostContext } from "@uoffice/plugin-sdk";
import { ExternalLink, FileText, ImagePlus, Trash2, X } from "lucide-react";
import { useLedgerI18n } from "../i18n";
import { ledgerStore } from "../store";
import { evaluateMathExpr, getCategoryColor } from "../templates";
import type {
  LedgerBook,
  LedgerReceipt,
  LedgerTransaction,
  ReimburseStatus,
  TransactionType,
} from "../types";
import { LedgerSelect } from "./LedgerPrimitives";

export interface InspectorDrawerProps {
  ctx: HostContext;
  book: LedgerBook;
  transaction: LedgerTransaction;
  onClose: () => void;
  onDeleted: () => void;
}

const REIMBURSE_STATES: ReimburseStatus[] = ["none", "pending", "submitted", "reimbursed"];

export const InspectorDrawer: React.FC<InspectorDrawerProps> = ({
  ctx,
  book,
  transaction,
  onClose,
  onDeleted,
}) => {
  const { t, categoryLabel, sourceLabel, reimburseLabel, formatMoney } = useLedgerI18n(ctx);

  const [type, setType] = useState<TransactionType>(transaction.type);
  const [amountDraft, setAmountDraft] = useState(String(transaction.amount));
  const [title, setTitle] = useState(transaction.title);
  const [category, setCategory] = useState(transaction.category);
  const [date, setDate] = useState(transaction.date);
  const [reimburseStatus, setReimburseStatus] = useState<ReimburseStatus>(
    transaction.reimburseStatus
  );
  const [memo, setMemo] = useState(transaction.memo ?? "");
  const [receipt, setReceipt] = useState<LedgerReceipt | undefined>(transaction.receipt);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setType(transaction.type);
    setAmountDraft(String(transaction.amount));
    setTitle(transaction.title);
    setCategory(transaction.category);
    setDate(transaction.date);
    setReimburseStatus(transaction.reimburseStatus);
    setMemo(transaction.memo ?? "");
    setReceipt(transaction.receipt);
  }, [transaction.id]);

  const evaluatedAmount = evaluateMathExpr(amountDraft);
  const hasMathOperator = /[+-]/.test(amountDraft.slice(1));

  const handleTypeSwitch = (nextType: TransactionType) => {
    setType(nextType);
    const list = nextType === "income" ? book.categories.income : book.categories.expense;
    if (!list.includes(category) && list.length > 0) {
      setCategory(list[0]);
    }
    if (nextType === "income") {
      setReimburseStatus("none");
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const num = evaluateMathExpr(amountDraft);
    if (!title.trim() || num === null || num <= 0) {
      ctx.ui.toast(t("toast.invalidInput"), "warning");
      return;
    }

    ledgerStore.updateTransaction(transaction.id, {
      type,
      amount: num,
      title: title.trim(),
      category,
      date,
      reimburseStatus: book.modules.reimburse && type === "expense" ? reimburseStatus : "none",
      memo: memo.trim() || undefined,
      receipt,
    });
    setAmountDraft(String(num));
    ctx.ui.toast(t("toast.updated"), "success");
  };

  const handleDelete = async () => {
    const ok = await ctx.ui.confirm({
      title: t("drawer.deleteConfirmTitle"),
      description: t("drawer.deleteConfirmDesc", {
        title: transaction.title,
        amount: formatMoney(transaction.amount, book.currency),
      }),
      destructive: true,
    });
    if (!ok) return;
    if (ledgerStore.deleteTransaction(transaction.id)) {
      ctx.ui.toast(t("toast.deleted", { title: transaction.title }), "info");
      onDeleted();
    }
  };

  const handleUploadReceipt = (file: File | undefined) => {
    if (!file || !file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => {
      setReceipt({
        name: file.name,
        dataUrl: String(reader.result ?? ""),
        mimeType: file.type,
      });
    };
    reader.readAsDataURL(file);
  };

  const categoryList = type === "income" ? book.categories.income : book.categories.expense;
  const categoryOptions = Array.from(new Set([...categoryList, category])).map((c) => ({
    value: c,
    label: categoryLabel(c),
    dotColor: getCategoryColor(c),
  }));

  return (
    <aside className="w-[320px] shrink-0 h-full min-h-0 border-l border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] flex flex-col">
      {/* Header */}
      <div className="h-[48px] shrink-0 px-4 border-b border-[var(--uo-border)] flex items-center justify-between gap-2">
        <span className="text-body-sm font-semibold text-[var(--uo-text-primary)]">
          {t("drawer.title")}
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => void handleDelete()}
            title={t("action.deleteTransaction")}
            aria-label={t("action.deleteTransaction")}
            className="w-7 h-7 rounded-sm inline-flex items-center justify-center text-[var(--uo-text-muted)] hover:text-[#DC2626] hover:bg-[#DC2626]/10 transition-colors"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onClose}
            title={t("action.close")}
            aria-label={t("action.close")}
            className="w-7 h-7 rounded-sm inline-flex items-center justify-center text-[var(--uo-text-muted)] hover:text-[var(--uo-text-primary)] hover:bg-[var(--uo-bg-muted)] transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Form Body */}
      <form
        id="ledger-inspector-form"
        onSubmit={handleSave}
        className="flex-1 min-h-0 overflow-y-auto p-4 space-y-4"
      >
        {/* Type Toggle */}
        <div className="grid grid-cols-2 p-0.5 rounded-md border border-[var(--uo-border)] bg-[var(--uo-bg-muted)]">
          <button
            type="button"
            onClick={() => handleTypeSwitch("expense")}
            className={`h-7 rounded-xs text-label-sm font-medium transition-colors ${
              type === "expense"
                ? "bg-[var(--uo-bg-surface)] text-[var(--uo-text-primary)] shadow-2xs"
                : "text-[var(--uo-text-muted)]"
            }`}
          >
            {t("tx.type.expense")}
          </button>
          <button
            type="button"
            onClick={() => handleTypeSwitch("income")}
            className={`h-7 rounded-xs text-label-sm font-medium transition-colors ${
              type === "income"
                ? "bg-[var(--uo-bg-surface)] text-[#0F766E] dark:text-[#34D399] shadow-2xs"
                : "text-[var(--uo-text-muted)]"
            }`}
          >
            {t("tx.type.income")}
          </button>
        </div>

        {/* Amount */}
        <label className="block space-y-1.5">
          <span className="text-[11px] font-medium text-[var(--uo-text-secondary)]">
            {t("drawer.amountLabel")}
          </span>
          <input
            type="text"
            value={amountDraft}
            onChange={(e) => setAmountDraft(e.target.value)}
            className={`w-full h-11 px-3 rounded-lg border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] focus:border-[var(--uo-accent)] outline-none text-[20px] font-semibold font-mono tabular-nums ${
              type === "income"
                ? "text-[#0F766E] dark:text-[#34D399]"
                : "text-[var(--uo-text-primary)]"
            }`}
          />
          {hasMathOperator && evaluatedAmount !== null && evaluatedAmount > 0 && (
            <div className="text-[11px] font-mono tabular-nums text-[var(--uo-accent)]">
              = {formatMoney(evaluatedAmount, book.currency)}
            </div>
          )}
        </label>

        {/* Title */}
        <label className="block space-y-1.5">
          <span className="text-[11px] font-medium text-[var(--uo-text-secondary)]">
            {t("drawer.titleLabel")}
          </span>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className="w-full h-9 px-3 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] focus:border-[var(--uo-accent)] outline-none text-body-sm text-[var(--uo-text-primary)]"
          />
        </label>

        {/* Category & Date */}
        <div className="grid grid-cols-1 gap-3">
          <div className="space-y-1.5">
            <span className="text-[11px] font-medium text-[var(--uo-text-secondary)]">
              {t("drawer.categoryLabel")}
            </span>
            <LedgerSelect
              value={category}
              options={categoryOptions}
              onChange={setCategory}
              ariaLabel={t("drawer.categoryLabel")}
              className="w-full"
            />
          </div>

          <label className="block space-y-1.5">
            <span className="text-[11px] font-medium text-[var(--uo-text-secondary)]">
              {t("drawer.dateLabel")}
            </span>
            <input
              type="date"
              required
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full h-9 px-3 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] focus:border-[var(--uo-accent)] outline-none text-body-sm font-mono tabular-nums text-[var(--uo-text-primary)]"
            />
          </label>
        </div>

        {/* Reimbursement Status (only when book enables reimburse & expense) */}
        {book.modules.reimburse && type === "expense" && (
          <div className="space-y-1.5">
            <span className="text-[11px] font-medium text-[var(--uo-text-secondary)]">
              {t("drawer.reimburseLabel")}
            </span>
            <div className="grid grid-cols-2 gap-1.5">
              {REIMBURSE_STATES.map((st) => {
                const active = reimburseStatus === st;
                return (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setReimburseStatus(st)}
                    className={`h-7 px-2 rounded-sm border text-[11px] font-medium transition-colors whitespace-nowrap ${
                      active
                        ? "border-[var(--uo-accent)] bg-[var(--uo-accent)]/10 text-[var(--uo-accent)]"
                        : "border-[var(--uo-border)] bg-[var(--uo-bg-surface)] text-[var(--uo-text-secondary)] hover:bg-[var(--uo-bg-muted)]"
                    }`}
                  >
                    {reimburseLabel(st)}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Memo */}
        <label className="block space-y-1.5">
          <span className="text-[11px] font-medium text-[var(--uo-text-secondary)]">
            {t("drawer.memoLabel")}
          </span>
          <textarea
            rows={3}
            value={memo}
            onChange={(e) => setMemo(e.target.value)}
            placeholder={t("drawer.memoPlaceholder")}
            className="w-full p-2.5 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] focus:border-[var(--uo-accent)] outline-none text-label-sm text-[var(--uo-text-primary)] placeholder:text-[var(--uo-text-muted)] resize-none"
          />
        </label>

        {/* Linked Note */}
        {transaction.noteRef && (
          <div className="space-y-1.5">
            <span className="text-[11px] font-medium text-[var(--uo-text-secondary)]">
              {t("drawer.noteRefLabel")}
            </span>
            <div className="p-2.5 rounded-lg border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-label-sm text-[var(--uo-text-primary)] min-w-0 truncate">
                <FileText className="w-3.5 h-3.5 text-[var(--uo-accent)] shrink-0" />
                <span className="truncate">{transaction.noteRef.title}</span>
              </span>
              <button
                type="button"
                onClick={() => {
                  if (transaction.noteRef?.noteId) {
                    ctx.events.emit("notes:open", { noteId: transaction.noteRef.noteId });
                  }
                  ctx.ui.openView("com.uoffice.notes", "notes.workspace");
                }}
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--uo-accent)] hover:underline whitespace-nowrap shrink-0"
              >
                <span>{t("action.openNote")}</span>
                <ExternalLink className="w-3 h-3" />
              </button>
            </div>
          </div>
        )}

        {/* Receipt Attachment */}
        <div className="space-y-1.5">
          <span className="text-[11px] font-medium text-[var(--uo-text-secondary)]">
            {t("drawer.receiptLabel")}
          </span>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = "";
              handleUploadReceipt(f);
            }}
          />
          {receipt ? (
            <div className="rounded-lg border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] overflow-hidden">
              <img
                src={receipt.dataUrl}
                alt={receipt.name}
                className="w-full max-h-40 object-contain bg-black/[0.03] dark:bg-white/[0.03]"
              />
              <div className="px-2.5 py-1.5 border-t border-[var(--uo-border)] flex items-center justify-between gap-2 text-[11px]">
                <span className="truncate text-[var(--uo-text-secondary)]">{receipt.name}</span>
                <button
                  type="button"
                  onClick={() => setReceipt(undefined)}
                  className="text-[#DC2626] dark:text-[#F87171] hover:underline whitespace-nowrap shrink-0"
                >
                  {t("drawer.receiptRemove")}
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full p-3 rounded-lg border border-dashed border-[var(--uo-border)] hover:border-[var(--uo-accent)] bg-[var(--uo-bg-surface)] text-[11px] text-[var(--uo-text-muted)] hover:text-[var(--uo-text-primary)] flex flex-col items-center gap-1.5 transition-colors"
            >
              <ImagePlus className="w-4 h-4" />
              <span>{t("drawer.receiptUpload")}</span>
            </button>
          )}
        </div>

        {/* Source Footer Metadata */}
        <div className="pt-2 border-t border-[var(--uo-border)] flex items-center justify-between text-[11px] text-[var(--uo-text-muted)]">
          <span>{t("drawer.sourceLabel")}</span>
          <span>{sourceLabel(transaction.source)}</span>
        </div>
      </form>

      {/* Sticky Footer */}
      <div className="p-3 border-t border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] shrink-0">
        <button
          type="submit"
          form="ledger-inspector-form"
          className="w-full h-8.5 py-1.5 rounded-md bg-[var(--uo-accent)] text-white text-label-sm font-medium hover:opacity-90 transition-opacity"
        >
          {t("action.saveChanges")}
        </button>
      </div>
    </aside>
  );
};
