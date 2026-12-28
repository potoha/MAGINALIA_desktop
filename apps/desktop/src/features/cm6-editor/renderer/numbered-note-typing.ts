/**
 * Typing the `]` of a new `[^1]` prepares its empty body before the next heading (#174). The caret stays in the
 * sentence, and the added line is its own undo step, so one undo removes it and leaves what was typed.
 */
import { isolateHistory } from "@codemirror/commands";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { planTypedNoteBody } from "../../special-syntax/shared/numbered-notes";

export function numberedNoteTyping(): Extension {
  return EditorView.updateListener.of((update) => {
    if (!update.docChanged || update.view.composing) return;
    if (!update.transactions.some((transaction) => transaction.docChanged && transaction.isUserEvent("input.type"))) return;
    const { main } = update.state.selection;
    if (!main.empty || update.state.doc.sliceString(main.head - 1, main.head) !== "]") return;
    const expected = update.state.doc;
    // After every listener has seen the typed text; nothing is added if the document moved on meanwhile.
    queueMicrotask(() => {
      if (!update.view.dom.isConnected || update.view.state.doc !== expected) return;
      const edit = planTypedNoteBody(expected.toString(), main.head);
      if (edit === null) return;
      update.view.dispatch({
        changes: { from: edit.range.start, to: edit.range.end, insert: edit.replacement },
        // The caret may stand exactly where the body is inserted (end of the section): keep it before the insertion.
        selection: { anchor: main.head },
        annotations: isolateHistory.of("full"),
        userEvent: "input.maginalia"
      });
    });
  });
}
