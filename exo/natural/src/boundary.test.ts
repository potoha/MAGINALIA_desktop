import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const EXO_ROOT = path.resolve(HERE, "..");
const SRC = HERE;
const IMPORT_RE = /(?:\bfrom\s*|(?<!\.)\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"']+)["']/g;

/**
 * natural may import only: packages/exo-protocol (and packages/toolkit once it exists), dockview-core,
 * Spectrum Web Components, and its own files. Never apps/, never another exo, never Electron or the raw preload API.
 */
const ALLOWED_PACKAGES: readonly RegExp[] = [
  /^@maginalia\/exo-protocol$/u,
  /^@maginalia\/toolkit(\/|$)/u,
  /^dockview-core(\/|$)/u,
  /^@spectrum-web-components\//u
];

function listFiles(dir: string, pattern: RegExp): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : listFiles(full, pattern);
    return pattern.test(entry.name) ? [full] : [];
  });
}

function sourceFiles(): string[] {
  return listFiles(SRC, /\.(ts|css)$/u).filter((file) => !/\.test\.ts$/u.test(file));
}

function testFiles(): string[] {
  return listFiles(SRC, /\.test\.ts$/u).filter((file) => path.basename(file) !== "boundary.test.ts");
}

/** Every import specifier that is not allowed, as "file: specifier". */
function importOffenders(files: string[]): string[] {
  const offenders: string[] = [];
  for (const file of files.filter((candidate) => candidate.endsWith(".ts"))) {
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(IMPORT_RE)) {
      const spec = match[1]!.replace(/\\/g, "/");
      const relative = file.replace(EXO_ROOT, "").replace(/\\/g, "/");
      if (spec.startsWith(".")) {
        const outside = path.relative(EXO_ROOT, path.resolve(path.dirname(file), spec)).startsWith("..");
        if (outside) offenders.push(`${relative}: ${spec}`);
        continue;
      }
      if (spec.startsWith("node:")) {
        offenders.push(`${relative}: ${spec}`);
        continue;
      }
      if (!ALLOWED_PACKAGES.some((pattern) => pattern.test(spec))) offenders.push(`${relative}: ${spec}`);
    }
  }
  return offenders;
}

describe("exo/natural boundary", () => {
  it("imports only exo-protocol, toolkit, dockview-core, Spectrum Web Components and its own files", () => {
    const files = sourceFiles();
    expect(files.length).toBeGreaterThan(0);
    expect(importOffenders(files)).toEqual([]);
  });

  it("keeps its tests inside exo/natural too (only vitest, node: and relative files)", () => {
    const offenders: string[] = [];
    for (const file of testFiles()) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(IMPORT_RE)) {
        const spec = match[1]!.replace(/\\/g, "/");
        const outside = spec.startsWith(".") && path.relative(EXO_ROOT, path.resolve(path.dirname(file), spec)).startsWith("..");
        const allowed = spec.startsWith(".") ? !outside : spec === "vitest" || spec.startsWith("node:") || ALLOWED_PACKAGES.some((pattern) => pattern.test(spec));
        if (!allowed) offenders.push(path.relative(EXO_ROOT, file) + ": " + spec);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("does not reach apps/ or other exo by path in code or CSS", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles()) {
      const text = readFileSync(file, "utf8");
      if (/(^|["'/\\])apps[/\\]/u.test(text) || /exo[/\\](classic|rescue)\b/u.test(text)) {
        offenders.push(path.relative(EXO_ROOT, file));
      }
    }
    expect(offenders).toEqual([]);
  });

  it("never touches the raw preload API, Electron, or Node (core hands over the protocol only)", () => {
    const offenders: string[] = [];
    for (const file of sourceFiles().filter((candidate) => candidate.endsWith(".ts"))) {
      const text = readFileSync(file, "utf8");
      if (/\b(window|globalThis)\.maginalia\b|\bipcRenderer\b|\belectron\b|\bprocess\.(env|versions|platform)\b/u.test(text)) {
        offenders.push(path.relative(EXO_ROOT, file));
      }
    }
    expect(offenders).toEqual([]);
  });
});
