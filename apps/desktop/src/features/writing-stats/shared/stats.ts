/**
 * Writing record (0.2.14, #76): what was written, as small daily counters only. Pure (no DOM, no storage).
 * Never stores the text itself. Counting rules (D-STA-01): user-visible characters (grapheme clusters), line
 * breaks not counted; typed and deleted are counted separately (a replacement counts both); undo/redo, MAGINALIA's
 * own insertions and document loads are not counted (the editor reports only a person's edits).
 */
export const WRITING_STATS_VERSION = 1;
const DAY = /^\d{4}-\d{2}-\d{2}$/u;
const MAX_DAYS = 20_000;

export interface DayCounts {
  readonly typed: number;
  readonly deleted: number;
  readonly created: number;
  readonly exported: number;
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

function add(stats: WritingStats, day: string, delta: Partial<DayCounts>): WritingStats {
  const current = stats.days[day] ?? ZERO;
  const next: DayCounts = Object.freeze({
    typed: current.typed + (delta.typed ?? 0),
    deleted: current.deleted + (delta.deleted ?? 0),
    created: current.created + (delta.created ?? 0),
    exported: current.exported + (delta.exported ?? 0)
  });
  return Object.freeze({ version: 1, days: Object.freeze({ ...stats.days, [day]: next }), since: stats.since ?? day });
}

export function recordEdit(stats: WritingStats, day: string, edit: { readonly inserted: string; readonly deleted: string }): WritingStats {
  const typed = countCharacters(edit.inserted);
  const deleted = countCharacters(edit.deleted);
  return typed === 0 && deleted === 0 ? stats : add(stats, day, { typed, deleted });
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
    out[day] = Object.freeze({ typed, deleted, created, exported });
  }
  const since = (raw as { since?: unknown }).since;
  return Object.freeze({ version: 1, days: Object.freeze(out), since: typeof since === "string" && DAY.test(since) ? since : null });
}

export function serializeWritingStats(stats: WritingStats): string {
  return JSON.stringify({ version: stats.version, since: stats.since, days: stats.days });
}

export interface Summary extends DayCounts { readonly activeDays: number }

/** Totals over the local days from `from` to `to` inclusive (YYYY-MM-DD strings compare in order). */
export function summarize(stats: WritingStats, from: string | null, to: string | null): Summary {
  let typed = 0; let deleted = 0; let created = 0; let exported = 0; let activeDays = 0;
  for (const [day, value] of Object.entries(stats.days)) {
    if ((from !== null && day < from) || (to !== null && day > to)) continue;
    typed += value.typed; deleted += value.deleted; created += value.created; exported += value.exported;
    if (value.typed + value.deleted + value.created + value.exported > 0) activeDays += 1;
  }
  return { typed, deleted, created, exported, activeDays };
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

export interface Milestone { readonly id: string; readonly title: string; readonly rule: string; readonly reached: (total: Summary, longestStreak: number) => boolean }

export const MILESTONES: readonly Milestone[] = Object.freeze([
  { id: "typed-1000", title: "はじめの千字", rule: "記録を始めてから 1,000 字書いた", reached: (total) => total.typed >= 1_000 },
  { id: "typed-10000", title: "一万字の書き手", rule: "累計 10,000 字書いた", reached: (total) => total.typed >= 10_000 },
  { id: "typed-100000", title: "十万字の書き手", rule: "累計 100,000 字書いた", reached: (total) => total.typed >= 100_000 },
  { id: "typed-400000", title: "四十万字（原稿用紙千枚）", rule: "累計 400,000 字書いた", reached: (total) => total.typed >= 400_000 },
  { id: "created-10", title: "十の原稿", rule: "Markdown を 10 個作った", reached: (total) => total.created >= 10 },
  { id: "created-100", title: "百の原稿", rule: "Markdown を 100 個作った", reached: (total) => total.created >= 100 },
  { id: "exported-1", title: "はじめての書き出し", rule: "はじめて書き出した", reached: (total) => total.exported >= 1 },
  { id: "exported-50", title: "書き出し五十回", rule: "50 回書き出した", reached: (total) => total.exported >= 50 },
  { id: "streak-7", title: "七日つづけて", rule: "7 日続けて書いた", reached: (_total, longest) => longest >= 7 },
  { id: "streak-30", title: "ひと月つづけて", rule: "30 日続けて書いた", reached: (_total, longest) => longest >= 30 }
]);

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
