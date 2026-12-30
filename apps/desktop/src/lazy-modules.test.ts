import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { describe, expect, it } from "vitest";

describe("memory use", () => {
  it("leaves Git and image processing out of the modules loaded at startup", async () => {
    const eager = /^import\s+(?!type\b)[^;]*?from\s+["'](?:isomorphic-git|sharp)["']/mu;
    const offenders: string[] = [];
    for (const entry of await readdir(__dirname, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !entry.name.endsWith(".ts") || entry.name.endsWith(".test.ts")) continue;
      const file = path.join(entry.parentPath, entry.name);
      if (eager.test(await readFile(file, "utf8"))) offenders.push(path.relative(__dirname, file));
    }
    expect(offenders).toEqual([]);
  });

  it("gives the small-heap flag to the PDF window only", async () => {
    const main = await readFile(path.join(__dirname, "main.ts"), "utf8");
    const start = main.indexOf("function createIsolatedPdfWindow()");
    const pdfWindow = main.slice(start, main.indexOf("\n}", start));
    expect(pdfWindow).toContain('additionalArguments: ["--js-flags=--optimize-for-size"]');
    expect(main.split("--optimize-for-size")).toHaveLength(2);
  });
});
