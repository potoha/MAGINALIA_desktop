import { describe, expect, it } from "vitest";
import { treeRows } from "./shared/history-rows";
import { addStep, createTree, joinSplices, parseTree, pruneTree, serializeTree, spliceBetween, textAt } from "./shared/history-tree";
import { createTreeKeeper, type EditStep, type TreeSurface } from "./renderer/tree-keeper";
import type { DocumentHistoryPreloadApi } from "./shared/preload-api";

const apply = (text: string, s: { from: number; del: string; ins: string }) => text.slice(0, s.from) + s.ins + text.slice(s.from + s.del.length);

/** An editor that only reports what a keeper listens to. */
function editor(start = "") {
  let text = start;
  const listeners = new Set<(step: EditStep) => void>();
  const change = (next: string, kind: EditStep["kind"] = "edit", joined = false) => {
    const before = text;
    text = next;
    for (const listener of listeners) listener({ ...spliceBetween(before, next), kind, joined, before: () => before, after: () => next });
  };
  const surface: TreeSurface = {
    onStep: (listener) => { listeners.add(listener); return () => listeners.delete(listener); },
    body: () => text,
    writeBody: (next) => { change(next); return true; }
  };
  return { surface, change, open: (next: string) => { text = next; } };
}

function memory(): DocumentHistoryPreloadApi {
  const trees = new Map<string, string>();
  return { readTree: async (id: string) => trees.get(id) ?? null, writeTree: async ({ sessionId, tree }) => { trees.set(sessionId, tree); } } as DocumentHistoryPreloadApi;
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
const labels = (rows: ReturnType<typeof treeRows>) => rows.map((row) => `${"  ".repeat(row.kind === "more" ? 0 : row.depth)}${row.kind === "step" ? `${row.current ? "*" : ""}${row.label}` : row.kind === "branch" ? `${row.expanded ? "v" : ">"}${row.steps}` : "more"}`);

describe("history tree (#74)", () => {
  it("joins two changes into one, whatever their order in the text", () => {
    const cases = [["abcdef", "abXcdef", "abXcdYef"], ["abcdef", "abcdeZ", "Qcde"], ["abcdef", "abf", "abgf"], ["", "a", "ab"]];
    for (const [a, b, c] of cases) {
      const joined = joinSplices(spliceBetween(a!, b!), spliceBetween(b!, c!), b!);
      expect(apply(a!, joined)).toBe(c);
    }
  });

  it("DHI-11: keeps the abandoned branch, and reaches every state from any other", async () => {
    const page = editor("一");
    const keeper = createTreeKeeper({ surface: page.surface, api: () => null, now: () => 0 });
    keeper.enter("a");
    await settle();
    page.change("一二");
    page.change("一二三");
    page.change("一二", "undo");
    page.change("一二四");
    expect(labels(keeper.rows()!.rows)).toEqual(["*「四」を追加", "  >1", "「二」を追加", "はじめの状態"]);
    keeper.toggle(3);
    expect(labels(keeper.rows()!.rows)).toEqual(["*「四」を追加", "  v1", "  「三」を追加", "「二」を追加", "はじめの状態"]);
    for (const [node, text] of [[3, "一二三"], [1, "一"], [4, "一二四"], [2, "一二"]] as const) {
      expect(keeper.jump(node)).toBe(true);
      expect(page.surface.body()).toBe(text);
    }
    // Going somewhere adds no step, and the line last visited is the straight one.
    expect(keeper.rows()!.steps).toBe(3);
    expect(labels(keeper.rows()!.rows)[0]).toBe("「四」を追加");
  });

  it("makes one node of what the editor takes back at once", async () => {
    const page = editor("");
    const keeper = createTreeKeeper({ surface: page.surface, api: () => null, now: () => 0 });
    keeper.enter("a");
    await settle();
    page.change("か");
    page.change("漢", "edit", true);
    page.change("漢字", "edit", true);
    expect(keeper.rows()!.steps).toBe(1);
    page.change("", "undo");
    expect(labels(keeper.rows()!.rows)).toEqual(["「漢字」を追加", "*はじめの状態"]);
  });

  it("DHI-12: is the same tree after closing, with a change made elsewhere as a step of its own", async () => {
    const api = memory();
    const first = editor("本文");
    const before = createTreeKeeper({ surface: first.surface, api: () => api, now: () => 0 });
    before.enter("a");
    await settle();
    first.change("本文。");
    await before.persist();
    const second = editor("本文。追記");
    const after = createTreeKeeper({ surface: second.surface, api: () => api, now: () => 0 });
    after.enter("a");
    // Typed before the stored tree was read: it goes below it.
    second.change("本文。追記！");
    await settle();
    expect(labels(after.rows()!.rows)).toEqual(["*「！」を追加", "ほかで変わった: 「追記」を追加", "「。」を追加", "はじめの状態"]);
    expect(after.jump(1)).toBe(true);
    expect(second.surface.body()).toBe("本文");
  });

  it("DHI-12: drops side branches first, then the beginning, and stays readable", () => {
    const tree = createTree(0);
    let text = "";
    const write = (next: string, at: number) => { addStep(tree, spliceBetween(text, next), () => text, at); text = next; };
    write("a", 1);
    write("ab", 2);
    tree.current = 2;
    text = "a";
    for (let at = 3; at < 12; at += 1) write(`${text}c`, at);
    pruneTree(tree, 6);
    expect(tree.nodes.size).toBeLessThanOrEqual(6);
    expect(tree.nodes.has(3)).toBe(false);
    const root = [...tree.nodes.values()].find((node) => node.parent === null)!;
    expect(textAt(tree, text, root.id)).toBe(text.slice(0, text.length - (tree.nodes.size - 1)));
    const read = parseTree(serializeTree(tree, text, 1e6)!)!;
    expect(read.text).toBe(text);
    expect(textAt(read.tree, read.text, tree.current)).toBe(text);
  });

  it("returns null from textAt and leaves the document untouched in jump when the splice does not match", async () => {
    const page = editor("ABCDEF");
    const keeper = createTreeKeeper({ surface: page.surface, api: () => null, now: () => 0 });
    keeper.enter("a");
    await settle();
    page.change("ABCDEFGHI");

    // Simulate the surface text being replaced behind the tree's back (e.g. backup receive without observer).
    const tree = createTree(0);
    addStep(tree, spliceBetween("ABCDEF", "ABCDEFGHI"), () => "ABCDEF", 1);
    const mismatched = "別の端末の長い本文\n二行目";
    expect(textAt(tree, mismatched, 1)).toBeNull();
    expect(textAt(tree, "短", 1)).toBeNull();

    page.open(mismatched);
    expect(keeper.jump(1)).toBe(false);
    expect(page.surface.body()).toBe(mismatched);
  });
});
