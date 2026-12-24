/**
 * Main side of 「この文書の前の状態を見る」 (#64). The sender must be the live main window and own the document's
 * session. Nothing here writes a manuscript: a restore is an ordinary edit in the editor, saved the ordinary way.
 */
import {
  DOCUMENT_HISTORY_KEEP_CURRENT_CHANNEL,
  DOCUMENT_HISTORY_LIST_CHANNEL,
  DOCUMENT_HISTORY_READ_CHANNEL,
  type DocumentHistoryError,
  type DocumentHistoryKeepResult,
  type DocumentHistoryListResult,
  type DocumentHistoryReadResult
} from "../shared/ipc-contract";
import type { DocumentHistory } from "./document-history";
import type { HistoryStore } from "./history-store";

type Event = { readonly sender: object };

export interface DocumentHistoryMainOptions {
  readonly store: Pick<HistoryStore, "list" | "read">;
  readonly history: Pick<DocumentHistory, "failing" | "keepBeforeRestore">;
  readonly savedState: (owner: object, sessionId: string) => { readonly documentPath: string; readonly text: string; readonly savedAt: number } | null;
  readonly isTrustedSender: (sender: object) => boolean;
}

const failure = (message: string): DocumentHistoryError => ({ kind: "error", message });
const NOT_OPEN = "この文書を開き直してから、もう一度実行してください。";

export function createDocumentHistoryHandlers(options: DocumentHistoryMainOptions) {
  const stateOf = (event: Event, sessionId: unknown) =>
    options.isTrustedSender(event.sender) && typeof sessionId === "string" ? options.savedState(event.sender, sessionId) : null;
  return {
    list: async (event: Event, sessionId: unknown): Promise<DocumentHistoryListResult> => {
      const state = stateOf(event, sessionId);
      if (state === null) return failure(NOT_OPEN);
      try {
        return { kind: "listed", entries: await options.store.list(state.documentPath), failing: options.history.failing(state.documentPath) };
      } catch {
        return failure("前の状態を読み込めませんでした。");
      }
    },
    read: async (event: Event, payload: unknown): Promise<DocumentHistoryReadResult> => {
      const request = (payload ?? {}) as { readonly sessionId?: unknown; readonly entryId?: unknown };
      const state = stateOf(event, request.sessionId);
      if (state === null || typeof request.entryId !== "string") return failure(NOT_OPEN);
      try {
        return { kind: "read", text: await options.store.read(state.documentPath, request.entryId) };
      } catch {
        return failure("この状態は読み込めませんでした。ほかの時刻を選んでください。");
      }
    },
    keepCurrent: async (event: Event, sessionId: unknown): Promise<DocumentHistoryKeepResult> => {
      const state = stateOf(event, sessionId);
      if (state === null) return failure(NOT_OPEN);
      try {
        await options.history.keepBeforeRestore(state.documentPath, state.text, state.savedAt);
        return { kind: "kept" };
      } catch {
        return failure("今の状態を残せなかったため、戻しませんでした。原稿はそのままです。ディスクの空きを確かめてください。");
      }
    }
  };
}

export function registerDocumentHistoryMain(options: DocumentHistoryMainOptions & {
  readonly ipcMain: { handle(channel: string, listener: (event: Event, payload: unknown) => Promise<unknown>): void };
}): void {
  const handlers = createDocumentHistoryHandlers(options);
  options.ipcMain.handle(DOCUMENT_HISTORY_LIST_CHANNEL, handlers.list);
  options.ipcMain.handle(DOCUMENT_HISTORY_READ_CHANNEL, handlers.read);
  options.ipcMain.handle(DOCUMENT_HISTORY_KEEP_CURRENT_CHANNEL, handlers.keepCurrent);
}
