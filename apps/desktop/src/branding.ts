/**
 * Single source of truth for product naming. The release version is never
 * hard-coded here: it comes from the application version (package.json via
 * Electron's `app.getVersion()`), injected so tests and the installer-side
 * checks can use this module without Electron.
 */
export const PRODUCT_NAME = "MAGINALIA" as const;
export const RELEASE_CODENAME = "Dancing Goat" as const;
/** Shown inside the app: window titles, splash and first-run screen. ASCII-only on purpose. */
export const PRODUCT_DISPLAY_NAME = "MAGINALIA Dancing Goat" as const;
/**
 * Name Windows sees: `productName` and `nsis.shortcutName` in
 * packaging/electron-builder.json, hence the exe and shortcut names. Kept apart
 * from the codename because changing it renames the exe, which breaks taskbar
 * pins and the optional Desktop shortcut on an upgrade.
 */
export const INSTALLED_PRODUCT_NAME = "MAGINALIA Alpha2 Wild Berry" as const;

export interface VersionSource {
  getVersion(): string;
}

/** The version string shown on branded surfaces, e.g. "0.2.0". */
export function brandVersionString(source: VersionSource): string {
  return source.getVersion().trim();
}

/** Accessible/alt text for the branded art: display name plus version. */
export function brandAccessibleName(version: string): string {
  return `${PRODUCT_DISPLAY_NAME} ${version}`.trim();
}
