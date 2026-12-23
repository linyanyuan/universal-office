import type { Disposable, HostContext } from "@uoffice/plugin-sdk";
import { normalizeCategoryKey, normalizeSourceKey } from "./i18n";
import { inferCategory } from "./parser";
import {
  getBookTemplate,
  getCategoryColor,
  getCurrentMonthKey,
  getDaysInMonth,
  getTodayIso,
  shiftMonthKey,
} from "./templates";
import type {
  BookIconKey,
  BookModuleKey,
  BookTemplate,
  CategoryBreakdownItem,
  CurrencyCode,
  DailyExpensePoint,
  LedgerBook,
  LedgerBookModules,
  LedgerNoteRef,
  LedgerReceipt,
  LedgerState,
  LedgerTransaction,
  MonthStats,
  ReimburseStatus,
  SixMonthTrendPoint,
  TransactionType,
} from "./types";

export type {
  BookIconKey,
  BookModuleKey,
  BookTemplate,
  CategoryBreakdownItem,
  CurrencyCode,
  DailyExpensePoint,
  LedgerBook,
  LedgerBookModules,
  LedgerState,
  LedgerTransaction,
  MonthStats,
  ReimburseStatus,
  SixMonthTrendPoint,
  TransactionType,
};

export const EXPENSE_CATEGORIES = [
  "差旅交通",
  "商务餐饮",
  "行政办公",
  "研发算力",
  "其他支出",
] as const;

export const INCOME_CATEGORIES = ["预算拨入", "项目回款", "其他收入"] as const;

const KV_KEY_V2 = "ledger.state.v2";
const KV_KEY_V1 = "ledger.state.v1";

interface LegacyV1Transaction {
  id: string;
  date: string;
  title: string;
  category: string;
  type: TransactionType;
  amount: number;
  source: string;
}

interface LegacyV1State {
  transactions: LegacyV1Transaction[];
  monthlyBudget?: number;
}

function createEmptyState(): LedgerState {
  return {
    version: 2,
    books: [],
    transactions: [],
    activeBookId: "",
    activeMonth: getCurrentMonthKey(),
    initialized: false,
  };
}

function migrateV1ToV2(v1: LegacyV1State): LedgerState {
  const tpl = getBookTemplate("travel");
  const bookId = "book-migrated-v1";
  const budget =
    typeof v1.monthlyBudget === "number" && v1.monthlyBudget > 0
      ? Math.round(v1.monthlyBudget)
      : tpl.defaultBudget;

  const extraExpenseCats = new Set<string>(tpl.expenseCategories);
  const extraIncomeCats = new Set<string>(tpl.incomeCategories);
  let latestMonth = getCurrentMonthKey();
  const now = Date.now();

  const migratedTxs: LedgerTransaction[] = (v1.transactions ?? [])
    .filter((tx) => tx && typeof tx.title === "string" && Number.isFinite(tx.amount))
    .map((tx) => {
      const cat = normalizeCategoryKey(tx.category) || inferCategory(tx.title, tx.type);
      if (tx.type === "income") extraIncomeCats.add(cat);
      else extraExpenseCats.add(cat);
      if (/^\d{4}-\d{2}-\d{2}$/.test(tx.date) && tx.date.slice(0, 7) > latestMonth) {
        latestMonth = tx.date.slice(0, 7);
      }
      return {
        id: tx.id || `tx-${now}-${Math.random().toString(36).slice(2, 6)}`,
        bookId,
        date: tx.date || getTodayIso(),
        title: tx.title,
        category: cat,
        type: tx.type === "income" ? "income" : "expense",
        amount: Number(Math.abs(tx.amount).toFixed(2)),
        source: normalizeSourceKey(tx.source || "手动录入") || "手动录入",
        reimburseStatus: "none",
        createdAt: now,
        updatedAt: now,
      };
    });

  // If v1 had transactions all in a past month, anchor to the latest tx month
  if (migratedTxs.length > 0) {
    const sortedDates = migratedTxs
      .map((t) => t.date)
      .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
      .sort();
    if (sortedDates.length > 0) {
      latestMonth = sortedDates[sortedDates.length - 1].slice(0, 7);
    }
  }

  const migratedBook: LedgerBook = {
    id: bookId,
    name: "默认账本",
    icon: "briefcase",
    color: tpl.color,
    currency: "CNY",
    modules: {
      overview: true,
      transactions: true,
      analytics: true,
      budget: true,
      reimburse: true,
    },
    categories: {
      expense: Array.from(extraExpenseCats),
      income: Array.from(extraIncomeCats),
    },
    budget: {
      monthlyTotal: budget,
      byCategory: {},
    },
    createdAt: now,
    updatedAt: now,
  };

  return {
    version: 2,
    books: [migratedBook],
    transactions: migratedTxs,
    activeBookId: bookId,
    activeMonth: latestMonth,
    initialized: true,
  };
}

class LedgerStore {
  private state: LedgerState = createEmptyState();
  private listeners = new Set<() => void>();
  private ctx: HostContext | null = null;
  private loadPromise: Promise<void> | null = null;
  private contextEmitTimer: ReturnType<typeof setTimeout> | null = null;
  private syncDisposable: Disposable | null = null;

  getSnapshot = (): LedgerState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(): void {
    for (const l of this.listeners) l();
    if (this.ctx) {
      if (this.contextEmitTimer) clearTimeout(this.contextEmitTimer);
      this.contextEmitTimer = setTimeout(() => {
        this.ctx?.events.emit("context:changed", { pluginId: "com.uoffice.ledger" });
      }, 150);
    }
  }

  private async persist(): Promise<void> {
    if (!this.ctx) return;
    try {
      await this.ctx.storage.kv.set(KV_KEY_V2, {
        version: 2,
        books: this.state.books,
        transactions: this.state.transactions,
        activeBookId: this.state.activeBookId,
        activeMonth: this.state.activeMonth,
      });
    } catch {
      // Safe fallback in preview/restricted mode
    }
  }

  private bindSyncListener(ctx: HostContext): void {
    if (this.ctx === ctx && this.syncDisposable) return;
    this.syncDisposable?.dispose();
    this.syncDisposable = ctx.events.on("sync:completed", (payload) => {
      const data = payload as
        | { changedPluginIds?: string[]; localChanged?: boolean }
        | null
        | undefined;
      const shouldReload =
        data?.changedPluginIds?.includes("com.uoffice.ledger") ||
        Boolean(data?.localChanged && !data?.changedPluginIds);
      if (shouldReload) {
        void this.reloadFromStorage();
      }
    });
  }

  dispose(): void {
    this.syncDisposable?.dispose();
    this.syncDisposable = null;
    if (this.contextEmitTimer) {
      clearTimeout(this.contextEmitTimer);
      this.contextEmitTimer = null;
    }
    this.ctx = null;
  }

  async reloadFromStorage(): Promise<void> {
    if (!this.ctx) return;
    if (this.loadPromise) {
      await this.loadPromise;
    }
    const ctx = this.ctx;
    if (!ctx) return;
    try {
      const savedV2 = await ctx.storage.kv.get<Omit<LedgerState, "initialized">>(KV_KEY_V2);
      if (this.ctx !== ctx) return;
      if (!savedV2 || !Array.isArray(savedV2.books) || !Array.isArray(savedV2.transactions)) {
        return;
      }
      const nextActiveBookId = savedV2.books.some((b) => b.id === this.state.activeBookId)
        ? this.state.activeBookId
        : savedV2.books.some((b) => b.id === savedV2.activeBookId)
          ? savedV2.activeBookId
          : (savedV2.books[0]?.id ?? "");
      const nextActiveMonth =
        typeof this.state.activeMonth === "string" && /^\d{4}-\d{2}$/.test(this.state.activeMonth)
          ? this.state.activeMonth
          : typeof savedV2.activeMonth === "string" && /^\d{4}-\d{2}$/.test(savedV2.activeMonth)
            ? savedV2.activeMonth
            : getCurrentMonthKey();

      this.state = {
        version: 2,
        books: savedV2.books,
        transactions: savedV2.transactions,
        activeBookId: nextActiveBookId,
        activeMonth: nextActiveMonth,
        initialized: true,
      };
      this.emit();
    } catch {
      // Ignore transient reload error
    }
  }

  async init(ctx: HostContext): Promise<void> {
    this.bindSyncListener(ctx);
    this.ctx = ctx;
    if (this.state.initialized) return;
    if (this.loadPromise) return this.loadPromise;

    this.loadPromise = (async () => {
      try {
        const savedV2 = await ctx.storage.kv.get<Omit<LedgerState, "initialized">>(KV_KEY_V2);
        if (savedV2 && Array.isArray(savedV2.books) && Array.isArray(savedV2.transactions)) {
          const validActive = savedV2.books.some((b) => b.id === savedV2.activeBookId)
            ? savedV2.activeBookId
            : (savedV2.books[0]?.id ?? "");
          this.state = {
            version: 2,
            books: savedV2.books,
            transactions: savedV2.transactions,
            activeBookId: validActive,
            activeMonth:
              typeof savedV2.activeMonth === "string" && /^\d{4}-\d{2}$/.test(savedV2.activeMonth)
                ? savedV2.activeMonth
                : getCurrentMonthKey(),
            initialized: true,
          };
        } else {
          // Check for legacy v1 state and migrate losslessly
          const savedV1 = await ctx.storage.kv.get<LegacyV1State>(KV_KEY_V1);
          if (savedV1 && Array.isArray(savedV1.transactions) && savedV1.transactions.length > 0) {
            this.state = migrateV1ToV2(savedV1);
            await this.persist();
          } else {
            // Pure empty state — show onboarding book template picker
            this.state = { ...createEmptyState(), initialized: true };
          }
        }
      } catch {
        this.state = { ...createEmptyState(), initialized: true };
      }
      this.emit();
    })();

    return this.loadPromise;
  }

  // ==================== BOOK OPERATIONS ====================

  getActiveBook(): LedgerBook | null {
    return (
      this.state.books.find((b) => b.id === this.state.activeBookId) ??
      this.state.books[0] ??
      null
    );
  }

  resolveBook(bookIdOrName?: string): LedgerBook | null {
    if (!bookIdOrName) return this.getActiveBook();
    const q = bookIdOrName.trim().toLowerCase();
    return (
      this.state.books.find(
        (b) => b.id.toLowerCase() === q || b.name.trim().toLowerCase() === q
      ) ?? this.getActiveBook()
    );
  }

  setActiveBookId(bookId: string): void {
    if (this.state.activeBookId === bookId) return;
    if (!this.state.books.some((b) => b.id === bookId)) return;
    this.state = { ...this.state, activeBookId: bookId };
    this.emit();
    void this.persist();
  }

  setActiveMonth(monthKey: string): void {
    if (!/^\d{4}-\d{2}$/.test(monthKey) || this.state.activeMonth === monthKey) return;
    this.state = { ...this.state, activeMonth: monthKey };
    this.emit();
    void this.persist();
  }

  createBook(input: {
    name: string;
    templateId?: BookTemplate["id"];
    icon?: BookIconKey;
    color?: string;
    currency?: CurrencyCode;
    modules?: Partial<LedgerBookModules>;
    expenseCategories?: string[];
    incomeCategories?: string[];
    monthlyBudget?: number;
  }): LedgerBook {
    const tpl = getBookTemplate(input.templateId ?? "personal");
    const now = Date.now();
    const book: LedgerBook = {
      id: `book-${now}-${Math.random().toString(36).slice(2, 5)}`,
      name: input.name.trim() || "新账本",
      icon: input.icon ?? tpl.icon,
      color: input.color ?? tpl.color,
      currency: input.currency ?? "CNY",
      modules: {
        overview: true,
        transactions: true,
        analytics: input.modules?.analytics ?? tpl.defaultModules.analytics,
        budget: input.modules?.budget ?? tpl.defaultModules.budget,
        reimburse: input.modules?.reimburse ?? tpl.defaultModules.reimburse,
      },
      categories: {
        expense:
          input.expenseCategories && input.expenseCategories.length > 0
            ? [...input.expenseCategories]
            : [...tpl.expenseCategories],
        income:
          input.incomeCategories && input.incomeCategories.length > 0
            ? [...input.incomeCategories]
            : [...tpl.incomeCategories],
      },
      budget: {
        monthlyTotal:
          typeof input.monthlyBudget === "number" && input.monthlyBudget > 0
            ? Math.round(input.monthlyBudget)
            : tpl.defaultBudget,
        byCategory: {},
      },
      createdAt: now,
      updatedAt: now,
    };

    this.state = {
      ...this.state,
      books: [...this.state.books, book],
      activeBookId: book.id,
      activeMonth: this.state.activeMonth || getCurrentMonthKey(),
    };
    this.emit();
    void this.persist();
    return book;
  }

  updateBook(
    bookId: string,
    patch: Partial<Pick<LedgerBook, "name" | "icon" | "color" | "currency" | "archived">>
  ): boolean {
    const idx = this.state.books.findIndex((b) => b.id === bookId);
    if (idx < 0) return false;
    const now = Date.now();
    const nextBooks = [...this.state.books];
    nextBooks[idx] = { ...nextBooks[idx], ...patch, updatedAt: now };
    this.state = { ...this.state, books: nextBooks };
    this.emit();
    void this.persist();
    return true;
  }

  toggleBookModule(bookId: string, mod: BookModuleKey): boolean {
    if (mod === "overview" || mod === "transactions") return false;
    const idx = this.state.books.findIndex((b) => b.id === bookId);
    if (idx < 0) return false;
    const book = this.state.books[idx];
    const nextEnabled = !book.modules[mod];
    const now = Date.now();
    const nextBooks = [...this.state.books];
    nextBooks[idx] = {
      ...book,
      modules: {
        ...book.modules,
        [mod]: nextEnabled,
      },
      updatedAt: now,
    };
    this.state = { ...this.state, books: nextBooks };
    this.emit();
    void this.persist();
    return nextEnabled;
  }

  addBookCategory(bookId: string, type: TransactionType, categoryName: string): boolean {
    const trimmed = categoryName.trim();
    if (!trimmed) return false;
    const idx = this.state.books.findIndex((b) => b.id === bookId);
    if (idx < 0) return false;
    const book = this.state.books[idx];
    const list = type === "income" ? book.categories.income : book.categories.expense;
    if (list.includes(trimmed)) return false;

    const now = Date.now();
    const nextBooks = [...this.state.books];
    nextBooks[idx] = {
      ...book,
      categories: {
        ...book.categories,
        [type]: [...list, trimmed],
      },
      updatedAt: now,
    };
    this.state = { ...this.state, books: nextBooks };
    this.emit();
    void this.persist();
    return true;
  }

  removeBookCategory(bookId: string, type: TransactionType, categoryName: string): boolean {
    const idx = this.state.books.findIndex((b) => b.id === bookId);
    if (idx < 0) return false;
    const book = this.state.books[idx];
    const list = type === "income" ? book.categories.income : book.categories.expense;
    if (list.length <= 1 || !list.includes(categoryName)) return false;

    const now = Date.now();
    const nextBooks = [...this.state.books];
    nextBooks[idx] = {
      ...book,
      categories: {
        ...book.categories,
        [type]: list.filter((c) => c !== categoryName),
      },
      updatedAt: now,
    };
    this.state = { ...this.state, books: nextBooks };
    this.emit();
    void this.persist();
    return true;
  }

  deleteBook(bookId: string): boolean {
    const exists = this.state.books.some((b) => b.id === bookId);
    if (!exists) return false;
    const nextBooks = this.state.books.filter((b) => b.id !== bookId);
    const nextTxs = this.state.transactions.filter((t) => t.bookId !== bookId);
    const nextActive =
      this.state.activeBookId === bookId
        ? (nextBooks[0]?.id ?? "")
        : this.state.activeBookId;

    this.state = {
      ...this.state,
      books: nextBooks,
      transactions: nextTxs,
      activeBookId: nextActive,
    };
    this.emit();
    void this.persist();
    return true;
  }

  // ==================== BUDGET OPERATIONS ====================

  setBookMonthlyBudget(bookId: string, budget: number): void {
    if (!Number.isFinite(budget) || budget <= 0) return;
    const idx = this.state.books.findIndex((b) => b.id === bookId);
    if (idx < 0) return;
    const book = this.state.books[idx];
    const now = Date.now();
    const nextBooks = [...this.state.books];
    nextBooks[idx] = {
      ...book,
      budget: {
        ...book.budget,
        monthlyTotal: Math.round(budget),
      },
      updatedAt: now,
    };
    this.state = { ...this.state, books: nextBooks };
    this.emit();
    void this.persist();
  }

  setBookCategoryBudget(bookId: string, category: string, limit: number): void {
    const idx = this.state.books.findIndex((b) => b.id === bookId);
    if (idx < 0) return;
    const book = this.state.books[idx];
    const nextByCat = { ...book.budget.byCategory };
    if (!Number.isFinite(limit) || limit <= 0) {
      delete nextByCat[category];
    } else {
      nextByCat[category] = Math.round(limit);
    }
    const now = Date.now();
    const nextBooks = [...this.state.books];
    nextBooks[idx] = {
      ...book,
      budget: {
        ...book.budget,
        byCategory: nextByCat,
      },
      updatedAt: now,
    };
    this.state = { ...this.state, books: nextBooks };
    this.emit();
    void this.persist();
  }

  // ==================== TRANSACTION OPERATIONS ====================

  addTransactions(
    items: Array<{
      bookId?: string;
      title: string;
      amount: number;
      category?: string;
      type?: TransactionType;
      date?: string;
      source?: string;
      reimburseStatus?: ReimburseStatus;
      memo?: string;
      noteRef?: LedgerNoteRef;
      receipt?: LedgerReceipt;
    }>
  ): LedgerTransaction[] {
    let targetBook = this.resolveBook(items[0]?.bookId);
    // Auto-create a default Travel/Office book if AI or command writes to an empty ledger
    if (!targetBook) {
      targetBook = this.createBook({
        name: "差旅办公账本",
        templateId: "travel",
      });
    }

    const today = getTodayIso();
    const created: LedgerTransaction[] = [];

    for (let idx = 0; idx < items.length; idx++) {
      const item = items[idx];
      if (!item.title.trim() || !Number.isFinite(item.amount) || item.amount <= 0) {
        continue;
      }
      const book = this.resolveBook(item.bookId) ?? targetBook;
      const type: TransactionType = item.type === "income" ? "income" : "expense";
      const allowed = type === "income" ? book.categories.income : book.categories.expense;
      const requestedCat = item.category ? normalizeCategoryKey(item.category) : "";
      const category = requestedCat || inferCategory(item.title, type, allowed);

      // Keep custom categories registered in book if missing
      if (category && !allowed.includes(category)) {
        this.addBookCategory(book.id, type, category);
      }

      const reimburseStatus: ReimburseStatus =
        type === "income" || !book.modules.reimburse
          ? "none"
          : (item.reimburseStatus ?? "none");

      const now = Date.now();
      created.push({
        id: `tx-${now}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
        bookId: book.id,
        date: item.date?.trim() || today,
        title: item.title.trim(),
        category,
        type,
        amount: Number(item.amount.toFixed(2)),
        source: (item.source ? normalizeSourceKey(item.source) : "") || "手动录入",
        reimburseStatus,
        memo: item.memo?.trim() || undefined,
        noteRef: item.noteRef,
        receipt: item.receipt,
        createdAt: now,
        updatedAt: now,
      });
    }

    if (created.length === 0) return [];

    this.state = {
      ...this.state,
      transactions: [...created, ...this.state.transactions],
    };
    this.emit();
    void this.persist();
    return created;
  }

  updateTransaction(
    id: string,
    patch: Partial<
      Pick<
        LedgerTransaction,
        "title" | "amount" | "category" | "type" | "date" | "reimburseStatus" | "memo" | "receipt" | "noteRef"
      >
    >
  ): boolean {
    const idx = this.state.transactions.findIndex((tx) => tx.id === id);
    if (idx < 0) return false;
    const prev = this.state.transactions[idx];
    const nextType = patch.type ?? prev.type;
    const nextAmount =
      typeof patch.amount === "number" && Number.isFinite(patch.amount) && patch.amount > 0
        ? Number(patch.amount.toFixed(2))
        : prev.amount;

    const now = Date.now();
    const nextTxs = [...this.state.transactions];
    nextTxs[idx] = {
      ...prev,
      ...patch,
      type: nextType,
      amount: nextAmount,
      reimburseStatus: nextType === "income" ? "none" : (patch.reimburseStatus ?? prev.reimburseStatus),
      updatedAt: now,
    };
    this.state = { ...this.state, transactions: nextTxs };
    this.emit();
    void this.persist();
    return true;
  }

  deleteTransaction(id: string): boolean {
    return this.deleteTransactions([id]) > 0;
  }

  deleteTransactions(ids: string[]): number {
    if (ids.length === 0) return 0;
    const set = new Set(ids);
    const nextTxs = this.state.transactions.filter((tx) => !set.has(tx.id));
    const removed = this.state.transactions.length - nextTxs.length;
    if (removed === 0) return 0;
    this.state = { ...this.state, transactions: nextTxs };
    this.emit();
    void this.persist();
    return removed;
  }

  batchUpdateReimburseStatus(ids: string[], status: ReimburseStatus): number {
    if (ids.length === 0) return 0;
    const set = new Set(ids);
    const now = Date.now();
    let updated = 0;
    const nextTxs = this.state.transactions.map((tx) => {
      if (!set.has(tx.id) || tx.type !== "expense") return tx;
      updated++;
      return { ...tx, reimburseStatus: status, updatedAt: now };
    });
    if (updated === 0) return 0;
    this.state = { ...this.state, transactions: nextTxs };
    this.emit();
    void this.persist();
    return updated;
  }

  // ==================== ANALYTICS & SELECTORS ====================

  getBookTransactions(bookId: string, monthKey?: string): LedgerTransaction[] {
    return this.state.transactions.filter((tx) => {
      if (tx.bookId !== bookId) return false;
      if (monthKey && !tx.date.startsWith(monthKey)) return false;
      return true;
    });
  }

  getBookMonthlyExpense(bookId: string, monthKey: string): number {
    let sum = 0;
    for (const tx of this.state.transactions) {
      if (tx.bookId === bookId && tx.type === "expense" && tx.date.startsWith(monthKey)) {
        sum += tx.amount;
      }
    }
    return Number(sum.toFixed(2));
  }

  getMonthStats(bookId?: string, monthKey?: string): MonthStats {
    const book = this.resolveBook(bookId);
    const month = monthKey || this.state.activeMonth || getCurrentMonthKey();
    const prevMonth = shiftMonthKey(month, -1);

    let expense = 0;
    let income = 0;
    let expenseCount = 0;
    let incomeCount = 0;
    let prevMonthExpense = 0;
    let pendingReimburseCount = 0;
    let pendingReimburseAmount = 0;
    let submittedReimburseAmount = 0;
    let reimbursedAmount = 0;

    if (book) {
      for (const tx of this.state.transactions) {
        if (tx.bookId !== book.id) continue;
        if (tx.date.startsWith(month)) {
          if (tx.type === "income") {
            income += tx.amount;
            incomeCount++;
          } else {
            expense += tx.amount;
            expenseCount++;
            if (tx.reimburseStatus === "pending") {
              pendingReimburseCount++;
              pendingReimburseAmount += tx.amount;
            } else if (tx.reimburseStatus === "submitted") {
              submittedReimburseAmount += tx.amount;
            } else if (tx.reimburseStatus === "reimbursed") {
              reimbursedAmount += tx.amount;
            }
          }
        } else if (tx.type === "expense" && tx.date.startsWith(prevMonth)) {
          prevMonthExpense += tx.amount;
        }
      }
    }

    const budget = book?.budget.monthlyTotal || 5000;
    const pct = budget > 0 ? Math.min(100, Math.round((expense / budget) * 100)) : 0;
    const momDeltaPct =
      prevMonthExpense > 0
        ? Number((((expense - prevMonthExpense) / prevMonthExpense) * 100).toFixed(1))
        : null;

    const daysInMonth = getDaysInMonth(month);
    const today = getTodayIso();
    const currentMonth = today.slice(0, 7);
    let daysElapsed = daysInMonth;
    if (month === currentMonth) {
      daysElapsed = Math.max(1, Math.min(daysInMonth, Number(today.slice(8, 10))));
    } else if (month > currentMonth) {
      daysElapsed = 1;
    }
    const daysRemaining = Math.max(0, daysInMonth - daysElapsed);
    const dailySafeSpend =
      daysRemaining > 0 ? Math.max(0, (budget - expense) / daysRemaining) : Math.max(0, budget - expense);
    const projectedMonthEndExpense =
      daysElapsed > 0 ? Number(((expense / daysElapsed) * daysInMonth).toFixed(2)) : expense;

    return {
      month,
      expense: Number(expense.toFixed(2)),
      income: Number(income.toFixed(2)),
      balance: Number((income - expense).toFixed(2)),
      budget,
      pct,
      expenseCount,
      incomeCount,
      totalCount: expenseCount + incomeCount,
      prevMonthExpense: Number(prevMonthExpense.toFixed(2)),
      momDeltaPct,
      pendingReimburseCount,
      pendingReimburseAmount: Number(pendingReimburseAmount.toFixed(2)),
      submittedReimburseAmount: Number(submittedReimburseAmount.toFixed(2)),
      reimbursedAmount: Number(reimbursedAmount.toFixed(2)),
      daysElapsed,
      daysInMonth,
      daysRemaining,
      dailySafeSpend: Number(dailySafeSpend.toFixed(2)),
      projectedMonthEndExpense,
    };
  }

  getDailyExpenses(bookId: string, monthKey: string): DailyExpensePoint[] {
    const daysInMonth = getDaysInMonth(monthKey);
    const today = getTodayIso();
    const map = new Map<string, { amount: number; count: number }>();

    for (const tx of this.state.transactions) {
      if (tx.bookId !== bookId || tx.type !== "expense" || !tx.date.startsWith(monthKey)) {
        continue;
      }
      const prev = map.get(tx.date) ?? { amount: 0, count: 0 };
      prev.amount += tx.amount;
      prev.count += 1;
      map.set(tx.date, prev);
    }

    const points: DailyExpensePoint[] = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const iso = `${monthKey}-${String(d).padStart(2, "0")}`;
      const entry = map.get(iso);
      points.push({
        date: iso,
        day: d,
        amount: Number((entry?.amount ?? 0).toFixed(2)),
        count: entry?.count ?? 0,
        isToday: iso === today,
      });
    }
    return points;
  }

  getCategoryBreakdown(bookId: string, monthKey: string): CategoryBreakdownItem[] {
    const book = this.resolveBook(bookId);
    if (!book) return [];
    const map = new Map<string, { amount: number; count: number }>();
    let totalExpense = 0;

    for (const tx of this.state.transactions) {
      if (tx.bookId !== book.id || tx.type !== "expense" || !tx.date.startsWith(monthKey)) {
        continue;
      }
      totalExpense += tx.amount;
      const prev = map.get(tx.category) ?? { amount: 0, count: 0 };
      prev.amount += tx.amount;
      prev.count += 1;
      map.set(tx.category, prev);
    }

    return Array.from(map.entries())
      .map(([category, info]) => {
        const budgetLimit = book.budget.byCategory[category] ?? 0;
        return {
          category,
          amount: Number(info.amount.toFixed(2)),
          count: info.count,
          sharePct: totalExpense > 0 ? Math.round((info.amount / totalExpense) * 100) : 0,
          budgetLimit,
          budgetPct: budgetLimit > 0 ? Math.min(100, Math.round((info.amount / budgetLimit) * 100)) : 0,
          color: getCategoryColor(category),
        };
      })
      .sort((a, b) => b.amount - a.amount);
  }

  getSixMonthTrend(bookId: string, anchorMonth: string): SixMonthTrendPoint[] {
    const months: string[] = [];
    for (let offset = -5; offset <= 0; offset++) {
      months.push(shiftMonthKey(anchorMonth, offset));
    }

    const map = new Map<string, { expense: number; income: number }>();
    for (const m of months) map.set(m, { expense: 0, income: 0 });

    for (const tx of this.state.transactions) {
      if (tx.bookId !== bookId) continue;
      const m = tx.date.slice(0, 7);
      const bucket = map.get(m);
      if (!bucket) continue;
      if (tx.type === "income") bucket.income += tx.amount;
      else bucket.expense += tx.amount;
    }

    return months.map((m) => {
      const b = map.get(m)!;
      const monthNum = Number(m.slice(5, 7));
      return {
        month: m,
        label: `${monthNum}月`,
        expense: Number(b.expense.toFixed(2)),
        income: Number(b.income.toFixed(2)),
        balance: Number((b.income - b.expense).toFixed(2)),
      };
    });
  }

  /** Backward-compatible stats getter for legacy callers */
  getStats() {
    return this.getMonthStats();
  }
}

export const ledgerStore = new LedgerStore();
export { inferCategory, parseExpensesFromText } from "./parser";
