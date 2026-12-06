import { afterEach, describe, expect, it } from "vitest";
import type { PanelCategoryHandle } from "../panel/category-provider";
import { createShortcutsCategory, isShortcutRecordingTarget } from "./shortcuts-category";
import { createShortcutsDocument, press } from "./test-support";

// U7a review fixes. Fake DOM only: real window capture order, blur-on-hide and native menus are NOT VERIFIED.

const SAVE = "maginalia.document.save";
const BOLD = "maginalia.editor.toggleBold";
const PALETTE = "maginalia.workbench.showCommandPalette";
const ALPHA = "maginalia.test.alpha";

let handles: PanelCategoryHandle[] = [];
afterEach(() => {
  for (const handle of handles) handle.dispose();
  handles = [];
});

function mount(options: Parameters<typeof createShortcutsDocument>[0] = {}) {
  const rig = createShortcutsDocument(options);
  const category = createShortcutsCategory({ keybindings: rig.keybindings, getContext: () => rig.context.value, platform: "windows" });
  const handle = category.provider.mount({ document: rig.asDocument, container: rig.asContainer });
  handles.push(handle);
  return { ...rig, category, handle };
}
type Rig = ReturnType<typeof mount>;
type Recorder = ReturnType<Rig["recorder"]>;
const asTarget = (element: unknown): EventTarget => element as EventTarget;
const conflictText = (rig: Rig, commandId: string): string | undefined => rig.row(commandId)!.find((e) => e.className === "shortcuts-conflict")?.textContent;

describe("global handlers skip the chord being recorded (review 1)", () => {
  /** Mimics window capture handlers, which run before the target's own keydown handler. */
  function dispatchKey(target: Recorder, key: string, init: { ctrlKey?: boolean; shiftKey?: boolean } = {}): string[] {
    const ran: string[] = [];
    const captureHandlers: Array<(event: { target: unknown; key: string }) => void> = [
      () => { ran.push("dummy-capture"); },
      (event) => {
        ran.push("global-capture");
        if (isShortcutRecordingTarget(asTarget(event.target))) return;
        if (event.key === "s") ran.push("run:save");
      }
    ];
    for (const handler of captureHandlers) handler({ target, key });
    press(target, key, init);
    return ran;
  }

  it("is true only for an armed recorder (data-recording=true)", () => {
    const rig = mount();
    expect(isShortcutRecordingTarget(null)).toBe(false);
    expect(isShortcutRecordingTarget(asTarget(rig.recorder(ALPHA)))).toBe(false);
    rig.focus(rig.recorder(ALPHA));
    expect(isShortcutRecordingTarget(asTarget(rig.recorder(ALPHA)))).toBe(true);
    expect(isShortcutRecordingTarget(asTarget(rig.search()))).toBe(false);
  });

  it("keeps Ctrl+S away from the global handler while armed, and lets it run after Esc leaves focus on the input", () => {
    const rig = mount();
    rig.focus(rig.recorder(ALPHA));
    const during = dispatchKey(rig.recorder(ALPHA), "s", { ctrlKey: true });
    expect(during).toEqual(["dummy-capture", "global-capture"]);
    expect(conflictText(rig, ALPHA)).toContain("「保存」");

    press(rig.recorder(ALPHA), "Escape");
    const after = rig.recorder(ALPHA);
    expect(rig.doc.activeElement).toBe(after);
    expect(isShortcutRecordingTarget(asTarget(after))).toBe(false);
    expect(rig.category.isRecordingTarget(asTarget(after))).toBe(false);
    expect(dispatchKey(after, "s", { ctrlKey: true })).toContain("run:save");
  });

  it("holds for Ctrl+Shift+P too while armed", () => {
    const rig = mount();
    rig.focus(rig.recorder(ALPHA));
    expect(rig.category.isRecordingTarget(asTarget(rig.recorder(ALPHA)))).toBe(true);
    press(rig.recorder(ALPHA), "p", { ctrlKey: true, shiftKey: true });
    expect(conflictText(rig, ALPHA)).toContain("「コマンドパレットを開く」");
  });
});

describe("stale 置き換える (review 2)", () => {
  it("asks again with the new owner when the owner changed after the conflict was shown", () => {
    const rig = mount();
    rig.keybindings.setBinding(BOLD, "Mod+Alt+9");
    rig.focus(rig.recorder(ALPHA));
    press(rig.recorder(ALPHA), "9", { ctrlKey: true, altKey: true });
    expect(conflictText(rig, ALPHA)).toContain("「太字を切り替え」");
    rig.keybindings.setBinding(BOLD, null);
    rig.keybindings.setBinding(PALETTE, "Mod+Alt+9");
    rig.button("replace-binding", ALPHA)!.click();
    expect(rig.keybindings.getBinding(ALPHA)).toBeNull();
    expect(rig.keybindings.getBinding(PALETTE)).toBe("Mod+Alt+9");
    expect(conflictText(rig, ALPHA)).toContain("「コマンドパレットを開く」");
    expect(conflictText(rig, ALPHA)).not.toContain("「太字を切り替え」");
    rig.button("replace-binding", ALPHA)!.click();
    expect(rig.keybindings.getBinding(ALPHA)).toBe("Mod+Alt+9");
    expect(rig.keybindings.getBinding(PALETTE)).toBeNull();
  });

  it("applies the same check to a reset conflict", () => {
    const rig = mount();
    rig.keybindings.setBinding(SAVE, null);
    rig.keybindings.setBinding(ALPHA, "Mod+S");
    rig.button("reset-binding", SAVE)!.click();
    expect(conflictText(rig, SAVE)).toContain("「テスト用コマンド」");
    rig.keybindings.setBinding(ALPHA, null);
    rig.keybindings.setBinding(BOLD, "Mod+S");
    rig.button("replace-binding", SAVE)!.click();
    expect(rig.keybindings.getBinding(SAVE)).toBeNull();
    expect(conflictText(rig, SAVE)).toContain("「太字を切り替え」");
  });
});

describe("armed state follows visibility and focus (review 4)", () => {
  it("is not recording once the panel is hidden even if blur never fired", () => {
    const rig = mount();
    const seen: boolean[] = [];
    rig.category.onRecordingChange((recording) => seen.push(recording));
    rig.focus(rig.recorder(ALPHA));
    expect(rig.category.isRecording()).toBe(true);
    (rig.container as unknown as { hidden: boolean }).hidden = true;
    expect(rig.category.isRecording()).toBe(false);
    expect(seen).toEqual([true, false]);
    expect(rig.recorder(ALPHA).dataset.recording).toBe("false");
  });

  it("is not recording when focus moved elsewhere without a blur event", () => {
    const rig = mount();
    rig.focus(rig.recorder(ALPHA));
    rig.doc.activeElement = rig.search();
    expect(rig.category.isRecording()).toBe(false);
  });
});

describe("mount failure (review 5)", () => {
  it("leaves no onDidChange subscription behind when the first render throws", () => {
    const rig = createShortcutsDocument();
    let subscriptions = 0;
    const category = createShortcutsCategory({
      keybindings: {
        listBindings: rig.keybindings.listBindings.bind(rig.keybindings),
        setBinding: rig.keybindings.setBinding.bind(rig.keybindings),
        resetBinding: rig.keybindings.resetBinding.bind(rig.keybindings),
        getCollisionNotices: rig.keybindings.getCollisionNotices.bind(rig.keybindings),
        onDidChange: (listener) => {
          subscriptions += 1;
          const off = rig.keybindings.onDidChange(listener);
          return () => { subscriptions -= 1; off(); };
        }
      },
      getContext: () => { throw new Error("context failed"); },
      platform: "windows"
    });
    expect(() => category.provider.mount({ document: rig.asDocument, container: rig.asContainer })).toThrow("context failed");
    expect(subscriptions).toBe(0);
  });
});

describe("unique DOM ids (review 6)", () => {
  it("gives commands whose ids sanitize alike distinct element ids", () => {
    const rig = mount({ commands: [{ id: "a.b-c", title: "一つ目" }, { id: "a-b.c", title: "二つ目" }] });
    const ids = rig.all((e) => e.id !== "").map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    const first = rig.recorder("a.b-c");
    const second = rig.recorder("a-b.c");
    expect(first.id).not.toBe(second.id);
    expect(rig.one((e) => e.id === first.getAttribute("aria-labelledby"))!.textContent).toBe("一つ目");
    expect(rig.one((e) => e.id === second.getAttribute("aria-labelledby"))!.textContent).toBe("二つ目");
  });
});
