/**
 * Automatic chapter numbers from the heading outline (NUM-CH, 2026-12-26). Pure: no DOM, no editor.
 *
 * `#` is the title and has no number. `##` is 1, `###` 1-1, `####` 1-1-1; the separator is chosen in the export
 * settings. A heading that starts with `>>` gets no number, and neither do the headings under it. The numbers are
 * only shown and printed: the manuscript is never changed.
 */
import { isMarkdownFenceClosing, openingMarkdownFence, type MarkdownFence } from "../../../renderer/markdown-fence";

export type HeadingNumberSeparator = "-" | "," | ".";
export const HEADING_NUMBER_SEPARATORS: readonly HeadingNumberSeparator[] = Object.freeze(["-", ",", "."]);

export interface HeadingNumberOptions {
  readonly enabled: boolean;
  readonly separator: HeadingNumberSeparator;
}

export const NO_NUMBER_MARKER = ">>";
const MARK = /^>>[ \t\u3000]*/u;

/** The heading text without the `>>` escape, and how many characters the escape took. */
export function parseHeadingMark(content: string): { readonly escaped: boolean; readonly markLength: number; readonly title: string } {
  const length = MARK.exec(content)?.[0].length ?? 0;
  return { escaped: length > 0, markLength: length, title: content.slice(length) };
}

/** Headings Japanese papers leave without a number: the reference list and the notes. */
const UNNUMBERED_TITLE = /^(?:注|註|注釈|註釈|後注|後註|参考文献|引用文献|参照文献|参考文献一覧|引用文献一覧|文献一覧|参考・引用文献|引用・参考文献|文献|notes?|endnotes?|references|bibliography|works cited)$/iu;
/** A number the writer typed (`第1章`, `1. `, `2-3　`): it is counted, but no second number is put in front of it. */
const WRITTEN_NUMBER = /^(?:第[0-9０-９一二三四五六七八九十百]+[章節項部]|[0-9０-９]+(?:[-,.．，、－][0-9０-９]+)*(?:[.．)）、][ \t\u3000]*|[ \t\u3000]+)|[0-9０-９]+(?:[-,.．，－][0-9０-９]+)+)/u;

export interface NumberedHeading {
  readonly level: number;
  /** The heading text after the `#` marks, still with any `>>`. */
  readonly content: string;
}

/** The number of each heading in order (null: it has none). */
export function headingNumbers(headings: readonly NumberedHeading[], options: HeadingNumberOptions): (string | null)[] {
  if (!options.enabled) return headings.map(() => null);
  const counters: number[] = [];
  /** The level of the `>>` heading whose section we are in. */
  let escaped: number | null = null;
  return headings.map(({ level, content }) => {
    if (escaped !== null && level > escaped) return null;
    escaped = null;
    const mark = parseHeadingMark(content.trim());
    if (mark.escaped) { escaped = level; return null; }
    if (level < 2) return null;
    const title = mark.title.replace(/[ \t]+#+$/u, "").replace(/[*_]/gu, "").trim();
    if (UNNUMBERED_TITLE.test(title)) return null;
    const depth = level - 2;
    // A level that was skipped counts as 1, so `##` then `####` gives 1-1-1.
    for (let index = 0; index < depth; index += 1) counters[index] ||= 1;
    counters[depth] = (counters[depth] ?? 0) + 1;
    counters.length = depth + 1;
    return WRITTEN_NUMBER.test(title) ? null : counters.join(options.separator);
  });
}

export interface HeadingLine {
  /** 0-based line index. */
  readonly line: number;
  readonly level: number;
  /** Index in the line where the content starts. */
  readonly contentStart: number;
  readonly content: string;
}

/** ATX headings of a whole document, outside front matter and fenced code. */
export function headingLines(lines: readonly string[]): HeadingLine[] {
  const found: HeadingLine[] = [];
  let fence: MarkdownFence | null = null;
  let frontMatter = lines.length > 0 && lines[0]!.replace(/^\uFEFF/u, "").trimEnd() === "---";
  lines.forEach((raw, index) => {
    const line = raw.replace(/\r$/u, "");
    if (frontMatter) {
      if (index > 0 && /^(?:---|\.\.\.)[ \t]*$/u.test(line)) frontMatter = false;
      return;
    }
    if (fence !== null) {
      if (isMarkdownFenceClosing(line, fence)) fence = null;
      return;
    }
    fence = openingMarkdownFence(line.replace(/^\uFEFF/u, ""));
    if (fence !== null) return;
    const match = /^(\uFEFF? {0,3}(#{1,6})[ \t\u3000]+)(.*)$/u.exec(line);
    if (match !== null && match[3]!.trim().length > 0) found.push({ line: index, level: match[2]!.length, contentStart: match[1]!.length, content: match[3]! });
  });
  return found;
}
