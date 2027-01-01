import { describe, expect, it } from "vitest";
import { HostFakeDocument, HostFakeElement } from "../host/host-fake-dom";
import { DEFAULT_CANCEL_LABEL, createConfirmDialog, type ConfirmDialogRequest } from "./confirm-dialog";

// Fake DOM only: real <dialog> rendering, showModal() inertness and native focus are NOT VERIFIED.

const REQUEST: ConfirmDialogRequest = {
  title: "ユーザー設定をすべてリセットしますか？",
  message: "すべて既定値に戻します。",
  confirmLabel: "ユーザー設定をすべてリセット",
  destructive: true
};

function setup() {
  const doc = new HostFakeDocument();
  const opener = doc.createElement("button");
  doc.body.append(opener);
  opener.focus();
  const dialog = createConfirmDialog({ document: doc as unknown as Document });
  const find = (predicate: (element: HostFakeElement) => boolean) => doc.body.find((e) => predicate(e as HostFakeElement)) as HostFakeElement | undefined;
  const dialogElement = () => find((e) => e.tagName === "dialog");
  const button = (action: string) => find((e) => e.tagName === "button" && e.dataset.action === action)!;
  /** Delivers a keydown to the dialog's own listeners with a recordable event. */
  function press(key: string, shiftKey = false) {
    const log = { prevented: false, stopped: false };
    const event = { type: "keydown", key, shiftKey, preventDefault: () => { log.prevented = true; }, stopPropagation: () => { log.stopped = true; } };
    for (const handler of dialogElement()!.listeners.get("keydown") ?? []) handler(event);
    return log;
  }
  return { doc, opener, dialog, dialogElement, button, press };
}

// SET-05, SET-11.
describe("confirm dialog", () => {
  it("opens an alertdialog that is labelled, described and starts on the cancel button", () => {
    const rig = setup();
    void rig.dialog.confirm(REQUEST);
    const element = rig.dialogElement()!;
    expect(element.getAttribute("role")).toBe("alertdialog");
    expect(element.getAttribute("aria-modal")).toBe("true");
    const labelledBy = element.getAttribute("aria-labelledby")!;
    const describedBy = element.getAttribute("aria-describedby")!;
    expect(rig.doc.body.find((e) => e.id === labelledBy)!.textContent).toBe(REQUEST.title);
    expect(rig.doc.body.find((e) => e.id === describedBy)!.textContent).toBe(REQUEST.message);
    expect(rig.button("cancel").textContent).toBe(DEFAULT_CANCEL_LABEL);
    expect(rig.button("confirm").textContent).toBe("ユーザー設定をすべてリセット");
    expect(rig.button("confirm").dataset.destructive).toBe("true");
    expect(rig.doc.activeElement).toBe(rig.button("cancel"));
    expect(rig.dialog.isOpen()).toBe(true);
  });

  it("resolves confirmed on the confirm button, removes itself and returns focus", async () => {
    const rig = setup();
    const pending = rig.dialog.confirm(REQUEST);
    rig.button("confirm").click();
    await expect(pending).resolves.toBe("confirmed");
    expect(rig.dialogElement()).toBeUndefined();
    expect(rig.doc.activeElement).toBe(rig.opener);
    expect(rig.dialog.isOpen()).toBe(false);
  });

  it("resolves cancelled on the cancel button", async () => {
    const rig = setup();
    const pending = rig.dialog.confirm(REQUEST);
    rig.button("cancel").click();
    await expect(pending).resolves.toBe("cancelled");
    expect(rig.doc.activeElement).toBe(rig.opener);
  });

  it("Escape cancels and does not propagate to the tab strip or panel underneath", async () => {
    const rig = setup();
    const pending = rig.dialog.confirm(REQUEST);
    const log = rig.press("Escape");
    expect(log).toEqual({ prevented: true, stopped: true });
    await expect(pending).resolves.toBe("dismissed");
    expect(rig.dialogElement()).toBeUndefined();
  });

  it("the platform cancel event also cancels", async () => {
    const rig = setup();
    const pending = rig.dialog.confirm(REQUEST);
    for (const handler of rig.dialogElement()!.listeners.get("cancel") ?? []) handler({ type: "cancel", preventDefault: () => undefined });
    await expect(pending).resolves.toBe("dismissed");
  });

  it("traps Tab and Shift+Tab between the two buttons", () => {
    const rig = setup();
    void rig.dialog.confirm(REQUEST);
    expect(rig.doc.activeElement).toBe(rig.button("cancel"));
    expect(rig.press("Tab").prevented).toBe(true);
    expect(rig.doc.activeElement).toBe(rig.button("confirm"));
    rig.press("Tab");
    expect(rig.doc.activeElement).toBe(rig.button("cancel"));
    rig.press("Tab", true);
    expect(rig.doc.activeElement).toBe(rig.button("confirm"));
    rig.press("Tab", true);
    expect(rig.doc.activeElement).toBe(rig.button("cancel"));
  });

  it("pulls focus back into the dialog when Tab is pressed while focus is outside", () => {
    const rig = setup();
    void rig.dialog.confirm(REQUEST);
    rig.opener.focus();
    rig.press("Tab");
    expect(rig.doc.activeElement).toBe(rig.button("cancel"));
  });

  it("ignores other keys", () => {
    const rig = setup();
    void rig.dialog.confirm(REQUEST);
    expect(rig.press("a")).toEqual({ prevented: false, stopped: false });
    expect(rig.dialog.isOpen()).toBe(true);
  });

  it("does not stack: a second request while open is dismissed (no choice made) without a second dialog", async () => {
    const rig = setup();
    const first = rig.dialog.confirm(REQUEST);
    await expect(rig.dialog.confirm(REQUEST)).resolves.toBe("dismissed");
    expect(rig.doc.body.findAll((e) => e.tagName === "dialog")).toHaveLength(1);
    rig.button("confirm").click();
    await expect(first).resolves.toBe("confirmed");
  });

  it("dispose dismisses a pending dialog (not an explicit cancel)", async () => {
    const rig = setup();
    const pending = rig.dialog.confirm(REQUEST);
    rig.dialog.dispose();
    await expect(pending).resolves.toBe("dismissed");
    expect(rig.dialogElement()).toBeUndefined();
  });

  it("honours returnFocusTo and a custom cancel label", async () => {
    const rig = setup();
    const other = rig.doc.createElement("button");
    rig.doc.body.append(other);
    const pending = rig.dialog.confirm({ ...REQUEST, cancelLabel: "戻る", returnFocusTo: other as unknown as HTMLElement });
    expect(rig.button("cancel").textContent).toBe("戻る");
    rig.button("cancel").click();
    await pending;
    expect(rig.doc.activeElement).toBe(other);
  });

  it("uses showModal when the platform provides it", () => {
    const rig = setup();
    let shown = 0;
    const original = rig.doc.createElement.bind(rig.doc);
    rig.doc.createElement = (tag: string) => {
      const element = original(tag);
      if (tag === "dialog") (element as unknown as { showModal: () => void }).showModal = () => { shown += 1; };
      return element;
    };
    void rig.dialog.confirm(REQUEST);
    expect(shown).toBe(1);
  });
});
