/**
 * `window.maginalia.backup`: the renderer's only door to backup / Sync.
 * Copies only the contract's fields, so nothing else a caller attaches is sent.
 */
import {
  BACKUP_CREATE_DESTINATION_CHANNEL,
  BACKUP_DISCONNECT_CHANNEL,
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

export interface BackupPreloadApi {
  status(projectId: string | null, target?: BackupTarget): Promise<BackupStatusView>;
  beginSignIn(): Promise<BackupSignInBeginResult>;
  waitForSignIn(): Promise<BackupSignInWaitResult>;
  cancelSignIn(): Promise<void>;
  createDestination(projectId: string | null, target?: BackupTarget): Promise<BackupActionResult>;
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

export function createBackupPreloadApi(invoke: BackupInvoke): BackupPreloadApi {
  return {
    status: (projectId, target) => invoke(BACKUP_STATUS_CHANNEL, { projectId, ...targetField(target) }) as Promise<BackupStatusView>,
    beginSignIn: () => invoke(BACKUP_SIGN_IN_BEGIN_CHANNEL) as Promise<BackupSignInBeginResult>,
    waitForSignIn: () => invoke(BACKUP_SIGN_IN_WAIT_CHANNEL) as Promise<BackupSignInWaitResult>,
    cancelSignIn: async () => { await invoke(BACKUP_SIGN_IN_CANCEL_CHANNEL); },
    createDestination: (projectId, target) => invoke(BACKUP_CREATE_DESTINATION_CHANNEL, { projectId, ...targetField(target) }) as Promise<BackupActionResult>,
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
