/**
 * 「この段落は字下げしない」(EDT-15, 2026-12-21). Pure functions: no DOM, no editor.
 *
 * The export setting 段落の字下げ (paragraphIndent) indents the first line of every body paragraph by one character.
 * A paragraph whose first line starts with `<<` is not indented, in PDF, preview, print view and DOCX — for example a
 * sentence that continues after a block quotation. `<<` is typed by hand (PO decision 2026-12-21) or toggled by the
 * command; the MAGINALIA editor hides it behind a small chip while the cursor is elsewhere. One space after it is part
 * of the mark. It is never printed. Only a paragraph start counts: `<<` anywhere else is ordinary text.
 */
export const NO_INDENT_MARKER = "<<";

/** Length of the mark at the start of `text` (`<<` and one optional space), or 0. */
export function noIndentMarkLength(text: string): number {
  if (!text.startsWith(NO_INDENT_MARKER) || text.startsWith("<<<")) return 0;
  return text[NO_INDENT_MARKER.length] === " " ? NO_INDENT_MARKER.length + 1 : NO_INDENT_MARKER.length;
}

/** True when the paragraph (its Markdown, first line first) starts with the marker. */
export function startsWithNoIndent(paragraph: string): boolean {
  return noIndentMarkLength(paragraph.replace(/^\uFEFF/u, "")) > 0;
}

/** The paragraph without its leading marker (and nothing else changed). */
export function stripNoIndent(paragraph: string): string {
  const bom = paragraph.startsWith("\uFEFF") ? "\uFEFF" : "";
  const body = paragraph.slice(bom.length);
  const length = noIndentMarkLength(body);
  return length > 0 ? bom + body.slice(length) : paragraph;
}

/** Where the paragraph that holds the caret starts: the first line after a blank line (or the document start). */
export function paragraphStartAt(text: string, caret: number): number {
  let lineStart = text.lastIndexOf("\n", Math.max(0, caret - 1)) + 1;
  while (lineStart > 0) {
    const previousStart = text.lastIndexOf("\n", lineStart - 2) + 1;
    const previous = text.slice(previousStart, lineStart - 1).replace(/\r$/u, "");
    if (previous.trim().length === 0) break;
    lineStart = previousStart;
  }
  return lineStart;
}

export interface NoIndentEdit {
  readonly start: number;
  readonly end: number;
  readonly replacement: string;
  /** True when the edit adds the marker (the paragraph will not be indented). */
  readonly adds: boolean;
}

/** The one edit that toggles the marker of the paragraph at the caret; null on a blank line. */
export function toggleNoIndentAt(text: string, caret: number): NoIndentEdit | null {
  const start = paragraphStartAt(text, caret);
  const lineEnd = text.indexOf("\n", start);
  const firstLine = text.slice(start, lineEnd < 0 ? text.length : lineEnd).replace(/\r$/u, "");
  const bare = firstLine.replace(/^\uFEFF/u, "");
  if (firstLine.trim().length === 0 || !isBodyParagraphLine(bare.slice(noIndentMarkLength(bare)))) return null;
  const offset = start === 0 && text.startsWith("\uFEFF") ? 1 : 0;
  const existing = noIndentMarkLength(text.slice(start + offset, start + offset + NO_INDENT_MARKER.length + 2));
  if (existing > 0) return { start: start + offset, end: start + offset + existing, replacement: "", adds: false };
  return { start: start + offset, end: start + offset, replacement: NO_INDENT_MARKER, adds: true };
}

/** Only body paragraphs are indented: not headings, lists, quotations, tables, code fences or a marker-only line. */
export function isBodyParagraphLine(line: string): boolean {
  if (line.trim().length === 0 || /^\s*<!--[^\n]*-->\s*$/u.test(line)) return false;
  return !/^\s{0,3}(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||```|~~~)/u.test(line);
}
