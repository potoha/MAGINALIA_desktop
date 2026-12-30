/**
 * The mouse tools of a drawn table (EDT-18): handles that select or move a row or a column, and bars that add one.
 * They appear only while the pointer is over the table, in a layer of their own beside the text.
 */
import { EditorSelection } from "@codemirror/state";
import { type EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { moveTableColumn, moveTableRow } from "../../../renderer/markdown-table-commands";
import { addressOf, cellUnder, replaceTable, runOnTable } from "./table-editing";
import { cellOf, type CellRange, type TableRange } from "./table-layout";
import { drawnTables } from "./table-preview";

type Axis = "row" | "column";
interface Hover { readonly from: number; readonly row: number; readonly column: number }

const DRAG_START_PX = 4;

class TableTools {
  private readonly layer: HTMLElement;
  private readonly rowHandle: HTMLElement;
  private readonly columnHandle: HTMLElement;
  private readonly addRow: HTMLElement;
  private readonly addColumn: HTMLElement;
  private readonly dropLine: HTMLElement;
  private hover: Hover | null = null;
  private dragging = false;
  private cancelDrag: (() => void) | null = null;

  public constructor(private readonly view: EditorView) {
    const doc = view.dom.ownerDocument;
    const make = (name: string, label = ""): HTMLElement => {
      const element = doc.createElement(label === "" ? "div" : "button");
      element.className = `cm-md-table-tool ${name}`;
      if (label !== "") { element.setAttribute("type", "button"); element.setAttribute("aria-label", label); element.title = label; element.tabIndex = -1; }
      element.hidden = true;
      return element;
    };
    this.layer = doc.createElement("div");
    this.layer.className = "cm-md-table-tools";
    this.rowHandle = make("cm-md-table-row-handle", "行を選ぶ（ドラッグで移動、右クリックで操作）");
    this.columnHandle = make("cm-md-table-column-handle", "列を選ぶ（ドラッグで移動、右クリックで操作）");
    this.addRow = make("cm-md-table-add-row", "下に行を足す");
    this.addColumn = make("cm-md-table-add-column", "右に列を足す");
    this.dropLine = make("cm-md-table-drop");
    this.addRow.textContent = this.addColumn.textContent = "＋";
    this.layer.append(this.rowHandle, this.columnHandle, this.addRow, this.addColumn, this.dropLine);
    view.scrollDOM.append(this.layer);
    this.bindHandle(this.rowHandle, "row");
    this.bindHandle(this.columnHandle, "column");
    const add = (element: HTMLElement, operation: "addRowBelow" | "addColumnAfter"): void => {
      element.addEventListener("mousedown", (event) => event.preventDefault());
      element.addEventListener("click", () => {
        const range = this.range();
        const last = range?.rows.at(-1)?.at(-1);
        if (range === undefined || last === undefined) return;
        // The new row or column is filled from its start.
        const start = operation === "addRowBelow" ? range.rows.at(-1)![0]! : range.rows[0]!.at(-1)!;
        runOnTable(view, range, start, operation);
        view.focus();
      });
    };
    add(this.addRow, "addRowBelow");
    add(this.addColumn, "addColumnAfter");
    view.scrollDOM.addEventListener("mousemove", this.onMove);
    view.scrollDOM.addEventListener("mouseleave", this.hide);
  }

  private range(): TableRange | undefined {
    return this.hover === null ? undefined : drawnTables(this.view.state).find((item) => item.from === this.hover!.from);
  }

  private readonly onMove = (event: MouseEvent): void => {
    if (this.dragging || event.buttons !== 0) return;
    if (event.target instanceof Node && this.layer.contains(event.target)) return;
    const hit = this.view.state.readOnly ? null : cellUnder(this.view, event.target, event.clientX);
    if (hit === null) { if (this.hover !== null && !this.isNear(event)) this.hide(); return; }
    if (this.hover?.from === hit.range.from && this.hover.row === hit.cell.row && this.hover.column === hit.cell.column) return;
    this.hover = { from: hit.range.from, row: hit.cell.row, column: hit.cell.column };
    this.place();
  };

  /** The way from a cell to a tool beside the table leads over a little empty space. */
  private isNear(event: MouseEvent): boolean {
    return [this.rowHandle, this.columnHandle, this.addRow, this.addColumn].some((element) => {
      const box = element.getBoundingClientRect();
      return event.clientX > box.left - 8 && event.clientX < box.right + 8 && event.clientY > box.top - 8 && event.clientY < box.bottom + 8;
    });
  }

  private readonly hide = (): void => {
    if (this.dragging) return;
    this.hover = null;
    for (const element of this.layer.children) (element as HTMLElement).hidden = true;
  };

  /** The drawn cells of a table; rows far outside the window are not in the page. */
  private cells(range: TableRange): Map<string, DOMRect> {
    const boxes = new Map<string, DOMRect>();
    for (const row of range.rows) {
      const { node } = this.view.domAtPos(row[0]!.from);
      const line = (node instanceof HTMLElement ? node : node.parentElement)?.closest(".cm-md-table-row");
      if (line?.getAttribute("data-table-row") !== String(row[0]!.row)) continue;
      for (const cell of line.querySelectorAll<HTMLElement>(":scope > [data-table-column]")) boxes.set(`${row[0]!.row}:${cell.dataset.tableColumn}`, cell.getBoundingClientRect());
    }
    return boxes;
  }

  private put(element: HTMLElement, left: number, top: number, width: number, height: number): void {
    const origin = this.view.scrollDOM.getBoundingClientRect();
    element.style.left = `${left - origin.left + this.view.scrollDOM.scrollLeft}px`;
    element.style.top = `${top - origin.top + this.view.scrollDOM.scrollTop}px`;
    element.style.width = `${width}px`;
    element.style.height = `${height}px`;
    element.hidden = false;
  }

  private place(): void {
    const range = this.range();
    if (range === undefined || this.hover === null) { this.hide(); return; }
    const boxes = [...this.cells(range)];
    const here = boxes.find(([key]) => key === `${this.hover!.row}:${this.hover!.column}`)?.[1];
    if (here === undefined) { this.hide(); return; }
    const left = Math.min(...boxes.map(([, box]) => box.left));
    const right = Math.max(...boxes.map(([, box]) => box.right));
    const top = Math.min(...boxes.map(([, box]) => box.top));
    const bottom = Math.max(...boxes.map(([, box]) => box.bottom));
    this.put(this.rowHandle, left - 15, here.top, 13, here.height);
    this.put(this.columnHandle, here.left, top - 15, here.width, 13);
    this.put(this.addColumn, right + 3, top, 16, bottom - top);
    this.put(this.addRow, left, bottom + 3, right - left, 16);
  }

  private select(range: TableRange, axis: Axis, index: number): void {
    const cells = axis === "row" ? range.rows[index]! : range.rows.map((row) => row[index]!);
    const [first, last] = [cells[0]!, cells.at(-1)!];
    // The ends of the selection stand at the bars, so that empty cells and tables of one column are covered too.
    this.view.dispatch({ selection: EditorSelection.range(first.innerFrom, last.innerTo), userEvent: "select" });
    this.view.focus();
  }

  private bindHandle(element: HTMLElement, axis: Axis): void {
    element.addEventListener("mousedown", (event) => {
      event.preventDefault();
      const range = this.range();
      if (range !== undefined && this.hover !== null && event.button === 2) this.select(range, axis, this.hover[axis]);
    });
    element.addEventListener("pointerdown", (event) => {
      const range = this.range();
      if (event.button !== 0 || range === undefined || this.hover === null) return;
      const from = this.hover[axis];
      const cell = cellOf(range, this.hover.row, this.hover.column)!;
      const start = axis === "row" ? event.clientY : event.clientX;
      let to: number | null = null;
      element.setPointerCapture(event.pointerId);
      const move = (current: PointerEvent): void => {
        const at = axis === "row" ? current.clientY : current.clientX;
        if (!this.dragging && Math.abs(at - start) < DRAG_START_PX) return;
        // The heading row stays at the top.
        if (axis === "row" && from === 0) return;
        this.dragging = true;
        to = this.dropAt(range, axis, from, at);
      };
      const end = (current: PointerEvent | null): void => {
        element.removeEventListener("pointermove", move);
        element.removeEventListener("pointerup", end);
        element.removeEventListener("pointercancel", cancel);
        this.cancelDrag = null;
        this.dropLine.hidden = true;
        const dragged = this.dragging;
        this.dragging = false;
        if (current === null) return;
        if (!dragged) this.select(range, axis, from);
        else if (to !== null) this.move(range, cell, axis, from, to);
      };
      const cancel = (): void => end(null);
      this.cancelDrag = cancel;
      element.addEventListener("pointermove", move);
      element.addEventListener("pointerup", end);
      element.addEventListener("pointercancel", cancel);
    });
  }

  /** Shows the line where the row or column would go, and tells its new index (null = it stays). */
  private dropAt(range: TableRange, axis: Axis, from: number, at: number): number | null {
    const boxes = [...this.cells(range)].map(([key, box]) => ({ index: Number(key.split(":")[axis === "row" ? 0 : 1]), box })).filter(({ index }) => axis === "column" || index > 0);
    if (boxes.length === 0) return null;
    const near = boxes.reduce((best, item) => {
      const distance = ({ box }: typeof item): number => (axis === "row" ? Math.max(box.top - at, at - box.bottom) : Math.max(box.left - at, at - box.right));
      return distance(item) < distance(best) ? item : best;
    });
    const { index, box } = near;
    const after = axis === "row" ? at > box.top + box.height / 2 : at > box.left + box.width / 2;
    const gap = after ? index + 1 : index;
    const lineBoxes = boxes.map((item) => item.box);
    if (axis === "row") {
      const left = Math.min(...lineBoxes.map((item) => item.left));
      this.put(this.dropLine, left, (after ? box.bottom : box.top) - 1, Math.max(...lineBoxes.map((item) => item.right)) - left, 3);
    } else {
      const top = Math.min(...lineBoxes.map((item) => item.top));
      this.put(this.dropLine, (after ? box.right : box.left) - 1, top, 3, Math.max(...lineBoxes.map((item) => item.bottom)) - top);
    }
    const to = gap > from ? gap - 1 : gap;
    return to === from ? null : to;
  }

  private move(range: TableRange, cell: CellRange, axis: Axis, from: number, to: number): void {
    const next = axis === "row" ? moveTableRow(range.table, from - 1, to - 1) : moveTableColumn(range.table, from, to);
    if (next === null) return;
    replaceTable(this.view, range, next, addressOf({ ...cell, [axis]: to }));
    this.view.focus();
    this.hide();
  }

  public update(update: ViewUpdate): void {
    if (this.hover === null) return;
    if (update.docChanged) {
      this.cancelDrag?.();
      this.hover = { ...this.hover, from: update.changes.mapPos(this.hover.from, -1) };
    }
    // Moving the caret can widen a column (the marks of its cell appear), so it moves the ＋ too.
    if (update.docChanged || update.geometryChanged || update.selectionSet) this.view.requestMeasure({ key: this, read: () => undefined, write: () => this.place() });
  }

  public destroy(): void {
    this.cancelDrag?.();
    this.view.scrollDOM.removeEventListener("mousemove", this.onMove);
    this.view.scrollDOM.removeEventListener("mouseleave", this.hide);
    this.layer.remove();
  }
}

export const tableTools = (): ViewPlugin<TableTools> => plugin;
const plugin = ViewPlugin.fromClass(TableTools);
