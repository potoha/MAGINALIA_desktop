/**
 * IPC contract between the settings-panel renderer and its main-side file
 * stores (SET-07, SET-08). Pure types and channel names; no Node/Electron.
 *
 * The renderer never sees filesystem paths. Project-scope requests carry the
 * opaque `projectId` (ProjectSummary.projectId); main resolves the root.
 */
import type { SettingPrimitive } from "./settings-schema";

export const SETTINGS_PANEL_LOAD_CHANNEL = "maginalia:settings-panel:load";
export const SETTINGS_PANEL_UPDATE_CHANNEL = "maginalia:settings-panel:update";
export const SETTINGS_PANEL_CREATE_PROJECT_TEMPLATE_CHANNEL = "maginalia:settings-panel:create-project-template";

export const SETTINGS_PANEL_MIGRATE_USER_CHANNEL = "maginalia:settings-panel:migrate-user";

/**
 * Channel names and result shapes for the keybind.json file dialogs (U7b, SET-15). The
 * renderer port is `KeybindFilePort` (renderer/keybind-io/keybind-io.ts); main/keybind-file-handlers.ts
 * implements the channels and shared/preload-api.ts exposes them (U9).
 * The renderer never receives a filesystem path, only `{ name, text }` / an outcome.
 *
 * KeybindFile contract for the main handlers:
 * - pick: main `stat`s the chosen file BEFORE reading it and refuses (returns an
 *   error outcome, never the text) a file larger than `KEYBIND_FILE_MAX_CHARS`
 *   (renderer/keybind-io/keybind-file.ts, 256 KiB); the same number is used as the
 *   byte limit at `stat` time. Reading is then bounded by that limit too (a file
 *   that grows between `stat` and read must not be read in full). The renderer
 *   parser checks the length again, but only after the text has crossed IPC, so it
 *   is not the protection.
 * - save: main validates its input as well (suggested name is the fixed base name
 *   `keybind.json`, text is a string within the same limit) and never trusts the
 *   renderer for a path; the path comes only from the save dialog.
 * - `name` returned to the renderer is the base file name only.
 */
export const SETTINGS_PANEL_PICK_KEYBIND_FILE_CHANNEL = "maginalia:settings-panel:pick-keybind-file";
export const SETTINGS_PANEL_SAVE_KEYBIND_FILE_CHANNEL = "maginalia:settings-panel:save-keybind-file";

/** Same values as KEYBIND_FILE_NAME / KEYBIND_FILE_MAX_CHARS in renderer/keybind-io/keybind-file.ts (pinned equal by a test). */
export const SETTINGS_PANEL_KEYBIND_FILE_NAME = "keybind.json";
export const SETTINGS_PANEL_KEYBIND_FILE_MAX_BYTES = 256 * 1024;

export type SettingsPanelPickKeybindFileResult =
  | { readonly kind: "picked"; readonly name: string; readonly text: string }
  | { readonly kind: "cancelled" }
  /** `message` is user-readable (Japanese) and never contains a filesystem path. */
  | { readonly kind: "error"; readonly message: string };

export interface SettingsPanelSaveKeybindFileRequest {
  /** Must be `keybind.json`; the save path comes only from the save dialog. */
  readonly suggestedName: string;
  readonly text: string;
}

export type SettingsPanelSaveKeybindFileResult =
  | { readonly kind: "saved" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "error"; readonly message: string };

export type SettingsPanelLoadRequest =
  | { readonly scope: "user" }
  | { readonly scope: "project"; readonly projectId: string };

/** `null` removes the entry. Ids not mentioned are preserved untouched. */
export type SettingsPanelValueChanges = Readonly<Record<string, SettingPrimitive | null>>;
export type SettingsPanelKeybindingChanges = Readonly<Record<string, string | null>>;

export type SettingsPanelUpdateRequest =
  | {
    readonly scope: "user";
    readonly values?: SettingsPanelValueChanges;
    readonly keybindings?: SettingsPanelKeybindingChanges;
  }
  | { readonly scope: "project"; readonly projectId: string; readonly values: SettingsPanelValueChanges };

/**
 * First-run import of the legacy user settings. Applied only when the user
 * file does not exist and no corrupt-file remnant sits beside it.
 */
export interface SettingsPanelMigrateUserRequest {
  readonly values: Readonly<Record<string, SettingPrimitive>>;
  readonly keybindings?: Readonly<Record<string, string>>;
}

export type SettingsPanelMigrateUserResult =
  | {
    readonly kind: "migrated";
    readonly values: Readonly<Record<string, SettingPrimitive>>;
    readonly keybindingOverrides: Readonly<Record<string, string>>;
  }
  /** Nothing was written; the renderer must not retry or re-import. */
  | { readonly kind: "skipped"; readonly reason: "exists" | "quarantined" };

/** Plain-data subset of a setting definition (no validator function). */
export type SettingsPanelTemplateDefinition =
  | { readonly id: string; readonly scope: "user" | "project"; readonly type: "boolean"; readonly defaultValue: boolean }
  | { readonly id: string; readonly scope: "user" | "project"; readonly type: "number"; readonly defaultValue: number }
  | { readonly id: string; readonly scope: "user" | "project"; readonly type: "string"; readonly defaultValue: string }
  | {
    readonly id: string;
    readonly scope: "user" | "project";
    readonly type: "enum";
    readonly defaultValue: string;
    readonly options: readonly string[];
  };

export interface SettingsPanelCreateProjectTemplateRequest {
  readonly projectId: string;
  readonly definitions: readonly SettingsPanelTemplateDefinition[];
}

/**
 * ok: file read. missing: no file yet (defaults). recovered: the file was
 * corrupt, set aside as `quarantinedAs` (relative name in the same folder),
 * defaults apply. unsupported-version: written by a newer build; defaults
 * apply, the file is left untouched and updates are refused.
 */
export type SettingsPanelLoadStatus = "ok" | "missing" | "recovered" | "unsupported-version";

export interface SettingsPanelLoaded {
  readonly kind: "loaded";
  readonly scope: "user" | "project";
  readonly status: SettingsPanelLoadStatus;
  readonly values: Readonly<Record<string, SettingPrimitive>>;
  /** Empty for project scope. */
  readonly keybindingOverrides: Readonly<Record<string, string>>;
  readonly droppedEntries: number;
  readonly quarantinedAs?: string;
  readonly unsupportedVersion?: number;
}

export interface SettingsPanelSaved {
  readonly kind: "saved";
  readonly scope: "user" | "project";
  readonly values: Readonly<Record<string, SettingPrimitive>>;
  readonly keybindingOverrides: Readonly<Record<string, string>>;
  /** Set when a corrupt file was set aside before this write. */
  readonly quarantinedAs?: string;
}

export type SettingsPanelTemplateResult =
  | { readonly kind: "created"; readonly relativePath: string; readonly ids: readonly string[] }
  /** The template file already exists and was left untouched. */
  | { readonly kind: "exists"; readonly relativePath: string }
  /** No project-scope setting is registered; nothing was written. */
  | { readonly kind: "empty" };

export type SettingsPanelErrorCode =
  | "invalid-request"
  | "project-unavailable"
  | "settings-unavailable"
  | "unsupported-version"
  | "rejected-machine-path";

export interface SettingsPanelError {
  readonly kind: "error";
  readonly code: SettingsPanelErrorCode;
  readonly message: string;
  readonly ids?: readonly string[];
}

export type SettingsPanelLoadResult = SettingsPanelLoaded | SettingsPanelError;
export type SettingsPanelUpdateResult = SettingsPanelSaved | SettingsPanelError;
export type SettingsPanelMigrateUserOutcome = SettingsPanelMigrateUserResult | SettingsPanelError;
export type SettingsPanelCreateProjectTemplateResult = SettingsPanelTemplateResult | SettingsPanelError;
