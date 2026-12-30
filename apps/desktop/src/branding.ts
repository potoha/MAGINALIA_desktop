/**
 * Single source of truth for product naming. The release version is never
 * hard-coded here: it comes from the application version (package.json via
 * Electron's `app.getVersion()`), injected so tests and the installer-side
 * checks can use this module without Electron.
 */
/**
 * Also the name Windows sees: `productName` and `nsis.shortcutName` in
 * packaging/electron-builder.json, hence the exe and shortcut names. It has no
 * codename, so a new release never renames the exe (that breaks taskbar pins).
 */
export const PRODUCT_NAME = "MAGINALIA" as const;
export const RELEASE_CODENAME = "Alpha 3 dancing goat" as const;
/** Shown inside the app: window titles, splash and first-run screen. ASCII-only on purpose. */
export const PRODUCT_DISPLAY_NAME = "MAGINALIA Alpha 3 dancing goat" as const;

export interface VersionSource {
  getVersion(): string;
}

/** The version string shown on branded surfaces, e.g. "v0.3.0". */
export function brandVersionString(source: VersionSource): string {
  return `v${source.getVersion().trim()}`;
}

/** Accessible/alt text for the branded art: display name plus version. */
export function brandAccessibleName(version: string): string {
  return `${PRODUCT_DISPLAY_NAME} ${version}`.trim();
}
