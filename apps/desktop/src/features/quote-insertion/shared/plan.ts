/**
 * Pure planning for the quotation insertion commands (0.2.7, #126). No DOM, no editor, no Electron.
 */
import { insertQuoteRef, openDocument, parseQuoteRef, quoteTextFor, type QuoteRef } from "@maginalia/writing-core";

export interface TextRange { readonly start: number; readonly end: number }

export interface MarkerAt {
  readonly range: TextRange;
  readonly quoteRef: QuoteRef;
}

const MARKER = /<!-- maginalia:quote-ref v\d+ [^\n]*?-->/gu;

/** The QuoteRef marker under (or touching) the cursor, else the first one on the cursor's line. */
export function findQuoteRefAt(text: string, cursor: number): MarkerAt | null {
  const lineStart = text.lastIndexOf("\n", Math.max(0, cursor - 1)) + 1;
  const newline = text.indexOf("\n", cursor);
  const lineEnd = newline < 0 ? text.length : newline;
  const line = text.slice(lineStart, lineEnd);
  let first: MarkerAt | null = null;
  for (const match of line.matchAll(MARKER)) {
    const quoteRef = parseQuoteRef(match[0]);
    if (quoteRef === null) continue;
    const range = { start: lineStart + match.index, end: lineStart + match.index + match[0].length };
    const candidate = { range, quoteRef };
    if (cursor >= range.start && cursor <= range.end) return candidate;
    first ??= candidate;
  }
  return first;
}

export interface EditPlan {
  readonly range: TextRange;
  readonly replacement: string;
  readonly selection: TextRange;
}

/**
 * Switch the QuoteRef at the cursor between inline and block. Going to block gives the marker its own
 * paragraph (the same separators as a block insertion); going inline only rewrites the marker.
 */
export function planToggleDisplay(text: string, cursor: number): EditPlan | null {
  const found = findQuoteRefAt(text, cursor);
  if (found === null) return null;
  const next: QuoteRef = found.quoteRef.display === "inline"
    ? { quoteId: found.quoteRef.quoteId, mode: "normal", ...(found.quoteRef.excerpt === undefined ? {} : { excerpt: found.quoteRef.excerpt }) }
    : { ...found.quoteRef, display: "inline" };
  const state = openDocument({ documentId: "plan", displayName: "plan", text });
  const result = insertQuoteRef(state, { documentId: "plan", start: found.range.start, end: found.range.end }, next);
  if (result.kind !== "inserted") return null;
  const end = found.range.start + result.insertedText.length;
  return { range: found.range, replacement: result.insertedText, selection: { start: end, end } };
}

/** What the excerpt will read as, for the dialog preview. */
export function previewExcerptText(quote: string, ref: QuoteRef): string {
  const result = quoteTextFor(quote, ref);
  return result.kind === "text" ? result.text : result.message;
}
