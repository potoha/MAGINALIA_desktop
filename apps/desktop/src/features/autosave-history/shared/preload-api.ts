/** `window.maginalia.autosaveHistory`: copies only the contract's fields. */
import {
  AUTOSAVE_EXPORT_CHANNEL,
  AUTOSAVE_LIST_CHANNEL,
  AUTOSAVE_NOTE_SAVED_CHANNEL,
  AUTOSAVE_RECORD_NOW_CHANNEL,
  type AutosaveActionResult,
  type AutosaveListResult
} from "./ipc-contract";

export interface AutosaveHistoryPreloadApi {
  noteSaved(projectId: string | null): Promise<void>;
  recordNow(projectId: string | null): Promise<AutosaveActionResult>;
  list(projectId: string | null): Promise<AutosaveListResult>;
  exportCheckpoint(projectId: string | null, index: number): Promise<AutosaveActionResult>;
}

export type AutosaveInvoke = (channel: string, ...args: readonly unknown[]) => Promise<unknown>;

export function createAutosaveHistoryPreloadApi(invoke: AutosaveInvoke): AutosaveHistoryPreloadApi {
  return {
    noteSaved: async (projectId) => { await invoke(AUTOSAVE_NOTE_SAVED_CHANNEL, { projectId }); },
    recordNow: (projectId) => invoke(AUTOSAVE_RECORD_NOW_CHANNEL, { projectId }) as Promise<AutosaveActionResult>,
    list: (projectId) => invoke(AUTOSAVE_LIST_CHANNEL, { projectId }) as Promise<AutosaveListResult>,
    exportCheckpoint: (projectId, index) => invoke(AUTOSAVE_EXPORT_CHANNEL, { projectId, index: Math.trunc(Number(index)) }) as Promise<AutosaveActionResult>
  };
}
