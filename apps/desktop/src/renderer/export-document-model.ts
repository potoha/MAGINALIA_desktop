/**
 * Format neutral, disposable representation of a resolved export document.
 *
 * The model is deliberately not a second authoring format: every block keeps
 * its exact resolved Markdown slice, and serialization is lossless. Future
 * document adapters can consume block kinds without knowing about Projects,
 * Synced Blocks, QuoteRefs, or Shelf identities.
 */

import { scanFrontMatter } from "./document-properties";
import { isMarkdownFenceClosing, openingMarkdownFence } from "./markdown-fence";
import { collectMarkdownTables, type TableAlignment } from "./markdown-table-commands";
import { isMarkdownBlockquoteLine, isMarkdownRule, parseMarkdownHeading, parseMarkdownListItem } from "./markdown-structure";

export type ExportDocumentBlockKind =
  | "metadata"
  | "heading"
  | "paragraph"
  | "blockquote"
  | "list"
  | "code"
  | "table"
  | "rule"
  /** One entry of the 注 section; only `collectNotes` (SYN-12) makes it. */
  | "note"
  | "raw";

export interface ExportDocumentBlock {
  readonly kind: ExportDocumentBlockKind;
  readonly markdown: string;
  readonly level?: number;
  readonly ordered?: boolean;
  /** The printed number of a `note` block. */
  readonly noteNumber?: number;
  /** Canonical parsed table data, populated by the shared table parser. */
  readonly table?: ExportDocumentTable;
}

export interface ExportDocumentTable {
  readonly header: readonly string[];
  readonly rows: readonly (readonly string[])[];
  readonly alignments: readonly TableAlignment[];
}

export interface ExportDocumentModel {
  readonly kind: "export-document";
  readonly version: 1;
  readonly blocks: readonly ExportDocumentBlock[];
}

interface SourceLine {
  readonly start: number;
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly end: number;
  readonly content: string;
}

function sourceLines(source: string): readonly SourceLine[] {
  const lines: SourceLine[] = [];
  let start = 0;
  while (start < source.length) {
    let contentEnd = start;
    while (contentEnd < source.length && source[contentEnd] !== "\r" && source[contentEnd] !== "\n") contentEnd += 1;
    let end = contentEnd;
    if (source[end] === "\r" && source[end + 1] === "\n") end += 2;
    else if (source[end] === "\r" || source[end] === "\n") end += 1;
    const bom = start === 0 && source.startsWith("\uFEFF") ? 1 : 0;
    lines.push({ start, contentStart: start + bom, contentEnd, end, content: source.slice(start + bom, contentEnd) });
    start = end;
  }
  return lines;
}

function isBlank(line: SourceLine): boolean {
  return line.content.trim().length === 0;
}

function block(
  source: string,
  lines: readonly SourceLine[],
  start: number,
  end: number,
  kind: ExportDocumentBlockKind,
  attributes: { readonly level?: number; readonly ordered?: boolean; readonly table?: ExportDocumentTable } = {}
): ExportDocumentBlock {
  return Object.freeze({
    kind,
    markdown: source.slice(lines[start].start, lines[end - 1].end),
    ...attributes
  });
}

/** Build a lossless semantic block view over final resolved Markdown. */
export function createExportDocumentModel(markdown: string): ExportDocumentModel {
  const lines = sourceLines(markdown);
  const tables = collectMarkdownTables(markdown);
  const tableByStart = new Map(tables.map((table) => [table.start, table] as const));
  const frontMatter = scanFrontMatter(markdown);
  const boundedMetadataEnd = frontMatter.kind === "bounded" ? frontMatter.boundary.closingEnd : null;
  const blocks: ExportDocumentBlock[] = [];
  let index = 0;
  while (index < lines.length) {
    if (isBlank(lines[index])) {
      const start = index;
      while (index < lines.length && isBlank(lines[index])) index += 1;
      blocks.push(block(markdown, lines, start, index, "raw"));
      continue;
    }

    if (index === 0 && boundedMetadataEnd !== null) {
      let end = 0;
      while (end < lines.length && lines[end]!.end < boundedMetadataEnd) end += 1;
      if (end < lines.length) {
        blocks.push(block(markdown, lines, 0, end + 1, "metadata"));
        index = end + 1;
        continue;
      }
    }

    if (isMarkdownRule(lines[index]!.content)) {
      blocks.push(block(markdown, lines, index, index + 1, "rule"));
      index += 1;
      continue;
    }

    const fence = openingMarkdownFence(lines[index]!.content);
    if (fence !== null) {
      const start = index;
      index += 1;
      while (index < lines.length && !isMarkdownFenceClosing(lines[index]!.content, fence)) index += 1;
      if (index < lines.length) index += 1;
      blocks.push(block(markdown, lines, start, index, "code"));
      continue;
    }

    const heading = parseMarkdownHeading(lines[index]!.content);
    if (heading !== null) {
      blocks.push(block(markdown, lines, index, index + 1, "heading", { level: heading.level }));
      index += 1;
      continue;
    }

    const table = tableByStart.get(lines[index]!.contentStart);
    if (table !== undefined) {
      const start = index;
      while (index < lines.length && lines[index]!.end < table.end) index += 1;
      if (index < lines.length) index += 1;
      blocks.push(block(markdown, lines, start, index, "table", {
        table: Object.freeze({
          header: Object.freeze([...table.header]),
          rows: Object.freeze(table.rows.map((row) => Object.freeze([...row]))),
          alignments: Object.freeze([...table.alignments])
        })
      }));
      continue;
    }

    if (isMarkdownBlockquoteLine(lines[index]!.content)) {
      const start = index;
      while (index < lines.length && isMarkdownBlockquoteLine(lines[index]!.content)) index += 1;
      blocks.push(block(markdown, lines, start, index, "blockquote"));
      continue;
    }

    const list = parseMarkdownListItem(lines[index]!.content);
    if (list !== null) {
      const start = index;
      let openNoteDepth = 0;
      while (index < lines.length) {
        const current = lines[index]!;
        const item = parseMarkdownListItem(current.content);
        if (item !== null && !isMarkdownRule(current.content)) {
          if (item.ordered !== list.ordered) break;
          openNoteDepth = unclosedInlineNoteDepth(item.content, 0);
          index += 1;
          continue;
        }
        if (openNoteDepth > 0
          && !isBlank(current)
          && parseMarkdownHeading(current.content) === null
          && openingMarkdownFence(current.content) === null
          && !isMarkdownBlockquoteLine(current.content)
          && !tableByStart.has(current.contentStart)) {
          openNoteDepth = unclosedInlineNoteDepth(current.content, openNoteDepth);
          index += 1;
          continue;
        }
        break;
      }
      blocks.push(block(markdown, lines, start, index, "list", { ordered: list.ordered }));
      continue;
    }

    const start = index;
    index += 1;
    while (index < lines.length && !isBlank(lines[index]!)) {
      const next = lines[index]!;
      if (openingMarkdownFence(next.content) !== null
        || parseMarkdownHeading(next.content) !== null
        || isMarkdownBlockquoteLine(next.content)
        || parseMarkdownListItem(next.content) !== null
        || tableByStart.has(next.contentStart)) break;
      index += 1;
    }
    blocks.push(block(markdown, lines, start, index, "paragraph"));
  }

  return Object.freeze({
    kind: "export-document",
    version: 1,
    blocks: Object.freeze(blocks)
  });
}

/** Serialize without changing any resolved Markdown bytes or line endings. */
export function serializeExportDocumentModel(model: ExportDocumentModel): string {
  return model.blocks.map((item) => item.markdown).join("");
}

/** Track unclosed `^[...]` note bracket depth across lines, ignoring escapes and inline code spans. */
function unclosedInlineNoteDepth(line: string, initialDepth: number): number {
  let depth = initialDepth;
  for (let index = 0; index < line.length; index += 1) {
    const ch = line[index]!;
    if (ch === "\\") { index += 1; continue; }
    if (ch === "`") {
      let run = 1;
      while (line[index + run] === "`") run += 1;
      const close = line.indexOf("`".repeat(run), index + run);
      if (close >= 0) { index = close + run - 1; continue; }
      index += run - 1;
      continue;
    }
    if (ch === "^" && line[index + 1] === "[") {
      depth += 1;
      index += 1;
      continue;
    }
    if (depth > 0) {
      if (ch === "[") depth += 1;
      else if (ch === "]") depth -= 1;
    }
  }
  return depth;
}
