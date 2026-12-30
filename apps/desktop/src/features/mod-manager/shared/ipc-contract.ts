/** IPC contract of the MOD manager (0.2.17). Pure data. The renderer never sends or receives a file path. */
import type { ModStatus } from "../../../mod-host";
import type { ModTransformStage } from "./mod-contract";

export const MOD_MANAGER_LIST_CHANNEL = "maginalia:mod-manager:list";
export const MOD_MANAGER_SET_ENABLED_CHANNEL = "maginalia:mod-manager:set-enabled";
export const MOD_MANAGER_INSTALL_CHANNEL = "maginalia:mod-manager:install";
export const MOD_MANAGER_REMOVE_CHANNEL = "maginalia:mod-manager:remove";
export const MOD_MANAGER_RUN_TRANSFORMS_CHANNEL = "maginalia:mod-manager:run-transforms";

export type ModInstallSource = "folder" | "zip";

export interface ModManagerList {
  readonly kind: "ok";
  readonly mods: readonly ModStatus[];
  /** Host-level problem (for example an unreadable Mods folder). */
  readonly error?: string;
}

export type ModManagerActionResult =
  | { readonly kind: "done"; readonly message: string; readonly mods: readonly ModStatus[] }
  | { readonly kind: "cancelled" }
  | { readonly kind: "error"; readonly message: string };

export type ModManagerListResult = ModManagerList | { readonly kind: "error"; readonly message: string };

export interface ModTransformsRequest {
  readonly stage: ModTransformStage;
  readonly input: unknown;
}

export type ModTransformsResult =
  | {
    readonly kind: "ok";
    readonly output: unknown;
    readonly applied: readonly string[];
    readonly failures: readonly { readonly modId: string; readonly message: string }[];
  }
  | { readonly kind: "error"; readonly message: string };
