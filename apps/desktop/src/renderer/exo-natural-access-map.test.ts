// 仕様: WBN-04
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { NAMED_COMMANDS } from "../../../../packages/toolkit/src/words";
import { buildAccessMap, checkAccessMap } from "../../../../exo/natural/scripts/build-access-map.mjs";

// Here and not beside the script: natural's own tests may not reach outside exo/natural, and the map reads core.
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");

describe("natural access map", () => {
  it("leaves no function out of reach of the mouse", () => {
    const map = buildAccessMap(REPO_ROOT);
    expect(map.rows.length).toBeGreaterThan(150);
    expect(map.rows.some((row) => row.id === "maginalia.document.save")).toBe(true);
    expect(map.unreachable).toEqual([]);
  });

  it("DHI-03: reaches the earlier states from the ファイル menu and the 保存した版 panel", () => {
    const row = buildAccessMap(REPO_ROOT).rows.find((entry) => entry.id === "maginalia.documentHistory.open")!;
    expect(row.menu).toBe("ファイル");
    expect(row.ways.map((way) => way.where).join(" ")).toContain("保存した版");
  });

  it("has no button for a command that nothing registers", () => {
    expect(buildAccessMap(REPO_ROOT).undeclared).toEqual([]);
  });

  it("names every function in Japanese (add the missing ones to packages/toolkit/src/words.ts)", () => {
    // "—": a title made in a loop, which the scan cannot read (新しいメモ and its like).
    const rows = buildAccessMap(REPO_ROOT).rows.filter((row) => row.title !== "—");
    expect(rows.filter((row) => !/[ぁ-んァ-ヶ一-龠]/u.test(row.title)).map((row) => `${row.id}: ${row.title}`)).toEqual([]);
  });

  it("names no command that is gone", () => {
    const map = buildAccessMap(REPO_ROOT);
    const known = new Set(map.rows.map((row) => row.id));
    const made = [/^maginalia\.workdesk\.new(Memo|Draft|Other)$/u, /^maginalia\.editor\.setHeading[1-6]$/u];
    expect(NAMED_COMMANDS.filter((id) => !known.has(id) && !made.some((pattern) => pattern.test(id)))).toEqual([]);
  });

  it("needs three clicks at most", () => {
    expect(buildAccessMap(REPO_ROOT).rows.filter((row) => row.menuClicks > 3)).toEqual([]);
  });

  it("keeps docs/design/exo-natural-access-map.md up to date (regenerate with exo/natural/scripts/build-access-map.mjs)", () => {
    expect(checkAccessMap(REPO_ROOT).upToDate).toBe(true);
  });
});
