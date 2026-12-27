/**
 * Document history IPC contract (#64). The renderer names a document by its opaque session and a kept state by
 * the ID the list gave it. No paths cross IPC. The renderer can add the end of an abandoned branch and replace the
 * undo steps and the history tree of its own document; it cannot change or delete a kept state.
 */
export const DOCUMENT_HISTORY_LIST_CHANNEL = "maginalia:document-history:list";
export const DOCUMENT_HISTORY_READ_CHANNEL = "maginalia:document-history:read";
export const DOCUMENT_HISTORY_KEEP_CURRENT_CHANNEL = "maginalia:document-history:keep-current";
export const DOCUMENT_HISTORY_KEEP_BRANCH_CHANNEL = "maginalia:document-history:keep-branch";
export const DOCUMENT_HISTORY_READ_UNDO_CHANNEL = "maginalia:document-history:read-undo";
export const DOCUMENT_HISTORY_WRITE_UNDO_CHANNEL = "maginalia:document-history:write-undo";
export const DOCUMENT_HISTORY_READ_TREE_CHANNEL = "maginalia:document-history:read-tree";
export const DOCUMENT_HISTORY_WRITE_TREE_CHANNEL = "maginalia:document-history:write-tree";

/**
 * Why a state was kept: the regular interval, a large part about to disappear, another program having changed the
 * file, a restore about to replace it, or the end of the steps that were undone before writing on (#74).
 */
export type DocumentHistoryReason = "auto" | "cut" | "outside" | "restore" | "branch";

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

export interface DocumentHistoryBranchRequest {
  readonly sessionId: string;
  readonly text: string;
}

export interface DocumentHistoryUndoRequest {
  readonly sessionId: string;
  readonly snapshot: string;
}

export interface DocumentHistoryTreeRequest {
  readonly sessionId: string;
  readonly tree: string;
}
