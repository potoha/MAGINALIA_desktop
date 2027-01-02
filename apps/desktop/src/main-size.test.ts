import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// Line limits for the two entry points (specs/003-main-ts-modularization, FR-009).
// Lower a limit when a stage shortens the file. Never raise it.
const LIMITS = [
  { file: "main.ts", limit: 2392, home: "features/ or app-shell/" },
  { file: "renderer/main.ts", limit: 6725, home: "features/ or renderer/shell/" }
] as const;

describe("main.ts size limits", () => {
  it.each(LIMITS)("keeps $file within $limit lines", ({ file, limit, home }) => {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    const lines = source.split("\n").length - (source.endsWith("\n") ? 1 : 0);
    expect(lines, `${file} has ${lines} lines (limit ${limit}). Write new code in ${home}, not in main.ts.`)
      .toBeLessThanOrEqual(limit);
  });
});
