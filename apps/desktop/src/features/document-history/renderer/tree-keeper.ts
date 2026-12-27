/**
 * Follows the editor and keeps each document's history tree (#74): every undo step of the editor is one node, undo
 * and redo only move in the tree, and writing on after going back starts another branch. Kept on this PC beside the
 * undo steps, so the tree is still there after the app was closed.
 */
import type { DocumentHistoryPreloadApi } from "../shared/preload-api";
import { treeRows, type TreeRow } from "../shared/history-rows";
import { addStep, createTree, extendStep, findText, graft, moveTo, parseTree, pruneTree, serializeTree, spliceBetween, textAt, textHash, type HistoryTree, type Splice } from "../shared/history-tree";
import { MAX_SNAPSHOT_LENGTH } from "../shared/undo-snapshot";

/** One change the editor made, in its own offsets (line breaks as \n, no BOM). */
export interface EditStep extends Splice {
  readonly kind: "edit" | "undo" | "redo";
  /** The editor put it into the same undo step as the change before it. */
  readonly joined: boolean;
  readonly before: () => string;
  readonly after: () => string;
}

export interface TreeSurface {
  onStep(listener: (step: EditStep) => void): () => void;
  body(): string;
  /** Puts this text on the screen as one ordinary edit; false when the editor cannot be written to now. */
  writeBody(text: string): boolean;
}

export interface TreeKeeper {
  leave(documentId: string): void;
  enter(documentId: string): void;
  saved(documentId: string): void;
  persist(): Promise<void>;
  /** The list for the document in the editor; null without one. */
  rows(): { readonly rows: readonly TreeRow[]; readonly steps: number; readonly loading: boolean } | null;
  jump(node: number): boolean;
  toggle(node: number): void;
  showMore(): void;
}

const PERSIST_INTERVAL_MS = 20_000;
const REMEMBERED_DOCUMENTS = 8;
const ROWS = 200;

export function createTreeKeeper(deps: {
  readonly surface: TreeSurface;
  readonly api: () => DocumentHistoryPreloadApi | null;
  /** What `rows()` says has changed. */
  readonly onChanged?: () => void;
  readonly now?: () => number;
}): TreeKeeper {
  const now = deps.now ?? Date.now;
  const remembered = new Map<string, { readonly tree: HistoryTree; readonly text: string }>();
  const expanded = new Set<number>();
  let current: string | null = null;
  let tree: HistoryTree = createTree(0);
  /** While the stored tree is read, steps go into a fresh one that is put below it afterwards. */
  let entered: string | null = null;
  /** The current node was made by typing just now and may still grow. */
  let growing = false;
  let limit = ROWS;
  let persistedAt = 0;
  /** A jump in progress: the change it makes is not a new step. */
  let jumping: number | null = null;

  /** The stored or remembered tree, with whatever changed elsewhere since as one more step. */
  function joinedWith(kept: { readonly tree: HistoryTree; readonly text: string }, text: string): HistoryTree {
    if (kept.text !== text) {
      const hash = textHash(text);
      kept.tree.nodes.get(kept.tree.current)!.hash ??= textHash(kept.text);
      const known = findText(kept.tree, hash);
      if (known !== null) moveTo(kept.tree, known);
      else addStep(kept.tree, spliceBetween(kept.text, text), () => kept.text, now(), true);
    }
    return kept.tree;
  }

  async function load(documentId: string): Promise<void> {
    const json = await deps.api()?.readTree(documentId).catch(() => null) ?? null;
    if (current !== documentId || entered === null) return;
    const initial = entered;
    entered = null;
    const kept = json === null ? null : parseTree(json);
    if (kept !== null) {
      const base = joinedWith(kept, initial);
      graft(base, tree, () => initial);
      tree = base;
      expanded.clear();
    }
    deps.onChanged?.();
  }

  async function write(documentId: string, value: HistoryTree, text: string): Promise<void> {
    const json = serializeTree(value, text, MAX_SNAPSHOT_LENGTH);
    if (json !== null) await deps.api()?.writeTree({ sessionId: documentId, tree: json }).catch(() => undefined);
  }

  deps.surface.onStep((step) => {
    if (current === null) return;
    const at = now();
    if (jumping !== null) {
      moveTo(tree, jumping);
      jumping = null;
      growing = false;
    } else if (step.kind !== "edit") {
      const node = tree.nodes.get(tree.current)!;
      node.hash ??= textHash(step.before());
      const known = findText(tree, textHash(step.after()));
      if (known !== null) moveTo(tree, known);
      else addStep(tree, step, step.before, at);
      growing = false;
    } else if (step.joined && growing) {
      extendStep(tree, step, step.before(), at);
    } else {
      addStep(tree, step, step.before, at);
      pruneTree(tree);
      growing = true;
    }
    deps.onChanged?.();
  });

  return {
    leave(documentId) {
      if (current !== documentId) return;
      current = null;
      if (entered !== null) { entered = null; return; }
      const text = deps.surface.body();
      remembered.delete(documentId);
      remembered.set(documentId, { tree, text });
      if (remembered.size > REMEMBERED_DOCUMENTS) remembered.delete(remembered.keys().next().value!);
      void write(documentId, tree, text);
    },
    enter(documentId) {
      current = documentId;
      growing = false;
      jumping = null;
      limit = ROWS;
      expanded.clear();
      persistedAt = now();
      const text = deps.surface.body();
      const kept = remembered.get(documentId);
      if (kept !== undefined) {
        entered = null;
        tree = joinedWith(kept, text);
      } else {
        entered = text;
        tree = createTree(now());
        void load(documentId);
      }
      deps.onChanged?.();
    },
    saved(documentId) {
      if (documentId !== current || entered !== null || now() - persistedAt < PERSIST_INTERVAL_MS) return;
      persistedAt = now();
      void write(documentId, tree, deps.surface.body());
    },
    async persist() {
      if (current !== null && entered === null) await write(current, tree, deps.surface.body());
    },
    rows: () => current === null ? null : { rows: treeRows(tree, expanded, limit), steps: tree.nodes.size - 1, loading: entered !== null },
    jump(node) {
      if (current === null || entered !== null || node === tree.current) return false;
      const before = deps.surface.body();
      const text = textAt(tree, before, node);
      if (text === null) return false;
      tree.nodes.get(tree.current)!.hash ??= textHash(before);
      if (text === before) {
        moveTo(tree, node);
      } else {
        jumping = node;
        const written = deps.surface.writeBody(text);
        jumping = null;
        if (!written) return false;
      }
      growing = false;
      deps.onChanged?.();
      return true;
    },
    toggle(node) {
      if (!expanded.delete(node)) expanded.add(node);
      deps.onChanged?.();
    },
    showMore() {
      limit += ROWS;
      deps.onChanged?.();
    }
  };
}
