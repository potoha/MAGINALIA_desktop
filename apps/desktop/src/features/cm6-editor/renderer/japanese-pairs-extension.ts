/**
 * IME-safe bracket completion for Japanese pairs (0.2.5). Nothing is changed while a composition is active:
 * the decision runs after `compositionend`, on the committed text, in a separate transaction. Auto-inserted
 * closers are tracked so Enter can step over them (the "Enter escape" of plan/19) and Backspace on an empty
 * pair removes both characters.
 */
import { type Extension, StateEffect, StateField, RangeSet, RangeValue, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { decideCommitPair, JAPANESE_PAIRS } from "../shared/japanese-pairs";

class CloserMarker extends RangeValue {}
const closerMarker = new CloserMarker();

const addCloser = StateEffect.define<number>({ map: (value, mapping) => mapping.mapPos(value, 1) });
const removeCloser = StateEffect.define<number>({ map: (value, mapping) => mapping.mapPos(value, 1) });

export const autoClosers = StateField.define<RangeSet<CloserMarker>>({
  create: () => RangeSet.empty,
  update(value, transaction) {
    let next = value.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (effect.is(addCloser)) next = next.update({ add: [closerMarker.range(effect.value, effect.value + 1)] });
      if (effect.is(removeCloser)) next = next.update({ filter: (from) => from !== effect.value });
    }
    // A marker is valid only while it still covers exactly one closing character.
    if (transaction.docChanged) {
      next = next.update({
        filter: (from, to) => to === from + 1 && Object.values(JAPANESE_PAIRS).includes(transaction.state.doc.sliceString(from, to))
      });
    }
    return next;
  }
});

export function isAutoCloserAt(view: EditorView, pos: number): boolean {
  let found = false;
  view.state.field(autoClosers, false)?.between(pos, pos + 1, (from) => { if (from === pos) found = true; });
  return found;
}

function afterComposition(view: EditorView, startHead: number): void {
  if (view.composing || view.state.field(autoClosers, false) === undefined) return;
  const selection = view.state.selection.main;
  if (!selection.empty) return;
  const head = selection.head;
  if (head <= startHead) return;
  const committed = view.state.doc.sliceString(startHead, head);
  const next = view.state.doc.sliceString(head, head + 1);
  const action = decideCommitPair(committed, next, isAutoCloserAt(view, head));
  if (action.kind === "insert-closer") {
    view.dispatch({
      changes: { from: head, insert: action.closer },
      selection: { anchor: head },
      effects: addCloser.of(head),
      userEvent: "input.complete"
    });
  } else if (action.kind === "skip-closer") {
    view.dispatch({ changes: { from: head, to: head + 1 }, effects: removeCloser.of(head), userEvent: "input.complete" });
  }
}

const compositionTracker = EditorView.domEventHandlers({
  compositionstart(_event, view) {
    (view as EditorView & { mgCompositionStart?: number }).mgCompositionStart = view.state.selection.main.from;
    return false;
  },
  compositionend(_event, view) {
    const start = (view as EditorView & { mgCompositionStart?: number }).mgCompositionStart;
    if (start === undefined) return false;
    // Let CodeMirror apply the committed text first; never edit inside the composition itself.
    setTimeout(() => {
      if (view.state.field(autoClosers, false) === undefined) return;
      afterComposition(view, start);
    }, 0);
    return false;
  }
});

const pairKeys = Prec.high(keymap.of([
  {
    key: "Enter",
    run(view) {
      if (view.composing || view.compositionStarted) return false;
      const selection = view.state.selection.main;
      if (!selection.empty || !isAutoCloserAt(view, selection.head)) return false;
      view.dispatch({ selection: { anchor: selection.head + 1 }, effects: removeCloser.of(selection.head), userEvent: "select" });
      return true;
    }
  },
  {
    key: "Backspace",
    run(view) {
      if (view.composing || view.compositionStarted) return false;
      const selection = view.state.selection.main;
      if (!selection.empty || selection.head === 0) return false;
      const before = view.state.doc.sliceString(selection.head - 1, selection.head);
      const after = view.state.doc.sliceString(selection.head, selection.head + 1);
      if (JAPANESE_PAIRS[before] !== after || !isAutoCloserAt(view, selection.head)) return false;
      view.dispatch({ changes: { from: selection.head - 1, to: selection.head + 1 }, userEvent: "delete.backward" });
      return true;
    }
  }
]));

/** Exposed for the Electron smoke: simulate a committed composition without an IME. */
export function simulateCommittedComposition(view: EditorView, text: string): void {
  const start = view.state.selection.main.from;
  view.dispatch({ changes: { from: start, to: view.state.selection.main.to, insert: text }, selection: { anchor: start + text.length }, userEvent: "input.type.compose" });
  afterComposition(view, start);
}

export function japanesePairs(): Extension {
  return [autoClosers, compositionTracker, pairKeys];
}
