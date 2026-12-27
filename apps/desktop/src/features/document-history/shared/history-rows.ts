/** How the tree is listed: newest on top, the line of the current state straight, other branches under ▼. Pure. */
import { childrenOf, type HistoryNode, type HistoryTree } from "./history-tree";

export type TreeRow =
  | { readonly kind: "step"; readonly node: number; readonly depth: number; readonly label: string; readonly at: number; readonly current: boolean }
  /** The head of another branch; `node` is its first step. */
  | { readonly kind: "branch"; readonly node: number; readonly depth: number; readonly steps: number; readonly at: number; readonly expanded: boolean }
  | { readonly kind: "more" };

const SNIPPET = 16;
function snippet(text: string): string {
  const words = text.slice(0, 200).replace(/\s+/gu, " ").trim();
  const characters = Array.from(words);
  return characters.length > SNIPPET ? `${characters.slice(0, SNIPPET).join("")}…` : words;
}

export function stepLabel(node: HistoryNode): string {
  if (node.parent === null) return "はじめの状態";
  const removed = snippet(node.del);
  const added = snippet(node.ins);
  const words = removed !== "" && added !== "" ? `「${removed}」→「${added}」`
    : added !== "" ? `「${added}」を追加`
      : removed !== "" ? `「${removed}」を削除`
        : node.ins.length >= node.del.length ? "空白・改行を追加" : "空白・改行を削除";
  return node.outside === true ? `ほかで変わった: ${words}` : words;
}

export function treeRows(tree: HistoryTree, expanded: ReadonlySet<number>, limit: number): readonly TreeRow[] {
  const children = childrenOf(tree);
  const forward = (id: number): number[] => {
    const chain = [id];
    for (let at = id; ;) {
      const below = children.get(at);
      if (below === undefined) return chain;
      at = tree.next.get(at) ?? Math.max(...below);
      chain.push(at);
    }
  };
  const size = (id: number): number => {
    let count = 0;
    const open = [id];
    while (open.length > 0) {
      count += 1;
      open.push(...children.get(open.pop()!) ?? []);
    }
    return count;
  };
  const back: number[] = [];
  for (let at = tree.nodes.get(tree.current)!.parent; at !== null; at = tree.nodes.get(at)!.parent) back.unshift(at);

  const rows: TreeRow[] = [];
  const list = (chain: readonly number[], depth: number): void => {
    for (let index = chain.length - 1; index >= 0 && rows.length <= limit; index -= 1) {
      const node = tree.nodes.get(chain[index]!)!;
      rows.push({ kind: "step", node: node.id, depth, label: stepLabel(node), at: node.at, current: node.id === tree.current });
      if (index === 0) continue;
      for (const other of [...children.get(chain[index - 1]!) ?? []].sort((left, right) => right - left)) {
        if (other === node.id) continue;
        const open = expanded.has(other);
        rows.push({ kind: "branch", node: other, depth: depth + 1, steps: size(other), at: tree.nodes.get(other)!.at, expanded: open });
        if (open) list(forward(other), depth + 1);
      }
    }
  };
  list([...back, ...forward(tree.current)], 0);
  return rows.length > limit ? [...rows.slice(0, limit), { kind: "more" }] : rows;
}
