/**
 * Startup loader: decides which screen to start and falls back safely.
 *
 * - classic selected, no rescue key: nothing to do (the classic screen is main.ts itself).
 * - rescue key: rescue, reason "key".
 * - natural, simple: its protocol range must accept core's version, else rescue with reason "version".
 * - an exo whose `activate` throws or rejects is taken down and rescue starts with reason "failed".
 * - if rescue fails too, the classic shell is shown again and the error is reported.
 *
 * Pure and dependency-injected (no DOM access): main.ts supplies the real root, shell toggles and modules.
 * Design: docs/design/ui-exo-layers.md §8 (safety: rescue).
 */
import {
  EXO_PROTOCOL_VERSION,
  isExoProtocolCompatible,
  type ExoDeactivate,
  type ExoId,
  type ExoModule,
  type ExoProtocol,
  type SelectableExoId
} from "@maginalia/exo-protocol";

export type RescueStartReason = "key" | "version" | "failed";

/** The exos started here; classic is main.ts itself. */
type LoadedExoId = Exclude<ExoId, "classic">;

/** Protocol range each shipped exo accepts. */
export const EXO_PROTOCOL_RANGES: Readonly<Record<LoadedExoId, string>> = Object.freeze({
  natural: "^1.5",
  simple: "^1.4",
  rescue: "^1.0"
});

export interface ExoLoaderDeps {
  readonly selected: SelectableExoId;
  readonly rescueKeyPressed: boolean;
  readonly protocolVersion?: string;
  readonly ranges?: Readonly<Record<LoadedExoId, string>>;
  readonly modules: Readonly<Record<LoadedExoId, ExoModule>>;
  /** Builds a protocol host whose `exoId` (and so its storage namespace) is the given exo. */
  readonly createExo: (exoId: ExoId) => ExoProtocol;
  /** A fresh root element, already attached to the document. */
  readonly createRoot: () => HTMLElement;
  readonly hideClassicShell: () => void;
  readonly showClassicShell: () => void;
  readonly report: (message: string) => void;
}

export interface StartedExo {
  /** The exo actually showing: "classic" when no other exo is. */
  readonly running: ExoId;
  /** Takes the started exo down and shows the classic shell again. */
  readonly stop: () => void;
}

const CLASSIC: StartedExo = Object.freeze({ running: "classic", stop: () => undefined });

function describe(error: unknown): string {
  return error instanceof Error && error.message.length > 0 ? error.message : "原因は不明です。";
}

export async function startExo(deps: ExoLoaderDeps): Promise<StartedExo> {
  const version = deps.protocolVersion ?? EXO_PROTOCOL_VERSION;
  const ranges = deps.ranges ?? EXO_PROTOCOL_RANGES;

  const activateExo = async (exoId: LoadedExoId, reason?: RescueStartReason): Promise<StartedExo> => {
    deps.hideClassicShell();
    const root = deps.createRoot();
    if (reason !== undefined) root.dataset.exoRescueReason = reason;
    let deactivate: ExoDeactivate | undefined;
    try {
      const result = await deps.modules[exoId].activate(deps.createExo(exoId), root);
      if (typeof result === "function") deactivate = result;
    } catch (error: unknown) {
      try { deactivate?.(); } catch { /* best effort */ }
      root.remove();
      throw error;
    }
    return {
      running: exoId,
      stop: () => {
        try { deactivate?.(); } catch { /* best effort */ }
        root.remove();
        deps.showClassicShell();
      }
    };
  };

  const startRescue = async (reason: RescueStartReason): Promise<StartedExo> => {
    if (!isExoProtocolCompatible(ranges.rescue, version)) {
      deps.showClassicShell();
      deps.report("非常用の画面がこのアプリの版と合わないため、これまでの画面で開きました。");
      return CLASSIC;
    }
    try {
      return await activateExo("rescue", reason);
    } catch (error: unknown) {
      deps.showClassicShell();
      deps.report(`非常用の画面も起動できなかったため、これまでの画面で開きました。（${describe(error)}）`);
      return CLASSIC;
    }
  };

  if (deps.rescueKeyPressed) return startRescue("key");
  if (deps.selected === "classic") return CLASSIC;
  if (!isExoProtocolCompatible(ranges[deps.selected], version)) return startRescue("version");
  try {
    return await activateExo(deps.selected);
  } catch (error: unknown) {
    deps.report(`選んだ画面の形を起動できなかったため、非常用の画面で開きます。（${describe(error)}）`);
    return startRescue("failed");
  }
}
