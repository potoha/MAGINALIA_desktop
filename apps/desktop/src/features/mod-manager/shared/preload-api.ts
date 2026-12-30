/** Preload exposure: `window.maginalia.modManager`. Forwards only the contract's fields. */
import {
  MOD_MANAGER_INSTALL_CHANNEL,
  MOD_MANAGER_LIST_CHANNEL,
  MOD_MANAGER_REMOVE_CHANNEL,
  MOD_MANAGER_RUN_TRANSFORMS_CHANNEL,
  MOD_MANAGER_SET_ENABLED_CHANNEL,
  type ModInstallSource,
  type ModManagerActionResult,
  type ModManagerListResult,
  type ModTransformsResult
} from "./ipc-contract";
import type { ModTransformStage } from "./mod-contract";

export interface ModManagerPreloadApi {
  list(): Promise<ModManagerListResult>;
  setEnabled(modId: string, enabled: boolean): Promise<ModManagerActionResult>;
  /** Opens the folder or ZIP chooser and the confirmation in main. */
  install(source: ModInstallSource): Promise<ModManagerActionResult>;
  /** Asks for confirmation in main, then moves the MOD folder to the trash. */
  remove(modId: string): Promise<ModManagerActionResult>;
  runTransforms(stage: ModTransformStage, input: unknown): Promise<ModTransformsResult>;
}

export type ModManagerInvoke = (channel: string, ...args: readonly unknown[]) => Promise<unknown>;

export function createModManagerPreloadApi(invoke: ModManagerInvoke): ModManagerPreloadApi {
  return {
    list: () => invoke(MOD_MANAGER_LIST_CHANNEL) as Promise<ModManagerListResult>,
    setEnabled: (modId, enabled) => invoke(MOD_MANAGER_SET_ENABLED_CHANNEL, { modId, enabled }) as Promise<ModManagerActionResult>,
    install: (source) => invoke(MOD_MANAGER_INSTALL_CHANNEL, { source }) as Promise<ModManagerActionResult>,
    remove: (modId) => invoke(MOD_MANAGER_REMOVE_CHANNEL, { modId }) as Promise<ModManagerActionResult>,
    runTransforms: (stage, input) => invoke(MOD_MANAGER_RUN_TRANSFORMS_CHANNEL, { stage, input }) as Promise<ModTransformsResult>
  };
}
