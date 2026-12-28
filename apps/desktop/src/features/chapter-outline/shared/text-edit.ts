/** The `>>` command as one edit of the file text (real line endings, BOM kept). Pure. */
import { HEADING_NUMBER_SEPARATORS, headingLines, parseHeadingMark, NO_NUMBER_MARKER, type HeadingNumberSeparator } from "./numbering";

export interface TextEdit {
  readonly start: number;
  readonly end: number;
  readonly replacement: string;
  readonly selection: { readonly start: number; readonly end: number };
}

interface Split { readonly bom: number; readonly eol: string; readonly lines: readonly string[]; readonly starts: readonly number[] }

function split(text: string): Split {
  const bom = text.startsWith("\uFEFF") ? 1 : 0;
  const eol = /\r\n|\r|\n/u.exec(text)?.[0] ?? "\n";
  const lines = text.slice(bom).split(eol);
  const starts: number[] = [];
  let at = bom;
  for (const line of lines) { starts.push(at); at += line.length + eol.length; }
  return { bom, eol, lines, starts };
}

const lineAt = ({ starts }: Split, offset: number): number => {
  let line = 0;
  while (line + 1 < starts.length && starts[line + 1]! <= offset) line += 1;
  return line;
};

/** Puts `>>` in front of the heading's text, or takes it off. Null when the caret is not on a heading. */
export function toggleUnnumbered(text: string, caret: number): TextEdit | null {
  const doc = split(text);
  const line = lineAt(doc, caret);
  const heading = headingLines(doc.lines).find((item) => item.line === line);
  if (heading === undefined) return null;
  const mark = parseHeadingMark(heading.content);
  const start = doc.starts[line]! + heading.contentStart;
  const end = start + mark.markLength;
  const replacement = mark.escaped ? "" : `${NO_NUMBER_MARKER} `;
  const move = (offset: number): number => offset >= end ? offset + replacement.length - (end - start) : Math.min(offset, start);
  const at = move(Math.max(caret, start));
  return { start, end, replacement, selection: { start: at, end: at } };
}

export function nextSeparator(current: HeadingNumberSeparator): HeadingNumberSeparator {
  return HEADING_NUMBER_SEPARATORS[(HEADING_NUMBER_SEPARATORS.indexOf(current) + 1) % HEADING_NUMBER_SEPARATORS.length]!;
}
