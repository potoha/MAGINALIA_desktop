import { describe, expect, it } from "vitest";
import { renderExportDocumentHtml } from "../../export-pdf";
import { createExportPresentationSettings } from "../../export-presentation-settings";
import { createExportDocumentModel } from "../../renderer/export-document-model";

const render = (markdown: string, vertical = false): string => renderExportDocumentHtml(
  createExportDocumentModel(markdown),
  createExportPresentationSettings(vertical ? { writingMode: "vertical" } : {})
);

// SYN-03, SYN-11: ruby, notes, escaping and 傍点 in the PDF HTML.
describe("special syntax in the PDF HTML", () => {
  it("renders group and mono ruby", () => {
    expect(render("(漢字)[かんじ]を読む\n")).toContain("<ruby>漢字<rt>かんじ</rt></ruby>を読む");
    expect(render("(漢字)[かん|じ]\n")).toContain("<ruby>漢<rt>かん</rt>字<rt>じ</rt></ruby>");
  });

  // NTF-01: 頭注 and vertical 脚注 go to the bands.
  it("sets 頭注, and vertical 脚注, in bands numbered on their own (NTF)", () => {
    const source = "上^[\"頭の*注*]下^[_足の注]\n";
    const horizontal = render(source);
    expect(horizontal).toContain('data-band-call="head-1">頭注<span class="note-number">1</span></sup>下<span class="footnote">足の注</span>');
    expect(horizontal).toMatch(/<aside class="note-band note-band-head"><p [^>]*data-band-note="head-1">.*頭の<em>注<\/em><\/p><\/aside>/u);
    expect(horizontal).not.toContain('class="note-band note-band-foot"');
    const vertical = render(source, true);
    expect(vertical).not.toContain('class="footnote"');
    expect(vertical).toMatch(/data-band-call="foot-1"><span class="note-number">1<[\s\S]*<aside class="note-band note-band-foot">/u);
    expect(render("注なし\n")).not.toContain("note-band");
  });

  it("renders horizontal 脚注 as the engine's footnotes and keeps emphasis around them", () => {
    const html = render("本文^[_脚注の*強調*]と*外の(親)[おや]強調*\n");
    expect(html).toContain('<span class="footnote">脚注の<em>強調</em></span>');
    expect(html).toContain("<em>外の<ruby>親<rt>おや</rt></ruby>強調</em>");
    expect(html).toContain("float: footnote");
  });

  it("escapes ruby text and note bodies", () => {
    const html = render("(a)[<b>]^[<script>]\n");
    expect(html).not.toContain("<script>");
    expect(html).toContain("<rt>&lt;b&gt;</rt>");
  });

  it("uses sesame emphasis marks for emphasis on vertical pages only", () => {
    expect(render("*強調*\n", true)).toContain("text-emphasis: filled sesame");
    expect(render("*強調*\n", false)).not.toMatch(/^em \{/mu);
  });

  it("prints protected punctuation without its backslash, and never as a notation", () => {
    expect(render("「See Fig\\. 3 \\(left\\)」、\\*星\\* と \\[\\[括弧\\]\\]\n")).toContain("「See Fig. 3 (left)」、*星* と [[括弧]]");
    expect(render("**太\\*字** と `a\\*b`\n")).toContain("<strong>太*字</strong> と <code>a\\*b</code>");
    expect(render("C:\\文書\n")).toContain("C:\\文書");
    expect(render("***両方*** と *斜**太**体*\n")).toContain("<strong><em>両方</em></strong> と <em>斜<strong>太</strong>体</em>");
  });

  // NTB-07: the new marks in the PDF HTML.
  it("prints strike, underline, highlight, check boxes and rules; everything else stays text", () => {
    for (const vertical of [false, true]) {
      expect(render("~~消~~と<u>下(線)[せん]</u>と==**色**==\n", vertical)).toContain("<del>消</del>と<u>下<ruby>線<rt>せん</rt></ruby></u>と<mark><strong>色</strong></mark></p>");
    }
    expect(render("- [ ] まだ\n- [x] ==済み==\n- 普通\n")).toContain('<li class="task">☐ まだ</li><li class="task">☑ <mark>済み</mark></li><li>普通</li>');
    expect(render("前\n\n---\n\n後\n\n***\n")).toMatch(/<p[^>]*>前<\/p>\s*<hr>\s*<p[^>]*>後<\/p>\s*<hr>/u);
    expect(render("| ==甲== |\n| --- |\n| ~~乙~~ |\n")).toMatch(/<mark>甲<\/mark>[\s\S]*<del>乙<\/del>/u);
    expect(render("a == b == c と x==1 && y==2 と `==c==` と <b>x</b> と \\=\\=d\\=\\=\n")).toContain(">a == b == c と x==1 &amp;&amp; y==2 と <code>==c==</code> と &lt;b&gt;x&lt;/b&gt; と ==d==</p>");
  });

  it("sets 傍点 on horizontal and vertical pages alike", () => {
    expect(render("《《傍点<b>》》\n")).toContain('<em class="bouten">傍点&lt;b&gt;</em>');
    expect(render("《《傍点》》\n")).toContain(".bouten { font-style: normal; text-emphasis: filled dot; }");
    expect(render("《《傍点》》\n", true)).toContain(".bouten { font-style: normal; text-emphasis: filled sesame; }");
  });
});
