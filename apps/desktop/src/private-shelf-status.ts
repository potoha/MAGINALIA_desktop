/**
 * Pure data contract for the Private Shelf registry settings (status read and
 * change request). This module deliberately imports nothing so the preload and
 * main-process code can share the same normalizers.
 *
 * `registryValue` / `activeRoot` are machine-local absolute paths. They are
 * display-only values: callers show them to the user and must never persist
 * them as portable project/user data.
 */

export const GET_PRIVATE_SHELF_STATUS_CHANNEL = "maginalia:get-private-shelf-status";
export const CHANGE_PRIVATE_SHELF_CHANNEL = "maginalia:change-private-shelf";
/** Main -> Desktop renderer event, sent after the registry was changed. */
export const PRIVATE_SHELF_CHANGED_EVENT_CHANNEL = "maginalia:private-shelf-changed";
export const PRIVATE_SHELF_CHANGED_EVENT_VALUE = "changed";

export const PRIVATE_SHELF_STATES = ["configured", "unconfigured", "unavailable", "identity-problem"] as const;
export type PrivateShelfState = (typeof PRIVATE_SHELF_STATES)[number];

export interface PrivateShelfStatus {
  readonly state: PrivateShelfState;
  /** Library name of the registered Shelf (from its library.json). */
  readonly displayName?: string;
  /** Raw `private_shelf.registry` value. */
  readonly registryValue?: string;
  /** Canonical root of the Shelf the Desktop currently has open. */
  readonly activeRoot?: string;
  /** Registered Shelf and open Shelf are the same folder. Undefined when either side is unknown. */
  readonly matches?: boolean;
}

export const PRIVATE_SHELF_CHANGE_OUTCOMES = [
  "changed",
  "unchanged",
  "cancelled",
  "declined",
  "invalid-folder",
  "failed",
  "changed-during-confirm",
  "busy",
  "unavailable",
] as const;
export type PrivateShelfChangeOutcome = (typeof PRIVATE_SHELF_CHANGE_OUTCOMES)[number];

export interface PrivateShelfChangeResult {
  readonly changed: boolean;
  readonly outcome: PrivateShelfChangeOutcome;
  readonly status: PrivateShelfStatus;
}

export type PrivateShelfIpcErrorCode = "invalid-request" | "forbidden" | "rate-limited" | "unavailable";

export type PrivateShelfStatusIpcResult =
  | { readonly kind: "status"; readonly status: PrivateShelfStatus }
  | { readonly kind: "error"; readonly code: PrivateShelfIpcErrorCode };

export type PrivateShelfChangeIpcResult =
  | ({ readonly kind: "result" } & PrivateShelfChangeResult)
  | { readonly kind: "error"; readonly code: PrivateShelfIpcErrorCode };

/** Display limits. Names keep their head, paths keep their tail (the informative end). */
export const PRIVATE_SHELF_NAME_MAX_CHARS = 80;
export const PRIVATE_SHELF_CONFIRM_PATH_MAX_CHARS = 120;
export const PRIVATE_SHELF_PAGE_PATH_MAX_CHARS = 260;
/** Work bound applied before any regex runs, so a megabyte-sized value stays cheap. */
const SANITIZE_INPUT_WINDOW = 1_024;
const ELLIPSIS = "…";

function cleanDisplayText(value: string): string {
  return value
    // Line breaks, tabs and all Unicode spaces (incl. U+2028/2029) become one space first,
    // so "a<LF>b" does not fuse into "ab"...
    .replace(/[\s\p{Zl}\p{Zp}]+/gu, " ")
    // ...then control (Cc), format (Cf, incl. U+202E and the other bidi controls) and lone surrogates go.
    .replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
}

/**
 * THE sanitizer for any name that is shown to the user next to a decision
 * (native confirmation, done notice, Reviewer page). It strips control/format/
 * bidi characters, collapses whitespace to single spaces and truncates to
 * `max` characters with a trailing ellipsis. Returns "" when nothing printable remains.
 */
export function sanitizeDisplayName(value: unknown, max: number = PRIVATE_SHELF_NAME_MAX_CHARS): string {
  if (typeof value !== "string") return "";
  const chars = Array.from(cleanDisplayText(value.slice(0, SANITIZE_INPUT_WINDOW)));
  return chars.length <= max ? chars.join("") : `${chars.slice(0, max - 1).join("")}${ELLIPSIS}`;
}

/** Same cleaning as `sanitizeDisplayName`, but a long path keeps its tail: "…\last\segments". */
export function sanitizeDisplayPath(value: unknown, max: number = PRIVATE_SHELF_CONFIRM_PATH_MAX_CHARS): string {
  if (typeof value !== "string") return "";
  const chars = Array.from(cleanDisplayText(value.slice(-SANITIZE_INPUT_WINDOW)));
  return chars.length <= max ? chars.join("") : `${ELLIPSIS}${chars.slice(chars.length - (max - 1)).join("")}`;
}

const ERROR_CODES: readonly PrivateShelfIpcErrorCode[] = ["invalid-request", "forbidden", "rate-limited", "unavailable"];

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nonEmpty(value: string): string | undefined {
  return value.length > 0 ? value : undefined;
}

/**
 * Copy a status through an allow-list. Anything unknown (extra keys, wrong
 * types, oversized text, unknown state) is dropped or rejected; null means the
 * value was not a status at all.
 */
export function normalizePrivateShelfStatus(value: unknown): PrivateShelfStatus | null {
  if (!isRecord(value)) return null;
  const state = (PRIVATE_SHELF_STATES as readonly unknown[]).includes(value.state)
    ? (value.state as PrivateShelfState)
    : undefined;
  if (state === undefined) return null;
  // Over-long or odd values are cleaned and truncated, never silently dropped.
  const displayName = nonEmpty(sanitizeDisplayName(value.displayName));
  const registryValue = nonEmpty(sanitizeDisplayPath(value.registryValue, PRIVATE_SHELF_PAGE_PATH_MAX_CHARS));
  const activeRoot = nonEmpty(sanitizeDisplayPath(value.activeRoot, PRIVATE_SHELF_PAGE_PATH_MAX_CHARS));
  return Object.freeze({
    state,
    ...(displayName === undefined ? {} : { displayName }),
    ...(registryValue === undefined ? {} : { registryValue }),
    ...(activeRoot === undefined ? {} : { activeRoot }),
    ...(typeof value.matches === "boolean" ? { matches: value.matches } : {}),
  });
}

function normalizeErrorCode(value: unknown): PrivateShelfIpcErrorCode {
  return (ERROR_CODES as readonly unknown[]).includes(value) ? (value as PrivateShelfIpcErrorCode) : "unavailable";
}

export function normalizePrivateShelfStatusIpcResult(value: unknown): PrivateShelfStatusIpcResult {
  if (isRecord(value) && value.kind === "status") {
    const status = normalizePrivateShelfStatus(value.status);
    if (status !== null) return Object.freeze({ kind: "status", status });
  }
  return Object.freeze({ kind: "error", code: isRecord(value) && value.kind === "error" ? normalizeErrorCode(value.code) : "unavailable" });
}

export function normalizePrivateShelfChangeIpcResult(value: unknown): PrivateShelfChangeIpcResult {
  if (isRecord(value) && value.kind === "result") {
    const status = normalizePrivateShelfStatus(value.status);
    const outcome = (PRIVATE_SHELF_CHANGE_OUTCOMES as readonly unknown[]).includes(value.outcome)
      ? (value.outcome as PrivateShelfChangeOutcome)
      : undefined;
    if (status !== null && outcome !== undefined && typeof value.changed === "boolean") {
      return Object.freeze({ kind: "result", changed: value.changed, outcome, status });
    }
  }
  return Object.freeze({ kind: "error", code: isRecord(value) && value.kind === "error" ? normalizeErrorCode(value.code) : "unavailable" });
}
