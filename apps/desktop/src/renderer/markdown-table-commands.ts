import { isMarkdownFenceClosing, openingMarkdownFence } from "./markdown-fence";
import { blockPadding, documentLineEnding } from "./block-line-ending";

export type TableAlignment = "left" | "center" | "right" | "none";
export type TableRowKind = "header" | "body";

export interface MarkdownTableCellTarget {
  readonly rowKind: TableRowKind;
  readonly rowIndex: number;
  readonly columnIndex: number;
  /** Exact original UTF-16 content range, excluding surrounding cell padding. */
  readonly start: number;
  readonly end: number;
  readonly value: string;
}

export interface MarkdownTableTarget {
  readonly start: number;
  readonly end: number;
  readonly header: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly alignments: readonly TableAlignment[];
  readonly cells: readonly MarkdownTableCellTarget[];
}

export type TableOperation =
  | "addRowAbove" | "addRowBelow" | "deleteRow" | "duplicateRow" | "moveRowUp" | "moveRowDown"
  | "addColumnBefore" | "addColumnAfter" | "deleteColumn" | "duplicateColumn" | "moveColumnLeft" | "moveColumnRight"
  | "alignLeft" | "alignCenter" | "alignRight" | "sortAscending" | "sortDescending";

/** The parts of a table that are written back; every edit of a table goes from one of these to the next. */
export type MarkdownTableContent = Pick<MarkdownTableTarget, "header" | "rows" | "alignments">;

export interface TableCellAddress { readonly rowKind: TableRowKind; readonly rowIndex: number; readonly columnIndex: number }

interface SourceLine { readonly text: string; readonly start: number; readonly end: number; }

function linesOf(text: string, sourceOffset: number): readonly SourceLine[] {
  const lines: SourceLine[] = [];
  let cursor = 0;
  while (cursor <= text.length) {
    const newline = text.indexOf("\n", cursor);
    const rawEnd = newline < 0 ? text.length : newline;
    const end = rawEnd > cursor && text[rawEnd - 1] === "\r" ? rawEnd - 1 : rawEnd;
    const bom = sourceOffset === 0 && cursor === 0 && text.startsWith("\uFEFF") ? 1 : 0;
    lines.push({ text: text.slice(cursor + bom, end), start: sourceOffset + cursor + bom, end: sourceOffset + end });
    if (newline < 0) break;
    cursor = newline + 1;
  }
  return lines;
}

function alignment(value: string): TableAlignment | null {
  const text = value.trim();
  if (!/^:?-{3,}:?$/u.test(text)) return null;
  if (text.startsWith(":") && text.endsWith(":")) return "center";
  if (text.startsWith(":")) return "left";
  if (text.endsWith(":")) return "right";
  return "none";
}

function trimTableWhitespace(value: string): string {
  return value.replace(/^[\t ]+|[\t ]+$/gu, "");
}

function trailingPipeIsDelimiter(text: string, index: number): boolean {
  let slashes = 0;
  for (let cursor = index - 1; cursor >= 0 && text[cursor] === "\\"; cursor -= 1) slashes += 1;
  return slashes % 2 === 0;
}

/** Shared table-block boundary rule for rendering and authoring source maps. */
export function isMarkdownTableTerminator(line: string): boolean {
  return line.trim().length === 0
    || /^ {0,3}(`{3,}|~{3,})/u.test(line)
    || /^(#{1,6})\s+/u.test(line)
    || line.startsWith(">")
    || /^(?:[-*+]\s+|\d+\.\s+)/u.test(line);
}

function rowCells(line: SourceLine): readonly { readonly value: string; readonly start: number; readonly end: number }[] | null {
  if (!line.text.includes("|")) return null;
  let start = 0;
  while (start < line.text.length && /[ \t]/u.test(line.text[start]!)) start += 1;
  let end = line.text.length;
  while (end > start && /[ \t]/u.test(line.text[end - 1]!)) end -= 1;
  if (line.text[start] === "|") start += 1;
  const cells: Array<{ value: string; start: number; end: number }> = [];
  let cellStart = start;
  let value = "";
  const pushCell = (cellEnd: number): void => {
    let contentStart = cellStart;
    let contentEnd = cellEnd;
    while (contentStart < contentEnd && /[ \t]/u.test(line.text[contentStart]!)) contentStart += 1;
    while (contentEnd > contentStart && /[ \t]/u.test(line.text[contentEnd - 1]!)) contentEnd -= 1;
    cells.push({ value: trimTableWhitespace(value), start: line.start + contentStart, end: line.start + contentEnd });
    value = "";
  };
  for (let index = start; index < end;) {
    if (line.text[index] === "\\") {
      let runEnd = index + 1;
      while (runEnd < end && line.text[runEnd] === "\\") runEnd += 1;
      const slashCount = runEnd - index;
      if (runEnd < end && line.text[runEnd] === "|") {
        value += "\\".repeat(Math.floor(slashCount / 2));
        if (slashCount % 2 === 1) {
          value += "|";
          index = runEnd + 1;
        } else {
          pushCell(runEnd);
          cellStart = runEnd + 1;
          index = runEnd + 1;
        }
      } else {
        value += "\\".repeat(slashCount);
        index = runEnd;
      }
      continue;
    }
    if (line.text[index] === "|") {
      pushCell(index);
      cellStart = index + 1;
      index += 1;
      continue;
    }
    value += line.text[index]!;
    index += 1;
  }
  pushCell(end);
  if (end > start && line.text[end - 1] === "|" && trailingPipeIsDelimiter(line.text, end - 1)) cells.pop();
  return cells;
}

export function collectMarkdownTables(text: string, sourceOffset = 0): readonly MarkdownTableTarget[] {
  const lines = linesOf(text, sourceOffset);
  const tables: MarkdownTableTarget[] = [];
  for (let index = 0; index < lines.length;) {
    const fence = openingMarkdownFence(lines[index]!.text);
    if (fence !== null) {
      index += 1;
      while (index < lines.length && !isMarkdownFenceClosing(lines[index]!.text, fence)) index += 1;
      if (index < lines.length) index += 1;
      continue;
    }
    if (index + 1 >= lines.length) break;
    const header = rowCells(lines[index]!);
    const divider = rowCells(lines[index + 1]!);
    const alignments = header === null || divider === null || header.length === 0 || header.length !== divider.length
      ? null : divider.map((cell) => alignment(cell.value));
    if (header === null || alignments === null || alignments.some((item) => item === null)) { index += 1; continue; }
    const rows: Array<readonly { readonly value: string; readonly start: number; readonly end: number }[]> = [];
    let endIndex = index + 2;
    while (endIndex < lines.length) {
      if (isMarkdownTableTerminator(lines[endIndex]!.text)) break;
      const row = rowCells(lines[endIndex]!);
      if (row === null || row.length < header.length) break;
      rows.push(row.slice(0, header.length));
      endIndex += 1;
    }
    const cells: MarkdownTableCellTarget[] = header.map((cell, columnIndex) => ({ ...cell, rowKind: "header", rowIndex: 0, columnIndex }));
    rows.forEach((row, rowIndex) => row.forEach((cell, columnIndex) => cells.push({ ...cell, rowKind: "body", rowIndex, columnIndex })));
    tables.push(Object.freeze({
      start: lines[index]!.start,
      end: lines[Math.max(index + 1, endIndex - 1)]!.end,
      header: header.map((cell) => cell.value),
      rows: rows.map((row) => row.map((cell) => cell.value)),
      alignments: alignments as readonly TableAlignment[],
      cells
    }));
    index = endIndex;
  }
  return Object.freeze(tables);
}

export function escapeTableCell(value: string): string {
  let encoded = "";
  for (let index = 0; index < value.length;) {
    if (value[index] !== "\\") {
      encoded += value[index] === "|" ? "\\|" : value[index];
      index += 1;
      continue;
    }
    let runEnd = index + 1;
    while (runEnd < value.length && value[runEnd] === "\\") runEnd += 1;
    const slashCount = runEnd - index;
    if (value[runEnd] === "|") {
      // A literal pipe after n literal backslashes needs 2n + 1 source
      // backslashes: n escaped literals plus the table-delimiter escape.
      encoded += "\\".repeat(slashCount * 2 + 1) + "|";
      index = runEnd + 1;
    } else {
      encoded += "\\".repeat(slashCount);
      index = runEnd;
    }
  }
  return encoded;
}

function divider(alignment: TableAlignment): string {
  return alignment === "left" ? ":---" : alignment === "center" ? ":---:" : alignment === "right" ? "---:" : "---";
}

export function serializeMarkdownTable(table: MarkdownTableContent): string {
  const row = (cells: readonly string[]) => `| ${cells.map(escapeTableCell).join(" | ")} |`;
  return [row(table.header), `| ${table.alignments.map(divider).join(" | ")} |`, ...table.rows.map(row)].join("\n");
}

export function insertMarkdownTable(text: string, start: number, end: number): { readonly replacement: string } {
  const eol = documentLineEnding(text);
  const { prefix, suffix } = blockPadding(text.slice(0, start), text.slice(end), eol);
  return { replacement: `${prefix}| Column 1 | Column 2 |${eol}| --- | --- |${eol}|  |  |${suffix}` };
}

/** The size a caller asked for, or null when it is not a table this app makes. */
export function requestedTableSize(args: { readonly columns?: string; readonly rows?: string }): { readonly columns: number; readonly rows: number } | null {
  const read = (value: string | undefined, low: number, high: number): number | null =>
    value !== undefined && /^\d{1,3}$/u.test(value) && Number(value) >= low && Number(value) <= high ? Number(value) : null;
  const columns = read(args.columns, 1, 20);
  // The heading is one of the rows.
  const rows = read(args.rows, 2, 100);
  return columns === null || rows === null ? null : { columns, rows };
}

/** An empty table at `offset`, or after the table that stands there. The caret goes into its first cell. */
export function insertEmptyTable(text: string, offset: number, size: { readonly columns: number; readonly rows: number }): { readonly at: number; readonly replacement: string; readonly caret: number } {
  const around = collectMarkdownTables(text).find((table) => offset >= table.start && offset <= table.end);
  const at = around?.end ?? offset;
  const eol = documentLineEnding(text);
  const { prefix, suffix } = blockPadding(text.slice(0, at), text.slice(at), eol);
  const row = (cell: string): string => `|${` ${cell} |`.repeat(size.columns)}`;
  const lines = [row(""), row("---"), ...Array.from({ length: size.rows - 1 }, () => row(""))];
  return { at, replacement: `${prefix}${lines.join(eol)}${suffix}`, caret: at + prefix.length + 2 };
}

function movedItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

/** Body row `from` moved to stand at `to`; null when nothing moves. The heading row stays where it is. */
export function moveTableRow(table: MarkdownTableContent, from: number, to: number): MarkdownTableContent | null {
  if (from === to || table.rows[from] === undefined || table.rows[to] === undefined) return null;
  return { ...table, rows: movedItem(table.rows, from, to) };
}

export function moveTableColumn(table: MarkdownTableContent, from: number, to: number): MarkdownTableContent | null {
  if (from === to || table.header[from] === undefined || table.header[to] === undefined) return null;
  return { header: movedItem(table.header, from, to), rows: table.rows.map((row) => movedItem(row, from, to)), alignments: movedItem(table.alignments, from, to) };
}

const collator = new Intl.Collator("ja", { numeric: true });

/** The table after an operation at a cell, and the cell the caret goes to; null when the operation does nothing there. */
export function operateOnTable(table: MarkdownTableContent, cell: TableCellAddress, operation: TableOperation): { readonly table: MarkdownTableContent; readonly cell: TableCellAddress } | null {
  const header = [...table.header];
  let rows = table.rows.map((row) => [...row]);
  const alignments = [...table.alignments];
  const { rowKind, rowIndex, columnIndex } = cell;
  const body = (index: number): TableCellAddress => index < 0 || rows.length === 0 ? { rowKind: "header", rowIndex: 0, columnIndex } : { rowKind: "body", rowIndex: Math.min(index, rows.length - 1), columnIndex };
  const column = (index: number): TableCellAddress => ({ ...cell, columnIndex: Math.min(index, header.length - 1) });
  let caret = cell;
  switch (operation) {
    case "addRowAbove":
    case "duplicateRow":
    case "deleteRow":
      if (rowKind === "header") return null;
      if (operation === "deleteRow") rows.splice(rowIndex, 1);
      else rows.splice(operation === "duplicateRow" ? rowIndex + 1 : rowIndex, 0, operation === "duplicateRow" ? [...rows[rowIndex]!] : Array<string>(header.length).fill(""));
      caret = body(operation === "duplicateRow" ? rowIndex + 1 : rowIndex);
      break;
    case "addRowBelow": {
      const at = rowKind === "header" ? 0 : rowIndex + 1;
      rows.splice(at, 0, Array<string>(header.length).fill(""));
      caret = body(at);
      break;
    }
    case "moveRowUp":
    case "moveRowDown": {
      if (rowKind === "header") return null;
      const to = operation === "moveRowUp" ? rowIndex - 1 : rowIndex + 1;
      const moved = moveTableRow(table, rowIndex, to);
      return moved === null ? null : { table: moved, cell: body(to) };
    }
    case "addColumnBefore":
    case "addColumnAfter":
    case "duplicateColumn": {
      const copy = operation === "duplicateColumn";
      const at = operation === "addColumnBefore" ? columnIndex : columnIndex + 1;
      header.splice(at, 0, copy ? header[columnIndex]! : "");
      alignments.splice(at, 0, copy ? alignments[columnIndex]! : "none");
      rows.forEach((row) => row.splice(at, 0, copy ? row[columnIndex]! : ""));
      caret = column(at);
      break;
    }
    case "deleteColumn":
      if (header.length <= 1) return null;
      header.splice(columnIndex, 1);
      alignments.splice(columnIndex, 1);
      rows.forEach((row) => row.splice(columnIndex, 1));
      caret = column(columnIndex);
      break;
    case "moveColumnLeft":
    case "moveColumnRight": {
      const to = operation === "moveColumnLeft" ? columnIndex - 1 : columnIndex + 1;
      const moved = moveTableColumn(table, columnIndex, to);
      return moved === null ? null : { table: moved, cell: column(to) };
    }
    case "alignLeft":
    case "alignCenter":
    case "alignRight":
      alignments[columnIndex] = operation === "alignLeft" ? "left" : operation === "alignCenter" ? "center" : "right";
      break;
    case "sortAscending":
    case "sortDescending": {
      const sign = operation === "sortAscending" ? 1 : -1;
      // Empty cells stay at the end in both directions.
      rows = [...rows].sort((left, right) => {
        const [a, b] = [left[columnIndex]!, right[columnIndex]!];
        return a === "" || b === "" ? Number(a === "") - Number(b === "") : sign * collator.compare(a, b);
      });
      break;
    }
  }
  return { table: { header, rows, alignments }, cell: caret };
}

/** Where the caret stands in an empty cell: after the one space that follows the bar. */
export function tableCellCaret(text: string, cell: Pick<MarkdownTableCellTarget, "start" | "end">): number {
  if (cell.start !== cell.end) return cell.end;
  let from = cell.start;
  while (from > 0 && /[ \t]/u.test(text[from - 1]!)) from -= 1;
  return Math.min(from + 1, cell.start);
}

/** The offset of a cell's caret in the text of one table. */
export function caretInTableText(text: string, address: TableCellAddress): number {
  const cell = collectMarkdownTables(text)[0]?.cells.find((item) => item.rowKind === address.rowKind && item.rowIndex === address.rowIndex && item.columnIndex === address.columnIndex);
  return cell === undefined ? text.length : tableCellCaret(text, cell);
}

export function transformMarkdownTable(table: MarkdownTableTarget, rowKind: TableRowKind, rowIndex: number, columnIndex: number, operation: TableOperation): string | null {
  const next = operateOnTable(table, { rowKind, rowIndex, columnIndex }, operation);
  return next === null ? null : serializeMarkdownTable(next.table);
}
