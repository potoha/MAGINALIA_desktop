import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXO_ROOT = path.resolve(HERE, "..");
const SRC = HERE;
const SCRIPTS = path.resolve(EXO_ROOT, "scripts");
const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"']+)["']/g;

function listFiles(dir: string, pattern: RegExp): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : listFiles(full, pattern);
    return pattern.test(entry.name) ? [full] : [];
  });
}

/** Imports that name apps/ or that resolve (relative specifiers) outside exo/classic. */
function offendersIn(files: string[]): string[] {
  const offenders: string[] = [];
  for (const file of files) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(IMPORT_RE)) {
      const spec = match[1]!.replace(/\\/g, "/");
      const outside = spec.startsWith(".") && path.relative(EXO_ROOT, path.resolve(path.dirname(file), spec)).startsWith("..");
      if (/(^|\/)apps(\/|$)/.test(spec) || outside) offenders.push(path.relative(EXO_ROOT, file) + ": " + spec);
    }
  }
  return offenders;
}

describe("exo/classic boundary", () => {
  it("src/ does not import from apps/ or from outside exo/classic", () => {
    const files = listFiles(SRC, /\.ts$/).filter((f) => path.basename(f) !== "boundary.test.ts");
    expect(files.length).toBeGreaterThan(0);
    expect(offendersIn(files)).toEqual([]);
  });

  it("keeps scripts/ free of apps/ and outside-exo imports (scripts only read files as text)", () => {
    const files = listFiles(SCRIPTS, /\.(mjs|mts|ts|js)$/);
    expect(files.length).toBeGreaterThan(0);
    expect(offendersIn(files)).toEqual([]);
  });
});
