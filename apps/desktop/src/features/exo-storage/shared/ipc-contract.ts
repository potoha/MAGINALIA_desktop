/**
 * IPC channels of the exo file storage (exo protocol 1.2 `storage.readFile` / `writeFile` / `quarantineFile`).
 * Requests carry ids, a plain file name and text, never a path: main decides the folder, and results never
 * contain a path. Every channel checks the sender.
 */
export const EXO_STORAGE_READ_CHANNEL = "maginalia:exo-storage:read";
export const EXO_STORAGE_WRITE_CHANNEL = "maginalia:exo-storage:write";
export const EXO_STORAGE_QUARANTINE_CHANNEL = "maginalia:exo-storage:quarantine";
/** The person picks the file in the system dialog; the result says only what happened. */
export const EXO_STORAGE_EXPORT_CHANNEL = "maginalia:exo-storage:export";
export const EXO_STORAGE_IMPORT_CHANNEL = "maginalia:exo-storage:import";

export const MAX_EXO_FILE_BYTES = 1024 * 1024;

export type ExoStorageLocationRequest =
  | { readonly scope: "project"; readonly projectId: string }
  | { readonly scope: "app" };

export interface ExoStorageFileRequest {
  readonly exoId: string;
  readonly location: ExoStorageLocationRequest;
  readonly name: string;
}

export type ExoStorageReadResult =
  | { readonly kind: "ok"; readonly text: string }
  | { readonly kind: "missing" }
  | { readonly kind: "no-project" }
  | { readonly kind: "error"; readonly message: string };

export interface ExoUserFileRequest {
  readonly title: string;
  readonly extension: string;
}
export type ExoStorageExportResult = "saved" | "cancelled" | "failed";
export type ExoStorageImportResult = ExoStorageReadResult | { readonly kind: "cancelled" };

export interface ExoStorageDone {
  readonly ok: boolean;
}
