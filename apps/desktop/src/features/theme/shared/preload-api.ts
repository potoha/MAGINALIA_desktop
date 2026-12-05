/**
 * Preload exposure of the theme channels: `window.maginalia.theme`. Forwards only the fields the contract
 * defines. Pure: `invoke` is injected by `createMarkdownPreloadApi` (src/preload-api.ts).
 */
import {
  THEME_EXPORT_CHANNEL,
  THEME_IMPORT_CHANNEL,
  THEME_LOAD_CHANNEL,
  THEME_SAVE_CHANNEL,
  type ThemeExportRequest,
  type ThemeExportResult,
  type ThemeImportResult,
  type ThemeLoadResult,
  type ThemeSaveResult
} from "./ipc-contract";
import type { ThemesFile } from "./theme-schema";

export interface ThemePreloadApi {
  load(): Promise<ThemeLoadResult>;
  save(file: ThemesFile): Promise<ThemeSaveResult>;
  /** Opens the save dialog in main and writes `text` there. The path never reaches the renderer. */
  exportTheme(request: ThemeExportRequest): Promise<ThemeExportResult>;
  /** Opens the file chooser in main. The result never contains a path. */
  importTheme(): Promise<ThemeImportResult>;
}

export type ThemeInvoke = (channel: string, ...args: readonly unknown[]) => Promise<unknown>;

export function createThemePreloadApi(invoke: ThemeInvoke): ThemePreloadApi {
  return {
    load: () => invoke(THEME_LOAD_CHANNEL) as Promise<ThemeLoadResult>,
    save: (file) => {
      const { version, activeThemeId, themes } = file;
      return invoke(THEME_SAVE_CHANNEL, { version, activeThemeId, themes }) as Promise<ThemeSaveResult>;
    },
    exportTheme: (request) => {
      const { suggestedName, text } = request;
      return invoke(THEME_EXPORT_CHANNEL, { suggestedName, text }) as Promise<ThemeExportResult>;
    },
    importTheme: () => invoke(THEME_IMPORT_CHANNEL) as Promise<ThemeImportResult>
  };
}
