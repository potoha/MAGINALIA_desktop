import { afterEach, describe, expect, it } from "vitest";
import type { PanelCategoryHandle } from "../panel/category-provider";
import { createShortcutsCategory } from "./shortcuts-category";
import { createShortcutsDocument } from "./test-support";

// Fake DOM only: real click / focus behaviour and layout are NOT VERIFIED.

let handles: PanelCategoryHandle[] = [];
afterEach(() => {
  for (const handle of handles) handle.dispose();
  handles = [];
});

function mount(executeCommand?: (commandId: string) => unknown) {
  const rig = createShortcutsDocument();
  const category = createShortcutsCategory({
    keybindings: rig.keybindings,
    getContext: () => rig.context.value,
    platform: "windows",
    ...(executeCommand === undefined ? {} : { executeCommand })
  });
  handles.push(category.provider.mount({ document: rig.asDocument, container: rig.asContainer }));
  const toolbarButton = (action: string) => rig.one((e) => e.tagName === "button" && e.dataset.action === action);
  return { ...rig, toolbarButton };
}

// SET-09.
describe("shortcuts toolbar (SET-15 UI, SET-10 command dispatch)", () => {
  it("has a labelled toolbar whose buttons dispatch the shared command ids", () => {
    const calls: string[] = [];
    const t = mount((id) => { calls.push(id); });
    const toolbar = t.one((e) => e.getAttribute("role") === "toolbar")!;
    expect(toolbar.getAttribute("aria-label")).toBe("ショートカットのファイル操作");
    expect(t.toolbarButton("export-keybindings")!.textContent).toBe("ショートカットを書き出す");
    expect(t.toolbarButton("import-keybindings")!.textContent).toBe("ショートカットを読み込む");
    t.toolbarButton("export-keybindings")!.click();
    t.toolbarButton("import-keybindings")!.click();
    expect(calls).toEqual(["maginalia.settings.exportKeybindings", "maginalia.settings.importKeybindings"]);
  });

  it("a button is aria-disabled until its command settles, so it cannot start twice, and keeps focus (R3)", async () => {
    const finishers = new Map<string, () => void>();
    const calls: string[] = [];
    const t = mount((id) => { calls.push(id); return new Promise<void>((resolve) => { finishers.set(id, resolve); }); });
    const button = t.toolbarButton("import-keybindings")!;
    button.focus();
    button.click();
    // Not natively disabled: a disabled focused button would drop focus to the body.
    expect(button.disabled).toBeFalsy();
    expect(button.getAttribute("aria-disabled")).toBe("true");
    expect(t.doc.activeElement).toBe(button);
    button.click();
    t.toolbarButton("export-keybindings")!.click();
    expect(calls).toEqual(["maginalia.settings.importKeybindings", "maginalia.settings.exportKeybindings"]);
    finishers.get("maginalia.settings.importKeybindings")!();
    await Promise.resolve();
    await Promise.resolve();
    expect(button.getAttribute("aria-disabled")).toBeNull();
    expect(t.doc.activeElement).toBe(button);
    button.click();
    expect(calls).toHaveLength(3);
  });

  it("a command that throws re-enables the button", () => {
    const t = mount(() => { throw new Error("boom"); });
    const button = t.toolbarButton("export-keybindings")!;
    button.click();
    expect(button.disabled).toBeFalsy();
    expect(button.getAttribute("aria-disabled")).toBeNull();
  });

  it("is not shown when no command dispatcher is supplied", () => {
    const t = mount();
    expect(t.toolbarButton("export-keybindings")).toBeUndefined();
    expect(t.one((e) => e.getAttribute("role") === "toolbar")).toBeUndefined();
  });
});
