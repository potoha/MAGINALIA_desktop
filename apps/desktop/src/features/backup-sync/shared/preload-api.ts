/**
 * `window.maginalia.backup`: the renderer's only door to backup / Sync.
 * Copies only the contract's fields, so nothing else a caller attaches is sent.
 */
import {
  BACKUP_CREATE_DESTINATION_CHANNEL,
  BACKUP_ACCEPT_DOCUMENT_CHANNEL,
  BACKUP_CHANGED_CHANNEL,
  BACKUP_DISCONNECT_CHANNEL,
  BACKUP_PEEK_DOCUMENT_CHANNEL,
  BACKUP_RECEIVED_CHANNEL,
  BACKUP_SET_INCLUDE_PROJECTS_CHANNEL,
  BACKUP_SET_SEND_CHANNEL,
  BACKUP_FOLDER_OPENED_CHANNEL,
  BACKUP_NOTE_SAVED_CHANNEL,
  BACKUP_OPEN_ACCOUNT_SETTINGS_CHANNEL,
  BACKUP_RESTORE_CHANNEL,
  BACKUP_RESTORE_LIST_CHANNEL,
  BACKUP_SIGN_IN_BEGIN_CHANNEL,
  BACKUP_SIGN_IN_CANCEL_CHANNEL,
  BACKUP_SIGN_IN_WAIT_CHANNEL,
  BACKUP_STATUS_CHANNEL,
  BACKUP_SYNC_NOW_CHANNEL,
  type BackupActionResult,
  type BackupRestoreListResult,
  type BackupSignInBeginResult,
  type BackupSignInWaitResult,
  type BackupStatusView,
  type BackupTarget
} from "./ipc-contract";
import type { SyncSendMode } from "../../../sync/sync-remotes-schema";

export interface BackupPreloadApi {
  status(projectId: string | null, target?: BackupTarget): Promise<BackupStatusView>;
  beginSignIn(): Promise<BackupSignInBeginResult>;
  waitForSignIn(): Promise<BackupSignInWaitResult>;
  cancelSignIn(): Promise<void>;
  /** `includeProjects` applies to the Workdesk only. */
  createDestination(projectId: string | null, send: SyncSendMode, target?: BackupTarget, includeProjects?: boolean): Promise<BackupActionResult>;
  /** Whether the Workdesk's backup also covers its child Projects. Sends nothing by itself. */
  setIncludeProjects(include: boolean): Promise<BackupActionResult>;
  setSend(projectId: string | null, send: SyncSendMode, target?: BackupTarget): Promise<BackupActionResult>;
  /** Session ids of opened documents whose files a receive changed. */
  onReceived(callback: (sessionIds: readonly string[]) => void): () => void;
  peekDocument(sessionId: string): Promise<string | null>;
  /** A Sync run started or ended. */
  onChanged(callback: () => void): () => void;
  acceptDocument(sessionId: string, text: string): Promise<boolean>;
  syncNow(projectId: string | null, unsaved: boolean, target?: BackupTarget): Promise<BackupActionResult>;
  disconnect(): Promise<BackupActionResult>;
  noteSaved(projectId: string | null, chars: number, fileAddedOrRemoved: boolean): Promise<void>;
  folderOpened(projectId: string | null): Promise<void>;
  listRestoreCandidates(): Promise<BackupRestoreListResult>;
  restore(index: number): Promise<BackupActionResult>;
  openAccountSettings(): Promise<void>;
}

const TARGETS: readonly BackupTarget[] = ["project", "workdesk", "shelf"];
function targetField(target: BackupTarget | undefined): { target?: BackupTarget } {
  return target !== undefined && TARGETS.includes(target) && target !== "project" ? { target } : {};
}

export type BackupInvoke = (channel: string, ...args: readonly unknown[]) => Promise<unknown>;

export type BackupSubscribe = (channel: string, listener: (value: unknown) => void) => () => void;

export function createBackupPreloadApi(invoke: BackupInvoke, subscribe?: BackupSubscribe): BackupPreloadApi {
  return {
    status: (projectId, target) => invoke(BACKUP_STATUS_CHANNEL, { projectId, ...targetField(target) }) as Promise<BackupStatusView>,
    beginSignIn: () => invoke(BACKUP_SIGN_IN_BEGIN_CHANNEL) as Promise<BackupSignInBeginResult>,
    waitForSignIn: () => invoke(BACKUP_SIGN_IN_WAIT_CHANNEL) as Promise<BackupSignInWaitResult>,
    cancelSignIn: async () => { await invoke(BACKUP_SIGN_IN_CANCEL_CHANNEL); },
    createDestination: (projectId, send, target, includeProjects) => invoke(BACKUP_CREATE_DESTINATION_CHANNEL, {
      projectId, send, ...targetField(target), ...(target === "workdesk" && includeProjects === true ? { includeProjects: true } : {})
    }) as Promise<BackupActionResult>,
    setIncludeProjects: (include) => invoke(BACKUP_SET_INCLUDE_PROJECTS_CHANNEL, { include: include === true }) as Promise<BackupActionResult>,
    setSend: (projectId, send, target) => invoke(BACKUP_SET_SEND_CHANNEL, { projectId, send, ...targetField(target) }) as Promise<BackupActionResult>,
    onReceived: (callback) => subscribe?.(BACKUP_RECEIVED_CHANNEL, (value) => {
      if (Array.isArray(value) && value.every((id) => typeof id === "string")) callback(value as string[]);
    }) ?? (() => undefined),
    onChanged: (callback) => subscribe?.(BACKUP_CHANGED_CHANNEL, () => callback()) ?? (() => undefined),
    peekDocument: (sessionId) => invoke(BACKUP_PEEK_DOCUMENT_CHANNEL, { sessionId }) as Promise<string | null>,
    acceptDocument: (sessionId, text) => invoke(BACKUP_ACCEPT_DOCUMENT_CHANNEL, { sessionId, text }) as Promise<boolean>,
    syncNow: (projectId, unsaved, target) => invoke(BACKUP_SYNC_NOW_CHANNEL, { projectId, unsaved: unsaved === true, ...targetField(target) }) as Promise<BackupActionResult>,
    disconnect: () => invoke(BACKUP_DISCONNECT_CHANNEL) as Promise<BackupActionResult>,
    noteSaved: async (projectId, chars, fileAddedOrRemoved) => {
      await invoke(BACKUP_NOTE_SAVED_CHANNEL, { projectId, chars, fileAddedOrRemoved: fileAddedOrRemoved === true });
    },
    folderOpened: async (projectId) => { await invoke(BACKUP_FOLDER_OPENED_CHANNEL, { projectId }); },
    listRestoreCandidates: () => invoke(BACKUP_RESTORE_LIST_CHANNEL) as Promise<BackupRestoreListResult>,
    restore: (index) => invoke(BACKUP_RESTORE_CHANNEL, { index }) as Promise<BackupActionResult>,
    openAccountSettings: async () => { await invoke(BACKUP_OPEN_ACCOUNT_SETTINGS_CHANNEL); }
  };
}
