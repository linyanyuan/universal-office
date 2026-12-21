import type { BookIconKey, BookTemplate, CurrencyCode } from "./types";

export const BOOK_COLORS = [
  "#0F766E",
  "#2563EB",
  "#4338CA",
  "#B45309",
  "#0891B2",
  "#7C3AED",
  "#DC2626",
  "#334155",
] as const;

export const BOOK_ICON_KEYS: BookIconKey[] = [
  "home",
  "briefcase",
  "building",
  "sparkles",
  "plane",
  "shopping",
  "heart",
  "wallet",
];

export const CURRENCY_META: Record<CurrencyCode, { symbol: string; label: string }> = {
  CNY: { symbol: "¥", label: "CNY (¥)" },
  USD: { symbol: "$", label: "USD ($)" },
  HKD: { symbol: "HK$", label: "HKD (HK$)" },
  EUR: { symbol: "€", label: "EUR (€)" },
};

export function getCurrencySymbol(currency?: CurrencyCode): string {
  return CURRENCY_META[currency ?? "CNY"]?.symbol ?? "¥";
}

export const BOOK_TEMPLATES: BookTemplate[] = [
  {
    id: "personal",
    icon: "home",
    color: "#0F766E",
    defaultModules: {
      overview: true,
      transactions: true,
      analytics: true,
      budget: false,
      reimburse: false,
    },
    defaultBudget: 5000,
    expenseCategories: ["餐饮美食", "日常购物", "交通出行", "居家水电", "休闲娱乐", "医疗健康", "其他支出"],
    incomeCategories: ["工资薪酬", "兼职副业", "理财收益", "其他收入"],
  },
  {
    id: "travel",
    icon: "briefcase",
    color: "#2563EB",
    defaultModules: {
      overview: true,
      transactions: true,
      analytics: false,
      budget: true,
      reimburse: true,
    },
    defaultBudget: 8000,
    expenseCategories: ["差旅交通", "酒店住宿", "商务餐饮", "行政办公", "研发算力", "其他支出"],
    incomeCategories: ["预算拨入", "报销打款", "项目回款", "其他收入"],
  },
  {
    id: "org",
    icon: "building",
    color: "#4338CA",
    defaultModules: {
      overview: true,
      transactions: true,
      analytics: true,
      budget: true,
      reimburse: true,
    },
    defaultBudget: 20000,
    expenseCategories: ["项目采购", "研发算力", "外部服务", "差旅交通", "行政办公", "商务餐饮", "其他支出"],
    incomeCategories: ["预算拨入", "项目回款", "专项拨款", "其他收入"],
  },
  {
    id: "event",
    icon: "sparkles",
    color: "#B45309",
    defaultModules: {
      overview: true,
      transactions: true,
      analytics: false,
      budget: true,
      reimburse: false,
    },
    defaultBudget: 15000,
    expenseCategories: ["核心大项", "材料采购", "人工服务", "交通住宿", "杂项支出"],
    incomeCategories: ["专项资金", "成员分摊", "其他收入"],
  },
];

export function getBookTemplate(id: BookTemplate["id"]): BookTemplate {
  return BOOK_TEMPLATES.find((t) => t.id === id) ?? BOOK_TEMPLATES[0];
}

export const CATEGORY_COLOR_MAP: Record<string, string> = {
  餐饮美食: "#D97706",
  日常购物: "#2563EB",
  交通出行: "#0891B2",
  居家水电: "#0F766E",
  休闲娱乐: "#7C3AED",
  医疗健康: "#DC2626",
  差旅交通: "#2563EB",
  酒店住宿: "#4F46E5",
  商务餐饮: "#D97706",
  行政办公: "#64748B",
  研发算力: "#0F766E",
  项目采购: "#2563EB",
  外部服务: "#7C3AED",
  核心大项: "#B45309",
  材料采购: "#0891B2",
  人工服务: "#4338CA",
  交通住宿: "#2563EB",
  杂项支出: "#64748B",
  其他支出: "#64748B",
  工资薪酬: "#0F766E",
  兼职副业: "#059669",
  理财收益: "#0891B2",
  预算拨入: "#0F766E",
  报销打款: "#059669",
  项目回款: "#059669",
  专项拨款: "#0F766E",
  专项资金: "#0F766E",
  成员分摊: "#0891B2",
  其他收入: "#0F766E",
};

const FALLBACK_COLORS = [
  "#2563EB",
  "#0F766E",
  "#D97706",
  "#4338CA",
  "#0891B2",
  "#7C3AED",
  "#64748B",
];

export function getCategoryColor(category: string): string {
  if (CATEGORY_COLOR_MAP[category]) return CATEGORY_COLOR_MAP[category];
  let hash = 0;
  for (let i = 0; i < category.length; i++) {
    hash = (hash * 31 + category.charCodeAt(i)) >>> 0;
  }
  return FALLBACK_COLORS[hash % FALLBACK_COLORS.length];
}

export function getTodayIso(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getCurrentMonthKey(): string {
  return getTodayIso().slice(0, 7);
}

export function parseIsoDateParts(iso: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  if (!Number.isInteger(y) || m < 1 || m > 12 || d < 1 || d > 31) return null;
  return { y, m, d };
}

export function addDaysIso(iso: string, delta: number): string {
  const parts = parseIsoDateParts(iso);
  if (!parts) return iso;
  const dt = new Date(Date.UTC(parts.y, parts.m - 1, parts.d + delta));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function shiftMonthKey(monthKey: string, deltaMonths: number): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) return getCurrentMonthKey();
  const y = Number(match[1]);
  const m = Number(match[2]) - 1 + deltaMonths;
  const dt = new Date(Date.UTC(y, m, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function getDaysInMonth(monthKey: string): number {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) return 30;
  const y = Number(match[1]);
  const m = Number(match[2]);
  return new Date(Date.UTC(y, m, 0)).getUTCDate();
}

export function getIsoWeekdayIndex(iso: string): number {
  const parts = parseIsoDateParts(iso);
  if (!parts) return 0;
  return new Date(Date.UTC(parts.y, parts.m - 1, parts.d)).getUTCDay();
}

/**
 * Safely evaluate simple +/- arithmetic expressions like "128+35.5-10"
 * without eval/Function (CSP safe).
 */
export function evaluateMathExpr(expr: string): number | null {
  const cleaned = expr.replace(/\s+/g, "");
  if (!cleaned || !/^[0-9.+-]+$/.test(cleaned)) return null;
  const tokens = cleaned.match(/[+-]?[0-9]*\.?[0-9]+/g);
  if (!tokens || tokens.length === 0) return null;
  let total = 0;
  for (const tok of tokens) {
    const num = Number.parseFloat(tok);
    if (!Number.isFinite(num)) return null;
    total += num;
  }
  return Number.isFinite(total) ? Number(total.toFixed(2)) : null;
}
