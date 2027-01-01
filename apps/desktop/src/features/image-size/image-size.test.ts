import { describe, expect, it } from "vitest";
import { describeMediaSize, findMediaReferences, mediaReferenceAt, parseMediaSize, splitAltSize, splitWikiMedia, withMediaSize } from "./shared/media-size";
import { parseMarkdownInlines } from "../../renderer/markdown-inline";
import { collectExportImageReferences } from "../../export-project-images";
import { createExportDocumentModel } from "../../renderer/export-document-model";
import { renderExportDocumentHtml } from "../export-pdf/shared/export-html";
import { createExportPresentationSettings } from "../../export-presentation-settings";
import { docxImageWidth } from "../../export-docx";
import type { ExportImageAssets } from "../../export-project-images";
import { IMAGE_SIZE_COMMAND, IMAGE_SIZE_MENU } from "./manifest";
import { COMMAND_READINGS } from "../../renderer/command-readings";

describe("image size notation (EDT-14)", () => {
  it("reads percent and Obsidian px sizes, and refuses the rest", () => {
    expect(parseMediaSize("50%")).toEqual({ kind: "percent", value: 50 });
    expect(parseMediaSize("75％")).toEqual({ kind: "percent", value: 75 });
    expect(parseMediaSize("300")).toEqual({ kind: "px", width: 300 });
    expect(parseMediaSize("300x200")).toEqual({ kind: "px", width: 300, height: 200 });
    for (const bad of ["abc", "0%", "150%", "", "0", "-5%", "1.5%"]) expect(parseMediaSize(bad), bad).toBeNull();
    expect(describeMediaSize({ kind: "px", width: 300, height: 200 })).toBe("幅 300px");
  });

  it("keeps the size out of the path and the description", () => {
    expect(splitWikiMedia("assets/図 1.png|50%")).toEqual({ target: "assets/図 1.png", size: { kind: "percent", value: 50 } });
    expect(splitWikiMedia("assets/a.png|abc")).toEqual({ target: "assets/a.png", size: null });
    expect(splitWikiMedia("assets/a.png")).toEqual({ target: "assets/a.png", size: null });
    expect(splitAltSize("説明|50%")).toEqual({ alt: "説明", size: { kind: "percent", value: 50 } });
    expect(splitAltSize("A|B の比較")).toEqual({ alt: "A|B の比較", size: null });
  });

  it("parses sized images in the shared inline parser and collects the plain path for export", () => {
    const [wiki] = parseMarkdownInlines("![[assets/図版.png|50%]]");
    expect(wiki).toMatchObject({ kind: "local-media", target: "assets/図版.png", size: { kind: "percent", value: 50 } });
    const [markdown] = parseMarkdownInlines("![地図|300](assets/map.png)");
    expect(markdown).toMatchObject({ kind: "local-media", target: "assets/map.png", alt: "地図", size: { kind: "px", width: 300 } });
    const model = createExportDocumentModel("本文 ![[assets/a.png|25%]]\n\n![[assets/a.png]]\n");
    expect(collectExportImageReferences(model)).toEqual(["assets/a.png", "assets/a.png"]);
  });

  it("puts the size on the PDF image, horizontal and vertical, and leaves unsized images alone", () => {
    const images: ExportImageAssets = new Map([["assets/a.png", { mimeType: "image/png", dataUrl: "data:image/png;base64,iVBORw0KGgo=" }]]);
    const model = createExportDocumentModel("![[assets/a.png|50%]]\n\n![[assets/a.png|300]]\n\n![[assets/a.png]]\n");
    for (const writingMode of ["horizontal", "vertical"] as const) {
      const html = renderExportDocumentHtml(model, createExportPresentationSettings({ writingMode }), images);
      const tags = html.match(/<img [^>]*>/gu) ?? [];
      expect(tags).toHaveLength(3);
      expect(tags[0]).toContain('style="inline-size: 50%; block-size: auto"');
      expect(tags[1]).toContain('style="width: 300px; height: auto"');
      expect(tags[2]).not.toContain("style=");
      expect(html).toContain("img { max-width: 100%; max-height:");
      expect(html).toContain("object-fit: contain");
      expect(html.includes("img.sized { max-width:")).toBe(writingMode === "vertical");
    }
  });

  it("sizes DOCX images by the line length and never past the page", () => {
    const resource = { relativePath: "assets/image-1.png", widthInches: 2, lineWidthInches: 6, fitWidthInches: 5 };
    expect(docxImageWidth(resource, null)).toBe(2);
    expect(docxImageWidth(resource, { kind: "percent", value: 50 })).toBe(3);
    expect(docxImageWidth(resource, { kind: "percent", value: 100 })).toBe(5);
    expect(docxImageWidth(resource, { kind: "px", width: 192 })).toBe(2);
  });

  it("rewrites only the size, in both forms, and finds the image on the caret's line", () => {
    const line = "前 ![[assets/a.png|25%]] と ![説明](b.png) 後";
    const [wiki, markdown] = findMediaReferences(line);
    expect(withMediaSize(line, wiki!, { kind: "percent", value: 50 })).toBe("![[assets/a.png|50%]]");
    expect(withMediaSize(line, wiki!, null)).toBe("![[assets/a.png]]");
    expect(withMediaSize(line, markdown!, { kind: "percent", value: 75 })).toBe("![説明|75%](b.png)");
    const text = `一行目\r\n${line}\r\n三行目`;
    const near = mediaReferenceAt(text, text.indexOf("後"));
    expect(near?.reference.target).toBe("b.png");
    expect(mediaReferenceAt(text, 1)).toBeNull();
  });

  it("is on the image menu and reachable by reading", () => {
    expect(IMAGE_SIZE_MENU[0]).toMatchObject({ location: "editor.media", command: IMAGE_SIZE_COMMAND.id });
    expect(COMMAND_READINGS[IMAGE_SIZE_COMMAND.id]).toContain("がぞうのおおきさ");
  });
});
