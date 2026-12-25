/**
 * Editing in the cells of a drawn table (EDT-18): the keys, the mouse, the clipboard, and the rule that an edit made in
 * a cell stays in that cell. The bars and the divider row are never typed, deleted or split by accident; a table changes
 * its shape only through the row and column operations here.
 */
import { isolateHistory } from "@codemirror/commands";
import { type ChangeSpec, EditorSelection, EditorState, type Extension, Prec, Transaction, type TransactionSpec } from "@codemirror/state";
import { EditorView, type KeyBinding, keymap } from "@codemirror/view";
import {
  caretInTableText, collectMarkdownTables, type MarkdownTableContent, operateOnTable, serializeMarkdownTable, type TableCellAddress, type TableOperation
} from "../../../renderer/markdown-table-commands";
import { cellAt, cellOf, type CellRange, cellsIn, clampToCell, selectedCells, shownTo, type TableRange } from "./table-layout";
import { drawnTables } from "./table-preview";

const tableAt = (state: EditorState, pos: number): TableRange | undefined => drawnTables(state).find((range) => pos >= range.from && pos <= range.to);

export const addressOf = (cell: CellRange): TableCellAddress => cell.row === 0
  ? { rowKind: "header", rowIndex: 0, columnIndex: cell.column }
  : { rowKind: "body", rowIndex: cell.row - 1, columnIndex: cell.column };

// ---------------------------------------------------------------- whole-table edits

/** Writes a new shape of the table in one undo step and puts the caret in a cell of it. Not counted as typed text. */
export function replaceTable(view: EditorView, range: TableRange, next: MarkdownTableContent, caret: TableCellAddress): void {
  const insert = serializeMarkdownTable(next);
  view.dispatch({
    changes: { from: range.from, to: range.to, insert },
    selection: { anchor: range.from + caretInTableText(insert, caret) },
    annotations: isolateHistory.of("full"),
    userEvent: "input.maginalia.table",
    scrollIntoView: true
  });
}

export function runOnTable(view: EditorView, range: TableRange, cell: CellRange, operation: TableOperation): void {
  const next = operateOnTable(range.table, addressOf(cell), operation);
  if (next !== null) replaceTable(view, range, next.table, next.cell);
}

// ---------------------------------------------------------------- edits stay in their cell

/** Text as it can stand in a cell: line breaks become `<br>`, bars are escaped. */
export function textForCell(text: string, before = ""): string {
  return text
    .replace(/^(?:[ \t]*\n)+|(?:\n[ \t]*)+$/gu, "")
    .replace(/[ \t]*\n[ \t]*/gu, "<br>")
    .replace(/(\\*)\|/gu, (found, slashes: string, at: number) => {
      const run = slashes.length + (at === 0 ? /\\*$/u.exec(before)![0].length : 0);
      return run % 2 === 1 ? found : `${slashes}\\|`;
    });
}

interface PlainChange { readonly from: number; readonly to: number; readonly insert: string }

/** What one change becomes beside or inside tables; the same object when it may stay as it is. */
function keepTables(state: EditorState, change: PlainChange, tables: readonly TableRange[], command: boolean): readonly PlainChange[] {
  const { from, to, insert } = change;
  const near = tables.filter((range) => from <= range.to && to >= range.from && !(from <= range.from && to >= range.to));
  if (near.length === 0) return [change];
  const { doc } = state;
  const main = state.selection.main;
  const first = near[0]!;
  const area = selectedCells(first, state);
  if (area !== null && from === main.from && to === main.to) {
    // Typing over, or deleting, selected cells empties them; the text goes into the first.
    if (command && insert !== "") return [];
    return cellsIn(first, area).map((cell, index) => ({ from: cell.from, to: cell.to, insert: index === 0 ? textForCell(insert) : "" }));
  }
  const inside = first.rows.flat().find((cell) => from >= cell.innerFrom && to <= cell.innerTo && from >= first.from && to <= first.to);
  if (inside !== undefined) {
    const heads = [main.head, from];
    // The padding between the bars is not text: it is not deleted, and nothing is typed behind it.
    const start = Math.max(inside.from, Math.min(from, shownTo(inside, heads)));
    const end = Math.max(start, Math.min(to, shownTo(inside, heads)));
    const text = textForCell(insert, doc.sliceString(inside.from, start));
    if (start === from && end === to && text === insert) return [change];
    return start === end && text === "" ? [] : [{ from: start, to: end, insert: text }];
  }
  if (from === to) {
    if (from === first.to && insert.startsWith("\n")) return [change];
    if (from === first.from && insert.endsWith("\n")) return [change];
    if (command) return [];
    const at = clampToCell(cellAt(first, from), from);
    return [{ from: at, to: at, insert: textForCell(insert, doc.sliceString(first.from, at)) }];
  }
  if (main.empty && !command && main.head >= first.from && main.head <= first.to) {
    // Deleting a word or a line from inside a cell stops at the edge of the cell.
    const cell = cellAt(first, main.head);
    const start = Math.max(from, cell.from);
    const end = Math.min(to, shownTo(cell, [main.head]));
    return start < end ? [{ from: start, to: end, insert: "" }] : [];
  }
  if (command && insert !== "") return [];
  // A selection that begins or ends outside: the text outside goes, the cells it covers are emptied, the table stays.
  const pieces: PlainChange[] = [];
  let cursor = from;
  const outside = (end: number, beforeTable: boolean): void => {
    let start = cursor;
    let stop = end;
    const lineStart = (at: number): boolean => at === 0 || doc.sliceString(at - 1, at) === "\n";
    const lineEnd = (at: number): boolean => at === doc.length || doc.sliceString(at, at + 1) === "\n";
    if (beforeTable && stop > start && !lineStart(start)) stop -= 1;
    if (!beforeTable && stop > start && !lineEnd(stop)) start += 1;
    if (stop > start) pieces.push({ from: start, to: stop, insert: "" });
  };
  for (const range of tables.filter((item) => from <= item.to && to >= item.from)) {
    if (cursor < range.from) outside(range.from, true);
    if (from <= range.from && to >= range.to) pieces.push({ from: range.from, to: range.to, insert: "" });
    else for (const cell of range.rows.flat()) if (cell.from < to && cell.to > from) pieces.push({ from: Math.max(from, cell.from), to: Math.min(to, cell.to), insert: "" });
    cursor = Math.max(cursor, range.to);
  }
  if (cursor < to) outside(to, false);
  const text = insert.length === 0 ? "" : from < first.from ? insert : textForCell(insert, doc.sliceString(first.from, from));
  if (text === "") return pieces;
  const at = from < first.from ? from : clampToCell(cellAt(first, from), from);
  const [head, ...rest] = pieces;
  return head !== undefined && head.from === at ? [{ ...head, insert: text }, ...rest] : [{ from: at, to: at, insert: text }, ...pieces];
}

const guard = EditorState.transactionFilter.of((transaction) => {
  const { startState: state } = transaction;
  const tables = drawnTables(state);
  if (tables.length === 0) return transaction;
  if (transaction.docChanged) {
    if (transaction.isUserEvent("undo") || transaction.isUserEvent("redo") || transaction.isUserEvent("input.maginalia.table")) return transaction;
    const command = transaction.isUserEvent("input.maginalia");
    const kept: PlainChange[] = [];
    let same = true;
    transaction.changes.iterChanges((from, to, _fromB, _toB, text) => {
      const change = { from, to, insert: text.toString() };
      const result = keepTables(state, change, tables, command);
      if (result.length !== 1 || result[0] !== change) same = false;
      kept.push(...result);
    }, true);
    if (same) return transaction;
    const changes = state.changes(kept as ChangeSpec[]);
    const head = kept.find((change) => change.insert !== "") ?? kept[0];
    const anchor = head === undefined ? undefined : changes.mapPos(head.from, -1) + head.insert.length;
    const event = transaction.annotation(Transaction.userEvent);
    const isolate = transaction.annotation(isolateHistory);
    const spec: TransactionSpec = {
      changes,
      effects: transaction.effects,
      scrollIntoView: true,
      ...(anchor === undefined ? {} : { selection: { anchor } }),
      ...(event === undefined ? {} : { userEvent: event }),
      ...(isolate === undefined ? {} : { annotations: isolateHistory.of(isolate) })
    };
    return spec;
  }
  if (transaction.selection === undefined || transaction.selection.ranges.length > 1 || !transaction.selection.main.empty) return transaction;
  // A caret that would stand on a bar, in the padding or in the divider row goes to the nearest text of its cell.
  const { head } = transaction.selection.main;
  const range = tables.find((item) => head >= item.from && head <= item.to);
  if (range === undefined) return transaction;
  const cell = cellAt(range, head);
  const current = state.selection.main.head;
  const place = Math.max(cell.from, Math.min(shownTo(cell, [current]), head));
  return place === head ? transaction : [transaction, { selection: { anchor: place }, sequential: true }];
});

// ---------------------------------------------------------------- keys

function goTo(view: EditorView, pos: number, extend = false, assoc?: -1 | 1): true {
  const { anchor } = view.state.selection.main;
  view.dispatch({ selection: extend ? EditorSelection.range(anchor, pos) : EditorSelection.cursor(pos, assoc), scrollIntoView: true, userEvent: "select" });
  return true;
}

interface Place { readonly range: TableRange; readonly cell: CellRange; readonly head: number }

function placeOf(state: EditorState): Place | null {
  if (state.selection.ranges.length > 1) return null;
  const { head } = state.selection.main;
  const range = tableAt(state, head);
  return range === undefined ? null : { range, cell: cellAt(range, head), head };
}

type TableKey = (view: EditorView, place: Place) => boolean;
const inTable = (run: TableKey) => (view: EditorView): boolean => {
  if (view.composing || view.state.readOnly) return false;
  const place = placeOf(view.state);
  return place !== null && run(view, place);
};

const nextCell: TableKey = (view, { range, cell }) => {
  const next = cellOf(range, cell.row, cell.column + 1) ?? cellOf(range, cell.row + 1, 0);
  if (next !== undefined) return goTo(view, next.to);
  const added = operateOnTable(range.table, addressOf(cell), "addRowBelow")!;
  replaceTable(view, range, added.table, { ...added.cell, columnIndex: 0 });
  return true;
};

const previousCell: TableKey = (view, { range, cell }) => {
  const next = cellOf(range, cell.row, cell.column - 1) ?? range.rows[cell.row - 1]?.at(-1);
  return goTo(view, next?.to ?? cell.from);
};

const cellBelow: TableKey = (view, { range, cell }) => {
  const next = cellOf(range, cell.row + 1, cell.column);
  if (next !== undefined) return goTo(view, next.to);
  runOnTable(view, range, cell, "addRowBelow");
  return true;
};

const sideways = (step: -1 | 1, extend: boolean): TableKey => (view, { range, cell, head }) => {
  if (!extend && !view.state.selection.main.empty) return false;
  if (step < 0 ? head > cell.from : head < shownTo(cell, [head])) return false;
  const next = step < 0
    ? cellOf(range, cell.row, cell.column - 1) ?? range.rows[cell.row - 1]?.at(-1)
    : cellOf(range, cell.row, cell.column + 1) ?? range.rows[cell.row + 1]?.[0];
  if (next !== undefined) return goTo(view, step < 0 ? next.to : next.from, extend);
  const out = step < 0 ? range.from - 1 : range.to + 1;
  return out >= 0 && out <= view.state.doc.length ? goTo(view, out, extend) : true;
};

const cellElement = (view: EditorView, cell: CellRange): HTMLElement | null => {
  const { node } = view.domAtPos(cell.from);
  const line = (node instanceof HTMLElement ? node : node.parentElement)?.closest(".cm-md-table-row");
  return line?.querySelector<HTMLElement>(`:scope > [data-table-column="${cell.column}"]`) ?? null;
};

/** The place in a cell under a point; the browser finds it, because the text of a cell is a block of its own. */
export function posInCell(view: EditorView, cell: CellRange, x: number, y: number): number {
  const element = cellElement(view, cell);
  if (element === null) return cell.from;
  const box = element.getBoundingClientRect();
  const found = view.dom.ownerDocument.caretPositionFromPoint(Math.max(box.left + 2, Math.min(box.right - 2, x)), Math.max(box.top + 2, Math.min(box.bottom - 2, y)));
  if (found !== null && element.contains(found.offsetNode)) return clampToCell(cell, view.posAtDOM(found.offsetNode, found.offset));
  return x < box.left + box.width / 2 ? cell.from : cell.to;
}

const vertically = (step: -1 | 1, extend: boolean): TableKey => (view, { range, cell, head }) => {
  const caret = view.coordsAtPos(head, view.state.selection.main.assoc || 1);
  if (caret === null) return false;
  const line = view.defaultLineHeight;
  // First another line of text in the same cell, then the cell above or below.
  const within = posInCell(view, cell, caret.left, step < 0 ? caret.top - line / 2 : caret.bottom + line / 2);
  // Where a line wraps, one place is both the end of a line and the start of the next.
  const reached = view.coordsAtPos(within, step);
  if (reached !== null && (step < 0 ? reached.bottom <= caret.top + line / 2 : reached.top >= caret.bottom - line / 2)) return goTo(view, within, extend, step);
  const next = cellOf(range, cell.row + step, cell.column);
  if (next !== undefined) {
    const box = cellElement(view, next)?.getBoundingClientRect();
    return goTo(view, box === undefined ? next.to : posInCell(view, next, caret.left, step < 0 ? box.bottom - line / 2 : box.top + line / 2), extend);
  }
  if (step < 0) {
    if (range.from > 0) return goTo(view, view.state.doc.lineAt(range.from - 1).from, extend);
    if (!extend) view.dispatch({ changes: { from: 0, insert: "\n\n" }, selection: { anchor: 0 }, userEvent: "input", scrollIntoView: true });
    return true;
  }
  if (range.to < view.state.doc.length) return goTo(view, range.to + 1, extend);
  if (!extend) view.dispatch({ changes: { from: range.to, insert: "\n\n" }, selection: { anchor: range.to + 2 }, userEvent: "input", scrollIntoView: true });
  return true;
};

const edge = (step: -1 | 1, extend: boolean): TableKey => (view, { cell }) => goTo(view, step < 0 ? cell.from : cell.to, extend);

const breakInCell: TableKey = (view, { cell }) => {
  const { from, to } = view.state.selection.main;
  if (from < cell.from || to > cell.innerTo) return true;
  view.dispatch({ changes: { from, to, insert: "<br>" }, selection: { anchor: from + 4 }, userEvent: "input", scrollIntoView: true });
  return true;
};

/** Backspace behind a table, and Delete in front of it, first select the whole table; pressed again they delete it. */
const selectTable = (step: -1 | 1) => (view: EditorView): boolean => {
  const { main } = view.state.selection;
  if (view.composing || !main.empty) return false;
  const range = drawnTables(view.state).find((item) => (step < 0 ? item.to + 1 === main.head : item.from - 1 === main.head));
  if (range === undefined) return false;
  view.dispatch({ selection: EditorSelection.range(range.from, range.to), userEvent: "select" });
  return true;
};

/** Enter behind a divider row typed by hand: the first empty row, with the caret in it. */
function finishTyping(view: EditorView): boolean {
  const { empty, head } = view.state.selection.main;
  if (view.composing || !empty || !/^[ \t]*\|?[ \t]*:?-+/u.test(view.state.doc.lineAt(head).text)) return false;
  const line = view.state.doc.lineAt(head);
  if (head !== line.to) return false;
  const table = collectMarkdownTables(view.state.doc.toString()).find((item) => item.rows.length === 0 && item.end === line.to);
  if (table === undefined) return false;
  const insert = `\n|${"  |".repeat(table.header.length)}`;
  view.dispatch({ changes: { from: head, insert }, selection: { anchor: head + 3 }, userEvent: "input", scrollIntoView: true });
  return true;
}

const arrows = (key: string, move: (extend: boolean) => TableKey): KeyBinding => ({ key, run: inTable(move(false)), shift: inTable(move(true)) });

const keys: readonly KeyBinding[] = [
  { key: "Tab", run: inTable(nextCell), shift: inTable(previousCell) },
  { key: "Enter", run: (view) => inTable(cellBelow)(view) || finishTyping(view), shift: inTable(breakInCell) },
  arrows("ArrowLeft", (extend) => sideways(-1, extend)),
  arrows("ArrowRight", (extend) => sideways(1, extend)),
  arrows("Mod-ArrowLeft", (extend) => sideways(-1, extend)),
  arrows("Mod-ArrowRight", (extend) => sideways(1, extend)),
  arrows("ArrowUp", (extend) => vertically(-1, extend)),
  arrows("ArrowDown", (extend) => vertically(1, extend)),
  arrows("Home", (extend) => edge(-1, extend)),
  arrows("End", (extend) => edge(1, extend)),
  { key: "Backspace", run: selectTable(-1) },
  { key: "Delete", run: selectTable(1) }
];

// ---------------------------------------------------------------- mouse

/** The cell under the pointer; beside the table, the nearest cell of that row. */
export function cellUnder(view: EditorView, target: EventTarget | null, x: number): { readonly range: TableRange; readonly cell: CellRange } | null {
  const line = target instanceof Element ? target.closest<HTMLElement>(".cm-md-table-row") : null;
  if (line === null || !view.contentDOM.contains(line)) return null;
  const from = view.posAtDOM(line);
  const range = tableAt(view.state, from);
  const cells = range?.rows.find((row) => row[0]!.outerFrom === from);
  if (range === undefined || cells === undefined) return null;
  const elements = [...line.querySelectorAll<HTMLElement>(":scope > [data-table-column]")];
  const at = elements.findIndex((element) => x < element.getBoundingClientRect().right);
  return { range, cell: cells[at < 0 ? cells.length - 1 : at] ?? cells[0]! };
}

function pointerPlace(view: EditorView, event: MouseEvent): { readonly pos: number; readonly range?: TableRange; readonly cell?: CellRange } {
  const target = view.dom.ownerDocument.elementFromPoint(event.clientX, event.clientY);
  const hit = cellUnder(view, target, event.clientX);
  if (hit === null) return { pos: view.posAtCoords({ x: event.clientX, y: event.clientY }, false) };
  return { ...hit, pos: posInCell(view, hit.cell, event.clientX, event.clientY) };
}

const mouse = EditorView.mouseSelectionStyle.of((view, event) => {
  if (event.button !== 0 || cellUnder(view, event.target, event.clientX) === null) return null;
  const start = pointerPlace(view, event);
  let anchor = event.shiftKey ? view.state.selection.main.anchor : start.pos;
  const clicks = event.detail;
  return {
    update(update) { if (update.docChanged) anchor = update.changes.mapPos(anchor); },
    get(current) {
      const now = pointerPlace(view, current);
      if (now.pos === start.pos && start.range !== undefined && start.cell !== undefined) {
        // As in Obsidian: two clicks take the word, three the whole table.
        if (clicks === 2) {
          const word = view.state.wordAt(start.pos);
          if (word !== null) return EditorSelection.single(Math.max(word.from, start.cell.from), Math.min(word.to, start.cell.to));
        }
        if (clicks >= 3) return EditorSelection.single(start.range.from, start.range.to);
      }
      return EditorSelection.single(anchor, now.pos);
    }
  };
});

const pointer = EditorView.domEventHandlers({
  mousedown(event, view) {
    // The menu's row and column commands work on the cell that was clicked with the right button.
    if (event.button !== 2) return false;
    const hit = pointerPlace(view, event);
    if (hit.cell === undefined) return false;
    event.preventDefault();
    // Selected text in the cell stays selected, for the menu's formats.
    const { main } = view.state.selection;
    if (main.empty || hit.pos < main.from || hit.pos > main.to || main.from < hit.cell.innerFrom || main.to > hit.cell.innerTo) view.dispatch({ selection: { anchor: hit.pos } });
    view.focus();
    return true;
  }
});

// ---------------------------------------------------------------- clipboard

/** Cells from the clipboard: a Markdown table, or the rows a spreadsheet copies (tabs between the cells). */
export function cellsFromText(text: string): readonly (readonly string[])[] | null {
  const body = text.replace(/\r\n?/gu, "\n").replace(/^\n+|\n+$/gu, "");
  const [table] = collectMarkdownTables(body);
  if (table !== undefined && table.start === 0 && table.end === body.length) return [table.header, ...table.rows];
  if (!body.includes("\t")) return null;
  return body.split("\n").map((line) => line.split("\t").map((cell) => cell.trim()));
}

/** The table with the pasted cells written from `cell` on; rows and columns are added where they do not fit. */
export function pasteCells(table: MarkdownTableContent, cell: Pick<CellRange, "row" | "column">, cells: readonly (readonly string[])[]): MarkdownTableContent {
  const width = Math.max(table.header.length, cell.column + Math.max(...cells.map((row) => row.length)));
  const height = Math.max(table.rows.length + 1, cell.row + cells.length);
  const source = [table.header, ...table.rows];
  const grid = Array.from({ length: height }, (_, row) => Array.from({ length: width }, (_unused, column) =>
    cells[row - cell.row]?.[column - cell.column] ?? source[row]?.[column] ?? ""));
  return { header: grid[0]!, rows: grid.slice(1), alignments: Array.from({ length: width }, (_, column) => table.alignments[column] ?? "none") };
}

const clipboard = [
  EditorView.domEventHandlers({
    paste(event, view) {
      const place = placeOf(view.state);
      const cells = place === null ? null : cellsFromText(event.clipboardData?.getData("text/plain") ?? "");
      if (place === null || cells === null || view.state.readOnly) return false;
      event.preventDefault();
      const start = cellAt(place.range, view.state.selection.main.from);
      replaceTable(view, place.range, pasteCells(place.range.table, start, cells), addressOf(start));
      return true;
    }
  }),
  // Selected cells leave as a table of their own, also when they are only a part of one.
  EditorView.clipboardOutputFilter.of((text, state) => {
    const range = tableAt(state, state.selection.main.from);
    const area = range === undefined ? null : selectedCells(range, state);
    if (range === undefined || area === null) return text;
    const { header, rows, alignments } = range.table;
    const [first, ...rest] = [header, ...rows].slice(area.top, area.bottom + 1).map((row) => row.slice(area.left, area.right + 1));
    return serializeMarkdownTable({ header: first!, rows: rest, alignments: alignments.slice(area.left, area.right + 1) });
  })
];

export function tableEditing(): Extension {
  return [guard, Prec.high(keymap.of([...keys])), mouse, pointer, clipboard];
}
