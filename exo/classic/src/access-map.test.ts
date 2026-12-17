import { describe, expect, it } from "vitest";
import path from "node:path";
import { buildAccessMap, checkAccessMap, STATE_UNREACHABLE } from "../scripts/build-access-map.mjs";

// The script only reads apps/desktop/src as text. From apps/desktop (the vitest cwd) the repo root is two levels up.
const REPO_ROOT = path.resolve(process.cwd(), "../..");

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

  it("keeps docs/design/exo-access-map.md up to date (regenerate with build-access-map.mjs)", () => {
    expect(checkAccessMap(REPO_ROOT).upToDate).toBe(true);
  });
});
