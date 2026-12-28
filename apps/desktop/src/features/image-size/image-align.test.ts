import { describe, expect, it } from "vitest";
import { changeImageAlignment, imageAlignEdit, imageAlignFor, imageOnlyTargets, readImageAlignment, singleSourceEdit } from "./shared/image-align";
import { findMediaReferences } from "./shared/media-size";
import { createExportDocumentModel } from "../../renderer/export-document-model";
import { renderExportDocumentHtml } from "../export-pdf/shared/export-html";
import { createExportPresentationSettings } from "../../export-presentation-settings";
import type { ExportImageAssets } from "../../export-project-images";
import { imageAlignDocxParagraph } from "../../export-docx";
import { IMAGE_ALIGN_COMMANDS, IMAGE_SIZE_MENU } from "./manifest";
import { COMMAND_READINGS } from "../../renderer/command-readings";
import { dragPercent } from "../cm6-editor/renderer/image-preview";
import { MediaPreviewResolver, mediaTargets } from "../cm6-editor/renderer/media-preview";

const apply = (source: string, edit: { start: number; end: number; replacement: string } | null): string =>
  edit === null ? source : `${source.slice(0, edit.start)}${edit.replacement}${source.slice(edit.end)}`;

describe("image alignment in the document properties (EDT-16)", () => {
  it("reads a document default and single images from image-align", () => {
    expect(readImageAlignment("本文").fallback).toBeNull();
    const plain = readImageAlignment("---\nimage-align: center\n---\n本文");
    expect(plain.fallback).toBe("center");
    const mixed = readImageAlignment("---\ntitle: t\nimage-align:\n  default: left\n  assets/b.png: right\n  assets/c.png: sideways\n---\n");
    expect(imageAlignFor(mixed, "assets/a.png")).toBe("left");
    expect(imageAlignFor(mixed, "assets/b.png")).toBe("right");
    expect(imageAlignFor(mixed, "assets/c.png")).toBe("left");
    expect(readImageAlignment("---\nimage-align: [1, 2\n---\n").fallback).toBeNull();
  });

  it("writes one image into the front matter and keeps every other key and the body", () => {
    const source = "---\ntype: draft\ntitle: 試し # コメント\n---\n\n# 試し\n\n![[assets/a.png|50%]]\n";
    const once = apply(source, imageAlignEdit(source, "assets/a.png", "right"));
    expect(once).toContain("title: 試し # コメント");
    expect(once).toContain("image-align:\n  assets/a.png: right\n---\n\n# 試し\n\n![[assets/a.png|50%]]\n");
    const withDefault = apply(once, imageAlignEdit(once, null, "center"));
    expect(readImageAlignment(withDefault)).toEqual({ fallback: "center", images: new Map([["assets/a.png", "right"]]) });
    // Back to the document setting: the single entry goes, a plain default remains.
    const reset = apply(withDefault, imageAlignEdit(withDefault, "assets/a.png", null));
    expect(reset).toContain("image-align: center\n---");
    const cleared = apply(reset, imageAlignEdit(reset, null, null));
    expect(cleared).not.toContain("image-align");
    expect(imageAlignEdit(cleared, null, null)).toBeNull();
  });

  it("gives a document without front matter one, and keeps CRLF", () => {
    const created = apply("本文\r\n", imageAlignEdit("本文\r\n", "a.png", "left"));
    expect(created).toBe("---\r\nimage-align:\r\n  a.png: left\r\n---\r\n\r\n本文\r\n");
    expect(() => imageAlignEdit("---\ntitle: x\n本文", "a.png", "left")).toThrow(/閉じていない/u);
  });

  it("drops a single image that equals the new default", () => {
    const next = changeImageAlignment({ fallback: null, images: new Map([["a.png", "center"], ["b.png", "left"]]) }, null, "center");
    expect([...next.images]).toEqual([["b.png", "left"]]);
  });

  it("only image-only paragraphs are placed", () => {
    expect(imageOnlyTargets(" ![[a.png]] ", findMediaReferences(" ![[a.png]] "))).toEqual(["a.png"]);
    expect(imageOnlyTargets("図 ![[a.png]]", findMediaReferences("図 ![[a.png]]"))).toBeNull();
    expect(singleSourceEdit("abcd", "abXd")).toEqual({ start: 2, end: 3, replacement: "X" });
  });

  it("the typesetting (PDF, preview) aligns image paragraphs by the property, on both writing directions", () => {
    const images: ExportImageAssets = new Map([
      ["assets/a.png", { mimeType: "image/png", dataUrl: "data:image/png;base64,iVBORw0KGgo=" }],
      ["assets/b.png", { mimeType: "image/png", dataUrl: "data:image/png;base64,iVBORw0KGgo=" }]
    ]);
    const source = "---\nimage-align:\n  default: center\n  assets/b.png: right\n---\n\n![[assets/a.png|50%]]\n\n![[assets/b.png]]\n\n文中の ![[assets/a.png]] 図\n";
    for (const writingMode of ["horizontal", "vertical"] as const) {
      const html = renderExportDocumentHtml(createExportDocumentModel(source), createExportPresentationSettings({ writingMode }), images);
      expect(html).toContain('<p class="body-paragraph image-block align-center"><img');
      expect(html).toContain('<p class="body-paragraph image-block align-right"><img');
      expect(html).toContain('<p class="body-paragraph">文中の <img');
      expect(html).toContain(".image-block.align-right { text-align: end; }");
    }
    const none = renderExportDocumentHtml(createExportDocumentModel("![[assets/a.png]]\n"), createExportPresentationSettings({}), images);
    expect(none).toContain('<p class="body-paragraph"><img');
  });

  it("DOCX gets the matching paragraph style", () => {
    const alignment = readImageAlignment("---\nimage-align: right\n---\n");
    expect(imageAlignDocxParagraph("![[a.png]]\n\n", alignment)).toBe('::: {custom-style="Image Right"}\n![[a.png]]\n:::\n\n');
    expect(imageAlignDocxParagraph("本文 ![[a.png]]\n", alignment)).toBeNull();
    expect(imageAlignDocxParagraph("![[a.png]]\n", readImageAlignment(""))).toBeNull();
  });

  it("the commands are on the image menu and have readings", () => {
    for (const command of IMAGE_ALIGN_COMMANDS) {
      expect(IMAGE_SIZE_MENU.some((entry) => entry.command === command.id && entry.location === "editor.media")).toBe(true);
      expect(COMMAND_READINGS[command.id]?.length ?? 0).toBeGreaterThan(0);
    }
  });
});

describe("dragging the image size in the editor (EDT-16)", () => {
  it("turns a dragged width into a whole percentage of the line, 5 to 100", () => {
    expect(dragPercent(300, 600)).toBe(50);
    expect(dragPercent(1, 600)).toBe(5);
    expect(dragPercent(900, 600)).toBe(100);
    expect(dragPercent(100, 0)).toBe(100);
  });

  it("fetches each image once and shows only what the Project can show", async () => {
    let text = "![[a.png]] ![x](b.png) ![[a.png|50%]]";
    const asked: string[] = [];
    const shown: Map<string, string>[] = [];
    const resolver = new MediaPreviewResolver({
      getText: () => text,
      resolve: async (target) => { asked.push(target); return target === "a.png" ? "data:a" : null; },
      apply: (map) => shown.push(new Map(map)),
      delayMs: 0
    });
    expect(mediaTargets(text)).toEqual(["a.png", "b.png"]);
    resolver.schedule();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(shown.at(-1)).toEqual(new Map([["a.png", "data:a"]]));
    text += "\n![[c.png]]";
    resolver.schedule();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(asked).toEqual(["a.png", "b.png", "c.png"]);
    resolver.dispose();
  });
});
