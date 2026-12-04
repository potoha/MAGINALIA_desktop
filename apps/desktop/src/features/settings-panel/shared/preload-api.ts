/**
 * Preload exposure of the settings-panel IPC channels (U9, SET-08, SET-15).
 *
 * `window.maginalia.settingsPanel` is the renderer's only door to the main-side settings stores and
 * the keybind.json file dialogs. It forwards validated-by-main requests and copies only the fields
 * the contract defines, so nothing else a caller attached reaches the main process. Pure: the
 * `invoke` function is injected by `createMarkdownPreloadApi` (src/preload-api.ts).
 */
import {
  SETTINGS_PANEL_CREATE_PROJECT_TEMPLATE_CHANNEL,
  SETTINGS_PANEL_LOAD_CHANNEL,
  SETTINGS_PANEL_MIGRATE_USER_CHANNEL,
  SETTINGS_PANEL_PICK_KEYBIND_FILE_CHANNEL,
  SETTINGS_PANEL_SAVE_KEYBIND_FILE_CHANNEL,
  SETTINGS_PANEL_UPDATE_CHANNEL,
  type SettingsPanelCreateProjectTemplateRequest,
  type SettingsPanelCreateProjectTemplateResult,
  type SettingsPanelLoadRequest,
  type SettingsPanelLoadResult,
  type SettingsPanelMigrateUserOutcome,
  type SettingsPanelMigrateUserRequest,
  type SettingsPanelPickKeybindFileResult,
  type SettingsPanelSaveKeybindFileRequest,
  type SettingsPanelSaveKeybindFileResult,
  type SettingsPanelUpdateRequest,
  type SettingsPanelUpdateResult
} from "./ipc-contract";

export interface SettingsPanelPreloadApi {
  load(request: SettingsPanelLoadRequest): Promise<SettingsPanelLoadResult>;
  update(request: SettingsPanelUpdateRequest): Promise<SettingsPanelUpdateResult>;
  createProjectTemplate(request: SettingsPanelCreateProjectTemplateRequest): Promise<SettingsPanelCreateProjectTemplateResult>;
  migrateUser(request: SettingsPanelMigrateUserRequest): Promise<SettingsPanelMigrateUserOutcome>;
  /** Opens the file chooser in main. The result never contains a path. */
  pickKeybindFile(): Promise<SettingsPanelPickKeybindFileResult>;
  /** Opens the save dialog in main and writes `text` there. The path never reaches the renderer. */
  saveKeybindFile(request: SettingsPanelSaveKeybindFileRequest): Promise<SettingsPanelSaveKeybindFileResult>;
}

export type SettingsPanelInvoke = (channel: string, ...args: readonly unknown[]) => Promise<unknown>;

export function createSettingsPanelPreloadApi(invoke: SettingsPanelInvoke): SettingsPanelPreloadApi {
  return {
    load: (request) => invoke(SETTINGS_PANEL_LOAD_CHANNEL, request) as Promise<SettingsPanelLoadResult>,
    update: (request) => invoke(SETTINGS_PANEL_UPDATE_CHANNEL, request) as Promise<SettingsPanelUpdateResult>,
    createProjectTemplate: (request) =>
      invoke(SETTINGS_PANEL_CREATE_PROJECT_TEMPLATE_CHANNEL, request) as Promise<SettingsPanelCreateProjectTemplateResult>,
    migrateUser: (request) => invoke(SETTINGS_PANEL_MIGRATE_USER_CHANNEL, request) as Promise<SettingsPanelMigrateUserOutcome>,
    pickKeybindFile: () => invoke(SETTINGS_PANEL_PICK_KEYBIND_FILE_CHANNEL) as Promise<SettingsPanelPickKeybindFileResult>,
    saveKeybindFile: (request) => {
      // Copy the contract's fields only.
      const { suggestedName, text } = request;
      return invoke(SETTINGS_PANEL_SAVE_KEYBIND_FILE_CHANNEL, { suggestedName, text }) as Promise<SettingsPanelSaveKeybindFileResult>;
    }
  };
}
