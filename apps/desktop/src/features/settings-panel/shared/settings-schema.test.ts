import { describe, expect, it } from "vitest";
import type { SettingMetadata } from "../../../renderer/settings-registry";
import {
  createEmptyProjectSettings,
  createEmptyUserSettings,
  looksLikeMachineAbsolutePath,
  parseProjectSettings,
  parseUserSettings,
  resolveStoredValues,
  serializeProjectSettings,
  serializeUserSettings,
  withProjectValues,
  withUserValues,
  type SettingDefinitionLike
} from "./settings-schema";

// Assigning registry metadata proves the structural subset stays compatible.
const registryMetadata: readonly SettingMetadata[] = [
  {
    id: "maginalia.test.direction", title: "t", description: "d", category: "c", scope: "user", owner: "maginalia.test",
    type: "enum", options: ["horizontal", "vertical"], defaultValue: "horizontal"
  },
  {
    id: "maginalia.test.flag", title: "t", description: "d", category: "c", scope: "user", owner: "maginalia.test",
    type: "boolean", defaultValue: true
  },
  // number settings have 0 registrations in 0.2.1; the test registry stands in.
  {
    id: "maginalia.test.size", title: "t", description: "d", category: "c", scope: "user", owner: "maginalia.test",
    type: "number", defaultValue: 12, validate: (value: number) => (value < 1 ? "1以上にしてください。" : null)
  },
  {
    id: "maginalia.test.project-name", title: "t", description: "d", category: "c", scope: "project", owner: "maginalia.test",
    type: "string", defaultValue: "既定"
  }
];
const registryDefinitions: readonly SettingDefinitionLike[] = registryMetadata;

// SET-08.
describe("user settings parsing", () => {
  it("round-trips the documented shape with UTF-8 Japanese text", () => {
    const file = withUserValues(createEmptyUserSettings(), { "maginalia.test.project-name": "縦書き原稿" });
    const serialized = serializeUserSettings(file);
    expect(serialized.kind).toBe("ok");
    if (serialized.kind !== "ok") return;
    expect(serialized.text).toContain("縦書き原稿");
    expect(serialized.text.endsWith("\n")).toBe(true);
    const parsed = parseUserSettings(serialized.text);
    expect(parsed).toEqual({ kind: "ok", file, droppedEntries: 0 });
  });

  it("serializes with sorted keys so output is deterministic", () => {
    const file = withUserValues(createEmptyUserSettings(), { "b.x": 1, "a.x": true });
    const result = serializeUserSettings(file);
    if (result.kind !== "ok") throw new Error("expected ok");
    expect(result.text.indexOf("a.x")).toBeLessThan(result.text.indexOf("b.x"));
    expect(JSON.parse(result.text)).toEqual({
      version: 1, values: { "a.x": true, "b.x": 1 }, keybindings: { overrides: {} }
    });
  });

  it.each([
    ["empty text", ""],
    ["invalid JSON", "{not json"],
    ["array root", "[]"],
    ["null root", "null"],
    ["missing version", JSON.stringify({ values: {} })],
    ["non-integer version", JSON.stringify({ version: 1.5, values: {} })],
    ["string version", JSON.stringify({ version: "1", values: {} })],
    ["zero version", JSON.stringify({ version: 0, values: {} })],
    ["missing values", JSON.stringify({ version: 1 })],
    ["array values", JSON.stringify({ version: 1, values: [] })]
  ])("reports corrupt for %s", (_label, text) => {
    expect(parseUserSettings(text).kind).toBe("corrupt");
    expect(parseProjectSettings(text).kind).toBe("corrupt");
  });

  it("reports a newer version separately from corruption", () => {
    expect(parseUserSettings(JSON.stringify({ version: 2, values: {} }))).toEqual({ kind: "unsupported-version", version: 2 });
    expect(parseProjectSettings(JSON.stringify({ version: 9, values: {} }))).toEqual({ kind: "unsupported-version", version: 9 });
  });

  it("tolerates a UTF-8 BOM", () => {
    expect(parseUserSettings(`\uFEFF${JSON.stringify({ version: 1, values: { "a.b": 1 } })}`).kind).toBe("ok");
  });

  it("keeps unknown ids and drops only non-primitive entries", () => {
    const parsed = parseUserSettings(JSON.stringify({
      version: 1,
      values: { "future.setting": "kept", "maginalia.test.flag": false, "bad.object": { a: 1 }, "bad.null": null, "bad.array": [1] },
      keybindings: { overrides: { "cmd.a": "Ctrl+K", "cmd.b": 5, "cmd.c": "" } }
    }));
    expect(parsed.kind).toBe("ok");
    if (parsed.kind !== "ok") return;
    expect(parsed.file.values).toEqual({ "future.setting": "kept", "maginalia.test.flag": false });
    expect(parsed.file.keybindings.overrides).toEqual({ "cmd.a": "Ctrl+K" });
    expect(parsed.droppedEntries).toBe(5);
  });

  it("defaults missing keybindings and ignores __proto__ keys", () => {
    const parsed = parseUserSettings('{"version":1,"values":{"__proto__":true,"a.b":true}}');
    if (parsed.kind !== "ok") throw new Error("expected ok");
    expect(parsed.file.keybindings.overrides).toEqual({});
    expect(Object.keys(parsed.file.values)).toEqual(["a.b"]);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("preserves unknown ids across updates and deletes only requested ids", () => {
    const base = { ...createEmptyUserSettings(), values: { "future.setting": 7, "maginalia.test.flag": false } };
    const next = withUserValues(base, { "maginalia.test.flag": undefined, "maginalia.test.size": 20 });
    expect(next.values).toEqual({ "future.setting": 7, "maginalia.test.size": 20 });
    expect(base.values["maginalia.test.flag"]).toBe(false);
  });
});

describe("project settings", () => {
  it("round-trips and preserves unknown ids", () => {
    const file = withProjectValues(createEmptyProjectSettings(), { "future.project": "x" });
    const serialized = serializeProjectSettings(file);
    if (serialized.kind !== "ok") throw new Error("expected ok");
    expect(JSON.parse(serialized.text)).toEqual({ version: 1, values: { "future.project": "x" } });
    expect(parseProjectSettings(serialized.text)).toEqual({ kind: "ok", file, droppedEntries: 0 });
  });
});

describe("machine-local absolute paths", () => {
  it.each(["C:\\Users\\someone\\x", "d:/work", "\\\\server\\share", "file:///tmp/x", "/Users/a/b", "/home/a"])(
    "detects %s", (value) => expect(looksLikeMachineAbsolutePath(value)).toBe(true)
  );
  it.each(["", "ページ / 1", "relative/path", "縦書き", "A:B"])(
    "does not flag %s", (value) => expect(looksLikeMachineAbsolutePath(value)).toBe(false)
  );
  it("refuses to serialize them in either file", () => {
    const user = withUserValues(createEmptyUserSettings(), { "a.path": "C:\\Users\\x" });
    expect(serializeUserSettings(user)).toEqual({ kind: "rejected", ids: ["a.path"] });
    const project = withProjectValues(createEmptyProjectSettings(), { "a.path": "/home/x" });
    expect(serializeProjectSettings(project)).toEqual({ kind: "rejected", ids: ["a.path"] });
    const bindings = { ...createEmptyUserSettings(), keybindings: { overrides: { "cmd.x": "/home/x" } } };
    expect(serializeUserSettings(bindings)).toEqual({ kind: "rejected", ids: ["cmd.x"] });
  });
});

describe("resolveStoredValues", () => {
  it("applies valid values, rejects invalid ones for registered ids, and lists unknown ids", () => {
    const result = resolveStoredValues({
      "maginalia.test.direction": "vertical",
      "maginalia.test.flag": "yes",
      "maginalia.test.size": 0,
      "future.setting": 1,
      "maginalia.test.project-name": "wrong scope"
    }, registryDefinitions, "user");
    expect(result.applied).toEqual({ "maginalia.test.direction": "vertical" });
    expect(result.rejected.map((entry) => entry.id)).toEqual(["maginalia.test.flag", "maginalia.test.size"]);
    expect(result.rejected[1]?.reason).toBe("1以上にしてください。");
    expect(result.unknownIds).toEqual(["future.setting", "maginalia.test.project-name"]);
  });

  it("rejects enum values outside the options and non-finite numbers", () => {
    const result = resolveStoredValues({ "maginalia.test.direction": "diagonal", "maginalia.test.size": Number.NaN }, registryDefinitions, "user");
    expect(result.applied).toEqual({});
    expect(result.rejected).toHaveLength(2);
  });

  it("resolves project scope separately", () => {
    const result = resolveStoredValues({ "maginalia.test.project-name": "A" }, registryDefinitions, "project");
    expect(result.applied).toEqual({ "maginalia.test.project-name": "A" });
  });

  it("treats a throwing validator as rejection", () => {
    const throwing: SettingDefinitionLike = {
      id: "maginalia.test.throws", scope: "user", type: "string", defaultValue: "",
      validate: () => { throw new Error("boom"); }
    };
    expect(resolveStoredValues({ "maginalia.test.throws": "x" }, [throwing], "user").rejected).toHaveLength(1);
  });
});
