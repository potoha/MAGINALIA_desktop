import { matchesWhen } from "../../renderer/command-context";
import { CHAPTER_OUTLINE_MENU } from "./manifest";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { createExportPresentationSettings, type ExportPresentationSettingsInput } from "../../export-presentation-settings";
import { createExportDocumentModel } from "../../renderer/export-document-model";
import { headingsOf } from "../../renderer/exo-ui-state";
import { livePreviewDecorationsForTest } from "../cm6-editor/renderer/live-preview";
import { renderExportDocumentHtml } from "../export-pdf/shared/export-html";
import { countManuscriptText } from "../manuscript-count/shared/count";
import { headingLines, headingNumbers, type HeadingNumberSeparator } from "./shared/numbering";
import { dropPlaces, moveUnit, moveUnitBy, outlineUnits, unitAt } from "./shared/outline-units";
import { toggleUnnumbered } from "./shared/text-edit";

const numbersOf = (text: string, separator: HeadingNumberSeparator = "-"): (string | null)[] =>
  headingNumbers(headingLines(text.split("\n")), { enabled: true, separator });

// CHO-01: the numbers in the export, the outline list and the editor.
describe("chapter numbers", () => {
  it("leaves the title alone and numbers the outline under it", () => {
    expect(numbersOf("# 題\n## a\n### b\n#### c\n### d\n## e\n### f")).toEqual([null, "1", "1-1", "1-1-1", "1-2", "2", "2-1"]);
  });

  it("uses the chosen separator", () => {
    expect(numbersOf("## a\n### b", ",")).toEqual(["1", "1,1"]);
    expect(numbersOf("## a\n### b", ".")).toEqual(["1", "1.1"]);
  });

  it("gives no number to a >> heading, its subsections, the references or the notes", () => {
    expect(numbersOf("## >> はじめに\n### 背景\n## 本論\n## 注\n## 参考文献")).toEqual([null, null, "1", null, null]);
  });

  it("does not put a second number in front of a typed one, but counts it", () => {
    expect(numbersOf("## 第1章 序\n## 本論\n## 3. 結び\n## 2024 年の動き")).toEqual([null, "2", null, null]);
    expect(numbersOf("## 2024年の動き")).toEqual(["1"]);
  });

  it("counts a skipped level as 1 and ignores fences and front matter", () => {
    expect(numbersOf("## a\n#### b\n### c")).toEqual(["1", "1-1-1", "1-2"]);
    expect(numbersOf("---\n## x\n---\n```\n## y\n```\n## z")).toEqual(["1"]);
  });

  it("numbers the printed document and drops >>", () => {
    const html = (input: ExportPresentationSettingsInput): string =>
      renderExportDocumentHtml(createExportDocumentModel("# 題\n\n## >> はじめに\n\n## 本論\n\n### 一つ目\n"), createExportPresentationSettings(input));
    const on = html({});
    expect(on).toContain("<h1>題</h1>");
    expect(on).toContain("<h2>はじめに</h2>");
    expect(on).toContain("<h2>1\u3000本論</h2>");
    expect(on).toContain("<h3>1-1\u3000一つ目</h3>");
    const off = html({ headingNumbers: false });
    expect(off).toContain("<h2>はじめに</h2>");
    expect(off).toContain("<h2>本論</h2>");
  });

  it("shows the numbers in the outline list and does not count >> as text", () => {
    expect(headingsOf("## >> はじめに\n## 本論", { enabled: true, separator: "-" }).map((item) => item.title)).toEqual(["はじめに", "1\u3000本論"]);
    expect(countManuscriptText("## >> はじめに\n").body).toBe(4);
  });

  it("draws the numbers in the editor without changing the text", () => {
    const state = EditorState.create({ doc: "## >> はじめに\n## 本論\n", selection: { anchor: 16 } });
    const found: { from: number; to: number; text: string }[] = [];
    livePreviewDecorationsForTest(state, { enabled: true, separator: "-" }).between(0, state.doc.length, (from, to, value) => {
      const widget = value.spec.widget as { number?: string } | undefined;
      if (widget?.number !== undefined) found.push({ from, to, text: widget.number });
      else if (widget === undefined && to - from === 3 && value.spec.class === undefined) found.push({ from, to, text: "hidden" });
    });
    expect(found.filter((item) => item.text === "1")).toHaveLength(1);
    expect(state.doc.toString()).toBe("## >> はじめに\n## 本論\n");
  });

  it("puts >> on and takes it off", () => {
    const on = toggleUnnumbered("## はじめに\n", 5)!;
    expect(on.replacement).toBe(">> ");
    expect(toggleUnnumbered("## >> はじめに\n", 8)!.replacement).toBe("");
    expect(toggleUnnumbered("本文\n", 1)).toBeNull();
  });
});

const lines = (text: string): string[] => text.split("\n");
const sample = "# 題\n\n## A\n\n本文A\n\n### A1\n\n本文A1\n\n## B\n\n本文B\n";

// CHO-02: what is taken together and where it can go.
describe("moving by the outline", () => {
  it("takes a heading with everything under it", () => {
    const units = outlineUnits(lines(sample));
    expect(unitAt(units, 2)).toMatchObject({ kind: "section", start: 2, end: 9 });
    expect(unitAt(units, 4)).toMatchObject({ kind: "block", start: 4, end: 5 });
  });

  it("swaps sibling sections and keeps the blank lines", () => {
    const source = lines(sample);
    const units = outlineUnits(source);
    const moved = moveUnitBy(source, units, unitAt(units, 2)!, 1)!;
    expect(moved.lines.join("\n")).toBe("# 題\n\n## B\n\n本文B\n\n## A\n\n本文A\n\n### A1\n\n本文A1\n");
    const back = outlineUnits(moved.lines);
    expect(moveUnitBy(moved.lines, back, unitAt(back, moved.start)!, -1)!.lines.join("\n")).toBe(sample);
  });

  it("does not move a subsection out from under its chapter by the up and down commands", () => {
    const source = lines("## A\n\n### A1\n\n## B\n\n### B1\n");
    const units = outlineUnits(source);
    expect(moveUnitBy(source, units, unitAt(units, 6)!, -1)).toBeNull();
  });

  it("offers a section only places between sections", () => {
    const source = lines(sample);
    const units = outlineUnits(source);
    expect(dropPlaces(source, units, unitAt(units, 10)!).map((place) => place.line)).toEqual([0, 2, 6, source.length]);
  });

  it("moves a list item with its children and takes the indent of where it lands", () => {
    const source = lines("- a\n  - a1\n- b\n  - b1\n- c\n");
    const units = outlineUnits(source);
    expect(moveUnit(source, unitAt(units, 0)!, { line: source.length, indent: 0 })!.lines.join("\n")).toBe("- b\n  - b1\n- c\n- a\n  - a1\n");
    expect(moveUnit(source, unitAt(units, 4)!, { line: 1, indent: 2 })!.lines.join("\n")).toBe("- a\n  - c\n  - a1\n- b\n  - b1\n");
  });

  it("moves a paragraph and a code block, keeping front matter first", () => {
    const source = lines("---\ntitle: t\n---\n\n一\n\n```\nx\n\ny\n```\n\n二\n");
    const units = outlineUnits(source);
    expect(units.map((unit) => unit.start)).toEqual([4, 6, 12]);
    const moved = moveUnit(source, unitAt(units, 12)!, { line: 4, indent: null })!;
    expect(moved.lines.join("\n")).toBe("---\ntitle: t\n---\n\n二\n\n一\n\n```\nx\n\ny\n```\n");
  });

  it("changes nothing when dropped where it is", () => {
    const source = lines(sample);
    const units = outlineUnits(source);
    expect(moveUnit(source, unitAt(units, 10)!, { line: 10, indent: null })).toBeNull();
    expect(moveUnit(source, unitAt(units, 2)!, { line: 10, indent: null })).toBeNull();
  });

  it("keeps multiline inline notes, retreat paragraphs, and footnote definitions as single units", () => {
    expect(outlineUnits(["^[1行目", "- 2行目]"])).toEqual([{ kind: "block", start: 0, end: 2, depth: 0 }]);
    expect(outlineUnits(["- 項目^[1行目", "- 2行目]"])).toEqual([{ kind: "item", start: 0, end: 2, depth: 0 }]);
    expect(outlineUnits(["%% 退避", "- 箇条書き"])).toEqual([{ kind: "block", start: 0, end: 2, depth: 0 }]);
    expect(outlineUnits(["[^1]: 脚注1行目", "  2行目"])).toEqual([{ kind: "block", start: 0, end: 2, depth: 0 }]);
  });

  it("does not jump a child list item past a shallower parent item with keyboard move", () => {
    const source = ["- 親1", "  - 子1", "- 親2", "  - 子2"];
    const units = outlineUnits(source);
    expect(moveUnitBy(source, units, unitAt(units, 1)!, 1)).toBeNull();
    expect(moveUnitBy(source, units, unitAt(units, 3)!, -1)).toBeNull();

    const siblings = ["- 親1", "  - 子1", "  - 子2"];
    const sibUnits = outlineUnits(siblings);
    expect(moveUnitBy(siblings, sibUnits, unitAt(sibUnits, 1)!, 1)!.lines).toEqual(["- 親1", "  - 子2", "  - 子1"]);
  });

  it("preserves relative indentation inside fenced code blocks when reindenting a moved item", () => {
    const source = ["- 親", "  - 子", "    ```ts", "      const x = 1;", "\tconst y = 2;", "    ```", "- 隣"];
    const units = outlineUnits(source);
    const moved = moveUnit(source, unitAt(units, 1)!, { line: source.length, indent: 0 })!;
    expect(moved.lines).toEqual(["- 親", "- 隣", "- 子", "  ```ts", "      const x = 1;", "\tconst y = 2;", "  ```"]);
  });
});

// CHO-01: the command on a heading's right-click menu.
describe("the heading's right-click item", () => {
  it("shows with the caret in a heading and not elsewhere", () => {
    const item = CHAPTER_OUTLINE_MENU.find((entry) => entry.command === "maginalia.editor.toggleHeadingUnnumbered")!;
    const when = "when" in item ? item.when : undefined;
    expect(matchesWhen({ "editor.blockType": "heading" }, when)).toBe(true);
    expect(matchesWhen({ "editor.blockType": "paragraph" }, when)).toBe(false);
  });
});
