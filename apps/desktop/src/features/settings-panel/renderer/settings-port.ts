/**
 * Renderer-side port to the settings-panel main process (U3).
 *
 * The renderer code in this folder is written against this interface only.
 * U9 supplies the real implementation (preload bridge over the four IPC
 * channels in ../shared/ipc-contract.ts); tests supply an in-memory fake.
 * A port call may reject (transport failure); the sync code treats that like
 * a `kind: "error"` result.
 */
import type {
  SettingsPanelCreateProjectTemplateRequest,
  SettingsPanelCreateProjectTemplateResult,
  SettingsPanelLoadRequest,
  SettingsPanelLoadResult,
  SettingsPanelMigrateUserOutcome,
  SettingsPanelMigrateUserRequest,
  SettingsPanelUpdateRequest,
  SettingsPanelUpdateResult
} from "../shared/ipc-contract";

export interface SettingsPanelPort {
  load(request: SettingsPanelLoadRequest): Promise<SettingsPanelLoadResult>;
  update(request: SettingsPanelUpdateRequest): Promise<SettingsPanelUpdateResult>;
  createProjectTemplate(request: SettingsPanelCreateProjectTemplateRequest): Promise<SettingsPanelCreateProjectTemplateResult>;
  migrateUser(request: SettingsPanelMigrateUserRequest): Promise<SettingsPanelMigrateUserOutcome>;
}
