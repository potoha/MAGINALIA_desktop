/**
 * Kanji numerals (0.2.18). Pure functions; no DOM.
 *
 * Two ways of writing a number in kanji are recognised:
 * - positional (位取り): 二九八〇, 一九四五 — one kanji digit per decimal digit;
 * - named (命数): 二千九百八十, 二万五千 — 十・百・千 and the large units 万・億・兆・京.
 * Large units may also follow positional groups (二万五〇〇〇, as in vertical newspaper style).
 */

export type KanjiStyle = "positional" | "named" | "mixed";

export interface ParsedKanjiNumber {
  readonly value: bigint;
  /** "mixed" when one group is positional and another named; either target style changes it. */
  readonly style: KanjiStyle;
  /** The source used 万・億・兆・京. */
  readonly hasLargeUnit: boolean;
}

export const KANJI_DIGITS = "〇一二三四五六七八九";
const DIGIT_VALUE: Readonly<Record<string, number>> = {
  "〇": 0, "零": 0, "一": 1, "二": 2, "三": 3, "四": 4, "五": 5, "六": 6, "七": 7, "八": 8, "九": 9
};
const LARGE_UNITS: readonly (readonly [string, bigint])[] = [["京", 10n ** 16n], ["兆", 10n ** 12n], ["億", 10n ** 8n], ["万", 10n ** 4n]];
const LARGE_VALUE: Readonly<Record<string, bigint>> = Object.fromEntries(LARGE_UNITS);
const NAMED_GROUP = /^(?:([一二三四五六七八九])?千)?(?:([一二三四五六七八九])?百)?(?:([一二三四五六七八九])?十)?([一二三四五六七八九])?$/u;

/** Characters that can appear in a kanji numeral token. */
export const KANJI_NUMERAL_CHARS = "〇零一二三四五六七八九十百千万億兆京";
export function isKanjiNumeralChar(ch: string | undefined): boolean {
  return ch !== undefined && ch.length === 1 && KANJI_NUMERAL_CHARS.includes(ch);
}
export function isLargeUnit(ch: string | undefined): boolean {
  return ch !== undefined && ch in LARGE_VALUE;
}

function parseGroup(group: string, bounded: boolean): { value: number; named: boolean } | null {
  if (group === "") return null;
  if (/[十百千]/u.test(group)) {
    const match = NAMED_GROUP.exec(group);
    if (match === null) return null;
    const part = (digit: string | undefined, marker: boolean, unit: number): number => (marker ? (digit === undefined ? 1 : DIGIT_VALUE[digit]!) * unit : 0);
    const value = part(match[1], group.includes("千"), 1000) + part(match[2], group.includes("百"), 100)
      + part(match[3], group.includes("十"), 10) + (match[4] === undefined ? 0 : DIGIT_VALUE[match[4]]!);
    return { value, named: true };
  }
  if (![...group].every((ch) => ch in DIGIT_VALUE)) return null;
  if (bounded && group.length > 4) return null;
  let value = 0;
  for (const ch of group) value = value * 10 + DIGIT_VALUE[ch]!;
  return { value, named: false };
}

/** Parse a whole kanji numeral, or null when it is not a well-formed number (二千九百八〇 is not). */
export function parseKanjiNumber(source: string): ParsedKanjiNumber | null {
  if (source === "") return null;
  let total = 0n;
  let previousUnit: bigint | null = null;
  let group = "";
  let sawNamed = false;
  let sawPositional = false;
  let hasLargeUnit = false;
  for (const ch of source) {
    const unit = LARGE_VALUE[ch];
    if (unit === undefined) { group += ch; continue; }
    if (previousUnit !== null && unit >= previousUnit) return null;
    const parsed = parseGroup(group, true);
    if (parsed === null || parsed.value === 0) return null;
    // A single digit (二万) reads the same in both styles.
    if (parsed.named) sawNamed = true; else if (group.length > 1) sawPositional = true;
    total += BigInt(parsed.value) * unit;
    previousUnit = unit;
    hasLargeUnit = true;
    group = "";
  }
  if (group !== "") {
    if (!hasLargeUnit && [...group].every((ch) => ch in DIGIT_VALUE)) {
      // A positional run of any length (二〇二四〇一〇一) is computed exactly.
      for (const ch of group) total = total * 10n + BigInt(DIGIT_VALUE[ch]!);
      if (group.length > 1) sawPositional = true;
    } else {
      const parsed = parseGroup(group, true);
      if (parsed === null) return null;
      if (parsed.named) sawNamed = true; else if (group.length > 1) sawPositional = true;
      total += BigInt(parsed.value);
    }
  }
  const style: KanjiStyle = sawNamed && sawPositional ? "mixed" : sawNamed ? "named" : "positional";
  return { value: total, style, hasLargeUnit };
}

function groupsOf(value: bigint): { group: number; unit: string }[] {
  const result: { group: number; unit: string }[] = [];
  let rest = value;
  const units = ["", "万", "億", "兆", "京"];
  let index = 0;
  while (rest > 0n && index < units.length) {
    const group = Number(rest % 10000n);
    rest /= 10000n;
    if (group !== 0) result.unshift({ group, unit: units[index]! });
    index += 1;
  }
  if (rest > 0n) throw new RangeError("number too large");
  return result;
}

function positionalDigitsOf(value: bigint | number): string {
  return [...String(value)].map((d) => KANJI_DIGITS[Number(d)]!).join("");
}

function namedGroup(group: number): string {
  let out = "";
  const parts: readonly [number, string][] = [[1000, "千"], [100, "百"], [10, "十"]];
  let rest = group;
  for (const [unit, mark] of parts) {
    const digit = Math.floor(rest / unit);
    rest %= unit;
    if (digit === 0) continue;
    out += (digit === 1 ? "" : KANJI_DIGITS[digit]) + mark;
  }
  if (rest > 0) out += KANJI_DIGITS[rest];
  return out;
}

/** 位取り. With `keepLargeUnits` the 万・億 units stay (二万五〇〇〇); otherwise every digit is written (二五〇〇〇). */
export function formatPositional(value: bigint, keepLargeUnits = false): string {
  if (value === 0n) return "〇";
  if (!keepLargeUnits) return positionalDigitsOf(value);
  return groupsOf(value).map(({ group, unit }) => positionalDigitsOf(group) + unit).join("");
}

/** 命数: 二千九百八十, 二万五千. A leading 一 before 千・百・十 is omitted (千九百四十五). */
export function formatNamed(value: bigint): string {
  if (value === 0n) return "〇";
  return groupsOf(value).map(({ group, unit }) => namedGroup(group) + unit).join("");
}

/** Arabic digits (half-width). With `keepLargeUnits` the units stay (2万5000). */
export function formatArabic(value: bigint, keepLargeUnits = false): string {
  if (!keepLargeUnits || value < 10000n) return String(value);
  return groupsOf(value).map(({ group, unit }) => String(group) + unit).join("");
}

const FULLWIDTH_DIGIT_OFFSET = 0xff10 - 0x30;
/** Full-width digits and separators to ASCII. */
export function asciiDigits(source: string): string {
  return source.replace(/[０-９]/gu, (ch) => String.fromCharCode(ch.charCodeAt(0) - FULLWIDTH_DIGIT_OFFSET)).replace(/，/gu, ",").replace(/．/gu, ".");
}

export interface ParsedArabicNumber {
  readonly value: bigint;
  /** Fraction digits after the decimal point, or "" for an integer. */
  readonly fraction: string;
  readonly hasLargeUnit: boolean;
}

/**
 * Parse an arabic numeral token: 1945, 1,980, ２９８０, 3.14, 2万5000. Misplaced separators (1,2) are not a
 * number. A decimal is not combined with large units.
 */
export function parseArabicNumber(source: string): ParsedArabicNumber | null {
  const text = asciiDigits(source);
  const decimal = /^(\d{1,3}(?:,\d{3})+|\d+)(?:\.(\d+))?$/u.exec(text);
  if (decimal !== null) return { value: BigInt(decimal[1]!.replace(/,/gu, "")), fraction: decimal[2] ?? "", hasLargeUnit: false };
  const grouped = /^(?:(?:\d{1,4})[京兆億万])+(?:\d{1,4})?$/u.exec(text);
  if (grouped === null) return null;
  let total = 0n;
  let previous: bigint | null = null;
  for (const match of text.matchAll(/(\d{1,4})([京兆億万]?)/gu)) {
    const unit = match[2] === "" ? 1n : LARGE_VALUE[match[2]!]!;
    if (previous !== null && unit >= previous) return null;
    total += BigInt(match[1]!) * unit;
    previous = unit;
  }
  return { value: total, fraction: "", hasLargeUnit: true };
}
