/** `maginalia-exo-layout` version 1 (design 6.2). `dock` is dockview's toJSON() without focus, popouts and documents. */
export const LAYOUT_FORMAT = "maginalia-exo-layout";
export const LAYOUT_VERSION = 1;
export const LAYOUT_FILE = "layout.json";
export const DEFAULT_LAYOUT_FILE = "default-layout.json";
export const WORKSPACES_FILE = "workspaces.json";
/** What an exported layout is called: `<name>.maginalia-layout.json`. */
export const EXPORT_EXTENSION = "maginalia-layout.json";

export const DOCUMENT_COMPONENT = "natural.document";
export const PANEL_COMPONENT = "natural.panel";
/** Same value as `TAB_COMPONENT` in ../tab (kept here so the layout code needs no DOM). */
export const LAYOUT_TAB_COMPONENT = "natural.tab";

export type Orientation = "HORIZONTAL" | "VERTICAL";

export interface GroupState {
  readonly id: string;
  readonly views: readonly string[];
  readonly activeView?: string;
}

export type GridNode =
  | { readonly type: "leaf"; readonly data: GroupState; readonly size: number; readonly visible?: false }
  | { readonly type: "branch"; readonly data: readonly GridNode[]; readonly size: number };

export interface PanelState {
  readonly id: string;
  readonly contentComponent: string;
  readonly tabComponent: string;
  readonly title?: string;
}

export interface Grid {
  readonly root: GridNode;
  readonly width: number;
  readonly height: number;
  readonly orientation: Orientation;
}

export type FloatPosition = Readonly<Partial<Record<"top" | "left" | "right" | "bottom", number>> & { width: number; height: number }>;

export type FloatingGroup = { readonly position: FloatPosition } & ({ readonly data: GroupState } | { readonly grid: Grid });

export interface DockLayout {
  readonly grid: Grid;
  readonly panels: Readonly<Record<string, PanelState>>;
  readonly floatingGroups?: readonly FloatingGroup[];
}

/** A native window (N5 draws these; N4 only carries them). */
export interface WindowEntry {
  readonly id: string;
  readonly panels: readonly string[];
  readonly active?: string;
  readonly bounds?: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  readonly returnTo?: { readonly group: string; readonly index: number };
}

export interface LayoutFile {
  readonly format: typeof LAYOUT_FORMAT;
  readonly version: typeof LAYOUT_VERSION;
  readonly exo: "natural";
  readonly name: string;
  readonly scope: "project" | "app";
  readonly dock: DockLayout;
  readonly limits: { readonly sideStacksMax: number; readonly bottomMaxRatio: number };
  readonly windows: readonly WindowEntry[];
  /** Panels that exist but were not open. */
  readonly closed: readonly string[];
  readonly settings: { readonly scale: "medium" | "large" };
}
