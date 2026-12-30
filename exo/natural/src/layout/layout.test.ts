// 仕様: WBN-08, WBN-11
import { describe, expect, it } from "vitest";
import { TAB_COMPONENT } from "../tab";
import { clampLayout, dropMissingPanels, fillDocuments, paneRegions } from "./adjust";
import { BUNDLED_LAYOUTS, bundledDock } from "./bundled";
import { createLayoutFile, layoutSignature, parseLayout, sanitizeDock, serializeLayout } from "./format";
import { fromGrid, isLeaf, leaves, shapeOf } from "./tree";
import { LAYOUT_TAB_COMPONENT, type DockLayout, type GridNode } from "./types";

const DOC = "doc:6f1c2a9e-1111-4222-8333-444455556666";

const leaf = (views: string[], size: number, extra: object = {}): GridNode =>
  ({ type: "leaf", size, data: { id: views.join("+"), views, activeView: views[0]! }, ...extra });
const branch = (size: number, ...data: GridNode[]): GridNode => ({ type: "branch", size, data });
/** A 1200x800 window; the root is side by side. */
const dock = (root: GridNode, floatingGroups?: unknown[]): DockLayout => {
  const raw = { grid: { root, width: 1200, height: 800, orientation: "HORIZONTAL" }, panels: {}, ...(floatingGroups ? { floatingGroups } : {}) };
  return sanitizeDock(raw)!;
};
const shape = (layout: DockLayout): string => shapeOf(fromGrid(layout.grid));
const sizes = (layout: DockLayout): Record<string, number> =>
  Object.fromEntries(leaves(fromGrid(layout.grid)).map((entry) => [entry.leaf.views.join("+"), entry.size]));
const allViews = (layout: DockLayout): string[] => leaves(fromGrid(layout.grid)).flatMap((entry) => entry.leaf.views).sort();

describe("layout files", () => {
  it("round-trips", () => {
    const layout = createLayoutFile(bundledDock(BUNDLED_LAYOUTS.writing, 1440, 840), { scope: "project", name: "執筆", panelIds: ["workspace", "screen"] });
    const parsed = parseLayout(serializeLayout(layout));
    expect(parsed).toEqual({ kind: "ok", layout });
    expect(layout.closed).toEqual(["screen"]);
    expect(layout.format).toBe("maginalia-exo-layout");
    expect(layout.version).toBe(1);
    expect(LAYOUT_TAB_COMPONENT).toBe(TAB_COMPONENT);
  });

  it("exports no paths, file names, personal information, focus or selection", () => {
    const raw = {
      activeGroup: "2",
      popoutGroups: [{ data: { id: "9", views: ["outline"] } }],
      edgeGroups: {},
      owner: "山田太郎",
      grid: {
        width: 1200, height: 800, orientation: "HORIZONTAL", maximizedNode: { location: [0] },
        root: { type: "branch", size: 800, data: [
          { type: "leaf", size: 300, data: { id: "1", views: ["workspace"], activeView: "workspace", path: "C:\\Users\\taro\\原稿" } },
          { type: "leaf", size: 900, data: { id: "2", views: [DOC, `${DOC}~2`, "doc:other"], activeView: `${DOC}~2` } }
        ] }
      },
      panels: {
        workspace: { id: "workspace", title: "ファイル", params: { root: "C:\\Users\\taro", query: "秘密" }, contentComponent: "natural.panel" },
        [DOC]: { id: DOC, title: "離婚の相談.md", contentComponent: "natural.document" }
      },
      selection: { start: 1, end: 2 }
    };
    const text = serializeLayout(createLayoutFile(sanitizeDock(raw)!, { scope: "project" }));
    for (const secret of ["6f1c2a9e", "taro", "山田", "秘密", "離婚", "C:\\\\", "activeGroup", "popoutGroups", "edgeGroups", "selection", "focus", "params", "maximizedNode", "doc:other"]) {
      expect(text, secret).not.toContain(secret);
    }
    expect(text).toContain("doc:none");
    expect(text).toContain("ファイル");
  });

  it("says what is broken or too new", () => {
    const good = JSON.parse(serializeLayout(createLayoutFile(bundledDock(BUNDLED_LAYOUTS.manuscript, 1200, 800), { scope: "app" })));
    expect(parseLayout("{").kind).toBe("broken");
    expect(parseLayout("null").kind).toBe("broken");
    expect(parseLayout("").kind).toBe("broken");
    expect(parseLayout(JSON.stringify({ ...good, format: "other" })).kind).toBe("broken");
    expect(parseLayout(JSON.stringify({ ...good, exo: "classic" })).kind).toBe("broken");
    expect(parseLayout(JSON.stringify({ ...good, version: 2, dock: "anything" }))).toEqual({ kind: "too-new", version: 2 });
    expect(parseLayout(JSON.stringify({ ...good, dock: { grid: { root: { type: "leaf" } } } })).kind).toBe("broken");
    expect(parseLayout(JSON.stringify({ ...good, dock: { ...good.dock, grid: { ...good.dock.grid, root: { type: "branch", size: 1, data: [{ type: "leaf", size: 1, data: { id: "1", views: ["../x"] } }] } } } })).kind).toBe("broken");
    expect(parseLayout(`\uFEFF${JSON.stringify(good)}`).kind).toBe("ok");
  });

  it("ignores frame ids and window pixels when telling arrangements apart", () => {
    const one = bundledDock(BUNDLED_LAYOUTS.writing, 1200, 800);
    expect(layoutSignature(bundledDock(BUNDLED_LAYOUTS.writing, 1200, 800))).toBe(layoutSignature(one));
    const scaled = JSON.parse(JSON.stringify(one, (key, value) => (key === "size" || key === "width" || key === "height" ? value * 2 : value))) as DockLayout;
    expect(layoutSignature(scaled)).toBe(layoutSignature(one));
    expect(layoutSignature(bundledDock(BUNDLED_LAYOUTS.collecting, 1200, 800))).not.toBe(layoutSignature(one));
  });
});

describe("pane limits", () => {
  it("leaves an allowed arrangement as it is", () => {
    for (const bundled of Object.values(BUNDLED_LAYOUTS)) {
      const layout = bundledDock(bundled, 1440, 840);
      expect(clampLayout(layout), bundled.name).toEqual(layout);
    }
  });

  it("puts a fourth side section and side-by-side side frames into tabs, losing nothing", () => {
    const layout = dock(branch(800,
      branch(300, leaf(["a"], 200), leaf(["b"], 200), leaf(["c"], 200), leaf(["d"], 100), leaf(["e"], 100)),
      leaf([DOC], 600),
      leaf(["f"], 150), leaf(["g"], 150)));
    const clamped = clampLayout(layout);
    expect(shape(clamped)).toBe("h[v[(a)(b)(c,d,e)](doc:none)v[(f)(g)]]");
    expect(allViews(clamped)).toEqual(allViews(layout));
  });

  it("keeps one bottom frame, under the documents only, no taller than a third of them", () => {
    const split = dock(branch(800, leaf(["a"], 300), branch(900, leaf([DOC], 400), branch(400, leaf(["b"], 450), leaf(["c"], 450)))));
    const clamped = clampLayout(split);
    expect(shape(clamped)).toBe("h[(a)v[(doc:none)(b,c)]]");
    expect(sizes(clamped)).toMatchObject({ "doc:none": 600, "b+c": 200 });

    const tall = clampLayout(dock(branch(800, branch(1200, leaf([DOC], 500), leaf(["b"], 300)))));
    expect(sizes(tall)).toEqual({ "doc:none": 600, b: 200 });

    // A bottom pane running under the side panes too.
    const under = sanitizeDock({
      grid: { width: 1200, height: 800, orientation: "VERTICAL", root: branch(1200, branch(600, leaf(["a"], 300), leaf([DOC], 900)), leaf(["b"], 200)) },
      panels: {}
    })!;
    const fixed = clampLayout(under);
    expect(shape(fixed)).toBe("h[(a)v[(doc:none)(b)]]");
    expect(paneRegions(fixed)).toEqual(new Map([["a", "left"], ["b", "bottom"]]));
  });

  it("moves a panel out of the document frames and documents out of floating windows", () => {
    const clamped = clampLayout(dock(
      branch(800, leaf([DOC, "a"], 1200)),
      [{ data: { id: "f", views: ["doc:x", "b"], activeView: "b" }, position: { left: 1, top: 2, width: 300, height: 200 } }]
    ));
    expect(shape(clamped)).toBe("h[(doc:none)(a)]");
    expect(clamped.floatingGroups).toEqual([{ data: { id: "f", views: ["b"], activeView: "b" }, position: { left: 1, top: 2, width: 300, height: 200 } }]);
  });

  it("remembers which pane was hidden", () => {
    const layout = dock(branch(800, leaf(["a"], 300, { visible: false }), branch(900, leaf([DOC], 800), leaf(["b"], 150, { visible: false }))));
    const clamped = clampLayout(layout);
    expect(clamped).toEqual(layout);
    expect(paneRegions(clamped)).toEqual(new Map([["a", "left"], ["b", "bottom"]]));
  });
});

describe("panels that are gone", () => {
  it("skips them, keeps the rest and names them", () => {
    const raw = dock(branch(800, leaf(["mod.sample.view"], 300), leaf([DOC], 600), leaf(["library", "mod.sample.other"], 300)));
    const titled = { ...raw, panels: { ...raw.panels, "mod.sample.view": { ...raw.panels["mod.sample.view"]!, title: "MOD の画面" } } };
    const { dock: present, missing } = dropMissingPanels(titled, new Set(["library"]));
    expect(missing).toEqual([{ id: "mod.sample.view", title: "MOD の画面" }, { id: "mod.sample.other", title: "mod.sample.other" }]);
    expect(shape(present)).toBe("h[(doc:none)(library)]");
    expect(Object.keys(present.panels).sort()).toEqual(["doc:none", "library"]);
  });

  it("survives losing every panel, floating ones too", () => {
    const raw = dock(branch(800, leaf(["mod.a.v"], 300), leaf([DOC], 900)), [{ data: { id: "f", views: ["mod.b.v"] }, position: { width: 1, height: 1 } }]);
    const { dock: present } = dropMissingPanels(raw, new Set());
    expect(shape(present)).toBe("h[(doc:none)]");
    expect(present.floatingGroups).toBeUndefined();
    expect(present.grid.root.type).toBe("branch");
  });
});

describe("documents", () => {
  const split = bundledDock(BUNDLED_LAYOUTS.proofreading, 1200, 800);

  it("fills the first frame with every open document and the others with the active one", () => {
    const filled = fillDocuments(split, ["one", "two"], "two");
    const documents = leaves(fromGrid(filled.grid)).filter((entry) => entry.leaf.views[0]!.startsWith("doc:"));
    expect(documents.map((entry) => [entry.leaf.views, entry.leaf.activeView])).toEqual([
      [["doc:one", "doc:two"], "doc:two"],
      [["doc:two~2"], "doc:two~2"]
    ]);
    expect(Object.keys(filled.panels)).not.toContain("doc:none");
  });

  it("keeps the frames empty while nothing is open", () => {
    expect(fillDocuments(split, [], undefined)).toBe(split);
  });
});

describe("bundled layouts", () => {
  it("are the four of design 6.3, within the limits", () => {
    expect(Object.values(BUNDLED_LAYOUTS).map((entry) => entry.name)).toEqual(["執筆", "引用集め", "校正", "原稿だけ"]);
    const manuscript = bundledDock(BUNDLED_LAYOUTS.manuscript, 1200, 800);
    expect(Object.keys(manuscript.panels)).toEqual(["doc:none"]);
    expect(isLeaf(fromGrid(manuscript.grid))).toBe(false);
  });

  it("never leaves a document frame hidden", () => {
    const hidden = dock(branch(800, leaf(["workspace"], 300, { visible: false }), leaf([DOC], 900, { visible: false })));
    expect(leaves(fromGrid(clampLayout(hidden).grid)).map((entry) => entry.hidden)).toEqual([true, false]);
  });
});
