/**
 * How long a manuscript is, in the characters its reader will read (PO 2026-12-18). Pure: no DOM, no Node, so main
 * (the whole Project) and renderer (the open document) count the same way.
 *
 * One character is one grapheme cluster, as in the writing record; white space and line breaks are not counted.
 * Counted: text, list items, table cells, the shown part of a link, ruby bases, code, and the quotations shown (with
 * their 「」 when inside a sentence). Kept apart: notes. Not counted: front matter, check boxes and rules, comments (`%%` and HTML), Markdown
 * marks, images, ruby readings, citations and the generated reference list.
 *
 * It reads the text through the same steps as the export (retreat → numbered notes → document model → inline nodes),
 * so there is no second Markdown grammar here.
 */
import { createExportDocumentModel } from "../../../renderer/export-document-model";
import { inlineSourceOfCell, parseMarkdownInlines, type MarkdownInline } from "../../../renderer/markdown-inline";
import { isMarkdownFenceClosing, openingMarkdownFence, parseMarkdownHeading } from "../../../renderer/markdown-fence";
import { parseMarkdownListItem, parseTaskItem } from "../../../renderer/markdown-structure";
import { stripDerivedReferenceList } from "../../../renderer/reference-list";
import { parseHeadingMark } from "../../chapter-outline/shared/numbering";
import { startsWithNoIndent, stripNoIndent } from "../../paragraph-indent/shared/no-indent";
import { inlineNumberedNotes } from "../../special-syntax/shared/numbered-notes";
import { parseSpecialSyntax, rewrite, stripRetreatForExport } from "../../special-syntax/shared/special-syntax";

export interface CountQuoteRef {
  /** The whole marker; equal markers show the same text. */
  readonly marker: string;
  readonly display: "inline" | "block";
  /** Stands in a note: its characters belong to the notes. */
  readonly inNote: boolean;
}
/** One line start on manuscript paper: a paragraph line, a heading, a list item, a table row, a quotation. */
export interface CountBlock {
  readonly characters: number;
  /** Indexes into `quoteRefs` standing in this block. */
  readonly quotes: readonly number[];
  /** The first square stays empty (an ordinary paragraph). */
  readonly indented: boolean;
}
export interface ManuscriptTextCount {
  readonly body: number;
  readonly notes: number;
  readonly blocks: readonly CountBlock[];
  readonly quoteRefs: readonly CountQuoteRef[];
}
export interface ManuscriptFileCount {
  readonly body: number;
  readonly quotes: number;
  readonly notes: number;
  readonly quoteCount: number;
  readonly unresolvedQuotes: number;
  /** Lines used on 20 × 20 manuscript paper by text and quotations. */
  readonly lines: number;
}
export interface GenkoSheets { readonly sheets: number; readonly lastLine: number }

/** 400 字詰め: 20 characters by 20 lines. */
const LINE = 20;
const LINES_PER_SHEET = 20;

// ---------------------------------------------------------------- characters

const segmenter = new Intl.Segmenter("ja", { granularity: "grapheme" });
/** Characters that never join their neighbour: ASCII, ordinary punctuation, kana without combining marks, common kanji, full-width forms. */
const SIMPLE = /^[\u0021-\u007e\u2010-\u2027\u3000-\u3029\u3041-\u3096\u309b-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uff01-\uff9d]*$/u;

/** Visible characters without white space (the unit of the writing record, D-STA-01). */
export function countVisible(text: string): number {
  const dense = text.replace(/[\s\u0000-\u001f\u007f]+/gu, "");
  if (SIMPLE.test(dense)) return dense.length;
  let count = 0;
  for (const _segment of segmenter.segment(dense)) count += 1;
  return count;
}

// ---------------------------------------------------------------- text as read

/** Quotation markers become one private character each, so that they keep their place through every step. */
const QUOTE_BASE = 0xf0000;
const QUOTE_LIMIT = 0xfffd;
const QUOTE_CHARACTER = /[\u{F0000}-\u{FFFFD}]/gu;
const QUOTE_MARKER = /<!-- maginalia:quote-ref[ \tvV][\s\S]*?(?:-->|$(?![\s\S]))/gu;
/** Code is matched first, so a comment written inside it stays text. */
const CODE_OR_COMMENT = /^ {0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?(?:^ {0,3}\1[`~]*[ \t]*\r?$|$(?![\s\S]))|`[^`\n]+`|<!--[\s\S]*?-->/gmu;
/** Ruby, 傍点 and notes are put aside while the ordinary inline marks are read (as the export does). */
const ASIDE_BASE = 0xe000;
const ASIDE_LIMIT = 0x18ff;
const ASIDE = /[\uE000-\uF8FF]/gu;

function shownText(nodes: readonly MarkdownInline[]): string {
  return nodes.map((node): string => {
    switch (node.kind) {
      case "text":
      case "code": return node.text;
      case "strong":
      case "emphasis": return shownText(node.children);
      case "link":
      case "internal-link": return shownText(node.label);
      default: return "";
    }
  }).join("");
}

/** What a reader sees of one block; the bodies of its notes are handed to `note`. */
function readInline(source: string, note: (body: string) => void): string {
  const value = source.replace(ASIDE, " ");
  const spans = parseSpecialSyntax(value).filter((span) => span.kind === "ruby" || span.kind === "note" || span.kind === "bouten" || span.kind === "mark");
  if (spans.length === 0 || spans.length > ASIDE_LIMIT) return shownText(parseMarkdownInlines(value));
  const aside: string[] = [];
  const rest = rewrite(value, spans, (span) => {
    if (span.kind === "note") {
      note(readInline(value.slice(span.bodyFrom, span.bodyTo), note));
      return "";
    }
    aside.push(span.kind === "ruby" ? readInline(span.base, note) : span.kind === "bouten" || span.kind === "mark" ? readInline(value.slice(span.bodyFrom, span.bodyTo), note) : "");
    return String.fromCharCode(ASIDE_BASE + aside.length - 1);
  });
  return shownText(parseMarkdownInlines(rest)).replace(ASIDE, (char) => aside[char.charCodeAt(0) - ASIDE_BASE] ?? "");
}

const displayOf = (marker: string): "inline" | "block" => (/"display"\s*:\s*"inline"/u.test(marker) ? "inline" : "block");

export function countManuscriptText(markdown: string): ManuscriptTextCount {
  // Retreated text first: a quotation in it is not in the manuscript.
  const stripped = stripDerivedReferenceList(stripRetreatForExport(markdown)).text;
  const markers: string[] = [];
  const marked = inlineNumberedNotes(stripped).replace(QUOTE_MARKER, (marker) => {
    if (markers.length >= QUOTE_LIMIT) return "";
    markers.push(marker);
    return String.fromCodePoint(QUOTE_BASE + markers.length - 1);
  }).replace(CODE_OR_COMMENT, (match) => (match.startsWith("<!--") ? "" : match));

  const inNotes = new Set<number>();
  const blocks: CountBlock[] = [];
  let body = 0;
  let notes = 0;
  const quotesIn = (text: string): number[] => [...text.matchAll(QUOTE_CHARACTER)].map((match) => match[0].codePointAt(0)! - QUOTE_BASE);
  const count = (text: string): number => countVisible(text.replace(QUOTE_CHARACTER, ""));
  const takeNote = (text: string): void => {
    notes += count(text);
    for (const index of quotesIn(text)) inNotes.add(index);
  };
  const add = (text: string, indented = false): void => {
    const characters = count(text);
    const quotes = quotesIn(text);
    if (characters === 0 && quotes.length === 0) return;
    body += characters;
    blocks.push({ characters, quotes, indented: indented && !(characters === 0 && quotes.every((index) => displayOf(markers[index]!) === "block")) });
  };

  for (const block of createExportDocumentModel(marked).blocks) {
    if (block.kind === "metadata" || block.kind === "raw" || block.kind === "rule") continue;
    if (block.kind === "heading") {
      const line = block.markdown.replace(/^\uFEFF/u, "").replace(/\r?\n$/u, "");
      add(readInline(parseHeadingMark(parseMarkdownHeading(line)?.content ?? line).title, takeNote));
    } else if (block.kind === "paragraph") {
      const flush = startsWithNoIndent(block.markdown);
      // A line break in a paragraph is printed as one, so the next line starts a new row on the paper too.
      readInline(flush ? stripNoIndent(block.markdown) : block.markdown, takeNote).split(/\r\n|\r|\n/u)
        .forEach((line, index) => add(line, index === 0 ? !flush : /^\u3000/u.test(line)));
    } else if (block.kind === "blockquote") {
      add(readInline(block.markdown.split(/\r?\n/u).map((line) => line.replace(/^>\s?/u, "")).join("\n"), takeNote));
    } else if (block.kind === "code") {
      const lines = block.markdown.replace(/^\uFEFF/u, "").split(/\r?\n/u);
      const opener = openingMarkdownFence(lines[0]!);
      const content = lines.slice(1);
      if (content.at(-1) === "") content.pop();
      if (opener !== null && content.length > 0 && isMarkdownFenceClosing(content.at(-1)!, opener)) content.pop();
      for (const line of content) add(line);
    } else if (block.kind === "table") {
      for (const cells of block.table === undefined ? [] : [block.table.header, ...block.table.rows]) add(cells.map((cell) => readInline(inlineSourceOfCell(cell), takeNote)).join(""));
    } else {
      for (const line of block.markdown.split(/\r?\n/u)) {
        const content = parseMarkdownListItem(line)?.content ?? line;
        add(readInline(parseTaskItem(content)?.content ?? content, takeNote));
      }
    }
  }
  return { body, notes, blocks, quoteRefs: markers.map((marker, index) => ({ marker, display: displayOf(marker), inNote: inNotes.has(index) })) };
}

/** `shown`: the quotation a marker shows, or null when it cannot be found (0 characters, counted as unresolved). */
export function addQuotes(count: ManuscriptTextCount, shown: (marker: string) => string | null): ManuscriptFileCount {
  let quotes = 0;
  let notes = count.notes;
  let unresolvedQuotes = 0;
  const lengths = count.quoteRefs.map((ref) => {
    const text = shown(ref.marker);
    if (text === null) { unresolvedQuotes += 1; return 0; }
    // 「 and 」 are printed around a quotation inside a sentence.
    const length = countVisible(text) + (ref.display === "inline" ? 2 : 0);
    if (ref.inNote) notes += length;
    else quotes += length;
    return length;
  });
  const lines = count.blocks.reduce((sum, block) => {
    const characters = block.quotes.reduce((total, index) => total + lengths[index]!, block.characters);
    return characters === 0 ? sum : sum + Math.ceil((characters + (block.indented ? 1 : 0)) / LINE);
  }, 0);
  return { body: count.body, quotes, notes, quoteCount: count.quoteRefs.length, unresolvedQuotes, lines };
}

export function genkoSheets(count: Pick<ManuscriptFileCount, "lines">): GenkoSheets {
  if (count.lines === 0) return { sheets: 0, lastLine: 0 };
  return { sheets: Math.ceil(count.lines / LINES_PER_SHEET), lastLine: ((count.lines - 1) % LINES_PER_SHEET) + 1 };
}
