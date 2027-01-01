// 仕様: WBN-12
import { describe, expect, it } from "vitest";
import type { ExoFileReadResult, ExoStorageLocation } from "@maginalia/exo-protocol";
import { dropMissingPanels, type MissingPanel } from "./adjust";
import { BUNDLED_LAYOUTS, bundledDock, type BundledLayoutId } from "./bundled";
import { createLayoutFile, layoutSignature, serializeLayout } from "./format";
import {
  MESSAGE_KEPT, MISSING_NOTICE_MS, SAVE_DELAY_MS, brokenMessage, createLayoutPersistence, tooNewMessage
} from "./persistence";
import type { DockLayout, WindowEntry } from "./types";

const of = (id: BundledLayoutId): DockLayout => bundledDock(BUNDLED_LAYOUTS[id], 1200, 800);
const file = (id: BundledLayoutId): string => serializeLayout(createLayoutFile(of(id), { scope: "project" }));
const same = (a: DockLayout, b: DockLayout): boolean => layoutSignature(a) === layoutSignature(b);
const keyOf = (location: ExoStorageLocation, name: string): string => `${location.scope === "app" ? "app" : location.projectId}/${name}`;

function setup(files: Record<string, string> = {}, project: string | null = "a") {
  const store = new Map(Object.entries(files));
  const writes: string[] = [];
  const notices: string[] = [];
  let current = project;
  let projectListener: (id: string | null) => void = () => undefined;
  let dockListener: () => void = () => undefined;
  let known = ["workspace", "outline", "library", "references", "properties", "record", "intake", "preflight"];
  let now = of("writing");
  let failApply = false;
  let clock = 0;
  let open: readonly WindowEntry[] = [];
  const timers = new Map<number, { at: number; run: () => void }>();
  let nextTimer = 1;

  const persistence = createLayoutPersistence({
    storage: {
      currentProject: () => current,
      onDidChangeProject: (listener) => { projectListener = listener; return () => undefined; },
      async readFile(location, name): Promise<ExoFileReadResult> {
        const text = store.get(keyOf(location, name));
        return text === undefined ? { kind: "missing" } : { kind: "ok", text };
      },
      async writeFile(location, name, text) {
        writes.push(keyOf(location, name));
        store.set(keyOf(location, name), text);
        return true;
      },
      async quarantineFile(location, name) {
        const key = keyOf(location, name);
        store.set(key.replace(".json", ".broken-x.json"), store.get(key)!);
        store.delete(key);
        return true;
      }
    },
    dock: {
      capture: () => now,
      apply(layout): { missing: readonly MissingPanel[] } {
        if (failApply) { failApply = false; throw new Error("dockview"); }
        const result = dropMissingPanels(layout, new Set(known));
        now = result.dock;
        dockListener();
        return { missing: result.missing };
      },
      reset() { now = of("writing"); dockListener(); },
      panelIds: () => known,
      onDidChange(listener) { dockListener = listener; return () => { dockListener = () => undefined; }; }
    },
    windows: {
      capture: () => open,
      apply(entries) { open = entries; dockListener(); return { missing: [] }; }
    },
    notify: (message) => notices.push(message),
    setTimer: (run, ms) => { const id = nextTimer++; timers.set(id, { at: clock + ms, run }); return id; },
    clearTimer: (id) => { timers.delete(id as number); }
  });

  /** Lets promises settle and runs every timer due within `ms`. */
  const tick = async (ms = 0): Promise<void> => {
    const end = clock + ms;
    for (;;) {
      for (let i = 0; i < 20; i += 1) await Promise.resolve();
      const due = [...timers].filter(([, timer]) => timer.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (due === undefined) break;
      clock = due[1].at;
      timers.delete(due[0]);
      due[1].run();
    }
    clock = end;
  };
  return {
    persistence, store, writes, notices, tick,
    now: () => now,
    windows: () => open,
    setWindows(entries: readonly WindowEntry[]) { open = entries; dockListener(); },
    arrange(id: BundledLayoutId) { now = of(id); dockListener(); },
    show(dock: DockLayout) { now = dock; dockListener(); },
    switchTo(id: string | null) { current = id; projectListener(id); },
    /** The window changed Projects but has not told anyone yet. */
    silentlySwitch(id: string | null) { current = id; },
    breakApply() { failApply = true; },
    setKnown(ids: string[]) { known = ids; },
    addKnown(id: string) { known = [...known, id]; dockListener(); },
    async start() { void persistence.start(); await tick(1000); }
  };
}

// NWN-09: the Project's windows are saved and restored.
describe("layout persistence", () => {
  const inWindow: readonly WindowEntry[] = [{ id: "w1", panels: ["library"], active: "library", bounds: { x: 1, y: 2, width: 400, height: 300 }, returnTo: { group: "r1", index: 0 } }];
  const withWindow = (): string => serializeLayout(createLayoutFile(of("manuscript"), { scope: "project", windows: inWindow }));

  it("opens the Project's windows without writing, and writes when one is moved or closed", async () => {
    const t = setup({ "a/layout.json": withWindow() });
    await t.start();
    expect(t.windows()).toEqual(inWindow);
    await t.tick(5000);
    expect(t.writes).toEqual([]);
    t.setWindows([{ ...inWindow[0]!, bounds: { x: 50, y: 2, width: 400, height: 300 } }]);
    await t.tick(SAVE_DELAY_MS);
    expect(t.store.get("a/layout.json")).toContain('"x": 50');
    t.setWindows([]);
    await t.tick(SAVE_DELAY_MS);
    expect(t.writes).toHaveLength(2);
    expect(t.store.get("a/layout.json")).toContain('"windows": []');
  });

  it("swaps the windows with the Project, the reset and the undo", async () => {
    const t = setup({ "a/layout.json": withWindow() });
    await t.start();
    t.switchTo("b");
    await t.tick(1000);
    expect(t.windows()).toEqual([]);
    t.switchTo("a");
    await t.tick(1000);
    expect(t.windows()).toEqual(inWindow);
    expect(t.persistence.current()!.windows).toEqual(inWindow);
    const reset = t.persistence.resetToDefault();
    await t.tick(1000);
    await reset;
    expect(t.windows()).toEqual([]);
    const undo = t.persistence.undo();
    await t.tick(1000);
    await undo;
    expect(t.windows()).toEqual(inWindow);
  });

  it("applies the Project's layout and writes nothing until it is changed", async () => {
    const t = setup({ "a/layout.json": file("collecting") });
    await t.start();
    expect(same(t.now(), of("collecting"))).toBe(true);
    await t.tick(5000);
    expect(t.writes).toEqual([]);
    expect(t.notices).toEqual([]);
  });

  it("saves one second after the last change", async () => {
    const t = setup();
    await t.start();
    t.arrange("manuscript");
    await t.tick(SAVE_DELAY_MS - 1);
    t.arrange("collecting");
    await t.tick(SAVE_DELAY_MS - 1);
    expect(t.writes).toEqual([]);
    await t.tick(1);
    expect(t.writes).toEqual(["a/layout.json"]);
    expect(t.store.get("a/layout.json")).toContain("intake");
  });

  it("keeps each Project's own, and never writes a waiting change into the next one", async () => {
    const t = setup({ "b/layout.json": file("proofreading") });
    await t.start();
    t.arrange("manuscript");
    await t.tick(100);
    // The window switches Projects before the save is due; the dock even changes before the news arrives.
    t.silentlySwitch("b");
    t.arrange("collecting");
    t.switchTo("b");
    await t.tick(5000);
    expect(t.writes).toEqual(["a/layout.json"]);
    expect(t.store.get("a/layout.json")).toBe(serializeLayout(createLayoutFile(of("manuscript"), { name: "執筆", scope: "project", panelIds: ["workspace", "outline", "library", "references", "properties", "record", "intake", "preflight"] })));
    expect(t.store.get("b/layout.json")).toBe(file("proofreading"));
    expect(same(t.now(), of("proofreading"))).toBe(true);
    t.switchTo("a");
    await t.tick(5000);
    expect(same(t.now(), of("manuscript"))).toBe(true);
    expect(t.writes).toEqual(["a/layout.json"]);
  });

  it("uses the user's default for a Project without one, else the bundled 執筆", async () => {
    const t = setup({ "app/default-layout.json": file("proofreading") });
    await t.start();
    expect(same(t.now(), of("proofreading"))).toBe(true);
    const bare = setup();
    await bare.start();
    expect(same(bare.now(), of("writing"))).toBe(true);
    expect([...t.writes, ...bare.writes]).toEqual([]);
  });

  it("keeps the Workdesk's layout with the application", async () => {
    const t = setup({}, null);
    await t.start();
    t.arrange("manuscript");
    await t.tick(SAVE_DELAY_MS);
    expect(t.writes).toEqual(["app/layout.json"]);
    expect(t.store.get("app/layout.json")).toContain("\"scope\": \"app\"");
  });

  it("flushes on demand and on dispose", async () => {
    const t = setup();
    await t.start();
    t.arrange("manuscript");
    await t.persistence.flush();
    expect(t.writes).toEqual(["a/layout.json"]);
    t.arrange("collecting");
    t.persistence.dispose();
    await t.tick();
    expect(t.writes).toEqual(["a/layout.json", "a/layout.json"]);
  });

  it("starts with the default when the file is broken or too new, keeps the file and says so once", async () => {
    for (const [text, message] of [["{ broken", brokenMessage("layout.json")], [file("manuscript").replace('"version": 1', '"version": 9'), tooNewMessage("layout.json")]] as const) {
      const t = setup({ "a/layout.json": text });
      await t.start();
      expect(t.notices).toEqual([message]);
      expect(t.store.get("a/layout.broken-x.json")).toBe(text);
      expect(same(t.now(), of("writing"))).toBe(true);
      expect(t.writes).toEqual([]);
    }
  });

  it("treats a dockview failure like a broken file", async () => {
    const t = setup({ "a/layout.json": file("manuscript") });
    t.breakApply();
    await t.start();
    expect(t.notices).toEqual([brokenMessage("layout.json")]);
    expect(t.store.has("a/layout.broken-x.json")).toBe(true);
    expect(same(t.now(), of("writing"))).toBe(true);
  });

  it("never overwrites a file it could not read", async () => {
    const t = setup();
    const broken = createLayoutPersistence({
      storage: {
        currentProject: () => "a", onDidChangeProject: () => () => undefined,
        readFile: async () => ({ kind: "error", message: "x" }),
        writeFile: async () => { throw new Error("must not write"); },
        quarantineFile: async () => false
      },
      dock: { capture: () => t.now(), apply: () => ({ missing: [] }), reset: () => undefined, panelIds: () => [], onDidChange: (listener) => { listener(); return () => undefined; } },
      notify: (message) => t.notices.push(message),
      setTimer: (run) => { queueMicrotask(run); return 0; },
      clearTimer: () => undefined
    });
    await broken.start();
    await broken.flush();
    expect(t.notices).toEqual([MESSAGE_KEPT]);
  });

  it("skips a removed MOD's panel with one notice, leaves the file alone, and restores it if the MOD turns up", async () => {
    const withMod = createLayoutFile({
      ...of("manuscript"),
      grid: { ...of("manuscript").grid, root: { type: "branch", size: 800, data: [
        { type: "leaf", size: 900, data: { id: "1", views: ["doc:none"], activeView: "doc:none" } },
        { type: "leaf", size: 300, data: { id: "2", views: ["mod.sample.view"], activeView: "mod.sample.view" } }
      ] } },
      panels: { ...of("manuscript").panels, "mod.sample.view": { id: "mod.sample.view", contentComponent: "natural.panel", tabComponent: "natural.tab", title: "見本" } }
    }, { scope: "project" });
    const t = setup({ "a/layout.json": serializeLayout(withMod) });
    await t.start();
    await t.tick(MISSING_NOTICE_MS);
    expect(t.notices).toEqual(["見つからなかったパネル: 見本"]);
    await t.tick(5000);
    expect(t.writes).toEqual([]);
    t.addKnown("mod.sample.view");
    expect(same(t.now(), withMod.dock)).toBe(true);
    await t.tick(5000);
    expect(t.writes).toEqual([]);
  });

  it("can go back to the default, which is then saved for the Project", async () => {
    const t = setup({ "a/layout.json": file("manuscript"), "app/default-layout.json": file("collecting") });
    await t.start();
    await t.persistence.resetToDefault();
    await t.tick(SAVE_DELAY_MS);
    expect(same(t.now(), of("collecting"))).toBe(true);
    expect(t.writes).toEqual(["a/layout.json"]);
  });

  it("switches because the person asked, saves the name with it, and can be undone", async () => {
    const t = setup({ "a/layout.json": file("collecting") });
    const started = t.persistence.start();
    // Asked while the Project is still opening: the Project's layout comes first.
    const asked = t.persistence.replace({ name: "原稿だけ", dock: of("manuscript") });
    await t.tick(5000);
    await started;
    expect(await asked).toEqual({ applied: true });
    expect(same(t.now(), of("manuscript"))).toBe(true);
    expect(t.persistence.name()).toBe("原稿だけ");
    await t.tick(SAVE_DELAY_MS);
    expect(JSON.parse(t.store.get("a/layout.json")!)).toMatchObject({ name: "原稿だけ", scope: "project" });
    expect(await t.persistence.undo()).toEqual({ applied: true });
    expect(same(t.now(), of("collecting"))).toBe(true);
  });

  it("keeps the old arrangement when the new one cannot be restored", async () => {
    const t = setup({ "a/layout.json": file("collecting") });
    await t.start();
    t.breakApply();
    expect(await t.persistence.replace({ name: "x", dock: of("manuscript") })).toEqual({ applied: false });
    expect(same(t.now(), of("collecting"))).toBe(true);
    expect(t.persistence.name()).not.toBe("x");
    await t.tick(5000);
    expect(t.writes).toEqual([]);
  });

  it("does not call a panel missing when its MOD is only slow to load", async () => {
    const dock: DockLayout = { ...of("manuscript"), grid: of("collecting").grid, panels: of("collecting").panels };
    const t = setup({ "a/layout.json": serializeLayout(createLayoutFile(dock, { scope: "project" })) });
    t.setKnown(["workspace", "library", "references"]);
    await t.start();
    t.addKnown("intake");
    await t.tick(MISSING_NOTICE_MS * 2);
    expect(t.notices).toEqual([]);
    expect(same(t.now(), dock)).toBe(true);
    expect(t.writes).toEqual([]);
  });

  it("goes on saving after two resets at once, and a later choice wins over an earlier reset", async () => {
    const t = setup({ "a/layout.json": file("manuscript") });
    await t.start();
    const both = Promise.all([t.persistence.resetToDefault(), t.persistence.resetToDefault(), t.persistence.replace({ name: "引用集め", dock: of("collecting") })]);
    await t.tick(5000);
    expect((await both).map((result) => result.applied)).toEqual([true, true, true]);
    expect(same(t.now(), of("collecting"))).toBe(true);
    const before = t.writes.length;
    t.arrange("proofreading");
    await t.tick(SAVE_DELAY_MS);
    expect(t.writes.length).toBe(before + 1);
  });

  it("saves a small change of width, but not the shift a resized window makes", async () => {
    const t = setup({ "a/layout.json": file("collecting") });
    await t.start();
    const wider = (by: number, width: number): DockLayout => bundledDock({ ...BUNDLED_LAYOUTS.collecting, leftWidth: 260 + by }, width, 800);
    t.show(wider(0, 1500));
    await t.tick(5000);
    expect(t.writes).toEqual([]);
    t.show(wider(20, 1500));
    await t.tick(5000);
    expect(t.writes).toEqual(["a/layout.json"]);
  });

  it("carries the windows of a file along", async () => {
    const windows = [{ id: "w1", panels: ["library"] }];
    const t = setup({ "a/layout.json": serializeLayout(createLayoutFile(of("collecting"), { scope: "project", windows })) });
    await t.start();
    t.arrange("manuscript");
    await t.tick(SAVE_DELAY_MS);
    expect(JSON.parse(t.store.get("a/layout.json")!).windows).toEqual(windows);
  });

  it("never undoes into another Project", async () => {
    const t = setup({ "a/layout.json": file("collecting"), "b/layout.json": file("proofreading") });
    await t.start();
    await t.persistence.replace({ name: "原稿だけ", dock: of("manuscript") });
    t.switchTo("b");
    await t.tick(5000);
    expect(await t.persistence.undo()).toEqual({ applied: false });
    expect(same(t.now(), of("proofreading"))).toBe(true);
  });
});
