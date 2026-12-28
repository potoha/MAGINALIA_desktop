/**
 * Typesetting must not change with the exo (docs/design/exo-natural.md P2, 4.6): the export path (export-renderer,
 * export-preview, export-pdf, export-pdf.ts / export-docx.ts) and the CSS/HTML it loads never reference the CSS
 * variables an exo owns or bridges (--exo-, --dv-, --spectrum-, --mod-) or the live-preview variables (--preview-).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

const SINGLE_FILES = ["renderer/export-renderer.ts", "export-pdf.ts", "export-docx.ts"];
const DIRECTORIES = ["features/export-preview", "features/export-pdf"];
const FORBIDDEN = /--(?:exo|dv|spectrum|mod|preview)-/u;

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" ? [] : walk(full);
    return /\.(ts|css|html)$/u.test(entry.name) && !/\.test\.ts$/u.test(entry.name) ? [full] : [];
  });
}

function exportPathFiles(): string[] {
  const files = [
    ...SINGLE_FILES.map((relative) => path.join(SRC, relative)),
    ...DIRECTORIES.flatMap((relative) => walk(path.join(SRC, relative)))
  ];
  return [...new Set(files)];
}

/** Every "file:line: text" in `files` that references a forbidden variable. */
function findOffenders(entries: ReadonlyArray<{ name: string; text: string }>): string[] {
  return entries.flatMap(({ name, text }) =>
    text.split(/\r?\n/u).flatMap((line, index) => (FORBIDDEN.test(line) ? [`${name}:${index + 1}: ${line.trim()}`] : []))
  );
}

describe("export path does not read exo variables (P2)", () => {
  const files = exportPathFiles();

  it("scans a real set of files (not an empty sweep)", () => {
    expect(files.length).toBeGreaterThanOrEqual(SINGLE_FILES.length + 5);
    for (const single of SINGLE_FILES) expect(statSync(path.join(SRC, single)).isFile()).toBe(true);
    const names = files.map((file) => path.basename(file));
    expect(names).toContain("export-preview-frame.html");
    expect(names).toContain("build-preview.ts");
    expect(names).toContain("export-html.ts");
  });

  it("has no --exo- / --dv- / --spectrum- / --mod- / --preview- in the sources, CSS and HTML it loads", () => {
    const offenders = findOffenders(files.map((file) => ({ name: path.relative(SRC, file).replace(/\\/g, "/"), text: readFileSync(file, "utf8") })));
    expect(offenders).toEqual([]);
  });

  it("the detector reacts to each forbidden prefix", () => {
    for (const prefix of ["--exo-", "--dv-", "--spectrum-", "--mod-", "--preview-"]) {
      const fake = `a { color: var(${prefix}ink, #000); }`;
      expect(findOffenders([{ name: "fake.css", text: fake }]).length).toBe(1);
    }
    expect(findOffenders([{ name: "clean.css", text: "a { color: var(--color-ink-primary); }" }])).toEqual([]);
  });
});
