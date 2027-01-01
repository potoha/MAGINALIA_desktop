import { describe, expect, it } from "vitest";
import { renderExportDocumentHtml } from "../../../export-pdf";
import { createExportPresentationSettings, type ExportPresentationSettingsInput } from "../../../export-presentation-settings";
import { createExportDocumentModel, serializeExportDocumentModel } from "../../../renderer/export-document-model";
import { collectNotes, fillNoteCalls } from "./note-section";
import { inlineNumberedNotes, numberNotes } from "./numbered-notes";

/** The printed document as plain lines: `〔1〕` stays in the sentence, `1=…` is an entry. */
function printed(markdown: string, input: ExportPresentationSettingsInput = {}): string[] {
  const model = collectNotes(createExportDocumentModel(markdown), createExportPresentationSettings(input));
  return fillNoteCalls(serializeExportDocumentModel({ ...model, blocks: model.blocks.map((block) => block.kind === "note" ? { ...block, markdown: `${block.noteNumber}=${block.markdown}` } : block) }), (number) => `〔${number}〕`)
    .split("\n").filter((line) => line.trim().length > 0);
}
const section = (noteSectionLevel: number): ExportPresentationSettingsInput => ({ notePlacement: "section", noteSectionLevel });

// SYN-12: where the notes are collected and numbered.
describe("collected notes (SYN-12)", () => {
  it("lists the notes at the end of the document, one level below its title", () => {
    expect(printed("# 題\n\n## 一\n\nあ^[甲]。\n\n## 二\n\nい^[乙]。")).toEqual(["# 題", "## 一", "あ〔1〕。", "## 二", "い〔2〕。", "## 注", "1=甲", "2=乙"]);
    expect(printed("# 一\n\nあ^[甲]\n\n# 二\n")).toEqual(["# 一", "あ〔1〕", "# 二", "# 注", "1=甲"]);
    expect(printed("あ^[甲]")).toEqual(["あ〔1〕", "## 注", "1=甲"]);
  });

  it("stands before 参考文献", () => {
    expect(printed("# 一\n\nあ^[甲]\n\n## 参考文献\n\n- 本\n")).toEqual(["# 一", "あ〔1〕", "## 注", "1=甲", "## 参考文献", "- 本"]);
    expect(printed("## 一\n\nあ^[甲]\n\n## 5. 参考文献\n")).toEqual(["## 一", "あ〔1〕", "## 注", "1=甲", "## 5. 参考文献"]);
  });

  it("uses the writer's own 注 heading instead of a second one", () => {
    for (const heading of ["## 注", "# **註**", "## 6. 注釈", "## 第四節　注"]) {
      expect(printed(`## 一\n\nあ^[甲]\n\n${heading}\n\n凡例\n\n## 付録\n`)).toEqual(["## 一", "あ〔1〕", heading, "凡例", "1=甲", "## 付録"]);
      expect(printed(`## 一\n\nあ^[甲]\n\n${heading}\n`, section(2))).toEqual(["## 一", "あ〔1〕", heading, "1=甲"]);
    }
    expect(printed("## 注意\n\nあ^[甲]")).toEqual(["## 注意", "あ〔1〕", "## 注", "1=甲"]);
  });

  it("lists the notes of every section down to the chosen heading level, with running numbers", () => {
    const text = "# 章一\n\nあ^[甲]\n\n## 節\n\nい^[乙]\n\n### 項\n\nう^[丙]\n\n# 章二\n\nえ\n\n# 章三\n\nお^[丁]\n\n## 参考文献\n";
    expect(printed(text, section(1))).toEqual(["# 章一", "あ〔1〕", "## 節", "い〔2〕", "### 項", "う〔3〕", "## 注", "1=甲", "2=乙", "3=丙", "# 章二", "え", "# 章三", "お〔4〕", "## 注", "4=丁", "## 参考文献"]);
    expect(printed(text, section(2)).slice(0, 9)).toEqual(["# 章一", "あ〔1〕", "### 注", "1=甲", "## 節", "い〔2〕", "### 項", "う〔3〕", "### 注"]);
  });

  it("keeps page notes in place, takes notes inside notes, and leaves everything alone for page placement", () => {
    expect(printed("あ^[_脚]い^[外^[内]側]う^[\"頭^[中]]")).toEqual(["あ^[_脚]い〔1〕う^[\"頭〔3〕]", "## 注", "1=外〔2〕側", "2=内", "3=中"]);
    const model = createExportDocumentModel("あ^[甲]\n");
    expect(collectNotes(model, createExportPresentationSettings({ notePlacement: "page" }))).toBe(model);
    const plain = createExportDocumentModel("あ^[_脚]と `^[code]`\n\n```\n^[x]\n```\n");
    expect(collectNotes(plain, createExportPresentationSettings({}))).toBe(plain);
  });

  it("reads lists, quotations and tables", () => {
    expect(printed("- あ^[甲]\n- い^[乙]\n\n> 引^[一\n> 二]用\n\n| a^[丙] | b^[x|y] |\n| --- | --- | --- |\n| c | d^[丁\\|戊] | e |\n")).toEqual([
      "- あ〔1〕", "- い〔2〕", "> 引〔3〕用", "| a〔4〕 | b^[x|y] |", "| --- | --- | --- |", "| c | d〔5〕 | e |", "## 注", "1=甲", "2=乙", "3=一", "二", "4=丙", "5=丁\\|戊"]);
  });

  it("is numbered like the editor", () => {
    const text = "あ[^x]い^[_脚]う^[乙]え^[\"頭]\n\n[^x]: 甲\n";
    expect([...numberNotes(text).numbers.values()]).toEqual([1, 1, 2, 1]);
    expect([...numberNotes(text, undefined, false).numbers.values()]).toEqual([1, 2, 3, 1]);
    expect(printed(inlineNumberedNotes(text))).toEqual(["あ〔1〕い^[_脚]う〔2〕え^[\"頭]", "## 注", "1=甲", "2=乙"]);
  });

  it("prints superscript calls and escaped entries in the PDF HTML, in tables too", () => {
    const html = renderExportDocumentHtml(createExportDocumentModel("**強^[<b>と(漢)[かん]]**\n\n| a^[乙] |\n| --- |\n| b |\n"), createExportPresentationSettings({}));
    const call = (number: number): string => `<sup class="note-call">注<span class="note-number">${number}</span></sup>`;
    expect(html).toContain(`<strong>強${call(1)}</strong>`);
    expect(html).toContain(`a${call(2)}</th>`);
    expect(html).toContain('<h2>注</h2>');
    expect(html).toContain('<p class="note-item"><span class="note-label">注<span class="note-number">1</span></span>&lt;b&gt;と<ruby>漢<rt>かん</rt></ruby></p>');
    expect(html).not.toMatch(/[\uFDD0\uFDD1]|class="footnote/u);
  });

  it("recognizes >> escaped 注 and 参考文献 headings without adding a duplicate 注 heading", () => {
    expect(printed("## 一\n\nあ^[甲]\n\n## >> 注\n\n凡例\n\n## >> 参考文献\n\n- 本\n")).toEqual([
      "## 一", "あ〔1〕", "## >> 注", "凡例", "1=甲", "## >> 参考文献", "- 本"
    ]);
    expect(printed("## 一\n\nあ^[甲]\n\n## >> 参考文献\n\n- 本\n")).toEqual([
      "## 一", "あ〔1〕", "## 注", "1=甲", "## >> 参考文献", "- 本"
    ]);
  });

  it("extracts a multiline note inside a single list item without merging across list items", () => {
    expect(printed("- 項目^[1行目\n2行目]\n- 次項目")).toEqual(["- 項目〔1〕", "- 次項目", "## 注", "1=1行目", "2行目"]);
    const html = renderExportDocumentHtml(createExportDocumentModel("- 項目^[_1行目\n2行目]\n- 次項目\n"), createExportPresentationSettings({}));
    expect(html.match(/<li>/gu)).toHaveLength(2);
    expect(printed("- あ^[1行目\n- い]")).toEqual(["- あ^[1行目", "- い]"]);
  });

  it("checks backslash parity before pipes inside table cells", () => {
    expect(printed("| ^[注\\\\|続く] |\n| --- | --- |\n| a | b |\n")).toEqual([
      "| ^[注\\\\|続く] |", "| --- | --- |", "| a | b |"
    ]);
    expect(printed("| a | b^[丁\\|戊] |\n| --- | --- |\n| c | d |\n")).toEqual([
      "| a | b〔1〕 |", "| --- | --- |", "| c | d |", "## 注", "1=丁\\|戊"
    ]);
  });

  it("keeps an earlier chapter's ### 注 untouched under document-level note placement", () => {
    const text = "# 題\n\n## 第一章\n\n本文^[注1]\n\n### 注\n\n第一章のメモ\n\n## 第二章\n\n本文^[注2]\n";
    expect(printed(text)).toEqual([
      "# 題", "## 第一章", "本文〔1〕", "### 注", "第一章のメモ", "## 第二章", "本文〔2〕", "## 注", "1=注1", "2=注2"
    ]);
    const onlyFirst = "# 題\n\n## 第一章\n\n本文^[注1]\n\n### 注\n\n第一章のメモ\n\n## 第二章\n\n本文\n";
    expect(printed(onlyFirst)).toEqual([
      "# 題", "## 第一章", "本文〔1〕", "### 注", "第一章のメモ", "## 第二章", "本文", "## 注", "1=注1"
    ]);
  });

  it("does not add a second 注 beside the writer's single one", () => {
    expect(printed("# 題\n\n## 章\n\nあ^[い]\n\n## 注\n\n## 付録\n\nう^[え]\n")).toEqual([
      "# 題", "## 章", "あ〔1〕", "## 注", "1=い", "2=え", "## 付録", "う〔2〕"
    ]);
    expect(printed("# 題\n\n## 章\n\nあ^[い]\n\n### 注\n")).toEqual(["# 題", "## 章", "あ〔1〕", "### 注", "1=い"]);
  });
});
