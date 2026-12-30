/**
 * "文字とボタンの大きさ" (ふつう／大きめ): the size setting natural follows.
 *
 * - Core owns the value. It is stored in localStorage (`EXO_SCALE_STORAGE_KEY`, read synchronously at startup, like the
 *   active exo) and mirrored to the user settings file by the Settings Registry entry `maginalia.exo.scale`.
 * - Core hands it to exos by writing `data-exo-scale="medium|large"` on <html>. natural reads that attribute
 *   (exo/natural/src/scale.ts); classic has no rule for it, so classic looks the same either way.
 * - Anything missing, unknown or unreadable means "medium". Pure and storage-injected; the wiring lives in main.ts.
 *
 * Design: docs/design/exo-natural.md §4.5 (bridge to Spectrum), §1 P5/P6 (mouse and keyboard reach).
 */
export type ExoScale = "medium" | "large";

export const EXO_SCALE_STORAGE_KEY = "maginalia.exo.scale.v1";
export const EXO_SCALE_SETTING_ID = "maginalia.exo.scale";
export const EXO_SCALE_SETTING_OWNER = "maginalia.exo";
export const EXO_SCALE_SETTING_CATEGORY = "画面";
export const EXO_SCALE_TOGGLE_COMMAND_ID = "natural.scale.toggle";
export const EXO_SCALE_ATTRIBUTE = "data-exo-scale";
export const DEFAULT_EXO_SCALE: ExoScale = "medium";

export interface ExoScaleStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const EXO_SCALE_CHOICES: readonly { readonly id: ExoScale; readonly label: string }[] = Object.freeze([
  { id: "medium", label: "ふつう" },
  { id: "large", label: "大きめ" }
]);

export function isExoScale(value: unknown): value is ExoScale {
  return value === "medium" || value === "large";
}

/** "large" only when the value is exactly "large"; everything else is the normal size. */
export function normalizeExoScale(value: unknown): ExoScale {
  return value === "large" ? "large" : DEFAULT_EXO_SCALE;
}

export function toggleExoScale(current: ExoScale): ExoScale {
  return current === "large" ? "medium" : "large";
}

/** Missing, unknown or throwing storage all read as "medium". */
export function readExoScale(storage: ExoScaleStorage | null | undefined): ExoScale {
  if (storage === null || storage === undefined) return DEFAULT_EXO_SCALE;
  try {
    return normalizeExoScale(storage.getItem(EXO_SCALE_STORAGE_KEY));
  } catch {
    return DEFAULT_EXO_SCALE;
  }
}

/** Returns false when the value could not be stored. Never throws. */
export function writeExoScale(storage: ExoScaleStorage | null | undefined, scale: ExoScale): boolean {
  if (storage === null || storage === undefined || !isExoScale(scale)) return false;
  try {
    storage.setItem(EXO_SCALE_STORAGE_KEY, scale);
    return storage.getItem(EXO_SCALE_STORAGE_KEY) === scale;
  } catch {
    return false;
  }
}

/** Writes the attribute natural reads. Always one of the two valid values. */
export function applyExoScale(doc: Pick<Document, "documentElement">, scale: unknown): ExoScale {
  const value = normalizeExoScale(scale);
  doc.documentElement.setAttribute(EXO_SCALE_ATTRIBUTE, value);
  return value;
}
