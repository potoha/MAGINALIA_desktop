import { describe, expect, it, vi } from "vitest";
import { SettingsRegistry } from "../../../../renderer/settings-registry";
import { SETTINGS_PANEL_COMMANDS } from "../../manifest";
import { createSettingsPanelView } from "../panel/panel-view";
import { DIRECTION, HEADER, OPTIMIZE, addSetting } from "../panel/test-support";
import { HostFakeDocument, type HostFakeElement } from "../host/host-fake-dom";
import type { ProjectSyncState, ProjectTemplateOutcome } from "../project-settings-adapter";
import type { UserSyncState } from "../user-settings-sync";
import type { KeybindIoResult } from "../keybind-io/keybind-io";
import { createConfirmDialog, type ConfirmDialogRequest, type ConfirmDialogResult } from "./confirm-dialog";
import { createFocusedSettingTracker } from "./focused-setting";
import {
  REVIEWER_WARNING_MESSAGE,
  SETTINGS_COMMAND_IDS,
  createSettingsCommands,
  type SettingsCommandsDeps,
  type SettingsNotice
} from "./settings-commands";

// Handlers only; DOM-level behaviour of the dialog is in confirm-dialog.test.ts (fake DOM, real rendering NOT VERIFIED).

function projectState(overrides: Partial<ProjectSyncState> = {}): ProjectSyncState {
  return {
    projectId: "p1", load: "ok", registeredSettingCount: 1, canCreateTemplate: true, canResetProject: true,
    disabledReason: null, writes: { kind: "enabled" }, droppedEntries: 0, rejectedIds: [], ...overrides
  };
}

function setup(options: { answer?: ConfirmDialogResult; project?: Partial<ProjectSyncState>; serviceViewOpen?: boolean } = {}) {
  const registry = new SettingsRegistry();
  const stores = {
    direction: addSetting(registry, DIRECTION, "vertical"),
    optimize: addSetting(registry, OPTIMIZE, false),
    header: addSetting(registry, HEADER, "H")
  };
  const notices: SettingsNotice[] = [];
  const confirms: ConfirmDialogRequest[] = [];
  let answer: ConfirmDialogResult = options.answer ?? "confirmed";
  let state = projectState(options.project);
  let selectedCategory: string | null = "表示";
  let panelOpen = true;
  let focusedId: string | null = DIRECTION.id;
  let serviceViewOpen = options.serviceViewOpen ?? false;
  let userWrites: UserSyncState["writes"] = { kind: "enabled" };
  const calls: string[] = [];
  let keybindIoResult: KeybindIoResult = { kind: "done" };
  let template: ProjectTemplateOutcome | Error = { kind: "created", relativePath: ".maginalia/settings.template.json", ids: [HEADER.id] };
  let dismiss: () => void | Promise<void> = () => { calls.push("dismiss"); };
  let suspend: () => void | Promise<void> = () => { calls.push("suspend"); };
  let resume: () => void | Promise<void> = () => { calls.push("resume"); };

  const project = {
    getState: () => state,
    flush: async () => undefined,
    resetProject: vi.fn(() => {
      calls.push("resetProject");
      registry.reset(HEADER.id);
      return [HEADER.id] as readonly string[];
    }),
    createTemplate: vi.fn(async () => {
      if (template instanceof Error) throw template;
      return template;
    })
  };
  const deps: SettingsCommandsDeps = {
    registry,
    userSync: { flush: async () => undefined, getState: () => ({ writes: userWrites }) as UserSyncState },
    project,
    getPanel: () => (panelOpen ? { getSelectedCategory: () => selectedCategory, getProviderLabel: (id: string) => (id === "shortcuts" ? "ショートカット" : null) } : null),
    getFocusedSettingId: () => focusedId,
    confirmDialog: { confirm: async (request) => { confirms.push(request); calls.push("confirm"); return answer; } },
    notify: (notice) => { notices.push(notice); },
    keybindIo: { exportKeybindings: async () => keybindIoResult, importKeybindings: async () => keybindIoResult },
    openSettingsTab: vi.fn(() => { calls.push("open"); }),
    isServiceViewOpen: () => serviceViewOpen,
    dismissServiceView: () => dismiss(),
    suspendServiceView: () => suspend(),
    resumeServiceView: () => resume()
  };
  const commands = createSettingsCommands(deps);
  return {
    registry, stores, notices, confirms, commands, deps, project, calls,
    setAnswer: (next: ConfirmDialogResult) => { answer = next; },
    setState: (next: Partial<ProjectSyncState>) => { state = projectState(next); },
    setSelectedCategory: (next: string | null) => { selectedCategory = next; },
    setPanelOpen: (next: boolean) => { panelOpen = next; },
    setFocused: (next: string | null) => { focusedId = next; },
    setServiceViewOpen: (next: boolean) => { serviceViewOpen = next; },
    setUserWrites: (next: UserSyncState["writes"]) => { userWrites = next; },
    setTemplate: (next: ProjectTemplateOutcome | Error) => { template = next; },
    setDismiss: (next: () => void | Promise<void>) => { dismiss = next; },
    setSuspend: (next: () => void | Promise<void>) => { suspend = next; },
    setResume: (next: () => void | Promise<void>) => { resume = next; },
    setKeybindIoResult: (next: KeybindIoResult) => { keybindIoResult = next; }
  };
}

const h = SETTINGS_COMMAND_IDS;

// SET-01, SET-04, SET-05, SET-06, SET-07, SET-10.
describe("command handler table", () => {
  it("only offers ids that exist in the manifest", () => {
    const manifestIds = new Set(SETTINGS_PANEL_COMMANDS.map((command) => command.id));
    const rig = setup();
    for (const id of Object.keys(rig.commands.handlers)) expect(manifestIds.has(id), id).toBe(true);
    expect(Object.keys(rig.commands.handlers).sort()).toEqual([
      h.createProjectTemplate, h.exportKeybindings, h.importKeybindings, h.open, h.resetCurrentCategory, h.resetCurrentSetting, h.resetProject, h.resetUser
    ].sort());
  });
});

describe("keybind file commands (U7b, SET-15)", () => {
  it("map the keybind-io result onto the command result", async () => {
    const rig = setup();
    for (const id of [h.exportKeybindings, h.importKeybindings] as const) {
      rig.setKeybindIoResult({ kind: "done", applied: 2 });
      await expect(rig.commands.handlers[id]()).resolves.toEqual({ kind: "done" });
      rig.setKeybindIoResult({ kind: "cancelled" });
      await expect(rig.commands.handlers[id]()).resolves.toEqual({ kind: "cancelled" });
      rig.setKeybindIoResult({ kind: "busy" });
      await expect(rig.commands.handlers[id]()).resolves.toEqual({ kind: "busy" });
      rig.setKeybindIoResult({ kind: "rejected", message: "壊れています" });
      await expect(rig.commands.handlers[id]()).resolves.toEqual({ kind: "failed", message: "壊れています" });
    }
  });

  it("an unexpected throw is reported, not propagated", async () => {
    const rig = setup();
    rig.deps.keybindIo.importKeybindings = async () => { throw new Error("boom"); };
    const rebuilt = createSettingsCommands(rig.deps);
    const result = await rebuilt.handlers[h.importKeybindings]();
    expect(result.kind).toBe("failed");
    expect(rig.notices.at(-1)?.level).toBe("error");
  });
});

describe("resetUser (SET-05)", () => {
  it("asks first with an explicit destructive label, then resets user settings only", async () => {
    const rig = setup();
    const result = await rig.commands.handlers[h.resetUser]();
    expect(result.kind).toBe("done");
    expect(rig.confirms).toHaveLength(1);
    expect(rig.confirms[0]?.confirmLabel).toBe("ユーザー設定をすべてリセット");
    expect(rig.confirms[0]?.destructive).toBe(true);
    expect(rig.confirms[0]?.message).toContain("ショートカット");
    expect(rig.stores.direction.get()).toBe("horizontal");
    expect(rig.stores.optimize.get()).toBe(true);
    expect(rig.stores.header.get()).toBe("H");
    expect(rig.notices.at(-1)?.level).toBe("info");
  });

  it("cancel changes nothing", async () => {
    const rig = setup({ answer: "cancelled" });
    await expect(rig.commands.handlers[h.resetUser]()).resolves.toEqual({ kind: "cancelled" });
    expect(rig.stores.direction.get()).toBe("vertical");
    expect(rig.stores.optimize.get()).toBe(false);
  });

  it("reports a save failure while keeping the in-memory reset", async () => {
    const rig = setup();
    rig.setUserWrites({ kind: "failed", code: "x", message: "disk full" });
    await rig.commands.handlers[h.resetUser]();
    expect(rig.stores.direction.get()).toBe("horizontal");
    expect(rig.notices.some((notice) => notice.level === "error" && notice.message.includes("disk full"))).toBe(true);
  });

  it("warns when writes are refused", async () => {
    const rig = setup();
    rig.setUserWrites({ kind: "refused", reason: "unsupported-version" });
    await rig.commands.handlers[h.resetUser]();
    expect(rig.notices.some((notice) => notice.level === "warning")).toBe(true);
  });

  it("a second invocation while the dialog is pending is busy", async () => {
    const rig = setup();
    let release: (value: ConfirmDialogResult) => void = () => undefined;
    rig.deps.confirmDialog.confirm = () => new Promise((resolve) => { release = resolve; });
    const first = rig.commands.handlers[h.resetUser]();
    await expect(rig.commands.handlers[h.resetUser]()).resolves.toEqual({ kind: "busy" });
    release("cancelled");
    await expect(first).resolves.toEqual({ kind: "cancelled" });
  });

  it("works through the real dialog: confirm button resets, nothing bypasses it", async () => {
    const rig = setup();
    const doc = new HostFakeDocument();
    const dialog = createConfirmDialog({ document: doc as unknown as Document });
    const commands = createSettingsCommands({ ...rig.deps, confirmDialog: dialog });
    const pending = commands.handlers[h.resetUser]();
    const find = (action: string) => doc.body.find((e) => e.dataset.action === action) as HostFakeElement;
    expect(rig.stores.direction.get()).toBe("vertical");
    find("confirm").click();
    await expect(pending).resolves.toMatchObject({ kind: "done" });
    expect(rig.stores.direction.get()).toBe("horizontal");
    const second = commands.handlers[h.resetUser]();
    find("cancel").click();
    await expect(second).resolves.toEqual({ kind: "cancelled" });
  });
});

describe("dismissed confirmation (R2): Esc / dispose behave like cancel for these commands", () => {
  it("a dismissed answer cancels reset-user and reset-project without changing anything", async () => {
    const rig = setup({ answer: "dismissed" });
    await expect(rig.commands.handlers[h.resetUser]()).resolves.toEqual({ kind: "cancelled" });
    await expect(rig.commands.handlers[h.resetProject]()).resolves.toEqual({ kind: "cancelled" });
    expect(rig.stores.direction.get()).toBe("vertical");
  });

  it("Esc on the real dialog cancels the command", async () => {
    const rig = setup();
    const doc = new HostFakeDocument();
    const dialog = createConfirmDialog({ document: doc as unknown as Document });
    const commands = createSettingsCommands({ ...rig.deps, confirmDialog: dialog });
    const pending = commands.handlers[h.resetUser]();
    const dialogElement = doc.body.find((e) => e.tagName === "dialog") as HostFakeElement;
    for (const handler of dialogElement.listeners.get("keydown") ?? []) handler({ type: "keydown", key: "Escape", preventDefault: () => undefined, stopPropagation: () => undefined });
    await expect(pending).resolves.toEqual({ kind: "cancelled" });
    expect(rig.stores.direction.get()).toBe("vertical");
  });
});

describe("resetProject (SET-06)", () => {
  it("confirms, then resets through the adapter", async () => {
    const rig = setup();
    const result = await rig.commands.handlers[h.resetProject]();
    expect(result).toMatchObject({ kind: "done", ids: [HEADER.id] });
    expect(rig.confirms[0]?.confirmLabel).toBe("プロジェクト設定をすべてリセット");
    expect(rig.calls).toEqual(["confirm", "resetProject"]);
    expect(rig.stores.header.get()).toBe("");
    expect(rig.stores.direction.get()).toBe("vertical");
  });

  it("cancel does not reset", async () => {
    const rig = setup({ answer: "cancelled" });
    await expect(rig.commands.handlers[h.resetProject]()).resolves.toEqual({ kind: "cancelled" });
    expect(rig.project.resetProject).not.toHaveBeenCalled();
  });

  it.each([
    ["no-project", { projectId: null, canResetProject: false, canCreateTemplate: false, disabledReason: "no-project" as const }, "プロジェクトが開かれていません"],
    ["no-project-settings", { registeredSettingCount: 0, canResetProject: false, canCreateTemplate: false, disabledReason: "no-project-settings" as const }, "プロジェクト範囲の設定はまだ登録されていません"]
  ])("is unavailable with a reason and no dialog when %s", async (reason, state, message) => {
    const rig = setup({ project: state });
    const result = await rig.commands.handlers[h.resetProject]();
    expect(result).toEqual({ kind: "unavailable", reason, message });
    expect(rig.confirms).toHaveLength(0);
    expect(rig.project.resetProject).not.toHaveBeenCalled();
    expect(rig.notices.at(-1)?.message).toBe(message);
  });

  it("does not reset when the project changed while the dialog was open", async () => {
    const rig = setup();
    rig.deps.confirmDialog.confirm = async () => { rig.setState({ projectId: "p2" }); return "confirmed"; };
    const result = await createSettingsCommands(rig.deps).handlers[h.resetProject]();
    expect(result).toMatchObject({ kind: "unavailable", reason: "project-changed" });
    expect(rig.project.resetProject).not.toHaveBeenCalled();
  });

  it("does not reset when the project became unavailable while the dialog was open", async () => {
    const rig = setup();
    rig.deps.confirmDialog.confirm = async () => {
      rig.setState({ projectId: null, canResetProject: false, canCreateTemplate: false, disabledReason: "no-project" });
      return "confirmed";
    };
    const result = await createSettingsCommands(rig.deps).handlers[h.resetProject]();
    expect(result).toMatchObject({ kind: "unavailable", reason: "no-project" });
    expect(rig.project.resetProject).not.toHaveBeenCalled();
  });

  it("exposes availability and the reason for buttons and palette entries", () => {
    expect(setup().commands.getProjectActionAvailability()).toEqual({
      resetProject: { enabled: true, reason: null },
      createProjectTemplate: { enabled: true, reason: null }
    });
    const none = setup({ project: { projectId: null, canResetProject: false, canCreateTemplate: false, disabledReason: "no-project" } });
    expect(none.commands.getProjectActionAvailability().resetProject).toEqual({ enabled: false, reason: "プロジェクトが開かれていません" });
    expect(none.commands.getProjectActionAvailability().createProjectTemplate.reason).toBe("プロジェクトが開かれていません");
    const empty = setup({ project: { registeredSettingCount: 0, canResetProject: false, canCreateTemplate: false, disabledReason: "no-project-settings" } });
    expect(empty.commands.getProjectActionAvailability().createProjectTemplate.reason).toBe("プロジェクト範囲の設定はまだ登録されていません");
  });
});

describe("createProjectTemplate (SET-07)", () => {
  it("reports creation without a dialog", async () => {
    const rig = setup();
    const result = await rig.commands.handlers[h.createProjectTemplate]();
    expect(result).toEqual({ kind: "done", relativePath: ".maginalia/settings.template.json" });
    expect(rig.confirms).toHaveLength(0);
    expect(rig.notices.at(-1)?.message).toContain(".maginalia/settings.template.json");
  });

  it("never overwrites: an existing file is reported", async () => {
    const rig = setup();
    rig.setTemplate({ kind: "exists", relativePath: ".maginalia/settings.template.json" });
    const result = await rig.commands.handlers[h.createProjectTemplate]();
    expect(result).toEqual({ kind: "exists", relativePath: ".maginalia/settings.template.json" });
    expect(rig.notices.at(-1)?.message).toContain("上書きしませんでした");
  });

  it("is unavailable without a project or project-scope settings, and never calls the adapter", async () => {
    const rig = setup({ project: { projectId: null, canResetProject: false, canCreateTemplate: false, disabledReason: "no-project" } });
    const result = await rig.commands.handlers[h.createProjectTemplate]();
    expect(result).toMatchObject({ kind: "unavailable", reason: "no-project" });
    expect(rig.project.createTemplate).not.toHaveBeenCalled();
    const empty = setup({ project: { registeredSettingCount: 0, canResetProject: false, canCreateTemplate: false, disabledReason: "no-project-settings" } });
    await expect(empty.commands.handlers[h.createProjectTemplate]()).resolves.toMatchObject({ reason: "no-project-settings" });
  });

  it("surfaces main errors, adapter failures and thrown errors", async () => {
    const rig = setup();
    rig.setTemplate({ kind: "error", code: "settings-unavailable", message: "denied" });
    await expect(rig.commands.handlers[h.createProjectTemplate]()).resolves.toMatchObject({ kind: "failed" });
    rig.setTemplate({ kind: "failed", message: "offline" });
    await expect(rig.commands.handlers[h.createProjectTemplate]()).resolves.toMatchObject({ kind: "failed" });
    rig.setTemplate(new Error("boom"));
    const result = await rig.commands.handlers[h.createProjectTemplate]();
    expect(result).toMatchObject({ kind: "failed" });
    expect(rig.notices.filter((notice) => notice.level === "error")).toHaveLength(3);
  });

  it("maps an adapter-side unavailable / empty outcome to a reason", async () => {
    const rig = setup();
    rig.setTemplate({ kind: "empty" });
    await expect(rig.commands.handlers[h.createProjectTemplate]()).resolves.toMatchObject({ kind: "unavailable", reason: "no-project-settings" });
    rig.setTemplate({ kind: "unavailable", reason: "no-project" });
    await expect(rig.commands.handlers[h.createProjectTemplate]()).resolves.toMatchObject({ kind: "unavailable", reason: "no-project" });
  });
});

describe("row and category reset (SET-04)", () => {
  it("resetSetting (panel button entry) resets one setting without a dialog", async () => {
    const rig = setup();
    await expect(rig.commands.resetSetting(DIRECTION.id)).resolves.toEqual({ kind: "done", ids: [DIRECTION.id] });
    expect(rig.stores.direction.get()).toBe("horizontal");
    expect(rig.stores.optimize.get()).toBe(false);
    expect(rig.confirms).toHaveLength(0);
  });

  it("resetSetting rejects an unknown id", async () => {
    const rig = setup();
    await expect(rig.commands.resetSetting("nope")).resolves.toMatchObject({ kind: "unavailable", reason: "unknown-setting" });
  });

  it("resetCurrentSetting uses the focused row; the command and the button share one path", async () => {
    const rig = setup();
    await rig.commands.handlers[h.resetCurrentSetting]();
    expect(rig.stores.direction.get()).toBe("horizontal");
    rig.setFocused(OPTIMIZE.id);
    await rig.commands.handlers[h.resetCurrentSetting]();
    expect(rig.stores.optimize.get()).toBe(true);
  });

  it("resetCurrentSetting explains when nothing is focused or the tab is closed", async () => {
    const rig = setup();
    rig.setFocused(null);
    await expect(rig.commands.handlers[h.resetCurrentSetting]()).resolves.toMatchObject({ reason: "no-focused-setting" });
    rig.setPanelOpen(false);
    await expect(rig.commands.handlers[h.resetCurrentSetting]()).resolves.toMatchObject({ reason: "settings-not-open" });
    expect(rig.stores.direction.get()).toBe("vertical");
  });

  it("resetCategory resets every setting in the category and no others", async () => {
    const rig = setup();
    const result = await rig.commands.resetCategory("表示");
    expect(result.kind).toBe("done");
    expect(rig.stores.direction.get()).toBe("horizontal");
    expect(rig.stores.optimize.get()).toBe(true);
    expect(rig.stores.header.get()).toBe("H");
    expect(rig.confirms).toHaveLength(1);
  });

  it("resetCategory asks first with an explicit destructive label naming the category", async () => {
    const rig = setup();
    await rig.commands.resetCategory("表示");
    expect(rig.confirms).toHaveLength(1);
    expect(rig.confirms[0]).toMatchObject({ destructive: true, confirmLabel: "カテゴリ「表示」をリセット" });
    expect(rig.confirms[0]!.title).toContain("表示");
  });

  it("resetCategory cancel or dismiss changes nothing", async () => {
    for (const answer of ["cancelled", "dismissed"] as const) {
      const rig = setup({ answer });
      await expect(rig.commands.resetCategory("表示")).resolves.toEqual({ kind: "cancelled" });
      expect(rig.stores.direction.get()).toBe("vertical");
      expect(rig.stores.optimize.get()).toBe(false);
    }
  });

  it("resetCurrentCategory (command / palette) cannot bypass the confirmation", async () => {
    const rig = setup({ answer: "cancelled" });
    await expect(rig.commands.handlers[h.resetCurrentCategory]()).resolves.toEqual({ kind: "cancelled" });
    expect(rig.confirms).toHaveLength(1);
    expect(rig.stores.direction.get()).toBe("vertical");
  });

  it("a category with no settings does not open a dialog", async () => {
    const rig = setup();
    await expect(rig.commands.resetCategory("無い")).resolves.toMatchObject({ kind: "unavailable" });
    expect(rig.confirms).toHaveLength(0);
  });

  it("a second category reset while the dialog is pending is busy", async () => {
    const rig = setup();
    let release!: (value: ConfirmDialogResult) => void;
    rig.deps.confirmDialog.confirm = () => new Promise<ConfirmDialogResult>((resolve) => { release = resolve; });
    const first = rig.commands.resetCategory("表示");
    await expect(rig.commands.resetCategory("表示")).resolves.toEqual({ kind: "busy" });
    release("cancelled");
    await expect(first).resolves.toEqual({ kind: "cancelled" });
  });

  it("resetCurrentCategory follows the panel's selected category", async () => {
    const rig = setup();
    rig.setSelectedCategory("書き出し");
    await rig.commands.handlers[h.resetCurrentCategory]();
    expect(rig.stores.header.get()).toBe("");
    expect(rig.stores.direction.get()).toBe("vertical");
    rig.setSelectedCategory(null);
    await expect(rig.commands.handlers[h.resetCurrentCategory]()).resolves.toMatchObject({ reason: "no-selected-category" });
    rig.setPanelOpen(false);
    await expect(rig.commands.handlers[h.resetCurrentCategory]()).resolves.toMatchObject({ reason: "settings-not-open" });
  });

  it("names a provider category by its label, not its internal id, when it cannot be reset as a whole", async () => {
    const rig = setup();
    rig.setSelectedCategory("shortcuts");
    const result = await rig.commands.handlers[h.resetCurrentCategory]();
    expect(result).toMatchObject({ kind: "unavailable" });
    const message = (result as { message: string }).message;
    expect(message).toContain("ショートカット");
    expect(message).not.toContain("shortcuts");
    expect(rig.notices.at(-1)!.message).toBe(message);
  });

  it("reports a category with no settings", async () => {
    await expect(setup().commands.resetCategory("無い")).resolves.toMatchObject({ kind: "unavailable" });
  });
});

describe("open with the Reviewer warning (SET-01)", () => {
  it("opens without asking when the Reviewer is not open", async () => {
    const rig = setup();
    await expect(rig.commands.handlers[h.open]({ category: "表示" })).resolves.toEqual({ kind: "done" });
    expect(rig.confirms).toHaveLength(0);
    expect(rig.calls).toEqual(["open"]);
    expect(rig.deps.openSettingsTab).toHaveBeenCalledWith({ category: "表示" });
  });

  it("asks when the Reviewer is open; approval closes it and then opens", async () => {
    const rig = setup({ serviceViewOpen: true });
    await expect(rig.commands.openSettings()).resolves.toEqual({ kind: "done" });
    expect(rig.confirms[0]?.message).toBe(REVIEWER_WARNING_MESSAGE);
    expect(REVIEWER_WARNING_MESSAGE).toContain("Reviewer を閉じます。作業中の状態は失われます");
    // The native Reviewer view is moved away BEFORE the dialog is asked (it would cover the dialog), and it is not
    // resumed after an approval: the close that follows destroys it.
    expect(rig.calls).toEqual(["suspend", "confirm", "dismiss", "open"]);
  });

  it("waits for an asynchronous dismissal before opening", async () => {
    const rig = setup({ serviceViewOpen: true });
    rig.setDismiss(async () => { await Promise.resolve(); rig.calls.push("dismissed"); });
    await rig.commands.openSettings();
    expect(rig.calls).toEqual(["suspend", "confirm", "dismissed", "open"]);
  });

  it("cancel neither closes the Reviewer nor opens settings", async () => {
    const rig = setup({ serviceViewOpen: true, answer: "cancelled" });
    await expect(rig.commands.openSettings()).resolves.toEqual({ kind: "cancelled" });
    // The Reviewer stays open, so it is brought back after the dialog closes.
    expect(rig.calls).toEqual(["suspend", "confirm", "resume"]);
  });

  it("dismissing the dialog (Esc) also brings the Reviewer back and does not open settings", async () => {
    const rig = setup({ serviceViewOpen: true, answer: "dismissed" });
    await expect(rig.commands.openSettings()).resolves.toEqual({ kind: "cancelled" });
    expect(rig.calls).toEqual(["suspend", "confirm", "resume"]);
    expect(rig.deps.openSettingsTab).not.toHaveBeenCalled();
  });

  it("brings the Reviewer back when the dialog itself throws", async () => {
    const rig = setup({ serviceViewOpen: true });
    rig.deps.confirmDialog.confirm = async () => { rig.calls.push("confirm"); throw new Error("dialog failed"); };
    const rebuilt = createSettingsCommands(rig.deps);
    await expect(rebuilt.openSettings()).rejects.toThrow("dialog failed");
    expect(rig.calls).toEqual(["suspend", "confirm", "resume"]);
  });

  it("never shows the dialog when the Reviewer could not be moved away (it would be hidden behind the native view)", async () => {
    const rig = setup({ serviceViewOpen: true });
    rig.setSuspend(() => { rig.calls.push("suspend"); throw new Error("ipc down"); });
    await expect(rig.commands.openSettings()).resolves.toMatchObject({ kind: "failed" });
    expect(rig.confirms).toHaveLength(0);
    expect(rig.calls).toEqual(["suspend", "resume"]);
    expect(rig.deps.openSettingsTab).not.toHaveBeenCalled();
    expect(rig.notices.at(-1)?.level).toBe("error");
  });

  it("a failing resume after a cancel does not turn the cancel into an error", async () => {
    const rig = setup({ serviceViewOpen: true, answer: "cancelled" });
    rig.setResume(() => { throw new Error("resume failed"); });
    await expect(rig.commands.openSettings()).resolves.toEqual({ kind: "cancelled" });
  });

  it("does not suspend or ask when the Reviewer is not open", async () => {
    const rig = setup();
    await rig.commands.openSettings();
    expect(rig.calls).toEqual(["open"]);
  });

  it("does not open over a Reviewer that failed to close", async () => {
    const rig = setup({ serviceViewOpen: true });
    rig.setDismiss(() => { throw new Error("close failed"); });
    await expect(rig.commands.openSettings()).resolves.toMatchObject({ kind: "failed" });
    expect(rig.deps.openSettingsTab).not.toHaveBeenCalled();
    expect(rig.notices.at(-1)?.level).toBe("error");
    // The Reviewer is still open, so it must be visible again.
    expect(rig.calls).toEqual(["suspend", "confirm", "resume"]);
  });

  it("the guard applies on every open, including category opens used by U7", async () => {
    const rig = setup({ serviceViewOpen: true });
    await rig.commands.openSettings({ category: "ショートカット" });
    expect(rig.calls.slice(0, 2)).toEqual(["suspend", "confirm"]);
    expect(rig.deps.openSettingsTab).toHaveBeenCalledWith({ category: "ショートカット" });
  });
});

describe("focused-setting tracker (resetCurrentSetting's input)", () => {
  function panelRig() {
    const doc = new HostFakeDocument();
    const registry = new SettingsRegistry();
    addSetting(registry, DIRECTION);
    addSetting(registry, OPTIMIZE);
    const panel = createSettingsPanelView({ document: doc as unknown as Document, registry });
    doc.body.append(panel.element as unknown as HostFakeElement);
    let current: HTMLElement | null = panel.element;
    const tracker = createFocusedSettingTracker({
      document: doc as unknown as Document,
      getPanelElement: () => current,
      isKnownSetting: (id) => registry.get(id) !== null
    });
    const control = (id: string) => (panel.element as unknown as HostFakeElement).find((e) => e.dataset.settingControl === "true" && e.dataset.settingId === id)!;
    const outside = doc.createElement("input");
    doc.body.append(outside);
    return { doc, panel, tracker, control, outside, setPanel: (next: HTMLElement | null) => { current = next; } };
  }

  it("returns the focused row and remembers it after focus moves to the palette", () => {
    const rig = panelRig();
    expect(rig.tracker.getFocusedSettingId()).toBeNull();
    rig.control(OPTIMIZE.id).focus();
    expect(rig.tracker.getFocusedSettingId()).toBe(OPTIMIZE.id);
    rig.outside.focus();
    expect(rig.tracker.getFocusedSettingId()).toBe(OPTIMIZE.id);
    rig.control(DIRECTION.id).focus();
    expect(rig.tracker.getFocusedSettingId()).toBe(DIRECTION.id);
  });

  it("returns null when the panel is closed or replaced, and stops listening on dispose", () => {
    const rig = panelRig();
    rig.control(DIRECTION.id).focus();
    rig.setPanel(null);
    expect(rig.tracker.getFocusedSettingId()).toBeNull();
    rig.setPanel(rig.doc.createElement("section") as unknown as HTMLElement);
    expect(rig.tracker.getFocusedSettingId()).toBeNull();
    rig.tracker.dispose();
    expect(rig.doc.listenerCount("focusin")).toBe(0);
  });
});
