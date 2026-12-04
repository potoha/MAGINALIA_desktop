/**
 * Hand-over of keybinding overrides saved by 0.2.0 (U7b, SET-16).
 *
 * 0.2.0's KeybindingService kept its overrides in localStorage under
 * `maginalia.keybindings.v1` as `{ "version": 1, "overrides": { id: "Mod+X" | null } }`
 * (keybinding-service.ts, STORAGE_KEY / PersistedKeybindingsV1). This reads the
 * same key and format, with the same normalization as keybind.json. `null`
 * (an unbound command) is counted and not carried over (SET-08 decision).
 *
 * Flow (`runLegacyKeybindingPrompt`, called once after hydrate):
 *   decided before (marker) -> nothing
 *   no legacy overrides      -> nothing, no marker
 *   nothing differs from now -> marker "no-differences", no question
 *   otherwise                -> ask 「読み込む」/「読み込まない」
 *     読み込む  -> the same review as SET-15, then (only when the new bindings
 *                  are confirmed saved) marker "loaded"
 *     読み込まない (the explicit button only) -> marker "declined"; never asked again
 *     Esc / dialog disposed / difference screen cancelled / nothing applied /
 *     not confirmed saved -> no marker ("deferred"); asked again next start
 *
 * Decision storage: one small marker in the same storage as the legacy data
 * (`maginalia.settings.legacyKeybindingsPrompt.v1`). It is not a settings
 * source: no value is read from it except "has this been decided". If the
 * storage is cleared, the legacy data is gone with it.
 *
 * IMPORTANT for U9: the legacy data must be captured BEFORE the app's
 * KeybindingService is constructed with the default (localStorage) storage and
 * before hydrate. That service applies those overrides in memory at
 * construction and rewrites the same key on every change, which would both
 * apply them automatically (U3's first migration would copy them into the
 * file) and destroy the evidence. See the U7b report.
 */
import { type KeybindingPlatform, type KeybindingStorage } from "../../../../renderer/keybinding-service";
import type { ConfirmDialog } from "../commands/confirm-dialog";
import { readOverrideEntries, type KeybindParsedFile, type KeybindReadOptions } from "./keybind-file";
import type { KeybindIo, KeybindIoNotice } from "./keybind-io";
import type { KeybindReviewDialog } from "./keybind-review-dialog";

export const LEGACY_KEYBINDINGS_STORAGE_KEY = "maginalia.keybindings.v1";
export const LEGACY_PROMPT_MARKER_KEY = "maginalia.settings.legacyKeybindingsPrompt.v1";

export type LegacyKeybindingDetection =
  | { readonly kind: "none" }
  /** The key exists but is unreadable or not the 0.2.0 format; the app ignored it too. */
  | { readonly kind: "unreadable" }
  | ({ readonly kind: "found" } & KeybindParsedFile);

export type LegacyDecision = "loaded" | "declined" | "no-differences";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Reads the 0.2.0 keybinding overrides without changing anything. Never throws. */
export function detectLegacyKeybindings(
  storage: Pick<KeybindingStorage, "getItem"> | null | undefined,
  platform: KeybindingPlatform,
  /** Pass `isKnownCommand` when the command registry is already populated, so unknown commands cannot take a chord from a known one. */
  options: Pick<KeybindReadOptions, "isKnownCommand"> = {}
): LegacyKeybindingDetection {
  if (storage === null || storage === undefined) return { kind: "none" };
  let raw: string | null;
  try {
    raw = storage.getItem(LEGACY_KEYBINDINGS_STORAGE_KEY);
  } catch {
    return { kind: "unreadable" };
  }
  if (raw === null) return { kind: "none" };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { kind: "unreadable" };
  }
  if (!isRecord(parsed) || parsed.version !== 1 || !isRecord(parsed.overrides)) return { kind: "unreadable" };
  const read = readOverrideEntries(parsed.overrides, platform, { ...options, allowNull: true });
  if (read.entries.length === 0 && read.unbound === 0 && read.ignored.length === 0) return { kind: "none" };
  return { kind: "found", ...read };
}

export interface LegacyPromptDeps {
  /** Captured by `detectLegacyKeybindings` before the keybinding service existed (see the header). */
  readonly detection: LegacyKeybindingDetection;
  /** Holds the decision marker. Normally `localStorage`. */
  readonly markerStorage: KeybindingStorage | null;
  /**
   * Build it with `confirmPersisted` (see KeybindIoDeps): the "loaded" marker is
   * written only when the result says `persisted !== false`.
   */
  readonly keybindIo: Pick<KeybindIo, "buildPlan" | "reviewAndApply" | "isBusy">;
  /** The import review dialog (the one passed to createKeybindIo). */
  readonly reviewDialog: Pick<KeybindReviewDialog, "isOpen">;
  readonly confirmDialog: Pick<ConfirmDialog, "confirm" | "isOpen">;
  readonly notify: (notice: KeybindIoNotice) => void;
}

export type LegacyPromptResult =
  | { readonly kind: "already-decided" }
  | { readonly kind: "none" }
  /** Legacy data exists but is the same as the current bindings: no question, recorded. */
  | { readonly kind: "no-differences"; readonly markerSaved: boolean }
  /**
   * Not decided now; no marker is written and it is asked again next start.
   * - dialog-open / busy: another dialog, export / import or review is in progress.
   * - marker-unavailable: nowhere to remember the answer.
   * - dismissed: the question was closed with Esc or disposed (not "読み込まない").
   * - review-cancelled: the difference screen was cancelled.
   * - nothing-applied: the review ended with 0 bindings applied.
   * - not-persisted: bindings were applied but could not be confirmed saved.
   */
  | {
    readonly kind: "deferred";
    readonly reason: "dialog-open" | "busy" | "marker-unavailable" | "dismissed" | "review-cancelled" | "nothing-applied" | "not-persisted";
  }
  | { readonly kind: "declined"; readonly markerSaved: boolean }
  | { readonly kind: "loaded"; readonly applied: number; readonly rejected: number; readonly markerSaved: boolean };

export const LEGACY_PROMPT_TITLE = "以前のショートカットを読み込みますか？";
export const LEGACY_PROMPT_LOAD_LABEL = "読み込む";
export const LEGACY_PROMPT_SKIP_LABEL = "読み込まない";

function hasMarker(storage: KeybindingStorage): boolean {
  try {
    return storage.getItem(LEGACY_PROMPT_MARKER_KEY) !== null;
  } catch {
    return false;
  }
}

function writeMarker(storage: KeybindingStorage, decision: LegacyDecision): boolean {
  try {
    storage.setItem(LEGACY_PROMPT_MARKER_KEY, JSON.stringify({ version: 1, decision }));
    return true;
  } catch {
    return false;
  }
}

/**
 * Asks, once, whether to carry over the 0.2.0 shortcut changes. Call it once
 * after `userSync.hydrate()` has resolved and the commands are registered.
 * Never applies anything without the question and the review (SET-16).
 */
export async function runLegacyKeybindingPrompt(deps: LegacyPromptDeps): Promise<LegacyPromptResult> {
  const { detection, markerStorage } = deps;
  if (detection.kind !== "found") return { kind: "none" };
  // Without a place to remember the answer the question could repeat at every start.
  if (markerStorage === null) return { kind: "deferred", reason: "marker-unavailable" };
  if (hasMarker(markerStorage)) return { kind: "already-decided" };

  const mark = (decision: LegacyDecision): boolean => {
    const saved = writeMarker(markerStorage, decision);
    if (!saved) deps.notify({ level: "warning", message: "選択を保存できませんでした。次回の起動でもう一度尋ねる場合があります。" });
    return saved;
  };

  const defer = (reason: "dialog-open" | "busy" | "dismissed" | "review-cancelled" | "nothing-applied", say: boolean): LegacyPromptResult => {
    if (say) deps.notify({ level: "info", message: "ほかの操作が進行中のため、以前のショートカットを読み込むかの確認は次回の起動に延期しました。" });
    return { kind: "deferred", reason };
  };

  const plan = deps.keybindIo.buildPlan(detection);
  if (plan.items.length === 0) {
    return { kind: "no-differences", markerSaved: mark("no-differences") };
  }
  // `confirm` answers "dismissed" without showing anything while another dialog is open; that is not a decision.
  if (deps.confirmDialog.isOpen()) return defer("dialog-open", true);
  if (deps.keybindIo.isBusy() || deps.reviewDialog.isOpen()) return defer("busy", true);

  const unboundNote = detection.unbound > 0
    ? `割り当てを解除していたコマンド ${detection.unbound} 件は引き継がれません。`
    : "";
  const answer = await deps.confirmDialog.confirm({
    title: LEGACY_PROMPT_TITLE,
    message: `以前の版で変更したショートカットが ${plan.items.length} 件見つかりました。新しい設定に読み込みますか？「読み込む」を選ぶと、変更内容を確認してから適用します。「読み込まない」を選ぶと既定のショートカットのままになり、今後は尋ねません。${unboundNote}`,
    confirmLabel: LEGACY_PROMPT_LOAD_LABEL,
    cancelLabel: LEGACY_PROMPT_SKIP_LABEL
  });
  // Only the explicit button is "never ask again"; Esc / dispose is not a decision.
  if (answer === "cancelled") return { kind: "declined", markerSaved: mark("declined") };
  if (answer !== "confirmed") return defer("dismissed", false);

  const outcome = await deps.keybindIo.reviewAndApply("legacy", detection);
  if (outcome.kind === "busy") return defer("busy", true);
  if (outcome.kind === "cancelled") return defer("review-cancelled", false);
  const applied = outcome.kind === "done" ? outcome.applied ?? 0 : 0;
  const rejected = outcome.kind === "done" ? outcome.rejected ?? 0 : 0;
  if (applied === 0) return defer("nothing-applied", false);
  if (outcome.kind === "done" && outcome.persisted === false) {
    // keybind-io already showed the apply notice (a warning); add what it means for the question.
    deps.notify({ level: "warning", message: "保存を確認できなかったため、次回の起動でもう一度、以前のショートカットを読み込むか尋ねます。" });
    return { kind: "deferred", reason: "not-persisted" };
  }
  return { kind: "loaded", applied, rejected, markerSaved: mark("loaded") };
}
