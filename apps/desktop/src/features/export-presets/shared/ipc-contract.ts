/**
 * IPC channels of the export presets feature (0.2.4, EXP-06). Requests carry a projectId and data only, never a
 * path; main resolves the Project root itself, and results never contain a path. Every channel checks the sender.
 */
import type { ExportPresetsFile } from "./preset-schema";

export const EXPORT_PRESETS_LOAD_CHANNEL = "maginalia:export-presets:load";
export const EXPORT_PRESETS_SAVE_CHANNEL = "maginalia:export-presets:save";

export interface ExportPresetsLoadRequest {
  readonly projectId: string;
}

export interface ExportPresetsSaveRequest {
  readonly projectId: string;
  readonly file: ExportPresetsFile;
}

export type ExportPresetsLoadResult =
  /** `notice`: the file was corrupt and set aside (`quarantined`), or some presets in it were unreadable (`dropped`). */
  | { readonly kind: "ok"; readonly file: ExportPresetsFile; readonly notice?: "quarantined" | "dropped" }
  /** Written by a newer build: the renderer must not save over it. */
  | { readonly kind: "unsupported-version"; readonly version: number }
  | { readonly kind: "no-project" }
  | { readonly kind: "error"; readonly message: string };

export type ExportPresetsSaveResult =
  | { readonly kind: "saved" }
  | { readonly kind: "no-project" }
  | { readonly kind: "error"; readonly message: string };
