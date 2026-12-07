import type { PrivateShelfChangeIpcResult } from "../private-shelf-status";
import type { CommandRegistry } from "./command-registry";

export const CHANGE_PRIVATE_SHELF_COMMAND_ID = "maginalia.shelf.changePrivateShelf";

export interface PrivateShelfCommandDependencies {
  /** `window.maginalia.changePrivateShelf`; absent outside the Desktop preload. */
  readonly changePrivateShelf: (() => Promise<PrivateShelfChangeIpcResult>) | undefined;
  /** Short feedback for the Shelf area (the native dialogs already explain the details). */
  readonly report: (feedback: { readonly kind: "success" | "error"; readonly message: string }) => void;
  /** Clears the previous feedback first so an identical repeated message is announced again. */
  readonly clearReport: () => void;
}

/**
 * "Change the Private Shelf" is a public user action: the Command Palette and
 * any other surface dispatch this ID. The folder picker, validation,
 * confirmation and registry write all run in the main process; the renderer
 * supplies no path and reloads its Shelf view on the main process's
 * `onPrivateShelfChanged` event, not here.
 */
export function registerPrivateShelfCommands(registry: CommandRegistry, dependencies: PrivateShelfCommandDependencies): void {
  registry.register({
    id: CHANGE_PRIVATE_SHELF_COMMAND_ID,
    title: "Shelf の登録先を変更…",
    description: "Confirm and change the Private Shelf that approved quotations are written to.",
    category: "Shelf",
    keywords: ["shelf", "private", "registry", "change", "reviewer", "登録先", "変更", "確認"]
  }, async () => {
    const change = dependencies.changePrivateShelf;
    if (typeof change !== "function") throw new Error("この環境では Shelf の登録先を変更できません。");
    const result = await change();
    dependencies.clearReport();
    if (result.kind === "error") {
      dependencies.report({ kind: "error", message: "Shelf の登録先を変更できませんでした。" });
      return;
    }
    if (result.outcome === "changed") dependencies.report({ kind: "success", message: "Shelf の登録先を変更しました。" });
    else if (result.outcome === "busy") dependencies.report({ kind: "error", message: "Shelf の登録先の変更はすでに実行中です。" });
    else if (result.outcome === "failed" || result.outcome === "unavailable") {
      dependencies.report({ kind: "error", message: "Shelf の登録先を変更できませんでした。" });
    }
  });
}
