/**
 * Keeps undo and redo per document (#74): over a change of tab, and over closing and reopening the app. When a person
 * goes back and then writes on, the redo steps are gone from the editor, so the text they led to is kept as an
 * earlier state of the document and can be opened from the list.
 */
import type { DocumentHistoryPreloadApi } from "../shared/preload-api";
import { droppedLength } from "../shared/policy";
import { parseUndo, serializeUndo, type UndoSnapshot } from "../shared/undo-snapshot";

/** Shorter than this and the abandoned branch is a corrected slip, not something to come back to. */
export const BRANCH_CHARACTERS = 20;
const PERSIST_INTERVAL_MS = 20_000;
const REMEMBERED_DOCUMENTS = 8;

export interface AbandonedBranch {
  readonly tip: string;
  readonly base: string;
}

export interface UndoSurface {
  takeUndo(): UndoSnapshot | null;
  /** False when the steps could not be put back; the text on the screen is never changed. */
  restoreUndo(snapshot: UndoSnapshot): boolean;
  onBranchLeft(listener: (branch: AbandonedBranch | Promise<AbandonedBranch | null>) => void): () => void;
}

export interface UndoKeeper {
  /** Before another document replaces this one in the editor. */
  leave(documentId: string): void;
  /** After the document's text was put into the editor. */
  enter(documentId: string): void;
  /** The document was saved: its steps are written now or a little later. */
  saved(documentId: string): void;
  /** Writes the steps of the document in the editor now (quit, restart of the window). */
  persist(): Promise<void>;
}

export function createUndoKeeper(deps: {
  readonly surface: UndoSurface;
  readonly api: () => DocumentHistoryPreloadApi | null;
  /** Stored steps arrived after the document was shown: whether undo is possible has changed. */
  readonly onLoaded?: () => void;
  readonly now?: () => number;
}): UndoKeeper {
  const now = deps.now ?? Date.now;
  const remembered = new Map<string, UndoSnapshot>();
  let current: string | null = null;
  /** The stored steps are still being read: nothing may be written over them yet. */
  let loading = false;
  let persistedAt = 0;

  async function write(documentId: string, snapshot: UndoSnapshot | null): Promise<void> {
    const json = snapshot === null ? null : serializeUndo(snapshot);
    if (json === null) return;
    await deps.api()?.writeUndo({ sessionId: documentId, snapshot: json }).catch(() => undefined);
  }

  async function load(documentId: string): Promise<void> {
    loading = true;
    try {
      const json = await deps.api()?.readUndo(documentId).catch(() => null) ?? null;
      const snapshot = json === null ? null : parseUndo(json);
      // Already typed in the meantime: those steps are newer and stay.
      if (current === documentId && snapshot !== null && deps.surface.takeUndo() === null && deps.surface.restoreUndo(snapshot)) deps.onLoaded?.();
    } finally {
      if (current === documentId) loading = false;
    }
  }

  const recordBranch = (sessionId: string, branch: AbandonedBranch | null): void => {
    if (branch === null || droppedLength(branch.tip, branch.base) < BRANCH_CHARACTERS) return;
    void deps.api()?.keepBranch({ sessionId, text: branch.tip }).catch(() => undefined);
  };

  deps.surface.onBranchLeft((branch) => {
    const sessionId = current;
    if (sessionId === null) return;
    if (branch instanceof Promise) {
      void branch.then((resolved) => recordBranch(sessionId, resolved)).catch(() => undefined);
    } else {
      recordBranch(sessionId, branch);
    }
  });

  return {
    leave(documentId) {
      const snapshot = loading ? null : deps.surface.takeUndo();
      current = null;
      loading = false;
      if (snapshot === null) return;
      remembered.delete(documentId);
      remembered.set(documentId, snapshot);
      if (remembered.size > REMEMBERED_DOCUMENTS) remembered.delete(remembered.keys().next().value!);
      void write(documentId, snapshot);
    },
    enter(documentId) {
      current = documentId;
      loading = false;
      persistedAt = now();
      const snapshot = remembered.get(documentId);
      if (snapshot === undefined || !deps.surface.restoreUndo(snapshot)) void load(documentId);
    },
    saved(documentId) {
      if (documentId !== current || loading || now() - persistedAt < PERSIST_INTERVAL_MS) return;
      persistedAt = now();
      void write(documentId, deps.surface.takeUndo());
    },
    async persist() {
      if (current !== null && !loading) await write(current, deps.surface.takeUndo());
    }
  };
}
