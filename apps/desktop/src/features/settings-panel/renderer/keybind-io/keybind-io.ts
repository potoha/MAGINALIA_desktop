/**
 * Keybinding file export / import (U7b, SET-15). The logic behind the commands
 * `maginalia.settings.exportKeybindings` / `importKeybindings` and, for the
 * startup hand-over (legacy-keybindings.ts), the shared review-and-apply step.
 *
 * - File dialogs live in main, so this is written against the injected
 *   `KeybindFilePort`. The real IPC and the preload exposure are U9 or later.
 * - Export writes the current overrides only (a chord that differs from the
 *   default, like U3's file mirror). Unbound commands are not written (SET-08);
 *   the notice says how many were left out.
 * - Import: pick -> parse -> difference -> review dialog -> apply only what was
 *   approved. A broken or newer-version file, or one with no usable entry,
 *   changes nothing and the reason is shown.
 * - Only one flow runs at a time (`busy`).
 */
import type { KeybindingPlatform, KeybindingService } from "../../../../renderer/keybinding-service";
import {
  KEYBIND_FILE_NAME,
  MAX_DISPLAY_COMMAND_ID_CHARS,
  parseKeybindFile,
  serializeKeybindFile,
  summarizeIgnored,
  truncateForDisplay,
  type KeybindParsedFile
} from "./keybind-file";
import { applyImportPlan, buildImportPlan, type ImportItemOutcome, type ImportPlan } from "./keybind-plan";
import type { KeybindReviewDialog } from "./keybind-review-dialog";

/** Result of the save dialog in main. `error` is a user-readable reason. */
export type KeybindSaveOutcome = "saved" | "cancelled" | { readonly error: string };

export interface KeybindFilePort {
  /** Opens a file chooser for a keybind file. null when the user cancels. `name` is the base file name only (never a path). */
  pickKeybindFile(): Promise<{ readonly name: string; readonly text: string } | null>;
  /** Opens a save dialog proposing `suggestedName` and writes `text` (UTF-8). */
  saveKeybindFile(suggestedName: string, text: string): Promise<KeybindSaveOutcome>;
}

export interface KeybindIoNotice {
  readonly level: "info" | "warning" | "error";
  readonly message: string;
}

export type KeybindIoKeybindings = Pick<KeybindingService, "listBindings" | "setBinding">;

/**
 * Result of the "was it really saved?" check run after bindings were applied.
 * `reason` is shown to the user (Japanese).
 */
export type KeybindPersistConfirmation = { readonly ok: true } | { readonly ok: false; readonly reason: string };

export interface KeybindIoDeps {
  readonly keybindings: KeybindIoKeybindings;
  readonly filePort: KeybindFilePort;
  readonly reviewDialog: Pick<KeybindReviewDialog, "review">;
  readonly notify: (notice: KeybindIoNotice) => void;
  /**
   * Called after bindings were applied (at least one) and before the result is
   * announced. U9 passes a check that awaits `userSync.flush()` and then looks
   * at `getState().writes` for failed / refused (the same way the U6 commands
   * settle). A failed or throwing check turns the "applied" notice into a
   * warning and sets `persisted: false`. Without it nothing is checked.
   */
  readonly confirmPersisted?: () => Promise<KeybindPersistConfirmation>;
  /** Only for tests; defaults to the platform detected by the keybinding service. */
  readonly platform?: KeybindingPlatform;
}

export type KeybindImportSource = "file" | "legacy";

export type KeybindIoResult =
  | {
    readonly kind: "done";
    readonly applied?: number;
    readonly rejected?: number;
    /** Only with `applied > 0` and a `confirmPersisted` check: whether the check passed. */
    readonly persisted?: boolean;
  }
  | { readonly kind: "cancelled" }
  /** Another export / import / review is in progress. */
  | { readonly kind: "busy" }
  /** The file was refused as a whole (broken, newer version, nothing usable). Nothing was changed. */
  | { readonly kind: "rejected"; readonly message: string }
  | { readonly kind: "failed"; readonly message: string };

export interface KeybindIo {
  exportKeybindings(): Promise<KeybindIoResult>;
  importKeybindings(): Promise<KeybindIoResult>;
  /** The difference between the current bindings and `parsed` (no side effects). */
  buildPlan(parsed: KeybindParsedFile): ImportPlan;
  /** True while an export / import / review is in progress (the legacy prompt must not start then). */
  isBusy(): boolean;
  /** Review (difference screen) and apply the approved items. Used by the legacy hand-over. */
  reviewAndApply(source: KeybindImportSource, parsed: KeybindParsedFile): Promise<KeybindIoResult>;
}

function errorText(error: unknown): string {
  return error instanceof Error && error.message.length > 0 ? error.message : "不明なエラーです。";
}

export function createKeybindIo(deps: KeybindIoDeps): KeybindIo {
  let busy = false;

  async function exclusive(body: () => Promise<KeybindIoResult>): Promise<KeybindIoResult> {
    if (busy) return { kind: "busy" };
    busy = true;
    try {
      return await body();
    } finally {
      busy = false;
    }
  }

  function currentEntries() {
    return deps.keybindings.listBindings({}, true);
  }

  function platformFor(): KeybindingPlatform {
    // The parser needs a platform only for the `Ctrl` / `Cmd` aliases; the service default is detected the same way.
    return deps.platform ?? detectPlatform();
  }

  async function exportKeybindings(): Promise<KeybindIoResult> {
    return exclusive(async () => {
      const overrides: Record<string, string> = {};
      let unbound = 0;
      for (const entry of currentEntries()) {
        if (entry.keybinding === entry.defaultKeybinding) continue;
        if (entry.keybinding === null) unbound += 1;
        else overrides[entry.commandId] = entry.keybinding;
      }
      const count = Object.keys(overrides).length;
      let outcome: KeybindSaveOutcome;
      try {
        outcome = await deps.filePort.saveKeybindFile(KEYBIND_FILE_NAME, serializeKeybindFile(overrides));
      } catch (error: unknown) {
        const message = `ショートカットを書き出せませんでした。${errorText(error)}`;
        deps.notify({ level: "error", message });
        return { kind: "failed", message };
      }
      if (outcome === "cancelled") return { kind: "cancelled" };
      if (outcome !== "saved") {
        const message = `ショートカットを書き出せませんでした。${outcome.error}`;
        deps.notify({ level: "error", message });
        return { kind: "failed", message };
      }
      const skipped = unbound > 0 ? `割り当てを解除しているコマンド ${unbound} 件は書き出されません。` : "";
      deps.notify({
        level: "info",
        message: count === 0
          ? `既定値から変更したショートカットがないため、空の ${KEYBIND_FILE_NAME} を書き出しました。${skipped}`
          : `ショートカット ${count} 件を ${KEYBIND_FILE_NAME} に書き出しました。${skipped}`
      });
      return { kind: "done" };
    });
  }

  function buildPlan(parsed: KeybindParsedFile): ImportPlan {
    return buildImportPlan(parsed, currentEntries());
  }

  async function summarize(outcomes: readonly ImportItemOutcome[]): Promise<KeybindIoResult> {
    const applied = outcomes.filter((outcome) => outcome.outcome === "applied").length;
    const rejected = outcomes.filter((outcome) => outcome.outcome === "rejected");
    // Announce only after the new bindings are known to be saved (R1).
    let persisted: boolean | undefined;
    let persistProblem = "";
    if (applied > 0 && deps.confirmPersisted !== undefined) {
      let confirmation: KeybindPersistConfirmation;
      try {
        confirmation = await deps.confirmPersisted();
      } catch (error: unknown) {
        confirmation = { ok: false, reason: errorText(error) };
      }
      persisted = confirmation.ok;
      if (!confirmation.ok) {
        persistProblem = `ただし、保存を確認できませんでした（${confirmation.reason}）。アプリを再起動すると元に戻る場合があります。`;
      }
    }
    if (rejected.length === 0) {
      deps.notify({
        level: persisted === false ? "warning" : "info",
        message: `ショートカット ${applied} 件を適用しました。${persistProblem}`
      });
    } else {
      const detail = rejected.map((outcome) => `「${outcome.title}」: ${outcome.reason ?? "適用できませんでした。"}`).join(" ");
      deps.notify({
        level: applied === 0 ? "error" : "warning",
        message: `ショートカット ${applied} 件を適用し、${rejected.length} 件は適用できませんでした。${detail}${persistProblem}`
      });
    }
    return { kind: "done", applied, rejected: rejected.length, ...(persisted === undefined ? {} : { persisted }) };
  }

  async function review(source: KeybindImportSource, plan: ImportPlan, label: string): Promise<KeybindIoResult> {
    const approved = await deps.reviewDialog.review({
      title: source === "legacy" ? "以前のショートカットを読み込みますか？" : "ショートカットを読み込みますか？",
      intro: source === "legacy"
        ? `以前の版で変更したショートカットの引き継ぎ内容です（${label}）。`
        : `読み込むファイル: ${label}`,
      plan
    });
    if (approved === null) return { kind: "cancelled" };
    return await summarize(applyImportPlan(deps.keybindings, plan, approved));
  }

  async function reviewAndApply(source: KeybindImportSource, parsed: KeybindParsedFile): Promise<KeybindIoResult> {
    return exclusive(async () => {
      const plan = buildPlan(parsed);
      if (plan.items.length === 0) {
        deps.notify({ level: "info", message: "適用するショートカットの変更はありません。" });
        return { kind: "done", applied: 0, rejected: 0 };
      }
      return review(source, plan, source === "legacy" ? "以前の版の設定" : KEYBIND_FILE_NAME);
    });
  }

  async function importKeybindings(): Promise<KeybindIoResult> {
    return exclusive(async () => {
      let picked: { readonly name: string; readonly text: string } | null;
      try {
        picked = await deps.filePort.pickKeybindFile();
      } catch (error: unknown) {
        const message = `ファイルを開けませんでした。${errorText(error)}`;
        deps.notify({ level: "error", message });
        return { kind: "failed", message };
      }
      if (picked === null) return { kind: "cancelled" };
      const known = new Set(currentEntries().map((entry) => entry.commandId));
      const parsed = parseKeybindFile(picked.text, platformFor(), { isKnownCommand: (commandId) => known.has(commandId) });
      const fileName = truncateForDisplay(picked.name, MAX_DISPLAY_COMMAND_ID_CHARS);
      if (parsed.kind === "invalid") {
        const message = `「${fileName}」を読み込めませんでした。${parsed.message}ショートカットは変更していません。`;
        deps.notify({ level: "error", message });
        return { kind: "rejected", message };
      }
      const plan = buildPlan(parsed);
      if (plan.items.length === 0) {
        const unusable = plan.ignored.length > 0 ? `使えない項目が ${plan.ignored.length} 件ありました（${summarizeIgnored(plan.ignored)}）。` : "";
        const same = plan.unchanged > 0 ? "それ以外は現在の設定と同じです。" : "";
        const detail = plan.ignored.length === 0
          ? (plan.unchanged > 0 ? "すべて現在の設定と同じです。" : "ファイルに項目がありません。")
          : `${unusable}${same}`;
        const message = `「${fileName}」から適用できる変更はありません。${detail}ショートカットは変更していません。`;
        deps.notify({ level: plan.ignored.length > 0 ? "warning" : "info", message });
        return plan.ignored.length > 0 && plan.unchanged === 0 ? { kind: "rejected", message } : { kind: "done", applied: 0, rejected: 0 };
      }
      return review("file", plan, fileName);
    });
  }

  return { exportKeybindings, importKeybindings, buildPlan, reviewAndApply, isBusy: () => busy };
}

function detectPlatform(): KeybindingPlatform {
  const platform = typeof navigator === "undefined" ? "" : navigator.platform;
  if (/mac|iphone|ipad/iu.test(platform)) return "mac";
  if (/linux/iu.test(platform)) return "linux";
  return "windows";
}
