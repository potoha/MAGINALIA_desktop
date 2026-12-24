/**
 * Document history IPC contract (#64). The renderer names a document by its opaque session and a kept state by
 * the ID the list gave it. No paths cross IPC, and the renderer cannot write or delete a kept state.
 */
export const DOCUMENT_HISTORY_LIST_CHANNEL = "maginalia:document-history:list";
export const DOCUMENT_HISTORY_READ_CHANNEL = "maginalia:document-history:read";
export const DOCUMENT_HISTORY_KEEP_CURRENT_CHANNEL = "maginalia:document-history:keep-current";

/**
 * Why a state was kept: the regular interval, a large part about to disappear, another program having changed the
 * file, or a restore about to replace it.
 */
export type DocumentHistoryReason = "auto" | "cut" | "outside" | "restore";

export interface DocumentHistoryEntry {
  readonly id: string;
  /** ISO time at which this state was saved. */
  readonly at: string;
  readonly reason: DocumentHistoryReason;
  /** Characters without line breaks. */
  readonly characters: number;
}

export interface DocumentHistoryError {
  readonly kind: "error";
  readonly message: string;
}

export type DocumentHistoryListResult =
  /** Newest first. `failing`: the latest attempt to keep a state of this document did not succeed. */
  | { readonly kind: "listed"; readonly entries: readonly DocumentHistoryEntry[]; readonly failing: boolean }
  | DocumentHistoryError;

export type DocumentHistoryReadResult = { readonly kind: "read"; readonly text: string } | DocumentHistoryError;

export type DocumentHistoryKeepResult = { readonly kind: "kept" } | DocumentHistoryError;

export interface DocumentHistoryReadRequest {
  readonly sessionId: string;
  readonly entryId: string;
}
