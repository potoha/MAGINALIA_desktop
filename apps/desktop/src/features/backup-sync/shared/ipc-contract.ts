/**
 * IPC contract of the backup feature (#65 S9: SYNC-11, SYNC-15, SEC-02).
 *
 * The renderer only ever sends opaque project ids and booleans, and only ever
 * receives state enums, fixed Japanese strings, the one-time user code during
 * sign-in, and the account name (setup screen). Tokens, URLs, repository
 * names and paths never cross this boundary.
 */

import { isSyncSendMode, type SyncSendMode } from "../../../sync/sync-remotes-schema";
import type { NeedsReviewCause, SyncState } from "../../../sync/sync-state";

export const BACKUP_STATUS_CHANNEL = "maginalia:backup:status";
export const BACKUP_SIGN_IN_BEGIN_CHANNEL = "maginalia:backup:sign-in-begin";
export const BACKUP_SIGN_IN_WAIT_CHANNEL = "maginalia:backup:sign-in-wait";
export const BACKUP_SIGN_IN_CANCEL_CHANNEL = "maginalia:backup:sign-in-cancel";
export const BACKUP_CREATE_DESTINATION_CHANNEL = "maginalia:backup:create-destination";
export const BACKUP_SET_SEND_CHANNEL = "maginalia:backup:set-send";
/** Whether the Workdesk's backup also covers its child Projects. */
export const BACKUP_SET_INCLUDE_PROJECTS_CHANNEL = "maginalia:backup:set-include-projects";
/** Main → renderer: files under an open folder changed by a receive. */
export const BACKUP_RECEIVED_CHANNEL = "maginalia:backup:received";
/** Main → renderer: a Sync run started or ended; read the status again. */
export const BACKUP_CHANGED_CHANNEL = "maginalia:backup:changed";
export const BACKUP_PEEK_DOCUMENT_CHANNEL = "maginalia:backup:peek-document";
export const BACKUP_ACCEPT_DOCUMENT_CHANNEL = "maginalia:backup:accept-document";
export const BACKUP_SYNC_NOW_CHANNEL = "maginalia:backup:sync-now";
export const BACKUP_DISCONNECT_CHANNEL = "maginalia:backup:disconnect";
export const BACKUP_NOTE_SAVED_CHANNEL = "maginalia:backup:note-saved";
export const BACKUP_FOLDER_OPENED_CHANNEL = "maginalia:backup:folder-opened";
export const BACKUP_RESTORE_LIST_CHANNEL = "maginalia:backup:restore-list";
export const BACKUP_RESTORE_CHANNEL = "maginalia:backup:restore";
export const BACKUP_OPEN_ACCOUNT_SETTINGS_CHANNEL = "maginalia:backup:open-account-settings";

/**
 * Which folder a request is about. "project" uses the opaque project id; the
 * Workdesk and the Private Shelf are resolved in the main process (the
 * renderer never names a path).
 */
export type BackupTarget = "project" | "workdesk" | "shelf";
export const BACKUP_TARGETS: readonly BackupTarget[] = Object.freeze(["project", "workdesk", "shelf"]);

export interface BackupProjectRequest {
  readonly projectId: string | null;
  /** Omitted means "project". */
  readonly target?: BackupTarget;
}

export interface BackupSendRequest extends BackupProjectRequest {
  /** When this folder is sent. */
  readonly send: SyncSendMode;
}

export interface BackupCreateRequest extends BackupSendRequest {
  /** Workdesk only: also create destinations for its child Projects. */
  readonly includeProjects?: boolean;
}

export interface BackupIncludeProjectsRequest {
  readonly include: boolean;
}

export interface BackupSyncNowRequest extends BackupProjectRequest {
  /** The renderer flushed Autosave and still holds unsaved edits. */
  readonly unsaved: boolean;
}

export interface BackupNoteSavedRequest extends BackupProjectRequest {
  readonly chars: number;
  readonly fileAddedOrRemoved: boolean;
}

/** The Workdesk's child Projects, as far as its backup is concerned. */
export interface BackupWorkdeskProjectsView {
  /** The person chose to back them all up together with the Workdesk. */
  readonly include: boolean;
  /** Projects listed in the Workdesk. */
  readonly total: number;
  /** Of those, how many already have a backup destination on this PC. */
  readonly configured: number;
  /** Set while they are being backed up one after another. */
  readonly progress: { readonly done: number; readonly total: number } | null;
}

/** A child Project that could not be backed up, and the fixed sentence why. */
export interface BackupProjectFailure {
  readonly title: string;
  readonly message: string;
}

export interface BackupStatusView {
  /** False when this build cannot back up (no OAuth App id) or the OS cannot encrypt. */
  readonly available: boolean;
  readonly unavailableReason: "not-configured-build" | "encryption-unavailable" | null;
  /** Signed in (a readable credential exists). */
  readonly connected: boolean;
  /** Setup screen only. */
  readonly accountLogin: string | null;
  /** Is there an open folder this status refers to? */
  readonly hasFolder: boolean;
  readonly state: SyncState;
  /** The folder holds something its backup destination does not. */
  readonly unsent: boolean;
  /** The folder's setting, or null when it has no backup destination. */
  readonly send: SyncSendMode | null;
  readonly reviewCause: NeedsReviewCause | null;
  readonly label: string;
  readonly note: string | null;
  readonly lastSyncAt: string | null;
  /** Fixed sentence describing the last run's outcome, if any. */
  readonly detail: string | null;
  /** Relative paths for the review screen, from the outgoing scan. Never logged. */
  readonly findings: readonly string[];
  /** Workdesk only; null for the other folders. */
  readonly projects: BackupWorkdeskProjectsView | null;
}

export type BackupSignInBeginResult =
  | { readonly kind: "started"; readonly userCode: string; readonly expiresAt: number }
  | { readonly kind: "error"; readonly message: string };

export type BackupSignInWaitResult =
  | { readonly kind: "connected"; readonly accountLogin: string; readonly accountChanged: boolean }
  | { readonly kind: "error"; readonly message: string };

export type BackupActionResult =
  | { readonly kind: "done"; readonly message: string; readonly status: BackupStatusView }
  | {
    readonly kind: "error";
    readonly message: string;
    readonly status: BackupStatusView | null;
    readonly projectFailures?: readonly BackupProjectFailure[];
  };

export interface BackupRestoreCandidate {
  /** Opaque index into the main process's last listing. */
  readonly index: number;
  readonly label: string;
}

export type BackupRestoreListResult =
  | { readonly kind: "listed"; readonly candidates: readonly BackupRestoreCandidate[] }
  | { readonly kind: "error"; readonly message: string };

export interface BackupRestoreRequest {
  readonly index: number;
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

/** Exact keys, with `target` optional and limited to the three folder kinds. */
function keysWithOptionalTarget(value: Record<string, unknown>, keys: readonly string[]): boolean {
  if ("target" in value) {
    return exactKeys(value, [...keys, "target"]) && BACKUP_TARGETS.includes(value.target as BackupTarget);
  }
  return exactKeys(value, keys);
}

export function backupTargetOf(request: BackupProjectRequest): BackupTarget {
  return request.target ?? "project";
}

export function isBackupProjectRequest(value: unknown): value is BackupProjectRequest {
  return isRecord(value) && keysWithOptionalTarget(value, ["projectId"]) && validProjectId(value.projectId);
}

export function isBackupSendRequest(value: unknown): value is BackupSendRequest {
  return isRecord(value) && keysWithOptionalTarget(value, ["projectId", "send"]) && validProjectId(value.projectId) && isSyncSendMode(value.send);
}

export function isBackupCreateRequest(value: unknown): value is BackupCreateRequest {
  if (!isRecord(value) || !("includeProjects" in value)) return isBackupSendRequest(value);
  const { includeProjects, ...rest } = value;
  return typeof includeProjects === "boolean" && isBackupSendRequest(rest) && rest.target === "workdesk";
}

export function isBackupIncludeProjectsRequest(value: unknown): value is BackupIncludeProjectsRequest {
  return isRecord(value) && exactKeys(value, ["include"]) && typeof value.include === "boolean";
}

export function isBackupSyncNowRequest(value: unknown): value is BackupSyncNowRequest {
  return isRecord(value) && keysWithOptionalTarget(value, ["projectId", "unsaved"]) && validProjectId(value.projectId) && typeof value.unsaved === "boolean";
}

export function isBackupNoteSavedRequest(value: unknown): value is BackupNoteSavedRequest {
  return isRecord(value)
    && exactKeys(value, ["projectId", "chars", "fileAddedOrRemoved"])
    && validProjectId(value.projectId)
    && typeof value.chars === "number" && Number.isFinite(value.chars) && value.chars >= 0 && value.chars <= 10_000_000
    && typeof value.fileAddedOrRemoved === "boolean";
}

export function isBackupRestoreRequest(value: unknown): value is BackupRestoreRequest {
  return isRecord(value) && exactKeys(value, ["index"]) && Number.isInteger(value.index) && (value.index as number) >= 0 && (value.index as number) < 1000;
}

export function isBackupDocumentRequest(value: unknown): value is { readonly sessionId: string } {
  return isRecord(value) && exactKeys(value, ["sessionId"]) && typeof value.sessionId === "string" && value.sessionId.length <= 100;
}

export function isBackupAcceptRequest(value: unknown): value is { readonly sessionId: string; readonly text: string } {
  return isRecord(value) && exactKeys(value, ["sessionId", "text"]) && typeof value.sessionId === "string" && value.sessionId.length <= 100
    && typeof value.text === "string";
}
