/**
 * Moving a part of the manuscript by its outline (2026-12-26): a handle in the margin of the hovered section, list
 * item or paragraph. A press selects it with everything under it; dragging moves it. The palette commands
 * 「このまとまりを…」 do the same from the caret.
 */
import { isolateHistory } from "@codemirror/commands";
import { EditorSelection, type EditorState, type Extension, type Text } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";
import { dropPlaces, moveUnit, moveUnitBy, outlineUnits, unitAt, type DropPlace, type MoveResult, type OutlineUnit } from "../../chapter-outline/shared/outline-units";

const DRAG_START_PX = 4;
const SCROLL_EDGE_PX = 32;

const cache = new WeakMap<Text, { lines: string[]; units: OutlineUnit[] }>();
function outlineOf(state: EditorState): { lines: string[]; units: OutlineUnit[] } {
  let found = cache.get(state.doc);
  if (found === undefined) {
    const lines = state.doc.toString().split("\n");
    found = { lines, units: outlineUnits(lines) };
    cache.set(state.doc, found);
  }
  return found;
}

function rangeOf(doc: Text, start: number, end: number): { from: number; to: number } {
  return { from: doc.line(start + 1).from, to: doc.line(end).to };
}

function selectUnit(view: EditorView, unit: { readonly start: number; readonly end: number }): void {
  const { from, to } = rangeOf(view.state.doc, unit.start, unit.end);
  view.dispatch({ selection: EditorSelection.range(from, to), userEvent: "select" });
}

/** One undo step. The event is under `input.maginalia.table`, so that a table inside the part moves with it. */
function applyMove(view: EditorView, moved: MoveResult): void {
  const before = view.state.doc.toString();
  const after = moved.lines.join("\n");
  let from = 0;
  while (from < before.length && from < after.length && before[from] === after[from]) from += 1;
  let tail = 0;
  while (tail < before.length - from && tail < after.length - from && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1;
  view.dispatch({
    changes: { from, to: before.length - tail, insert: after.slice(from, after.length - tail) },
    annotations: isolateHistory.of("full"),
    userEvent: "input.maginalia.table.outline"
  });
  const { from: start, to } = rangeOf(view.state.doc, moved.start, moved.end);
  view.dispatch({ selection: EditorSelection.range(start, to), scrollIntoView: true, userEvent: "select" });
}

function unitAtCaret(view: EditorView): OutlineUnit | null {
  const { from } = view.state.selection.main;
  return unitAt(outlineOf(view.state).units, view.state.doc.lineAt(from).number - 1);
}

export function selectOutlineUnit(view: EditorView): boolean {
  if (view.composing) return false;
  const unit = unitAtCaret(view);
  if (unit === null) return false;
  selectUnit(view, unit);
  view.focus();
  return true;
}

export function moveOutlineUnit(view: EditorView, step: -1 | 1): boolean {
  if (view.composing) return false;
  const unit = unitAtCaret(view);
  if (unit === null || view.state.readOnly) return false;
  const { lines, units } = outlineOf(view.state);
  const moved = moveUnitBy(lines, units, unit, step);
  if (moved === null) return false;
  const caret = view.state.selection.main.from - view.state.doc.line(unit.start + 1).from;
  applyMove(view, moved);
  const { from, to } = rangeOf(view.state.doc, moved.start, moved.end);
  view.dispatch({ selection: { anchor: Math.min(to, from + caret) }, scrollIntoView: true, userEvent: "select" });
  view.focus();
  return true;
}

const KIND_LABEL = { section: "この見出しの節", item: "この項目", block: "この段落" } as const;

class OutlineDrag {
  private readonly handle: HTMLButtonElement;
  private readonly dropLine: HTMLElement;
  private unit: OutlineUnit | null = null;
  private cancelDrag: (() => void) | null = null;

  public constructor(private readonly view: EditorView) {
    const doc = view.dom.ownerDocument;
    this.handle = doc.createElement("button");
    this.handle.type = "button";
    this.handle.className = "cm-mg-outline-handle";
    this.handle.tabIndex = -1;
    this.handle.textContent = "⠿";
    this.handle.hidden = true;
    this.dropLine = doc.createElement("div");
    this.dropLine.className = "cm-mg-outline-drop";
    this.dropLine.hidden = true;
    view.scrollDOM.append(this.handle, this.dropLine);
    view.scrollDOM.addEventListener("mousemove", this.onMove);
    view.scrollDOM.addEventListener("mouseleave", this.hide);
    this.handle.addEventListener("mousedown", (event) => event.preventDefault());
    this.handle.addEventListener("pointerdown", this.onPress);
  }

  /** Pure CodeMirror vertical coordinates of a line (no forced DOM style read). */
  private lineY(line: number): { top: number; bottom: number } {
    const { view } = this;
    const from = view.state.doc.line(line + 1).from;
    const block = view.lineBlockAt(from);
    const top = view.documentTop + block.top * view.scaleY;
    return { top, bottom: top + block.height * view.scaleY };
  }

  /** The screen position of a line: its top, bottom and where its text starts. */
  private lineBox(line: number): { top: number; bottom: number; left: number } {
    const { view } = this;
    const from = view.state.doc.line(line + 1).from;
    const { top, bottom } = this.lineY(line);
    const content = view.contentDOM.getBoundingClientRect();
    let left = content.left + parseFloat(getComputedStyle(view.contentDOM).paddingLeft || "0");
    const { node } = view.domAtPos(from);
    const element = (node instanceof HTMLElement ? node : node.parentElement)?.closest<HTMLElement>(".cm-line");
    if (element !== null && element !== undefined && view.contentDOM.contains(element)) left = element.getBoundingClientRect().left + parseFloat(getComputedStyle(element).paddingLeft || "0");
    return { top, bottom, left };
  }

  private put(element: HTMLElement, left: number, top: number): void {
    const origin = this.view.scrollDOM.getBoundingClientRect();
    element.style.left = `${Math.max(0, left - origin.left + this.view.scrollDOM.scrollLeft)}px`;
    element.style.top = `${top - origin.top + this.view.scrollDOM.scrollTop}px`;
    element.hidden = false;
  }

  private readonly onMove = (event: MouseEvent): void => {
    if (this.cancelDrag !== null || event.buttons !== 0 || event.target === this.handle) return;
    if (this.view.state.readOnly) return;
    if (this.view.composing) { this.hide(); return; }
    const block = this.view.lineBlockAtHeight((event.clientY - this.view.documentTop) / this.view.scaleY);
    const line = this.view.state.doc.lineAt(block.from).number - 1;
    const unit = unitAt(outlineOf(this.view.state).units, line);
    if (unit === null) { this.hide(); return; }
    this.unit = unit;
    const box = this.lineBox(unit.start);
    this.put(this.handle, box.left - 20, box.top + 2);
    const label = `${KIND_LABEL[unit.kind]}（クリックで下の階層ごと選ぶ、ドラッグで移す）`;
    this.handle.title = label;
    this.handle.setAttribute("aria-label", label);
  };

  private readonly hide = (): void => {
    if (this.cancelDrag !== null) return;
    this.unit = null;
    this.handle.hidden = true;
  };

  private readonly onPress = (event: PointerEvent): void => {
    const unit = this.unit;
    if (event.button !== 0 || unit === null || this.view.composing) return;
    event.preventDefault();
    const { lines, units } = outlineOf(this.view.state);
    const doc = this.view.state.doc;
    selectUnit(this.view, unit);
    const places = dropPlaces(lines, units, unit);
    const startY = event.clientY;
    let y = startY;
    let place: DropPlace | null = null;
    let dragging = false;
    let frame = 0;
    const show = (): void => {
      let best: { place: DropPlace; line: number; below: boolean; top: number } | null = null;
      for (const candidate of places) {
        const below = candidate.behind === true || candidate.line >= doc.lines;
        const targetLine = below ? Math.min(candidate.line, doc.lines) - 1 : candidate.line;
        const at = this.lineY(targetLine);
        const top = below ? at.bottom : at.top;
        if (best === null || Math.abs(top - y) < Math.abs(best.top - y)) best = { place: candidate, line: targetLine, below, top };
      }
      // Near where it already is, it stays.
      const own = this.lineY(unit.start).top;
      const end = this.lineY(unit.end - 1).bottom;
      if (best === null || (y >= own && y <= end)) { place = null; this.dropLine.hidden = true; return; }
      const box = this.lineBox(best.line);
      place = best.place;
      this.put(this.dropLine, box.left, (best.below ? box.bottom : box.top) - 1);
      this.dropLine.style.width = `${Math.max(80, this.view.contentDOM.getBoundingClientRect().right - box.left - 24)}px`;
    };
    // Holding the pointer near the top or bottom edge scrolls, so a part can be carried further than the window.
    const scroll = (): void => {
      const box = this.view.scrollDOM.getBoundingClientRect();
      const step = y < box.top + SCROLL_EDGE_PX ? -12 : y > box.bottom - SCROLL_EDGE_PX ? 12 : 0;
      if (step !== 0 && dragging) { this.view.scrollDOM.scrollTop += step; show(); }
      frame = requestAnimationFrame(scroll);
    };
    const move = (current: PointerEvent): void => {
      y = current.clientY;
      if (!dragging && Math.abs(y - startY) < DRAG_START_PX) return;
      dragging = true;
      this.view.dom.classList.add("cm-mg-outline-dragging");
      show();
    };
    const finish = (commit: boolean): void => {
      cancelAnimationFrame(frame);
      this.handle.removeEventListener("pointermove", move);
      this.handle.removeEventListener("pointerup", up);
      this.handle.removeEventListener("pointercancel", cancel);
      this.view.dom.ownerDocument.removeEventListener("keydown", key, true);
      this.view.dom.classList.remove("cm-mg-outline-dragging");
      this.dropLine.hidden = true;
      this.cancelDrag = null;
      this.view.focus();
      if (!commit || !dragging || place === null || this.view.state.doc !== doc) return;
      const moved = moveUnit(lines, unit, place);
      if (moved !== null) applyMove(this.view, moved);
      this.hide();
    };
    const up = (): void => finish(true);
    const cancel = (): void => finish(false);
    const key = (current: KeyboardEvent): void => {
      if (current.key !== "Escape") return;
      current.preventDefault();
      current.stopPropagation();
      cancel();
    };
    this.cancelDrag = cancel;
    this.handle.setPointerCapture(event.pointerId);
    this.handle.addEventListener("pointermove", move);
    this.handle.addEventListener("pointerup", up);
    this.handle.addEventListener("pointercancel", cancel);
    this.view.dom.ownerDocument.addEventListener("keydown", key, true);
    frame = requestAnimationFrame(scroll);
  };

  public update(update: ViewUpdate): void {
    if (!update.docChanged) return;
    this.cancelDrag?.();
    this.hide();
  }

  public destroy(): void {
    this.cancelDrag?.();
    this.view.scrollDOM.removeEventListener("mousemove", this.onMove);
    this.view.scrollDOM.removeEventListener("mouseleave", this.hide);
    this.handle.remove();
    this.dropLine.remove();
  }
}

const plugin = ViewPlugin.fromClass(OutlineDrag);
export const outlineDrag = (): Extension => plugin;
