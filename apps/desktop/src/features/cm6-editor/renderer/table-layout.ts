/**
 * Where the rows and cells of a Markdown table stand in the document (EDT-18). Pure: no view, no DOM.
 *
 * A row of the table is a line of the document, and every character of that line belongs to one cell: the bar in front
 * of a cell is counted to it, the bar that ends the row to the last one. The bars and the padding are never shown;
 * what a person sees and edits is `from`..`to`.
 */
import type { EditorState, Text } from "@codemirror/state";
import { collectMarkdownTables, type MarkdownTableTarget, tableCellCaret } from "../../../renderer/markdown-table-commands";

export interface CellRange {
  /** 0 = the heading row. */
  readonly row: number;
  readonly column: number;
  /** Every character of the line that belongs to the cell. */
  readonly outerFrom: number;
  readonly outerTo: number;
  /** Between the bars, padding included. */
  readonly innerFrom: number;
  readonly innerTo: number;
  /** The content; in an empty cell both are the place of the caret. */
  readonly from: number;
  readonly to: number;
}

export interface TableRange {
  readonly from: number;
  readonly to: number;
  readonly dividerFrom: number;
  readonly dividerTo: number;
  readonly table: MarkdownTableTarget;
  readonly rows: readonly (readonly CellRange[])[];
}

function layoutOf(text: string, table: MarkdownTableTarget): TableRange {
  const columns = table.header.length;
  const lineEnd = (at: number): number => { const end = text.indexOf("\n", at); return end < 0 ? text.length : end; };
  const headerEnd = lineEnd(table.start);
  const dividerFrom = headerEnd + 1;
  const dividerTo = lineEnd(dividerFrom);
  const rows: CellRange[][] = [];
  let lineFrom = table.start;
  for (let row = 0; row <= table.rows.length; row += 1) {
    const lineTo = lineEnd(lineFrom);
    const cells: CellRange[] = [];
    let bar = lineFrom;
    while (bar < lineTo && /[ \t]/u.test(text[bar]!)) bar += 1;
    let innerFrom = text[bar] === "|" ? bar + 1 : lineFrom;
    let outerFrom = lineFrom;
    for (let column = 0; column < columns; column += 1) {
      const found = table.cells[row * columns + column]!;
      let innerTo = found.end;
      while (innerTo < lineTo && /[ \t]/u.test(text[innerTo]!)) innerTo += 1;
      const to = tableCellCaret(text, found);
      const from = found.start === found.end ? to : found.start;
      cells.push({ row, column, outerFrom, outerTo: column === columns - 1 ? lineTo : innerTo, innerFrom, innerTo, from, to });
      outerFrom = innerTo;
      innerFrom = innerTo + 1;
    }
    rows.push(cells);
    lineFrom = row === 0 ? dividerTo + 1 : lineTo + 1;
  }
  return { from: table.start, to: table.end, dividerFrom, dividerTo, table, rows };
}

/** Tables of the document with their CodeMirror ranges (the document text uses "\n", as CodeMirror keeps it). */
export function findTables(text: string): readonly TableRange[] {
  if (!text.includes("|")) return [];
  return collectMarkdownTables(text).map((table) => layoutOf(text, table));
}

export function moveRange(range: TableRange, delta: number): TableRange {
  if (delta === 0) return range;
  const table = range.table;
  return {
    from: range.from + delta,
    to: range.to + delta,
    dividerFrom: range.dividerFrom + delta,
    dividerTo: range.dividerTo + delta,
    table: { ...table, start: table.start + delta, end: table.end + delta, cells: table.cells.map((cell) => ({ ...cell, start: cell.start + delta, end: cell.end + delta })) },
    rows: range.rows.map((row) => row.map((cell) => ({
      ...cell, outerFrom: cell.outerFrom + delta, outerTo: cell.outerTo + delta, innerFrom: cell.innerFrom + delta, innerTo: cell.innerTo + delta, from: cell.from + delta, to: cell.to + delta
    })))
  };
}

/** The cell that owns the character position. The divider row has none: the cell above it answers. */
export function cellAt(range: TableRange, pos: number): CellRange {
  const row = [...range.rows].reverse().find((cells) => cells[0]!.outerFrom <= pos) ?? range.rows[0]!;
  return row.find((cell) => pos <= cell.innerTo) ?? row.at(-1)!;
}

export const cellOf = (range: TableRange, row: number, column: number): CellRange | undefined => range.rows[row]?.[column];

/** The end of what is shown of a cell: trailing spaces show only as far as the caret that has just typed them. */
export function shownTo(cell: CellRange, heads: readonly number[]): number {
  return heads.reduce((end, head) => (head > end && head <= cell.innerTo ? head : end), cell.to);
}

export const clampToCell = (cell: CellRange, pos: number): number => Math.max(cell.from, Math.min(cell.to, pos));

export interface CellRectangle { readonly top: number; readonly bottom: number; readonly left: number; readonly right: number }

/** The cells a selection means when it runs over more than one cell of this table; null for text inside one cell. */
export function selectedCells(range: TableRange, state: EditorState): CellRectangle | null {
  const { from, to, empty } = state.selection.main;
  if (empty || state.selection.ranges.length > 1 || from < range.from || to > range.to) return null;
  if (from === range.from && to === range.to) return { top: 0, bottom: range.rows.length - 1, left: 0, right: range.table.header.length - 1 };
  const [start, end] = [cellAt(range, from), cellAt(range, to)];
  if (start === end) return null;
  return { top: start.row, bottom: end.row, left: Math.min(start.column, end.column), right: Math.max(start.column, end.column) };
}

export const cellsIn = (range: TableRange, area: CellRectangle): CellRange[] =>
  range.rows.slice(area.top, area.bottom + 1).flatMap((row) => row.slice(area.left, area.right + 1));

/** The text of a cell as it is stored (bars still escaped). */
export const cellSource = (doc: Text, cell: CellRange): string => doc.sliceString(cell.from, cell.to);
