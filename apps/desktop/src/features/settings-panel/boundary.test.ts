import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { SETTINGS_PANEL_COMMANDS, SETTINGS_PANEL_MANIFEST } from "./manifest";

/**
 * Boundary of the settings-panel module (SET-12). It pins the module's dependency edges so the
 * directory can later be moved without changing its contents (0.3.0), and (U9) the integration
 * points: which existing files may reach into the module, and how.
 */
const moduleRoot = __dirname;
const srcRoot = path.resolve(moduleRoot, "..", "..");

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

// SET-01, SET-10, SET-12.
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

function allSourceFiles(directory: string): string[] {
  return readdirSync(directory).flatMap((name) => {
    const full = path.join(directory, name);
    if (statSync(full).isDirectory()) return name === "node_modules" ? [] : allSourceFiles(full);
    return full.endsWith(".ts") && !full.endsWith(".d.ts") ? [full] : [];
  });
}

const moduleFiles = sourceFiles(moduleRoot);
const read = (...segments: string[]): string => readFileSync(path.join(srcRoot, ...segments), "utf8");
const count = (text: string, needle: string): number => text.split(needle).length - 1;

describe("settings-panel module boundary: integration points (SET-12)", () => {
  it("only four files outside reach into the module, each through one named entry", () => {
    const importers = allSourceFiles(srcRoot)
      .filter((file) => !file.startsWith(moduleRoot) && !file.endsWith(".test.ts"))
      .filter((file) => importSpecifiers(file).some((specifier) => /features\/settings-panel\//u.test(specifier)))
      .map((file) => path.relative(srcRoot, file).split(path.sep).join("/"))
      .sort();
    expect(importers).toEqual(["main.ts", "preload-api.ts", "renderer/export-panel-fields.ts", "renderer/main.ts"]);
  });

  it("renderer/main.ts: one registration call, no legacy SettingsCenter, and the two documented hooks", () => {
    const main = read("renderer", "main.ts");
    expect(count(main, "registerSettingsPanel(")).toBe(1);
    expect(main).not.toMatch(/SettingsCenter|settings-center/u);
    // Ctrl+W: the settings tab in front is closed instead of the document behind it.
    expect(main).toMatch(/requestedViewId === null && settingsPanel\.closeIfSelected\(\)/u);
    // Ctrl+W (closeView's default chord) with no tab to close is swallowed, never left to a native window close.
    expect(main).toMatch(/\|\| entry\.commandId === "maginalia\.document\.closeView"\) \{\s+event\.preventDefault\(\);/u);
    // The native menu and the application-command handler follow the module's modal state.
    expect(main).toContain("modalOpen: settingsPanel.isModalOpen()");
    expect(main).toContain("settingsPanel.isModalOpen() && !settingsPanel.commandsAllowedWhileModal.has(commandId)");
  });

  it("renderer/main.ts: the Reviewer's native view is parked and restored through the existing bounds channel only", () => {
    const main = read("renderer", "main.ts");
    // The two functions are handed to the single registration; no new IPC channel or preload member exists for them.
    expect(main).toContain("suspendServiceView: suspendReviewerServiceView,");
    expect(main).toContain("resumeServiceView: resumeReviewerServiceView,");
    // Slot follow, parked re-send on resize, and the suspend call itself.
    expect(count(main, "setReviewerViewBounds(")).toBe(3);
    expect(count(main, "parkedReviewerServiceBounds()")).toBe(2);
    // The window-resize sync must not pull a parked view back while the dialog is up: it re-sends the parked
    // position for the current window width and returns before the slot's bounds are read.
    expect(main).toMatch(/if \(reviewerServiceViewSuspended\) \{\s+void window\.maginalia\.setReviewerViewBounds\(parkedReviewerServiceBounds\(\)\);\s+return;\s+\}\s+const bounds = reviewerServiceSlot\.getBoundingClientRect\(\);/u);
    // Opening never clears the parked flag (only closing does), and openReviewer is refused while a dialog is up.
    expect(main).toContain("if (!open) reviewerServiceViewSuspended = false;");
    expect(main).toMatch(/if \(reviewerServiceViewSuspended\) return;\s+const openReviewerView = /u);
    expect(read("preload-api.ts")).not.toMatch(/suspendReviewer|resumeReviewer|setReviewerViewVisible/u);
  });

  it("the module's capture keydown listener is registered before the entry's own (it runs first)", () => {
    const main = read("renderer", "main.ts");
    const registration = main.indexOf("registerSettingsPanel({");
    const globalHandler = main.indexOf("function handleGlobalKeydown(event: KeyboardEvent)");
    expect(registration).toBeGreaterThan(0);
    expect(globalHandler).toBeGreaterThan(registration);
    // The global handler must keep honouring `defaultPrevented`, which is how the recorder's keys are exempted.
    expect(main.slice(globalHandler, globalHandler + 160)).toContain("event.defaultPrevented");
    expect(main).toContain('window.addEventListener("keydown", handleGlobalKeydown, { capture: true });');
    expect(readFileSync(path.join(moduleRoot, "renderer", "register.ts"), "utf8")).toContain('addEventListener("keydown", claimRecorderKey, { capture: true })');
  });

  it("src/main.ts and preload-api.ts each add exactly one call", () => {
    expect(count(read("main.ts"), "registerSettingsPanelMain(")).toBe(1);
    expect(count(read("preload-api.ts"), "createSettingsPanelPreloadApi(")).toBe(1);
    // Next to it only the type member and the property are added.
    expect(count(read("preload-api.ts"), "settingsPanel")).toBe(2);
  });

  it("the stylesheet is loaded by the module itself; renderer/style.css is untouched", () => {
    expect(readFileSync(path.join(moduleRoot, "renderer", "register.ts"), "utf8")).toContain('import "./settings-panel.css";');
    expect(read("renderer", "style.css")).not.toMatch(/settings-panel|keybind-review|settings-confirm/u);
  });

  it("the renderer layer never imports main-process code, and main code never imports the renderer layer", () => {
    for (const file of moduleFiles) {
      const layer = path.relative(moduleRoot, file).split(path.sep)[0];
      for (const specifier of importSpecifiers(file).filter((candidate) => candidate.startsWith("."))) {
        const target = path.relative(moduleRoot, path.resolve(path.dirname(file), specifier)).split(path.sep)[0];
        if (layer === "renderer") expect(target, `${file} imports ${specifier}`).not.toBe("main");
        if (layer === "main") expect(target, `${file} imports ${specifier}`).not.toBe("renderer");
      }
    }
  });

  it("module code never writes the 0.2.0 keybinding key (the user settings file is the only store)", () => {
    for (const file of moduleFiles) {
      const text = readFileSync(file, "utf8");
      // Reading it (legacy hand-over, SET-16) is allowed; storing under it is not.
      expect(text, file).not.toMatch(/setItem\(\s*(?:LEGACY_KEYBINDINGS_STORAGE_KEY|["']maginalia\.keybindings\.v1["'])/u);
    }
  });

  it("the renderer-side feature code is registered with the build: main-process files are in tsconfig.main.json", () => {
    const tsconfigMain = readFileSync(path.join(srcRoot, "..", "tsconfig.main.json"), "utf8");
    expect(tsconfigMain).toContain("src/features/settings-panel/main/register-main.ts");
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
