/**
 * Planners for the number notation commands (0.2.18). Each planner reads the manuscript and returns the places
 * it would change, in order, without editing anything. The review dialog then goes through them one by one.
 * Offsets are UTF-16 code units, as in WritingSurface.
 */
import { effectiveDictionary, occurrences, type EffectiveDictionary } from "./dictionary";
import {
  asciiDigits, formatArabic, formatNamed, formatPositional, isKanjiNumeralChar, isLargeUnit, KANJI_DIGITS, parseArabicNumber, parseKanjiNumber
} from "./kanji-number";
import { isMasked, maskMarkup } from "./mask";

export interface CandidateOption {
  readonly replacement: string;
  /** Button text when there are several options. */
  readonly label?: string;
}

export interface Candidate {
  readonly start: number;
  readonly end: number;
  readonly original: string;
  /** At least one. */
  readonly options: readonly CandidateOption[];
  /** "ask": it may be a word rather than a number; the default answer is to keep it. */
  readonly verdict: "replace" | "ask";
  readonly note?: string;
  /** A suggestion for the exclusion dictionary (the token with the kanji next to it). */
  readonly word?: string;
}

export interface NotationPlan {
  readonly candidates: readonly Candidate[];
  /** Places skipped because of the exclusion dictionary. */
  readonly excluded: number;
}

export interface TextRange { readonly start: number; readonly end: number }

/** Counters and units that make a kanji numeral a number (longest first when matching). */
export const COUNTERS: readonly string[] = Object.freeze([
  "番目", "回目", "度目", "人目", "つ目", "か月", "カ月", "ヶ月", "ケ月", "箇月", "か所", "カ所", "ヶ所", "箇所", "か国", "カ国", "ヶ国",
  "年間", "年代", "年度", "年生", "日間", "週間", "時間", "分間", "秒間", "世紀", "文字", "ページ", "パーセント", "キロ", "メートル",
  "グラム", "センチ", "ミリ", "トン", "ドル", "ポンド", "ユーロ",
  "年", "月", "日", "時", "分", "秒", "週", "人", "名", "個", "回", "度", "番", "号", "歳", "才", "円", "銭", "冊", "巻", "章", "節", "条",
  "項", "款", "頁", "行", "段", "代", "世", "枚", "本", "台", "匹", "頭", "羽", "通", "件", "点", "倍", "割", "階", "軒", "種", "部", "篇",
  "編", "首", "句", "字", "画", "位", "等", "期", "席", "社", "校", "杯", "足", "着", "曲", "版", "刷", "幕", "場", "例", "問", "票",
  "戸", "隻", "艘", "機", "基", "座", "層", "里", "尺", "寸", "坪", "畳", "石", "合", "升", "斗", "貫", "両", "文", "%", "％"
].sort((a, b) => b.length - a.length));

function counterLength(text: string, at: number): number {
  for (const counter of COUNTERS) if (text.startsWith(counter, at)) return counter.length;
  return 0;
}

function overlaps(a: TextRange, b: TextRange): boolean {
  return a.start < b.end && b.start < a.end;
}

function within(range: TextRange | undefined, start: number, end: number): boolean {
  return range === undefined || range.start === range.end || (start >= range.start && end <= range.end);
}

const IDEOGRAPH = /\p{Script=Han}/u;

/** The token plus at most two adjacent kanji on each side: a starting point for a dictionary entry. */
function wordAround(text: string, start: number, end: number): string {
  let from = start;
  let to = end;
  while (from > 0 && start - from < 2 && IDEOGRAPH.test(text[from - 1]!)) from -= 1;
  while (to < text.length && to - end < 2 && IDEOGRAPH.test(text[to]!)) to += 1;
  return text.slice(from, to);
}

interface KanjiToken { readonly start: number; readonly end: number; readonly text: string }

/** Maximal runs of kanji numerals outside markup; a leading 万・億・兆 is not part of a number (万一). */
export function kanjiTokens(text: string, masked: string = maskMarkup(text)): KanjiToken[] {
  const tokens: KanjiToken[] = [];
  let i = 0;
  while (i < masked.length) {
    if (!isKanjiNumeralChar(masked[i])) { i += 1; continue; }
    let start = i;
    while (i < masked.length && isKanjiNumeralChar(masked[i])) i += 1;
    while (start < i && isLargeUnit(masked[start])) start += 1;
    if (start < i) tokens.push({ start, end: i, text: text.slice(start, i) });
  }
  return tokens;
}

type Verdict = { readonly kind: "excluded" } | { readonly kind: "replace" | "ask"; readonly note?: string };

/** Excluded by the dictionary, asked about, or an ordinary number. */
function classifyKanji(text: string, token: KanjiToken, cache: DictionaryHits): Verdict {
  if (cache.exclude.some((hit) => overlaps(hit, token))) return { kind: "excluded" };
  const counter = counterLength(text, token.end);
  const counterEnd = token.end + counter;
  const ask = cache.ask.find((hit) => overlaps(hit, token));
  if (ask !== undefined && counterEnd <= ask.end) {
    return { kind: "ask", note: `「${ask.word}」は熟語として読むこともできます。数として書き換えてよいか確かめてください。` };
  }
  if (counter === 0) {
    return { kind: "ask", note: "後ろに単位（年・人・番目など）がないため、数かどうか確かめてください。" };
  }
  return { kind: "replace" };
}

interface DictionaryHits {
  readonly exclude: readonly { start: number; end: number; word: string }[];
  readonly ask: readonly { start: number; end: number; word: string }[];
}

function hits(text: string, dictionary: EffectiveDictionary): DictionaryHits {
  return { exclude: occurrences(text, dictionary.exclude), ask: occurrences(text, dictionary.ask) };
}

export interface ToArabicOptions {
  /** 二万五千 → 2万5000 (true) or 25000 (false). */
  readonly keepLargeUnits: boolean;
  readonly range?: TextRange;
  readonly dictionary?: EffectiveDictionary;
}

/** 漢数字 → 算用数字. Every place is reviewed one by one; idioms are excluded or asked about. */
export function planKanjiToArabic(text: string, options: ToArabicOptions): NotationPlan {
  const dictionary = options.dictionary ?? effectiveDictionary();
  const cache = hits(text, dictionary);
  const candidates: Candidate[] = [];
  let excluded = 0;
  for (const token of kanjiTokens(text)) {
    if (!within(options.range, token.start, token.end)) continue;
    const parsed = parseKanjiNumber(token.text);
    if (parsed === null) continue;
    const verdict = classifyKanji(text, token, cache);
    if (verdict.kind === "excluded") { excluded += 1; continue; }
    const replacement = formatArabic(parsed.value, options.keepLargeUnits && parsed.hasLargeUnit);
    candidates.push({
      start: token.start, end: token.end, original: token.text, options: [{ replacement }],
      verdict: verdict.kind, ...(verdict.note === undefined ? {} : { note: verdict.note }), word: wordAround(text, token.start, token.end)
    });
  }
  return { candidates, excluded };
}

export type KanjiTargetStyle = "positional" | "named";

export interface UnifyKanjiOptions {
  readonly style: KanjiTargetStyle;
  readonly range?: TextRange;
  readonly dictionary?: EffectiveDictionary;
}

function formatKanji(value: bigint, style: KanjiTargetStyle, keepLargeUnits: boolean): string {
  return style === "positional" ? formatPositional(value, keepLargeUnits) : formatNamed(value);
}

/** 漢数字の書き方を揃える: 二九八〇 ⇔ 二千九百八十. Single digits are the same in both and never offered. */
export function planUnifyKanji(text: string, options: UnifyKanjiOptions): NotationPlan {
  const dictionary = options.dictionary ?? effectiveDictionary();
  const cache = hits(text, dictionary);
  const candidates: Candidate[] = [];
  let excluded = 0;
  for (const token of kanjiTokens(text)) {
    if (!within(options.range, token.start, token.end)) continue;
    const parsed = parseKanjiNumber(token.text);
    if (parsed === null || parsed.style === options.style) continue;
    let replacement: string;
    try { replacement = formatKanji(parsed.value, options.style, parsed.hasLargeUnit); } catch { continue; }
    if (replacement === token.text) continue;
    const verdict = classifyKanji(text, token, cache);
    if (verdict.kind === "excluded") { excluded += 1; continue; }
    candidates.push({
      start: token.start, end: token.end, original: token.text, options: [{ replacement }],
      verdict: verdict.kind, ...(verdict.note === undefined ? {} : { note: verdict.note }), word: wordAround(text, token.start, token.end)
    });
  }
  return { candidates, excluded };
}

export interface ToKanjiOptions {
  readonly style: KanjiTargetStyle;
  readonly range?: TextRange;
}

const ARABIC_TOKEN = /[0-9０-９]+(?:[,，][0-9０-９]{3})*(?:[.．][0-9０-９]+)?(?:[万億兆京][0-9０-９]*)*/gu;
const LETTER = /[A-Za-zＡ-Ｚａ-ｚ]/u;
const CONNECTOR = /[-‐－/／:：_.．~〜～#＃]/u;

/** 算用数字 → 漢数字. Numbers inside identifiers (A4, COVID-19) are left; dates, ranges and page numbers are asked about. */
export function planArabicToKanji(text: string, options: ToKanjiOptions): NotationPlan {
  const masked = maskMarkup(text);
  const candidates: Candidate[] = [];
  for (const match of masked.matchAll(ARABIC_TOKEN)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (!within(options.range, start, end)) continue;
    const before = masked[start - 1];
    const after = masked[end];
    if ((before !== undefined && LETTER.test(before)) || (after !== undefined && LETTER.test(after))) continue;
    if (isMasked(before) || isMasked(after)) continue;
    // Part of an identifier joined by a hyphen or period (COVID-19, ver.2).
    if (before !== undefined && CONNECTOR.test(before) && LETTER.test(masked[start - 2] ?? "")) continue;
    const original = text.slice(start, end);
    const parsed = parseArabicNumber(original);
    if (parsed === null) continue;
    let replacement: string;
    try {
      // 位取り keeps every written digit, leading zeros included (01 → 〇一).
      replacement = options.style === "positional" && !parsed.hasLargeUnit
        ? [...asciiDigits(original).split(".")[0]!.replace(/,/gu, "")].map((d) => KANJI_DIGITS[Number(d)]).join("")
        : formatKanji(parsed.value, options.style, parsed.hasLargeUnit);
    } catch { continue; }
    if (parsed.fraction !== "") replacement += `・${[...parsed.fraction].map((d) => KANJI_DIGITS[Number(d)]).join("")}`;
    const joined = (before !== undefined && CONNECTOR.test(before)) || (after !== undefined && CONNECTOR.test(after) && /[0-9０-９A-Za-z]/u.test(masked[end + 1] ?? ""));
    candidates.push({
      start, end, original, options: [{ replacement }],
      verdict: joined ? "ask" : "replace",
      ...(joined ? { note: "記号とつながっています（日付・範囲・番号かもしれません）。書き換えてよいか確かめてください。" } : {})
    });
  }
  return { candidates, excluded: 0 };
}

export type WidthMode = "half" | "half-up-to-n" | "full-up-to-n" | "full";

export interface WidthOptions {
  /** half: すべて半角 / half-up-to-n: n 字まで半角、それより長いものは全角 / full-up-to-n: n 字まで全角、長いものは半角 / full: すべて全角 */
  readonly mode: WidthMode;
  readonly n: number;
  /** Also numbers ("letters-and-digits", default) or only runs that contain a letter. */
  readonly scope: "letters-and-digits" | "letters";
  readonly range?: TextRange;
}

export const DEFAULT_WIDTH_N = 2;

const WIDTH_TOKEN = /[A-Za-z0-9Ａ-Ｚａ-ｚ０-９]+(?:[-.'_－．＇＿][A-Za-z0-9Ａ-Ｚａ-ｚ０-９]+)*/gu;
const HALF_TO_FULL: Readonly<Record<string, string>> = { "-": "－", ".": "．", "'": "＇", "_": "＿" };
const FULL_TO_HALF: Readonly<Record<string, string>> = Object.fromEntries(Object.entries(HALF_TO_FULL).map(([half, full]) => [full, half]));

export function toFullWidth(source: string): string {
  return source.replace(/[A-Za-z0-9]/gu, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0xfee0)).replace(/[-.'_]/gu, (ch) => HALF_TO_FULL[ch]!);
}

export function toHalfWidth(source: string): string {
  return source.replace(/[Ａ-Ｚａ-ｚ０-９]/gu, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0)).replace(/[－．＇＿]/gu, (ch) => FULL_TO_HALF[ch]!);
}

/** Length that the n rule counts: letters and digits, not the connecting hyphens and periods. */
export function alnumLength(token: string): number {
  return (token.match(/[A-Za-z0-9Ａ-Ｚａ-ｚ０-９]/gu) ?? []).length;
}

export function targetWidth(mode: WidthMode, n: number, length: number): "half" | "full" {
  switch (mode) {
    case "half": return "half";
    case "full": return "full";
    case "half-up-to-n": return length <= n ? "half" : "full";
    case "full-up-to-n": return length <= n ? "full" : "half";
  }
}

/** 英数字の半角・全角を揃える (4 modes, n defaults to 2). */
export function planWidth(text: string, options: WidthOptions): NotationPlan {
  const masked = maskMarkup(text);
  const n = Number.isInteger(options.n) && options.n >= 1 ? options.n : DEFAULT_WIDTH_N;
  const candidates: Candidate[] = [];
  for (const match of masked.matchAll(WIDTH_TOKEN)) {
    const start = match.index ?? 0;
    const end = start + match[0].length;
    if (!within(options.range, start, end)) continue;
    if (isMasked(masked[start - 1]) || isMasked(masked[end])) continue;
    const original = text.slice(start, end);
    if (options.scope === "letters" && !LETTER.test(original)) continue;
    const width = targetWidth(options.mode, n, alnumLength(original));
    const replacement = width === "half" ? toHalfWidth(original) : toFullWidth(original);
    if (replacement === original) continue;
    candidates.push({ start, end, original, options: [{ replacement }], verdict: "replace" });
  }
  return { candidates, excluded: 0 };
}
