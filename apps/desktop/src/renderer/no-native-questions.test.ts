import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const repo = path.resolve(import.meta.dirname, "../../../..");
const roots = ["apps/desktop/src/renderer", "apps/desktop/src/features", "exo", "packages"];

function sources(folder: string): string[] {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(folder, entry.name);
    if (entry.isDirectory()) return entry.name === "node_modules" || entry.name === "dist" ? [] : sources(file);
    return /\.ts$/u.test(entry.name) && !/\.test\.ts$/u.test(entry.name) ? [file] : [];
  });
}

describe("questions in the page", () => {
  // On Windows, text fields take no keys after a native box closes until another window has had the focus
  // (electron/electron#41603). Ask with `askYesNo` / `openNameDialog` instead.
  it("never uses the browser's own confirm, alert or prompt", () => {
    const native = /(?:\bwindow|\bglobalThis|\?\? window\))\.(?:confirm|alert|prompt)\s*\(/u;
    const found = roots.flatMap((root) => sources(path.join(repo, root)))
      .filter((file) => native.test(readFileSync(file, "utf8")))
      .map((file) => path.relative(repo, file));
    expect(found).toEqual([]);
  });
});
