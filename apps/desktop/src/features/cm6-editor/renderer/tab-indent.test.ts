import { EditorState, type StateCommand } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { indentWithTabKey, outdentWithTabKey } from "./tab-indent";

/** `|` marks the caret, or both ends of the selection. */
function run(command: StateCommand, marked: string, readOnly = false): { text: string; handled: boolean } {
  const anchor = marked.indexOf("|");
  const head = marked.lastIndexOf("|");
  let state = EditorState.create({
    doc: marked.replaceAll("|", ""),
    selection: { anchor, head: head === anchor ? anchor : head - 1 },
    extensions: EditorState.readOnly.of(readOnly)
  });
  const handled = command({ state, dispatch: (transaction) => { state = transaction.state; } });
  const text = state.doc.toString();
  const { from, to, empty } = state.selection.main;
  return { handled, text: empty ? `${text.slice(0, from)}|${text.slice(from)}` : `${text.slice(0, from)}|${text.slice(from, to)}|${text.slice(to)}` };
}

describe("Tab in the editor (EDT-12)", () => {
  it("inserts spaces at the caret in a paragraph", () => {
    expect(run(indentWithTabKey, "本文|の途中").text).toBe("本文  |の途中");
  });

  it("nests a list item by its marker width, wherever the caret is, and Shift+Tab reverses it", () => {
    expect(run(indentWithTabKey, "- 一\n- 二|").text).toBe("- 一\n  - 二|");
    expect(run(indentWithTabKey, "1. 一\n2. |二").text).toBe("1. 一\n   2. |二");
    expect(run(outdentWithTabKey, "1. 一\n   2. |二").text).toBe("1. 一\n2. |二");
  });

  it("indents the selected lines, skipping blank ones and a line only touched at its start", () => {
    expect(run(indentWithTabKey, "|- 一\n\n- 二\n|- 三").text).toBe("  |- 一\n\n  - 二\n|- 三");
  });

  it("Shift+Tab removes only leading spaces and keeps the focus on an unindented line", () => {
    expect(run(outdentWithTabKey, " 本文|").text).toBe("本文|");
    expect(run(outdentWithTabKey, "本文|")).toEqual({ handled: true, text: "本文|" });
  });

  it("leaves Tab to the browser when the editor is read-only", () => {
    expect(run(indentWithTabKey, "本文|", true)).toEqual({ handled: false, text: "本文|" });
  });
});
