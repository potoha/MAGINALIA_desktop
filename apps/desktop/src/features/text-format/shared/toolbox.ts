/** The toolbox (NTB-04): tidying the selected text. Code, quotation markers, links and the signs that begin a line are never touched. */
import { changedPart } from "../../../renderer/markdown-commands";
import { isMarkdownRule, parseMarkdownHeading, parseMarkdownListItem } from "../../../renderer/markdown-structure";
import { collectMarkdownTables } from "../../../renderer/markdown-table-commands";
import { isMasked, maskMarkup } from "../../number-notation/shared/mask";
import { literalBlocks, type TextEditProposal } from "../../special-syntax/shared/special-syntax";
import { BLOCK_PREFIX, linesOf, type TextRange } from "./format";

interface Change extends TextRange { readonly insert: string }
type Tidy = (text: string, selection: TextRange) => TextEditProposal | null;

const SPACES = /[ \t\u3000]+/gu;
const asciiGraphic = (char: string | undefined): boolean => char !== undefined && /^[!-~]$/u.test(char);

/** `changes` are in order and inside the selection. The same words stay selected. */
function rewritten(text: string, selection: TextRange, changes: readonly Change[]): TextEditProposal | null {
  const real = changes.filter((change) => text.slice(change.start, change.end) !== change.insert);
  if (real.length === 0) return null;
  let next = "";
  let cursor = 0;
  for (const change of real) {
    next += text.slice(cursor, change.start) + change.insert;
    cursor = change.end;
  }
  next += text.slice(cursor);
  return { ...changedPart(text, next, selection), selection: { start: selection.start, end: selection.end + next.length - text.length } };
}

/** Where a tidy may work: true for a character of ordinary text. */
function proseOf(text: string): (offset: number) => boolean {
  const masked = maskMarkup(text);
  const signs = new Uint8Array(text.length);
  for (const pattern of [/!?\[\[[^\]\n]*\]\]/gu, /\^\[["_]?/gu]) for (const match of text.matchAll(pattern)) signs.fill(1, match.index, match.index + match[0].length);
  for (const line of linesOf(text, { start: 0, end: text.length })) {
    const prefix = BLOCK_PREFIX.exec(text.slice(line.from, line.to))![0];
    if (prefix.trim().length > 0) signs.fill(1, line.from, line.from + prefix.length);
  }
  return (offset) => signs[offset] === 0 && !isMasked(masked[offset]);
}

function spaceRuns(text: string, selection: TextRange): { readonly start: number; readonly end: number }[] {
  const prose = proseOf(text);
  return [...text.slice(selection.start, selection.end).matchAll(SPACES)]
    .map((match) => ({ start: selection.start + match.index, end: selection.start + match.index + match[0].length }))
    .filter((run) => { for (let at = run.start; at < run.end; at += 1) if (!prose(at)) return false; return true; });
}
const lineEnds = (text: string, offset: number): boolean => offset >= text.length || /[\r\n]/u.test(text[offset]!);
const lineBegins = (text: string, offset: number): boolean => offset === 0 || /[\r\n]/u.test(text[offset - 1]!);

/** 全角にする: `ABC123` → `ＡＢＣ１２３`. */
export const toFullWidth: Tidy = (text, selection) => {
  const prose = proseOf(text);
  const changes: Change[] = [];
  for (let at = selection.start; at < selection.end; at += 1) {
    if (/[A-Za-z0-9]/u.test(text[at]!) && prose(at)) changes.push({ start: at, end: at + 1, insert: String.fromCharCode(text.charCodeAt(at) + 0xfee0) });
  }
  return rewritten(text, selection, changes);
};

/** 空行を削除. The one above a rule stays: without it the rule belongs to the text. */
export const removeBlankLines: Tidy = (text, selection) => {
  const literal = literalBlocks(text);
  const lines = linesOf(text, selection);
  const all = lines.map((line, index) => ({ ...line, next: lines[index + 1]?.from ?? Math.min(text.length, line.to + (text.startsWith("\r\n", line.to) ? 2 : 1)) }));
  const changes = all.flatMap((line, index): Change[] => {
    if (/[^ \t\u3000]/u.test(text.slice(line.from, line.to)) || line.from < selection.start || line.next > selection.end || line.next === line.from) return [];
    if (literal.some((range) => line.from >= range.from && line.to <= range.to)) return [];
    const below = all[index + 1] ?? linesOf(text, { start: line.next, end: line.next })[0]!;
    return isMarkdownRule(text.slice(below.from, below.to)) ? [] : [{ start: line.from, end: line.next, insert: "" }];
  });
  return rewritten(text, selection, changes);
};

/** 余分な空白をまとめる: a run becomes one space, the end of a line loses it, the start of a line keeps it. */
export const collapseSpaces: Tidy = (text, selection) => rewritten(text, selection, spaceRuns(text, selection).flatMap((run): Change[] => {
  if (lineEnds(text, run.end)) return [{ ...run, insert: "" }];
  if (lineBegins(text, run.start) || run.end - run.start < 2) return [];
  return [{ ...run, insert: /[ \t]/u.test(text.slice(run.start, run.end)) ? " " : "\u3000" }];
}));

/** 空白をすべて削除, but for those between English words. */
export const removeSpaces: Tidy = (text, selection) => rewritten(text, selection, spaceRuns(text, selection).flatMap((run): Change[] =>
  asciiGraphic(text[run.start - 1]) && asciiGraphic(text[run.end]) ? [] : [{ ...run, insert: "" }]));

/** 行を結合. Headings, list items, tables, comments, rules, markers and code keep lines of their own. */
export const joinLines: Tidy = (text, selection) => {
  const literal = literalBlocks(text);
  const tables = collectMarkdownTables(text);
  const masked = maskMarkup(text);
  const lines = linesOf(text, selection).map((line) => {
    const value = text.slice(line.from, line.to);
    const blank = value.trim().length === 0;
    const code = literal.some((range) => line.from >= range.from && line.to <= range.to)
      || (!blank && [...masked.slice(line.from, line.to)].every((char) => isMasked(char) || /\s/u.test(char)));
    const alone = code || tables.some((table) => line.from < table.end && line.to > table.start) || isMarkdownRule(value) || parseMarkdownHeading(value) !== null || /^\s*(?:%%|<<)/u.test(value);
    return { ...line, blank, alone, begins: alone || parseMarkdownListItem(value) !== null, quote: /^[ \t]*>[ \t]?/u.exec(value)?.[0] ?? "" };
  });
  const changes: Change[] = [];
  let before: (typeof lines)[number] | null = null;
  for (const line of lines) {
    if (line.blank && !line.alone) continue;
    if (before !== null && !before.alone && !line.begins && (before.quote === "") === (line.quote === "")) {
      const start = before.from + text.slice(before.from, before.to).trimEnd().length;
      const value = text.slice(line.from + line.quote.length, line.to);
      const end = line.to - value.trimStart().length;
      if (start >= selection.start && end <= selection.end) changes.push({ start, end, insert: asciiGraphic(text[start - 1]) && asciiGraphic(text[end]) ? " " : "" });
    }
    before = line;
  }
  return rewritten(text, selection, changes);
};
