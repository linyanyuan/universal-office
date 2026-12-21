import React, { useEffect, useState } from "react";
import type { HostContext } from "@uoffice/plugin-sdk";
import { Plus, Trash2, X } from "lucide-react";
import { useLedgerI18n, type LedgerMessageKey } from "../i18n";
import { ledgerStore } from "../store";
import {
  BOOK_COLORS,
  BOOK_ICON_KEYS,
  CURRENCY_META,
  getCategoryColor,
} from "../templates";
import type {
  BookModuleKey,
  CurrencyCode,
  LedgerBook,
  TransactionType,
} from "../types";
import { BookIcon, LedgerSelect } from "./LedgerPrimitives";

export interface BookSettingsViewProps {
  ctx: HostContext;
  book: LedgerBook;
  transactionCount: number;
  onBookDeleted: () => void;
}

const MODULE_ROWS: Array<{ id: BookModuleKey; required: boolean }> = [
  { id: "overview", required: true },
  { id: "transactions", required: true },
  { id: "analytics", required: false },
  { id: "budget", required: false },
  { id: "reimburse", required: false },
];

export const BookSettingsView: React.FC<BookSettingsViewProps> = ({
  ctx,
  book,
  transactionCount,
  onBookDeleted,
}) => {
  const { t, categoryLabel } = useLedgerI18n(ctx);
  const [nameDraft, setNameDraft] = useState(book.name);
  const [newExpenseCat, setNewExpenseCat] = useState("");
  const [newIncomeCat, setNewIncomeCat] = useState("");

  useEffect(() => {
    setNameDraft(book.name);
  }, [book.id, book.name]);

  const commitName = () => {
    const trimmed = nameDraft.trim();
    if (trimmed && trimmed !== book.name) {
      ledgerStore.updateBook(book.id, { name: trimmed });
      ctx.ui.toast(t("toast.updated"), "success");
    } else {
      setNameDraft(book.name);
    }
  };

  const handleToggleModule = (modId: BookModuleKey) => {
    if (modId === "overview" || modId === "transactions") return;
    const nextEnabled = ledgerStore.toggleBookModule(book.id, modId);
    ctx.ui.toast(
      t("toast.moduleToggled", {
        state: nextEnabled ? t("module.enabled") : t("module.disabled"),
        module: t(`module.${modId}.name` as LedgerMessageKey),
      }),
      "info"
    );
  };

  const handleAddCategory = (type: TransactionType, raw: string) => {
    const trimmed = raw.trim();
    if (!trimmed) return;
    if (ledgerStore.addBookCategory(book.id, type, trimmed)) {
      ctx.ui.toast(t("toast.categoryAdded", { name: trimmed }), "success");
      if (type === "expense") setNewExpenseCat("");
      else setNewIncomeCat("");
    }
  };

  const handleRemoveCategory = (type: TransactionType, cat: string) => {
    if (ledgerStore.removeBookCategory(book.id, type, cat)) {
      ctx.ui.toast(t("toast.categoryRemoved", { name: categoryLabel(cat) }), "info");
    }
  };

  const handleDeleteBook = async () => {
    const ok = await ctx.ui.confirm({
      title: t("bookSettings.deleteConfirmTitle", { name: book.name }),
      description: t("bookSettings.deleteConfirmDesc", { count: transactionCount }),
      destructive: true,
    });
    if (!ok) return;
    const deletedName = book.name;
    if (ledgerStore.deleteBook(book.id)) {
      ctx.ui.toast(t("toast.bookDeleted", { name: deletedName }), "info");
      onBookDeleted();
    }
  };

  const currencyOptions = (Object.keys(CURRENCY_META) as CurrencyCode[]).map((code) => ({
    value: code,
    label: CURRENCY_META[code].label,
  }));

  return (
    <div className="p-6 max-w-[740px] mx-auto space-y-6">
      {/* General Info */}
      <section className="space-y-3">
        <h3 className="text-body-md font-semibold text-[var(--uo-text-primary)]">
          {t("bookSettings.basicSection")}
        </h3>
        <div className="rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] p-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="sm:col-span-2 flex flex-col gap-1.5">
              <span className="text-label-sm text-[var(--uo-text-secondary)]">
                {t("bookModal.nameLabel")}
              </span>
              <input
                type="text"
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                onBlur={commitName}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.currentTarget.blur();
                  }
                }}
                className="h-9 px-3 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] focus:bg-[var(--uo-bg-surface)] focus:border-[var(--uo-accent)] outline-none text-body-sm text-[var(--uo-text-primary)]"
              />
            </label>

            <div className="flex flex-col gap-1.5">
              <span className="text-label-sm text-[var(--uo-text-secondary)]">
                {t("bookModal.currencyLabel")}
              </span>
              <LedgerSelect
                value={book.currency}
                options={currencyOptions}
                onChange={(val) =>
                  ledgerStore.updateBook(book.id, { currency: val as CurrencyCode })
                }
                ariaLabel={t("bookModal.currencyLabel")}
                className="w-full"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[var(--uo-border)]">
            <div className="flex items-center gap-1.5 flex-wrap">
              {BOOK_ICON_KEYS.map((icKey) => {
                const active = book.icon === icKey;
                return (
                  <button
                    key={icKey}
                    type="button"
                    onClick={() => ledgerStore.updateBook(book.id, { icon: icKey })}
                    className={`w-7 h-7 rounded-sm flex items-center justify-center border transition-colors ${
                      active
                        ? "border-[var(--uo-accent)] bg-[var(--uo-bg-subtle)]"
                        : "border-transparent text-[var(--uo-text-muted)] hover:bg-[var(--uo-bg-muted)]"
                    }`}
                    style={active ? { color: book.color } : undefined}
                  >
                    <BookIcon icon={icKey} className="w-3.5 h-3.5" />
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              {BOOK_COLORS.map((c) => {
                const active = book.color === c;
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => ledgerStore.updateBook(book.id, { color: c })}
                    aria-label={c}
                    className={`w-5 h-5 rounded-full transition-transform ${
                      active ? "scale-110 ring-2 ring-offset-2 ring-[var(--uo-accent)]" : ""
                    }`}
                    style={{ backgroundColor: c }}
                  />
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* Pluggable Modules */}
      <section className="space-y-3">
        <div>
          <h3 className="text-body-md font-semibold text-[var(--uo-text-primary)]">
            {t("bookSettings.modulesSection")}
          </h3>
          <p className="text-label-sm text-[var(--uo-text-muted)] mt-0.5">
            {t("bookSettings.modulesHint")}
          </p>
        </div>

        <div className="rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] divide-y divide-[var(--uo-border)]">
          {MODULE_ROWS.map((row) => {
            const enabled = Boolean(book.modules[row.id]);
            return (
              <div
                key={row.id}
                className="px-4 py-3.5 flex items-center justify-between gap-4"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-body-sm font-medium text-[var(--uo-text-primary)]">
                      {t(`module.${row.id}.name` as LedgerMessageKey)}
                    </span>
                    {row.required && (
                      <span className="px-1.5 py-0.5 rounded-xs text-[10px] bg-[var(--uo-bg-muted)] text-[var(--uo-text-muted)] whitespace-nowrap shrink-0">
                        {t("module.requiredBadge")}
                      </span>
                    )}
                  </div>
                  <p className="text-label-sm text-[var(--uo-text-muted)] mt-0.5">
                    {t(`module.${row.id}.desc` as LedgerMessageKey)}
                  </p>
                </div>

                <button
                  type="button"
                  role="switch"
                  aria-checked={enabled}
                  disabled={row.required}
                  onClick={() => handleToggleModule(row.id)}
                  className={`relative w-10 h-[22px] rounded-full transition-colors shrink-0 ${
                    row.required ? "opacity-50 cursor-not-allowed" : "cursor-pointer"
                  } ${enabled ? "bg-[var(--uo-accent)]" : "bg-[var(--uo-border)]"}`}
                >
                  <span
                    className={`absolute top-[2px] left-[2px] w-[18px] h-[18px] rounded-full bg-white shadow-xs transition-transform ${
                      enabled ? "translate-x-[18px]" : "translate-x-0"
                    }`}
                  />
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* Isolated Book Categories */}
      <section className="space-y-3">
        <h3 className="text-body-md font-semibold text-[var(--uo-text-primary)]">
          {t("bookSettings.categoriesSection")}
        </h3>

        <div className="rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] p-4 space-y-5">
          {/* Expense Categories */}
          <div className="space-y-2.5">
            <div className="text-label-sm font-medium text-[var(--uo-text-secondary)]">
              {t("bookSettings.expenseCats")}
            </div>
            <div className="flex flex-wrap gap-2">
              {book.categories.expense.map((cat) => (
                <span
                  key={cat}
                  className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] text-label-sm text-[var(--uo-text-primary)]"
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: getCategoryColor(cat) }}
                  />
                  <span>{categoryLabel(cat)}</span>
                  {book.categories.expense.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleRemoveCategory("expense", cat)}
                      className="text-[var(--uo-text-muted)] hover:text-[var(--uo-error)] ml-0.5"
                      aria-label={t("action.delete")}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </span>
              ))}
            </div>
            <div className="flex items-center gap-2 max-w-xs">
              <input
                type="text"
                value={newExpenseCat}
                onChange={(e) => setNewExpenseCat(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddCategory("expense", newExpenseCat);
                  }
                }}
                placeholder={t("bookSettings.newCatPlaceholder")}
                className="flex-1 h-8 px-2.5 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] focus:bg-[var(--uo-bg-surface)] focus:border-[var(--uo-accent)] outline-none text-label-sm text-[var(--uo-text-primary)]"
              />
              <button
                type="button"
                onClick={() => handleAddCategory("expense", newExpenseCat)}
                className="h-8 px-2.5 rounded-sm border border-[var(--uo-border)] hover:border-[var(--uo-accent)] text-label-sm text-[var(--uo-accent)] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t("action.addCategory")}</span>
              </button>
            </div>
          </div>

          {/* Income Categories */}
          <div className="space-y-2.5 pt-4 border-t border-[var(--uo-border)]">
            <div className="text-label-sm font-medium text-[var(--uo-text-secondary)]">
              {t("bookSettings.incomeCats")}
            </div>
            <div className="flex flex-wrap gap-2">
              {book.categories.income.map((cat) => (
                <span
                  key={cat}
                  className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded-md border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] text-label-sm text-[var(--uo-text-primary)]"
                >
                  <span
                    className="w-2 h-2 rounded-full shrink-0"
                    style={{ backgroundColor: getCategoryColor(cat) }}
                  />
                  <span>{categoryLabel(cat)}</span>
                  {book.categories.income.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleRemoveCategory("income", cat)}
                      className="text-[var(--uo-text-muted)] hover:text-[var(--uo-error)] ml-0.5"
                      aria-label={t("action.delete")}
                    >
                      <X className="w-3 h-3" />
                    </button>
                  )}
                </span>
              ))}
            </div>
            <div className="flex items-center gap-2 max-w-xs">
              <input
                type="text"
                value={newIncomeCat}
                onChange={(e) => setNewIncomeCat(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    handleAddCategory("income", newIncomeCat);
                  }
                }}
                placeholder={t("bookSettings.newCatPlaceholder")}
                className="flex-1 h-8 px-2.5 rounded-sm border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] focus:bg-[var(--uo-bg-surface)] focus:border-[var(--uo-accent)] outline-none text-label-sm text-[var(--uo-text-primary)]"
              />
              <button
                type="button"
                onClick={() => handleAddCategory("income", newIncomeCat)}
                className="h-8 px-2.5 rounded-sm border border-[var(--uo-border)] hover:border-[var(--uo-accent)] text-label-sm text-[var(--uo-accent)] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t("action.addCategory")}</span>
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Danger Zone */}
      <section className="space-y-3">
        <h3 className="text-body-md font-semibold text-[#DC2626] dark:text-[#F87171]">
          {t("bookSettings.dangerSection")}
        </h3>
        <div className="rounded-xl border border-[#DC2626]/30 bg-[var(--uo-bg-surface)] p-4 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-body-sm font-medium text-[var(--uo-text-primary)]">
              {t("bookSettings.deleteBookBtn")}
            </div>
            <p className="text-label-sm text-[var(--uo-text-muted)] mt-0.5">
              {t("bookSettings.deleteBookDesc", { count: transactionCount })}
            </p>
          </div>
          <button
            type="button"
            onClick={() => void handleDeleteBook()}
            className="h-8 px-3 rounded-sm border border-[#DC2626]/40 text-[#DC2626] dark:text-[#F87171] hover:bg-[#DC2626]/10 text-label-sm font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>{t("bookSettings.deleteBookBtn")}</span>
          </button>
        </div>
      </section>
    </div>
  );
};
