import { describe, expect, it } from "vitest";
import { GLYPH_NAMES } from "./glyphs";
import { MAX_COLUMNS, MAX_ROWS, moveOnGrid, readTableSize } from "./table-size";
import { MORE_ENTRIES, TOOL_COMMANDS, TOOL_GROUPS, TOOL_ICONS, barMode, overflowFrom } from "./toolbar-items";

// NTB-01, NTB-05: the order and contents of the bar, and the size of a table.
describe("the manuscript toolbar", () => {
  it("stands in the agreed order", () => {
    expect(TOOL_GROUPS.map((group) => group.map((item) => item.label.replace(/[（…].*$/u, "")))).toEqual([
      ["書式を消す"],
      ["見出し 2", "見出し 3", "見出し"],
      ["コメント", "ルビ", "注"],
      ["太字", "強調", "傍点", "打ち消し線", "下線", "ハイライト"],
      ["引用者の記号"],
      ["字下げ", "本棚と Project をまとめて探す"],
      ["表", "画像", "リンク", "箇条書き"],
      ["道具箱"]
    ]);
  });

  it("has the notes in one list, the era conversion in the toolbox, and no undo, colour or 横書き／縦書き", () => {
    const list = (label: string) => TOOL_GROUPS.flat().find((item) => item.label === label)?.menu?.map((entry) => entry.label);
    expect(list("注")).toEqual(["注", "脚注", "頭注", "注番号を入れて本文を書く"]);
    expect(list("箇条書き")).toEqual(["箇条書き", "番号付きの箇条書き", "チェックリスト", "区切り線"]);
    expect(list("道具箱")).toEqual(["半角にする", "全角にする", "空行を削除", "余分な空白をまとめる", "行を結合", "空白をすべて削除", "和暦・西暦の換算…"]);
    expect(TOOL_COMMANDS.filter((id) => /undo|redo|color|setHorizontal|setVertical/iu.test(id))).toEqual([]);
    expect(MORE_ENTRIES.length).toBeGreaterThan(0);
  });

  it("gives way to what can be done with a panel, an image or a quotation", () => {
    expect(barMode(false, { "editor.mediaType": "none", "editor.hasQuoteRef": false })).toBe("writing");
    expect(barMode(false, { "editor.mediaType": "none", "editor.hasQuoteRef": false, "editor.hasSelection": true, "editor.linkType": "external" })).toBe("writing");
    expect(barMode(false, { "editor.hasQuoteRef": true })).toBe("quotation");
    expect(barMode(false, { "editor.mediaType": "image", "editor.hasQuoteRef": false })).toBe("image");
    expect(barMode(true, { "editor.hasQuoteRef": true })).toBe("panel");
  });

  it("draws only pictures of its own that it has", () => {
    expect(TOOL_ICONS.filter((name) => name.startsWith("mg-") && !GLYPH_NAMES.includes(name))).toEqual([]);
  });

  it("sends the last items away first when the width is short", () => {
    expect(overflowFrom([30, 30, 30], 90)).toBe(3);
    expect(overflowFrom([30, 30, 30], 89)).toBe(2);
    expect(overflowFrom([30, 30, 30], 10)).toBe(0);
  });
});

describe("the size of a table", () => {
  it("reads both fields, full-width digits too, and says why it cannot be used", () => {
    expect(readTableSize("3", "４")).toEqual({ columns: 3, rows: 4 });
    expect(readTableSize(String(MAX_COLUMNS), String(MAX_ROWS))).toEqual({ columns: 20, rows: 100 });
    expect(readTableSize("21", "3")).toContain("列は");
    expect(readTableSize("3", "1")).toContain("行は");
    expect(readTableSize("三", "3")).toContain("数字");
  });

  it("moves with the arrows and stays on the squares", () => {
    expect(moveOnGrid({ columns: 3, rows: 3 }, "ArrowDown")).toEqual({ columns: 3, rows: 4 });
    expect(moveOnGrid({ columns: 1, rows: 2 }, "ArrowUp")).toEqual({ columns: 1, rows: 2 });
    expect(moveOnGrid({ columns: 12, rows: 40 }, "ArrowRight")).toEqual({ columns: 8, rows: 8 });
    expect(moveOnGrid({ columns: 3, rows: 3 }, "a")).toBeNull();
  });
});
