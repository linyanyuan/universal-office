import React, { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { PluginViewProps } from "@uoffice/plugin-sdk";
import { Plus, SlidersHorizontal } from "lucide-react";
import { useLedgerI18n, type LedgerMessageKey } from "./i18n";
import { ledgerStore } from "./store";
import { getTodayIso, shiftMonthKey } from "./templates";
import type { BookTabId, BookTemplate, LedgerBook, LedgerReceipt } from "./types";
import { AddTransactionModal } from "./components/AddTransactionModal";
import { AnalyticsView } from "./components/AnalyticsView";
import { BatchReceiptModal } from "./components/BatchReceiptModal";
import { BillImportModal } from "./components/BillImportModal";
import { BookFormModal } from "./components/BookFormModal";
import { BookSettingsView } from "./components/BookSettingsView";
import { BookSidebar } from "./components/BookSidebar";
import { BudgetView } from "./components/BudgetView";
import { EmptyOnboardingView } from "./components/EmptyOnboardingView";
import { InspectorDrawer } from "./components/InspectorDrawer";
import { BookIcon, MonthStepper } from "./components/LedgerPrimitives";
import { MobileLedgerView } from "./components/MobileLedgerView";
import { OverviewView } from "./components/OverviewView";
import { ReimburseView } from "./components/ReimburseView";
import { TransactionsView } from "./components/TransactionsView";

const ALL_CATEGORY = "__all__";

export const LedgerView: React.FC<PluginViewProps> = ({ ctx, layoutMode }) => {
  const isMobile = layoutMode === "mobile";
  const state = useSyncExternalStore(ledgerStore.subscribe, ledgerStore.getSnapshot);
  const { t, categoryLabel, reimburseLabel, formatMonth, formatMoney } = useLedgerI18n(ctx);

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [activeTab, setActiveTab] = useState<BookTabId>("overview");
  const [selectedTxId, setSelectedTxId] = useState<string | null>(null);
  const [categoryFilter, setCategoryFilter] = useState<string>(ALL_CATEGORY);
  const [showCreateBookModal, setShowCreateBookModal] = useState(false);
  const [showAddTxModal, setShowAddTxModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [mobileOpenEntrySignal, setMobileOpenEntrySignal] = useState(0);
  const [batchReceiptModal, setBatchReceiptModal] = useState<{
    open: boolean;
    initialReceipts?: LedgerReceipt[];
  }>({ open: false });

  const rootRef = useRef<HTMLDivElement | null>(null);
  const quickInputRef = useRef<HTMLInputElement | null>(null);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const isMobileRef = useRef(isMobile);
  isMobileRef.current = isMobile;
  const isPluginActiveRef = useRef(true);
  const showCreateBookModalRef = useRef(showCreateBookModal);
  showCreateBookModalRef.current = showCreateBookModal;
  const batchReceiptOpenRef = useRef(batchReceiptModal.open);
  batchReceiptOpenRef.current = batchReceiptModal.open;

  useEffect(() => {
    void ledgerStore.init(ctx);
  }, [ctx]);

  useEffect(() => {
    if (rootRef.current?.closest('[data-tab-inactive="true"]')) {
      isPluginActiveRef.current = false;
    }
  }, []);

  useEffect(() => {
    const subActive = ctx.events.on("host:active-view-changed", (payload) => {
      const p = payload as
        | { activeView?: string; activePluginId?: string | null; activeTabId?: string }
        | undefined;
      const active =
        p?.activeView === "plugin" && p?.activePluginId === ctx.pluginId;
      isPluginActiveRef.current = active;
      if (!active) {
        setBatchReceiptModal({ open: false });
        setShowCreateBookModal(false);
        setShowImportModal(false);
        setShowAddTxModal(false);
        setSelectedTxId(null);
      }
    });
    return () => subActive.dispose();
  }, [ctx]);

  useEffect(() => {
    if (!isMobile) return;
    const subBack = ctx.events.on("host:mobile-back", (payload) => {
      const p = payload as
        | { handled?: boolean; activePluginId?: string | null }
        | undefined;
      if (p?.handled) return;
      if (p?.activePluginId && p.activePluginId !== ctx.pluginId) return;
      if (!isPluginActiveRef.current) return;
      const markHandled = () => {
        if (p && typeof p === "object") {
          p.handled = true;
        }
      };
      if (batchReceiptOpenRef.current) {
        setBatchReceiptModal({ open: false });
        markHandled();
        return;
      }
      if (showCreateBookModalRef.current) {
        setShowCreateBookModal(false);
        markHandled();
      }
    });
    return () => subBack.dispose();
  }, [ctx, isMobile]);

  useEffect(() => {
    const disp = ctx.events.on("ledger:open-add-modal", () => {
      if (ledgerStore.getSnapshot().books.length === 0) {
        setShowCreateBookModal(true);
      } else if (isMobileRef.current) {
        setMobileOpenEntrySignal((n) => n + 1);
      } else {
        setShowAddTxModal(true);
      }
    });
    return () => disp.dispose();
  }, [ctx]);

  const activeBook = useMemo<LedgerBook | null>(() => {
    return (
      state.books.find((b) => b.id === state.activeBookId) ?? state.books[0] ?? null
    );
  }, [state.books, state.activeBookId]);

  const activeMonth = state.activeMonth;

  // Dynamic tab list strictly derived from activeBook.modules
  const bookTabs = useMemo(() => {
    if (!activeBook) return [];
    const list: Array<{ id: BookTabId; label: string; badge?: number }> = [
      { id: "overview", label: t("tab.overview") },
      { id: "transactions", label: t("tab.transactions") },
    ];
    if (activeBook.modules.analytics) {
      list.push({ id: "analytics", label: t("tab.analytics") });
    }
    if (activeBook.modules.budget) {
      list.push({ id: "budget", label: t("tab.budget") });
    }
    if (activeBook.modules.reimburse) {
      const pendingCount = state.transactions.filter(
        (tx) =>
          tx.bookId === activeBook.id &&
          tx.date.startsWith(activeMonth) &&
          tx.type === "expense" &&
          tx.reimburseStatus === "pending"
      ).length;
      list.push({ id: "reimburse", label: t("tab.reimburse"), badge: pendingCount });
    }
    return list;
  }, [activeBook, state.transactions, activeMonth, t]);

  // Keep activeTab valid when switching books or toggling modules off
  const effectiveTab: BookTabId = useMemo(() => {
    if (activeTab === "settings") return "settings";
    if (bookTabs.some((tb) => tb.id === activeTab)) return activeTab;
    return "overview";
  }, [activeTab, bookTabs]);

  // Reset inspector & category filter when switching books
  useEffect(() => {
    setSelectedTxId(null);
    setCategoryFilter(ALL_CATEGORY);
  }, [activeBook?.id]);

  // Desktop keyboard shortcuts (N quick-entry, / search, Escape close drawer, Alt+Left/Right month)
  useEffect(() => {
    if (isMobile || !activeBook) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (!rootRef.current || rootRef.current.offsetParent === null) return;
      const target = e.target as HTMLElement | null;
      const inEditable =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable);

      if (e.key === "Escape" && selectedTxId && !showAddTxModal && !showCreateBookModal) {
        setSelectedTxId(null);
        return;
      }

      if (inEditable || e.ctrlKey || e.metaKey) return;

      if (e.altKey && e.key === "ArrowLeft") {
        e.preventDefault();
        ledgerStore.setActiveMonth(shiftMonthKey(activeMonth, -1));
        return;
      }
      if (e.altKey && e.key === "ArrowRight") {
        e.preventDefault();
        ledgerStore.setActiveMonth(shiftMonthKey(activeMonth, 1));
        return;
      }

      if (e.key === "n" || e.key === "N") {
        e.preventDefault();
        setActiveTab("transactions");
        requestAnimationFrame(() => quickInputRef.current?.focus());
      } else if (e.key === "/") {
        e.preventDefault();
        setActiveTab("transactions");
        requestAnimationFrame(() => searchInputRef.current?.focus());
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isMobile, activeBook, activeMonth, selectedTxId, showAddTxModal, showCreateBookModal]);

  const monthStats = useMemo(
    () => (activeBook ? ledgerStore.getMonthStats(activeBook.id, activeMonth) : null),
    [activeBook, activeMonth, state.transactions, state.books]
  );

  const monthTransactions = useMemo(
    () => (activeBook ? ledgerStore.getBookTransactions(activeBook.id, activeMonth) : []),
    [activeBook, activeMonth, state.transactions]
  );

  const allBookTxCount = useMemo(
    () => (activeBook ? ledgerStore.getBookTransactions(activeBook.id).length : 0),
    [activeBook, state.transactions]
  );

  const dailyPoints = useMemo(
    () => (activeBook ? ledgerStore.getDailyExpenses(activeBook.id, activeMonth) : []),
    [activeBook, activeMonth, state.transactions]
  );

  const categoryBreakdown = useMemo(
    () => (activeBook ? ledgerStore.getCategoryBreakdown(activeBook.id, activeMonth) : []),
    [activeBook, activeMonth, state.transactions, state.books]
  );

  const sixMonthTrend = useMemo(
    () => (activeBook ? ledgerStore.getSixMonthTrend(activeBook.id, activeMonth) : []),
    [activeBook, activeMonth, state.transactions]
  );

  const pendingReimbursements = useMemo(
    () =>
      monthTransactions
        .filter((tx) => tx.type === "expense" && tx.reimburseStatus === "pending")
        .sort((a, b) => b.date.localeCompare(a.date)),
    [monthTransactions]
  );

  const selectedTransaction = useMemo(
    () =>
      selectedTxId
        ? state.transactions.find((tx) => tx.id === selectedTxId) ?? null
        : null,
    [selectedTxId, state.transactions]
  );

  const defaultEntryDate = useMemo(() => {
    const today = getTodayIso();
    return today.startsWith(activeMonth) ? today : `${activeMonth}-01`;
  }, [activeMonth]);

  const handleQuickCreateTemplate = (templateId: BookTemplate["id"]) => {
    const name = t(`tpl.${templateId}.name` as LedgerMessageKey);
    const created = ledgerStore.createBook({ name, templateId });
    setActiveTab("overview");
    ctx.ui.toast(t("toast.bookCreated", { name: created.name }), "success");
  };

  const handleDeleteBook = async (book: LedgerBook) => {
    const txCount = ledgerStore.getBookTransactions(book.id).length;
    const ok = await ctx.ui.confirm({
      title: t("bookSettings.deleteConfirmTitle", { name: book.name }),
      description: t("bookSettings.deleteConfirmDesc", { count: txCount }),
      destructive: true,
    });
    if (!ok) return;
    if (ledgerStore.deleteBook(book.id)) {
      if (activeBook?.id === book.id) {
        setSelectedTxId(null);
        setActiveTab("overview");
      }
      ctx.ui.toast(t("toast.bookDeleted", { name: book.name }), "info");
    }
  };

  const handleGenerateReimburseNote = () => {
    if (!activeBook) return;
    const claimItems = monthTransactions
      .filter(
        (tx) =>
          tx.type === "expense" &&
          (tx.reimburseStatus === "pending" || tx.reimburseStatus === "submitted")
      )
      .sort((a, b) => a.date.localeCompare(b.date));

    if (claimItems.length === 0) {
      ctx.ui.toast(t("reimburseView.noPendingToExport"), "warning");
      return;
    }

    const total = claimItems.reduce((sum, tx) => sum + tx.amount, 0);
    const title = `${formatMonth(activeMonth)} · ${activeBook.name}报销汇总单`;
    const rows = claimItems
      .map(
        (tx) =>
          `| ${tx.title.replace(/\|/g, "/")} | ${categoryLabel(tx.category)} | ${tx.date} | ${formatMoney(tx.amount, activeBook.currency)} | ${reimburseLabel(tx.reimburseStatus)} |`
      )
      .join("\n");

    const markdown = [
      `# ${title}`,
      "",
      `> 生成自记账本「${activeBook.name}」 · 统计周期：${formatMonth(activeMonth)} · 共 ${claimItems.length} 笔 · 合计 **${formatMoney(total, activeBook.currency)}**`,
      "",
      "## 报销明细表",
      "",
      "| 摘要说明 | 分类 | 日期 | 金额 | 当前状态 |",
      "| :--- | :--- | :---: | ---: | :---: |",
      rows,
      "",
      "## 核对清单",
      "",
      "- [ ] 核对电子发票与行程单齐全",
      "- [ ] 提交财务系统审批",
      "- [ ] 确认打款后在记账本标记「已核销」",
    ].join("\n");

    ctx.events.emit("notes:create", {
      title,
      content: markdown,
      tags: ["报销单", activeBook.name],
    });
    ctx.ui.openView("com.uoffice.notes", "notes.workspace");
    ctx.ui.toast(t("reimburseView.noteGenerated", { title }), "success");
  };

  const handleDrillCategory = (category: string) => {
    setCategoryFilter(category);
    setActiveTab("transactions");
  };

  // ==================== MOBILE LAYOUT ====================
  if (isMobile) {
    return (
      <div ref={rootRef} className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-transparent">
        <MobileLedgerView
          ctx={ctx}
          books={state.books}
          activeBook={activeBook}
          month={activeMonth}
          openEntrySignal={mobileOpenEntrySignal}
          hasParentModalOpen={Boolean(batchReceiptModal.open || showCreateBookModal)}
          onSelectBook={(id) => ledgerStore.setActiveBookId(id)}
          onChangeMonth={(m) => ledgerStore.setActiveMonth(m)}
          onQuickCreateTemplate={handleQuickCreateTemplate}
          onOpenCreateBook={() => setShowCreateBookModal(true)}
          onDeleteBook={(b) => void handleDeleteBook(b)}
          onOpenBatchReceipt={() => setBatchReceiptModal({ open: true })}
          onGenerateReimburseNote={handleGenerateReimburseNote}
        />
        <BookFormModal
          ctx={ctx}
          open={showCreateBookModal}
          onClose={() => setShowCreateBookModal(false)}
          onCreated={() => setActiveTab("overview")}
        />
        {activeBook && (
          <BatchReceiptModal
            ctx={ctx}
            book={activeBook}
            activeMonth={activeMonth}
            open={batchReceiptModal.open}
            initialReceipts={batchReceiptModal.initialReceipts}
            onClose={() => setBatchReceiptModal({ open: false })}
          />
        )}
      </div>
    );
  }

  // ==================== DESKTOP EMPTY ONBOARDING ====================
  if (!activeBook || !monthStats) {
    return (
      <div ref={rootRef} className="flex-1 min-w-0 h-full flex overflow-hidden bg-[var(--uo-bg-app)]">
        <EmptyOnboardingView
          ctx={ctx}
          onQuickCreateTemplate={handleQuickCreateTemplate}
          onOpenCustomModal={() => setShowCreateBookModal(true)}
        />
        <BookFormModal
          ctx={ctx}
          open={showCreateBookModal}
          onClose={() => setShowCreateBookModal(false)}
          onCreated={() => setActiveTab("overview")}
        />
      </div>
    );
  }

  // ==================== DESKTOP MULTI-BOOK WORKBENCH ====================
  return (
    <div ref={rootRef} className="flex-1 min-w-0 h-full flex overflow-hidden bg-[var(--uo-bg-app)]">
      {/* Secondary Sidebar: Pure Pluggable Book List */}
      <BookSidebar
        ctx={ctx}
        books={state.books}
        activeBookId={activeBook.id}
        activeMonth={activeMonth}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed((v) => !v)}
        onSelectBook={(id) => ledgerStore.setActiveBookId(id)}
        onOpenCreateBook={() => setShowCreateBookModal(true)}
        onOpenBookSettings={(id) => {
          ledgerStore.setActiveBookId(id);
          setActiveTab("settings");
        }}
        onDeleteBook={(b) => void handleDeleteBook(b)}
      />

      {/* Main Canvas */}
      <div className="flex-1 min-w-0 h-full flex flex-col overflow-hidden bg-[var(--uo-bg-app)]">
        {/* Book Header + Dynamic Module Tabs */}
        <header className="shrink-0 px-6 pt-3 border-b border-[var(--uo-border)] bg-[var(--uo-bg-app)]">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-2.5">
            <div className="flex flex-wrap items-center gap-3 min-w-0">
              <span
                className="w-7 h-7 rounded-md flex items-center justify-center shrink-0"
                style={{
                  backgroundColor: `${activeBook.color}1A`,
                  color: activeBook.color,
                }}
              >
                <BookIcon icon={activeBook.icon} className="w-4 h-4" />
              </span>
              <h1 className="text-[16px] font-semibold text-[var(--uo-text-primary)] truncate">
                {activeBook.name}
              </h1>
              <MonthStepper
                month={activeMonth}
                label={formatMonth(activeMonth)}
                todayLabel={t("action.backToCurrentMonth")}
                onChange={(m) => ledgerStore.setActiveMonth(m)}
              />
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() =>
                  setActiveTab((prev) => (prev === "settings" ? "overview" : "settings"))
                }
                className={`h-8 px-2.5 rounded-sm border text-label-sm font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                  effectiveTab === "settings"
                    ? "border-[var(--uo-accent)] bg-[var(--uo-accent)]/10 text-[var(--uo-accent)]"
                    : "border-[var(--uo-border)] bg-[var(--uo-bg-surface)] text-[var(--uo-text-secondary)] hover:text-[var(--uo-text-primary)] hover:border-[var(--uo-accent)]/50"
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span>{t("tab.settings")}</span>
              </button>

              <button
                type="button"
                onClick={() => setShowAddTxModal(true)}
                className="h-8 px-3 rounded-sm bg-[var(--uo-accent)] text-white text-label-sm font-medium inline-flex items-center gap-1.5 hover:opacity-90 transition-opacity whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5 shrink-0" />
                <span>{t("action.addTransaction")}</span>
              </button>
            </div>
          </div>

          {/* Dynamic Module Tabs */}
          <nav
            role="tablist"
            aria-label={activeBook.name}
            className="flex items-center gap-5 -mb-px overflow-x-auto no-scrollbar"
          >
            {bookTabs.map((tb) => {
              const active = effectiveTab === tb.id;
              return (
                <button
                  key={tb.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tb.id)}
                  className={`relative pb-2.5 pt-0.5 text-label-lg inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? "font-semibold text-[var(--uo-text-primary)]"
                      : "font-medium text-[var(--uo-text-muted)] hover:text-[var(--uo-text-primary)]"
                  }`}
                >
                  <span>{tb.label}</span>
                  {typeof tb.badge === "number" && tb.badge > 0 && (
                    <span className="px-1.5 py-0.2 rounded-full text-[10px] font-semibold tabular-nums bg-[#B45309]/12 text-[#B45309] dark:bg-[#FBBF24]/15 dark:text-[#FBBF24]">
                      {tb.badge}
                    </span>
                  )}
                  {active && (
                    <span className="absolute left-0 right-0 bottom-0 h-[2px] rounded-full bg-[var(--uo-accent)]" />
                  )}
                </button>
              );
            })}
          </nav>
        </header>

        {/* Scrollable Active Module View */}
        <div className="flex-1 min-h-0 overflow-y-auto">
          {effectiveTab === "overview" && (
            <OverviewView
              ctx={ctx}
              book={activeBook}
              month={activeMonth}
              stats={monthStats}
              dailyPoints={dailyPoints}
              categories={categoryBreakdown}
              recentTransactions={[...monthTransactions]
                .sort((a, b) => b.date.localeCompare(a.date))
                .slice(0, 5)}
              pendingReimbursements={pendingReimbursements}
              onDrillCategory={handleDrillCategory}
              onSelectTransaction={(txId) => setSelectedTxId(txId)}
              onSwitchTab={(tab) => setActiveTab(tab)}
              onGenerateReimburseNote={handleGenerateReimburseNote}
            />
          )}

          {effectiveTab === "transactions" && (
            <TransactionsView
              ctx={ctx}
              book={activeBook}
              month={activeMonth}
              transactions={monthTransactions}
              selectedTxId={selectedTxId}
              categoryFilter={categoryFilter}
              onCategoryFilterChange={setCategoryFilter}
              searchInputRef={searchInputRef}
              quickInputRef={quickInputRef}
              onSelectTx={setSelectedTxId}
              onOpenAddModal={() => setShowAddTxModal(true)}
              onOpenImportModal={() => setShowImportModal(true)}
              onOpenBatchReceipt={(initialReceipts) =>
                setBatchReceiptModal({ open: true, initialReceipts })
              }
            />
          )}

          {effectiveTab === "analytics" && activeBook.modules.analytics && (
            <AnalyticsView
              ctx={ctx}
              book={activeBook}
              month={activeMonth}
              stats={monthStats}
              trend={sixMonthTrend}
              categories={categoryBreakdown}
              monthTransactions={monthTransactions}
              onDrillCategory={handleDrillCategory}
              onSelectTransaction={(txId) => setSelectedTxId(txId)}
            />
          )}

          {effectiveTab === "budget" && activeBook.modules.budget && (
            <BudgetView
              ctx={ctx}
              book={activeBook}
              month={activeMonth}
              stats={monthStats}
              categories={categoryBreakdown}
            />
          )}

          {effectiveTab === "reimburse" && activeBook.modules.reimburse && (
            <ReimburseView
              ctx={ctx}
              book={activeBook}
              month={activeMonth}
              transactions={monthTransactions}
              onSelectTx={(txId) => setSelectedTxId(txId)}
              onGenerateNote={handleGenerateReimburseNote}
            />
          )}

          {effectiveTab === "settings" && (
            <BookSettingsView
              ctx={ctx}
              book={activeBook}
              transactionCount={allBookTxCount}
              onBookDeleted={() => {
                setSelectedTxId(null);
                setActiveTab("overview");
              }}
            />
          )}
        </div>
      </div>

      {/* Right On-Demand Inspector Drawer */}
      {selectedTransaction && (
        <InspectorDrawer
          ctx={ctx}
          book={activeBook}
          transaction={selectedTransaction}
          onClose={() => setSelectedTxId(null)}
          onDeleted={() => setSelectedTxId(null)}
        />
      )}

      {/* Modals */}
      <BookFormModal
        ctx={ctx}
        open={showCreateBookModal}
        onClose={() => setShowCreateBookModal(false)}
        onCreated={() => setActiveTab("overview")}
      />

      <AddTransactionModal
        ctx={ctx}
        book={activeBook}
        open={showAddTxModal}
        defaultDate={defaultEntryDate}
        onClose={() => setShowAddTxModal(false)}
      />

      <BillImportModal
        ctx={ctx}
        book={activeBook}
        open={showImportModal}
        onClose={() => setShowImportModal(false)}
      />

      <BatchReceiptModal
        ctx={ctx}
        book={activeBook}
        activeMonth={activeMonth}
        open={batchReceiptModal.open}
        initialReceipts={batchReceiptModal.initialReceipts}
        onClose={() => setBatchReceiptModal({ open: false })}
      />
    </div>
  );
};
