/**
 * Preload exposure of the export presets channels: `window.maginalia.exportPresets`. Forwards only the fields the
 * contract defines. Pure: `invoke` is injected by `createMarkdownPreloadApi` (src/preload-api.ts).
 */
import {
  EXPORT_PRESETS_LOAD_CHANNEL,
  EXPORT_PRESETS_SAVE_CHANNEL,
  type ExportPresetsLoadResult,
  type ExportPresetsSaveResult
} from "./ipc-contract";
import type { ExportPresetsFile } from "./preset-schema";

export interface ExportPresetsPreloadApi {
  load(projectId: string): Promise<ExportPresetsLoadResult>;
  save(projectId: string, file: ExportPresetsFile): Promise<ExportPresetsSaveResult>;
}

export type ExportPresetsInvoke = (channel: string, ...args: readonly unknown[]) => Promise<unknown>;

export function createExportPresetsPreloadApi(invoke: ExportPresetsInvoke): ExportPresetsPreloadApi {
  return {
    load: (projectId) => invoke(EXPORT_PRESETS_LOAD_CHANNEL, { projectId }) as Promise<ExportPresetsLoadResult>,
    save: (projectId, file) => {
      const { version, defaultPresetId, presets } = file;
      return invoke(EXPORT_PRESETS_SAVE_CHANNEL, { projectId, file: { version, defaultPresetId, presets } }) as Promise<ExportPresetsSaveResult>;
    }
  };
}
