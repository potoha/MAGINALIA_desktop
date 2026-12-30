/**
 * Japanese era names (和暦) and Western years (0.2.18). Pure data and functions.
 *
 * Year 1 of an era is the Western year in which it began. Before 明治6年 (1873) Japan used the lunisolar
 * calendar, so for those eras the conversion is by year only and late months may belong to the next Western
 * year: the review shows a note. From 大正 on, a month and day after the year decide boundary years exactly.
 */
import { asciiDigits, formatNamed, formatPositional, parseKanjiNumber } from "./kanji-number";

export interface Era {
  readonly name: string;
  /** Western year of 元年. */
  readonly start: number;
  /** Western year of the last year, or null for the current era. */
  readonly end: number | null;
  /** Gregorian first day (month, day) for eras that began after the calendar reform. */
  readonly firstDay?: readonly [number, number];
  /** 年 is required after the year for eras whose names are also ordinary words (文化, 天和). */
  readonly modern: boolean;
}

const EDO: readonly [string, number][] = [
  ["慶長", 1596], ["元和", 1615], ["寛永", 1624], ["正保", 1644], ["慶安", 1648], ["承応", 1652], ["明暦", 1655], ["万治", 1658],
  ["寛文", 1661], ["延宝", 1673], ["天和", 1681], ["貞享", 1684], ["元禄", 1688], ["宝永", 1704], ["正徳", 1711], ["享保", 1716],
  ["元文", 1736], ["寛保", 1741], ["延享", 1744], ["寛延", 1748], ["宝暦", 1751], ["明和", 1764], ["安永", 1772], ["天明", 1781],
  ["寛政", 1789], ["享和", 1801], ["文化", 1804], ["文政", 1818], ["天保", 1830], ["弘化", 1844], ["嘉永", 1848], ["安政", 1854],
  ["万延", 1860], ["文久", 1861], ["元治", 1864], ["慶応", 1865]
];

export const ERAS: readonly Era[] = Object.freeze([
  ...EDO.map(([name, start], index) => ({ name, start, end: index + 1 < EDO.length ? EDO[index + 1]![1] : 1868, modern: false })),
  { name: "明治", start: 1868, end: 1912, modern: true },
  { name: "大正", start: 1912, end: 1926, firstDay: [7, 30] as const, modern: true },
  { name: "昭和", start: 1926, end: 1989, firstDay: [12, 25] as const, modern: true },
  { name: "平成", start: 1989, end: 2019, firstDay: [1, 8] as const, modern: true },
  { name: "令和", start: 2019, end: null, firstDay: [5, 1] as const, modern: true }
]);

const BY_NAME = new Map(ERAS.map((era) => [era.name, era]));
export function eraByName(name: string): Era | undefined { return BY_NAME.get(name); }

/** The Western year of `year` (1 = 元年) of `era`, or null when the era has no such year. */
export function eraToWestern(era: Era, year: number): number | null {
  if (!Number.isInteger(year) || year < 1) return null;
  const western = era.start + year - 1;
  if (era.end !== null ? western > era.end : year > 99) return null;
  return western;
}

export interface EraYear { readonly era: Era; readonly year: number }

/**
 * The era years a Western year can be written as, newest first. With a month (and day) after the year a
 * modern boundary year has one answer; 1868 and earlier boundaries stay ambiguous (lunisolar calendar).
 */
export function westernToEra(western: number, month?: number, day?: number): EraYear[] {
  const candidates = ERAS.filter((era) => western >= era.start && (era.end === null || western <= era.end))
    .map((era) => ({ era, year: western - era.start + 1 }))
    .reverse();
  if (candidates.length < 2 || month === undefined) return candidates;
  const newer = candidates[0]!;
  const first = newer.era.firstDay;
  if (first === undefined || newer.year !== 1) return candidates;
  const [m, d] = first;
  if (month > m) return [newer];
  if (month < m) return candidates.slice(1, 2);
  if (day === undefined) return candidates;
  return day >= d ? [newer] : candidates.slice(1, 2);
}

export function isLunisolar(western: number): boolean {
  return western < 1873;
}


export interface EraConversion {
  readonly start: number;
  readonly end: number;
  readonly original: string;
  readonly direction: "to-western" | "to-era";
  /** Replacement texts: converted only, converted（original）, original（converted）; once per era when the year is ambiguous. */
  readonly options: readonly { readonly replacement: string; readonly label: string }[];
  readonly note?: string;
}

const ERA_NAMES = ERAS.map((era) => era.name).join("|");
const NUM = "[0-9０-９]{1,2}|[〇一二三四五六七八九十]{1,3}";
const ERA_PATTERN = new RegExp(`(${ERA_NAMES})(元|${NUM})(年)?`, "gu");
const WESTERN_PATTERN = new RegExp(`(西暦)?([0-9０-９]{4}|[〇一二三四五六七八九]{4})年(?:(${NUM})月(?:(${NUM})日)?)?`, "gu");

function readNumber(source: string): number | null {
  if (/^[0-9０-９]+$/u.test(source)) return Number(asciiDigits(source));
  const parsed = parseKanjiNumber(source);
  return parsed === null ? null : Number(parsed.value);
}

function isKanji(source: string): boolean {
  return /[〇一二三四五六七八九十]/u.test(source);
}

function hits(cursor: { start: number; end: number }, start: number, end: number): boolean {
  return cursor.start === cursor.end ? cursor.start >= start && cursor.start <= end : cursor.start < end && start < cursor.end;
}

function pairs(converted: string, original: string): { replacement: string; label: string }[] {
  return [converted, `${converted}（${original}）`, `${original}（${converted}）`].map((replacement) => ({ replacement, label: replacement }));
}

/**
 * The 和暦 or 西暦 year at the cursor (or overlapping the selection) with its conversions, or null. Only that
 * one place is converted (PO 2026-12-08: from the context menu, never in bulk).
 */
export function findEraConversion(text: string, cursor: { start: number; end: number }): EraConversion | null {
  const lineStart = text.lastIndexOf("\n", Math.max(0, cursor.start - 1)) + 1;
  const nextBreak = text.indexOf("\n", cursor.end);
  const lineEnd = nextBreak < 0 ? text.length : nextBreak;
  const line = text.slice(lineStart, lineEnd);
  for (const match of line.matchAll(ERA_PATTERN)) {
    const start = lineStart + (match.index ?? 0);
    const end = start + match[0].length;
    if (!hits(cursor, start, end)) continue;
    const era = eraByName(match[1]!)!;
    if (!era.modern && match[3] === undefined) continue;
    const year = match[2] === "元" ? 1 : readNumber(match[2]!);
    if (year === null) continue;
    const western = eraToWestern(era, year);
    if (western === null) continue;
    const nen = match[3] ?? "";
    const westernText = isKanji(match[2]!) ? formatPositional(BigInt(western)) : String(western);
    return {
      start, end, original: match[0], direction: "to-western", options: pairs(`${westernText}${nen}`, match[0]),
      ...(isLunisolar(western) ? { note: "旧暦の年です。年末の月日は西暦では翌年にあたることがあります。" } : {})
    };
  }
  for (const match of line.matchAll(WESTERN_PATTERN)) {
    const start = lineStart + (match.index ?? 0);
    const end = start + (match[1]?.length ?? 0) + match[2]!.length + 1;
    if (!hits(cursor, start, end)) continue;
    if (/[0-9０-９〇一二三四五六七八九]/u.test(text[start - 1] ?? "")) continue;
    const western = readNumber(match[2]!);
    if (western === null) continue;
    const month = match[3] === undefined ? undefined : readNumber(match[3]) ?? undefined;
    const day = match[4] === undefined ? undefined : readNumber(match[4]) ?? undefined;
    const eras = westernToEra(western, month, day);
    if (eras.length === 0) continue;
    const kanji = isKanji(match[2]!);
    const original = text.slice(start, end);
    const options = eras.flatMap(({ era, year }) => {
      const yearText = year === 1 ? "元" : kanji ? formatNamed(BigInt(year)) : String(year);
      return pairs(`${era.name}${yearText}年`, original);
    });
    const notes: string[] = [];
    if (eras.length > 1) notes.push("改元の年です。月日から決められないため、どちらかを選んでください。");
    if (isLunisolar(western)) notes.push("明治5年以前は旧暦のため、年の対応はおおよそです。");
    return { start, end, original, direction: "to-era", options, ...(notes.length > 0 ? { note: notes.join("") } : {}) };
  }
  return null;
}
