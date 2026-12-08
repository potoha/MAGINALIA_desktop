/**
 * IPC channels of the Project bibliography (0.2.13, #57). Requests carry a projectId and data only, never a path;
 * main resolves the Project root itself. Every channel checks the sender.
 */
import type { BibliographyFile } from "./schema";

export const BIBLIOGRAPHY_LOAD_CHANNEL = "maginalia:bibliography:load";
export const BIBLIOGRAPHY_SAVE_CHANNEL = "maginalia:bibliography:save";

export type BibliographyLoadResult =
  | { readonly kind: "ok"; readonly file: BibliographyFile; readonly notice?: "quarantined" | "dropped" }
  | { readonly kind: "unsupported-version"; readonly version: number }
  | { readonly kind: "no-project" }
  | { readonly kind: "error"; readonly message: string };

export type BibliographySaveResult =
  | { readonly kind: "saved" }
  | { readonly kind: "no-project" }
  | { readonly kind: "error"; readonly message: string };
