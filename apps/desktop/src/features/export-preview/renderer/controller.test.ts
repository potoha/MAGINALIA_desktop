import { describe, expect, it, vi } from "vitest";
import { createExportPresentationSettings } from "../../../export-presentation-settings";
import type { BuiltPreview } from "../shared/build-preview";
import { ExportPreviewController, type ExportPreviewViewPort, type PreviewDocumentSnapshot } from "./controller";

const settings = createExportPresentationSettings({});

function built(text: string): BuiltPreview {
  return { documentId: "d", revision: 1, html: `<p>${text}</p>`, issues: [] };
}

function setup(delay = 0) {
  const shown: { html: string; layout: string }[] = [];
  const view: ExportPreviewViewPort = {
    show: (value, layout) => { shown.push({ html: value.html, layout }); },
    showEmpty: vi.fn(),
    setBusy: vi.fn()
  };
  let document: PreviewDocumentSnapshot | null = { documentId: "d", revision: 1, currentText: "a" };
  const pending: (() => void)[] = [];
  let timer: (() => void) | null = null;
  const build = vi.fn(async (snapshot: PreviewDocumentSnapshot) => {
    if (delay > 0) await new Promise<void>((resolve) => pending.push(resolve));
    return built(snapshot.currentText);
  });
  const controller = new ExportPreviewController({
    view,
    getDocument: () => document,
    getSettings: () => settings,
    build,
    setTimer: (callback) => { timer = callback; return 1; },
    clearTimer: () => { timer = null; }
  });
  return {
    controller, shown, build, view,
    setDocument: (value: PreviewDocumentSnapshot | null) => { document = value; },
    fireTimer: () => { const callback = timer; timer = null; callback?.(); },
    hasTimer: () => timer !== null,
    release: () => pending.shift()?.()
  };
}

const flush = async (): Promise<void> => { for (let index = 0; index < 5; index += 1) await Promise.resolve(); };

describe("ExportPreviewController", () => {
  it("builds nothing while the preview is hidden, only remembers the change", async () => {
    const t = setup();
    t.controller.invalidate();
    await flush();
    expect(t.build).not.toHaveBeenCalled();
    expect(t.hasTimer()).toBe(false);
  });

  it("builds at once when opened and shows the result in the chosen layout", async () => {
    const t = setup();
    t.controller.setLayout("flow");
    await flush();
    expect(t.build).toHaveBeenCalledTimes(1);
    expect(t.shown).toEqual([{ html: "<p>a</p>", layout: "flow" }]);
  });

  it("reuses the build when switching between flow and pages", async () => {
    const t = setup();
    t.controller.setLayout("flow");
    await flush();
    t.controller.setLayout("pages");
    await flush();
    expect(t.build).toHaveBeenCalledTimes(1);
    expect(t.shown.map((entry) => entry.layout)).toEqual(["flow", "pages"]);
  });

  it("debounces changes: many invalidations make one build", async () => {
    const t = setup();
    t.controller.setLayout("flow");
    await flush();
    t.setDocument({ documentId: "d", revision: 2, currentText: "b" });
    t.controller.invalidate();
    t.controller.invalidate();
    t.controller.invalidate();
    expect(t.build).toHaveBeenCalledTimes(1);
    t.fireTimer();
    await flush();
    expect(t.build).toHaveBeenCalledTimes(2);
    expect(t.shown.at(-1)?.html).toBe("<p>b</p>");
  });

  it("drops the result of an older build that finishes after a newer request", async () => {
    const t = setup(1);
    t.controller.setLayout("flow");
    await flush();
    t.setDocument({ documentId: "d", revision: 2, currentText: "new" });
    t.controller.invalidate();
    t.fireTimer();
    await flush();
    // The first (stale) build completes last: its result must not be shown.
    t.release();
    await flush();
    expect(t.shown).toEqual([]);
    t.release();
    await flush();
    expect(t.shown).toEqual([{ html: "<p>new</p>", layout: "flow" }]);
  });

  it("shows an empty message when no document is open", async () => {
    const t = setup();
    t.setDocument(null);
    t.controller.setLayout("flow");
    await flush();
    expect(t.view.showEmpty).toHaveBeenCalled();
    expect(t.build).not.toHaveBeenCalled();
  });

  it("stops building and discards an in-flight result when hidden", async () => {
    const t = setup(1);
    t.controller.setLayout("flow");
    await flush();
    t.controller.setLayout(null);
    t.release();
    await flush();
    expect(t.shown).toEqual([]);
  });

  it("rebuilds when reopened after hiding an in-flight build", async () => {
    const t = setup(1);
    t.controller.setLayout("flow");
    await flush();
    t.controller.setLayout(null);
    t.release();
    await flush();
    expect(t.build).toHaveBeenCalledTimes(1);
    t.controller.setLayout("flow");
    await flush();
    expect(t.build).toHaveBeenCalledTimes(2);
    t.release();
    await flush();
    expect(t.shown).toEqual([{ html: "<p>a</p>", layout: "flow" }]);
  });

  it("cancels an in-flight build and clears busy when the document becomes null", async () => {
    const t = setup(1);
    t.controller.setLayout("flow");
    await flush();
    t.setDocument(null);
    t.controller.invalidate();
    t.fireTimer();
    await flush();
    expect(t.view.setBusy).toHaveBeenLastCalledWith(false);
    expect(t.view.showEmpty).toHaveBeenCalled();
    t.release();
    await flush();
    expect(t.shown).toEqual([]);
  });
});
