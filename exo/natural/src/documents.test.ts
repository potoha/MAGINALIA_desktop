// 仕様: WBN-10
import { describe, expect, it } from "vitest";
import { EMPTY_DOCUMENT_ID, documentIdOf, resolveDocumentPanel } from "./documents";

describe("natural document frames", () => {
  it("split: the focused view stays, and both views name the same document", () => {
    expect(documentIdOf("doc:a~2")).toBe("a");
    expect(resolveDocumentPanel(["outline", "doc:a", "doc:a~2"], "doc:a")).toBe("doc:a");
    expect(resolveDocumentPanel(["doc:a", "doc:a~2"], "doc:a~2", "a")).toBe("doc:a~2");
  });

  it("close original: the remaining view takes over, not another document or a panel", () => {
    expect(resolveDocumentPanel(["outline", "doc:b", "doc:a~2"], "doc:a")).toBe("doc:a~2");
    expect(resolveDocumentPanel(["doc:b", "doc:a~2"], "doc:a", "a")).toBe("doc:a~2");
  });

  it("switch: an existing view of the active document is picked, whatever its number", () => {
    expect(resolveDocumentPanel(["doc:a~2", "doc:b"], "doc:b", "a")).toBe("doc:a~2");
    expect(resolveDocumentPanel(["doc:a~2", "doc:a", "doc:b"], "doc:b", "a")).toBe("doc:a");
  });

  it("falls back to any document frame once the document is gone", () => {
    expect(resolveDocumentPanel(["outline", "doc:b"], "doc:a")).toBe("doc:b");
    expect(resolveDocumentPanel(["outline", EMPTY_DOCUMENT_ID], "doc:a")).toBe(EMPTY_DOCUMENT_ID);
    expect(resolveDocumentPanel(["outline"], "doc:a")).toBeUndefined();
  });
});
