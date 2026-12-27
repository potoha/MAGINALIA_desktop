/** The text side of the formats (NTB-03): pure functions from a text and a selection to one edit. */
import { matchEmphasis } from "../../../renderer/markdown-inline";
import { changedPart, isProtectedBlockLine, straddlesProtectedSpan, TABLE_SEPARATOR_ROW } from "../../../renderer/markdown-commands";
import { blockPadding } from "../../../renderer/block-line-ending";
import { collectMarkdownTables } from "../../../renderer/markdown-table-commands";
import { literalBlocks, parseSpecialSyntax, syntaxParagraphs, TEXT_MARKS, type TextEditProposal, type TextMark } from "../../special-syntax/shared/special-syntax";

export interface TextRange { readonly start: number; readonly end: number }
export interface Cut { readonly from: number; readonly to: number }

/** What makes a line a heading, a quotation or a list item; formats go after it. */
export const BLOCK_PREFIX = /^[ \t]*(?:(?:#{1,6}|>|[-*+]|\d+\.)[ \t]+(?:\[[ xX]\][ \t]+)?|>)*/u;

/** The lines a range touches, without their line breaks. */
export function linesOf(text: string, range: TextRange): Cut[] {
  let from = range.start;
  while (from > 0 && !/[\r\n]/u.test(text[from - 1]!)) from -= 1;
  const lines: Cut[] = [];
  for (;;) {
    let to = from;
    while (to < text.length && !/[\r\n]/u.test(text[to]!)) to += 1;
    lines.push({ from, to });
    const next = text.startsWith("\r\n", to) ? to + 2 : to + 1;
    if (to >= text.length || next > text.length || next >= Math.max(range.end, range.start + 1)) return lines;
    from = next;
  }
}

export function without(text: string, cuts: readonly Cut[]): string {
  let output = "";
  let cursor = 0;
  for (const cut of [...cuts].sort((left, right) => left.from - right.from)) {
    if (cut.from < cursor) continue;
    output += text.slice(cursor, cut.from);
    cursor = cut.to;
  }
  return output + text.slice(cursor);
}

const edit = (text: string, next: string, selection: TextRange): TextEditProposal | null => (next === text ? null : changedPart(text, next, selection));

/** Put a mark on the selection, line by line, or take it off when all of it is marked. */
export function toggleTextMark(text: string, selection: TextRange, mark: TextMark): TextEditProposal | null {
  if (selection.start >= selection.end) return null;
  const { open, close } = TEXT_MARKS[mark];
  const marked = parseSpecialSyntax(text).flatMap((span) => (span.kind === "mark" && span.mark === mark ? [span] : []));
  const parts = linesOf(text, selection).flatMap((line) => {
    const prefix = BLOCK_PREFIX.exec(text.slice(line.from, line.to))![0].length;
    let from = Math.max(selection.start, line.from + prefix);
    let to = Math.min(selection.end, line.to);
    while (from < to && /\s/u.test(text[from]!)) from += 1;
    while (to > from && /\s/u.test(text[to - 1]!)) to -= 1;
    return from < to ? [{ from, to, around: marked.find((span) => span.from <= from && span.to >= to) }] : [];
  });
  if (parts.length === 0) return null;
  const only = parts.length === 1 ? parts[0]! : null;
  if (parts.every((part) => part.around !== undefined)) {
    const spans = [...new Set(parts.map((part) => part.around!))];
    const next = without(text, spans.flatMap((span) => [{ from: span.from, to: span.bodyFrom }, { from: span.bodyTo, to: span.to }]));
    if (only === null) return edit(text, next, selection);
    const span = spans[0]!;
    const start = Math.max(span.bodyFrom, only.from) - open.length;
    return { ...changedPart(text, next, selection), selection: { start, end: Math.min(span.bodyTo, only.to) - open.length } };
  }
  const spans = parseSpecialSyntax(text);
  const paragraphs = syntaxParagraphs(text);
  const tables = collectMarkdownTables(text);
  let next = text;
  let last: { from: number; to: number } | null = null;
  for (const part of [...parts].reverse()) {
    if (part.around !== undefined) continue;
    const inTable = tables.some((table) => part.from < table.end && part.to > table.start);
    if (inTable) {
      if (/(?<!\\)\|/u.test(text.slice(part.from, part.to))) return null;
      const [partLine] = linesOf(text, { start: part.from, end: part.from });
      if (partLine !== undefined && TABLE_SEPARATOR_ROW.test(text.slice(partLine.from, partLine.to))) return null;
    }
    if (straddlesProtectedSpan(text, part.from, part.to, spans, paragraphs, { sameMark: mark })) return null;
    const inside = marked.filter((span) => span.from >= part.from && span.to <= part.to)
      .flatMap((span) => [{ from: span.from - part.from, to: span.bodyFrom - part.from }, { from: span.bodyTo - part.from, to: span.to - part.from }]);
    const body = without(text.slice(part.from, part.to), inside);
    next = next.slice(0, part.from) + open + body + close + next.slice(part.to);
    // Only when it reads back as the mark: not in code, and not over the edge of another one.
    if (!parseSpecialSyntax(next).some((span) => span.kind === "mark" && span.mark === mark && span.from === part.from && span.bodyTo === part.from + open.length + body.length)) return null;
    last = { from: part.from + open.length, to: part.from + open.length + body.length };
  }
  const plan = changedPart(text, next, selection);
  return only === null || last === null ? plan : { ...plan, selection: { start: last.from, end: last.to } };
}

/** The pairs of signs that only format: bold, emphasis, marks and code spans. */
export function formatPairs(text: string): { readonly open: Cut; readonly close: Cut }[] {
  const pairs = parseSpecialSyntax(text).flatMap((span) => (span.kind === "mark" ? [{ open: { from: span.from, to: span.bodyFrom }, close: { from: span.bodyTo, to: span.to } }] : []));
  for (const paragraph of syntaxParagraphs(text)) {
    // What stays literal is hidden from the search, so a sign in it neither opens nor closes.
    let shown = text.slice(paragraph.from, paragraph.to);
    for (const range of paragraph.literal) {
      const from = range.from - paragraph.from;
      const to = range.to - paragraph.from;
      shown = shown.slice(0, from) + "x".repeat(to - from) + shown.slice(to);
      if (text[range.from] !== "`") continue;
      const run = /^`+/u.exec(text.slice(range.from))![0].length;
      pairs.push({ open: { from: range.from, to: range.from + run }, close: { from: range.to - run, to: range.to } });
    }
    const scan = (from: number, to: number): void => {
      for (let index = from; index < to;) {
        if (shown[index] === "\\") { index += 2; continue; }
        const found = matchEmphasis(shown.slice(index, to));
        // `* item` is a list, not an emphasis.
        if (found === null || /^\s/u.test(found.body)) { index += 1; continue; }
        const bodyFrom = index + found.mark.length;
        const bodyTo = bodyFrom + found.body.length;
        const at = (value: number): number => value + paragraph.from;
        pairs.push({ open: { from: at(index), to: at(bodyFrom) }, close: { from: at(bodyTo), to: at(bodyTo + found.mark.length) } });
        scan(bodyFrom, bodyTo);
        index = bodyTo + found.mark.length;
      }
    };
    scan(0, shown.length);
  }
  return pairs;
}

/** Take the format signs off every pair the selection touches; the words stay. */
export function clearFormatting(text: string, selection: TextRange): TextEditProposal | null {
  if (selection.start >= selection.end) return null;
  const cuts = formatPairs(text).filter((pair) => pair.open.from < selection.end && pair.close.to > selection.start).flatMap((pair) => [pair.open, pair.close]);
  if (cuts.length === 0) return null;
  const before = (offset: number): number => cuts.reduce((sum, cut) => sum + Math.max(0, Math.min(cut.to, offset) - Math.min(cut.from, offset)), 0);
  const next = without(text, cuts);
  return { ...changedPart(text, next, selection), selection: { start: selection.start - before(selection.start), end: selection.end - before(selection.end) } };
}

/** Lines that must stay as they are: front matter and fenced code. */
export function isLiteralLine(text: string, line: Cut, paragraphs = syntaxParagraphs(text)): boolean {
  return text.slice(line.from, line.to).trim().length > 0 && !paragraphs.some((paragraph) => line.from >= paragraph.from && line.to <= paragraph.to);
}

const TASK = /^([ \t]*)[-*+][ \t]+\[[ xX]\](?:[ \t]+|$)/u;

export function toggleChecklist(text: string, selection: TextRange): TextEditProposal | null {
  const literals = literalBlocks(text);
  const tables = collectMarkdownTables(text);
  const touched = linesOf(text, selection);
  const lines = touched.length === 1 ? touched : touched.filter((line) => text.slice(line.from, line.to).trim().length > 0);
  if (lines.length === 0 || lines.some((line) => isProtectedBlockLine(text, line.from, line.to, literals, tables))) return null;
  const lineText = (line: Cut): string => (line.from === 0 ? text.slice(line.from, line.to).replace(/^\uFEFF/u, "") : text.slice(line.from, line.to));
  const remove = lines.every((line) => TASK.test(lineText(line)));
  let next = text;
  for (const line of [...lines].reverse()) {
    const raw = text.slice(line.from, line.to);
    const bom = line.from === 0 && raw.startsWith("\uFEFF") ? "\uFEFF" : "";
    const old = bom === "" ? raw : raw.slice(1);
    const made = remove ? old.replace(TASK, "$1") : TASK.test(old) ? old : old.replace(/^([ \t]*)(?:[-*+][ \t]+|\d+\.[ \t]+)?/u, "$1- [ ] ");
    next = next.slice(0, line.from) + bom + made + next.slice(line.to);
  }
  return edit(text, next, selection);
}

/** `---` with a blank line on both sides. At the top of a file it would read as front matter, so a line stays above it. */
export function insertHorizontalRule(text: string, selection: TextRange): TextEditProposal | null {
  const at = selection.end;
  const [line] = linesOf(text, { start: at, end: at });
  if (isLiteralLine(text, line!) || collectMarkdownTables(text).some((table) => at > table.start && at < table.end)) return null;
  const eol = text.includes("\r\n") ? "\r\n" : "\n";
  const { prefix, suffix } = blockPadding(text.slice(0, at), text.slice(at), eol);
  const lead = text.slice(0, at).trim().length === 0 && at === 0 ? eol : prefix;
  const replacement = `${lead}---${suffix === "" && at === text.length ? `${eol}${eol}` : suffix}`;
  // Past the blank line under the rule, also when the file already had it.
  const under = at + lead.length + 3;
  const next = text.slice(0, at) + replacement + text.slice(at);
  const caret = under + /^(?:\r?\n){0,2}/u.exec(next.slice(under))![0].length;
  return { range: { start: at, end: at }, replacement, selection: { start: caret, end: caret } };
}
