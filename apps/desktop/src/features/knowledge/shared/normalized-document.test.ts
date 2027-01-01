import { describe, expect, it } from "vitest";
import { createKnowledgePreloadApi } from "./preload-api";
import { KNOWLEDGE_SEARCH_CHANNEL } from "./ipc-contract";
import { detectSourceFormat, documentIdForSha256, documentPlainText, validateNormalizedDocument } from "./normalized-document";

const sha = "a".repeat(64);
function valid(): Record<string, unknown> {
  return {
    format: "maginalia-normalized-document",
    version: 1,
    id: documentIdForSha256(sha),
    title: "unknown",
    status: "complete",
    source: { format: "pdf", fileName: "a.pdf", mediaType: "application/pdf", sha256: sha, byteLength: 10, original: "original.pdf", pageCount: 1 },
    provenance: { adapter: "pdf-text@1", importer: "test", importedAt: "2026-12-07T00:00:00.000Z" },
    segments: [{ id: "s0", kind: "paragraph", level: "unknown", text: "x", locator: { page: 1, order: 0 } }],
    figures: [{ id: "f1", asset: "assets/image-1.png", caption: "unknown", locator: { page: 1, order: 1 } }],
    tables: [],
    assets: [{ path: "assets/image-1.png", mediaType: "image/png", sha256: sha, byteLength: 1 }],
    issues: []
  };
}

// KNW-01
describe("Normalized Document v1 contract (KNW-01)", () => {
  it("accepts a valid document", () => {
    expect(validateNormalizedDocument(valid())).toMatchObject({ ok: true });
  });

  it.each([
    ["newer version", (d: Record<string, unknown>) => { d.version = 2; }, "newer-version"],
    ["id not from sha", (d: Record<string, unknown>) => { d.id = "doc-0000000000000000"; }, "id does not match source.sha256"],
    ["file name with a folder", (d: Record<string, unknown>) => { (d.source as Record<string, unknown>).fileName = "../a.pdf"; }, "source.fileName"],
    ["asset outside assets/", (d: Record<string, unknown>) => { (d.assets as Record<string, unknown>[])[0]!.path = "../x.png"; }, "asset"],
    ["figure points at a missing asset", (d: Record<string, unknown>) => { (d.figures as Record<string, unknown>[])[0]!.asset = "assets/none.png"; }, "figure.asset"],
    ["duplicate order", (d: Record<string, unknown>) => { (d.segments as unknown[]).push({ id: "s1", kind: "paragraph", level: "unknown", text: "y", locator: { page: 1, order: 0 } }); }, "segment order not unique"],
    ["page 0", (d: Record<string, unknown>) => { (d.segments as Record<string, unknown>[])[0]!.locator = { page: 0, order: 0 }; }, "segment fields"]
  ])("rejects %s", (_name, mutate, reason) => {
    const document = valid();
    mutate(document);
    expect(validateNormalizedDocument(document)).toEqual({ ok: false, reason });
  });

  it("detects formats by extension and joins plain text in reading order", () => {
    expect(detectSourceFormat("A.MD")).toBe("markdown");
    expect(detectSourceFormat("x.markdown")).toBe("markdown");
    expect(detectSourceFormat("x.docx")).toBe("docx");
    expect(detectSourceFormat("x.pdf")).toBe("pdf");
    expect(detectSourceFormat("x.doc")).toBeNull();
    expect(documentPlainText({ segments: [{ text: "a" }, { text: "" }, { text: "b" }] as never })).toBe("a\nb");
  });

  it("the preload API forwards only the contract's fields", async () => {
    const calls: unknown[][] = [];
    const api = createKnowledgePreloadApi(async (...args) => { calls.push(args); return { kind: "ok", hits: [], total: 0 }; });
    await api.search("p1", "語");
    expect(calls).toEqual([[KNOWLEDGE_SEARCH_CHANNEL, { projectId: "p1", query: "語" }]]);
  });
});
