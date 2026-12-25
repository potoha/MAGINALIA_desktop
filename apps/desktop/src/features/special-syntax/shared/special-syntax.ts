/**
 * Special authoring syntax (0.2.5, #120). Pure functions over the portable Markdown text; no DOM, no editor.
 *
 * - Retreat `%%`: a paragraph whose first line starts with `%%` (and has no closing `%%`) is retreated; inside
 *   a line `%%memo%%` retreats a range (no closing `%%` = to the end of the paragraph).
 * - Note `^[body]`: `^["body]` is a head note, `^[_body]` a foot note, a doubled prefix is a literal character.
 * - Emphasis dots `《《body》》` (#174): 傍点 in every writing mode; the body has no 《 》 and no line break.
 * - Marks (NTB-03): `~~deleted~~`, `<u>underlined</u>`, `==highlighted==`, each inside one line.
 * - Ruby `(base)[ruby]`: the reverse of a link. `|` separates mono ruby (`(漢字)[かん|じ]`).
 *
 * Front matter, fenced code, code spans, HTML comments (MAGINALIA markers), Markdown links and bare URLs are
 * never interpreted. Offsets are UTF-16 code units, as in WritingSurface.
 */

export type SpecialSyntaxSpan =
  | { readonly kind: "retreat-paragraph"; readonly from: number; readonly to: number; readonly markerTo: number }
  | { readonly kind: "retreat-inline"; readonly from: number; readonly to: number; readonly closed: boolean }
  | {
    readonly kind: "note";
    readonly from: number;
    readonly to: number;
    readonly bodyFrom: number;
    readonly bodyTo: number;
    readonly placement: "default" | "head" | "foot";
    readonly literalPrefix: boolean;
  }
  | { readonly kind: "bouten"; readonly from: number; readonly to: number; readonly bodyFrom: number; readonly bodyTo: number }
  | { readonly kind: "mark"; readonly mark: TextMark; readonly from: number; readonly to: number; readonly bodyFrom: number; readonly bodyTo: number }
  | {
    readonly kind: "ruby";
    readonly from: number;
    readonly to: number;
    readonly base: string;
    readonly ruby: readonly string[];
    readonly mono: boolean;
    readonly baseFrom: number;
    readonly baseTo: number;
    readonly rubyFrom: number;
    readonly rubyTo: number;
  };

export type TextMark = "strike" | "underline" | "highlight";
export const TEXT_MARKS: Readonly<Record<TextMark, { readonly open: string; readonly close: string }>> = Object.freeze({
  strike: { open: "~~", close: "~~" },
  underline: { open: "<u>", close: "</u>" },
  highlight: { open: "==", close: "==" }
});

interface Range { readonly from: number; readonly to: number }

interface Paragraph {
  readonly from: number;
  /** End of the last line, before its line break. */
  readonly to: number;
}

const MAX_RUBY_BASE = 50;
const MAX_RUBY_TEXT = 100;

/** Lines with their absolute offsets; `end` excludes the line break. */
function lines(text: string): { start: number; end: number; next: number }[] {
  const result: { start: number; end: number; next: number }[] = [];
  let start = 0;
  while (start <= text.length) {
    let end = start;
    while (end < text.length && text[end] !== "\n" && text[end] !== "\r") end += 1;
    let next = end;
    if (text[next] === "\r" && text[next + 1] === "\n") next += 2;
    else if (next < text.length) next += 1;
    result.push({ start, end, next });
    if (next === end) break;
    start = next;
  }
  return result;
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/u;

/**
 * Block-level exclusions (front matter and fenced code) and the paragraphs of ordinary text between them.
 */
function blocks(text: string): { excluded: Range[]; paragraphs: Paragraph[] } {
  const excluded: Range[] = [];
  const paragraphs: Paragraph[] = [];
  const all = lines(text);
  let index = 0;
  const bomless = (line: { start: number; end: number }): string => text.slice(line.start, line.end).replace(/^﻿/u, "");
  if (all.length > 0 && bomless(all[0]!) === "---") {
    for (let close = 1; close < all.length; close += 1) {
      const value = bomless(all[close]!);
      if (value === "---" || value === "...") {
        excluded.push({ from: 0, to: all[close]!.end });
        index = close + 1;
        break;
      }
    }
  }
  let paragraphStart: number | null = null;
  let paragraphEnd = 0;
  const closeParagraph = (): void => {
    if (paragraphStart !== null) paragraphs.push({ from: paragraphStart, to: paragraphEnd });
    paragraphStart = null;
  };
  for (; index < all.length; index += 1) {
    const line = all[index]!;
    const value = text.slice(line.start, line.end);
    const fence = FENCE.exec(value);
    if (fence !== null) {
      closeParagraph();
      const marker = fence[1]!;
      let close = index + 1;
      while (close < all.length) {
        const candidate = text.slice(all[close]!.start, all[close]!.end).trim();
        if (candidate.startsWith(marker[0]!.repeat(marker.length)) && /^[`~]+$/u.test(candidate)) break;
        close += 1;
      }
      const last = all[Math.min(close, all.length - 1)]!;
      excluded.push({ from: line.start, to: last.end });
      index = close;
      continue;
    }
    if (value.trim().length === 0) {
      closeParagraph();
      continue;
    }
    if (paragraphStart === null) paragraphStart = line.start;
    paragraphEnd = line.end;
  }
  closeParagraph();
  return { excluded, paragraphs };
}

/** Inline exclusions inside one paragraph: code spans, HTML comments, links, autolinks and bare URLs. */
function inlineExclusions(text: string, from: number, to: number): Range[] {
  const ranges: Range[] = [];
  let index = from;
  while (index < to) {
    const char = text[index]!;
    if (char === "\\") { index += 2; continue; }
    if (char === "`") {
      let run = 1;
      while (text[index + run] === "`") run += 1;
      const fence = "`".repeat(run);
      let search = index + run;
      let close = -1;
      while (search < to) {
        const found = text.indexOf(fence, search);
        if (found < 0 || found >= to) break;
        let length = run;
        while (text[found + length] === "`") length += 1;
        if (length === run) { close = found; break; }
        search = found + length;
      }
      if (close >= 0) {
        ranges.push({ from: index, to: close + run });
        index = close + run;
      } else index += run;
      continue;
    }
    if (text.startsWith("<!--", index)) {
      const close = text.indexOf("-->", index + 4);
      const end = close < 0 ? to : Math.min(to, close + 3);
      ranges.push({ from: index, to: end });
      index = end;
      continue;
    }
    if (char === "<") {
      const auto = /^<[A-Za-z][A-Za-z0-9+.-]{1,31}:[^\s<>]*>/u.exec(text.slice(index, to));
      if (auto !== null) { ranges.push({ from: index, to: index + auto[0].length }); index += auto[0].length; continue; }
    }
    if ((char === "h" || char === "H") && /^https?:\/\//iu.test(text.slice(index, index + 8))
      && (index === from || /[\s(<「『（]/u.test(text[index - 1]!))) {
      let end = index;
      while (end < to && !/[\s<>「」『』（）]/u.test(text[end]!)) end += 1;
      ranges.push({ from: index, to: end });
      index = end;
      continue;
    }
    if (char === "[" && text[index - 1] !== "^") {
      const close = matchBracket(text, index, to, "[", "]");
      if (close >= 0 && text[close + 1] === "(") {
        const paren = matchBracket(text, close + 1, to, "(", ")");
        if (paren >= 0) {
          const start = text[index - 1] === "!" ? index - 1 : index;
          ranges.push({ from: start, to: paren + 1 });
          index = paren + 1;
          continue;
        }
      }
      // Internal links [[target]] are opaque as well.
      if (text[index + 1] === "[") {
        const end = text.indexOf("]]", index + 2);
        if (end >= 0 && end < to) {
          const start = text[index - 1] === "!" ? index - 1 : index;
          ranges.push({ from: start, to: end + 2 });
          index = end + 2;
          continue;
        }
      }
    }
    index += 1;
  }
  return ranges;
}

/** Index of the matching close bracket (counting nesting, honouring backslash escapes), or -1. */
function matchBracket(text: string, open: number, to: number, opener: string, closer: string): number {
  let depth = 0;
  for (let index = open; index < to; index += 1) {
    const char = text[index]!;
    if (char === "\\") { index += 1; continue; }
    if (char === "\n" || char === "\r") {
      // A blank line ends the paragraph; single line breaks are allowed inside notes.
      if (/^(?:\r\n|\r|\n)[ \t]*(?:\r\n|\r|\n)/u.test(text.slice(index, index + 4))) return -1;
    }
    if (char === opener) depth += 1;
    else if (char === closer) {
      depth -= 1;
      if (depth === 0) return index;
    }
  }
  return -1;
}

function insideAny(ranges: readonly Range[], index: number): Range | undefined {
  return ranges.find((range) => index >= range.from && index < range.to);
}

/** `%%` may open after line start, whitespace, punctuation or a non-ASCII character, never after ASCII alphanumerics or `%`. */
function canOpenRetreat(text: string, index: number, lineStart: number): boolean {
  if (index === lineStart) return true;
  const before = text[index - 1]!;
  if (before === "\\" || before === "%") return false;
  return !/[A-Za-z0-9]/u.test(before);
}

function lineStartOf(text: string, index: number): number {
  let start = index;
  while (start > 0 && text[start - 1] !== "\n" && text[start - 1] !== "\r") start -= 1;
  return start;
}

function parseParagraph(text: string, paragraph: Paragraph, spans: SpecialSyntaxSpan[]): void {
  const exclusions = inlineExclusions(text, paragraph.from, paragraph.to);
  const firstLine = text.slice(paragraph.from, paragraph.to);
  const leading = /^[ \t]{0,3}/u.exec(firstLine)![0].length;
  const markerStart = paragraph.from + leading;
  let cursor = paragraph.from;
  if (text.startsWith("%%", markerStart) && !insideAny(exclusions, markerStart)) {
    const close = findRetreatClose(text, markerStart + 2, paragraph.to, exclusions);
    if (close < 0) {
      spans.push({ kind: "retreat-paragraph", from: paragraph.from, to: paragraph.to, markerTo: markerStart + 2 });
      parseInline(text, markerStart + 2, paragraph.to, exclusions, spans, false);
      return;
    }
  }
  parseInline(text, cursor, paragraph.to, exclusions, spans, true);
}

function findRetreatClose(text: string, from: number, to: number, exclusions: readonly Range[]): number {
  let index = from;
  while (index < to) {
    const excluded = insideAny(exclusions, index);
    if (excluded !== undefined) { index = excluded.to; continue; }
    if (text[index] === "\\") { index += 2; continue; }
    if (text.startsWith("%%", index)) return index;
    index += 1;
  }
  return -1;
}

function parseInline(
  text: string,
  from: number,
  to: number,
  exclusions: readonly Range[],
  spans: SpecialSyntaxSpan[],
  allowRetreat: boolean
): void {
  let index = from;
  while (index < to) {
    const excluded = insideAny(exclusions, index);
    if (excluded !== undefined) { index = excluded.to; continue; }
    const char = text[index]!;
    if (char === "\\") { index += 2; continue; }
    if (allowRetreat && char === "%" && text[index + 1] === "%" && canOpenRetreat(text, index, lineStartOf(text, index))) {
      const close = findRetreatClose(text, index + 2, to, exclusions);
      // A lone `%%` at the end of a paragraph (for example after an escaped `\%%`) is not a memo.
      if (close < 0 && text.slice(index + 2, to).trim().length === 0) { index += 2; continue; }
      const end = close < 0 ? to : close + 2;
      spans.push({ kind: "retreat-inline", from: index, to: end, closed: close >= 0 });
      // Notes and ruby inside a memo are still recognised (for display); retreat does not nest.
      parseInline(text, index + 2, close < 0 ? to : close, exclusions, spans, false);
      index = end;
      continue;
    }
    if (char === "^" && text[index + 1] === "[") {
      const close = matchBracket(text, index + 1, to, "[", "]");
      if (close >= 0 && close > index + 2) {
        const first = text[index + 2]!;
        const second = text[index + 3];
        let placement: "default" | "head" | "foot" = "default";
        let literalPrefix = false;
        let bodyFrom = index + 2;
        if ((first === "\"" || first === "_") && second === first) {
          literalPrefix = true;
          bodyFrom = index + 3;
        } else if (first === "\"") {
          placement = "head";
          bodyFrom = index + 3;
        } else if (first === "_") {
          placement = "foot";
          bodyFrom = index + 3;
        }
        spans.push({ kind: "note", from: index, to: close + 1, bodyFrom, bodyTo: close, placement, literalPrefix });
        parseInline(text, bodyFrom, close, exclusions, spans, false);
        index = close + 1;
        continue;
      }
    }
    if (char === "《" && text[index + 1] === "《") {
      const body = /^[^《》\r\n]+(?=》》)/u.exec(text.slice(index + 2, to))?.[0];
      if (body !== undefined) {
        const bodyFrom = index + 2;
        const bodyTo = bodyFrom + body.length;
        spans.push({ kind: "bouten", from: index, to: bodyTo + 2, bodyFrom, bodyTo });
        parseInline(text, bodyFrom, bodyTo, exclusions, spans, false);
        index = bodyTo + 2;
        continue;
      }
    }
    if (char === "~" || char === "=" || char === "<") {
      const mark = parseMark(text, index, to, exclusions);
      if (mark !== null) {
        spans.push(mark);
        parseInline(text, mark.bodyFrom, mark.bodyTo, exclusions, spans, allowRetreat);
        index = mark.to;
        continue;
      }
    }
    if (char === "(") {
      const ruby = parseRuby(text, index, to, exclusions);
      if (ruby !== null) {
        spans.push(ruby);
        index = ruby.to;
        continue;
      }
    }
    index += 1;
  }
}

/** `a == b` and `x==1 && y==2` stay text: a mark stands against its words, and `==` not between two ASCII words. */
function parseMark(text: string, open: number, to: number, exclusions: readonly Range[]): Extract<SpecialSyntaxSpan, { kind: "mark" }> | null {
  const mark: TextMark = text[open] === "~" ? "strike" : text[open] === "=" ? "highlight" : "underline";
  const marks = TEXT_MARKS[mark];
  if (!text.startsWith(marks.open, open)) return null;
  const bodyFrom = open + marks.open.length;
  const sign = mark === "underline" ? "" : marks.open[0]!;
  if (sign !== "" && (text[bodyFrom] === sign || text[open - 1] === sign || /\s/u.test(text[bodyFrom] ?? " "))) return null;
  if (mark === "highlight" && /[A-Za-z0-9_)\]]/u.test(text[open - 1] ?? " ") && /[A-Za-z0-9_("'-]/u.test(text[bodyFrom] ?? " ")) return null;
  for (let index = bodyFrom; index < to && text[index] !== "\n" && text[index] !== "\r";) {
    const excluded = insideAny(exclusions, index);
    if (excluded !== undefined) { index = excluded.to; continue; }
    if (text[index] === "\\") { index += 2; continue; }
    if (index > bodyFrom && text.startsWith(marks.close, index)) {
      if (sign === "") return { kind: "mark", mark, from: open, to: index + marks.close.length, bodyFrom, bodyTo: index };
      let run = marks.close.length;
      while (text[index + run] === sign) run += 1;
      if (run === marks.close.length && !/\s/u.test(text[index - 1]!)) return { kind: "mark", mark, from: open, to: index + run, bodyFrom, bodyTo: index };
      index += run;
      continue;
    }
    index += 1;
  }
  return null;
}

function parseRuby(text: string, open: number, to: number, exclusions: readonly Range[]): SpecialSyntaxSpan | null {
  const baseFrom = open + 1;
  let baseTo = baseFrom;
  while (baseTo < to && text[baseTo] !== ")") {
    if (/[()\[\]\r\n]/u.test(text[baseTo]!)) return null;
    baseTo += 1;
  }
  if (baseTo >= to || baseTo === baseFrom || baseTo - baseFrom > MAX_RUBY_BASE) return null;
  if (text[baseTo + 1] !== "[") return null;
  const rubyFrom = baseTo + 2;
  if (insideAny(exclusions, baseTo + 1) !== undefined) return null;
  let rubyTo = rubyFrom;
  while (rubyTo < to && text[rubyTo] !== "]") {
    if (/[\[\r\n]/u.test(text[rubyTo]!)) return null;
    rubyTo += 1;
  }
  if (rubyTo >= to || rubyTo === rubyFrom || rubyTo - rubyFrom > MAX_RUBY_TEXT) return null;
  // `(a)[b](c)` is text followed by a link, `(a)[b][c]` a reference link: neither is ruby.
  if (text[rubyTo + 1] === "(" || text[rubyTo + 1] === "[") return null;
  const base = text.slice(baseFrom, baseTo);
  if (base.trim().length === 0) return null;
  const rawRuby = text.slice(rubyFrom, rubyTo);
  const segments = rawRuby.split("|");
  const mono = segments.length > 1 && segments.length === Array.from(base).length && segments.every((part) => part.length > 0);
  return {
    kind: "ruby",
    from: open,
    to: rubyTo + 1,
    base,
    ruby: mono ? segments : [segments.join("")],
    mono,
    baseFrom,
    baseTo,
    rubyFrom,
    rubyTo
  };
}

export function parseSpecialSyntax(text: string): SpecialSyntaxSpan[] {
  const spans: SpecialSyntaxSpan[] = [];
  const { paragraphs } = blocks(text);
  for (const paragraph of paragraphs) parseParagraph(text, paragraph, spans);
  return spans.sort((left, right) => left.from - right.from || right.to - left.to);
}

/** Front matter and fenced code, blank lines in them included. */
export function literalBlocks(text: string): readonly { readonly from: number; readonly to: number }[] {
  return blocks(text).excluded;
}

/** The paragraphs outside front matter and fenced code, with what stays literal inside each. For the text commands. */
export function syntaxParagraphs(text: string): readonly { readonly from: number; readonly to: number; readonly literal: readonly Range[] }[] {
  return blocks(text).paragraphs.map((paragraph) => ({ ...paragraph, literal: inlineExclusions(text, paragraph.from, paragraph.to) }));
}

/** The text of a note body with a doubled literal prefix collapsed. */
export function noteBody(text: string, span: Extract<SpecialSyntaxSpan, { kind: "note" }>): string {
  return text.slice(span.bodyFrom, span.bodyTo);
}

/**
 * Remove retreated paragraphs and memos for every export format. A removed paragraph also takes one following
 * line break, so the surrounding paragraphs keep a single blank line between them.
 */
export function stripRetreatForExport(text: string): string {
  const removals: Range[] = [];
  for (const span of parseSpecialSyntax(text)) {
    if (span.kind === "retreat-paragraph") {
      let to = span.to;
      if (text[to] === "\r" && text[to + 1] === "\n") to += 2;
      else if (text[to] === "\n" || text[to] === "\r") to += 1;
      // Also drop the blank line that separated it from the next paragraph.
      const blank = /^[ \t]*(?:\r\n|\r|\n)/u.exec(text.slice(to));
      if (blank !== null) to += blank[0].length;
      removals.push({ from: span.from, to });
    } else if (span.kind === "retreat-inline") {
      removals.push({ from: span.from, to: span.to });
    }
  }
  if (removals.length === 0) return text;
  let output = "";
  let cursor = 0;
  for (const range of removals.sort((left, right) => left.from - right.from)) {
    if (range.from < cursor) continue;
    output += text.slice(cursor, range.from);
    cursor = range.to;
  }
  return output + text.slice(cursor);
}

/**
 * Plain-text projection for Pandoc (DOCX): notes become Pandoc inline notes without the placement prefix,
 * ruby becomes `親（るび）`, 傍点 a span with the character style "Bouten". Retreat must already be stripped.
 */
export function prepareSpecialSyntaxForPandoc(text: string): string {
  const spans = parseSpecialSyntax(text).filter((span) => span.kind === "note" || span.kind === "ruby" || span.kind === "bouten" || span.kind === "mark");
  return rewrite(text, spans, (span, inner) => {
    if (span.kind === "ruby") return `${span.base}（${span.ruby.join("")}）`;
    if (span.kind === "note") return `^[${inner}]`;
    if (span.kind === "bouten") return `[${inner}]{custom-style="Bouten"}`;
    if (span.kind === "mark") return span.mark === "strike" ? `~~${inner}~~` : `[${inner}]{.${span.mark === "underline" ? "underline" : "mark"}}`;
    return text.slice(span.from, span.to);
  });
}

/**
 * Rewrite nested spans from the inside out. `inner` is the already rewritten body of a note, 傍点 or a mark.
 */
export function rewrite(
  text: string,
  spans: readonly SpecialSyntaxSpan[],
  render: (span: SpecialSyntaxSpan, inner: string) => string,
  from = 0,
  to = text.length
): string {
  let output = "";
  let cursor = from;
  const top = spans.filter((span) => span.from >= from && span.to <= to)
    .filter((span, _index, list) => !list.some((other) => other !== span && other.from <= span.from && other.to >= span.to && (other.from < span.from || other.to > span.to)));
  for (const span of top.sort((left, right) => left.from - right.from)) {
    if (span.from < cursor) continue;
    output += text.slice(cursor, span.from);
    const inner = span.kind === "note" || span.kind === "bouten" || span.kind === "mark"
      ? rewrite(text, spans.filter((other) => other !== span), render, span.bodyFrom, span.bodyTo)
      : "";
    output += render(span, inner);
    cursor = span.to;
  }
  return output + text.slice(cursor, to);
}

/** Put 傍点 on the selection, or take them off when it is (or lies inside) a `《《…》》`. */
export function toggleBouten(text: string, selection: { readonly start: number; readonly end: number }): TextEditProposal | null {
  const { start, end } = selection;
  if (start >= end) return null;
  for (const span of parseSpecialSyntax(text)) {
    if (span.kind !== "bouten" || span.from > start || span.to < end) continue;
    const inner = text.slice(span.bodyFrom, span.bodyTo);
    return { range: { start: span.from, end: span.to }, replacement: inner, selection: { start: span.from, end: span.from + inner.length } };
  }
  const replacement = `《《${text.slice(start, end)}》》`;
  const next = text.slice(0, start) + replacement + text.slice(end);
  // Only when it reads back as 傍点: not across lines, in code or around another one.
  if (!parseSpecialSyntax(next).some((span) => span.kind === "bouten" && span.from === start && span.to === start + replacement.length)) return null;
  return { range: { start, end }, replacement, selection: { start: start + 2, end: end + 2 } };
}

const FULL_WIDTH_START = 0xff01;
const FULL_WIDTH_END = 0xff5e;

/**
 * Half-width conversion (#120 §3): full-width ASCII variants U+FF01..FF5E become ASCII, 「」 become [].
 * `。`, `、`, the ideographic space and characters without an ASCII counterpart are unchanged.
 */
export function toHalfWidth(text: string): string {
  let output = "";
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (code >= FULL_WIDTH_START && code <= FULL_WIDTH_END) output += String.fromCodePoint(code - 0xfee0);
    else if (char === "「") output += "[";
    else if (char === "」") output += "]";
    else output += char;
  }
  return output;
}

export interface TextEditProposal {
  readonly range: { readonly start: number; readonly end: number };
  readonly replacement: string;
  readonly selection: { readonly start: number; readonly end: number };
}

/**
 * The `%%` toggle (#120 §1). A collapsed cursor or a selection that covers whole lines toggles paragraph
 * retreat on every paragraph it touches; a selection inside one line toggles `%%…%%` around it.
 */
export function toggleRetreat(text: string, selection: { readonly start: number; readonly end: number }): TextEditProposal | null {
  const start = Math.max(0, Math.min(selection.start, selection.end));
  const end = Math.min(text.length, Math.max(selection.start, selection.end));
  const lineStart = lineStartOf(text, start);
  let lineEnd = end;
  while (lineEnd < text.length && text[lineEnd] !== "\n" && text[lineEnd] !== "\r") lineEnd += 1;
  const selected = text.slice(start, end);
  const singleLine = !/[\r\n]/u.test(selected);
  const coversLine = start === lineStart && (end === lineEnd || /[\r\n]$/u.test(selected));
  if (start !== end && singleLine && !coversLine) {
    // Inline memo: unwrap when the selection is exactly a memo or sits inside one.
    for (const span of parseSpecialSyntax(text)) {
      if (span.kind !== "retreat-inline" || !span.closed) continue;
      if (span.from <= start && span.to >= end) {
        const inner = text.slice(span.from + 2, span.to - 2);
        return { range: { start: span.from, end: span.to }, replacement: inner, selection: { start: span.from, end: span.from + inner.length } };
      }
    }
    if (selected.startsWith("%%") && selected.endsWith("%%") && selected.length >= 4) {
      const inner = selected.slice(2, -2);
      return { range: { start, end }, replacement: inner, selection: { start, end: start + inner.length } };
    }
    return { range: { start, end }, replacement: `%%${selected}%%`, selection: { start, end: end + 4 } };
  }
  // Paragraph retreat over every paragraph the selection touches.
  const { paragraphs } = blocks(text);
  const touched = paragraphs.filter((paragraph) => paragraph.to >= start && paragraph.from <= Math.max(start, end - (end > start ? 1 : 0)));
  if (touched.length === 0) return null;
  const spans = parseSpecialSyntax(text);
  const retreated = (paragraph: Paragraph): boolean => spans.some((span) => span.kind === "retreat-paragraph" && span.from === paragraph.from);
  const remove = touched.every(retreated);
  const rangeStart = touched[0]!.from;
  const rangeEnd = touched[touched.length - 1]!.to;
  let replacement = "";
  let cursor = rangeStart;
  let delta = 0;
  let firstDelta = 0;
  touched.forEach((paragraph, index) => {
    replacement += text.slice(cursor, paragraph.from);
    const body = text.slice(paragraph.from, paragraph.to);
    const leading = /^[ \t]{0,3}/u.exec(body)![0];
    let next: string;
    if (remove) {
      next = leading + body.slice(leading.length).replace(/^%% ?/u, "");
    } else if (retreated(paragraph)) {
      next = body;
    } else {
      next = `${leading}%%${body.slice(leading.length)}`;
    }
    if (index === 0) firstDelta = next.length - body.length;
    delta += next.length - body.length;
    replacement += next;
    cursor = paragraph.to;
  });
  const nextStart = Math.max(rangeStart, start + firstDelta);
  const nextEnd = start === end ? nextStart : Math.max(nextStart, end + delta);
  return { range: { start: rangeStart, end: rangeEnd }, replacement, selection: { start: nextStart, end: nextEnd } };
}
