import {
  definePlugin,
  type Disposable,
  type HostContext,
  type PluginManifest,
} from "@uoffice/plugin-sdk";
import { LedgerView } from "./LedgerView";
import {
  formatMoney,
  formatMonthLabel,
  getCategoryLabel,
  getReimburseLabel,
  lt,
  normalizeCategoryKey,
  setLedgerLocale,
} from "./i18n";
import { inferCategory, parseExpensesFromText } from "./parser";
import { ledgerStore } from "./store";
import { getTodayIso } from "./templates";
import type { ReimburseStatus, TransactionType } from "./types";

export const SAMPLE_LEDGER_MANIFEST: PluginManifest = {
  schemaVersion: 1,
  id: "com.uoffice.ledger",
  name: "记账本 Ledger",
  version: "2.0.0",
  minHostVersion: "0.1.0",
  description:
    "本地加密多账本记账，每个账本按需插拔预算/报销/统计模块与专属分类，支持一句话快记、票据识别及 AI 助手跨插件报销联动。",
  category: "财务效率",
  sizeLabel: "2.1 MB",
  author: {
    name: "Universal Office",
  },
  platforms: ["windows", "macos", "android"],
  entry: {
    module: "src/index.ts",
  },
  contributes: {
    views: [
      {
        id: "ledger.workspace",
        title: "记账本",
        icon: "wallet",
        location: "sidebar",
        mobileTab: true,
      },
    ],
    commands: [
      {
        id: "ledger.add",
        title: "记一笔收支流水",
        shortcut: "Mod+Shift+L",
        icon: "plus-circle",
        category: "plugin",
      },
    ],
    radialCommands: [
      "ledger.add",
      "host.commandPalette",
      "host.toggleCopilot",
      "host.openSettings",
    ],
    skills: [
      {
        id: "expense-tracker",
        path: "skills/expense-tracker/SKILL.md",
        name: "多账本记账与报销解析",
        description:
          "支持多账本收支查询、从笔记或文本提取费用安全写入、报销状态流转及预算进度分析。",
      },
    ],
  },
  permissions: [
    "storage:self",
    "ai:register-tools",
    "ai:register-skills",
    "ai:read-active-context",
    "cross-plugin:com.uoffice.notes:read",
  ],
};

export const SAMPLE_LEDGER_SKILL_MD = `---
name: expense-tracker
description: 支持多账本收支查询、从笔记或文本提取费用安全写入、报销状态流转与预算节奏分析。
---

# 多账本记账与报销解析规范 (Expense Tracker Skill)

当用户要求查询收支流水、分析预算进度、更新报销状态，或从笔记/纪要中提取费用写入记账本时，请遵循本技能规范。

## 可用工具

1. \`com.uoffice.ledger.list_transactions\`（只读）
   - 查询多账本列表、指定账本（\`bookId\`）与月份（\`month\`）的收支统计概览、预算进度、报销汇总与流水明细。
2. \`com.uoffice.ledger.parse_expenses\`（只读）
   - 从 Markdown 费用表或自然语言文本中自动解析出结构化费用条目（摘要、金额、分类、日期），默认过滤已入账项。
3. \`com.uoffice.ledger.add_transactions\`（写入，需用户确认卡片授权）
   - 批量写入一笔或多笔收支流水至指定或当前活跃账本（支持 \`bookId\`、\`noteId\`、\`noteTitle\`、\`reimburseStatus\`），并广播 \`ledger:synced\` 通知笔记本同步状态。
4. \`com.uoffice.ledger.update_reimburse_status\`（写入，需用户确认卡片授权）
   - 批量将指定流水的报销状态推进至 \`pending\`（待报销）、\`submitted\`（审批中）或 \`reimbursed\`（已核销）。

## 跨插件联动流程

1. 先调用 \`com.uoffice.notes.read_current\` 读取当前笔记内容，筛选「待入账」费用或调用 \`parse_expenses\` 提取结构化明细。
2. 若目标账本开启了「报销闭环」模块，可为差旅/办公垫付开支默认标注 \`reimburseStatus: "pending"\`。
3. 调用 \`com.uoffice.ledger.add_transactions\` 提交待写入项，待用户在安全确认卡片点击确认后自动落盘并同步笔记状态。
`;

interface AddTxArgItem {
  title: string;
  amount: number;
  category?: string;
  type?: TransactionType;
  date?: string;
  source?: string;
  reimburseStatus?: ReimburseStatus;
  memo?: string;
}

let activeDisposables: Disposable[] = [];

export const sampleLedgerPlugin = definePlugin({
  manifest: SAMPLE_LEDGER_MANIFEST,

  async activate(ctx: HostContext) {
    for (const d of activeDisposables) d.dispose();
    activeDisposables = [];

    setLedgerLocale(ctx.ui.getLocale?.() ?? "zh-CN");
    const localeDisp = ctx.ui.onLocaleChange?.((nextLocale) => {
      setLedgerLocale(nextLocale);
    });
    if (localeDisp) activeDisposables.push(localeDisp);

    await ledgerStore.init(ctx);

    const skillDisp = ctx.ai.registerSkill?.({
      id: "expense-tracker",
      name: lt("skill.name"),
      description: lt("skill.description"),
      content: SAMPLE_LEDGER_SKILL_MD,
    });
    if (skillDisp) activeDisposables.push(skillDisp);

    // Active Context Provider (returns null when no books exist to respect clean empty state)
    activeDisposables.push(
      ctx.ai.registerContextProvider({
        id: "com.uoffice.ledger.active",
        async getSummary() {
          const snap = ledgerStore.getSnapshot();
          const book = ledgerStore.getActiveBook();
          if (!book) return null;
          const stats = ledgerStore.getMonthStats(book.id, snap.activeMonth);
          const budgetPart = book.modules.budget
            ? `，预算执行 ${stats.pct}%（上限 ${formatMoney(stats.budget, book.currency, undefined, 0)}）`
            : "";
          const reimbursePart =
            book.modules.reimburse && stats.pendingReimburseCount > 0
              ? `，待报销 ${stats.pendingReimburseCount} 笔（${formatMoney(stats.pendingReimburseAmount, book.currency)}）`
              : "";

          return {
            title: lt("context.title", { book: book.name }),
            entityType: "ledger",
            snippet: lt("context.snippet", {
              book: book.name,
              month: formatMonthLabel(stats.month),
              expense: formatMoney(stats.expense, book.currency),
              income: formatMoney(stats.income, book.currency),
              balance: formatMoney(stats.balance, book.currency),
              budgetPart,
              reimbursePart,
            }),
            metadata: {
              bookId: book.id,
              bookName: book.name,
              month: stats.month,
              currency: book.currency,
              modules: book.modules,
              expense: stats.expense,
              income: stats.income,
              balance: stats.balance,
              monthlyBudget: book.modules.budget ? stats.budget : undefined,
              budgetUsagePct: book.modules.budget ? stats.pct : undefined,
              pendingReimburseCount: stats.pendingReimburseCount,
              pendingReimburseAmount: stats.pendingReimburseAmount,
              totalCount: stats.totalCount,
              booksCount: snap.books.length,
            },
          };
        },
      })
    );

    // 1. list_transactions (read)
    activeDisposables.push(
      ctx.ai.registerTool<{
        bookId?: string;
        month?: string;
        category?: string;
        type?: TransactionType;
        reimburseStatus?: ReimburseStatus;
        limit?: number;
      }>({
        name: "list_transactions",
        description: lt("tool.list.description"),
        parameters: {
          type: "object",
          properties: {
            bookId: { type: "string", description: lt("tool.list.param.bookId") },
            month: { type: "string", description: lt("tool.list.param.month") },
            category: { type: "string", description: lt("tool.list.param.category") },
            type: {
              type: "string",
              enum: ["expense", "income"],
              description: lt("tool.list.param.type"),
            },
            reimburseStatus: {
              type: "string",
              enum: ["none", "pending", "submitted", "reimbursed"],
              description: lt("tool.list.param.reimburseStatus"),
            },
            limit: { type: "number", description: lt("tool.list.param.limit") },
          },
        },
        riskLevel: "read",
        async execute(args) {
          const snap = ledgerStore.getSnapshot();
          const book = ledgerStore.resolveBook(args.bookId);
          const month =
            typeof args.month === "string" && /^\d{4}-\d{2}$/.test(args.month)
              ? args.month
              : snap.activeMonth;

          const booksSummary = snap.books.map((b) => ({
            id: b.id,
            name: b.name,
            currency: b.currency,
            modules: b.modules,
            monthExpense: ledgerStore.getBookMonthlyExpense(b.id, month),
          }));

          if (!book) {
            return { books: booksSummary, activeBook: null, stats: null, items: [] };
          }

          const stats = ledgerStore.getMonthStats(book.id, month);
          const requestedCategory = args.category
            ? normalizeCategoryKey(args.category)
            : "";

          const filtered = ledgerStore
            .getBookTransactions(book.id, month)
            .filter((tx) => {
              if (
                requestedCategory &&
                normalizeCategoryKey(tx.category) !== requestedCategory
              ) {
                return false;
              }
              if (args.type && tx.type !== args.type) return false;
              if (args.reimburseStatus && tx.reimburseStatus !== args.reimburseStatus) {
                return false;
              }
              return true;
            });

          const limit =
            typeof args.limit === "number" && args.limit > 0
              ? Math.min(args.limit, 100)
              : 20;

          return {
            books: booksSummary,
            activeBook: {
              id: book.id,
              name: book.name,
              currency: book.currency,
              modules: book.modules,
            },
            stats,
            items: filtered.slice(0, limit),
          };
        },
      })
    );

    // 2. parse_expenses (read)
    activeDisposables.push(
      ctx.ai.registerTool<{ text?: string; onlyPending?: boolean }>({
        name: "parse_expenses",
        description: lt("tool.parse.description"),
        parameters: {
          type: "object",
          required: ["text"],
          properties: {
            text: { type: "string", description: lt("tool.parse.param.text") },
            onlyPending: {
              type: "boolean",
              description: lt("tool.parse.param.onlyPending"),
            },
          },
        },
        riskLevel: "read",
        async execute(args) {
          const text = String(args.text ?? "");
          const onlyPending = args.onlyPending !== false;
          const activeBook = ledgerStore.getActiveBook();
          const parsed = parseExpensesFromText(text, {
            onlyPending,
            allowedCategories: activeBook?.categories.expense,
            markReimburse: activeBook?.modules.reimburse,
          });
          const totalAmount = parsed.reduce((sum, i) => sum + i.amount, 0);
          return {
            count: parsed.length,
            totalAmount: Number(totalAmount.toFixed(2)),
            items: parsed,
          };
        },
      })
    );

    // 3. add_transactions (write + describeAction)
    activeDisposables.push(
      ctx.ai.registerTool<{
        bookId?: string;
        items?: AddTxArgItem[];
        noteId?: string;
        noteTitle?: string;
      }>({
        name: "add_transactions",
        description: lt("tool.add.description"),
        parameters: {
          type: "object",
          required: ["items"],
          properties: {
            bookId: { type: "string", description: lt("tool.add.param.bookId") },
            noteId: { type: "string", description: lt("tool.add.param.noteId") },
            noteTitle: { type: "string", description: lt("tool.add.param.noteTitle") },
            items: {
              type: "array",
              description: lt("tool.add.param.items"),
              items: {
                type: "object",
                required: ["title", "amount"],
                properties: {
                  title: { type: "string", description: lt("tool.add.param.title") },
                  amount: { type: "number", description: lt("tool.add.param.amount") },
                  category: { type: "string", description: lt("tool.add.param.category") },
                  type: {
                    type: "string",
                    enum: ["expense", "income"],
                    description: lt("tool.add.param.type"),
                  },
                  date: { type: "string", description: lt("tool.add.param.date") },
                  source: { type: "string", description: lt("tool.add.param.source") },
                  reimburseStatus: {
                    type: "string",
                    enum: ["none", "pending", "submitted", "reimbursed"],
                    description: lt("tool.add.param.reimburseStatus"),
                  },
                },
              },
            },
          },
        },
        riskLevel: "write",
        describeAction(args) {
          const rawItems = Array.isArray(args.items) ? args.items : [];
          const today = getTodayIso();
          const targetBook = ledgerStore.resolveBook(args.bookId);
          const bookName = targetBook?.name ?? lt("tpl.travel.name");
          const currency = targetBook?.currency ?? "CNY";
          const total = rawItems.reduce((sum, i) => sum + (Number(i.amount) || 0), 0);

          return {
            title: lt("tool.add.confirmTitle"),
            summary: lt("tool.add.confirmSummary", {
              book: bookName,
              count: rawItems.length,
              total: formatMoney(total, currency),
            }),
            items: rawItems.map((item) => {
              const type: TransactionType = item.type === "income" ? "income" : "expense";
              const category = item.category
                ? normalizeCategoryKey(String(item.category))
                : inferCategory(
                    String(item.title ?? ""),
                    type,
                    type === "income"
                      ? targetBook?.categories.income
                      : targetBook?.categories.expense
                  );
              const date = item.date || today;
              const amount = Number(item.amount) || 0;
              return {
                label: String(item.title || lt("tool.add.untitled")),
                detail: `${getCategoryLabel(category)} · ${date}`,
                value: `${type === "income" ? "+" : "-"}${formatMoney(amount, currency)}`,
              };
            }),
          };
        },
        async execute(args) {
          const rawItems = Array.isArray(args.items) ? args.items : [];
          const targetBook = ledgerStore.resolveBook(args.bookId);
          const noteRef =
            typeof args.noteId === "string" || typeof args.noteTitle === "string"
              ? {
                  noteId: typeof args.noteId === "string" ? args.noteId : undefined,
                  title:
                    typeof args.noteTitle === "string" && args.noteTitle.trim()
                      ? args.noteTitle.trim()
                      : "关联会议纪要",
                }
              : undefined;

          const normalized = rawItems.map((item) => {
            const type: TransactionType = item.type === "income" ? "income" : "expense";
            const defaultReimb: ReimburseStatus =
              type === "expense" && targetBook?.modules.reimburse ? "pending" : "none";
            return {
              bookId: targetBook?.id ?? args.bookId,
              title: String(item.title ?? ""),
              amount: Number(item.amount),
              category: item.category ? String(item.category) : undefined,
              type,
              date: item.date ? String(item.date) : undefined,
              source: item.source ? String(item.source) : "AI 助手同步",
              reimburseStatus: item.reimburseStatus ?? defaultReimb,
              memo: item.memo ? String(item.memo) : undefined,
              noteRef,
            };
          });

          const added = ledgerStore.addTransactions(normalized);
          const totalAmount = added.reduce((sum, tx) => sum + tx.amount, 0);
          const resolvedBook = ledgerStore.resolveBook(added[0]?.bookId ?? args.bookId);

          if (added.length > 0) {
            ctx.events.emit("ledger:synced", {
              noteId: typeof args.noteId === "string" ? args.noteId : undefined,
              count: added.length,
              totalAmount: Number(totalAmount.toFixed(2)),
              items: added,
            });
            ctx.ui.toast(
              lt("toast.aiSynced", {
                count: added.length,
                book: resolvedBook?.name ?? lt("app.name"),
                total: formatMoney(totalAmount, resolvedBook?.currency),
              }),
              "success"
            );
          }

          return {
            success: added.length > 0,
            bookId: resolvedBook?.id,
            bookName: resolvedBook?.name,
            addedCount: added.length,
            totalAmount: Number(totalAmount.toFixed(2)),
            items: added,
            stats: ledgerStore.getMonthStats(resolvedBook?.id),
          };
        },
      })
    );

    // 4. update_reimburse_status (write + describeAction)
    activeDisposables.push(
      ctx.ai.registerTool<{ ids?: string[]; status?: ReimburseStatus }>({
        name: "update_reimburse_status",
        description: lt("tool.reimburse.description"),
        parameters: {
          type: "object",
          required: ["ids", "status"],
          properties: {
            ids: {
              type: "array",
              items: { type: "string" },
              description: lt("tool.reimburse.param.ids"),
            },
            status: {
              type: "string",
              enum: ["none", "pending", "submitted", "reimbursed"],
              description: lt("tool.reimburse.param.status"),
            },
          },
        },
        riskLevel: "write",
        describeAction(args) {
          const ids = Array.isArray(args.ids) ? args.ids.map(String) : [];
          const status: ReimburseStatus = args.status ?? "submitted";
          const allTxs = ledgerStore.getSnapshot().transactions;
          const matched = allTxs.filter((tx) => ids.includes(tx.id));
          return {
            title: lt("tool.reimburse.confirmTitle"),
            summary: lt("tool.reimburse.confirmSummary", {
              count: ids.length,
              status: getReimburseLabel(status),
            }),
            items: matched.map((tx) => ({
              label: tx.title,
              detail: `${tx.date} · ${getReimburseLabel(tx.reimburseStatus)} → ${getReimburseLabel(status)}`,
              value: formatMoney(tx.amount),
            })),
          };
        },
        async execute(args) {
          const ids = Array.isArray(args.ids) ? args.ids.map(String) : [];
          const status: ReimburseStatus = args.status ?? "submitted";
          const updated = ledgerStore.batchUpdateReimburseStatus(ids, status);
          if (updated > 0) {
            ctx.ui.toast(lt("toast.batchUpdated", { count: updated }), "success");
          }
          return { success: updated > 0, updatedCount: updated, status };
        },
      })
    );

    // Command registration
    activeDisposables.push(
      ctx.ui.registerCommand("ledger.add", () => {
        ctx.ui.openView(SAMPLE_LEDGER_MANIFEST.id, "ledger.workspace");
        ctx.events.emit("ledger:open-add-modal", {});
      })
    );
  },

  deactivate() {
    for (const d of activeDisposables) d.dispose();
    activeDisposables = [];
  },

  views: {
    "ledger.workspace": LedgerView,
  },
});

export default sampleLedgerPlugin;
