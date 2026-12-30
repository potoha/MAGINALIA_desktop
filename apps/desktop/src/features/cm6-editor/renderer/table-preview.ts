/**
 * Markdown tables in the CodeMirror live preview (EDT-18; it replaces the read-only drawing of EDT-13). The table is
 * always drawn as a table, also while the caret is in it: the bars, the padding and the divider row are never shown.
 *
 * The cells are the text of the manuscript itself, laid out as a grid by line and mark decorations. There is no second
 * editor in a cell, so Japanese input, undo, search, quotations, notes and formatting work in a cell as they do in the
 * body text, and the file is changed only by what a person types.
 *
 * The table boundaries come from `collectMarkdownTables`, the same rule the export uses. While a divider row is being
 * typed by hand the table stays text; it is drawn once the caret leaves that row.
 */
import { type EditorState, type Extension, Prec, type Range, StateField, type Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { CELL_BREAK_NOTATION } from "../../../renderer/markdown-inline";
import { internalLinkDisplayName } from "../../../project-links";
import { cellSource, type CellRange, findTables, moveRange, selectedCells, shownTo, type TableRange } from "./table-layout";
import { tableEditing } from "./table-editing";
import { tableTools } from "./table-tools";

class CellBreakWidget extends WidgetType {
  public override eq(): boolean { return true; }
  public toDOM(): HTMLElement {
    const element = document.createElement("span");
    element.className = "cm-md-cell-break";
    element.append(document.createElement("br"));
    return element;
  }
}

class BarWidget extends WidgetType {
  public override eq(): boolean { return true; }
  public toDOM(): HTMLElement {
    const element = document.createElement("span");
    element.textContent = "|";
    return element;
  }
}

/** `[[document|label]]` while the caret is not in the cell. */
class LinkWidget extends WidgetType {
  public constructor(private readonly label: string) { super(); }
  public override eq(other: LinkWidget): boolean { return other.label === this.label; }
  public toDOM(): HTMLElement {
    const element = document.createElement("span");
    element.className = "cm-md-link";
    element.textContent = this.label;
    return element;
  }
  public override ignoreEvent(): boolean { return false; }
}

const hidden = Decoration.replace({});
const divider = Decoration.replace({ block: true });
const cellBreak = Decoration.replace({ widget: new CellBreakWidget() });
const bar = Decoration.replace({ widget: new BarWidget() });
const sourceLine = Decoration.line({ class: "cm-md-table-source" });

const LINE_BREAKS = new RegExp(`${CELL_BREAK_NOTATION.source}`, "giu");
const INTERNAL_LINK = /(?<!!)\[\[([^\]|\\]+)(?:\\?\|([^\]]+))?\]\]/gu;
const ESCAPED_BAR = /(?<!\\)(?:\\\\)*\\\|/gu;

/** Notation that is not shown, taken out before a cell is measured. */
const UNSHOWN = /<!--.*?-->|!?\[\[([^\]]*)\]\]|!?\[([^\]]*)\]\([^)]*\)|\*\*|__|~~|==|`|<\/?u>|《[^》]*》/gu;
const MAX_COLUMN_EM = 60;

/** About how wide the text of a cell is, in em. The lines of a table share these widths, so that the columns line up. */
export function cellWidth(source: string): number {
  const widths = source.split(LINE_BREAKS).map((line) => {
    let em = 0;
    if (line.includes("<!--")) em += 12;
    if (line.includes("![")) em += 10;
    for (const char of line.replace(UNSHOWN, (_found, wiki?: string, label?: string) => wiki ?? label ?? "")) em += char.charCodeAt(0) < 0x2000 ? 0.6 : 1;
    return em;
  });
  return Math.min(MAX_COLUMN_EM, Math.max(...widths));
}

/** The caret is in the divider row only while a person is typing it (or came back to it by undo). */
export function isOpenAsText(state: EditorState, range: TableRange): boolean {
  const { empty, head } = state.selection.main;
  return empty && head >= range.dividerFrom && head <= range.dividerTo;
}

function gridColumns(state: EditorState, range: TableRange, heads: readonly number[]): string {
  return range.table.header.map((_, column) => {
    const widest = Math.max(...range.rows.map((row) => {
      const cell = row[column]!;
      const source = cellSource(state.doc, cell);
      // The notation is shown while the caret is in the cell, so it counts there.
      return heads.some((head) => head >= cell.from && head <= cell.innerTo) ? Math.min(MAX_COLUMN_EM, Math.max(cellWidth(source), cellWidth(source.replace(/[*_=~`<[《]/gu, "―")))) : cellWidth(source);
    }));
    return `minmax(3em, ${(Math.max(widest, 3) + 1.6).toFixed(1)}em)`;
  }).join(" ");
}

function decorateCell(state: EditorState, cell: CellRange, range: TableRange, heads: readonly number[], selected: boolean, shown: Range<Decoration>[], atomic: Range<Decoration>[]): void {
  const align = range.table.alignments[cell.column] ?? "none";
  const attributes: Record<string, string> = { "data-table-column": String(cell.column), style: `grid-column: ${cell.column + 1}${align === "none" ? "" : `; text-align: ${align}`}` };
  shown.push(Decoration.mark({ class: `cm-md-cell${selected ? " cm-md-cell-selected" : ""}`, attributes, inclusive: true }).range(cell.outerFrom, cell.outerTo));
  const end = shownTo(cell, heads);
  if (cell.outerFrom < cell.from) atomic.push(hidden.range(cell.outerFrom, cell.from));
  if (end < cell.outerTo) atomic.push(hidden.range(end, cell.outerTo));
  const source = cellSource(state.doc, cell);
  for (const found of source.matchAll(LINE_BREAKS)) if (!found[0].startsWith("`")) atomic.push(cellBreak.range(cell.from + found.index, cell.from + found.index + found[0].length));
  const links = heads.some((head) => head >= cell.from && head <= cell.innerTo) ? [] : [...source.matchAll(INTERNAL_LINK)];
  for (const found of links) atomic.push(Decoration.replace({ widget: new LinkWidget(found[2] ?? internalLinkDisplayName(found[1]!)) }).range(cell.from + found.index, cell.from + found.index + found[0].length));
  const inLink = (at: number): boolean => links.some((link) => at >= link.index && at < link.index + link[0].length);
  for (const found of source.matchAll(ESCAPED_BAR)) if (!inLink(found.index)) atomic.push(bar.range(cell.from + found.index + found[0].length - 2, cell.from + found.index + found[0].length));
}

interface TablePreviewValue {
  readonly tables: readonly TableRange[];
  /** Rows and cells. */
  readonly shown: DecorationSet;
  /** The bars, the padding and the divider row: not shown, and stepped over by the caret. */
  readonly atomic: DecorationSet;
  /** For the editor element: what the selection means for a table. */
  readonly mode: "none" | "in-cell" | "cells";
}

function build(state: EditorState, tables: readonly TableRange[]): TablePreviewValue {
  const shown: Range<Decoration>[] = [];
  const atomic: Range<Decoration>[] = [];
  let mode: TablePreviewValue["mode"] = "none";
  const heads = state.selection.ranges.flatMap((range) => [range.anchor, range.head]);
  for (const range of tables) {
    if (isOpenAsText(state, range)) {
      for (let at = range.from; at <= range.to; at = state.doc.lineAt(at).to + 1) shown.push(sourceLine.range(at));
      continue;
    }
    const own = heads.filter((head) => head >= range.from && head <= range.to);
    const area = selectedCells(range, state);
    if (own.length === heads.length) mode = area === null ? "in-cell" : "cells";
    const columns = gridColumns(state, range, own);
    range.rows.forEach((cells, row) => {
      const kind = `${row === 0 ? " cm-md-table-head" : ""}${row === range.rows.length - 1 ? " cm-md-table-last" : ""}`;
      shown.push(Decoration.line({ class: `cm-md-table-row${kind}`, attributes: { style: `grid-template-columns: ${columns}`, "data-table-row": String(row) } }).range(cells[0]!.outerFrom));
      for (const cell of cells) {
        const selected = area !== null && row >= area.top && row <= area.bottom && cell.column >= area.left && cell.column <= area.right;
        decorateCell(state, cell, range, own, selected, shown, atomic);
      }
    });
    atomic.push(divider.range(range.dividerFrom, range.dividerTo));
  }
  return { tables, shown: Decoration.set(shown, true), atomic: Decoration.set(atomic, true), mode };
}

const touchesTable = (state: EditorState, tables: readonly TableRange[]): boolean =>
  tables.some((range) => state.selection.ranges.some((selection) => selection.from <= range.to && selection.to >= range.from));

export const tablePreviewField = StateField.define<TablePreviewValue>({
  create: (state) => build(state, findTables(state.doc.toString())),
  update(value, transaction: Transaction) {
    const { state, startState } = transaction;
    if (transaction.docChanged) {
      if (needsScan(value, transaction)) return build(state, findTables(state.doc.toString()));
      if (value.tables.length === 0) return value;
      // Tables elsewhere only moved: map them instead of scanning the whole manuscript again (EDT-11 typing latency).
      const tables = value.tables.map((range) => moveRange(range, transaction.changes.mapPos(range.from, 1) - range.from));
      if (touchesTable(startState, value.tables) || touchesTable(state, tables)) return build(state, tables);
      return { tables, shown: value.shown.map(transaction.changes), atomic: value.atomic.map(transaction.changes), mode: "none" };
    }
    if (transaction.selection !== undefined && value.tables.length > 0 && (touchesTable(startState, value.tables) || touchesTable(state, value.tables))) return build(state, value.tables);
    return value;
  },
  provide: (field) => [
    // The cells hold everything else that is drawn in them: outer decorations are never split by the others.
    EditorView.outerDecorations.from(field, (value) => value.shown),
    Prec.high(EditorView.decorations.from(field, (value) => value.atomic)),
    EditorView.atomicRanges.of((view) => view.state.field(field).atomic),
    EditorView.editorAttributes.from(field, ({ mode }): Record<string, string> => (mode === "none" ? {} : { "data-table-selection": mode }))
  ]
});

/** A change can make, break or resize a table only on a line with a "|" (after the change) or in or next to a known table. */
function needsScan(value: TablePreviewValue, transaction: Transaction): boolean {
  let scan = false;
  transaction.changes.iterChangedRanges((fromA, toA, fromB, toB) => {
    if (scan) return;
    if (value.tables.some((range) => fromA <= range.to + 1 && toA >= range.from - 1)) { scan = true; return; }
    const doc = transaction.state.doc;
    const first = doc.lineAt(fromB).number;
    const last = doc.lineAt(toB).number;
    // The lines around the change too: a new divider row turns the line above it into a table header. A code fence hides tables.
    for (let line = Math.max(1, first - 1); line <= Math.min(doc.lines, last + 1) && !scan; line += 1) if (/[|`~]/u.test(doc.line(line).text)) scan = true;
  });
  return scan;
}

/** The tables that are drawn as tables (not one whose divider row is being typed). */
export function drawnTables(state: EditorState): readonly TableRange[] {
  const tables = state.field(tablePreviewField, false)?.tables ?? [];
  return tables.filter((range) => !isOpenAsText(state, range));
}

export function tablePreview(): Extension {
  return [tablePreviewField, tableEditing(), tableTools()];
}
