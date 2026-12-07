/**
 * In-memory SettingsPanelPort for tests (U3). It records every call and lets a
 * test script the next results; by default it behaves like a healthy main
 * process with an empty store.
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
import type { SettingPrimitive } from "../shared/settings-schema";
import type { SettingsPanelPort } from "./settings-port";

type Values = Record<string, SettingPrimitive>;

export interface FakeSettingsPort extends SettingsPanelPort {
  readonly calls: {
    readonly load: SettingsPanelLoadRequest[];
    readonly update: SettingsPanelUpdateRequest[];
    readonly migrateUser: SettingsPanelMigrateUserRequest[];
    readonly createProjectTemplate: SettingsPanelCreateProjectTemplateRequest[];
  };
  /** Scripted results; `undefined` means "use the default store behaviour". */
  loadResult?: (request: SettingsPanelLoadRequest) => SettingsPanelLoadResult | Promise<SettingsPanelLoadResult>;
  updateResult?: (request: SettingsPanelUpdateRequest) => SettingsPanelUpdateResult | Promise<SettingsPanelUpdateResult>;
  migrateResult?: () => SettingsPanelMigrateUserOutcome | Promise<SettingsPanelMigrateUserOutcome>;
  templateResult?: () => SettingsPanelCreateProjectTemplateResult | Promise<SettingsPanelCreateProjectTemplateResult>;
  /**
   * Opt-in real-main behaviour: when set, an update / migrateUser carrying a
   * non-null value (or keybinding) it flags is refused with `rejected-machine-path`
   * and the offending ids, writing nothing (as the file store does).
   */
  rejectEntry?: (id: string, value: SettingPrimitive) => boolean;
  userValues: Values;
  userOverrides: Record<string, string>;
  projectValues: Map<string, Values>;
}

function rejectedIds(
  port: FakeSettingsPort,
  values: Readonly<Record<string, SettingPrimitive | null>> | undefined,
  keybindings: Readonly<Record<string, string | null>> | undefined
): string[] {
  if (port.rejectEntry === undefined) return [];
  const ids: string[] = [];
  for (const group of [values, keybindings]) {
    for (const [id, value] of Object.entries(group ?? {})) {
      if (value !== null && port.rejectEntry(id, value)) ids.push(id);
    }
  }
  return ids;
}

function rejectedResult(ids: readonly string[]): { kind: "error"; code: "rejected-machine-path"; message: string; ids: readonly string[] } {
  return { kind: "error", code: "rejected-machine-path", message: "A machine-local absolute path cannot be saved in settings.", ids };
}

export function createFakeSettingsPort(initial: { userValues?: Values; userOverrides?: Record<string, string> } = {}): FakeSettingsPort {
  const port: FakeSettingsPort = {
    calls: { load: [], update: [], migrateUser: [], createProjectTemplate: [] },
    userValues: { ...initial.userValues },
    userOverrides: { ...initial.userOverrides },
    projectValues: new Map(),
    async load(request) {
      port.calls.load.push(request);
      if (port.loadResult !== undefined) return port.loadResult(request);
      return request.scope === "user"
        ? {
          kind: "loaded", scope: "user", status: "ok", values: { ...port.userValues },
          keybindingOverrides: { ...port.userOverrides }, droppedEntries: 0
        }
        : {
          kind: "loaded", scope: "project", status: "ok", values: { ...(port.projectValues.get(request.projectId) ?? {}) },
          keybindingOverrides: {}, droppedEntries: 0
        };
    },
    async update(request) {
      port.calls.update.push(request);
      if (port.updateResult !== undefined) return port.updateResult(request);
      const refused = rejectedIds(port, request.values, request.scope === "user" ? request.keybindings : undefined);
      if (refused.length > 0) return rejectedResult(refused);
      const target = request.scope === "user" ? port.userValues : (port.projectValues.get(request.projectId) ?? {});
      for (const [id, value] of Object.entries(request.values ?? {})) {
        if (value === null) delete target[id];
        else target[id] = value;
      }
      if (request.scope === "project") port.projectValues.set(request.projectId, target);
      if (request.scope === "user") {
        for (const [id, binding] of Object.entries(request.keybindings ?? {})) {
          if (binding === null) delete port.userOverrides[id];
          else port.userOverrides[id] = binding;
        }
      }
      return { kind: "saved", scope: request.scope, values: { ...target }, keybindingOverrides: request.scope === "user" ? { ...port.userOverrides } : {} };
    },
    async migrateUser(request) {
      port.calls.migrateUser.push(request);
      if (port.migrateResult !== undefined) return port.migrateResult();
      const refused = rejectedIds(port, request.values, request.keybindings);
      if (refused.length > 0) return rejectedResult(refused);
      port.userValues = { ...request.values };
      port.userOverrides = { ...request.keybindings };
      return { kind: "migrated", values: { ...port.userValues }, keybindingOverrides: { ...port.userOverrides } };
    },
    async createProjectTemplate(request) {
      port.calls.createProjectTemplate.push(request);
      if (port.templateResult !== undefined) return port.templateResult();
      return { kind: "created", relativePath: ".maginalia/settings.template.json", ids: request.definitions.map((definition) => definition.id) };
    }
  };
  return port;
}

export function loadedUser(
  status: "ok" | "missing" | "recovered" | "unsupported-version",
  values: Values = {},
  extra: { quarantinedAs?: string; unsupportedVersion?: number; keybindingOverrides?: Record<string, string> } = {}
): SettingsPanelLoadResult {
  return {
    kind: "loaded", scope: "user", status, values, keybindingOverrides: extra.keybindingOverrides ?? {}, droppedEntries: 0,
    ...(extra.quarantinedAs === undefined ? {} : { quarantinedAs: extra.quarantinedAs }),
    ...(extra.unsupportedVersion === undefined ? {} : { unsupportedVersion: extra.unsupportedVersion })
  };
}
