export type TransactionType = "expense" | "income";

export type ReimburseStatus = "none" | "pending" | "submitted" | "reimbursed";

export type CurrencyCode = "CNY" | "USD" | "HKD" | "EUR";

export type BookIconKey =
  | "home"
  | "briefcase"
  | "building"
  | "sparkles"
  | "plane"
  | "shopping"
  | "heart"
  | "wallet";

export type BookModuleKey =
  | "overview"
  | "transactions"
  | "analytics"
  | "budget"
  | "reimburse";

export type BookTabId = BookModuleKey | "settings";

export interface LedgerBookModules {
  overview: true;
  transactions: true;
  analytics: boolean;
  budget: boolean;
  reimburse: boolean;
}

export interface LedgerBookBudget {
  monthlyTotal: number;
  byCategory: Record<string, number>;
}

export interface LedgerBook {
  id: string;
  name: string;
  icon: BookIconKey;
  color: string;
  currency: CurrencyCode;
  modules: LedgerBookModules;
  categories: {
    expense: string[];
    income: string[];
  };
  budget: LedgerBookBudget;
  createdAt: number;
  updatedAt?: number;
  archived?: boolean;
}

export interface LedgerNoteRef {
  noteId?: string;
  title: string;
}

export interface LedgerReceipt {
  name: string;
  dataUrl: string;
  mimeType?: string;
}

export interface LedgerTransaction {
  id: string;
  bookId: string;
  date: string; // YYYY-MM-DD
  title: string;
  category: string;
  type: TransactionType;
  amount: number;
  source: string;
  reimburseStatus: ReimburseStatus;
  memo?: string;
  noteRef?: LedgerNoteRef;
  receipt?: LedgerReceipt;
  createdAt?: number;
  updatedAt?: number;
}

export interface LedgerState {
  version: 2;
  books: LedgerBook[];
  transactions: LedgerTransaction[];
  activeBookId: string;
  activeMonth: string; // YYYY-MM
  initialized: boolean;
}

export interface BookTemplate {
  id: "personal" | "travel" | "org" | "event";
  icon: BookIconKey;
  color: string;
  defaultModules: LedgerBookModules;
  defaultBudget: number;
  expenseCategories: string[];
  incomeCategories: string[];
}

export interface MonthStats {
  month: string;
  expense: number;
  income: number;
  balance: number;
  budget: number;
  pct: number;
  expenseCount: number;
  incomeCount: number;
  totalCount: number;
  prevMonthExpense: number;
  momDeltaPct: number | null;
  pendingReimburseCount: number;
  pendingReimburseAmount: number;
  submittedReimburseAmount: number;
  reimbursedAmount: number;
  daysElapsed: number;
  daysInMonth: number;
  daysRemaining: number;
  dailySafeSpend: number;
  projectedMonthEndExpense: number;
}

export interface CategoryBreakdownItem {
  category: string;
  amount: number;
  count: number;
  sharePct: number;
  budgetLimit: number;
  budgetPct: number;
  color: string;
}

export interface DailyExpensePoint {
  date: string;
  day: number;
  amount: number;
  count: number;
  isToday: boolean;
}

export interface SixMonthTrendPoint {
  month: string; // YYYY-MM
  label: string;
  expense: number;
  income: number;
  balance: number;
}

export interface ParsedExpenseItem {
  title: string;
  category: string;
  date: string;
  amount: number;
  type: TransactionType;
  status?: string;
  reimburseStatus?: ReimburseStatus;
}

export interface ParsedQuickEntry {
  title: string;
  amount: number;
  type: TransactionType;
  category: string;
  date: string;
  reimburseStatus: ReimburseStatus;
  valid: boolean;
}
