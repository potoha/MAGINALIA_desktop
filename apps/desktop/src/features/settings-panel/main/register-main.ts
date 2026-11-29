import {
  SETTINGS_PANEL_CREATE_PROJECT_TEMPLATE_CHANNEL,
  SETTINGS_PANEL_LOAD_CHANNEL,
  SETTINGS_PANEL_MIGRATE_USER_CHANNEL,
  SETTINGS_PANEL_UPDATE_CHANNEL
} from "../shared/ipc-contract";
import { createUserSettingsStore } from "./project-settings-store";
import {
  createSettingsPanelHandlers,
  type ResolveProjectRoot,
  type SettingsInvokeEvent
} from "./settings-ipc-handlers";

/** The subset of Electron's `ipcMain` this module needs (so tests and U9 wiring stay thin). */
export interface SettingsIpcMainLike {
  handle(channel: string, listener: (event: SettingsInvokeEvent, ...args: unknown[]) => unknown): void;
  removeHandler(channel: string): void;
}

export interface RegisterSettingsPanelMainOptions {
  readonly ipcMain: SettingsIpcMainLike;
  /** Electron `app.getPath("userData")`, resolved lazily after userData is final. */
  readonly getUserDataPath: () => string;
  /** `documentWorkspaceService.resolveDocumentRoot` (document-workspace.ts:512). */
  readonly resolveProjectRoot: ResolveProjectRoot;
}

/** Registers the four channels; returns a disposer that removes them. */
export function registerSettingsPanelMain(options: RegisterSettingsPanelMainOptions): () => void {
  const handlers = createSettingsPanelHandlers({
    userStore: createUserSettingsStore(options.getUserDataPath()),
    resolveProjectRoot: options.resolveProjectRoot
  });
  options.ipcMain.handle(SETTINGS_PANEL_LOAD_CHANNEL, handlers.load);
  options.ipcMain.handle(SETTINGS_PANEL_UPDATE_CHANNEL, handlers.update);
  options.ipcMain.handle(SETTINGS_PANEL_CREATE_PROJECT_TEMPLATE_CHANNEL, handlers.createProjectTemplate);
  options.ipcMain.handle(SETTINGS_PANEL_MIGRATE_USER_CHANNEL, handlers.migrateUser);
  return () => {
    options.ipcMain.removeHandler(SETTINGS_PANEL_LOAD_CHANNEL);
    options.ipcMain.removeHandler(SETTINGS_PANEL_UPDATE_CHANNEL);
    options.ipcMain.removeHandler(SETTINGS_PANEL_CREATE_PROJECT_TEMPLATE_CHANNEL);
    options.ipcMain.removeHandler(SETTINGS_PANEL_MIGRATE_USER_CHANNEL);
  };
}
