import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  SETTINGS_PANEL_CREATE_PROJECT_TEMPLATE_CHANNEL,
  SETTINGS_PANEL_LOAD_CHANNEL,
  SETTINGS_PANEL_MIGRATE_USER_CHANNEL,
  SETTINGS_PANEL_UPDATE_CHANNEL
} from "../shared/ipc-contract";
import { writeFileAtomic, writeFileExclusive } from "./atomic-file";
import { createProjectSettingsStore, createUserSettingsStore } from "./project-settings-store";
import { registerSettingsPanelMain } from "./register-main";
import { createSettingsPanelHandlers } from "./settings-ipc-handlers";

const PROJECT_ID = "11111111-2222-4333-8444-555555555555";
const owner = {};
const event = { sender: owner };

let base: string;
let userData: string;
let projectRoot: string;

beforeEach(async () => {
  base = await mkdtemp(path.join(tmpdir(), "maginalia-settings-"));
  userData = path.join(base, "userData");
  projectRoot = path.join(base, "プロジェクト");
  await mkdir(userData, { recursive: true });
  await mkdir(projectRoot, { recursive: true });
});

afterEach(async () => {
  await rm(base, { recursive: true, force: true });
});

const userFile = () => path.join(userData, "settings", "user-settings.json");
const projectFile = () => path.join(projectRoot, ".maginalia", "settings.json");

function handlers(resolved = true) {
  return createSettingsPanelHandlers({
    userStore: createUserSettingsStore(userData),
    resolveProjectRoot: async (o, id) =>
      resolved && o === owner && id === PROJECT_ID ? { kind: "resolved", canonicalRoot: projectRoot } : { kind: "unavailable" }
  });
}

// SET-07, SET-08.
describe("atomic-file", () => {
  it("replaces content without leaving temporary files and creates parents", async () => {
    const target = path.join(base, "a", "b", "file.json");
    await writeFileAtomic(target, "one\n");
    await writeFileAtomic(target, "two\n");
    expect(await readFile(target, "utf8")).toBe("two\n");
    expect((await readdir(path.dirname(target))).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("leaves the existing target untouched and no temporary file when the rename fails", async () => {
    // The target is a non-empty directory, so rename onto it fails after the temp file was written.
    const target = path.join(base, "dir-target");
    await mkdir(target);
    await writeFile(path.join(target, "inner.txt"), "keep", "utf8");
    await expect(writeFileAtomic(target, "x")).rejects.toThrow();
    expect(await readdir(target)).toEqual(["inner.txt"]);
    expect(await readFile(path.join(target, "inner.txt"), "utf8")).toBe("keep");
    expect((await readdir(base)).filter((name) => name.endsWith(".tmp"))).toEqual([]);
  });

  it("wx: creates once and reports an existing file without touching it", async () => {
    const target = path.join(base, ".maginalia", "t.json");
    expect(await writeFileExclusive(target, "first")).toBe("created");
    expect(await writeFileExclusive(target, "second")).toBe("exists");
    expect(await readFile(target, "utf8")).toBe("first");
  });

  it("wx: publishes through link so no temporary file remains and concurrent creators see exactly one winner", async () => {
    const target = path.join(base, ".maginalia", "race.json");
    const outcomes = await Promise.all(Array.from({ length: 6 }, (_, index) => writeFileExclusive(target, `writer-${index}`)));
    expect(outcomes.filter((outcome) => outcome === "created")).toHaveLength(1);
    expect(await readFile(target, "utf8")).toMatch(/^writer-\d$/u);
    expect(await readdir(path.dirname(target))).toEqual(["race.json"]);
  });
});

describe("settings file store (user scope)", () => {
  it("reports missing without creating the file", async () => {
    const result = await createUserSettingsStore(userData).load();
    expect(result).toMatchObject({ kind: "loaded", origin: "missing" });
    await expect(readFile(userFile(), "utf8")).rejects.toThrow();
  });

  it("preserves unknown and invalid-for-registry values on update (non-destructive)", async () => {
    await mkdir(path.dirname(userFile()), { recursive: true });
    await writeFile(userFile(), JSON.stringify({ version: 1, values: { "future.unknown": 7, "known.enum": "bogus" } }), "utf8");
    const store = createUserSettingsStore(userData);
    const result = await store.update((file) => ({ ...file, values: { ...file.values, "known.flag": true } }));
    expect(result.kind).toBe("saved");
    const written = JSON.parse(await readFile(userFile(), "utf8"));
    expect(written.values).toEqual({ "future.unknown": 7, "known.enum": "bogus", "known.flag": true });
  });

  it("quarantines a corrupt file under a timestamped relative name and starts from defaults", async () => {
    await mkdir(path.dirname(userFile()), { recursive: true });
    await writeFile(userFile(), "{ not json", "utf8");
    const store = createUserSettingsStore(userData, { now: () => new Date("2026-11-29T01:02:03.456Z") });
    const loaded = await store.load();
    expect(loaded).toMatchObject({ kind: "recovered", quarantinedAs: "user-settings.json.corrupt-20261129T010203456Z" });
    expect(await readFile(path.join(path.dirname(userFile()), "user-settings.json.corrupt-20261129T010203456Z"), "utf8")).toBe("{ not json");
    const saved = await store.update((file) => ({ ...file, values: { "a.b": 1 } }));
    expect(saved).toMatchObject({ kind: "saved" });
  });

  it("does not overwrite an earlier quarantine file", async () => {
    const now = () => new Date("2026-11-29T00:00:00.000Z");
    await mkdir(path.dirname(userFile()), { recursive: true });
    const store = createUserSettingsStore(userData, { now });
    await writeFile(userFile(), "bad1", "utf8");
    await store.load();
    await writeFile(userFile(), "bad2", "utf8");
    const second = await store.load();
    expect(second.kind).toBe("recovered");
    const names = (await readdir(path.dirname(userFile()))).sort();
    expect(names).toEqual(["user-settings.json.corrupt-20261129T000000000Z", "user-settings.json.corrupt-20261129T000000000Z-1"]);
  });

  it("leaves an unsupported-version file byte-identical: no overwrite, no quarantine, update refused", async () => {
    await mkdir(path.dirname(userFile()), { recursive: true });
    const original = JSON.stringify({ version: 99, values: { "x.y": 1 }, extra: { nested: true } });
    await writeFile(userFile(), original, "utf8");
    const store = createUserSettingsStore(userData);
    expect(await store.load()).toMatchObject({ kind: "unsupported-version", version: 99 });
    expect(await store.update((file) => ({ ...file, values: { "a.b": 2 } }))).toEqual({ kind: "unsupported-version", version: 99 });
    expect(await readFile(userFile(), "utf8")).toBe(original);
    expect(await readdir(path.dirname(userFile()))).toEqual(["user-settings.json"]);
  });

  it("serialises concurrent updates without losing entries", async () => {
    const store = createUserSettingsStore(userData);
    await Promise.all(
      Array.from({ length: 12 }, (_, index) =>
        store.update((file) => ({ ...file, values: { ...file.values, [`k.${index}`]: index } })))
    );
    const written = JSON.parse(await readFile(userFile(), "utf8"));
    expect(Object.keys(written.values)).toHaveLength(12);
  });

  it("checks only the ids being changed: a violating value already in the file does not block an unrelated update", async () => {
    await mkdir(path.dirname(userFile()), { recursive: true });
    await writeFile(userFile(), JSON.stringify({ version: 1, values: { "old.dir": "C:\\Users\\x" } }), "utf8");
    const store = createUserSettingsStore(userData);
    const mutate = (file: { values: Record<string, string | number | boolean>; version: 1; keybindings: { overrides: Record<string, string> } }) =>
      ({ ...file, values: { ...file.values, "new.flag": true } });
    expect(await store.update(mutate, { valueIds: new Set(["new.flag"]), overrideIds: new Set() })).toMatchObject({ kind: "saved" });
    expect(JSON.parse(await readFile(userFile(), "utf8")).values).toEqual({ "old.dir": "C:\\Users\\x", "new.flag": true });
    // Without a scope the whole file is checked.
    expect(await store.update(mutate)).toEqual({ kind: "rejected", ids: ["old.dir"] });
  });

  it("refuses to persist a machine-local absolute path", async () => {
    const result = await createUserSettingsStore(userData).update((file) => ({ ...file, values: { "p.dir": "C:\\Users\\x" } }));
    expect(result).toEqual({ kind: "rejected", ids: ["p.dir"] });
    await expect(readFile(userFile(), "utf8")).rejects.toThrow();
  });
});

describe("settings file store createIfMissing", () => {
  const snapshot = { version: 1 as const, values: { "a.b": 1 }, keybindings: { overrides: { "cmd.one": "Ctrl+K" } } };

  it("creates the file once, then skips with reason exists", async () => {
    const store = createUserSettingsStore(userData);
    expect(await store.createIfMissing(snapshot)).toMatchObject({ kind: "created" });
    const written = await readFile(userFile(), "utf8");
    expect(JSON.parse(written)).toMatchObject({ values: { "a.b": 1 }, keybindings: { overrides: { "cmd.one": "Ctrl+K" } } });
    expect(await store.createIfMissing({ ...snapshot, values: { "a.b": 2 } })).toEqual({ kind: "skipped", reason: "exists" });
    expect(await readFile(userFile(), "utf8")).toBe(written);
  });

  it("skips when a corrupt-file remnant exists even though the file is gone", async () => {
    await mkdir(path.dirname(userFile()), { recursive: true });
    await writeFile(userFile(), "{ not json", "utf8");
    const store = createUserSettingsStore(userData);
    expect((await store.load()).kind).toBe("recovered");
    expect(await store.createIfMissing(snapshot)).toEqual({ kind: "skipped", reason: "quarantined" });
    await expect(readFile(userFile(), "utf8")).rejects.toThrow();
  });

  it("checks the whole snapshot for machine paths and writes nothing", async () => {
    const store = createUserSettingsStore(userData);
    expect(await store.createIfMissing({ ...snapshot, values: { "p.dir": "C:\\Users\\x" } })).toEqual({ kind: "rejected", ids: ["p.dir"] });
    await expect(readFile(userFile(), "utf8")).rejects.toThrow();
  });

  it("only one of several concurrent migrations writes", async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, index) => createUserSettingsStore(userData).createIfMissing({ ...snapshot, values: { "a.b": index } }))
    );
    expect(results.filter((result) => result.kind === "created")).toHaveLength(1);
    expect(results.filter((result) => result.kind === "skipped")).toHaveLength(4);
  });
});

describe("project settings store", () => {
  it("writes <project>/.maginalia/settings.json and reads it back", async () => {
    const store = createProjectSettingsStore(projectRoot);
    await store.update((file) => ({ ...file, values: { "proj.flag": true } }));
    expect(JSON.parse(await readFile(projectFile(), "utf8")).values).toEqual({ "proj.flag": true });
    expect(await createProjectSettingsStore(projectRoot).load()).toMatchObject({ kind: "loaded", origin: "file" });
  });

  it("refuses when .maginalia is not a plain directory", async () => {
    await writeFile(path.join(projectRoot, ".maginalia"), "i am a file", "utf8");
    await expect(createProjectSettingsStore(projectRoot).load()).rejects.toThrow();
  });

  it("refuses a .maginalia symlink/junction and writes nothing outside the project", async (context) => {
    const outside = path.join(base, "outside");
    await mkdir(outside, { recursive: true });
    try {
      await symlink(outside, path.join(projectRoot, ".maginalia"), process.platform === "win32" ? "junction" : "dir");
    } catch {
      context.skip();
      return;
    }
    const h = handlers();
    expect(await h.update(event, { scope: "project", projectId: PROJECT_ID, values: { "p.q": 1 } })).toMatchObject({ code: "settings-unavailable" });
    expect(await h.load(event, { scope: "project", projectId: PROJECT_ID })).toMatchObject({ code: "settings-unavailable" });
    const definitions = [{ id: "proj.flag", scope: "project", type: "boolean", defaultValue: true }];
    expect(await h.createProjectTemplate(event, { projectId: PROJECT_ID, definitions })).toMatchObject({ code: "settings-unavailable" });
    expect(await readdir(outside)).toEqual([]);
  });
});

describe("IPC handlers", () => {
  it("round-trips user values and keybinding overrides, null removes", async () => {
    const h = handlers();
    const saved = await h.update(event, { scope: "user", values: { "a.b": 3, "c.d": "x" }, keybindings: { "cmd.one": "Ctrl+K" } });
    expect(saved).toMatchObject({ kind: "saved", values: { "a.b": 3, "c.d": "x" }, keybindingOverrides: { "cmd.one": "Ctrl+K" } });
    await h.update(event, { scope: "user", values: { "a.b": null }, keybindings: { "cmd.one": null } });
    expect(await h.load(event, { scope: "user" })).toMatchObject({
      kind: "loaded", status: "ok", values: { "c.d": "x" }, keybindingOverrides: {}
    });
  });

  it("reports status missing, recovered and unsupported-version", async () => {
    const h = handlers();
    expect(await h.load(event, { scope: "user" })).toMatchObject({ status: "missing" });
    await mkdir(path.dirname(userFile()), { recursive: true });
    await writeFile(userFile(), "garbage", "utf8");
    const recovered = await h.load(event, { scope: "user" });
    expect(recovered).toMatchObject({ status: "recovered", values: {} });
    expect((recovered as { quarantinedAs?: string }).quarantinedAs).toMatch(/^user-settings\.json\.corrupt-/u);
    await writeFile(userFile(), JSON.stringify({ version: 5, values: {} }), "utf8");
    expect(await h.load(event, { scope: "user" })).toMatchObject({ status: "unsupported-version", unsupportedVersion: 5 });
    expect(await h.update(event, { scope: "user", values: { "a.b": 1 } })).toMatchObject({ kind: "error", code: "unsupported-version" });
  });

  it("resolves the project root through the injected resolver; unresolved projects are unavailable", async () => {
    const h = handlers();
    expect(await h.update(event, { scope: "project", projectId: PROJECT_ID, values: { "p.q": 1 } })).toMatchObject({ kind: "saved" });
    expect(JSON.parse(await readFile(projectFile(), "utf8")).values).toEqual({ "p.q": 1 });
    expect(await h.load(event, { scope: "project", projectId: PROJECT_ID })).toMatchObject({ status: "ok", values: { "p.q": 1 } });
    const other = "22222222-2222-4333-8444-555555555555";
    expect(await h.load(event, { scope: "project", projectId: other })).toMatchObject({ kind: "error", code: "project-unavailable" });
    expect(await handlers(false).load(event, { scope: "project", projectId: PROJECT_ID })).toMatchObject({ code: "project-unavailable" });
  });

  it("does not lose updates when every request builds its own store instance", async () => {
    const h = handlers();
    await Promise.all(
      Array.from({ length: 12 }, (_, index) => h.update(event, { scope: "project", projectId: PROJECT_ID, values: { [`p.${index}`]: index } }))
    );
    expect(Object.keys(JSON.parse(await readFile(projectFile(), "utf8")).values)).toHaveLength(12);
    await Promise.all(
      Array.from({ length: 12 }, (_, index) => createProjectSettingsStore(projectRoot).update((file) => ({ ...file, values: { ...file.values, [`q.${index}`]: index } })))
    );
    expect(Object.keys(JSON.parse(await readFile(projectFile(), "utf8")).values)).toHaveLength(24);
  });

  it("reports unsupported-version for project scope and leaves the file untouched", async () => {
    await mkdir(path.dirname(projectFile()), { recursive: true });
    const original = JSON.stringify({ version: 7, values: { "p.q": 1 } });
    await writeFile(projectFile(), original, "utf8");
    const h = handlers();
    expect(await h.load(event, { scope: "project", projectId: PROJECT_ID })).toMatchObject({ status: "unsupported-version", unsupportedVersion: 7 });
    expect(await h.update(event, { scope: "project", projectId: PROJECT_ID, values: { "p.q": 2 } })).toMatchObject({ code: "unsupported-version" });
    expect(await readFile(projectFile(), "utf8")).toBe(original);
    expect(await readdir(path.dirname(projectFile()))).toEqual(["settings.json"]);
  });

  it("rejects requests that carry __proto__ as an own key, oversized strings, too many entries and long bindings", async () => {
    const h = handlers();
    const protoValues = JSON.parse('{"__proto__": 1}');
    const protoBindings = JSON.parse('{"__proto__": "Ctrl+K"}');
    const tooMany = Object.fromEntries(Array.from({ length: 501 }, (_, index) => [`k.${index}`, index]));
    const atLimit = Object.fromEntries(Array.from({ length: 500 }, (_, index) => [`k.${index}`, index]));
    const bad: unknown[] = [
      { scope: "user", values: protoValues },
      { scope: "user", keybindings: protoBindings },
      { scope: "project", projectId: PROJECT_ID, values: protoValues },
      { scope: "user", values: { "a.b": "x".repeat(4097) } },
      { scope: "user", values: tooMany },
      { scope: "user", keybindings: { "cmd.one": "k".repeat(201) } },
      { scope: "user", keybindings: { "cmd.one": "" } }
    ];
    for (const request of bad) {
      expect(await h.update(event, request), JSON.stringify(request).slice(0, 80)).toMatchObject({ code: "invalid-request" });
    }
    await expect(readFile(userFile(), "utf8")).rejects.toThrow();
    await expect(readFile(projectFile(), "utf8")).rejects.toThrow();
    expect(await h.update(event, { scope: "user", values: { "a.b": "x".repeat(4096) }, keybindings: { "cmd.one": "k".repeat(200) } })).toMatchObject({ kind: "saved" });
    expect(await h.update(event, { scope: "user", values: atLimit })).toMatchObject({ kind: "saved" });
    expect(Object.prototype.hasOwnProperty.call({}, "polluted")).toBe(false);
  });

  it("a pre-existing machine path in the file does not block an unrelated update", async () => {
    await mkdir(path.dirname(userFile()), { recursive: true });
    await writeFile(userFile(), JSON.stringify({ version: 1, values: { "old.dir": "C:\\Users\\x" }, keybindings: { overrides: { "cmd.old": "C:\\x" } } }), "utf8");
    const h = handlers();
    expect(await h.update(event, { scope: "user", values: { "new.flag": true }, keybindings: { "cmd.new": "Ctrl+J" } })).toMatchObject({ kind: "saved" });
    expect(JSON.parse(await readFile(userFile(), "utf8"))).toMatchObject({
      values: { "old.dir": "C:\\Users\\x", "new.flag": true },
      keybindings: { overrides: { "cmd.old": "C:\\x", "cmd.new": "Ctrl+J" } }
    });
    expect(await h.update(event, { scope: "user", keybindings: { "cmd.bad": "C:\\Users\\x" } })).toMatchObject({
      code: "rejected-machine-path", ids: ["cmd.bad"]
    });
  });

  it("migrateUser: writes a first snapshot once, then skips without touching the file", async () => {
    const h = handlers();
    const migrated = await h.migrateUser(event, { values: { "a.b": 3 }, keybindings: { "cmd.one": "Ctrl+K" } });
    expect(migrated).toEqual({ kind: "migrated", values: { "a.b": 3 }, keybindingOverrides: { "cmd.one": "Ctrl+K" } });
    const written = await readFile(userFile(), "utf8");
    expect(await h.migrateUser(event, { values: { "a.b": 9 } })).toEqual({ kind: "skipped", reason: "exists" });
    expect(await readFile(userFile(), "utf8")).toBe(written);
  });

  it("migrateUser: does not resurrect old data after a corrupt file was set aside", async () => {
    const h = handlers();
    await mkdir(path.dirname(userFile()), { recursive: true });
    await writeFile(userFile(), "garbage", "utf8");
    expect(await h.load(event, { scope: "user" })).toMatchObject({ status: "recovered" });
    expect(await h.migrateUser(event, { values: { "a.b": 1 } })).toEqual({ kind: "skipped", reason: "quarantined" });
    await expect(readFile(userFile(), "utf8")).rejects.toThrow();
  });

  it("migrateUser: validates like update (machine path, size, null, unknown keys)", async () => {
    const h = handlers();
    expect(await h.migrateUser(event, { values: { "p.dir": "C:\\Users\\x" } })).toMatchObject({ code: "rejected-machine-path", ids: ["p.dir"] });
    expect(await h.migrateUser(event, { values: {}, keybindings: { "cmd.one": "file:///x" } })).toMatchObject({ code: "rejected-machine-path" });
    for (const bad of [
      undefined, {}, { values: { "a.b": null } }, { values: { "a.b": "x".repeat(4097) } }, { values: JSON.parse('{"__proto__": 1}') },
      { values: {}, extra: 1 }, { values: {}, keybindings: { "cmd.one": null } }
    ]) {
      expect(await h.migrateUser(event, bad), JSON.stringify(bad)).toMatchObject({ code: "invalid-request" });
    }
    expect(await h.migrateUser(event, { values: {} }, "extra")).toMatchObject({ code: "invalid-request" });
    await expect(readFile(userFile(), "utf8")).rejects.toThrow();
  });

  it("rejects malformed requests", async () => {
    const h = handlers();
    for (const bad of [undefined, null, {}, { scope: "user", extra: 1 }, { scope: "project", projectId: "../x" }, { scope: "other" }]) {
      expect(await h.load(event, bad), JSON.stringify(bad)).toMatchObject({ code: "invalid-request" });
    }
    expect(await h.load(event, { scope: "user" }, "extra")).toMatchObject({ code: "invalid-request" });
    expect(await h.update(event, { scope: "user", values: { "a.b": { nested: 1 } } })).toMatchObject({ code: "invalid-request" });
    expect(await h.update(event, { scope: "user", values: { "a.b": Number.NaN } })).toMatchObject({ code: "invalid-request" });
    expect(await h.update(event, { scope: "project", projectId: PROJECT_ID })).toMatchObject({ code: "invalid-request" });
    await expect(readFile(userFile(), "utf8")).rejects.toThrow();
  });

  it("maps a machine-path value to rejected-machine-path without writing", async () => {
    const result = await handlers().update(event, { scope: "user", values: { "p.dir": "C:\\Users\\x\\y" } });
    expect(result).toMatchObject({ kind: "error", code: "rejected-machine-path", ids: ["p.dir"] });
  });

  it("template: created with wx, then 'exists' without overwriting; empty writes nothing", async () => {
    const h = handlers();
    const definitions = [{ id: "proj.flag", scope: "project", type: "boolean", defaultValue: true }];
    const created = await h.createProjectTemplate(event, { projectId: PROJECT_ID, definitions });
    expect(created).toMatchObject({ kind: "created", relativePath: ".maginalia/settings.template.json", ids: ["proj.flag"] });
    const templatePath = path.join(projectRoot, ".maginalia", "settings.template.json");
    await writeFile(templatePath, "user edited", "utf8");
    expect(await h.createProjectTemplate(event, { projectId: PROJECT_ID, definitions })).toEqual({
      kind: "exists", relativePath: ".maginalia/settings.template.json"
    });
    expect(await readFile(templatePath, "utf8")).toBe("user edited");
    await rm(path.join(projectRoot, ".maginalia"), { recursive: true });
    expect(await h.createProjectTemplate(event, { projectId: PROJECT_ID, definitions: [] })).toEqual({ kind: "empty" });
    await expect(readdir(path.join(projectRoot, ".maginalia"))).rejects.toThrow();
  });

  it("template: a machine-path default maps to rejected-machine-path, not settings-unavailable", async () => {
    const definitions = [{ id: "proj.dir", scope: "project", type: "string", defaultValue: "C:\\Users\\x" }];
    expect(await handlers().createProjectTemplate(event, { projectId: PROJECT_ID, definitions })).toMatchObject({ kind: "error", code: "rejected-machine-path" });
    await expect(readdir(path.join(projectRoot, ".maginalia"))).rejects.toThrow();
  });

  it("template: invalid definitions are rejected", async () => {
    const bad = [{ id: "e", scope: "project", type: "enum", defaultValue: "z", options: ["a"] }];
    expect(await handlers().createProjectTemplate(event, { projectId: PROJECT_ID, definitions: bad })).toMatchObject({ code: "invalid-request" });
  });
});

describe("registerSettingsPanelMain", () => {
  it("registers the four channels and disposes them", () => {
    const registered = new Map<string, unknown>();
    const removed: string[] = [];
    const dispose = registerSettingsPanelMain({
      ipcMain: { handle: (channel, listener) => void registered.set(channel, listener), removeHandler: (channel) => void removed.push(channel) },
      getUserDataPath: () => userData,
      resolveProjectRoot: async () => ({ kind: "unavailable" })
    });
    const channels = [
      SETTINGS_PANEL_LOAD_CHANNEL,
      SETTINGS_PANEL_UPDATE_CHANNEL,
      SETTINGS_PANEL_CREATE_PROJECT_TEMPLATE_CHANNEL,
      SETTINGS_PANEL_MIGRATE_USER_CHANNEL
    ];
    expect([...registered.keys()].sort()).toEqual([...channels].sort());
    dispose();
    expect(removed.sort()).toEqual([...channels].sort());
  });
});
