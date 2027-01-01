import { describe, expect, it, vi } from "vitest";
import { parseSpecialSyntax, type TextEditProposal } from "../special-syntax/shared/special-syntax";
import { collapseSpaces, joinLines, removeBlankLines, removeSpaces, toFullWidth } from "./shared/toolbox";
import { clearFormatting, insertHorizontalRule, toggleChecklist, toggleTextMark } from "./shared/format";

/** `«` and `»` stand for the ends of the selection, `|` alone for a caret. */
function run(marked: string, plan: (text: string, selection: { start: number; end: number }) => TextEditProposal | null): string | null {
  const start = marked.indexOf("«");
  const text = marked.replace(/[«»]/gu, "");
  const made = plan(text, { start, end: marked.indexOf("»") - 1 });
  if (made === null) return null;
  const next = text.slice(0, made.range.start) + made.replacement + text.slice(made.range.end);
  return `${next.slice(0, made.selection.start)}«${next.slice(made.selection.start, made.selection.end)}»${next.slice(made.selection.end)}`;
}

// NTB-03, NTB-04: the new marks, clearing, checklist, rule and the toolbox.
describe("strike, underline and highlight", () => {
  for (const [mark, open, close] of [["strike", "~~", "~~"], ["underline", "<u>", "</u>"], ["highlight", "==", "=="]] as const) {
    it(`${mark}: on, and off again with the same words selected`, () => {
      const on = run("前«中の文»後", (text, selection) => toggleTextMark(text, selection, mark));
      expect(on).toBe(`前${open}«中の文»${close}後`);
      expect(run(on!, (text, selection) => toggleTextMark(text, selection, mark))).toBe("前«中の文»後");
      expect(run(`前«${open}中の文${close}»後`, (text, selection) => toggleTextMark(text, selection, mark))).toBe("前«中の文»後");
    });
  }
  const highlight = (marked: string) => run(marked, (text, selection) => toggleTextMark(text, selection, "highlight"));

  it("goes line by line, after the marks of a heading, a list and a quotation", () => {
    const on = highlight("«# 題\n\n- 一\n> 二»");
    expect(on!.replace(/[«»]/gu, "")).toBe("# ==題==\n\n- ==一==\n> ==二==");
    expect(highlight(on!)!.replace(/[«»]/gu, "")).toBe("# 題\n\n- 一\n> 二");
  });
  it("takes one mark over a half-marked selection", () => expect(highlight("«a ==b== c»")).toBe("==«a b c»=="));
  it("refuses code and several cells of a table", () => {
    expect(highlight("`a «b» c`")).toBeNull();
    expect(highlight("| 甲 | 乙 |\n| --- | --- |\n«| 一 | 二 |»")).toBeNull();
    expect(highlight("| 甲 | 乙 |\n| --- | --- |\n| «一» | 二 |")).toContain("| ==«一»== | 二 |");
  });
  it("marks a selection that holds whole code or a whole quotation marker", () => {
    const ref = '<!-- maginalia:quote-ref v1 {"id":"q1"} -->';
    expect(highlight("«これは `code` を含む文»")).toBe("==«これは `code` を含む文»==");
    expect(highlight(`«引用${ref}のある文»`)).toBe(`==«引用${ref}のある文»==`);
  });
  it("refuses table separator rows, QuoteRefs, and selections straddling ruby, note, or bouten delimiters", () => {
    expect(highlight("| 甲 | 乙 |\n| «---» | --- |\n| 一 | 二 |")).toBeNull();
    expect(run("あ«(漢字»)[かんじ]", (text, selection) => toggleTextMark(text, selection, "strike"))).toBeNull();
    expect(highlight("前«^[注»の内容]後")).toBeNull();
    expect(highlight("前«《《傍»点》》後")).toBeNull();
    expect(highlight('«<!-- maginalia:quote-ref v1 {"id":"q1"} -->»')).toBeNull();
  });
  it("reads formulas, code and other tags as text", () => {
    for (const text of ["a == b == c", "if (x==1 && y==2) と z==3", "`==a==`", "```\n~~a~~\n```", "<b>x</b>", "\\==a\\==", "=== a ===", "~~ a ~~", "<u></u>"]) {
      expect(parseSpecialSyntax(text).filter((span) => span.kind === "mark"), text).toEqual([]);
    }
    expect(parseSpecialSyntax("これは==大事==、~~消~~と<u>線</u>").map((span) => span.kind === "mark" && span.mark)).toEqual(["highlight", "strike", "underline"]);
  });
});

describe("clear formatting", () => {
  it("takes off the format signs only", () => {
    expect(run("«**太** *斜* ~~消~~ <u>線</u> ==色== `符`»", clearFormatting)).toBe("«太 斜 消 線 色 符»");
    expect(run("«***両方*** と **外==中==外**»", clearFormatting)).toBe("«両方 と 外中外»");
  });
  it("leaves headings, lists, links, notes, ruby, comments, quotations and formulas", () => {
    const text = '«# 題\n\n* 一 * 二\n\n[**名**](https://a.b/_c_) ^[注] (漢字)[かんじ] %%覚え%% 2 \\* 3 \\* 4 <!-- maginalia:quote-ref v1 {"quoteId":"_q_"} -->»';
    expect(run(text, clearFormatting)).toBeNull();
  });
  it("touches the pairs under the selection, not the others", () => expect(run("**甲「«乙»」** **丙**", clearFormatting)).toBe("甲「«乙»」 **丙**"));
});

describe("checklist and rule", () => {
  it("makes check boxes of lines and lists, and takes them off", () => {
    const on = run("«一\n- 二\n\n  1. 三»", toggleChecklist);
    expect(on!.replace(/[«»]/gu, "")).toBe("- [ ] 一\n- [ ] 二\n\n  - [ ] 三");
    expect(run("«- [ ] 一\n- [x] 二»", toggleChecklist)).toBe("«一\n二»");
    expect(run("«»", toggleChecklist)).toBe("- [ ] «»");
    expect(run("```\n«a»\n```", toggleChecklist)).toBeNull();
  });
  it("refuses table and QuoteRef-only lines and keeps a leading BOM", () => {
    expect(run("| 甲 | 乙 |\n| --- | --- |\n| «一» | 二 |", toggleChecklist)).toBeNull();
    expect(run('«<!-- maginalia:quote-ref v1 {"id":"q1"} -->»', toggleChecklist)).toBeNull();
    expect(run("\uFEFF«項目»", toggleChecklist)!.replace(/[«»]/gu, "")).toBe("\uFEFF- [ ] 項目");
  });
  it("puts a rule between blank lines, never where it is front matter or a heading", () => {
    expect(run("前の«»文", insertHorizontalRule)).toBe("前の\n\n---\n\n«»文");
    expect(run("«»文", insertHorizontalRule)).toBe("\n---\n\n«»文");
    expect(run("文«»", insertHorizontalRule)).toBe("文\n\n---\n\n«»");
    expect(run("文«»\n", insertHorizontalRule)).toBe("文\n\n---\n\n«»");
    expect(run("---\ntitle: «»題\n---\n", insertHorizontalRule)).toBeNull();
  });
});

describe("the toolbox", () => {
  const REF = '<!-- maginalia:quote-ref v1 {"quoteId":"q 1"} -->';

  it("makes letters and digits full width, only where they are text", () => {
    expect(run("前「«ABC123 と。»」1", toFullWidth)).toBe("前「«ＡＢＣ１２３ と。»」1");
    expect(run(`«# A1\n\n1. b \`c1\` [d](https://e.f/2) [^3] ${REF} [[文書1]]\n- [x] g»`, toFullWidth)!.replace(/[«»]/gu, ""))
      .toBe(`# Ａ１\n\n1. ｂ \`c1\` [ｄ](https://e.f/2) [^3] ${REF} [[文書1]]\n- [x] ｇ`);
  });
  it("removes empty lines, not those in code or above a rule", () => {
    expect(run("«一\n\n \u3000\n二\n\n---\n\n三»\n", removeBlankLines)).toBe("«一\n二\n\n---\n三»\n");
    expect(run("«一\r\n\r\n二»", removeBlankLines)).toBe("«一\r\n二»");
    expect(run("«```\na\n\nb\n```»", removeBlankLines)).toBeNull();
  });
  it("keeps blank lines protecting retreat paragraphs, tables, blockquotes, and footnote definitions", () => {
    expect(run("«%% 退避メモ\n\n大事な本文»", removeBlankLines)).toBeNull();
    expect(run("%% 退避メモ\n«\n»大事な本文", removeBlankLines)).toBeNull();
    expect(run("«| 甲 |\n| --- |\n| 一 |\n\n本文»", removeBlankLines)).toBeNull();
    expect(run("«本文\n\n| 甲 |\n| --- |\n| 一 |»", removeBlankLines)).toBeNull();
    expect(run("«> 引用\n\n本文»", removeBlankLines)).toBeNull();
    expect(run("«[^1]: 脚注\n\n本文»", removeBlankLines)).toBeNull();
  });
  it("makes one space of many and keeps the start of a line", () => {
    expect(run("«\u3000段落  の\u3000\u3000文 \u3000で  \n  - a   b  »", collapseSpaces)).toBe("«\u3000段落 の\u3000文 で\n  - a b»");
    expect(run("«`a  b` と```\n»x", collapseSpaces)).toBeNull();
    expect(run(`«${REF.replace("q 1", "q  1")}»`, collapseSpaces)).toBeNull();
  });
  it("joins lines, with a space between English words only", () => {
    expect(run("«吾輩は\n猫で\u3000\n\n\u3000ある。The big\n  cat\nは»", joinLines)).toBe("«吾輩は猫である。The big catは»");
    expect(run("«> 一\n> 二»", joinLines)).toBe("«> 一二»");
    expect(run("一«\r\n二»\n三", joinLines)).toBe("一«二»\n三");
  });
  it("leaves headings, lists, tables, comments, code and quotation markers on lines of their own", () => {
    for (const text of ["# 題\n文", "文\n- 一\n- 二", "| 甲 |\n| --- |\n| 一 |", "%%覚え\n\n文", "```\na\nb\n```\n文", `文\n${REF}\n文`, "文\n\n---\n\n文"]) {
      expect(run(`«${text}»`, joinLines), text).toBeNull();
    }
  });
  it("removes every space but those between English words and those of the notation", () => {
    expect(run("«\u3000第 2\u3000章 の Big Cat と 犬。»", removeSpaces)).toBe("«第2章のBig Catと犬。»");
    expect(run("«## 一 二\n- [ ] 三 四\n> 五 六»", removeSpaces)!.replace(/[«»]/gu, "")).toBe("## 一二\n- [ ] 三四\n> 五六");
  });
});

describe("registerTextFormat IME guard", () => {
  it("blocks text format and toolbox commands while IME is composing", async () => {
    const { CommandRegistry } = await import("../../renderer/command-registry");
    const { registerTextFormat } = await import("./renderer/register");
    const commands = new CommandRegistry();
    const applyCommandEdit = vi.fn(() => ({ kind: "applied" as const, revision: 2, range: { start: 0, end: 1 } }));
    registerTextFormat({
      commandRegistry: commands,
      writing: {
        getDocumentState: () => ({ currentText: "ABC" }),
        captureInsertionTarget: () => ({ documentId: "doc", revision: 1, range: { start: 0, end: 3 } }),
        isComposing: () => true,
        applyCommandEdit
      } as never
    });
    const context = { "editor.hasDocument": true, "editor.hasSelection": true };
    for (const id of ["maginalia.editor.toggleStrikethrough", "maginalia.authoring.toFullWidth"]) {
      await expect(commands.execute(id, context), id).resolves.toMatchObject({
        kind: "failed",
        error: { message: expect.stringContaining("変換を確定") }
      });
    }
    expect(applyCommandEdit).not.toHaveBeenCalled();
  });
});
