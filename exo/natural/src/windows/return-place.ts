/**
 * Where a panel window's panels go back to (NWN-07). Pure. A layout file keeps one `returnTo: {group, index}`:
 * the frame the panels came from, or `pane.<pane>.<section>` once that frame is gone (within the v1 id pattern).
 */
import { MAX_SIDE_SECTIONS } from "../rules";

export type PaneName = "left" | "right" | "bottom" | "float";
export interface PaneSection { readonly name: PaneName; readonly section: number }

export interface Place {
  /** Frame id, or null when only the pane is known. */
  readonly frame: string | null;
  /** Where that frame was, used once it is gone. */
  readonly pane: PaneSection | null;
  /** Tab index in the frame. */
  readonly index: number;
  /** The frame's tabs when the panels left it, to get their order back. Not saved. */
  readonly order?: readonly string[];
}

export interface ReturnTo { readonly group: string; readonly index: number }

/** The frames that hold panels, per pane from top to bottom. `all` also has the floating ones. */
export interface PanelFrames {
  readonly left: readonly string[];
  readonly right: readonly string[];
  readonly bottom: readonly string[];
  readonly all: readonly string[];
}

export type Destination =
  | { readonly kind: "tab"; readonly frame: string; readonly index: number }
  /** A new section of a side pane, `at` sections from the top. */
  | { readonly kind: "section"; readonly pane: "left" | "right"; readonly at: number }
  | { readonly kind: "bottom" }
  | { readonly kind: "float" }
  | { readonly kind: "default" };

const TOKEN = /^pane\.(left|right|bottom|float)\.(\d{1,3})$/u;

export const paneToken = (pane: PaneSection): string => `pane.${pane.name}.${pane.section}`;

export function readReturnTo(returnTo: ReturnTo | undefined): Place {
  if (returnTo === undefined) return { frame: null, pane: null, index: 0 };
  const token = TOKEN.exec(returnTo.group);
  return token === null
    ? { frame: returnTo.group, pane: null, index: returnTo.index }
    : { frame: null, pane: { name: token[1] as PaneName, section: Number(token[2]) }, index: returnTo.index };
}

export function writeReturnTo(place: Place, frameExists: boolean): ReturnTo | undefined {
  if (place.frame !== null && frameExists) return { group: place.frame, index: place.index };
  return place.pane === null ? undefined : { group: paneToken(place.pane), index: place.index };
}

/** The original frame; else a new section where it was, if the pane limits allow; else a tab there; else the default. */
export function destination(place: Place, frames: PanelFrames): Destination {
  if (place.frame !== null && frames.all.includes(place.frame)) return { kind: "tab", frame: place.frame, index: place.index };
  const pane = place.pane;
  if (pane === null) return { kind: "default" };
  if (pane.name === "float") return { kind: "float" };
  if (pane.name === "bottom") {
    const only = frames.bottom[0];
    return only === undefined ? { kind: "bottom" } : { kind: "tab", frame: only, index: place.index };
  }
  const sections = frames[pane.name];
  if (sections.length < MAX_SIDE_SECTIONS) return { kind: "section", pane: pane.name, at: Math.min(pane.section, sections.length) };
  return { kind: "tab", frame: sections[Math.min(pane.section, sections.length - 1)]!, index: place.index };
}
