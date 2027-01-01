import { afterEach, describe, expect, it } from "vitest";
import type { PanelCategoryHandle } from "../panel/category-provider";
import { createCheatsheetCategory } from "./cheatsheet-category";
import { CHEATSHEET_CATEGORY_ID, CHEATSHEET_CATEGORY_LABEL, NO_MATCH_TEXT } from "./shortcuts-model";
import { createShortcutsDocument, fire } from "./test-support";

// Fake DOM only; see test-support.ts for what is NOT VERIFIED.

let handles: PanelCategoryHandle[] = [];
afterEach(() => {
  for (const handle of handles) handle.dispose();
  handles = [];
});

function mount() {
  const rig = createShortcutsDocument();
  const provider = createCheatsheetCategory({ keybindings: rig.keybindings, getContext: () => rig.context.value, platform: "windows" });
  handles.push(provider.mount({ document: rig.asDocument, container: rig.asContainer }));
  return { ...rig, provider };
}

// SET-09.
describe("cheat sheet category", () => {
  it("is its own category, separate from the editable shortcuts", () => {
    const rig = mount();
    expect(rig.provider.id).toBe(CHEATSHEET_CATEGORY_ID);
    expect(rig.provider.label).toBe(CHEATSHEET_CATEGORY_LABEL);
    expect(rig.all((e) => e.tagName === "input" && e.getAttribute("data-shortcut-recorder") !== null)).toHaveLength(0);
    expect(rig.all((e) => e.tagName === "button")).toHaveLength(0);
  });

  it("lists the commands enabled in the current context with their current and default chords", () => {
    const rig = mount();
    const ids = rig.all((e) => e.tagName === "article").map((e) => e.dataset.commandId);
    expect(ids.sort()).toEqual(["maginalia.document.save", "maginalia.editor.toggleBold", "maginalia.test.alpha", "maginalia.workbench.showCommandPalette"].sort());
    expect(rig.row("maginalia.document.save")!.textContent).toContain("現在: Ctrl+S");
    expect(rig.row("maginalia.test.alpha")!.textContent).toContain("現在: 未割り当て");
    expect(rig.row("maginalia.test.alpha")!.textContent).toContain("既定: なし");
  });

  it("filters by command name or id and shows an empty state", () => {
    const rig = mount();
    rig.search().value = "太字";
    fire(rig.search(), "input", { isComposing: false });
    expect(rig.rowIds()).toEqual(["maginalia.editor.toggleBold"]);
    rig.search().value = "zzz";
    fire(rig.search(), "input", { isComposing: false });
    expect(rig.container.textContent).toContain(NO_MATCH_TEXT);
  });

  it("filters by the current chord (displayed and stored forms)", () => {
    const rig = mount();
    rig.keybindings.setBinding("maginalia.editor.toggleBold", "Mod+Shift+F9");
    for (const text of ["Ctrl+Shift+F9", "ctrl+shift+f9", "Mod+Shift+F9"]) {
      rig.search().value = text;
      fire(rig.search(), "input", { isComposing: false });
      expect(rig.rowIds(), text).toEqual(["maginalia.editor.toggleBold"]);
    }
  });

  it("shows a changed chord", () => {
    const rig = mount();
    rig.keybindings.setBinding("maginalia.editor.toggleBold", "Mod+Alt+B");
    expect(rig.row("maginalia.editor.toggleBold")!.textContent).toContain("現在: Ctrl+Alt+B");
  });

  it("stops updating after dispose", () => {
    const rig = mount();
    for (const handle of handles.splice(0)) handle.dispose();
    rig.keybindings.setBinding("maginalia.editor.toggleBold", "Mod+Alt+B");
    expect(rig.row("maginalia.editor.toggleBold")!.textContent).toContain("現在: Ctrl+B");
  });
});
