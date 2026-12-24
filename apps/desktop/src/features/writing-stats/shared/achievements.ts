/**
 * Titles (称号) of the writing record. Pure. Every title is a stated threshold on the daily counters, so both the
 * progress and the day it was reached are computed from the record itself: nothing extra is stored, and titles
 * already earned before this version get their real date. No title is about missing a day.
 */
import { addDays, byHand, EMPTY_WRITING_STATS, streak, summarize, type WritingStats } from "./stats";

export type AchievementTier = "bronze" | "silver" | "gold";
export const TIER_LABELS: Readonly<Record<AchievementTier, string>> = Object.freeze({ bronze: "銅", silver: "銀", gold: "金" });

/** Running values the thresholds are compared with. */
export interface AchievementProgress {
  typed: number;
  bestDay: number;
  deleted: number;
  longestStreak: number;
  writingDays: number;
  created: number;
  exported: number;
  morning: number;
  night: number;
  returns: number;
  newYear: number;
  cuttingDays: number;
}

export interface Achievement {
  readonly id: string;
  readonly title: string;
  readonly rule: string;
  /** One or two characters cut into the seal. */
  readonly seal: string;
  readonly tier: AchievementTier;
  readonly measure: keyof AchievementProgress;
  readonly target: number;
  readonly unit: string;
  /** Name and rule stay covered until reached, or until the person asks to see them. */
  readonly hidden?: true;
}

const RETURN_GAP_DAYS = 14;
const CUTTING_MINIMUM = 500;

export const ACHIEVEMENTS: readonly Achievement[] = Object.freeze<Achievement[]>([
  { id: "typed-1000", title: "はじめの千字", rule: "累計 1,000 字書いた", seal: "千", tier: "bronze", measure: "typed", target: 1_000, unit: "字" },
  { id: "typed-10000", title: "一万字の書き手", rule: "累計 10,000 字書いた", seal: "万", tier: "bronze", measure: "typed", target: 10_000, unit: "字" },
  { id: "typed-50000", title: "五万字の書き手", rule: "累計 50,000 字書いた", seal: "五万", tier: "silver", measure: "typed", target: 50_000, unit: "字" },
  { id: "typed-100000", title: "十万字の書き手", rule: "累計 100,000 字書いた", seal: "十万", tier: "silver", measure: "typed", target: 100_000, unit: "字" },
  { id: "typed-400000", title: "四十万字（原稿用紙千枚）", rule: "累計 400,000 字書いた", seal: "千枚", tier: "gold", measure: "typed", target: 400_000, unit: "字" },
  { id: "typed-1000000", title: "百万字の書き手", rule: "累計 1,000,000 字書いた", seal: "百万", tier: "gold", measure: "typed", target: 1_000_000, unit: "字" },
  { id: "day-2000", title: "原稿用紙五枚の日", rule: "1 日に 2,000 字書いた（貼り付けを除く）", seal: "五枚", tier: "bronze", measure: "bestDay", target: 2_000, unit: "字" },
  { id: "day-4000", title: "原稿用紙十枚の日", rule: "1 日に 4,000 字書いた（貼り付けを除く）", seal: "十枚", tier: "silver", measure: "bestDay", target: 4_000, unit: "字" },
  { id: "day-10000", title: "一万字の日", rule: "1 日に 10,000 字書いた（貼り付けを除く）", seal: "一日", tier: "gold", measure: "bestDay", target: 10_000, unit: "字" },
  { id: "deleted-1000", title: "推敲のはじまり", rule: "累計 1,000 字消した", seal: "推", tier: "bronze", measure: "deleted", target: 1_000, unit: "字" },
  { id: "deleted-10000", title: "推敲の人", rule: "累計 10,000 字消した", seal: "推敲", tier: "silver", measure: "deleted", target: 10_000, unit: "字" },
  { id: "deleted-100000", title: "彫琢の人", rule: "累計 100,000 字消した", seal: "彫琢", tier: "gold", measure: "deleted", target: 100_000, unit: "字" },
  { id: "streak-4", title: "三日坊主を越えて", rule: "4 日続けて書いた", seal: "四日", tier: "bronze", measure: "longestStreak", target: 4, unit: "日" },
  { id: "streak-7", title: "七日つづけて", rule: "7 日続けて書いた", seal: "七日", tier: "bronze", measure: "longestStreak", target: 7, unit: "日" },
  { id: "streak-30", title: "ひと月つづけて", rule: "30 日続けて書いた", seal: "一月", tier: "silver", measure: "longestStreak", target: 30, unit: "日" },
  { id: "streak-100", title: "百日つづけて", rule: "100 日続けて書いた", seal: "百日", tier: "gold", measure: "longestStreak", target: 100, unit: "日" },
  { id: "days-10", title: "机に向かった十日", rule: "書いた日が合わせて 10 日", seal: "机", tier: "bronze", measure: "writingDays", target: 10, unit: "日" },
  { id: "days-50", title: "机に向かった五十日", rule: "書いた日が合わせて 50 日", seal: "机辺", tier: "silver", measure: "writingDays", target: 50, unit: "日" },
  { id: "days-365", title: "一年ぶんの机", rule: "書いた日が合わせて 365 日", seal: "一年", tier: "gold", measure: "writingDays", target: 365, unit: "日" },
  { id: "created-1", title: "最初の原稿", rule: "Markdown を 1 個作った", seal: "初稿", tier: "bronze", measure: "created", target: 1, unit: "個" },
  { id: "created-10", title: "十の原稿", rule: "Markdown を 10 個作った", seal: "十稿", tier: "silver", measure: "created", target: 10, unit: "個" },
  { id: "created-100", title: "百の原稿", rule: "Markdown を 100 個作った", seal: "百稿", tier: "gold", measure: "created", target: 100, unit: "個" },
  { id: "exported-1", title: "はじめての書き出し", rule: "はじめて書き出した", seal: "出", tier: "bronze", measure: "exported", target: 1, unit: "回" },
  { id: "exported-10", title: "書き出し十回", rule: "10 回書き出した", seal: "十出", tier: "silver", measure: "exported", target: 10, unit: "回" },
  { id: "exported-50", title: "書き出し五十回", rule: "50 回書き出した", seal: "上梓", tier: "gold", measure: "exported", target: 50, unit: "回" },
  { id: "hidden-morning", title: "朝の書斎", rule: "朝 5 時台から 8 時台に、合わせて 1,000 字書いた（貼り付けを除く）", seal: "朝", tier: "bronze", measure: "morning", target: 1_000, unit: "字", hidden: true },
  { id: "hidden-night", title: "夜の書斎", rule: "夜 21 時台から 23 時台に、合わせて 1,000 字書いた（貼り付けを除く）", seal: "夜", tier: "bronze", measure: "night", target: 1_000, unit: "字", hidden: true },
  { id: "hidden-return", title: "おかえりなさい", rule: `${RETURN_GAP_DAYS} 日以上あけて、また書いた`, seal: "帰", tier: "bronze", measure: "returns", target: 1, unit: "回", hidden: true },
  { id: "hidden-new-year", title: "書き初め", rule: "1 月 1 日から 3 日のあいだに書いた", seal: "初", tier: "silver", measure: "newYear", target: 1, unit: "回", hidden: true },
  { id: "hidden-cutting", title: "削る日", rule: `1 日に ${CUTTING_MINIMUM} 字以上消し、書いた字数より多かった`, seal: "削", tier: "silver", measure: "cuttingDays", target: 1, unit: "回", hidden: true }
]);

export interface AchievementState {
  readonly achievement: Achievement;
  readonly value: number;
  /** Local day it was reached, or null. */
  readonly reachedOn: string | null;
}

/** Walks the days once, in order. */
export function evaluateAchievements(stats: WritingStats): readonly AchievementState[] {
  const progress: AchievementProgress = {
    typed: 0, bestDay: 0, deleted: 0, longestStreak: 0, writingDays: 0, created: 0, exported: 0,
    morning: 0, night: 0, returns: 0, newYear: 0, cuttingDays: 0
  };
  const reached = new Map<string, string>();
  let open = [...ACHIEVEMENTS];
  let run = 0;
  let lastWritten: string | null = null;
  for (const day of Object.keys(stats.days).sort()) {
    const counts = stats.days[day]!;
    progress.typed += counts.typed;
    progress.deleted += counts.deleted;
    progress.created += counts.created;
    progress.exported += counts.exported;
    progress.bestDay = Math.max(progress.bestDay, byHand(counts));
    for (const [hour, typed] of Object.entries(counts.hours ?? {})) {
      const value = Number(hour);
      if (value >= 5 && value <= 8) progress.morning += typed;
      if (value >= 21) progress.night += typed;
    }
    if (counts.deleted >= CUTTING_MINIMUM && counts.deleted > counts.typed) progress.cuttingDays += 1;
    if (counts.typed > 0) {
      progress.writingDays += 1;
      run = lastWritten !== null && addDays(lastWritten, 1) === day ? run + 1 : 1;
      progress.longestStreak = Math.max(progress.longestStreak, run);
      if (lastWritten !== null && addDays(lastWritten, RETURN_GAP_DAYS) < day) progress.returns += 1;
      if (/-01-0[123]$/u.test(day)) progress.newYear += 1;
      lastWritten = day;
    }
    open = open.filter((achievement) => {
      if (progress[achievement.measure] < achievement.target) return true;
      reached.set(achievement.id, day);
      return false;
    });
  }
  return ACHIEVEMENTS.map((achievement) => ({ achievement, value: progress[achievement.measure], reachedOn: reached.get(achievement.id) ?? null }));
}

export function reachedIds(stats: WritingStats): ReadonlySet<string> {
  return stats === EMPTY_WRITING_STATS ? new Set() : new Set(evaluateAchievements(stats).filter((state) => state.reachedOn !== null).map((state) => state.achievement.id));
}

/** The title a person chose to display, only while it is really reached. */
export function displayedTitle(states: readonly AchievementState[], id: string | null): Achievement | null {
  return states.find((state) => state.achievement.id === id && state.reachedOn !== null)?.achievement ?? null;
}

/** Rows of the 「執筆の記録」 panel an exo draws. */
export function recordPanelRows(stats: WritingStats, prefs: { readonly titles: boolean; readonly showcase: string | null }, today: string): readonly { readonly label: string; readonly value: string }[] {
  const number = (value: number): string => value.toLocaleString("ja-JP");
  const rows = [
    { label: "今日書いた字数", value: `${number(summarize(stats, today, today).typed)} 字` },
    { label: "続けて書いた日数", value: `${number(streak(stats, today))} 日` },
    { label: "7 日間に書いた字数", value: `${number(summarize(stats, addDays(today, -6), today).typed)} 字` }
  ];
  if (!prefs.titles) return rows;
  const states = evaluateAchievements(stats);
  const displayed = displayedTitle(states, prefs.showcase);
  if (displayed !== null) rows.unshift({ label: "掲げている称号", value: displayed.title });
  rows.push({ label: "得た称号", value: `${states.filter((state) => state.reachedOn !== null).length} / ${states.length}` });
  return rows;
}
