import { describe, expect, it } from "vitest";
import { createNoticeLog, type PanelNotice } from "../settings-notices";
import { ACTIONS_BAR_COMMAND_IDS, createActionsBar, isDismissibleNotice, type ActionAvailability } from "./actions-bar";
import { FakeDocument, type FakeElement } from "./fake-dom";

// Fake DOM only: real layout, focus rings and screen-reader output are NOT VERIFIED here (U10).

const ENABLED: ActionAvailability = { enabled: true, reason: null };
const NO_PROJECT: ActionAvailability = { enabled: false, reason: "プロジェクトが開かれていません" };
const NO_SETTINGS: ActionAvailability = { enabled: false, reason: "プロジェクト範囲の設定はまだ登録されていません" };

function setup(initial: { resetProject: ActionAvailability; createProjectTemplate: ActionAvailability } = { resetProject: NO_PROJECT, createProjectTemplate: NO_PROJECT }) {
  const doc = new FakeDocument();
  let availability = initial;
  const log = createNoticeLog();
  let persistent: PanelNotice[] = [];
  const executed: string[] = [];
  let pending: (() => void) | null = null;
  const bar = createActionsBar({
    document: doc as unknown as Document,
    executeCommand: (commandId) => {
      executed.push(commandId);
      return new Promise<void>((resolve) => { pending = resolve; });
    },
    getAvailability: () => availability,
    getNotices: () => [...persistent, ...log.list()],
    clearNotices: () => log.clear()
  });
  const root = bar.element as unknown as FakeElement;
  const button = (action: string): FakeElement => root.find((e) => e.tagName === "button" && e.dataset.action === action)!;
  const reason = (): FakeElement => root.find((e) => e.className === "settings-panel-actions-reason")!;
  const noticeArea = (): FakeElement => root.find((e) => e.className === "settings-panel-notices")!;
  return {
    bar, root, button, reason, noticeArea, executed, log,
    setAvailability(next: typeof availability) { availability = next; bar.refresh(); },
    setPersistent(next: PanelNotice[]) { persistent = next; bar.refresh(); },
    finishCommand() { pending?.(); },
    noticeTexts: () => root.findAll((e) => e.className === "settings-panel-notice").map((e) => e.textContent)
  };
}

// SET-05, SET-06.
describe("actions bar (SET-05, SET-06, SET-07)", () => {
  it("has the three buttons, each bound to its command id and labelled in Japanese", () => {
    const rig = setup();
    expect(rig.button("reset-user").dataset.commandId).toBe(ACTIONS_BAR_COMMAND_IDS.resetUser);
    expect(rig.button("reset-user").textContent).toBe("ユーザー設定をすべてリセット");
    expect(rig.button("reset-project").dataset.commandId).toBe(ACTIONS_BAR_COMMAND_IDS.resetProject);
    expect(rig.button("reset-project").textContent).toBe("プロジェクト設定をすべてリセット");
    expect(rig.button("create-project-template").dataset.commandId).toBe(ACTIONS_BAR_COMMAND_IDS.createProjectTemplate);
    expect(rig.button("create-project-template").textContent).toBe("プロジェクト設定テンプレートを作成");
    expect(rig.button("reset-user").dataset.destructive).toBe("true");
    expect(rig.button("create-project-template").dataset.destructive).toBeUndefined();
  });

  it("a click dispatches the command; a second click is ignored until the command settles", async () => {
    const rig = setup();
    rig.button("reset-user").click();
    rig.button("reset-user").click();
    expect(rig.executed).toEqual([ACTIONS_BAR_COMMAND_IDS.resetUser]);
    expect(rig.button("reset-user").getAttribute("aria-busy")).toBe("true");
    rig.finishCommand();
    await Promise.resolve();
    await Promise.resolve();
    expect(rig.button("reset-user").getAttribute("aria-busy")).toBeNull();
    rig.button("reset-user").click();
    expect(rig.executed).toHaveLength(2);
  });

  it("a throwing dispatcher releases the button", () => {
    const doc = new FakeDocument();
    const bar = createActionsBar({
      document: doc as unknown as Document,
      executeCommand: () => { throw new Error("boom"); },
      getAvailability: () => ({ resetProject: ENABLED, createProjectTemplate: ENABLED }),
      getNotices: () => [],
      clearNotices: () => undefined
    });
    const root = bar.element as unknown as FakeElement;
    const button = root.find((e) => e.dataset.action === "reset-user")!;
    button.click();
    expect(button.getAttribute("aria-busy")).toBeNull();
  });

  it("project actions are aria-disabled (focusable, not `disabled`) with the reason shown, and do nothing when clicked", () => {
    const rig = setup();
    for (const action of ["reset-project", "create-project-template"]) {
      expect(rig.button(action).getAttribute("aria-disabled")).toBe("true");
      expect(rig.button(action).disabled).toBe(false);
      expect(rig.button(action).getAttribute("aria-describedby")).toBe(rig.reason().id);
      rig.button(action).click();
    }
    expect(rig.executed).toEqual([]);
    expect(rig.reason().textContent).toBe("プロジェクトが開かれていません");
    expect((rig.reason() as unknown as { hidden: boolean }).hidden).toBe(false);
  });

  it("shows each distinct reason once, and hides the reason and re-enables the buttons when available", () => {
    const rig = setup();
    rig.setAvailability({ resetProject: NO_SETTINGS, createProjectTemplate: NO_SETTINGS });
    expect(rig.reason().textContent).toBe("プロジェクト範囲の設定はまだ登録されていません");
    rig.setAvailability({ resetProject: NO_SETTINGS, createProjectTemplate: NO_PROJECT });
    expect(rig.reason().textContent).toBe("プロジェクト範囲の設定はまだ登録されていません / プロジェクトが開かれていません");
    rig.setAvailability({ resetProject: ENABLED, createProjectTemplate: ENABLED });
    expect(rig.button("reset-project").getAttribute("aria-disabled")).toBeNull();
    expect(rig.button("create-project-template").getAttribute("aria-disabled")).toBeNull();
    expect((rig.reason() as unknown as { hidden: boolean }).hidden).toBe(true);
    rig.button("reset-project").click();
    expect(rig.executed).toEqual([ACTIONS_BAR_COMMAND_IDS.resetProject]);
  });

  it("lists persistent and command notices with their level, and the clear button removes only command notices", () => {
    const rig = setup();
    expect((rig.noticeArea() as unknown as { hidden: boolean }).hidden).toBe(true);
    rig.setPersistent([{ id: "user:settings-recovered", level: "warning", message: "設定ファイルが壊れていました。" }]);
    rig.log.add("info", "ユーザー設定をすべて既定値に戻しました。");
    rig.bar.refresh();
    expect(rig.noticeTexts()).toEqual(["設定ファイルが壊れていました。", "ユーザー設定をすべて既定値に戻しました。"]);
    const levels = rig.root.findAll((e) => e.className === "settings-panel-notice").map((e) => e.dataset.level);
    expect(levels).toEqual(["warning", "info"]);
    const clear = rig.root.find((e) => e.dataset.action === "clear-notices")!;
    expect((clear as unknown as { hidden: boolean }).hidden).toBe(false);
    clear.click();
    rig.bar.refresh();
    expect(rig.noticeTexts()).toEqual(["設定ファイルが壊れていました。"]);
    expect((clear as unknown as { hidden: boolean }).hidden).toBe(true);
    expect(isDismissibleNotice({ id: "notice:1", level: "info", message: "" })).toBe(true);
    expect(isDismissibleNotice({ id: "user:write-failed", level: "error", message: "" })).toBe(false);
  });

  it("is inert after dispose", () => {
    const rig = setup();
    rig.bar.dispose();
    rig.button("reset-user").click();
    rig.bar.refresh();
    expect(rig.executed).toEqual([]);
  });
});

describe("notice log", () => {
  it("keeps the newest entries within the limit and notifies observers", () => {
    const log = createNoticeLog(2);
    let changes = 0;
    log.onDidChange(() => { changes += 1; });
    log.add("info", "a");
    log.add("warning", "b");
    log.add("error", "c");
    expect(log.list().map((notice) => notice.message)).toEqual(["b", "c"]);
    expect(new Set(log.list().map((notice) => notice.id)).size).toBe(2);
    log.clear();
    log.clear();
    expect(log.list()).toEqual([]);
    expect(changes).toBe(4);
  });
});
