// 仕様: BED-06
import { describe, expect, it, vi } from "vitest";
import { IMPORTABLE_IMAGE_TYPES, importDroppedImageIntoDocument, type DroppedImageWritingPort } from "./dropped-image";

const target = {
  documentId: "11111111-1111-4111-8111-111111111111" as never,
  revision: 3,
  range: { start: 2, end: 2 }
};

describe("dropped image insertion", () => {
  it("inserts only a successful Project-relative asset reference", async () => {
    const insertMarkdownText = vi.fn(() => true);
    const result = await importDroppedImageIntoDocument({
      writing: { captureInsertionTarget: () => target, isInsertionTargetCurrent: () => true, insertMarkdownText },
      importImage: async () => ({ kind: "imported", relativePath: "assets/figure.webp", mimeType: "image/webp" })
    });
    expect(result).toEqual({ kind: "inserted", relativePath: "assets/figure.webp" });
    expect(insertMarkdownText).toHaveBeenCalledWith(target, "![[assets/figure.webp]]");
  });

  it("does not edit the document when import fails or the captured target becomes stale", async () => {
    const insertMarkdownText = vi.fn(() => true);
    const failed = await importDroppedImageIntoDocument({
      writing: { captureInsertionTarget: () => target, isInsertionTargetCurrent: () => true, insertMarkdownText },
      importImage: async () => ({ kind: "error", code: "unsupported", message: "bad image" })
    });
    const stale = await importDroppedImageIntoDocument({
      writing: { captureInsertionTarget: () => target, isInsertionTargetCurrent: () => false, insertMarkdownText },
      importImage: async () => ({ kind: "imported", relativePath: "assets/figure.webp", mimeType: "image/webp" })
    });
    expect(failed.kind).toBe("error");
    expect(stale.kind).toBe("error");
    expect(insertMarkdownText).not.toHaveBeenCalled();
  });

  it("imports nothing while no Project document is open (BED-06)", async () => {
    const importImage = vi.fn(async () => ({ kind: "imported" as const, relativePath: "assets/figure.webp", mimeType: "image/webp" }));
    const insertMarkdownText = vi.fn(() => true);
    const result = await importDroppedImageIntoDocument({
      writing: { captureInsertionTarget: () => null, isInsertionTargetCurrent: () => false, insertMarkdownText },
      importImage
    });
    expect(result).toMatchObject({ kind: "error", message: expect.any(String) });
    expect(importImage).not.toHaveBeenCalled();
    expect(insertMarkdownText).not.toHaveBeenCalled();
  });

  it("offers only what can be imported, and gives every reason in Japanese (BED-06)", async () => {
    expect(IMPORTABLE_IMAGE_TYPES.split(",")).toEqual(["image/png", "image/jpeg", "image/webp"]);
    const imported = { kind: "imported" as const, relativePath: "assets/figure.webp", mimeType: "image/webp" };
    const run = (writing: Partial<DroppedImageWritingPort>, importImage: () => Promise<typeof imported> = async () => imported) =>
      importDroppedImageIntoDocument({ writing: { captureInsertionTarget: () => target, isInsertionTargetCurrent: () => true, insertMarkdownText: () => true, ...writing }, importImage });
    const refused = await Promise.all([
      run({ captureInsertionTarget: () => null }),
      run({ isInsertionTargetCurrent: () => false }),
      run({ insertMarkdownText: () => false }),
      run({}, async () => { throw new Error("EIO"); })
    ]);
    for (const result of refused) expect(result).toMatchObject({ kind: "error", message: expect.stringMatching(/[ぁ-ん].*。$/u) });
  });
});
