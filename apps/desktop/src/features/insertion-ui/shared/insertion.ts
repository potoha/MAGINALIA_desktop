/**
 * Pure planners for the 0.2.8 insertion commands (#160): ruby and notes in the #120 syntax. No DOM, no editor.
 * Every plan is checked against the special-syntax parser so a command never writes text that does not
 * read back as what it promised.
 */
import { parseSpecialSyntax } from "../../special-syntax/shared/special-syntax";

export interface TextRange { readonly start: number; readonly end: number }
export interface InsertionPlan {
  readonly range: TextRange;
  readonly replacement: string;
  readonly selection: TextRange;
}
export type NotePlacement = "default" | "head" | "foot";

export const RUBY_BASE_MAX = 50;
export const RUBY_TEXT_MAX = 100;

export type RubyValidation = { readonly ok: true } | { readonly ok: false; readonly message: string };

/** Validate the base and reading a writer typed in the ruby dialog. */
export function validateRuby(base: string, reading: string, mono: boolean): RubyValidation {
  if (base.length === 0) return { ok: false, message: "親文字を入れてください。" };
  if (reading.trim().length === 0) return { ok: false, message: "読みを入れてください。" };
  if (/[()\[\]\r\n]/u.test(base)) return { ok: false, message: "親文字に ( ) [ ] と改行は使えません。" };
  if (/[\[\]\r\n]/u.test(reading)) return { ok: false, message: "読みに [ ] と改行は使えません。" };
  if (base.length > RUBY_BASE_MAX) return { ok: false, message: `親文字は ${RUBY_BASE_MAX} 字までです。` };
  if (reading.length > RUBY_TEXT_MAX) return { ok: false, message: `読みは ${RUBY_TEXT_MAX} 字までです。` };
  if (mono && reading.split(/[|｜]/u).length !== Array.from(base).length) {
    return { ok: false, message: `一字ずつのルビは、読みを「|」で親文字の字数（${Array.from(base).length}）に分けてください。` };
  }
  return { ok: true };
}

/** Normalise the reading: full-width ｜ becomes |; without mono the separators are dropped. */
export function normaliseReading(reading: string, mono: boolean): string {
  const unified = reading.trim().replace(/｜/gu, "|");
  return mono ? unified : unified.replace(/\|/gu, "");
}

/** Replace `range` (the base, possibly empty when the base was typed in the dialog) with `(base)[reading]`. */
export function planRuby(text: string, range: TextRange, base: string, reading: string, mono: boolean): InsertionPlan | null {
  if (!validateRuby(base, reading, mono).ok) return null;
  const replacement = `(${base})[${normaliseReading(reading, mono)}]`;
  const next = text.slice(0, range.start) + replacement + text.slice(range.end);
  const parsed = parseSpecialSyntax(next).some((span) => span.kind === "ruby" && span.from === range.start && span.to === range.start + replacement.length);
  if (!parsed) return null;
  const end = range.start + replacement.length;
  return { range, replacement, selection: { start: end, end } };
}

const NOTE_PREFIX: Readonly<Record<NotePlacement, string>> = { default: "", head: "\"", foot: "_" };

/**
 * Wrap the selection as a note body (`^[…]`, `^["…]`, `^[_…]`), or insert an empty note and put the cursor in
 * its body. A selection that cannot be a note body (blank lines) returns null.
 */
export function planNote(text: string, range: TextRange, placement: NotePlacement): InsertionPlan | null {
  const body = text.slice(range.start, range.end);
  if (/\r?\n\s*\r?\n/u.test(body)) return null;
  const open = `^[${NOTE_PREFIX[placement]}`;
  if (body.length === 0) {
    // An empty note does not parse yet; the cursor waits inside it.
    const replacement = `${open}]`;
    const cursor = range.start + open.length;
    return { range, replacement, selection: { start: cursor, end: cursor } };
  }
  const replacement = `${open}${body}]`;
  const next = text.slice(0, range.start) + replacement + text.slice(range.end);
  const parsed = parseSpecialSyntax(next).some((span) => span.kind === "note" && span.from === range.start && span.placement === placement);
  if (!parsed) return null;
  const end = range.start + replacement.length;
  return { range, replacement, selection: { start: end, end } };
}

/**
 * 0.2.9 (#123): quoter's editorial marks in plain manuscript text. `〔…〕` supplements the selection (an empty
 * selection inserts `〔〕` with the cursor inside); a suffix mark such as `（ママ）` goes right after the selection.
 * Marks never cross a blank line.
 */
export const EDITORIAL_MARKS = Object.freeze({ sic: "（ママ）", emphasis: "（傍点引用者）" });
export type EditorialMark = keyof typeof EDITORIAL_MARKS;

export function planSupplement(text: string, range: TextRange): InsertionPlan | null {
  const body = text.slice(range.start, range.end);
  if (/\r?\n/u.test(body)) return null;
  if (body.length === 0) {
    const cursor = range.start + 1;
    return { range, replacement: "〔〕", selection: { start: cursor, end: cursor } };
  }
  const replacement = `〔${body}〕`;
  const end = range.start + replacement.length;
  return { range, replacement, selection: { start: end, end } };
}

export function planEditorialMark(text: string, range: TextRange, mark: EditorialMark): InsertionPlan | null {
  const body = text.slice(range.start, range.end);
  if (/\r?\n\s*\r?\n/u.test(body)) return null;
  const suffix = EDITORIAL_MARKS[mark];
  // Do not double a mark that is already there.
  if (text.startsWith(suffix, range.end)) return null;
  const at = { start: range.end, end: range.end };
  const end = range.end + suffix.length;
  return { range: at, replacement: suffix, selection: { start: end, end } };
}
