// 仕様: WBN-04
import { describe, expect, it } from "vitest";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildAccessMap, checkAccessMap, STATE_UNREACHABLE } from "../scripts/build-access-map.mjs";

// The script only reads apps/desktop/src as text. This file lives at <root>/exo/classic/src.
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

describe("exo/classic access map", () => {
  it("collects public command ids (guards against an empty scan)", () => {
    const map = buildAccessMap(REPO_ROOT);
    expect(map.counts.total).toBeGreaterThan(100);
    expect(map.rows.some((row) => row.id === "maginalia.document.save")).toBe(true);
    expect(map.rows.some((row) => row.id === "maginalia.exo.openFunctionIndex")).toBe(true);
  });

  it("leaves no unreachable function", () => {
    const map = buildAccessMap(REPO_ROOT);
    expect(map.rows.filter((row) => row.state === STATE_UNREACHABLE).map((row) => row.id)).toEqual([]);
    expect(map.counts.unreachable).toBe(0);
  });

  it("has no entrance-only ids whose registry declaration could not be detected (要確認 section is empty)", () => {
    const map = buildAccessMap(REPO_ROOT);
    expect(map.rows.filter((row) => row.undeclared).map((row) => row.id)).toEqual([]);
    expect(map.counts.undeclared).toBe(0);
  });

  it("keeps docs/design/exo-access-map.md up to date (regenerate with build-access-map.mjs)", () => {
    expect(checkAccessMap(REPO_ROOT).upToDate).toBe(true);
  });
});
