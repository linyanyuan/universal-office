import React, { useMemo, useState } from "react";
import type { HostContext } from "@uoffice/plugin-sdk";
import {
  ArrowRight,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Delete,
  FilePlus2,
  MessageSquare,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { useLedgerI18n, type LedgerMessageKey } from "../i18n";
import { ledgerStore } from "../store";
import {
  BOOK_TEMPLATES,
  addDaysIso,
  evaluateMathExpr,
  getCategoryColor,
  getCurrencySymbol,
  getIsoWeekdayIndex,
  getTodayIso,
  parseIsoDateParts,
  shiftMonthKey,
} from "../templates";
import type {
  BookTemplate,
  LedgerBook,
  LedgerTransaction,
  ReimburseStatus,
  TransactionType,
} from "../types";
import { BookIcon, ReimburseBadge } from "./LedgerPrimitives";

export interface MobileLedgerViewProps {
  ctx: HostContext;
  books: LedgerBook[];
  activeBook: LedgerBook | null;
  month: string;
  onSelectBook: (bookId: string) => void;
  onChangeMonth: (month: string) => void;
  onQuickCreateTemplate: (templateId: BookTemplate["id"]) => void;
  onOpenCreateBook: () => void;
  onDeleteBook: (book: LedgerBook) => void;
  onOpenBatchReceipt: () => void;
  onGenerateReimburseNote: () => void;
}

type MobileSubTab = "transactions" | "analytics" | "budget" | "reimburse";

const WEEKDAYS_ZH = ["日", "一", "二", "三", "四", "五", "六"] as const;
const WEEKDAYS_EN = ["S", "M", "T", "W", "T", "F", "S"] as const;
const MONTHS_EN = [
  "Jan", "Feb", "Mar", "Apr", "May", "Jun",
  "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
] as const;

function formatMobileDateHeader(iso: string, locale: string): string {
  const parts = parseIsoDateParts(iso);
  if (!parts) return iso;
  const dow = getIsoWeekdayIndex(iso);
  if (locale === "en-US") return `${MONTHS_EN[parts.m - 1]} ${parts.d}`;
  return `${parts.m}月${parts.d}日 周${WEEKDAYS_ZH[dow]}`;
}

export const MobileLedgerView: React.FC<MobileLedgerViewProps> = ({
  ctx,
  books,
  activeBook,
  month,
  onSelectBook,
  onChangeMonth,
  onQuickCreateTemplate,
  onOpenCreateBook,
  onDeleteBook,
  onOpenBatchReceipt,
  onGenerateReimburseNote,
}) => {
  const { locale, t, categoryLabel, reimburseLabel, formatMonth, formatMoney } =
    useLedgerI18n(ctx);

  const [subTab, setSubTab] = useState<MobileSubTab>("transactions");
  const [searchQuery, setSearchQuery] = useState("");
  const [showBookSheet, setShowBookSheet] = useState(false);

  // 3-Second Keypad Sheet state
  const [showEntrySheet, setShowEntrySheet] = useState(false);
  const [entryType, setEntryType] = useState<TransactionType>("expense");
  const [amountExpr, setAmountExpr] = useState("0");
  const [entryCategory, setEntryCategory] = useState("");
  const [entryDate, setEntryDate] = useState(() => getTodayIso());
  const [entryTitle, setEntryTitle] = useState("");
  const [entryReimburse, setEntryReimburse] = useState(false);

  const stats = useMemo(
    () => (activeBook ? ledgerStore.getMonthStats(activeBook.id, month) : null),
    [activeBook, month, ledgerStore.getSnapshot().transactions, ledgerStore.getSnapshot().books]
  );

  const monthTxs = useMemo(
    () => (activeBook ? ledgerStore.getBookTransactions(activeBook.id, month) : []),
    [activeBook, month, ledgerStore.getSnapshot().transactions]
  );

  const categories = useMemo(
    () => (activeBook ? ledgerStore.getCategoryBreakdown(activeBook.id, month) : []),
    [activeBook, month, ledgerStore.getSnapshot().transactions]
  );

  // 7-day sparkbar anchored on today or latest tx
  const sparkbars = useMemo(() => {
    const byDate = new Map<string, number>();
    let latest: string | null = null;
    for (const tx of monthTxs) {
      if (tx.type !== "expense") continue;
      byDate.set(tx.date, (byDate.get(tx.date) ?? 0) + tx.amount);
      if (!latest || tx.date > latest) latest = tx.date;
    }
    const today = getTodayIso();
    const anchor = today.startsWith(month) ? today : (latest ?? `${month}-07`);
    const days: Array<{ date: string; label: string; amount: number; isAnchor: boolean }> = [];
    let maxAmt = 0;
    for (let offset = -6; offset <= 0; offset++) {
      const iso = addDaysIso(anchor, offset);
      const amt = byDate.get(iso) ?? 0;
      if (amt > maxAmt) maxAmt = amt;
      const dow = getIsoWeekdayIndex(iso);
      days.push({
        date: iso,
        label: locale === "en-US" ? WEEKDAYS_EN[dow] : WEEKDAYS_ZH[dow],
        amount: amt,
        isAnchor: offset === 0,
      });
    }
    return { days, maxAmt };
  }, [monthTxs, month, locale]);

  // Onboarding empty state on mobile
  if (!activeBook || !stats) {
    return (
      <div className="flex-1 min-w-0 h-full overflow-y-auto bg-[var(--uo-bg-app)] p-5 pt-[max(20px,env(safe-area-inset-top,0px))] pb-10 space-y-5">
        <div className="space-y-1.5">
          <h1 className="text-[22px] font-bold tracking-tight text-[var(--uo-text-primary)]">
            {t("empty.title")}
          </h1>
          <p className="text-body-sm text-[var(--uo-text-secondary)]">
            {t("empty.subtitle")}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-3">
          {BOOK_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => onQuickCreateTemplate(tpl.id)}
              className="p-4 rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] active:scale-[0.99] text-left flex items-center justify-between gap-3 transition-transform"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span
                  className="w-9 h-9 rounded-lg flex items-center justify-center shrink-0"
                  style={{ backgroundColor: `${tpl.color}1A`, color: tpl.color }}
                >
                  <BookIcon icon={tpl.icon} className="w-4.5 h-4.5" />
                </span>
                <div className="min-w-0">
                  <div className="text-body-sm font-semibold text-[var(--uo-text-primary)]">
                    {t(`tpl.${tpl.id}.name` as LedgerMessageKey)}
                  </div>
                  <div className="text-[12px] text-[var(--uo-text-muted)] line-clamp-1">
                    {t(`tpl.${tpl.id}.desc` as LedgerMessageKey)}
                  </div>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-[var(--uo-text-muted)] shrink-0" />
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onOpenCreateBook}
          className="w-full h-11 rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] text-body-sm font-medium text-[var(--uo-text-primary)] inline-flex items-center justify-center gap-1.5"
        >
          <Plus className="w-4 h-4 text-[var(--uo-accent)]" />
          <span>{t("empty.customBtn")}</span>
        </button>
      </div>
    );
  }

  const availableTabs: Array<{ id: MobileSubTab; label: string; badge?: number }> = [
    { id: "transactions", label: t("tab.transactions") },
  ];
  if (activeBook.modules.analytics) {
    availableTabs.push({ id: "analytics", label: t("tab.analytics") });
  }
  if (activeBook.modules.budget) {
    availableTabs.push({ id: "budget", label: t("tab.budget") });
  }
  if (activeBook.modules.reimburse) {
    availableTabs.push({
      id: "reimburse",
      label: t("tab.reimburse"),
      badge: stats.pendingReimburseCount,
    });
  }

  const effectiveTab: MobileSubTab = availableTabs.some((tb) => tb.id === subTab)
    ? subTab
    : "transactions";

  const filteredTxs = monthTxs.filter((tx) => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return (
      tx.title.toLowerCase().includes(q) ||
      categoryLabel(tx.category).toLowerCase().includes(q)
    );
  });

  const groupedTxs = (() => {
    const map = new Map<string, { date: string; items: LedgerTransaction[]; exp: number; inc: number }>();
    for (const tx of filteredTxs) {
      let g = map.get(tx.date);
      if (!g) {
        g = { date: tx.date, items: [], exp: 0, inc: 0 };
        map.set(tx.date, g);
      }
      g.items.push(tx);
      if (tx.type === "income") g.inc += tx.amount;
      else g.exp += tx.amount;
    }
    return Array.from(map.values()).sort((a, b) => b.date.localeCompare(a.date));
  })();

  const openEntrySheet = () => {
    setEntryType("expense");
    setAmountExpr("0");
    setEntryCategory(activeBook.categories.expense[0] ?? "其他支出");
    setEntryDate(getTodayIso().startsWith(month) ? getTodayIso() : `${month}-01`);
    setEntryTitle("");
    setEntryReimburse(false);
    setShowEntrySheet(true);
  };

  const handleKeypadPress = (key: string) => {
    if (key === "del") {
      setAmountExpr((prev) => (prev.length > 1 ? prev.slice(0, -1) : "0"));
      return;
    }
    if (key === "done") {
      const val = evaluateMathExpr(amountExpr);
      if (val === null || val <= 0) {
        ctx.ui.toast(t("toast.invalidInput"), "warning");
        return;
      }
      const cat =
        entryCategory ||
        (entryType === "income"
          ? activeBook.categories.income[0]
          : activeBook.categories.expense[0]) ||
        "其他支出";
      const title = entryTitle.trim() || categoryLabel(cat);
      ledgerStore.addTransactions([
        {
          bookId: activeBook.id,
          title,
          amount: val,
          category: cat,
          type: entryType,
          date: entryDate,
          source: "移动端快记",
          reimburseStatus:
            activeBook.modules.reimburse && entryType === "expense" && entryReimburse
              ? "pending"
              : "none",
        },
      ]);
      ctx.ui.toast(
        t(entryType === "income" ? "toast.addedIncome" : "toast.addedExpense", {
          amount: formatMoney(val, activeBook.currency),
        }),
        "success"
      );
      setShowEntrySheet(false);
      return;
    }

    setAmountExpr((prev) => {
      if (key === "." && /[0-9]*\.[0-9]*$/.test(prev)) return prev;
      if ((key === "+" || key === "-") && /[+-]$/.test(prev)) {
        return prev.slice(0, -1) + key;
      }
      if (prev === "0" && key !== "." && key !== "+" && key !== "-") {
        return key;
      }
      return prev.length < 18 ? prev + key : prev;
    });
  };

  const budgetDelta = stats.budget - stats.expense;
  const isOverBudget = budgetDelta < 0;
  const entryCatList =
    entryType === "income" ? activeBook.categories.income : activeBook.categories.expense;
  const liveEval = evaluateMathExpr(amountExpr);

  return (
    <div className="relative flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-[var(--uo-bg-app)]">
      {/* Top Native Header */}
      <header className="shrink-0 px-4 pt-[max(12px,env(safe-area-inset-top,0px))] pb-2 flex items-center justify-between gap-2 bg-[var(--uo-bg-app)]">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setShowBookSheet(true)}
            className="inline-flex items-center gap-1.5 min-w-0 text-[18px] font-bold tracking-tight text-[var(--uo-text-primary)] active:opacity-70"
          >
            <span style={{ color: activeBook.color }}>
              <BookIcon icon={activeBook.icon} className="w-4.5 h-4.5 shrink-0" />
            </span>
            <span className="truncate">{activeBook.name}</span>
            <ChevronDown className="w-4 h-4 text-[var(--uo-text-muted)] shrink-0" />
          </button>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          <div className="inline-flex items-center h-7 rounded-full bg-[var(--uo-bg-subtle)] border border-[var(--uo-border)] text-[11px] tabular-nums">
            <button
              type="button"
              onClick={() => onChangeMonth(shiftMonthKey(month, -1))}
              className="w-6 h-full inline-flex items-center justify-center text-[var(--uo-text-muted)]"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="px-1 font-medium text-[var(--uo-text-primary)]">
              {formatMonth(month)}
            </span>
            <button
              type="button"
              onClick={() => onChangeMonth(shiftMonthKey(month, 1))}
              className="w-6 h-full inline-flex items-center justify-center text-[var(--uo-text-muted)]"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <button
            type="button"
            onClick={() => ctx.ui.openAiSidebar()}
            aria-label={t("mobile.aiAssistant")}
            className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[var(--uo-text-secondary)] active:bg-[var(--uo-bg-muted)]"
          >
            <MessageSquare className="w-[18px] h-[18px]" />
          </button>
        </div>
      </header>

      {/* Scrollable Body */}
      <div className="flex-1 min-h-0 overflow-y-auto pb-24">
        {/* Hero Expense + 7-Day Sparkbar */}
        <section className="px-4 pt-1 pb-4 border-b border-[var(--uo-border)]">
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <div className="text-[12px] text-[var(--uo-text-muted)]">
                {t("kpi.monthlyExpense")}
              </div>
              <div className="text-[30px] leading-tight font-semibold tracking-[-0.03em] tabular-nums text-[var(--uo-text-primary)] mt-0.5 truncate">
                {formatMoney(stats.expense, activeBook.currency)}
              </div>
            </div>

            <div
              aria-label={t("mobile.sparkbarAria")}
              className="shrink-0 flex items-end gap-2 pt-1"
            >
              {sparkbars.days.map((d) => {
                const h =
                  d.amount > 0 && sparkbars.maxAmt > 0
                    ? Math.max(8, Math.round((d.amount / sparkbars.maxAmt) * 36))
                    : 4;
                return (
                  <div key={d.date} className="flex flex-col items-center gap-1">
                    <div className="h-[36px] flex items-end">
                      <div
                        className="w-[6px] rounded-full transition-all"
                        style={{
                          height: `${h}px`,
                          backgroundColor: d.isAnchor
                            ? activeBook.color
                            : d.amount > 0
                              ? "var(--uo-text-muted)"
                              : "var(--uo-border)",
                          opacity: d.isAnchor ? 1 : 0.45,
                        }}
                      />
                    </div>
                    <span
                      className="text-[10px] leading-none"
                      style={{
                        color: d.isAnchor ? activeBook.color : "var(--uo-text-muted)",
                        fontWeight: d.isAnchor ? 600 : 400,
                      }}
                    >
                      {d.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="mt-3 flex items-center justify-between gap-2 text-[12px] tabular-nums">
            <span className="text-[#0F766E] dark:text-[#34D399] font-medium">
              {t("tx.type.income")} +{formatMoney(stats.income, activeBook.currency)}
            </span>
            {activeBook.modules.budget ? (
              <span
                className={
                  isOverBudget
                    ? "text-[#DC2626] dark:text-[#F87171]"
                    : "text-[var(--uo-text-secondary)]"
                }
              >
                {isOverBudget
                  ? t("mobile.budgetOver", {
                      amount: formatMoney(Math.abs(budgetDelta), activeBook.currency, 0),
                    })
                  : t("mobile.budgetLeft", {
                      amount: formatMoney(budgetDelta, activeBook.currency, 0),
                    })}{" "}
                · {stats.pct}%
              </span>
            ) : (
              <span className="text-[var(--uo-text-secondary)]">
                {t("kpi.netBalance")} {stats.balance >= 0 ? "+" : "-"}
                {formatMoney(Math.abs(stats.balance), activeBook.currency, 0)}
              </span>
            )}
          </div>

          {activeBook.modules.budget && (
            <div className="mt-2 h-[3px] rounded-full bg-[var(--uo-bg-muted)] overflow-hidden">
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${stats.pct}%`,
                  backgroundColor: isOverBudget ? "#DC2626" : activeBook.color,
                }}
              />
            </div>
          )}
        </section>

        {/* Dynamic Sub-Tabs */}
        {availableTabs.length > 1 && (
          <div className="px-4 flex items-center gap-5 border-b border-[var(--uo-border)] overflow-x-auto no-scrollbar">
            {availableTabs.map((tb) => {
              const active = effectiveTab === tb.id;
              return (
                <button
                  key={tb.id}
                  type="button"
                  onClick={() => setSubTab(tb.id)}
                  className={`relative py-2.5 text-[13px] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? "font-semibold text-[var(--uo-text-primary)]"
                      : "text-[var(--uo-text-muted)]"
                  }`}
                >
                  <span>{tb.label}</span>
                  {typeof tb.badge === "number" && tb.badge > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full text-[10px] font-semibold bg-[#B45309]/12 text-[#B45309] dark:text-[#FBBF24]">
                      {tb.badge}
                    </span>
                  )}
                  {active && (
                    <span
                      className="absolute left-0 right-0 bottom-0 h-[2px] rounded-full"
                      style={{ backgroundColor: activeBook.color }}
                    />
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* Tab 1: Transactions Feed */}
        {effectiveTab === "transactions" && (
          <div>
            <div className="px-4 py-2.5 border-b border-[var(--uo-border)]">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--uo-text-muted)]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t("tx.searchPlaceholder")}
                  className="w-full h-9 pl-8 pr-8 rounded-lg bg-[var(--uo-bg-subtle)] text-[13px] text-[var(--uo-text-primary)] placeholder:text-[var(--uo-text-muted)] outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    className="w-6 h-6 absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex items-center justify-center text-[var(--uo-text-muted)]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {groupedTxs.length === 0 ? (
              <div className="px-4 py-14 text-center text-[13px] text-[var(--uo-text-muted)]">
                {t("tx.empty")}
              </div>
            ) : (
              groupedTxs.map((group) => (
                <div key={group.date}>
                  <div className="px-4 py-2 bg-[var(--uo-bg-subtle)] border-b border-[var(--uo-border)] flex items-center justify-between text-[12px] text-[var(--uo-text-muted)] tabular-nums">
                    <span>{formatMobileDateHeader(group.date, locale)}</span>
                    <div className="flex items-center gap-2.5">
                      {group.exp > 0 && (
                        <span>
                          {t("tx.dayExpense", {
                            amount: formatMoney(group.exp, activeBook.currency),
                          })}
                        </span>
                      )}
                      {group.inc > 0 && (
                        <span className="text-[#0F766E] dark:text-[#34D399]">
                          {t("tx.dayIncome", {
                            amount: formatMoney(group.inc, activeBook.currency),
                          })}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="divide-y divide-[var(--uo-border)]">
                    {group.items.map((tx) => (
                      <div
                        key={tx.id}
                        className="px-4 py-3 flex items-center gap-3 min-w-0"
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: getCategoryColor(tx.category) }}
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <span className="text-[14px] font-medium text-[var(--uo-text-primary)] truncate">
                              {tx.title}
                            </span>
                            {activeBook.modules.reimburse && tx.type === "expense" && (
                              <ReimburseBadge
                                status={tx.reimburseStatus}
                                label={reimburseLabel(tx.reimburseStatus)}
                              />
                            )}
                          </div>
                          <div className="text-[12px] text-[var(--uo-text-muted)] mt-0.5 truncate">
                            {categoryLabel(tx.category)}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <span
                            className={`text-[14px] font-semibold tabular-nums whitespace-nowrap ${
                              tx.type === "income"
                                ? "text-[#0F766E] dark:text-[#34D399]"
                                : "text-[var(--uo-text-primary)]"
                            }`}
                          >
                            {tx.type === "income" ? "+" : "-"}
                            {formatMoney(tx.amount, activeBook.currency)}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              if (ledgerStore.deleteTransaction(tx.id)) {
                                ctx.ui.toast(t("toast.deleted", { title: tx.title }), "info");
                              }
                            }}
                            aria-label={t("action.deleteTransaction")}
                            className="w-7 h-7 rounded-full inline-flex items-center justify-center text-[var(--uo-text-muted)] active:text-[#DC2626]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Tab 2: Mobile Analytics */}
        {effectiveTab === "analytics" && (
          <div className="p-4 space-y-3">
            {categories.length === 0 ? (
              <div className="py-12 text-center text-[13px] text-[var(--uo-text-muted)]">
                {t("analytics.noData")}
              </div>
            ) : (
              categories.map((c) => (
                <div key={c.category} className="space-y-1.5">
                  <div className="flex items-center justify-between text-[13px]">
                    <span className="flex items-center gap-2 font-medium text-[var(--uo-text-primary)]">
                      <span
                        className="w-2.5 h-2.5 rounded-full"
                        style={{ backgroundColor: c.color }}
                      />
                      <span>{categoryLabel(c.category)}</span>
                    </span>
                    <span className="tabular-nums font-semibold text-[var(--uo-text-primary)]">
                      {formatMoney(c.amount, activeBook.currency)}{" "}
                      <span className="font-normal text-[var(--uo-text-muted)]">
                        {c.sharePct}%
                      </span>
                    </span>
                  </div>
                  <div className="h-1.5 rounded-full bg-[var(--uo-bg-muted)] overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{ width: `${c.sharePct}%`, backgroundColor: c.color }}
                    />
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {/* Tab 3: Mobile Budget */}
        {effectiveTab === "budget" && (
          <div className="p-4 space-y-3">
            <div className="p-4 rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] space-y-2">
              <div className="text-[12px] text-[var(--uo-text-secondary)]">
                {t("kpi.budgetProgress")}
              </div>
              <div className="text-[22px] font-semibold tabular-nums text-[var(--uo-text-primary)]">
                {formatMoney(stats.expense, activeBook.currency)}{" "}
                <span className="text-[13px] font-normal text-[var(--uo-text-muted)]">
                  / {formatMoney(stats.budget, activeBook.currency, 0)}
                </span>
              </div>
              <div className="text-[12px] text-[var(--uo-text-secondary)] tabular-nums">
                {t("kpi.dailySafe", {
                  days: stats.daysRemaining,
                  amount: formatMoney(stats.dailySafeSpend, activeBook.currency, 0),
                })}
              </div>
            </div>
          </div>
        )}

        {/* Tab 4: Mobile Reimburse */}
        {effectiveTab === "reimburse" && (
          <div className="p-4 space-y-3">
            <button
              type="button"
              onClick={onGenerateReimburseNote}
              className="w-full h-10 rounded-xl bg-[var(--uo-accent)] text-white text-[13px] font-medium inline-flex items-center justify-center gap-1.5"
            >
              <FilePlus2 className="w-4 h-4" />
              <span>{t("action.generateReimburseNote")}</span>
            </button>

            <div className="divide-y divide-[var(--uo-border)] rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-surface)] overflow-hidden">
              {monthTxs
                .filter((tx) => tx.type === "expense" && tx.reimburseStatus !== "none")
                .map((tx) => {
                  const nextStatus: ReimburseStatus =
                    tx.reimburseStatus === "pending"
                      ? "submitted"
                      : tx.reimburseStatus === "submitted"
                        ? "reimbursed"
                        : "pending";
                  return (
                    <div
                      key={tx.id}
                      className="p-3.5 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-[13px] font-medium text-[var(--uo-text-primary)] truncate">
                          {tx.title}
                        </div>
                        <div className="mt-1 flex items-center gap-2">
                          <ReimburseBadge
                            status={tx.reimburseStatus}
                            label={reimburseLabel(tx.reimburseStatus)}
                          />
                          <span className="text-[11px] text-[var(--uo-text-muted)] tabular-nums">
                            {tx.date}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span className="text-[13px] font-semibold tabular-nums text-[var(--uo-text-primary)]">
                          {formatMoney(tx.amount, activeBook.currency)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            ledgerStore.updateTransaction(tx.id, {
                              reimburseStatus: nextStatus,
                            })
                          }
                          className="text-[11px] font-medium text-[var(--uo-accent)]"
                        >
                          {tx.reimburseStatus === "pending"
                            ? t("reimburseView.actionSubmit")
                            : tx.reimburseStatus === "submitted"
                              ? t("reimburseView.actionSettle")
                              : t("reimburseView.actionRevert")}
                        </button>
                      </div>
                    </div>
                  );
                })}
            </div>
          </div>
        )}
      </div>

      {/* Floating Primary Action Pill */}
      <button
        type="button"
        onClick={openEntrySheet}
        className="absolute right-4 bottom-4 z-20 h-11 px-4 rounded-full bg-[var(--uo-accent)] text-white shadow-lg inline-flex items-center gap-1.5 text-[14px] font-medium active:scale-[0.97] transition-transform"
      >
        <Plus className="w-4 h-4 stroke-[2.25]" />
        <span>{t("action.addTransaction")}</span>
      </button>

      {/* Book Switcher Bottom Sheet */}
      {showBookSheet && (
        <div
          onClick={() => setShowBookSheet(false)}
          className="fixed inset-0 z-50 bg-black/35 flex items-end justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-2xl bg-[var(--uo-bg-elevated)] border-t border-[var(--uo-border)] p-4 pb-[max(16px,env(safe-area-inset-bottom,0px))] space-y-3 animate-fade-slide"
          >
            <div className="flex items-center justify-between">
              <span className="text-[15px] font-semibold text-[var(--uo-text-primary)]">
                {t("mobile.switchBook")}
              </span>
              <button
                type="button"
                onClick={() => setShowBookSheet(false)}
                className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[var(--uo-text-muted)]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-1.5 max-h-64 overflow-y-auto">
              {books.map((b) => {
                const active = b.id === activeBook.id;
                return (
                  <div
                    key={b.id}
                    onClick={() => {
                      onSelectBook(b.id);
                      setShowBookSheet(false);
                    }}
                    className={`w-full p-3 rounded-xl border flex items-center justify-between gap-2 cursor-pointer ${
                      active
                        ? "border-[var(--uo-accent)] bg-[var(--uo-accent)]/8"
                        : "border-[var(--uo-border)] bg-[var(--uo-bg-surface)]"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                        style={{ backgroundColor: `${b.color}1A`, color: b.color }}
                      >
                        <BookIcon icon={b.icon} className="w-4 h-4" />
                      </span>
                      <span className="text-[14px] font-medium text-[var(--uo-text-primary)] truncate">
                        {b.name}
                      </span>
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[12px] tabular-nums text-[var(--uo-text-muted)]">
                        {formatMoney(
                          ledgerStore.getBookMonthlyExpense(b.id, month),
                          b.currency,
                          0
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setShowBookSheet(false);
                          onDeleteBook(b);
                        }}
                        aria-label={t("bookSettings.deleteBookBtn")}
                        className="w-7 h-7 rounded-full inline-flex items-center justify-center text-[var(--uo-text-muted)] active:text-[#DC2626]"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
            <button
              type="button"
              onClick={() => {
                setShowBookSheet(false);
                onOpenCreateBook();
              }}
              className="w-full h-10 rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] text-[13px] font-medium text-[var(--uo-accent)] inline-flex items-center justify-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              <span>{t("sidebar.newBookBtn")}</span>
            </button>
          </div>
        </div>
      )}

      {/* 3-Second Financial Calculator Keypad Bottom Sheet */}
      {showEntrySheet && (
        <div
          onClick={() => setShowEntrySheet(false)}
          className="fixed inset-0 z-50 bg-black/35 flex items-end justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-[24px] bg-[var(--uo-bg-elevated)] border-t border-[var(--uo-border)] p-4 pb-[max(16px,env(safe-area-inset-bottom,0px))] flex flex-col gap-3 animate-fade-slide"
          >
            {/* Top Bar */}
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex p-0.5 rounded-lg bg-[var(--uo-bg-muted)]">
                <button
                  type="button"
                  onClick={() => {
                    setEntryType("expense");
                    setEntryCategory(activeBook.categories.expense[0] ?? "其他支出");
                  }}
                  className={`px-3.5 py-1 rounded-md text-[13px] font-medium ${
                    entryType === "expense"
                      ? "bg-[var(--uo-bg-surface)] text-[var(--uo-text-primary)] shadow-2xs"
                      : "text-[var(--uo-text-muted)]"
                  }`}
                >
                  {t("tx.type.expense")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEntryType("income");
                    setEntryCategory(activeBook.categories.income[0] ?? "其他收入");
                    setEntryReimburse(false);
                  }}
                  className={`px-3.5 py-1 rounded-md text-[13px] font-medium ${
                    entryType === "income"
                      ? "bg-[var(--uo-bg-surface)] text-[#0F766E] dark:text-[#34D399] shadow-2xs"
                      : "text-[var(--uo-text-muted)]"
                  }`}
                >
                  {t("tx.type.income")}
                </button>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    setShowEntrySheet(false);
                    onOpenBatchReceipt();
                  }}
                  className="h-8 px-2.5 rounded-full bg-[var(--uo-accent)]/10 text-[var(--uo-accent)] text-[12px] font-medium inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>{t("mobile.scanReceipt")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowEntrySheet(false)}
                  className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[var(--uo-text-muted)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Amount Readout */}
            <div className="px-3.5 py-2.5 rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] flex items-baseline justify-between gap-2">
              <span className="text-[16px] font-medium text-[var(--uo-text-muted)]">
                {getCurrencySymbol(activeBook.currency)}
              </span>
              <div className="text-right min-w-0">
                <div
                  className={`text-[28px] leading-tight font-semibold tracking-tight tabular-nums truncate ${
                    entryType === "income"
                      ? "text-[#0F766E] dark:text-[#34D399]"
                      : "text-[var(--uo-text-primary)]"
                  }`}
                >
                  {amountExpr}
                </div>
                {/[+-]/.test(amountExpr.slice(1)) && liveEval !== null && liveEval > 0 && (
                  <div className="text-[11px] font-mono tabular-nums text-[var(--uo-accent)]">
                    = {formatMoney(liveEval, activeBook.currency)}
                  </div>
                )}
              </div>
            </div>

            {/* Category Grid */}
            <div className="grid grid-cols-4 gap-1.5 max-h-28 overflow-y-auto">
              {entryCatList.map((cat) => {
                const active = entryCategory === cat;
                const col = getCategoryColor(cat);
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setEntryCategory(cat)}
                    className={`py-2 px-1 rounded-xl border flex flex-col items-center gap-1 transition-colors ${
                      active
                        ? "border-[var(--uo-accent)] bg-[var(--uo-accent)]/10"
                        : "border-[var(--uo-border)] bg-[var(--uo-bg-subtle)]"
                    }`}
                  >
                    <span
                      className="w-3 h-3 rounded-full"
                      style={{ backgroundColor: col }}
                    />
                    <span className="text-[11px] font-medium text-[var(--uo-text-primary)] truncate max-w-full">
                      {categoryLabel(cat)}
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Compact Metadata Row */}
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={entryTitle}
                onChange={(e) => setEntryTitle(e.target.value)}
                placeholder={t("mobile.notePlaceholder")}
                className="flex-1 min-w-0 h-9 px-3 rounded-lg border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] text-[13px] text-[var(--uo-text-primary)] placeholder:text-[var(--uo-text-muted)] outline-none"
              />
              <input
                type="date"
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
                className="h-9 px-2 rounded-lg border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] text-[12px] font-mono tabular-nums text-[var(--uo-text-primary)] outline-none shrink-0"
              />
              {activeBook.modules.reimburse && entryType === "expense" && (
                <button
                  type="button"
                  onClick={() => setEntryReimburse((v) => !v)}
                  className={`h-9 px-2.5 rounded-lg border text-[12px] font-medium whitespace-nowrap shrink-0 ${
                    entryReimburse
                      ? "border-[#B45309] bg-[#B45309]/10 text-[#B45309] dark:text-[#FBBF24]"
                      : "border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] text-[var(--uo-text-secondary)]"
                  }`}
                >
                  {t("reimburse.pending")}
                </button>
              )}
            </div>

            {/* Built-in 4x4 Financial Keypad */}
            <div className="grid grid-cols-4 gap-1.5 text-[17px] font-medium tabular-nums select-none">
              {["1", "2", "3", "+", "4", "5", "6", "-", "7", "8", "9", "del"].map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => handleKeypadPress(k)}
                  className="h-11 rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] active:bg-[var(--uo-bg-muted)] text-[var(--uo-text-primary)] flex items-center justify-center transition-colors"
                >
                  {k === "del" ? <Delete className="w-4.5 h-4.5" /> : k}
                </button>
              ))}
              <button
                type="button"
                onClick={() => handleKeypadPress("0")}
                className="col-span-2 h-11 rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] active:bg-[var(--uo-bg-muted)] text-[var(--uo-text-primary)] flex items-center justify-center"
              >
                0
              </button>
              <button
                type="button"
                onClick={() => handleKeypadPress(".")}
                className="h-11 rounded-xl border border-[var(--uo-border)] bg-[var(--uo-bg-subtle)] active:bg-[var(--uo-bg-muted)] text-[var(--uo-text-primary)] flex items-center justify-center"
              >
                .
              </button>
              <button
                type="button"
                onClick={() => handleKeypadPress("done")}
                className="h-11 rounded-xl bg-[var(--uo-accent)] text-white text-[14px] font-semibold active:opacity-85 flex items-center justify-center"
              >
                {t("mobile.done")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
