import { describe, expect, it } from "vitest";
import { createExportPresentationSettings } from "../../../export-presentation-settings";
import { ExportPreviewController } from "./controller";
import { SyncedChildWatch } from "./child-watch";

const settings = createExportPresentationSettings({});
const flush = async (): Promise<void> => { for (let index = 0; index < 10; index += 1) await Promise.resolve(); };

/** A parent with one synced block; `disk` is the child file, which something outside the app may rewrite. */
function setup() {
  const disk = { child: "子の本文", missing: false };
  const shown: string[] = [];
  let timer: (() => void) | null = null;
  let builds = 0;
  const document = { documentId: "parent", revision: 1, currentText: "親 [[子.md]]" };
  const watch = new SyncedChildWatch({
    compose: async (text) => disk.missing
      ? { kind: "blocked", message: "missing" }
      : { kind: "composed", text: `${text}\n${disk.child}` },
    getDocument: () => document,
    isShown: () => controller.getLayout() !== null,
    onChanged: () => controller.invalidate()
  });
  const controller: ExportPreviewController = new ExportPreviewController({
    view: { show: (built) => { shown.push(built.html); }, showEmpty: () => {}, setBusy: () => {} },
    getDocument: () => document,
    getSettings: () => settings,
    build: async (snapshot) => {
      builds += 1;
      const projection = await watch.compose(snapshot.currentText, snapshot.documentId);
      return { documentId: "parent", revision: 1, issues: [], html: projection.kind === "composed" ? projection.text : projection.message };
    },
    setTimer: (callback) => { timer = callback; return 1; },
    clearTimer: () => { timer = null; }
  });
  return {
    disk, shown, watch, controller, document,
    builds: () => builds,
    hasTimer: () => timer !== null,
    fireTimer: () => { const callback = timer; timer = null; callback?.(); }
  };
}

// PRV-05: a synced block's child changed outside the app raises no document, setting or quotation event.
describe("SyncedChildWatch", () => {
  it("rebuilds, debounced, when the child file changed outside the app", async () => {
    const t = setup();
    t.controller.setLayout("flow");
    await flush();
    t.disk.child = "外で直した本文";
    await t.watch.check();
    expect(t.builds()).toBe(1);
    t.fireTimer();
    await flush();
    expect(t.shown.at(-1)).toContain("外で直した本文");
  });

  it("does not rebuild when the children are unchanged, and asks once per change", async () => {
    const t = setup();
    t.controller.setLayout("pages");
    await flush();
    await t.watch.check();
    expect(t.hasTimer()).toBe(false);
    t.disk.missing = true;
    await t.watch.check();
    expect(t.hasTimer()).toBe(true);
    t.fireTimer();
    await flush();
    await t.watch.check();
    expect(t.hasTimer()).toBe(false);
    expect(t.builds()).toBe(2);
  });

  it("builds nothing while hidden and catches up after the preview is opened again", async () => {
    const t = setup();
    t.controller.setLayout("flow");
    await flush();
    t.controller.setLayout(null);
    t.disk.child = "隠れている間の変更";
    await t.watch.check();
    expect(t.hasTimer()).toBe(false);
    expect(t.builds()).toBe(1);
    t.controller.setLayout("flow");
    await t.watch.check();
    t.fireTimer();
    await flush();
    expect(t.shown.at(-1)).toContain("隠れている間の変更");
  });

  it("leaves a changed parent to the other triggers", async () => {
    const t = setup();
    t.controller.setLayout("flow");
    await flush();
    t.document.currentText = "親を直した";
    t.disk.child = "別の本文";
    await t.watch.check();
    expect(t.hasTimer()).toBe(false);
  });
});
