/**
 * The document id is opaque to Writing Core. It is only compared for identity;
 * it is not interpreted as a filesystem path or any other host identifier.
 */
export type DocumentId = string;

export interface OpenDocument {
  readonly documentId: DocumentId;
  readonly displayName: string;
  readonly text: string;
}

export interface DocumentState {
  readonly documentId: DocumentId;
  readonly displayName: string;
  readonly currentText: string;
  /** The text from the most recent save confirmation. */
  readonly savedText: string;
}

export interface SaveSnapshot {
  readonly documentId: DocumentId;
  readonly text: string;
}

export interface QuotationInsertionInput {
  readonly annotationId: string;
  readonly sourceId: string;
  readonly title: string;
  readonly authors: readonly string[];
  readonly page?: number;
  readonly quote: string;
}

/**
 * A reference to a Reviewer quotation in the authoring document.
 *
 * `quoteId` is intentionally opaque.  In particular, it is not required to
 * use the legacy `ann:ULID` shape and it must never contain resolved quote
 * text or a fabricated Source id.  Slice C supports only the normal mode.
 */
export type QuoteRefMode = "normal";

/** How the quotation sits in the text (0.2.7, #126): its own block (default) or inside a sentence. */
export type QuoteRefDisplay = "block" | "inline";

/**
 * A part of the quotation (0.2.7, #126): UTF-16 ranges over the quotation text as stored in the Shelf, joined
 * with 「（中略）」, plus optional 「（前略）」/「（後略）」. `basis` fingerprints the whole quotation text at
 * insertion time; when the Shelf text later changes, the excerpt is reported as stale instead of guessed.
 * The marker still carries no quotation text.
 */
export interface QuoteRefExcerpt {
  readonly ranges: readonly (readonly [number, number])[];
  readonly lead: boolean;
  readonly tail: boolean;
  readonly basis: string;
}

export interface QuoteRef {
  readonly quoteId: string;
  readonly mode: QuoteRefMode;
  /** Absent = "block" (the v1 behavior). */
  readonly display?: QuoteRefDisplay;
  readonly excerpt?: QuoteRefExcerpt;
}

export interface QuoteRefInsertionFailure {
  readonly kind: "error";
  readonly code: "document-mismatch" | "invalid-range" | "invalid-quote-ref";
  readonly message: string;
}

export type QuoteRefInsertionResult = QuotationInsertionSuccess | QuoteRefInsertionFailure;

export interface QuotationInsertionTarget {
  readonly documentId: DocumentId;
  /** UTF-16 offsets, matching JavaScript string offsets. */
  readonly start: number;
  readonly end: number;
}

export interface QuotationInsertionSuccess {
  readonly kind: "inserted";
  readonly state: DocumentState;
  readonly insertedText: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
}

export type QuotationInsertionFailureCode =
  | "document-mismatch"
  | "invalid-range"
  | "invalid-quotation";

export interface QuotationInsertionFailure {
  readonly kind: "error";
  readonly code: QuotationInsertionFailureCode;
  readonly message: string;
}

export type QuotationInsertionResult = QuotationInsertionSuccess | QuotationInsertionFailure;

export function openDocument(document: OpenDocument): DocumentState {
  return {
    documentId: document.documentId,
    displayName: document.displayName,
    currentText: document.text,
    savedText: document.text
  };
}

export function editDocument(state: DocumentState, text: string): DocumentState {
  return {
    ...state,
    currentText: text
  };
}

export function createSaveSnapshot(state: DocumentState): SaveSnapshot {
  return {
    documentId: state.documentId,
    text: state.currentText
  };
}

export function confirmSave(state: DocumentState, snapshot: SaveSnapshot): DocumentState {
  if (snapshot.documentId !== state.documentId) {
    return state;
  }

  return {
    ...state,
    savedText: snapshot.text
  };
}

export function isDirty(state: DocumentState): boolean {
  return state.currentText !== state.savedText;
}

const QUOTE_REF_PREFIX = "<!-- maginalia:quote-ref v1 ";
const QUOTE_REF_V2_PREFIX = "<!-- maginalia:quote-ref v2 ";
const MAX_EXCERPT_RANGES = 64;
const QUOTE_REF_SUFFIX = " -->";

function isExcerptRecord(value: unknown): value is QuoteRefExcerpt {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const candidate = value as { readonly ranges?: unknown; readonly lead?: unknown; readonly tail?: unknown; readonly basis?: unknown };
  const keys = Object.keys(value);
  if (keys.length !== 4 || !["ranges", "lead", "tail", "basis"].every((key) => keys.includes(key))) return false;
  if (typeof candidate.lead !== "boolean" || typeof candidate.tail !== "boolean") return false;
  if (typeof candidate.basis !== "string" || !/^\d+:[0-9a-f]{8}$/u.test(candidate.basis)) return false;
  if (!Array.isArray(candidate.ranges) || candidate.ranges.length === 0 || candidate.ranges.length > MAX_EXCERPT_RANGES) return false;
  let previousEnd = -1;
  for (const range of candidate.ranges as unknown[]) {
    if (!Array.isArray(range) || range.length !== 2) return false;
    const [start, end] = range as unknown[];
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end)) return false;
    // Sorted, non-empty and separated: adjacent ranges would hide an elision.
    if ((start as number) <= previousEnd || (end as number) <= (start as number)) return false;
    previousEnd = end as number;
  }
  return previousEnd <= Number(candidate.basis.split(":")[0]);
}

function isQuoteRefRecord(value: unknown): value is QuoteRef {
  if (value === null || typeof value !== "object") return false;
  const candidate = value as { readonly quoteId?: unknown; readonly mode?: unknown; readonly display?: unknown; readonly excerpt?: unknown };
  return typeof candidate.quoteId === "string"
    && candidate.quoteId.length > 0
    && candidate.mode === "normal"
    && (candidate.display === undefined || candidate.display === "block" || candidate.display === "inline")
    && (candidate.excerpt === undefined || isExcerptRecord(candidate.excerpt));
}

/** True when the QuoteRef needs the v2 marker (inline display or an excerpt). */
function needsV2(value: QuoteRef): boolean {
  return value.display === "inline" || value.excerpt !== undefined;
}

/** FNV-1a 32-bit over UTF-16 code units; a fingerprint, not a security boundary. */
function fnv1a32(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/** The `basis` of an excerpt over this quotation text. */
export function quoteBasis(quote: string): string {
  return `${quote.length}:${fnv1a32(quote)}`;
}

export const QUOTE_ELISION = "（中略）";
export const QUOTE_LEAD = "（前略）";
export const QUOTE_TAIL = "（後略）";

export type QuoteTextResult =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "stale"; readonly message: string };

/**
 * The text a QuoteRef shows for a resolved quotation: the whole quotation, or the excerpt joined with
 * （中略） and framed by （前略）/（後略）. A changed Shelf text makes the excerpt stale (never guessed).
 */
export function quoteTextFor(quote: string, ref: QuoteRef): QuoteTextResult {
  const excerpt = ref.excerpt;
  if (excerpt === undefined) return { kind: "text", text: quote };
  if (quoteBasis(quote) !== excerpt.basis) {
    return { kind: "stale", message: "引用元の文が変わったため、引用した部分を確かめられません。引用を挿入し直してください。" };
  }
  const parts = excerpt.ranges.map(([start, end]) => quote.slice(start, end));
  return { kind: "text", text: `${excerpt.lead ? QUOTE_LEAD : ""}${parts.join(QUOTE_ELISION)}${excerpt.tail ? QUOTE_TAIL : ""}` };
}

/**
 * Build an excerpt from user-chosen ranges over the quotation text: ranges are clipped, sorted and merged
 * (touching or overlapping ranges become one, so no hidden elision), and empty ranges are dropped.
 * Returns null when nothing is left or the whole quotation is chosen without lead/tail.
 */
export function createQuoteExcerpt(
  quote: string,
  ranges: readonly (readonly [number, number])[],
  options: { readonly lead: boolean; readonly tail: boolean }
): QuoteRefExcerpt | null {
  const clipped = ranges
    .map(([start, end]) => [Math.max(0, Math.min(quote.length, Math.min(start, end))), Math.max(0, Math.min(quote.length, Math.max(start, end)))] as [number, number])
    .filter(([start, end]) => end > start)
    .sort((left, right) => left[0] - right[0]);
  const merged: [number, number][] = [];
  for (const range of clipped) {
    const last = merged[merged.length - 1];
    if (last !== undefined && range[0] <= last[1]) last[1] = Math.max(last[1], range[1]);
    else merged.push([range[0], range[1]]);
  }
  if (merged.length === 0 || merged.length > MAX_EXCERPT_RANGES) return null;
  if (merged.length === 1 && merged[0]![0] === 0 && merged[0]![1] === quote.length && !options.lead && !options.tail) return null;
  return Object.freeze({
    ranges: Object.freeze(merged.map((range) => Object.freeze([range[0], range[1]] as const))),
    lead: options.lead,
    tail: options.tail,
    basis: quoteBasis(quote)
  });
}

/** Return true for a Slice C QuoteRef (opaque id, normal mode only). */
export function isQuoteRef(value: unknown): value is QuoteRef {
  return isQuoteRefRecord(value);
}

function escapeQuoteRefJson(value: string): string {
  // JSON.stringify already escapes quotes, slashes, and control characters.
  // Escape HTML-comment-sensitive characters as fixed unicode sequences so an
  // opaque id can never create a literal `-->` terminator in the marker.
  return value.replace(/[<>&]/g, (character) => {
    if (character === "<") return "\\u003c";
    if (character === ">") return "\\u003e";
    return "\\u0026";
  });
}

/**
 * Serialize a QuoteRef as the deterministic, plain-text Markdown marker used
 * by the authoring document.  Only the stable identity and mode are emitted.
 */
export function serializeQuoteRef(value: QuoteRef): string {
  if (!isQuoteRefRecord(value)) {
    throw new TypeError("Invalid QuoteRef.");
  }
  if (!needsV2(value)) {
    // Block display without an excerpt keeps the exact v1 marker (older builds read it unchanged).
    const payload = escapeQuoteRefJson(JSON.stringify({
      quoteId: value.quoteId,
      mode: "normal"
    }));
    return `${QUOTE_REF_PREFIX}${payload}${QUOTE_REF_SUFFIX}`;
  }
  const record: Record<string, unknown> = { quoteId: value.quoteId, mode: "normal" };
  if (value.display === "inline") record.display = "inline";
  if (value.excerpt !== undefined) {
    record.excerpt = {
      ranges: value.excerpt.ranges.map(([start, end]) => [start, end]),
      lead: value.excerpt.lead,
      tail: value.excerpt.tail,
      basis: value.excerpt.basis
    };
  }
  return `${QUOTE_REF_V2_PREFIX}${escapeQuoteRefJson(JSON.stringify(record))}${QUOTE_REF_SUFFIX}`;
}

/**
 * Parse one complete QuoteRef marker.  Unknown versions, modes, fields, and
 * malformed payloads return null so callers can leave source text untouched.
 */
export function parseQuoteRef(marker: unknown): QuoteRef | null {
  if (typeof marker !== "string" || !marker.endsWith(QUOTE_REF_SUFFIX)) return null;
  const version = marker.startsWith(QUOTE_REF_PREFIX) ? 1 : marker.startsWith(QUOTE_REF_V2_PREFIX) ? 2 : 0;
  if (version === 0) return null;

  const payloadText = marker.slice((version === 1 ? QUOTE_REF_PREFIX : QUOTE_REF_V2_PREFIX).length, -QUOTE_REF_SUFFIX.length);
  if (payloadText.length === 0) return null;

  let payload: unknown;
  try {
    payload = JSON.parse(payloadText) as unknown;
  } catch (_error: unknown) {
    return null;
  }
  if (!isQuoteRefRecord(payload)) return null;

  // Keep each version's payload deliberately closed.  A future version can add
  // fields without making an unknown field look like an understood value.
  const keys = Object.keys(payload);
  if (!keys.includes("quoteId") || !keys.includes("mode")) return null;
  if (version === 1) {
    if (keys.length !== 2) return null;
    return { quoteId: payload.quoteId, mode: "normal" };
  }
  const allowed = new Set(["quoteId", "mode", "display", "excerpt"]);
  if (keys.some((key) => !allowed.has(key))) return null;
  // A v2 marker that a v1 marker could express is not canonical; reject it so one value has one spelling.
  if (!needsV2(payload) || payload.display === "block") return null;
  const result: { quoteId: string; mode: "normal"; display?: QuoteRefDisplay; excerpt?: QuoteRefExcerpt } = { quoteId: payload.quoteId, mode: "normal" };
  if (payload.display === "inline") result.display = "inline";
  if (payload.excerpt !== undefined) {
    result.excerpt = Object.freeze({
      ranges: Object.freeze(payload.excerpt.ranges.map(([start, end]) => Object.freeze([start, end] as const))),
      lead: payload.excerpt.lead,
      tail: payload.excerpt.tail,
      basis: payload.excerpt.basis
    });
  }
  return result;
}

const MARKDOWN_CONTROL_CHARACTERS = new Set([
  "\\", "`", "*", "_", "{", "}", "[", "]", "(", ")", "#", "+", "-", ".", "!", "|", ">", "~", "<", "&"
]);
const MARKDOWN_PROVENANCE_CHARACTERS = new Set([
  "\\", "`", "*", "_", "{", "}", "[", "]", "(", ")", "!", "|", "~", "<", ">", "&"
]);

function escapeMarkdownLiteral(value: string): string {
  let output = "";
  for (const character of value) {
    output += MARKDOWN_CONTROL_CHARACTERS.has(character) ? `\\${character}` : character;
  }
  // `==` marks a highlight; a single = is ordinary text.
  return output.replace(/={2,}/gu, (run) => "\\=".repeat(run.length));
}

function escapeMarkdownProvenanceField(value: string): string {
  // Provenance is embedded in a paragraph, so line-oriented markers such as
  // '-' and '.' are ordinary text here. Escape only characters that can still
  // introduce inline Markdown or raw HTML in that paragraph.
  let output = "";
  for (const character of value) {
    output += MARKDOWN_PROVENANCE_CHARACTERS.has(character) ? `\\${character}` : character;
  }
  // `==` marks a highlight; a single = is ordinary text.
  return output.replace(/={2,}/gu, (run) => "\\=".repeat(run.length));
}

function cleanProvenanceField(value: string): string {
  return value
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeEol(value: string, eol: string): string {
  return value.replace(/\r\n|\r|\n/g, eol);
}

/**
 * Create a readable Markdown provenance paragraph from the public quotation
 * allowlist. Extra runtime properties are intentionally never read.
 */
export function formatQuotationProvenance(input: QuotationInsertionInput): string {
  const title = cleanProvenanceField(input.title) || "無題";
  const authors = input.authors
    .map((author) => cleanProvenanceField(author))
    .filter((author) => author.length > 0)
    .map((author) => escapeMarkdownProvenanceField(author));
  const sourceId = cleanProvenanceField(input.sourceId) || "unknown";
  const annotationId = cleanProvenanceField(input.annotationId) || "unknown";
  const fields = [`出典: ${escapeMarkdownProvenanceField(title)}`];
  if (authors.length > 0) fields.push(`著者: ${authors.join("、")}`);
  fields.push(`source: ${escapeMarkdownProvenanceField(sourceId)}`);
  if (input.page !== undefined) fields.push(`p. ${input.page}`);
  fields.push(`annotation: ${escapeMarkdownProvenanceField(annotationId)}`);
  return fields.join(" / ");
}

function validateQuotation(input: QuotationInsertionInput): boolean {
  return typeof input === "object"
    && input !== null
    && typeof input.annotationId === "string"
    && input.annotationId.length > 0
    && typeof input.sourceId === "string"
    && input.sourceId.length > 0
    && typeof input.title === "string"
    && input.title.length > 0
    && Array.isArray(input.authors)
    && input.authors.every((author) => typeof author === "string")
    && typeof input.quote === "string"
    && input.quote.length > 0
    && (input.page === undefined || (typeof input.page === "number" && Number.isInteger(input.page) && input.page > 0));
}

function insertionSeparatorBefore(text: string, start: number, eol: string): string {
  if (start === 0) return "";
  const before = text.slice(0, start);
  if (before.endsWith(`${eol}${eol}`)) return "";
  if (before.endsWith(eol)) return eol;
  return `${eol}${eol}`;
}

function insertionSeparatorAfter(text: string, end: number, eol: string): string {
  if (end === text.length) return "";
  const after = text.slice(end);
  if (after.startsWith(`${eol}${eol}`)) return "";
  if (after.startsWith(eol)) return eol;
  return `${eol}${eol}`;
}

/**
 * Replace a UTF-16 selection with a literal quotation and public provenance.
 * The function is host-independent and does not normalize the existing text.
 */
export function insertQuotation(
  state: DocumentState,
  target: QuotationInsertionTarget,
  input: QuotationInsertionInput,
): QuotationInsertionResult {
  if (target === null || typeof target !== "object") return {
    kind: "error",
    code: "invalid-range",
    message: "The quotation selection is outside the current document.",
  };
  if (target.documentId !== state.documentId) return {
    kind: "error",
    code: "document-mismatch",
    message: "The quotation target belongs to another document.",
  };
  if (!Number.isInteger(target.start)
    || !Number.isInteger(target.end)
    || target.start < 0
    || target.end < target.start
    || target.end > state.currentText.length) {
    return {
      kind: "error",
      code: "invalid-range",
      message: "The quotation selection is outside the current document.",
    };
  }
  if (!validateQuotation(input)) return {
    kind: "error",
    code: "invalid-quotation",
    message: "The quotation data is invalid.",
  };

  const eolMatch = state.currentText.match(/\r\n|\r|\n/);
  const eol = eolMatch?.[0] ?? "\n";
  const quote = escapeMarkdownLiteral(normalizeEol(input.quote, eol));
  const provenance = formatQuotationProvenance(input);
  const coreFragment = `${quote}${eol}${eol}${provenance}`;
  const insertedText = `${insertionSeparatorBefore(state.currentText, target.start, eol)}${coreFragment}${insertionSeparatorAfter(state.currentText, target.end, eol)}`;
  const currentText = `${state.currentText.slice(0, target.start)}${insertedText}${state.currentText.slice(target.end)}`;
  const selection = target.start + insertedText.length;
  return {
    kind: "inserted",
    state: editDocument(state, currentText),
    insertedText,
    selectionStart: selection,
    selectionEnd: selection,
  };
}

/**
 * Replace a UTF-16 selection with a stable QuoteRef marker.
 *
 * This is the Slice C Normal authoring path.  It intentionally does not read
 * or embed quotation text, title, authors, page metadata, or a Source id.  The
 * existing insertQuotation function above remains available for legacy flows.
 */
export function insertQuoteRef(
  state: DocumentState,
  target: QuotationInsertionTarget,
  input: QuoteRef,
): QuoteRefInsertionResult {
  if (target === null || typeof target !== "object") return {
    kind: "error",
    code: "invalid-range",
    message: "The QuoteRef selection is outside the current document.",
  };
  if (target.documentId !== state.documentId) return {
    kind: "error",
    code: "document-mismatch",
    message: "The QuoteRef target belongs to another document.",
  };
  if (!Number.isInteger(target.start)
    || !Number.isInteger(target.end)
    || target.start < 0
    || target.end < target.start
    || target.end > state.currentText.length) {
    return {
      kind: "error",
      code: "invalid-range",
      message: "The QuoteRef selection is outside the current document.",
    };
  }
  if (!isQuoteRefRecord(input)) return {
    kind: "error",
    code: "invalid-quote-ref",
    message: "The QuoteRef data is invalid.",
  };

  const eolMatch = state.currentText.match(/\r\n|\r|\n/);
  const eol = eolMatch?.[0] ?? "\n";
  const marker = serializeQuoteRef(input);
  // An inline QuoteRef goes exactly at the cursor, inside the sentence; a block one gets its own paragraph.
  const insertedText = input.display === "inline"
    ? marker
    : `${insertionSeparatorBefore(state.currentText, target.start, eol)}${marker}${insertionSeparatorAfter(state.currentText, target.end, eol)}`;
  const currentText = `${state.currentText.slice(0, target.start)}${insertedText}${state.currentText.slice(target.end)}`;
  const selection = target.start + insertedText.length;
  return {
    kind: "inserted",
    state: editDocument(state, currentText),
    insertedText,
    selectionStart: selection,
    selectionEnd: selection,
  };
}
