// audience: human
// Architecture guard for the modularization refactor (docs/design/refactor-modularization.md §2.4).
// 1. The three composition roots may only shrink: lower the ceilings below as each stage lands.
// 2. Files marked `// audience: human` stay at or under 300 lines.
// 3. Feature modules import only their own folder and packages/*; existing cross-imports are frozen
//    in FEATURE_IMPORT_ALLOWLIST and are removed (never added) as the `host` facade lands (stage R7).
// 4. No feature module imports Electron directly.
import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = __dirname;

/** Line ceilings for the composition roots. Ratchet: only ever lower these numbers. */
const COMPOSITION_ROOT_MAX_LINES: Readonly<Record<string, number>> = {
  "main.ts": 2981,
  "renderer/main.ts": 5284,
  "preload-api.ts": 756
};

const HUMAN_FILE_MAX_LINES = 300;

/** Cross-boundary imports that existed when the guard was introduced. Remove entries; never add. */
const FEATURE_IMPORT_ALLOWLIST: readonly string[] = [
  "bibliography -> features/settings-panel/main/atomic-file",
  "bibliography -> renderer/command-registry",
  "citation-uses -> features/quote-insertion/shared/plan",
  "citation-uses -> renderer/command-registry",
  "citation-uses -> renderer/context-menu-registry",
  "cm6-editor -> features/special-syntax/shared/special-syntax",
  "cm6-editor -> renderer/command-registry",
  "cm6-editor -> renderer/controller",
  "cm6-editor -> renderer/settings-registry",
  "export-presets -> export-presentation-settings",
  "export-presets -> features/settings-panel/main/atomic-file",
  "export-presets -> features/settings-panel/renderer/panel/category-provider",
  "export-presets -> renderer/command-registry",
  "export-presets -> renderer/export-settings-registration",
  "export-presets -> renderer/settings-registry",
  "insertion-ui -> features/special-syntax/shared/special-syntax",
  "insertion-ui -> renderer/command-registry",
  "insertion-ui -> renderer/context-menu-registry",
  "insertion-ui -> renderer/controller",
  "insertion-ui -> renderer/utility-bar",
  "knowledge -> renderer/command-registry",
  "knowledge -> renderer/export-document-model",
  "knowledge -> renderer/markdown-fence",
  "knowledge -> renderer/markdown-structure",
  "library-index -> features/bibliography/shared/schema",
  "library-index -> features/settings-panel/main/atomic-file",
  "library-index -> renderer/command-registry",
  "mod-manager -> mod-host",
  "mod-manager -> renderer/command-registry",
  "mod-manager -> renderer/export-controller",
  "mod-manager -> renderer/mod-controller",
  "number-notation -> renderer/command-registry",
  "number-notation -> renderer/context-menu-registry",
  "number-notation -> renderer/controller",
  "preflight -> features/special-syntax/shared/special-syntax",
  "preflight -> renderer/command-registry",
  "project-excerpt -> renderer/command-registry",
  "project-excerpt -> renderer/controller",
  "quote-insertion -> renderer/command-registry",
  "quote-insertion -> renderer/context-menu-registry",
  "quote-insertion -> renderer/controller",
  "quote-insertion -> renderer/shelf-controller",
  "settings-panel -> application-menu-contract",
  "settings-panel -> export-presentation-settings",
  "settings-panel -> features/citation-notation/shared/notation",
  "settings-panel -> renderer/command-context",
  "settings-panel -> renderer/command-registry",
  "settings-panel -> renderer/keybinding-service",
  "settings-panel -> renderer/settings-registry",
  "shelf-capture -> renderer/command-registry",
  "shelf-capture -> renderer/context-menu-registry",
  "special-syntax -> renderer/command-registry",
  "special-syntax -> renderer/context-menu-registry",
  "special-syntax -> renderer/controller",
  "theme -> features/settings-panel/main/atomic-file",
  "theme -> features/settings-panel/renderer/panel/category-provider",
  "theme -> renderer/command-registry",
  "writing-stats -> renderer/command-registry"
];

const walk = (dir: string): string[] => readdirSync(dir).flatMap((name) => {
  const full = path.join(dir, name);
  return statSync(full).isDirectory() ? walk(full) : [full];
});
const isSource = (file: string) => file.endsWith(".ts") && !/\.test\.ts$|\.test-helper\.ts$/u.test(file);
const rel = (file: string) => path.relative(SRC, file).split(path.sep).join("/");
const lineCount = (file: string) => readFileSync(file, "utf8").replace(/\n$/u, "").split("\n").length;

function featureImports(): Set<string> {
  const found = new Set<string>();
  for (const file of walk(path.join(SRC, "features")).filter(isSource)) {
    const feature = rel(file).split("/")[1];
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(/(?:from|import)\s*\(?\s*"(\.{1,2}\/[^"]+)"/gu)) {
      const target = rel(path.resolve(path.dirname(file), match[1])).replace(/\.(ts|js|css)$/u, "");
      if (target.startsWith("..") || target.startsWith(`features/${feature}/`)) continue;
      found.add(`${feature} -> ${target}`);
    }
  }
  return found;
}

describe("architecture guard", () => {
  it("composition roots never grow", () => {
    for (const [file, max] of Object.entries(COMPOSITION_ROOT_MAX_LINES)) {
      expect(lineCount(path.join(SRC, file)), file).toBeLessThanOrEqual(max);
    }
  });

  it("human-audience files stay short", () => {
    for (const file of walk(SRC).filter(isSource)) {
      if (!readFileSync(file, "utf8").startsWith("// audience: human")) continue;
      if (rel(file) in COMPOSITION_ROOT_MAX_LINES) continue;
      expect(lineCount(file), rel(file)).toBeLessThanOrEqual(HUMAN_FILE_MAX_LINES);
    }
  });

  it("feature modules gain no new cross-boundary imports", () => {
    const allowed = new Set(FEATURE_IMPORT_ALLOWLIST);
    const added = [...featureImports()].filter((entry) => !allowed.has(entry));
    expect(added).toEqual([]);
  });

  it("the allowlist holds no stale entries", () => {
    const current = featureImports();
    expect(FEATURE_IMPORT_ALLOWLIST.filter((entry) => !current.has(entry))).toEqual([]);
  });

  it("feature modules never import Electron", () => {
    for (const file of walk(path.join(SRC, "features")).filter(isSource)) {
      expect(readFileSync(file, "utf8"), rel(file)).not.toMatch(/from "electron"/u);
    }
  });
});
