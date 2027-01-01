import { describe, expect, it } from "vitest";
import { createShortcutsDocument } from "../shortcuts/test-support";
import type { HostFakeElement } from "../host/host-fake-dom";
import { createKeybindIo, type KeybindFilePort, type KeybindIoNotice, type KeybindSaveOutcome } from "./keybind-io";
import { parseKeybindFile } from "./keybind-file";
import { buildImportPlan } from "./keybind-plan";
import { createKeybindReviewDialog, type KeybindReviewRequest } from "./keybind-review-dialog";

// Fake DOM only: real <dialog> rendering, showModal() inertness and native focus are NOT VERIFIED.

const SAVE = "maginalia.document.save";
const BOLD = "maginalia.editor.toggleBold";
const PALETTE = "maginalia.workbench.showCommandPalette";
const ALPHA = "maginalia.test.alpha";

function file(overrides: Record<string, unknown>, version: unknown = 1): string {
  return JSON.stringify({ version, overrides });
}

function setup(options: { picked?: { name: string; text: string } | null; approve?: "all" | "none" | readonly string[]; confirmPersisted?: () => Promise<{ ok: true } | { ok: false; reason: string }> } = {}) {
  const rig = createShortcutsDocument();
  const notices: KeybindIoNotice[] = [];
  const saved: Array<{ name: string; text: string }> = [];
  const reviews: KeybindReviewRequest[] = [];
  let picked: { name: string; text: string } | null = options.picked ?? null;
  let saveOutcome: KeybindSaveOutcome | Error = "saved";
  let approve: "all" | "none" | readonly string[] = options.approve ?? "all";
  let pickGate: Promise<void> | null = null;
  const port: KeybindFilePort = {
    pickKeybindFile: async () => {
      if (pickGate !== null) await pickGate;
      return picked;
    },
    saveKeybindFile: async (name, text) => {
      saved.push({ name, text });
      if (saveOutcome instanceof Error) throw saveOutcome;
      return saveOutcome;
    }
  };
  const io = createKeybindIo({
    keybindings: rig.keybindings,
    filePort: port,
    reviewDialog: {
      review: async (request) => {
        reviews.push(request);
        if (approve === "none") return null;
        if (approve === "all") return request.plan.items.map((item) => item.commandId);
        return approve;
      }
    },
    notify: (notice) => notices.push(notice),
    platform: "windows",
    ...(options.confirmPersisted === undefined ? {} : { confirmPersisted: options.confirmPersisted })
  });
  const bindings = () => Object.fromEntries(rig.keybindings.listBindings({}, true).map((entry) => [entry.commandId, entry.keybinding]));
  return {
    rig, io, notices, saved, reviews, bindings,
    setPicked: (next: { name: string; text: string } | null) => { picked = next; },
    setSaveOutcome: (next: KeybindSaveOutcome | Error) => { saveOutcome = next; },
    setApprove: (next: "all" | "none" | readonly string[]) => { approve = next; },
    holdPick: () => {
      let release!: () => void;
      pickGate = new Promise<void>((resolve) => { release = resolve; });
      return release;
    }
  };
}

// SET-15.
describe("keybind export (SET-15)", () => {
  it("writes the current overrides only, as keybind.json, never the defaults", async () => {
    const t = setup();
    t.rig.keybindings.setBinding(ALPHA, "Mod+Alt+K");
    t.rig.keybindings.setBinding(SAVE, "Mod+Shift+S");
    await expect(t.io.exportKeybindings()).resolves.toEqual({ kind: "done" });
    expect(t.saved).toHaveLength(1);
    expect(t.saved[0]!.name).toBe("keybind.json");
    expect(JSON.parse(t.saved[0]!.text)).toEqual({ version: 1, overrides: { [ALPHA]: "Mod+Alt+K", [SAVE]: "Mod+Shift+S" } });
    expect(t.notices.at(-1)).toMatchObject({ level: "info" });
    expect(t.notices.at(-1)!.message).toContain("2 件");
  });

  it("does not write unbound commands and says how many were left out (SET-08)", async () => {
    const t = setup();
    t.rig.keybindings.setBinding(BOLD, null);
    t.rig.keybindings.setBinding(ALPHA, "Mod+Alt+K");
    await t.io.exportKeybindings();
    expect(JSON.parse(t.saved[0]!.text).overrides).toEqual({ [ALPHA]: "Mod+Alt+K" });
    expect(t.notices.at(-1)!.message).toContain("解除しているコマンド 1 件");
  });

  it("with no override still writes a valid empty file and says so", async () => {
    const t = setup();
    await t.io.exportKeybindings();
    expect(JSON.parse(t.saved[0]!.text)).toEqual({ version: 1, overrides: {} });
    expect(t.notices.at(-1)!.message).toContain("空の keybind.json");
  });

  it("a cancelled save dialog is silent", async () => {
    const t = setup();
    t.setSaveOutcome("cancelled");
    await expect(t.io.exportKeybindings()).resolves.toEqual({ kind: "cancelled" });
    expect(t.notices).toEqual([]);
  });

  it("reports a save error from main and a thrown port error", async () => {
    const t = setup();
    t.setSaveOutcome({ error: "ディスクがいっぱいです。" });
    const failed = await t.io.exportKeybindings();
    expect(failed).toMatchObject({ kind: "failed" });
    expect(t.notices.at(-1)).toMatchObject({ level: "error" });
    expect(t.notices.at(-1)!.message).toContain("ディスクがいっぱいです。");
    t.setSaveOutcome(new Error("ipc down"));
    await expect(t.io.exportKeybindings()).resolves.toMatchObject({ kind: "failed" });
    expect(t.notices.at(-1)!.message).toContain("ipc down");
  });
});

describe("keybind import (SET-15)", () => {
  it("a broken file is refused with the reason and nothing changes", async () => {
    const t = setup({ picked: { name: "bad.json", text: "{oops" } });
    const before = t.bindings();
    const result = await t.io.importKeybindings();
    expect(result.kind).toBe("rejected");
    expect(t.reviews).toEqual([]);
    expect(t.bindings()).toEqual(before);
    expect(t.notices.at(-1)).toMatchObject({ level: "error" });
    expect(t.notices.at(-1)!.message).toContain("bad.json");
    expect(t.notices.at(-1)!.message).toContain("JSON として読めません");
  });

  it("a newer-version file is refused and nothing changes", async () => {
    const t = setup({ picked: { name: "new.json", text: file({ [ALPHA]: "Mod+K" }, 2) } });
    const before = t.bindings();
    expect((await t.io.importKeybindings()).kind).toBe("rejected");
    expect(t.bindings()).toEqual(before);
    expect(t.notices.at(-1)!.message).toContain("新しい版");
  });

  it("a file with only unknown command ids / bad keys changes nothing and says why", async () => {
    const t = setup({ picked: { name: "x.json", text: file({ "maginalia.no.such": "Mod+K", [ALPHA]: "???+" }) } });
    const before = t.bindings();
    const result = await t.io.importKeybindings();
    expect(result.kind).toBe("rejected");
    expect(t.reviews).toEqual([]);
    expect(t.bindings()).toEqual(before);
    expect(t.notices.at(-1)).toMatchObject({ level: "warning" });
  });

  it("a cancelled file chooser does nothing", async () => {
    const t = setup({ picked: null });
    await expect(t.io.importKeybindings()).resolves.toEqual({ kind: "cancelled" });
    expect(t.notices).toEqual([]);
  });

  it("a thrown chooser error is reported", async () => {
    const t = setup();
    const failing = createKeybindIo({
      keybindings: t.rig.keybindings,
      filePort: { pickKeybindFile: async () => { throw new Error("denied"); }, saveKeybindFile: async () => "saved" },
      reviewDialog: { review: async () => null },
      notify: (notice) => t.notices.push(notice),
      platform: "windows"
    });
    await expect(failing.importKeybindings()).resolves.toMatchObject({ kind: "failed" });
    expect(t.notices.at(-1)!.message).toContain("denied");
  });

  it("shows the difference (command, current, new, conflict holder) to the review and ignores unknown ids", async () => {
    const t = setup({ picked: { name: "keybind.json", text: file({ [ALPHA]: "Ctrl+Alt+K", [SAVE]: "Ctrl+B", "maginalia.no.such": "Mod+Q", [PALETTE]: "Mod+Shift+P" }) }, approve: "none" });
    await t.io.importKeybindings();
    expect(t.reviews).toHaveLength(1);
    const plan = t.reviews[0]!.plan;
    expect(plan.items.map((item) => item.commandId).sort()).toEqual([ALPHA, SAVE].sort());
    const save = plan.items.find((item) => item.commandId === SAVE)!;
    expect(save).toMatchObject({ title: "保存", current: "Mod+S", next: "Mod+B" });
    expect(save.conflicts).toEqual([{ commandId: BOLD, title: "太字を切り替え" }]);
    expect(plan.items.find((item) => item.commandId === ALPHA)).toMatchObject({ current: null, next: "Mod+Alt+K", conflicts: [] });
    expect(plan.unchanged).toBe(1);
    expect(plan.ignored).toEqual([{ commandId: "maginalia.no.such", reason: "unknown-command" }]);
  });

  it("applies nothing when the review is cancelled", async () => {
    const t = setup({ picked: { name: "k.json", text: file({ [ALPHA]: "Ctrl+Alt+K" }) }, approve: "none" });
    const before = t.bindings();
    await expect(t.io.importKeybindings()).resolves.toEqual({ kind: "cancelled" });
    expect(t.bindings()).toEqual(before);
  });

  it("applies only the approved items", async () => {
    const t = setup({ picked: { name: "k.json", text: file({ [ALPHA]: "Ctrl+Alt+K", [PALETTE]: "Ctrl+Alt+P" }) }, approve: [ALPHA] });
    const result = await t.io.importKeybindings();
    expect(result).toEqual({ kind: "done", applied: 1, rejected: 0 });
    expect(t.bindings()[ALPHA]).toBe("Mod+Alt+K");
    expect(t.bindings()[PALETTE]).toBe("Mod+Shift+P");
    expect(t.notices.at(-1)!.message).toContain("1 件を適用");
  });

  it("an approved conflicting item takes the chord and the previous holder loses it (same rule as U7a replace)", async () => {
    const t = setup({ picked: { name: "k.json", text: file({ [SAVE]: "Ctrl+B" }) } });
    await t.io.importKeybindings();
    expect(t.bindings()[SAVE]).toBe("Mod+B");
    expect(t.bindings()[BOLD]).toBeNull();
  });

  it("swapped chords in one file settle to the file's assignment", async () => {
    const t = setup({ picked: { name: "k.json", text: file({ [SAVE]: "Ctrl+B", [BOLD]: "Ctrl+S" }) } });
    await t.io.importKeybindings();
    expect(t.bindings()[SAVE]).toBe("Mod+B");
    expect(t.bindings()[BOLD]).toBe("Mod+S");
  });

  it("a chord the service refuses is reported per item and does not affect the others", async () => {
    const t = setup({ picked: { name: "k.json", text: file({ [ALPHA]: "Ctrl+M", [PALETTE]: "Ctrl+Alt+P" }) } });
    const result = await t.io.importKeybindings();
    expect(result).toEqual({ kind: "done", applied: 1, rejected: 1 });
    expect(t.bindings()[ALPHA]).toBeNull();
    expect(t.bindings()[PALETTE]).toBe("Mod+Alt+P");
    expect(t.notices.at(-1)).toMatchObject({ level: "warning" });
    expect(t.notices.at(-1)!.message).toContain("テスト用コマンド");
  });

  it("an export followed by an import on a fresh service restores the same overrides", async () => {
    const source = setup();
    source.rig.keybindings.setBinding(ALPHA, "Mod+Alt+K");
    source.rig.keybindings.setBinding(SAVE, "Mod+Shift+S");
    await source.io.exportKeybindings();
    const target = setup({ picked: { name: "keybind.json", text: source.saved[0]!.text } });
    await target.io.importKeybindings();
    expect(target.bindings()[ALPHA]).toBe("Mod+Alt+K");
    expect(target.bindings()[SAVE]).toBe("Mod+Shift+S");
  });

  it("refuses a second flow while one is running", async () => {
    const t = setup({ picked: { name: "k.json", text: file({ [ALPHA]: "Ctrl+Alt+K" }) } });
    const release = t.holdPick();
    const first = t.io.importKeybindings();
    await expect(t.io.importKeybindings()).resolves.toEqual({ kind: "busy" });
    await expect(t.io.exportKeybindings()).resolves.toEqual({ kind: "busy" });
    release();
    await expect(first).resolves.toMatchObject({ kind: "done", applied: 1 });
  });

  it("a plan with nothing to change never opens the review", () => {
    const t = setup();
    const plan = buildImportPlan(parseKeybindFile(file({ [SAVE]: "Ctrl+S" }), "windows") as never, t.rig.keybindings.listBindings({}, true));
    expect(plan.items).toEqual([]);
    expect(plan.unchanged).toBe(1);
  });
});

describe("persistence confirmation after apply (R1)", () => {
  const FILE = { name: "k.json", text: file({ [ALPHA]: "Ctrl+Alt+K" }) };

  it("announces the application only after the persistence check, and says it was saved by reporting plain success", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const t = setup({ picked: FILE, confirmPersisted: async () => { await gate; return { ok: true }; } });
    const pending = t.io.importKeybindings();
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(t.bindings()[ALPHA]).toBe("Mod+Alt+K");
    expect(t.notices).toEqual([]);
    // Still busy while the check is pending.
    await expect(t.io.exportKeybindings()).resolves.toEqual({ kind: "busy" });
    release();
    await expect(pending).resolves.toEqual({ kind: "done", applied: 1, rejected: 0, persisted: true });
    expect(t.notices).toEqual([{ level: "info", message: "ショートカット 1 件を適用しました。" }]);
  });

  it("a failed persistence check is a warning, not a plain success, and is reported in the result", async () => {
    const t = setup({ picked: FILE, confirmPersisted: async () => ({ ok: false, reason: "保存に失敗しました" }) });
    const result = await t.io.importKeybindings();
    expect(result).toEqual({ kind: "done", applied: 1, rejected: 0, persisted: false });
    expect(t.notices).toHaveLength(1);
    expect(t.notices[0]).toMatchObject({ level: "warning" });
    expect(t.notices[0]!.message).toContain("保存を確認できませんでした");
    expect(t.notices[0]!.message).toContain("保存に失敗しました");
    expect(t.notices[0]!.message).not.toBe("ショートカット 1 件を適用しました。");
  });

  it("a throwing check counts as not persisted", async () => {
    const t = setup({ picked: FILE, confirmPersisted: async () => { throw new Error("flush broke"); } });
    await expect(t.io.importKeybindings()).resolves.toMatchObject({ kind: "done", persisted: false });
    expect(t.notices[0]).toMatchObject({ level: "warning" });
  });

  it("nothing applied: the check is not called", async () => {
    let calls = 0;
    const t = setup({ picked: { name: "k.json", text: file({ [ALPHA]: "Ctrl+M" }) }, confirmPersisted: async () => { calls += 1; return { ok: true }; } });
    await t.io.importKeybindings();
    expect(calls).toBe(0);
  });
});

describe("keybind-io state and messages (R6, R8d)", () => {
  it("isBusy reflects a running flow", async () => {
    const t = setup({ picked: { name: "k.json", text: file({ [ALPHA]: "Ctrl+Alt+K" }) } });
    expect(t.io.isBusy()).toBe(false);
    const release = t.holdPick();
    const pending = t.io.importKeybindings();
    expect(t.io.isBusy()).toBe(true);
    release();
    await pending;
    expect(t.io.isBusy()).toBe(false);
  });

  it("the unusable-entries message states the real reasons, and an unknown command does not steal a chord", async () => {
    const text = file({ "maginalia.a.unknown": "Mod+Alt+K", [ALPHA]: "Mod+Alt+K", "not an id": "Mod+Q" });
    const t = setup({ picked: { name: "k.json", text } });
    t.setApprove("all");
    await t.io.importKeybindings();
    // The valid entry survives: the unknown command did not take Mod+Alt+K.
    expect(t.reviews[0]!.plan.items.map((item) => item.commandId)).toEqual([ALPHA]);
    const none = setup({ picked: { name: "k.json", text: file({ "maginalia.a.unknown": "Mod+Alt+K", "not an id": "Mod+Q" }) } });
    await none.io.importKeybindings();
    const message = none.notices.at(-1)!.message;
    expect(message).toContain("このアプリに存在しないコマンド 1 件");
    expect(message).toContain("コマンド ID の形式が正しくない 1 件");
    expect(message).not.toContain("またはキーが正しくありません");
  });
});

describe("keybind review dialog (fake DOM)", () => {
  function dialogRig() {
    const rig = createShortcutsDocument();
    const dialog = createKeybindReviewDialog({ document: rig.asDocument, platform: "windows" });
    const plan = buildImportPlan(
      parseKeybindFile(file({ [SAVE]: "Ctrl+B", [ALPHA]: "Ctrl+Alt+K", "maginalia.no.such": "Mod+Q", bad: "Mod+Z" }), "windows") as never,
      rig.keybindings.listBindings({}, true)
    );
    const find = (predicate: (element: HostFakeElement) => boolean) => rig.doc.body.find((e) => predicate(e as HostFakeElement)) as HostFakeElement | undefined;
    return {
      rig, dialog, plan,
      dialogElement: () => find((e) => e.tagName === "dialog"),
      button: (action: string) => find((e) => e.tagName === "button" && e.dataset.action === action)!,
      boxes: () => rig.doc.body.findAll((e) => e.tagName === "input" && e.type === "checkbox") as HostFakeElement[],
      text: () => find((e) => e.tagName === "dialog")?.textContent ?? "",
      press(key: string, shiftKey = false) {
        const log = { prevented: false, stopped: false };
        const event = { type: "keydown", key, shiftKey, preventDefault: () => { log.prevented = true; }, stopPropagation: () => { log.stopped = true; } };
        for (const handler of find((e) => e.tagName === "dialog")!.listeners.get("keydown") ?? []) handler(event);
        return log;
      }
    };
  }
  const REQUEST = (plan: ReturnType<typeof dialogRig>["plan"]): KeybindReviewRequest => ({ title: "ショートカットを読み込みますか？", intro: "読み込むファイル: keybind.json", plan });

  it("lists each change with command, current, new and the conflict, and the ignored entries with reasons", () => {
    const t = dialogRig();
    void t.dialog.review(REQUEST(t.plan));
    const text = t.text();
    expect(text).toContain("保存");
    expect(text).toContain("現在: Ctrl+S");
    expect(text).toContain("読み込み: Ctrl+B");
    expect(text).toContain("「太字を切り替え」");
    expect(text).toContain("現在: 未割り当て");
    expect(text).toContain("読み込み: Ctrl+Alt+K");
    expect(text).toContain("maginalia.no.such: このアプリに存在しないコマンドです");
    expect(text).toContain("bad: コマンド ID の形式が正しくありません");
    const element = t.dialogElement()!;
    expect(element.getAttribute("role")).toBe("dialog");
    expect(element.getAttribute("aria-modal")).toBe("true");
    expect(t.rig.doc.activeElement).toBe(t.button("cancel"));
  });

  it("all rows start approved; Apply returns exactly the checked ids and removes the dialog", async () => {
    const t = dialogRig();
    const pending = t.dialog.review(REQUEST(t.plan));
    expect(t.boxes().every((box) => (box as unknown as { checked: boolean }).checked)).toBe(true);
    expect(t.button("apply").textContent).toBe("選択した 2 件を適用");
    const save = t.boxes().find((box) => box.dataset.commandId === SAVE)! as unknown as { checked: boolean; dispatch(type: string): void };
    save.checked = false;
    save.dispatch("change");
    expect(t.button("apply").textContent).toBe("選択した 1 件を適用");
    t.button("apply").click();
    await expect(pending).resolves.toEqual([ALPHA]);
    expect(t.dialogElement()).toBeUndefined();
    expect(t.dialog.isOpen()).toBe(false);
  });

  it("Apply is disabled and inert with nothing selected", async () => {
    const t = dialogRig();
    const pending = t.dialog.review(REQUEST(t.plan));
    t.button("select-none").click();
    expect(t.button("apply").disabled).toBe(true);
    t.button("apply").click();
    expect(t.dialog.isOpen()).toBe(true);
    t.button("select-all").click();
    expect(t.button("apply").disabled).toBe(false);
    t.button("cancel").click();
    await expect(pending).resolves.toBeNull();
  });

  it("Escape cancels and does not propagate; the platform cancel event cancels too", async () => {
    const t = dialogRig();
    const pending = t.dialog.review(REQUEST(t.plan));
    expect(t.press("Escape")).toEqual({ prevented: true, stopped: true });
    await expect(pending).resolves.toBeNull();
    const second = t.dialog.review(REQUEST(t.plan));
    for (const handler of t.dialogElement()!.listeners.get("cancel") ?? []) handler({ type: "cancel", preventDefault: () => undefined });
    await expect(second).resolves.toBeNull();
  });

  it("returns focus to the opener and allows only one dialog at a time", async () => {
    const t = dialogRig();
    const opener = t.rig.doc.createElement("button");
    t.rig.container.append(opener);
    opener.focus();
    const pending = t.dialog.review(REQUEST(t.plan));
    await expect(t.dialog.review(REQUEST(t.plan))).resolves.toBeNull();
    expect(t.rig.doc.body.findAll((e) => e.tagName === "dialog")).toHaveLength(1);
    t.button("cancel").click();
    await pending;
    expect(t.rig.doc.activeElement).toBe(opener);
  });

  it("Tab follows the DOM order: select all, select none, each checkbox, cancel, apply, then wraps (R4)", () => {
    const t = dialogRig();
    void t.dialog.review(REQUEST(t.plan));
    const expected = [t.button("select-all"), t.button("select-none"), ...t.boxes(), t.button("cancel"), t.button("apply")];
    const domOrder = t.dialogElement()!.findAll((e) => e.tagName === "button" || (e.tagName === "input" && (e as HostFakeElement).type === "checkbox"));
    expect(expected).toEqual(domOrder);
    t.button("apply").focus();
    const visited: unknown[] = [];
    for (let step = 0; step < expected.length; step += 1) {
      expect(t.press("Tab").prevented).toBe(true);
      visited.push(t.rig.doc.activeElement);
    }
    expect(visited).toEqual(expected);
    // Back from Apply: Cancel, then the last checkbox; from the first control Shift+Tab wraps to Apply.
    expect(t.press("Tab", true).prevented).toBe(true);
    expect(t.rig.doc.activeElement).toBe(t.button("cancel"));
    t.press("Tab", true);
    expect(t.rig.doc.activeElement).toBe(t.boxes().at(-1));
    t.button("select-all").focus();
    t.press("Tab", true);
    expect(t.rig.doc.activeElement).toBe(t.button("apply"));
  });

  it("checkboxes carry an explicit accessible name with spaces between the parts (R8b)", () => {
    const t = dialogRig();
    void t.dialog.review(REQUEST(t.plan));
    const save = t.boxes().find((box) => box.dataset.commandId === SAVE)!;
    const name = save.getAttribute("aria-label")!;
    expect(name).toContain("保存 ");
    expect(name).toContain(` ${SAVE} `);
    expect(name).toContain("現在: Ctrl+S 読み込み: Ctrl+B");
    expect(name).toContain("衝突:");
  });

  it("very long ids and keys are shortened in the dialog (R8c)", () => {
    const rig = createShortcutsDocument();
    const dialog = createKeybindReviewDialog({ document: rig.asDocument, platform: "windows" });
    const longId = `maginalia.${"x".repeat(400)}`;
    const plan = buildImportPlan(
      parseKeybindFile(JSON.stringify({ version: 1, overrides: { [longId]: `Mod+${"k".repeat(300)}` } }), "windows") as never,
      rig.keybindings.listBindings({}, true)
    );
    void dialog.review({ title: "t", intro: "i", plan });
    const text = rig.doc.body.find((e) => e.tagName === "dialog")!.textContent;
    expect(text).not.toContain("x".repeat(200));
    expect(text).not.toContain("k".repeat(100));
  });

  it("dispose cancels a pending review", async () => {
    const t = dialogRig();
    const pending = t.dialog.review(REQUEST(t.plan));
    t.dialog.dispose();
    await expect(pending).resolves.toBeNull();
    expect(t.dialogElement()).toBeUndefined();
  });
});
