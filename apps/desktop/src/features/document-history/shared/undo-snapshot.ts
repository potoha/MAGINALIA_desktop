/**
 * The undo and redo steps of one document, as kept between two sittings (#74). `history` is CodeMirror's own
 * serialized history and is only read back by the same editor; it fits exactly the text stored beside it. Pure.
 */
export interface UndoSnapshot {
  /** The editor's text (line breaks as \n, no BOM) the steps belong to. */
  readonly text: string;
  readonly history: { readonly done: readonly unknown[]; readonly undone: readonly unknown[] };
}

export const MAX_SNAPSHOT_LENGTH = 16_000_000;

/** Lets the oldest undo steps go until it fits. Null when even the text alone is too long. */
export function serializeUndo(snapshot: UndoSnapshot, limit = MAX_SNAPSHOT_LENGTH): string | null {
  let done = snapshot.history.done;
  let undone = snapshot.history.undone;
  for (;;) {
    const json = JSON.stringify({ version: 1, text: snapshot.text, history: { done, undone } });
    if (json.length <= limit) return done.length + undone.length === 0 ? null : json;
    if (done.length + undone.length === 0) return null;
    // Index 0 is the oldest undo step and the last redo step.
    if (done.length > 0) done = done.slice(Math.ceil(done.length / 2));
    else undone = undone.slice(Math.ceil(undone.length / 2));
  }
}

export function parseUndo(json: string): UndoSnapshot | null {
  try {
    const value = JSON.parse(json) as { version?: unknown; text?: unknown; history?: { done?: unknown; undone?: unknown } } | null;
    if (value?.version !== 1 || typeof value.text !== "string" || !Array.isArray(value.history?.done) || !Array.isArray(value.history.undone)) return null;
    return { text: value.text, history: { done: value.history.done, undone: value.history.undone } };
  } catch {
    return null;
  }
}
