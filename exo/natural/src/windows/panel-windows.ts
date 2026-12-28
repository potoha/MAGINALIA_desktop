/**
 * Moves panels between the dock and panel windows (NWN-07, 09). A panel is in one place only: it is detached from
 * the dock before its window opens, and its window lets go of it before the dock gets it back.
 */
import type { MissingPanel } from "../layout/adjust";
import type { WindowEntry } from "../layout/types";
import type { NaturalPanelDefinition } from "../panels";
import type { PanelWindowRecord, PanelWindows as Manager } from "./manager";
import { destination, readReturnTo, writeReturnTo, type Destination, type PanelFrames, type PaneSection, type Place } from "./return-place";

export const MESSAGE_CANNOT_WINDOW = "このパネルは別のウィンドウで開けません";
export const MESSAGE_WINDOW_FAILED = "別のウィンドウを開けなかったため、パネルをメインに戻しました";
const MAX_WINDOWS = 20;

export interface DockForWindows {
  definitions(): readonly NaturalPanelDefinition[];
  /** In the dock (not in a window). */
  docked(id: string): boolean;
  /** The frame a docked panel is in; `pane` is null for a frame among the documents. */
  frameOf(id: string): { readonly frame: string; readonly panels: readonly string[]; readonly index: number; readonly active: string; readonly pane: PaneSection | null } | null;
  /** Where the panel frame with this id is, or null when there is none. */
  paneOfFrame(frame: string): PaneSection | null;
  panelFrames(): PanelFrames;
  detach(ids: readonly string[]): void;
  attach(ids: readonly string[], active: string, to: Destination, order?: readonly string[]): void;
}

export interface PanelWindowsController {
  has(panel: string): boolean;
  /** Takes the panel out of its window; the caller puts it somewhere or leaves it closed. */
  take(panel: string): boolean;
  /** Brings the window and the tab of a panel to the front. */
  focus(panel: string): void;
  openInWindow(panel: string, whole: boolean): void;
  returnPanel(panel: string): void;
  returnWindow(id: string): void;
  returnAll(): void;
  list(): readonly { readonly id: string; readonly label: string }[];
  /** The `windows` of a layout file. */
  capture(): readonly WindowEntry[];
  /** Replaces the windows with those of a layout. A panel already in the dock stays there only. */
  apply(entries: readonly WindowEntry[]): { readonly missing: readonly MissingPanel[] };
  onDidChange(listener: () => void): () => void;
}

export function createPanelWindows(manager: Manager, dock: DockForWindows, notify: (message: string) => void): PanelWindowsController {
  const holding = (panel: string): PanelWindowRecord | undefined => manager.records().find((record) => record.panels.includes(panel));
  const definition = (id: string): NaturalPanelDefinition | undefined => dock.definitions().find((entry) => entry.id === id);

  const sameSource = (a: Place, b: Place): boolean => a.frame !== null || b.frame !== null
    ? a.frame === b.frame
    : a.pane !== null && a.pane.name === b.pane?.name && a.pane.section === b.pane.section;

  /**
   * Section numbers count the whole pane, frames that are away in windows included, so two of them never share one.
   * `awaySections`: those of a pane. `except`: the place being looked at.
   */
  function awaySections(name: PaneSection["name"], except?: Place): number[] {
    return [...new Set(manager.records().flatMap(({ place }) => {
      if (place.pane?.name !== name || (place.frame !== null && dock.paneOfFrame(place.frame) !== null)) return [];
      return except !== undefined && sameSource(place, except) ? [] : [place.pane.section];
    }))];
  }
  /** A side pane section as the dock counts it (frames present) to its number in the whole pane. */
  function numbered(pane: PaneSection | null): PaneSection | null {
    if (pane === null || (pane.name !== "left" && pane.name !== "right")) return pane;
    const taken = new Set(awaySections(pane.name));
    let section = 0;
    for (let present = -1; ; section += 1) {
      if (!taken.has(section) && (present += 1) === pane.section) return { name: pane.name, section };
    }
  }
  /** And back: where that number is among the frames present now. */
  function among(place: Place): PaneSection | null {
    const { pane } = place;
    if (pane === null || (pane.name !== "left" && pane.name !== "right")) return pane;
    return { name: pane.name, section: pane.section - awaySections(pane.name, place).filter((section) => section < pane.section).length };
  }

  function giveBack(record: PanelWindowRecord, ids: readonly string[], active: string, index: number): void {
    dock.attach(ids, active, destination({ ...record.place, pane: among(record.place), index }, dock.panelFrames()), record.place.order);
    const landed = dock.frameOf(ids[0]!);
    if (landed === null) return;
    // What else left the same place follows to where it landed, also when that is a new frame.
    for (const other of manager.records()) {
      if (sameSource(other.place, record.place)) manager.update(other.id, { place: { ...other.place, frame: landed.frame, pane: numbered(landed.pane) } });
    }
  }

  function returnWindow(id: string): void {
    const record = manager.removePanels(id);
    if (record !== null) giveBack(record, record.panels, record.active, record.place.index);
  }

  /** Lets a window go of one panel; the last one closes it. */
  function release(record: PanelWindowRecord, panel: string): void {
    manager.update(record.id, { panels: record.panels.filter((id) => id !== panel) });
  }

  manager.setPanelHandlers({
    returnWindow,
    returnPanel(id, panel) {
      const record = manager.records().find((entry) => entry.id === id);
      if (record === undefined || !record.panels.includes(panel)) return;
      const index = record.place.index + record.panels.indexOf(panel);
      release(record, panel);
      giveBack(record, [panel], panel, index);
    },
    closePanel(id, panel) {
      const record = manager.records().find((entry) => entry.id === id);
      if (record !== undefined && record.panels.includes(panel)) release(record, panel);
    },
    lost(record, reason) {
      giveBack(record, record.panels, record.active, record.place.index);
      if (reason === "failed") notify(MESSAGE_WINDOW_FAILED);
    }
  });

  return {
    has: (panel) => holding(panel) !== undefined,
    take(panel) {
      const record = holding(panel);
      if (record === undefined) return false;
      release(record, panel);
      return true;
    },
    focus(panel) {
      const record = holding(panel);
      if (record === undefined) return;
      manager.update(record.id, { active: panel });
      manager.focusPanels(record.id);
    },
    openInWindow(panel, whole) {
      if (definition(panel)?.canWindow !== true) { notify(MESSAGE_CANNOT_WINDOW); return; }
      const current = holding(panel);
      if (current !== undefined) {
        if (whole || current.panels.length === 1) { this.focus(panel); return; }
        const place = current.place;
        release(current, panel);
        manager.openPanels({ panels: [panel], active: panel, place });
        return;
      }
      const at = dock.frameOf(panel);
      // A closed panel can be opened too; closing its window puts it in its default pane.
      if (at === null) { manager.openPanels({ panels: [panel], active: panel, place: { frame: null, pane: null, index: 0 } }); return; }
      const panels = whole ? at.panels : [panel];
      // Panels taken one by one from one frame keep the order it had before the first of them.
      const order = manager.records()
        .find((record) => record.place.frame === at.frame && at.panels.every((id) => record.place.order?.includes(id) === true))
        ?.place.order ?? at.panels;
      const place: Place = { frame: at.frame, pane: numbered(at.pane), index: whole ? 0 : at.index, order };
      dock.detach(panels);
      manager.openPanels({ panels, active: whole ? at.active : panel, place });
    },
    returnPanel(panel) {
      const record = holding(panel);
      if (record === undefined) return;
      const index = record.place.index + record.panels.indexOf(panel);
      release(record, panel);
      giveBack(record, [panel], panel, index);
    },
    returnWindow,
    returnAll() {
      // Newest first, so windows that left one frame one after another get their order back.
      for (const record of [...manager.records()].reverse()) returnWindow(record.id);
    },
    list: () => manager.records().map((record) => ({ id: record.id, label: record.panels.map((id) => definition(id)?.title ?? id).join("・") })),
    capture() {
      return manager.records().map((record): WindowEntry => {
        const { frame } = record.place;
        const now = frame === null ? null : numbered(dock.paneOfFrame(frame));
        // Remembered while the frame is there, for when it is not.
        if (now !== null) (record.place as { pane: PaneSection }).pane = now;
        const returnTo = writeReturnTo(record.place, now !== null);
        return {
          id: record.id, panels: [...record.panels], active: record.active,
          ...(record.bounds === undefined ? {} : { bounds: { ...record.bounds } }),
          ...(returnTo === undefined ? {} : { returnTo })
        };
      });
    },
    apply(entries) {
      const known = new Set(dock.definitions().map((entry) => entry.id));
      const seen = new Set<string>();
      const missing: MissingPanel[] = [];
      const wanted = entries.slice(0, MAX_WINDOWS).flatMap((entry) => {
        const panels = entry.panels.filter((id) => {
          if (seen.has(id) || dock.docked(id)) return false;
          seen.add(id);
          if (!known.has(id)) { missing.push({ id, title: id }); return false; }
          return definition(id)!.canWindow;
        });
        return panels.length === 0 ? [] : [{ ...entry, panels }];
      });
      // A window that stays where it is is kept; the others are closed before new ones open.
      const kept = new Map<object, string>();
      const taken = new Set<string>();
      for (const entry of wanted) {
        const same = manager.records().find((record) => record.id === entry.id && !taken.has(record.id) &&
          (entry.bounds === undefined || JSON.stringify(record.bounds) === JSON.stringify(entry.bounds)));
        if (same !== undefined) { kept.set(entry, same.id); taken.add(same.id); }
      }
      for (const record of manager.records()) if (!taken.has(record.id)) manager.removePanels(record.id);
      for (const entry of wanted) {
        const spec = { panels: entry.panels, active: entry.active ?? entry.panels[0]!, place: readReturnTo(entry.returnTo) };
        const id = kept.get(entry);
        if (id !== undefined) manager.update(id, spec);
        else manager.openPanels({ ...spec, id: entry.id, ...(entry.bounds === undefined ? {} : { bounds: entry.bounds }) });
      }
      return { missing };
    },
    onDidChange: (listener) => manager.onDidChangePanels(listener)
  };
}
