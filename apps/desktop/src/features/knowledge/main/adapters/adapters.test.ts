import { describe, expect, it } from "vitest";
import { buildDocx, buildTextPdf, imageParagraph, paragraph } from "../../fixtures.test-helper";
import { adaptDocx, DocxReadError } from "./docx-adapter";
import { adaptMarkdown, markdownInlineToText } from "./markdown-adapter";
import { adaptPdf, linesToParagraphs, pageLines, PdfReadError } from "./pdf-adapter";
import { parseXml, XmlParseError } from "./xml-lite";

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

// KNW-03
describe("Markdown adapter (KNW-03)", () => {
  it("reads headings, paragraphs, lists, quotes, code and tables in reading order", () => {
    const output = adaptMarkdown(utf8([
      "# 近代の読書",
      "",
      "本文の **強調** と [リンク](https://example.com)。",
      "",
      "- 一つ目",
      "- 二つ目",
      "",
      "> 引用文",
      "",
      "```js",
      "const a = 1;",
      "```",
      "",
      "| 年 | 出来事 |",
      "| --- | --- |",
      "| 1890 | 帝国議会 |",
      ""
    ].join("\n")));
    expect(output.title).toBe("近代の読書");
    expect(output.segments.map((segment) => segment.kind)).toEqual(["heading", "paragraph", "list-item", "list-item", "quote", "code", "table"]);
    expect(output.segments[1]!.text).toBe("本文の 強調 と リンク。");
    expect(output.segments[5]!.text).toBe("const a = 1;");
    expect(output.tables[0]!.rows).toEqual([["年", "出来事"], ["1890", "帝国議会"]]);
    expect(output.segments.map((segment) => segment.locator.order)).toEqual([0, 1, 2, 3, 4, 5, 6]);
    expect(output.issues).toEqual([]);
  });

  it("prefers the front-matter title and records images as figures with an unknown asset and an issue", () => {
    const output = adaptMarkdown(utf8("---\ntitle: \"題名\"\n---\n\n# 見出し\n\n![地図](images/map.png)\n"));
    expect(output.title).toBe("題名");
    expect(output.figures).toHaveLength(1);
    expect(output.figures[0]).toMatchObject({ asset: "unknown", caption: "地図" });
    expect(output.issues.map((issue) => issue.code)).toEqual(["image-not-imported"]);
  });

  it("drops markers and tags from the text; keeps going on invalid UTF-8", () => {
    const html = adaptMarkdown(utf8("<!-- maginalia:marker -->\n\n<span>内側</span>の文\n\n本文\n"));
    expect(html.segments.map((segment) => segment.text)).toEqual(["内側の文", "本文"]);
    const broken = adaptMarkdown(Uint8Array.from([0x41, 0xff, 0x42]));
    expect(broken.issues.map((issue) => issue.code)).toContain("malformed-content");
  });

  it("strips inline syntax", () => {
    expect(markdownInlineToText("[[ページ|表示]] `code` ~~消~~ <!-- m -->")).toBe("表示 code 消");
  });
});

// KNW-04
describe("DOCX adapter (KNW-04)", () => {
  it("reads headings by style, paragraphs, list items, tables, images and the core title", () => {
    const body = [
      paragraph("第一章", "Heading1"),
      paragraph("本文です。"),
      '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr></w:pPr><w:r><w:t>項目</w:t></w:r></w:p>',
      '<w:p><w:r><w:t>残す</w:t></w:r><w:del><w:r><w:delText>消した</w:delText></w:r></w:del><w:ins><w:r><w:t>足した</w:t></w:r></w:ins></w:p>',
      "<w:tbl><w:tr><w:tc><w:p><w:r><w:t>A</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>B</w:t></w:r></w:p></w:tc></w:tr></w:tbl>",
      imageParagraph("写真の説明")
    ].join("");
    const output = adaptDocx(buildDocx(body, { title: "報告書", withImage: true }));
    expect(output.title).toBe("報告書");
    expect(output.segments.map((segment) => [segment.kind, segment.text])).toEqual([
      ["heading", "第一章"],
      ["paragraph", "本文です。"],
      ["list-item", "項目"],
      ["paragraph", "残す足した"],
      ["table", "A\tB"],
      ["figure", "写真の説明"]
    ]);
    expect(output.segments[0]!.level).toBe(1);
    expect(output.assets).toHaveLength(1);
    expect(output.assets[0]).toMatchObject({ name: "image-1.png", mediaType: "image/png" });
    expect(output.figures[0]!.asset).toBe("assets/image-1.png");
    expect(output.issues).toEqual([]);
  });

  it("falls back to the first heading for the title and reports a missing image", () => {
    const output = adaptDocx(buildDocx(paragraph("序論", "Heading2") + imageParagraph("")));
    expect(output.title).toBe("序論");
    expect(output.figures[0]!.asset).toBe("unknown");
    expect(output.issues.map((issue) => issue.code)).toEqual(["image-not-imported"]);
  });

  it("refuses something that is not a DOCX", () => {
    expect(() => adaptDocx(utf8("not a zip"))).toThrow(DocxReadError);
  });
});

describe("xml-lite", () => {
  it("refuses DOCTYPE (no entity expansion)", () => {
    expect(() => parseXml('<!DOCTYPE x [<!ENTITY a "b">]><x>&a;</x>')).toThrow(XmlParseError);
  });
  it("decodes the predefined and numeric entities", () => {
    const root = parseXml("<a>&lt;&amp;&#x3042;&#12354;</a>");
    expect(root.children).toEqual(["<&ああ"]);
  });
});

// KNW-05
describe("PDF adapter (KNW-05)", () => {
  it("joins lines into paragraphs", () => {
    expect(pageLines([{ str: "a", hasEOL: false }, { str: "b", hasEOL: true }, { str: "", hasEOL: true }, { str: "c" }])).toEqual(["ab", "", "c"]);
    expect(linesToParagraphs(["The quick", "brown fox", "", "日本語の", "文章"])).toEqual(["The quick brown fox", "日本語の文章"]);
    expect(linesToParagraphs(["hyphen-", "ated"])).toEqual(["hyphenated"]);
  });

  it("reads the text layer with page numbers and the info title", async () => {
    const output = await adaptPdf(buildTextPdf([["First page line"], ["Second page line"]], "Sample Title"));
    expect(output.title).toBe("Sample Title");
    expect(output.pageCount).toBe(2);
    expect(output.segments.map((segment) => [segment.text, segment.locator.page])).toEqual([["First page line", 1], ["Second page line", 2]]);
    expect(output.issues).toEqual([]);
  });

  it("reports pages without text, and a PDF without any text layer", async () => {
    const mixed = await adaptPdf(buildTextPdf([["Only text"], []]));
    expect(mixed.issues.map((issue) => [issue.code, issue.locator?.page])).toEqual([["page-without-text", 2]]);
    expect(mixed.title).toBe("Only text");
    const scanned = await adaptPdf(buildTextPdf([[], []]));
    expect(scanned.segments).toEqual([]);
    expect(scanned.issues.map((issue) => issue.code)).toEqual(["no-text-layer"]);
  });

  it("refuses something that is not a PDF", async () => {
    await expect(adaptPdf(utf8("%PDF-1.4 broken"))).rejects.toBeInstanceOf(PdfReadError);
  });
});
