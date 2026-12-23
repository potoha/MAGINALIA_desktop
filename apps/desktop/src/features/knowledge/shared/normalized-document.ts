/**
 * Normalized Document Contract v1 (0.2.4, #47, KNW-01).
 *
 * The one shape every importer adapter (Markdown, DOCX, text-layer PDF; later scanned PDF / image via OCR, #49)
 * produces. It is the durable, portable record of an imported document: plain JSON with relative asset paths,
 * SHA-256 digests and explicit unknowns, never a machine path. Search state is derived from it and can always be
 * rebuilt (KNW-06).
 *
 * Unknown values are explicit (`"unknown"`), never a guessed default, empty string, 0 or false (D064 / D065).
 * Pure module: no Node, no DOM.
 */

export const NORMALIZED_DOCUMENT_FORMAT = "maginalia-normalized-document";
export const NORMALIZED_DOCUMENT_VERSION = 1;
/** Inside a Project. Each document gets `<id>/document.json`, `<id>/original.<ext>` and `<id>/assets/`. */
export const KNOWLEDGE_RELATIVE_ROOT = ".maginalia/knowledge";
export const MAX_IMPORT_FILE_BYTES = 100 * 1024 * 1024;
export const MAX_DOCUMENT_JSON_BYTES = 64 * 1024 * 1024;

export const UNKNOWN = "unknown" as const;
export type Unknown = typeof UNKNOWN;

export type SourceFormat = "markdown" | "docx" | "pdf" | "image";

export const SOURCE_MEDIA_TYPES: Readonly<Record<SourceFormat, string>> = Object.freeze({
  markdown: "text/markdown",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  pdf: "application/pdf",
  /** 0.2.11 (#49): the actual type (image/png or image/jpeg) is decided from the bytes; this is the fallback. */
  image: "image/png"
});

export const SOURCE_EXTENSIONS: Readonly<Record<SourceFormat, readonly string[]>> = Object.freeze({
  markdown: [".md", ".markdown"],
  docx: [".docx"],
  pdf: [".pdf"],
  image: [".png", ".jpg", ".jpeg"]
});

/** Where a piece of content sits in the original. Page numbers are 1-based; `unknown` when the format has none. */
export interface Locator {
  readonly page: number | Unknown;
  /** Reading order within the whole document, 0-based, unique across segments. */
  readonly order: number;
}

export type SegmentKind = "heading" | "paragraph" | "list-item" | "quote" | "code" | "table" | "figure";

export interface Segment {
  readonly id: string;
  readonly kind: SegmentKind;
  /** Heading level 1-6; `unknown` for other kinds. */
  readonly level: number | Unknown;
  /** Plain text (for a table: cells joined by tabs and rows by newlines; for a figure: its caption or alt text). */
  readonly text: string;
  readonly locator: Locator;
  /** `table` segments: the table id; `figure` segments: the figure id. */
  readonly ref?: string;
  /** 0.2.11 (#49): `ocr` when the text was recognised from an image rather than read from the file. */
  readonly origin?: "ocr";
}

export interface Asset {
  /** Relative to the document folder, always under `assets/`, forward slashes. */
  readonly path: string;
  readonly mediaType: string;
  readonly sha256: string;
  readonly byteLength: number;
}

export interface Figure {
  readonly id: string;
  /** The extracted image, or `unknown` when the image could not be carried over (see issues). */
  readonly asset: string | Unknown;
  readonly caption: string | Unknown;
  readonly locator: Locator;
}

export interface Table {
  readonly id: string;
  readonly rows: readonly (readonly string[])[];
  readonly locator: Locator;
}

export type IssueCode =
  | "empty-document"
  | "no-text-layer"
  | "page-without-text"
  | "image-not-imported"
  | "unsupported-content"
  | "malformed-content"
  | "title-unknown"
  /** 0.2.11 (#49): an image page waits for OCR because the engine is not installed or not configured. */
  | "ocr-unavailable"
  /** 0.2.11 (#49): the engine ran but failed or returned something unusable for this page. */
  | "ocr-failed";

export interface ImportIssue {
  readonly code: IssueCode;
  readonly message: string;
  readonly locator?: Locator;
}

export interface SourceRecord {
  readonly format: SourceFormat;
  /** The original file name only (no folder). */
  readonly fileName: string;
  readonly mediaType: string;
  readonly sha256: string;
  readonly byteLength: number;
  /** The byte-identical copy kept with the document, relative to its folder. */
  readonly original: string;
  readonly pageCount: number | Unknown;
}

export interface Provenance {
  /** e.g. `markdown@1`. */
  readonly adapter: string;
  readonly importer: string;
  /** ISO 8601, UTC. */
  readonly importedAt: string;
  /** 0.2.11 (#49): which OCR engine recognised the `origin: "ocr"` segments, when any did. */
  readonly ocr?: OcrProvenance;
}

export interface OcrProvenance {
  readonly engine: string;
  readonly version: string;
  readonly commit: string | Unknown;
  /** ISO 8601, UTC, of the last page recognised. */
  readonly executedAt: string;
}

export interface NormalizedDocument {
  readonly format: typeof NORMALIZED_DOCUMENT_FORMAT;
  readonly version: typeof NORMALIZED_DOCUMENT_VERSION;
  /** `doc-<first 16 hex of the source SHA-256>`: the same bytes always get the same id (repeat imports). */
  readonly id: string;
  readonly title: string | Unknown;
  /** `complete`: everything supported was carried over; `partial`: some content was skipped (see issues). */
  readonly status: "complete" | "partial";
  readonly source: SourceRecord;
  readonly provenance: Provenance;
  readonly segments: readonly Segment[];
  readonly figures: readonly Figure[];
  readonly tables: readonly Table[];
  readonly assets: readonly Asset[];
  readonly issues: readonly ImportIssue[];
}

/** What an adapter returns; the importer adds identity, source record, provenance and status. */
export interface AdapterOutput {
  readonly title: string | Unknown;
  readonly pageCount: number | Unknown;
  readonly segments: readonly Segment[];
  readonly figures: readonly Figure[];
  readonly tables: readonly Table[];
  /** Asset bytes to write under `assets/`. `name` is a safe file name chosen by the adapter. */
  readonly assets: readonly { readonly name: string; readonly mediaType: string; readonly bytes: Uint8Array }[];
  readonly issues: readonly ImportIssue[];
  /** 0.2.11 (#49): set when any segment was recognised by OCR. */
  readonly ocr?: OcrProvenance;
}

export function documentIdForSha256(sha256: string): string {
  return `doc-${sha256.slice(0, 16)}`;
}

export function detectSourceFormat(fileName: string): SourceFormat | null {
  const lower = fileName.toLowerCase();
  for (const [format, extensions] of Object.entries(SOURCE_EXTENSIONS) as [SourceFormat, readonly string[]][]) {
    if (extensions.some((extension) => lower.endsWith(extension))) return format;
  }
  return null;
}

/** Full plain text of a document, in reading order (search and excerpts). */
export function documentPlainText(document: Pick<NormalizedDocument, "segments">): string {
  return document.segments.map((segment) => segment.text).filter((text) => text.length > 0).join("\n");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

const SEGMENT_KINDS: readonly SegmentKind[] = ["heading", "paragraph", "list-item", "quote", "code", "table", "figure"];
const SHA256 = /^[0-9a-f]{64}$/u;
const DOC_ID = /^doc-[0-9a-f]{16}$/u;

function isLocator(value: unknown): value is Locator {
  return isRecord(value)
    && (value.page === UNKNOWN || (typeof value.page === "number" && Number.isInteger(value.page) && value.page >= 1))
    && typeof value.order === "number" && Number.isInteger(value.order) && value.order >= 0;
}

function isRelativeAssetPath(value: unknown): value is string {
  return typeof value === "string" && /^assets\/[A-Za-z0-9._-]{1,120}$/u.test(value);
}

/**
 * Structural check of a stored document (KNW-01). Returns a reason when it is not a valid v1 document, so a
 * damaged or hand-edited record is reported instead of being trusted.
 */
export function validateNormalizedDocument(value: unknown): { readonly ok: true; readonly document: NormalizedDocument } | { readonly ok: false; readonly reason: string } {
  const fail = (reason: string) => ({ ok: false as const, reason });
  if (!isRecord(value)) return fail("not an object");
  if (value.format !== NORMALIZED_DOCUMENT_FORMAT) return fail("format");
  if (value.version !== NORMALIZED_DOCUMENT_VERSION) return fail(typeof value.version === "number" && value.version > NORMALIZED_DOCUMENT_VERSION ? "newer-version" : "version");
  if (typeof value.id !== "string" || !DOC_ID.test(value.id)) return fail("id");
  if (!(value.title === UNKNOWN || typeof value.title === "string")) return fail("title");
  if (value.status !== "complete" && value.status !== "partial") return fail("status");
  const source = value.source;
  if (!isRecord(source)) return fail("source");
  if (!(source.format === "markdown" || source.format === "docx" || source.format === "pdf" || source.format === "image")) return fail("source.format");
  if (typeof source.fileName !== "string" || source.fileName.length === 0 || /[\\/]/u.test(source.fileName)) return fail("source.fileName");
  if (typeof source.sha256 !== "string" || !SHA256.test(source.sha256)) return fail("source.sha256");
  if (documentIdForSha256(source.sha256) !== value.id) return fail("id does not match source.sha256");
  if (typeof source.byteLength !== "number" || source.byteLength < 0) return fail("source.byteLength");
  if (typeof source.original !== "string" || !/^original\.[a-z]{2,8}$/u.test(source.original)) return fail("source.original");
  if (!(source.pageCount === UNKNOWN || (typeof source.pageCount === "number" && source.pageCount >= 0))) return fail("source.pageCount");
  if (typeof source.mediaType !== "string") return fail("source.mediaType");
  const provenance = value.provenance;
  if (!isRecord(provenance) || typeof provenance.adapter !== "string" || typeof provenance.importer !== "string" || typeof provenance.importedAt !== "string") return fail("provenance");
  if (provenance.ocr !== undefined) {
    const ocr = provenance.ocr;
    if (!isRecord(ocr) || typeof ocr.engine !== "string" || typeof ocr.version !== "string" || typeof ocr.executedAt !== "string"
      || !(ocr.commit === UNKNOWN || typeof ocr.commit === "string")) return fail("provenance.ocr");
  }
  if (!Array.isArray(value.segments) || !Array.isArray(value.figures) || !Array.isArray(value.tables) || !Array.isArray(value.assets) || !Array.isArray(value.issues)) return fail("lists");
  const orders = new Set<number>();
  for (const segment of value.segments) {
    if (!isRecord(segment) || typeof segment.id !== "string" || !SEGMENT_KINDS.includes(segment.kind as SegmentKind)) return fail("segment");
    if (typeof segment.text !== "string" || !isLocator(segment.locator)) return fail("segment fields");
    if (!(segment.level === UNKNOWN || (typeof segment.level === "number" && segment.level >= 1 && segment.level <= 6))) return fail("segment.level");
    if (segment.origin !== undefined && segment.origin !== "ocr") return fail("segment.origin");
    if (orders.has(segment.locator.order)) return fail("segment order not unique");
    orders.add(segment.locator.order);
  }
  const assetPaths = new Set<string>();
  for (const asset of value.assets) {
    if (!isRecord(asset) || !isRelativeAssetPath(asset.path) || typeof asset.sha256 !== "string" || !SHA256.test(asset.sha256)
      || typeof asset.byteLength !== "number" || typeof asset.mediaType !== "string") return fail("asset");
    assetPaths.add(asset.path);
  }
  for (const figure of value.figures) {
    if (!isRecord(figure) || typeof figure.id !== "string" || !isLocator(figure.locator)) return fail("figure");
    if (!(figure.asset === UNKNOWN || (typeof figure.asset === "string" && assetPaths.has(figure.asset)))) return fail("figure.asset");
    if (!(figure.caption === UNKNOWN || typeof figure.caption === "string")) return fail("figure.caption");
  }
  for (const table of value.tables) {
    if (!isRecord(table) || typeof table.id !== "string" || !isLocator(table.locator) || !Array.isArray(table.rows)
      || !table.rows.every((row) => Array.isArray(row) && row.every((cell) => typeof cell === "string"))) return fail("table");
  }
  for (const issue of value.issues) {
    if (!isRecord(issue) || typeof issue.code !== "string" || typeof issue.message !== "string") return fail("issue");
  }
  return { ok: true, document: value as unknown as NormalizedDocument };
}
