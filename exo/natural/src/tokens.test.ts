import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (...parts: string[]): string => readFileSync(path.resolve(HERE, ...parts), "utf8");

const TOKENS = read("styles/tokens.css");
const BRIDGE = read("styles/bridge-dockview.css");
const STRUCTURAL = read("styles/dockview-structural.css");
const CM6 = read("../../../apps/desktop/src/features/cm6-editor/renderer/cm6-editor.css");
const SPEC = read("../../../docs/design/exo-natural.md");

function section(text: string, from: string, to: string): string {
  const start = text.indexOf(from);
  const end = text.indexOf(to, start + from.length);
  return text.slice(start, end);
}

/** Variable names from the first column of the spec's tables. */
function specNames(block: string, prefix: string): string[] {
  const names = new Set<string>();
  for (const line of block.split("\n")) {
    if (!line.startsWith("|")) continue;
    const firstCell = line.split("|")[1] ?? "";
    for (const match of firstCell.matchAll(new RegExp(`\`(${prefix}[a-z0-9-]+)\``, "g"))) names.add(match[1]!);
  }
  return [...names];
}

function declaredNames(css: string, prefix: string): Set<string> {
  return new Set([...css.matchAll(new RegExp(`^\\s*(${prefix}[a-z0-9-]+)\\s*:`, "gm"))].map((m) => m[1]!));
}

describe("exo/natural tokens (--exo-*)", () => {
  it("defines every --exo-* variable listed in design 4.3", () => {
    const expected = specNames(section(SPEC, "### 4.3", "### 4.4"), "--exo-");
    expect(expected.length).toBeGreaterThanOrEqual(24);
    const declared = declaredNames(TOKENS, "--exo-");
    expect(expected.filter((name) => !declared.has(name))).toEqual([]);
  });

  it("is scoped to natural's classes, not :root", () => {
    expect(TOKENS).toMatch(/\.exo-natural,\s*\.exo-natural-theme\s*\{/u);
    expect(TOKENS.replace(/\/\*[\s\S]*?\*\//gu, "")).not.toMatch(/:root/u);
  });
});

describe("exo/natural dockview bridge (--dv-*)", () => {
  const declared = declaredNames(BRIDGE, "--dv-");

  it("defines the main --dv-* variables of design 4.4", () => {
    const expected = specNames(section(SPEC, "### 4.4", "### 4.5"), "--dv-");
    expect(expected.length).toBeGreaterThan(15);
    expect(expected.filter((name) => !declared.has(name))).toEqual([]);
  });

  it("defines every --dv-* that dockview-structural.css reads (except dockview's own --dv-color-* palettes)", () => {
    const used = new Set([...STRUCTURAL.matchAll(/var\(\s*(--dv-[a-z0-9-]+)/gu)].map((m) => m[1]!));
    const missing = [...used].filter((name) => !name.startsWith("--dv-color-") && !declared.has(name));
    expect(missing).toEqual([]);
  });

  it("uses no raw hex or rgb colors", () => {
    const body = BRIDGE.replace(/\/\*[\s\S]*?\*\//gu, "");
    expect(body).not.toMatch(/#[0-9a-fA-F]{3,8}\b/u);
    expect(body).not.toMatch(/\brgba?\(|\bhsla?\(/u);
  });

  it("does not use dockview's bundled theme classes", () => {
    expect(BRIDGE).not.toMatch(/dockview-theme-/u);
  });
});

describe("CM6 live-preview variables (--preview-*)", () => {
  it("defines and uses every --preview-* variable listed in design 4.7", () => {
    const expected = specNames(section(SPEC, "### 4.7", "\n---"), "--preview-");
    expect(expected.length).toBe(11);
    const missing = expected.filter((name) => !new RegExp(`var\\(${name},\\s*\\S`, "u").test(CM6));
    expect(missing).toEqual([]);
  });

  it("is not read by the export path sources", () => {
    expect(CM6).toContain("--preview-");
    for (const rel of ["export-renderer.ts"]) {
      const files = [`../../../apps/desktop/src/renderer/${rel}`];
      for (const file of files) {
        try {
          expect(read(file)).not.toMatch(/--preview-/u);
        } catch (error: unknown) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
        }
      }
    }
  });
});
