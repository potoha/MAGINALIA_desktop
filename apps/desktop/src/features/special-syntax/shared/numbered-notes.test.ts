// SYN-08, SYN-09, SYN-10, SYN-11: note numbers, the prepared body, moving bodies and 傍点.
import { describe, expect, it } from "vitest";
import { inlineNumberedNotes, numberNotes, parseNumberedNotes, planNumberedNote, planTypedNoteBody, type NoteEdit } from "./numbered-notes";
import { parseSpecialSyntax, prepareSpecialSyntaxForPandoc, stripRetreatForExport, toggleBouten } from "./special-syntax";

const apply = (text: string, edit: NoteEdit): string => text.slice(0, edit.range.start) + edit.replacement + text.slice(edit.range.end);
const numbered = (text: string): [string, number][] => [...numberNotes(text).numbers].map(([from, number]) => [text.slice(from, from + 4), number]);

describe("numbered notes (#174)", () => {
  it("reads references and bodies, wrapped and indented lines included", () => {
    const { references, definitions } = parseNumberedNotes("本文[^1]。\n\n[^1]: 一行目\n続き\n\n    二段落目\n\n次の段落[^1]\n");
    expect(references).toHaveLength(2);
    expect(definitions.get("1")?.body).toBe("一行目続き二段落目");
  });
  it("ignores code, comments, front matter and escapes", () => {
    expect(parseNumberedNotes("---\na: \"[^1]\"\n---\n`[^1]` \\[^1]\n\n```\n[^1]\n```\n<!-- [^1] -->\n").references).toEqual([]);
  });
  it("numbers both kinds of note in one sequence and page notes in another, without retreats and unwritten notes", () => {
    const text = "あ^[一]い[^x]う^[_三]え[^none]\n\n%%退避^[なし]\n\nお^[四]\n\n[^x]: 二\n[^none]: \n";
    expect(numbered(text)).toEqual([["^[一]", 1], ["[^x]", 2], ["^[_三", 1], ["^[四]", 3]]);
    expect([...numberNotes(text, undefined, false).numbers.values()]).toEqual([1, 2, 3, 4]);
  });
  it("gives the same numbers as the exported notes", () => {
    const text = "あ[^b]い^[二]\n\n%%退避^[なし]\n\nう[^a]\n\n[^a]: 三\n[^b]: 一\n";
    const exported = inlineNumberedNotes(stripRetreatForExport(text));
    const order = parseSpecialSyntax(exported).filter((span) => span.kind === "note").map((span) => exported.slice(span.bodyFrom, span.bodyTo));
    expect(order).toEqual(["一", "二", "三"]);
    expect(numbered(text).map(([start]) => start)).toEqual(["[^b]", "^[二]", "[^a]"]);
  });
  it("moves bodies to their references and keeps what it cannot place", () => {
    expect(inlineNumberedNotes("本文[^1]。\n\n[^1]: \"引用\"から\n\n# 次\n")).toBe("本文^[\"\"引用\"から]。\n\n# 次\n");
    for (const kept of ["本文[^1]。\n", "本文[^1]。\n\n[^1]: \n", "本文[^1]。\n\n[^1]: 閉じない[\n", "本文\n\n[^1]: 使われない\n"]) expect(inlineNumberedNotes(kept)).toBe(kept);
  });
  it("keeps a table row intact", () => {
    const text = "| 甲[^1] | 乙 |\n| --- | --- |\n\n[^1]: a|b\n";
    expect(inlineNumberedNotes(text)).toBe(text);
    expect(inlineNumberedNotes(text.replace("a|b", "一\n二"))).toContain("| 甲^[一二] | 乙 |\n");
  });

  it("inserts a number and opens its body before the next heading", () => {
    const text = "# 一\n\n本文。\n\n続き。\n\n# 二\n";
    const plan = planNumberedNote(text, { start: 7, end: 7 })!;
    const next = apply(text, plan);
    expect(next).toBe("# 一\n\n本文[^1]。\n\n続き。\n\n[^1]: \n\n# 二\n");
    expect(next.slice(0, plan.selection.start).endsWith("[^1]: ")).toBe(true);
    const second = planNumberedNote(next, { start: next.indexOf("き。"), end: next.indexOf("き。") + 2 })!;
    expect(apply(next, second)).toBe("# 一\n\n本文[^1]。\n\n続き。[^2]\n\n[^1]: \n[^2]: \n\n# 二\n");
  });
  it("works at the end of a document, with CRLF, and next to a heading inside code", () => {
    expect(apply("本文", planNumberedNote("本文", { start: 2, end: 2 })!)).toBe("本文[^1]\n\n[^1]: \n");
    expect(apply("本文\r\n\r\n# 次\r\n", planNumberedNote("本文\r\n\r\n# 次\r\n", { start: 2, end: 2 })!)).toBe("本文[^1]\r\n\r\n[^1]: \r\n\r\n# 次\r\n");
    const code = "本文\n\n```\n# 印\n```\n\n# 次\n";
    expect(apply(code, planNumberedNote(code, { start: 2, end: 2 })!)).toBe("本文[^1]\n\n```\n# 印\n```\n\n[^1]: \n\n# 次\n");
  });
  it("refuses code and the body of another note", () => {
    expect(planNumberedNote("`code`", { start: 3, end: 3 })).toBeNull();
    expect(planNumberedNote("あ[^1]\n\n[^1]: 本文", { start: 14, end: 14 })).toBeNull();
  });
  it("prepares the body of a hand-typed number once", () => {
    const text = "本文[^註]。\n\n# 次\n";
    const edit = planTypedNoteBody(text, 6)!;
    const next = apply(text, edit);
    expect(next).toBe("本文[^註]。\n\n[^註]: \n\n# 次\n");
    expect(planTypedNoteBody(next, 6)).toBeNull();
    // A label typed at the head of a line is going to be a body itself.
    expect(planTypedNoteBody("本文\n\n[^1]", 8)).toBeNull();
    expect(planTypedNoteBody("`[^1]`", 5)).toBeNull();
  });
});

describe("傍点 (#174)", () => {
  it("toggles 《《…》》 around the selection", () => {
    const on = toggleBouten("本文の字", { start: 0, end: 2 })!;
    expect(on.replacement).toBe("《《本文》》");
    expect(toggleBouten("《《本文》》の字", on.selection)).toMatchObject({ range: { start: 0, end: 6 }, replacement: "本文" });
    expect(toggleBouten("一\n二", { start: 0, end: 3 })).toBeNull();
    expect(toggleBouten("`一二`", { start: 1, end: 3 })).toBeNull();
    expect(toggleBouten("一", { start: 1, end: 1 })).toBeNull();
  });
  it("keeps ruby and notes inside, and leaves a single 《書名》 alone", () => {
    expect(parseSpecialSyntax("《書名》")).toEqual([]);
    expect(prepareSpecialSyntaxForPandoc("《《(漢字)[かんじ]だ》》^[《《注》》]")).toBe('[漢字（かんじ）だ]{custom-style="Bouten"}^[[注]{custom-style="Bouten"}]');
  });
});
