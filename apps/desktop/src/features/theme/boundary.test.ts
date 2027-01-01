import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { THEME_COMMANDS } from "./manifest";

const moduleRoot = __dirname;
const srcRoot = path.resolve(moduleRoot, "../..");

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  }).filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"));
}

// THM-10.
describe("theme module boundary (THM-10)", () => {
  it("never imports Electron; shared code imports no DOM/Node/Electron modules", () => {
    for (const file of files(moduleRoot)) {
      const text = readFileSync(file, "utf8").replace(/\/\*[\s\S]*?\*\//gu, "").replace(/^\s*\/\/.*$/gmu, "");
      expect(text, file).not.toMatch(/from "electron"/u);
      if (file.includes(`${path.sep}shared${path.sep}`)) expect(text, file).not.toMatch(/from "node:|document\.|window\./u);
      if (file.includes(`${path.sep}renderer${path.sep}`)) expect(text, file).not.toMatch(/from "node:/u);
    }
  });

  it("the application files gain only the registration calls", () => {
    const renderer = readFileSync(path.join(srcRoot, "renderer/main.ts"), "utf8");
    expect(renderer.match(/registerTheme\(/gu)).toHaveLength(1);
    expect(renderer).toContain("get extraCategories() { return [themeFeature.category,");
    const main = readFileSync(path.join(srcRoot, "main.ts"), "utf8");
    expect(main.match(/registerThemeMain\(/gu)).toHaveLength(1);
    const preload = readFileSync(path.join(srcRoot, "preload-api.ts"), "utf8");
    expect(preload).toContain("theme: createThemePreloadApi(invoke),");
  });

  it("command ids are namespaced and unique", () => {
    const ids = THEME_COMMANDS.map((command) => command.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const id of ids) expect(id).toMatch(/^maginalia\.theme\.[a-z][a-z0-9-]*$/u);
  });
});
