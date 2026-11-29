import {
  SETTINGS_PANEL_CREATE_PROJECT_TEMPLATE_CHANNEL,
  SETTINGS_PANEL_LOAD_CHANNEL,
  SETTINGS_PANEL_MIGRATE_USER_CHANNEL,
  SETTINGS_PANEL_PICK_KEYBIND_FILE_CHANNEL,
  SETTINGS_PANEL_SAVE_KEYBIND_FILE_CHANNEL,
  SETTINGS_PANEL_UPDATE_CHANNEL
} from "../shared/ipc-contract";
import { createKeybindFileHandlers, type SettingsFileDialogs } from "./keybind-file-handlers";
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

/**
 * Electron's `dialog` and `BrowserWindow`, passed in whole so this module never imports Electron.
 * The parameter types are deliberately loose: Electron's overloads (with and without a parent window)
 * are called with the window the request came from, or without one when there is none.
 */
export interface SettingsElectronHost {
  readonly dialog: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    showOpenDialog(...args: any[]): Promise<{ canceled: boolean; filePaths: string[] }>;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    showSaveDialog(...args: any[]): Promise<{ canceled: boolean; filePath?: string | undefined }>;
  };
  readonly BrowserWindow: {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    fromWebContents(webContents: any): unknown;
  };
}

export interface RegisterSettingsPanelMainOptions {
  readonly ipcMain: SettingsIpcMainLike;
  /** Electron `app.getPath("userData")`, resolved lazily after userData is final. */
  readonly getUserDataPath: () => string;
  /** `documentWorkspaceService.resolveDocumentRoot` (document-workspace.ts:512). */
  readonly resolveProjectRoot: ResolveProjectRoot;
  /**
   * Electron `{ dialog, BrowserWindow }` for the keybind.json file dialogs. Without it only the four
   * settings channels are registered and import / export report an error to the renderer.
   */
  readonly electron?: SettingsElectronHost;
  /**
   * Sender check applied to every channel (the application's `isLiveMainWindowSender`). Fail-closed:
   * when it is not given, every request is answered with INVALID_REQUEST and nothing is read or written.
   */
  readonly isTrustedSender?: (sender: object) => boolean;
}

const UNTRUSTED_SETTINGS = { kind: "error", code: "invalid-request", message: "The settings request was not valid." } as const;
const UNTRUSTED_KEYBIND_FILE = { kind: "error", message: "ショートカットのファイル操作の要求が正しくありません。" } as const;

function guarded<Handler extends (event: SettingsInvokeEvent, ...args: unknown[]) => unknown>(
  isTrusted: ((sender: object) => boolean) | undefined,
  handler: Handler,
  refusal: unknown
): (event: SettingsInvokeEvent, ...args: unknown[]) => unknown {
  return (event, ...args) => {
    let trusted = false;
    try {
      trusted = isTrusted?.(event.sender) === true;
    } catch {
      trusted = false;
    }
    return trusted ? handler(event, ...args) : refusal;
  };
}

function createDialogs(host: SettingsElectronHost): SettingsFileDialogs {
  return {
    showOpen: (event, options) => {
      const owner = host.BrowserWindow.fromWebContents(event.sender);
      return owner === null || owner === undefined ? host.dialog.showOpenDialog(options) : host.dialog.showOpenDialog(owner, options);
    },
    showSave: (event, options) => {
      const owner = host.BrowserWindow.fromWebContents(event.sender);
      return owner === null || owner === undefined ? host.dialog.showSaveDialog(options) : host.dialog.showSaveDialog(owner, options);
    }
  };
}

/** Registers the settings channels (and the keybind.json dialogs when Electron is given); returns a disposer that removes them. */
export function registerSettingsPanelMain(options: RegisterSettingsPanelMainOptions): () => void {
  const handlers = createSettingsPanelHandlers({
    userStore: createUserSettingsStore(options.getUserDataPath()),
    resolveProjectRoot: options.resolveProjectRoot
  });
  const channels: string[] = [
    SETTINGS_PANEL_LOAD_CHANNEL,
    SETTINGS_PANEL_UPDATE_CHANNEL,
    SETTINGS_PANEL_CREATE_PROJECT_TEMPLATE_CHANNEL,
    SETTINGS_PANEL_MIGRATE_USER_CHANNEL
  ];
  const trusted = options.isTrustedSender;
  options.ipcMain.handle(SETTINGS_PANEL_LOAD_CHANNEL, guarded(trusted, handlers.load, UNTRUSTED_SETTINGS));
  options.ipcMain.handle(SETTINGS_PANEL_UPDATE_CHANNEL, guarded(trusted, handlers.update, UNTRUSTED_SETTINGS));
  options.ipcMain.handle(SETTINGS_PANEL_CREATE_PROJECT_TEMPLATE_CHANNEL, guarded(trusted, handlers.createProjectTemplate, UNTRUSTED_SETTINGS));
  options.ipcMain.handle(SETTINGS_PANEL_MIGRATE_USER_CHANNEL, guarded(trusted, handlers.migrateUser, UNTRUSTED_SETTINGS));
  if (options.electron !== undefined) {
    const keybindFiles = createKeybindFileHandlers(createDialogs(options.electron));
    options.ipcMain.handle(SETTINGS_PANEL_PICK_KEYBIND_FILE_CHANNEL, guarded(trusted, keybindFiles.pick, UNTRUSTED_KEYBIND_FILE));
    options.ipcMain.handle(SETTINGS_PANEL_SAVE_KEYBIND_FILE_CHANNEL, guarded(trusted, keybindFiles.save, UNTRUSTED_KEYBIND_FILE));
    channels.push(SETTINGS_PANEL_PICK_KEYBIND_FILE_CHANNEL, SETTINGS_PANEL_SAVE_KEYBIND_FILE_CHANNEL);
  }
  return () => {
    for (const channel of channels) options.ipcMain.removeHandler(channel);
  };
}
