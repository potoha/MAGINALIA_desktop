/**
 * Writing record (0.2.14, #76): what was written, as small daily counters only. Pure (no DOM, no storage).
 * Never stores the text itself. Counting rules (D-STA-01): user-visible characters (grapheme clusters), line
 * breaks not counted; typed and deleted are counted separately (a replacement counts both); undo/redo, MAGINALIA's
 * own insertions and document loads are not counted (the editor reports only a person's edits).
 * Pasted text is part of `typed` and also kept apart (characters and UTF-8 bytes), so "typed by hand" can be shown.
 * The optional counters were added after 0.2.14; the version stays 1 because an older app simply ignores them.
 */
export const WRITING_STATS_VERSION = 1;
const DAY = /^\d{4}-\d{2}-\d{2}$/u;
const MAX_DAYS = 20_000;

export interface DayCounts {
  readonly typed: number;
  readonly deleted: number;
  readonly created: number;
  readonly exported: number;
  /** Characters that came in by pasting or dropping (already inside `typed`). Absent when zero or not measured. */
  readonly pasted?: number;
  /** UTF-8 size of the pasted text. */
  readonly pastedBytes?: number;
  /** Local hour ("0".."23") -> characters typed by hand in that hour. */
  readonly hours?: Readonly<Record<string, number>>;
}

export interface WritingStats {
  readonly version: typeof WRITING_STATS_VERSION;
  /** Local date (YYYY-MM-DD) → counters. */
  readonly days: Readonly<Record<string, DayCounts>>;
  /** When recording started (local date), for 「記録を始めてから」. */
  readonly since: string | null;
}

export const EMPTY_WRITING_STATS: WritingStats = Object.freeze({ version: 1, days: Object.freeze({}), since: null });
const ZERO: DayCounts = Object.freeze({ typed: 0, deleted: 0, created: 0, exported: 0 });

let segmenter: Intl.Segmenter | null | undefined;
/** User-visible characters, line breaks excluded. */
export function countCharacters(text: string): number {
  const body = text.replace(/\r\n|\r|\n/gu, "");
  if (body.length === 0) return 0;
  if (segmenter === undefined) segmenter = typeof Intl.Segmenter === "function" ? new Intl.Segmenter("ja", { granularity: "grapheme" }) : null;
  if (segmenter === null) return Array.from(body).length;
  let count = 0;
  for (const _ of segmenter.segment(body)) count += 1;
  return count;
}

export function localDay(date: Date): string {
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function addHours(left: DayCounts["hours"], right: DayCounts["hours"]): DayCounts["hours"] {
  if (left === undefined || right === undefined) return left ?? right;
  const out: Record<string, number> = { ...left };
  for (const [hour, value] of Object.entries(right)) out[hour] = (out[hour] ?? 0) + value;
  return Object.freeze(out);
}

function add(stats: WritingStats, day: string, delta: Partial<DayCounts>): WritingStats {
  const current = stats.days[day] ?? ZERO;
  const pasted = (current.pasted ?? 0) + (delta.pasted ?? 0);
  const pastedBytes = (current.pastedBytes ?? 0) + (delta.pastedBytes ?? 0);
  const hours = addHours(current.hours, delta.hours);
  const next: DayCounts = Object.freeze({
    typed: current.typed + (delta.typed ?? 0),
    deleted: current.deleted + (delta.deleted ?? 0),
    created: current.created + (delta.created ?? 0),
    exported: current.exported + (delta.exported ?? 0),
    ...(pasted > 0 ? { pasted } : {}),
    ...(pastedBytes > 0 ? { pastedBytes } : {}),
    ...(hours !== undefined ? { hours } : {})
  });
  return Object.freeze({ version: 1, days: Object.freeze({ ...stats.days, [day]: next }), since: stats.since ?? day });
}

export interface RecordedEdit {
  readonly inserted: string;
  readonly deleted: string;
  /** The inserted text was pasted or dropped, not typed. */
  readonly pasted?: boolean;
}

export function recordEdit(stats: WritingStats, day: string, edit: RecordedEdit, hour?: number): WritingStats {
  const typed = countCharacters(edit.inserted);
  const deleted = countCharacters(edit.deleted);
  if (typed === 0 && deleted === 0) return stats;
  if (edit.pasted === true) {
    return add(stats, day, { typed, deleted, pasted: typed, pastedBytes: typed === 0 ? 0 : new TextEncoder().encode(edit.inserted).length });
  }
  return add(stats, day, { typed, deleted, ...(hour !== undefined && typed > 0 ? { hours: { [String(hour)]: typed } } : {}) });
}

/** Characters typed by hand: everything written minus what was pasted. */
export function byHand(counts: { readonly typed: number; readonly pasted?: number }): number {
  return Math.max(0, counts.typed - (counts.pasted ?? 0));
}

export function recordCreated(stats: WritingStats, day: string): WritingStats {
  return add(stats, day, { created: 1 });
}

export function recordExported(stats: WritingStats, day: string): WritingStats {
  return add(stats, day, { exported: 1 });
}

function count(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null;
}

function parseHours(value: unknown): Readonly<Record<string, number>> | null {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return null;
  const out: Record<string, number> = {};
  for (const [hour, raw] of Object.entries(value)) {
    const typed = count(raw);
    if (typed === null || !/^(?:1?\d|2[0-3])$/u.test(hour)) return null;
    out[hour] = typed;
  }
  return Object.freeze(out);
}

/** Validated stats; anything unreadable is null (the caller keeps the broken copy aside and starts empty). */
export function parseWritingStats(text: string): WritingStats | null {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return null; }
  if (typeof raw !== "object" || raw === null || (raw as { version?: unknown }).version !== 1) return null;
  const days = (raw as { days?: unknown }).days;
  if (typeof days !== "object" || days === null || Array.isArray(days)) return null;
  const out: Record<string, DayCounts> = {};
  for (const [day, value] of Object.entries(days).slice(0, MAX_DAYS)) {
    if (!DAY.test(day) || typeof value !== "object" || value === null) return null;
    const entry = value as Record<string, unknown>;
    const typed = count(entry.typed); const deleted = count(entry.deleted); const created = count(entry.created); const exported = count(entry.exported);
    if (typed === null || deleted === null || created === null || exported === null) return null;
    const pasted = entry.pasted === undefined ? undefined : count(entry.pasted);
    const pastedBytes = entry.pastedBytes === undefined ? undefined : count(entry.pastedBytes);
    const hours = entry.hours === undefined ? undefined : parseHours(entry.hours);
    if (pasted === null || pastedBytes === null || hours === null) return null;
    out[day] = Object.freeze({
      typed, deleted, created, exported,
      ...(pasted === undefined ? {} : { pasted }),
      ...(pastedBytes === undefined ? {} : { pastedBytes }),
      ...(hours === undefined ? {} : { hours })
    });
  }
  const since = (raw as { since?: unknown }).since;
  return Object.freeze({ version: 1, days: Object.freeze(out), since: typeof since === "string" && DAY.test(since) ? since : null });
}

export function serializeWritingStats(stats: WritingStats): string {
  return JSON.stringify({ version: stats.version, since: stats.since, days: stats.days });
}

export interface Summary {
  readonly typed: number;
  readonly deleted: number;
  readonly created: number;
  readonly exported: number;
  readonly pasted: number;
  readonly pastedBytes: number;
  readonly activeDays: number;
}

/** Totals over the local days from `from` to `to` inclusive (YYYY-MM-DD strings compare in order). */
export function summarize(stats: WritingStats, from: string | null, to: string | null): Summary {
  let typed = 0; let deleted = 0; let created = 0; let exported = 0; let pasted = 0; let pastedBytes = 0; let activeDays = 0;
  for (const [day, value] of Object.entries(stats.days)) {
    if ((from !== null && day < from) || (to !== null && day > to)) continue;
    typed += value.typed; deleted += value.deleted; created += value.created; exported += value.exported;
    pasted += value.pasted ?? 0; pastedBytes += value.pastedBytes ?? 0;
    if (value.typed + value.deleted + value.created + value.exported > 0) activeDays += 1;
  }
  return { typed, deleted, created, exported, pasted, pastedBytes, activeDays };
}

export function addDays(day: string, delta: number): string {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return localDay(new Date(year, month - 1, date + delta));
}

/** Consecutive days with typing, ending today or yesterday (a missed today does not break it yet). */
export function streak(stats: WritingStats, today: string): number {
  let day = (stats.days[today]?.typed ?? 0) > 0 ? today : addDays(today, -1);
  let run = 0;
  while ((stats.days[day]?.typed ?? 0) > 0) { run += 1; day = addDays(day, -1); }
  return run;
}

/** Heat level 0..4 of a day by characters typed (fixed thresholds, so a level means the same every day). */
export function heatLevel(typed: number): 0 | 1 | 2 | 3 | 4 {
  if (typed <= 0) return 0;
  if (typed < 400) return 1;
  if (typed < 1200) return 2;
  if (typed < 3000) return 3;
  return 4;
}

export function longestStreak(stats: WritingStats): number {
  const days = Object.keys(stats.days).filter((day) => (stats.days[day]?.typed ?? 0) > 0).sort();
  let best = 0; let run = 0; let previous: string | null = null;
  for (const day of days) {
    run = previous !== null && addDays(previous, 1) === day ? run + 1 : 1;
    best = Math.max(best, run);
    previous = day;
  }
  return best;
}

/** Characters typed by hand in each local hour (24 entries) over a period. */
export function hourTotals(stats: WritingStats, from: string | null, to: string | null): readonly number[] {
  const totals = new Array<number>(24).fill(0);
  for (const [day, value] of Object.entries(stats.days)) {
    if ((from !== null && day < from) || (to !== null && day > to)) continue;
    for (const [hour, typed] of Object.entries(value.hours ?? {})) totals[Number(hour)]! += typed;
  }
  return totals;
}

/** The hour with the most characters typed by hand, or null when nothing was measured. */
export function busiestHour(totals: readonly number[]): number | null {
  const best = Math.max(...totals);
  return best > 0 ? totals.indexOf(best) : null;
}

export type StatsRange = "7" | "30" | "all";

export function rangeStart(range: StatsRange, today: string): string | null {
  return range === "all" ? null : addDays(today, 1 - Number(range));
}

export interface Bucket { readonly key: string; readonly label: string; readonly typed: number }

const MAX_MONTHS = 36;

/** Bars of the chart: one per day for 7 / 30 days; one per month (per year when longer than 3 years) for everything. */
export function buckets(stats: WritingStats, range: StatsRange, today: string): readonly Bucket[] {
  const start = rangeStart(range, today);
  if (start !== null) {
    const out: Bucket[] = [];
    for (let day = start; day <= today; day = addDays(day, 1)) {
      const [, month, date] = day.split("-").map(Number) as [number, number, number];
      out.push({ key: day, label: `${month}/${date}`, typed: stats.days[day]?.typed ?? 0 });
    }
    return out;
  }
  const first = Object.keys(stats.days).sort()[0];
  if (first === undefined) return [];
  const last = Object.keys(stats.days).reduce((left, right) => (left > right ? left : right), today);
  const [firstYear, firstMonth] = first.split("-").map(Number) as [number, number];
  const [lastYear, lastMonth] = last.split("-").map(Number) as [number, number];
  const months = (lastYear - firstYear) * 12 + lastMonth - firstMonth + 1;
  const byYear = months > MAX_MONTHS;
  const totals = new Map<string, number>();
  if (byYear) for (let year = firstYear; year <= lastYear; year += 1) totals.set(String(year), 0);
  else for (let index = 0; index < months; index += 1) {
    const month = firstMonth - 1 + index;
    totals.set(`${firstYear + Math.floor(month / 12)}-${String((month % 12) + 1).padStart(2, "0")}`, 0);
  }
  for (const [day, value] of Object.entries(stats.days)) {
    const key = day.slice(0, byYear ? 4 : 7);
    totals.set(key, (totals.get(key) ?? 0) + value.typed);
  }
  return [...totals].map(([key, typed]) => ({ key, label: byYear ? `${key}年` : `${key.slice(0, 4)}/${Number(key.slice(5))}`, typed }));
}
