import { describe, expect, it } from "vitest";
import { cycleHeading } from "./markdown-commands";

function press(text: string, start: number, end = start): { text: string; start: number; end: number } {
  const edit = cycleHeading(text, start, end);
  return { text: text.slice(0, edit.range.start) + edit.replacement + text.slice(edit.range.end), ...edit.selection };
}

// IUI-07: the heading level cycles on each press.
describe("cycleHeading", () => {
  it("goes body, 1 to 6, and back to the body, with the caret on the same character", () => {
    let state = press("前\nはじめに\n後", 4);
    const seen = [state.text.split("\n")[1]];
    for (let index = 0; index < 6; index += 1) {
      state = press(state.text, state.start, state.end);
      seen.push(state.text.split("\n")[1]);
    }
    expect(seen).toEqual([1, 2, 3, 4, 5, 6].map((level) => `${"#".repeat(level)} はじめに`).concat("はじめに"));
    expect(state).toEqual({ text: "前\nはじめに\n後", start: 4, end: 4 });
  });
  it("starts a heading on an empty line and leaves a line with ###### only as an empty line", () => {
    expect(press("", 0)).toEqual({ text: "# ", start: 2, end: 2 });
    expect(press("###### ", 7)).toEqual({ text: "", start: 0, end: 0 });
  });
  it("gives every selected line the first one's next level and skips blank lines", () => {
    expect(press("## 一\n\n二\n三", 0, 7).text).toBe("### 一\n\n### 二\n三");
  });
  it("keeps CRLF and a BOM", () => {
    expect(press("\uFEFF見出し\r\n本文", 2).text).toBe("\uFEFF# 見出し\r\n本文");
  });
  it("leaves front matter, fenced code, tables, and QuoteRef-only lines unchanged", () => {
    for (const [text, start, end] of [
      ["---\ntitle: 題\n---\n本文", 6, 8],
      ["```\ncode\n```", 5, 7],
      ["| 甲 | 乙 |\n| --- | --- |\n| 一 | 二 |", 28, 29],
      ['<!-- maginalia:quote-ref v1 {"id":"q1"} -->', 2, 5]
    ] as const) {
      expect(press(text, start, end).text, text).toBe(text);
    }
  });
});
