/** Preload exposure: `window.maginalia.documentHistory`. Forwards only the contract's fields. */
import {
  DOCUMENT_HISTORY_KEEP_CURRENT_CHANNEL,
  DOCUMENT_HISTORY_LIST_CHANNEL,
  DOCUMENT_HISTORY_READ_CHANNEL,
  type DocumentHistoryKeepResult,
  type DocumentHistoryListResult,
  type DocumentHistoryReadRequest,
  type DocumentHistoryReadResult
} from "./ipc-contract";

export interface DocumentHistoryPreloadApi {
  list(sessionId: string): Promise<DocumentHistoryListResult>;
  read(request: DocumentHistoryReadRequest): Promise<DocumentHistoryReadResult>;
  /** Keeps the state on disk before it is replaced by a restore. */
  keepCurrent(sessionId: string): Promise<DocumentHistoryKeepResult>;
}

export function createDocumentHistoryPreloadApi(
  invoke: (channel: string, ...args: readonly unknown[]) => Promise<unknown>
): DocumentHistoryPreloadApi {
  return {
    list: (sessionId) => invoke(DOCUMENT_HISTORY_LIST_CHANNEL, sessionId) as Promise<DocumentHistoryListResult>,
    read: ({ sessionId, entryId }) => invoke(DOCUMENT_HISTORY_READ_CHANNEL, { sessionId, entryId }) as Promise<DocumentHistoryReadResult>,
    keepCurrent: (sessionId) => invoke(DOCUMENT_HISTORY_KEEP_CURRENT_CHANNEL, sessionId) as Promise<DocumentHistoryKeepResult>
  };
}
