import React, { useMemo, useState } from "react";
import type { HostContext } from "@uoffice/plugin-sdk";
import { Check, Pencil, X } from "lucide-react";
import { useLedgerI18n } from "../i18n";
import { ledgerStore } from "../store";
import { getCategoryColor } from "../templates";
import type { CategoryBreakdownItem, LedgerBook, MonthStats } from "../types";

export interface BudgetViewProps {
  ctx: HostContext;
  book: LedgerBook;
  month: string;
  stats: MonthStats;
  categories: CategoryBreakdownItem[];
}

export const BudgetView: React.FC<BudgetViewProps> = ({
  ctx,
  book,
  stats,
  categories,
}) => {
  const { t, categoryLabel, formatMoney } = useLedgerI18n(ctx);
  const [editingTotal, setEditingTotal] = useState(false);
  const [totalDraft, setTotalDraft] = useState("");
  const [editingCat, setEditingCat] = useState<string | null>(null);
  const [catDraft, setCatDraft] = useState("");

  const timeElapsedPct = Math.min(
    100,
    Math.max(3, Math.round((stats.daysElapsed / Math.max(1, stats.daysInMonth)) * 100))
  );

  const projectedDiff = stats.budget - stats.projectedMonthEndExpense;
  const isProjectedOver = projectedDiff < 0;
  const isOverNow = stats.expense > stats.budget;

  const envelopes = useMemo(() => {
    const spentMap = new Map<string, number>();
    for (const c of categories) {
      spentMap.set(c.category, c.amount);
    }
    const orderedCats = Array.from(
      new Set([...book.categories.expense, ...categories.map((c) => c.category)])
    );
    return orderedCats.map((cat) => {
      const spent = spentMap.get(cat) ?? 0;
      const limit = book.budget.byCategory[cat] ?? 0;
      const pct = limit > 0 ? Math.min(100, Math.round((spent / limit) * 100)) : 0;
      return {
        category: cat,
        spent,
        limit,
        pct,
        color: getCategoryColor(cat),
      };
    });
  }, [book.categories.expense, book.budget.byCategory, categories]);

  const handleSaveTotal = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number.parseFloat(totalDraft);
    if (Number.isFinite(num) && num > 0) {
      ledgerStore.setBookMonthlyBudget(book.id, num);
      ctx.ui.toast(
        t("toast.budgetUpdated", { amount: formatMoney(num, book.currency, 0) }),
        "success"
      );
    }
    setEditingTotal(false);
  };

  const handleSaveCatLimit = (e: React.FormEvent, cat: string) => {
    e.preventDefault();
    const trimmed = catDraft.trim();
    const num = trimmed === "" ? 0 : Number.parseFloat(trimmed);
    if (Number.isFinite(num) && num >= 0) {
      ledgerStore.setBookCategoryBudget(book.id, cat, num);
      ctx.ui.toast(
        t("toast.categoryBudgetUpdated", { category: categoryLabel(cat) }),
        "success"
      );
    }
    setEditingCat(null);
  };

  return (
    <div className="p-6 space-y-6 max-w-[1280px] mx-auto">
      {/* Master Budget Pace Card */}
      <section className="rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1">
            <div className="text-label-sm font-medium text-[var(--uo-text-secondary)]">
              {t("budget.masterTitle")}
            </div>
            <div className="flex flex-wrap items-baseline gap-2.5">
              <span className="text-[28px] leading-tight font-semibold tracking-[-0.03em] tabular-nums text-[var(--uo-text-primary)]">
                {formatMoney(stats.expense, book.currency)}
              </span>

              {editingTotal ? (
                <form onSubmit={handleSaveTotal} className="inline-flex items-center gap-1.5">
                  <span className="text-label-sm text-[var(--uo-text-muted)]">/</span>
                  <input
                    autoFocus
                    type="number"
                    min={1}
                    step={100}
                    value={totalDraft}
                    onChange={(e) => setTotalDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") setEditingTotal(false);
                    }}
                    className="w-28 h-7 px-2 rounded-sm border border-[var(--uo-accent)] bg-[var(--uo-bg-subtle)] font-mono text-label-sm tabular-nums text-[var(--uo-text-primary)] outline-none"
                  />
                  <button
                    type="submit"
                    aria-label={t("action.saveBudget")}
                    className="w-7 h-7 rounded-sm bg-[var(--uo-accent)] text-white inline-flex items-center justify-center"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingTotal(false)}
                    aria-label={t("action.cancel")}
                    className="w-7 h-7 rounded-sm border border-[var(--uo-border)] text-[var(--uo-text-secondary)] inline-flex items-center justify-center"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </form>
              ) : (
                <div className="inline-flex items-center gap-2 text-body-sm tabular-nums text-[var(--uo-text-muted)]">
                  <span>
                    / {formatMoney(stats.budget, book.currency, 0)} ({stats.pct}%)
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setTotalDraft(String(stats.budget));
                      setEditingTotal(true);
                    }}
                    className="inline-flex items-center gap-1 text-[11px] font-medium text-[var(--uo-accent)] hover:underline whitespace-nowrap"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>{t("budget.editTotal")}</span>
                  </button>
                </div>
              )}
            </div>
          </div>

          <div
            className={`px-3 py-1.5 rounded-lg text-label-sm font-medium tabular-nums whitespace-nowrap shrink-0 ${
              isProjectedOver
                ? "bg-[#DC2626]/10 text-[#DC2626] dark:bg-[#F87171]/15 dark:text-[#F87171]"
                : "bg-[#0F766E]/10 text-[#0F766E] dark:bg-[#34D399]/15 dark:text-[#34D399]"
            }`}
          >
            {isProjectedOver
              ? t("budget.projectedOver", {
                  amount: formatMoney(Math.abs(projectedDiff), book.currency, 0),
                })
              : t("budget.projectedSurplus", {
                  amount: formatMoney(projectedDiff, book.currency, 0),
                })}
          </div>
        </div>

        {/* Master Bar with Today Time-Elapsed Tick */}
        <div className="space-y-1.5 pt-1">
          <div className="relative h-2.5 rounded-full bg-[var(--uo-bg-muted)]">
            <div
              className="h-full rounded-full transition-all duration-300"
              style={{
                width: `${stats.pct}%`,
                backgroundColor: isOverNow
                  ? "#DC2626"
                  : stats.pct >= 80
                    ? "#B45309"
                    : "var(--uo-accent)",
              }}
            />
            <div
              title={t("budget.todayMarker", { pct: timeElapsedPct })}
              className="absolute -top-1 w-[2px] h-[18px] rounded-full bg-[var(--uo-text-primary)] opacity-60"
              style={{ left: `${timeElapsedPct}%` }}
            />
          </div>
          <div className="flex items-center justify-between text-[11px] tabular-nums text-[var(--uo-text-muted)]">
            <span>1</span>
            <span className="text-[var(--uo-text-secondary)]">
              {t("budget.todayMarker", { pct: timeElapsedPct })}
            </span>
            <span>{stats.daysInMonth}</span>
          </div>
        </div>
      </section>

      {/* Category Envelopes Grid */}
      <section className="space-y-3">
        <div>
          <h3 className="text-body-md font-semibold text-[var(--uo-text-primary)]">
            {t("budget.categoryEnvelopes")}
          </h3>
          <p className="text-label-sm text-[var(--uo-text-muted)] mt-0.5">
            {t("budget.categoryHint")}
          </p>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
          {envelopes.map((env) => {
            const isEditing = editingCat === env.category;
            const over = env.limit > 0 && env.spent > env.limit;
            const barColor =
              over || env.pct >= 95
                ? "#DC2626"
                : env.pct >= 75
                  ? "#B45309"
                  : env.color;

            return (
              <div
                key={env.category}
                className="rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] p-4 flex flex-col justify-between gap-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: env.color }}
                    />
                    <span className="text-body-sm font-medium text-[var(--uo-text-primary)] truncate">
                      {categoryLabel(env.category)}
                    </span>
                  </span>
                  {env.limit > 0 ? (
                    <span
                      className="text-label-sm font-semibold tabular-nums shrink-0"
                      style={{ color: barColor }}
                    >
                      {env.pct}%
                    </span>
                  ) : (
                    <span className="text-[11px] text-[var(--uo-text-muted)] whitespace-nowrap shrink-0">
                      {t("budget.noLimit")}
                    </span>
                  )}
                </div>

                {isEditing ? (
                  <form
                    onSubmit={(e) => handleSaveCatLimit(e, env.category)}
                    className="flex items-center gap-1.5"
                  >
                    <input
                      autoFocus
                      type="number"
                      min={0}
                      step={50}
                      value={catDraft}
                      onChange={(e) => setCatDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Escape") setEditingCat(null);
                      }}
                      placeholder="0"
                      className="flex-1 min-w-0 h-7 px-2 rounded-sm border border-[var(--uo-accent)] bg-[var(--uo-bg-subtle)] font-mono text-label-sm tabular-nums text-[var(--uo-text-primary)] outline-none"
                    />
                    <button
                      type="submit"
                      aria-label={t("action.save")}
                      className="w-7 h-7 rounded-sm bg-[var(--uo-accent)] text-white inline-flex items-center justify-center shrink-0"
                    >
                      <Check className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingCat(null)}
                      aria-label={t("action.cancel")}
                      className="w-7 h-7 rounded-sm border border-[var(--uo-border)] text-[var(--uo-text-secondary)] inline-flex items-center justify-center shrink-0"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </form>
                ) : (
                  <div className="flex items-baseline justify-between gap-2 text-label-sm tabular-nums">
                    <span className="font-semibold text-[var(--uo-text-primary)] truncate">
                      {formatMoney(env.spent, book.currency, 0)}
                      {env.limit > 0 && (
                        <span className="font-normal text-[var(--uo-text-muted)]">
                          {" "}
                          / {formatMoney(env.limit, book.currency, 0)}
                        </span>
                      )}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setCatDraft(env.limit > 0 ? String(env.limit) : "");
                        setEditingCat(env.category);
                      }}
                      className="text-[11px] text-[var(--uo-accent)] hover:underline whitespace-nowrap shrink-0"
                    >
                      {env.limit > 0 ? t("action.adjust") : t("budget.setLimit")}
                    </button>
                  </div>
                )}

                <div className="space-y-1">
                  <div className="relative h-1.5 rounded-full bg-[var(--uo-bg-muted)]">
                    {env.limit > 0 && (
                      <>
                        <div
                          className="h-full rounded-full transition-all duration-300"
                          style={{
                            width: `${env.pct}%`,
                            backgroundColor: barColor,
                          }}
                        />
                        <div
                          className="absolute -top-0.5 w-[1.5px] h-2.5 bg-[var(--uo-text-muted)] opacity-70"
                          style={{ left: `${timeElapsedPct}%` }}
                        />
                      </>
                    )}
                  </div>
                  {env.limit > 0 && (
                    <div
                      className={`text-[11px] tabular-nums ${
                        over
                          ? "text-[#DC2626] dark:text-[#F87171]"
                          : "text-[var(--uo-text-muted)]"
                      }`}
                    >
                      {over
                        ? t("budget.over", {
                            amount: formatMoney(env.spent - env.limit, book.currency, 0),
                          })
                        : t("budget.remaining", {
                            amount: formatMoney(env.limit - env.spent, book.currency, 0),
                          })}
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
