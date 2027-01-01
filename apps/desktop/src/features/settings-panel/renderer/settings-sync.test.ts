import { describe, expect, it } from "vitest";
import { CommandRegistry } from "../../../renderer/command-registry";
import { KeybindingService } from "../../../renderer/keybinding-service";
import { SettingsRegistry, type SettingDefinition } from "../../../renderer/settings-registry";
import { createFakeSettingsPort, loadedUser } from "./fake-settings-port";
import { createProjectSettingsAdapter } from "./project-settings-adapter";
import { createUserSettingsSync } from "./user-settings-sync";

/** Registers `definition` with an in-memory adapter; returns the backing store accessors. */
function addSetting(registry: SettingsRegistry, definition: SettingDefinition, initial?: boolean | number | string) {
  let stored: unknown = initial;
  registry.register(definition as never, {
    getValue: () => stored,
    setValue: (value: unknown) => { stored = value; }
  } as never);
  return { get: () => stored };
}

const DIRECTION: SettingDefinition = {
  id: "test.direction", title: "Direction", description: "d", category: "Display", scope: "user",
  owner: "test.owner", type: "enum", options: ["horizontal", "vertical"], defaultValue: "horizontal"
};
const OPTIMIZE: SettingDefinition = {
  id: "test.optimize", title: "Optimize", description: "d", category: "Display", scope: "user",
  owner: "test.owner", type: "boolean", defaultValue: true
};
const FONT_SIZE: SettingDefinition = {
  id: "test.font-size", title: "Font size", description: "d", category: "Display", scope: "user",
  owner: "test.owner", type: "number", defaultValue: 16,
  validate: (value: number) => (value < 8 || value > 40 ? "Use 8 to 40." : null)
};
const USER_PATH: SettingDefinition = {
  id: "test.path", title: "Path", description: "d", category: "Display", scope: "user",
  owner: "test.owner", type: "string", defaultValue: ""
};
const isMachinePath = (_id: string, value: unknown) => typeof value === "string" && /^[A-Za-z]:[\\/]/u.test(value);
const PROJECT_LABEL: SettingDefinition = {
  id: "test.project-label", title: "Label", description: "d", category: "Project", scope: "project",
  owner: "test.owner", type: "string", defaultValue: ""
};
const PROJECT_MODE: SettingDefinition = {
  id: "test.project-mode", title: "Mode", description: "d", category: "Project", scope: "project",
  owner: "test.owner", type: "enum", options: ["a", "b"], defaultValue: "a"
};

function userFixture(initial: { direction?: string; optimize?: boolean } = {}) {
  const registry = new SettingsRegistry();
  const direction = addSetting(registry, DIRECTION, initial.direction);
  const optimize = addSetting(registry, OPTIMIZE, initial.optimize);
  return { registry, direction, optimize };
}

const value = (registry: SettingsRegistry, id: string) => {
  const read = registry.getValue(id);
  return read.kind === "value" ? read.value : read.kind;
};

// SET-06, SET-08.
describe("user settings sync: hydrate and mirror", () => {
  it("hydrates file -> registry (absent ids fall back to the default) without writing back or migrating", async () => {
    const { registry } = userFixture({ direction: "vertical", optimize: false });
    const port = createFakeSettingsPort({ userValues: { "test.direction": "vertical" } });
    const sync = createUserSettingsSync({ port, registry });
    const state = await sync.hydrate();
    await sync.flush();

    expect(state).toMatchObject({ hydrated: true, load: "ok", migration: "not-needed", writes: { kind: "enabled" }, notices: [] });
    expect(value(registry, "test.direction")).toBe("vertical");
    expect(value(registry, "test.optimize")).toBe(true); // legacy cache value overridden by the canonical file
    expect(port.calls.update).toEqual([]);
    expect(port.calls.migrateUser).toEqual([]);
  });

  it("mirrors changes as a diff and removes entries that return to the default", async () => {
    const { registry } = userFixture();
    const port = createFakeSettingsPort();
    const sync = createUserSettingsSync({ port, registry });
    await sync.hydrate();

    registry.setValue("test.direction", "vertical");
    await sync.flush();
    expect(port.calls.update).toEqual([{ scope: "user", values: { "test.direction": "vertical" } }]);

    registry.setValue("test.direction", "horizontal");
    await sync.flush();
    expect(port.calls.update[1]).toEqual({ scope: "user", values: { "test.direction": null } });
    expect(port.userValues).toEqual({});

    registry.setValue("test.direction", "horizontal"); // unchanged: nothing to write
    await sync.flush();
    expect(port.calls.update).toHaveLength(2);
  });

  it("rejects invalid or out-of-range file values: the setting runs on its default and the entry is left in the file", async () => {
    const registry = new SettingsRegistry();
    addSetting(registry, DIRECTION);
    addSetting(registry, FONT_SIZE);
    const port = createFakeSettingsPort({ userValues: { "test.direction": "diagonal", "test.font-size": 99, "future.setting": "keep" } });
    const sync = createUserSettingsSync({ port, registry });
    const state = await sync.hydrate();

    expect(state.rejectedIds).toEqual(["test.direction", "test.font-size"]);
    expect(state.notices).toContain("values-rejected");
    expect(value(registry, "test.direction")).toBe("horizontal");
    expect(value(registry, "test.font-size")).toBe(16);
    await sync.flush();
    expect(port.calls.update).toEqual([]);
  });

  it("mirrors number settings (none are registered in 0.2.1; verified with a test registry)", async () => {
    const registry = new SettingsRegistry();
    addSetting(registry, FONT_SIZE);
    const port = createFakeSettingsPort({ userValues: { "test.font-size": 20 } });
    const sync = createUserSettingsSync({ port, registry });
    await sync.hydrate();
    expect(value(registry, "test.font-size")).toBe(20);

    expect(registry.setValue("test.font-size", 4).kind).toBe("invalid"); // never reaches the file
    registry.setValue("test.font-size", 24);
    await sync.flush();
    expect(port.calls.update).toEqual([{ scope: "user", values: { "test.font-size": 24 } }]);
  });

  it("applies the file value to a setting registered after hydrate", async () => {
    const registry = new SettingsRegistry();
    const port = createFakeSettingsPort({ userValues: { "test.direction": "vertical" } });
    const sync = createUserSettingsSync({ port, registry });
    await sync.hydrate();
    addSetting(registry, DIRECTION);
    await sync.flush();
    expect(value(registry, "test.direction")).toBe("vertical");
    expect(port.calls.update).toEqual([]);
  });
});

describe("user settings sync: legacy migration", () => {
  it("calls migrateUser exactly once with the non-default registry snapshot and never re-migrates", async () => {
    const { registry } = userFixture({ direction: "vertical" });
    const port = createFakeSettingsPort();
    port.loadResult = () => loadedUser("missing");
    const sync = createUserSettingsSync({ port, registry });

    const first = await sync.hydrate();
    const second = await sync.hydrate();
    expect(first.migration).toBe("migrated");
    expect(second).toBe(first);
    expect(port.calls.migrateUser).toEqual([{ values: { "test.direction": "vertical" }, keybindings: {} }]);
    expect(value(registry, "test.direction")).toBe("vertical");

    // A later start sees an existing file: no migration call at all.
    port.loadResult = undefined;
    const restarted = createUserSettingsSync({ port, registry: userFixture().registry });
    expect((await restarted.hydrate()).migration).toBe("not-needed");
    expect(port.calls.migrateUser).toHaveLength(1);
  });

  it("skipped(quarantined): no re-import from localStorage, defaults apply", async () => {
    const { registry } = userFixture({ direction: "vertical" });
    const port = createFakeSettingsPort();
    port.loadResult = () => loadedUser("missing");
    port.migrateResult = () => ({ kind: "skipped", reason: "quarantined" });
    const sync = createUserSettingsSync({ port, registry });
    const state = await sync.hydrate();

    expect(state.migration).toBe("skipped-quarantined");
    expect(state.writes).toEqual({ kind: "enabled" });
    expect(value(registry, "test.direction")).toBe("horizontal");
    expect(port.calls.migrateUser).toHaveLength(1);
  });

  it("skipped(exists): adopts the existing file once, without a second migrate", async () => {
    const { registry } = userFixture({ direction: "horizontal" });
    const port = createFakeSettingsPort({ userValues: { "test.direction": "vertical" } });
    let loads = 0;
    port.loadResult = () => (++loads === 1
      ? loadedUser("missing")
      : loadedUser("ok", { "test.direction": "vertical" }));
    port.migrateResult = () => ({ kind: "skipped", reason: "exists" });
    const sync = createUserSettingsSync({ port, registry });
    const state = await sync.hydrate();

    expect(state.migration).toBe("skipped-exists");
    expect(value(registry, "test.direction")).toBe("vertical");
    expect(port.calls.migrateUser).toHaveLength(1);
  });

  it("migration failure keeps the legacy values, refuses writes and reports it (retried on the next start)", async () => {
    const { registry } = userFixture({ direction: "vertical" });
    const port = createFakeSettingsPort();
    port.loadResult = () => loadedUser("missing");
    port.migrateResult = () => ({ kind: "error", code: "settings-unavailable", message: "disk full" });
    const sync = createUserSettingsSync({ port, registry });
    const state = await sync.hydrate();

    expect(state.migration).toBe("failed");
    expect(state.writes).toEqual({ kind: "refused", reason: "migration-failed" });
    expect(state.notices).toContain("migration-failed");
    expect(value(registry, "test.direction")).toBe("vertical");
    registry.setValue("test.optimize", false);
    await sync.flush();
    expect(port.calls.update).toEqual([]);
  });

  it("a rejected-machine-path migration is retried once without the offending ids and reports them", async () => {
    const registry = new SettingsRegistry();
    addSetting(registry, DIRECTION, "vertical");
    addSetting(registry, USER_PATH, "C:\\Users\\x\\notes");
    const port = createFakeSettingsPort();
    port.loadResult = () => loadedUser("missing");
    port.rejectEntry = isMachinePath;
    const sync = createUserSettingsSync({ port, registry });
    const state = await sync.hydrate();

    expect(port.calls.migrateUser).toEqual([
      { values: { "test.direction": "vertical", "test.path": "C:\\Users\\x\\notes" }, keybindings: {} },
      { values: { "test.direction": "vertical" }, keybindings: {} }
    ]);
    expect(state).toMatchObject({ migration: "migrated", writes: { kind: "enabled" }, rejectedIds: ["test.path"] });
    expect(state.notices).toContain("values-rejected");
    expect(value(registry, "test.direction")).toBe("vertical");
    expect(value(registry, "test.path")).toBe("C:\\Users\\x\\notes");
    expect(port.userValues).toEqual({ "test.direction": "vertical" });
  });

  it("skipped(exists) whose reload fails behaves like a failed migration", async () => {
    const { registry } = userFixture({ direction: "vertical" });
    const port = createFakeSettingsPort();
    let loads = 0;
    port.loadResult = () => (++loads === 1 ? loadedUser("missing") : Promise.reject(new Error("ipc down")));
    port.migrateResult = () => ({ kind: "skipped", reason: "exists" });
    const sync = createUserSettingsSync({ port, registry });
    const state = await sync.hydrate();

    expect(state.migration).toBe("failed");
    expect(state.writes).toEqual({ kind: "refused", reason: "migration-failed" });
    expect(state.notices).toContain("migration-failed");
    expect(value(registry, "test.direction")).toBe("vertical");
    registry.setValue("test.optimize", false);
    await sync.flush();
    expect(port.calls.update).toEqual([]);
  });

  it("migrates keybinding overrides from the service", async () => {
    const commands = new CommandRegistry();
    commands.register({ id: "maginalia.test.alpha", title: "Alpha" }, () => undefined);
    const keybindings = new KeybindingService(commands, { platform: "windows", storage: null });
    keybindings.setBinding("maginalia.test.alpha", "Mod+Alt+9");
    const { registry } = userFixture();
    const port = createFakeSettingsPort();
    port.loadResult = () => loadedUser("missing");
    const sync = createUserSettingsSync({ port, registry, keybindings });
    await sync.hydrate();

    expect(port.calls.migrateUser[0]?.keybindings).toEqual({ "maginalia.test.alpha": "Mod+Alt+9" });
  });
});

describe("user settings sync: degraded states", () => {
  it("recovered (corrupt file set aside): defaults apply, writes stay enabled, a notice is returned", async () => {
    const { registry } = userFixture({ direction: "vertical" });
    const port = createFakeSettingsPort();
    port.loadResult = () => loadedUser("recovered", {}, { quarantinedAs: "user-settings.json.corrupt-1" });
    const sync = createUserSettingsSync({ port, registry });
    const state = await sync.hydrate();

    expect(state).toMatchObject({ load: "recovered", quarantinedAs: "user-settings.json.corrupt-1", writes: { kind: "enabled" } });
    expect(state.notices).toContain("settings-recovered");
    expect(value(registry, "test.direction")).toBe("horizontal");
    expect(port.calls.migrateUser).toEqual([]);
    registry.setValue("test.direction", "vertical");
    await sync.flush();
    expect(port.calls.update).toHaveLength(1);
  });

  it("unsupported-version: runs on defaults, refuses writes without calling the port, keeps in-memory values", async () => {
    const { registry } = userFixture();
    const port = createFakeSettingsPort();
    port.loadResult = () => loadedUser("unsupported-version", {}, { unsupportedVersion: 9 });
    const sync = createUserSettingsSync({ port, registry });
    const state = await sync.hydrate();

    expect(state).toMatchObject({ load: "unsupported-version", unsupportedVersion: 9, writes: { kind: "refused", reason: "unsupported-version" } });
    expect(state.notices).toContain("settings-unsupported-version");
    registry.setValue("test.direction", "vertical");
    await sync.flush();
    expect(port.calls.update).toEqual([]);
    expect(value(registry, "test.direction")).toBe("vertical");
  });

  it("load failure (error result or rejected call): registry untouched, writes refused, never throws", async () => {
    for (const mode of ["error", "reject"] as const) {
      const { registry } = userFixture({ direction: "vertical" });
      const port = createFakeSettingsPort();
      port.loadResult = mode === "error"
        ? () => ({ kind: "error", code: "settings-unavailable", message: "x" })
        : () => Promise.reject(new Error("ipc down"));
      const sync = createUserSettingsSync({ port, registry });
      const state = await sync.hydrate();
      expect(state).toMatchObject({ hydrated: true, load: "unavailable", writes: { kind: "refused", reason: "unavailable" } });
      expect(state.notices).toContain("settings-unavailable");
      expect(value(registry, "test.direction")).toBe("vertical");
      registry.setValue("test.optimize", false);
      await sync.flush();
      expect(port.calls.update).toEqual([]);
    }
  });

  it("a failed write (non-rejection) is returned in state, keeps the in-memory value, and the next change retries the full diff", async () => {
    const { registry } = userFixture();
    const port = createFakeSettingsPort();
    const sync = createUserSettingsSync({ port, registry });
    await sync.hydrate();

    port.updateResult = () => ({ kind: "error", code: "settings-unavailable", message: "disk full" });
    registry.setValue("test.direction", "vertical");
    await sync.flush();
    expect(sync.getState().writes).toEqual({ kind: "failed", code: "settings-unavailable", message: "disk full" });
    expect(sync.getState().notices).toContain("write-failed");
    expect(value(registry, "test.direction")).toBe("vertical");

    port.updateResult = undefined;
    registry.setValue("test.optimize", false);
    await sync.flush();
    expect(port.calls.update.at(-1)).toEqual({ scope: "user", values: { "test.direction": "vertical", "test.optimize": false } });
    expect(sync.getState().writes).toEqual({ kind: "enabled" });
  });

  it("a rejected-machine-path id is excluded and the other settings are saved immediately; a changed value re-enters", async () => {
    const registry = new SettingsRegistry();
    addSetting(registry, DIRECTION);
    addSetting(registry, USER_PATH);
    const port = createFakeSettingsPort();
    port.rejectEntry = isMachinePath;
    const sync = createUserSettingsSync({ port, registry });
    await sync.hydrate();

    registry.setValue("test.path", "C:\\Users\\x\\notes");
    registry.setValue("test.direction", "vertical");
    await sync.flush();
    expect(port.userValues).toEqual({ "test.direction": "vertical" });
    expect(value(registry, "test.path")).toBe("C:\\Users\\x\\notes");
    expect(sync.getState()).toMatchObject({ writes: { kind: "enabled" }, rejectedIds: ["test.path"] });
    expect(sync.getState().notices).toContain("values-rejected");

    // The unchanged excluded value is not re-sent with later changes.
    const sent = port.calls.update.length;
    registry.setValue("test.direction", "horizontal");
    await sync.flush();
    expect(port.calls.update.slice(sent)).toEqual([{ scope: "user", values: { "test.direction": null } }]);
    expect(sync.getState().rejectedIds).toEqual(["test.path"]);

    registry.setValue("test.path", "relative/notes");
    await sync.flush();
    expect(port.userValues).toEqual({ "test.path": "relative/notes" });
    expect(sync.getState().rejectedIds).toEqual([]);
    expect(sync.getState().notices).not.toContain("values-rejected");
  });

  it("a rejected keybinding is excluded and the other changes are still saved", async () => {
    const commands = new CommandRegistry();
    commands.register({ id: "maginalia.test.alpha", title: "Alpha" }, () => undefined);
    commands.register({ id: "maginalia.test.beta", title: "Beta" }, () => undefined);
    const keybindings = new KeybindingService(commands, { platform: "windows", storage: null });
    const { registry } = userFixture();
    const port = createFakeSettingsPort();
    port.rejectEntry = (id) => id === "maginalia.test.alpha";
    const sync = createUserSettingsSync({ port, registry, keybindings });
    await sync.hydrate();

    keybindings.setBinding("maginalia.test.alpha", "Mod+Alt+9");
    registry.setValue("test.direction", "vertical");
    await sync.flush();
    expect(port.userValues).toEqual({ "test.direction": "vertical" });
    expect(port.userOverrides).toEqual({});
    expect(sync.getState().rejectedIds).toEqual(["maginalia.test.alpha"]);
    expect(sync.getState().writes).toEqual({ kind: "enabled" });
  });

  it("values rejected at hydrate stay in the file across repeated saves of other settings", async () => {
    const { registry } = userFixture();
    const port = createFakeSettingsPort({ userValues: { "test.direction": "diagonal", "future.setting": "keep" } });
    const sync = createUserSettingsSync({ port, registry });
    await sync.hydrate();
    registry.setValue("test.optimize", false);
    await sync.flush();
    registry.setValue("test.optimize", true);
    await sync.flush();
    registry.setValue("test.optimize", false);
    await sync.flush();
    expect(port.userValues).toEqual({ "test.direction": "diagonal", "future.setting": "keep", "test.optimize": false });
  });

  it("a setting unregistered and registered again is re-applied from the file, not deleted", async () => {
    const registry = new SettingsRegistry();
    addSetting(registry, DIRECTION);
    const port = createFakeSettingsPort({ userValues: { "test.direction": "vertical" } });
    const sync = createUserSettingsSync({ port, registry });
    await sync.hydrate();
    registry.unregister("test.direction");
    addSetting(registry, DIRECTION);
    await sync.flush();
    expect(value(registry, "test.direction")).toBe("vertical");
    expect(port.calls.update).toEqual([]);
    expect(port.userValues).toEqual({ "test.direction": "vertical" });
  });

  it("an unsupported-version error from update switches to refused", async () => {
    const { registry } = userFixture();
    const port = createFakeSettingsPort();
    const sync = createUserSettingsSync({ port, registry });
    await sync.hydrate();
    port.updateResult = () => ({ kind: "error", code: "unsupported-version", message: "newer" });
    registry.setValue("test.direction", "vertical");
    await sync.flush();
    expect(sync.getState().writes).toEqual({ kind: "refused", reason: "unsupported-version" });
    port.updateResult = undefined;
    registry.setValue("test.optimize", false);
    await sync.flush();
    expect(port.calls.update).toHaveLength(1);
  });
});

describe("user settings sync: keybindings", () => {
  function keybindingFixture() {
    const commands = new CommandRegistry();
    commands.register({ id: "maginalia.test.alpha", title: "Alpha" }, () => undefined);
    commands.register({ id: "maginalia.test.beta", title: "Beta" }, () => undefined);
    return new KeybindingService(commands, { platform: "windows", storage: null });
  }

  it("hydrates overrides into the service and mirrors later set / reset as updates", async () => {
    const keybindings = keybindingFixture();
    const { registry } = userFixture();
    const port = createFakeSettingsPort({ userOverrides: { "maginalia.test.alpha": "Mod+Alt+9", "maginalia.unregistered.cmd": "Mod+Alt+8" } });
    const sync = createUserSettingsSync({ port, registry, keybindings });
    await sync.hydrate();

    expect(keybindings.getBinding("maginalia.test.alpha")).toBe("Mod+Alt+9");
    await sync.flush();
    expect(port.calls.update).toEqual([]);

    keybindings.setBinding("maginalia.test.beta", "Mod+Alt+7");
    await sync.flush();
    expect(port.calls.update[0]).toEqual({ scope: "user", keybindings: { "maginalia.test.beta": "Mod+Alt+7" } });

    keybindings.resetBinding("maginalia.test.alpha");
    await sync.flush();
    expect(port.calls.update[1]).toEqual({ scope: "user", keybindings: { "maginalia.test.alpha": null } });
    // Unknown (not yet registered) command overrides are preserved, never removed.
    expect(port.userOverrides).toEqual({ "maginalia.unregistered.cmd": "Mod+Alt+8", "maginalia.test.beta": "Mod+Alt+7" });
  });

  it("reports a file override that conflicts with another command instead of failing", async () => {
    const keybindings = keybindingFixture();
    const { registry } = userFixture();
    const port = createFakeSettingsPort({
      userOverrides: { "maginalia.test.alpha": "Mod+Alt+9", "maginalia.test.beta": "Mod+Alt+9" }
    });
    const sync = createUserSettingsSync({ port, registry, keybindings });
    const state = await sync.hydrate();
    expect(state.rejectedIds).toHaveLength(1);
    expect(state.notices).toContain("values-rejected");
  });

  it("clearing a custom chord back to the default removes the file override", async () => {
    const keybindings = keybindingFixture();
    const { registry } = userFixture();
    const port = createFakeSettingsPort({ userOverrides: { "maginalia.test.alpha": "Mod+Alt+9" } });
    const sync = createUserSettingsSync({ port, registry, keybindings });
    await sync.hydrate();
    keybindings.setBinding("maginalia.test.alpha", null); // no default chord: equals "no override"
    await sync.flush();
    expect(port.calls.update.at(-1)).toEqual({ scope: "user", keybindings: { "maginalia.test.alpha": null } });
    expect(sync.getState().unsyncedKeybindingIds).toEqual([]);
  });

  it("reports a command unbound from its default chord in unsyncedKeybindingIds without writing it", async () => {
    const commands = new CommandRegistry();
    commands.register({ id: "maginalia.document.save", title: "Save" }, () => undefined);
    const keybindings = new KeybindingService(commands, { platform: "windows", storage: null });
    const { registry } = userFixture();
    const port = createFakeSettingsPort();
    const sync = createUserSettingsSync({ port, registry, keybindings });
    await sync.hydrate();
    expect(keybindings.setBinding("maginalia.document.save", null).kind).toBe("updated");
    await sync.flush();
    expect(sync.getState().unsyncedKeybindingIds).toEqual(["maginalia.document.save"]);
    expect(port.calls.update).toEqual([]);
    expect(port.userOverrides).toEqual({});
  });

  describe("a chord taken over from a default owner", () => {
    const SAVE = "maginalia.document.save";
    const ALPHA = "maginalia.test.alpha";
    const BETA = "maginalia.test.beta";
    function takeoverFixture() {
      const commands = new CommandRegistry();
      commands.register({ id: SAVE, title: "Save" }, () => undefined);
      commands.register({ id: ALPHA, title: "Alpha" }, () => undefined);
      commands.register({ id: BETA, title: "Beta" }, () => undefined);
      return new KeybindingService(commands, { platform: "windows", storage: null });
    }

    it("is restored on hydrate, the default owner is shadowed, and nothing is written back", async () => {
      const keybindings = takeoverFixture();
      const { registry } = userFixture();
      const port = createFakeSettingsPort({ userOverrides: { [ALPHA]: "Mod+S", [BETA]: "Mod+Alt+7" } });
      const sync = createUserSettingsSync({ port, registry, keybindings });
      const state = await sync.hydrate();
      expect(keybindings.getBinding(ALPHA)).toBe("Mod+S");
      expect(keybindings.getBinding(SAVE)).toBeNull();
      expect(keybindings.getBinding(BETA)).toBe("Mod+Alt+7");
      expect(state.rejectedIds).toEqual([]);
      expect(state.unsyncedKeybindingIds).toEqual([SAVE]);
      await sync.flush();
      expect(port.calls.update).toEqual([]);
      expect(port.userOverrides).toEqual({ [ALPHA]: "Mod+S", [BETA]: "Mod+Alt+7" });
      // A later change sends only its own diff: the default owner is not deleted from or added to the file.
      keybindings.setBinding(BETA, "Mod+Alt+6");
      await sync.flush();
      expect(port.calls.update).toEqual([{ scope: "user", keybindings: { [BETA]: "Mod+Alt+6" } }]);
      expect(port.userOverrides).toEqual({ [ALPHA]: "Mod+S", [BETA]: "Mod+Alt+6" });
    });

    it("resolves a chord claimed twice in the file by command id (first id keeps it), not by file order", async () => {
      for (const order of [[ALPHA, BETA], [BETA, ALPHA]]) {
        const keybindings = takeoverFixture();
        const { registry } = userFixture();
        const overrides = Object.fromEntries(order.map((id) => [id, "Mod+Alt+9"]));
        const port = createFakeSettingsPort({ userOverrides: overrides });
        const sync = createUserSettingsSync({ port, registry, keybindings });
        const state = await sync.hydrate();
        expect(keybindings.getBinding(ALPHA)).toBe("Mod+Alt+9");
        expect(keybindings.getBinding(BETA)).toBeNull();
        expect(state.rejectedIds).toEqual([BETA]);
        await sync.flush();
        // The losing entry stays in the file untouched.
        expect(port.calls.update).toEqual([]);
        expect(port.userOverrides).toEqual(overrides);
      }
    });
  });

  it("applies a saved override to a command registered after hydrate and never deletes it", async () => {
    const commands = new CommandRegistry();
    commands.register({ id: "maginalia.test.alpha", title: "Alpha" }, () => undefined);
    const keybindings = new KeybindingService(commands, { platform: "windows", storage: null });
    const { registry } = userFixture();
    const port = createFakeSettingsPort({ userOverrides: { "maginalia.test.late": "Mod+Alt+5" } });
    const sync = createUserSettingsSync({ port, registry, keybindings });
    await sync.hydrate();
    commands.register({ id: "maginalia.test.late", title: "Late" }, () => undefined);
    await sync.flush();

    expect(keybindings.getBinding("maginalia.test.late")).toBe("Mod+Alt+5");
    expect(port.calls.update).toEqual([]);
    expect(port.userOverrides).toEqual({ "maginalia.test.late": "Mod+Alt+5" });
  });

  it("file overrides rejected at hydrate survive later saves of other overrides", async () => {
    const keybindings = keybindingFixture();
    const { registry } = userFixture();
    const port = createFakeSettingsPort({
      userOverrides: { "maginalia.test.alpha": "Mod+Alt+9", "maginalia.test.beta": "Mod+Alt+9" }
    });
    const sync = createUserSettingsSync({ port, registry, keybindings });
    const state = await sync.hydrate();
    const [rejected] = state.rejectedIds;
    const other = rejected === "maginalia.test.alpha" ? "maginalia.test.beta" : "maginalia.test.alpha";
    keybindings.setBinding(other, "Mod+Alt+7");
    await sync.flush();
    keybindings.setBinding(other, "Mod+Alt+6");
    await sync.flush();
    expect(port.userOverrides[rejected as string]).toBe("Mod+Alt+9");
    expect(port.userOverrides[other]).toBe("Mod+Alt+6");
  });
});

describe("project settings adapter", () => {
  function projectFixture(withSettings: boolean) {
    const registry = new SettingsRegistry();
    if (withSettings) {
      addSetting(registry, PROJECT_LABEL);
      addSetting(registry, PROJECT_MODE);
    }
    addSetting(registry, DIRECTION);
    const port = createFakeSettingsPort();
    const adapter = createProjectSettingsAdapter({ port, registry });
    return { registry, port, adapter };
  }

  it("no project open: actions disabled with reason, no port traffic", async () => {
    const { adapter, port } = projectFixture(true);
    const state = await adapter.setProject(null);
    expect(state).toMatchObject({ projectId: null, canCreateTemplate: false, canResetProject: false, disabledReason: "no-project" });
    expect(await adapter.createTemplate()).toEqual({ kind: "unavailable", reason: "no-project" });
    expect(adapter.resetProject()).toEqual([]);
    expect(port.calls.load).toEqual([]);
  });

  it("zero project-scope settings (the 0.2.1 state): template creation and reset are disabled", async () => {
    const { adapter, port } = projectFixture(false);
    const state = await adapter.setProject("project-1");
    expect(state).toMatchObject({ projectId: "project-1", registeredSettingCount: 0, canCreateTemplate: false, canResetProject: false, disabledReason: "no-project-settings" });
    expect(await adapter.createTemplate()).toEqual({ kind: "unavailable", reason: "no-project-settings" });
    expect(port.calls.createProjectTemplate).toEqual([]);
  });

  it("hydrates by projectId, mirrors with the projectId, and never touches user-scope settings", async () => {
    const { adapter, port, registry } = projectFixture(true);
    port.projectValues.set("project-1", { "test.project-label": "Thesis" });
    const state = await adapter.setProject("project-1");

    expect(port.calls.load).toEqual([{ scope: "project", projectId: "project-1" }]);
    expect(state).toMatchObject({ canCreateTemplate: true, canResetProject: true, disabledReason: null, writes: { kind: "enabled" } });
    expect(value(registry, "test.project-label")).toBe("Thesis");

    registry.setValue("test.direction", "vertical"); // user scope: ignored by the project adapter
    registry.setValue("test.project-mode", "b");
    await adapter.flush();
    expect(port.calls.update).toEqual([{ scope: "project", projectId: "project-1", values: { "test.project-mode": "b" } }]);
  });

  it("switching projects flushes the previous one first and shows the new project's values", async () => {
    const { adapter, port, registry } = projectFixture(true);
    port.projectValues.set("project-2", { "test.project-mode": "b" });
    await adapter.setProject("project-1");
    registry.setValue("test.project-label", "One");
    await adapter.setProject("project-2");

    expect(port.calls.update[0]).toEqual({ scope: "project", projectId: "project-1", values: { "test.project-label": "One" } });
    expect(value(registry, "test.project-label")).toBe("");
    expect(value(registry, "test.project-mode")).toBe("b");
    expect(port.calls.update).toHaveLength(1);
  });

  it("creates the template from plain-data definitions of project-scope settings only", async () => {
    const { adapter, port } = projectFixture(true);
    await adapter.setProject("project-1");
    const result = await adapter.createTemplate();

    expect(result.kind).toBe("created");
    expect(port.calls.createProjectTemplate).toEqual([{
      projectId: "project-1",
      definitions: [
        { id: "test.project-label", scope: "project", type: "string", defaultValue: "" },
        { id: "test.project-mode", scope: "project", type: "enum", defaultValue: "a", options: ["a", "b"] }
      ]
    }]);
    port.templateResult = () => ({ kind: "exists", relativePath: ".maginalia/settings.template.json" });
    expect(await adapter.createTemplate()).toEqual({ kind: "exists", relativePath: ".maginalia/settings.template.json" });
  });

  it("resetProject restores project-scope defaults only and the mirror removes the entries", async () => {
    const { adapter, port, registry } = projectFixture(true);
    await adapter.setProject("project-1");
    registry.setValue("test.project-mode", "b");
    registry.setValue("test.direction", "vertical");
    await adapter.flush();

    expect(adapter.resetProject()).toEqual(["test.project-label", "test.project-mode"]);
    await adapter.flush();
    expect(value(registry, "test.project-mode")).toBe("a");
    expect(value(registry, "test.direction")).toBe("vertical");
    expect(port.calls.update.at(-1)).toEqual({ scope: "project", projectId: "project-1", values: { "test.project-mode": null } });
  });

  it("unsupported-version / unavailable project files: defaults, writes refused, reset disabled, template still allowed", async () => {
    const { adapter, port, registry } = projectFixture(true);
    port.loadResult = () => ({
      kind: "loaded", scope: "project", status: "unsupported-version", values: {}, keybindingOverrides: {}, droppedEntries: 0, unsupportedVersion: 3
    });
    const state = await adapter.setProject("project-1");
    expect(state).toMatchObject({ load: "unsupported-version", canResetProject: false, canCreateTemplate: true, disabledReason: "settings-unsupported-version" });
    registry.setValue("test.project-mode", "b");
    await adapter.flush();
    expect(port.calls.update).toEqual([]);

    port.loadResult = () => Promise.reject(new Error("ipc down"));
    const failed = await adapter.setProject("project-2");
    expect(failed).toMatchObject({ load: "unavailable", disabledReason: "settings-unavailable", writes: { kind: "refused", reason: "unavailable" } });
  });

  it("a project load failure clears the previous project's values from the registry", async () => {
    const { adapter, port, registry } = projectFixture(true);
    port.projectValues.set("project-1", { "test.project-label": "Thesis" });
    await adapter.setProject("project-1");
    expect(value(registry, "test.project-label")).toBe("Thesis");

    port.loadResult = () => Promise.reject(new Error("ipc down"));
    await adapter.setProject("project-2");
    expect(value(registry, "test.project-label")).toBe("");
    expect(adapter.getState().load).toBe("unavailable");
  });

  it("a rejected project value is excluded and the other values are still saved", async () => {
    const { adapter, port, registry } = projectFixture(true);
    port.rejectEntry = isMachinePath;
    await adapter.setProject("project-1");
    registry.setValue("test.project-label", "C:\\Users\\x\\notes");
    registry.setValue("test.project-mode", "b");
    await adapter.flush();
    expect(port.projectValues.get("project-1")).toEqual({ "test.project-mode": "b" });
    expect(adapter.getState()).toMatchObject({ writes: { kind: "enabled" }, rejectedIds: ["test.project-label"] });
  });

  it("project values rejected at hydrate stay in the file across repeated saves", async () => {
    const { adapter, port, registry } = projectFixture(true);
    port.projectValues.set("project-1", { "test.project-mode": "zzz" });
    await adapter.setProject("project-1");
    registry.setValue("test.project-label", "x");
    await adapter.flush();
    registry.setValue("test.project-label", "");
    await adapter.flush();
    registry.setValue("test.project-label", "y");
    await adapter.flush();
    expect(port.projectValues.get("project-1")).toEqual({ "test.project-mode": "zzz", "test.project-label": "y" });
  });

  it("a failed project write is reported in state and keeps the in-memory value", async () => {
    const { adapter, port, registry } = projectFixture(true);
    await adapter.setProject("project-1");
    port.updateResult = () => ({ kind: "error", code: "project-unavailable", message: "closed" });
    registry.setValue("test.project-mode", "b");
    await adapter.flush();
    expect(adapter.getState().writes).toEqual({ kind: "failed", code: "project-unavailable", message: "closed" });
    expect(value(registry, "test.project-mode")).toBe("b");
  });
});

describe("re-review follow-ups", () => {
  const refusedPath = (...ids: string[]) => ({ kind: "error", code: "rejected-machine-path", message: "m", ids }) as const;
  const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
  function keybindingFixture() {
    const commands = new CommandRegistry();
    commands.register({ id: "maginalia.test.alpha", title: "Alpha" }, () => undefined);
    commands.register({ id: "maginalia.test.beta", title: "Beta" }, () => undefined);
    return new KeybindingService(commands, { platform: "windows", storage: null });
  }
  /** The next update is held until `release` is called; later updates use the default store. */
  function holdNextUpdate(port: ReturnType<typeof createFakeSettingsPort>) {
    let release: (result: never) => void = () => undefined;
    port.updateResult = () => {
      port.updateResult = undefined;
      return new Promise((resolve) => { release = resolve as (result: never) => void; });
    };
    return { release: (result: unknown) => release(result as never) };
  }

  describe("item 1: exclusion uses the value that was sent", () => {
    it("a value changed while the refused update was in flight is saved (user setting)", async () => {
      const registry = new SettingsRegistry();
      addSetting(registry, USER_PATH);
      const port = createFakeSettingsPort();
      port.rejectEntry = isMachinePath;
      const sync = createUserSettingsSync({ port, registry });
      await sync.hydrate();

      const held = holdNextUpdate(port);
      registry.setValue("test.path", "C:\\Users\\x\\a");
      await tick();
      registry.setValue("test.path", "relative/b");
      held.release(refusedPath("test.path"));
      await sync.flush();

      expect(port.userValues).toEqual({ "test.path": "relative/b" });
      expect(sync.getState().rejectedIds).toEqual([]);
      expect(sync.getState().notices).not.toContain("values-rejected");
    });

    it("a keybinding changed while the refused update was in flight is saved", async () => {
      const keybindings = keybindingFixture();
      const { registry } = userFixture();
      const port = createFakeSettingsPort();
      port.rejectEntry = (id, value) => id === "maginalia.test.alpha" && value === "Mod+Alt+9";
      const sync = createUserSettingsSync({ port, registry, keybindings });
      await sync.hydrate();

      const held = holdNextUpdate(port);
      keybindings.setBinding("maginalia.test.alpha", "Mod+Alt+9");
      await tick();
      keybindings.setBinding("maginalia.test.alpha", "Mod+Alt+8");
      held.release(refusedPath("maginalia.test.alpha"));
      await sync.flush();

      expect(port.userOverrides).toEqual({ "maginalia.test.alpha": "Mod+Alt+8" });
      expect(sync.getState().rejectedIds).toEqual([]);
    });

    it("a project value changed while the refused update was in flight is saved", async () => {
      const registry = new SettingsRegistry();
      addSetting(registry, PROJECT_LABEL);
      const port = createFakeSettingsPort();
      port.rejectEntry = isMachinePath;
      const adapter = createProjectSettingsAdapter({ port, registry });
      await adapter.setProject("project-1");

      const held = holdNextUpdate(port);
      registry.setValue("test.project-label", "C:\\Users\\x\\a");
      await tick();
      registry.setValue("test.project-label", "relative/b");
      held.release(refusedPath("test.project-label"));
      await adapter.flush();

      expect(port.projectValues.get("project-1")).toEqual({ "test.project-label": "relative/b" });
      expect(adapter.getState().rejectedIds).toEqual([]);
    });

    it("a refusal that names nothing that was sent ends as a failed write instead of looping", async () => {
      const registry = new SettingsRegistry();
      addSetting(registry, USER_PATH);
      const port = createFakeSettingsPort();
      port.updateResult = () => refusedPath("test.unknown-id");
      const sync = createUserSettingsSync({ port, registry });
      await sync.hydrate();
      registry.setValue("test.path", "relative/x");
      await sync.flush();
      expect(port.calls.update).toHaveLength(1);
      expect(sync.getState().writes).toMatchObject({ kind: "failed", code: "rejected-machine-path" });
    });
  });

  describe("item 2: a file quarantined after startup is rebuilt from the local state", () => {
    it("user: values and keybindings missing from the saved file are resent", async () => {
      const keybindings = keybindingFixture();
      const { registry } = userFixture();
      const port = createFakeSettingsPort({
        userValues: { "test.optimize": false }, userOverrides: { "maginalia.test.alpha": "Mod+Alt+9" }
      });
      const sync = createUserSettingsSync({ port, registry, keybindings });
      await sync.hydrate();

      port.updateResult = () => {
        port.updateResult = undefined;
        port.userValues = { "test.direction": "vertical" };
        port.userOverrides = {};
        return {
          kind: "saved", scope: "user", values: { "test.direction": "vertical" }, keybindingOverrides: {}, quarantinedAs: "user-settings.json.corrupt-2"
        };
      };
      registry.setValue("test.direction", "vertical");
      await sync.flush();

      expect(port.calls.update[1]).toEqual({
        scope: "user", values: { "test.optimize": false }, keybindings: { "maginalia.test.alpha": "Mod+Alt+9" }
      });
      expect(port.userValues).toEqual({ "test.direction": "vertical", "test.optimize": false });
      expect(port.userOverrides).toEqual({ "maginalia.test.alpha": "Mod+Alt+9" });
    });

    it("project: values missing from the saved file are resent", async () => {
      const registry = new SettingsRegistry();
      addSetting(registry, PROJECT_LABEL);
      addSetting(registry, PROJECT_MODE);
      const port = createFakeSettingsPort();
      port.projectValues.set("project-1", { "test.project-label": "Thesis" });
      const adapter = createProjectSettingsAdapter({ port, registry });
      await adapter.setProject("project-1");

      port.updateResult = () => {
        port.updateResult = undefined;
        port.projectValues.set("project-1", { "test.project-mode": "b" });
        return { kind: "saved", scope: "project", values: { "test.project-mode": "b" }, keybindingOverrides: {}, quarantinedAs: "settings.json.corrupt-2" };
      };
      registry.setValue("test.project-mode", "b");
      await adapter.flush();

      expect(port.calls.update[1]).toEqual({ scope: "project", projectId: "project-1", values: { "test.project-label": "Thesis" } });
      expect(port.projectValues.get("project-1")).toEqual({ "test.project-mode": "b", "test.project-label": "Thesis" });
    });
  });

  describe("item 3: skipped(exists) reload must be a plain ok file", () => {
    for (const status of ["recovered", "unsupported-version", "missing"] as const) {
      it(`reload status ${status} is a failed migration with writes refused`, async () => {
        const { registry } = userFixture({ direction: "vertical" });
        const port = createFakeSettingsPort();
        let loads = 0;
        port.loadResult = () => (++loads === 1 ? loadedUser("missing") : loadedUser(status, { "test.direction": "horizontal" }));
        port.migrateResult = () => ({ kind: "skipped", reason: "exists" });
        const sync = createUserSettingsSync({ port, registry });
        const state = await sync.hydrate();

        expect(state.migration).toBe("failed");
        expect(state.writes).toEqual({ kind: "refused", reason: "migration-failed" });
        expect(state.notices).toContain("migration-failed");
        expect(value(registry, "test.direction")).toBe("vertical");
        registry.setValue("test.optimize", false);
        await sync.flush();
        expect(port.calls.update).toEqual([]);
      });
    }
  });

  describe("item 4: coverage for keybindings, project and migration", () => {
    it("an excluded keybinding is not resent by later writes and re-enters when its binding changes", async () => {
      const keybindings = keybindingFixture();
      const { registry } = userFixture();
      const port = createFakeSettingsPort();
      port.rejectEntry = (id, value) => id === "maginalia.test.alpha" && value === "Mod+Alt+9";
      const sync = createUserSettingsSync({ port, registry, keybindings });
      await sync.hydrate();

      keybindings.setBinding("maginalia.test.alpha", "Mod+Alt+9");
      await sync.flush();
      expect(sync.getState().rejectedIds).toEqual(["maginalia.test.alpha"]);

      const sent = port.calls.update.length;
      registry.setValue("test.direction", "vertical");
      await sync.flush();
      registry.setValue("test.optimize", false);
      await sync.flush();
      expect(port.calls.update.slice(sent)).toEqual([
        { scope: "user", values: { "test.direction": "vertical" } },
        { scope: "user", values: { "test.optimize": false } }
      ]);

      keybindings.setBinding("maginalia.test.alpha", "Mod+Alt+8");
      await sync.flush();
      expect(port.userOverrides).toEqual({ "maginalia.test.alpha": "Mod+Alt+8" });
      expect(sync.getState().rejectedIds).toEqual([]);
    });

    it("an excluded project value is not resent by later writes and re-enters when its value changes", async () => {
      const registry = new SettingsRegistry();
      addSetting(registry, PROJECT_LABEL);
      addSetting(registry, PROJECT_MODE);
      const port = createFakeSettingsPort();
      port.rejectEntry = isMachinePath;
      const adapter = createProjectSettingsAdapter({ port, registry });
      await adapter.setProject("project-1");

      registry.setValue("test.project-label", "C:\\Users\\x\\notes");
      await adapter.flush();
      expect(adapter.getState().rejectedIds).toEqual(["test.project-label"]);

      const sent = port.calls.update.length;
      registry.setValue("test.project-mode", "b");
      await adapter.flush();
      registry.setValue("test.project-mode", "a");
      await adapter.flush();
      expect(port.calls.update.slice(sent)).toEqual([
        { scope: "project", projectId: "project-1", values: { "test.project-mode": "b" } },
        { scope: "project", projectId: "project-1", values: { "test.project-mode": null } }
      ]);

      registry.setValue("test.project-label", "relative/notes");
      await adapter.flush();
      expect(port.projectValues.get("project-1")).toEqual({ "test.project-label": "relative/notes" });
      expect(adapter.getState().rejectedIds).toEqual([]);
    });

    it("a migration refused twice calls migrateUser exactly twice and ends as failed (values)", async () => {
      const registry = new SettingsRegistry();
      addSetting(registry, DIRECTION, "vertical");
      addSetting(registry, USER_PATH, "C:\\Users\\x\\notes");
      const port = createFakeSettingsPort();
      port.loadResult = () => loadedUser("missing");
      port.migrateResult = () => refusedPath("test.path");
      const sync = createUserSettingsSync({ port, registry });
      const state = await sync.hydrate();

      expect(port.calls.migrateUser).toHaveLength(2);
      expect(state.migration).toBe("failed");
      expect(state.writes).toEqual({ kind: "refused", reason: "migration-failed" });
      expect(state.notices).toContain("migration-failed");
    });

    it("a migration refused twice ends as failed (keybindings)", async () => {
      const keybindings = keybindingFixture();
      keybindings.setBinding("maginalia.test.alpha", "Mod+Alt+9");
      const { registry } = userFixture();
      const port = createFakeSettingsPort();
      port.loadResult = () => loadedUser("missing");
      port.migrateResult = () => refusedPath("maginalia.test.alpha");
      const sync = createUserSettingsSync({ port, registry, keybindings });
      const state = await sync.hydrate();

      expect(port.calls.migrateUser).toHaveLength(2);
      expect(state.migration).toBe("failed");
      expect(state.writes).toEqual({ kind: "refused", reason: "migration-failed" });
    });

    it("a value kept out of migration is not resent by the next unrelated write", async () => {
      const registry = new SettingsRegistry();
      addSetting(registry, DIRECTION, "vertical");
      addSetting(registry, USER_PATH, "C:\\Users\\x\\notes");
      const port = createFakeSettingsPort();
      port.loadResult = () => loadedUser("missing");
      port.rejectEntry = isMachinePath;
      const sync = createUserSettingsSync({ port, registry });
      await sync.hydrate();

      registry.setValue("test.direction", "horizontal");
      await sync.flush();
      expect(port.calls.update).toEqual([{ scope: "user", values: { "test.direction": null } }]);
      expect(sync.getState().rejectedIds).toEqual(["test.path"]);
    });

    it("a keybinding kept out of migration is not resent by the next unrelated write", async () => {
      const keybindings = keybindingFixture();
      keybindings.setBinding("maginalia.test.alpha", "Mod+Alt+9");
      const { registry } = userFixture();
      const port = createFakeSettingsPort();
      port.loadResult = () => loadedUser("missing");
      port.rejectEntry = (id) => id === "maginalia.test.alpha";
      const sync = createUserSettingsSync({ port, registry, keybindings });
      const state = await sync.hydrate();

      expect(port.calls.migrateUser).toEqual([
        { values: {}, keybindings: { "maginalia.test.alpha": "Mod+Alt+9" } },
        { values: {}, keybindings: {} }
      ]);
      expect(state).toMatchObject({ migration: "migrated", rejectedIds: ["maginalia.test.alpha"] });
      expect(keybindings.getBinding("maginalia.test.alpha")).toBe("Mod+Alt+9");

      registry.setValue("test.optimize", false);
      await sync.flush();
      expect(port.calls.update).toEqual([{ scope: "user", values: { "test.optimize": false } }]);
    });
  });
});
