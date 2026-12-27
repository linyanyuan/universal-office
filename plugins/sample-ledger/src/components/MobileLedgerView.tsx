import React, { useEffect, useMemo, useRef, useState } from "react";
import type { HostContext } from "@uoffice/plugin-sdk";
import {
  ArrowRight,
  Camera,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Delete,
  FilePlus2,
  Plus,
  Search,
  Sparkles,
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
  openEntrySignal?: number;
  hasParentModalOpen?: boolean;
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

function formatCompactMobileMonth(month: string, locale: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return month;
  const y = Number(match[1]);
  const m = Number(match[2]);
  if (m < 1 || m > 12) return month;
  if (y === new Date().getFullYear()) {
    return locale === "en-US" ? MONTHS_EN[m - 1] : `${m}月`;
  }
  const yy = String(y).slice(-2);
  return locale === "en-US" ? `${MONTHS_EN[m - 1]} ${yy}` : `${yy}年${m}月`;
}

export const MobileLedgerView: React.FC<MobileLedgerViewProps> = ({
  ctx,
  books,
  activeBook,
  month,
  openEntrySignal,
  hasParentModalOpen,
  onSelectBook,
  onChangeMonth,
  onQuickCreateTemplate,
  onOpenCreateBook,
  onDeleteBook,
  onOpenBatchReceipt,
  onGenerateReimburseNote,
}) => {
  const { locale, t, categoryLabel, reimburseLabel, formatMoney } =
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

  const rootRef = useRef<HTMLDivElement | null>(null);
  const isPluginActiveRef = useRef(true);
  const hasParentModalOpenRef = useRef(Boolean(hasParentModalOpen));
  hasParentModalOpenRef.current = Boolean(hasParentModalOpen);
  const activeBookRef = useRef(activeBook);
  activeBookRef.current = activeBook;
  const monthRef = useRef(month);
  monthRef.current = month;
  const lastOpenEntrySignalRef = useRef(0);
  const showEntrySheetRef = useRef(showEntrySheet);
  showEntrySheetRef.current = showEntrySheet;
  const showBookSheetRef = useRef(showBookSheet);
  showBookSheetRef.current = showBookSheet;

  useEffect(() => {
    if (rootRef.current?.closest('[data-tab-inactive="true"]')) {
      isPluginActiveRef.current = false;
    }
  }, []);

  useEffect(() => {
    if (!openEntrySignal || openEntrySignal <= lastOpenEntrySignalRef.current) return;
    const book = activeBookRef.current;
    if (!book) return;
    lastOpenEntrySignalRef.current = openEntrySignal;
    const currentMonth = monthRef.current;
    setEntryType("expense");
    setAmountExpr("0");
    setEntryCategory(book.categories.expense[0] ?? "其他支出");
    setEntryDate(getTodayIso().startsWith(currentMonth) ? getTodayIso() : `${currentMonth}-01`);
    setEntryTitle("");
    setEntryReimburse(false);
    setShowBookSheet(false);
    setShowEntrySheet(true);
  }, [openEntrySignal]);

  useEffect(() => {
    const subActive = ctx.events.on("host:active-view-changed", (payload) => {
      const p = payload as
        | { activeView?: string; activePluginId?: string | null; activeTabId?: string }
        | undefined;
      const active =
        p?.activeView === "plugin" && p?.activePluginId === ctx.pluginId;
      isPluginActiveRef.current = active;
      if (!active) {
        setShowEntrySheet(false);
        setShowBookSheet(false);
      }
    });
    const subBack = ctx.events.on("host:mobile-back", (payload) => {
      const p = payload as
        | { handled?: boolean; activePluginId?: string | null }
        | undefined;
      if (p?.handled) return;
      if (p?.activePluginId && p.activePluginId !== ctx.pluginId) return;
      if (!isPluginActiveRef.current) return;
      if (hasParentModalOpenRef.current) return;
      const markHandled = () => {
        if (p && typeof p === "object") {
          p.handled = true;
        }
      };
      if (showEntrySheetRef.current) {
        setShowEntrySheet(false);
        markHandled();
        return;
      }
      if (showBookSheetRef.current) {
        setShowBookSheet(false);
        markHandled();
      }
    });
    return () => {
      subActive.dispose();
      subBack.dispose();
    };
  }, [ctx]);

  useEffect(() => {
    if (!showEntrySheet && !showBookSheet) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      if (!isPluginActiveRef.current) return;
      if (hasParentModalOpenRef.current) return;
      e.preventDefault();
      if (showEntrySheetRef.current) {
        setShowEntrySheet(false);
      } else if (showBookSheetRef.current) {
        setShowBookSheet(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [showEntrySheet, showBookSheet]);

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
      <div
        ref={rootRef}
        className="flex-1 min-w-0 h-full overflow-y-auto bg-transparent px-3.5 pt-[max(18px,env(safe-area-inset-top,0px))] uo-mobile-dock-pad space-y-4"
      >
        <div className="px-1 space-y-1.5">
          <h1 className="uo-m-display font-bold text-[var(--uo-text-primary)]">
            {t("empty.title")}
          </h1>
          <p className="uo-m-body text-[var(--uo-text-secondary)]">
            {t("empty.subtitle")}
          </p>
        </div>

        <div className="grid grid-cols-1 gap-2.5">
          {BOOK_TEMPLATES.map((tpl) => (
            <button
              key={tpl.id}
              type="button"
              onClick={() => onQuickCreateTemplate(tpl.id)}
              className="uo-mobile-inset-card p-4 active:scale-[0.99] text-left flex items-center justify-between gap-3 transition-transform"
            >
              <div className="flex items-center gap-3 min-w-0">
                <span
                  className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0"
                  style={{ backgroundColor: `${tpl.color}1A`, color: tpl.color }}
                >
                  <BookIcon icon={tpl.icon} className="w-4.5 h-4.5" />
                </span>
                <div className="min-w-0">
                  <div className="uo-m-title font-semibold text-[var(--uo-text-primary)]">
                    {t(`tpl.${tpl.id}.name` as LedgerMessageKey)}
                  </div>
                  <div className="uo-m-meta text-[var(--uo-text-muted)] line-clamp-1">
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
          className="uo-mobile-inset-card w-full h-11 uo-m-body font-medium text-[var(--uo-text-primary)] inline-flex items-center justify-center gap-1.5 active:scale-[0.99] transition-transform"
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
    <div ref={rootRef} className="relative flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-transparent">
      {/* Top Native Header (Scheme A) */}
      <header className="shrink-0 px-3.5 pt-[max(10px,env(safe-area-inset-top,0px))] pb-2 flex items-center justify-between gap-2 bg-transparent">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => setShowBookSheet(true)}
            className="inline-flex items-center gap-1.5 min-w-0 uo-m-nav font-bold text-[var(--uo-text-primary)] active:opacity-70"
          >
            <span
              className="w-6 h-6 rounded-lg inline-flex items-center justify-center shrink-0"
              style={{ backgroundColor: `${activeBook.color}1C`, color: activeBook.color }}
            >
              <BookIcon icon={activeBook.icon} className="w-3.5 h-3.5 shrink-0" />
            </span>
            <span className="truncate">{activeBook.name}</span>
            <ChevronDown className="w-4 h-4 text-[var(--uo-text-muted)] shrink-0" />
          </button>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Compact Frosted Glass Pill: < Month > | AI */}
          <div className="uo-mobile-glass-pill inline-flex items-center h-9 rounded-full pl-1 pr-1 uo-m-meta tabular-nums shrink-0">
            <button
              type="button"
              onClick={() => onChangeMonth(shiftMonthKey(month, -1))}
              aria-label={t("mobile.prevMonth")}
              className="w-6 h-7 rounded-full inline-flex items-center justify-center text-[var(--uo-text-muted)] active:opacity-60"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <span className="px-0.5 font-medium text-[var(--uo-text-primary)] whitespace-nowrap">
              {formatCompactMobileMonth(month, locale)}
            </span>
            <button
              type="button"
              onClick={() => onChangeMonth(shiftMonthKey(month, 1))}
              aria-label={t("mobile.nextMonth")}
              className="w-6 h-7 rounded-full inline-flex items-center justify-center text-[var(--uo-text-muted)] active:opacity-60"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
            <span className="w-[0.5px] h-3.5 bg-[var(--uo-border)] mx-0.5 shrink-0" aria-hidden="true" />
            <button
              type="button"
              onClick={() => ctx.ui.openAiSidebar()}
              aria-label={t("mobile.aiAssistant")}
              className="w-7 h-7 rounded-full inline-flex items-center justify-center text-[var(--uo-accent)] active:scale-95 transition-transform"
            >
              <Sparkles className="w-[15px] h-[15px]" />
            </button>
          </div>

          {/* Scheme A Restrained Top-Right + Circle Button */}
          <button
            type="button"
            onClick={openEntrySheet}
            aria-label={t("action.addTransaction")}
            className="w-9 h-9 rounded-full bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary border border-office-blue/20 dark:border-dark-primary/25 flex items-center justify-center active:scale-95 transition-transform shrink-0"
          >
            <Plus className="w-[18px] h-[18px] stroke-[2.2]" />
          </button>
        </div>
      </header>

      {/* Scrollable Body */}
      <div className="flex-1 min-h-0 overflow-y-auto uo-mobile-dock-pad">
        {/* Hero Expense + 7-Day Sparkbar Card */}
        <section className="uo-mobile-inset-card mx-3.5 mt-1.5 p-4">
          <div className="flex items-end justify-between gap-3">
            <div className="min-w-0">
              <div className="uo-m-meta text-[var(--uo-text-muted)]">
                {t("kpi.monthlyExpense")}
              </div>
              <div className="uo-m-display font-semibold tabular-nums text-[var(--uo-text-primary)] mt-0.5 truncate">
                {formatMoney(stats.expense, activeBook.currency)}
              </div>
            </div>

            <div
              aria-label={t("mobile.sparkbarAria")}
              className="shrink-0 flex items-end gap-1.5 pt-1"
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
                      className="uo-m-dock leading-none"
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

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 uo-m-meta tabular-nums">
            <span className="text-[var(--uo-success)] font-medium">
              {t("tx.type.income")} +{formatMoney(stats.income, activeBook.currency)}
            </span>
            {activeBook.modules.budget ? (
              <span
                className={
                  isOverBudget
                    ? "text-[var(--uo-error)] font-medium"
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
            <div className="mt-2 h-[4px] rounded-full bg-[var(--uo-bg-muted)] overflow-hidden">
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${stats.pct}%`,
                  backgroundColor: isOverBudget ? "var(--uo-error)" : activeBook.color,
                }}
              />
            </div>
          )}
        </section>

        {/* Inline Quick-Action Strip */}
        <div className="mx-3.5 mt-2.5 flex items-center gap-2">
          <button
            type="button"
            onClick={openEntrySheet}
            className="uo-mobile-inset-card flex-1 min-w-0 px-3.5 py-2.5 flex items-center gap-2.5 text-left active:scale-[0.99] transition-transform"
          >
            <span className="w-6 h-6 rounded-full bg-light-secondary-container dark:bg-dark-secondary-container text-office-blue dark:text-dark-primary inline-flex items-center justify-center shrink-0">
              <Plus className="w-3.5 h-3.5 stroke-[2.4]" />
            </span>
            <span className="uo-m-sub font-medium text-[var(--uo-text-secondary)] truncate">
              {t("mobile.quickRecordHint")}
            </span>
          </button>

          <button
            type="button"
            onClick={onOpenBatchReceipt}
            aria-label={t("action.batchReceipt")}
            className="uo-mobile-inset-card shrink-0 px-3.5 py-2.5 inline-flex items-center gap-1.5 uo-m-sub font-medium text-[var(--uo-accent)] whitespace-nowrap active:scale-[0.97] transition-transform"
          >
            <Camera className="w-4 h-4 shrink-0" />
            <span>{t("mobile.batchReceiptShort")}</span>
          </button>
        </div>

        {/* Dynamic Sub-Tabs */}
        {availableTabs.length > 1 && (
          <div className="px-3.5 mt-3">
            <div className="p-1 rounded-xl bg-[var(--uo-bg-muted)]/75 border border-[var(--uo-border)]/70 flex items-center gap-1 overflow-x-auto no-scrollbar">
              {availableTabs.map((tb) => {
                const active = effectiveTab === tb.id;
                return (
                  <button
                    key={tb.id}
                    type="button"
                    onClick={() => setSubTab(tb.id)}
                    className={`flex-1 min-w-fit px-3 py-1.5 rounded-lg uo-m-sub inline-flex items-center justify-center gap-1.5 whitespace-nowrap transition-all ${
                      active
                        ? "bg-[var(--uo-mobile-surface)] font-semibold text-[var(--uo-text-primary)] shadow-2xs"
                        : "font-medium text-[var(--uo-text-muted)]"
                    }`}
                  >
                    <span>{tb.label}</span>
                    {typeof tb.badge === "number" && tb.badge > 0 && (
                      <span className="px-1.5 py-0.5 rounded-full uo-m-meta leading-none font-semibold bg-[var(--uo-warning)]/14 text-[var(--uo-warning)] shrink-0">
                        {tb.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Tab 1: Transactions Feed */}
        {effectiveTab === "transactions" && (
          <div className="pb-2">
            <div className="px-3.5 pt-2.5">
              <div className="relative">
                <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--uo-text-muted)]" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t("tx.searchPlaceholder")}
                  className="w-full h-9 pl-8 pr-8 rounded-xl bg-[var(--uo-mobile-surface)] border border-[var(--uo-border)] uo-m-sub text-[var(--uo-text-primary)] placeholder:text-[var(--uo-text-muted)] outline-none"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery("")}
                    aria-label={t("mobile.clearSearch")}
                    className="w-6 h-6 absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex items-center justify-center text-[var(--uo-text-muted)]"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {groupedTxs.length === 0 ? (
              <div className="uo-mobile-inset-card mx-3.5 mt-3 px-4 py-12 text-center uo-m-sub text-[var(--uo-text-muted)]">
                {t("tx.empty")}
              </div>
            ) : (
              groupedTxs.map((group) => (
                <div key={group.date}>
                  <div className="px-5 pt-3.5 pb-1.5 flex items-center justify-between gap-2 uo-m-meta text-[var(--uo-text-muted)] tabular-nums">
                    <span className="font-medium whitespace-nowrap shrink-0">{formatMobileDateHeader(group.date, locale)}</span>
                    <div className="flex items-center gap-2.5 min-w-0 truncate">
                      {group.exp > 0 && (
                        <span className="whitespace-nowrap">
                          {t("tx.dayExpense", {
                            amount: formatMoney(group.exp, activeBook.currency),
                          })}
                        </span>
                      )}
                      {group.inc > 0 && (
                        <span className="text-[var(--uo-success)] whitespace-nowrap">
                          {t("tx.dayIncome", {
                            amount: formatMoney(group.inc, activeBook.currency),
                          })}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="uo-mobile-inset-card mx-3.5 overflow-hidden divide-y divide-[var(--uo-border)]">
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
                            <span className="uo-m-title font-medium text-[var(--uo-text-primary)] truncate">
                              {tx.title}
                            </span>
                            {activeBook.modules.reimburse && tx.type === "expense" && (
                              <ReimburseBadge
                                status={tx.reimburseStatus}
                                label={reimburseLabel(tx.reimburseStatus)}
                              />
                            )}
                          </div>
                          <div className="uo-m-meta text-[var(--uo-text-muted)] mt-0.5 truncate">
                            {categoryLabel(tx.category)}
                          </div>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          <span
                            className={`uo-m-body font-semibold tabular-nums whitespace-nowrap ${
                              tx.type === "income"
                                ? "text-[var(--uo-success)]"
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
                            className="w-7 h-7 rounded-full inline-flex items-center justify-center text-[var(--uo-text-muted)] active:text-[var(--uo-error)]"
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
          <div className="uo-mobile-inset-card mx-3.5 mt-3 p-4 space-y-3.5">
            {categories.length === 0 ? (
              <div className="py-10 text-center uo-m-sub text-[var(--uo-text-muted)]">
                {t("analytics.noData")}
              </div>
            ) : (
              categories.map((c) => (
                <div key={c.category} className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 uo-m-sub">
                    <span className="flex items-center gap-2 font-medium text-[var(--uo-text-primary)] min-w-0 truncate">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: c.color }}
                      />
                      <span className="truncate">{categoryLabel(c.category)}</span>
                    </span>
                    <span className="tabular-nums font-semibold text-[var(--uo-text-primary)] whitespace-nowrap shrink-0">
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
          <div className="uo-mobile-inset-card mx-3.5 mt-3 p-4 space-y-2.5">
            <div className="uo-m-meta text-[var(--uo-text-secondary)]">
              {t("kpi.budgetProgress")}
            </div>
            <div
              style={{ fontSize: "calc(22px * var(--uo-mobile-scale, 1))" }}
              className="leading-tight font-semibold tabular-nums text-[var(--uo-text-primary)]"
            >
              {formatMoney(stats.expense, activeBook.currency)}{" "}
              <span className="uo-m-sub font-normal text-[var(--uo-text-muted)]">
                / {formatMoney(stats.budget, activeBook.currency, 0)}
              </span>
            </div>
            <div className="h-1.5 rounded-full bg-[var(--uo-bg-muted)] overflow-hidden">
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${Math.min(100, stats.pct)}%`,
                  backgroundColor: isOverBudget ? "var(--uo-error)" : activeBook.color,
                }}
              />
            </div>
            <div className="uo-m-meta text-[var(--uo-text-secondary)] tabular-nums">
              {t("kpi.dailySafe", {
                days: stats.daysRemaining,
                amount: formatMoney(stats.dailySafeSpend, activeBook.currency, 0),
              })}
            </div>
          </div>
        )}

        {/* Tab 4: Mobile Reimburse */}
        {effectiveTab === "reimburse" && (
          <div className="px-3.5 mt-3 space-y-3">
            <button
              type="button"
              onClick={onGenerateReimburseNote}
              className="w-full h-10 rounded-xl bg-[var(--uo-accent)] text-white uo-m-body font-medium inline-flex items-center justify-center gap-1.5 active:opacity-90"
            >
              <FilePlus2 className="w-4 h-4" />
              <span>{t("action.generateReimburseNote")}</span>
            </button>

            {(() => {
              const reimburseItems = monthTxs.filter(
                (tx) => tx.type === "expense" && tx.reimburseStatus !== "none"
              );
              if (reimburseItems.length === 0) {
                return (
                  <div className="uo-mobile-inset-card px-4 py-10 text-center uo-m-sub text-[var(--uo-text-muted)]">
                    {t("reimburseView.emptyCol")}
                  </div>
                );
              }
              return (
                <div className="uo-mobile-inset-card divide-y divide-[var(--uo-border)] overflow-hidden">
                  {reimburseItems.map((tx) => {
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
                          <div className="uo-m-body font-medium text-[var(--uo-text-primary)] truncate">
                            {tx.title}
                          </div>
                          <div className="mt-1 flex items-center gap-2">
                            <ReimburseBadge
                              status={tx.reimburseStatus}
                              label={reimburseLabel(tx.reimburseStatus)}
                            />
                            <span className="uo-m-meta text-[var(--uo-text-muted)] tabular-nums">
                              {tx.date}
                            </span>
                          </div>
                        </div>
                        <div className="flex flex-col items-end gap-1 shrink-0">
                          <span className="uo-m-body font-semibold tabular-nums text-[var(--uo-text-primary)] whitespace-nowrap">
                            {formatMoney(tx.amount, activeBook.currency)}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              ledgerStore.updateTransaction(tx.id, {
                                reimburseStatus: nextStatus,
                              })
                            }
                            className="uo-m-meta font-medium text-[var(--uo-accent)]"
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
              );
            })()}
          </div>
        )}
      </div>

      {/* Book Switcher Bottom Sheet */}
      {showBookSheet && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("mobile.switchBook")}
          onClick={() => setShowBookSheet(false)}
          className="fixed inset-0 z-50 bg-black/35 flex items-end justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-[24px] bg-[var(--uo-mobile-surface)] border-t border-[var(--uo-border)] px-4 pt-2.5 pb-[max(16px,env(safe-area-inset-bottom,0px))] space-y-3 animate-fade-slide"
          >
            <div className="w-9 h-1 rounded-full bg-[var(--uo-border)] mx-auto" />
            <div className="flex items-center justify-between">
              <span className="uo-m-sec font-semibold text-[var(--uo-text-primary)]">
                {t("mobile.switchBook")}
              </span>
              <button
                type="button"
                onClick={() => setShowBookSheet(false)}
                aria-label={t("action.close")}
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
                        : "border-[var(--uo-border)] bg-[var(--uo-mobile-canvas)]"
                    }`}
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                        style={{ backgroundColor: `${b.color}1A`, color: b.color }}
                      >
                        <BookIcon icon={b.icon} className="w-4 h-4" />
                      </span>
                      <span className="uo-m-body font-medium text-[var(--uo-text-primary)] truncate">
                        {b.name}
                      </span>
                    </span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="uo-m-meta tabular-nums text-[var(--uo-text-muted)]">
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
                        className="w-7 h-7 rounded-full inline-flex items-center justify-center text-[var(--uo-text-muted)] active:text-[var(--uo-error)]"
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
              className="w-full h-10 rounded-xl border border-[var(--uo-border)] bg-[var(--uo-mobile-canvas)] uo-m-body font-medium text-[var(--uo-accent)] inline-flex items-center justify-center gap-1.5"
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
          role="dialog"
          aria-modal="true"
          aria-label={t("action.addTransaction")}
          onClick={() => setShowEntrySheet(false)}
          className="fixed inset-0 z-50 bg-black/35 flex items-end justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-t-[24px] bg-[var(--uo-mobile-surface)] border-t border-[var(--uo-border)] px-4 pt-2.5 pb-[max(16px,env(safe-area-inset-bottom,0px))] flex flex-col gap-3 animate-fade-slide"
          >
            <div className="w-9 h-1 rounded-full bg-[var(--uo-border)] mx-auto" />
            {/* Top Bar */}
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex p-0.5 rounded-lg bg-[var(--uo-bg-muted)]">
                <button
                  type="button"
                  onClick={() => {
                    setEntryType("expense");
                    setEntryCategory(activeBook.categories.expense[0] ?? "其他支出");
                  }}
                  className={`px-3.5 py-1 rounded-md uo-m-sub font-medium ${
                    entryType === "expense"
                      ? "bg-[var(--uo-mobile-surface)] text-[var(--uo-text-primary)] shadow-2xs"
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
                  className={`px-3.5 py-1 rounded-md uo-m-sub font-medium ${
                    entryType === "income"
                      ? "bg-[var(--uo-mobile-surface)] text-[var(--uo-success)] shadow-2xs"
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
                  className="h-8 px-2.5 rounded-full bg-[var(--uo-accent)]/10 text-[var(--uo-accent)] uo-m-meta font-medium inline-flex items-center gap-1 whitespace-nowrap"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>{t("mobile.scanReceipt")}</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowEntrySheet(false)}
                  aria-label={t("action.close")}
                  className="w-8 h-8 rounded-full inline-flex items-center justify-center text-[var(--uo-text-muted)]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Amount Readout */}
            <div className="px-3.5 py-2.5 rounded-xl border border-[var(--uo-border)] bg-[var(--uo-mobile-canvas)] flex items-baseline justify-between gap-2">
              <span className="uo-m-sec font-medium text-[var(--uo-text-muted)]">
                {getCurrencySymbol(activeBook.currency)}
              </span>
              <div className="text-right min-w-0">
                <div
                  className={`uo-m-display font-semibold tabular-nums truncate ${
                    entryType === "income"
                      ? "text-[var(--uo-success)]"
                      : "text-[var(--uo-text-primary)]"
                  }`}
                >
                  {amountExpr}
                </div>
                {/[+-]/.test(amountExpr.slice(1)) && liveEval !== null && liveEval > 0 && (
                  <div className="uo-m-meta font-mono tabular-nums text-[var(--uo-accent)]">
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
                        : "border-[var(--uo-border)] bg-[var(--uo-mobile-canvas)]"
                    }`}
                  >
                    <span
                      className="w-3 h-3 rounded-full"
                      style={{ backgroundColor: col }}
                    />
                    <span className="uo-m-meta font-medium text-[var(--uo-text-primary)] truncate max-w-full">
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
                className="flex-1 min-w-0 h-9 px-3 rounded-lg border border-[var(--uo-border)] bg-[var(--uo-mobile-canvas)] uo-m-sub text-[var(--uo-text-primary)] placeholder:text-[var(--uo-text-muted)] outline-none"
              />
              <input
                type="date"
                value={entryDate}
                onChange={(e) => setEntryDate(e.target.value)}
                className="h-9 px-2 rounded-lg border border-[var(--uo-border)] bg-[var(--uo-mobile-canvas)] uo-m-meta font-mono tabular-nums text-[var(--uo-text-primary)] outline-none shrink-0"
              />
              {activeBook.modules.reimburse && entryType === "expense" && (
                <button
                  type="button"
                  onClick={() => setEntryReimburse((v) => !v)}
                  className={`h-9 px-2.5 rounded-lg border uo-m-meta font-medium whitespace-nowrap shrink-0 ${
                    entryReimburse
                      ? "border-[var(--uo-warning)] bg-[var(--uo-warning)]/10 text-[var(--uo-warning)]"
                      : "border-[var(--uo-border)] bg-[var(--uo-mobile-canvas)] text-[var(--uo-text-secondary)]"
                  }`}
                >
                  {t("reimburse.pending")}
                </button>
              )}
            </div>

            {/* Built-in 4x4 Financial Keypad */}
            <div className="grid grid-cols-4 gap-1.5 uo-m-nav font-medium tabular-nums select-none">
              {["1", "2", "3", "+", "4", "5", "6", "-", "7", "8", "9", "del"].map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => handleKeypadPress(k)}
                  className="h-11 rounded-xl border border-[var(--uo-border)] bg-[var(--uo-mobile-canvas)] active:bg-[var(--uo-bg-muted)] text-[var(--uo-text-primary)] flex items-center justify-center transition-colors"
                >
                  {k === "del" ? <Delete className="w-4.5 h-4.5" /> : k}
                </button>
              ))}
              <button
                type="button"
                onClick={() => handleKeypadPress("0")}
                className="col-span-2 h-11 rounded-xl border border-[var(--uo-border)] bg-[var(--uo-mobile-canvas)] active:bg-[var(--uo-bg-muted)] text-[var(--uo-text-primary)] flex items-center justify-center"
              >
                0
              </button>
              <button
                type="button"
                onClick={() => handleKeypadPress(".")}
                className="h-11 rounded-xl border border-[var(--uo-border)] bg-[var(--uo-mobile-canvas)] active:bg-[var(--uo-bg-muted)] text-[var(--uo-text-primary)] flex items-center justify-center"
              >
                .
              </button>
              <button
                type="button"
                onClick={() => handleKeypadPress("done")}
                className="h-11 rounded-xl bg-[var(--uo-accent)] text-white uo-m-body font-semibold active:opacity-85 flex items-center justify-center"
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
