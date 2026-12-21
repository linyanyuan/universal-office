import React, { useMemo, useState } from "react";
import type { HostContext } from "@uoffice/plugin-sdk";
import { ChevronRight } from "lucide-react";
import { useLedgerI18n } from "../i18n";
import { getCurrencySymbol } from "../templates";
import type {
  CategoryBreakdownItem,
  LedgerBook,
  LedgerTransaction,
  MonthStats,
  SixMonthTrendPoint,
} from "../types";

export interface AnalyticsViewProps {
  ctx: HostContext;
  book: LedgerBook;
  month: string;
  stats: MonthStats;
  trend: SixMonthTrendPoint[];
  categories: CategoryBreakdownItem[];
  monthTransactions: LedgerTransaction[];
  onDrillCategory: (category: string) => void;
  onSelectTransaction: (txId: string) => void;
}

const SHORT_MONTHS_EN = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

export const AnalyticsView: React.FC<AnalyticsViewProps> = ({
  ctx,
  book,
  month,
  stats,
  trend,
  categories,
  monthTransactions,
  onDrillCategory,
  onSelectTransaction,
}) => {
  const { locale, t, categoryLabel, formatMonth, formatMoney } = useLedgerI18n(ctx);
  const [hoveredMonth, setHoveredMonth] = useState<string | null>(null);

  const accentColor = book.color || "var(--uo-accent)";
  const currencySym = getCurrencySymbol(book.currency);

  const avgDailyExpense =
    stats.daysElapsed > 0 ? stats.expense / stats.daysElapsed : 0;

  const savingsRate =
    stats.income > 0
      ? Math.max(0, Math.min(100, Math.round(((stats.income - stats.expense) / stats.income) * 100)))
      : null;

  const topExpenses = useMemo(
    () =>
      monthTransactions
        .filter((tx) => tx.type === "expense")
        .sort((a, b) => b.amount - a.amount)
        .slice(0, 5),
    [monthTransactions]
  );

  const maxSingleTx = topExpenses[0] ?? null;

  const focusedTrendPoint = useMemo(() => {
    if (hoveredMonth) {
      return trend.find((p) => p.month === hoveredMonth) ?? null;
    }
    return trend.find((p) => p.month === month) ?? trend[trend.length - 1] ?? null;
  }, [hoveredMonth, month, trend]);

  const formatCompactTick = (val: number): string => {
    if (val <= 0) return `${currencySym}0`;
    if (val >= 10000) {
      const k = val / 1000;
      return `${currencySym}${Number.isInteger(k) ? k : k.toFixed(1)}k`;
    }
    if (val >= 1000) {
      const k = val / 1000;
      return `${currencySym}${Number.isInteger(k) ? k : k.toFixed(1)}k`;
    }
    return `${currencySym}${Math.round(val)}`;
  };

  const formatShortMonth = (monthKey: string, fallback: string): string => {
    const match = /^\d{4}-(\d{2})$/.exec(monthKey);
    if (!match) return fallback;
    const m = Number(match[1]);
    if (locale === "en-US") return SHORT_MONTHS_EN[m - 1] ?? fallback;
    return `${m}月`;
  };

  // 6-Month Grouped Bar SVG geometry
  const trendGeom = useMemo(() => {
    const viewW = 960;
    const viewH = 196;
    const padLeft = 56;
    const padRight = 16;
    const chartTop = 18;
    const chartBottom = 164;
    const plotW = viewW - padLeft - padRight;
    const plotH = chartBottom - chartTop;

    const rawMax = trend.reduce(
      (acc, p) => Math.max(acc, p.income, p.expense),
      0
    );
    const maxScale = rawMax > 0 ? rawMax * 1.12 : 1;

    const groupCount = Math.max(1, trend.length);
    const slotW = plotW / groupCount;
    const barW = Math.max(16, Math.min(30, slotW * 0.24));
    const barGap = 6;

    const groups = trend.map((pt, idx) => {
      const slotX = padLeft + idx * slotW;
      const centerX = slotX + slotW / 2;
      const incomeX = centerX - barW - barGap / 2;
      const expenseX = centerX + barGap / 2;

      const incomeH = pt.income > 0 ? Math.max(3, (pt.income / maxScale) * plotH) : 2;
      const expenseH = pt.expense > 0 ? Math.max(3, (pt.expense / maxScale) * plotH) : 2;

      return {
        pt,
        slotX,
        slotW,
        centerX,
        incomeX,
        incomeY: chartBottom - incomeH,
        incomeH,
        expenseX,
        expenseY: chartBottom - expenseH,
        expenseH,
        barW,
        hasIncome: pt.income > 0,
        hasExpense: pt.expense > 0,
      };
    });

    const gridLines = [0, 0.5, 1].map((ratio) => ({
      ratio,
      y: chartBottom - ratio * plotH,
      value: maxScale * ratio,
    }));

    return {
      viewW,
      viewH,
      padLeft,
      padRight,
      chartTop,
      chartBottom,
      plotW,
      plotH,
      groups,
      gridLines,
    };
  }, [trend]);

  const formatEntryCount = (count: number) =>
    locale === "en-US" ? `${count} ${count === 1 ? "entry" : "entries"}` : `${count} 笔`;

  return (
    <div className="p-6 space-y-5 max-w-[1280px] mx-auto">
      {/* Top 3 Compact Metric Cells in 1px Hairline Strip */}
      <section className="rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[var(--uo-border)]">
        {/* Metric 1: Avg Daily Expense */}
        <div className="px-5 py-4 flex flex-col justify-between gap-2 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-[var(--uo-text-secondary)] whitespace-nowrap">
              {t("analytics.avgDaily")}
            </span>
            <span className="text-[11px] text-[var(--uo-text-muted)] tabular-nums whitespace-nowrap shrink-0">
              {formatMonth(month)}
            </span>
          </div>
          <div className="text-[22px] leading-[1.2] font-semibold tracking-[-0.02em] tabular-nums text-[var(--uo-text-primary)] truncate">
            {formatMoney(avgDailyExpense, book.currency)}
          </div>
          <div className="text-[12px] text-[var(--uo-text-muted)] tabular-nums truncate">
            {t("tx.countHint", { count: stats.expenseCount })} · {formatMoney(stats.expense, book.currency)}
          </div>
        </div>

        {/* Metric 2: Savings Rate */}
        <div className="px-5 py-4 flex flex-col justify-between gap-2 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-[var(--uo-text-secondary)] whitespace-nowrap">
              {t("analytics.savingsRate")}
            </span>
          </div>
          <div
            className={`text-[22px] leading-[1.2] font-semibold tracking-[-0.02em] tabular-nums truncate ${
              savingsRate !== null && savingsRate > 0
                ? "text-[#0F766E] dark:text-[#34D399]"
                : "text-[var(--uo-text-primary)]"
            }`}
          >
            {savingsRate !== null ? `${savingsRate}%` : "—"}
          </div>
          <div className="text-[12px] text-[var(--uo-text-muted)] tabular-nums truncate">
            {t("kpi.netBalance")}{" "}
            <span
              className={
                stats.balance >= 0
                  ? "text-[#0F766E] dark:text-[#34D399] font-medium"
                  : "text-[#DC2626] dark:text-[#F87171] font-medium"
              }
            >
              {stats.balance > 0 ? "+" : stats.balance < 0 ? "-" : ""}
              {formatMoney(Math.abs(stats.balance), book.currency)}
            </span>
          </div>
        </div>

        {/* Metric 3: Largest Single Expense */}
        <div className="px-5 py-4 flex flex-col justify-between gap-2 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-[var(--uo-text-secondary)] whitespace-nowrap">
              {t("analytics.maxSingle")}
            </span>
            {maxSingleTx && (
              <span className="text-[11px] text-[var(--uo-text-muted)] tabular-nums whitespace-nowrap shrink-0">
                {maxSingleTx.date.slice(5)}
              </span>
            )}
          </div>
          <div className="text-[22px] leading-[1.2] font-semibold tracking-[-0.02em] tabular-nums text-[var(--uo-text-primary)] truncate">
            {maxSingleTx ? formatMoney(maxSingleTx.amount, book.currency) : "—"}
          </div>
          {maxSingleTx ? (
            <button
              type="button"
              onClick={() => onSelectTransaction(maxSingleTx.id)}
              className="text-left text-[12px] text-[var(--uo-text-muted)] hover:text-[var(--uo-accent)] truncate transition-colors"
            >
              {maxSingleTx.title} · {categoryLabel(maxSingleTx.category)}
            </button>
          ) : (
            <div className="text-[12px] text-[var(--uo-text-muted)] truncate">
              {t("analytics.noData")}
            </div>
          )}
        </div>
      </section>

      {/* 6-Month Cash Flow Grouped Bar SVG Chart */}
      <section className="rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] p-5">
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div className="min-w-0">
            <h3 className="text-[14px] font-semibold text-[var(--uo-text-primary)] leading-snug">
              {t("analytics.trendTitle")}
            </h3>
            <p className="text-[12px] text-[var(--uo-text-muted)] mt-0.5 truncate">
              {t("analytics.trendSubtitle")}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {/* Compact Legend */}
            <div className="flex items-center gap-3 text-[11.5px] text-[var(--uo-text-secondary)] whitespace-nowrap">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-2.5 rounded-[2px] bg-[#0F766E] dark:bg-[#34D399]" />
                {t("tx.type.income")}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="w-2.5 h-2.5 rounded-[2px]"
                  style={{ backgroundColor: accentColor }}
                />
                {t("tx.type.expense")}
              </span>
            </div>

            {/* Interactive Focused Month Readout */}
            {focusedTrendPoint && (
              <div className="inline-flex items-center gap-2.5 px-2.5 py-1 rounded-md border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] text-[12px] tabular-nums whitespace-nowrap shrink-0">
                <span className="font-medium text-[var(--uo-text-primary)]">
                  {formatMonth(focusedTrendPoint.month)}
                </span>
                <span className="text-[#0F766E] dark:text-[#34D399]">
                  +{formatMoney(focusedTrendPoint.income, book.currency, 0)}
                </span>
                <span className="text-[var(--uo-text-primary)]">
                  -{formatMoney(focusedTrendPoint.expense, book.currency, 0)}
                </span>
                <span className="text-[var(--uo-border)]">|</span>
                <span
                  className={`font-medium ${
                    focusedTrendPoint.balance >= 0
                      ? "text-[#0F766E] dark:text-[#34D399]"
                      : "text-[#DC2626] dark:text-[#F87171]"
                  }`}
                >
                  {focusedTrendPoint.balance > 0
                    ? "+"
                    : focusedTrendPoint.balance < 0
                      ? "-"
                      : ""}
                  {formatMoney(Math.abs(focusedTrendPoint.balance), book.currency, 0)}
                </span>
              </div>
            )}
          </div>
        </div>

        <svg
          viewBox={`0 0 ${trendGeom.viewW} ${trendGeom.viewH}`}
          className="w-full h-[204px] select-none overflow-visible"
          role="img"
          aria-label={t("analytics.trendTitle")}
          onMouseLeave={() => setHoveredMonth(null)}
        >
          {/* Horizontal gridlines + Y-axis labels */}
          {trendGeom.gridLines.map((gl) => (
            <g key={gl.ratio}>
              <line
                x1={trendGeom.padLeft}
                y1={gl.y}
                x2={trendGeom.viewW - trendGeom.padRight}
                y2={gl.y}
                stroke="var(--uo-border)"
                strokeWidth="1"
                strokeDasharray={gl.ratio === 0 ? undefined : "3 3"}
                strokeOpacity={gl.ratio === 0 ? 1 : 0.7}
              />
              <text
                x={trendGeom.padLeft - 8}
                y={gl.y + 3.5}
                textAnchor="end"
                fontSize="10.5"
                fill="var(--uo-text-muted)"
                style={{ fontVariantNumeric: "tabular-nums" }}
              >
                {formatCompactTick(gl.value)}
              </text>
            </g>
          ))}

          {/* Grouped Income + Expense Bars */}
          {trendGeom.groups.map((grp) => {
            const isHovered = hoveredMonth === grp.pt.month;
            const isActiveMonth = grp.pt.month === month;
            const isHighlighted = isHovered || (!hoveredMonth && isActiveMonth);

            return (
              <g
                key={grp.pt.month}
                onMouseEnter={() => setHoveredMonth(grp.pt.month)}
                className="cursor-pointer"
              >
                {isHighlighted && (
                  <rect
                    x={grp.slotX + 8}
                    y={trendGeom.chartTop - 6}
                    width={Math.max(12, grp.slotW - 16)}
                    height={trendGeom.plotH + 6}
                    rx="6"
                    fill="var(--uo-bg-subtle)"
                    stroke="var(--uo-border)"
                    strokeWidth="1"
                  />
                )}

                {/* Income bar (Jade) */}
                <rect
                  x={grp.incomeX}
                  y={grp.incomeY}
                  width={grp.barW}
                  height={grp.incomeH}
                  rx={grp.hasIncome ? 3 : 1}
                  className={
                    grp.hasIncome
                      ? "fill-[#0F766E] dark:fill-[#34D399] transition-opacity duration-150"
                      : "fill-[var(--uo-border)]"
                  }
                  fillOpacity={grp.hasIncome ? (isHighlighted ? 0.95 : 0.65) : 0.7}
                />

                {/* Expense bar (Book Color) */}
                <rect
                  x={grp.expenseX}
                  y={grp.expenseY}
                  width={grp.barW}
                  height={grp.expenseH}
                  rx={grp.hasExpense ? 3 : 1}
                  fill={grp.hasExpense ? accentColor : "var(--uo-border)"}
                  fillOpacity={grp.hasExpense ? (isHighlighted ? 0.96 : 0.65) : 0.7}
                  className="transition-opacity duration-150"
                />

                {/* Month label */}
                <text
                  x={grp.centerX}
                  y={trendGeom.chartBottom + 20}
                  textAnchor="middle"
                  fontSize="11.5"
                  fontWeight={isHighlighted ? 600 : 400}
                  fill={
                    isHighlighted
                      ? "var(--uo-text-primary)"
                      : "var(--uo-text-muted)"
                  }
                >
                  {formatShortMonth(grp.pt.month, grp.pt.label)}
                </text>

                {/* Full-slot invisible hit box */}
                <rect
                  x={grp.slotX}
                  y={trendGeom.chartTop - 6}
                  width={grp.slotW}
                  height={trendGeom.viewH - (trendGeom.chartTop - 6)}
                  fill="transparent"
                />
              </g>
            );
          })}
        </svg>
      </section>

      {/* Bottom 2-Column Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left 6 cols: Full Category Breakdown */}
        <div className="lg:col-span-6 rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h3 className="text-[14px] font-semibold text-[var(--uo-text-primary)] whitespace-nowrap">
              {t("analytics.categoryRankTitle")}
            </h3>
            {categories.length > 0 && (
              <span className="text-[11px] text-[var(--uo-text-muted)] whitespace-nowrap shrink-0">
                {t("overview.clickToDrill")}
              </span>
            )}
          </div>

          {categories.length === 0 ? (
            <div className="flex-1 flex items-center justify-center py-10 text-[13px] text-[var(--uo-text-muted)]">
              {t("analytics.noData")}
            </div>
          ) : (
            <div className="space-y-1">
              {categories.map((cat) => (
                <button
                  key={cat.category}
                  type="button"
                  onClick={() => onDrillCategory(cat.category)}
                  className="group w-full rounded-lg px-2.5 py-2 -mx-2.5 hover:bg-[var(--uo-bg-subtle)] transition-colors text-left"
                >
                  <div className="flex items-center justify-between gap-2 text-[13px]">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: cat.color }}
                      />
                      <span className="font-medium text-[var(--uo-text-primary)] truncate">
                        {categoryLabel(cat.category)}
                      </span>
                      <span className="text-[11px] text-[var(--uo-text-muted)] tabular-nums whitespace-nowrap shrink-0">
                        {formatEntryCount(cat.count)}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0 tabular-nums">
                      <span className="font-medium text-[var(--uo-text-primary)]">
                        {formatMoney(cat.amount, book.currency)}
                      </span>
                      <span className="w-9 text-right text-[12px] text-[var(--uo-text-muted)]">
                        {cat.sharePct}%
                      </span>
                      <ChevronRight className="w-3.5 h-3.5 text-[var(--uo-text-muted)] opacity-0 group-hover:opacity-100 transition-opacity" />
                    </div>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full rounded-full bg-[var(--uo-bg-muted)] overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${Math.max(2, cat.sharePct)}%`,
                        backgroundColor: cat.color,
                      }}
                    />
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Right 6 cols: Top 5 Largest Expense Transactions */}
        <div className="lg:col-span-6 rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-4">
            <h3 className="text-[14px] font-semibold text-[var(--uo-text-primary)] whitespace-nowrap">
              {t("analytics.topExpensesTitle")}
            </h3>
            {stats.expense > 0 && (
              <span className="text-[11.5px] text-[var(--uo-text-muted)] tabular-nums whitespace-nowrap shrink-0">
                {formatMoney(stats.expense, book.currency)}
              </span>
            )}
          </div>

          {topExpenses.length === 0 ? (
            <div className="flex-1 flex items-center justify-center py-10 text-[13px] text-[var(--uo-text-muted)]">
              {t("analytics.noData")}
            </div>
          ) : (
            <div className="divide-y divide-[var(--uo-border)]/70">
              {topExpenses.map((tx, idx) => {
                const rank = idx + 1;
                const pctOfMonth =
                  stats.expense > 0 ? Math.round((tx.amount / stats.expense) * 100) : 0;

                return (
                  <button
                    key={tx.id}
                    type="button"
                    onClick={() => onSelectTransaction(tx.id)}
                    className="group w-full py-2.5 px-2 -mx-2 rounded-lg hover:bg-[var(--uo-bg-subtle)] transition-colors flex items-center justify-between gap-3 text-left"
                  >
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <span
                        className={`w-5 h-5 rounded-sm inline-flex items-center justify-center text-[11px] font-semibold tabular-nums shrink-0 ${
                          rank === 1
                            ? "bg-[var(--uo-accent)]/12 text-[var(--uo-accent)]"
                            : "bg-[var(--uo-bg-muted)] text-[var(--uo-text-secondary)]"
                        }`}
                      >
                        {rank}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-medium text-[var(--uo-text-primary)] truncate">
                          {tx.title}
                        </div>
                        <div className="text-[11.5px] text-[var(--uo-text-muted)] tabular-nums mt-0.5 truncate">
                          {tx.date.slice(5)} · {categoryLabel(tx.category)}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 tabular-nums">
                      <div className="text-right">
                        <div className="text-[13px] font-semibold text-[var(--uo-text-primary)]">
                          {formatMoney(tx.amount, book.currency)}
                        </div>
                        <div className="text-[11px] text-[var(--uo-text-muted)]">
                          {pctOfMonth}%
                        </div>
                      </div>
                      <ChevronRight className="w-3.5 h-3.5 text-[var(--uo-text-muted)] opacity-0 group-hover:opacity-100 transition-opacity" />
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </div>
  );
};
