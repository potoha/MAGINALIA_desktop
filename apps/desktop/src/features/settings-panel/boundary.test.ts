import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SETTINGS_PANEL_COMMANDS, SETTINGS_PANEL_MANIFEST } from "./manifest";

/**
 * Boundary frame for SET-12. It pins the module's dependency edges so the
 * directory can later be moved without changing its contents (0.3.0).
 * U9 extends it with the integration-time checks (single registration line per
 * existing file); U1 covers the files that exist now.
 */
const moduleRoot = __dirname;

function sourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const full = path.join(directory, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return full.endsWith(".ts") && !full.endsWith(".test.ts") ? [full] : [];
  });
}

function importSpecifiers(file: string): string[] {
  const text = readFileSync(file, "utf8");
  return [...text.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/gu)].map((match) => match[1] as string);
}

const rendererLayer = (file: string): boolean => path.relative(moduleRoot, file).split(path.sep)[0] === "renderer";
const FORBIDDEN_FOR_SHARED = /^(?:electron|node:|fs|path|os|child_process)(?:\/|$)/u;

describe("settings-panel module boundary", () => {
  const files = sourceFiles(moduleRoot);

  it("has module files", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it("shared and manifest code is pure: only relative imports inside the module, no Node/Electron", () => {
    for (const file of files.filter((candidate) => !rendererLayer(candidate) && !path.relative(moduleRoot, candidate).startsWith(`main${path.sep}`))) {
      for (const specifier of importSpecifiers(file)) {
        expect(specifier, `${file} imports ${specifier}`).not.toMatch(FORBIDDEN_FOR_SHARED);
        expect(specifier.startsWith("."), `${file} imports ${specifier}`).toBe(true);
        const resolved = path.resolve(path.dirname(file), specifier);
        expect(path.relative(moduleRoot, resolved).startsWith(".."), `${file} escapes the module via ${specifier}`).toBe(false);
      }
    }
  });

  it("main code never imports electron and never reaches outside the module with a relative import", () => {
    const mainFiles = files.filter((candidate) => path.relative(moduleRoot, candidate).startsWith(`main${path.sep}`));
    expect(mainFiles.length).toBeGreaterThan(0);
    for (const file of mainFiles) {
      for (const specifier of importSpecifiers(file)) {
        expect(specifier, `${file} imports ${specifier}`).not.toMatch(/^electron(?:\/|$)/u);
        if (specifier.startsWith(".")) {
          const resolved = path.resolve(path.dirname(file), specifier);
          expect(path.relative(moduleRoot, resolved).startsWith(".."), `${file} escapes the module via ${specifier}`).toBe(false);
        }
      }
    }
  });

  it("module code never imports the legacy SettingsCenter", () => {
    for (const file of files) {
      expect(importSpecifiers(file).some((specifier) => /settings-center/u.test(specifier)), file).toBe(false);
    }
  });

  it("module files contain no machine-local absolute paths", () => {
    for (const file of files) {
      expect(readFileSync(file, "utf8"), file).not.toMatch(/[A-Za-z]:\\(?:Users|python)\\/u);
    }
  });
});

describe("settings-panel manifest", () => {
  it("declares the command ids fixed by SET-10 exactly once each", () => {
    expect(SETTINGS_PANEL_COMMANDS.map((command) => command.id).sort()).toEqual([
      "maginalia.help.cheatSheet",
      "maginalia.settings.close",
      "maginalia.settings.createProjectTemplate",
      "maginalia.settings.exportKeybindings",
      "maginalia.settings.focusSearch",
      "maginalia.settings.importKeybindings",
      "maginalia.settings.open",
      "maginalia.settings.resetCurrentCategory",
      "maginalia.settings.resetCurrentSetting",
      "maginalia.settings.resetProject",
      "maginalia.settings.resetUser",
      "maginalia.settings.shortcuts"
    ]);
  });

  it("keeps stable namespaced ids and non-empty titles", () => {
    for (const command of SETTINGS_PANEL_COMMANDS) {
      expect(command.id).toMatch(/^maginalia\.[a-z]+\.[A-Za-z]+$/u);
      expect(command.title.trim().length).toBeGreaterThan(0);
    }
    expect(SETTINGS_PANEL_MANIFEST.id).toMatch(/^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/u);
  });

  it("is frozen so registration code cannot mutate it", () => {
    expect(Object.isFrozen(SETTINGS_PANEL_MANIFEST)).toBe(true);
    expect(Object.isFrozen(SETTINGS_PANEL_COMMANDS)).toBe(true);
  });
});
