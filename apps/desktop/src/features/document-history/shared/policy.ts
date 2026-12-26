/**
 * What is kept, and for how long (#64). Pure: no clock, no files.
 *
 * A save hands over the state it is about to replace. That state is kept when it is worth coming back to:
 * nothing is kept yet, about 3 minutes passed since the last kept state, it had stood for that long (the end of
 * an earlier sitting), or a large part of it is about to disappear.
 */
import type { DocumentHistoryReason } from "./ipc-contract";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

export const KEEP_INTERVAL_MS = 3 * MINUTE;
/** One save (about a second of work) that drops this many characters in a row keeps the state before it. */
export const LARGE_CUT_CHARACTERS = 200;
export const KEEP_ALL_MS = DAY;
export const KEEP_HOURLY_MS = 30 * DAY;
/** Undo steps of a document nobody wrote in for this long are let go; its kept states stay. */
export const KEEP_UNDO_MS = 30 * DAY;
/** Compressed size of everything kept on this PC, over all documents. */
export const TOTAL_LIMIT_BYTES = 200 * 1024 * 1024;

export interface SaveMoment {
  readonly previousText: string;
  readonly previousSavedAt: number;
  readonly nextText: string;
  readonly now: number;
  /** When a state was last kept, or null when none is. */
  readonly lastKeptAt: number | null;
}

/** Length of the part of `previous` that `next` does not have (one stretch, after the common start and end). */
export function droppedLength(previous: string, next: string): number {
  const shorter = Math.min(previous.length, next.length);
  let start = 0;
  while (start < shorter && previous.charCodeAt(start) === next.charCodeAt(start)) start += 1;
  let end = 0;
  while (end < shorter - start && previous.charCodeAt(previous.length - 1 - end) === next.charCodeAt(next.length - 1 - end)) end += 1;
  return previous.length - start - end;
}

export function reasonToKeep(moment: SaveMoment): DocumentHistoryReason | null {
  if (moment.previousText === moment.nextText || moment.previousText.trim() === "") return null;
  if (droppedLength(moment.previousText, moment.nextText) >= LARGE_CUT_CHARACTERS) return "cut";
  if (moment.lastKeptAt === null) return "auto";
  // Absolute values: a clock set back must not stop the history until it catches up.
  if (Math.abs(moment.previousSavedAt - moment.lastKeptAt) >= KEEP_INTERVAL_MS) return "auto";
  return Math.abs(moment.now - moment.previousSavedAt) >= KEEP_INTERVAL_MS ? "auto" : null;
}

export interface KeptState {
  readonly at: number;
  readonly reason: DocumentHistoryReason;
}

/**
 * The states of one document that thinning lets go: everything of the last day stays, then the last one of each
 * hour for 30 days, then the last one of each day. States kept for a reason of their own stay 30 days.
 */
export function statesToThin<T extends KeptState>(states: readonly T[], now: number): readonly T[] {
  const buckets = new Set<string>();
  const drop: T[] = [];
  for (const state of [...states].sort((left, right) => right.at - left.at)) {
    const age = now - state.at;
    if (age < KEEP_ALL_MS) continue;
    const recent = age < KEEP_HOURLY_MS;
    if (recent && state.reason !== "auto") continue;
    const bucket = recent ? `h${Math.floor(state.at / HOUR)}` : `d${Math.floor(state.at / DAY)}`;
    if (buckets.has(bucket)) drop.push(state);
    else buckets.add(bucket);
  }
  return drop;
}

/** The oldest states to let go so that the total fits; the newest 10 (then, if it must be, 1) of a document stay. */
export function statesOverLimit<T extends { readonly at: number; readonly bytes: number; readonly document: string }>(
  states: readonly T[],
  limit: number
): readonly T[] {
  let total = states.reduce((sum, state) => sum + state.bytes, 0);
  if (total <= limit) return [];
  const rank = new Map<T, number>();
  const seen = new Map<string, number>();
  for (const state of [...states].sort((left, right) => right.at - left.at)) {
    const place = seen.get(state.document) ?? 0;
    rank.set(state, place);
    seen.set(state.document, place + 1);
  }
  const drop = new Set<T>();
  const oldestFirst = [...states].sort((left, right) => left.at - right.at);
  for (const protectedCount of [10, 1]) {
    for (const state of oldestFirst) {
      if (total <= limit) return [...drop];
      if (drop.has(state) || rank.get(state)! < protectedCount) continue;
      drop.add(state);
      total -= state.bytes;
    }
  }
  return [...drop];
}
