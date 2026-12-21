import { strFromU8, unzipSync } from "fflate";
import { inferCategory } from "./parser";
import { getTodayIso } from "./templates";
import type {
  LedgerBook,
  LedgerTransaction,
  ReimburseStatus,
  TransactionType,
} from "./types";

export type BillFormatSource = "wechat" | "alipay" | "generic";

export interface ImportedBillRow {
  tempId: string;
  date: string;
  title: string;
  category: string;
  type: TransactionType;
  amount: number;
  reimburseStatus: ReimburseStatus;
  memo?: string;
  source: string;
  duplicate: boolean;
  selected: boolean;
}

export interface BillImportResult {
  fileName: string;
  format: BillFormatSource;
  rows: ImportedBillRow[];
  skippedNeutral: number;
  duplicateCount: number;
  warning?: string;
}

/**
 * Decode CSV bytes with automatic UTF-8 / GB18030 (Alipay/WeChat Windows export) detection.
 */
function decodeCsvBytes(bytes: Uint8Array): string {
  // Check UTF-8 BOM
  if (bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) {
    return new TextDecoder("utf-8").decode(bytes.subarray(3));
  }
  const utf8Text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  // If UTF-8 produced replacement chars (U+FFFD), fall back to GB18030 (superset of GBK)
  if (utf8Text.includes("\uFFFD")) {
    try {
      return new TextDecoder("gb18030").decode(bytes);
    } catch {
      return utf8Text;
    }
  }
  return utf8Text;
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

function excelColLettersToIndex(letters: string): number {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function excelSerialToIsoDate(serial: number): string | null {
  if (!Number.isFinite(serial) || serial < 25569 || serial > 80000) return null;
  const utcMs = Math.round((serial - 25569) * 86400 * 1000);
  const dt = new Date(utcMs);
  if (Number.isNaN(dt.getTime())) return null;
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/**
 * Pure-JS OOXML (.xlsx) parser using fflate + DOMParser.
 * Zero Node.js or native dependencies — works cleanly on Windows/macOS/Android WebView.
 */
function parseXlsxToRows(bytes: Uint8Array): string[][] {
  const files = unzipSync(bytes);

  // 1. Parse sharedStrings.xml if present
  const sharedStrings: string[] = [];
  const ssFile = files["xl/sharedStrings.xml"];
  const parser = new DOMParser();
  if (ssFile) {
    const doc = parser.parseFromString(strFromU8(ssFile), "application/xml");
    const siNodes = Array.from(doc.getElementsByTagName("si"));
    for (const si of siNodes) {
      const tNodes = Array.from(si.getElementsByTagName("t"));
      sharedStrings.push(tNodes.map((n) => n.textContent ?? "").join(""));
    }
  }

  // 2. Locate first worksheet XML (prefer xl/worksheets/sheet1.xml)
  const sheetKey =
    (files["xl/worksheets/sheet1.xml"] && "xl/worksheets/sheet1.xml") ||
    Object.keys(files)
      .filter((k) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(k))
      .sort()[0];

  if (!sheetKey) {
    throw new Error("未在 Excel 文件中找到有效工作表");
  }

  const sheetDoc = parser.parseFromString(strFromU8(files[sheetKey]), "application/xml");
  const rowNodes = Array.from(sheetDoc.getElementsByTagName("row"));
  const matrix: string[][] = [];

  for (const rowNode of rowNodes) {
    const cells = Array.from(rowNode.getElementsByTagName("c"));
    const rowArr: string[] = [];
    for (let i = 0; i < cells.length; i++) {
      const c = cells[i];
      const ref = c.getAttribute("r") ?? "";
      const colMatch = /^([A-Z]+)/i.exec(ref);
      const colIdx = colMatch ? excelColLettersToIndex(colMatch[1].toUpperCase()) : i;
      const cellType = c.getAttribute("t") ?? "";

      let val = "";
      if (cellType === "s") {
        const vText = c.getElementsByTagName("v")[0]?.textContent ?? "";
        const sIdx = Number.parseInt(vText, 10);
        val = Number.isFinite(sIdx) ? (sharedStrings[sIdx] ?? "") : "";
      } else if (cellType === "inlineStr") {
        const tNodes = Array.from(c.getElementsByTagName("t"));
        val = tNodes.map((n) => n.textContent ?? "").join("");
      } else {
        val = c.getElementsByTagName("v")[0]?.textContent ?? "";
      }

      while (rowArr.length < colIdx) rowArr.push("");
      rowArr[colIdx] = val.trim();
    }
    if (rowArr.some((cell) => cell.length > 0)) {
      matrix.push(rowArr);
    }
  }

  return matrix;
}

function normalizeDateCell(raw: string, fallback: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return fallback;

  const isoMatch = trimmed.match(/(\d{4})[-/.年](\d{1,2})[-/.月](\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${isoMatch[2].padStart(2, "0")}-${isoMatch[3].padStart(2, "0")}`;
  }

  // Excel serial date number (e.g. 45642.5416)
  if (/^\d{5}(?:\.\d+)?$/.test(trimmed)) {
    const serial = Number.parseFloat(trimmed);
    const converted = excelSerialToIsoDate(serial);
    if (converted) return converted;
  }

  return fallback;
}

function buildDuplicateKey(date: string, type: TransactionType, amount: number, title: string): string {
  return `${date}|${type}|${amount.toFixed(2)}|${title.trim().toLowerCase()}`;
}

export async function parseBillFile(
  file: File,
  book: LedgerBook,
  existingTransactions: LedgerTransaction[]
): Promise<BillImportResult> {
  const lowerName = file.name.toLowerCase();

  if (lowerName.endsWith(".xls") && !lowerName.endsWith(".xlsx")) {
    throw new Error("暂不支持老旧 .xls 二进制格式，请在微信导出 .xlsx 或用 Excel 另存为 .xlsx / .csv 后导入。");
  }
  if (lowerName.endsWith(".pdf")) {
    throw new Error("PDF 账单建议在微信/支付宝中选择导出 Excel (.xlsx) 或 CSV 格式，或将账单页面截图使用「批量票据识别」。");
  }

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  let matrix: string[][] = [];
  if (lowerName.endsWith(".xlsx")) {
    matrix = parseXlsxToRows(bytes);
  } else {
    const csvText = decodeCsvBytes(bytes);
    matrix = csvText
      .split(/\r?\n/)
      .filter((l) => l.trim().length > 0)
      .map((line) => parseCsvLine(line));
  }

  if (matrix.length < 2) {
    return {
      fileName: file.name,
      format: "generic",
      rows: [],
      skippedNeutral: 0,
      duplicateCount: 0,
    };
  }

  // Detect format from top metadata rows (WeChat / Alipay)
  const topPreview = matrix
    .slice(0, 20)
    .map((r) => r.join(" "))
    .join("\n");
  let format: BillFormatSource = "generic";
  if (/微信支付账单|WeChat Pay/i.test(topPreview)) {
    format = "wechat";
  } else if (/支付宝交易记录|支付宝账户|Alipay/i.test(topPreview)) {
    format = "alipay";
  }

  // Locate header row (WeChat typically has ~16 metadata lines above header; Alipay ~24)
  let headerIdx = -1;
  let headers: string[] = [];
  for (let i = 0; i < Math.min(matrix.length, 40); i++) {
    const cols = matrix[i].map((c) => c.trim());
    const joined = cols.join(" ").toLowerCase();
    const hasDate = /交易时间|日期|时间|date/.test(joined);
    const hasAmount = /金额|amount/.test(joined);
    if (cols.length >= 3 && hasDate && hasAmount) {
      headerIdx = i;
      headers = cols;
      break;
    }
  }

  if (headerIdx < 0) {
    headerIdx = 0;
    headers = matrix[0].map((c) => c.trim());
  }

  const findCol = (regex: RegExp): number => headers.findIndex((h) => regex.test(h));

  const dateCol = findCol(/交易时间|日期|时间|date/i);
  const typeCol = findCol(/收\/支|收支|类型|方向|type/i);
  const amountCol = findCol(/金额|amount/i);
  const counterpartyCol = findCol(/交易对方|商户|对方|merchant|counterparty/i);
  const goodsCol = findCol(/商品说明|商品名称|商品|摘要|描述|title|description/i);
  const catCol = findCol(/交易分类|交易类型|分类|category/i);
  const statusCol = findCol(/当前状态|交易状态|状态|status/i);
  const payMethodCol = findCol(/支付方式|收\/付款方式/i);
  const memoCol = findCol(/备注|memo|note/i);
  const reimbCol = findCol(/报销|reimburse/i);

  // Refine format if header matches WeChat/Alipay conventions
  if (format === "generic") {
    if (counterpartyCol >= 0 && goodsCol >= 0 && payMethodCol >= 0) {
      format = headers.some((h) => h.includes("交易分类")) ? "alipay" : "wechat";
    }
  }

  const existingKeys = new Set<string>(
    existingTransactions
      .filter((tx) => tx.bookId === book.id)
      .map((tx) => buildDuplicateKey(tx.date, tx.type, tx.amount, tx.title))
  );

  const today = getTodayIso();
  const rows: ImportedBillRow[] = [];
  let skippedNeutral = 0;
  let duplicateCount = 0;

  const sourceLabel =
    format === "wechat"
      ? "微信账单"
      : format === "alipay"
        ? "支付宝账单"
        : lowerName.endsWith(".xlsx")
          ? "Excel 导入"
          : "CSV 导入";

  for (let i = headerIdx + 1; i < matrix.length; i++) {
    const cols = matrix[i];
    if (!cols || cols.length < 2) continue;

    const rawAmount = amountCol >= 0 ? (cols[amountCol] ?? "") : "";
    const num = Number.parseFloat(rawAmount.replace(/[¥￥$€,\s+]/g, ""));
    if (!Number.isFinite(num) || num === 0) continue;

    const rawStatus = statusCol >= 0 ? (cols[statusCol] ?? "") : "";
    if (/交易关闭|已全额退款|退款成功|支付失败|已撤回/.test(rawStatus)) {
      skippedNeutral++;
      continue;
    }

    const rawType = typeCol >= 0 ? (cols[typeCol] ?? "") : "";
    let type: TransactionType = "expense";
    if (/不计收支|中性|\/|^其他$/.test(rawType.trim())) {
      skippedNeutral++;
      continue;
    } else if (/收入|转入|income|\+/i.test(rawType)) {
      type = "income";
    }

    const date = normalizeDateCell(dateCol >= 0 ? (cols[dateCol] ?? "") : "", today);

    const counterparty = (counterpartyCol >= 0 ? (cols[counterpartyCol] ?? "") : "").trim();
    const goods = (goodsCol >= 0 ? (cols[goodsCol] ?? "") : "").trim();
    const cleanPart = (s: string) => (s && s !== "/" && s !== "-" ? s : "");

    const cp = cleanPart(counterparty);
    const gd = cleanPart(goods);
    let title = "";
    if (cp && gd && cp !== gd) {
      title = gd.includes(cp) ? gd : `${cp} · ${gd}`;
    } else {
      title = gd || cp || sourceLabel;
    }
    if (title.length > 60) title = title.slice(0, 60);

    const rawCat = (catCol >= 0 ? (cols[catCol] ?? "") : "").trim();
    const allowed = type === "income" ? book.categories.income : book.categories.expense;
    const category =
      rawCat && allowed.includes(rawCat)
        ? rawCat
        : inferCategory(`${title} ${rawCat}`, type, allowed);

    const rawReimb = (reimbCol >= 0 ? (cols[reimbCol] ?? "") : "").trim().toLowerCase();
    let reimburseStatus: ReimburseStatus = "none";
    if (book.modules.reimburse && type === "expense") {
      if (rawReimb === "pending" || rawReimb.includes("待")) reimburseStatus = "pending";
      else if (rawReimb === "submitted" || rawReimb.includes("审")) reimburseStatus = "submitted";
      else if (rawReimb === "reimbursed" || rawReimb.includes("已")) reimburseStatus = "reimbursed";
    }

    const memoRaw = cleanPart(memoCol >= 0 ? (cols[memoCol] ?? "") : "");
    const amount = Number(Math.abs(num).toFixed(2));
    const dupKey = buildDuplicateKey(date, type, amount, title);
    const duplicate = existingKeys.has(dupKey);
    if (duplicate) duplicateCount++;

    rows.push({
      tempId: `imp-${i}-${Math.random().toString(36).slice(2, 6)}`,
      date,
      title,
      category,
      type,
      amount,
      reimburseStatus,
      memo: memoRaw || undefined,
      source: sourceLabel,
      duplicate,
      selected: !duplicate,
    });
  }

  return {
    fileName: file.name,
    format,
    rows,
    skippedNeutral,
    duplicateCount,
  };
}
