// 仕様: SLF-05
import { openDocument, type DocumentState } from "@maginalia/writing-core";
import { adaptBookSource, type IsbnBookSource } from "@maginalia/source-core";
import { describe, expect, it, vi } from "vitest";
import type { ResolveReferencesResult } from "../reference-ipc";
import { REFERENCE_LIST_MARKER_END, REFERENCE_LIST_MARKER_START } from "./reference-list";
import {
  ReferencesController,
  type ReferencesControllerApi,
  type ReferencesViewState,
  type ReferencesWritingPort
} from "./references-controller";

const source = adaptBookSource({
  isbn13: "9780307476463",
  title: "開かれた作品",
  authors: ["ウンベルト・エーコ"],
  publisher: "青土社"
}) as IsbnBookSource;

function resolved(text: string, unresolved: number = 0): ResolveReferencesResult {
  return {
    kind: "resolved",
    sources: [source],
    resolved: [],
    unresolved: Array.from({ length: unresolved }, (_, index) => ({
      occurrence: { offset: index, marker: "marker", quoteRef: null },
      quoteRef: null,
      code: "malformed-marker"
    }))
  };
}

function error(): ResolveReferencesResult {
  return {
    kind: "error",
    code: "reviewer-unavailable",
    message: "offline"
  };
}

class FakeWriting implements ReferencesWritingPort {
  private document: DocumentState | null;
  private readonly listeners = new Set<(document: DocumentState | null) => void>();
  public readonly replaceTextCalls: string[] = [];

  public constructor(text: string | null) {
    this.document = text === null ? null : openDocument({ documentId: "doc-1", displayName: "draft.md", text });
  }

  public getDocumentState(): DocumentState | null {
    return this.document;
  }

  public onDocumentChange(listener: (document: DocumentState | null) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public replaceText(nextText: string): boolean {
    if (this.document === null) return false;
    this.replaceTextCalls.push(nextText);
    this.document = { ...this.document, currentText: nextText };
    for (const listener of this.listeners) listener(this.document);
    return true;
  }
}

function createController(
  writing: FakeWriting,
  result: ResolveReferencesResult | (() => ResolveReferencesResult | Promise<ResolveReferencesResult>),
  compose?: (document: { readonly documentId: string; readonly currentText: string }) => Promise<
    { readonly kind: "composed"; readonly text: string } | { readonly kind: "blocked"; readonly message: string }
  >
) {
  const view = { setReferencesState: vi.fn<(state: ReferencesViewState) => void>() };
  const api: ReferencesControllerApi = {
    resolveReferences: vi.fn(async () => typeof result === "function" ? result() : result)
  };
  const controller = new ReferencesController({ writing, api, view, compose });
  return { controller, api, view };
}

describe("ReferencesController", () => {
  it("applies a successful derived list through WritingController and reports unresolved count", async () => {
    const writing = new FakeWriting("# Draft\n");
    const { controller, view } = createController(writing, resolved("# Draft\n", 2));
    await controller.refresh();
    expect(writing.replaceTextCalls).toHaveLength(1);
    expect(writing.getDocumentState()?.currentText).toContain("開かれた作品");
    expect(view.setReferencesState).toHaveBeenLastCalledWith(expect.objectContaining({
      status: "ready",
      unresolvedCount: 2
    }));
  });

  it("leaves the text and quote markers outside the generated reference list unchanged (SLF-05)", async () => {
    const before = "# Draft\n\n本文<!-- quote-marker -->\n\n";
    const after = "\n\n後の本文\n";
    const manuscript = `${before}${REFERENCE_LIST_MARKER_START}\nold\n${REFERENCE_LIST_MARKER_END}${after}`;
    const writing = new FakeWriting(manuscript);
    const { controller } = createController(writing, resolved(manuscript));
    await controller.refresh();
    const text = writing.getDocumentState()!.currentText;
    expect(text).toContain("開かれた作品");
    expect(text.slice(0, text.indexOf(REFERENCE_LIST_MARKER_START))).toBe(before);
    expect(text.slice(text.indexOf(REFERENCE_LIST_MARKER_END) + REFERENCE_LIST_MARKER_END.length)).toBe(after);
  });

  it("keeps the previous generated region when Reviewer refresh fails", async () => {
    const previous = `# Draft\n${REFERENCE_LIST_MARKER_START}\nold\n${REFERENCE_LIST_MARKER_END}`;
    const writing = new FakeWriting(previous);
    const { controller, view } = createController(writing, error());
    await controller.refresh();
    expect(writing.getDocumentState()?.currentText).toBe(previous);
    expect(writing.replaceTextCalls).toHaveLength(0);
    expect(view.setReferencesState).toHaveBeenLastCalledWith(expect.objectContaining({ status: "error" }));
  });

  it("does not call the API when there is no open document", async () => {
    const writing = new FakeWriting(null);
    const { controller, api, view } = createController(writing, error());
    await controller.refresh();
    expect(api.resolveReferences).not.toHaveBeenCalled();
    expect(view.setReferencesState).toHaveBeenLastCalledWith(expect.objectContaining({ status: "empty" }));
  });

  it("does not apply a stale result after the document changes during refresh", async () => {
    const writing = new FakeWriting("# Draft\n");
    let resolve: ((result: ResolveReferencesResult) => void) | undefined;
    const pending = new Promise<ResolveReferencesResult>((done) => { resolve = done; });
    const { controller, view } = createController(writing, () => pending);
    const refreshing = controller.refresh();
    writing.replaceText("# Changed\n");
    resolve?.(resolved("# Draft\n"));
    await refreshing;
    expect(writing.replaceTextCalls).toEqual(["# Changed\n"]);
    expect(view.setReferencesState).toHaveBeenLastCalledWith(expect.objectContaining({ status: "needs-refresh" }));
  });

  it("resolves citations from a composed snapshot but applies the derived list only to parent source", async () => {
    const writing = new FakeWriting("# Parent\n<!-- maginalia:synced-block v1 {\"target\":\"child.md\"} -->\n");
    const composed = "# Parent\nChild with a nested QuoteRef\n";
    const { controller, api } = createController(writing, resolved(composed), async () => ({ kind: "composed", text: composed }));

    await controller.refresh();

    expect(api.resolveReferences).toHaveBeenCalledWith({ text: composed });
    expect(writing.getDocumentState()?.currentText).toContain("<!-- maginalia:synced-block v1");
    expect(writing.getDocumentState()?.currentText).toContain("開かれた作品");
    expect(writing.getDocumentState()?.currentText).not.toContain("Child with a nested QuoteRef");
  });

  it("fails closed before reference resolution when composition cannot be linearized", async () => {
    const writing = new FakeWriting("# Parent\n");
    const { controller, api, view } = createController(writing, resolved("# Parent\n"), async () => ({
      kind: "blocked",
      message: "Synced document unavailable."
    }));

    await controller.refresh();

    expect(api.resolveReferences).not.toHaveBeenCalled();
    expect(writing.replaceTextCalls).toEqual([]);
    expect(view.setReferencesState).toHaveBeenLastCalledWith(expect.objectContaining({ status: "error", message: "Synced document unavailable." }));
  });

  it("fails closed when a captured Synced Block source changes during reference resolution", async () => {
    let current = true;
    const writing = new FakeWriting("# Parent\n");
    const { controller, api, view } = createController(
      writing,
      async () => {
        current = false;
        return resolved("# Parent\nChild QuoteRef\n");
      },
      async () => ({ kind: "composed", text: "# Parent\nChild QuoteRef\n", isCurrent: () => current })
    );

    await controller.refresh();

    expect(api.resolveReferences).toHaveBeenCalledTimes(1);
    expect(writing.replaceTextCalls).toEqual([]);
    expect(view.setReferencesState).toHaveBeenLastCalledWith(expect.objectContaining({ status: "needs-refresh" }));
  });
});
