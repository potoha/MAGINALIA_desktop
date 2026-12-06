import {
  buildProjectSettingsTemplate
} from "../shared/project-settings-template";
import type {
  SettingsPanelCreateProjectTemplateRequest,
  SettingsPanelCreateProjectTemplateResult,
  SettingsPanelError,
  SettingsPanelErrorCode,
  SettingsPanelLoadRequest,
  SettingsPanelMigrateUserOutcome,
  SettingsPanelLoadResult,
  SettingsPanelTemplateDefinition,
  SettingsPanelUpdateRequest,
  SettingsPanelUpdateResult,
  SettingsPanelValueChanges
} from "../shared/ipc-contract";
import {
  withProjectValues,
  USER_SETTINGS_VERSION,
  withUserValues,
  type ProjectSettingsFile,
  type SettingPrimitive,
  type UserSettingsFile
} from "../shared/settings-schema";
import { createProjectSettingsStore, writeProjectSettingsTemplate } from "./project-settings-store";
import type { SettingsFileStore } from "./settings-file-store";

export interface SettingsInvokeEvent {
  readonly sender: object;
}

/**
 * Structural match for `DocumentWorkspaceService.resolveDocumentRoot`
 * (document-workspace.ts), which the existing Project adapters already use to
 * turn (owner, opaque projectId) into a canonical root. Wired in U9.
 */
export type ResolveProjectRoot = (
  owner: object,
  projectId: string
) => Promise<{ readonly kind: "resolved"; readonly canonicalRoot: string } | { readonly kind: string }>;

export interface SettingsPanelHandlerDependencies {
  readonly userStore: SettingsFileStore<UserSettingsFile>;
  readonly resolveProjectRoot: ResolveProjectRoot;
  /** Test seam; defaults to the real per-root project store. */
  readonly createProjectStore?: (projectRoot: string) => SettingsFileStore<ProjectSettingsFile>;
  readonly writeTemplate?: (projectRoot: string, text: string) => Promise<"created" | "exists">;
}

export interface SettingsPanelHandlers {
  readonly load: (event: SettingsInvokeEvent, ...args: readonly unknown[]) => Promise<SettingsPanelLoadResult>;
  readonly update: (event: SettingsInvokeEvent, ...args: readonly unknown[]) => Promise<SettingsPanelUpdateResult>;
  readonly migrateUser: (event: SettingsInvokeEvent, ...args: readonly unknown[]) => Promise<SettingsPanelMigrateUserOutcome>;
  readonly createProjectTemplate: (
    event: SettingsInvokeEvent,
    ...args: readonly unknown[]
  ) => Promise<SettingsPanelCreateProjectTemplateResult>;
}

const PROJECT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const MAX_ENTRIES = 500;
const MAX_STRING = 4096;

function failure(code: SettingsPanelErrorCode, message: string, ids?: readonly string[]): SettingsPanelError {
  return ids === undefined ? { kind: "error", code, message } : { kind: "error", code, message, ids };
}

const INVALID_REQUEST = failure("invalid-request", "The settings request was not valid.");
const PROJECT_UNAVAILABLE = failure("project-unavailable", "The project is not available for settings.");
const SETTINGS_UNAVAILABLE = failure("settings-unavailable", "The settings file could not be read or written.");

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function hasOnlyKeys(value: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(value).every((key) => allowed.includes(key));
}

function isPrimitive(value: unknown): value is SettingPrimitive {
  return typeof value === "boolean"
    || (typeof value === "string" && value.length <= MAX_STRING)
    || (typeof value === "number" && Number.isFinite(value));
}

function isSettingId(value: string): boolean {
  return value.length > 0 && value.length <= 200 && value !== "__proto__";
}

function readChanges(
  raw: unknown,
  valueOk: (value: unknown) => boolean,
  allowNull = true
): Record<string, unknown> | undefined {
  if (!isPlainRecord(raw)) return undefined;
  const entries = Object.entries(raw);
  if (entries.length > MAX_ENTRIES) return undefined;
  for (const [id, value] of entries) {
    if (!isSettingId(id) || !((allowNull && value === null) || valueOk(value))) return undefined;
  }
  return raw;
}

const isBinding = (value: unknown): boolean => typeof value === "string" && value.length > 0 && value.length <= 200;

function isLoadRequest(value: unknown): value is SettingsPanelLoadRequest {
  if (!isPlainRecord(value)) return false;
  if (value.scope === "user") return hasOnlyKeys(value, ["scope"]);
  return value.scope === "project" && hasOnlyKeys(value, ["scope", "projectId"])
    && typeof value.projectId === "string" && PROJECT_ID.test(value.projectId);
}

function isTemplateDefinition(value: unknown): value is SettingsPanelTemplateDefinition {
  if (!isPlainRecord(value) || typeof value.id !== "string" || !isSettingId(value.id)) return false;
  if (value.scope !== "user" && value.scope !== "project") return false;
  switch (value.type) {
    case "boolean":
      return hasOnlyKeys(value, ["id", "scope", "type", "defaultValue"]) && typeof value.defaultValue === "boolean";
    case "number":
      return hasOnlyKeys(value, ["id", "scope", "type", "defaultValue"])
        && typeof value.defaultValue === "number" && Number.isFinite(value.defaultValue);
    case "string":
      return hasOnlyKeys(value, ["id", "scope", "type", "defaultValue"])
        && typeof value.defaultValue === "string" && value.defaultValue.length <= MAX_STRING;
    case "enum":
      return hasOnlyKeys(value, ["id", "scope", "type", "defaultValue", "options"])
        && typeof value.defaultValue === "string"
        && Array.isArray(value.options) && value.options.length <= MAX_ENTRIES
        && value.options.every((option) => typeof option === "string" && option.length <= MAX_STRING)
        && value.options.includes(value.defaultValue);
    default:
      return false;
  }
}

function isTemplateRequest(value: unknown): value is SettingsPanelCreateProjectTemplateRequest {
  return isPlainRecord(value) && hasOnlyKeys(value, ["projectId", "definitions"])
    && typeof value.projectId === "string" && PROJECT_ID.test(value.projectId)
    && Array.isArray(value.definitions) && value.definitions.length <= MAX_ENTRIES
    && value.definitions.every(isTemplateDefinition);
}

function toChanges(raw: Record<string, unknown>): Record<string, SettingPrimitive | undefined> {
  const changes: Record<string, SettingPrimitive | undefined> = {};
  for (const [id, value] of Object.entries(raw)) changes[id] = value === null ? undefined : (value as SettingPrimitive);
  return changes;
}

function applyOverrides(
  current: Readonly<Record<string, string>>,
  raw: Record<string, unknown>
): Record<string, string> {
  const next: Record<string, string> = { ...current };
  for (const [commandId, binding] of Object.entries(raw)) {
    if (binding === null) delete next[commandId];
    else next[commandId] = binding as string;
  }
  return next;
}

export function createSettingsPanelHandlers(dependencies: SettingsPanelHandlerDependencies): SettingsPanelHandlers {
  const projectStoreFor = dependencies.createProjectStore ?? ((root: string) => createProjectSettingsStore(root));
  const writeTemplate = dependencies.writeTemplate ?? writeProjectSettingsTemplate;

  async function projectRootFor(owner: object, projectId: string): Promise<string | undefined> {
    try {
      const resolved = await dependencies.resolveProjectRoot(owner, projectId);
      if (resolved.kind === "resolved" && typeof (resolved as { canonicalRoot?: unknown }).canonicalRoot === "string") {
        return (resolved as { canonicalRoot: string }).canonicalRoot;
      }
    } catch {
      // fall through: an unresolvable project is simply unavailable
    }
    return undefined;
  }

  return {
    load: async (event, request, ...args) => {
      if (args.length !== 0 || !isLoadRequest(request)) return INVALID_REQUEST;
      try {
        let store: SettingsFileStore<UserSettingsFile> | SettingsFileStore<ProjectSettingsFile>;
        if (request.scope === "user") {
          store = dependencies.userStore;
        } else {
          const root = await projectRootFor(event.sender, request.projectId);
          if (root === undefined) return PROJECT_UNAVAILABLE;
          store = projectStoreFor(root);
        }
        const loaded = await store.load();
        const overrides = request.scope === "user" ? (loaded.file as UserSettingsFile).keybindings.overrides : {};
        const base = { kind: "loaded", scope: request.scope, values: loaded.file.values, keybindingOverrides: overrides } as const;
        if (loaded.kind === "recovered") {
          return { ...base, status: "recovered", droppedEntries: 0, quarantinedAs: loaded.quarantinedAs };
        }
        if (loaded.kind === "unsupported-version") {
          return { ...base, status: "unsupported-version", droppedEntries: 0, unsupportedVersion: loaded.version };
        }
        return { ...base, status: loaded.origin === "missing" ? "missing" : "ok", droppedEntries: loaded.droppedEntries };
      } catch {
        return SETTINGS_UNAVAILABLE;
      }
    },

    update: async (event, request, ...args) => {
      if (args.length !== 0 || !isPlainRecord(request)) return INVALID_REQUEST;
      try {
        if (request.scope === "user") {
          if (!hasOnlyKeys(request, ["scope", "values", "keybindings"])) return INVALID_REQUEST;
          const values = request.values === undefined ? {} : readChanges(request.values, isPrimitive);
          const keybindings = request.keybindings === undefined
            ? {}
            : readChanges(request.keybindings, isBinding);
          if (values === undefined || keybindings === undefined) return INVALID_REQUEST;
          const result = await dependencies.userStore.update((file) => {
            const withValues = withUserValues(file, toChanges(values));
            return {
              ...withValues,
              keybindings: { overrides: applyOverrides(withValues.keybindings.overrides, keybindings) }
            };
          }, { valueIds: new Set(Object.keys(values)), overrideIds: new Set(Object.keys(keybindings)) });
          return mapUpdate("user", result);
        }
        if (request.scope !== "project" || !hasOnlyKeys(request, ["scope", "projectId", "values"])) return INVALID_REQUEST;
        if (typeof request.projectId !== "string" || !PROJECT_ID.test(request.projectId)) return INVALID_REQUEST;
        const values = readChanges(request.values, isPrimitive);
        if (values === undefined) return INVALID_REQUEST;
        const root = await projectRootFor(event.sender, request.projectId);
        if (root === undefined) return PROJECT_UNAVAILABLE;
        const result = await projectStoreFor(root).update(
          (file) => withProjectValues(file, toChanges(values)),
          { valueIds: new Set(Object.keys(values)) }
        );
        return mapUpdate("project", result);
      } catch {
        return SETTINGS_UNAVAILABLE;
      }
    },

    migrateUser: async (_event, request, ...args) => {
      if (args.length !== 0 || !isPlainRecord(request) || !hasOnlyKeys(request, ["values", "keybindings"])) return INVALID_REQUEST;
      const values = readChanges(request.values, isPrimitive, false);
      const keybindings = request.keybindings === undefined ? {} : readChanges(request.keybindings, isBinding, false);
      if (values === undefined || keybindings === undefined) return INVALID_REQUEST;
      try {
        const result = await dependencies.userStore.createIfMissing({
          version: USER_SETTINGS_VERSION,
          values: { ...(values as Record<string, SettingPrimitive>) },
          keybindings: { overrides: { ...(keybindings as Record<string, string>) } }
        });
        if (result.kind === "skipped") return { kind: "skipped", reason: result.reason };
        if (result.kind === "rejected") {
          return failure("rejected-machine-path", "A machine-local absolute path cannot be saved in settings.", result.ids);
        }
        return { kind: "migrated", values: result.file.values, keybindingOverrides: result.file.keybindings.overrides };
      } catch {
        return SETTINGS_UNAVAILABLE;
      }
    },

    createProjectTemplate: async (event, request, ...args) => {
      if (args.length !== 0 || !isTemplateRequest(request)) return INVALID_REQUEST;
      try {
        const root = await projectRootFor(event.sender, request.projectId);
        if (root === undefined) return PROJECT_UNAVAILABLE;
        let template: ReturnType<typeof buildProjectSettingsTemplate>;
        try {
          template = buildProjectSettingsTemplate(request.definitions);
        } catch {
          // The builder only throws when a default looks like a machine-local absolute path.
          return failure("rejected-machine-path", "A machine-local absolute path cannot be saved in settings.");
        }
        if (template.kind === "empty") return { kind: "empty" };
        const outcome = await writeTemplate(root, template.text);
        return outcome === "exists"
          ? { kind: "exists", relativePath: template.relativePath }
          : { kind: "created", relativePath: template.relativePath, ids: template.ids };
      } catch {
        return SETTINGS_UNAVAILABLE;
      }
    }
  };
}

function mapUpdate(
  scope: "user" | "project",
  result:
    | { readonly kind: "saved"; readonly file: UserSettingsFile | ProjectSettingsFile; readonly quarantinedAs?: string }
    | { readonly kind: "unsupported-version"; readonly version: number }
    | { readonly kind: "rejected"; readonly ids: readonly string[] }
): SettingsPanelUpdateResult {
  if (result.kind === "unsupported-version") {
    return failure("unsupported-version", "The settings file was written by a newer version and was not changed.");
  }
  if (result.kind === "rejected") {
    return failure("rejected-machine-path", "A machine-local absolute path cannot be saved in settings.", result.ids);
  }
  const overrides = scope === "user" ? (result.file as UserSettingsFile).keybindings.overrides : {};
  const saved = { kind: "saved", scope, values: result.file.values, keybindingOverrides: overrides } as const;
  return result.quarantinedAs === undefined ? saved : { ...saved, quarantinedAs: result.quarantinedAs };
}

export type { SettingsPanelValueChanges };
