// SYN-01, SYN-02, SYN-04, SYN-05, SYN-06: parsing, the export projections and the two commands.
import { describe, expect, it } from "vitest";
import {
  parseSpecialSyntax,
  prepareSpecialSyntaxForPandoc,
  stripRetreatForExport,
  toHalfWidth,
  toggleRetreat,
  type SpecialSyntaxSpan
} from "./special-syntax";

const kinds = (text: string): string[] => parseSpecialSyntax(text).map((span) => `${span.kind}:${text.slice(span.from, span.to)}`);

describe("retreat %%", () => {
  it("retreats a paragraph that starts with %% and has no closing %%", () => {
    const text = "前の段落\n\n%%退避する段落\n二行目\n\n後の段落";
    const spans = parseSpecialSyntax(text);
    expect(spans).toHaveLength(1);
    expect(spans[0]).toMatchObject({ kind: "retreat-paragraph", from: 6, to: 6 + "%%退避する段落\n二行目".length, markerTo: 8 });
  });

  it("treats a closed %%…%% at the start of a paragraph as an inline memo", () => {
    expect(kinds("%%メモ%% 本文")).toEqual(["retreat-inline:%%メモ%%"]);
  });

  it("opens after whitespace, punctuation and Japanese text, not after ASCII alphanumerics", () => {
    expect(kinds("本文 %%メモ%% 続き")).toEqual(["retreat-inline:%%メモ%%"]);
    expect(kinds("本文%%メモ%%続き")).toEqual(["retreat-inline:%%メモ%%"]);
    expect(kinds("。%%メモ%%")).toEqual(["retreat-inline:%%メモ%%"]);
    expect(kinds("100%% と書く")).toEqual([]);
    expect(kinds("abc%%def%%")).toEqual([]);
    expect(kinds("\\%%エスケープ%%")).toEqual([]);
  });

  it("runs an unclosed inline memo to the end of the paragraph only", () => {
    const text = "本文 %%閉じない\n同じ段落\n\n次の段落";
    expect(kinds(text)).toEqual(["retreat-inline:%%閉じない\n同じ段落"]);
    expect(parseSpecialSyntax(text)[0]).toMatchObject({ closed: false });
  });

  it("ignores %% in code spans, fenced code, links, URLs, comments and front matter", () => {
    expect(kinds("`%%code%%` 本文")).toEqual([]);
    expect(kinds("```\n%%fence\n```\n")).toEqual([]);
    expect(kinds("[%%リンク%%](https://example.com/%%)")).toEqual([]);
    expect(kinds("見る https://example.com/a%%b%% まで")).toEqual([]);
    expect(kinds("<!-- maginalia:quote-ref v1 {\"x\":\"%%\"} -->")).toEqual([]);
    expect(kinds("---\ntitle: \"%%\"\n---\n本文")).toEqual([]);
    expect(kinds("[[%%内部%%]]")).toEqual([]);
  });

  it("strips retreat for export and keeps one blank line between neighbours", () => {
    expect(stripRetreatForExport("前\n\n%%退避\n\n後\n")).toBe("前\n\n後\n");
    expect(stripRetreatForExport("本文%%メモ%%続き")).toBe("本文続き");
    expect(stripRetreatForExport("A\r\n\r\n%%退避\r\n\r\nB")).toBe("A\r\n\r\nB");
    expect(stripRetreatForExport("`%%`")).toBe("`%%`");
  });
});

describe("notes ^[…]", () => {
  const note = (text: string) => parseSpecialSyntax(text).find((span): span is Extract<SpecialSyntaxSpan, { kind: "note" }> => span.kind === "note");

  it("recognises default, head and foot placement", () => {
    expect(note("本文^[注]")).toMatchObject({ placement: "default", literalPrefix: false });
    expect(note("本文^[\"頭注]")).toMatchObject({ placement: "head" });
    expect(note("本文^[_脚注]")).toMatchObject({ placement: "foot" });
  });

  it("treats a doubled prefix as a literal character", () => {
    const text = "本文^[\"\"引用]";
    const span = note(text)!;
    expect(span).toMatchObject({ placement: "default", literalPrefix: true });
    expect(text.slice(span.bodyFrom, span.bodyTo)).toBe("\"引用");
  });

  it("counts nested brackets and stops at a blank line", () => {
    const text = "本文^[注の中に[角括弧]がある]後";
    const span = note(text)!;
    expect(text.slice(span.from, span.to)).toBe("^[注の中に[角括弧]がある]");
    expect(note("本文^[閉じない\n\n次")).toBeUndefined();
    expect(note("本文^[]")).toBeUndefined();
  });

  it("parses ruby inside a note", () => {
    expect(kinds("^[(漢字)[かんじ]の注]")).toEqual(["note:^[(漢字)[かんじ]の注]", "ruby:(漢字)[かんじ]"]);
  });
});

describe("ruby (親)[るび]", () => {
  const ruby = (text: string) => parseSpecialSyntax(text).find((span): span is Extract<SpecialSyntaxSpan, { kind: "ruby" }> => span.kind === "ruby");

  it("parses group and mono ruby", () => {
    expect(ruby("(漢字)[かんじ]")).toMatchObject({ base: "漢字", ruby: ["かんじ"], mono: false });
    expect(ruby("(漢字)[かん|じ]")).toMatchObject({ base: "漢字", ruby: ["かん", "じ"], mono: true });
    // A separator count that does not match the base becomes group ruby.
    expect(ruby("(東京都)[とう|きょうと]")).toMatchObject({ ruby: ["とうきょうと"], mono: false });
  });

  it("does not take ordinary parentheses, links or reference links", () => {
    expect(ruby("説明（注記）です")).toBeUndefined();
    expect(ruby("(補足) [別]")).toBeUndefined();
    expect(ruby("(a)[b](https://example.com)")).toBeUndefined();
    expect(ruby("(a)[b][ref]")).toBeUndefined();
    expect(ruby("[(漢字)[かんじ]](https://example.com)")).toBeUndefined();
    expect(ruby("`(漢字)[かんじ]`")).toBeUndefined();
    expect(ruby("( )[空]")).toBeUndefined();
  });
});

describe("export projections", () => {
  it("projects notes and ruby for Pandoc", () => {
    expect(prepareSpecialSyntaxForPandoc("本文^[_脚注](漢字)[かん|じ]")).toBe("本文^[脚注]漢字（かんじ）");
    expect(prepareSpecialSyntaxForPandoc("^[\"\"引用]")).toBe("^[\"引用]");
    expect(prepareSpecialSyntaxForPandoc("^[注の(漢字)[かんじ]]")).toBe("^[注の漢字（かんじ）]");
  });
});

describe("half-width", () => {
  it("converts full-width ASCII variants and 「」, keeping 。、 and the ideographic space", () => {
    expect(toHalfWidth("ＡＢＣ１２３！？（）")).toBe("ABC123!?()");
    expect(toHalfWidth("「注」")).toBe("[注]");
    expect(toHalfWidth("。、　あ")).toBe("。、　あ");
    expect(toHalfWidth("＾［注］")).toBe("^[注]");
  });
});

describe("toggleRetreat", () => {
  const apply = (text: string, start: number, end = start): string => {
    const edit = toggleRetreat(text, { start, end })!;
    return text.slice(0, edit.range.start) + edit.replacement + text.slice(edit.range.end);
  };

  it("toggles paragraph retreat at a collapsed cursor", () => {
    expect(apply("一\n\n二の段落\n続き\n\n三", 5)).toBe("一\n\n%%二の段落\n続き\n\n三");
    expect(apply("一\n\n%%二の段落\n続き\n\n三", 5)).toBe("一\n\n二の段落\n続き\n\n三");
  });

  it("toggles every touched paragraph when the selection spans lines", () => {
    const text = "一\n\n二\n\n三";
    expect(apply(text, 0, text.length)).toBe("%%一\n\n%%二\n\n%%三");
    expect(apply("%%一\n\n%%二", 0, 7)).toBe("一\n\n二");
  });

  it("wraps and unwraps an inline selection", () => {
    expect(apply("本文のメモ部分です", 3, 5)).toBe("本文の%%メモ%%部分です");
    expect(apply("本文の%%メモ%%部分です", 6, 7)).toBe("本文のメモ部分です");
    expect(apply("本文の%%メモ%%部分です", 3, 9)).toBe("本文のメモ部分です");
  });

  it("returns a selection inside the new text", () => {
    const edit = toggleRetreat("本文のメモ部分", { start: 3, end: 5 })!;
    expect(edit.selection).toEqual({ start: 3, end: 9 });
  });
});
