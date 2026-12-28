/**
 * Quotation correction IPC contract (#174). The renderer names a quotation by the ID its quote-ref carries;
 * main finds the record, says where it is corrected, and writes. No paths cross IPC.
 */
export const QUOTE_CORRECTION_READ_CHANNEL = "maginalia:quote-correction:read";
export const QUOTE_CORRECTION_WRITE_CHANNEL = "maginalia:quote-correction:write";

export interface QuoteCorrectionText {
  readonly quote: string;
  /** Absent when the source has no page. */
  readonly page?: number;
  readonly memo: string;
}

export interface QuoteCorrectionRequest {
  readonly annotationId: string;
  /** The state of the record the dialog showed. */
  readonly revision: string;
  readonly text: QuoteCorrectionText;
}

export type QuoteCorrectionErrorCode =
  | "invalid-request"
  | "not-found"
  | "not-correctable"
  | "changed-elsewhere"
  | "shelf-unconfigured"
  | "shelf-unavailable"
  | "shelf-busy"
  | "write-failed"
  | "untrusted-sender";

export interface QuoteCorrectionError {
  readonly kind: "error";
  readonly code: QuoteCorrectionErrorCode;
  readonly message: string;
}

export type QuoteCorrectionReadResult =
  | { readonly kind: "shelf"; readonly annotationId: string; readonly revision: string; readonly text: QuoteCorrectionText }
  /** The Reviewer is the source of this quotation; it is corrected there (one way, Reviewer to Shelf). */
  | { readonly kind: "reviewer"; readonly reviewerAnnotationId: string }
  | QuoteCorrectionError;

export type QuoteCorrectionWriteResult = { readonly kind: "corrected" | "unchanged" } | QuoteCorrectionError;
