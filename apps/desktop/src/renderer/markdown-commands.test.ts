// 仕様: BED-01, BED-02, BED-03, BED-05
import { describe, expect, it } from "vitest";
import { insertLink, setBlockStyle, toggleInline, toggleLinePrefix } from "./markdown-commands";

describe("Markdown command transforms", () => {
  it("sets paragraph and headings over the current block", () => {
    expect(setBlockStyle("plain", 1, 1, 1).text).toBe("# plain");
    expect(setBlockStyle("# old", 2, 2, 0).text).toBe("old");
  });

  it("toggles inline markdown without a private editor API", () => {
    expect(toggleInline("hello", 0, 5, "**").text).toBe("**hello**");
    expect(toggleInline("**hello**", 0, 9, "**").text).toBe("hello");
    expect(toggleInline("hello", 1, 1, "*").changed).toBe(false);
  });

  it("toggles line prefixes and creates portable links", () => {
    expect(toggleLinePrefix("one\ntwo", 0, 7, "- ").text).toBe("- one\n- two");
    expect(toggleLinePrefix("- one\n- two", 0, 11, "- ").text).toBe("one\ntwo");
    expect(insertLink("title", 0, 5, "internal", "notes/eco").text).toBe("[[notes/eco|title]]");
    expect(insertLink("title", 0, 5, "external", "https://example.test").text).toBe("[title](https://example.test)");
  });

  it("keeps leading BOM and refuses front matter, fenced code, tables, and QuoteRef-only lines", () => {
    expect(setBlockStyle("\uFEFF見出し", 1, 1, 1)).toEqual({ text: "\uFEFF# 見出し", changed: true });
    expect(toggleLinePrefix("\uFEFF項目", 1, 1, "- ")).toEqual({ text: "\uFEFF- 項目", changed: true });
    for (const sample of [
      { text: "---\ntitle: 題\n---\n本文", start: 6, end: 8 },
      { text: "```\ncode\n```", start: 5, end: 7 },
      { text: "| 甲 | 乙 |\n| --- | --- |\n| 一 | 二 |", start: 28, end: 29 },
      { text: '<!-- maginalia:quote-ref v1 {"id":"q1"} -->', start: 2, end: 5 }
    ]) {
      expect(setBlockStyle(sample.text, sample.start, sample.end, 2).changed, sample.text).toBe(false);
      expect(toggleLinePrefix(sample.text, sample.start, sample.end, "- ").changed, sample.text).toBe(false);
      expect(toggleLinePrefix(sample.text, sample.start, sample.end, "1. ").changed, sample.text).toBe(false);
      expect(toggleLinePrefix(sample.text, sample.start, sample.end, "> ").changed, sample.text).toBe(false);
    }
  });

  it("refuses toggleInline over literals, table pipes/separators, and ruby/note/bouten boundaries", () => {
    for (const [text, start, end, token] of [
      ["---\ntitle: 題\n---\n", 4, 9, "**"],
      ["```\nabc\n```", 4, 7, "**"],
      ['<!-- maginalia:quote-ref v1 {"id":"q1"} -->', 5, 10, "**"],
      ["| 甲 | 乙 |\n| --- | --- |\n| 一 | 二 |", 12, 15, "**"],
      ["| 甲 | 乙 |\n| --- | --- |\n| 一 | 二 |", 26, 33, "**"],
      ["あ(漢字)[かんじ]", 0, 4, "*"],
      ["前^[注の内容]後", 0, 4, "**"],
      ["前《《傍点》》後", 0, 4, "`"]
    ] as const) {
      expect(toggleInline(text, start, end, token).changed, `${token} ${text}`).toBe(false);
    }
  });

  it("puts signs around a selection that holds whole code or a whole quotation marker", () => {
    const ref = '<!-- maginalia:quote-ref v1 {"id":"q1"} -->';
    for (const text of ["これは `code` を含む文", `引用${ref}のある文`, "`code`"]) {
      expect(toggleInline(text, 0, text.length, "**").text).toBe(`**${text}**`);
      expect(toggleInline(text, 0, text.length, "*").text).toBe(`*${text}*`);
    }
    expect(toggleInline(ref, 0, ref.length, "**").changed).toBe(false);
    expect(toggleInline("a `b` c", 0, 7, "`").changed).toBe(false);
    expect(toggleInline("a `bc` d", 0, 4, "**").changed).toBe(false);
  });
});
