import { describe, expect, it } from "vitest";
import { createUndoKeeper, type UndoSurface } from "./renderer/undo-keeper";
import { parseUndo, serializeUndo, type UndoSnapshot } from "./shared/undo-snapshot";

const steps = (text: string, done: readonly unknown[] = [1]): UndoSnapshot => ({ text, history: { done, undone: [] } });

function setup(stored: Record<string, string> = {}) {
  let inEditor: UndoSnapshot | null = null;
  let branch: (value: { readonly tip: string; readonly base: string } | Promise<{ readonly tip: string; readonly base: string } | null>) => void = () => undefined;
  const branches: { sessionId: string; text: string }[] = [];
  const waiting: (() => void)[] = [];
  let slow = false;
  let now = 0;
  const surface: UndoSurface = {
    takeUndo: () => inEditor,
    restoreUndo: (snapshot) => { inEditor = snapshot; return true; },
    onBranchLeft: (listener) => { branch = listener as typeof branch; return () => undefined; }
  };
  const keeper = createUndoKeeper({
    surface,
    now: () => now,
    api: () => ({
      list: async () => ({ kind: "listed", entries: [], failing: false }),
      read: async () => ({ kind: "read", text: "" }),
      keepCurrent: async () => ({ kind: "kept" }),
      keepBranch: async (request) => { branches.push(request); },
      readUndo: async (id) => { if (slow) await new Promise<void>((resolve) => waiting.push(resolve)); return stored[id] ?? null; },
      writeUndo: async ({ sessionId, snapshot }) => { stored[sessionId] = snapshot; },
      readTree: async () => null,
      writeTree: async () => undefined
    })
  });
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    keeper, stored, branches, settle,
    type: (snapshot: UndoSnapshot | null) => { inEditor = snapshot; },
    editor: () => inEditor,
    branch: (tip: string, base: string) => branch({ tip, base }),
    branchAsync: (pending: Promise<{ readonly tip: string; readonly base: string } | null>) => branch(pending),
    advance: (ms: number) => { now += ms; },
    slow: () => { slow = true; },
    answer: () => waiting.splice(0).forEach((resolve) => resolve())
  };
}

describe("undo per document (#74)", () => {
  it("DHI-08: gives each document its own steps back when its tab is shown again", async () => {
    const target = setup();
    target.keeper.enter("甲");
    await target.settle();
    target.type(steps("甲の本文"));
    target.keeper.leave("甲");
    target.type(null);
    target.keeper.enter("乙");
    await target.settle();
    expect(target.editor()).toBeNull();
    target.keeper.leave("乙");
    target.keeper.enter("甲");
    expect(target.editor()?.text).toBe("甲の本文");
  });

  it("DHI-08: reads the steps of an earlier sitting, and never writes over them while they are being read", async () => {
    const target = setup({ 甲: serializeUndo(steps("前回"))! });
    target.slow();
    target.keeper.enter("甲");
    await target.keeper.persist();
    target.keeper.leave("甲");
    expect(parseUndo(target.stored.甲!)?.text).toBe("前回");
    target.keeper.enter("甲");
    target.answer();
    await target.settle();
    expect(target.editor()?.text).toBe("前回");
  });

  it("keeps newer steps when the person typed before the stored ones arrived", async () => {
    const target = setup({ 甲: serializeUndo(steps("前回"))! });
    target.slow();
    target.keeper.enter("甲");
    target.type(steps("今回"));
    target.answer();
    await target.settle();
    expect(target.editor()?.text).toBe("今回");
  });

  it("writes at most every 20 seconds while saving, and at once at quit", async () => {
    const target = setup();
    target.keeper.enter("甲");
    await target.settle();
    target.type(steps("一"));
    target.keeper.saved("甲");
    expect(target.stored.甲).toBeUndefined();
    target.advance(20_000);
    target.keeper.saved("甲");
    expect(parseUndo(target.stored.甲!)?.text).toBe("一");
    target.type(steps("二"));
    await target.keeper.persist();
    expect(parseUndo(target.stored.甲!)?.text).toBe("二");
  });

  it("DHI-10: keeps the end of an abandoned branch, but not a corrected slip", () => {
    const target = setup();
    target.keeper.enter("甲");
    target.branch(`本文${"あ".repeat(20)}`, "本文");
    target.branch("本文あ", "本文");
    expect(target.branches).toEqual([{ sessionId: "甲", text: `本文${"あ".repeat(20)}` }]);
  });

  it("binds an async abandoned branch to the originating document even after a tab switch", async () => {
    const target = setup();
    target.keeper.enter("甲");
    await target.settle();
    let resolveBranch!: (value: { readonly tip: string; readonly base: string } | null) => void;
    target.branchAsync(new Promise((resolve) => { resolveBranch = resolve; }));
    target.keeper.leave("甲");
    target.keeper.enter("乙");
    await target.settle();
    resolveBranch({ tip: `文書Aの消える分岐の本文${"あ".repeat(20)}`, base: "文書A" });
    await target.settle();
    expect(target.branches).toEqual([{ sessionId: "甲", text: `文書Aの消える分岐の本文${"あ".repeat(20)}` }]);
  });

  it("DHI-09: opens a document without steps when the stored ones cannot be read", async () => {
    const target = setup({ 甲: "broken" });
    target.keeper.enter("甲");
    await target.settle();
    expect(target.editor()).toBeNull();
  });

  it("lets the oldest steps go to fit, and refuses what is not a snapshot", () => {
    const json = serializeUndo(steps("本文", ["古".repeat(100), "中", "新"]), 120)!;
    expect(parseUndo(json)?.history.done).toEqual(["新"]);
    expect(serializeUndo(steps("本文", []))).toBeNull();
    for (const broken of ["", "null", "{}", '{"version":2,"text":"","history":{"done":[],"undone":[]}}']) expect(parseUndo(broken)).toBeNull();
  });
});
