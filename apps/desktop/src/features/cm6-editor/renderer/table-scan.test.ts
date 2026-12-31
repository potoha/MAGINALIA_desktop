import { EditorState } from "@codemirror/state";
import { describe, expect, it, vi } from "vitest";
import { findTables } from "./table-layout";
import { tablePreview, tablePreviewField } from "./table-preview";

vi.mock("./table-layout", async (importActual) => {
  const actual = await importActual<typeof import("./table-layout")>();
  return { ...actual, findTables: vi.fn(actual.findTables) };
});

describe("typing away from a table (EDT-13)", () => {
  it.each([["no table at all", "本文\n\n段落"], ["a table elsewhere", "| a |\n|---|\n| 1 |\n\n本文\n\n段落"]])("does not scan the whole manuscript again with %s", (_name, doc) => {
    let state = EditorState.create({ doc, extensions: [tablePreview()] });
    state.field(tablePreviewField);
    vi.mocked(findTables).mockClear();
    state = state.update({ changes: { from: state.doc.length, insert: "あ" }, userEvent: "input.type" }).state;
    state.field(tablePreviewField);
    expect(findTables).not.toHaveBeenCalled();
  });
});
