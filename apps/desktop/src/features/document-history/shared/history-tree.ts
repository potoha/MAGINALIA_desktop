/**
 * The history of one document as a tree (#74): one node per editing step, each holding only what it changed from its
 * parent. Going back and writing on starts another branch; nothing is overwritten. Pure.
 *
 * Only the current text is held whole. Any other state is rebuilt from it by taking steps back up to the common
 * ancestor and forward again, which is why a step keeps both what it removed and what it put in.
 */

/** One change to a text: at `from`, `del` was replaced by `ins`. */
export interface Splice { readonly from: number; readonly del: string; readonly ins: string }

export interface HistoryNode extends Splice {
  readonly id: number;
  readonly parent: number | null;
  readonly at: number;
  /** Changed somewhere else (another program, another window) rather than typed here. */
  readonly outside?: boolean;
  /** Identifies the whole text at this node; null only while it is the current node and still being typed. */
  hash: string | null;
}

export interface HistoryTree {
  readonly nodes: Map<number, HistoryNode>;
  /** The child last visited of each node: the line that is drawn straight on. */
  readonly next: Map<number, number>;
  current: number;
  nextId: number;
}

export const MAX_TREE_NODES = 3_000;
/** Characters of removed and inserted text kept for one document. */
export const MAX_TREE_CHARACTERS = 4_000_000;

export function textHash(text: string): string {
  let low = 0x811c9dc5;
  let high = 0x01000193;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    low = Math.imul(low ^ code, 0x01000193);
    high = Math.imul(high ^ code, 0x85ebca6b);
  }
  return `${(low >>> 0).toString(36)}.${(high >>> 0).toString(36)}.${text.length.toString(36)}`;
}

export function spliceBetween(before: string, after: string): Splice {
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before.charCodeAt(start) === after.charCodeAt(start)) start += 1;
  let end = 0;
  while (end < shorter - start && before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)) end += 1;
  return { from: start, del: before.slice(start, before.length - end), ins: after.slice(start, after.length - end) };
}

const apply = (text: string, splice: Splice): string => text.slice(0, splice.from) + splice.ins + text.slice(splice.from + splice.del.length);
const revert = (text: string, splice: Splice): string => text.slice(0, splice.from) + splice.del + text.slice(splice.from + splice.ins.length);

function tryApply(text: string, splice: Splice): string | null {
  if (splice.from < 0 || splice.from + splice.del.length > text.length) return null;
  if (text.slice(splice.from, splice.from + splice.del.length) !== splice.del) return null;
  return apply(text, splice);
}

function tryRevert(text: string, splice: Splice): string | null {
  if (splice.from < 0 || splice.from + splice.ins.length > text.length) return null;
  if (text.slice(splice.from, splice.from + splice.ins.length) !== splice.ins) return null;
  return revert(text, splice);
}

/** Two changes in a row as one; `between` is the text after the first and before the second. */
export function joinSplices(first: Splice, second: Splice, between: string): Splice {
  const from = Math.min(first.from, second.from);
  const to = Math.max(first.from + first.ins.length, second.from + second.del.length);
  const middle = between.slice(from, to);
  return { from, del: revert(middle, { ...first, from: first.from - from }), ins: apply(middle, { ...second, from: second.from - from }) };
}

export function createTree(at: number): HistoryTree {
  return { nodes: new Map([[1, { id: 1, parent: null, at, from: 0, del: "", ins: "", hash: null }]]), next: new Map(), current: 1, nextId: 2 };
}

export function childrenOf(tree: HistoryTree): ReadonlyMap<number, readonly number[]> {
  const children = new Map<number, number[]>();
  for (const node of tree.nodes.values()) {
    if (node.parent === null) continue;
    const list = children.get(node.parent);
    if (list === undefined) children.set(node.parent, [node.id]);
    else list.push(node.id);
  }
  return children;
}

/** A new step from the current node, which is sealed with the hash of the text it stands for. */
export function addStep(tree: HistoryTree, splice: Splice, before: () => string, at: number, outside = false): number {
  const parent = tree.nodes.get(tree.current)!;
  parent.hash ??= textHash(before());
  const id = tree.nextId;
  tree.nextId += 1;
  tree.nodes.set(id, { id, parent: parent.id, at, from: splice.from, del: splice.del, ins: splice.ins, hash: null, ...(outside ? { outside } : {}) });
  tree.next.set(parent.id, id);
  tree.current = id;
  return id;
}

/** More typing that belongs to the current step. Only for a node without children. */
export function extendStep(tree: HistoryTree, splice: Splice, between: string, at: number): void {
  const node = tree.nodes.get(tree.current)!;
  tree.nodes.set(node.id, { ...node, ...joinSplices(node, splice, between), at, hash: null });
}

export function moveTo(tree: HistoryTree, id: number): void {
  if (!tree.nodes.has(id)) return;
  tree.current = id;
  for (let node = tree.nodes.get(id)!; node.parent !== null; node = tree.nodes.get(node.parent)!) tree.next.set(node.parent, node.id);
}

/** The node that stands for this text, nearest to the current one first. */
export function findText(tree: HistoryTree, hash: string): number | null {
  const current = tree.nodes.get(tree.current)!;
  const near = [current.parent, tree.next.get(current.id) ?? null, current.id];
  for (const id of near) if (id !== null && tree.nodes.get(id)?.hash === hash) return id;
  let found: number | null = null;
  for (const node of tree.nodes.values()) if (node.hash === hash) found = node.id;
  return found;
}

/** The text at node `id`, rebuilt from the text at the current node. Returns null without throwing on mismatch. */
export function textAt(tree: HistoryTree, currentText: string, id: number): string | null {
  if (!tree.nodes.has(id)) return null;
  const up: number[] = [];
  for (let at: number | null = id; at !== null; at = tree.nodes.get(at)!.parent) up.push(at);
  const onTarget = new Set(up);
  let text: string | null = currentText;
  let at = tree.current;
  while (!onTarget.has(at)) {
    const node = tree.nodes.get(at)!;
    text = tryRevert(text, node);
    if (text === null) return null;
    at = node.parent!;
  }
  for (let index = up.indexOf(at) - 1; index >= 0; index -= 1) {
    text = tryApply(text, tree.nodes.get(up[index]!)!);
    if (text === null) return null;
  }
  return text;
}

/** Puts the steps made in `extra` (whose root is the current text of `tree`) below the current node of `tree`. */
export function graft(tree: HistoryTree, extra: HistoryTree, rootText: () => string): void {
  const ids = new Map<number, number>([[1, tree.current]]);
  if (extra.nodes.size > 1) tree.nodes.get(tree.current)!.hash ??= textHash(rootText());
  for (const node of [...extra.nodes.values()].sort((left, right) => left.id - right.id)) {
    if (node.parent === null) continue;
    const id = tree.nextId;
    tree.nextId += 1;
    ids.set(node.id, id);
    tree.nodes.set(id, { ...node, id, parent: ids.get(node.parent)! });
  }
  moveTo(tree, ids.get(extra.current)!);
}

/** Lets the oldest steps go: ends of side branches first, then the beginning of the line itself. */
export function pruneTree(tree: HistoryTree, maxNodes = MAX_TREE_NODES, maxCharacters = MAX_TREE_CHARACTERS): void {
  let characters = 0;
  for (const node of tree.nodes.values()) characters += node.del.length + node.ins.length;
  const over = (): boolean => tree.nodes.size > 1 && (tree.nodes.size > maxNodes || characters > maxCharacters);
  if (!over()) return;
  // Room to spare, so that this does not run again at the next step.
  maxNodes = Math.ceil(maxNodes * 0.9);
  maxCharacters = Math.ceil(maxCharacters * 0.9);
  const line = new Set<number>();
  for (let at: number | null = tree.current; at !== null; at = tree.nodes.get(at)!.parent) line.add(at);
  const count = new Map<number, number>();
  for (const node of tree.nodes.values()) if (node.parent !== null) count.set(node.parent, (count.get(node.parent) ?? 0) + 1);
  const drop = (node: HistoryNode): void => {
    characters -= node.del.length + node.ins.length;
    tree.nodes.delete(node.id);
    tree.next.delete(node.id);
  };
  const leaves = [...tree.nodes.values()].filter((node) => !line.has(node.id) && (count.get(node.id) ?? 0) === 0).sort((left, right) => left.at - right.at);
  for (let index = 0; index < leaves.length && over(); index += 1) {
    const node = leaves[index]!;
    drop(node);
    const parent = node.parent!;
    if (tree.next.get(parent) === node.id) tree.next.delete(parent);
    count.set(parent, count.get(parent)! - 1);
    if (count.get(parent) === 0 && !line.has(parent)) leaves.push(tree.nodes.get(parent)!);
  }
  const root = [...tree.nodes.values()].find((node) => node.parent === null)!;
  let oldest = root;
  while (over() && oldest.id !== tree.current && count.get(oldest.id) === 1) {
    const child = tree.nodes.get([...tree.nodes.values()].find((node) => node.parent === oldest.id)!.id)!;
    drop(oldest);
    // The child is the beginning now; what it changed is no longer needed.
    characters -= child.del.length + child.ins.length;
    oldest = { ...child, parent: null, from: 0, del: "", ins: "" };
    tree.nodes.set(child.id, oldest);
  }
}

/** The stored form; `text` is the text at the current node. Null when there is nothing worth keeping. */
export function serializeTree(tree: HistoryTree, text: string, limit: number): string | null {
  if (tree.nodes.size < 2) return null;
  for (let maxNodes = tree.nodes.size; ; maxNodes = Math.floor(maxNodes / 2)) {
    pruneTree(tree, maxNodes);
    const json = JSON.stringify({ version: 1, text, current: tree.current, nodes: [...tree.nodes.values()], next: [...tree.next] });
    if (json.length <= limit) return json;
    if (tree.nodes.size < 2) return null;
  }
}

export function parseTree(json: string): { readonly tree: HistoryTree; readonly text: string } | null {
  try {
    const value = JSON.parse(json) as { version?: unknown; text?: unknown; current?: unknown; nodes?: unknown; next?: unknown } | null;
    if (value?.version !== 1 || typeof value.text !== "string" || !Array.isArray(value.nodes) || !Array.isArray(value.next)) return null;
    const nodes = new Map<number, HistoryNode>();
    for (const node of value.nodes as HistoryNode[]) {
      if (!Number.isInteger(node.id) || typeof node.from !== "number" || typeof node.del !== "string" || typeof node.ins !== "string") return null;
      nodes.set(node.id, node);
    }
    // Every parent is older than its child, so there is no loop to walk into.
    for (const node of nodes.values()) if (node.parent !== null && (!nodes.has(node.parent) || node.parent >= node.id)) return null;
    if (typeof value.current !== "number" || !nodes.has(value.current)) return null;
    const next = new Map((value.next as [number, number][]).filter(([from, to]) => nodes.has(from) && nodes.get(to)?.parent === from));
    return { tree: { nodes, next, current: value.current, nextId: Math.max(...nodes.keys()) + 1 }, text: value.text };
  } catch {
    return null;
  }
}
