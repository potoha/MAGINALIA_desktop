/**
 * Which exo (screen form) the app starts with, and how a person switches it.
 *
 * - The effective value is read synchronously at startup from localStorage (`ACTIVE_EXO_STORAGE_KEY`), because the
 *   screen must be chosen before the user settings file can be read. The Settings Registry entry
 *   `maginalia.exo.active` is backed by the same two functions; the user settings file mirrors it.
 * - Anything missing, unknown or unreadable means "natural", the standard screen. If natural cannot start, the loader falls back by itself.
 * - Everything here is pure and storage-injected. The DOM chooser lives in `exo-switch-dialog.ts`.
 *
 * Design: docs/design/exo-natural.md §3 and §10; docs/design/ui-exo-layers.md §8.
 */
import { isSelectableExoId, type ExoId, type SelectableExoId } from "@maginalia/exo-protocol";

export const ACTIVE_EXO_STORAGE_KEY = "maginalia.exo.active.v1";
/** Stable namespaced id in the Settings Registry (the issue text calls this setting `activeExo`). */
export const ACTIVE_EXO_SETTING_ID = "maginalia.exo.active";
export const ACTIVE_EXO_SETTING_OWNER = "maginalia.exo";
export const ACTIVE_EXO_SETTING_CATEGORY = "画面";
export const EXO_SWITCH_COMMAND_ID = "exo.switch";
export const DEFAULT_ACTIVE_EXO: SelectableExoId = "natural";

/** The few Storage members used here; localStorage satisfies it. */
export interface ActiveExoStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const EXO_CHOICES: readonly { readonly id: SelectableExoId; readonly label: string; readonly summary: string }[] = Object.freeze([
  {
    id: "natural",
    label: "ナチュラル",
    summary: "原稿を中心に置き、必要な道具だけを近くに出す新しい画面です。"
  },
  {
    id: "simple",
    label: "シンプル",
    summary: "文書を選ぶ、書く、仕上がりを見る、提出する。順に進むだけの、道具の少ない画面です。"
  },
  {
    id: "classic",
    label: "クラシック",
    summary: "左右にサイドバーとメニューが並ぶ、これまでの画面です。"
  }
]);

export function exoLabel(id: SelectableExoId): string {
  return EXO_CHOICES.find((choice) => choice.id === id)?.label ?? id;
}

/** Missing, unknown or throwing storage all read as the default. */
export function readActiveExo(storage: ActiveExoStorage | null | undefined, fallback: SelectableExoId = DEFAULT_ACTIVE_EXO): SelectableExoId {
  if (storage === null || storage === undefined) return fallback;
  try {
    const raw = storage.getItem(ACTIVE_EXO_STORAGE_KEY);
    return isSelectableExoId(raw) ? raw : fallback;
  } catch {
    return fallback;
  }
}

/** Returns false when the choice could not be stored. Never throws. */
export function writeActiveExo(storage: ActiveExoStorage | null | undefined, id: SelectableExoId): boolean {
  if (storage === null || storage === undefined || !isSelectableExoId(id)) return false;
  try {
    storage.setItem(ACTIVE_EXO_STORAGE_KEY, id);
    return storage.getItem(ACTIVE_EXO_STORAGE_KEY) === id;
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ switching

export interface ExoSwitchNotice {
  readonly level: "info" | "error";
  readonly message: string;
}

export interface ExoSwitchDeps {
  /** The exo this screen is running now. Choosing it again does nothing. */
  readonly running: ExoId;
  /** True when the choice has already been stored (the settings panel path); a "no" then still applies at next start. */
  readonly alreadyStored?: boolean;
  /** Asks the reload question. true = reload now. */
  readonly confirm: (message: string) => boolean | Promise<boolean>;
  /** Saves every open document. false = something could not be saved, so the screen must NOT be reloaded. */
  readonly flush: () => Promise<boolean>;
  /** Stores the choice (and mirrors it to the settings file). false = could not be stored. */
  readonly persist: (target: SelectableExoId) => boolean | Promise<boolean>;
  readonly reload: () => void;
  readonly notify: (notice: ExoSwitchNotice) => void;
}

export type ExoSwitchOutcome = "noop" | "cancelled" | "flush-failed" | "persist-failed" | "reloading";

export function exoSwitchConfirmMessage(target: SelectableExoId): string {
  return [
    `画面の形を「${exoLabel(target)}」に切り替えます。`,
    "画面を読み直します。書きかけの文章は、先に保存します。",
    "文書の中身や、PDF・Word の仕上がりは変わりません。",
    "",
    "今すぐ読み直しますか？"
  ].join("\n");
}

/**
 * The one switching routine, shared by the `exo.switch` command and the settings panel.
 * Order matters: confirm, then save the text, then store the choice, then reload. A failed save never reloads.
 */
export async function requestExoSwitch(target: SelectableExoId, deps: ExoSwitchDeps): Promise<ExoSwitchOutcome> {
  if (!isSelectableExoId(target) || target === deps.running) return "noop";

  let accepted = false;
  try {
    accepted = (await deps.confirm(exoSwitchConfirmMessage(target))) === true;
  } catch {
    accepted = false;
  }
  if (!accepted) {
    if (deps.alreadyStored === true) {
      deps.notify({ level: "info", message: `「${exoLabel(target)}」は、次に起動したときから使います。` });
    }
    return "cancelled";
  }

  let flushed = false;
  try {
    flushed = (await deps.flush()) === true;
  } catch {
    flushed = false;
  }
  if (!flushed) {
    deps.notify({ level: "error", message: "書きかけの文章を保存できなかったため、画面は切り替えませんでした。保存してから、もう一度お試しください。" });
    return "flush-failed";
  }

  let stored = false;
  try {
    stored = (await deps.persist(target)) === true;
  } catch {
    stored = false;
  }
  if (!stored) {
    deps.notify({ level: "error", message: "画面の形を保存できなかったため、切り替えませんでした。" });
    return "persist-failed";
  }

  deps.reload();
  return "reloading";
}
