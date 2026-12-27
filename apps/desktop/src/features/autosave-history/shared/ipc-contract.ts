/**
 * IPC contract of fine-grained local History (#64 layer 2).
 *
 * The renderer sends only opaque project ids and list indexes; it receives
 * times, booleans and fixed Japanese strings. Commit ids and paths stay in
 * the main process.
 */
export const AUTOSAVE_NOTE_SAVED_CHANNEL = "maginalia:autosave-history:note-saved";
export const AUTOSAVE_RECORD_NOW_CHANNEL = "maginalia:autosave-history:record-now";
export const AUTOSAVE_LIST_CHANNEL = "maginalia:autosave-history:list";
export const AUTOSAVE_EXPORT_CHANNEL = "maginalia:autosave-history:export";

export interface AutosaveProjectRequest {
  readonly projectId: string | null;
}

export interface AutosaveExportRequest {
  readonly projectId: string | null;
  readonly index: number;
}

export interface AutosaveListEntry {
  /** Opaque index into the main process's last listing for this window. */
  readonly index: number;
  /** ISO time of the checkpoint. */
  readonly at: string;
  /** False for the saved History entry the checkpoints start from. */
  readonly autosave: boolean;
}

export type AutosaveListResult =
  | { readonly kind: "listed"; readonly entries: readonly AutosaveListEntry[]; readonly intervalMinutes: number }
  | { readonly kind: "error"; readonly message: string };

export interface AutosaveActionResult {
  readonly ok: boolean;
  readonly message: string;
}

const PROJECT_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function exactKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  const expected = [...keys].sort();
  return actual.length === expected.length && actual.every((key, index) => key === expected[index]);
}

function validProjectId(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && PROJECT_ID.test(value));
}

export function isAutosaveProjectRequest(value: unknown): value is AutosaveProjectRequest {
  return isRecord(value) && exactKeys(value, ["projectId"]) && validProjectId(value.projectId);
}

export function isAutosaveExportRequest(value: unknown): value is AutosaveExportRequest {
  return isRecord(value) && exactKeys(value, ["projectId", "index"]) && validProjectId(value.projectId)
    && Number.isInteger(value.index) && (value.index as number) >= 0 && (value.index as number) < 2000;
}
