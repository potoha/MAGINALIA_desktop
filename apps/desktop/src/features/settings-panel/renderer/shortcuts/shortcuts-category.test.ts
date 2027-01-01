import { afterEach, describe, expect, it } from "vitest";
import { SettingsRegistry } from "../../../../renderer/settings-registry";
import { KeybindingService } from "../../../../renderer/keybinding-service";
import { createFakeSettingsPort } from "../fake-settings-port";
import type { PanelCategoryHandle } from "../panel/category-provider";
import { createUserSettingsSync } from "../user-settings-sync";
import { RECORDING_PLACEHOLDER, createShortcutsCategory, isRecorderPassThroughKey } from "./shortcuts-category";
import { NO_MATCH_TEXT } from "./shortcuts-model";
import { MemoryStorage, STORAGE_KEY, createShortcutsDocument, fire, press } from "./test-support";

// Fake DOM only: real key events (IME, OS-reserved chords, native menu accelerators), focus rings and layout are NOT VERIFIED.

const SAVE = "maginalia.document.save";
const BOLD = "maginalia.editor.toggleBold";
const PALETTE = "maginalia.workbench.showCommandPalette";
const ALPHA = "maginalia.test.alpha";
const DISABLED = "maginalia.test.disabled";

let handles: PanelCategoryHandle[] = [];
afterEach(() => {
  for (const handle of handles) handle.dispose();
  handles = [];
});

function mount(options: Parameters<typeof createShortcutsDocument>[0] = {}, rig = createShortcutsDocument(options)) {
  const category = createShortcutsCategory({ keybindings: rig.keybindings, getContext: () => rig.context.value, platform: "windows" });
  const handle = category.provider.mount({ document: rig.asDocument, container: rig.asContainer });
  handles.push(handle);
  return { ...rig, category, handle };
}

type Rig = ReturnType<typeof mount>;
const recordAlpha = (rig: Rig, chord: { key: string; ctrlKey?: boolean; altKey?: boolean; shiftKey?: boolean }) => {
  const recorder = rig.recorder(ALPHA);
  rig.focus(recorder);
  return press(recorder, chord.key, chord);
};
const setSearch = (rig: Rig, text: string) => {
  rig.search().value = text;
  fire(rig.search(), "input", { isComposing: false });
};

// SET-09.
describe("shortcuts category: command list (SET-09 a)", () => {
  it("lists every public command with its current and default chord, and not internal commands", () => {
    const rig = mount();
    expect(rig.rowIds().sort()).toEqual([BOLD, PALETTE, SAVE, ALPHA, DISABLED].sort());
    expect(rig.row(SAVE)!.textContent).toContain("保存");
    expect(rig.row(SAVE)!.textContent).toContain("maginalia.document.save");
    expect(rig.row(SAVE)!.textContent).toContain("現在: Ctrl+S");
    expect(rig.row(SAVE)!.textContent).toContain("既定: Ctrl+S");
    expect(rig.row(ALPHA)!.textContent).toContain("現在: 未割り当て");
    expect(rig.row(ALPHA)!.textContent).toContain("既定: なし");
    expect(rig.recorder(SAVE).value).toBe("Ctrl+S");
    expect(rig.recorder(ALPHA).value).toBe("未割り当て");
  });

  it("marks a command that is not usable in the current context, but still lists it", () => {
    const rig = mount();
    expect(rig.row(DISABLED)!.textContent).toContain("現在利用できません");
    expect(rig.row(SAVE)!.textContent).not.toContain("現在利用できません");
  });

  it("gives each recorder an accessible name (the command title), a description and the recorder attribute", () => {
    const rig = mount();
    const recorder = rig.recorder(SAVE);
    expect(recorder.readOnly).toBe(true);
    const titleId = recorder.getAttribute("aria-labelledby")!;
    expect(rig.one((e) => e.id === titleId)!.textContent).toBe("保存");
    const describedBy = recorder.getAttribute("aria-describedby")!.split(" ");
    expect(rig.one((e) => e.id === describedBy[0])!.textContent).toContain("現在: Ctrl+S");
  });

  it("re-renders when the bindings change elsewhere", () => {
    const rig = mount();
    rig.keybindings.setBinding(ALPHA, "Mod+Alt+9");
    expect(rig.recorder(ALPHA).value).toBe("Ctrl+Alt+9");
  });
});

describe("shortcuts category: search (SET-09 b)", () => {
  it("matches part of the command title", () => {
    const rig = mount();
    setSearch(rig, "切り替え");
    expect(rig.rowIds()).toEqual([BOLD]);
  });

  it("matches part of the command id, ignoring case", () => {
    const rig = mount();
    setSearch(rig, "Document.SAVE");
    expect(rig.rowIds()).toEqual([SAVE]);
    setSearch(rig, "maginalia.test.");
    expect(rig.rowIds().sort()).toEqual([ALPHA, DISABLED].sort());
  });

  it("matches Japanese input regardless of kana script and full / half width", () => {
    const rig = mount();
    setSearch(rig, "てすと");
    expect(rig.rowIds()).toEqual([ALPHA]);
    setSearch(rig, "ﾃｽﾄ");
    expect(rig.rowIds()).toEqual([ALPHA]);
    setSearch(rig, "ＳＡＶＥ");
    expect(rig.rowIds()).toEqual([SAVE]);
  });

  it("filters by the current chord as displayed or stored", () => {
    const rig = mount();
    rig.keybindings.setBinding(ALPHA, "Mod+Shift+F9");
    setSearch(rig, "Ctrl+Shift+F9");
    expect(rig.rowIds()).toEqual([ALPHA]);
    setSearch(rig, "mod+shift+f9");
    expect(rig.rowIds()).toEqual([ALPHA]);
  });

  it("does not filter on a half-typed IME composition and applies the text on compositionend", () => {
    const rig = mount();
    rig.search().value = "ほ";
    fire(rig.search(), "input", { isComposing: true });
    expect(rig.rowIds()).toHaveLength(5);
    rig.search().value = "保存";
    fire(rig.search(), "compositionend");
    expect(rig.rowIds()).toEqual([SAVE]);
  });

  it("shows an empty state when nothing matches and everything again when cleared", () => {
    const rig = mount();
    setSearch(rig, "存在しないコマンド");
    expect(rig.rowIds()).toEqual([]);
    expect(rig.container.textContent).toContain(NO_MATCH_TEXT);
    expect(rig.status().textContent).toBe(NO_MATCH_TEXT);
    setSearch(rig, "");
    expect(rig.rowIds()).toHaveLength(5);
    expect(rig.status().textContent).toBe("5 件のコマンドを表示しています。");
  });

  it("keeps the search input element while the list re-renders", () => {
    const rig = mount();
    const search = rig.search();
    rig.focus(search);
    setSearch(rig, "保存");
    expect(rig.search()).toBe(search);
    expect(rig.doc.activeElement).toBe(search);
  });

  it("disarms a recording when the list is filtered", () => {
    const rig = mount();
    rig.focus(rig.recorder(ALPHA));
    expect(rig.category.isRecording()).toBe(true);
    setSearch(rig, "保存");
    expect(rig.category.isRecording()).toBe(false);
  });
});

describe("shortcuts category: recording a chord (SET-09 c)", () => {
  it("arms on focus and registers the next chord with the keybinding service", () => {
    const rig = mount();
    const recorder = rig.recorder(ALPHA);
    rig.focus(recorder);
    expect(recorder.dataset.recording).toBe("true");
    expect(recorder.placeholder).toBe(RECORDING_PLACEHOLDER);
    expect(recorder.value).toBe("");
    expect(rig.category.isRecording()).toBe(true);

    const log = press(recorder, "k", { ctrlKey: true, altKey: true });
    expect(log).toEqual({ prevented: true, stopped: true, stoppedImmediately: true });
    expect(rig.keybindings.getBinding(ALPHA)).toBe("Mod+Alt+K");
    const after = rig.recorder(ALPHA);
    expect(after.value).toBe("Ctrl+Alt+K");
    expect(after.dataset.recording).toBe("false");
    expect(rig.row(ALPHA)!.textContent).toContain("現在: Ctrl+Alt+K");
    expect(rig.status().textContent).toBe("「テスト用コマンド」に Ctrl+Alt+K を登録しました。");
    expect(rig.category.isRecording()).toBe(false);
  });

  it("keeps focus on the row's input after registering, without arming it again", () => {
    const rig = mount();
    recordAlpha(rig, { key: "k", ctrlKey: true, altKey: true });
    expect(rig.doc.activeElement).toBe(rig.recorder(ALPHA));
    expect(rig.recorder(ALPHA).dataset.recording).toBe("false");
    // A further key press is not recorded until the input is armed again.
    const log = press(rig.recorder(ALPHA), "j", { ctrlKey: true, altKey: true });
    expect(log.prevented).toBe(false);
    expect(rig.keybindings.getBinding(ALPHA)).toBe("Mod+Alt+K");
  });

  it("ignores modifier-only presses, IME composition keys and dead keys, leaving them untouched", () => {
    const rig = mount();
    const recorder = rig.recorder(ALPHA);
    rig.focus(recorder);
    for (const [key, init] of [
      ["Control", { ctrlKey: true }], ["Shift", { shiftKey: true }], ["Alt", { altKey: true }], ["Meta", { metaKey: true }],
      ["Process", {}], ["Dead", {}], ["Unidentified", {}], ["k", { ctrlKey: true, isComposing: true }]
    ] as const) {
      expect(press(recorder, key, init), key).toEqual({ prevented: false, stopped: false, stoppedImmediately: false });
    }
    expect(rig.keybindings.getBinding(ALPHA)).toBeNull();
    expect(recorder.dataset.recording).toBe("true");
  });

  it("lets Tab and Enter through so the keyboard can leave the input", () => {
    const rig = mount();
    const recorder = rig.recorder(ALPHA);
    rig.focus(recorder);
    expect(press(recorder, "Tab").prevented).toBe(false);
    expect(press(recorder, "Tab", { shiftKey: true }).prevented).toBe(false);
    expect(press(recorder, "Enter").prevented).toBe(false);
    expect(rig.keybindings.getBinding(ALPHA)).toBeNull();
  });

  it("records Ctrl/Alt/Meta + Tab or Enter instead of letting them through", () => {
    const rig = mount();
    for (const [key, init] of [["Tab", { ctrlKey: true }], ["Enter", { altKey: true }], ["Tab", { metaKey: true }]] as const) {
      expect(isRecorderPassThroughKey({ key, ctrlKey: false, altKey: false, metaKey: false, ...init }), `${key}${JSON.stringify(init)}`).toBe(false);
    }
    expect(isRecorderPassThroughKey({ key: "Tab", ctrlKey: false, altKey: false, metaKey: false })).toBe(true);
    const recorder = rig.recorder(ALPHA);
    rig.focus(recorder);
    expect(press(recorder, "Enter", { ctrlKey: true, shiftKey: true }).prevented).toBe(true);
    expect(rig.keybindings.getBinding(ALPHA)).not.toBeNull();
  });

  it("refuses a chord reserved by the system or the app, says why and stays armed for another try", () => {
    const rig = mount();
    const recorder = rig.recorder(ALPHA);
    rig.focus(recorder);
    press(recorder, "F4", { altKey: true });
    expect(rig.keybindings.getBinding(ALPHA)).toBeNull();
    const message = rig.row(ALPHA)!.findAll((e) => e.className === "shortcuts-row-message")[0]!;
    expect(message.getAttribute("role")).toBe("alert");
    expect(message.textContent).toContain("使えません");
    expect(rig.recorder(ALPHA).getAttribute("aria-invalid")).toBe("true");
    expect(rig.recorder(ALPHA).getAttribute("aria-describedby")).toContain(message.id);
    expect(rig.recorder(ALPHA).dataset.recording).toBe("true");
    expect(rig.doc.activeElement).toBe(rig.recorder(ALPHA));

    press(rig.recorder(ALPHA), "k", { ctrlKey: true, altKey: true });
    expect(rig.keybindings.getBinding(ALPHA)).toBe("Mod+Alt+K");
    expect(rig.row(ALPHA)!.textContent).not.toContain("使えません");
  });

  it("refuses a bare character key", () => {
    const rig = mount();
    rig.focus(rig.recorder(ALPHA));
    press(rig.recorder(ALPHA), "a");
    expect(rig.keybindings.getBinding(ALPHA)).toBeNull();
    expect(rig.row(ALPHA)!.textContent).toContain("修飾キー");
  });

  it("reports a save failure and keeps the old chord", () => {
    const storage = new MemoryStorage();
    const rig = mount({ storage });
    storage.failWrites = true;
    recordAlpha(rig, { key: "k", ctrlKey: true, altKey: true });
    expect(rig.keybindings.getBinding(ALPHA)).toBeNull();
    expect(rig.row(ALPHA)!.textContent).toContain("保存できませんでした");
  });

  it("disarms when the input loses focus", () => {
    const rig = mount();
    rig.focus(rig.recorder(ALPHA));
    rig.focus(rig.search());
    expect(rig.recorder(ALPHA).dataset.recording).toBe("false");
    expect(rig.category.isRecording()).toBe(false);
  });

  it("moves the recording to another row's input", () => {
    const rig = mount();
    rig.focus(rig.recorder(ALPHA));
    rig.focus(rig.recorder(BOLD));
    expect(rig.recorder(ALPHA).dataset.recording).toBe("false");
    expect(rig.recorder(BOLD).dataset.recording).toBe("true");
    expect(rig.category.isRecording()).toBe(true);
  });

  it("keeps the recording and the focus when the bindings change elsewhere", () => {
    const rig = mount();
    rig.focus(rig.recorder(ALPHA));
    const before = rig.recorder(ALPHA);
    rig.keybindings.setBinding(BOLD, "Mod+Alt+B");
    expect(rig.recorder(ALPHA)).not.toBe(before);
    expect(rig.recorder(ALPHA).dataset.recording).toBe("true");
    expect(rig.doc.activeElement).toBe(rig.recorder(ALPHA));
    expect(rig.category.isRecording()).toBe(true);
  });
});

describe("shortcuts category: conflicts (SET-09 d)", () => {
  it("shows which command owns the chord and applies nothing until the user decides", () => {
    const rig = mount();
    recordAlpha(rig, { key: "s", ctrlKey: true });
    expect(rig.keybindings.getBinding(ALPHA)).toBeNull();
    expect(rig.keybindings.getBinding(SAVE)).toBe("Mod+S");
    const block = rig.row(ALPHA)!.find((e) => e.className === "shortcuts-conflict")!;
    expect(block.getAttribute("role")).toBe("alert");
    expect(block.textContent).toContain("Ctrl+S");
    expect(block.textContent).toContain("「保存」");
    expect(block.textContent).toContain("「テスト用コマンド」");
    expect(rig.button("replace-binding", ALPHA)).toBeDefined();
    expect(rig.button("cancel-binding", ALPHA)).toBeDefined();
    expect(rig.recorder(ALPHA).getAttribute("aria-describedby")).toContain(block.id);
  });

  it("置き換える gives the chord to the new command and unbinds the old owner", () => {
    const rig = mount();
    recordAlpha(rig, { key: "s", ctrlKey: true });
    rig.button("replace-binding", ALPHA)!.click();
    expect(rig.keybindings.getBinding(ALPHA)).toBe("Mod+S");
    expect(rig.keybindings.getBinding(SAVE)).toBeNull();
    expect(rig.row(ALPHA)!.find((e) => e.className === "shortcuts-conflict")).toBeUndefined();
    expect(rig.row(SAVE)!.textContent).toContain("現在: 未割り当て");
    expect(rig.doc.activeElement).toBe(rig.recorder(ALPHA));
    expect(rig.recorder(ALPHA).dataset.recording).toBe("false");
  });

  it("キャンセル leaves both commands as they were and returns focus to the input", () => {
    const rig = mount();
    recordAlpha(rig, { key: "s", ctrlKey: true });
    rig.button("cancel-binding", ALPHA)!.click();
    expect(rig.keybindings.getBinding(ALPHA)).toBeNull();
    expect(rig.keybindings.getBinding(SAVE)).toBe("Mod+S");
    expect(rig.row(ALPHA)!.find((e) => e.className === "shortcuts-conflict")).toBeUndefined();
    expect(rig.doc.activeElement).toBe(rig.recorder(ALPHA));
    expect(rig.category.isRecording()).toBe(false);
  });

  it("Esc on the conflict buttons cancels the conflict and is not passed on", () => {
    const rig = mount();
    recordAlpha(rig, { key: "s", ctrlKey: true });
    const block = rig.row(ALPHA)!.find((e) => e.className === "shortcuts-conflict")!;
    const log = fire(block, "keydown", { key: "Escape" });
    expect(log.prevented).toBe(true);
    expect(log.stopped).toBe(true);
    expect(rig.row(ALPHA)!.find((e) => e.className === "shortcuts-conflict")).toBeUndefined();
    expect(rig.keybindings.getBinding(SAVE)).toBe("Mod+S");
  });

  it("a new chord attempt replaces a pending conflict", () => {
    const rig = mount();
    recordAlpha(rig, { key: "s", ctrlKey: true });
    press(rig.recorder(ALPHA), "b", { ctrlKey: true });
    const block = rig.row(ALPHA)!.find((e) => e.className === "shortcuts-conflict")!;
    expect(block.textContent).toContain("Ctrl+B");
    expect(block.textContent).toContain("「太字を切り替え」");
    press(rig.recorder(ALPHA), "k", { ctrlKey: true, altKey: true });
    expect(rig.row(ALPHA)!.find((e) => e.className === "shortcuts-conflict")).toBeUndefined();
    expect(rig.keybindings.getBinding(ALPHA)).toBe("Mod+Alt+K");
    expect(rig.keybindings.getBinding(BOLD)).toBe("Mod+B");
  });

  it("also asks before a reset gives back a default that another command now owns", () => {
    const rig = mount();
    recordAlpha(rig, { key: "p", ctrlKey: true, shiftKey: true });
    rig.button("replace-binding", ALPHA)!.click();
    expect(rig.keybindings.getBinding(PALETTE)).toBeNull();

    rig.button("reset-binding", PALETTE)!.click();
    const block = rig.row(PALETTE)!.find((e) => e.className === "shortcuts-conflict")!;
    expect(block.textContent).toContain("既定の Ctrl+Shift+P");
    expect(block.textContent).toContain("「テスト用コマンド」");
    expect(rig.keybindings.getBinding(PALETTE)).toBeNull();

    rig.button("replace-binding", PALETTE)!.click();
    expect(rig.keybindings.getBinding(PALETTE)).toBe("Mod+Shift+P");
    expect(rig.keybindings.getBinding(ALPHA)).toBeNull();
  });

  it("lists the collision notices the keybinding service resolved at load", () => {
    const storage = new MemoryStorage();
    storage.values.set(STORAGE_KEY, JSON.stringify({ version: 1, overrides: { [ALPHA]: "Mod+Alt+K", [BOLD]: "Mod+Alt+K", [PALETTE]: "Mod+S" } }));
    const rig = mount({ storage });
    const notices = rig.all((e) => e.tagName === "li" && e.dataset.noticeKind !== undefined);
    expect(notices.map((e) => e.dataset.noticeKind).sort()).toEqual(["default-shadowed", "duplicate-override"]);
    expect(notices.map((e) => e.textContent).join("\n")).toContain("重複していたため");
  });
});

describe("shortcuts category: cancelling with Esc (SET-09 e)", () => {
  it("cancels the recording, changes nothing, and stops the event so nothing outside closes", () => {
    const rig = mount();
    const recorder = rig.recorder(ALPHA);
    rig.focus(recorder);
    const log = press(recorder, "Escape");
    expect(log).toEqual({ prevented: true, stopped: true, stoppedImmediately: true });
    expect(rig.keybindings.getBinding(ALPHA)).toBeNull();
    expect(rig.recorder(ALPHA).dataset.recording).toBe("false");
    expect(rig.recorder(ALPHA).value).toBe("未割り当て");
    expect(rig.status().textContent).toContain("記録をキャンセルしました");
    expect(rig.category.isRecording()).toBe(false);
    expect(rig.doc.activeElement).toBe(rig.recorder(ALPHA));
  });

  it("also drops a pending conflict and a refusal message", () => {
    const rig = mount();
    recordAlpha(rig, { key: "s", ctrlKey: true });
    press(rig.recorder(ALPHA), "Escape");
    expect(rig.row(ALPHA)!.find((e) => e.className === "shortcuts-conflict")).toBeUndefined();
    expect(rig.keybindings.getBinding(SAVE)).toBe("Mod+S");

    rig.focus(rig.recorder(ALPHA));
    press(rig.recorder(ALPHA), "F4", { altKey: true });
    expect(rig.row(ALPHA)!.find((e) => e.className === "shortcuts-row-message")).toBeDefined();
    press(rig.recorder(ALPHA), "Escape");
    expect(rig.row(ALPHA)!.find((e) => e.className === "shortcuts-row-message")).toBeUndefined();
  });

  it("does not swallow Esc when nothing is being recorded, and Enter or Space starts recording again", () => {
    const rig = mount();
    const recorder = rig.recorder(ALPHA);
    rig.focus(recorder);
    press(recorder, "Escape");
    expect(press(rig.recorder(ALPHA), "Escape")).toEqual({ prevented: false, stopped: false, stoppedImmediately: false });
    const log = press(rig.recorder(ALPHA), "Enter");
    expect(log.prevented).toBe(true);
    expect(rig.recorder(ALPHA).dataset.recording).toBe("true");
    press(rig.recorder(ALPHA), "Escape");
    press(rig.recorder(ALPHA), " ");
    expect(rig.recorder(ALPHA).dataset.recording).toBe("true");
  });

  it("a click on the input arms it as well", () => {
    const rig = mount();
    rig.focus(rig.recorder(ALPHA));
    press(rig.recorder(ALPHA), "Escape");
    rig.recorder(ALPHA).click();
    expect(rig.recorder(ALPHA).dataset.recording).toBe("true");
  });
});

describe("shortcuts category: reset to default (SET-09 g)", () => {
  it("returns a customised command to its default chord", () => {
    const rig = mount();
    rig.focus(rig.recorder(BOLD));
    press(rig.recorder(BOLD), "m", { ctrlKey: true, altKey: true });
    expect(rig.keybindings.getBinding(BOLD)).toBe("Mod+Alt+M");
    rig.button("reset-binding", BOLD)!.click();
    expect(rig.keybindings.getBinding(BOLD)).toBe("Mod+B");
    expect(rig.row(BOLD)!.textContent).toContain("現在: Ctrl+B");
    expect(rig.status().textContent).toContain("既定の割り当て（Ctrl+B）に戻しました");
  });

  it("returns a command without a default to unassigned", () => {
    const rig = mount();
    recordAlpha(rig, { key: "k", ctrlKey: true, altKey: true });
    rig.button("reset-binding", ALPHA)!.click();
    expect(rig.keybindings.getBinding(ALPHA)).toBeNull();
    expect(rig.recorder(ALPHA).value).toBe("未割り当て");
  });

  it("disables the reset button while the command already has its default, and the focus falls back to the input", () => {
    const rig = mount();
    expect(rig.button("reset-binding", SAVE)!.disabled).toBe(true);
    rig.focus(rig.recorder(BOLD));
    press(rig.recorder(BOLD), "m", { ctrlKey: true, altKey: true });
    const reset = rig.button("reset-binding", BOLD)!;
    expect(reset.disabled).toBe(false);
    rig.focus(reset);
    reset.click();
    expect(rig.button("reset-binding", BOLD)!.disabled).toBe(true);
    expect(rig.doc.activeElement).toBe(rig.recorder(BOLD));
    expect(rig.recorder(BOLD).dataset.recording).toBe("false");
  });
});

describe("shortcuts category: recording state for the app (U9 hook)", () => {
  it("reports arm and disarm, and releases the state when the panel is disposed mid-recording", () => {
    const rig = mount();
    const seen: boolean[] = [];
    const unsubscribe = rig.category.onRecordingChange((recording) => seen.push(recording));
    rig.focus(rig.recorder(ALPHA));
    expect(seen).toEqual([true]);
    // Like the browser: the old input blurs (not recording) just before the new one focuses (recording).
    rig.focus(rig.recorder(BOLD));
    expect(seen).toEqual([true, false, true]);
    press(rig.recorder(BOLD), "Escape");
    expect(seen).toEqual([true, false, true, false]);
    rig.focus(rig.recorder(ALPHA));
    rig.handle.dispose();
    expect(seen).toEqual([true, false, true, false, true, false]);
    expect(rig.category.isRecording()).toBe(false);
    unsubscribe();
  });

  it("every recorder carries the attribute U9 uses to exempt it from global key handling", () => {
    const rig = mount();
    const recorders = rig.all((e) => e.tagName === "input" && e.getAttribute("data-shortcut-recorder") === "true");
    expect(recorders).toHaveLength(5);
  });

  it("stops reacting to keybinding changes after dispose", () => {
    const rig = mount();
    rig.handle.dispose();
    const before = rig.recorder(ALPHA).value;
    rig.keybindings.setBinding(ALPHA, "Mod+Alt+9");
    expect(rig.recorder(ALPHA).value).toBe(before);
  });
});

describe("shortcuts category: persistence through the existing layers (SET-09 f)", () => {
  it("a chord registered in the panel is stored by the keybinding service and read back by a new one", () => {
    const storage = new MemoryStorage();
    const rig = mount({ storage });
    recordAlpha(rig, { key: "k", ctrlKey: true, altKey: true });
    const reloaded = new KeybindingService(rig.commands, { platform: "windows", storage });
    expect(reloaded.getBinding(ALPHA)).toBe("Mod+Alt+K");
  });

  it("is mirrored to the user file by the U3 sync layer and restored by a fresh panel after a simulated restart", async () => {
    const port = createFakeSettingsPort();
    const first = mount();
    const sync = createUserSettingsSync({ port, registry: new SettingsRegistry(), keybindings: first.keybindings });
    await sync.hydrate();
    recordAlpha(first, { key: "k", ctrlKey: true, altKey: true });
    await sync.flush();
    expect(port.calls.update.at(-1)).toEqual({ scope: "user", keybindings: { [ALPHA]: "Mod+Alt+K" } });
    expect(port.userOverrides).toEqual({ [ALPHA]: "Mod+Alt+K" });

    // Same file, brand-new registry, keybinding service and panel (no shared in-memory state).
    const second = mount();
    const sync2 = createUserSettingsSync({ port, registry: new SettingsRegistry(), keybindings: second.keybindings });
    expect(second.recorder(ALPHA).value).toBe("未割り当て");
    await sync2.hydrate();
    expect(second.keybindings.getBinding(ALPHA)).toBe("Mod+Alt+K");
    expect(second.recorder(ALPHA).value).toBe("Ctrl+Alt+K");
  });

  it("a chord taken over from a default owner is restored after the restart, the old owner left unbound", async () => {
    const port = createFakeSettingsPort();
    const first = mount();
    const sync = createUserSettingsSync({ port, registry: new SettingsRegistry(), keybindings: first.keybindings });
    await sync.hydrate();
    recordAlpha(first, { key: "s", ctrlKey: true });
    first.button("replace-binding", ALPHA)!.click();
    await sync.flush();
    // What is stored: only the new owner's chord; unbinding the default owner is not representable (SET-08).
    expect(port.userOverrides).toEqual({ [ALPHA]: "Mod+S" });
    expect(sync.getState().unsyncedKeybindingIds).toEqual([SAVE]);

    const second = mount();
    const sync2 = createUserSettingsSync({ port, registry: new SettingsRegistry(), keybindings: second.keybindings });
    await sync2.hydrate();
    expect(second.keybindings.getBinding(ALPHA)).toBe("Mod+S");
    expect(second.keybindings.getBinding(SAVE)).toBeNull();
    // No "default-shadowed" notice here: the sync restores the old owner as an explicit null override (the only way to take a chord
    // through KeybindingService.setBinding), and the service raises that notice only for owners without an override.
  });

  it("the same takeover is kept by the keybinding service's own storage after a restart (shadowed default, with a notice)", () => {
    const storage = new MemoryStorage();
    const first = mount({ storage });
    recordAlpha(first, { key: "s", ctrlKey: true });
    first.button("replace-binding", ALPHA)!.click();
    const second = mount({ storage });
    expect(second.keybindings.getBinding(ALPHA)).toBe("Mod+S");
    expect(second.keybindings.getBinding(SAVE)).toBeNull();
  });
});
