import {
  literalBlocks,
  parseSpecialSyntax,
  syntaxParagraphs,
  type SpecialSyntaxSpan,
  type TextMark
} from "../features/special-syntax/shared/special-syntax";
import { collectMarkdownTables } from "./markdown-table-commands";

export interface MarkdownCommandResult {
  readonly text: string;
  readonly changed: boolean;
}

export const TABLE_SEPARATOR_ROW = /^[ \t]*\|?[ \t]*:?-{3,}:?[ \t]*(?:\|[ \t]*:?-{3,}:?[ \t]*)*\|?[ \t]*$/u;
const COMMENT_ONLY_LINE = /^[ \t]*(?:<!--(?:(?!<!--|-->)[\s\S])*-->[ \t]*)+$/u;

export function isProtectedBlockLine(
  text: string,
  lineFrom: number,
  lineTo: number,
  literals: readonly { readonly from: number; readonly to: number }[] = literalBlocks(text),
  tables: readonly { readonly start: number; readonly end: number }[] = collectMarkdownTables(text)
): boolean {
  if (literals.some((range) => lineFrom >= range.from && lineTo <= range.to)) return true;
  if (tables.some((table) => lineFrom < table.end && lineTo > table.start)) return true;
  const line = text.slice(lineFrom, lineTo).replace(/^\uFEFF/u, "");
  return COMMENT_ONLY_LINE.test(line);
}

export function straddlesProtectedSpan(
  text: string,
  from: number,
  to: number,
  spans: readonly SpecialSyntaxSpan[] = parseSpecialSyntax(text),
  paragraphs: ReturnType<typeof syntaxParagraphs> = syntaxParagraphs(text),
  options: { readonly sameMark?: TextMark } = {}
): boolean {
  const paragraph = paragraphs.find((entry) => from >= entry.from && to <= entry.to);
  if (paragraph === undefined) return true;
  // Code and markers may sit whole inside what gets the signs; an edge in the middle of one would break it.
  let outside = "";
  let cursor = from;
  let onlyMarkers = false;
  for (const literal of paragraph.literal) {
    if (from >= literal.to || to <= literal.from) continue;
    if (from > literal.from || to < literal.to) return true;
    if (text[literal.from] !== "`") onlyMarkers = true;
    outside += text.slice(cursor, literal.from);
    cursor = literal.to;
  }
  // A marker with nothing written beside it takes no signs (a quotation on a line of its own stays one).
  if (onlyMarkers && (outside + text.slice(cursor, to)).trim().length === 0) return true;
  for (const span of spans) {
    if (to <= span.from || from >= span.to) continue;
    if (span.kind === "mark" && span.mark === options.sameMark) continue;
    if (span.kind === "ruby") {
      if (!(from <= span.from && to >= span.to)) return true;
      continue;
    }
    if (span.kind === "retreat-paragraph") {
      if (from < span.markerTo) return true;
      continue;
    }
    if (span.kind === "retreat-inline") {
      if (from <= span.from && to >= span.to) continue;
      if (from >= span.from + 2 && (!span.closed || to <= span.to - 2)) continue;
      return true;
    }
    if (from <= span.from && to >= span.to) continue;
    if (from >= span.bodyFrom && to <= span.bodyTo) continue;
    return true;
  }
  return false;
}

function lineBounds(text: string, start: number, end: number): { start: number; end: number } {
  const from = Math.max(0, text.lastIndexOf("\n", Math.max(0, start - 1)) + 1);
  const after = text.indexOf("\n", Math.max(end, start));
  return { start: from, end: after < 0 ? text.length : after };
}

function lineRanges(text: string, from: number, to: number): { from: number; to: number }[] {
  const ranges: { from: number; to: number }[] = [];
  let cursor = from;
  for (;;) {
    const breakAt = text.indexOf("\n", cursor);
    const lineEnd = breakAt < 0 || breakAt > to ? to : breakAt;
    ranges.push({ from: cursor, to: lineEnd });
    if (lineEnd >= to) return ranges;
    cursor = lineEnd + 1;
  }
}

function replaceRange(text: string, start: number, end: number, replacement: string): MarkdownCommandResult {
  const next = `${text.slice(0, start)}${replacement}${text.slice(end)}`;
  return { text: next, changed: next !== text };
}

export function setBlockStyle(text: string, start: number, end: number, level: number): MarkdownCommandResult {
  const bom = text.startsWith("\uFEFF") ? 1 : 0;
  const bounds = lineBounds(text, start, end);
  const literals = literalBlocks(text);
  const tables = collectMarkdownTables(text);
  if (lineRanges(text, bounds.start, bounds.end).some((line) => isProtectedBlockLine(text, line.from, line.to, literals, tables))) {
    return { text, changed: false };
  }
  const effectiveStart = bounds.start === 0 ? bom : bounds.start;
  const lines = text.slice(effectiveStart, bounds.end).split("\n");
  const prefix = level === 0 ? "" : `${"#".repeat(level)} `;
  const formatted = lines.map((line) => `${prefix}${line.replace(/^#{1,6}\s+/u, "")}`).join("\n");
  return replaceRange(text, effectiveStart, bounds.end, formatted);
}

export interface HeadingCycleEdit {
  readonly range: { readonly start: number; readonly end: number };
  readonly replacement: string;
  /** The same caret or selection after the edit, so the next press works on the same lines. */
  readonly selection: { readonly start: number; readonly end: number };
}

/** Body → heading 1 → 2 … 6 → body. The first line with text decides; blank lines between are left alone. */
export function cycleHeading(text: string, start: number, end: number): HeadingCycleEdit {
  // A BOM before the first line is not part of it.
  const bom = text.startsWith("\uFEFF") ? 1 : 0;
  const from = Math.max(bom, start === 0 ? 0 : text.lastIndexOf("\n", start - 1) + 1);
  // A selection that ends at the head of a line does not include that line.
  const last = end > start && text[end - 1] === "\n" ? end - 1 : end;
  const after = text.indexOf("\n", Math.max(last, from));
  const to = after < 0 ? text.length : after;
  const literals = literalBlocks(text);
  const tables = collectMarkdownTables(text);
  const touched = lineRanges(text, from, to);
  if (touched.some((line) => (touched.length === 1 || text.slice(line.from, line.to).trim().length > 0)
    && isProtectedBlockLine(text, line.from, line.to, literals, tables))) {
    return { range: { start, end }, replacement: text.slice(start, end), selection: { start, end } };
  }
  const lines = text.slice(from, to).split("\n");
  const prefix = /^(#{1,6})(?:[ \t]+|(?=\r?$))/u;
  const deciding = lines.find((line) => line.trim().length > 0) ?? "";
  const level = ((prefix.exec(deciding)?.[1]!.length ?? 0) + 1) % 7;
  const mark = level === 0 ? "" : `${"#".repeat(level)} `;
  const move = (offset: number): number => {
    let moved = offset;
    let lineStart = from;
    for (const line of lines) {
      if (offset < lineStart) break;
      if (lines.length === 1 || line.trim().length > 0) {
        const old = prefix.exec(line)?.[0].length ?? 0;
        moved += offset - lineStart < old ? mark.length - (offset - lineStart) : mark.length - old;
      }
      lineStart += line.length + 1;
    }
    return moved;
  };
  const replacement = lines.map((line) => (lines.length === 1 || line.trim().length > 0 ? `${mark}${line.replace(prefix, "")}` : line)).join("\n");
  return { range: { start: from, end: to }, replacement, selection: { start: move(start), end: move(end) } };
}

export function toggleInline(text: string, start: number, end: number, token: "**" | "*" | "`"): MarkdownCommandResult {
  const selection = text.slice(start, end);
  if (selection.length === 0) return { text, changed: false };
  const tables = collectMarkdownTables(text);
  const inTable = tables.some((table) => start < table.end && end > table.start);
  if (inTable) {
    if (/(?<!\\)\|/u.test(selection)) return { text, changed: false };
    const line = lineBounds(text, start, end);
    if (TABLE_SEPARATOR_ROW.test(text.slice(line.start, line.end))) return { text, changed: false };
  }
  if (straddlesProtectedSpan(text, start, end)) {
    return { text, changed: false };
  }
  const unwraps = selection.startsWith(token) && selection.endsWith(token) && selection.length >= token.length * 2;
  if (token === "`" && !unwraps && selection.includes("`")) return { text, changed: false };
  const wrapped = selection.startsWith(token) && selection.endsWith(token) && selection.length >= token.length * 2
    ? selection.slice(token.length, -token.length)
    : `${token}${selection}${token}`;
  return replaceRange(text, start, end, wrapped);
}

export function toggleLinePrefix(text: string, start: number, end: number, prefix: "- " | "1. " | "> "): MarkdownCommandResult {
  const bom = text.startsWith("\uFEFF") ? 1 : 0;
  const bounds = lineBounds(text, start, end);
  const literals = literalBlocks(text);
  const tables = collectMarkdownTables(text);
  if (lineRanges(text, bounds.start, bounds.end).some((line) => isProtectedBlockLine(text, line.from, line.to, literals, tables))) {
    return { text, changed: false };
  }
  const effectiveStart = bounds.start === 0 ? bom : bounds.start;
  const lines = text.slice(effectiveStart, bounds.end).split("\n");
  const allPrefixed = lines.every((line) => line.startsWith(prefix));
  return replaceRange(text, effectiveStart, bounds.end, lines.map((line) => allPrefixed ? line.slice(prefix.length) : `${prefix}${line}`).join("\n"));
}

export function insertLink(text: string, start: number, end: number, type: "internal" | "external", target?: string): MarkdownCommandResult {
  const label = text.slice(start, end) || (type === "internal" ? "link" : "link");
  const replacement = type === "internal"
    ? `[[${target?.trim() || "target"}|${label}]]`
    : `[${label}](${target?.trim() || "https://"})`;
  return replaceRange(text, start, end, replacement);
}

/**
 * The part of `after` that differs, and where the caret or the selection goes: a caret stays at its character, and a
 * selection keeps what it held with the marks put around it, so the same command again takes them off.
 */
export function changedPart(before: string, after: string, selection: { readonly start: number; readonly end: number }) {
  let start = 0;
  while (start < before.length && start < after.length && before[start] === after[start]) start += 1;
  let tail = 0;
  while (tail < before.length - start && tail < after.length - start && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail += 1;
  const from = Math.min(start, selection.start);
  const end = Math.max(from, selection.end + after.length - before.length);
  return {
    range: { start, end: before.length - tail },
    replacement: after.slice(start, after.length - tail),
    selection: { start: selection.start === selection.end ? end : from, end }
  };
}
