import { insertBracket } from "@codemirror/autocomplete";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import { type EditorView, keymap } from "@codemirror/view";
import { describe, expect, it } from "vitest";
import { ASCII_PAIRS, JAPANESE_PAIRS } from "../shared/japanese-pairs";
import { japanesePairs, simulateCommittedComposition } from "./japanese-pairs-extension";

/** The parts of a view that the pairing code uses, without a DOM. */
function fakeView(composing = false) {
  const view = {
    composing,
    compositionStarted: composing,
    state: EditorState.create({ extensions: [japanesePairs()] }),
    dispatch(spec: TransactionSpec) { view.state = view.state.update(spec).state; }
  };
  return view;
}
type FakeView = ReturnType<typeof fakeView>;
const press = (view: FakeView, key: string): boolean => view.state.facet(keymap).flat()
  .filter((binding) => binding.key === key).some((binding) => binding.run!(view as unknown as EditorView));
const commit = (view: FakeView, text: string): void => simulateCommittedComposition(view as unknown as EditorView, text);
const shown = (view: FakeView): string => {
  const head = view.state.selection.main.head;
  return `${view.state.sliceDoc(0, head)}|${view.state.sliceDoc(head)}`;
};

describe("bracket completion (EDT-05)", () => {
  it("completes the listed ASCII brackets", () => {
    expect([...ASCII_PAIRS]).toEqual(["(", "[", "{", "\""]);
    for (const open of ASCII_PAIRS) {
      const state = EditorState.create({ extensions: EditorState.languageData.of(() => [{ closeBrackets: { brackets: [...ASCII_PAIRS] } }]) });
      const made = insertBracket(state, open);
      expect(made?.state.doc.toString(), open).toHaveLength(2);
    }
  });

  it("completes every listed Japanese opener after the commit, and Backspace removes the empty pair", () => {
    expect(Object.keys(JAPANESE_PAIRS).join("")).toBe("「『（【〈《〔［｛“‘");
    for (const [open, close] of Object.entries(JAPANESE_PAIRS)) {
      const view = fakeView();
      commit(view, open);
      expect(shown(view), open).toBe(`${open}|${close}`);
      expect(press(view, "Backspace"), open).toBe(true);
      expect(view.state.doc.toString(), open).toBe("");
    }
  });

  it("steps over the inserted closer with Enter instead of breaking the line", () => {
    const view = fakeView();
    commit(view, "「愛う");
    expect(press(view, "Enter")).toBe(true);
    expect(shown(view)).toBe("「愛う」|");
  });

  it("does not double a closer typed with the input method", () => {
    const view = fakeView();
    commit(view, "「");
    commit(view, "」");
    expect(view.state.doc.toString()).toBe("「」");
  });

  it("changes nothing while a composition is active", () => {
    const view = fakeView(true);
    commit(view, "「");
    expect(view.state.doc.toString()).toBe("「");
    expect(press(view, "Enter")).toBe(false);
    expect(press(view, "Backspace")).toBe(false);
  });
});
