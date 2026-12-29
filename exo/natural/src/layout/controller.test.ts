// 仕様: WBN-11
import { describe, expect, it, vi } from "vitest";
import type { ExoFileReadResult } from "@maginalia/exo-protocol";
import { BUNDLED_LAYOUTS, bundledDock } from "./bundled";
import { createLayoutController } from "./controller";
import { createLayoutFile, layoutSignature, parseLayout, serializeLayout } from "./format";
import type { NamedDock } from "./persistence";
import { parseWorkspaces, serializeWorkspaces } from "./workspaces";

const dockOf = (id: keyof typeof BUNDLED_LAYOUTS) => bundledDock(BUNDLED_LAYOUTS[id], 1200, 800);
const fileOf = (id: keyof typeof BUNDLED_LAYOUTS, name: string) => createLayoutFile(dockOf(id), { name, scope: "app" });

function setup(files: Record<string, string> = {}, options: { readFails?: boolean; confirm?: boolean } = {}) {
  const store = new Map(Object.entries(files));
  const notices: string[] = [];
  const asked: string[] = [];
  const exported: { fileName: string; extension: string; text: string }[] = [];
  let picked: ExoFileReadResult | { kind: "cancelled" } = { kind: "cancelled" };
  let shown: NamedDock = { name: "執筆", dock: dockOf("writing") };
  let before: NamedDock | null = null;
  let writable = true;
  let undoAction: (() => void) | undefined;
  const replace = async (next: NamedDock) => { before = shown; shown = next; return { applied: true }; };
  const layouts = createLayoutController({
    storage: {
      async readFile(_location, name) {
        if (options.readFails === true) return { kind: "error", message: "x" };
        const text = store.get(name);
        return text === undefined ? { kind: "missing" } : { kind: "ok", text };
      },
      async writeFile(_location, name, text) { if (writable) store.set(name, text); return writable; },
      async quarantineFile(_location, name) { store.set(`broken:${name}`, store.get(name)!); store.delete(name); return true; },
      async exportFile(request) { exported.push(request); return "saved"; },
      importFile: async () => picked
    },
    persistence: {
      name: () => shown.name,
      current: (name) => createLayoutFile(shown.dock, { name: name ?? shown.name, scope: "app" }),
      replace,
      rename: (name) => { shown = { ...shown, name }; },
      undo: async () => (before === null ? { applied: false } : replace(before)),
      resetToDefault: () => replace({ name: "執筆", dock: dockOf("writing") })
    },
    size: () => ({ width: 1200, height: 800 }),
    notify: (message, action) => { notices.push(message); undoAction = action?.run; },
    confirm: async (_title, message) => { asked.push(message); return options.confirm ?? true; }
  });
  return {
    layouts, store, notices, asked, exported,
    shown: () => shown,
    pick: (value: typeof picked) => { picked = value; },
    lock: () => { writable = false; },
    pressUndo: () => undoAction?.()
  };
}

describe("natural layouts", () => {
  it("lists the bundled ones first and marks the current one", async () => {
    const t = setup({ "workspaces.json": serializeWorkspaces([fileOf("collecting", "調べもの")]) });
    await t.layouts.start();
    expect(t.layouts.list().map((entry) => entry.name)).toEqual(["執筆", "引用集め", "校正", "原稿だけ", "調べもの"]);
    expect(t.layouts.list().filter((entry) => entry.current).map((entry) => entry.name)).toEqual(["執筆"]);
    await t.layouts.switchTo("調べもの");
    expect(layoutSignature(t.shown().dock)).toBe(layoutSignature(dockOf("collecting")));
    await t.layouts.switchTo("ない配置");
    expect(t.notices).toEqual(["配置「ない配置」はありません"]);
  });

  it("saves, renames and removes the person's own, never a bundled one", async () => {
    const t = setup();
    await t.layouts.start();
    expect(await t.layouts.save(" 夜の配置 ")).toBe(true);
    expect(t.layouts.currentName()).toBe("夜の配置");
    expect(await t.layouts.save("校正")).toBe(false);
    expect(await t.layouts.save("  ")).toBe(false);
    expect(await t.layouts.rename("夜の配置", "執筆")).toBe(false);
    expect(await t.layouts.rename("執筆", "朝")).toBe(false);
    expect(await t.layouts.rename("夜の配置", "朝")).toBe(true);
    expect(parseWorkspaces(t.store.get("workspaces.json")!)!.layouts.map((layout) => layout.name)).toEqual(["朝"]);
    expect(t.layouts.currentName()).toBe("朝");
    await t.layouts.remove("執筆");
    expect(t.asked).toEqual([]);
    await t.layouts.remove("朝");
    expect(t.asked).toHaveLength(1);
    expect(t.layouts.list()).toHaveLength(4);
    expect(t.layouts.currentName()).toBe("");
  });

  it("asks before replacing or removing, and keeps everything when the answer is no", async () => {
    const saved = serializeWorkspaces([fileOf("collecting", "夜")]);
    const t = setup({ "workspaces.json": saved }, { confirm: false });
    await t.layouts.start();
    expect(await t.layouts.save("夜")).toBe(false);
    await t.layouts.remove("夜");
    t.pick({ kind: "ok", text: serializeLayout(fileOf("manuscript", "x")) });
    await t.layouts.importLayout("screen");
    expect(t.asked).toHaveLength(3);
    expect(t.store.get("workspaces.json")).toBe(saved);
    expect(t.shown().name).toBe("執筆");
  });

  it("keeps the list as it was when it cannot be written", async () => {
    const t = setup();
    await t.layouts.start();
    t.lock();
    expect(await t.layouts.save("夜")).toBe(false);
    expect(t.layouts.list()).toHaveLength(4);
    expect(t.notices).toEqual(["配置の一覧を保存できませんでした"]);
  });

  it("keeps the original when the list is broken in part or altogether, and never writes over an unreadable one", async () => {
    const good = fileOf("collecting", "夜");
    const mixed = JSON.stringify([good, { format: "other" }]);
    const t = setup({ "workspaces.json": mixed });
    await t.layouts.start();
    expect(t.store.get("broken:workspaces.json")).toBe(mixed);
    expect(parseWorkspaces(t.store.get("workspaces.json")!)!.layouts.map((layout) => layout.name)).toEqual(["夜"]);
    expect(t.notices).toHaveLength(1);

    const broken = setup({ "workspaces.json": "{" });
    await broken.layouts.start();
    expect(broken.store.get("broken:workspaces.json")).toBe("{");
    expect(await broken.layouts.save("朝")).toBe(true);

    const unreadable = setup({ "workspaces.json": mixed }, { readFails: true });
    await unreadable.layouts.start();
    expect(await unreadable.layouts.save("朝")).toBe(false);
    expect(unreadable.store.get("workspaces.json")).toBe(mixed);
  });

  it("exports what is on screen and reads it back the same", async () => {
    const t = setup();
    await t.layouts.start();
    await t.layouts.switchTo("校正");
    await t.layouts.exportLayout();
    expect(t.exported[0]).toMatchObject({ fileName: "校正", extension: "maginalia-layout.json" });
    const other = setup();
    await other.layouts.start();
    other.pick({ kind: "ok", text: t.exported[0]!.text });
    await other.layouts.importLayout("screen");
    expect(layoutSignature(other.shown().dock)).toBe(layoutSignature(dockOf("proofreading")));
    other.pressUndo();
    await Promise.resolve();
    expect(layoutSignature(other.shown().dock)).toBe(layoutSignature(dockOf("writing")));
    expect(parseLayout(t.exported[0]!.text).kind).toBe("ok");
  });

  it("adds an imported file to the list under a free name, and refuses files that are not layouts", async () => {
    const t = setup();
    await t.layouts.start();
    t.pick({ kind: "ok", text: serializeLayout(fileOf("collecting", "校正")) });
    await t.layouts.importLayout("list");
    await t.layouts.importLayout("list");
    expect(t.layouts.list().slice(4).map((entry) => entry.name)).toEqual(["校正 2", "校正 3"]);
    expect(t.shown().name).toBe("執筆");
    t.pick({ kind: "ok", text: "{}" });
    await t.layouts.importLayout("screen");
    expect(t.asked).toEqual([]);
    expect(t.notices.at(-1)).toContain("壊れている");
  });

  it("makes what is on screen the default", async () => {
    const t = setup();
    await t.layouts.start();
    await t.layouts.switchTo("原稿だけ");
    await t.layouts.makeDefault();
    const parsed = parseLayout(t.store.get("default-layout.json")!);
    expect(parsed.kind === "ok" && layoutSignature(parsed.layout.dock)).toBe(layoutSignature(dockOf("manuscript")));
  });
});

describe("natural layouts: exporting a saved layout", () => {
  it("keeps its panel windows and closed panels", async () => {
    const windows = [{ id: "w1", panels: ["library"], active: "library" }];
    const saved = { ...createLayoutFile(dockOf("manuscript"), { name: "別窓", scope: "app", windows }), closed: ["record"] };
    const t = setup({ "workspaces.json": serializeWorkspaces([saved]) });
    await t.layouts.start();
    await t.layouts.exportLayout("別窓");
    const parsed = parseLayout(t.exported[0]!.text);
    expect(parsed.kind === "ok" && [parsed.layout.windows, parsed.layout.closed, parsed.layout.scope]).toEqual([windows, ["record"], "app"]);
  });

  it("tells a screen of its own what it says, with the action", async () => {
    const t = setup();
    const heard = vi.fn();
    const off = t.layouts.onDidNotify(heard);
    await t.layouts.reset();
    expect(heard).toHaveBeenCalledWith("配置を初期に戻しました", expect.objectContaining({ label: "元に戻す" }));
    off();
    await t.layouts.save("校正");
    expect(heard).toHaveBeenCalledOnce();
  });
});
