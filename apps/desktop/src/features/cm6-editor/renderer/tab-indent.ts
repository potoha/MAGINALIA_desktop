/**
 * Tab and Shift+Tab in the editor (#72). A list item moves one level (by the width of its own marker, so that
 * "1. " nests as well as "- "); selected lines are indented together; anywhere else Tab inserts spaces at the caret.
 *
 * CodeMirror never runs these during an IME composition. The keyboard way out of the editor is CodeMirror's own:
 * Escape, then Tab within two seconds, moves the focus.
 */
import { EditorSelection, type ChangeSpec, type EditorState, type Line, type StateCommand } from "@codemirror/state";
import type { KeyBinding } from "@codemirror/view";

const UNIT = 2;
const LIST_ITEM = /^[ \t]*((?:[-*+]|\d{1,9}[.)])[ \t]+)/u;

function listMarkerWidth(line: Line): number | null {
  return LIST_ITEM.exec(line.text)?.[1]?.length ?? null;
}

function selectedLines(state: EditorState): Line[] {
  const lines = new Map<number, Line>();
  for (const range of state.selection.ranges) {
    const last = state.doc.lineAt(range.to);
    for (let number = state.doc.lineAt(range.from).number; number <= last.number; number += 1) {
      const line = state.doc.line(number);
      // A selection that ends at the start of a line does not include that line.
      if (!range.empty && line.from === range.to && line.from > range.from) continue;
      lines.set(number, line);
    }
  }
  return [...lines.values()];
}

export const indentWithTabKey: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) return false;
  const main = state.selection.main;
  if (main.empty && listMarkerWidth(state.doc.lineAt(main.head)) === null) {
    dispatch(state.update(state.replaceSelection(" ".repeat(UNIT)), { scrollIntoView: true, userEvent: "input.indent" }));
    return true;
  }
  const changes = state.changes(selectedLines(state)
    .filter((line) => line.text.trim().length > 0)
    .map((line): ChangeSpec => ({ from: line.from, insert: " ".repeat(listMarkerWidth(line) ?? UNIT) })));
  const selection = EditorSelection.create(
    state.selection.ranges.map((range) => EditorSelection.range(changes.mapPos(range.anchor, 1), changes.mapPos(range.head, 1))),
    state.selection.mainIndex
  );
  dispatch(state.update({ changes, selection, scrollIntoView: true, userEvent: "input.indent" }));
  return true;
};

export const outdentWithTabKey: StateCommand = ({ state, dispatch }) => {
  if (state.readOnly) return false;
  const changes: ChangeSpec[] = [];
  for (const line of selectedLines(state)) {
    const leading = /^(?:\t| *)/u.exec(line.text)![0];
    const length = leading === "\t" ? 1 : Math.min(leading.length, listMarkerWidth(line) ?? UNIT);
    if (length > 0) changes.push({ from: line.from, to: line.from + length });
  }
  // Always handled, so that Shift+Tab on an unindented line does not throw the focus out of the manuscript.
  if (changes.length > 0) dispatch(state.update({ changes, scrollIntoView: true, userEvent: "delete.dedent" }));
  return true;
};

export const tabIndentKeymap: readonly KeyBinding[] = [{ key: "Tab", run: indentWithTabKey, shift: outdentWithTabKey }];
