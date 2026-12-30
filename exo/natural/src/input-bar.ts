/** The palette command's id in core; natural only uses it to look up the shortcut text shown beside the input bar. */
export const PALETTE_COMMAND_ID = "maginalia.workbench.showCommandPalette";
export const FALLBACK_PALETTE_SHORTCUT = "Ctrl+K";

export const INPUT_BAR_LABEL = "コマンドを検索…";
export const INPUT_BAR_ARIA_LABEL = "コマンドパレットを開く";

/** Shortcut text for the input bar: the effective binding if there is one, otherwise the documented default. */
export function paletteShortcutText(shortcut: string | null | undefined): string {
  const trimmed = shortcut?.trim();
  return trimmed !== undefined && trimmed.length > 0 ? trimmed : FALLBACK_PALETTE_SHORTCUT;
}
