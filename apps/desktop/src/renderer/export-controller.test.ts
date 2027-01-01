// 仕様: OUT-01, OUT-02, OUT-03, OUT-04
import { openDocument, serializeQuoteRef, type DocumentState } from "@maginalia/writing-core";
import { describe, expect, it, vi } from "vitest";
import { adaptBookSource, type IsbnBookSource } from "@maginalia/source-core";
import type {
  ResolveExportRequest,
  ResolveExportResult,
  WriteExportRequest,
  WriteExportResult
} from "../export-ipc";
import type { ReviewerResolutionResult } from "../reviewer-resolution";
import {
  createExportPresentationSettings,
  DEFAULT_EXPORT_PRESENTATION_SETTINGS,
  type ExportPresentationSettings
} from "../export-presentation-settings";
import {
  ExportController,
  type ExportControllerApi,
  type ExportControllerView,
  type ExportViewState,
  type ExportWritingPort
} from "./export-controller";

function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((nextResolve) => {
    resolve = nextResolve;
  });
  return { promise, resolve };
}

function resolution(): ReviewerResolutionResult {
  return { kind: "resolved", sources: [], resolved: [], unresolved: [] };
}

function success(exportId = "export-1"): ResolveExportResult {
  return {
    kind: "resolved",
    exportId,
    documentId: "a",
    revision: 1,
    resolution: resolution()
  };
}

function exported(fileName = "draft.resolved.md"): WriteExportResult {
  return { kind: "exported", fileName };
}

class FakeWriting implements ExportWritingPort {
  private document: (DocumentState & { readonly revision: number }) | null;
  private readonly listeners = new Set<(document: DocumentState | null) => void>();

  public constructor(document: { documentId: string; text: string } | null) {
    this.document = document === null
      ? null
      : { ...openDocument({ documentId: document.documentId, displayName: `${document.documentId}.md`, text: document.text }), revision: 1 };
  }

  public getDocumentState(): (DocumentState & { readonly revision: number }) | null {
    return this.document === null ? null : { ...this.document };
  }

  public onDocumentChange(listener: (document: DocumentState | null) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  public setDocument(document: { documentId: string; text: string } | null): void {
    this.document = document === null
      ? null
      : {
        ...openDocument({ documentId: document.documentId, displayName: `${document.documentId}.md`, text: document.text }),
        revision: 1
      };
    for (const listener of this.listeners) listener(this.document);
  }
}

function createHarness(options: {
  writing?: FakeWriting;
  resolve?: (request: ResolveExportRequest) => Promise<ResolveExportResult>;
  write?: (request: WriteExportRequest) => Promise<WriteExportResult>;
  compose?: (request: ResolveExportRequest) => Promise<
    { readonly kind: "composed"; readonly text: string } | { readonly kind: "blocked"; readonly message: string }
  >;
  getPresentationSettings?: () => ExportPresentationSettings;
} = {}) {
  const writing = options.writing ?? new FakeWriting({ documentId: "a", text: "# A\n" });
  const states: ExportViewState[] = [];
  const view: ExportControllerView = { setExportState: (state) => states.push(state) };
  const api: ExportControllerApi = {
    resolveExport: options.resolve === undefined ? vi.fn(async () => success()) : vi.fn(options.resolve),
    writeExport: options.write === undefined ? vi.fn(async () => exported()) : vi.fn(options.write)
  };
  const controller = new ExportController({
    api,
    writing,
    view,
    compose: options.compose,
    getPresentationSettings: options.getPresentationSettings
  });
  return { controller, api, writing, states };
}

describe("ExportController", () => {
  it("starts disabled and does not call the host without a document", async () => {
    const { controller, api, states } = createHarness({ writing: new FakeWriting(null) });
    await controller.exportMarkdown();

    expect(states[0]).toMatchObject({ status: "empty", enabled: false });
    expect(api.resolveExport).not.toHaveBeenCalled();
  });

  it("captures the active session before resolution and writes that same snapshot after a tab switch", async () => {
    const writing = new FakeWriting({ documentId: "a", text: "# A dirty\n" });
    const pending = deferred<ResolveExportResult>();
    const resolve = vi.fn(async (request: ResolveExportRequest) => {
      expect(request).toMatchObject({ documentId: "a", currentText: "# A dirty\n", revision: 1 });
      return pending.promise;
    });
    const write = vi.fn(async (request: WriteExportRequest) => {
      expect(request).toMatchObject({ documentId: "a", revision: 1, text: "# A dirty\n" });
      return exported();
    });
    const { controller, states } = createHarness({ writing, resolve, write });

    const operation = controller.exportMarkdown();
    writing.setDocument({ documentId: "b", text: "# B\n" });
    pending.resolve(success());
    await operation;

    expect(resolve).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledTimes(1);
    expect(states.at(-1)).toMatchObject({ status: "success", enabled: true });
    expect(writing.getDocumentState()?.documentId).toBe("b");
  });

  it("surfaces dialog cancellation without changing the document", async () => {
    const writing = new FakeWriting({ documentId: "a", text: "# A\n" });
    const write = vi.fn(async () => ({ kind: "cancelled" as const }));
    const { controller, states } = createHarness({ writing, write });

    await controller.exportMarkdown();

    expect(write).toHaveBeenCalledTimes(1);
    expect(states.at(-1)).toMatchObject({ status: "cancelled", message: "Export canceled." });
    expect(writing.getDocumentState()?.currentText).toBe("# A\n");
  });

  it("routes DOCX through the same resolved snapshot with shared presentation settings", async () => {
    const write = vi.fn(async () => exported("draft.resolved.docx"));
    const { controller, states } = createHarness({ write });

    await controller.exportDocx();

    expect(write).toHaveBeenCalledWith(expect.objectContaining({
      documentId: "a",
      revision: 1,
      format: "docx",
      settings: DEFAULT_EXPORT_PRESENTATION_SETTINGS
    }));
    expect(states.at(-1)).toMatchObject({ status: "success", message: "Exported DOCX: draft.resolved.docx" });
  });

  it("uses shared defaults for PDF when no saved preference provider is supplied", async () => {
    const write = vi.fn(async (_request: WriteExportRequest) => exported("draft.pdf"));
    const { controller } = createHarness({ write });

    await controller.exportPdf();

    expect(write).toHaveBeenCalledWith(expect.objectContaining({
      format: "pdf",
      settings: DEFAULT_EXPORT_PRESENTATION_SETTINGS
    }));
  });

  it.each([
    ["pdf", "exportPdf"],
    ["docx", "exportDocx"]
  ] as const)("forwards the selected immutable settings to %s", async (format, method) => {
    const selectedSettings = createExportPresentationSettings({
      paperSize: "B5",
      orientation: "landscape",
      paragraphIndent: false,
      header: { left: "左", center: "中央", right: "右" },
      pageNumber: false
    });
    const write = vi.fn(async () => exported(`draft.${format}`));
    const { controller } = createHarness({ write, getPresentationSettings: () => selectedSettings });

    await controller[method]();

    expect(write).toHaveBeenCalledWith(expect.objectContaining({ format, settings: selectedSettings }));
  });

  it("keeps resolved Markdown export presentation-neutral", async () => {
    const write = vi.fn(async (_request: WriteExportRequest) => exported());
    const { controller } = createHarness({ write });

    await controller.exportMarkdown();

    expect(write).toHaveBeenCalledWith({
      exportId: "export-1",
      documentId: "a",
      revision: 1,
      text: "# A\n"
    });
  });

  it("snapshots settings when export starts", async () => {
    const initialSettings = createExportPresentationSettings({ paperSize: "A5" });
    const laterSettings = createExportPresentationSettings({ paperSize: "Letter", orientation: "landscape" });
    let currentSettings = initialSettings;
    const pending = deferred<ResolveExportResult>();
    const write = vi.fn(async (_request: WriteExportRequest) => exported("draft.pdf"));
    const { controller } = createHarness({
      resolve: () => pending.promise,
      write,
      getPresentationSettings: () => currentSettings
    });

    const operation = controller.exportPdf();
    currentSettings = laterSettings;
    pending.resolve(success());
    await operation;

    expect(write).toHaveBeenCalledWith(expect.objectContaining({ settings: initialSettings }));
  });

  it("blocks unresolved output before asking the host to write", async () => {
    const marker = serializeQuoteRef({ quoteId: "quote-1", mode: "normal" });
    const writing = new FakeWriting({ documentId: "a", text: `${marker}\n` });
    const write = vi.fn(async () => exported());
    const unresolved: ReviewerResolutionResult = {
      kind: "resolved",
      sources: [],
      resolved: [],
      unresolved: [{
        occurrence: { offset: 0, marker, quoteRef: { quoteId: "quote-1", mode: "normal" } },
        quoteRef: { quoteId: "quote-1", mode: "normal" },
        code: "quote-not-found"
      }]
    };
    const { controller, states } = createHarness({
      writing,
      resolve: async () => ({ ...success(), resolution: unresolved }),
      write
    });

    await controller.exportMarkdown();

    expect(write).not.toHaveBeenCalled();
    expect(states.at(-1)).toMatchObject({ status: "error" });
    expect(states.at(-1)?.message).toContain("could not be resolved");
    expect(writing.getDocumentState()?.currentText).toBe(`${marker}\n`);
  });

  it("surfaces resolution and write errors without mutating editor state", async () => {
    const writing = new FakeWriting({ documentId: "a", text: "# A\n" });
    const resolveError = createHarness({
      writing,
      resolve: async () => ({ kind: "error", code: "resolution-failed", message: "Reviewer unavailable." })
    });
    await resolveError.controller.exportMarkdown();
    expect(resolveError.states.at(-1)).toMatchObject({ status: "error", message: "Reviewer unavailable." });

    const writeError = createHarness({
      writing,
      write: async () => ({ kind: "error", code: "write-failed", message: "Destination failed." })
    });
    await writeError.controller.exportMarkdown();
    expect(writeError.states.at(-1)).toMatchObject({ status: "error", message: "Destination failed." });
    expect(writing.getDocumentState()?.currentText).toBe("# A\n");
  });

  it("resolves and renders one composed snapshot while retaining the parent export transaction identity", async () => {
    const parent = `# Parent\n<!-- maginalia:synced-block v1 {\"target\":\"child.md\"} -->\n`;
    const composed = "# Parent\nChild prose\n";
    const resolve = vi.fn(async (request: ResolveExportRequest) => {
      expect(request).toEqual({ documentId: "a", revision: 1, currentText: composed });
      return success();
    });
    const write = vi.fn(async (request: WriteExportRequest) => {
      expect(request).toMatchObject({ documentId: "a", revision: 1, text: composed });
      return exported();
    });
    const { controller, writing } = createHarness({
      writing: new FakeWriting({ documentId: "a", text: parent }),
      resolve,
      write,
      compose: async () => ({ kind: "composed", text: composed })
    });

    await controller.exportMarkdown();

    expect(resolve).toHaveBeenCalledTimes(1);
    expect(write).toHaveBeenCalledTimes(1);
    expect(writing.getDocumentState()?.currentText).toBe(parent);
  });

  it("does not resolve or write when composition is blocked", async () => {
    const resolve = vi.fn(async () => success());
    const write = vi.fn(async () => exported());
    const { controller, states } = createHarness({
      resolve,
      write,
      compose: async () => ({ kind: "blocked", message: "Synced Block cannot be composed because it creates a cycle." })
    });

    await controller.exportMarkdown();

    expect(resolve).not.toHaveBeenCalled();
    expect(write).not.toHaveBeenCalled();
    expect(states.at(-1)).toMatchObject({ status: "error", message: expect.stringContaining("cycle") });
  });

  it("fails closed when a captured Synced Block source changes during export", async () => {
    let current = true;
    const resolve = vi.fn(async () => {
      current = false;
      return success();
    });
    const write = vi.fn(async () => exported());
    const { controller, states } = createHarness({
      resolve,
      write,
      compose: async () => ({ kind: "composed", text: "# Parent\nChild prose\n", isCurrent: () => current })
    });

    await controller.exportMarkdown();

    expect(resolve).toHaveBeenCalledTimes(1);
    expect(write).not.toHaveBeenCalled();
    expect(states.at(-1)).toMatchObject({ status: "error", message: expect.stringContaining("Synced Block sources changed") });
  });
});

describe("MOD export hooks (0.2.17)", () => {
  it("writes the export.document hook output and reports skipped hooks without failing", async () => {
    const writes: WriteExportRequest[] = [];
    const view: ExportControllerView = { setExportState: () => undefined };
    const controller = new ExportController({
      api: { resolveExport: async () => success(), writeExport: async (request) => { writes.push(request); return exported(); } },
      writing: new FakeWriting({ documentId: "a", text: "# A\n" }),
      view,
      modHooks: {
        // MOD-07: a failing hook does not stop the export.
        transformQuotes: async () => { throw new Error("no quotes expected"); },
        transformDocument: async (input) => ({ output: { ...input, text: `${input.text}<!-- mod -->\n` }, failures: [{ modId: "dev.example.bad", message: "boom" }] })
      }
    });
    await controller.exportMarkdown();
    expect(writes[0]?.text).toBe("# A\n<!-- mod -->\n");
    expect(controller.getState().message).toContain("MOD の整形 1 件は使えなかった");
  });

  it("exports the core text when a hook port throws", async () => {
    const writes: WriteExportRequest[] = [];
    const controller = new ExportController({
      api: { resolveExport: async () => success(), writeExport: async (request) => { writes.push(request); return exported(); } },
      writing: new FakeWriting({ documentId: "a", text: "# A\n" }),
      view: { setExportState: () => undefined },
      modHooks: {
        transformQuotes: async () => { throw new Error("x"); },
        transformDocument: async () => { throw new Error("ipc down"); }
      }
    });
    await controller.exportMarkdown();
    expect(writes[0]?.text).toBe("# A\n");
    expect(controller.getState().status).toBe("success");
  });
});

describe("citation notation at export (CNT-01)", () => {
  const source = adaptBookSource({ isbn13: "9780306406157", title: "開かれた作品", authors: ["エーコ"], publisher: "青土社", publishedDate: "1990" }) as IsbnBookSource;
  const marker = (id: string) => serializeQuoteRef({ quoteId: id, mode: "normal" });

  const resolveComposed = async (request: ResolveExportRequest): Promise<ResolveExportResult> => ({
    kind: "resolved",
    exportId: "export-1",
    documentId: request.documentId,
    revision: request.revision,
    resolution: {
      kind: "resolved",
      sources: [source],
      unresolved: [],
      resolved: ["q1", "q2", "hidden"].filter((id) => request.currentText.includes(marker(id))).map((id) => ({
        occurrence: { offset: request.currentText.indexOf(marker(id)), marker: marker(id), quoteRef: { quoteId: id, mode: "normal" as const } },
        quoteRef: { quoteId: id, mode: "normal" as const },
        quotation: {
          annotationId: id, captureId: `c-${id}`, pageId: `p-${id}`, sourcePageId: "sp", isbn13: source.identifiers.isbn13,
          title: "開かれた作品", authors: ["エーコ"], quote: `本文${id}`, pageLabel: "1", comment: "", reviewState: "APPROVED" as const, reviewedAtMs: 1
        },
        source
      })).sort((left, right) => left.occurrence.offset - right.occurrence.offset)
    }
  });

  // SYN-02: retreated parts leave Markdown, PDF and DOCX before quotations are resolved.
  it.each(["exportMarkdown", "exportPdf", "exportDocx"] as const)("%s decides the notation on the composed text without retreated parts", async (method) => {
    const parent = "# 親\n<!-- maginalia:synced-block v1 {\"target\":\"child.md\"} -->\n";
    const composed = `# 親\n\n%%退避 ${marker("hidden")}\n\n${marker("q1")}\n\n${marker("q2")}\n`;
    const write = vi.fn(async (_request: WriteExportRequest) => exported());
    const { controller, writing } = createHarness({
      writing: new FakeWriting({ documentId: "a", text: parent }),
      resolve: resolveComposed,
      write,
      compose: async () => ({ kind: "composed", text: composed })
    });

    await controller[method]();

    const text = write.mock.calls[0]![0].text;
    expect(text).toContain("> 本文q1\n\n（エーコ『開かれた作品』青土社、1990年、p.1）");
    expect(text).toContain("> 本文q2\n\n（エーコ 1990、p.1）");
    expect(text).not.toContain("退避");
    expect(text).not.toContain("本文hidden");
    expect(writing.getDocumentState()?.currentText).toBe(parent);
  });
});
