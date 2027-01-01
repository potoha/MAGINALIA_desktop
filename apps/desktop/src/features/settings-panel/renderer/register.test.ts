import { afterEach, describe, expect, it, vi } from "vitest";
import { APPLICATION_MENU_MANIFEST, APPLICATION_MENU_ROLE_KEYBINDINGS } from "../../../application-menu-contract";
import { CommandRegistry } from "../../../renderer/command-registry";
import { DEFAULT_KEYBINDINGS } from "../../../renderer/keybinding-service";
import { SettingsRegistry } from "../../../renderer/settings-registry";
import { SETTINGS_PANEL_COMMANDS } from "../manifest";
import type { SettingsPanelPreloadApi } from "../shared/preload-api";
import type { SettingsNotice } from "./commands/settings-commands";
import { createFakeSettingsPort, loadedUser, type FakeSettingsPort } from "./fake-settings-port";
import { FakeMutationObserver, HostFakeDocument, type HostFakeElement } from "./host/host-fake-dom";
import { LEGACY_KEYBINDINGS_STORAGE_KEY, LEGACY_PROMPT_MARKER_KEY } from "./keybind-io/legacy-keybindings";
import { DIRECTION, HEADER, OPTIMIZE, addSetting } from "./panel/test-support";
import { createKeybindFilePort, registerSettingsPanel, type SettingsPanelRegistration } from "./register";
import { MemoryStorage } from "./shortcuts/test-support";

// Integration of the module's pieces over hand-made fakes (node environment, no jsdom). Real Electron rendering,
// the real IPC, the native menu, <dialog> modality and OS key events are NOT VERIFIED here (U10).

const ALPHA = "maginalia.test.alpha";
const PROJECT_ID = "11111111-2222-4333-8444-555555555555";

interface RigOptions {
  readonly storage?: MemoryStorage | null;
  readonly api?: SettingsPanelPreloadApi | undefined;
  readonly serviceViewOpen?: () => boolean;
  readonly configurePort?: (port: FakeSettingsPort) => void;
  readonly withApi?: boolean;
}

interface WindowListener {
  readonly type: string;
  readonly handler: (event: unknown) => void;
}

const flush = async (times = 6): Promise<void> => {
  for (let index = 0; index < times; index += 1) await Promise.resolve();
};

let live: SettingsPanelRegistration[] = [];
afterEach(() => {
  for (const registration of live) registration.dispose();
  live = [];
  vi.unstubAllGlobals();
});

function setup(options: RigOptions = {}) {
  vi.stubGlobal("MutationObserver", FakeMutationObserver);
  const doc = new HostFakeDocument();
  const make = (tag: string, id?: string, className?: string): HostFakeElement => {
    const element = doc.createElement(tag);
    if (id !== undefined) element.id = id;
    if (className !== undefined) element.className = className;
    return element;
  };
  const editorArea = make("section", undefined, "editor-area");
  const strip = make("nav", "document-tabs");
  strip.hidden = true;
  editorArea.append(strip, make("section", "editor"));
  doc.body.append(editorArea);

  const commandRegistry = new CommandRegistry();
  const closedReviewer: string[] = [];
  /** `suspend` / `resume` of the Reviewer's native view, in order (what the entry parks and restores). */
  const serviceViewLog: string[] = [];
  for (const [id, title] of [
    ["maginalia.document.save", "保存"],
    ["maginalia.document.closeView", "アクティブなタブを閉じる"],
    ["maginalia.editor.toggleBold", "太字"],
    ["maginalia.workbench.showCommandPalette", "パレット"],
    [ALPHA, "テスト用コマンド"]
  ] as const) commandRegistry.register({ id, title }, () => undefined);
  commandRegistry.register({ id: "maginalia.shelf.closeReviewer", title: "エディターに戻る" }, () => { closedReviewer.push("closed"); });

  const settingsRegistry = new SettingsRegistry();
  addSetting(settingsRegistry, DIRECTION);
  addSetting(settingsRegistry, OPTIMIZE);
  addSetting(settingsRegistry, HEADER);

  const port = createFakeSettingsPort();
  options.configurePort?.(port);
  const api: SettingsPanelPreloadApi | undefined = options.withApi === false
    ? undefined
    : options.api ?? {
      load: (request) => port.load(request),
      update: (request) => port.update(request),
      createProjectTemplate: (request) => port.createProjectTemplate(request),
      migrateUser: (request) => port.migrateUser(request),
      pickKeybindFile: async () => ({ kind: "cancelled" }),
      saveKeybindFile: async () => ({ kind: "cancelled" })
    };

  const contextListeners = new Set<() => void>();
  let projectId: string | null = null;
  const windowListeners: WindowListener[] = [];
  const fakeWindow = {
    addEventListener: (type: string, handler: (event: unknown) => void) => { windowListeners.push({ type, handler }); },
    removeEventListener: (type: string, handler: (event: unknown) => void) => {
      const index = windowListeners.findIndex((entry) => entry.type === type && entry.handler === handler);
      if (index >= 0) windowListeners.splice(index, 1);
    }
  };
  const statuses: SettingsNotice[] = [];
  const executed: string[] = [];
  let modalChanges = 0;
  const storage = options.storage === undefined ? new MemoryStorage() : options.storage;

  const registration = registerSettingsPanel({
    document: doc as unknown as Document,
    commandRegistry,
    settingsRegistry,
    api,
    getContext: () => ({}),
    subscribeContext: (listener) => {
      contextListeners.add(listener);
      listener();
      return () => contextListeners.delete(listener);
    },
    getProjectId: () => projectId,
    executeCommand: async (id) => {
      executed.push(id);
      const result = await commandRegistry.execute(id, {});
      return result.kind === "executed";
    },
    isServiceViewOpen: options.serviceViewOpen ?? (() => false),
    suspendServiceView: () => { serviceViewLog.push("suspend"); },
    resumeServiceView: () => { serviceViewLog.push("resume"); },
    reportStatus: (notice) => { statuses.push(notice); },
    onModalStateChange: () => { modalChanges += 1; },
    storage,
    window: fakeWindow as never,
    platform: "windows"
  });
  live.push(registration);

  const find = (predicate: (element: HostFakeElement) => boolean): HostFakeElement | undefined =>
    doc.body.find((element) => predicate(element as HostFakeElement)) as HostFakeElement | undefined;
  const button = (action: string): HostFakeElement | undefined => find((element) => element.tagName === "button" && element.dataset.action === action);
  const dialog = (): HostFakeElement | undefined => find((element) => element.tagName === "dialog");
  const run = async (id: string): Promise<boolean> => {
    const result = await commandRegistry.execute(id, {});
    await flush();
    return result.kind === "executed";
  };
  async function until(condition: () => boolean, label: string): Promise<void> {
    for (let index = 0; index < 60; index += 1) {
      if (condition()) return;
      await flush(2);
    }
    throw new Error(`Timed out waiting for ${label}`);
  }
  return {
    doc, commandRegistry, settingsRegistry, port, registration, storage, statuses, executed, closedReviewer, serviceViewLog, windowListeners,
    modalChanges: () => modalChanges,
    setProject(next: string | null) {
      projectId = next;
      for (const listener of [...contextListeners]) listener();
    },
    /** Changes the open project without any context notification (a direct A -> B switch). */
    setProjectSilently(next: string | null) { projectId = next; },
    find, button, dialog, run, until,
    panelHost: () => doc.getElementById("settings-panel-host"),
    reason: () => find((element) => element.className === "settings-panel-actions-reason"),
    noticeTexts: () => doc.body.findAll((element) => (element as HostFakeElement).className === "settings-panel-notice").map((element) => element.textContent)
  };
}

// SET-01, SET-04, SET-05, SET-06, SET-07, SET-08, SET-09, SET-10, SET-15, SET-16.
describe("registerSettingsPanel: commands (SET-10)", () => {
  it("registers every manifest command under the 設定 category, each runnable from the palette path", async () => {
    const rig = setup();
    await rig.registration.ready;
    for (const command of SETTINGS_PANEL_COMMANDS) {
      const descriptor = rig.commandRegistry.get(command.id);
      expect(descriptor, command.id).not.toBeNull();
      expect(descriptor?.category).toBe("設定");
      expect(descriptor?.title).toBe(command.title);
    }
    // The three pre-existing ids keep their ids and Japanese titles.
    expect(rig.commandRegistry.get("maginalia.settings.open")?.title).toBe("設定");
    expect(rig.commandRegistry.get("maginalia.settings.shortcuts")?.title).toBe("ショートカット設定");
    expect(rig.commandRegistry.get("maginalia.help.cheatSheet")?.title).toBe("ショートカット一覧");
  });

  it("opens the settings tab (not a modal) with the open command; a second run reuses the single tab", async () => {
    const rig = setup();
    await rig.registration.ready;
    expect(rig.panelHost()).toBeNull();
    expect(await rig.run("maginalia.settings.open")).toBe(true);
    expect(rig.panelHost()).not.toBeNull();
    expect(rig.find((e) => e.getAttribute("data-settings-panel-tab") !== null)).toBeDefined();
    expect(rig.dialog()).toBeUndefined();
    await rig.run("maginalia.settings.open");
    expect(rig.doc.body.findAll((e) => e.id === "settings-panel-host")).toHaveLength(1);
  });

  it("shortcuts and cheat-sheet commands open the matching category of the same tab", async () => {
    const rig = setup();
    await rig.registration.ready;
    await rig.run("maginalia.settings.shortcuts");
    const selected = (): string | null => rig.find((e) => e.dataset.category !== undefined && e.getAttribute("aria-current") === "true")?.dataset.category ?? null;
    expect(selected()).toBe("shortcuts");
    await rig.run("maginalia.help.cheatSheet");
    expect(selected()).toBe("cheatsheet");
    expect(rig.doc.body.findAll((e) => e.id === "settings-panel-host")).toHaveLength(1);
  });

  it("close and focusSearch commands act on the live panel", async () => {
    const rig = setup();
    await rig.registration.ready;
    await rig.run("maginalia.settings.close");
    expect(rig.panelHost()).toBeNull();
    await rig.run("maginalia.settings.focusSearch");
    expect(rig.panelHost()).not.toBeNull();
    expect((rig.doc.activeElement as HostFakeElement | null)?.type).toBe("search");
    await rig.run("maginalia.settings.close");
    expect(rig.panelHost()).toBeNull();
  });

  it("Ctrl+W hook: closes only a settings tab that is in front", async () => {
    const rig = setup();
    await rig.registration.ready;
    expect(rig.registration.closeIfSelected()).toBe(false);
    await rig.run("maginalia.settings.open");
    expect(rig.registration.closeIfSelected()).toBe(true);
    expect(rig.panelHost()).toBeNull();
    expect(rig.registration.closeIfSelected()).toBe(false);
  });
});

describe("registerSettingsPanel: Reviewer warning (SET-01)", () => {
  it("asks before closing the Reviewer, closes it with the existing command only after approval, then opens", async () => {
    const rig = setup({ serviceViewOpen: () => true });
    await rig.registration.ready;
    const pending = rig.run("maginalia.settings.open");
    await rig.until(() => rig.dialog() !== undefined, "the Reviewer warning");
    expect(rig.dialog()?.textContent).toContain("Reviewer を閉じます");
    expect(rig.panelHost()).toBeNull();
    expect(rig.closedReviewer).toHaveLength(0);
    // The native Reviewer view was moved away before the dialog appeared, and is not brought back after an approval.
    expect(rig.serviceViewLog).toEqual(["suspend"]);
    rig.button("confirm")!.click();
    await pending;
    expect(rig.serviceViewLog).toEqual(["suspend"]);
    expect(rig.executed).toContain("maginalia.shelf.closeReviewer");
    expect(rig.closedReviewer).toHaveLength(1);
    expect(rig.panelHost()).not.toBeNull();
  });

  it("a cancelled warning neither closes the Reviewer nor opens the tab", async () => {
    const rig = setup({ serviceViewOpen: () => true });
    await rig.registration.ready;
    const pending = rig.run("maginalia.settings.open");
    await rig.until(() => rig.dialog() !== undefined, "the Reviewer warning");
    rig.button("cancel")!.click();
    await pending;
    expect(rig.closedReviewer).toHaveLength(0);
    expect(rig.panelHost()).toBeNull();
    // The Reviewer stays open, so its native view is brought back.
    expect(rig.serviceViewLog).toEqual(["suspend", "resume"]);
  });

  it("does not touch the Reviewer's view when it is not open", async () => {
    const rig = setup();
    await rig.registration.ready;
    await rig.run("maginalia.settings.open");
    expect(rig.serviceViewLog).toEqual([]);
  });
});

describe("registerSettingsPanel: buttons dispatch commands (SET-05, SET-06, SET-07)", () => {
  it("shows the project actions disabled with the reason while no project is open", async () => {
    const rig = setup();
    await rig.registration.ready;
    await rig.run("maginalia.settings.open");
    expect(rig.button("reset-project")?.getAttribute("aria-disabled")).toBe("true");
    expect(rig.button("create-project-template")?.getAttribute("aria-disabled")).toBe("true");
    expect(rig.reason()?.textContent).toBe("プロジェクトが開かれていません");
    // A disabled button does not start its command.
    rig.button("reset-project")!.click();
    await flush();
    expect(rig.executed).not.toContain("maginalia.settings.resetProject");
  });

  it("enables them once a project is open and follows the project; the reset button asks first", async () => {
    const rig = setup();
    await rig.registration.ready;
    await rig.run("maginalia.settings.open");
    rig.setProject(PROJECT_ID);
    await rig.until(() => rig.port.calls.load.some((request) => request.scope === "project"), "project settings load");
    await flush();
    expect(rig.button("reset-project")?.getAttribute("aria-disabled")).toBeNull();
    expect(rig.reason()?.hidden).toBe(true);
    const header = rig.settingsRegistry.setValue(HEADER.id, "見出し");
    expect(header.kind).toBe("updated");
    rig.button("reset-project")!.click();
    await rig.until(() => rig.dialog() !== undefined, "the project reset confirmation");
    expect(rig.executed).toContain("maginalia.settings.resetProject");
    expect(rig.settingsRegistry.getValue(HEADER.id)).toMatchObject({ value: "見出し" });
    rig.button("confirm")!.click();
    await flush(10);
    expect(rig.settingsRegistry.getValue(HEADER.id)).toMatchObject({ value: "" });
  });

  it("creates the template through the command and reports where it went", async () => {
    const rig = setup();
    await rig.registration.ready;
    await rig.run("maginalia.settings.open");
    rig.setProject(PROJECT_ID);
    await rig.until(() => rig.port.calls.load.some((request) => request.scope === "project"), "project settings load");
    await flush();
    rig.button("create-project-template")!.click();
    await rig.until(() => rig.port.calls.createProjectTemplate.length === 1, "template request");
    await flush();
    expect(rig.statuses.some((notice) => notice.message.includes(".maginalia/settings.template.json"))).toBe(true);
    expect(rig.noticeTexts().some((text) => text.includes("テンプレートを作成しました"))).toBe(true);
  });

  it("follows a direct project A -> B switch even when the command context never changes", async () => {
    const OTHER_ID = "99999999-2222-4333-8444-555555555555";
    const rig = setup();
    await rig.registration.ready;
    await rig.run("maginalia.settings.open");
    rig.setProject(PROJECT_ID);
    await rig.until(() => rig.port.calls.load.some((request) => request.scope === "project" && request.projectId === PROJECT_ID), "project A load");
    await flush();
    // No context notification: only the project id behind getProjectId() changes.
    rig.setProjectSilently(OTHER_ID);
    await rig.run("maginalia.settings.createProjectTemplate");
    await rig.until(() => rig.port.calls.createProjectTemplate.length === 1, "template request");
    expect(rig.port.calls.load.some((request) => request.scope === "project" && request.projectId === OTHER_ID)).toBe(true);
    expect(rig.port.calls.createProjectTemplate[0]).toMatchObject({ projectId: OTHER_ID });
  });

  it("user reset asks first, resets only values (the shortcuts stay), and the answer no changes nothing", async () => {
    const rig = setup();
    await rig.registration.ready;
    await rig.run("maginalia.settings.open");
    rig.settingsRegistry.setValue(DIRECTION.id, "vertical");
    expect(rig.registration.keybindingService.setBinding(ALPHA, "Mod+Alt+K").kind).toBe("updated");
    rig.button("reset-user")!.click();
    await rig.until(() => rig.dialog() !== undefined, "the user reset confirmation");
    expect(rig.registration.isModalOpen()).toBe(true);
    rig.button("cancel")!.click();
    await rig.until(() => rig.button("reset-user")!.getAttribute("aria-busy") === null, "the first command to settle");
    expect(rig.settingsRegistry.getValue(DIRECTION.id)).toMatchObject({ value: "vertical" });
    expect(rig.registration.isModalOpen()).toBe(false);

    rig.button("reset-user")!.click();
    await rig.until(() => rig.dialog() !== undefined, "the user reset confirmation");
    rig.button("confirm")!.click();
    await flush(10);
    expect(rig.settingsRegistry.getValue(DIRECTION.id)).toMatchObject({ value: "horizontal" });
    expect(rig.registration.keybindingService.getBinding(ALPHA)).toBe("Mod+Alt+K");
  });

  it("the row and category reset buttons use the same confirmation-aware commands", async () => {
    const rig = setup();
    await rig.registration.ready;
    await rig.run("maginalia.settings.open");
    rig.settingsRegistry.setValue(DIRECTION.id, "vertical");
    rig.find((e) => e.tagName === "button" && e.dataset.action === "reset-category" && e.dataset.category === "表示")!.click();
    await rig.until(() => rig.dialog() !== undefined, "the category reset confirmation");
    expect(rig.settingsRegistry.getValue(DIRECTION.id)).toMatchObject({ value: "vertical" });
    rig.button("confirm")!.click();
    await flush(10);
    expect(rig.settingsRegistry.getValue(DIRECTION.id)).toMatchObject({ value: "horizontal" });
  });
});

describe("registerSettingsPanel: shortcut recording and the native menu (SET-09, risk 8)", () => {
  async function armRecorder(rig: ReturnType<typeof setup>): Promise<HostFakeElement> {
    await rig.registration.ready;
    await rig.run("maginalia.settings.shortcuts");
    const input = rig.find((e) => e.tagName === "input" && e.dataset.commandId === ALPHA && e.getAttribute("data-shortcut-recorder") !== null)!;
    input.focus();
    return input;
  }
  const keydown = (rig: ReturnType<typeof setup>): WindowListener => rig.windowListeners.find((entry) => entry.type === "keydown")!;

  it("is modal for the native menu only while a recorder is armed, and tells the entry when that changes", async () => {
    const rig = setup();
    const before = rig.modalChanges();
    expect(rig.registration.isModalOpen()).toBe(false);
    const input = await armRecorder(rig);
    expect(input.dataset.recording).toBe("true");
    expect(rig.registration.isModalOpen()).toBe(true);
    expect(rig.modalChanges()).toBeGreaterThan(before);
    expect(rig.registration.commandsAllowedWhileModal.size).toBe(0);
    input.listeners.get("blur")!.forEach((handler) => handler({ type: "blur" }));
    expect(rig.registration.isModalOpen()).toBe(false);
  });

  it("marks the armed recorder's key events as handled before the entry's global handler runs, except Tab / Enter", async () => {
    const rig = setup();
    const input = await armRecorder(rig);
    const listener = keydown(rig);
    const press = (key: string, target: unknown, mods: { ctrlKey?: boolean; shiftKey?: boolean } = {}): boolean => {
      let prevented = false;
      listener.handler({ key, ctrlKey: false, altKey: false, metaKey: false, ...mods, target, preventDefault: () => { prevented = true; } });
      return prevented;
    };
    expect(press("s", input)).toBe(true);
    expect(press("Escape", input)).toBe(true);
    expect(press("Tab", input)).toBe(false);
    expect(press("Enter", input)).toBe(false);
    expect(press("Tab", input, { shiftKey: true })).toBe(false);
    expect(press("Tab", input, { ctrlKey: true })).toBe(true);
    expect(press("Enter", input, { ctrlKey: true })).toBe(true);
    expect(press("s", rig.doc.body)).toBe(false);
    // Not armed any more: the same input no longer claims keys.
    input.listeners.get("blur")!.forEach((handler) => handler({ type: "blur" }));
    expect(press("s", input)).toBe(false);
  });

  it("listens in the capture phase and removes the listener on dispose", async () => {
    const rig = setup();
    await rig.registration.ready;
    // The recorder claim and the close-chord claim.
    expect(rig.windowListeners.filter((entry) => entry.type === "keydown")).toHaveLength(2);
    rig.registration.dispose();
    expect(rig.windowListeners).toHaveLength(0);
    expect(rig.commandRegistry.get("maginalia.settings.open")).toBeNull();
  });
});

describe("registerSettingsPanel: Ctrl+W with the settings tab in front (SET-01)", () => {
  /** Dispatches a keydown through the window's capture listeners in registration order, like the platform does. */
  function press(rig: ReturnType<typeof setup>, init: { key?: string; ctrlKey?: boolean; altKey?: boolean; target?: unknown; isComposing?: boolean; repeat?: boolean } = {}) {
    const state = { defaultPrevented: false, stopped: false };
    const event = {
      key: "w", ctrlKey: true, altKey: false, metaKey: false, shiftKey: false, isComposing: false, repeat: false, target: rig.doc.body, ...init,
      get defaultPrevented() { return state.defaultPrevented; },
      preventDefault: () => { state.defaultPrevented = true; },
      stopImmediatePropagation: () => { state.stopped = true; },
      stopPropagation: () => undefined,
      getModifierState: () => false
    };
    for (const listener of rig.windowListeners.filter((entry) => entry.type === "keydown")) {
      listener.handler(event);
      if (state.stopped) break;
    }
    return state;
  }

  it("pins the setup: Window > Close is still a role in the manifest (Mod+W natively), and closeView now owns Mod+W by default", () => {
    const windowMenu = APPLICATION_MENU_MANIFEST.find((menu) => menu.label === "ウィンドウ");
    expect(windowMenu?.items).toContainEqual(expect.objectContaining({ kind: "role", role: "close" }));
    expect(APPLICATION_MENU_ROLE_KEYBINDINGS.close).toBe("Mod+W");
    expect(DEFAULT_KEYBINDINGS["maginalia.document.closeView"]).toBe("Mod+W");
  });

  /** A target inside another overlay (the command palette or an unrelated dialog). */
  const insideOverlay = { closest: (selector: string) => selector.includes("dialog") ? {} : null };

  it("leaves the key alone inside the command palette or another dialog, like the entry's global handler (SET-01)", async () => {
    const rig = setup();
    await rig.registration.ready;
    await rig.run("maginalia.settings.open");
    const state = press(rig, { target: insideOverlay });
    await flush();
    expect(state).toEqual({ defaultPrevented: false, stopped: false });
    expect(rig.executed).not.toContain("maginalia.settings.close");
    expect(rig.panelHost()).not.toBeNull();
    // Outside the overlay it closes as usual.
    press(rig, { target: { closest: () => null } });
    await flush();
    expect(rig.panelHost()).toBeNull();
  });

  it("swallows the auto-repeats of a held Ctrl+W after the settings tab closed, so they never reach the document behind it", async () => {
    const rig = setup();
    await rig.registration.ready;
    await rig.run("maginalia.settings.open");
    expect(press(rig).stopped).toBe(true);
    await flush();
    expect(rig.panelHost()).toBeNull();
    // The tab is gone, but the held key keeps repeating: still claimed (not left to closeView or the native role).
    for (let index = 0; index < 3; index += 1) expect(press(rig, { repeat: true })).toEqual({ defaultPrevented: true, stopped: true });
    expect(rig.executed.filter((id) => id === "maginalia.settings.close")).toHaveLength(1);
    // A fresh press ends the hold; with nothing of ours in front it is no longer claimed.
    expect(press(rig)).toEqual({ defaultPrevented: false, stopped: false });
    expect(press(rig, { repeat: true })).toEqual({ defaultPrevented: false, stopped: false });
  });

  it("does not swallow a repeat of other keys, nor a repeat that began before the settings tab was in front", async () => {
    const rig = setup();
    await rig.registration.ready;
    await rig.run("maginalia.settings.open");
    expect(press(rig, { key: "q", repeat: true }).defaultPrevented).toBe(false);
    // Not a hold that started with a claimed close: an initial repeat while the tab is in front still closes it once.
    press(rig, { repeat: true });
    await flush();
    expect(rig.panelHost()).toBeNull();
  });

  it("closes the settings tab and marks the key handled, so the native Window > Close accelerator does not quit the app", async () => {
    const rig = setup();
    await rig.registration.ready;
    await rig.run("maginalia.settings.open");
    expect(rig.panelHost()).not.toBeNull();
    const state = press(rig);
    await flush();
    expect(state.defaultPrevented).toBe(true);
    // Stopped, so the entry's own global handler (registered later) never sees it.
    expect(state.stopped).toBe(true);
    expect(rig.executed).toContain("maginalia.settings.close");
    expect(rig.panelHost()).toBeNull();
  });

  it("works without any document: the settings tab is the only thing open", async () => {
    // `maginalia.document.closeView` is disabled here (no document), which is exactly the case where the key used to
    // fall through to the native role. This module needs nothing from the document commands.
    const rig = setup();
    await rig.registration.ready;
    await rig.run("maginalia.settings.open");
    press(rig);
    await flush();
    expect(rig.panelHost()).toBeNull();
  });

  it("on Windows/Linux claims only closeView's current assignment: a rebound closeView frees Ctrl+W and claims the new chord", async () => {
    const rig = setup();
    await rig.registration.ready;
    await rig.run("maginalia.settings.open");
    const service = rig.registration.keybindingService;
    expect(service.getBinding("maginalia.document.closeView")).toBe("Mod+W");
    expect(service.setBinding("maginalia.document.closeView", "Mod+Alt+K").kind).toBe("updated");
    // The fixed Mod+W is no longer ours to take.
    expect(press(rig)).toEqual({ defaultPrevented: false, stopped: false });
    expect(rig.panelHost()).not.toBeNull();
    // The new assignment closes the settings tab.
    const state = press(rig, { key: "k", altKey: true });
    await flush();
    expect(state.stopped).toBe(true);
    expect(rig.panelHost()).toBeNull();
  });

  it("does nothing when the settings tab is not open or not in front", async () => {
    const rig = setup();
    await rig.registration.ready;
    expect(press(rig)).toEqual({ defaultPrevented: false, stopped: false });
    expect(rig.executed).not.toContain("maginalia.settings.close");
  });

  it("ignores other keys and a Ctrl+W in the middle of IME composition", async () => {
    const rig = setup();
    await rig.registration.ready;
    await rig.run("maginalia.settings.open");
    expect(press(rig, { key: "q" }).defaultPrevented).toBe(false);
    expect(press(rig, { ctrlKey: false }).defaultPrevented).toBe(false);
    expect(press(rig, { isComposing: true }).defaultPrevented).toBe(false);
    expect(rig.panelHost()).not.toBeNull();
  });

  it("swallows the key but closes nothing while a shortcut recorder is armed", async () => {
    const rig = setup();
    await rig.registration.ready;
    await rig.run("maginalia.settings.shortcuts");
    const input = rig.find((e) => e.tagName === "input" && e.dataset.commandId === ALPHA && e.getAttribute("data-shortcut-recorder") !== null)!;
    input.focus();
    expect(rig.registration.isModalOpen()).toBe(true);
    const state = press(rig, { target: input });
    await flush();
    // The recorder claimed it (defaultPrevented), so the native accelerator is blocked and the tab stays.
    expect(state.defaultPrevented).toBe(true);
    expect(rig.executed).not.toContain("maginalia.settings.close");
    expect(rig.panelHost()).not.toBeNull();
  });

  it("swallows the key but closes nothing while a settings dialog is open", async () => {
    const rig = setup();
    await rig.registration.ready;
    await rig.run("maginalia.settings.open");
    const pending = rig.run("maginalia.settings.resetUser");
    await rig.until(() => rig.dialog() !== undefined, "the reset confirmation");
    expect(rig.registration.isModalOpen()).toBe(true);
    const state = press(rig, { target: rig.dialog() });
    await flush();
    expect(state.defaultPrevented).toBe(true);
    expect(rig.executed).not.toContain("maginalia.settings.close");
    expect(rig.panelHost()).not.toBeNull();
    rig.button("cancel")!.click();
    await pending;
  });

  it("stops listening on dispose", async () => {
    const rig = setup();
    await rig.registration.ready;
    await rig.run("maginalia.settings.open");
    rig.registration.dispose();
    expect(press(rig).defaultPrevented).toBe(false);
  });
});

describe("registerSettingsPanel: legacy keybindings (SET-16)", () => {
  function legacyStorage(): MemoryStorage {
    const storage = new MemoryStorage();
    storage.setItem(LEGACY_KEYBINDINGS_STORAGE_KEY, JSON.stringify({ version: 1, overrides: { [ALPHA]: "Mod+Alt+K" } }));
    return storage;
  }

  it("never applies or migrates 0.2.0 shortcuts silently, and leaves the old storage untouched", async () => {
    const storage = legacyStorage();
    const before = storage.getItem(LEGACY_KEYBINDINGS_STORAGE_KEY);
    // A first start (no user file yet) runs the value migration; it must not carry the shortcuts along.
    const rig = setup({ storage, configurePort: (port) => {
      port.loadResult = (request) => request.scope === "user"
        ? loadedUser("missing")
        : { kind: "loaded", scope: "project", status: "missing", values: {}, keybindingOverrides: {}, droppedEntries: 0 };
    } });
    await rig.until(() => rig.dialog() !== undefined, "the legacy question");
    expect(rig.dialog()?.textContent).toContain("以前のショートカットを読み込みますか");
    expect(rig.registration.keybindingService.getBinding(ALPHA)).toBeNull();
    expect(rig.port.calls.migrateUser[0]?.keybindings).toEqual({});
    expect(rig.port.userOverrides).toEqual({});
    expect(storage.getItem(LEGACY_KEYBINDINGS_STORAGE_KEY)).toBe(before);
    rig.button("cancel")!.click();
    await rig.registration.ready;
  });

  it("「読み込まない」 keeps the defaults and is never asked again", async () => {
    const storage = legacyStorage();
    const first = setup({ storage });
    await first.until(() => first.dialog() !== undefined, "the legacy question");
    first.button("cancel")!.click();
    await first.registration.ready;
    expect(first.registration.keybindingService.getBinding(ALPHA)).toBeNull();
    expect(storage.getItem(LEGACY_PROMPT_MARKER_KEY)).not.toBeNull();
    first.registration.dispose();

    const second = setup({ storage });
    await second.registration.ready;
    expect(second.dialog()).toBeUndefined();
    expect(second.registration.keybindingService.getBinding(ALPHA)).toBeNull();
  });

  it("「読み込む」 goes through the difference review, applies, saves to the file and records the decision", async () => {
    const storage = legacyStorage();
    const rig = setup({ storage });
    await rig.until(() => rig.dialog() !== undefined, "the legacy question");
    rig.button("confirm")!.click();
    await rig.until(() => rig.button("apply") !== undefined, "the difference review");
    expect(rig.registration.keybindingService.getBinding(ALPHA)).toBeNull();
    rig.button("apply")!.click();
    await rig.registration.ready;
    expect(rig.registration.keybindingService.getBinding(ALPHA)).toBe("Mod+Alt+K");
    expect(rig.port.userOverrides[ALPHA]).toBe("Mod+Alt+K");
    expect(storage.getItem(LEGACY_PROMPT_MARKER_KEY)).not.toBeNull();
  });

  it("no legacy data: no question and no marker", async () => {
    const rig = setup();
    await rig.registration.ready;
    expect(rig.dialog()).toBeUndefined();
    expect(rig.storage?.getItem(LEGACY_PROMPT_MARKER_KEY)).toBeNull();
  });
});

describe("registerSettingsPanel: persistence and notices (SET-08)", () => {
  it("mirrors a shortcut change to the user file and writes nothing to localStorage", async () => {
    const rig = setup();
    await rig.registration.ready;
    expect(rig.registration.keybindingService.setBinding(ALPHA, "Mod+Alt+J").kind).toBe("updated");
    await flush(10);
    expect(rig.port.userOverrides[ALPHA]).toBe("Mod+Alt+J");
    expect(rig.storage?.getItem(LEGACY_KEYBINDINGS_STORAGE_KEY)).toBeNull();
  });

  it("applies file values and shortcuts at startup", async () => {
    const rig = setup({ configurePort: (port) => {
      port.userValues = { [DIRECTION.id]: "vertical" };
      port.userOverrides = { [ALPHA]: "Mod+Alt+L" };
    } });
    await rig.registration.ready;
    expect(rig.settingsRegistry.getValue(DIRECTION.id)).toMatchObject({ value: "vertical" });
    expect(rig.registration.keybindingService.getBinding(ALPHA)).toBe("Mod+Alt+L");
  });

  it("reports a corrupt settings file once on the status line and keeps showing it in the panel", async () => {
    const rig = setup({ configurePort: (port) => {
      port.loadResult = (request) => request.scope === "user"
        ? loadedUser("recovered", {}, { quarantinedAs: "user-settings.json.corrupt-1" })
        : { kind: "loaded", scope: "project", status: "ok", values: {}, keybindingOverrides: {}, droppedEntries: 0 };
    } });
    await rig.registration.ready;
    const reported = rig.statuses.filter((notice) => notice.message.includes("壊れていた"));
    expect(reported).toHaveLength(1);
    expect(reported[0]?.level).toBe("warning");
    expect(reported[0]?.message).toContain("user-settings.json.corrupt-1");
    await rig.run("maginalia.settings.open");
    expect(rig.noticeTexts().some((text) => text.includes("壊れていた"))).toBe(true);
    // Opening the panel again does not report it again.
    await rig.run("maginalia.settings.close");
    await rig.run("maginalia.settings.open");
    expect(rig.statuses.filter((notice) => notice.message.includes("壊れていた"))).toHaveLength(1);
  });

  it("without the preload API the application still starts: defaults, and a visible error", async () => {
    const rig = setup({ withApi: false });
    await rig.registration.ready;
    expect(rig.statuses.some((notice) => notice.level === "error" && notice.message.includes("読み込めませんでした"))).toBe(true);
    expect(rig.registration.keybindingService.setBinding(ALPHA, "Mod+Alt+K").kind).toBe("updated");
    await rig.run("maginalia.settings.open");
    expect(rig.panelHost()).not.toBeNull();
  });
});

describe("createKeybindFilePort", () => {
  const api = (overrides: Partial<SettingsPanelPreloadApi>): SettingsPanelPreloadApi => ({
    load: async () => { throw new Error("unused"); },
    update: async () => { throw new Error("unused"); },
    createProjectTemplate: async () => { throw new Error("unused"); },
    migrateUser: async () => { throw new Error("unused"); },
    pickKeybindFile: async () => ({ kind: "cancelled" }),
    saveKeybindFile: async () => ({ kind: "cancelled" }),
    ...overrides
  });

  it("maps pick results: a file, a cancel, a refusal (as an Error with its message) and a malformed reply", async () => {
    expect(await createKeybindFilePort(api({ pickKeybindFile: async () => ({ kind: "picked", name: "キー.json", text: "{}" }) })).pickKeybindFile())
      .toEqual({ name: "キー.json", text: "{}" });
    expect(await createKeybindFilePort(api({})).pickKeybindFile()).toBeNull();
    await expect(createKeybindFilePort(api({ pickKeybindFile: async () => ({ kind: "error", message: "大きすぎます" }) })).pickKeybindFile())
      .rejects.toThrow("大きすぎます");
    await expect(createKeybindFilePort(api({ pickKeybindFile: async () => ({ kind: "bogus" } as never) })).pickKeybindFile())
      .rejects.toThrow();
    await expect(createKeybindFilePort(api({ pickKeybindFile: async () => null as never })).pickKeybindFile()).rejects.toThrow();
  });

  it("maps save results and sends only the contract's fields", async () => {
    const sent: unknown[] = [];
    const saved = createKeybindFilePort(api({ saveKeybindFile: async (request) => { sent.push(request); return { kind: "saved" }; } }));
    expect(await saved.saveKeybindFile("keybind.json", "{}")).toBe("saved");
    expect(sent).toEqual([{ suggestedName: "keybind.json", text: "{}" }]);
    expect(await createKeybindFilePort(api({})).saveKeybindFile("keybind.json", "{}")).toBe("cancelled");
    expect(await createKeybindFilePort(api({ saveKeybindFile: async () => ({ kind: "error", message: "書き込めません" }) })).saveKeybindFile("keybind.json", "{}"))
      .toEqual({ error: "書き込めません" });
    await expect(createKeybindFilePort(api({ saveKeybindFile: async () => ({ kind: "?" } as never) })).saveKeybindFile("keybind.json", "{}")).rejects.toThrow();
  });
});

describe("registerSettingsPanel: panels in windows of their own", () => {
  function childDocument(): HostFakeDocument {
    const child = new HostFakeDocument();
    Object.assign(child, { hasFocus: () => true });
    Object.assign(child.body, { ownerDocument: child });
    return child;
  }
  const dialogIn = (doc: HostFakeDocument) => doc.body.find((e) => e.tagName === "dialog");

  it("settles a confirmation left open in a window that closes, so the next one can be asked", async () => {
    const rig = setup();
    await rig.registration.ready;
    const child = childDocument();
    const close = rig.registration.mountPanel(child.body as unknown as HTMLElement);
    const pending = rig.run("maginalia.settings.resetUser");
    await rig.until(() => dialogIn(child) !== undefined, "the confirmation in the window");
    expect(rig.registration.isModalOpen()).toBe(true);
    close();
    await pending;
    expect(rig.registration.isModalOpen()).toBe(false);
    void rig.run("maginalia.settings.resetUser");
    await rig.until(() => rig.dialog() !== undefined, "the next confirmation");
    rig.button("cancel")!.click();
  });

  it("resets the category of the panel used last, also the export window's", async () => {
    const rig = setup();
    await rig.registration.ready;
    await rig.registration.openCategory("表示");
    const child = childDocument();
    const close = rig.registration.mountExportPanel(child.body as unknown as HTMLElement);
    rig.settingsRegistry.setValue(DIRECTION.id, "vertical");
    void rig.run("maginalia.settings.resetCurrentCategory");
    await flush(10);
    // The export panel was opened last: its category (書き出し) is the one asked about.
    // The window has the focus, so the question is asked there.
    const asked = (): string => dialogIn(child)?.textContent ?? "";
    const cancel = async (): Promise<void> => {
      (child.body.find((e) => e.dataset.action === "cancel") as HostFakeElement).click();
      await flush(10);
    };
    expect(asked()).toContain("書き出し");
    await cancel();
    // Back in the settings tab of the main window.
    rig.doc.emit("pointerdown", rig.find((e) => e.dataset.action === "reset-category" && e.dataset.category === "表示")!);
    Object.assign(child, { hasFocus: () => false });
    void rig.run("maginalia.settings.resetCurrentCategory");
    await flush(10);
    expect(rig.dialog()?.textContent).toContain("表示");
    rig.button("cancel")!.click();
    close();
  });
});
