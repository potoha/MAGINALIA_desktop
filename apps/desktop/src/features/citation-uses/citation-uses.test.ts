import { describe, expect, it } from "vitest";
import { CITATION_USES_COMMANDS, CITATION_USES_MENU } from "./manifest";
import { contextAround, groupBySource, scanCitations, UNRESOLVED_GROUP_TITLE, usesOf, type QuotationInfo } from "./shared/scan";

const ref = (quoteId: string, extra = ""): string => `<!-- maginalia:quote-ref v${extra ? 2 : 1} {"quoteId":"${quoteId}","mode":"normal"${extra}} -->`;

const documents = [
  { fileId: "f1", displayName: "本稿.md", text: `# 本稿\n\n明治の新聞について述べる。\n\n${ref("ann:A")}\n\n文中で${ref("ann:B", ',"display":"inline"')}と書いた。\n` },
  { fileId: "f2", displayName: "第2章.md", text: `# 第2章\n\n再び引く。\n${ref("ann:A")}\n<!-- maginalia:quote-ref v1 {broken} -->\n` },
  { fileId: "f3", displayName: "メモ.md", text: "引用なし。\n" }
];

describe("citation scanning (CIT-01, CIT-02)", () => {
  it("finds every QuoteRef with its document, line, offset, display and a readable context; skips malformed markers", () => {
    const uses = scanCitations(documents);
    expect(uses.map((use) => [use.displayName, use.quoteId, use.line, use.display])).toEqual([
      ["本稿.md", "ann:A", 5, "block"], ["本稿.md", "ann:B", 7, "inline"], ["第2章.md", "ann:A", 4, "block"]
    ]);
    const first = uses[0]!;
    expect(documents[0]!.text.slice(first.offset, first.offset + first.length)).toBe(ref("ann:A"));
    expect(first.context).toBe("明治の新聞について述べる。 → 〔引用〕");
    expect(uses[1]!.context).toBe("文中で〔引用〕と書いた。");
  });
  it("lists the uses of one quotation across documents", () => {
    expect(usesOf(scanCitations(documents), "ann:A").map((use) => use.fileId)).toEqual(["f1", "f2"]);
    expect(usesOf(scanCitations(documents), "ann:none")).toEqual([]);
  });
  it("shortens a long context", () => {
    const text = `${"あ".repeat(100)}${ref("ann:X")}`;
    expect(Array.from(contextAround(text, 100, ref("ann:X").length)).length).toBe(61);
  });
});

describe("grouping by source (CIT-03, CIT-04)", () => {
  it("groups by source title, keeps unresolved quotations last and never drops them", () => {
    const info = new Map<string, QuotationInfo>([["ann:A", { sourceKey: "source:1", sourceTitle: "明治新聞史", authors: ["山田"], quote: "新聞は…", page: "p. 12" }]]);
    const groups = groupBySource(scanCitations(documents), info);
    expect(groups.map((group) => [group.title, group.items.length])).toEqual([["明治新聞史", 2], [UNRESOLVED_GROUP_TITLE, 1]]);
    expect(groups[0]!.items.map((item) => item.use.displayName)).toEqual(["本稿.md", "第2章.md"].sort((a, b) => a.localeCompare(b, "ja")));
    expect(groupBySource(scanCitations(documents), new Map(), "出典を確かめられなかった引用")[0]!.title).toBe("出典を確かめられなかった引用");
  });
});

describe("manifest (CIT-05)", () => {
  it("registers both commands for the palette and the quote-ref context menu", () => {
    expect(CITATION_USES_COMMANDS.map((command) => command.id)).toEqual(["maginalia.citations.findUses", "maginalia.citations.list"]);
    expect(CITATION_USES_MENU[0]).toMatchObject({ location: "editor.quote-ref", command: "maginalia.citations.findUses" });
  });
});
