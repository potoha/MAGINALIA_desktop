import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createExportPresentationSettings } from "../../export-presentation-settings";
import type { ProjectDocumentType } from "../../project-metadata";
import { createManuscriptCountService, type ManuscriptCountDeps, type OpenProjectFile } from "./renderer/service";
import { countLine, countParts } from "./shared/snapshot";

const quote = (id: string) => `<!-- maginalia:quote-ref v1 ${id} -->`;
const file = (fileId: string, documentType: ProjectDocumentType, body: number) => ({ fileId, documentType, body, quotes: 0, notes: 0, unresolvedQuotes: 0 });

function setup(overrides: Partial<ManuscriptCountDeps> = {}) {
  const state = {
    document: { documentId: "d1", currentText: "本文です" } as { documentId: string; currentText: string } | null,
    open: [] as OpenProjectFile[],
    project: null as { projectId: string; fileIds: string[] } | null,
    settings: createExportPresentationSettings({}),
    shelf: new Map<string, string>()
  };
  const deps = {
    getDocument: () => state.document,
    expand: vi.fn(async (text: string) => text),
    resolveQuotes: vi.fn(async (text: string) => ({
      kind: "resolved", sources: [], unresolved: [],
      resolved: text.split("\n\n").flatMap((marker) => state.shelf.has(marker) ? [{ occurrence: { marker }, quoteRef: {}, quotation: { quote: state.shelf.get(marker) } }] : [])
    }) as never),
    quoteTextFor: (text: string) => ({ kind: "text", text }),
    getProject: () => state.project,
    openFiles: () => state.open,
    countProject: vi.fn(async () => ({ kind: "counted" as const, partial: false, files: [file("f1", "body", 100), file("f2", "memo", 50), file("f3", "draft", 10)] })),
    getSettings: () => state.settings,
    describeSettings: () => "A4 縦",
    measurePages: vi.fn(async () => 3),
    ...overrides
  } satisfies ManuscriptCountDeps;
  return { state, deps, service: createManuscriptCountService(deps) };
}

// MSC-01, MSC-02, MSC-03: the footer's numbers.
describe("the counter service", () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("shows a newly opened document at once and waits for a pause in typing", async () => {
    const { state, service } = setup();
    service.invalidate();
    await vi.advanceTimersByTimeAsync(0);
    expect(service.get().file).toMatchObject({ main: 4, genko: { sheets: 1, lastLine: 1 } });
    state.document = { documentId: "d1", currentText: "本文ですよ" };
    service.invalidate();
    await vi.advanceTimersByTimeAsync(200);
    expect(service.get().file?.main).toBe(4);
    await vi.advanceTimersByTimeAsync(200);
    expect(service.get().file?.main).toBe(5);
    state.document = null;
    service.invalidate();
    await vi.advanceTimersByTimeAsync(300);
    expect(countLine(service.get())).toBeUndefined();
    expect(countParts(service.get())).toEqual([]);
  });

  it("looks quotations up only when their markers or the Shelf change", async () => {
    const { state, deps, service } = setup();
    const [one, two] = [quote("one"), quote("two")];
    state.shelf.set(one, "引用");
    state.document = { documentId: "d1", currentText: `本文${one}` };
    service.invalidate();
    await vi.advanceTimersByTimeAsync(10);
    expect(service.get().file).toMatchObject({ quoteCount: 1, unresolvedQuotes: 0 });
    const quoted = service.get().file!.quotes;
    expect(quoted).toBeGreaterThan(0);
    state.document = { documentId: "d1", currentText: `本文を足す${one}` };
    service.invalidate();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(deps.resolveQuotes).toHaveBeenCalledTimes(1);
    state.document = { documentId: "d1", currentText: `本文を足す${one}${two}` };
    service.invalidate();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(deps.resolveQuotes).toHaveBeenCalledTimes(2);
    expect(service.get().file?.unresolvedQuotes).toBe(1);
    state.shelf.set(one, "長い引用");
    service.shelfChanged();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(service.get().file?.quotes).toBe(quoted + 2);
  });

  it("adds a Project up without memos, with what is on screen in place of the saved text", async () => {
    const { state, deps, service } = setup();
    state.project = { projectId: "p", fileIds: ["f1", "f2", "f3"] };
    state.open = [{ fileId: "f1", documentId: "d1", currentText: "本文です", savedText: "本文です" }];
    service.projectChanged();
    service.invalidate();
    await vi.advanceTimersByTimeAsync(10);
    expect(service.get().project).toMatchObject({ main: 14, byType: { memo: { files: 1, main: 50 } }, updating: false });
    service.projectChanged();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(deps.countProject).toHaveBeenCalledTimes(1);
    // Saving counts the files once more, after two seconds.
    state.open = [{ ...state.open[0]!, savedText: "本文" }];
    service.invalidate();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(deps.countProject).toHaveBeenCalledTimes(2);
    state.project = null;
    service.projectChanged();
    await vi.advanceTimersByTimeAsync(10);
    expect(service.get().project).toBeNull();
  });

  it("counts pages only when asked and calls them old after a change, until the change is undone", async () => {
    const { state, deps, service } = setup();
    service.invalidate();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(deps.measurePages).not.toHaveBeenCalled();
    expect(service.get().file?.pages.state).toBe("none");
    await service.countPages();
    expect(service.get().file?.pages).toMatchObject({ state: "ready", count: 3, stale: false });
    state.document = { documentId: "d1", currentText: "本文ですよ" };
    service.invalidate();
    await vi.advanceTimersByTimeAsync(400);
    expect(service.get().file?.pages).toMatchObject({ state: "ready", count: 3, stale: true });
    expect(countParts(service.get())[1]).toMatchObject({ label: "3 ページ", dim: true });
    state.document = { documentId: "d1", currentText: "本文です" };
    service.invalidate();
    await vi.advanceTimersByTimeAsync(400);
    expect(service.get().file?.pages.stale).toBe(false);
    state.settings = createExportPresentationSettings({ paperSize: "B5" });
    service.invalidate();
    await vi.advanceTimersByTimeAsync(400);
    expect(service.get().file?.pages.stale).toBe(true);
  });

  it("calls pages old when only a synced child or a quotation changed", async () => {
    let child = "子";
    const { state, service } = setup({ expand: async (text) => text + child });
    state.document = { documentId: "d1", currentText: "親\n\n<!-- maginalia:synced-block v1 x -->\n\n" };
    service.invalidate();
    await vi.advanceTimersByTimeAsync(10);
    service.pagesKnown(state.document, state.settings, 2);
    expect(service.get().file?.pages).toMatchObject({ count: 2, stale: false });
    child = "子が長くなった";
    service.invalidate();
    await vi.advanceTimersByTimeAsync(400);
    expect(service.get().file?.pages.stale).toBe(true);
  });

  it("drops the answer of a replaced request and tells why counting failed", async () => {
    const answers: { resolve: (pages: number) => void; reject: (error: Error) => void }[] = [];
    const { service } = setup({ measurePages: () => new Promise((resolve, reject) => answers.push({ resolve, reject })) });
    service.invalidate();
    await vi.advanceTimersByTimeAsync(10);
    const first = service.countPages();
    const second = service.countPages();
    expect(countParts(service.get())[1]?.label).toBe("数えています…");
    answers[0]!.resolve(9);
    await first;
    expect(service.get().file?.pages.state).toBe("measuring");
    answers[1]!.reject(new Error("組版できませんでした"));
    await second;
    expect(service.get().file?.pages).toMatchObject({ state: "error", count: null, message: "組版できませんでした" });
  });

  it("writes one line", async () => {
    const { state, service } = setup();
    state.document = { documentId: "d1", currentText: "字".repeat(1_234) };
    service.invalidate();
    await vi.advanceTimersByTimeAsync(10);
    expect(countLine(service.get())).toBe("1,234 字・原稿用紙 4 枚");
    service.pagesKnown(state.document, state.settings, 2);
    expect(countLine(service.get())).toBe("1,234 字・原稿用紙 4 枚・2 ページ");
  });
});
