import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(process.cwd(), "../../exo/classic/src");
const IMPORT_RE = /(?:\bfrom\s*|\bimport\s*\(?\s*|\brequire\s*\(\s*)["']([^"']+)["']/g;

describe("exo/classic boundary", () => {
  it("does not import from apps/", () => {
    const files = readdirSync(SRC).filter((f) => f.endsWith(".ts") && f !== "boundary.test.ts");
    expect(files.length).toBeGreaterThan(0);
    const offenders: string[] = [];
    for (const file of files) {
      const text = readFileSync(path.join(SRC, file), "utf8");
      for (const match of text.matchAll(IMPORT_RE)) {
        const spec = match[1]!.replace(/\\/g, "/");
        if (/(^|\/)apps(\/|$)/.test(spec)) offenders.push(`${file}: ${spec}`);
      }
    }
    expect(offenders).toEqual([]);
  });
});
