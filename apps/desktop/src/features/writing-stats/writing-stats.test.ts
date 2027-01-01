import { describe, expect, it } from "vitest";
import { WRITING_STATS_COMMANDS } from "./manifest";
import { createWritingStatsStore, WRITING_STATS_KEY, type StorageLike } from "./renderer/stats-store";
import { axisTop } from "./renderer/stats-dialog";
import { ACHIEVEMENTS, displayedTitle, evaluateAchievements, reachedIds, recordPanelRows } from "./shared/achievements";
import {
  addDays, buckets, busiestHour, byHand, countCharacters, EMPTY_WRITING_STATS, heatLevel, hourTotals, localDay, longestStreak,
  parseWritingStats, recordCreated, recordEdit, recordExported, serializeWritingStats, streak, summarize, type WritingStats
} from "./shared/stats";

function memory(): StorageLike & { data: Map<string, string> } {
  const data = new Map<string, string>();
  return { data, getItem: (key) => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value); }, removeItem: (key) => { data.delete(key); } };
}

// STA-01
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

// STA-02, STA-04
describe("summaries, calendar and titles (STA-02, STA-04)", () => {
  const stats = [
    ["2026-12-01", 500], ["2026-12-02", 1500], ["2026-12-03", 100], ["2026-12-05", 3500], ["2026-12-06", 10], ["2026-12-07", 20]
  ].reduce((current, [day, typed]) => recordEdit(current, day as string, { inserted: "あ".repeat(typed as number), deleted: "" }), EMPTY_WRITING_STATS);
  const withEvents = recordExported(recordCreated(stats, "2026-12-07"), "2026-12-07");
  it("sums a period by local day", () => {
    expect(summarize(withEvents, "2026-12-05", "2026-12-07")).toEqual({ typed: 3530, deleted: 0, created: 1, exported: 1, pasted: 0, pastedBytes: 0, activeDays: 3 });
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
  // STA-07
  it("keeps pasted text apart, with its UTF-8 size, and counts hours for typing only", () => {
    let current = recordEdit(EMPTY_WRITING_STATS, "2026-12-07", { inserted: "新聞", deleted: "" }, 9);
    current = recordEdit(current, "2026-12-07", { inserted: "a", deleted: "" }, 21);
    current = recordEdit(current, "2026-12-07", { inserted: "雑誌\nab", deleted: "新", pasted: true }, 9);
    const day = current.days["2026-12-07"]!;
    expect(day).toEqual({ typed: 7, deleted: 1, created: 0, exported: 0, pasted: 4, pastedBytes: 9, hours: { "9": 2, "21": 1 } });
    expect(byHand(day)).toBe(3);
    expect(hourTotals(current, null, null)[9]).toBe(2);
    expect(busiestHour(hourTotals(current, null, null))).toBe(9);
    expect(busiestHour(hourTotals(EMPTY_WRITING_STATS, null, null))).toBeNull();
    expect(parseWritingStats(serializeWritingStats(current))).toEqual(current);
    // Created / exported later keep the optional counters.
    expect(recordExported(current, "2026-12-07").days["2026-12-07"]).toEqual({ ...day, exported: 1 });
  });
  // STA-06
  it("draws one bar per day, per month, or per year", () => {
    expect(buckets(withEvents, "7", "2026-12-07").map((bucket) => bucket.typed)).toEqual([500, 1500, 100, 0, 3500, 10, 20]);
    expect(buckets(withEvents, "30", "2026-12-07")).toHaveLength(30);
    expect(buckets(EMPTY_WRITING_STATS, "all", "2026-12-07")).toEqual([]);
    const older = recordEdit(withEvents, "2026-10-31", { inserted: "ab", deleted: "" });
    expect(buckets(older, "all", "2026-12-07").map((bucket) => [bucket.key, bucket.typed])).toEqual([["2026-10", 2], ["2026-11", 0], ["2026-12", 5630]]);
    const oldest = recordEdit(withEvents, "2022-01-01", { inserted: "ab", deleted: "" });
    expect(buckets(oldest, "all", "2026-12-07").map((bucket) => bucket.key)).toEqual(["2022", "2023", "2024", "2025", "2026"]);
    expect([0, 11, 201, 3500, 5000, 5001].map(axisTop)).toEqual([10, 20, 400, 4000, 5000, 10000]);
  });
});

// STA-03, STA-08, STA-10
describe("titles", () => {
  const day = (typed: number, extra: Partial<WritingStats["days"][string]> = {}) => ({ typed, deleted: 0, created: 0, exported: 0, ...extra });
  const of = (days: WritingStats["days"]): WritingStats => ({ version: 1, days, since: Object.keys(days).sort()[0] ?? null });
  const on = (stats: WritingStats, id: string) => evaluateAchievements(stats).find((state) => state.achievement.id === id)?.reachedOn;

  it("have unique ids and names, a stated rule, and keep the ten titles of 0.2.14", () => {
    expect(new Set(ACHIEVEMENTS.map((entry) => entry.id)).size).toBe(ACHIEVEMENTS.length);
    expect(new Set(ACHIEVEMENTS.map((entry) => entry.title)).size).toBe(ACHIEVEMENTS.length);
    expect(ACHIEVEMENTS.every((entry) => entry.rule !== "" && [1, 2].includes(entry.seal.length) && entry.target > 0)).toBe(true);
    const ids = new Set(ACHIEVEMENTS.map((entry) => entry.id));
    for (const id of ["typed-1000", "typed-10000", "typed-100000", "typed-400000", "created-10", "created-100", "exported-1", "exported-50", "streak-7", "streak-30"]) expect(ids.has(id), id).toBe(true);
  });
  it("give the day the total crossed the threshold, whatever the order of the keys", () => {
    const stats = of({ "2026-12-03": day(400), "2026-12-01": day(500), "2026-12-02": day(500, { exported: 1 }) });
    expect(on(stats, "typed-1000")).toBe("2026-12-02");
    expect(on(stats, "exported-1")).toBe("2026-12-02");
    expect(on(stats, "typed-10000")).toBeNull();
    expect(reachedIds(EMPTY_WRITING_STATS).size).toBe(0);
  });
  it("count a run of days and coming back after a gap", () => {
    expect(on(of({ "2026-02-27": day(1), "2026-02-28": day(1), "2026-03-01": day(1), "2026-03-02": day(1) }), "streak-4")).toBe("2026-03-02");
    expect(on(of({ "2026-03-01": day(1), "2026-03-15": day(1) }), "hidden-return")).toBeNull();
    expect(on(of({ "2026-03-01": day(1), "2026-03-16": day(1) }), "hidden-return")).toBe("2026-03-16");
    // An export alone is not a day of writing.
    expect(on(of({ "2026-03-01": day(1), "2026-03-10": day(0, { exported: 1 }), "2026-03-16": day(1) }), "hidden-return")).toBe("2026-03-16");
  });
  it("do not give a day's title for pasted text", () => {
    expect(on(of({ "2026-12-01": day(2_500, { pasted: 600 }) }), "day-2000")).toBeNull();
    expect(on(of({ "2026-12-01": day(2_600, { pasted: 600 }) }), "day-2000")).toBe("2026-12-01");
  });
  it("follow hours, the new year and cutting days", () => {
    expect(on(of({ "2026-12-01": day(1_000, { hours: { "5": 400, "8": 600 } }) }), "hidden-morning")).toBe("2026-12-01");
    expect(on(of({ "2026-12-01": day(1_000, { hours: { "4": 400, "9": 600 } }) }), "hidden-morning")).toBeNull();
    expect(on(of({ "2026-12-01": day(1_000, { hours: { "21": 1_000 } }) }), "hidden-night")).toBe("2026-12-01");
    expect(on(of({ "2027-01-03": day(1) }), "hidden-new-year")).toBe("2027-01-03");
    expect(on(of({ "2027-01-04": day(1) }), "hidden-new-year")).toBeNull();
    expect(on(of({ "2026-12-01": day(100, { deleted: 500 }) }), "hidden-cutting")).toBe("2026-12-01");
    expect(on(of({ "2026-12-01": day(600, { deleted: 500 }) }), "hidden-cutting")).toBeNull();
  });
  it("display only a title that is reached, and fill the panel", () => {
    const stats = of({ "2026-12-01": day(1_200) });
    const states = evaluateAchievements(stats);
    expect(displayedTitle(states, "typed-1000")?.title).toBe("はじめの千字");
    expect(displayedTitle(states, "typed-10000")).toBeNull();
    expect(displayedTitle(states, null)).toBeNull();
    const rows = recordPanelRows(stats, { titles: true, showcase: "typed-1000" }, "2026-12-01");
    expect(rows[0]).toEqual({ label: "掲げている称号", value: "はじめの千字" });
    expect(rows.at(-1)).toEqual({ label: "得た称号", value: `1 / ${ACHIEVEMENTS.length}` });
    expect(recordPanelRows(stats, { titles: false, showcase: "typed-1000" }, "2026-12-01").some((row) => row.label.includes("称号"))).toBe(false);
  });
});

// STA-04, STA-05, STA-09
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
    store.setPrefs({ ...store.prefs(), enabled: false });
    store.update((stats) => recordCreated(stats, "2026-12-07"));
    expect(store.get()).toEqual(EMPTY_WRITING_STATS);
    store.setPrefs({ ...store.prefs(), enabled: true, titles: false });
    store.update((stats) => recordCreated(stats, "2026-12-07"));
    expect(store.get().days["2026-12-07"]?.created).toBe(1);
    store.clear();
    expect(store.get()).toEqual(EMPTY_WRITING_STATS);
    expect(storage.data.has(WRITING_STATS_KEY)).toBe(false);
    expect(createWritingStatsStore(storage).prefs()).toEqual({ enabled: true, titles: false, notices: true, showcase: null });
  });
  it("tells when counts are settled, once per batch", () => {
    const pending: (() => void)[] = [];
    const store = createWritingStatsStore(memory(), { schedule: (callback) => pending.push(callback) });
    let calls = 0;
    const stop = store.onSettled(() => { calls += 1; });
    store.update((stats) => recordCreated(stats, "2026-12-07"));
    store.update((stats) => recordCreated(stats, "2026-12-07"));
    expect(calls).toBe(0);
    pending[0]!();
    store.flush();
    expect(calls).toBe(1);
    stop();
    store.update((stats) => recordCreated(stats, "2026-12-07"));
    store.flush();
    expect(calls).toBe(1);
  });
  it("rejects malformed counters instead of guessing", () => {
    expect(parseWritingStats(JSON.stringify({ version: 1, days: { "2026-12-07": { typed: -1, deleted: 0, created: 0, exported: 0 } } }))).toBeNull();
    expect(parseWritingStats(JSON.stringify({ version: 2, days: {} }))).toBeNull();
    for (const extra of [{ pasted: -1 }, { pastedBytes: "1" }, { hours: { "24": 1 } }, { hours: [] }]) {
      expect(parseWritingStats(JSON.stringify({ version: 1, days: { "2026-12-07": { typed: 1, deleted: 0, created: 0, exported: 0, ...extra } } }))).toBeNull();
    }
    const ok = recordEdit(EMPTY_WRITING_STATS, "2026-12-07", { inserted: "a", deleted: "" });
    expect(parseWritingStats(serializeWritingStats(ok))).toEqual(ok);
  });
});

// STA-02, STA-03, STA-08
describe("manifest", () => {
  it("offers the commands in the palette", () => {
    expect(WRITING_STATS_COMMANDS.map((command) => command.id)).toEqual(["maginalia.writingStats.open", "maginalia.writingStats.openTitles", "maginalia.writingStats.toggle", "maginalia.writingStats.toggleTitles", "maginalia.writingStats.toggleNotices", "maginalia.writingStats.clear"]);
  });
});
