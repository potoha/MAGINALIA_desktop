/**
 * 「この段落は字下げしない」(EDT-15, 2026-12-21). Pure functions: no DOM, no editor.
 *
 * The export setting 段落の字下げ (paragraphIndent) indents the first line of every body paragraph by one character.
 * A paragraph whose first line starts with the marker below is not indented, in PDF, preview, print view and DOCX —
 * for example a sentence that continues after a block quotation. The marker is an HTML comment like the QuoteRef and
 * Synced Block markers: other Markdown apps do not show it, and the MAGINALIA editor shows it as a small chip.
 */
export const NO_INDENT_MARKER = "<!-- maginalia:no-indent -->";

/** True when the paragraph (its Markdown, first line first) starts with the marker. */
export function startsWithNoIndent(paragraph: string): boolean {
  return paragraph.replace(/^\uFEFF/u, "").startsWith(NO_INDENT_MARKER);
}

/** The paragraph without its leading marker (and nothing else changed). */
export function stripNoIndent(paragraph: string): string {
  const bom = paragraph.startsWith("\uFEFF") ? "\uFEFF" : "";
  const body = paragraph.slice(bom.length);
  return body.startsWith(NO_INDENT_MARKER) ? bom + body.slice(NO_INDENT_MARKER.length) : paragraph;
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
  if (firstLine.trim().length === 0 || !isBodyParagraphLine(firstLine.replace(/^\uFEFF/u, "").replace(NO_INDENT_MARKER, ""))) return null;
  const offset = start === 0 && text.startsWith("\uFEFF") ? 1 : 0;
  if (text.startsWith(NO_INDENT_MARKER, start + offset)) {
    return { start: start + offset, end: start + offset + NO_INDENT_MARKER.length, replacement: "", adds: false };
  }
  return { start: start + offset, end: start + offset, replacement: NO_INDENT_MARKER, adds: true };
}

/** Only body paragraphs are indented: not headings, lists, quotations, tables, code fences or a marker-only line. */
export function isBodyParagraphLine(line: string): boolean {
  if (line.trim().length === 0 || /^\s*<!--[^\n]*-->\s*$/u.test(line)) return false;
  return !/^\s{0,3}(?:#{1,6}\s|[-*+]\s|\d+[.)]\s|>|\||```|~~~)/u.test(line);
}
