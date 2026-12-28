/** The window under the 表 button: choose the size on squares or in numbers (NTB-05). It only calls back; core makes the table. */
import { GRID_SIZE, moveOnGrid, readTableSize, type TableSize } from "./table-size";
import { el } from "./ui";

export function openTableWindow(doc: Document, host: HTMLElement, anchor: HTMLElement, insert: (size: TableSize) => void, cancelled: () => void): () => void {
  const box = el(doc, "div", "exo-natural-table-window");
  box.setAttribute("role", "dialog");
  box.setAttribute("aria-label", "表の挿入");
  const field = (label: string): HTMLInputElement => {
    const input = el(doc, "input");
    input.type = "text";
    input.inputMode = "numeric";
    input.value = "3";
    input.setAttribute("aria-label", label);
    return input;
  };
  const columns = field("列の数");
  const rows = field("行の数（見出しの行を含む）");
  const numbers = el(doc, "div", "exo-natural-table-numbers");
  numbers.append(el(doc, "span", undefined, "列"), columns, el(doc, "span", undefined, "× 行"), rows);
  const grid = el(doc, "div", "exo-natural-table-grid");
  grid.tabIndex = 0;
  grid.setAttribute("role", "slider");
  grid.setAttribute("aria-label", "表の大きさ（矢印キーで選び、Enter で入れる）");
  const squares = Array.from({ length: GRID_SIZE * GRID_SIZE }, (_, index) => {
    const square = el(doc, "span", "exo-natural-table-square");
    square.dataset.columns = String(index % GRID_SIZE + 1);
    // A table has a heading and at least one row.
    square.dataset.rows = String(Math.max(2, Math.floor(index / GRID_SIZE) + 1));
    return square;
  });
  grid.append(...squares);
  const reason = el(doc, "p", "exo-natural-table-reason");
  reason.setAttribute("role", "alert");
  const ok = el(doc, "button", "exo-natural-table-insert", "挿入");
  ok.type = "button";
  box.append(numbers, grid, reason, ok);

  let size: TableSize = { columns: 3, rows: 3 };
  function draw(): void {
    const read = readTableSize(columns.value, rows.value);
    const valid = typeof read !== "string";
    if (valid) size = read;
    ok.disabled = !valid;
    reason.textContent = valid ? "" : read;
    grid.setAttribute("aria-valuetext", valid ? `${size.columns} 列 ${size.rows} 行` : "");
    squares.forEach((square, index) => square.toggleAttribute("data-on", valid && index % GRID_SIZE < size.columns && Math.floor(index / GRID_SIZE) < size.rows));
  }
  function choose(next: TableSize): void {
    columns.value = String(next.columns);
    rows.value = String(next.rows);
    draw();
  }
  function close(): void {
    box.remove();
    doc.removeEventListener("pointerdown", outside, true);
  }
  const outside = (event: Event): void => { const path = event.composedPath(); if (!path.includes(box) && !path.includes(anchor)) close(); };
  const finish = (): void => { if (ok.disabled) return; close(); insert(size); };
  const sizeOf = (target: EventTarget | null): TableSize | null => {
    const square = (target as HTMLElement | null)?.dataset;
    return square?.columns === undefined ? null : { columns: Number(square.columns), rows: Number(square.rows) };
  };
  grid.addEventListener("pointerover", (event) => { const next = sizeOf(event.target); if (next !== null) choose(next); });
  grid.addEventListener("click", (event) => { const next = sizeOf(event.target); if (next !== null) { choose(next); finish(); } });
  for (const input of [columns, rows]) {
    input.addEventListener("input", draw);
    // What is typed takes the place of the number that stands there.
    input.addEventListener("focus", () => input.select());
  }
  ok.addEventListener("click", finish);
  box.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); close(); cancelled(); return; }
    if (event.key === "Enter") { event.preventDefault(); finish(); return; }
    if (event.key === "Tab") {
      const stops = [columns, rows, grid, ...(ok.disabled ? [] : [ok])];
      event.preventDefault();
      stops[(stops.indexOf(doc.activeElement as HTMLInputElement) + (event.shiftKey ? stops.length - 1 : 1)) % stops.length]!.focus();
      return;
    }
    if (doc.activeElement !== grid) return;
    const next = moveOnGrid(size, event.key);
    if (next !== null) { event.preventDefault(); choose(next); }
  });
  draw();
  host.append(box);
  const at = anchor.getBoundingClientRect();
  box.style.left = `${Math.max(8, Math.min(at.left, doc.defaultView!.innerWidth - box.offsetWidth - 8))}px`;
  box.style.top = `${at.bottom + 4}px`;
  doc.addEventListener("pointerdown", outside, true);
  grid.focus();
  return close;
}
