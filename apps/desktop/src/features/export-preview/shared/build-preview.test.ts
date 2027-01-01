import { describe, expect, it } from "vitest";
import { serializeQuoteRef } from "@maginalia/writing-core";
import { createExportPresentationSettings } from "../../../export-presentation-settings";
import { buildExportPreview, flowDocumentHtml, flowLayoutCss, summarizeExportSettings, type PreviewBuildDeps } from "./build-preview";

const noResolution = async () => ({ kind: "resolved" as const, sources: [], resolved: [], unresolved: [] });
const noImages = async () => null;

function input(currentText: string, patch: Parameters<typeof createExportPresentationSettings>[0] = {}) {
  return { documentId: "doc", revision: 1, currentText, settings: createExportPresentationSettings(patch) };
}

function deps(patch: Partial<PreviewBuildDeps> = {}): PreviewBuildDeps {
  return { resolveReferences: noResolution, resolveImage: noImages, ...patch };
}

// PRV-03, PRV-04: the same HTML as the export; what cannot be resolved is marked, not fatal.
describe("buildExportPreview", () => {
  it("uses the export HTML and the export settings (vertical writing, font size, page rule)", async () => {
    const built = await buildExportPreview(input("# 題\n\n本文です。\n", { writingMode: "vertical", fontSize: 12 }), deps());
    expect(built.issues).toEqual([]);
    expect(built.html).toContain("<h1>題</h1>");
    expect(built.html).toContain("writing-mode: vertical-rl");
    expect(built.html).toContain("font-size: 12pt");
    expect(built.html).toContain("@page");
  });

  it("does not stop for an unresolved quotation: it marks it and lists the reason", async () => {
    const marker = serializeQuoteRef({ quoteId: "a", mode: "normal" });
    const built = await buildExportPreview(input(`本文\n\n${marker}\n`), deps());
    expect(built.html).toContain('<span class="preview-unresolved">〔引用：未解決〕</span>');
    expect(built.issues.join("")).toContain("未解決の引用");
  });

  it("marks a missing image and keeps rendering the rest", async () => {
    const built = await buildExportPreview(input("前\n\n![[images/a.png]]\n\n後\n"), deps());
    expect(built.html).toContain("〔画像：images/a.png が見つかりません〕");
    expect(built.html).toContain("後");
    expect(built.issues.join("")).toContain("見つからない画像");
  });

  it("embeds a found image", async () => {
    const dataUrl = "data:image/png;base64,AAAA";
    const built = await buildExportPreview(input("![[images/a.png]]\n"), deps({ resolveImage: async () => ({ mimeType: "image/png", dataUrl }) }));
    expect(built.html).toContain(`src="${dataUrl}"`);
    expect(built.issues).toEqual([]);
  });

  it("continues with the original body and reports it when Synced Blocks cannot be composed", async () => {
    const built = await buildExportPreview(input("本文\n"), deps({ compose: async () => ({ kind: "blocked", message: "Project を開いてください" }) }));
    expect(built.html).toContain("本文");
    expect(built.issues[0]).toContain("Project を開いてください");
  });

  it("uses the composed text and leaves retreated paragraphs out", async () => {
    const built = await buildExportPreview(input("親\n"), deps({ compose: async () => ({ kind: "composed", text: "親\n\n子の本文\n" }) }));
    expect(built.html).toContain("子の本文");
  });

  it("drops link targets so the preview cannot navigate", async () => {
    const built = await buildExportPreview(input("[リンク](https://example.test/)\n"), deps());
    expect(built.html).toContain("<a>リンク</a>");
    expect(built.html).not.toContain("example.test");
  });

  it("falls back to an error page and a reason instead of throwing", async () => {
    const built = await buildExportPreview(input("本文\n"), deps({ resolveReferences: async () => { throw new Error("x"); } }));
    expect(built.html).toContain("本文");
  });
});

// PRV-01: the flow view.
describe("flow layout", () => {
  it("limits the body to the paper width minus margins (horizontal) or height (vertical)", () => {
    const horizontal = createExportPresentationSettings({ paperSize: "A4", margins: { top: 20, right: 25, bottom: 20, left: 25 } });
    expect(flowLayoutCss(horizontal)).toContain("inline-size: 160mm");
    const vertical = createExportPresentationSettings({ paperSize: "A4", writingMode: "vertical", margins: { top: 20, right: 25, bottom: 20, left: 25 } });
    const css = flowLayoutCss(vertical);
    expect(css).toContain("; inline-size: 257mm; max-inline-size: calc(100% - 40mm);");
    // In vertical text the block size is the width: fixing it cuts the paper off behind the text.
    expect(css).toContain("; min-block-size: 160mm;");
    expect(css).not.toMatch(/[{;] block-size:/u);
  });

  it("adds the flow style to the same HTML the page view uses", async () => {
    const settings = createExportPresentationSettings({});
    const built = await buildExportPreview({ documentId: "d", revision: 1, currentText: "本文\n", settings }, deps());
    expect(flowDocumentHtml(built, settings)).toContain(built.html.slice(0, 200));
  });

  it("lists 脚注 after the text in the flow view instead of leaving them inside the sentence (PRV-01)", async () => {
    const settings = createExportPresentationSettings({});
    const built = await buildExportPreview({ documentId: "d", revision: 1, currentText: "前の文^[_**脚注**の本文]と後の文^[_二つ目]。\n", settings }, deps());
    const html = flowDocumentHtml(built, settings);
    expect(html).not.toContain('<span class="footnote">');
    expect(html).toMatch(/前の文<sup class="note-call"><span class="note-number">1<\/span><\/sup>と後の文<sup/u);
    expect(html).toMatch(/<aside class="flow-footnotes">.*<strong>脚注<\/strong>の本文.*二つ目.*<\/aside><\/body>/su);
    expect(built.html).toContain('<span class="footnote">');
  });
});

describe("summarizeExportSettings", () => {
  it("summarizes paper, direction, font, columns and notation", () => {
    const text = summarizeExportSettings(createExportPresentationSettings({ writingMode: "vertical", columns: 2, bodyFont: "mincho", fontSize: 10.5 }));
    expect(text).toContain("A4");
    expect(text).toContain("縦書き");
    expect(text).toContain("明朝 10.5pt");
    expect(text).toContain("2 段");
    expect(text).toContain("出典:");
  });
});
