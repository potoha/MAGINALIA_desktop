/**
 * Shelf capture IPC contract (0.2.10, #71 A). The renderer sends only the quotation and the source fields the
 * user typed; main decides the Shelf, the request ID and the capture time, and writes through the same writer
 * as the Collector (commitShelfQuoteWithNativeLock, Shelf v0.4). No paths cross IPC.
 */
export const SHELF_CAPTURE_ADD_CHANNEL = "maginalia:shelf-capture:add";

/** Same limit as the Shelf record: a capture is a quotation, not a document. */
export const SHELF_CAPTURE_MAX_QUOTE_CHARS = 20_000;
export const SHELF_CAPTURE_MAX_FIELD_CHARS = 2_000;
export const SHELF_CAPTURE_MAX_AUTHORS = 32;

export interface ShelfCaptureRequest {
  readonly quote: string;
  /** Absent for a source that is not a Web page; `title` is then required. */
  readonly url?: string;
  readonly title?: string;
  readonly authors?: readonly string[];
  readonly comment?: string;
}

export type ShelfCaptureErrorCode =
  | "invalid-request"
  | "shelf-unconfigured"
  | "shelf-unavailable"
  | "shelf-busy"
  | "write-failed"
  | "untrusted-sender";

export type ShelfCaptureResult =
  | { readonly kind: "added" | "already-added"; readonly annotationId: string; readonly bookReused: boolean }
  | { readonly kind: "error"; readonly code: ShelfCaptureErrorCode; readonly message: string };
