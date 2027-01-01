import { describe, expect, it } from "vitest";
import { EditorSelection, EditorState, type TransactionSpec } from "@codemirror/state";
import type { DecorationSet } from "@codemirror/view";
import { cellWidth, tablePreview, tablePreviewField } from "./table-preview";
import { cellsFromText, pasteCells, textForCell } from "./table-editing";
import { cellAt, findTables, selectedCells } from "./table-layout";
import { collectMarkdownTables, serializeMarkdownTable } from "../../../renderer/markdown-table-commands";

const TABLE = "| 年 | 出来事 |\n|---|:---:|\n| 1868 | **明治** |\n|  | 大正 |";
const DOC = `本文\n\n${TABLE}\n\n末尾`;
const START = DOC.indexOf("| 年");

const open = (doc: string, cursor: number): EditorState => EditorState.create({ doc, selection: EditorSelection.cursor(cursor), extensions: [tablePreview()] });
const at = (text: string, offset = 0): number => DOC.indexOf(text) + offset;

function list(set: DecorationSet): Array<{ from: number; to: number; className: string }> {
  const out: Array<{ from: number; to: number; className: string }> = [];
  for (const cursor = set.iter(); cursor.value !== null; cursor.next()) out.push({ from: cursor.from, to: cursor.to, className: String(cursor.value.spec.class ?? "") });
  return out;
}

/** What is left on the screen of the table: the text without what is hidden. */
function shownText(state: EditorState): string {
  const text = state.doc.toString();
  let output = "";
  let cursor = 0;
  for (const { from, to } of list(state.field(tablePreviewField).atomic)) { output += text.slice(cursor, from); cursor = Math.max(cursor, to); }
  return output + text.slice(cursor);
}

const type = (state: EditorState, text: string, event = "input.type"): EditorState =>
  state.update({ ...state.replaceSelection(text), userEvent: event } as TransactionSpec).state;
const erase = (state: EditorState, from: number, to: number): EditorState => state.update({ changes: { from, to }, userEvent: "delete" }).state;

// NTB-06: a table drawn in the writing view (EDT-18).
describe("the drawing of a table (EDT-18)", () => {
  it.each([["outside", DOC.length], ["in a cell", at("1868", 1)]])("never shows bars or the divider row with the caret %s", (_name, cursor) => {
    const text = shownText(open(DOC, cursor));
    expect(text).not.toMatch(/\||---/u);
    for (const word of ["年", "出来事", "1868", "**明治**", "大正"]) expect(text).toContain(word);
  });

  it("gives every character of a row to one cell, and each row its line", () => {
    const [range] = findTables(DOC);
    for (const row of range!.rows) row.forEach((cell, index) => { if (index > 0) expect(cell.outerFrom).toBe(row[index - 1]!.outerTo); });
    const shown = list(open(DOC, 0).field(tablePreviewField).shown);
    expect(shown.filter((item) => item.className.includes("cm-md-table-row"))).toHaveLength(3);
    expect(shown.filter((item) => item.className.startsWith("cm-md-cell"))).toHaveLength(6);
  });

  it("reads tables without outer bars, with extra cells, and with bars that touch", () => {
    for (const doc of ["a | b\n--- | ---\n1 | 2", "| a | b |\n|---|---|\n| 1 | 2 | 3 |", "|a|b|\n|---|---|\n|||"]) {
      const [range] = findTables(doc);
      for (const cell of range!.rows.flat()) expect(cell.from >= cell.innerFrom && cell.to <= cell.innerTo && cell.from <= cell.to).toBe(true);
      expect(shownText(open(doc, 0))).not.toContain("|");
    }
  });

  it("EDT-13: does not take a code fence or a lone bar for a table", () => {
    expect(findTables("```\n| a | b |\n|---|---|\n```\n")).toHaveLength(0);
    expect(findTables("a | b\n本文\n")).toHaveLength(0);
    let state = open(DOC, 0);
    state = state.update({ changes: { from: 0, insert: "```\n" } }).state;
    expect(state.field(tablePreviewField).tables).toHaveLength(0);
  });

  it("keeps a table as text while its divider row is typed, and draws it when the caret leaves", () => {
    let state = open("| a | b |\n|---|--", 17);
    state = type(state, "-");
    expect(state.field(tablePreviewField).tables).toHaveLength(1);
    expect(shownText(state)).toContain("|---|---");
    state = type(state, "|");
    expect(state.doc.toString()).toBe("| a | b |\n|---|---|");
    state = state.update({ selection: { anchor: 3 } }).state;
    expect(shownText(state)).not.toContain("|");
  });

  it("maps tables when the text elsewhere changes", () => {
    const state = open(DOC, DOC.length).update({ changes: { from: 0, insert: "前置き。" } }).state;
    const value = state.field(tablePreviewField);
    expect(value.tables).toEqual(findTables(state.doc.toString()));
    expect(list(value.atomic)).toEqual(list(open(state.doc.toString(), state.doc.length).field(tablePreviewField).atomic));
  });

  it("measures a cell by what is shown", () => {
    expect(cellWidth("**明治**")).toBe(2);
    expect(cellWidth("一<br>二三")).toBe(2);
    expect(cellWidth("[[資料/一次|史料]]")).toBeLessThan(8);
  });
});

describe("an edit in a cell stays in the cell (EDT-18)", () => {
  it("escapes a typed bar and turns pasted lines into line breaks", () => {
    expect(type(open(DOC, at("1868", 4)), "|").doc.toString()).toContain("| 1868\\| | **明治** |");
    expect(type(open(DOC, at("1868", 4)), "\n一\n二\n", "input.paste").doc.toString()).toContain("| 1868一<br>二 | **明治** |");
    expect(textForCell("a|b\\|c")).toBe("a\\|b\\|c");
    expect(textForCell("|", "a\\")).toBe("|");
  });

  it("types into an empty cell with one space on each side", () => {
    const state = open(DOC, at("|  | 大正", 2));
    expect(type(state, "1912").doc.toString()).toContain("| 1912 | 大正 |");
  });

  it("does not delete a bar, a space at its side, or the text of the next cell", () => {
    const from = at("**明治**");
    const state = open(DOC, from);
    expect(erase(state, from - 1, from).doc.toString()).toBe(DOC);
    expect(erase(state, at("1868"), from).doc.toString()).toBe(DOC);
    const end = at("1868", 4);
    expect(erase(open(DOC, end), end, end + 1).doc.toString()).toBe(DOC);
  });

  it("keeps the caret on the text of a cell", () => {
    const state = open(DOC, 0);
    const move = (pos: number): number => state.update({ selection: { anchor: pos } }).state.selection.main.head;
    expect(move(START)).toBe(at("年"));
    expect(move(at("|---") + 2)).toBe(at("出来事", 3));
    expect(move(START + TABLE.length)).toBe(at("大正", 2));
    expect(move(1)).toBe(1);
  });

  it("empties selected cells, by row and column, and keeps the table", () => {
    const select = (from: number, to: number): EditorState => open(DOC, 0).update({ selection: { anchor: from, head: to } }).state;
    const column = select(at("出来事"), at("大正", 2));
    expect(selectedCells(findTables(DOC)[0]!, column)).toEqual({ top: 0, bottom: 2, left: 1, right: 1 });
    expect(erase(column, at("出来事"), at("大正", 2)).doc.toString()).toBe(DOC.replace("出来事", "").replace("**明治**", "").replace("大正", ""));
    expect(type(column, "人").doc.toString()).toBe(DOC.replace("出来事", "人").replace("**明治**", "").replace("大正", ""));
  });

  it("deletes the whole table when all of it is selected, and only text and cells when a part is", () => {
    const whole = open(DOC, 0).update({ selection: { anchor: START, head: START + TABLE.length } }).state;
    expect(type(whole, "", "delete").doc.toString()).toBe("本文\n\n\n\n末尾");
    const part = open(DOC, 0).update({ selection: { anchor: 1, head: at("出来事") } }).state;
    const text = type(part, "", "delete").doc.toString();
    expect(text).toBe(`本\n${TABLE.replace("年", "")}\n\n末尾`);
    expect(collectMarkdownTables(text)).toHaveLength(1);
    const tail = open(DOC, 0).update({ selection: { anchor: at("大正"), head: DOC.length - 1 } }).state;
    expect(type(tail, "", "delete").doc.toString()).toBe(`${DOC.slice(0, at("大正"))} |\n尾`);
  });

  it("does not glue the text around a table to it", () => {
    const doc = `前\n${TABLE}\n後`;
    const from = doc.indexOf("| 年");
    expect(erase(open(doc, 1), 1, 2).doc.toString()).toBe(doc);
    const end = from + TABLE.length;
    expect(erase(open(doc, end + 1), end, end + 1).doc.toString()).toBe(doc);
  });

  it("lets a command replace a whole table, write in a cell, and add blocks beside the table, but not break it", () => {
    const run = (from: number, to: number, insert: string): string => open(DOC, at("1868")).update({ changes: { from, to, insert }, userEvent: "input.maginalia" }).state.doc.toString();
    expect(run(START, START + TABLE.length, "X")).toBe("本文\n\nX\n\n末尾");
    expect(run(at("1868"), at("1868", 4), "**1868**")).toContain("| **1868** | **明治** |");
    expect(run(at("1868", 4), at("1868", 4), "\n\n<!-- q -->\n\n")).toContain("| 1868<!-- q --> |");
    expect(run(START + TABLE.length, START + TABLE.length, "\n\n次")).toContain("大正 |\n\n次");
    expect(run(at("| 1868"), at("| 1868"), "# ")).toBe(DOC);
  });

  it("leaves undo alone", () => {
    const from = at("| 1868", 1);
    expect(open(DOC, 0).update({ changes: { from, to: from + 1 }, userEvent: "undo" }).state.doc.length).toBe(DOC.length - 1);
  });
});

describe("cells from the clipboard (EDT-18)", () => {
  const table = findTables(DOC)[0]!;
  it("reads a Markdown table and the rows of a spreadsheet, not ordinary text", () => {
    expect(cellsFromText("| a | b |\n|---|---|\n| 1 | 2 |\n")).toEqual([["a", "b"], ["1", "2"]]);
    expect(cellsFromText("1\t2\r\n3\t4\r\n")).toEqual([["1", "2"], ["3", "4"]]);
    expect(cellsFromText("一行目\n二行目")).toBeNull();
  });
  it("writes from the caret's cell on and adds what does not fit", () => {
    const next = pasteCells(table.table, cellAt(table, at("大正")), [["x", "y"], ["z", "|"]]);
    expect(serializeMarkdownTable(next)).toBe("| 年 | 出来事 |  |\n| --- | :---: | --- |\n| 1868 | **明治** |  |\n|  | x | y |\n|  | z | \\| |");
  });
});
