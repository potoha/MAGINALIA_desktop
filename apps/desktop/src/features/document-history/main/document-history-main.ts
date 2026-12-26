/**
 * Main side of 「この文書の前の状態を見る」 (#64). The sender must be the live main window and own the document's
 * session. Nothing here writes a manuscript: a restore is an ordinary edit in the editor, saved the ordinary way.
 */
import {
  DOCUMENT_HISTORY_KEEP_BRANCH_CHANNEL,
  DOCUMENT_HISTORY_KEEP_CURRENT_CHANNEL,
  DOCUMENT_HISTORY_LIST_CHANNEL,
  DOCUMENT_HISTORY_READ_CHANNEL,
  DOCUMENT_HISTORY_READ_TREE_CHANNEL,
  DOCUMENT_HISTORY_READ_UNDO_CHANNEL,
  DOCUMENT_HISTORY_WRITE_TREE_CHANNEL,
  DOCUMENT_HISTORY_WRITE_UNDO_CHANNEL,
  type DocumentHistoryError,
  type DocumentHistoryKeepResult,
  type DocumentHistoryListResult,
  type DocumentHistoryReadResult
} from "../shared/ipc-contract";
import { MAX_MARKDOWN_BYTES } from "../../../markdown-ipc";
import { MAX_SNAPSHOT_LENGTH } from "../shared/undo-snapshot";
import type { DocumentHistory } from "./document-history";
import type { HistoryStore } from "./history-store";

type Event = { readonly sender: object };

export interface DocumentHistoryMainOptions {
  readonly store: Pick<HistoryStore, "list" | "read" | "keep" | "readUndo" | "writeUndo" | "readTree" | "writeTree">;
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
    },
    keepBranch: async (event: Event, payload: unknown): Promise<void> => {
      const request = (payload ?? {}) as { readonly sessionId?: unknown; readonly text?: unknown };
      const state = stateOf(event, request.sessionId);
      if (state === null || typeof request.text !== "string" || Buffer.byteLength(request.text, "utf8") > MAX_MARKDOWN_BYTES) return;
      await options.store.keep(state.documentPath, request.text, Date.now(), "branch").catch(() => undefined);
    },
    readUndo: async (event: Event, sessionId: unknown): Promise<string | null> => {
      const state = stateOf(event, sessionId);
      return state === null ? null : options.store.readUndo(state.documentPath).catch(() => null);
    },
    writeUndo: async (event: Event, payload: unknown): Promise<void> => {
      const request = (payload ?? {}) as { readonly sessionId?: unknown; readonly snapshot?: unknown };
      const state = stateOf(event, request.sessionId);
      if (state === null || typeof request.snapshot !== "string" || request.snapshot.length > MAX_SNAPSHOT_LENGTH) return;
      await options.store.writeUndo(state.documentPath, request.snapshot).catch(() => undefined);
    },
    readTree: async (event: Event, sessionId: unknown): Promise<string | null> => {
      const state = stateOf(event, sessionId);
      return state === null ? null : options.store.readTree(state.documentPath).catch(() => null);
    },
    writeTree: async (event: Event, payload: unknown): Promise<void> => {
      const request = (payload ?? {}) as { readonly sessionId?: unknown; readonly tree?: unknown };
      const state = stateOf(event, request.sessionId);
      if (state === null || typeof request.tree !== "string" || request.tree.length > MAX_SNAPSHOT_LENGTH) return;
      await options.store.writeTree(state.documentPath, request.tree).catch(() => undefined);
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
  options.ipcMain.handle(DOCUMENT_HISTORY_KEEP_BRANCH_CHANNEL, handlers.keepBranch);
  options.ipcMain.handle(DOCUMENT_HISTORY_READ_UNDO_CHANNEL, handlers.readUndo);
  options.ipcMain.handle(DOCUMENT_HISTORY_WRITE_UNDO_CHANNEL, handlers.writeUndo);
  options.ipcMain.handle(DOCUMENT_HISTORY_READ_TREE_CHANNEL, handlers.readTree);
  options.ipcMain.handle(DOCUMENT_HISTORY_WRITE_TREE_CHANNEL, handlers.writeTree);
}
