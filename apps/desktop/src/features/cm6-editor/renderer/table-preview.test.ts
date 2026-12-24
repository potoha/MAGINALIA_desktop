import { describe, expect, it } from "vitest";
import { EditorSelection, EditorState } from "@codemirror/state";
import type { DecorationSet } from "@codemirror/view";
import { findTables, tableDecorationsForTest, tablePreviewField } from "./table-preview";

const TABLE = "| 年 | 出来事 |\n|---|:---:|\n| 1868 | **明治** |\n| 1912 | 大正 |";
const DOC = `本文\n\n${TABLE}\n\n末尾`;

function list(set: DecorationSet): Array<{ from: number; to: number; block: boolean; widget: boolean; className?: string }> {
  const out: Array<{ from: number; to: number; block: boolean; widget: boolean; className?: string }> = [];
  for (const cursor = set.iter(); cursor.value !== null; cursor.next()) {
    out.push({ from: cursor.from, to: cursor.to, block: cursor.value.spec.block === true, widget: cursor.value.spec.widget !== undefined, className: cursor.value.spec.class as string | undefined });
  }
  return out;
}
const at = (doc: string, cursor: number) => EditorState.create({ doc, selection: EditorSelection.cursor(cursor), extensions: [tablePreviewField] });

describe("CodeMirror table preview (EDT-13)", () => {
  it("replaces a table with one block widget while the cursor is elsewhere", () => {
    const found = list(tableDecorationsForTest(at(DOC, DOC.length)));
    const start = DOC.indexOf("| 年");
    expect(found).toEqual([{ from: start, to: start + TABLE.length, block: true, widget: true, className: undefined }]);
  });

  it("opens the table as text (no widget) when the cursor is in it, with a background on each row", () => {
    const found = list(tableDecorationsForTest(at(DOC, DOC.indexOf("1868") + 1)));
    expect(found.some((item) => item.widget)).toBe(false);
    expect(found.filter((item) => item.className === "cm-md-table-source")).toHaveLength(4);
  });

  it("does not treat pipes in a code fence or a lone pipe line as a table", () => {
    expect(findTables("```\n| a | b |\n|---|---|\n```\n")).toHaveLength(0);
    expect(findTables("a | b\n本文\n")).toHaveLength(0);
  });

  it("keeps the alignment and the cell source positions for clicks", () => {
    const [range] = findTables(DOC);
    expect(range!.table.alignments).toEqual(["none", "center"]);
    const cell = range!.table.cells.find((item) => item.rowKind === "body" && item.rowIndex === 0 && item.columnIndex === 1)!;
    expect(DOC.slice(cell.start, cell.end)).toBe("**明治**");
  });

  it("does not throw on a table that holds a quotation marker", () => {
    const doc = `| 引用 |\n|---|\n| <!-- maginalia:quote-ref v1 {"quoteId":"q"} --> |\n\n末尾`;
    expect(list(tableDecorationsForTest(at(doc, doc.length)))).toHaveLength(1);
  });

  it("follows edits: typing elsewhere maps the table, typing a divider makes a new table, moving in opens it", () => {
    let state = at(DOC, DOC.length);
    state = state.update({ changes: { from: 0, insert: "前置き。" } }).state;
    let found = list(state.field(tablePreviewField).decorations);
    expect(found).toHaveLength(1);
    expect(state.doc.sliceString(found[0]!.from, found[0]!.to)).toBe(TABLE);
    state = state.update({ changes: { from: state.doc.length, insert: "\n\n| a | b |\n|--" } }).state;
    expect(state.field(tablePreviewField).tables).toHaveLength(1); // no divider row yet: not a table
    state = state.update({ changes: { from: state.doc.length, insert: "-|---|\n" }, selection: EditorSelection.cursor(0) }).state;
    expect(state.field(tablePreviewField).tables).toHaveLength(2);
    state = state.update({ selection: EditorSelection.cursor(state.doc.toString().indexOf("1912")) }).state;
    found = list(state.field(tablePreviewField).decorations);
    expect(found.filter((item) => item.widget)).toHaveLength(1);
  });
});
