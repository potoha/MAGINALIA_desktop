/** Keeps a window where its title bar can be grabbed. Pure; displays left of or above the primary are negative. */
import type { ExoWindowRect } from "../shared/ipc-contract";

export interface ExoWindowMinSize {
  readonly width: number;
  readonly height: number;
}

/** Less than this of a window inside a work area counts as not being on it. */
const GRAB_WIDTH = 100;
const GRAB_HEIGHT = 32;

const overlap = (a: ExoWindowRect, b: ExoWindowRect): { width: number; height: number } => ({
  width: Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)),
  height: Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y))
});

export function clampBounds(
  bounds: ExoWindowRect,
  workAreas: readonly ExoWindowRect[],
  primary: ExoWindowRect,
  min: ExoWindowMinSize
): ExoWindowRect {
  const wanted = {
    x: Math.round(bounds.x),
    y: Math.round(bounds.y),
    width: Math.max(min.width, Math.round(bounds.width)),
    height: Math.max(min.height, Math.round(bounds.height))
  };
  let best: ExoWindowRect | null = null;
  let bestArea = 0;
  for (const area of workAreas) {
    const shared = overlap(wanted, area);
    if (shared.width < Math.min(GRAB_WIDTH, wanted.width) || shared.height < Math.min(GRAB_HEIGHT, wanted.height)) continue;
    if (shared.width * shared.height > bestArea) {
      best = area;
      bestArea = shared.width * shared.height;
    }
  }
  const area = best ?? primary;
  // The work area wins over the minimum size: a window larger than the display cannot be handled.
  const width = Math.min(wanted.width, Math.floor(area.width));
  const height = Math.min(wanted.height, Math.floor(area.height));
  const place = (value: number, start: number, length: number, size: number): number =>
    Math.min(Math.max(value, Math.ceil(start)), Math.floor(start + length) - size);
  return best === null
    ? { x: Math.round(area.x + (area.width - width) / 2), y: Math.round(area.y + (area.height - height) / 2), width, height }
    : { x: place(wanted.x, area.x, area.width, width), y: place(wanted.y, area.y, area.height, height), width, height };
}
