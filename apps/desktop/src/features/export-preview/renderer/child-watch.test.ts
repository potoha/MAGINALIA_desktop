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

describe("SyncedChildWatch schedule and late results", () => {
  const composed = (text: string) => ({ kind: "composed" as const, text });

  it("checks one at a time, waiting ten times as long as the last check took, at least 2 s", async () => {
    const delays: number[] = [];
    let next: (() => void) | null = null;
    let clock = 0;
    let takes = 0;
    const watch = new SyncedChildWatch({
      compose: async (text) => { clock += takes; return composed(text); },
      getDocument: () => ({ documentId: "d", currentText: "a" }),
      isShown: () => true,
      onChanged: () => {},
      now: () => clock,
      setTimer: (callback, ms) => { next = callback; delays.push(ms); return 1; }
    });
    await watch.compose("a", "d");
    watch.start();
    for (const duration of [500, 10]) {
      takes = duration;
      const callback: () => void = next!;
      next = null;
      callback();
      expect(next).toBeNull();
      await flush();
    }
    expect(delays).toEqual([2000, 5000, 2000]);
  });

  it("keeps the newest composition when an older one finishes later", async () => {
    const pending: ((value: string) => void)[] = [];
    let changed = 0;
    let immediate: string | null = null;
    const watch = new SyncedChildWatch({
      compose: () => immediate === null
        ? new Promise((resolve) => pending.push((value) => resolve(composed(value))))
        : Promise.resolve(composed(immediate)),
      getDocument: () => ({ documentId: "d", currentText: "a" }),
      isShown: () => true,
      onChanged: () => { changed += 1; }
    });
    const older = watch.compose("a", "d");
    const newer = watch.compose("a", "d");
    pending[1]!("new");
    await newer;
    pending[0]!("old");
    await older;
    immediate = "new";
    await watch.check();
    expect(changed).toBe(0);
  });

  it("asks for a rebuild after a composition failed", async () => {
    let fails = false;
    let changed = 0;
    const watch = new SyncedChildWatch({
      compose: async (text) => { if (fails) throw new Error("unreadable"); return composed(text); },
      getDocument: () => ({ documentId: "d", currentText: "a" }),
      isShown: () => true,
      onChanged: () => { changed += 1; }
    });
    await watch.compose("a", "d");
    fails = true;
    await expect(watch.compose("a", "d")).rejects.toThrow("unreadable");
    await watch.check();
    expect(changed).toBe(0);
    fails = false;
    await watch.check();
    expect(changed).toBe(1);
  });
});
