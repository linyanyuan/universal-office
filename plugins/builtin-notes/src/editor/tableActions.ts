import type { Editor } from "@tiptap/core";
import type { Mark, Node as PMNode, ResolvedPos } from "@tiptap/pm/model";
import { TextSelection, type Selection } from "@tiptap/pm/state";
import { CellSelection, TableMap } from "@tiptap/pm/tables";
import type { InlineAiTableSelection } from "@uoffice/plugin-sdk";
import { nt } from "../i18n";

export type TableAlignValue = "left" | "center" | "right";

export interface EnclosingTableInfo {
  pos: number;
  from: number;
  to: number;
  node: PMNode;
  dom: HTMLTableElement | null;
}

export interface TableSelectionDetails {
  table: EnclosingTableInfo;
  rowCount: number;
  colCount: number;
  hasHeaderRow: boolean;
  startRow: number; // 1-based
  endRow: number; // 1-based
  startCol: number; // 1-based
  endCol: number; // 1-based
  cellCount: number;
  isMultiCell: boolean;
  currentAlign: TableAlignValue | null;
  canMoveRowUp: boolean;
  canMoveRowDown: boolean;
  canMoveColLeft: boolean;
  canMoveColRight: boolean;
  aiSelection: InlineAiTableSelection;
}

interface CellSelectionLike extends Selection {
  $anchorCell: ResolvedPos;
  $headCell: ResolvedPos;
}

function isCellSelectionLike(sel: Selection): sel is CellSelectionLike {
  return (
    sel instanceof CellSelection ||
    ("$anchorCell" in sel &&
      "$headCell" in sel &&
      Boolean((sel as Partial<CellSelectionLike>).$anchorCell) &&
      Boolean((sel as Partial<CellSelectionLike>).$headCell))
  );
}

function normalizeAlign(value: unknown): TableAlignValue | null {
  if (value === "left" || value === "center" || value === "right") {
    return value;
  }
  return null;
}

export function resolveTableDom(
  editor: Editor,
  tablePos: number
): HTMLTableElement | null {
  if (!editor || editor.isDestroyed) return null;
  try {
    const dom = editor.view.nodeDOM(tablePos);
    if (dom instanceof HTMLTableElement) {
      return dom;
    }
    if (dom instanceof HTMLElement) {
      const nested = dom.querySelector("table");
      if (nested instanceof HTMLTableElement) {
        return nested;
      }
    }
  } catch {
    // View may not be mounted yet or position may be stale
  }

  try {
    const insidePos = Math.min(tablePos + 1, editor.state.doc.content.size);
    const { node } = editor.view.domAtPos(insidePos);
    const el =
      node instanceof HTMLElement ? node : node.parentElement ?? null;
    const tableEl = el?.closest("table");
    if (tableEl instanceof HTMLTableElement) {
      return tableEl;
    }
  } catch {
    // Ignore DOM resolution fallback error
  }

  return null;
}

function tableHasHeaderRow(tableNode: PMNode): boolean {
  if (tableNode.childCount === 0) return false;
  const firstRow = tableNode.child(0);
  for (let i = 0; i < firstRow.childCount; i += 1) {
    if (firstRow.child(i).type.name === "tableHeader") {
      return true;
    }
  }
  return false;
}

function getCellNodeAt(
  tableNode: PMNode,
  map: TableMap,
  rowIdx: number,
  colIdx: number
): PMNode | null {
  if (
    rowIdx < 0 ||
    rowIdx >= map.height ||
    colIdx < 0 ||
    colIdx >= map.width
  ) {
    return null;
  }
  const relPos = map.map[rowIdx * map.width + colIdx];
  return tableNode.nodeAt(relPos);
}

function getCellPlainText(cellNode: PMNode | null): string {
  if (!cellNode) return "";
  const parts: string[] = [];
  cellNode.forEach((child) => {
    const text = child.textBetween(0, child.content.size, "\n", " ").trim();
    if (text) {
      parts.push(text.replace(/[\t\r\n]+/g, " "));
    }
  });
  return parts.join(" ").trim();
}

function findEnclosingCellDepth($pos: ResolvedPos): number {
  for (let depth = $pos.depth; depth >= 1; depth -= 1) {
    const name = $pos.node(depth).type.name;
    if (name === "tableCell" || name === "tableHeader") {
      return depth;
    }
  }
  return -1;
}

function rowHasRowspan(rowNode: PMNode): boolean {
  for (let i = 0; i < rowNode.childCount; i += 1) {
    const rowspan = Number(rowNode.child(i).attrs?.rowspan ?? 1);
    if (rowspan > 1) return true;
  }
  return false;
}

function tableHasMergedCells(tableNode: PMNode, expectedCols: number): boolean {
  for (let r = 0; r < tableNode.childCount; r += 1) {
    const row = tableNode.child(r);
    if (row.childCount !== expectedCols) return true;
    for (let c = 0; c < row.childCount; c += 1) {
      const attrs = row.child(c).attrs;
      if (Number(attrs?.colspan ?? 1) > 1 || Number(attrs?.rowspan ?? 1) > 1) {
        return true;
      }
    }
  }
  return false;
}

function resolveCursorPosInTableCell(
  doc: PMNode,
  tableFrom: number,
  tableNode: PMNode,
  rowIdx: number,
  colIdx: number
): number {
  const map = TableMap.get(tableNode);
  const safeRow = Math.max(0, Math.min(rowIdx, map.height - 1));
  const safeCol = Math.max(0, Math.min(colIdx, map.width - 1));
  const relPos = map.map[safeRow * map.width + safeCol];
  const rawPos = tableFrom + 1 + relPos + 1;
  return Math.max(0, Math.min(rawPos, doc.content.size));
}

export function findEnclosingTable(editor: Editor): EnclosingTableInfo | null {
  if (!editor || editor.isDestroyed) return null;
  const sel = editor.state.selection;
  const $ref = isCellSelectionLike(sel) ? sel.$anchorCell : sel.$from;

  for (let depth = $ref.depth; depth >= 1; depth -= 1) {
    const node = $ref.node(depth);
    if (node.type.name === "table") {
      const pos = $ref.before(depth);
      return {
        pos,
        from: pos,
        to: pos + node.nodeSize,
        node,
        dom: resolveTableDom(editor, pos),
      };
    }
  }
  return null;
}

export function getTableSelectionDetails(
  editor: Editor
): TableSelectionDetails | null {
  const table = findEnclosingTable(editor);
  if (!table) return null;

  const map = TableMap.get(table.node);
  if (map.height === 0 || map.width === 0) return null;

  const tableStart = table.pos + 1;
  const sel = editor.state.selection;

  let startRow: number;
  let endRow: number;
  let startCol: number;
  let endCol: number;
  let cellCount: number;
  let isMultiCell: boolean;
  let currentAlign: TableAlignValue | null = null;

  if (isCellSelectionLike(sel)) {
    const anchorRel = sel.$anchorCell.pos - tableStart;
    const headRel = sel.$headCell.pos - tableStart;
    if (
      anchorRel < 0 ||
      headRel < 0 ||
      anchorRel >= table.node.content.size ||
      headRel >= table.node.content.size
    ) {
      return null;
    }
    const rect = map.rectBetween(anchorRel, headRel);
    startRow = rect.top + 1;
    endRow = rect.bottom;
    startCol = rect.left + 1;
    endCol = rect.right;
    const uniqueCells = map.cellsInRect(rect);
    cellCount = uniqueCells.length;
    isMultiCell = cellCount > 1;
    const activeCell = table.node.nodeAt(anchorRel);
    currentAlign = normalizeAlign(activeCell?.attrs?.align);
  } else {
    const cellDepth = findEnclosingCellDepth(sel.$from);
    if (cellDepth < 0) return null;
    const cellPos = sel.$from.before(cellDepth);
    const relPos = cellPos - tableStart;
    if (relPos < 0 || relPos >= table.node.content.size) return null;
    const rect = map.findCell(relPos);
    startRow = rect.top + 1;
    endRow = rect.bottom;
    startCol = rect.left + 1;
    endCol = rect.right;
    cellCount = 1;
    isMultiCell = false;
    const cellNode = sel.$from.node(cellDepth);
    currentAlign = normalizeAlign(cellNode.attrs?.align);
  }

  const rowCount = map.height;
  const colCount = map.width;
  const hasHeaderRow = tableHasHeaderRow(table.node);

  // Movement guards: never move header row, never move data row above header row
  const touchesHeaderRow = hasHeaderRow && startRow === 1;
  const canMoveRowUp =
    !touchesHeaderRow && (hasHeaderRow ? startRow > 2 : startRow > 1);
  const canMoveRowDown = !touchesHeaderRow && endRow < rowCount;
  const canMoveColLeft = startCol > 1;
  const canMoveColRight = endCol < colCount;

  let columnHeaders: string[] | undefined;
  if (hasHeaderRow) {
    columnHeaders = [];
    for (let c = startCol - 1; c < endCol; c += 1) {
      columnHeaders.push(getCellPlainText(getCellNodeAt(table.node, map, 0, c)));
    }
  }

  const selectedCells: string[][] = [];
  for (let r = startRow - 1; r < endRow; r += 1) {
    const rowValues: string[] = [];
    for (let c = startCol - 1; c < endCol; c += 1) {
      rowValues.push(getCellPlainText(getCellNodeAt(table.node, map, r, c)));
    }
    selectedCells.push(rowValues);
  }

  const rawHeader =
    hasHeaderRow && columnHeaders && columnHeaders[0]
      ? columnHeaders[0].trim()
      : "";
  const headerLabel =
    rawHeader.length > 18 ? `${rawHeader.slice(0, 17)}…` : rawHeader;

  let summary: string;
  if (isMultiCell && startCol === endCol && headerLabel) {
    summary = nt("tableBar.selectionCellsWithCol", {
      count: cellCount,
      col: headerLabel,
    });
  } else if (isMultiCell) {
    summary = nt("tableBar.selectionCells", { count: cellCount });
  } else {
    summary = nt("tableBar.selectionSingleCell", {
      row: startRow,
      col: headerLabel || nt("tableBar.colFallback", { col: startCol }),
    });
  }

  const aiSelection: InlineAiTableSelection = {
    startRow,
    endRow,
    startCol,
    endCol,
    cellCount,
    ...(columnHeaders ? { columnHeaders } : {}),
    selectedCells,
    summary,
  };

  return {
    table,
    rowCount,
    colCount,
    hasHeaderRow,
    startRow,
    endRow,
    startCol,
    endCol,
    cellCount,
    isMultiCell,
    currentAlign,
    canMoveRowUp,
    canMoveRowDown,
    canMoveColLeft,
    canMoveColRight,
    aiSelection,
  };
}

function escapeTablePipe(text: string): string {
  return text.replace(/\|/g, "\\|");
}

function wrapWithPreservedSpaces(
  text: string,
  prefix: string,
  suffix: string
): string {
  const match = /^(\s*)([\s\S]*?)(\s*)$/.exec(text);
  if (!match || !match[2]) return text;
  return `${match[1]}${prefix}${match[2]}${suffix}${match[3]}`;
}

function serializeMarkedTextToMarkdown(
  rawText: string,
  marks: readonly Mark[]
): string {
  const hasCode = marks.some((m) => m.type.name === "code");
  const linkMark = marks.find((m) => m.type.name === "link");

  let result: string;
  if (hasCode) {
    const escaped = escapeTablePipe(rawText);
    const fence = escaped.includes("`") ? "``" : "`";
    const pad =
      fence === "``" && (escaped.startsWith("`") || escaped.endsWith("`"))
        ? " "
        : "";
    result = `${fence}${pad}${escaped}${pad}${fence}`;
  } else {
    result = escapeTablePipe(rawText);
    const hasItalic = marks.some((m) => m.type.name === "italic");
    const hasBold = marks.some((m) => m.type.name === "bold");
    const hasStrike = marks.some((m) => m.type.name === "strike");

    if (hasItalic) {
      result = wrapWithPreservedSpaces(result, "*", "*");
    }
    if (hasBold) {
      result = wrapWithPreservedSpaces(result, "**", "**");
    }
    if (hasStrike) {
      result = wrapWithPreservedSpaces(result, "~~", "~~");
    }
  }

  if (linkMark && typeof linkMark.attrs?.href === "string" && linkMark.attrs.href) {
    const safeHref = escapeTablePipe(linkMark.attrs.href).replace(/\)/g, "%29");
    result = `[${result}](${safeHref})`;
  }

  return result;
}

function serializeInlineContentToMarkdown(parentNode: PMNode): string {
  let out = "";
  parentNode.forEach((child) => {
    if (child.isText) {
      out += serializeMarkedTextToMarkdown(child.text ?? "", child.marks);
    } else if (child.type.name === "hardBreak") {
      out += "<br>";
    } else if (child.type.name === "image") {
      const alt = escapeTablePipe(String(child.attrs?.alt ?? ""));
      const src = escapeTablePipe(String(child.attrs?.src ?? ""));
      if (src) {
        out += `![${alt}](${src})`;
      }
    } else if (child.childCount > 0) {
      out += serializeInlineContentToMarkdown(child);
    }
  });
  return out;
}

function serializeCellToMarkdown(cellNode: PMNode): string {
  const parts: string[] = [];
  cellNode.forEach((block) => {
    const blockText = serializeInlineContentToMarkdown(block)
      .replace(/\r?\n/g, "<br>")
      .trim();
    if (blockText) {
      parts.push(blockText);
    }
  });
  return parts.join("<br>").trim();
}

function alignmentToMarkdownSeparator(align: TableAlignValue | null): string {
  if (align === "left") return ":---";
  if (align === "center") return ":---:";
  if (align === "right") return "---:";
  return "---";
}

export function serializeTableNodeToMarkdown(tableNode: PMNode): string {
  const rows: string[][] = [];
  const colAligns: Array<TableAlignValue | null> = [];
  let maxCols = 0;

  tableNode.forEach((rowNode) => {
    if (rowNode.type.name !== "tableRow") return;
    const cells: string[] = [];
    let colIdx = 0;
    rowNode.forEach((cellNode) => {
      cells.push(serializeCellToMarkdown(cellNode));
      const align = normalizeAlign(cellNode.attrs?.align);
      if (align && !colAligns[colIdx]) {
        colAligns[colIdx] = align;
      }
      colIdx += 1;
    });
    if (cells.length > maxCols) maxCols = cells.length;
    rows.push(cells);
  });

  if (rows.length === 0 || maxCols === 0) return "";

  const padRow = (cells: string[]) => {
    const padded = [...cells];
    while (padded.length < maxCols) padded.push("");
    return `| ${padded.map((c) => c || " ").join(" | ")} |`;
  };

  const sepCells = Array.from({ length: maxCols }, (_, idx) =>
    alignmentToMarkdownSeparator(colAligns[idx] ?? null)
  );

  const lines: string[] = [];
  lines.push(padRow(rows[0]));
  lines.push(`| ${sepCells.join(" | ")} |`);
  for (let i = 1; i < rows.length; i += 1) {
    lines.push(padRow(rows[i]));
  }
  return lines.join("\n");
}

export function serializeTableNodeToTsv(tableNode: PMNode): string {
  const lines: string[] = [];
  tableNode.forEach((rowNode) => {
    if (rowNode.type.name !== "tableRow") return;
    const cells: string[] = [];
    rowNode.forEach((cellNode) => {
      cells.push(getCellPlainText(cellNode));
    });
    lines.push(cells.join("\t"));
  });
  return lines.join("\n");
}

export function setColumnAlignment(
  editor: Editor,
  align: TableAlignValue
): boolean {
  const details = getTableSelectionDetails(editor);
  if (!details) return false;

  const { table, startCol, endCol } = details;
  const tableStart = table.pos + 1;
  const map = TableMap.get(table.node);
  const tr = editor.state.tr;
  const visited = new Set<number>();
  let changed = false;

  for (let row = 0; row < map.height; row += 1) {
    for (let col = startCol - 1; col < endCol; col += 1) {
      const relPos = map.map[row * map.width + col];
      if (visited.has(relPos)) continue;
      visited.add(relPos);

      const cellNode = table.node.nodeAt(relPos);
      if (!cellNode) continue;

      if (normalizeAlign(cellNode.attrs?.align) !== align) {
        tr.setNodeMarkup(tableStart + relPos, undefined, {
          ...cellNode.attrs,
          align,
        });
        changed = true;
      }
    }
  }

  if (changed) {
    editor.view.dispatch(tr);
  }
  editor.view.focus();
  return true;
}

export function moveTableRow(
  editor: Editor,
  direction: "up" | "down"
): boolean {
  const details = getTableSelectionDetails(editor);
  if (!details) return false;

  if (direction === "up" && !details.canMoveRowUp) return false;
  if (direction === "down" && !details.canMoveRowDown) return false;

  const { table, startRow, endRow, startCol, hasHeaderRow } = details;
  const rows: PMNode[] = [];
  table.node.forEach((row) => {
    rows.push(row);
  });

  const startIdx = startRow - 1;
  const endIdx = endRow - 1;
  if (startIdx < 0 || endIdx >= rows.length) return false;
  if (hasHeaderRow && startIdx === 0) return false;

  let newRows: PMNode[];
  let newCursorRowIdx: number;

  if (direction === "up") {
    const swapIdx = startIdx - 1;
    if (swapIdx < (hasHeaderRow ? 1 : 0)) return false;
    for (let i = swapIdx; i <= endIdx; i += 1) {
      if (rowHasRowspan(rows[i])) return false;
    }
    newRows = [
      ...rows.slice(0, swapIdx),
      ...rows.slice(startIdx, endIdx + 1),
      rows[swapIdx],
      ...rows.slice(endIdx + 1),
    ];
    newCursorRowIdx = startIdx - 1;
  } else {
    const swapIdx = endIdx + 1;
    if (swapIdx >= rows.length) return false;
    for (let i = startIdx; i <= swapIdx; i += 1) {
      if (rowHasRowspan(rows[i])) return false;
    }
    newRows = [
      ...rows.slice(0, startIdx),
      rows[swapIdx],
      ...rows.slice(startIdx, endIdx + 1),
      ...rows.slice(swapIdx + 1),
    ];
    newCursorRowIdx = startIdx + 1;
  }

  const newTable = table.node.type.create(
    table.node.attrs,
    newRows,
    table.node.marks
  );
  const tr = editor.state.tr.replaceWith(table.from, table.to, newTable);
  const targetPos = resolveCursorPosInTableCell(
    tr.doc,
    table.from,
    newTable,
    newCursorRowIdx,
    startCol - 1
  );
  tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos)));
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
  return true;
}

export function duplicateTableRow(editor: Editor): boolean {
  const details = getTableSelectionDetails(editor);
  if (!details) return false;

  const { table, endRow, startCol } = details;
  const tableCellType = editor.state.schema.nodes.tableCell;
  if (!tableCellType) return false;

  const rows: PMNode[] = [];
  table.node.forEach((row) => {
    rows.push(row);
  });

  const targetRowIdx = endRow - 1;
  if (targetRowIdx < 0 || targetRowIdx >= rows.length) return false;
  const sourceRow = rows[targetRowIdx];
  if (rowHasRowspan(sourceRow)) return false;

  const clonedCells: PMNode[] = [];
  sourceRow.forEach((cell) => {
    if (cell.type.name === "tableHeader") {
      clonedCells.push(
        tableCellType.create({ ...cell.attrs }, cell.content, cell.marks)
      );
    } else {
      clonedCells.push(cell.type.create({ ...cell.attrs }, cell.content, cell.marks));
    }
  });

  const duplicatedRow = sourceRow.type.create(
    sourceRow.attrs,
    clonedCells,
    sourceRow.marks
  );
  const newRows = [
    ...rows.slice(0, targetRowIdx + 1),
    duplicatedRow,
    ...rows.slice(targetRowIdx + 1),
  ];

  const newTable = table.node.type.create(
    table.node.attrs,
    newRows,
    table.node.marks
  );
  const tr = editor.state.tr.replaceWith(table.from, table.to, newTable);
  const targetPos = resolveCursorPosInTableCell(
    tr.doc,
    table.from,
    newTable,
    targetRowIdx + 1,
    startCol - 1
  );
  tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos)));
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
  return true;
}

export function moveTableColumn(
  editor: Editor,
  direction: "left" | "right"
): boolean {
  const details = getTableSelectionDetails(editor);
  if (!details) return false;

  if (direction === "left" && !details.canMoveColLeft) return false;
  if (direction === "right" && !details.canMoveColRight) return false;

  const { table, startRow, startCol, endCol, colCount } = details;
  if (tableHasMergedCells(table.node, colCount)) return false;

  const startColIdx = startCol - 1;
  const endColIdx = endCol - 1;
  const newRows: PMNode[] = [];

  table.node.forEach((row) => {
    const cells: PMNode[] = [];
    row.forEach((cell) => {
      cells.push(cell);
    });

    let reordered: PMNode[];
    if (direction === "left") {
      const swapIdx = startColIdx - 1;
      reordered = [
        ...cells.slice(0, swapIdx),
        ...cells.slice(startColIdx, endColIdx + 1),
        cells[swapIdx],
        ...cells.slice(endColIdx + 1),
      ];
    } else {
      const swapIdx = endColIdx + 1;
      reordered = [
        ...cells.slice(0, startColIdx),
        cells[swapIdx],
        ...cells.slice(startColIdx, endColIdx + 1),
        ...cells.slice(swapIdx + 1),
      ];
    }

    newRows.push(row.type.create(row.attrs, reordered, row.marks));
  });

  const newTable = table.node.type.create(
    table.node.attrs,
    newRows,
    table.node.marks
  );
  const tr = editor.state.tr.replaceWith(table.from, table.to, newTable);
  const newColIdx = direction === "left" ? startColIdx - 1 : startColIdx + 1;
  const targetPos = resolveCursorPosInTableCell(
    tr.doc,
    table.from,
    newTable,
    startRow - 1,
    newColIdx
  );
  tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos)));
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
  return true;
}

function parseSortableNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const normalized = trimmed.replace(/[¥￥$€£,\s]/g, "").replace(/%$/, "");
  if (!normalized || !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(normalized)) {
    return null;
  }
  const num = Number(normalized);
  return Number.isFinite(num) ? num : null;
}

function compareCellSortValues(
  aRaw: string,
  bRaw: string,
  direction: "asc" | "desc"
): number {
  const a = aRaw.trim();
  const b = bRaw.trim();
  const aEmpty = a.length === 0;
  const bEmpty = b.length === 0;
  if (aEmpty && bEmpty) return 0;
  if (aEmpty) return 1; // empty cells always sink to bottom
  if (bEmpty) return -1;

  const aNum = parseSortableNumber(a);
  const bNum = parseSortableNumber(b);

  let cmp: number;
  if (aNum !== null && bNum !== null) {
    cmp = aNum - bNum;
  } else {
    cmp = a.localeCompare(b, "zh-CN", { numeric: true, sensitivity: "base" });
  }
  return direction === "asc" ? cmp : -cmp;
}

export function sortTableByColumn(
  editor: Editor,
  direction: "asc" | "desc"
): boolean {
  const details = getTableSelectionDetails(editor);
  if (!details) return false;

  const { table, hasHeaderRow, startRow, startCol } = details;
  const map = TableMap.get(table.node);
  const colIdx = startCol - 1;

  const rows: PMNode[] = [];
  table.node.forEach((row) => {
    rows.push(row);
  });

  const dataStartIdx = hasHeaderRow ? 1 : 0;
  if (rows.length - dataStartIdx <= 1) return false;

  for (let i = dataStartIdx; i < rows.length; i += 1) {
    if (rowHasRowspan(rows[i])) return false;
  }

  const fixedRows = rows.slice(0, dataStartIdx);
  const sortableEntries = rows.slice(dataStartIdx).map((rowNode, idx) => {
    const absRowIdx = dataStartIdx + idx;
    const cellNode = getCellNodeAt(table.node, map, absRowIdx, colIdx);
    return {
      rowNode,
      key: getCellPlainText(cellNode),
    };
  });

  sortableEntries.sort((a, b) =>
    compareCellSortValues(a.key, b.key, direction)
  );

  const newRows = [...fixedRows, ...sortableEntries.map((entry) => entry.rowNode)];
  const newTable = table.node.type.create(
    table.node.attrs,
    newRows,
    table.node.marks
  );
  const tr = editor.state.tr.replaceWith(table.from, table.to, newTable);
  const targetPos = resolveCursorPosInTableCell(
    tr.doc,
    table.from,
    newTable,
    startRow - 1,
    colIdx
  );
  tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos)));
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
  return true;
}

export function clearSelectedCells(editor: Editor): boolean {
  const details = getTableSelectionDetails(editor);
  if (!details) return false;

  const paragraphType = editor.state.schema.nodes.paragraph;
  if (!paragraphType) return false;

  const { table, startRow, endRow, startCol, endCol } = details;
  const tableStart = table.pos + 1;
  const map = TableMap.get(table.node);
  const rect = {
    left: startCol - 1,
    top: startRow - 1,
    right: endCol,
    bottom: endRow,
  };

  const relPositions = map.cellsInRect(rect).sort((a, b) => b - a);
  if (relPositions.length === 0) return false;

  const tr = editor.state.tr;
  for (const relPos of relPositions) {
    const cellNode = table.node.nodeAt(relPos);
    if (!cellNode) continue;
    const absPos = tableStart + relPos;
    const contentFrom = absPos + 1;
    const contentTo = absPos + cellNode.nodeSize - 1;
    tr.replaceWith(contentFrom, contentTo, paragraphType.create());
  }

  const firstCellRelPos = relPositions[relPositions.length - 1];
  const cursorPos = Math.min(tableStart + firstCellRelPos + 1, tr.doc.content.size);
  tr.setSelection(TextSelection.near(tr.doc.resolve(cursorPos)));
  editor.view.dispatch(tr);
  editor.view.focus();
  return true;
}

export function appendTableRowAtEnd(editor: Editor, tablePos: number): boolean {
  if (!editor || editor.isDestroyed) return false;
  const tableNode = editor.state.doc.nodeAt(tablePos);
  if (!tableNode || tableNode.type.name !== "table") return false;

  const { tableRow, tableCell, paragraph } = editor.state.schema.nodes;
  if (!tableRow || !tableCell || !paragraph) return false;

  const map = TableMap.get(tableNode);
  const colCount = Math.max(1, map.width);
  const lastRowIdx = Math.max(0, map.height - 1);

  const cells: PMNode[] = [];
  for (let col = 0; col < colCount; col += 1) {
    const lastCell = getCellNodeAt(tableNode, map, lastRowIdx, col);
    const firstCell = getCellNodeAt(tableNode, map, 0, col);
    const align =
      normalizeAlign(lastCell?.attrs?.align) ??
      normalizeAlign(firstCell?.attrs?.align);
    cells.push(
      tableCell.create(align ? { align } : null, paragraph.create())
    );
  }

  const newRow = tableRow.create(null, cells);
  const insertPos = tablePos + tableNode.nodeSize - 1;
  const tr = editor.state.tr.insert(insertPos, newRow);

  // Place cursor cleanly inside the first cell of the newly added row
  const firstCellCursorPos = Math.min(insertPos + 2, tr.doc.content.size);
  tr.setSelection(TextSelection.near(tr.doc.resolve(firstCellCursorPos)));
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
  return true;
}

export function appendTableColAtEnd(editor: Editor, tablePos: number): boolean {
  if (!editor || editor.isDestroyed) return false;
  const tableNode = editor.state.doc.nodeAt(tablePos);
  if (!tableNode || tableNode.type.name !== "table") return false;

  const { tableHeader, tableCell, paragraph } = editor.state.schema.nodes;
  if (!tableHeader || !tableCell || !paragraph) return false;

  const hasHeader = tableHasHeaderRow(tableNode);
  const newRows: PMNode[] = [];

  for (let r = 0; r < tableNode.childCount; r += 1) {
    const rowNode = tableNode.child(r);
    const cells: PMNode[] = [];
    rowNode.forEach((cell) => {
      cells.push(cell);
    });
    const isHeaderRow = r === 0 && hasHeader;
    const cellType = isHeaderRow ? tableHeader : tableCell;
    cells.push(cellType.create(null, paragraph.create()));
    newRows.push(rowNode.type.create(rowNode.attrs, cells, rowNode.marks));
  }

  const newTable = tableNode.type.create(
    tableNode.attrs,
    newRows,
    tableNode.marks
  );
  const tr = editor.state.tr.replaceWith(
    tablePos,
    tablePos + tableNode.nodeSize,
    newTable
  );

  // Place cursor in the first data row's newly appended cell (or row 0 if no header/single row)
  const newMap = TableMap.get(newTable);
  const targetRowIdx = hasHeader && newTable.childCount > 1 ? 1 : 0;
  const targetColIdx = Math.max(0, newMap.width - 1);
  const targetPos = resolveCursorPosInTableCell(
    tr.doc,
    tablePos,
    newTable,
    targetRowIdx,
    targetColIdx
  );
  tr.setSelection(TextSelection.near(tr.doc.resolve(targetPos)));
  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
  return true;
}
