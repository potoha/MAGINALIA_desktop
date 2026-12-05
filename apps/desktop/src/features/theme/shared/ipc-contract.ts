/**
 * IPC channels of the theme feature (THM-08, THM-09). Every channel is checked against the trusted sender in
 * main; requests carry data only, never a path, and results never contain one.
 */
import type { ThemesFile } from "./theme-schema";

export const THEME_LOAD_CHANNEL = "maginalia:theme:load";
export const THEME_SAVE_CHANNEL = "maginalia:theme:save";
export const THEME_EXPORT_CHANNEL = "maginalia:theme:export";
export const THEME_IMPORT_CHANNEL = "maginalia:theme:import";

export type ThemeLoadResult =
  /** `notice`: the file was corrupt and set aside (`quarantined`), or some themes in it were unreadable (`dropped`). */
  | { readonly kind: "ok"; readonly file: ThemesFile; readonly notice?: "quarantined" | "dropped" }
  /** Written by a newer build: the renderer must not save over it. */
  | { readonly kind: "unsupported-version"; readonly version: number }
  | { readonly kind: "error"; readonly message: string };

export type ThemeSaveResult =
  | { readonly kind: "saved" }
  | { readonly kind: "error"; readonly message: string };

export interface ThemeExportRequest {
  readonly suggestedName: string;
  readonly text: string;
}

export type ThemeExportResult =
  | { readonly kind: "saved" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "error"; readonly message: string };

export type ThemeImportResult =
  | { readonly kind: "picked"; readonly name: string; readonly text: string }
  | { readonly kind: "cancelled" }
  | { readonly kind: "error"; readonly message: string };
