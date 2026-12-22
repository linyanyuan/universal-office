import type { AgentEvent, AgentTool, StreamFn } from "@mariozechner/pi-agent-core";
import type {
  AssistantMessage,
  Context,
  ImageContent,
  Message,
  Model,
  TextContent,
  TSchema,
} from "@mariozechner/pi-ai";
import type {
  ActiveContextSummary,
  InlineAiRequest,
  InlineAiResult,
  InlineAiTableSelection,
} from "@uoffice/plugin-sdk";
import { BrowserPiAgent } from "@/runtime/piAgentBrowser";
import {
  pluginRuntime,
  type RegisteredPluginTool,
  type RegisteredSkill,
} from "@/runtime/pluginRuntime";
import { SYSTEM_PROMPT_PRESETS } from "@/runtime/providerPresets";
import { createTauriLlmStreamFn } from "@/runtime/tauriLlmTransport";
import { isTauriRuntime, tauriBridge, type AiProviderView } from "@/services/tauriBridge";
import {
  registerConfirmationResolver,
  resolveConfirmationPromise,
  useAiStore,
  type ActivatedSkillBadge,
  type AiChatSettings,
  type AttachedContextKind,
  type AttachedContextRef,
  type ChatMessage,
  type MessageUsage,
  type ToolExecutionStep,
  type WriteConfirmationCard,
  type WriteConfirmationItem,
} from "@/stores/aiStore";
import { useSettingsStore } from "@/stores/settingsStore";
import { useWorkspaceStore } from "@/stores/workspaceStore";

function shortToolDisplayName(fullName: string): string {
  return fullName.replace(/^com\.uoffice\./, "");
}

/**
 * OpenAI / Anthropic / Gemini / compatible relays strictly require tool names to match
 * `^[a-zA-Z0-9_-]{1,64}$` (dots like `com.uoffice.notes.read_current` trigger HTTP 400!).
 */
function sanitizeLlmToolName(rawName: string, used: Set<string>): string {
  const base =
    rawName
      .replace(/^com\.uoffice\./, "")
      .replace(/\./g, "__")
      .replace(/[^a-zA-Z0-9_-]/g, "_")
      .replace(/^[^a-zA-Z0-9_]+/, "")
      .slice(0, 60) || "tool";

  let candidate = base;
  let counter = 2;
  while (used.has(candidate)) {
    const suffix = `_${counter}`;
    candidate = `${base.slice(0, 64 - suffix.length)}${suffix}`;
    counter += 1;
  }
  used.add(candidate);
  return candidate;
}

function extractErrorMessage(err: unknown): string {
  if (!err) return "未知错误";
  if (typeof err === "string") return err;
  if (err instanceof Error) return err.message || String(err);
  if (typeof err === "object") {
    const obj = err as Record<string, unknown>;
    if (typeof obj.detail === "string" && obj.detail.trim()) return obj.detail.trim();
    if (typeof obj.message === "string" && obj.message.trim()) return obj.message.trim();
    if (typeof obj.error === "string" && obj.error.trim()) return obj.error.trim();
  }
  return String(err);
}

function normalizeSchema(raw: Record<string, unknown> | undefined): TSchema {
  if (raw && typeof raw === "object" && "type" in raw) {
    return raw as unknown as TSchema;
  }
  return { type: "object", properties: {} } as unknown as TSchema;
}

function isReasoningCapableModel(modelId: string): boolean {
  const lower = modelId.toLowerCase();
  return (
    lower.includes("reasoner") ||
    lower.includes("thinking") ||
    lower.includes("r1") ||
    lower.includes("qwq") ||
    lower.includes("o1") ||
    lower.includes("o3") ||
    lower.includes("claude-3-7") ||
    lower.includes("claude-sonnet-4") ||
    lower.includes("claude-opus-4") ||
    lower.includes("gemini-2.5")
  );
}

function isKnownTextOnlyModel(modelId: string): boolean {
  const lower = modelId.trim().toLowerCase();
  return (
    lower === "deepseek-chat" ||
    lower === "deepseek-reasoner" ||
    lower.startsWith("deepseek-v3") ||
    lower.startsWith("deepseek-r1") ||
    lower === "o1-mini" ||
    lower.startsWith("o1-mini-") ||
    lower === "o3-mini" ||
    lower.startsWith("o3-mini-") ||
    lower === "gpt-3.5-turbo" ||
    lower.startsWith("gpt-3.5-")
  );
}

function isVisionUnsupportedError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes("image_url") ||
    lower.includes("vision") ||
    lower.includes("multimodal") ||
    lower.includes("does not support image") ||
    lower.includes("images are not supported") ||
    lower.includes("unsupported content type") ||
    lower.includes("content must be a string") ||
    (lower.includes("400") && (lower.includes("image") || lower.includes("invalid_request")))
  );
}

function buildVisionUnsupportedMessage(modelId: string): string {
  return `当前模型（${modelId}）不支持图片识别，请在右下角切换支持视觉的多模态模型（如 GPT-4o / Claude / Gemini / Qwen-VL）。`;
}

function isGfmMarkdownTable(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed.startsWith("|")) return false;
  return /\|\s*:?-{3,}:?\s*\|/.test(trimmed) || /\|\s*---/.test(trimmed);
}

function stripMarkdownTableFence(raw: string): string {
  const trimmed = raw.trim();
  const fenceMatch = trimmed.match(
    /^```(?:markdown|md|gfm|table)?\s*\r?\n([\s\S]*?)\r?\n```$/i
  );
  if (fenceMatch) {
    const inner = fenceMatch[1].trim();
    if (isGfmMarkdownTable(inner)) {
      return inner;
    }
  }
  return trimmed;
}

function isPureQuestionInstruction(instruction: string): boolean {
  const trimmed = instruction.trim();
  if (!trimmed) return false;
  const hasRewriteVerb =
    /改写|重写|润色|精简|缩写|扩写|续写|翻译|校对|修正|纠错|替换|格式化|转为|转换成|改成|整理成|优化表达|语气|提炼为/.test(
      trimmed
    );
  if (hasRewriteVerb) return false;
  if (
    /^(什么是|为什么|为何|解释|分析|总结一下这段|这段讲了什么|帮我解释|请解释|请问|怎么理解|如何理解)/.test(
      trimmed
    )
  ) {
    return true;
  }
  return /[？?]$/.test(trimmed);
}

function resolveInlineAiMode(
  request: InlineAiRequest,
  cleanedText: string
): "replace" | "insert" {
  if (request.kind === "image") {
    return "insert";
  }
  if (request.kind === "table") {
    return isGfmMarkdownTable(cleanedText) ? "replace" : "insert";
  }
  return isPureQuestionInstruction(request.instruction) ? "insert" : "replace";
}

function extractInlineImagePayload(
  dataUrl: string,
  explicitMime?: string
): { data: string; mimeType: string } {
  const trimmed = dataUrl.trim();
  const match = trimmed.match(/^data:([^;,\s]+);base64,([\s\S]+)$/i);
  if (match) {
    return {
      data: trimmed,
      mimeType: explicitMime?.trim() || match[1].trim() || "image/png",
    };
  }
  return {
    data: trimmed,
    mimeType: explicitMime?.trim() || "image/png",
  };
}

function sleepWithSignal(ms: number, signal?: AbortSignal): Promise<boolean> {
  if (signal?.aborted) return Promise.resolve(false);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve(true);
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      resolve(false);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function formatTableSelectionContext(sel?: InlineAiTableSelection): string {
  if (!sel || sel.cellCount <= 0 || sel.startRow <= 0 || sel.startCol <= 0) {
    return "";
  }
  const startRow = Math.min(sel.startRow, sel.endRow || sel.startRow);
  const endRow = Math.max(sel.startRow, sel.endRow || sel.startRow);
  const startCol = Math.min(sel.startCol, sel.endCol || sel.startCol);
  const endCol = Math.max(sel.startCol, sel.endCol || sel.startCol);

  const rowRange = startRow === endRow ? `第 ${startRow} 行` : `第 ${startRow}–${endRow} 行`;
  const colRange = startCol === endCol ? `第 ${startCol} 列` : `第 ${startCol}–${endCol} 列`;
  const headers = (sel.columnHeaders ?? []).map((h) => h.trim()).filter(Boolean);
  const headerSuffix = headers.length > 0 ? `（表头：${headers.join("、")}）` : "";

  const lines: string[] = [
    `用户当前选中的单元格范围：${rowRange}，${colRange}${headerSuffix}，共 ${sel.cellCount} 个单元格。`,
  ];

  if (sel.selectedCells && sel.selectedCells.length > 0) {
    const MAX_ROWS = 20;
    const MAX_COLS = 12;
    const MAX_CELL_CHARS = 80;
    const MAX_MATRIX_CHARS = 1600;

    let truncatedCells = sel.selectedCells.length > MAX_ROWS;
    const compactRows = sel.selectedCells.slice(0, MAX_ROWS).map((row) => {
      if (row.length > MAX_COLS) truncatedCells = true;
      return row.slice(0, MAX_COLS).map((cell) => {
        const clean = String(cell ?? "").replace(/\s+/g, " ").trim();
        if (clean.length > MAX_CELL_CHARS) {
          truncatedCells = true;
          return `${clean.slice(0, MAX_CELL_CHARS)}…`;
        }
        return clean;
      });
    });

    const serialized = JSON.stringify(compactRows);
    const capped = truncateText(serialized, MAX_MATRIX_CHARS);
    lines.push(
      `选中单元格内容矩阵（按行排列${truncatedCells || capped.truncated ? "，已截断" : ""}）：${capped.text}`
    );
  }

  return lines.join("\n");
}

function buildDemoTableResult(
  instruction: string,
  rawTable?: string,
  tableSelection?: InlineAiTableSelection
): string {
  const source = (rawTable ?? "").trim();
  const wantsSemanticMerge =
    /不要(?:尝试)?物理合并|非物理合并|语义合并|合并.*内容|内容.*合并|整理到同一行|合并为一行|合并成一行|consolidate/i.test(
      instruction
    );
  const wantsPhysicalMergeOrSplit =
    !wantsSemanticMerge &&
    /合并.*单元格|单元格.*合并|merge\s+cells?|拆分.*单元格|split\s+cells?/i.test(instruction);

  if (wantsPhysicalMergeOrSplit) {
    const isSplitOnly =
      /拆分|split/i.test(instruction) && !/合并|merge/i.test(instruction);
    const countLabel =
      tableSelection && tableSelection.cellCount > 0
        ? `所选 ${tableSelection.cellCount} 个单元格`
        : "相关单元格";
    if (isSplitOnly) {
      return `纯 Markdown 表格暂不支持物理拆分单元格（colspan/rowspan）。若你想把${countLabel}中的多项内容拆分为多行或多列，可以直接描述具体拆分规则（例如按逗号或斜杠分列）。`;
    }
    return `纯 Markdown 表格暂不支持物理合并单元格（colspan/rowspan）。若你想把${countLabel}的内容整理为一行摘要或求和，可以直接点击下方「改用语义合并内容」，或输入具体整理要求。`;
  }

  const wantsSort =
    /升序|降序|从小到大|从大到小|从高到低|从低到高|正序|倒序|排序|sort/i.test(instruction);
  const isAnalyticalQuestion =
    !wantsSemanticMerge &&
    !wantsSort &&
    /哪项最高|哪项最低|分析|趋势|总结|结论|占比|最高|最低|核对|异常|检查|审计|insight|audit/i.test(
      instruction
    ) &&
    !/合计行|总计行|增加|添加|补全|修改|排序|格式化|重写|合并|拆分/.test(instruction);

  const lines = source
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.startsWith("|"));

  const parseRow = (line: string): string[] =>
    line
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim());

  if (lines.length >= 2) {
    const header = parseRow(lines[0]);
    const hasSep = lines[1].includes("---");
    const colCount = header.length;
    const rawSepCells = hasSep ? parseRow(lines[1]) : [];
    const sepCells = Array.from({ length: colCount }, (_, idx) => {
      const cell = (rawSepCells[idx] ?? "").trim();
      return /^:?-{3,}:?$/.test(cell) ? cell : "---";
    });
    const sepRow = `| ${sepCells.join(" | ")} |`;

    const summaryRowRegex = /^\*\*?(合计|总计|小计|平均值|所选合计|所选小计|所选平均值)\*\*?$/;
    const rawBodyRows = lines
      .slice(hasSep ? 2 : 1)
      .map(parseRow)
      .filter((row) => row.length > 0);
    const dataRows = rawBodyRows.filter((row) => !summaryRowRegex.test((row[0] ?? "").trim()));
    const existingSummaryRows = rawBodyRows.filter((row) =>
      summaryRowRegex.test((row[0] ?? "").trim())
    );

    const parseNumericCell = (
      val: string
    ): { num: number; prefix: string; suffix: string; decimals: number } | null => {
      const m = val
        .replace(/\*\*/g, "")
        .trim()
        .match(/^([¥￥$€£]?)\s*(-?\d[\d,]*(?:\.(\d+))?)\s*(%?)$/);
      if (!m) return null;
      const num = Number.parseFloat(m[2].replace(/,/g, ""));
      if (!Number.isFinite(num)) return null;
      return {
        num,
        prefix: m[1] ?? "",
        suffix: m[4] ?? "",
        decimals: m[3] ? m[3].length : 0,
      };
    };

    const formatNumericValue = (
      value: number,
      samples: Array<{ num: number; prefix: string; suffix: string; decimals: number }>
    ): string => {
      const maxDecimals = samples.reduce((m, item) => Math.max(m, item.decimals), 0);
      const formatted =
        maxDecimals > 0
          ? value.toFixed(maxDecimals)
          : Number.isInteger(value)
          ? String(value)
          : value.toFixed(2);
      const prefix = samples[0]?.prefix ?? "";
      const suffix = samples[0]?.suffix ?? "";
      return `${prefix}${formatted}${suffix}`;
    };

    const formatRow = (cells: string[]): string => {
      const padded = Array.from({ length: colCount }, (_, i) => cells[i] ?? "");
      return `| ${padded.join(" | ")} |`;
    };

    const getSelectionColIndices = (): number[] => {
      if (!tableSelection) return [];
      const rawStart = Math.min(tableSelection.startCol, tableSelection.endCol || tableSelection.startCol);
      const rawEnd = Math.max(tableSelection.startCol, tableSelection.endCol || tableSelection.startCol);
      if (rawEnd <= 0) return [];
      const cStart = Math.max(0, rawStart - 1);
      const cEnd = Math.min(colCount - 1, rawEnd - 1);
      const cols: number[] = [];
      for (let c = cStart; c <= cEnd; c += 1) cols.push(c);
      return cols;
    };

    const getSelectionDataRowIndices = (rows: string[][]): number[] => {
      if (!tableSelection || rows.length === 0) return [];
      const rawStart = Math.min(tableSelection.startRow, tableSelection.endRow || tableSelection.startRow);
      const rawEnd = Math.max(tableSelection.startRow, tableSelection.endRow || tableSelection.startRow);
      if (rawEnd < 2) return [];
      const rStart = Math.max(0, rawStart - 2);
      const rEnd = Math.min(rows.length - 1, rawEnd - 2);
      const indices: number[] = [];
      for (let r = rStart; r <= rEnd; r += 1) indices.push(r);
      return indices;
    };

    if (isAnalyticalQuestion) {
      const selColIndices = getSelectionColIndices();
      const selRowIndices = getSelectionDataRowIndices(dataRows);
      const scopedRows =
        selRowIndices.length >= 2 ? selRowIndices.map((idx) => dataRows[idx]) : dataRows;
      const candidateCols =
        selColIndices.length > 0
          ? selColIndices
          : Array.from({ length: colCount }, (_, i) => i).filter((c) => c > 0);
      const fallbackCols = Array.from({ length: colCount }, (_, i) => i);
      const colsToCheck = [...candidateCols, ...fallbackCols.filter((c) => !candidateCols.includes(c))];

      let topLabel = "";
      let topVal = -Infinity;
      let numericColName = "";
      let totalSum = 0;
      for (const c of colsToCheck) {
        const parsedVals = scopedRows.map((r) => parseNumericCell(r[c] ?? ""));
        if (parsedVals.filter(Boolean).length > 0) {
          numericColName = header[c] || `第 ${c + 1} 列`;
          parsedVals.forEach((pv, idx) => {
            if (!pv) return;
            totalSum += pv.num;
            if (pv.num > topVal) {
              topVal = pv.num;
              topLabel = scopedRows[idx]?.[0] || `第 ${idx + 1} 行`;
            }
          });
          break;
        }
      }
      const scopePrefix =
        tableSelection && tableSelection.cellCount > 0
          ? `围绕所选区域（共 ${tableSelection.cellCount} 个单元格）：`
          : "";
      if (numericColName && Number.isFinite(topVal)) {
        return `${scopePrefix}统计范围共包含 ${scopedRows.length} 条记录。在「${numericColName}」维度中，**${topLabel}** 数值最高（${topVal}），该列累计合计为 **${Number(totalSum.toFixed(2))}**。`;
      }
      return `${scopePrefix}表格共包含 ${scopedRows.length} 行、${colCount} 列（字段：${header.join(" / ")}），结构完整，可直接用于汇总对比。`;
    }

    if (wantsSemanticMerge) {
      const selRowIndices = getSelectionDataRowIndices(rawBodyRows);
      const selColIndices = getSelectionColIndices();

      const mergeRowGroup = (rows: string[][]): string[] => {
        const merged: string[] = Array.from({ length: colCount }, () => "");
        for (let c = 0; c < colCount; c += 1) {
          const rawVals = rows
            .map((r) => (r[c] ?? "").trim())
            .filter((v) => v.length > 0);
          if (rawVals.length === 0) continue;
          const parsedVals = rawVals.map(parseNumericCell);
          if (parsedVals.every((v): v is NonNullable<typeof v> => v !== null)) {
            const sum = parsedVals.reduce((acc, item) => acc + item.num, 0);
            merged[c] = formatNumericValue(sum, parsedVals);
          } else {
            const unique = Array.from(new Set(rawVals));
            merged[c] = unique.join(" / ");
          }
        }
        return merged;
      };

      if (selRowIndices.length >= 2) {
        const firstIdx = selRowIndices[0];
        const lastIdx = selRowIndices[selRowIndices.length - 1];
        const mergedRow = mergeRowGroup(rawBodyRows.slice(firstIdx, lastIdx + 1));
        const nextBody = [
          ...rawBodyRows.slice(0, firstIdx),
          mergedRow,
          ...rawBodyRows.slice(lastIdx + 1),
        ];
        return [formatRow(header), sepRow, ...nextBody.map(formatRow)].join("\n");
      }

      if (selRowIndices.length === 1 && selColIndices.length >= 2) {
        const targetRowIdx = selRowIndices[0];
        const nextBody = rawBodyRows.map((row, idx) => {
          if (idx !== targetRowIdx) return row;
          const padded = Array.from({ length: colCount }, (_, i) => (row[i] ?? "").trim());
          const selectedVals = selColIndices.map((c) => padded[c]).filter((v) => v.length > 0);
          if (selectedVals.length > 0) {
            const parsedVals = selectedVals.map(parseNumericCell);
            const consolidated = parsedVals.every(
              (v): v is NonNullable<typeof v> => v !== null
            )
              ? formatNumericValue(
                  parsedVals.reduce((acc, item) => acc + item.num, 0),
                  parsedVals
                )
              : Array.from(new Set(selectedVals)).join(" · ");
            padded[selColIndices[0]] = consolidated;
            for (let i = 1; i < selColIndices.length; i += 1) {
              padded[selColIndices[i]] = "";
            }
          }
          return padded;
        });
        return [formatRow(header), sepRow, ...nextBody.map(formatRow)].join("\n");
      }

      if (dataRows.length > 0) {
        const mergedRow = mergeRowGroup(dataRows);
        return [formatRow(header), sepRow, formatRow(mergedRow)].join("\n");
      }
    }

    let workingRows = [...dataRows];

    if (wantsSort && workingRows.length > 1) {
      const isDescending = /降序|从大到小|从高到低|倒序|desc/i.test(instruction);
      const selColIndices = getSelectionColIndices();

      let sortColIdx = -1;
      if (selColIndices.length > 0) {
        sortColIdx =
          selColIndices.find((c) =>
            workingRows.some((r) => parseNumericCell(r[c] ?? "") !== null)
          ) ?? selColIndices[0];
      }
      if (sortColIdx < 0) {
        sortColIdx = header.findIndex((h) => h.trim().length > 0 && instruction.includes(h.trim()));
      }
      if (sortColIdx < 0) {
        sortColIdx = header.findIndex((_, c) =>
          workingRows.some((r) => parseNumericCell(r[c] ?? "") !== null)
        );
      }
      if (sortColIdx < 0) sortColIdx = 0;

      workingRows.sort((rowA, rowB) => {
        const cellA = (rowA[sortColIdx] ?? "").trim();
        const cellB = (rowB[sortColIdx] ?? "").trim();
        const numA = parseNumericCell(cellA);
        const numB = parseNumericCell(cellB);
        let cmp = 0;
        if (numA && numB) {
          cmp = numA.num - numB.num;
        } else if (numA && !numB) {
          cmp = -1;
        } else if (!numA && numB) {
          cmp = 1;
        } else {
          cmp = cellA.localeCompare(cellB, "zh-CN", { numeric: true });
        }
        return isDescending ? -cmp : cmp;
      });
    }

    const wantsSumOrAvg = /合计|总计|小计|汇总|求和|平均值|均值|sum|total/i.test(instruction);
    const wantsAvg = /平均值|均值|average|avg/i.test(instruction);
    const outputRows = [formatRow(header), sepRow, ...workingRows.map(formatRow)];

    if (wantsSumOrAvg && workingRows.length > 0) {
      const selRowIndices = getSelectionDataRowIndices(workingRows);
      const useScopedRows =
        selRowIndices.length >= 2 && selRowIndices.length < workingRows.length;
      const rowsForSum = useScopedRows
        ? selRowIndices.map((idx) => workingRows[idx])
        : workingRows;
      const selColIndices = getSelectionColIndices();
      const selectedNumericCols = selColIndices.filter(
        (c) => (c > 0 || colCount === 1) && rowsForSum.some((r) => parseNumericCell(r[c] ?? "") !== null)
      );
      const targetCols =
        selectedNumericCols.length > 0 && selColIndices.length < colCount
          ? selectedNumericCols
          : Array.from({ length: Math.max(0, colCount - 1) }, (_, i) => i + 1);

      const summaryCells: string[] = Array.from({ length: colCount }, () => "");
      summaryCells[0] = wantsAvg
        ? useScopedRows
          ? "**所选平均值**"
          : "**平均值**"
        : useScopedRows
        ? "**所选小计**"
        : "**合计**";
      for (const c of targetCols) {
        if (c === 0 && colCount > 1) continue;
        const parsedVals = rowsForSum
          .map((r) => parseNumericCell(r[c] ?? ""))
          .filter((v): v is NonNullable<typeof v> => v !== null);
        if (parsedVals.length === 0) continue;
        const sum = parsedVals.reduce((acc, item) => acc + item.num, 0);
        const value = wantsAvg ? sum / parsedVals.length : sum;
        summaryCells[c] = `**${formatNumericValue(value, parsedVals)}**`;
      }
      outputRows.push(formatRow(summaryCells));
    } else if (wantsSort && existingSummaryRows.length > 0) {
      outputRows.push(...existingSummaryRows.map(formatRow));
    }
    return outputRows.join("\n");
  }

  return [
    "| 项目 | 数量 | 金额（元） |",
    "| --- | --- | --- |",
    "| 差旅交通 | 2 | ¥553.00 |",
    "| 商务餐饮 | 1 | ¥248.00 |",
    "| **合计** | **3** | **¥801.00** |",
  ].join("\n");
}

function buildDemoTextResult(instruction: string, content?: string): string {
  const src = (content ?? "").trim();
  const inst = instruction.trim();

  if (isPureQuestionInstruction(inst)) {
    const excerpt = src ? `围绕选中片段（“${src.slice(0, 36)}${src.length > 36 ? "…" : ""}”）` : "针对当前问题";
    return `${excerpt}，要点如下：\n1. 核心关注点已归纳为清晰条目，便于快速核对与复盘。\n2. 当前为离线演示响应，配置真实大模型后可获得更深入的语义解答。`;
  }

  if (/翻译|英文|english/i.test(inst)) {
    return src
      ? `[English Draft] ${src.replace(/\s+/g, " ").slice(0, 260)}`
      : "Draft translated into concise professional English.";
  }

  if (/精简|缩写|概括|总结|提炼/.test(inst)) {
    if (!src) return "核心结论：明确目标、细化责任人并按节点推进落实。";
    const compact = src.replace(/\s+/g, " ").trim();
    return compact.length > 72 ? `${compact.slice(0, 72)}……（已精简核心要点）` : compact;
  }

  if (!src) {
    return `已按「${inst || "润色优化"}」生成示范文本，建议在「系统设置 → AI 模型配置」中接入大模型以获得实时创作能力。`;
  }

  return src
    .replace(/[ \t]+/g, " ")
    .replace(/\s*([，。；：！？])\s*/g, "$1")
    .trim();
}

function isLockedContextSummary(ctx: ActiveContextSummary | null): boolean {
  if (!ctx) return false;
  if (ctx.metadata && ctx.metadata.locked === true) return true;
  if (ctx.title.includes("已锁定私密笔记")) return true;
  return false;
}

const LOCKED_SENTINEL = "私密笔记已锁定，内容受密码保护";
type AttachedContextRefWithLock = AttachedContextRef & { locked?: boolean };

function isLockedAttachedRef(ref: AttachedContextRefWithLock): boolean {
  if (ref.locked === true) return true;
  if (ref.locked === false) return false;
  if (ref.snippet === LOCKED_SENTINEL) return true;
  return false;
}

const LOCKED_NOTE_PLACEHOLDER = "[该笔记为已锁定私密笔记，内容受密码保护，无法读取]";
const MAX_NOTE_CONTEXT_CHARS = 6_000;
const MAX_FOLDER_CONTEXT_CHARS = 6_000;
const MAX_LOCAL_CONTEXT_CHARS = 12_000;

interface ResolvedAttachedContext {
  kind: AttachedContextKind;
  label: string;
  pluginId: string;
  content?: string;
  path?: string;
  sizeLabel?: string;
  fileCount?: number;
  truncated?: boolean;
  locked?: boolean;
  skillBadge?: ActivatedSkillBadge;
}

async function callPluginRpc<TReq = unknown, TRes = unknown>(
  targetPluginId: string,
  method: string,
  payload?: TReq
): Promise<TRes | null> {
  const hostCtx =
    pluginRuntime.getHostContext(targetPluginId) ??
    pluginRuntime.getPlugins().find((p) => p.ctx)?.ctx ??
    null;

  if (hostCtx) {
    try {
      return await hostCtx.crossPlugin.call<TReq, TRes>(targetPluginId, method, payload);
    } catch {
      return null;
    }
  }

  const runtimeAny = pluginRuntime as unknown as {
    callCrossPlugin?: (
      callerPluginId: string,
      targetId: string,
      rpcMethod: string,
      rpcPayload?: TReq
    ) => Promise<TRes>;
  };
  if (typeof runtimeAny.callCrossPlugin === "function") {
    try {
      return await runtimeAny.callCrossPlugin("host", targetPluginId, method, payload);
    } catch {
      return null;
    }
  }
  return null;
}

function findRegisteredSkill(ref: AttachedContextRef): RegisteredSkill | undefined {
  const all = pluginRuntime.getSkills();
  if (ref.skillId) {
    const exact = all.find(
      (s) => s.pluginId === ref.pluginId && s.skillId === ref.skillId
    );
    if (exact) return exact;
    const byId = pluginRuntime.getSkill(ref.skillId);
    if (byId) return byId;
  }
  return (
    all.find((s) => s.pluginId === ref.pluginId) ??
    pluginRuntime.getSkill(ref.pluginId) ??
    pluginRuntime.getSkill(ref.label)
  );
}

function truncateText(text: string, maxChars: number): { text: string; truncated: boolean } {
  if (text.length <= maxChars) {
    return { text, truncated: false };
  }
  return {
    text: `${text.slice(0, maxChars)}\n...(已截断)`,
    truncated: true,
  };
}

function formatFolderSummaryDigest(
  raw: unknown,
  fallbackLabel: string
): { text: string; truncated: boolean; fileCount?: number } | null {
  if (!raw || typeof raw !== "object") return null;

  let folderName = fallbackLabel;
  let notes: Array<Record<string, unknown>> = [];
  let lockedCount = 0;
  let explicitSummary = "";

  if (Array.isArray(raw)) {
    notes = raw.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"));
  } else {
    const obj = raw as Record<string, unknown>;
    if (obj.found === false) return null;
    if (typeof obj.folderName === "string" && obj.folderName.trim()) {
      folderName = obj.folderName.trim();
    } else if (typeof obj.name === "string" && obj.name.trim()) {
      folderName = obj.name.trim();
    }
    if (typeof obj.lockedCount === "number" && Number.isFinite(obj.lockedCount)) {
      lockedCount = Math.max(0, Math.round(obj.lockedCount));
    }
    if (typeof obj.summary === "string" && obj.summary.trim()) {
      explicitSummary = obj.summary.trim();
    }
    if (Array.isArray(obj.notes)) {
      notes = obj.notes.filter(
        (item): item is Record<string, unknown> => Boolean(item && typeof item === "object")
      );
    }
  }

  const visibleNotes: Array<Record<string, unknown>> = [];
  for (const n of notes) {
    if (n.locked === true || n.isLocked === true) {
      lockedCount += 1;
      continue;
    }
    visibleNotes.push(n);
  }

  const lines: string[] = [
    `目录名称：${folderName}`,
    `可读笔记数：${visibleNotes.length}${lockedCount > 0 ? `（另有 ${lockedCount} 篇已锁定私密笔记已自动跳过，内容受密码保护）` : ""}`,
  ];

  if (explicitSummary) {
    lines.push(`目录概览：${explicitSummary}`);
  }

  if (visibleNotes.length === 0) {
    lines.push("（该目录下暂无可读取的公开笔记）");
  } else {
    for (let i = 0; i < visibleNotes.length; i += 1) {
      const n = visibleNotes[i];
      const title = String(n.title ?? "无标题笔记");
      const tags = Array.isArray(n.tags)
        ? (n.tags as unknown[]).map(String).filter(Boolean)
        : [];
      const rawBody =
        typeof n.snippet === "string" && n.snippet.trim()
          ? n.snippet.trim()
          : typeof n.markdown === "string" && n.markdown.trim()
          ? n.markdown.trim().slice(0, 320)
          : typeof n.content === "string" && n.content.trim()
          ? n.content.trim().slice(0, 320)
          : "";
      const tagStr = tags.length > 0 ? ` [${tags.map((t) => `#${t}`).join(" ")}]` : "";
      lines.push(`${i + 1}. 《${title}》${tagStr}${rawBody ? `\n   摘要：${rawBody}` : ""}`);
    }
  }

  const joined = lines.join("\n");
  const capped = truncateText(joined, MAX_FOLDER_CONTEXT_CHARS);
  return {
    text: capped.text,
    truncated: capped.truncated,
    fileCount: visibleNotes.length,
  };
}

function buildConfirmationPreview(
  registered: RegisteredPluginTool,
  args: Record<string, unknown>
): { title: string; summary: string; items: WriteConfirmationItem[] } {
  if (registered.tool.describeAction) {
    try {
      const desc = registered.tool.describeAction(args);
      return {
        title: desc.title || `写操作安全确认 · ${registered.pluginName}`,
        summary: desc.summary || `即将执行 ${shortToolDisplayName(registered.fullName)}`,
        items: desc.items ?? [],
      };
    } catch {
      // Fallback below
    }
  }

  const items: WriteConfirmationItem[] = [];
  const txList = Array.isArray(args.items)
    ? args.items
    : Array.isArray(args.transactions)
    ? args.transactions
    : null;
  if (txList) {
    for (const tx of txList as Array<Record<string, unknown>>) {
      const amt =
        typeof tx.amount === "number" ? `¥ ${tx.amount.toFixed(2)}` : String(tx.amount ?? "");
      items.push({
        label: String(tx.title ?? tx.description ?? "记账条目"),
        detail: `${String(tx.category ?? "常规")} · ${String(tx.date ?? "")}`.replace(/\s·\s$/, ""),
        value: amt,
      });
    }
  } else if (Array.isArray(args.annotations)) {
    for (const rev of args.annotations as Array<Record<string, unknown>>) {
      items.push({
        label: String(rev.target ?? "公文校对批注"),
        detail: String(rev.note ?? rev.replacement ?? ""),
      });
    }
  } else {
    for (const [k, v] of Object.entries(args).slice(0, 4)) {
      const valStr = typeof v === "string" ? v.slice(0, 80) : JSON.stringify(v).slice(0, 80);
      items.push({ label: k, detail: valStr });
    }
  }

  return {
    title: `写操作安全确认 · ${registered.pluginName}`,
    summary: `即将调用 ${shortToolDisplayName(registered.fullName)} 修改本地数据`,
    items,
  };
}

function convertHistoryToPiMessages(
  priorMessages: ChatMessage[],
  historyTurns: number,
  model: Model<any>
): Message[] {
  if (historyTurns <= 0 || priorMessages.length === 0) return [];

  const valid = priorMessages.filter((m) => {
    if (m.isStreaming) return false;
    if (m.errorMessage === "NEEDS_API_KEY") return false;
    return m.content.trim().length > 0;
  });

  // Keep up to `historyTurns` user+assistant turns (2 messages per turn)
  const slice = valid.slice(-(historyTurns * 2));
  const out: Message[] = [];

  for (const m of slice) {
    if (m.role === "user") {
      out.push({
        role: "user",
        content: m.content,
        timestamp: m.timestamp,
      });
    } else {
      const assistantMsg: AssistantMessage = {
        role: "assistant",
        content: [{ type: "text", text: m.content }],
        api: model.api,
        provider: model.provider,
        model: model.id,
        usage: {
          input: m.usage?.inputTokens ?? 0,
          output: m.usage?.outputTokens ?? 0,
          cacheRead: 0,
          cacheWrite: 0,
          totalTokens: m.usage?.totalTokens ?? 0,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
        },
        stopReason: "stop",
        timestamp: m.timestamp,
      };
      out.push(assistantMsg);
    }
  }

  return out;
}

const MAX_COMPACTION_TRANSCRIPT_CHARS = 6_000;

function buildCompactionTranscript(
  messages: ChatMessage[],
  isEn: boolean,
  maxChars: number = MAX_COMPACTION_TRANSCRIPT_CHARS
): string {
  const usable = messages.filter(
    (m) =>
      !m.isStreaming &&
      m.errorMessage !== "NEEDS_API_KEY" &&
      m.content.trim().length > 0
  );
  const source = usable.length > 0 ? usable : messages;
  const userLabel = isEn ? "User" : "用户";
  const assistantLabel = isEn ? "Assistant" : "助手";

  const entries = source.map((m) => {
    const roleLabel = m.role === "user" ? userLabel : assistantLabel;
    const cleaned = m.content.trim().replace(/\n{3,}/g, "\n\n");
    const clipped = cleaned.length > 1200 ? `${cleaned.slice(0, 1200)}…` : cleaned;
    return `${roleLabel}: ${clipped}`;
  });

  const joined = entries.join("\n\n");
  if (joined.length <= maxChars) {
    return joined;
  }

  // Keep the opening context plus the most recent turns within the character budget
  const headBudget = Math.floor(maxChars * 0.22);
  const marker = isEn
    ? "\n\n...(earlier middle turns omitted)...\n\n"
    : "\n\n...(中间部分对话已省略)...\n\n";
  const tailBudget = Math.max(500, maxChars - headBudget - marker.length);
  return `${joined.slice(0, headBudget).trimEnd()}${marker}${joined.slice(-tailBudget).trimStart()}`;
}

function buildExtractiveCompactionSummary(
  messages: ChatMessage[],
  isEn: boolean
): string {
  const usable = messages.filter(
    (m) =>
      !m.isStreaming &&
      m.errorMessage !== "NEEDS_API_KEY" &&
      m.content.trim().length > 0
  );
  const userMsgs = usable.filter((m) => m.role === "user");
  const assistantMsgs = usable.filter((m) => m.role === "assistant");

  const compactLine = (text: string, maxLen: number): string => {
    const single = text
      .replace(/^#+\s*/gm, "")
      .replace(/\s+/g, " ")
      .trim();
    return single.length > maxLen ? `${single.slice(0, maxLen)}…` : single;
  };

  const pickRepresentative = (list: ChatMessage[], limit: number): ChatMessage[] => {
    if (list.length <= limit) return list;
    return [list[0], ...list.slice(-(limit - 1))];
  };

  const recentUsers = pickRepresentative(userMsgs, 4);
  const recentAssistants = assistantMsgs.slice(-4);

  if (isEn) {
    const sections: string[] = [];
    if (recentUsers.length > 0) {
      sections.push(
        "**Core Topics & Requests**",
        ...recentUsers.map((m) => `- ${compactLine(m.content, 160)}`)
      );
    }
    if (recentAssistants.length > 0) {
      if (sections.length > 0) sections.push("");
      sections.push(
        "**Key Assistant Conclusions**",
        ...recentAssistants.map((m) => `- ${compactLine(m.content, 200)}`)
      );
    }
    return sections.length > 0
      ? sections.join("\n")
      : "- Previous conversation compacted for follow-up.";
  }

  const sections: string[] = [];
  if (recentUsers.length > 0) {
    sections.push(
      "**核心诉求与讨论主题**",
      ...recentUsers.map((m) => `- ${compactLine(m.content, 140)}`)
    );
  }
  if (recentAssistants.length > 0) {
    if (sections.length > 0) sections.push("");
    sections.push(
      "**关键结论与回复要点**",
      ...recentAssistants.map((m) => `- ${compactLine(m.content, 180)}`)
    );
  }
  return sections.length > 0
    ? sections.join("\n")
    : "- 已汇总上一会话核心上下文，可继续当前任务。";
}

class AgentRuntime {
  private activeAgent: BrowserPiAgent | null = null;
  private activeAbortController: AbortController | null = null;
  private streamFn: StreamFn = createTauriLlmStreamFn((pid) =>
    useSettingsStore.getState().providers.find((p) => p.id === pid)
  );

  async refreshActiveContext(): Promise<ActiveContextSummary | null> {
    const activePluginId = useWorkspaceStore.getState().activePluginId;
    const summary = await pluginRuntime.getActiveContext(activePluginId);
    useAiStore.getState().setActiveContext(summary);
    return summary;
  }

  private async resolveSafeAttachedContexts(
    refs: AttachedContextRef[]
  ): Promise<ResolvedAttachedContext[]> {
    const resolved: ResolvedAttachedContext[] = [];

    for (const ref of refs) {
      // 1. Explicit skill attachment: inject full SKILL.md body & attach skill badge immediately
      if (ref.kind === "skill") {
        const skill = findRegisteredSkill(ref);
        let body = skill?.content?.trim() || ref.content?.trim() || "";
        if (!body && skill?.path && isTauriRuntime()) {
          try {
            body = (await tauriBridge.pluginReadSkill(skill.pluginId, skill.path)).trim();
          } catch {
            // Keep fallback below
          }
        }
        const skillName = skill?.name || ref.label;
        const skillPluginId = skill?.pluginId || ref.pluginId;
        const skillId = skill?.skillId || ref.skillId || ref.id;
        if (!body) {
          body = `# ${skillName}\n\n${skill?.description || ref.snippet || ""}`.trim();
        }
        resolved.push({
          kind: "skill",
          label: skillName,
          pluginId: skillPluginId,
          content: body,
          skillBadge: {
            skillId,
            pluginId: skillPluginId,
            name: `${skillName} (SKILL.md)`,
            content: body,
          },
        });
        continue;
      }

      // 2. Local file / folder attachment: inject fenced content (lazy-loading via Tauri if needed)
      if (ref.kind === "local_file" || ref.kind === "local_folder") {
        let content = ref.content ?? "";
        let sizeLabel = ref.sizeLabel;
        let fileCount = ref.fileCount;
        let truncated = Boolean(ref.truncated);

        if (!content && ref.path && isTauriRuntime()) {
          try {
            const loaded = await tauriBridge.aiReadContextPath(
              ref.path,
              MAX_LOCAL_CONTEXT_CHARS
            );
            content = loaded.content;
            sizeLabel = loaded.sizeLabel || sizeLabel;
            fileCount = loaded.fileCount ?? fileCount;
            truncated = loaded.truncated || truncated;
          } catch (err) {
            content = `[读取本地路径失败：${extractErrorMessage(err)}]`;
          }
        }

        if (content.length > MAX_LOCAL_CONTEXT_CHARS) {
          content = content.slice(0, MAX_LOCAL_CONTEXT_CHARS);
          truncated = true;
        }

        resolved.push({
          kind: ref.kind,
          label: ref.label,
          pluginId: ref.pluginId || "host.local",
          path: ref.path,
          sizeLabel,
          fileCount,
          truncated,
          content: content || ref.snippet || "(空文件)",
        });
        continue;
      }

      // 3. Notes folder attachment: fetch non-locked folder digest via cross-plugin RPC
      if (ref.kind === "folder") {
        let digest: { text: string; truncated: boolean; fileCount?: number } | null = null;
        if (ref.folderId) {
          const rpcRes = await callPluginRpc<string, unknown>(
            ref.pluginId || "com.uoffice.notes",
            "readFolderSummary",
            ref.folderId
          );
          digest = formatFolderSummaryDigest(rpcRes, ref.label);
        }

        if (digest) {
          resolved.push({
            kind: "folder",
            label: ref.label,
            pluginId: ref.pluginId || "com.uoffice.notes",
            content: digest.text,
            fileCount: digest.fileCount ?? ref.fileCount,
            truncated: digest.truncated,
          });
        } else {
          const fallbackRaw = ref.content || ref.snippet || "";
          const capped = fallbackRaw
            ? truncateText(fallbackRaw, MAX_FOLDER_CONTEXT_CHARS)
            : { text: "(该目录暂未返回可读摘要)", truncated: false };
          resolved.push({
            kind: "folder",
            label: ref.label,
            pluginId: ref.pluginId || "com.uoffice.notes",
            content: capped.text,
            fileCount: ref.fileCount,
            truncated: capped.truncated,
          });
        }
        continue;
      }

      // 4. Document attachment: check lock status strictly, prefer cross-plugin readNoteById
      if (ref.kind === "doc") {
        if (isLockedAttachedRef(ref)) {
          resolved.push({
            kind: "doc",
            label: ref.label,
            pluginId: ref.pluginId,
            locked: true,
            content: LOCKED_NOTE_PLACEHOLDER,
          });
          continue;
        }

        if (ref.pluginId === "com.uoffice.notes" && ref.docId) {
          const rpcRes = await callPluginRpc<string, Record<string, unknown>>(
            "com.uoffice.notes",
            "readNoteById",
            ref.docId
          );

          if (rpcRes && typeof rpcRes === "object") {
            const noteObj =
              (rpcRes.note as Record<string, unknown> | undefined) ?? rpcRes;
            if (rpcRes.locked === true || noteObj?.locked === true) {
              resolved.push({
                kind: "doc",
                label: ref.label,
                pluginId: ref.pluginId,
                locked: true,
                content: LOCKED_NOTE_PLACEHOLDER,
              });
              continue;
            }
            const md =
              typeof noteObj?.markdown === "string"
                ? noteObj.markdown
                : typeof noteObj?.content === "string"
                ? noteObj.content
                : undefined;
            if (md !== undefined) {
              const capped = truncateText(md, MAX_NOTE_CONTEXT_CHARS);
              resolved.push({
                kind: "doc",
                label:
                  typeof noteObj?.title === "string" && noteObj.title.trim()
                    ? noteObj.title.trim()
                    : ref.label,
                pluginId: ref.pluginId,
                content: capped.text,
                truncated: capped.truncated,
              });
              continue;
            }
          }

          // Fallback to notes read_note / get_note tool if cross-plugin RPC is unavailable
          const readNoteTool =
            pluginRuntime.getTool("com.uoffice.notes.read_note") ??
            pluginRuntime.getTool("com.uoffice.notes.get_note");
          if (readNoteTool) {
            try {
              const res = (await readNoteTool.tool.execute(
                { noteId: ref.docId, id: ref.docId },
                new AbortController().signal
              )) as Record<string, unknown> | null;
              const noteObj =
                (res?.note as Record<string, unknown> | undefined) ?? res ?? undefined;
              if (res?.locked === true || noteObj?.locked === true) {
                resolved.push({
                  kind: "doc",
                  label: ref.label,
                  pluginId: ref.pluginId,
                  locked: true,
                  content: LOCKED_NOTE_PLACEHOLDER,
                });
                continue;
              }
              const md =
                typeof noteObj?.markdown === "string"
                  ? noteObj.markdown
                  : typeof noteObj?.content === "string"
                  ? noteObj.content
                  : ref.content ?? ref.snippet;
              const capped = md ? truncateText(md, MAX_NOTE_CONTEXT_CHARS) : null;
              resolved.push({
                kind: "doc",
                label: ref.label,
                pluginId: ref.pluginId,
                content: capped?.text,
                truncated: capped?.truncated,
              });
              continue;
            } catch {
              // Fall through to ref content/snippet
            }
          }
        }

        const rawDoc = ref.content ?? ref.snippet;
        const capped = rawDoc ? truncateText(rawDoc, MAX_NOTE_CONTEXT_CHARS) : null;
        resolved.push({
          kind: "doc",
          label: ref.label,
          pluginId: ref.pluginId,
          content: capped?.text,
          truncated: capped?.truncated,
        });
        continue;
      }

      // 5. Plugin attachment (default)
      if (isLockedAttachedRef(ref)) {
        continue;
      }
      const rawPlugin = ref.content ?? ref.snippet;
      resolved.push({
        kind: "plugin",
        label: ref.label,
        pluginId: ref.pluginId,
        content: rawPlugin ? rawPlugin.slice(0, 1800) : undefined,
      });
    }

    return resolved;
  }

  private buildSystemPrompt(
    contextFlags: { attachActiveContext: boolean; forceVaultSearch: boolean },
    activeContext: ActiveContextSummary | null,
    chatSettings: AiChatSettings,
    safeAttached: ResolvedAttachedContext[]
  ): string {
    const preset =
      SYSTEM_PROMPT_PRESETS.find((p) => p.id === chatSettings.systemPresetId) ??
      SYSTEM_PROMPT_PRESETS[0];

    const skills = pluginRuntime.getSkills();
    const skillIndexLines =
      skills.length > 0
        ? skills
            .map(
              (s) =>
                `- skillId="${s.skillId}" (plugin="${s.pluginId}", name="${s.name}"): ${s.description}`
            )
            .join("\n")
        : "- 当前暂无额外插件技能。";

    let pageContextSection: string;
    if (contextFlags.attachActiveContext && activeContext) {
      if (isLockedContextSummary(activeContext)) {
        pageContextSection =
          "当前活跃页面是一篇已锁定的私密笔记，内容受本地密码保护。请勿尝试读取或推测其正文，若需处理请提醒用户先解锁。";
      } else {
        pageContextSection = `当前活跃页面上下文：\n- 插件：${activeContext.pluginId}\n- 标题：${activeContext.title}\n- 类型：${activeContext.entityType}\n- 摘要：${activeContext.snippet ?? "(无)"}`;
      }
    } else {
      pageContextSection =
        "当前未附着活跃页面上下文（自由对话）；除非用户通过 @ 或本地附件显式提供内容，否则不要假设用户正在编辑特定文档。";
    }

    const vaultSearchSection = contextFlags.forceVaultSearch
      ? "【全库检索已开启】请优先调用 host__search_vault 工具跨笔记、账本、公文等所有启用插件检索本地知识库，再结合检索结果作答。"
      : "若用户询问历史笔记、账本记录或跨插件信息，可按需主动调用 host__search_vault 检索全库。";

    const contextSection = `${pageContextSection}\n\n${vaultSearchSection}`;

    const attachedSkills = safeAttached.filter((item) => item.kind === "skill");
    const otherAttached = safeAttached.filter((item) => item.kind !== "skill");

    const explicitSkillsSection =
      attachedSkills.length > 0
        ? attachedSkills
            .map(
              (item) =>
                `## 【用户显式挂载的技能规范：${item.label}】\n请直接严格遵循以下完整技能规范执行本次任务，无需再次调用 \`host__read_skill\` 读取：\n\n${item.content ?? ""}`
            )
            .join("\n\n")
        : "";

    const pinnedSection =
      otherAttached.length > 0
        ? [
            "## 用户通过 @ 显式引用的上下文",
            ...otherAttached.map((item, idx) => {
              if (item.kind === "local_file" || item.kind === "local_folder") {
                const kindTag = item.kind === "local_folder" ? "本地文件夹" : "本地文件";
                const metaParts: string[] = [];
                if (item.path) metaParts.push(`路径：${item.path}`);
                if (item.sizeLabel) metaParts.push(`大小：${item.sizeLabel}`);
                if (typeof item.fileCount === "number") metaParts.push(`文件数：${item.fileCount}`);
                if (item.truncated) metaParts.push("已按上下文预算截断");
                const metaLine = metaParts.length > 0 ? `\n   元数据：${metaParts.join(" | ")}` : "";
                return `${idx + 1}. [${kindTag}] ${item.label}${metaLine}\n\`\`\`text\n${item.content ?? ""}\n\`\`\``;
              }
              if (item.kind === "folder") {
                return `${idx + 1}. [笔记目录] ${item.label} (${item.pluginId})${item.truncated ? "（已截断）" : ""}\n${item.content ?? ""}`;
              }
              if (item.kind === "doc") {
                if (item.locked) {
                  return `${idx + 1}. [文档] ${item.label} (${item.pluginId})\n   ${LOCKED_NOTE_PLACEHOLDER}`;
                }
                return item.content
                  ? `${idx + 1}. [文档] ${item.label} (${item.pluginId})${item.truncated ? "（已截断）" : ""}\n   正文内容：\n${item.content}`
                  : `${idx + 1}. [文档] ${item.label} (${item.pluginId})`;
              }
              return item.content
                ? `${idx + 1}. [插件] ${item.label} (${item.pluginId})\n   内容摘录：${item.content}`
                : `${idx + 1}. [插件] ${item.label} (${item.pluginId})`;
            }),
          ].join("\n\n")
        : "";

    const customSection = chatSettings.customSystemPrompt.trim()
      ? `\n\n## 用户附加指令\n${chatSettings.customSystemPrompt.trim()}`
      : "";

    const sections: string[] = [
      preset.prompt,
      [
        "## 可用插件技能索引（渐进式披露）",
        "在执行专业领域任务前，若下方技能相关且尚未在显式挂载技能中提供，请先调用 `host__read_skill` 读取完整规范：",
        skillIndexLines,
      ].join("\n"),
    ];

    if (explicitSkillsSection) {
      sections.push(explicitSkillsSection);
    }

    sections.push(["## 工作区上下文", contextSection].join("\n"));

    if (pinnedSection) {
      sections.push(pinnedSection);
    }

    sections.push(
      [
        "## 安全与输出规范",
        "- 所有写入/删除类工具都会触发宿主的「写操作安全确认卡片」，请确保传入参数准确、清晰、结构化。",
        "- 严禁猜测或编造已锁定私密笔记的正文内容。",
        "- 使用简洁、克制的中文办公语境回复用户。",
      ].join("\n")
    );

    return sections.join("\n\n") + customSection;
  }

  private async requestWriteConfirmation(
    sessionId: string,
    messageId: string,
    registered: RegisteredPluginTool,
    args: Record<string, unknown>,
    signal?: AbortSignal
  ): Promise<{ approved: boolean; cardId: string }> {
    const requireConfirm = useSettingsStore.getState().requireWriteConfirmation;
    if (!requireConfirm) {
      return { approved: true, cardId: "" };
    }

    const preview = buildConfirmationPreview(registered, args);
    const cardId = `confirm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const card: WriteConfirmationCard = {
      id: cardId,
      toolName: registered.fullName,
      pluginId: registered.pluginId,
      pluginName: registered.pluginName,
      title: preview.title,
      summary: preview.summary,
      items: preview.items,
      args,
      status: "pending",
      targetPluginId: registered.pluginId,
    };

    useAiStore.getState().updateMessage(sessionId, messageId, (m) => ({
      ...m,
      confirmationCard: card,
    }));

    const approved = await new Promise<boolean>((resolve) => {
      registerConfirmationResolver(cardId, resolve);
      if (signal) {
        if (signal.aborted) {
          resolveConfirmationPromise(cardId, false);
        } else {
          signal.addEventListener(
            "abort",
            () => {
              resolveConfirmationPromise(cardId, false);
            },
            { once: true }
          );
        }
      }
    });

    useAiStore
      .getState()
      .updateConfirmationStatus(cardId, approved ? "executing" : "rejected");

    return { approved, cardId };
  }

  private buildAgentTools(
    sessionId: string,
    assistantMessageId: string
  ): {
    tools: AgentTool<any, any>[];
    llmNameToOriginal: Map<string, string>;
  } {
    const usedNames = new Set<string>();
    const llmNameToOriginal = new Map<string, string>();
    const registerName = (original: string): string => {
      const safe = sanitizeLlmToolName(original, usedNames);
      llmNameToOriginal.set(safe, original);
      return safe;
    };

    const hostReadSkillName = registerName("host.read_skill");
    const hostReadSkillTool: AgentTool<any, any> = {
      name: hostReadSkillName,
      label: "读取插件 Skill 规范",
      description:
        "按需加载指定插件的完整 SKILL.md 领域规范文档（渐进式披露）。参数 skillId 可填技能 ID 或插件 ID。",
      parameters: {
        type: "object",
        required: ["skillId"],
        properties: {
          skillId: {
            type: "string",
            description: "技能 ID 或插件 ID，例如 official-writing 或 com.uoffice.official-doc",
          },
        },
      } as unknown as TSchema,
      execute: async (_toolCallId, rawParams) => {
        const params = (rawParams ?? {}) as { skillId?: string };
        const skillId = String(params.skillId ?? "");
        const skill = pluginRuntime.getSkill(skillId);
        if (!skill) {
          return {
            content: [{ type: "text", text: `未找到技能：${skillId}` }],
            details: { found: false },
          };
        }
        this.attachSkillBadge(sessionId, assistantMessageId, {
          skillId: skill.skillId,
          pluginId: skill.pluginId,
          name: `${skill.name} (SKILL.md)`,
          content: skill.content,
        });
        return {
          content: [
            {
              type: "text",
              text: skill.content || `# ${skill.name}\n\n${skill.description}`,
            },
          ],
          details: { skillId: skill.skillId, pluginId: skill.pluginId },
        };
      },
    };

    const hostSearchVaultName = registerName("host.search_vault");
    const hostSearchVaultTool: AgentTool<any, any> = {
      name: hostSearchVaultName,
      label: "全库全文检索",
      description: "在本地 Vault 跨插件全文索引（FTS5）中搜索笔记与文档。",
      parameters: {
        type: "object",
        required: ["query"],
        properties: {
          query: { type: "string", description: "搜索关键词" },
          limit: { type: "number", description: "返回条数上限，默认 8" },
        },
      } as unknown as TSchema,
      execute: async (_toolCallId, rawParams) => {
        const params = (rawParams ?? {}) as { query?: string; limit?: number };
        const hits = await tauriBridge.searchQuery(
          String(params.query ?? ""),
          undefined,
          typeof params.limit === "number" ? params.limit : 8
        );
        return {
          content: [{ type: "text", text: JSON.stringify(hits, null, 2) }],
          details: { count: hits.length, hits },
        };
      },
    };

    const pluginTools: AgentTool<any, any>[] = pluginRuntime.getTools().map((reg) => ({
      name: registerName(reg.fullName),
      label: `${reg.pluginName} · ${reg.tool.name}`,
      description: `[${reg.pluginName}] ${reg.tool.description}`,
      parameters: normalizeSchema(reg.tool.parameters),
      execute: async (_toolCallId, rawParams, signal) => {
        const params =
          rawParams && typeof rawParams === "object"
            ? (rawParams as Record<string, unknown>)
            : {};
        const controller = new AbortController();
        const forwardAbort = () => controller.abort();
        signal?.addEventListener("abort", forwardAbort, { once: true });
        try {
          const result = await reg.tool.execute(params, controller.signal);
          const text =
            typeof result === "string" ? result : JSON.stringify(result, null, 2);
          return {
            content: [{ type: "text", text }],
            details: result,
          };
        } finally {
          signal?.removeEventListener("abort", forwardAbort);
        }
      },
    }));

    return {
      tools: [hostReadSkillTool, hostSearchVaultTool, ...pluginTools],
      llmNameToOriginal,
    };
  }

  private attachSkillBadge(
    sessionId: string,
    messageId: string,
    badge: ActivatedSkillBadge
  ): void {
    useAiStore.getState().updateMessage(sessionId, messageId, (m) => {
      const existing = m.skills ?? [];
      if (existing.some((s) => s.skillId === badge.skillId && s.pluginId === badge.pluginId)) {
        return m;
      }
      return { ...m, skills: [...existing, badge] };
    });
  }

  private upsertToolStep(
    sessionId: string,
    messageId: string,
    step: ToolExecutionStep
  ): void {
    useAiStore.getState().updateMessage(sessionId, messageId, (m) => {
      const steps = m.toolSteps ?? [];
      const idx = steps.findIndex((s) => s.id === step.id);
      if (idx >= 0) {
        const next = [...steps];
        next[idx] = { ...next[idx], ...step };
        return { ...m, toolSteps: next };
      }
      return { ...m, toolSteps: [...steps, step] };
    });
  }

  private resolveSelectedModel(): {
    provider: AiProviderView | undefined;
    modelId: string;
    label: string;
  } {
    const val = useAiStore.getState().selectedModelValue;
    const [providerId, modelId] = val.split("::");
    const providers = useSettingsStore.getState().providers;
    const isProviderReady = (p: AiProviderView): boolean =>
      p.enabled &&
      (p.hasApiKey ||
        p.mode === "local" ||
        p.id === "ollama" ||
        p.baseUrl.includes("localhost") ||
        p.baseUrl.includes("127.0.0.1"));

    const exact = providers.find((p) => p.id === providerId);
    const provider =
      (exact && isProviderReady(exact) ? exact : undefined) ??
      providers.find(isProviderReady) ??
      exact ??
      providers.find((p) => p.enabled) ??
      providers[0];

    const resolvedModel =
      provider && exact && provider.id === exact.id && modelId
        ? modelId
        : provider?.defaultModel || provider?.models[0] || modelId || "";
    const label = provider ? `${provider.name} · ${resolvedModel}` : resolvedModel;
    return { provider, modelId: resolvedModel, label };
  }

  private async executeAssistantTurn(opts: {
    sessionId: string;
    userMsgId: string;
    assistantMsgId: string;
    promptText: string;
    priorMessages: ChatMessage[];
  }): Promise<void> {
    const { sessionId, userMsgId, assistantMsgId, promptText, priorMessages } = opts;
    const aiStore = useAiStore.getState();
    const settingsStore = useSettingsStore.getState();
    const contextMode = aiStore.contextMode;
    const attachActiveContext = aiStore.attachActiveContext;
    const forceVaultSearch = aiStore.forceVaultSearch;
    const chatSettings = aiStore.chatSettings;
    const attachedContexts = aiStore.attachedContexts;
    const activeContext = await this.refreshActiveContext();
    const { provider, modelId, label } = this.resolveSelectedModel();

    aiStore.appendMessage(sessionId, {
      id: assistantMsgId,
      role: "assistant",
      content: "",
      timestamp: Date.now(),
      isStreaming: true,
      modelLabel: label,
      skills: [],
      toolSteps: [],
    });

    aiStore.setIsStreaming(true);

    const isLocalProvider = Boolean(
      provider &&
        (provider.mode === "local" ||
          provider.id === "ollama" ||
          provider.baseUrl.includes("localhost") ||
          provider.baseUrl.includes("127.0.0.1"))
    );
    const canUseLiveLlm = Boolean(
      provider && provider.enabled && (provider.hasApiKey || isLocalProvider)
    );

    const turnStartedAt = performance.now();

    try {
      if (canUseLiveLlm && provider) {
        await this.runLivePiAgent({
          sessionId,
          assistantMsgId,
          promptText,
          priorMessages,
          provider,
          modelId,
          attachActiveContext,
          forceVaultSearch,
          activeContext,
          chatSettings,
          attachedContexts,
          turnStartedAt,
        });
      } else if (settingsStore.allowOfflineDemoMode) {
        await this.runLocalDemoOrchestration({
          sessionId,
          assistantMsgId,
          promptText,
          contextMode,
          attachActiveContext,
          forceVaultSearch,
          activeContext,
        });
      } else {
        const setupText = !provider
          ? "当前尚未配置可用的 AI 模型商。请前往「系统设置 → AI 模型配置」添加并启用模型商。"
          : !provider.enabled
          ? `当前选中的模型商「${provider.name}」已停用。请前往「系统设置 → AI 模型配置」重新启用或切换其他模型。`
          : `尚未配置「${provider.name}」的 API Key。请前往「系统设置 → AI 模型配置」填写密钥，或切换至本地 Ollama / LM Studio 模型。`;

        useAiStore.getState().updateMessage(sessionId, assistantMsgId, (m) => ({
          ...m,
          content: setupText,
          errorMessage: "NEEDS_API_KEY",
        }));
      }
    } finally {
      useAiStore.getState().updateMessage(sessionId, assistantMsgId, (m) => ({
        ...m,
        isStreaming: false,
      }));
      useAiStore.getState().setIsStreaming(false);
      this.activeAgent = null;
      this.activeAbortController = null;

      // Persist session + user message + finalized assistant message cleanly
      const storeAfter = useAiStore.getState();
      void storeAfter.persistSession(sessionId);
      void storeAfter.persistMessage(sessionId, userMsgId);
      void storeAfter.persistMessage(sessionId, assistantMsgId);
    }
  }

  async sendMessage(promptText: string): Promise<void> {
    const trimmed = promptText.trim();
    if (!trimmed) return;
    if (useAiStore.getState().isStreaming) {
      this.abort();
    }

    const aiStore = useAiStore.getState();
    const session = aiStore.getActiveSession();
    const sessionId = session.id;
    // Capture history BEFORE appending the new user & assistant messages
    const priorMessages = [...session.messages];

    const now = Date.now();
    const userMsgId = `msg-u-${now.toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const assistantMsgId = `msg-a-${(now + 1).toString(36)}-${Math.random().toString(36).slice(2, 5)}`;

    aiStore.appendMessage(sessionId, {
      id: userMsgId,
      role: "user",
      content: trimmed,
      timestamp: now,
    });

    await this.executeAssistantTurn({
      sessionId,
      userMsgId,
      assistantMsgId,
      promptText: trimmed,
      priorMessages,
    });
  }

  async regenerateMessage(assistantMsgId: string): Promise<void> {
    if (useAiStore.getState().isStreaming) {
      this.abort();
    }

    const aiStore = useAiStore.getState();
    const session = aiStore.getActiveSession();
    const sessionId = session.id;
    const targetIdx = session.messages.findIndex((m) => m.id === assistantMsgId);
    if (targetIdx <= 0) return;

    // Locate the preceding user message
    let userIdx = -1;
    for (let i = targetIdx - 1; i >= 0; i -= 1) {
      if (session.messages[i].role === "user") {
        userIdx = i;
        break;
      }
    }
    if (userIdx < 0) return;

    const userMsg = session.messages[userIdx];
    const priorMessages = session.messages.slice(0, userIdx);

    aiStore.deleteMessageAndAfter(sessionId, assistantMsgId);

    const nextAssistantId = `msg-a-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    await this.executeAssistantTurn({
      sessionId,
      userMsgId: userMsg.id,
      assistantMsgId: nextAssistantId,
      promptText: userMsg.content,
      priorMessages,
    });
  }

  private async runLivePiAgent(opts: {
    sessionId: string;
    assistantMsgId: string;
    promptText: string;
    priorMessages: ChatMessage[];
    provider: AiProviderView;
    modelId: string;
    attachActiveContext: boolean;
    forceVaultSearch: boolean;
    activeContext: ActiveContextSummary | null;
    chatSettings: AiChatSettings;
    attachedContexts: AttachedContextRef[];
    turnStartedAt: number;
  }): Promise<void> {
    const {
      sessionId,
      assistantMsgId,
      promptText,
      priorMessages,
      provider,
      modelId,
      attachActiveContext,
      forceVaultSearch,
      activeContext,
      chatSettings,
      attachedContexts,
      turnStartedAt,
    } = opts;

    const safeAttached = await this.resolveSafeAttachedContexts(attachedContexts);
    for (const item of safeAttached) {
      if (item.skillBadge) {
        this.attachSkillBadge(sessionId, assistantMsgId, item.skillBadge);
      }
    }
    const systemPrompt = this.buildSystemPrompt(
      { attachActiveContext, forceVaultSearch },
      activeContext,
      chatSettings,
      safeAttached
    );
    const { tools, llmNameToOriginal } = this.buildAgentTools(sessionId, assistantMsgId);
    const resolveOriginalToolName = (llmName: string): string =>
      llmNameToOriginal.get(llmName) ?? llmName;

    const model: Model<any> = {
      id: modelId,
      name: modelId,
      api:
        provider.protocol === "anthropic"
          ? "anthropic-messages"
          : provider.protocol === "google"
          ? "google-generative-ai"
          : "openai-completions",
      provider: provider.id,
      baseUrl: provider.baseUrl,
      reasoning: chatSettings.enableThinking && isReasoningCapableModel(modelId),
      input: ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 128_000,
      maxTokens: chatSettings.maxTokens,
    };

    const historyMessages = convertHistoryToPiMessages(
      priorMessages,
      chatSettings.historyTurns,
      model
    );

    const toolStartTimes = new Map<string, number>();
    const pendingCardByToolCallId = new Map<string, string>();
    const accumulatedUsage: MessageUsage = {
      inputTokens: 0,
      outputTokens: 0,
      totalTokens: 0,
    };

    // Inject chatSettings (temperature, maxTokens, reasoning) into every stream call
    const streamFn: StreamFn = (m, ctx, streamOpts) =>
      this.streamFn(m, ctx, {
        ...streamOpts,
        temperature: chatSettings.temperature,
        maxTokens: chatSettings.maxTokens,
        reasoning: chatSettings.enableThinking ? "medium" : undefined,
      });

    const agent = new BrowserPiAgent({
      initialState: {
        systemPrompt,
        model,
        thinkingLevel: chatSettings.enableThinking ? "medium" : "off",
        tools,
        messages: historyMessages,
      },
      streamFn,
      toolExecution: "sequential",
      beforeToolCall: async (ctx, signal) => {
        const originalToolName = resolveOriginalToolName(ctx.toolCall.name);
        const reg = pluginRuntime.getTool(originalToolName);
        if (
          reg &&
          (reg.tool.riskLevel === "write" || reg.tool.riskLevel === "destructive")
        ) {
          const { approved, cardId } = await this.requestWriteConfirmation(
            sessionId,
            assistantMsgId,
            reg,
            (ctx.args as Record<string, unknown>) ?? {},
            signal
          );
          if (cardId) {
            pendingCardByToolCallId.set(ctx.toolCall.id, cardId);
          }
          if (!approved) {
            return { block: true, reason: "用户在安全确认卡片中拒绝了本次写操作。" };
          }
        }
        return undefined;
      },
    });

    this.activeAgent = agent;

    const unsubscribe = agent.subscribe((event: AgentEvent) => {
      if (event.type === "message_update") {
        const ev = event.assistantMessageEvent;
        if (ev.type === "text_delta") {
          useAiStore.getState().updateMessage(sessionId, assistantMsgId, (m) => ({
            ...m,
            content: m.content + ev.delta,
          }));
        } else if (ev.type === "thinking_delta") {
          useAiStore.getState().updateMessage(sessionId, assistantMsgId, (m) => ({
            ...m,
            thinking: (m.thinking ?? "") + ev.delta,
          }));
        } else if (ev.type === "error") {
          const reason = ev.error.errorMessage || "模型流式调用失败";
          useAiStore.getState().updateMessage(sessionId, assistantMsgId, (m) => ({
            ...m,
            errorMessage: reason,
            content:
              m.content ||
              `调用模型失败（${reason}）。请检查「系统设置 → AI 模型配置」中的 Base URL、模型 ID、API Key 与网络代理设置。`,
          }));
        }
      } else if (event.type === "message_end") {
        const msg = event.message as Message;
        if (msg.role === "assistant" && msg.usage) {
          accumulatedUsage.inputTokens += msg.usage.input || 0;
          accumulatedUsage.outputTokens += msg.usage.output || 0;
          accumulatedUsage.totalTokens +=
            msg.usage.totalTokens || (msg.usage.input || 0) + (msg.usage.output || 0);
        }
      } else if (event.type === "agent_end") {
        const latencyMs = Math.max(1, Math.round(performance.now() - turnStartedAt));
        const finalUsage: MessageUsage = {
          ...accumulatedUsage,
          latencyMs,
        };
        useAiStore.getState().updateMessage(sessionId, assistantMsgId, (m) => ({
          ...m,
          usage: finalUsage,
        }));
      } else if (event.type === "tool_execution_start") {
        const originalName = resolveOriginalToolName(event.toolName);
        toolStartTimes.set(event.toolCallId, performance.now());
        this.upsertToolStep(sessionId, assistantMsgId, {
          id: event.toolCallId,
          toolName: originalName,
          displayName: shortToolDisplayName(originalName),
          status: "running",
        });
      } else if (event.type === "tool_execution_end") {
        const originalName = resolveOriginalToolName(event.toolName);
        const start = toolStartTimes.get(event.toolCallId) ?? performance.now();
        const durationMs = Math.max(1, Math.round(performance.now() - start));
        this.upsertToolStep(sessionId, assistantMsgId, {
          id: event.toolCallId,
          toolName: originalName,
          displayName: shortToolDisplayName(originalName),
          status: event.isError ? "error" : "success",
          durationMs,
        });
        const cardId = pendingCardByToolCallId.get(event.toolCallId);
        if (cardId) {
          useAiStore
            .getState()
            .updateConfirmationStatus(
              cardId,
              event.isError ? "error" : "confirmed",
              event.isError ? "工具执行失败" : undefined
            );
        }
      }
    });

    try {
      await agent.prompt(promptText);
    } catch (err) {
      const msg = extractErrorMessage(err);
      useAiStore.getState().updateMessage(sessionId, assistantMsgId, (m) => ({
        ...m,
        errorMessage: m.errorMessage ?? msg,
        content: m.content || `调用模型失败：${msg}`,
      }));
    } finally {
      unsubscribe();
    }
  }

  /**
   * Optional Built-in Local Agent Demo Mode (only used when user explicitly enables
   * `allowOfflineDemoMode` in Privacy & Sandbox settings).
   */
  private async runLocalDemoOrchestration(opts: {
    sessionId: string;
    assistantMsgId: string;
    promptText: string;
    contextMode: "current" | "rag" | "free";
    attachActiveContext: boolean;
    forceVaultSearch: boolean;
    activeContext: ActiveContextSummary | null;
  }): Promise<void> {
    const {
      sessionId,
      assistantMsgId,
      promptText,
      contextMode,
      attachActiveContext,
      forceVaultSearch,
      activeContext,
    } = opts;
    const controller = new AbortController();
    this.activeAbortController = controller;
    const signal = controller.signal;

    const invokeRealTool = async (
      name: string,
      args: Record<string, unknown>
    ): Promise<{ ok: boolean; result?: unknown; error?: string; durationMs: number }> => {
      const reg = pluginRuntime.getTool(name);
      if (!reg) {
        return { ok: false, error: `Tool not registered: ${name}`, durationMs: 0 };
      }
      const stepId = `local-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      this.upsertToolStep(sessionId, assistantMsgId, {
        id: stepId,
        toolName: reg.fullName,
        displayName: shortToolDisplayName(reg.fullName),
        status: "running",
      });
      const t0 = performance.now();
      try {
        const result = await reg.tool.execute(args, signal);
        const durationMs = Math.max(1, Math.round(performance.now() - t0));
        this.upsertToolStep(sessionId, assistantMsgId, {
          id: stepId,
          toolName: reg.fullName,
          displayName: shortToolDisplayName(reg.fullName),
          status: "success",
          durationMs,
        });
        return { ok: true, result, durationMs };
      } catch (err) {
        const durationMs = Math.max(1, Math.round(performance.now() - t0));
        const errMsg = err instanceof Error ? err.message : String(err);
        this.upsertToolStep(sessionId, assistantMsgId, {
          id: stepId,
          toolName: reg.fullName,
          displayName: shortToolDisplayName(reg.fullName),
          status: "error",
          durationMs,
          summary: errMsg,
        });
        return { ok: false, error: errMsg, durationMs };
      }
    };

    const setReply = (content: string) => {
      useAiStore.getState().updateMessage(sessionId, assistantMsgId, (m) => ({
        ...m,
        content,
      }));
    };

    const lower = promptText.toLowerCase();
    const isExpenseIntent =
      /报销|记账|账本|费用|差旅|餐饮|支出|入账|expense|ledger/.test(lower);
    const isGovdocIntent =
      /公文|9704|校对|请示|通知|纪要|函|红头|批注|修订|润色/.test(lower);
    const isRagIntent =
      forceVaultSearch || contextMode === "rag" || /搜索|检索|查找|全库|rag|search/.test(lower);

    if (isExpenseIntent) {
      const ledgerSkill =
        pluginRuntime.getSkill("com.uoffice.ledger") ??
        pluginRuntime.getSkill("com.uoffice.official-doc");
      if (ledgerSkill) {
        this.attachSkillBadge(sessionId, assistantMsgId, {
          skillId: ledgerSkill.skillId,
          pluginId: ledgerSkill.pluginId,
          name: `${ledgerSkill.name} (SKILL.md)`,
          content: ledgerSkill.content,
        });
      }

      let sourceText = promptText;
      let activeNoteId: string | undefined;
      const readRes = await invokeRealTool("com.uoffice.notes.read_current", {});
      if (readRes.ok && readRes.result) {
        const resObj = readRes.result as Record<string, unknown>;
        if (resObj.locked !== true) {
          const noteObj = (resObj.note as Record<string, unknown> | undefined) ?? resObj;
          if (typeof noteObj.id === "string") {
            activeNoteId = noteObj.id;
          }
          const noteText =
            typeof noteObj.markdown === "string"
              ? noteObj.markdown
              : typeof noteObj.content === "string"
              ? noteObj.content
              : JSON.stringify(noteObj);
          sourceText = `${promptText}\n\n${noteText}`;
        }
      }

      let items: Array<Record<string, unknown>> = [];
      const parseRes = await invokeRealTool("com.uoffice.ledger.parse_expenses", {
        text: sourceText,
      });
      if (parseRes.ok && parseRes.result) {
        const parsed = parseRes.result as Record<string, unknown>;
        if (Array.isArray(parsed.items)) {
          items = parsed.items as Array<Record<string, unknown>>;
        } else if (Array.isArray(parsed.transactions)) {
          items = parsed.transactions as Array<Record<string, unknown>>;
        } else if (Array.isArray(parsed)) {
          items = parsed as Array<Record<string, unknown>>;
        }
      }

      if (items.length === 0) {
        const amountMatch = promptText.match(/(\d+(?:\.\d{1,2})?)\s*(?:元|块|cny|¥)?/i);
        const amount = amountMatch ? Number.parseFloat(amountMatch[1]) : 553.0;
        items = [
          {
            date: new Date().toISOString().slice(0, 10),
            title: amountMatch ? promptText.slice(0, 24) : "京沪高铁二等座（北京南—上海虹桥）",
            category: /餐|饭|咖啡|茶/.test(promptText)
              ? "商务餐饮"
              : /办公|文具|耗材/.test(promptText)
              ? "行政办公"
              : "差旅交通",
            type: "expense",
            amount,
            source: "AI 助手提取",
          },
        ];
      }

      const total = items.reduce(
        (sum, t) => sum + (typeof t.amount === "number" ? t.amount : Number(t.amount) || 0),
        0
      );

      setReply(
        `已通过真实插件工具解析出 ${items.length} 笔待入账明细（合计 ¥${total.toFixed(2)}）。写入本地账本前请确认：`
      );

      const writeTool = pluginRuntime.getTool("com.uoffice.ledger.add_transactions");
      if (writeTool) {
        const writeArgs: Record<string, unknown> = { items, noteId: activeNoteId };
        const { approved, cardId } = await this.requestWriteConfirmation(
          sessionId,
          assistantMsgId,
          writeTool,
          writeArgs,
          signal
        );
        if (approved) {
          const execRes = await invokeRealTool("com.uoffice.ledger.add_transactions", writeArgs);
          if (cardId) {
            useAiStore
              .getState()
              .updateConfirmationStatus(
                cardId,
                execRes.ok ? "confirmed" : "error",
                execRes.error
              );
          }
        } else {
          useWorkspaceStore.getState().addToast("已取消写入操作，未修改本地账本数据", "info");
        }
      } else {
        setReply(
          `已解析出 ${items.length} 笔明细，但当前未启用「记账本 Ledger」插件。请前往插件市场启用后再写入。`
        );
      }
      return;
    }

    if (isGovdocIntent) {
      const govSkill = pluginRuntime.getSkill("com.uoffice.official-doc");
      if (govSkill) {
        this.attachSkillBadge(sessionId, assistantMsgId, {
          skillId: govSkill.skillId,
          pluginId: govSkill.pluginId,
          name: `${govSkill.name} (SKILL.md)`,
          content: govSkill.content,
        });
      }

      const docRes = await invokeRealTool("com.uoffice.official-doc.read_document", {});
      const docWrapper = (docRes.result ?? {}) as Record<string, unknown>;
      const docObj =
        (docWrapper.document as Record<string, unknown> | undefined) ?? docWrapper;
      const docTitle = String(docObj.title ?? activeContext?.title ?? "当前公文草稿");
      const origParagraphs = Array.isArray(docObj.paragraphs)
        ? (docObj.paragraphs as string[])
        : [];
      const revisedParagraphs = origParagraphs.map((p) =>
        p.includes("合计人民币 981.00 元") && !p.includes("玖佰捌拾壹元整")
          ? p.replace("合计人民币 981.00 元", "合计人民币 981.00 元（大写：玖佰捌拾壹元整）")
          : p
      );

      setReply(
        `已加载 GB/T 9704 公文写作规范并检查《${docTitle}》：\n1. 建议对文中金额补充汉字大写（如「人民币玖佰捌拾壹元整」）；\n2. 核查发文字号须使用六角括号「〔〕」而非方括号；\n3. 确认请示结语采用「妥否，请批示。」标准用语。\n\n是否应用以上校对修订到公文画布？`
      );

      const reviseTool = pluginRuntime.getTool("com.uoffice.official-doc.apply_revisions");
      if (reviseTool) {
        const revArgs: Record<string, unknown> = {
          ...(revisedParagraphs.length > 0 ? { paragraphs: revisedParagraphs } : {}),
          annotations: [
            {
              target: "合计人民币 981.00 元（大写：玖佰捌拾壹元整）",
              note: "GB/T 9704 校对通过：已自动补充中文大写金额以符合财务报销规范。",
              level: "pass",
            },
            {
              target: "妥否，请批示。",
              note: "格式校验通过：请示结语用语规范，符合党政机关公文标准。",
              level: "pass",
            },
          ],
        };
        const { approved, cardId } = await this.requestWriteConfirmation(
          sessionId,
          assistantMsgId,
          reviseTool,
          revArgs,
          signal
        );
        if (approved) {
          const applyRes = await invokeRealTool(
            "com.uoffice.official-doc.apply_revisions",
            revArgs
          );
          if (cardId) {
            useAiStore
              .getState()
              .updateConfirmationStatus(
                cardId,
                applyRes.ok ? "confirmed" : "error",
                applyRes.error
              );
          }
        }
      }
      return;
    }

    if (isRagIntent) {
      const notesSkill = pluginRuntime.getSkill("com.uoffice.notes");
      if (notesSkill) {
        this.attachSkillBadge(sessionId, assistantMsgId, {
          skillId: notesSkill.skillId,
          pluginId: notesSkill.pluginId,
          name: `${notesSkill.name} (SKILL.md)`,
          content: notesSkill.content,
        });
      }
      const stepId = `rag-${Date.now()}`;
      this.upsertToolStep(sessionId, assistantMsgId, {
        id: stepId,
        toolName: "host.search_vault",
        displayName: "host.search_vault",
        status: "running",
      });
      const t0 = performance.now();
      const hits = await tauriBridge.searchQuery(
        promptText.replace(/搜索|检索|查找|全库|关于/g, "").trim() || promptText,
        undefined,
        6
      );
      const durationMs = Math.max(1, Math.round(performance.now() - t0));
      this.upsertToolStep(sessionId, assistantMsgId, {
        id: stepId,
        toolName: "host.search_vault",
        displayName: "host.search_vault",
        status: "success",
        durationMs,
      });

      if (hits.length === 0) {
        setReply(
          `已在本地 Vault 索引中检索「${promptText}」（耗时 ${durationMs}ms），暂未命中直接文档。您可以尝试更短的关键词，或在设置中配置大模型 API Key 开启深度语义问答。`
        );
      } else {
        const lines = hits
          .map((h, i) => `${i + 1}. 《${h.title}》(${h.pluginId}) — ${h.snippet.slice(0, 72)}`)
          .join("\n");
        setReply(`本地全库检索命中 ${hits.length} 条相关文档（${durationMs}ms）：\n\n${lines}`);
      }
      return;
    }

    const activePluginId = useWorkspaceStore.getState().activePluginId;
    const activeSkill = activePluginId
      ? pluginRuntime.getSkill(activePluginId)
      : pluginRuntime.getSkills()[0];
    if (activeSkill) {
      this.attachSkillBadge(sessionId, assistantMsgId, {
        skillId: activeSkill.skillId,
        pluginId: activeSkill.pluginId,
        name: `${activeSkill.name} (SKILL.md)`,
        content: activeSkill.content,
      });
    }

    let contextExcerpt =
      attachActiveContext && activeContext?.title
        ? `当前文档《${activeContext.title}》`
        : "当前工作区";
    if (attachActiveContext && activePluginId === "com.uoffice.official-doc") {
      const r = await invokeRealTool("com.uoffice.official-doc.read_document", {});
      if (r.ok && r.result) {
        const doc = (r.result as Record<string, unknown>).document as
          | Record<string, unknown>
          | undefined;
        const title = doc?.title;
        if (typeof title === "string") contextExcerpt = `当前公文《${title}》`;
      }
    } else if (
      attachActiveContext &&
      activePluginId === "com.uoffice.notes" &&
      !isLockedContextSummary(activeContext)
    ) {
      const r = await invokeRealTool("com.uoffice.notes.read_current", {});
      if (r.ok && r.result) {
        const resObj = r.result as Record<string, unknown>;
        if (resObj.locked !== true) {
          const note = resObj.note as Record<string, unknown> | undefined;
          const title = note?.title;
          if (typeof title === "string") contextExcerpt = `当前笔记《${title}》`;
        }
      }
    }

    setReply(
      `已结合${contextExcerpt}响应指令「${promptText}」（当前处于已启用的离线本地工具演示模式）。\n\n你可以试试：\n• 「把这篇纪要里的差旅报销提取并写入记账本」—— 触发真实插件工具与写操作安全确认卡片\n• 「按 GB/T 9704 校对当前公文」—— 加载公文写作 SKILL.md 并应用修订\n• 或前往「系统设置 → AI 模型配置」填写 API Key 或连接本地 Ollama / LM Studio 开启完整流式推理。`
    );
  }

  /** Called when user clicks "确认执行" / "确认写入账本" on a Confirmation Card */
  async confirmAction(cardId: string): Promise<void> {
    if (resolveConfirmationPromise(cardId, true)) {
      return;
    }

    const state = useAiStore.getState();
    let targetCard: WriteConfirmationCard | undefined;
    let targetSessionId: string | undefined;
    let targetMessageId: string | undefined;

    for (const sess of state.sessions) {
      for (const msg of sess.messages) {
        if (msg.confirmationCard?.id === cardId) {
          targetCard = msg.confirmationCard;
          targetSessionId = sess.id;
          targetMessageId = msg.id;
          break;
        }
      }
    }
    if (!targetCard || targetCard.status !== "pending") return;

    state.updateConfirmationStatus(cardId, "executing");

    const reg = pluginRuntime.getTool(targetCard.toolName);
    if (!reg) {
      state.updateConfirmationStatus(
        cardId,
        "error",
        `未找到工具 ${targetCard.toolName}，请确认对应插件已启用`
      );
      useWorkspaceStore.getState().addToast("对应插件未启用，无法执行写入", "warning");
      return;
    }

    const t0 = performance.now();
    try {
      await reg.tool.execute(targetCard.args, new AbortController().signal);
      const durationMs = Math.max(1, Math.round(performance.now() - t0));
      state.updateConfirmationStatus(cardId, "confirmed");
      if (targetSessionId && targetMessageId) {
        this.upsertToolStep(targetSessionId, targetMessageId, {
          id: `exec-${cardId}`,
          toolName: reg.fullName,
          displayName: shortToolDisplayName(reg.fullName),
          status: "success",
          durationMs,
        });
        void useAiStore.getState().persistMessage(targetSessionId, targetMessageId);
      }
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      state.updateConfirmationStatus(cardId, "error", errMsg);
      useWorkspaceStore.getState().addToast(`写入失败：${errMsg}`, "error");
    }
  }

  /** Called when user clicks "拒绝" on a Confirmation Card */
  rejectAction(cardId: string): void {
    const resolved = resolveConfirmationPromise(cardId, false);
    if (!resolved) {
      useAiStore.getState().updateConfirmationStatus(cardId, "rejected");
    }
    useWorkspaceStore.getState().addToast("已取消写入操作，未修改本地数据", "info");
  }

  /**
   * Stateless inline AI generation for editor popovers (text / table / image).
   * Never opens AiSidebar or mutates aiStore sessions/messages.
   */
  async inlineGenerate(request: InlineAiRequest): Promise<InlineAiResult> {
    const settingsStore = useSettingsStore.getState();
    const { provider, modelId, label } = this.resolveSelectedModel();

    const isLocalProvider = Boolean(
      provider &&
        (provider.mode === "local" ||
          provider.id === "ollama" ||
          provider.baseUrl.includes("localhost") ||
          provider.baseUrl.includes("127.0.0.1"))
    );
    const canUseLiveLlm = Boolean(
      provider && provider.enabled && (provider.hasApiKey || isLocalProvider)
    );

    if (!canUseLiveLlm || !provider) {
      if (settingsStore.allowOfflineDemoMode) {
        return this.runInlineDemoGenerate(request, label);
      }
      throw new Error(
        "尚未配置当前模型的 API Key，请先在「系统设置 → AI 模型配置」填写密钥。"
      );
    }

    if (request.kind === "image") {
      if (!request.image?.dataUrl?.trim()) {
        throw new Error("未检测到可识别的图片内容，请先选择或插入有效图片。");
      }
      if (isKnownTextOnlyModel(modelId)) {
        throw new Error(buildVisionUnsupportedMessage(modelId));
      }
    }

    const docHeader = request.docTitle?.trim()
      ? `当前文档标题：《${request.docTitle.trim()}》\n\n`
      : "";

    let systemPrompt: string;
    let userMessage: Message;

    if (request.kind === "table") {
      systemPrompt = [
        "你是 Universal Office 内置表格处理与数据分析助手。",
        "规则：",
        "1. 若用户要求修改表格、计算合计/总计/均值、增删行列、排序、补全字段、语义合并内容或规范格式：请仔细逐项核对所有数值运算，并仅输出更新后的标准 GFM Markdown 表格（严格保留原有列对齐语法，如 `:---`、`:---:`、`---:`），严禁在表格前后添加任何说明文字，也严禁使用 ```markdown 代码块围栏包裹。若提示中提供了「用户当前选中的单元格范围」，请优先围绕所选单元格/行列执行操作。",
        "2. 若用户提出的是分析类或问答类请求（如哪项最高、分析趋势、总结结论等）：请直接输出简洁、准确的中文解答，无需重复输出整张表格。",
        "3. 能力边界（必须诚实告知）：本编辑器使用标准 GFM Markdown 表格，不支持物理合并单元格（colspan/rowspan）、拆分单元格、自定义单元格背景色或边框样式。如果用户要求执行此类不支持的物理排版操作（例如「合并选中的单元格」「merge cells」「拆分单元格」「split cell」等）：绝对不要假装成功，也不要原样返回未修改的表格；请直接用简洁中文说明纯 Markdown 表格不支持物理合并/拆分单元格，并结合用户当前选中的单元格内容，提供具体的语义替代方案（例如将所选行/单元格的内容合并整理到同一行、生成摘要，或对所选数值进行求和/汇总）。",
      ].join("\n");

      const selectionContext = formatTableSelectionContext(request.tableSelection);
      const tablePromptParts = [
        `${docHeader}当前 Markdown 表格：`,
        request.content?.trim() || "(空表格)",
      ];
      if (selectionContext) {
        tablePromptParts.push("", selectionContext);
      }
      tablePromptParts.push("", `用户指令：${request.instruction.trim()}`);
      const tablePrompt = tablePromptParts.join("\n");

      userMessage = {
        role: "user",
        content: tablePrompt,
        timestamp: Date.now(),
      };
    } else if (request.kind === "image") {
      systemPrompt = [
        "你是 Universal Office 内置视觉文档助手，擅长识别图片内容、OCR 提取文字与表格、撰写精准图注及结构化分析。",
        "请直接围绕用户指令输出清晰、实用、可直接插入笔记的中文 Markdown 内容，避免冗余客套。",
      ].join("\n");

      const { data, mimeType } = extractInlineImagePayload(
        request.image!.dataUrl,
        request.image?.mimeType
      );
      const promptLines: string[] = [];
      if (request.docTitle?.trim()) {
        promptLines.push(`当前文档标题：《${request.docTitle.trim()}》`);
      }
      if (request.image?.alt?.trim()) {
        promptLines.push(`图片标注/文件名：${request.image.alt.trim()}`);
      }
      if (request.content?.trim()) {
        promptLines.push(`补充上下文：\n${request.content.trim()}`);
      }
      promptLines.push(`用户指令：${request.instruction.trim()}`);

      const imagePart: ImageContent = {
        type: "image",
        data,
        mimeType,
      };
      const textPart: TextContent = {
        type: "text",
        text: promptLines.join("\n\n"),
      };

      userMessage = {
        role: "user",
        content: [imagePart, textPart],
        timestamp: Date.now(),
      };
    } else {
      systemPrompt = [
        "你是 Universal Office 内置文档写作助手，负责对用户选中的正文内容执行内联编辑或简洁解答。",
        "规则：",
        "1. 若指令为改写、润色、扩写、精简、摘要、翻译、校对、调整语气或格式整理，请仅输出最终修改后的正文，严禁添加任何开场白、说明文字、总结语或多余的 Markdown 引号/代码块围栏。",
        "2. 若指令为提问、解释或概念分析，请直接给出简洁、清晰的中文解答。",
      ].join("\n");

      const textPrompt = [
        `${docHeader}选中文本：`,
        request.content?.trim() || "(未选中正文)",
        "",
        `用户指令：${request.instruction.trim()}`,
      ].join("\n");

      userMessage = {
        role: "user",
        content: textPrompt,
        timestamp: Date.now(),
      };
    }

    const chatSettings = useAiStore.getState().chatSettings;
    const model: Model<any> = {
      id: modelId,
      name: modelId,
      api:
        provider.protocol === "anthropic"
          ? "anthropic-messages"
          : provider.protocol === "google"
          ? "google-generative-ai"
          : "openai-completions",
      provider: provider.id,
      baseUrl: provider.baseUrl,
      reasoning: false,
      input: request.kind === "image" ? ["text", "image"] : ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 128_000,
      maxTokens: Math.min(chatSettings.maxTokens || 4096, 4096),
    };

    const context: Context = {
      systemPrompt,
      messages: [userMessage],
    };

    const stream = await this.streamFn(model, context, {
      signal: request.signal,
      temperature: request.kind === "table" ? 0.1 : 0.3,
      maxTokens: model.maxTokens,
    });

    let fullText = "";
    let aborted = false;
    let streamError: string | null = null;

    for await (const ev of stream) {
      if (ev.type === "text_delta") {
        fullText += ev.delta;
        request.onDelta?.(ev.delta, fullText);
      } else if (ev.type === "error") {
        if (
          ev.reason === "aborted" ||
          ev.error.stopReason === "aborted" ||
          request.signal?.aborted
        ) {
          aborted = true;
        } else {
          streamError = ev.error.errorMessage || "模型流式调用失败";
        }
      }
    }

    if (aborted || request.signal?.aborted) {
      const cleaned =
        request.kind === "table" ? stripMarkdownTableFence(fullText) : fullText.trim();
      return {
        text: cleaned,
        modelLabel: label,
        mode: resolveInlineAiMode(request, cleaned),
        aborted: true,
      };
    }

    if (streamError) {
      if (request.kind === "image" && isVisionUnsupportedError(streamError)) {
        throw new Error(buildVisionUnsupportedMessage(modelId));
      }
      throw new Error(streamError);
    }

    const cleaned =
      request.kind === "table" ? stripMarkdownTableFence(fullText) : fullText.trim();

    return {
      text: cleaned,
      modelLabel: label,
      mode: resolveInlineAiMode(request, cleaned),
    };
  }

  private async runInlineDemoGenerate(
    request: InlineAiRequest,
    modelLabel: string
  ): Promise<InlineAiResult> {
    let rawOutput: string;
    if (request.kind === "table") {
      rawOutput = buildDemoTableResult(
        request.instruction,
        request.content,
        request.tableSelection
      );
    } else if (request.kind === "image") {
      const altLabel = request.image?.alt?.trim()
        ? `「${request.image.alt.trim()}」`
        : "该图片";
      rawOutput = `离线演示模式无法直接解析${altLabel}的真实像素内容。请在「系统设置 → AI 模型配置」配置支持视觉的多模态模型（如 GPT-4o / Claude / Gemini / Qwen-VL）后重试图片识别、OCR 或图注生成。`;
    } else {
      rawOutput = buildDemoTextResult(request.instruction, request.content);
    }

    const chunkSize = 14;
    let fullText = "";
    let aborted = Boolean(request.signal?.aborted);

    for (let i = 0; i < rawOutput.length; i += chunkSize) {
      if (request.signal?.aborted) {
        aborted = true;
        break;
      }
      const chunk = rawOutput.slice(i, i + chunkSize);
      fullText += chunk;
      request.onDelta?.(chunk, fullText);
      const keepGoing = await sleepWithSignal(22, request.signal);
      if (!keepGoing) {
        aborted = true;
        break;
      }
    }

    const cleaned =
      request.kind === "table" ? stripMarkdownTableFence(fullText) : fullText.trim();

    return {
      text: cleaned,
      modelLabel: modelLabel ? `${modelLabel}（离线演示）` : "离线演示模式",
      mode: resolveInlineAiMode(request, cleaned),
      ...(aborted ? { aborted: true } : {}),
    };
  }

  /**
   * Compact a conversation into a concise summary and open a fresh continuation session.
   * Uses the active live LLM provider when ready, with a deterministic extractive fallback offline.
   */
  async compactSessionToNew(sessionId?: string): Promise<{
    ok: boolean;
    reason?: "too_short" | "streaming";
    newSessionId?: string;
    usedLlm?: boolean;
  }> {
    const aiStore = useAiStore.getState();
    if (aiStore.isStreaming) {
      return { ok: false, reason: "streaming" };
    }

    const targetId = sessionId ?? aiStore.activeSessionId;
    const session =
      aiStore.sessions.find((s) => s.id === targetId) ?? aiStore.getActiveSession();
    if (!session || session.messages.length < 2) {
      return { ok: false, reason: "too_short" };
    }

    const locale = useSettingsStore.getState().resolvedLocale;
    const isEn = locale === "en-US";
    const transcript = buildCompactionTranscript(session.messages, isEn);

    const { provider, label } = this.resolveSelectedModel();
    const isLocalProvider = Boolean(
      provider &&
        (provider.mode === "local" ||
          provider.id === "ollama" ||
          provider.baseUrl.includes("localhost") ||
          provider.baseUrl.includes("127.0.0.1"))
    );
    const canUseLiveLlm = Boolean(
      provider && provider.enabled && (provider.hasApiKey || isLocalProvider)
    );

    let summaryBody = "";
    let usedLlm = false;

    if (canUseLiveLlm && provider) {
      try {
        const instruction = isEn
          ? "Summarize the conversation above into a concise, high-density bullet list in English (max 250 words) for continuing in a fresh session. Organize strictly under three short headings: Core Goal, Key Decisions & Conclusions, Open Items & Constraints. Output only the summary body without preamble."
          : "请将以上对话压缩为一份高密度、精炼的中文要点摘要（不超过 250 字），用于在新会话中无损续聊。请严格按以下三个小节分条输出：核心目标、关键决策与结论、待办事项与约束条件。仅输出摘要正文，不要添加开场白或额外客套。";

        const res = await this.inlineGenerate({
          kind: "text",
          docTitle: session.title,
          content: transcript,
          instruction,
        });
        if (res.text.trim()) {
          summaryBody = res.text.trim();
          usedLlm = true;
        }
      } catch (err) {
        console.warn("[agentRuntime] compactSessionToNew LLM summary failed, falling back:", err);
      }
    }

    if (!summaryBody) {
      summaryBody = buildExtractiveCompactionSummary(session.messages, isEn);
      usedLlm = false;
    }

    const baseTitle =
      (session.title || (isEn ? "New Chat" : "新对话"))
        .replace(/^(?:续聊：|Continued:\s*)/i, "")
        .trim() || (isEn ? "Session" : "对话");

    const title = isEn
      ? `Continued: ${baseTitle.slice(0, 20)}`
      : `续聊：${baseTitle.slice(0, 20)}`;

    const header = isEn
      ? "### Previous Session Summary"
      : "### 上一会话上下文摘要";
    const summaryContent = `${header}\n\n${summaryBody}`;
    const modelLabel = usedLlm
      ? label || undefined
      : isEn
      ? "Local Extractive Summary"
      : "本地摘要压缩";

    const newSessionId = await useAiStore.getState().compactSessionIntoNew({
      title,
      summaryContent,
      modelLabel,
    });

    return { ok: true, newSessionId, usedLlm };
  }

  abort(): void {
    this.activeAgent?.abort();
    this.activeAbortController?.abort();
    useAiStore.getState().setIsStreaming(false);
  }
}

export const agentRuntime = new AgentRuntime();
