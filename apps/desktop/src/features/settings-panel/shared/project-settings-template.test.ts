import { describe, expect, it } from "vitest";
import { buildProjectSettingsTemplate } from "./project-settings-template";
import { looksLikeMachineAbsolutePath, parseProjectSettings, type SettingDefinitionLike } from "./settings-schema";

const user: SettingDefinitionLike = { id: "maginalia.test.user", scope: "user", type: "boolean", defaultValue: true };

// SET-07.
describe("buildProjectSettingsTemplate", () => {
  it("is empty while no project-scope setting is registered (0.2.1 state)", () => {
    expect(buildProjectSettingsTemplate([])).toEqual({ kind: "empty" });
    expect(buildProjectSettingsTemplate([user])).toEqual({ kind: "empty" });
  });

  it("lists every project-scope setting with its default, sorted, excluding user scope", () => {
    const template = buildProjectSettingsTemplate([
      user,
      { id: "maginalia.test.zeta", scope: "project", type: "number", defaultValue: 3 },
      { id: "maginalia.test.alpha", scope: "project", type: "string", defaultValue: "既定の見出し" },
      { id: "maginalia.test.mode", scope: "project", type: "enum", options: ["a", "b"], defaultValue: "b" },
      { id: "maginalia.test.flag", scope: "project", type: "boolean", defaultValue: false }
    ]);
    expect(template.kind).toBe("ready");
    if (template.kind !== "ready") return;
    expect(template.ids).toEqual([
      "maginalia.test.alpha", "maginalia.test.flag", "maginalia.test.mode", "maginalia.test.zeta"
    ]);
    expect(template.text).toContain("既定の見出し");
    expect(template.text.endsWith("\n")).toBe(true);
    const parsed = parseProjectSettings(template.text);
    expect(parsed.kind).toBe("ok");
    if (parsed.kind !== "ok") return;
    expect(parsed.file.values).toEqual({
      "maginalia.test.alpha": "既定の見出し", "maginalia.test.flag": false, "maginalia.test.mode": "b", "maginalia.test.zeta": 3
    });
  });

  it("targets a project-relative path that is not absolute", () => {
    const template = buildProjectSettingsTemplate([{ id: "maginalia.test.a", scope: "project", type: "boolean", defaultValue: true }]);
    if (template.kind !== "ready") throw new Error("expected ready");
    expect(template.relativePath).toBe(".maginalia/settings.template.json");
    expect(looksLikeMachineAbsolutePath(template.relativePath)).toBe(false);
    expect(template.relativePath.startsWith("/")).toBe(false);
  });

  it("refuses a default that looks like a machine-local absolute path", () => {
    expect(() => buildProjectSettingsTemplate([
      { id: "maginalia.test.dir", scope: "project", type: "string", defaultValue: "C:\\Users\\someone" }
    ])).toThrow();
  });
});
