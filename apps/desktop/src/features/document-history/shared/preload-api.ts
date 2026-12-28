/** Preload exposure: `window.maginalia.documentHistory`. Forwards only the contract's fields. */
import {
  DOCUMENT_HISTORY_KEEP_BRANCH_CHANNEL,
  DOCUMENT_HISTORY_KEEP_CURRENT_CHANNEL,
  DOCUMENT_HISTORY_LIST_CHANNEL,
  DOCUMENT_HISTORY_READ_CHANNEL,
  DOCUMENT_HISTORY_READ_TREE_CHANNEL,
  DOCUMENT_HISTORY_READ_UNDO_CHANNEL,
  DOCUMENT_HISTORY_WRITE_TREE_CHANNEL,
  DOCUMENT_HISTORY_WRITE_UNDO_CHANNEL,
  type DocumentHistoryBranchRequest,
  type DocumentHistoryKeepResult,
  type DocumentHistoryListResult,
  type DocumentHistoryReadRequest,
  type DocumentHistoryReadResult,
  type DocumentHistoryTreeRequest,
  type DocumentHistoryUndoRequest
} from "./ipc-contract";

export interface DocumentHistoryPreloadApi {
  list(sessionId: string): Promise<DocumentHistoryListResult>;
  read(request: DocumentHistoryReadRequest): Promise<DocumentHistoryReadResult>;
  /** Keeps the state on disk before it is replaced by a restore. */
  keepCurrent(sessionId: string): Promise<DocumentHistoryKeepResult>;
  keepBranch(request: DocumentHistoryBranchRequest): Promise<void>;
  /** The undo steps last written for this document, or null. */
  readUndo(sessionId: string): Promise<string | null>;
  writeUndo(request: DocumentHistoryUndoRequest): Promise<void>;
  /** The history tree last written for this document, or null. */
  readTree(sessionId: string): Promise<string | null>;
  writeTree(request: DocumentHistoryTreeRequest): Promise<void>;
}

export function createDocumentHistoryPreloadApi(
  invoke: (channel: string, ...args: readonly unknown[]) => Promise<unknown>
): DocumentHistoryPreloadApi {
  return {
    list: (sessionId) => invoke(DOCUMENT_HISTORY_LIST_CHANNEL, sessionId) as Promise<DocumentHistoryListResult>,
    read: ({ sessionId, entryId }) => invoke(DOCUMENT_HISTORY_READ_CHANNEL, { sessionId, entryId }) as Promise<DocumentHistoryReadResult>,
    keepCurrent: (sessionId) => invoke(DOCUMENT_HISTORY_KEEP_CURRENT_CHANNEL, sessionId) as Promise<DocumentHistoryKeepResult>,
    keepBranch: ({ sessionId, text }) => invoke(DOCUMENT_HISTORY_KEEP_BRANCH_CHANNEL, { sessionId, text }) as Promise<void>,
    readUndo: (sessionId) => invoke(DOCUMENT_HISTORY_READ_UNDO_CHANNEL, sessionId) as Promise<string | null>,
    writeUndo: ({ sessionId, snapshot }) => invoke(DOCUMENT_HISTORY_WRITE_UNDO_CHANNEL, { sessionId, snapshot }) as Promise<void>,
    readTree: (sessionId) => invoke(DOCUMENT_HISTORY_READ_TREE_CHANNEL, sessionId) as Promise<string | null>,
    writeTree: ({ sessionId, tree }) => invoke(DOCUMENT_HISTORY_WRITE_TREE_CHANNEL, { sessionId, tree }) as Promise<void>
  };
}
