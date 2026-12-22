import type { HostContext } from "@uoffice/plugin-sdk";
import { normalizeCategoryKey } from "./i18n";
import { inferCategory } from "./parser";
import { addDaysIso, getTodayIso } from "./templates";
import type {
  LedgerBook,
  LedgerReceipt,
  ReimburseStatus,
  TransactionType,
} from "./types";

export interface AiParsedTransactionDraft {
  tempId: string;
  title: string;
  amount: number;
  type: TransactionType;
  category: string;
  date: string;
  reimburseStatus: ReimburseStatus;
  memo?: string;
  selected: boolean;
  receipt?: LedgerReceipt;
}

export function extractErrorMessage(err: unknown): string {
  if (!err) return "未知错误";
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message || String(err);
  if (typeof err === "object") {
    const obj = err as Record<string, unknown>;
    const msg = obj.detail || obj.message || obj.error;
    if (typeof msg === "string" && msg.trim()) return msg;
  }
  return String(err);
}

function stripJsonFences(raw: string): string {
  return raw
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
}

function parseJsonItemsFromLlm(
  raw: string,
  book: LedgerBook,
  defaultDate: string,
  receipt?: LedgerReceipt
): AiParsedTransactionDraft[] {
  const cleaned = stripJsonFences(raw);
  let parsed: unknown = null;

  // Try parsing direct JSON, or extract first JSON array/object
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const arrMatch = cleaned.match(/\[[\s\S]*\]/);
    const objMatch = cleaned.match(/\{[\s\S]*\}/);
    const candidate = arrMatch?.[0] ?? objMatch?.[0];
    if (candidate) {
      try {
        parsed = JSON.parse(candidate);
      } catch {
        parsed = null;
      }
    }
  }

  if (!parsed) return [];

  let list: Array<Record<string, unknown>> = [];
  if (Array.isArray(parsed)) {
    list = parsed.filter((x): x is Record<string, unknown> => Boolean(x && typeof x === "object"));
  } else if (typeof parsed === "object") {
    const obj = parsed as Record<string, unknown>;
    if (Array.isArray(obj.items)) {
      list = obj.items.filter(
        (x): x is Record<string, unknown> => Boolean(x && typeof x === "object")
      );
    } else if ("amount" in obj || "title" in obj) {
      list = [obj];
    }
  }

  const results: AiParsedTransactionDraft[] = [];
  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const amount = Number(item.amount);
    if (!Number.isFinite(amount) || amount <= 0) continue;

    const type: TransactionType = item.type === "income" ? "income" : "expense";
    const allowed = type === "income" ? book.categories.income : book.categories.expense;
    const rawTitle =
      typeof item.title === "string" && item.title.trim()
        ? item.title.trim()
        : receipt?.name.replace(/\.[^.]+$/, "") || "未命名流水";

    const rawCat =
      typeof item.category === "string" ? normalizeCategoryKey(item.category) : "";
    const category =
      rawCat && allowed.includes(rawCat) ? rawCat : inferCategory(rawTitle, type, allowed);

    const rawDate = typeof item.date === "string" ? item.date.trim() : "";
    const date = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : defaultDate;

    let reimburseStatus: ReimburseStatus = "none";
    if (book.modules.reimburse && type === "expense") {
      if (item.reimburseStatus === "pending" || item.reimburse === true) {
        reimburseStatus = "pending";
      } else if (item.reimburseStatus === "submitted") {
        reimburseStatus = "submitted";
      } else if (item.reimburseStatus === "reimbursed") {
        reimburseStatus = "reimbursed";
      }
    }

    results.push({
      tempId: `ai-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`,
      title: rawTitle,
      amount: Number(amount.toFixed(2)),
      type,
      category,
      date,
      reimburseStatus,
      memo: typeof item.memo === "string" && item.memo.trim() ? item.memo.trim() : undefined,
      selected: true,
      receipt,
    });
  }

  return results;
}

/**
 * Call real configured LLM via ctx.ai.inlineGenerate (kind: "text") to parse
 * complex natural language or multi-item bookkeeping sentences into structured entries.
 */
export async function parseNaturalTextWithAi(
  ctx: HostContext,
  text: string,
  book: LedgerBook,
  defaultDate?: string
): Promise<AiParsedTransactionDraft[]> {
  if (!ctx.ai.inlineGenerate) {
    throw new Error("当前宿主环境未开启内联 AI 能力，请在系统设置中配置 AI 供应商。");
  }

  const realToday = getTodayIso();
  const fallbackDate = defaultDate || realToday;
  const viewingMonth = fallbackDate.slice(0, 7);
  const expenseCats = book.categories.expense.join("、");
  const incomeCats = book.categories.income.join("、");
  const reimburseHint = book.modules.reimburse
    ? `本账本已开启报销模块：如果句子提到「报销/待报销/出差垫付」，请设 "reimburseStatus": "pending"，否则为 "none"。`
    : `本账本未开启报销模块，统一设 "reimburseStatus": "none"。`;
  const dateGuidance =
    fallbackDate === realToday
      ? `真实今天日期为 ${realToday}（今天/昨天/前天/大前天/上周等所有相对日期一律以真实今天 ${realToday} 为基准换算为精确 YYYY-MM-DD，例如「昨天」= ${addDaysIso(realToday, -1)}；未提及日期时默认填 ${realToday}）。`
      : `真实今天日期为 ${realToday}（所有相对日期如「今天/昨天/前天/大前天/上周/本月」必须以真实今天 ${realToday} 为基准换算，例如「昨天」= ${addDaysIso(realToday, -1)}，严禁按浏览账期月初换算）；仅当用户完全未提及任何日期时，默认填当前浏览账期日期 ${fallbackDate}（若仅提「X号」未提月份，可结合当前浏览月份 ${viewingMonth}）。`;

  const res = await ctx.ai.inlineGenerate({
    kind: "text",
    content: text.trim(),
    docTitle: book.name,
    instruction: [
      `请将用户的记账自然语言（可能包含中文数字、多笔消费/收入、相对日期）拆解为结构化 JSON 数组。`,
      dateGuidance,
      `支出分类只能从 [${expenseCats}] 中选；收入分类只能从 [${incomeCats}] 中选。`,
      reimburseHint,
      `严格只输出纯 JSON 数组，不要任何解释、前后缀或 Markdown 围栏，格式示例：`,
      `[{"title":"摘要","amount":443.5,"type":"expense","category":"差旅交通","date":"${realToday}","reimburseStatus":"none","memo":""}]`,
    ].join("\n"),
  });

  return parseJsonItemsFromLlm(res.text, book, fallbackDate);
}

/**
 * Call real multimodal Vision LLM via ctx.ai.inlineGenerate (kind: "image")
 * to recognize a receipt, invoice, or multi-row mobile bill screenshot.
 */
export async function parseReceiptImageWithAi(
  ctx: HostContext,
  receipt: LedgerReceipt,
  book: LedgerBook,
  defaultDate?: string
): Promise<AiParsedTransactionDraft[]> {
  if (!ctx.ai.inlineGenerate) {
    throw new Error("当前宿主环境未开启内联视觉 AI 能力，请在系统设置中配置多模态 AI 模型。");
  }

  const realToday = getTodayIso();
  const fallbackDate = defaultDate || realToday;
  const expenseCats = book.categories.expense.join("、");
  const incomeCats = book.categories.income.join("、");
  const defaultReimb = book.modules.reimburse ? "pending" : "none";

  const res = await ctx.ai.inlineGenerate({
    kind: "image",
    docTitle: book.name,
    image: {
      dataUrl: receipt.dataUrl,
      mimeType: receipt.mimeType,
      alt: receipt.name,
    },
    instruction: [
      `你是专业的发票、购物小票与手机账单截图识别助手。`,
      `如果图片是单张发票/行程单/小票，提取总实付金额为 1 条记录；如果图片是包含多笔交易的微信/支付宝账单截图，请把每笔有效交易都提取出来。`,
      `真实今天日期为 ${realToday}（图片上有明确日期请用图片日期 YYYY-MM-DD；若图片仅含月日或昨天等相对时间，以 ${realToday} 为基准补全；若完全无日期信息则默认填 ${fallbackDate}）。`,
      `支出分类只能从 [${expenseCats}] 中选；收入分类只能从 [${incomeCats}] 中选。`,
      `支出项默认 "reimburseStatus": "${defaultReimb}"，收入项为 "none"。`,
      `严格只输出纯 JSON 数组，不要任何 Markdown 围栏或多余解释：`,
      `[{"title":"商户或消费摘要","amount":128.5,"type":"expense","category":"餐饮美食","date":"${realToday}","reimburseStatus":"${defaultReimb}","memo":""}]`,
    ].join("\n"),
  });

  return parseJsonItemsFromLlm(res.text, book, fallbackDate, receipt);
}
