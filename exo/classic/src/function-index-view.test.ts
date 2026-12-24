import { describe, expect, it, vi } from "vitest";
import { FakeDocument, type FakeElement } from "./fake-dom";
import type { IndexCommand } from "./function-index";
import { mountFunctionIndexView } from "./function-index-view";

// DOM is a hand-made fake: real rendering of <details>/focus is NOT VERIFIED.
function rig(initial: IndexCommand[], disabled: string[] = []) {
  const doc = new FakeDocument();
  const host = doc.createElement("div");
  const state = { all: initial, disabled };
  const listeners = new Set<() => void>();
  const source = {
    listAll: () => state.all,
    listEnabled: () => state.all.filter((c) => !state.disabled.includes(c.id))
  };
  const execute = vi.fn();
  const view = mountFunctionIndexView({
    host: host as unknown as HTMLElement,
    source,
    execute,
    onDidChange: (l) => { listeners.add(l); return () => { listeners.delete(l); }; }
  });
  const buttons = (): FakeElement[] => host.findAll((e) => e.tagName === "button");
  return { doc, host, state, listeners, execute, view, buttons };
}

const CMDS: IndexCommand[] = [
  { id: "maginalia.editor.bold", title: "太字" },
  { id: "maginalia.document.save", title: "保存" },
  { id: "maginalia.document.close", title: "閉じる" },
  { id: "maginalia.x.hidden", title: "内部", visibility: "internal" }
];

describe("function index view", () => {
  it("labels the section 機能一覧 and renders details groups with buttons", () => {
    const r = rig(CMDS);
    const section = r.host.children[0]!;
    const heading = r.host.findAll((e) => e.tagName === "h3")[0]!;
    expect(heading.textContent).toBe("機能一覧");
    expect(section.getAttribute("aria-labelledby")).toBe(heading.id);
    expect(r.host.findAll((e) => e.tagName === "details").length).toBe(2);
    expect(r.buttons().every((b) => b.type === "button")).toBe(true);
  });

  it("clicking every enabled button calls execute with its id; disabled ones are inert", () => {
    const r = rig(CMDS, ["maginalia.document.close"]);
    const clicked: string[] = [];
    for (const b of r.buttons()) {
      const before = r.execute.mock.calls.length;
      b.click();
      if (r.execute.mock.calls.length > before) clicked.push(b.dataset.exoCommandId!);
    }
    expect(clicked.sort()).toEqual(["maginalia.document.save", "maginalia.editor.bold"]);
    expect(r.execute.mock.calls.map((c) => c[0]).sort()).toEqual(clicked);
    expect(r.buttons().find((b) => b.dataset.exoCommandId === "maginalia.document.close")?.disabled).toBe(true);
    expect(r.buttons().some((b) => b.dataset.exoCommandId === "maginalia.x.hidden")).toBe(false);
  });

  it("re-renders on change so later-added (MOD) commands appear, and dispose unsubscribes", () => {
    const r = rig(CMDS);
    expect(r.buttons().some((b) => b.dataset.exoCommandId === "maginalia.mod.hello")).toBe(false);
    r.state.all = [...CMDS, { id: "maginalia.mod.hello", title: "こんにちは" }];
    for (const l of r.listeners) l();
    const added = r.buttons().find((b) => b.dataset.exoCommandId === "maginalia.mod.hello");
    expect(added?.textContent).toBe("こんにちは");
    added!.click();
    expect(r.execute).toHaveBeenCalledWith("maginalia.mod.hello");
    r.view.dispose();
    expect(r.listeners.size).toBe(0);
    expect(r.host.children.length).toBe(0);
  });

  it("does not rebuild the DOM when nothing visible changed", () => {
    const r = rig(CMDS);
    const before = r.buttons();
    for (const l of r.listeners) l();
    r.view.render();
    const after = r.buttons();
    expect(after.length).toBe(before.length);
    expect(after.every((b, i) => b === before[i])).toBe(true);
  });

  it("restores focus to the same command id and keeps opened groups after a real change", () => {
    const r = rig(CMDS);
    const details = r.host.findAll((e) => e.tagName === "details");
    details[0]!.setAttribute("open", "");
    const openLabel = details[0]!.dataset.exoGroup!;
    const target = r.buttons().find((b) => b.dataset.exoCommandId === "maginalia.document.save")!;
    target.focus();
    expect(r.doc.activeElement).toBe(target);
    r.state.all = [...CMDS, { id: "maginalia.mod.hello", title: "こんにちは" }];
    for (const l of r.listeners) l();
    const again = r.buttons().find((b) => b.dataset.exoCommandId === "maginalia.document.save")!;
    expect(again).not.toBe(target);
    expect(r.doc.activeElement).toBe(again);
    const reopened = r.host.findAll((e) => e.tagName === "details" && e.attributes.has("open"));
    expect(reopened.map((d) => d.dataset.exoGroup)).toEqual([openLabel]);
  });

  it("uses unique heading ids, mounts style once, and falls back focus to summary when a button disables", () => {
    const first = rig(CMDS);
    const second = rig(CMDS);
    const h1 = first.host.findAll((e) => e.tagName === "h3")[0]!;
    const h2 = second.host.findAll((e) => e.tagName === "h3")[0]!;
    expect(h1.id).not.toBe(h2.id);

    const styleBefore = first.host.findAll((e) => e.tagName === "style")[0]!;
    const save = first.buttons().find((b) => b.dataset.exoCommandId === "maginalia.document.save")!;
    save.focus();
    first.state.disabled = ["maginalia.document.save"];
    for (const l of first.listeners) l();
    expect(first.host.findAll((e) => e.tagName === "style")).toEqual([styleBefore]);
    expect(first.doc.activeElement?.tagName).toBe("summary");
    expect(first.doc.activeElement?.dataset.exoGroup).toBe("文書");
  });
});
