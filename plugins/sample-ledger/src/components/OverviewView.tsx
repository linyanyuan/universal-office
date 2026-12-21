import React, { useMemo, useState } from "react";
import type { HostContext } from "@uoffice/plugin-sdk";
import { ArrowRight, ChevronRight, FileText } from "lucide-react";
import { useLedgerI18n } from "../i18n";
import { getCategoryColor } from "../templates";
import type {
  BookTabId,
  CategoryBreakdownItem,
  DailyExpensePoint,
  LedgerBook,
  LedgerTransaction,
  MonthStats,
} from "../types";
import { ReimburseBadge } from "./LedgerPrimitives";

export interface OverviewViewProps {
  ctx: HostContext;
  book: LedgerBook;
  month: string;
  stats: MonthStats;
  dailyPoints: DailyExpensePoint[];
  categories: CategoryBreakdownItem[];
  recentTransactions: LedgerTransaction[];
  pendingReimbursements: LedgerTransaction[];
  onDrillCategory: (category: string) => void;
  onSelectTransaction: (txId: string) => void;
  onSwitchTab: (tab: BookTabId) => void;
  onGenerateReimburseNote: () => void;
}

export const OverviewView: React.FC<OverviewViewProps> = ({
  ctx,
  book,
  stats,
  dailyPoints,
  categories,
  recentTransactions,
  pendingReimbursements,
  onDrillCategory,
  onSelectTransaction,
  onSwitchTab,
  onGenerateReimburseNote,
}) => {
  const { locale, t, categoryLabel, reimburseLabel, formatMoney } = useLedgerI18n(ctx);
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);

  const accentColor = book.color || "var(--uo-accent)";

  const avgDailyExpense =
    stats.daysElapsed > 0 ? stats.expense / stats.daysElapsed : 0;

  const savingsRate =
    stats.income > 0
      ? Math.max(0, Math.min(100, Math.round(((stats.income - stats.expense) / stats.income) * 100)))
      : 0;

  const rawBudgetPct =
    stats.budget > 0 ? Math.round((stats.expense / stats.budget) * 100) : 0;
  const isOverBudget = stats.budget > 0 && stats.expense > stats.budget;
  const isNearBudget = !isOverBudget && rawBudgetPct >= 85;
  const elapsedPct = Math.max(
    0,
    Math.min(100, Math.round((stats.daysElapsed / Math.max(1, stats.daysInMonth)) * 100))
  );

  // Daily spending rhythm SVG geometry
  const rhythmPaceValue = useMemo(() => {
    if (book.modules.budget && stats.budget > 0) {
      return stats.budget / Math.max(1, stats.daysInMonth);
    }
    return avgDailyExpense;
  }, [book.modules.budget, stats.budget, stats.daysInMonth, avgDailyExpense]);

  const chartGeom = useMemo(() => {
    const viewW = 960;
    const viewH = 132;
    const padX = 8;
    const chartTop = 14;
    const chartBottom = 106;
    const plotW = viewW - padX * 2;
    const plotH = chartBottom - chartTop;

    const maxAmount = dailyPoints.reduce((acc, p) => Math.max(acc, p.amount), 0);
    const maxScale = Math.max(1, maxAmount, rhythmPaceValue > 0 ? rhythmPaceValue * 1.15 : 0);

    const count = Math.max(1, dailyPoints.length);
    const slotW = plotW / count;
    const barW = Math.max(8, Math.min(20, slotW * 0.58));

    const todayPoint = dailyPoints.find((p) => p.isToday);
    const todayDay = todayPoint?.day ?? -1;

    const bars = dailyPoints.map((pt, idx) => {
      const slotX = padX + idx * slotW;
      const barX = slotX + (slotW - barW) / 2;
      const hasSpend = pt.amount > 0;
      const barH = hasSpend ? Math.max(3, (pt.amount / maxScale) * plotH) : 2;
      const barY = chartBottom - barH;

      const isStandardTick = pt.day === 1 || pt.day % 5 === 0 || pt.day === count;
      const tooCloseToToday = todayDay > 0 && !pt.isToday && Math.abs(pt.day - todayDay) === 1;
      const showLabel = pt.isToday || (isStandardTick && !tooCloseToToday);

      return {
        pt,
        slotX,
        slotW,
        barX,
        barY,
        barW,
        barH,
        centerX: slotX + slotW / 2,
        hasSpend,
        showLabel,
      };
    });

    const paceY =
      rhythmPaceValue > 0
        ? Math.max(chartTop + 2, Math.min(chartBottom - 4, chartBottom - (rhythmPaceValue / maxScale) * plotH))
        : null;

    return {
      viewW,
      viewH,
      padX,
      chartTop,
      chartBottom,
      plotW,
      plotH,
      paceY,
      bars,
    };
  }, [dailyPoints, rhythmPaceValue]);

  const hoveredPoint = useMemo(
    () => (hoveredDate ? dailyPoints.find((p) => p.date === hoveredDate) ?? null : null),
    [dailyPoints, hoveredDate]
  );

  const topCategories = useMemo(() => categories.slice(0, 5), [categories]);
  const topPendingReimburse = useMemo(
    () => pendingReimbursements.slice(0, 4),
    [pendingReimbursements]
  );
  const topRecentTxs = useMemo(() => recentTransactions.slice(0, 5), [recentTransactions]);

  const formatEntryCount = (count: number) =>
    locale === "en-US" ? `${count} ${count === 1 ? "entry" : "entries"}` : `${count} 笔`;

  return (
    <div className="p-6 space-y-5 max-w-[1280px] mx-auto">
      {/* Top 3-Column Architectural Hairline KPI Strip */}
      <section className="rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] grid grid-cols-1 md:grid-cols-3 divide-y md:divide-y-0 md:divide-x divide-[var(--uo-border)]">
        {/* Col 1: Monthly Expense */}
        <div className="p-5 flex flex-col justify-between gap-3 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-[var(--uo-text-secondary)] whitespace-nowrap">
              {t("kpi.monthlyExpense")}
            </span>
            {stats.momDeltaPct !== null && (
              <span
                className={`inline-flex items-center px-1.5 py-0.5 rounded-xs text-[11px] font-medium tabular-nums whitespace-nowrap shrink-0 ${
                  stats.momDeltaPct > 0
                    ? "bg-[#DC2626]/10 text-[#DC2626] dark:bg-[#F87171]/15 dark:text-[#F87171]"
                    : "bg-[#0F766E]/10 text-[#0F766E] dark:bg-[#34D399]/15 dark:text-[#34D399]"
                }`}
              >
                {t("kpi.momDelta", {
                  delta: `${stats.momDeltaPct > 0 ? "+" : ""}${stats.momDeltaPct}%`,
                })}
              </span>
            )}
          </div>
          <div className="text-[28px] leading-[1.15] font-semibold tracking-[-0.03em] tabular-nums text-[var(--uo-text-primary)] truncate">
            {formatMoney(stats.expense, book.currency)}
          </div>
          <div className="text-[12px] text-[var(--uo-text-muted)] tabular-nums truncate">
            {t("kpi.expenseSummary", {
              count: stats.expenseCount,
              daily: formatMoney(avgDailyExpense, book.currency, 0),
            })}
          </div>
        </div>

        {/* Col 2: Monthly Income */}
        <div className="p-5 flex flex-col justify-between gap-3 min-w-0">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-medium text-[var(--uo-text-secondary)] whitespace-nowrap">
              {t("kpi.monthlyIncome")}
            </span>
          </div>
          <div className="text-[28px] leading-[1.15] font-semibold tracking-[-0.03em] tabular-nums text-[#0F766E] dark:text-[#34D399] truncate">
            {formatMoney(stats.income, book.currency)}
          </div>
          <div className="text-[12px] text-[var(--uo-text-muted)] tabular-nums truncate">
            {t("kpi.incomeSummary", {
              count: stats.incomeCount,
              rate: savingsRate,
            })}
          </div>
        </div>

        {/* Col 3: Adaptive Budget Progress OR Net Balance */}
        {book.modules.budget ? (
          <div className="p-5 flex flex-col justify-between gap-3 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-[var(--uo-text-secondary)] whitespace-nowrap">
                {t("kpi.budgetProgress")}
              </span>
              <span
                className={`text-[12px] font-semibold tabular-nums whitespace-nowrap shrink-0 ${
                  isOverBudget
                    ? "text-[#DC2626] dark:text-[#F87171]"
                    : isNearBudget
                      ? "text-[#B45309] dark:text-[#FBBF24]"
                      : "text-[var(--uo-text-primary)]"
                }`}
              >
                {rawBudgetPct}%
              </span>
            </div>

            <div className="py-1.5">
              <div className="relative h-1.5 w-full rounded-full bg-[var(--uo-bg-muted)]">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${Math.min(100, stats.pct)}%`,
                    backgroundColor: isOverBudget
                      ? "#DC2626"
                      : isNearBudget
                        ? "#D97706"
                        : accentColor,
                  }}
                />
                <div
                  title={t("budget.todayMarker", { pct: elapsedPct })}
                  className="absolute top-[-3px] bottom-[-3px] w-[2px] rounded-full bg-[var(--uo-text-primary)]/75 pointer-events-none"
                  style={{ left: `calc(${elapsedPct}% - 1px)` }}
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 text-[12px] tabular-nums">
              <span className="text-[var(--uo-text-muted)] truncate">
                {t("kpi.budgetLimit", {
                  amount: formatMoney(stats.budget, book.currency, 0),
                })}
              </span>
              {isOverBudget ? (
                <span className="text-[#DC2626] dark:text-[#F87171] font-medium whitespace-nowrap shrink-0">
                  {t("kpi.overBudgetBy", {
                    amount: formatMoney(stats.expense - stats.budget, book.currency, 0),
                  })}
                </span>
              ) : (
                <span className="text-[var(--uo-text-secondary)] whitespace-nowrap shrink-0">
                  {t("kpi.dailySafe", {
                    days: stats.daysRemaining,
                    amount: formatMoney(stats.dailySafeSpend, book.currency, 0),
                  })}
                </span>
              )}
            </div>
          </div>
        ) : (
          <div className="p-5 flex flex-col justify-between gap-3 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[12px] font-medium text-[var(--uo-text-secondary)] whitespace-nowrap">
                {t("kpi.netBalance")}
              </span>
              <span className="inline-flex items-center px-1.5 py-0.5 rounded-xs text-[11px] font-medium bg-[var(--uo-bg-muted)] text-[var(--uo-text-muted)] whitespace-nowrap shrink-0">
                {t("kpi.budgetUnsetBadge")}
              </span>
            </div>

            <div
              className={`text-[28px] leading-[1.15] font-semibold tracking-[-0.03em] tabular-nums truncate ${
                stats.balance > 0
                  ? "text-[#0F766E] dark:text-[#34D399]"
                  : stats.balance < 0
                    ? "text-[#DC2626] dark:text-[#F87171]"
                    : "text-[var(--uo-text-primary)]"
              }`}
            >
              {stats.balance > 0 ? "+" : stats.balance < 0 ? "-" : ""}
              {formatMoney(Math.abs(stats.balance), book.currency)}
            </div>

            <div className="flex items-center justify-between gap-2 text-[12px]">
              <span className="text-[var(--uo-text-muted)] truncate">
                {t("kpi.netBalanceDesc")}
              </span>
              <button
                type="button"
                onClick={() => onSwitchTab("settings")}
                className="text-[var(--uo-accent)] hover:underline font-medium whitespace-nowrap shrink-0 transition-colors"
              >
                {t("kpi.enableBudgetHint")}
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Middle Full-Width Daily Spending Rhythm SVG Chart */}
      <section className="rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] p-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div className="min-w-0">
            <h3 className="text-[14px] font-semibold text-[var(--uo-text-primary)] leading-snug">
              {t("overview.rhythmTitle")}
            </h3>
            <p className="text-[12px] text-[var(--uo-text-muted)] mt-0.5 truncate">
              {t("overview.rhythmSubtitle", { book: book.name })}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 min-h-[26px]">
            {hoveredPoint ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] text-[12px] font-medium text-[var(--uo-text-primary)] tabular-nums whitespace-nowrap shrink-0">
                <span
                  className="w-1.5 h-1.5 rounded-full shrink-0"
                  style={{ backgroundColor: accentColor }}
                />
                <span>{hoveredPoint.date.slice(5)}:</span>
                <span className="font-semibold">
                  {formatMoney(hoveredPoint.amount, book.currency)}
                </span>
                <span className="text-[var(--uo-text-muted)]">·</span>
                <span className="text-[var(--uo-text-secondary)]">
                  {formatEntryCount(hoveredPoint.count)}
                </span>
              </span>
            ) : (
              rhythmPaceValue > 0 && (
                <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] text-[11px] text-[var(--uo-text-secondary)] tabular-nums whitespace-nowrap shrink-0">
                  <span className="w-3 border-t border-dashed border-[var(--uo-text-muted)]" />
                  {t("overview.rhythmPaceLine", {
                    amount: formatMoney(rhythmPaceValue, book.currency, 0),
                  })}
                </span>
              )
            )}
          </div>
        </div>

        <svg
          viewBox={`0 0 ${chartGeom.viewW} ${chartGeom.viewH}`}
          className="w-full h-[136px] select-none overflow-visible"
          role="img"
          aria-label={t("overview.rhythmTitle")}
          onMouseLeave={() => setHoveredDate(null)}
        >
          {/* Baseline hairline */}
          <line
            x1={chartGeom.padX}
            y1={chartGeom.chartBottom}
            x2={chartGeom.viewW - chartGeom.padX}
            y2={chartGeom.chartBottom}
            stroke="var(--uo-border)"
            strokeWidth="1"
          />

          {/* Pace reference line (daily budget pace or daily average) */}
          {chartGeom.paceY !== null && (
            <line
              x1={chartGeom.padX}
              y1={chartGeom.paceY}
              x2={chartGeom.viewW - chartGeom.padX}
              y2={chartGeom.paceY}
              stroke="var(--uo-text-muted)"
              strokeWidth="1"
              strokeDasharray="4 4"
              strokeOpacity="0.5"
            />
          )}

          {/* Bars and interactive hover targets */}
          {chartGeom.bars.map((item) => {
            const isHovered = hoveredDate === item.pt.date;
            const barFill = isHovered
              ? accentColor
              : item.pt.isToday
                ? accentColor
                : item.hasSpend
                  ? "var(--uo-text-secondary)"
                  : "var(--uo-border)";
            const barOpacity = isHovered
              ? 1
              : item.pt.isToday
                ? 0.92
                : item.hasSpend
                  ? 0.34
                  : 0.7;

            return (
              <g
                key={item.pt.date}
                onMouseEnter={() => setHoveredDate(item.pt.date)}
                className="cursor-pointer"
              >
                {isHovered && (
                  <rect
                    x={item.slotX + 1}
                    y={chartGeom.chartTop - 4}
                    width={Math.max(4, item.slotW - 2)}
                    height={chartGeom.plotH + 4}
                    rx="4"
                    fill="var(--uo-bg-muted)"
                    fillOpacity="0.65"
                  />
                )}
                <rect
                  x={item.barX}
                  y={item.barY}
                  width={item.barW}
                  height={item.barH}
                  rx={item.hasSpend ? 2.5 : 1}
                  fill={barFill}
                  fillOpacity={barOpacity}
                  className="transition-opacity duration-150"
                />
                {item.showLabel && (
                  <text
                    x={item.centerX}
                    y={chartGeom.chartBottom + 16}
                    textAnchor="middle"
                    fontSize="10.5"
                    fontWeight={item.pt.isToday || isHovered ? 600 : 400}
                    fill={
                      item.pt.isToday || isHovered
                        ? accentColor
                        : "var(--uo-text-muted)"
                    }
                    style={{ fontVariantNumeric: "tabular-nums" }}
                  >
                    {item.pt.day}
                  </text>
                )}
                {/* Full-slot invisible hit box */}
                <rect
                  x={item.slotX}
                  y={chartGeom.chartTop - 6}
                  width={item.slotW}
                  height={chartGeom.viewH - (chartGeom.chartTop - 6)}
                  fill="transparent"
                />
              </g>
            );
          })}
        </svg>
      </section>

      {/* Bottom 2-Column Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* Left 6 cols: Category Breakdown */}
        <div className="lg:col-span-6 rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] p-5 flex flex-col">
          <div className="flex items-center justify-between gap-2 mb-4">
            <div className="flex items-center gap-2 min-w-0">
              <h3 className="text-[14px] font-semibold text-[var(--uo-text-primary)] whitespace-nowrap">
                {t("overview.categoryTitle")}
              </h3>
              {categories.length > 0 && (
                <span className="inline-flex items-center px-1.5 py-0.5 rounded-xs text-[11px] bg-[var(--uo-bg-muted)] text-[var(--uo-text-muted)] tabular-nums whitespace-nowrap shrink-0">
                  {t("overview.activeCategories", { count: categories.length })}
                </span>
              )}
            </div>
            {categories.length > 0 && (
              <span className="text-[11px] text-[var(--uo-text-muted)] whitespace-nowrap shrink-0">
                {t("overview.clickToDrill")}
              </span>
            )}
          </div>

          {categories.length === 0 ? (
            <div className="flex-1 flex items-center justify-center py-10 px-4 text-center">
              <p className="text-[13px] text-[var(--uo-text-muted)] max-w-[320px] leading-relaxed">
                {t("overview.emptyMonth")}
              </p>
            </div>
          ) : (
            <div className="flex-1 flex flex-col">
              {/* Segmented Stacked Bar */}
              <div className="h-2.5 w-full rounded-full overflow-hidden flex gap-[2px] bg-[var(--uo-bg-muted)] mb-4">
                {categories.map((cat) => (
                  <button
                    key={cat.category}
                    type="button"
                    onClick={() => onDrillCategory(cat.category)}
                    title={`${categoryLabel(cat.category)} · ${formatMoney(cat.amount, book.currency)} (${cat.sharePct}%)`}
                    className="h-full transition-opacity hover:opacity-80 first:rounded-l-full last:rounded-r-full"
                    style={{
                      width: `${Math.max(1.5, cat.sharePct)}%`,
                      backgroundColor: cat.color,
                    }}
                  />
                ))}
              </div>

              {/* Top 5 Category Rows */}
              <div className="space-y-1">
                {topCategories.map((cat) => (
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
                    <div className="mt-1.5 h-1 w-full rounded-full bg-[var(--uo-bg-muted)] overflow-hidden">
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
            </div>
          )}
        </div>

        {/* Right 6 cols: Adaptive Pending Reimbursements OR Recent Transactions */}
        {book.modules.reimburse ? (
          <div className="lg:col-span-6 rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] p-5 flex flex-col justify-between">
            <div>
              <div className="flex items-center justify-between gap-2 mb-4">
                <div className="flex items-center gap-2 min-w-0">
                  <h3 className="text-[14px] font-semibold text-[var(--uo-text-primary)] whitespace-nowrap">
                    {t("overview.reimburseTitle")}
                  </h3>
                  <span className="inline-flex items-center px-1.5 py-0.5 rounded-xs text-[11px] font-medium bg-[#B45309]/10 text-[#B45309] dark:bg-[#FBBF24]/15 dark:text-[#FBBF24] tabular-nums whitespace-nowrap shrink-0">
                    {t("overview.pendingCountBadge", {
                      count: pendingReimbursements.length,
                    })}
                  </span>
                </div>
                <span className="text-[14px] font-semibold text-[var(--uo-text-primary)] tabular-nums whitespace-nowrap shrink-0">
                  {formatMoney(stats.pendingReimburseAmount, book.currency)}
                </span>
              </div>

              {topPendingReimburse.length === 0 ? (
                <div className="py-10 text-center text-[13px] text-[var(--uo-text-muted)]">
                  {t("reimburseView.emptyCol")}
                </div>
              ) : (
                <div className="divide-y divide-[var(--uo-border)]/70">
                  {topPendingReimburse.map((tx) => (
                    <button
                      key={tx.id}
                      type="button"
                      onClick={() => onSelectTransaction(tx.id)}
                      className="w-full py-2.5 px-2 -mx-2 rounded-lg hover:bg-[var(--uo-bg-subtle)] transition-colors flex items-center justify-between gap-3 text-left"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="text-[13px] font-medium text-[var(--uo-text-primary)] truncate">
                            {tx.title}
                          </span>
                          <ReimburseBadge
                            status={tx.reimburseStatus}
                            label={reimburseLabel(tx.reimburseStatus)}
                          />
                        </div>
                        <div className="text-[11.5px] text-[var(--uo-text-muted)] tabular-nums mt-0.5 truncate">
                          {tx.date.slice(5)} · {categoryLabel(tx.category)}
                        </div>
                      </div>
                      <span className="text-[13px] font-medium text-[var(--uo-text-primary)] tabular-nums whitespace-nowrap shrink-0">
                        {formatMoney(tx.amount, book.currency)}
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-3.5 mt-3 border-t border-[var(--uo-border)] flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => onSwitchTab("reimburse")}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] hover:bg-[var(--uo-bg-muted)] text-[12px] font-medium text-[var(--uo-text-primary)] whitespace-nowrap shrink-0 transition-colors"
              >
                <span>{t("overview.goReimburseBoard")}</span>
                <ArrowRight className="w-3.5 h-3.5 text-[var(--uo-text-muted)]" />
              </button>
              <button
                type="button"
                onClick={onGenerateReimburseNote}
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border border-[var(--uo-accent)]/30 bg-[var(--uo-accent)]/10 hover:bg-[var(--uo-accent)]/15 text-[12px] font-medium text-[var(--uo-accent)] whitespace-nowrap shrink-0 transition-colors"
              >
                <FileText className="w-3.5 h-3.5 shrink-0" />
                <span>{t("action.generateReimburseNote")}</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="lg:col-span-6 rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] p-5 flex flex-col">
            <div className="flex items-center justify-between gap-2 mb-4">
              <h3 className="text-[14px] font-semibold text-[var(--uo-text-primary)] whitespace-nowrap">
                {t("overview.recentTitle")}
              </h3>
              <button
                type="button"
                onClick={() => onSwitchTab("transactions")}
                className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--uo-accent)] hover:underline whitespace-nowrap shrink-0"
              >
                <span>{t("action.viewAll")}</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {topRecentTxs.length === 0 ? (
              <div className="flex-1 flex items-center justify-center py-10 text-[13px] text-[var(--uo-text-muted)]">
                {t("tx.empty")}
              </div>
            ) : (
              <div className="divide-y divide-[var(--uo-border)]/70">
                {topRecentTxs.map((tx) => {
                  const isIncome = tx.type === "income";
                  return (
                    <button
                      key={tx.id}
                      type="button"
                      onClick={() => onSelectTransaction(tx.id)}
                      className="w-full py-2.5 px-2 -mx-2 rounded-lg hover:bg-[var(--uo-bg-subtle)] transition-colors flex items-center justify-between gap-3 text-left"
                    >
                      <div className="flex items-center gap-2.5 min-w-0 flex-1">
                        <span
                          className="w-2 h-2 rounded-full shrink-0"
                          style={{ backgroundColor: getCategoryColor(tx.category) }}
                        />
                        <div className="min-w-0 flex-1">
                          <div className="text-[13px] font-medium text-[var(--uo-text-primary)] truncate">
                            {tx.title}
                          </div>
                          <div className="text-[11.5px] text-[var(--uo-text-muted)] tabular-nums mt-0.5 truncate">
                            {tx.date.slice(5)} · {categoryLabel(tx.category)}
                          </div>
                        </div>
                      </div>
                      <span
                        className={`text-[13px] font-medium tabular-nums whitespace-nowrap shrink-0 ${
                          isIncome
                            ? "text-[#0F766E] dark:text-[#34D399]"
                            : "text-[var(--uo-text-primary)]"
                        }`}
                      >
                        {isIncome ? "+" : "-"}
                        {formatMoney(tx.amount, book.currency)}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
};
