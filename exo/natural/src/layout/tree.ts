/** The dock grid as a tree with explicit directions (dockview alternates them implicitly). Pure. */
import type { Grid, GridNode, GroupState } from "./types";

export type Direction = "h" | "v";

export interface TreeLeaf { readonly leaf: GroupState; readonly size: number; readonly hidden: boolean }
export interface TreeBranch { readonly dir: Direction; readonly children: readonly Tree[]; readonly size: number }
export type Tree = TreeLeaf | TreeBranch;

export const isLeaf = (node: Tree): node is TreeLeaf => "leaf" in node;
export const perpendicular = (dir: Direction): Direction => (dir === "h" ? "v" : "h");

export function fromGrid(grid: Grid): Tree {
  const read = (node: GridNode, dir: Direction): Tree => node.type === "leaf"
    ? { leaf: node.data, size: node.size, hidden: node.visible === false }
    : { dir, size: node.size, children: node.data.map((child) => read(child, perpendicular(dir))) };
  return read(grid.root, grid.orientation === "HORIZONTAL" ? "h" : "v");
}

const rescale = (children: readonly Tree[], total: number): Tree[] => {
  const sum = children.reduce((value, child) => value + child.size, 0);
  return children.map((child) => ({ ...child, size: sum > 0 ? Math.round((child.size / sum) * total) : Math.round(total / children.length) }));
};

/** Drops empty frames, collapses single-child branches and flattens nested branches of the same direction. */
export function normalize(node: Tree): Tree | null {
  if (isLeaf(node)) return node.leaf.views.length === 0 ? null : node;
  const children = node.children.map(normalize).filter((child): child is Tree => child !== null)
    .flatMap((child) => (!isLeaf(child) && child.dir === node.dir ? rescale(child.children, child.size) : [child]));
  if (children.length === 0) return null;
  if (children.length === 1) return { ...children[0]!, size: node.size };
  return { ...node, children };
}

/** Back to dockview's form: a root branch whose direction is the grid's orientation. */
export function toGrid(tree: Tree, width: number, height: number): Grid {
  const root: TreeBranch = isLeaf(tree)
    ? { dir: "h", size: height, children: [{ ...tree, size: width }] }
    : { ...tree, size: tree.dir === "h" ? height : width };
  // After normalize() every child branch is perpendicular to its parent, which is what dockview assumes.
  const write = (node: Tree): GridNode => isLeaf(node)
    ? { type: "leaf", data: node.leaf, size: node.size, ...(node.hidden ? { visible: false as const } : {}) }
    : { type: "branch", size: node.size, data: node.children.map(write) };
  return { root: write(root), width, height, orientation: root.dir === "h" ? "HORIZONTAL" : "VERTICAL" };
}

export function leaves(node: Tree): TreeLeaf[] {
  return isLeaf(node) ? [node] : node.children.flatMap(leaves);
}

export interface LeafBox { readonly width: number; readonly height: number }

/** Approximate pixel size of each frame, from the sizes along each branch. */
export function leafBoxes(tree: Tree, width: number, height: number): Map<string, LeafBox> {
  const boxes = new Map<string, LeafBox>();
  const walk = (node: Tree, w: number, h: number): void => {
    if (isLeaf(node)) { boxes.set(node.leaf.id, { width: w, height: h }); return; }
    for (const child of rescale(node.children, node.dir === "h" ? w : h)) {
      walk(child, node.dir === "h" ? child.size : w, node.dir === "v" ? child.size : h);
    }
  };
  walk(tree, width, height);
  return boxes;
}

/** The shape without sizes, for comparing two arrangements. */
export function shapeOf(node: Tree): string {
  return isLeaf(node) ? `(${node.leaf.views.join(",")})` : `${node.dir}[${node.children.map(shapeOf).join("")}]`;
}
