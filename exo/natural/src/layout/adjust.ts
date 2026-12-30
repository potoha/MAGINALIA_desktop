/** Makes a checked layout fit this application: missing panels, the pane limits, and the open documents. Pure. */
import { isDocumentId } from "../documents";
import { MAX_SIDE_SECTIONS } from "../rules";
import { documentSlot, isDocumentSlot } from "./format";
import { fromGrid, isLeaf, leafBoxes, leaves, normalize, shapeOf, toGrid, type Tree, type TreeBranch, type TreeLeaf } from "./tree";
import { DOCUMENT_COMPONENT, LAYOUT_TAB_COMPONENT, type DockLayout, type FloatingGroup, type Grid, type GroupState, type PanelState } from "./types";

export interface MissingPanel { readonly id: string; readonly title: string }

/** Rewrites the views of every frame (docked and floating); frames left empty are removed. */
function mapViews(dock: DockLayout, views: (group: GroupState) => readonly string[]): DockLayout {
  const group = (data: GroupState): GroupState => {
    const next = views(data);
    const active = next.includes(data.activeView ?? "") ? data.activeView : next[0];
    return { id: data.id, views: next, ...(active === undefined ? {} : { activeView: active }) };
  };
  const tree = (value: Tree): Tree => (isLeaf(value) ? { ...value, leaf: group(value.leaf) } : { ...value, children: value.children.map(tree) });
  const grid = (value: Grid): Grid | null => {
    const next = normalize(tree(fromGrid(value)));
    return next === null ? null : toGrid(next, value.width, value.height);
  };
  const main = grid(dock.grid) ?? { ...dock.grid, root: { type: "branch" as const, data: [], size: dock.grid.root.size } };
  const floating = (dock.floatingGroups ?? []).flatMap((entry): FloatingGroup[] => {
    if ("data" in entry) {
      const data = group(entry.data);
      return data.views.length === 0 ? [] : [{ data, position: entry.position }];
    }
    const next = grid(entry.grid);
    return next === null ? [] : [{ grid: next, position: entry.position }];
  });
  return { grid: main, panels: dock.panels, ...(floating.length === 0 ? {} : { floatingGroups: floating }) };
}

const onlyUsed = (dock: DockLayout, panels: Readonly<Record<string, PanelState>>): DockLayout => {
  const used = new Set<string>();
  const collect = (grid: Grid): void => { for (const entry of leaves(fromGrid(grid))) for (const view of entry.leaf.views) used.add(view); };
  collect(dock.grid);
  for (const entry of dock.floatingGroups ?? []) {
    if ("data" in entry) for (const view of entry.data.views) used.add(view);
    else collect(entry.grid);
  }
  return { ...dock, panels: Object.fromEntries(Object.entries(panels).filter(([id]) => used.has(id))) };
};

/** Skips panels that no longer exist (a Mod that was removed) and says which. */
export function dropMissingPanels(dock: DockLayout, known: ReadonlySet<string>): { readonly dock: DockLayout; readonly missing: readonly MissingPanel[] } {
  const missing = Object.values(dock.panels).filter((panel) => !isDocumentId(panel.id) && !known.has(panel.id))
    .map((panel) => ({ id: panel.id, title: panel.title ?? panel.id }));
  if (missing.length === 0) return { dock, missing };
  const gone = new Set(missing.map((panel) => panel.id));
  return { dock: onlyUsed(mapViews(dock, (group) => group.views.filter((view) => !gone.has(view))), dock.panels), missing };
}

// ------------------------------------------------------------------- limits

const hasDocuments = (node: Tree): boolean => (isLeaf(node) ? node.leaf.views.some(isDocumentId) : node.children.some(hasDocuments));

export type Pane = "left" | "right" | "bottom";

interface Panes { readonly left: TreeLeaf[]; readonly right: TreeLeaf[]; readonly bottom: TreeLeaf[]; readonly stray: TreeLeaf[] }

/** Which pane each frame without documents is in, seen from where the documents are. */
function panesOf(tree: Tree): Panes {
  const panes: Panes = { left: [], right: [], bottom: [], stray: [] };
  const walk = (node: Tree): void => {
    if (isLeaf(node)) {
      const others = node.leaf.views.filter((view) => !isDocumentId(view));
      if (others.length > 0) panes.stray.push({ ...node, leaf: { id: `${node.leaf.id}-p`, views: others } });
      return;
    }
    const first = node.children.findIndex(hasDocuments);
    const last = node.children.length - 1 - [...node.children].reverse().findIndex(hasDocuments);
    node.children.forEach((child, index) => {
      if (hasDocuments(child)) { walk(child); return; }
      const pane = node.dir === "h"
        ? index < first ? panes.left : index > last ? panes.right : panes.stray
        : index > last ? panes.bottom : panes.stray;
      pane.push(...leaves(child));
    });
  };
  walk(tree);
  return panes;
}

/** Frame id to pane, for every frame outside the documents. */
export function paneRegions(dock: DockLayout): ReadonlyMap<string, Pane> {
  const panes = panesOf(fromGrid(dock.grid));
  return new Map((["left", "right", "bottom"] as const).flatMap((pane) => panes[pane].map((entry) => [entry.leaf.id, pane] as const)));
}

/** The saved width of each side pane and height of the bottom pane, as a share of the saved window. */
export function paneShares(dock: DockLayout): ReadonlyMap<Pane, number> {
  const tree = fromGrid(dock.grid);
  const panes = panesOf(tree);
  const shares = new Map<Pane, number>();
  const columns = !isLeaf(tree) && tree.dir === "h" ? tree.children : [];
  for (const pane of ["left", "right"] as const) {
    const first = panes[pane][0];
    const column = columns.find((child) => leaves(child).some((entry) => entry.leaf.id === first?.leaf.id));
    if (column !== undefined && dock.grid.width > 0) shares.set(pane, column.size / dock.grid.width);
  }
  const bottom = panes.bottom[0];
  if (bottom !== undefined && dock.grid.height > 0) shares.set("bottom", bottom.size / dock.grid.height);
  return shares;
}

const merged = (into: TreeLeaf, extra: readonly TreeLeaf[]): TreeLeaf => ({
  ...into,
  hidden: into.hidden && extra.every((entry) => entry.hidden),
  leaf: { ...into.leaf, views: [...into.leaf.views, ...extra.flatMap((entry) => entry.leaf.views)] }
});
const tabExcess = (frames: readonly TreeLeaf[], max: number): TreeLeaf[] =>
  frames.length <= max ? [...frames] : [...frames.slice(0, max - 1), merged(frames[max - 1]!, frames.slice(max))];

function showDocuments(node: Tree): Tree {
  if (isLeaf(node)) return hasDocuments(node) ? { ...node, hidden: false } : node;
  return { ...node, children: node.children.map(showDocuments) };
}

function documentsOnly(node: Tree): Tree {
  if (isLeaf(node)) return { ...node, leaf: { ...node.leaf, views: node.leaf.views.filter(isDocumentId) } };
  return { ...node, children: node.children.filter(hasDocuments).map(documentsOnly) };
}

/** The bottom pane takes at most a quarter of the middle column, which is a third of the documents above it. */
function capBottom(node: Tree, bottomId: string, columnHeight: number): Tree {
  if (isLeaf(node)) return node;
  const children = node.children.map((child) => capBottom(child, bottomId, columnHeight));
  const index = children.findIndex((child) => isLeaf(child) && child.leaf.id === bottomId);
  const bottom = children[index];
  const limit = Math.floor(columnHeight / 4);
  if (node.dir === "v" && index > 0 && bottom !== undefined && isLeaf(bottom) && !bottom.hidden && bottom.size > limit + 1) {
    const above = children[index - 1]!;
    children[index - 1] = { ...above, size: above.size + bottom.size - limit };
    children[index] = { ...bottom, size: limit };
  }
  return { ...node, children };
}

/**
 * Side panes are one column of at most three frames; the bottom pane is one frame under the documents only, no
 * taller than a third of them. Anything beyond that is put together as tabs; nothing is thrown away.
 */
export function clampLayout(dock: DockLayout): DockLayout {
  // Documents never float.
  const floated = mapViews(
    { ...dock, grid: { ...dock.grid, root: { type: "branch", data: [], size: 0 } } },
    (group) => group.views.filter((view) => !isDocumentId(view))
  ).floatingGroups;
  const read = normalize(fromGrid(dock.grid));
  // Only panes can be hidden: there is no way to bring a hidden document frame back.
  const original = read === null ? null : showDocuments(read);
  if (original === null) return dock;
  const panes = panesOf(original);
  const middle = normalize(documentsOnly(original)) ?? {
    leaf: { id: "documents", views: [documentSlot(0)], activeView: documentSlot(0) }, size: dock.grid.width, hidden: false
  };
  const left = tabExcess(panes.left, MAX_SIDE_SECTIONS);
  let right = tabExcess(panes.right, MAX_SIDE_SECTIONS);
  if (panes.stray.length > 0) {
    right = right.length === 0 ? [merged(panes.stray[0]!, panes.stray.slice(1))] : [...right.slice(0, -1), merged(right[right.length - 1]!, panes.stray)];
  }
  const bottom = panes.bottom.length === 0 ? null : merged(panes.bottom[0]!, panes.bottom.slice(1));

  const { width, height } = dock.grid;
  const boxes = leafBoxes(original, width, height);
  const widthOf = (frames: readonly TreeLeaf[]): number =>
    frames.length === 0 ? 0 : Math.min(boxes.get(frames[0]!.leaf.id)?.width ?? 320, Math.floor(width / 3));
  const column = (frames: readonly TreeLeaf[], size: number): Tree => {
    if (frames.length === 1) return { ...frames[0]!, size };
    const rows = frames.map((entry) => ({ ...entry, size: boxes.get(entry.leaf.id)?.height ?? Math.floor(height / frames.length) }));
    const total = rows.reduce((sum, entry) => sum + entry.size, 0);
    return { dir: "v", size, children: rows.map((entry) => ({ ...entry, size: Math.round((entry.size / total) * height) })) };
  };
  const leftWidth = widthOf(left);
  const rightWidth = widthOf(right);
  const middleWidth = width - leftWidth - rightWidth;
  const bottomHeight = bottom === null ? 0 : Math.min(boxes.get(panes.bottom[0]!.leaf.id)?.height ?? 150, Math.floor(height / 4));
  const centre: Tree = bottom === null
    ? { ...middle, size: middleWidth }
    : { dir: "v", size: middleWidth, children: [{ ...middle, size: height - bottomHeight }, { ...bottom, size: bottomHeight }] };
  const columns = [...(left.length > 0 ? [column(left, leftWidth)] : []), centre, ...(right.length > 0 ? [column(right, rightWidth)] : [])];
  const canonical = normalize({ dir: "h", size: height, children: columns } satisfies TreeBranch)!;

  let tree = shapeOf(canonical) === shapeOf(original) ? original : canonical;
  if (bottom !== null) tree = capBottom(tree, bottom.leaf.id, height);
  return { grid: toGrid(tree, width, height), panels: dock.panels, ...(floated === undefined ? {} : { floatingGroups: floated }) };
}

// ---------------------------------------------------------------- documents

/**
 * Puts the open documents into the document frames: all of them in the first, a further view of the active one in
 * each other frame. With nothing open the frames stay empty (the dock fills them when a document opens).
 */
export function fillDocuments(dock: DockLayout, documents: readonly string[], active: string | undefined): DockLayout {
  if (documents.length === 0) return dock;
  const shown = active !== undefined && documents.includes(active) ? active : documents[0]!;
  const slots: string[] = [];
  const panels: Record<string, PanelState> = Object.fromEntries(Object.entries(dock.panels).filter(([id]) => !isDocumentId(id)));
  const panel = (id: string): string => {
    panels[id] = { id, contentComponent: DOCUMENT_COMPONENT, tabComponent: LAYOUT_TAB_COMPONENT };
    return id;
  };
  const next = mapViews(dock, (group) => {
    if (!group.views.some(isDocumentSlot)) return group.views;
    slots.push(group.id);
    const index = slots.length - 1;
    return index === 0 ? documents.map((id) => panel(`doc:${id}`)) : [panel(`doc:${shown}~${index + 1}`)];
  });
  // The frames' shown tab was a slot: point it at the active document.
  const activate = (value: Tree): Tree => {
    if (!isLeaf(value)) return { ...value, children: value.children.map(activate) };
    const id = value.leaf.views.find((view) => view === `doc:${shown}` || view.startsWith(`doc:${shown}~`));
    return id === undefined ? value : { ...value, leaf: { ...value.leaf, activeView: id } };
  };
  return { ...next, grid: toGrid(activate(fromGrid(next.grid)), next.grid.width, next.grid.height), panels };
}
