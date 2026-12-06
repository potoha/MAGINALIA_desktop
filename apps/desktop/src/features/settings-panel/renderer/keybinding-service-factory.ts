/**
 * The KeybindingService this feature requires (C1).
 *
 * The app's service defaults to `localStorage` (key `maginalia.keybindings.v1`):
 * it applies those overrides in memory at construction and rewrites the key on
 * every change. With the settings panel the user settings file is the only
 * store of overrides (U3 mirror), and the 0.2.0 localStorage data is handed over
 * through the SET-16 question (legacy-keybindings.ts), never silently. So U9
 * must build the service with `storage: null`: nothing is read from or written
 * to any storage, and `setBinding` still succeeds (in-memory only; the
 * persistence is the file mirror's job).
 *
 * Capture the legacy data (`detectLegacyKeybindings(localStorage, ...)`) before
 * this service exists; with `storage: null` the key is no longer touched, so the
 * order is only a safety margin.
 */
import type { CommandRegistry } from "../../../renderer/command-registry";
import { KeybindingService, type KeybindingServiceOptions } from "../../../renderer/keybinding-service";

export function createSettingsPanelKeybindingService(
  commandRegistry: CommandRegistry,
  options: Omit<KeybindingServiceOptions, "storage"> = {}
): KeybindingService {
  return new KeybindingService(commandRegistry, { ...options, storage: null });
}
