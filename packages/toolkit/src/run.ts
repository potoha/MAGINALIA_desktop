/** Runs a command for a button or menu, and says so when it did not work (as core's own buttons do). */
import type { ExoCommandArgs, ExoProtocol } from "@maginalia/exo-protocol";

/** Resolves to true when the command ran. */
export type Run = (command: string, args?: ExoCommandArgs) => Promise<boolean>;

export function createRunner(exo: ExoProtocol, report: (message: string) => void): Run {
  return async (command, args) => {
    const result = await exo.commands.execute(command, args);
    if (result.kind === "failed") {
      report(`Command failed: ${result.error.message}`);
      return false;
    }
    if (result.kind === "disabled") {
      const title = exo.commands.list({ includeDisabled: true, includeInternal: true }).find((entry) => entry.id === command)?.title ?? command;
      report(`「${title}」は今は使えません`);
      return false;
    }
    if (result.kind === "missing") {
      report(`この操作は見つかりません（${command}）`);
      return false;
    }
    report("");
    return true;
  };
}

/** Registered commands that cannot run now. An id that is not registered at all is not in the set. */
export function disabledCommands(exo: ExoProtocol): ReadonlySet<string> {
  const enabled = new Set(exo.commands.list({ includeInternal: true }).map((entry) => entry.id));
  return new Set(exo.commands.list({ includeDisabled: true, includeInternal: true }).map((entry) => entry.id).filter((id) => !enabled.has(id)));
}
