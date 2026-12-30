/**
 * 注の置き場所（SYN-12、PO 2026-12-25）. `^[…]` (and `[^id]`, already inlined) leaves its sentence and is listed under
 * an automatic 「注」 heading: at the end of the document, or at the end of every section down to a chosen heading level.
 * `^[_…]` and `^["…]` name their own place and stay page notes. Only the printed document changes, never the manuscript.
 */
import type { ExportPresentationSettings } from "../../../export-presentation-settings";
import { createExportDocumentModel, type ExportDocumentBlock, type ExportDocumentModel } from "../../../renderer/export-document-model";
import { parseMarkdownHeading } from "../../../renderer/markdown-fence";
import { parseHeadingMark } from "../../chapter-outline/shared/numbering";
import { parseMarkdownListItem } from "../../../renderer/markdown-structure";
import { parseSpecialSyntax, rewrite, type SpecialSyntaxSpan } from "./special-syntax";

export const NOTE_SECTION_TITLE = "注";
const NOTE_HEADING = /^(?:注|註|注釈|註釈|後注|後註|notes?|endnotes?)$/iu;
const REFERENCE_HEADING = /^(?:参考文献|引用文献|文献|参照文献|参考文献一覧|引用文献一覧|文献一覧|参考・引用文献|引用・参考文献|references|bibliography|works cited)$/iu;

type NoteSpan = Extract<SpecialSyntaxSpan, { kind: "note" }>;
type NoteBlock = ExportDocumentBlock & { readonly noteNumber: number };

const raw = (markdown: string): ExportDocumentBlock => ({ kind: "raw", markdown });

function hasUnescapedPipe(text: string): boolean {
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] !== "|") continue;
    let slashes = 0;
    for (let cursor = index - 1; cursor >= 0 && text[cursor] === "\\"; cursor -= 1) slashes += 1;
    if (slashes % 2 === 0) return true;
  }
  return false;
}

/** The heading text without `>>`, emphasis marks and its own number (`5. 注`, `第三節　注`). */
function headingTitle(block: ExportDocumentBlock): string | null {
  if (block.kind !== "heading") return null;
  const content = parseMarkdownHeading(block.markdown.replace(/^\uFEFF/u, "").replace(/\r?\n$/u, ""))?.content ?? "";
  return parseHeadingMark(content.trim()).title.replace(/\s+#+\s*$/u, "").replace(/[*_]/gu, "").trim()
    .replace(/^(?:第[0-9０-９一二三四五六七八九十百]+[章節項]\s*|[0-9０-９]+(?:[.．][0-9０-９]+)*[.．、)）]?\s*)/u, "").trim();
}
const isNoteHeading = (block: ExportDocumentBlock): boolean => NOTE_HEADING.test(headingTitle(block) ?? "");
const isReferenceHeading = (block: ExportDocumentBlock): boolean => REFERENCE_HEADING.test(headingTitle(block) ?? "");

function findLastIndex(blocks: readonly ExportDocumentBlock[], test: (block: ExportDocumentBlock, index: number) => boolean): number {
  for (let index = blocks.length - 1; index >= 0; index -= 1) if (test(blocks[index]!, index)) return index;
  return -1;
}

/** The level of the document's sections: one lone heading above all the others is the title, not a section. */
function sectionLevelOf(blocks: readonly ExportDocumentBlock[]): number {
  const levels = blocks.flatMap((block) => block.kind === "heading" ? [block.level ?? 1] : []);
  if (levels.length === 0) return 2;
  const top = Math.min(...levels);
  const below = levels.filter((level) => level > top);
  return levels[0] === top && levels.length - below.length === 1 && below.length > 0 ? Math.min(...below) : top;
}

/**
 * The writer's 注 heading for notes collected at the end of the document, or -1. A single one is theirs wherever it
 * stands, unless it belongs to an early chapter: below the chapter level, with another chapter after it.
 */
function documentNoteHeading(blocks: readonly ExportDocumentBlock[], sectionLevel: number, lastNoteBlockIndex: number): number {
  const headings = blocks.flatMap((block, index) => (isNoteHeading(block) ? [index] : []));
  if (headings.length === 1) {
    const at = headings[0]!;
    const inside = (blocks[at]!.level ?? 1) > sectionLevel
      && blocks.some((block, index) => index > at && block.kind === "heading" && (block.level ?? 1) <= sectionLevel);
    return inside ? -1 : at;
  }
  return findLastIndex(blocks, (block, index) => isNoteHeading(block) && index > lastNoteBlockIndex && (block.level ?? 1) <= sectionLevel);
}

/** Put the notes of `blocks` under the writer's own 注 heading, or a new one before 参考文献, or at the end. */
function placeNotes(
  blocks: readonly ExportDocumentBlock[],
  notes: readonly NoteBlock[],
  level: number | null,
  lastNoteBlockIndex: number
): ExportDocumentBlock[] {
  if (notes.length === 0) return [...blocks];
  const sectionLevel = sectionLevelOf(blocks);
  const own = level === null ? documentNoteHeading(blocks, sectionLevel, lastNoteBlockIndex) : findLastIndex(blocks, isNoteHeading);
  const references = findLastIndex(blocks, isReferenceHeading);
  let at = references < 0 ? blocks.length : references;
  if (own >= 0) {
    at = own + 1;
    while (at < blocks.length && blocks[at]!.kind !== "heading") at += 1;
  }
  const headingLevel = level ?? (references < 0 ? sectionLevel : blocks[references]!.level ?? 2);
  return [
    ...blocks.slice(0, at),
    raw("\n\n"),
    ...(own >= 0 ? [] : [{ kind: "heading", level: headingLevel, markdown: `${"#".repeat(headingLevel)} ${NOTE_SECTION_TITLE}\n` } as const, raw("\n")]),
    ...notes.flatMap((note) => [note, raw("\n")]),
    ...blocks.slice(at)
  ];
}

/**
 * What stays in the sentence: two noncharacters around the number, which no notation and no escaping touches. The writer
 * replaces them at the very end (`fillNoteCalls`), because `^注1^` or `[注1]{…}` next to other notation would be misread.
 */
const callMark = (number: number): string => `\uFDD0${number}\uFDD1`;
export function fillNoteCalls(output: string, write: (number: string) => string): string {
  return output.replace(/\uFDD0(\d+)\uFDD1/gu, (_mark, number: string) => write(number));
}

/** Move the notes to where the settings put them. The numbers never restart. */
export function collectNotes(
  model: ExportDocumentModel,
  settings: Pick<ExportPresentationSettings, "notePlacement" | "noteSectionLevel">
): ExportDocumentModel {
  if (settings.notePlacement === "page") return model;
  let count = 0;

  const take = (text: string, kind: ExportDocumentBlock["kind"], into: NoteBlock[]): string => {
    const spans = parseSpecialSyntax(text).filter((span): span is NoteSpan => {
      if (span.kind !== "note") return false;
      const body = text.slice(span.bodyFrom, span.bodyTo);
      // List items and table cells are read one by one: what crosses them is not a note.
      if (kind === "list" && body.split(/\r?\n/u).slice(1).some((line) => parseMarkdownListItem(line) !== null)) return false;
      if (kind === "table" && (/[\r\n]/u.test(body) || hasUnescapedPipe(body))) return false;
      return true;
      // A note inside a note is taken when its own note is.
    }).filter((span, _index, list) => !list.some((other) => other !== span && other.from <= span.from && other.to >= span.to));
    if (spans.length === 0) return text;
    return rewrite(text, spans, (span) => {
      if (span.kind !== "note") return "";
      const body = text.slice(span.bodyFrom, span.bodyTo);
      if (span.placement !== "default") return `${text.slice(span.from, span.bodyFrom)}${take(body, kind, into)}]`;
      const number = count += 1;
      const at = into.push({ kind: "note", noteNumber: number, markdown: "" }) - 1;
      const plain = kind === "blockquote" ? body.replace(/(\r?\n) {0,3}> ?/gu, "$1") : body;
      into[at] = { kind: "note", noteNumber: number, markdown: `${take(plain, "paragraph", into).trim()}\n` };
      return callMark(number);
    });
  };

  const sections: { blocks: ExportDocumentBlock[]; notes: NoteBlock[]; lastNoteBlockIndex: number }[] = [{ blocks: [], notes: [], lastNoteBlockIndex: -1 }];
  for (const block of model.blocks) {
    if (settings.notePlacement === "section" && block.kind === "heading" && (block.level ?? 1) <= settings.noteSectionLevel && !isNoteHeading(block)) {
      sections.push({ blocks: [], notes: [], lastNoteBlockIndex: -1 });
    }
    const section = sections.at(-1)!;
    const literal = block.kind === "metadata" || block.kind === "raw" || block.kind === "code" || block.kind === "rule";
    const notesBefore = section.notes.length;
    const markdown = literal ? block.markdown : take(block.markdown, block.kind, section.notes);
    if (section.notes.length > notesBefore) section.lastNoteBlockIndex = section.blocks.length;
    if (markdown === block.markdown) section.blocks.push(block);
    else section.blocks.push({ ...block, markdown, ...(block.kind === "table" ? { table: createExportDocumentModel(markdown).blocks[0]?.table } : {}) });
  }
  if (count === 0) return model;
  const level = settings.notePlacement === "section" ? Math.min(6, settings.noteSectionLevel + 1) : null;
  return { ...model, blocks: sections.flatMap((section) => placeNotes(section.blocks, section.notes, level, section.lastNoteBlockIndex)) };
}
