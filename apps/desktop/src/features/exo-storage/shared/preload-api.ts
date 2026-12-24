/**
 * Preload exposure of the exo file storage channels: `window.maginalia.exoStorage`. Forwards only the fields the
 * contract defines. Pure: `invoke` is injected by `createMarkdownPreloadApi` (src/preload-api.ts).
 */
import {
  EXO_STORAGE_EXPORT_CHANNEL,
  EXO_STORAGE_IMPORT_CHANNEL,
  EXO_STORAGE_QUARANTINE_CHANNEL,
  EXO_STORAGE_READ_CHANNEL,
  EXO_STORAGE_WRITE_CHANNEL,
  type ExoStorageDone,
  type ExoStorageExportResult,
  type ExoStorageFileRequest,
  type ExoStorageImportResult,
  type ExoStorageLocationRequest,
  type ExoStorageReadResult,
  type ExoUserFileRequest
} from "./ipc-contract";

export interface ExoStoragePreloadApi {
  read(request: ExoStorageFileRequest): Promise<ExoStorageReadResult>;
  write(request: ExoStorageFileRequest & { readonly text: string }): Promise<ExoStorageDone>;
  quarantine(request: ExoStorageFileRequest): Promise<ExoStorageDone>;
  exportFile(request: ExoUserFileRequest & { readonly fileName: string; readonly text: string }): Promise<ExoStorageExportResult>;
  importFile(request: ExoUserFileRequest): Promise<ExoStorageImportResult>;
}

export type ExoStorageInvoke = (channel: string, ...args: readonly unknown[]) => Promise<unknown>;

function location(value: ExoStorageLocationRequest): ExoStorageLocationRequest {
  return value.scope === "project" ? { scope: "project", projectId: value.projectId } : { scope: "app" };
}

export function createExoStoragePreloadApi(invoke: ExoStorageInvoke): ExoStoragePreloadApi {
  const base = (request: ExoStorageFileRequest): ExoStorageFileRequest =>
    ({ exoId: request.exoId, location: location(request.location), name: request.name });
  return {
    read: (request) => invoke(EXO_STORAGE_READ_CHANNEL, base(request)) as Promise<ExoStorageReadResult>,
    write: (request) => invoke(EXO_STORAGE_WRITE_CHANNEL, { ...base(request), text: request.text }) as Promise<ExoStorageDone>,
    quarantine: (request) => invoke(EXO_STORAGE_QUARANTINE_CHANNEL, base(request)) as Promise<ExoStorageDone>,
    exportFile: ({ title, extension, fileName, text }) => invoke(EXO_STORAGE_EXPORT_CHANNEL, { title, extension, fileName, text }) as Promise<ExoStorageExportResult>,
    importFile: ({ title, extension }) => invoke(EXO_STORAGE_IMPORT_CHANNEL, { title, extension }) as Promise<ExoStorageImportResult>
  };
}
