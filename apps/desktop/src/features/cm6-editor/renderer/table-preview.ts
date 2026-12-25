/**
 * Markdown tables in the CodeMirror live preview (EDT-13, 2026-12-21). Display only: the document text is never changed.
 *
 * While the cursor and the selection are outside a table, the whole table (header row to last row) is replaced by one
 * read-only `<table>` widget. Clicking a cell, with either button, puts the cursor at that cell's text, so the table opens as Markdown again
 * and the table row/column commands (which work on the table at the caret) keep working. The table boundaries come from
 * `collectMarkdownTables`, the same rule the export uses, so only what the export turns into a table is shown as one.
 *
 * Block widgets that replace line breaks must come from a StateField (CodeMirror refuses them from view plugins).
 */
import { type EditorState, type Extension, type Range, StateField, type Transaction } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView, WidgetType } from "@codemirror/view";
import { collectMarkdownTables, type MarkdownTableTarget, type TableAlignment } from "../../../renderer/markdown-table-commands";
import { parseSpecialSyntax, rewrite } from "../../special-syntax/shared/special-syntax";
import { inlineSourceOfCell, parseMarkdownInlines, type MarkdownInline } from "../../../renderer/markdown-inline";

export interface TableRange {
  readonly from: number;
  readonly to: number;
  readonly table: MarkdownTableTarget;
}

/** Tables of the document with their CodeMirror ranges (the document text uses "\n", as CodeMirror keeps it). */
export function findTables(text: string): readonly TableRange[] {
  if (!text.includes("|")) return [];
  return collectMarkdownTables(text).map((table) => ({ from: table.start, to: table.end, table }));
}

function touched(state: EditorState, range: TableRange): boolean {
  return state.selection.ranges.some((selection) => selection.from <= range.to && selection.to >= range.from);
}

const MARK_CLASSES = { strike: "cm-md-strike", underline: "cm-md-underline", highlight: "cm-md-highlight" } as const;

/** A cell with its marks: they are put aside while the ordinary notation is read, as the export does. */
function appendCell(parent: HTMLElement, value: string): void {
  const aside: HTMLElement[] = [];
  const spans = /[\uE000-\uF8FF]/u.test(value) ? [] : parseSpecialSyntax(value).filter((span) => span.kind === "mark");
  const source = rewrite(value, spans, (span) => {
    if (span.kind !== "mark") return "";
    const element = document.createElement("span");
    element.className = MARK_CLASSES[span.mark];
    appendCell(element, value.slice(span.bodyFrom, span.bodyTo));
    aside.push(element);
    return String.fromCharCode(0xe000 + aside.length - 1);
  });
  appendInlines(parent, parseMarkdownInlines(source), aside);
}

function appendInlines(parent: HTMLElement, nodes: readonly MarkdownInline[], aside: readonly HTMLElement[]): void {
  for (const node of nodes) {
    if (node.kind === "text") {
      for (const part of node.text.split(/([\uE000-\uF8FF])/u)) if (part !== "") parent.append(aside[part.charCodeAt(0) - 0xe000] ?? document.createTextNode(part));
    }
    else if (node.kind === "code") { const code = document.createElement("code"); code.textContent = node.text; parent.append(code); }
    else if (node.kind === "strong" || node.kind === "emphasis") {
      const element = document.createElement(node.kind === "strong" ? "strong" : "em");
      appendInlines(element, node.children, aside);
      parent.append(element);
    } else if (node.kind === "link" || node.kind === "internal-link") {
      const element = document.createElement("span");
      element.className = "cm-md-link";
      appendInlines(element, node.label, aside);
      parent.append(element);
    } else if (node.kind === "local-media") {
      const element = document.createElement("span");
      element.className = "cm-md-image";
      element.textContent = `🖼 ${node.alt}`;
      parent.append(element);
    } else {
      // A quotation marker inside a cell: the quotation itself is shown when the table is opened as text.
      parent.append(document.createTextNode("〔引用〕"));
    }
  }
}

const ALIGN: Readonly<Record<TableAlignment, string>> = { left: "left", center: "center", right: "right", none: "" };

export class TableWidget extends WidgetType {
  public constructor(private readonly source: string, private readonly range: TableRange) { super(); }

  public override eq(other: TableWidget): boolean { return other.source === this.source && other.range.from === this.range.from; }

  public toDOM(view: EditorView): HTMLElement {
    const { table } = this.range;
    const wrap = document.createElement("div");
    wrap.className = "cm-md-table-wrap";
    wrap.title = "表（クリックしたセルで Markdown の表として編集できます）";
    const element = document.createElement("table");
    element.className = "cm-md-table";
    const cellAt = (rowKind: "header" | "body", rowIndex: number, columnIndex: number) =>
      table.cells.find((cell) => cell.rowKind === rowKind && cell.rowIndex === rowIndex && cell.columnIndex === columnIndex);
    const row = (values: readonly string[], rowKind: "header" | "body", rowIndex: number): HTMLTableRowElement => {
      const tr = document.createElement("tr");
      values.forEach((value, columnIndex) => {
        const cell = document.createElement(rowKind === "header" ? "th" : "td");
        const align = ALIGN[table.alignments[columnIndex] ?? "none"];
        if (align.length > 0) cell.style.textAlign = align;
        appendCell(cell, inlineSourceOfCell(value));
        const target = cellAt(rowKind, rowIndex, columnIndex);
        if (target !== undefined) cell.dataset.cellPos = String(target.start);
        tr.append(cell);
      });
      return tr;
    };
    const head = document.createElement("thead");
    head.append(row(table.header, "header", 0));
    const body = document.createElement("tbody");
    table.rows.forEach((values, rowIndex) => body.append(row(values, "body", rowIndex)));
    element.append(head, body);
    wrap.append(element);
    // Line up with the body text around it (the heading indent is a per-line style the widget does not get).
    requestAnimationFrame(() => {
      const neighbour = wrap.previousElementSibling ?? wrap.nextElementSibling;
      if (neighbour instanceof HTMLElement && neighbour.classList.contains("cm-line")) wrap.style.marginInlineStart = getComputedStyle(neighbour).paddingInlineStart;
    });
    wrap.addEventListener("mousedown", (event) => {
      // The right button too: the menu's row and column commands work on the table at the caret.
      if (event.button !== 0 && event.button !== 2) return;
      event.preventDefault();
      const cell = event.target instanceof Element ? event.target.closest<HTMLElement>("[data-cell-pos]") : null;
      const pos = cell === null ? this.range.from : Number(cell.dataset.cellPos);
      view.dispatch({ selection: { anchor: Math.min(Math.max(pos, 0), view.state.doc.length) }, scrollIntoView: true });
      view.focus();
    });
    return wrap;
  }

  public override ignoreEvent(): boolean { return true; }
}

interface TablePreviewValue {
  readonly tables: readonly TableRange[];
  /** Index of each table that is opened as text (touched by the selection), as a key to skip needless rebuilds. */
  readonly openKey: string;
  readonly decorations: DecorationSet;
}

function build(state: EditorState, tables: readonly TableRange[]): TablePreviewValue {
  const ranges: Range<Decoration>[] = [];
  const open: number[] = [];
  tables.forEach((range, index) => {
    if (touched(state, range)) {
      open.push(index);
      // While it is opened as text, every row gets a quiet background so it is clear the cursor is in a table.
      const first = state.doc.lineAt(range.from).number;
      const last = state.doc.lineAt(range.to).number;
      for (let line = first; line <= last; line += 1) ranges.push(Decoration.line({ class: "cm-md-table-source" }).range(state.doc.line(line).from));
      return;
    }
    const source = state.doc.sliceString(range.from, range.to);
    ranges.push(Decoration.replace({ widget: new TableWidget(source, range), block: true }).range(range.from, range.to));
  });
  return { tables, openKey: open.join(","), decorations: Decoration.set(ranges, true) };
}

function openKeyOf(state: EditorState, tables: readonly TableRange[]): string {
  const open: number[] = [];
  tables.forEach((range, index) => { if (touched(state, range)) open.push(index); });
  return open.join(",");
}

export const tablePreviewField = StateField.define<TablePreviewValue>({
  create: (state) => build(state, findTables(state.doc.toString())),
  update(value, transaction: Transaction) {
    if (transaction.docChanged) {
      if (needsScan(value, transaction)) return build(transaction.state, findTables(transaction.state.doc.toString()));
      // Tables elsewhere only moved: map their ranges instead of scanning the whole manuscript again (EDT-11 typing latency).
      if (value.tables.length === 0) return value;
      return build(transaction.state, value.tables.map((range) => mapRange(range, transaction)));
    }
    if (transaction.selection !== undefined && value.tables.length > 0 && openKeyOf(transaction.state, value.tables) !== value.openKey) {
      return build(transaction.state, value.tables);
    }
    return value;
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.decorations)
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
    // The lines around the change too: a new divider row turns the line above it into a table header.
    for (let line = Math.max(1, first - 1); line <= Math.min(doc.lines, last + 1) && !scan; line += 1) if (doc.line(line).text.includes("|")) scan = true;
  });
  return scan;
}

function mapRange(range: TableRange, transaction: Transaction): TableRange {
  const delta = transaction.changes.mapPos(range.from, 1) - range.from;
  if (delta === 0) return range;
  const table = range.table;
  return {
    from: range.from + delta,
    to: range.to + delta,
    table: { ...table, start: table.start + delta, end: table.end + delta, cells: table.cells.map((cell) => ({ ...cell, start: cell.start + delta, end: cell.end + delta })) }
  };
}

/** For tests: the table decorations for a state. */
export function tableDecorationsForTest(state: EditorState): DecorationSet {
  return build(state, findTables(state.doc.toString())).decorations;
}

export function tablePreview(): Extension {
  return tablePreviewField;
}
