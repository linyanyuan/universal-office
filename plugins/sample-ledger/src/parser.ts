import { lt, normalizeCategoryKey } from "./i18n";
import { addDaysIso, evaluateMathExpr, getTodayIso } from "./templates";
import type {
  LedgerBook,
  LedgerTransaction,
  ParsedExpenseItem,
  ParsedQuickEntry,
  ReimburseStatus,
  TransactionType,
} from "./types";

export function inferCategory(
  text: string,
  type: TransactionType = "expense",
  allowedCategories?: string[]
): string {
  const pick = (candidates: string[], fallback: string): string => {
    if (!allowedCategories || allowedCategories.length === 0) {
      return candidates[0] ?? fallback;
    }
    for (const c of candidates) {
      if (allowedCategories.includes(c)) return c;
    }
    return allowedCategories[allowedCategories.length - 1] ?? fallback;
  };

  if (type === "income") {
    if (/工资|月薪|发薪|奖金|薪资|salary|payroll|bonus/i.test(text)) {
      return pick(["工资薪酬", "其他收入"], "工资薪酬");
    }
    if (/拨付|备用金|预算|拨款|专项|budget|allocation|allowance|grant|fund/i.test(text)) {
      return pick(["预算拨入", "专项拨款", "专项资金"], "预算拨入");
    }
    if (/报销打款|报销到账|reimburs/i.test(text)) {
      return pick(["报销打款", "预算拨入", "其他收入"], "报销打款");
    }
    if (/回款|结算|revenue|payment|settlement|invoice/i.test(text)) {
      return pick(["项目回款", "其他收入"], "项目回款");
    }
    if (/理财|利息|分红|基金|dividend|interest/i.test(text)) {
      return pick(["理财收益", "其他收入"], "理财收益");
    }
    return pick(["其他收入"], "其他收入");
  }

  if (/酒店|住宿|宾馆|民宿|希尔顿|亚朵|全季|hotel|lodging|airbnb/i.test(text)) {
    return pick(["酒店住宿", "差旅交通", "交通住宿"], "差旅交通");
  }
  if (/高铁|机票|航班|火车|打车|滴滴|出租|地铁|公交|差旅|交通|加油|停车|rail|train|flight|airline|taxi|uber|lyft|travel|transit|subway|metro/i.test(text)) {
    return pick(["差旅交通", "交通出行", "交通住宿"], "差旅交通");
  }
  if (/餐|饭|午|晚|早|茶歇|咖啡|奶茶|招待|聚餐|食堂|外卖|盒马|生鲜|水果|lunch|dinner|breakfast|meal|coffee|tea|dining|catering|restaurant|food/i.test(text)) {
    return pick(["餐饮美食", "商务餐饮"], "商务餐饮");
  }
  if (/云|算力|服务器|测试资源|GPU|API|带宽|域名|cloud|compute|server|hosting|bandwidth|domain|aws|gcp|azure/i.test(text)) {
    return pick(["研发算力", "项目采购"], "研发算力");
  }
  if (/水电|燃气|电费|水费|宽带|房租|物业|话费|rent|utility|electric|water|internet/i.test(text)) {
    return pick(["居家水电", "行政办公"], "居家水电");
  }
  if (/药|医院|挂号|体检|看病|牙科|hospital|clinic|medical|pharmacy/i.test(text)) {
    return pick(["医疗健康", "其他支出"], "医疗健康");
  }
  if (/电影|书店|图书|游戏|会员|演出|门票|健身|movie|book|game|gym|ticket/i.test(text)) {
    return pick(["休闲娱乐", "日常购物"], "休闲娱乐");
  }
  if (/采购|设备|电脑|外设|材料|家具|家电|hardware|material|equipment/i.test(text)) {
    return pick(["项目采购", "材料采购", "日常购物", "行政办公"], "行政办公");
  }
  if (/文具|耗材|打印|纸|快递|办公|归档|stationery|supplies|print|paper|courier|shipping|office|filing/i.test(text)) {
    return pick(["行政办公", "日常购物"], "行政办公");
  }
  if (/淘宝|京东|拼多多|超市|买|衣服|鞋|日用|shopping|amazon|clothes/i.test(text)) {
    return pick(["日常购物", "其他支出"], "日常购物");
  }
  return pick(["其他支出", "杂项支出"], "其他支出");
}

/**
 * Natural-language quick entry parser for desktop QuickEntryBar.
 * Example: "昨天高铁去南京 443.5 待报销" -> structured ParsedQuickEntry
 */
export function parseQuickEntryText(
  rawInput: string,
  book?: LedgerBook | null,
  defaultDate?: string
): ParsedQuickEntry | null {
  const raw = rawInput.trim();
  if (!raw) return null;

  const today = defaultDate || getTodayIso();
  let date = today;
  let working = raw;

  // 1. Extract explicit ISO date YYYY-MM-DD or MM-DD / MM/DD
  const isoMatch = working.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  if (isoMatch) {
    date = isoMatch[1];
    working = working.replace(isoMatch[0], " ");
  } else if (/前天|2\s*days?\s*ago/i.test(working)) {
    date = addDaysIso(today, -2);
    working = working.replace(/前天|2\s*days?\s*ago/gi, " ");
  } else if (/昨天|昨日|yesterday/i.test(working)) {
    date = addDaysIso(today, -1);
    working = working.replace(/昨天|昨日|yesterday/gi, " ");
  } else if (/今天|今日|today/i.test(working)) {
    date = today;
    working = working.replace(/今天|今日|today/gi, " ");
  }

  // 2. Detect reimbursement keyword (only active if book enables reimburse)
  let reimburseStatus: ReimburseStatus = "none";
  if (/待报销|可报销|报销|reimburse/i.test(working)) {
    if (!book || book.modules.reimburse) {
      reimburseStatus = "pending";
    }
    working = working.replace(/待报销|可报销|报销|reimburse/gi, " ");
  }

  // 3. Detect explicit income/expense sign or keyword
  let type: TransactionType = "expense";
  if (/(^|\s)\+\s*\d|收入|拨入|拨款|工资|月薪|发薪|回款|报销到账|报销打款|income|salary|refund/i.test(raw)) {
    type = "income";
  }

  // 4. Extract amount or arithmetic expression (prioritize currency/sign-prefixed or standalone numeric tokens over identifiers like "Q4")
  let amount = 0;
  const mathExprMatch = working.match(
    /(?:^|\s)([+-]?\s*(?:[¥￥$€])?\s*\d+(?:\.\d{1,2})?(?:\s*[+-]\s*\d+(?:\.\d{1,2})?)+)\s*(?:元|块|CNY|RMB|USD)?(?=\s|$)/i
  );
  if (mathExprMatch) {
    const cleanedExpr = mathExprMatch[1].replace(/[¥￥$€\s]/g, "");
    const evaluated = evaluateMathExpr(cleanedExpr);
    if (evaluated !== null && evaluated > 0) {
      amount = evaluated;
      working = working.replace(mathExprMatch[0], " ");
    }
  } else {
    // Match standalone amounts (bounded by whitespace/start/end or currency/unit), preferring the last match if multiple
    const amountRegex =
      /(?:^|[\s:：])([+-]?\s*(?:[¥￥$€])?\s*(\d+(?:\.\d{1,2})?)\s*(?:元|块|CNY|RMB|USD)?)(?=$|[\s,，;；])/gi;
    let bestMatch: { full: string; value: number; hasIndicator: boolean } | null = null;
    let m: RegExpExecArray | null;
    while ((m = amountRegex.exec(working)) !== null) {
      const fullToken = m[1];
      const parsed = Number.parseFloat(m[2]);
      if (!Number.isFinite(parsed) || parsed <= 0) continue;
      const hasIndicator = /[+-¥￥$€元块]|CNY|RMB|USD/i.test(fullToken);
      if (!bestMatch || (hasIndicator && !bestMatch.hasIndicator) || hasIndicator === bestMatch.hasIndicator) {
        bestMatch = { full: m[0], value: Number(parsed.toFixed(2)), hasIndicator };
      }
    }
    if (bestMatch) {
      amount = bestMatch.value;
      working = working.replace(bestMatch.full, " ");
    }
  }

  // 5. Match explicit category name from current book if mentioned
  const allowed = book
    ? type === "income"
      ? book.categories.income
      : book.categories.expense
    : undefined;
  let explicitCategory = "";
  if (allowed) {
    for (const cat of allowed) {
      if (working.includes(cat)) {
        explicitCategory = cat;
        break;
      }
    }
  }

  const cleanTitle = working
    .replace(/\b(支出|收入|expense|income)\b/gi, " ")
    .replace(/[#@]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const category = explicitCategory || inferCategory(raw, type, allowed);
  const title = cleanTitle || category;

  return {
    title,
    amount,
    type,
    category,
    date,
    reimburseStatus: type === "income" ? "none" : reimburseStatus,
    valid: Boolean(title.trim()) && Number.isFinite(amount) && amount > 0,
  };
}

export function parseExpensesFromText(
  text: string,
  options?: { onlyPending?: boolean; allowedCategories?: string[]; markReimburse?: boolean }
): ParsedExpenseItem[] {
  const onlyPending = options?.onlyPending ?? true;
  const today = getTodayIso();
  const results: ParsedExpenseItem[] = [];
  const lines = text.split(/\r?\n/);

  // 1. Parse Markdown tables first
  let inTable = false;
  let sawSeparator = false;
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
      const cells = trimmed
        .slice(1, -1)
        .split("|")
        .map((c) => c.trim());
      if (!inTable) {
        inTable = true;
        sawSeparator = false;
        continue;
      }
      if (!sawSeparator && cells.every((c) => /^:?-+:?$/.test(c))) {
        sawSeparator = true;
        continue;
      }
      if (cells.length >= 2) {
        const title = cells[0];
        const statusCell = cells[4] ?? "";
        if (onlyPending && /已入账|已同步|recorded|synced/i.test(statusCell)) {
          continue;
        }
        let amount = NaN;
        let date = today;
        let category = "";
        for (let i = 1; i < cells.length; i++) {
          const cell = cells[i];
          if (/^\d{4}-\d{2}-\d{2}$/.test(cell)) {
            date = cell;
          } else if (/^[¥￥$€+-]?\s*\d[\d,]*(?:\.\d{1,2})?$/.test(cell)) {
            amount = Number.parseFloat(cell.replace(/[¥￥$€,\s]/g, ""));
          } else if (
            i === 1 &&
            cell &&
            !/待入账|已入账|预算中|pending|recorded|budgeted/i.test(cell)
          ) {
            category = normalizeCategoryKey(cell);
          }
        }
        if (title && Number.isFinite(amount) && amount > 0) {
          results.push({
            title,
            category: category || inferCategory(title, "expense", options?.allowedCategories),
            date,
            amount: Number(amount.toFixed(2)),
            type: "expense",
            status: statusCell || lt("status.pending"),
            reimburseStatus: options?.markReimburse ? "pending" : undefined,
          });
        }
      }
    } else {
      inTable = false;
      sawSeparator = false;
    }
  }

  if (results.length > 0) return results;

  // 2. Fallback: parse bullet lines or natural Chinese text containing amounts
  const lineRegex =
    /(?:^[-*•\d.\s]*)?([^：:¥￥$€\n]{2,40}?)[：:\s]*(?:人民币|CNY|RMB|[¥￥$€])?\s*(\d+(?:\.\d{1,2})?)\s*(?:元|块|CNY|RMB)?/g;
  for (const raw of lines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith(">")) continue;
    if (onlyPending && /已入账|已同步|recorded|synced/i.test(trimmed)) continue;
    if (!/[¥￥$€]|元|块|CNY|RMB/i.test(trimmed)) continue;

    const dateMatch = trimmed.match(/(\d{4}-\d{2}-\d{2})/);
    const date = dateMatch ? dateMatch[1] : today;

    lineRegex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = lineRegex.exec(trimmed)) !== null) {
      const title = m[1].replace(/^[-*•\s]+|[（(].*?[)）]$/g, "").trim();
      const amount = Number.parseFloat(m[2]);
      if (title.length >= 2 && Number.isFinite(amount) && amount > 0) {
        results.push({
          title,
          category: inferCategory(title, "expense", options?.allowedCategories),
          date,
          amount: Number(amount.toFixed(2)),
          type: "expense",
          reimburseStatus: options?.markReimburse ? "pending" : undefined,
        });
      }
    }
  }

  return results;
}

function escapeCsvCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

export function exportTransactionsCsv(
  transactions: LedgerTransaction[],
  includeReimburse: boolean
): string {
  const headers = includeReimburse
    ? ["日期", "类型", "摘要", "分类", "金额", "报销状态", "来源", "备注"]
    : ["日期", "类型", "摘要", "分类", "金额", "来源", "备注"];

  const rows = transactions.map((tx) => {
    const typeText = tx.type === "income" ? "收入" : "支出";
    const base = [
      tx.date,
      typeText,
      tx.title,
      tx.category,
      tx.amount.toFixed(2),
    ];
    if (includeReimburse) {
      base.push(tx.reimburseStatus);
    }
    base.push(tx.source, tx.memo ?? "");
    return base.map(escapeCsvCell).join(",");
  });

  // UTF-8 BOM for clean Excel Chinese display
  return "\uFEFF" + [headers.join(","), ...rows].join("\r\n");
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      cells.push(cur.trim());
      cur = "";
    } else {
      cur += ch;
    }
  }
  cells.push(cur.trim());
  return cells;
}

export function parseCsvTransactions(
  csvText: string,
  book?: LedgerBook | null
): Array<{
  date: string;
  title: string;
  category: string;
  type: TransactionType;
  amount: number;
  reimburseStatus?: ReimburseStatus;
  memo?: string;
  source: string;
}> {
  const clean = csvText.replace(/^\uFEFF/, "");
  const rawLines = clean.split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (rawLines.length < 2) return [];

  // Find header row (Alipay/WeChat CSVs sometimes have metadata lines above header)
  let headerIdx = 0;
  let headers: string[] = [];
  for (let i = 0; i < Math.min(rawLines.length, 25); i++) {
    const cols = parseCsvLine(rawLines[i]);
    const joined = cols.join(" ").toLowerCase();
    if (
      cols.length >= 3 &&
      (/日期|时间|date/.test(joined) || /金额|amount/.test(joined))
    ) {
      headerIdx = i;
      headers = cols;
      break;
    }
  }
  if (headers.length === 0) headers = parseCsvLine(rawLines[0]);

  const findCol = (regex: RegExp): number =>
    headers.findIndex((h) => regex.test(h.trim()));

  const dateCol = findCol(/日期|交易时间|时间|date/i);
  const typeCol = findCol(/收\/支|类型|方向|type/i);
  const titleCol = findCol(/摘要|商品|说明|交易对方|描述|title|desc|merchant/i);
  const catCol = findCol(/分类|交易分类|交易类型|category/i);
  const amountCol = findCol(/金额|amount/i);
  const reimbCol = findCol(/报销|reimburse/i);
  const memoCol = findCol(/备注|memo|note/i);

  const today = getTodayIso();
  const parsed: Array<{
    date: string;
    title: string;
    category: string;
    type: TransactionType;
    amount: number;
    reimburseStatus?: ReimburseStatus;
    memo?: string;
    source: string;
  }> = [];

  for (let i = headerIdx + 1; i < rawLines.length; i++) {
    const cols = parseCsvLine(rawLines[i]);
    if (cols.length < 2) continue;

    const rawAmount = amountCol >= 0 ? cols[amountCol] ?? "" : "";
    const num = Number.parseFloat(rawAmount.replace(/[¥￥$€,\s+]/g, ""));
    if (!Number.isFinite(num) || num === 0) continue;

    const rawType = typeCol >= 0 ? cols[typeCol] ?? "" : "";
    let type: TransactionType = "expense";
    if (/收入|转入|income|\+/i.test(rawType)) {
      type = "income";
    } else if (/不计收支|中性/.test(rawType)) {
      continue;
    }

    const rawDate = dateCol >= 0 ? cols[dateCol] ?? "" : "";
    const dateMatch = rawDate.match(/(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
    const date = dateMatch
      ? `${dateMatch[1]}-${dateMatch[2].padStart(2, "0")}-${dateMatch[3].padStart(2, "0")}`
      : today;

    const title = (titleCol >= 0 ? cols[titleCol] : "")?.trim() || "CSV 导入流水";
    const allowed = book
      ? type === "income"
        ? book.categories.income
        : book.categories.expense
      : undefined;
    const rawCat = (catCol >= 0 ? cols[catCol] : "")?.trim() || "";
    const category =
      rawCat && (!allowed || allowed.includes(rawCat))
        ? rawCat
        : inferCategory(title + " " + rawCat, type, allowed);

    const rawReimb = (reimbCol >= 0 ? cols[reimbCol] : "")?.trim().toLowerCase() ?? "";
    let reimburseStatus: ReimburseStatus = "none";
    if (book?.modules.reimburse && type === "expense") {
      if (rawReimb === "pending" || rawReimb.includes("待")) reimburseStatus = "pending";
      else if (rawReimb === "submitted" || rawReimb.includes("审")) reimburseStatus = "submitted";
      else if (rawReimb === "reimbursed" || rawReimb.includes("已")) reimburseStatus = "reimbursed";
    }

    parsed.push({
      date,
      title,
      category,
      type,
      amount: Number(Math.abs(num).toFixed(2)),
      reimburseStatus,
      memo: memoCol >= 0 ? cols[memoCol]?.trim() || undefined : undefined,
      source: "CSV 导入",
    });
  }

  return parsed;
}
