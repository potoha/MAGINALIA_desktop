import { describe, expect, it } from "vitest";
import { WRITING_STATS_COMMANDS } from "./manifest";
import { createWritingStatsStore, WRITING_STATS_KEY, type StorageLike } from "./renderer/stats-store";
import {
  addDays, countCharacters, EMPTY_WRITING_STATS, heatLevel, localDay, longestStreak, MILESTONES, parseWritingStats,
  recordCreated, recordEdit, recordExported, serializeWritingStats, streak, summarize
} from "./shared/stats";

function memory(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (key) => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value); }, removeItem: (key) => { data.delete(key); } };
}

describe("counting (STA-01)", () => {
  it("counts user-visible characters, not code units, and ignores line breaks", () => {
    expect(countCharacters("明治の新聞")).toBe(5);
    expect(countCharacters("👨‍👩‍👧")).toBe(1);
    expect(countCharacters("が")).toBe(1);
    expect(countCharacters("が")).toBe(1);
    expect(countCharacters("一行\n二行\r\n")).toBe(4);
    expect(countCharacters("")).toBe(0);
  });
  it("records typed and deleted separately; a replacement counts both", () => {
    let stats = recordEdit(EMPTY_WRITING_STATS, "2026-12-07", { inserted: "新聞", deleted: "" });
    stats = recordEdit(stats, "2026-12-07", { inserted: "雑誌", deleted: "新聞" });
    stats = recordEdit(stats, "2026-12-07", { inserted: "\n", deleted: "" });
    expect(stats.days["2026-12-07"]).toEqual({ typed: 4, deleted: 2, created: 0, exported: 0 });
    expect(stats.since).toBe("2026-12-07");
  });
});

describe("summaries, calendar and titles (STA-02, STA-04)", () => {
  const stats = [
    ["2026-12-01", 500], ["2026-12-02", 1500], ["2026-12-03", 100], ["2026-12-05", 3500], ["2026-12-06", 10], ["2026-12-07", 20]
  ].reduce((current, [day, typed]) => recordEdit(current, day as string, { inserted: "あ".repeat(typed as number), deleted: "" }), EMPTY_WRITING_STATS);
  const withEvents = recordExported(recordCreated(stats, "2026-12-07"), "2026-12-07");
  it("sums a period by local day", () => {
    expect(summarize(withEvents, "2026-12-05", "2026-12-07")).toEqual({ typed: 3530, deleted: 0, created: 1, exported: 1, activeDays: 3 });
    expect(summarize(withEvents, null, null).typed).toBe(5630);
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(localDay(new Date(2026, 11, 7, 23, 59))).toBe("2026-12-07");
  });
  it("streaks and fixed heat levels", () => {
    expect(streak(withEvents, "2026-12-07")).toBe(3);
    expect(streak(withEvents, "2026-12-08")).toBe(3);
    expect(longestStreak(withEvents)).toBe(3);
    expect([0, 1, 399, 400, 1199, 1200, 2999, 3000].map(heatLevel)).toEqual([0, 1, 1, 2, 2, 3, 3, 4]);
  });
  it("titles are reached by their stated rule", () => {
    const total = summarize(withEvents, null, null);
    const reached = MILESTONES.filter((milestone) => milestone.reached(total, longestStreak(withEvents))).map((milestone) => milestone.id);
    expect(reached).toEqual(["typed-1000", "exported-1"]);
  });
});

describe("storage (STA-03, STA-05)", () => {
  it("round-trips, batches writes, and sets a broken record aside", () => {
    const storage = memory();
    const pending: (() => void)[] = [];
    const store = createWritingStatsStore(storage, { schedule: (callback) => pending.push(callback) });
    store.update((stats) => recordEdit(stats, "2026-12-07", { inserted: "abc", deleted: "" }));
    store.update((stats) => recordEdit(stats, "2026-12-07", { inserted: "d", deleted: "" }));
    expect(pending).toHaveLength(1);
    expect(storage.data.has(WRITING_STATS_KEY)).toBe(false);
    pending[0]!();
    expect(parseWritingStats(storage.data.get(WRITING_STATS_KEY)!)?.days["2026-12-07"]?.typed).toBe(4);
    storage.data.set(WRITING_STATS_KEY, "{ broken");
    const reloaded = createWritingStatsStore(storage, { now: () => new Date("2026-12-07T00:00:00Z") });
    expect(reloaded.recovered).toBe(true);
    expect(reloaded.get()).toEqual(EMPTY_WRITING_STATS);
    expect([...storage.data.keys()].some((key) => key.startsWith(`${WRITING_STATS_KEY}.corrupt-`))).toBe(true);
  });
  it("records nothing while off, and clearing removes only the record", () => {
    const storage = memory();
    const store = createWritingStatsStore(storage, { schedule: (callback) => callback() });
    store.setPrefs({ enabled: false, titles: true });
    store.update((stats) => recordCreated(stats, "2026-12-07"));
    expect(store.get()).toEqual(EMPTY_WRITING_STATS);
    store.setPrefs({ enabled: true, titles: false });
    store.update((stats) => recordCreated(stats, "2026-12-07"));
    expect(store.get().days["2026-12-07"]?.created).toBe(1);
    store.clear();
    expect(store.get()).toEqual(EMPTY_WRITING_STATS);
    expect(storage.data.has(WRITING_STATS_KEY)).toBe(false);
    expect(createWritingStatsStore(storage).prefs()).toEqual({ enabled: true, titles: false });
  });
  it("rejects malformed counters instead of guessing", () => {
    expect(parseWritingStats(JSON.stringify({ version: 1, days: { "2026-12-07": { typed: -1, deleted: 0, created: 0, exported: 0 } } }))).toBeNull();
    expect(parseWritingStats(JSON.stringify({ version: 2, days: {} }))).toBeNull();
    const ok = recordEdit(EMPTY_WRITING_STATS, "2026-12-07", { inserted: "a", deleted: "" });
    expect(parseWritingStats(serializeWritingStats(ok))).toEqual(ok);
  });
});

describe("manifest", () => {
  it("offers the commands in the palette", () => {
    expect(WRITING_STATS_COMMANDS.map((command) => command.id)).toEqual(["maginalia.writingStats.open", "maginalia.writingStats.toggle", "maginalia.writingStats.toggleTitles", "maginalia.writingStats.clear"]);
  });
});
