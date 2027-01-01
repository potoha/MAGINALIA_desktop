import { describe, expect, it } from "vitest";
import { serializeQuoteRef } from "@maginalia/writing-core";
import { buildExportPreview } from "../export-preview/shared/build-preview";
import { createExportPresentationSettings } from "../../export-presentation-settings";
import { countCharacters } from "../writing-stats/shared/stats";
import { addQuotes, countManuscriptText, countVisible, genkoSheets } from "./shared/count";

const inline = serializeQuoteRef({ quoteId: "q-inline", mode: "normal", display: "inline" });
const block = serializeQuoteRef({ quoteId: "q-block", mode: "normal" });
const lost = serializeQuoteRef({ quoteId: "q-lost", mode: "normal" });
const TEXTS = new Map([[inline, "余は石 (一) である。"], [block, "引用の一行目。\n二行目 です。"]]);
const file = (text: string) => addQuotes(countManuscriptText(text), (marker) => TEXTS.get(marker) ?? null);
const body = (text: string) => file(text).body;
const lines = (text: string) => file(text).lines;

// MSC-01: what is counted, manuscript paper and the agreement with the export.
describe("what is one character", () => {
  it("is the writing record's unit, without white space", () => {
    for (const text of ["が", "👨‍👩‍👧と家族", "葛󠄀城", "abc123", "ﾊﾟﾝ", "吾輩は猫である。"]) expect(countVisible(text), text).toBe(countCharacters(text));
    expect(countVisible(" 　\t一\n二\r\n")).toBe(2);
  });
});

describe("what a reader reads", () => {
  it("leaves out the Markdown marks", () => {
    expect(body("## 第一節\n\n**太字**と*強調*と`code`。\n\n- 一つ\n- 二つ\n\n1. 三つ\n\n> 段落引用\n")).toBe(3 + 11 + 4 + 2 + 4);
    expect(body("| 年 | 出来事 |\n|---|---|\n| 1868 | 明治改元 |\n")).toBe(4 + 8);
    expect(body("[表示](https://example.com/a)と[[資料/メモ|別名]]")).toBe(5);
    expect(body("![[assets/図.png|50%]]\n\n![説明](図.png)\n")).toBe(0);
    expect(body("\\*そのまま\\*")).toBe(6);
    expect(body("```js\nab c\n```\n")).toBe(3);
    expect(body("<<続きの文。")).toBe(5);
  });

  it("counts ruby bases and 傍点 text, not the readings", () => {
    expect(body("(漢字)[かんじ]と(漢字)[かん|じ]と《《傍点》》")).toBe(2 + 1 + 2 + 1 + 2);
  });

  it("keeps notes apart, whichever way they are written", () => {
    expect(file("本文^[注です]。^[\"頭注]^[_脚注]^[\"\"引用符]")).toMatchObject({ body: 3, notes: 3 + 2 + 2 + 4 });
    expect(file("本文[^1]。\n\n[^1]: 注の本文\n")).toMatchObject({ body: 3, notes: 4 });
  });

  it("does not count comments, front matter or the generated reference list", () => {
    expect(body("%%退避した段落\n続き\n\n本文%%メモ%%です")).toBe(4);
    expect(body("本文%%閉じないメモ")).toBe(2);
    expect(body("---\ntitle: 題\ntype: body\n---\n\n本文<!-- 覚え -->\n\n<!--\n\n長い覚え\n\n-->\n")).toBe(2);
    expect(body("`<!-- 例 -->`")).toBe(8);
    expect(body("本文\n\n## 参考文献\n\n<!-- maginalia:reference-list-start v1 -->\n夏目漱石『草枕』\n<!-- maginalia:reference-list-end v1 -->\n")).toBe(2);
    expect(body("本文\n\n<!-- maginalia:synced-block v1 {\"target\":\"a.md\"} -->\n")).toBe(2);
  });

  it("adds quotations as they are shown", () => {
    expect(file(`文中の${inline}と。`)).toMatchObject({ body: 5, quotes: 10 + 2, quoteCount: 1, unresolvedQuotes: 0 });
    expect(file(`前。\n\n${block}\n\n後。`)).toMatchObject({ body: 4, quotes: 13 });
    expect(file(`前。\n\n${lost}\n`)).toMatchObject({ quotes: 0, quoteCount: 1, unresolvedQuotes: 1 });
    expect(file(`本文^[注の${inline}]`)).toMatchObject({ body: 2, quotes: 0, notes: 2 + 12 });
    expect(file(`%%${inline}`)).toMatchObject({ quoteCount: 0 });
  });
});

describe("400 字詰め manuscript paper", () => {
  const of = (count: number) => "字".repeat(count);
  it("starts a paragraph one square in, and everything else at the head", () => {
    expect(lines(of(19))).toBe(1);
    expect(lines(of(20))).toBe(2);
    expect(lines(`# ${of(20)}`)).toBe(1);
    expect(lines(`　${of(19)}`)).toBe(1);
    expect(lines(`<<${of(20)}`)).toBe(1);
    expect(lines("- 一\n- 二\n\n| 甲 | 乙 |\n|---|---|\n| 丙 | 丁 |\n")).toBe(4);
    expect(lines(`${of(5)}\n　${of(19)}\n${of(20)}`)).toBe(3);
    expect(lines(`${of(3)}\n\n${block}`)).toBe(2);
    expect(lines(`${of(3)}\n\n${lost}`)).toBe(1);
  });
  it("turns lines into sheets", () => {
    expect(genkoSheets(file(`# ${of(400)}`))).toEqual({ sheets: 1, lastLine: 20 });
    expect(genkoSheets(file(`# ${of(401)}`))).toEqual({ sheets: 2, lastLine: 1 });
    expect(genkoSheets(file(""))).toEqual({ sheets: 0, lastLine: 0 });
  });
});

describe("against what is really exported", () => {
  const source = { id: "s1", type: "book", title: "草枕", authors: ["夏目漱石"] };
  const resolve = async ({ text }: { text: string }) => ({
    kind: "resolved", sources: [source], unresolved: [],
    resolved: [...text.matchAll(/<!-- maginalia:quote-ref[^\n]*?-->/gu)].map((match) => {
      const ref = { quoteId: match[0] === inline ? "q-inline" : "q-block", mode: "normal" as const, ...(match[0] === inline ? { display: "inline" as const } : {}) };
      return { occurrence: { offset: match.index, marker: match[0], quoteRef: ref }, quoteRef: ref, source, quotation: { annotationId: ref.quoteId, quote: TEXTS.get(match[0])!, title: "草枕", authors: ["夏目漱石"], pageLabel: "12" } };
    })
  });
  const manuscripts = {
    "text, notes, ruby and comments": "---\ntitle: 本稿\n---\n\n# 本稿\n\n　夏目漱石は(明治)[めいじ]を描いた^[その場の注。]。**強く**言う。[^1]\n次の行。\n\n%%退避\n\n<<続く%%覚え%%文。《《傍点》》も。\n\n[^1]: 後ろの注。\n",
    "tables, lists and code": "## 表\n\n| 年 | 出来事 |\n|---|---|\n| 1868 | 明治(改元)[かいげん] |\n\n- 一つ\n- [二つ](https://example.com)\n\n```\na < b\n```\n\n> 自分で書いた\n> 引用\n",
    // NTB-07: check boxes and rules are not counted.
    "marks, check boxes and rules": "~~消す~~と<u>下線</u>と==**色**==、a == b。\n\n---\n\n- [ ] まだ\n- [x] 済み\n\n| ==甲== | <b> |\n|---|---|\n| ~~乙~~ | `==c==` |\n",
    "quotations": `# 節\n\n彼は${inline}と言う。\n\n${block}\n\n結び。\n`
  };
  for (const [name, text] of Object.entries(manuscripts)) {
    it(name, async () => {
      const built = await buildExportPreview({ documentId: "d", revision: 0, currentText: text, settings: createExportPresentationSettings({ headingNumbers: false }) }, { resolveReferences: resolve as never, resolveImage: async () => null });
      expect(built.issues).toEqual([]);
      const printed = built.html.slice(built.html.indexOf("<body>") + 6, built.html.indexOf("</body>"))
        // The writer wrote neither the calls nor the 注 section's heading; its entries count as notes (SYN-12).
        .replace(/<sup class="note-call"[^>]*>.*?<\/sup>/gu, "").replace(/<h\d>注<\/h\d>|<p class="note-item"[^>]*>.*?<\/p>/gu, "")
        .replace(/<span class="footnote[^>]*>.*?<\/span>/gu, "").replace(/<rt>.*?<\/rt>/gu, "")
        .replace(/<h2>参考文献<\/h2>[\s\S]*$/u, "").replace(/<[^>]+>/gu, "")
        .replace(/&lt;/gu, "<").replace(/&gt;/gu, ">").replace(/&amp;/gu, "&")
        .replace(/（[^）]*草枕[^）]*）/gu, "");
      const counted = file(text);
      expect(countVisible(printed.replace(/[☐☑] /gu, "")), printed).toBe(counted.body + counted.quotes);
    });
  }
});

it("a manuscript of 40,000 characters is counted quickly", () => {
  const text = Array.from({ length: 200 }, (_unused, index) => `## 第${index}節\n\n${"吾輩は猫である。名前はまだ無い。".repeat(12)}^[注${index}。]\n`).join("\n");
  countManuscriptText(text);
  const started = performance.now();
  for (let round = 0; round < 10; round += 1) countManuscriptText(text);
  const each = (performance.now() - started) / 10;
  process.stdout.write(`countManuscriptText: ${text.length} characters in ${each.toFixed(1)} ms\n`);
  expect(each).toBeLessThan(200);
});
