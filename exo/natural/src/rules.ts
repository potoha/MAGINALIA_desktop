/** Where things may go (design 1.5, PO). Pure: the dock asks, these answer. */
export type Region = "left" | "center" | "right" | "bottom";
export type DropPosition = "top" | "bottom" | "left" | "right" | "center";
/** `group` is a drop on a frame; `edge` is the outer edge of the whole dock; `float` is over a floating window. */
export type DropTarget = { readonly type: "group"; readonly region: Region | "float"; readonly tabStrip: boolean } | { readonly type: "edge" };

export const MAX_SIDE_SECTIONS = 3;

export interface DropQuestion {
  readonly kind: "document" | "panel";
  readonly target: DropTarget;
  readonly position: DropPosition;
  /** Sections already in the target side pane, not counting one the drag would empty. */
  readonly sections: number;
  /** Regions that already hold a frame. */
  readonly occupied: ReadonlySet<Region>;
}

export type Verdict = { readonly ok: true } | { readonly ok: false; readonly message: string };
const OK: Verdict = { ok: true };
const no = (message: string): Verdict => ({ ok: false, message });

export const MESSAGE_DOCUMENT_STAYS = "文書は中央の原稿の場所から出せません。並べたいときは分割してください";
export const MESSAGE_NO_PANEL_CENTER = "パネルは中央の原稿の場所には置けません";
export const MESSAGE_SIDE_FULL = "ここには並べられません（左右のペインは 3 段まで）。タブとしてまとめてください";
export const MESSAGE_SIDE_VERTICAL = "左右のペインは上下にだけ分けられます。タブとしてまとめてください";
export const MESSAGE_BOTTOM_ONE = "ここには並べられません（下のペインは分けられません）。タブとしてまとめてください";

export function canDrop(question: DropQuestion): Verdict {
  const { kind, target, position, sections, occupied } = question;
  if (kind === "document") {
    return target.type === "group" && target.region === "center" ? OK : no(MESSAGE_DOCUMENT_STAYS);
  }
  if (target.type === "edge") {
    // The outer edge opens a new pane only where there is none yet.
    if (position === "left" || position === "right" || position === "bottom") {
      return occupied.has(position) ? no(position === "bottom" ? MESSAGE_BOTTOM_ONE : MESSAGE_SIDE_VERTICAL) : OK;
    }
    return no(MESSAGE_NO_PANEL_CENTER);
  }
  if (target.region === "float") return OK;
  if (target.region === "center") return no(MESSAGE_NO_PANEL_CENTER);
  if (target.tabStrip || position === "center") return OK;
  if (target.region === "bottom") return no(MESSAGE_BOTTOM_ONE);
  if (position === "left" || position === "right") return no(MESSAGE_SIDE_VERTICAL);
  return sections >= MAX_SIDE_SECTIONS ? no(MESSAGE_SIDE_FULL) : OK;
}

export interface Box { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }

/** Which pane a frame is in, seen from the rectangle the documents occupy. */
export function regionOf(box: Box, center: Box): Region {
  const slack = 4;
  if (box.right <= center.left + slack) return "left";
  if (box.left >= center.right - slack) return "right";
  if (box.top >= center.bottom - slack) return "bottom";
  return "center";
}

/** The bottom pane may be at most a third of the document area (so a quarter of the two together). */
export function maxBottomHeight(centerHeight: number, bottomHeight: number): number {
  return Math.floor((centerHeight + bottomHeight) / 4);
}
