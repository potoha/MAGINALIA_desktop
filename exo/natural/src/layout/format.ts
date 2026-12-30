/**
 * Reading, writing and checking layout files. Everything read is rebuilt field by field, so a file (or dockview's
 * own toJSON) cannot carry paths, file names, focus, selection or anything else natural did not ask for.
 */
import { documentIdOf, isDocumentId } from "../documents";
import { MAX_SIDE_SECTIONS } from "../rules";
import { fromGrid, leaves, shapeOf } from "./tree";
import {
  DOCUMENT_COMPONENT, LAYOUT_FORMAT, LAYOUT_TAB_COMPONENT, LAYOUT_VERSION, PANEL_COMPONENT,
  type DockLayout, type FloatPosition, type FloatingGroup, type Grid, type GridNode, type GroupState, type LayoutFile,
  type PanelState, type WindowEntry
} from "./types";

const PANEL_ID = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/u;
const MAX_DEPTH = 16;
const MAX_NODES = 200;
const MAX_VIEWS = 200;
const MAX_PIXELS = 100_000;

/** The n-th frame that shows documents (which documents is not part of a layout). */
export const documentSlot = (index: number): string => (index === 0 ? "doc:none" : `doc:none~${index + 1}`);
export const isDocumentSlot = (id: string): boolean => isDocumentId(id) && documentIdOf(id) === "none";

class Invalid extends Error {}
const fail = (): never => { throw new Invalid("invalid layout"); };
const record = (value: unknown): Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : fail();
const list = (value: unknown, max: number): unknown[] => (Array.isArray(value) && value.length <= max ? value : fail());
const size = (value: unknown): number =>
  typeof value === "number" && Number.isFinite(value) && value >= -MAX_PIXELS && value <= MAX_PIXELS ? Math.round(value) : fail();
const length = (value: unknown): number => Math.max(0, size(value));
const isPanelId = (value: unknown): value is string => typeof value === "string" && PANEL_ID.test(value);
const text = (value: unknown, max: number): string | undefined =>
  typeof value === "string" && value.length > 0 && value.length <= max && !/[\u0000-\u001f]/u.test(value) ? value : undefined;

interface Walk { nodes: number; views: number; slots: number; groups: number; readonly seen: Set<string>; readonly panels: Record<string, PanelState>; readonly raw: Record<string, unknown> }

function group(value: unknown, walk: Walk): GroupState {
  const source = record(value);
  const views: string[] = [];
  let slot: string | null = null;
  let activeIsDocument = false;
  for (const view of list(source.views, MAX_VIEWS)) {
    if (typeof view !== "string" || (walk.views += 1) > MAX_VIEWS) fail();
    const id = view as string;
    if (isDocumentId(id)) {
      // One slot per frame, however many documents were open in it.
      if (id === source.activeView) activeIsDocument = true;
      if (slot === null) {
        slot = documentSlot(walk.slots++);
        views.push(slot);
        walk.panels[slot] = { id: slot, contentComponent: DOCUMENT_COMPONENT, tabComponent: LAYOUT_TAB_COMPONENT };
      }
      continue;
    }
    if (!isPanelId(id)) fail();
    if (walk.seen.has(id)) continue;
    walk.seen.add(id);
    views.push(id);
    const panel = typeof walk.raw[id] === "object" && walk.raw[id] !== null ? (walk.raw[id] as Record<string, unknown>) : {};
    const title = text(panel.title, 120);
    walk.panels[id] = { id, contentComponent: PANEL_COMPONENT, tabComponent: LAYOUT_TAB_COMPONENT, ...(title === undefined ? {} : { title }) };
  }
  const active = activeIsDocument ? slot! : views.includes(source.activeView as string) ? (source.activeView as string) : views[0];
  const given = text(source.id, 64);
  walk.groups += 1;
  return { id: given !== undefined && PANEL_ID.test(given) ? given : `g${walk.groups}`, views, ...(active === undefined ? {} : { activeView: active }) };
}

function node(value: unknown, walk: Walk, depth: number): GridNode {
  if (depth > MAX_DEPTH || (walk.nodes += 1) > MAX_NODES) fail();
  const source = record(value);
  if (source.type === "leaf") {
    return { type: "leaf", data: group(source.data, walk), size: length(source.size ?? 0), ...(source.visible === false ? { visible: false as const } : {}) };
  }
  if (source.type !== "branch") fail();
  return { type: "branch", data: list(source.data, MAX_NODES).map((child) => node(child, walk, depth + 1)), size: length(source.size ?? 0) };
}

function grid(value: unknown, walk: Walk): Grid {
  const source = record(value);
  const orientation = source.orientation === "HORIZONTAL" || source.orientation === "VERTICAL" ? source.orientation : fail();
  const root = node(source.root, walk, 0);
  if (root.type !== "branch") fail();
  return { root, width: length(source.width), height: length(source.height), orientation };
}

function position(value: unknown): FloatPosition {
  const source = record(value);
  const result: Record<string, number> = { width: length(source.width), height: length(source.height) };
  for (const key of ["top", "left", "right", "bottom"]) if (source[key] !== undefined) result[key] = size(source[key]);
  return result as unknown as FloatPosition;
}

/** A checked copy of a dock arrangement, or null when it cannot be read. */
export function sanitizeDock(value: unknown): DockLayout | null {
  try {
    const source = record(value);
    const walk: Walk = { nodes: 0, views: 0, slots: 0, groups: 0, seen: new Set(), panels: {}, raw: record(source.panels ?? {}) };
    const main = grid(source.grid, walk);
    const floating = list(source.floatingGroups ?? [], 50).map((entry): FloatingGroup => {
      const item = record(entry);
      const at = position(item.position);
      return item.grid === undefined ? { data: group(item.data, walk), position: at } : { grid: grid(item.grid, walk), position: at };
    }).filter((entry) => !("data" in entry) || entry.data.views.length > 0);
    return { grid: main, panels: walk.panels, ...(floating.length === 0 ? {} : { floatingGroups: floating }) };
  } catch (error: unknown) {
    if (error instanceof Invalid) return null;
    throw error;
  }
}

function windowEntry(value: unknown): WindowEntry | null {
  try {
    const source = record(value);
    const id = isPanelId(source.id) ? source.id : fail();
    const panels = list(source.panels, MAX_VIEWS).filter(isPanelId);
    const bounds = source.bounds === undefined ? undefined : record(source.bounds);
    const returnTo = source.returnTo === undefined ? undefined : record(source.returnTo);
    const back = returnTo === undefined ? undefined : text(returnTo.group, 64);
    return {
      id, panels,
      ...(isPanelId(source.active) ? { active: source.active } : {}),
      ...(bounds === undefined ? {} : { bounds: { x: size(bounds.x), y: size(bounds.y), width: length(bounds.width), height: length(bounds.height) } }),
      ...(back === undefined || !PANEL_ID.test(back) ? {} : { returnTo: { group: back, index: length(returnTo!.index) } })
    };
  } catch (error: unknown) {
    if (error instanceof Invalid) return null;
    throw error;
  }
}

export interface LayoutOptions {
  readonly name?: string;
  readonly scope: "project" | "app";
  readonly scale?: "medium" | "large";
  /** Every panel there is, to record which ones are closed. */
  readonly panelIds?: readonly string[];
  readonly windows?: readonly WindowEntry[];
}

export function createLayoutFile(dock: DockLayout, options: LayoutOptions): LayoutFile {
  return {
    format: LAYOUT_FORMAT,
    version: LAYOUT_VERSION,
    exo: "natural",
    name: options.name ?? "",
    scope: options.scope,
    dock,
    limits: { sideStacksMax: MAX_SIDE_SECTIONS, bottomMaxRatio: 0.3333 },
    windows: options.windows ?? [],
    closed: (options.panelIds ?? []).filter((id) => dock.panels[id] === undefined && !(options.windows ?? []).some((window) => window.panels.includes(id))),
    settings: { scale: options.scale ?? "medium" }
  };
}

export const serializeLayout = (layout: LayoutFile): string => `${JSON.stringify(layout, null, 2)}\n`;

export type ParsedLayout =
  | { readonly kind: "ok"; readonly layout: LayoutFile }
  | { readonly kind: "too-new"; readonly version: number }
  | { readonly kind: "broken" };

export function parseLayout(source: string): ParsedLayout {
  try { return parseLayoutValue(JSON.parse(source.replace(/^\uFEFF/u, ""))); } catch { return { kind: "broken" }; }
}

/** The same check for a value that is already parsed (an entry of workspaces.json). */
export function parseLayoutValue(value: unknown): ParsedLayout {
  if (typeof value !== "object" || value === null) return { kind: "broken" };
  const file = value as Record<string, unknown>;
  if (file.format !== LAYOUT_FORMAT) return { kind: "broken" };
  if (typeof file.version === "number" && file.version > LAYOUT_VERSION) return { kind: "too-new", version: file.version };
  if (file.version !== LAYOUT_VERSION || file.exo !== "natural") return { kind: "broken" };
  const dock = sanitizeDock(file.dock);
  if (dock === null) return { kind: "broken" };
  const settings = typeof file.settings === "object" && file.settings !== null ? (file.settings as Record<string, unknown>) : {};
  return {
    kind: "ok",
    layout: {
      ...createLayoutFile(dock, {
        name: text(file.name, 80) ?? "",
        scope: file.scope === "app" ? "app" : "project",
        scale: settings.scale === "large" ? "large" : "medium",
        windows: Array.isArray(file.windows) ? file.windows.slice(0, 20).map(windowEntry).filter((entry): entry is WindowEntry => entry !== null) : []
      }),
      closed: Array.isArray(file.closed) ? file.closed.slice(0, MAX_VIEWS).filter(isPanelId) : []
    }
  };
}

/** What makes the windows different for saving: tabs, shown tab, place and return place (not their ids). */
export const windowsSignature = (windows: readonly WindowEntry[]): string =>
  JSON.stringify(windows.map((entry) => [entry.panels, entry.active, entry.bounds, entry.returnTo]));

/**
 * What makes two arrangements different for saving: frames, tabs, shown tab, hidden panes, proportions and
 * floating windows. Frame ids and the exact pixels of the window are left out, so opening and resizing write nothing.
 */
export function layoutSignature(dock: DockLayout, proportions = true): string {
  const read = (value: Grid): unknown => {
    const tree = fromGrid(value);
    const ratios: number[] = [];
    const walk = (at: typeof tree): void => {
      if ("leaf" in at) return;
      const total = at.children.reduce((sum, child) => sum + child.size, 0);
      for (const child of at.children) {
        if (proportions) ratios.push(total > 0 ? Math.round((child.size / total) * 200) : 0);
        walk(child);
      }
    };
    walk(tree);
    return [shapeOf(tree), leaves(tree).map((entry) => [entry.leaf.activeView, entry.hidden]), ratios];
  };
  return JSON.stringify([
    read(dock.grid),
    (dock.floatingGroups ?? []).map((entry) => ["data" in entry ? [entry.data.views, entry.data.activeView] : read(entry.grid), entry.position])
  ]);
}
